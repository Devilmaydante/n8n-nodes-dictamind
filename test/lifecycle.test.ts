import type { IDataObject, IExecuteFunctions, IHttpRequestOptions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';

import { Dictamind } from '../nodes/Dictamind/Dictamind.node';
import {
	lifecycleFilters,
	normalizeNote,
	noteFromResponse,
	noteFromReplaceResponse,
	toIsoDate,
} from '../nodes/Dictamind/GenericFunctions';

const ID = '0b6f8a52-3c1d-4f6e-9a2b-7d4c1e5f8a90';
const NEW_ID = '1c7f9b63-4d2e-4a7f-8b3c-8e5d2f6a9b01';

const note = {
	id: ID,
	text: 'Call the garage',
	source: 'watch',
	recorded_at: '2026-12-22T09:00:00+00:00',
	duration_s: 4,
	tags: [],
	kind: 'action',
	state: 'done',
	state_changed_at: '2026-12-25T10:00:00+00:00',
	due_at: null,
	superseded_by: null,
	archived_at: null,
	updates: [{ text: 'Booked for Jan 3', source: 'ai', created_at: '2026-12-25T10:00:00+00:00' }],
};

/** Runs the node once with the given parameters and returns the request sent and the output. */
async function run(params: IDataObject, response: IDataObject = note) {
	const requests: IHttpRequestOptions[] = [];
	const context = {
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name: string, _i: number, fallback?: unknown) =>
			name in params ? params[name] : fallback,
		getNode: () => ({ name: 'Dictamind', type: 'dictamind', typeVersion: 1, parameters: {} }),
		continueOnFail: () => false,
		helpers: {
			httpRequestWithAuthentication: async (_credential: string, request: IHttpRequestOptions) => {
				requests.push(request);
				return response;
			},
		},
	} as unknown as IExecuteFunctions;
	const output = await new Dictamind().execute.call(context);
	return { requests, items: output[0].map((item) => item.json) };
}

describe('lifecycle helpers', () => {
	it('gives every note the lifecycle fields without changing existing values', () => {
		const old = { id: ID, text: 'x', source: 'watch', recorded_at: '', duration_s: null, tags: [] };
		expect(normalizeNote(old)).toMatchObject({
			kind: null,
			state: null,
			due_at: null,
			updates: [],
		});
		expect(normalizeNote(note)).toEqual(note);
	});

	it('reads a bare note or a wrapped note', () => {
		expect(noteFromResponse(note).id).toBe(ID);
		expect(noteFromResponse({ brain: 'Home', note })).toMatchObject({ id: ID, brain: 'Home' });
	});

	it('returns the new note of a replace, with the archived one', () => {
		const result = noteFromReplaceResponse({
			old: { ...note, archived_at: '2026-12-25T10:00:00+00:00', superseded_by: NEW_ID },
			new: { ...note, id: NEW_ID, source: 'ai', updates: [] },
		});
		expect(result.id).toBe(NEW_ID);
		expect((result.replaced_note as IDataObject).superseded_by).toBe(NEW_ID);
	});

	it('sends only the filters that are set', () => {
		expect(lifecycleFilters({})).toEqual({});
		expect(lifecycleFilters({ state: '', overdue: false, includeArchived: false })).toEqual({});
		expect(lifecycleFilters({ state: 'todo', overdue: true, includeArchived: true })).toEqual({
			state: 'todo',
			overdue: 'true',
			include_archived: 'true',
		});
	});

	it('converts dates to ISO 8601', () => {
		expect(toIsoDate('')).toBeUndefined();
		expect(toIsoDate(undefined)).toBeUndefined();
		expect(toIsoDate('2027-01-03T09:00:00.000+01:00')).toBe('2027-01-03T08:00:00.000Z');
		expect(() => toIsoDate('tomorrow')).toThrow(/not a valid date/);
	});
});

describe('lifecycle operations', () => {
	const url = (path: string) => `https://mcp.dictamind.fr/v1/notes/${ID}/${path}`;

	it('sets the state with a due date and a newer note', async () => {
		const { requests, items } = await run({
			resource: 'note',
			operation: 'setState',
			noteId: ID,
			state: 'superseded',
			additionalFields: { dueAt: '2027-01-03T09:00:00Z', supersededBy: NEW_ID },
		});
		expect(requests[0]).toMatchObject({
			method: 'POST',
			url: url('state'),
			body: { state: 'superseded', due_at: '2027-01-03T09:00:00.000Z', superseded_by: NEW_ID },
		});
		expect(items[0]).toMatchObject({ id: ID, kind: 'action', state: 'done' });
	});

	it('sends only the state when no option is set', async () => {
		const { requests } = await run({
			resource: 'note',
			operation: 'setState',
			noteId: ID,
			state: 'done',
		});
		expect(requests[0].body).toEqual({ state: 'done' });
	});

	it('clears the due date', async () => {
		const { requests } = await run({
			resource: 'note',
			operation: 'setState',
			noteId: ID,
			state: 'todo',
			additionalFields: { clearDue: true, dueAt: '' },
		});
		expect(requests[0].body).toEqual({ state: 'todo', clear_due: true });
	});

	it('refuses Due Date and Clear Due Date together before calling the API', async () => {
		const { requests } = await run({
			resource: 'note',
			operation: 'setState',
			noteId: ID,
			state: 'todo',
			additionalFields: { clearDue: false, dueAt: '2027-01-03T09:00:00Z' },
		});
		expect(requests[0].body).toEqual({ state: 'todo', due_at: '2027-01-03T09:00:00.000Z' });
		await expect(
			run({
				resource: 'note',
				operation: 'setState',
				noteId: ID,
				state: 'todo',
				additionalFields: { clearDue: true, dueAt: '2027-01-03T09:00:00Z' },
			}),
		).rejects.toThrow(/either Due Date or Clear Due Date/);
	});

	it('sets the kind, adds an update, replaces, archives, trashes and restores', async () => {
		const cases: Array<[IDataObject, string, IDataObject]> = [
			[{ operation: 'setKind', kind: 'action' }, 'kind', { kind: 'action' }],
			[
				{ operation: 'addUpdate', updateText: 'Booked for Jan 3' },
				'updates',
				{ text: 'Booked for Jan 3' },
			],
			[
				{
					operation: 'replace',
					text: 'Call the garage on Monday',
					additionalFields: { tags: 'car, home' },
				},
				'replace',
				{ text: 'Call the garage on Monday', tags: ['car', 'home'] },
			],
			[
				{ operation: 'replace', text: 'New text', additionalFields: {} },
				'replace',
				{ text: 'New text' },
			],
			[{ operation: 'archive' }, 'archive', {}],
			[{ operation: 'unarchive' }, 'unarchive', {}],
			[{ operation: 'setKind', kind: 'brainDefault' }, 'kind', { kind: null }],
			[{ operation: 'trash' }, 'trash', {}],
			[{ operation: 'restore' }, 'restore', {}],
		];
		for (const [params, path, body] of cases) {
			const response =
				params.operation === 'replace' ? { old: note, new: { ...note, id: NEW_ID } } : note;
			const { requests, items } = await run({ resource: 'note', noteId: ID, ...params }, response);
			expect(requests[0], path).toMatchObject({ method: 'POST', url: url(path) });
			expect(requests[0].body, path).toEqual(body);
			expect(items[0].id, path).toBe(params.operation === 'replace' ? NEW_ID : ID);
		}
	});

	it('refuses an invalid note ID or an empty text before calling the API', async () => {
		await expect(run({ resource: 'note', operation: 'trash', noteId: 'garage' })).rejects.toThrow(
			/not a valid note ID/,
		);
		await expect(
			run({ resource: 'note', operation: 'addUpdate', noteId: ID, updateText: '  ' }),
		).rejects.toThrow(/update text is empty/);
		await expect(
			run({
				resource: 'note',
				operation: 'setState',
				noteId: ID,
				state: 'superseded',
				additionalFields: { supersededBy: 'newer' },
			}),
		).rejects.toThrow(/Superseded By/);
	});

	it('passes the filters of Get Recent and Search', async () => {
		const list = { brain: 'Home', notes: [note] };
		const recent = await run(
			{
				resource: 'note',
				operation: 'getRecent',
				limit: 10,
				additionalFields: { state: 'todo', overdue: true },
			},
			list,
		);
		expect(recent.requests[0]).toMatchObject({
			method: 'GET',
			url: 'https://mcp.dictamind.fr/v1/notes',
			qs: { limit: 10, state: 'todo', overdue: 'true' },
		});
		expect(recent.items[0]).toMatchObject({ brain: 'Home', kind: 'action', updates: note.updates });

		const search = await run(
			{
				resource: 'note',
				operation: 'search',
				query: 'garage',
				limit: 5,
				additionalFields: { includeArchived: true },
			},
			list,
		);
		expect(search.requests[0].qs).toEqual({ query: 'garage', limit: 5, include_archived: 'true' });
	});
});

describe('add and get', () => {
	const added = { brain: 'Home', note: { ...note, source: 'ai', updates: [] } };

	it('adds a note without idempotency key by default', async () => {
		const { requests, items } = await run(
			{ resource: 'note', operation: 'add', text: 'Buy bread', additionalFields: { tags: 'home' } },
			added,
		);
		expect(requests[0]).toMatchObject({
			method: 'POST',
			url: 'https://mcp.dictamind.fr/v1/notes',
		});
		expect(requests[0].body).toEqual({ text: 'Buy bread', tags: ['home'] });
		expect(items[0]).toMatchObject({ id: ID, brain: 'Home' });
		expect(items[0]).not.toHaveProperty('duplicate');
	});

	it('sends the idempotency key and keeps duplicate: true', async () => {
		const { requests, items } = await run(
			{
				resource: 'note',
				operation: 'add',
				text: 'Buy bread',
				additionalFields: { idempotencyKey: ' run-42-0 ' },
			},
			{ ...added, duplicate: true },
		);
		expect(requests[0].body).toEqual({ text: 'Buy bread', tags: [], idempotency_key: 'run-42-0' });
		expect(items[0]).toMatchObject({ id: ID, brain: 'Home', duplicate: true });
	});

	it('ignores a blank idempotency key and refuses one that is too long', async () => {
		const blank = await run(
			{ resource: 'note', operation: 'add', text: 'x', additionalFields: { idempotencyKey: '  ' } },
			added,
		);
		expect(blank.requests[0].body).toEqual({ text: 'x', tags: [] });

		const exact = await run(
			{
				resource: 'note',
				operation: 'add',
				text: 'x',
				additionalFields: { idempotencyKey: 'k'.repeat(200) },
			},
			added,
		);
		expect((exact.requests[0].body as IDataObject).idempotency_key).toHaveLength(200);

		await expect(
			run({
				resource: 'note',
				operation: 'add',
				text: 'x',
				additionalFields: { idempotencyKey: 'k'.repeat(201) },
			}),
		).rejects.toThrow(/idempotency key is too long/);
	});

	it('keeps updates_omitted of a note that has more than 100 updates', async () => {
		const { requests, items } = await run(
			{ resource: 'note', operation: 'get', noteId: ID },
			{ ...note, updates_omitted: 12 },
		);
		expect(requests[0]).toMatchObject({
			method: 'GET',
			url: `https://mcp.dictamind.fr/v1/notes/${ID}`,
		});
		expect(items[0]).toMatchObject({ id: ID, updates: note.updates, updates_omitted: 12 });
	});
});
