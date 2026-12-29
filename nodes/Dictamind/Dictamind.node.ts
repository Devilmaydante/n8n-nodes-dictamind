import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import {
	brainsFromResponse,
	clampLimit,
	dictamindApiRequest,
	lifecycleFilters,
	MAX_IDEMPOTENCY_KEY_LENGTH,
	noteFromAddResponse,
	noteFromReplaceResponse,
	noteFromResponse,
	notesFromResponse,
	parseTags,
	toIsoDate,
	UUID,
} from './GenericFunctions';

/** Operations that act on one existing note, identified by its ID. */
const ONE_NOTE_OPERATIONS = [
	'get',
	'setState',
	'setKind',
	'addUpdate',
	'replace',
	'archive',
	'trash',
	'restore',
	'unarchive',
];

/** Lifecycle operations sent as `POST /notes/{id}/{path}`. */
const LIFECYCLE_PATHS: Record<string, string> = {
	setState: 'state',
	setKind: 'kind',
	addUpdate: 'updates',
	replace: 'replace',
	archive: 'archive',
	trash: 'trash',
	restore: 'restore',
	unarchive: 'unarchive',
};

/** Option value of Set Kind that gives the note back the kind of its brain (sent as `kind: null`). */
const BRAIN_DEFAULT_KIND = 'brainDefault';

const STATE_OPTIONS = [
	{ name: 'Current (Info)', value: 'current', description: 'The information is up to date' },
	{ name: 'Done (Action)', value: 'done', description: 'The action is done' },
	{
		name: 'Dropped (Action or Idea)',
		value: 'dropped',
		description: 'The action or idea is abandoned',
	},
	{ name: 'Explore (Idea)', value: 'explore', description: 'The idea is worth exploring' },
	{ name: 'Kept (Idea)', value: 'kept', description: 'The idea is kept' },
	{ name: 'Raw (Idea)', value: 'raw', description: 'New idea, not sorted yet' },
	{
		name: 'Superseded (Info)',
		value: 'superseded',
		description: 'The information is replaced by a newer note',
	},
	{ name: 'To Do (Action)', value: 'todo', description: 'The action is still to do' },
];

/** Reads and checks a note ID parameter. */
function readNoteId(context: IExecuteFunctions, itemIndex: number, name: string): string {
	const noteId = String(context.getNodeParameter(name, itemIndex) ?? '').trim();
	if (!UUID.test(noteId)) {
		throw new NodeOperationError(
			context.getNode(),
			`"${noteId}" is not a valid note ID. A note ID is a UUID.`,
			{ itemIndex },
		);
	}
	return noteId;
}

/** JSON body of a lifecycle operation, as documented by the Dictamind REST API. */
function lifecycleBody(
	context: IExecuteFunctions,
	itemIndex: number,
	operation: string,
): IDataObject {
	const fail = (message: string) =>
		new NodeOperationError(context.getNode(), message, { itemIndex });
	if (operation === 'setState') {
		const fields = context.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
		const body: IDataObject = { state: context.getNodeParameter('state', itemIndex) as string };
		let dueAt: string | undefined;
		try {
			dueAt = toIsoDate(fields.dueAt);
		} catch (error) {
			throw fail(`Due Date: ${(error as Error).message}`);
		}
		if (dueAt && fields.clearDue === true) {
			throw fail('Set either Due Date or Clear Due Date, not both');
		}
		if (dueAt) body.due_at = dueAt;
		if (fields.clearDue === true) body.clear_due = true;
		const supersededBy = String(fields.supersededBy ?? '').trim();
		if (supersededBy) {
			if (!UUID.test(supersededBy)) {
				throw fail(
					`"${supersededBy}" is not a valid note ID for Superseded By. A note ID is a UUID.`,
				);
			}
			body.superseded_by = supersededBy;
		}
		return body;
	}
	if (operation === 'setKind') {
		const kind = context.getNodeParameter('kind', itemIndex) as string;
		return { kind: kind === BRAIN_DEFAULT_KIND ? null : kind };
	}
	if (operation === 'addUpdate') {
		const text = String(context.getNodeParameter('updateText', itemIndex) ?? '');
		if (!text.trim()) throw fail('The update text is empty');
		return { text };
	}
	if (operation === 'replace') {
		const text = String(context.getNodeParameter('text', itemIndex) ?? '');
		if (!text.trim()) throw fail('The note text is empty');
		const fields = context.getNodeParameter('additionalFields', itemIndex, {}) as IDataObject;
		const body: IDataObject = { text };
		const tags = parseTags(fields.tags as string);
		if (tags.length) body.tags = tags;
		return body;
	}
	// Archive, Unarchive, Trash, Restore: no parameters.
	return {};
}

/**
 * Dictamind action node.
 *
 * Programmatic style: list responses wrap the notes (`{ brain, notes: [...] }`) and the
 * node returns one item per note, with the brain name copied to each note. The package
 * also ships a polling trigger, which only exists in the programmatic style.
 */
export class Dictamind implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Dictamind',
		name: 'dictamind',
		icon: { light: 'file:../../icons/dictamind.svg', dark: 'file:../../icons/dictamind.dark.svg' },
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description:
			'Read, add and organize voice notes in your Dictamind brains: mark actions as done, sort ideas, add follow-ups, archive or trash notes',
		defaults: {
			name: 'Dictamind',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'dictamindOAuth2Api',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Note', value: 'note' },
					{ name: 'Brain', value: 'brain' },
				],
				default: 'note',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['note'] } },
				options: [
					{
						name: 'Add',
						value: 'add',
						description: 'Add a text note to a brain',
						action: 'Add a note',
					},
					{
						name: 'Add Update',
						value: 'addUpdate',
						description:
							'Add a dated follow-up line under a note. The text of the note is not changed. Use only when the user asks for it.',
						action: 'Add an update to a note',
					},
					{
						name: 'Archive',
						value: 'archive',
						description:
							'Archive a note. It stays readable but is hidden from Get Recent and Search by default. Use only when the user asks for it.',
						action: 'Archive a note',
					},
					{
						name: 'Get',
						value: 'get',
						description: 'Get one note by its ID, with its 100 most recent updates',
						action: 'Get a note',
					},
					{
						name: 'Get Recent',
						value: 'getRecent',
						description: 'Get the most recent notes, newest first. Can filter by state or overdue.',
						action: 'Get recent notes',
					},
					{
						name: 'Replace',
						value: 'replace',
						description:
							'Write a new version of a note. The old note is archived and linked to the new one, never edited. Use only when the user asks for it.',
						action: 'Replace a note',
					},
					{
						name: 'Restore',
						value: 'restore',
						description: 'Take a note out of the trash',
						action: 'Restore a note',
					},
					{
						name: 'Search',
						value: 'search',
						description: 'Search the notes with full-text search. Can filter by state or overdue.',
						action: 'Search notes',
					},
					{
						name: 'Set Kind',
						value: 'setKind',
						description:
							'Change the kind of one note, for example an idea that is really an action. Use only when the user asks for it.',
						action: 'Set the kind of a note',
					},
					{
						name: 'Set State',
						value: 'setState',
						description:
							'Change the state of a note, for example mark an action as done, with an optional due date. Use only when the user asks for it.',
						action: 'Set the state of a note',
					},
					{
						name: 'Trash',
						value: 'trash',
						description:
							'Move a note to the trash. It can be restored for 30 days, then it is deleted. Use only when the user asks for it, and never on several notes without listing them first.',
						action: 'Move a note to the trash',
					},
					{
						name: 'Unarchive',
						value: 'unarchive',
						description:
							'Take a note out of the archive, so that it appears again in Get Recent and Search. Use only when the user asks for it.',
						action: 'Unarchive a note',
					},
				],
				default: 'getRecent',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['brain'] } },
				options: [
					{
						name: 'Get Profile',
						value: 'getProfile',
						description:
							'Get the name, context, number of notes and dates of the first and last note of a brain',
						action: 'Get a brain profile',
					},
					{
						name: 'List',
						value: 'list',
						description: 'List the brains of this connection',
						action: 'List brains',
					},
				],
				default: 'list',
			},

			// Note > operations on one note
			{
				displayName: 'Note ID',
				name: 'noteId',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. 0b6f8a52-3c1d-4f6e-9a2b-7d4c1e5f8a90',
				description: 'The ID of the note (UUID)',
				displayOptions: { show: { resource: ['note'], operation: ONE_NOTE_OPERATIONS } },
			},

			// Note > Set State
			{
				displayName: 'State',
				name: 'state',
				type: 'options',
				required: true,
				options: STATE_OPTIONS,
				default: 'done',
				description:
					'The new state. It must exist for the kind of the note: action (To Do, Done, Dropped), idea (Raw, Explore, Kept, Dropped), info (Current, Superseded). Entries have no state.',
				displayOptions: { show: { resource: ['note'], operation: ['setState'] } },
			},
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['note'], operation: ['setState'] } },
				options: [
					{
						displayName: 'Clear Due Date',
						name: 'clearDue',
						type: 'boolean',
						default: false,
						description:
							'Whether to remove the due date of the note. Cannot be used with Due Date.',
					},
					{
						displayName: 'Due Date',
						name: 'dueAt',
						type: 'dateTime',
						default: '',
						description: 'Due date of an action. Leave empty to keep the current due date.',
					},
					{
						displayName: 'Superseded By (Note ID)',
						name: 'supersededBy',
						type: 'string',
						default: '',
						placeholder: 'e.g. 0b6f8a52-3c1d-4f6e-9a2b-7d4c1e5f8a90',
						description: 'ID of the newer note that replaces this information (state Superseded)',
					},
				],
			},

			// Note > Set Kind
			{
				displayName: 'Kind',
				name: 'kind',
				type: 'options',
				required: true,
				options: [
					{
						name: 'Action',
						value: 'action',
						description: 'Something to do (To Do, Done, Dropped)',
					},
					{
						name: 'Brain Default',
						value: BRAIN_DEFAULT_KIND,
						description: 'Remove the exception: the note gets the kind of its brain again',
					},
					{ name: 'Entry', value: 'entry', description: 'A journal entry, without state' },
					{ name: 'Idea', value: 'idea', description: 'An idea (Raw, Explore, Kept, Dropped)' },
					{
						name: 'Info',
						value: 'info',
						description: 'Information to remember (Current, Superseded)',
					},
				],
				default: 'action',
				description:
					'The new kind of this note. By default a note has the kind of its brain. If the current state does not exist for the new kind, the note gets the first state of the new kind.',
				displayOptions: { show: { resource: ['note'], operation: ['setKind'] } },
			},

			// Note > Search
			{
				displayName: 'Query',
				name: 'query',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. dentist appointment',
				description:
					'Words to search for. Accents are ignored. Supports "exact phrase", -exclude and OR.',
				displayOptions: { show: { resource: ['note'], operation: ['search'] } },
			},

			// Note > Add
			{
				displayName: 'Text',
				name: 'text',
				type: 'string',
				required: true,
				default: '',
				typeOptions: { rows: 4 },
				description: 'The text of the note (up to 20,000 characters)',
				displayOptions: { show: { resource: ['note'], operation: ['add', 'replace'] } },
			},
			{
				displayName: 'Text',
				name: 'updateText',
				type: 'string',
				required: true,
				default: '',
				typeOptions: { rows: 2 },
				placeholder: 'e.g. Appointment booked for January 3',
				description:
					'The follow-up line (up to 2,000 characters). It is saved with the date and the source "ai".',
				displayOptions: { show: { resource: ['note'], operation: ['addUpdate'] } },
			},

			// Note > Replace options
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['note'], operation: ['replace'] } },
				options: [
					{
						displayName: 'Tags',
						name: 'tags',
						type: 'string',
						default: '',
						placeholder: 'e.g. work, ideas',
						description:
							'Comma-separated tags of the new version. Leave empty to keep the tags of the old note.',
					},
				],
			},

			// Limit for list operations
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				default: 50,
				typeOptions: { minValue: 1, maxValue: 50 },
				description: 'Max number of results to return',
				displayOptions: { show: { resource: ['note'], operation: ['getRecent', 'search'] } },
			},

			// Note > Get Recent options
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['note'], operation: ['getRecent'] } },
				options: [
					{
						displayName: 'Brain Name or ID',
						name: 'brain',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getBrains' },
						default: '',
						description:
							'Only used by "all my brains" connections. Leave empty for all brains. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Include Archived',
						name: 'includeArchived',
						type: 'boolean',
						default: false,
						description: 'Whether to also return archived notes (old versions of replaced notes)',
					},
					{
						displayName: 'Overdue Only',
						name: 'overdue',
						type: 'boolean',
						default: false,
						description: 'Whether to return only actions whose due date has passed',
					},
					{
						displayName: 'Recorded After',
						name: 'since',
						type: 'dateTime',
						default: '',
						description: 'Only return notes recorded at or after this date',
					},
					{
						displayName: 'State',
						name: 'state',
						type: 'options',
						options: [{ name: 'Any State', value: '' }, ...STATE_OPTIONS],
						default: '',
						description: 'Only return notes in this state, for example To Do',
					},
				],
			},

			// Note > Search options
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['note'], operation: ['search'] } },
				options: [
					{
						displayName: 'Brain Name or ID',
						name: 'brain',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getBrains' },
						default: '',
						description:
							'Only used by "all my brains" connections. Leave empty for all brains. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Include Archived',
						name: 'includeArchived',
						type: 'boolean',
						default: false,
						description: 'Whether to also return archived notes (old versions of replaced notes)',
					},
					{
						displayName: 'Overdue Only',
						name: 'overdue',
						type: 'boolean',
						default: false,
						description: 'Whether to return only actions whose due date has passed',
					},
					{
						displayName: 'State',
						name: 'state',
						type: 'options',
						options: [{ name: 'Any State', value: '' }, ...STATE_OPTIONS],
						default: '',
						description: 'Only return notes in this state, for example To Do',
					},
				],
			},

			// Note > Add options
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['note'], operation: ['add'] } },
				options: [
					{
						displayName: 'Brain Name or ID',
						name: 'brain',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getBrains' },
						default: '',
						description:
							'Only used by "all my brains" connections. Required when the connection has several brains. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Idempotency Key',
						name: 'idempotencyKey',
						type: 'string',
						default: '',
						placeholder: 'e.g. order-4812',
						description:
							'Any unique string for this note (up to 200 characters). If the node runs again with the same key, Dictamind returns the note already added (with duplicate: true) instead of adding it twice. Leave empty to send no key.',
					},
					{
						displayName: 'Tags',
						name: 'tags',
						type: 'string',
						default: '',
						placeholder: 'e.g. work, ideas',
						description: 'Comma-separated tags (up to 10 tags of 40 characters each)',
					},
				],
			},

			// Brain > Get Profile options
			{
				displayName: 'Additional Fields',
				name: 'additionalFields',
				type: 'collection',
				placeholder: 'Add Field',
				default: {},
				displayOptions: { show: { resource: ['brain'], operation: ['getProfile'] } },
				options: [
					{
						displayName: 'Brain Name or ID',
						name: 'brain',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getBrains' },
						default: '',
						description:
							'Only used by "all my brains" connections. Leave empty to get the profile of every brain. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
				],
			},
		],
	};

	methods = {
		loadOptions: {
			async getBrains(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const response = await dictamindApiRequest.call(this, 'GET', '/brains');
				const brains = Array.isArray(response.brains) ? (response.brains as IDataObject[]) : [];
				return [
					{ name: 'All Brains (Default)', value: '' },
					...brains.map((brain) => ({
						name: String(brain.name),
						value: String(brain.id),
						description:
							typeof brain.context === 'string' ? brain.context.slice(0, 200) : undefined,
					})),
				];
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				let results: IDataObject[];

				if (resource === 'note' && operation === 'getRecent') {
					const additionalFields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const response = await dictamindApiRequest.call(this, 'GET', '/notes', {
						qs: {
							limit: clampLimit(this.getNodeParameter('limit', i, 50) as number),
							since: additionalFields.since as string | undefined,
							brain: additionalFields.brain as string | undefined,
							...lifecycleFilters(additionalFields),
						},
						itemIndex: i,
					});
					results = notesFromResponse(response);
				} else if (resource === 'note' && operation === 'search') {
					const query = (this.getNodeParameter('query', i) as string).trim();
					if (!query) {
						throw new NodeOperationError(this.getNode(), 'The search query is empty', {
							itemIndex: i,
						});
					}
					const additionalFields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const response = await dictamindApiRequest.call(this, 'GET', '/notes/search', {
						qs: {
							query,
							limit: clampLimit(this.getNodeParameter('limit', i, 50) as number),
							brain: additionalFields.brain as string | undefined,
							...lifecycleFilters(additionalFields),
						},
						itemIndex: i,
					});
					results = notesFromResponse(response);
				} else if (resource === 'note' && operation === 'get') {
					const noteId = readNoteId(this, i, 'noteId');
					const response = await dictamindApiRequest.call(
						this,
						'GET',
						`/notes/${encodeURIComponent(noteId)}`,
						{ itemIndex: i },
					);
					results = [noteFromResponse(response)];
				} else if (resource === 'note' && operation in LIFECYCLE_PATHS) {
					const noteId = readNoteId(this, i, 'noteId');
					const body = lifecycleBody(this, i, operation);
					const response = await dictamindApiRequest.call(
						this,
						'POST',
						`/notes/${encodeURIComponent(noteId)}/${LIFECYCLE_PATHS[operation]}`,
						{ body, itemIndex: i },
					);
					results = [
						operation === 'replace'
							? noteFromReplaceResponse(response)
							: noteFromResponse(response),
					];
				} else if (resource === 'note' && operation === 'add') {
					const text = this.getNodeParameter('text', i) as string;
					if (!text.trim()) {
						throw new NodeOperationError(this.getNode(), 'The note text is empty', {
							itemIndex: i,
						});
					}
					const additionalFields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const body: IDataObject = { text, tags: parseTags(additionalFields.tags as string) };
					const brain = String(additionalFields.brain ?? '').trim();
					if (brain) body.brain = brain;
					const idempotencyKey = String(additionalFields.idempotencyKey ?? '').trim();
					if (idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
						throw new NodeOperationError(
							this.getNode(),
							`The idempotency key is too long (${MAX_IDEMPOTENCY_KEY_LENGTH} characters at most)`,
							{ itemIndex: i },
						);
					}
					if (idempotencyKey) body.idempotency_key = idempotencyKey;
					const response = await dictamindApiRequest.call(this, 'POST', '/notes', {
						body,
						itemIndex: i,
					});
					results = [noteFromAddResponse(response)];
				} else if (resource === 'brain' && operation === 'list') {
					const response = await dictamindApiRequest.call(this, 'GET', '/brains', {
						itemIndex: i,
					});
					results = Array.isArray(response.brains) ? (response.brains as IDataObject[]) : [];
				} else if (resource === 'brain' && operation === 'getProfile') {
					const additionalFields = this.getNodeParameter('additionalFields', i, {}) as IDataObject;
					const response = await dictamindApiRequest.call(this, 'GET', '/brain', {
						qs: { brain: additionalFields.brain as string | undefined },
						itemIndex: i,
					});
					results = brainsFromResponse(response);
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`The operation "${operation}" is not supported for the resource "${resource}"`,
						{ itemIndex: i },
					);
				}

				for (const json of results) {
					returnData.push({ json, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				// API errors are already NodeApiError (see dictamindApiRequest); wrap anything else.
				throw error instanceof NodeApiError
					? error
					: new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
