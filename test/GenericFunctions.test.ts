import { describe, expect, it } from 'vitest';

import {
	brainsFromResponse,
	clampLimit,
	cleanQuery,
	describeApiError,
	noteFromAddResponse,
	notesFromResponse,
	parseTags,
} from '../nodes/Dictamind/GenericFunctions';

const apiNote = {
	id: '0b6f8a52-3c1d-4f6e-9a2b-7d4c1e5f8a90',
	text: 'Call the dentist',
	source: 'watch',
	recorded_at: '2026-12-22T09:00:00+00:00',
	duration_s: 4,
	tags: [],
};

/** Lifecycle fields added to notes returned by a server that does not send them yet. */
const lifecycleDefaults = {
	kind: null,
	state: null,
	state_changed_at: null,
	due_at: null,
	superseded_by: null,
	archived_at: null,
	updates: [],
};

describe('response parsing', () => {
	it('returns one object per note and copies the brain name of a single-brain connection', () => {
		const notes = notesFromResponse({ brain: 'Personal', notes: [apiNote] });
		expect(notes).toEqual([{ ...apiNote, ...lifecycleDefaults, brain: 'Personal' }]);
	});

	it('keeps the brain of each note in "all my brains" mode', () => {
		const notes = notesFromResponse({ brain: null, notes: [{ ...apiNote, brain: 'Work' }] });
		expect(notes[0].brain).toBe('Work');
	});

	it('returns no notes for an empty or unexpected response', () => {
		expect(notesFromResponse({ brain: 'Personal', notes: [] })).toEqual([]);
		expect(notesFromResponse({})).toEqual([]);
	});

	it('flattens the add note response', () => {
		expect(noteFromAddResponse({ brain: 'Personal', note: apiNote })).toEqual({
			...apiNote,
			...lifecycleDefaults,
			brain: 'Personal',
		});
	});

	it('returns one item per brain profile', () => {
		const profile = { name: 'Personal', context: '', notes: 3 };
		expect(brainsFromResponse(profile)).toEqual([profile]);
		expect(brainsFromResponse({ brains: [profile, { ...profile, name: 'Work' }] })).toHaveLength(2);
	});
});

describe('request helpers', () => {
	it('drops empty query parameters', () => {
		expect(cleanQuery({ limit: 20, brain: '', since: undefined, query: ' dentist ' })).toEqual({
			limit: 20,
			query: 'dentist',
		});
	});

	it('parses comma-separated tags', () => {
		expect(parseTags(' work, ideas ,, work ')).toEqual(['work', 'ideas']);
		expect(parseTags('')).toEqual([]);
		expect(parseTags(undefined)).toEqual([]);
		expect(parseTags(['a', ' b '])).toEqual(['a', 'b']);
	});

	it('keeps the limit between 1 and 50', () => {
		expect(clampLimit(0)).toBe(1);
		expect(clampLimit(500)).toBe(50);
		expect(clampLimit(12.7)).toBe(12);
		expect(clampLimit(undefined)).toBe(20);
		expect(clampLimit(Number.NaN)).toBe(20);
	});
});

describe('error messages', () => {
	it('explains a 401 without echoing the server message', () => {
		expect(describeApiError(401, { error: 'Unauthorized' })).toMatch(/click "Connect" again/);
		expect(describeApiError(401, { error: 'Unauthorized' })).not.toMatch(/Unauthorized/);
	});

	it('includes the validation details of a 400', () => {
		const message = describeApiError(400, {
			error: 'Invalid parameters',
			details: ['limit: Too big: expected number to be <=50'],
		});
		expect(message).toBe(
			'Dictamind rejected the request parameters: Invalid parameters. limit: Too big: expected number to be <=50',
		);
	});

	it('includes the message of a 404 and handles unknown statuses', () => {
		expect(describeApiError(404, { error: 'Note not found in this brain.' })).toMatch(
			/Note not found/,
		);
		expect(describeApiError(500, 'oops')).toBe('The Dictamind request failed');
		expect(describeApiError(undefined, undefined)).toBe('The Dictamind request failed');
	});

	it('explains the request limit (429) and an unavailable server (503) once', () => {
		const limited = describeApiError(429, {
			error:
				'Too many requests to Dictamind from this connection. Wait a minute before trying again.',
		});
		expect(limited).toBe(
			'Too many requests to Dictamind from this connection (120 per minute at most). Wait a minute, then try again.',
		);
		const unavailable = describeApiError(503, {
			error:
				'Dictamind is temporarily unavailable (the notes server did not answer). Try again in a minute.',
		});
		expect(unavailable).toBe('Dictamind is temporarily unavailable. Try again in a minute.');
		expect(describeApiError(503, '<html>Service Unavailable</html>')).toBe(unavailable);
	});
});
