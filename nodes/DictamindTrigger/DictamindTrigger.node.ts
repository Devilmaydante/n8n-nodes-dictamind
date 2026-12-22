import type {
	IDataObject,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';

import { dictamindApiRequest, MAX_LIMIT, notesFromResponse } from '../Dictamind/GenericFunctions';
import { initialState, isFirstPoll, type PollState, selectNewNotes, sinceFor } from './pollState';

const HOUR_MS = 60 * 60 * 1000;

export class DictamindTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Dictamind Trigger',
		name: 'dictamindTrigger',
		icon: { light: 'file:../../icons/dictamind.svg', dark: 'file:../../icons/dictamind.dark.svg' },
		group: ['trigger'],
		version: 1,
		subtitle: 'New note',
		description: 'Starts the workflow when a new note is added to Dictamind',
		defaults: {
			name: 'Dictamind Trigger',
		},
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'dictamindOAuth2Api',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'New Note',
						value: 'newNote',
						description: 'Triggers when a note is recorded or added',
					},
				],
				default: 'newNote',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Brain Name or ID',
						name: 'brain',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getBrains' },
						default: '',
						description:
							'Only used by "all my brains" connections. Leave empty to watch every brain. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
					{
						displayName: 'Lookback Window (Hours)',
						name: 'lookbackHours',
						type: 'number',
						default: 24,
						typeOptions: { minValue: 0, maxValue: 168 },
						description:
							'Notes recorded offline (for example on a watch) can reach Dictamind later. The trigger also checks this many hours before the newest note it has seen, so these notes are not missed.',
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
					...brains.map((brain) => ({ name: String(brain.name), value: String(brain.id) })),
				];
			},
		},
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const options = this.getNodeParameter('options', {}) as IDataObject;
		const brain = String(options.brain ?? '');
		const lookbackMs = Math.max(0, Number(options.lookbackHours ?? 24)) * HOUR_MS;

		// Manual test: return the latest note without changing the stored state.
		if (this.getMode() === 'manual') {
			const response = await dictamindApiRequest.call(this, 'GET', '/notes', {
				qs: { limit: 1, brain },
			});
			const notes = notesFromResponse(response);
			return notes.length ? [this.helpers.returnJsonArray(notes)] : null;
		}

		const staticData = this.getWorkflowStaticData('node') as IDataObject & PollState;
		const state: PollState = {
			startedAt: staticData.startedAt,
			lastRecordedAt: staticData.lastRecordedAt,
			seen: staticData.seen,
		};

		const response = await dictamindApiRequest.call(this, 'GET', '/notes', {
			qs: { limit: MAX_LIMIT, brain, since: sinceFor(state, lookbackMs) },
		});
		const notes = notesFromResponse(response);

		let nextState: PollState;
		let newNotes: typeof notes = [];
		if (isFirstPoll(state)) {
			// First poll after activation: remember what exists, emit nothing.
			nextState = initialState(notes, new Date());
		} else {
			({ newNotes, state: nextState } = selectNewNotes(state, notes, lookbackMs));
		}

		staticData.startedAt = nextState.startedAt;
		staticData.lastRecordedAt = nextState.lastRecordedAt;
		staticData.seen = nextState.seen;

		return newNotes.length ? [this.helpers.returnJsonArray(newNotes)] : null;
	}
}
