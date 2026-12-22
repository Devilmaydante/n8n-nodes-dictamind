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
	noteFromAddResponse,
	notesFromResponse,
	parseTags,
} from './GenericFunctions';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
		description: 'Read and add voice notes in your Dictamind brains',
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
						name: 'Get',
						value: 'get',
						description: 'Get one note by its ID',
						action: 'Get a note',
					},
					{
						name: 'Get Recent',
						value: 'getRecent',
						description: 'Get the most recent notes, newest first',
						action: 'Get recent notes',
					},
					{
						name: 'Search',
						value: 'search',
						description: 'Search the notes with full-text search',
						action: 'Search notes',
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

			// Note > Get
			{
				displayName: 'Note ID',
				name: 'noteId',
				type: 'string',
				required: true,
				default: '',
				placeholder: 'e.g. 0b6f8a52-3c1d-4f6e-9a2b-7d4c1e5f8a90',
				description: 'The ID of the note (UUID)',
				displayOptions: { show: { resource: ['note'], operation: ['get'] } },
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
				displayOptions: { show: { resource: ['note'], operation: ['add'] } },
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
						displayName: 'Recorded After',
						name: 'since',
						type: 'dateTime',
						default: '',
						description: 'Only return notes recorded at or after this date',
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
						},
						itemIndex: i,
					});
					results = notesFromResponse(response);
				} else if (resource === 'note' && operation === 'get') {
					const noteId = (this.getNodeParameter('noteId', i) as string).trim();
					if (!UUID.test(noteId)) {
						throw new NodeOperationError(
							this.getNode(),
							`"${noteId}" is not a valid note ID. A note ID is a UUID.`,
							{ itemIndex: i },
						);
					}
					const response = await dictamindApiRequest.call(
						this,
						'GET',
						`/notes/${encodeURIComponent(noteId)}`,
						{ itemIndex: i },
					);
					results = [response];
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
