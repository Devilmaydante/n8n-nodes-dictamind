import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IPollFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError } from 'n8n-workflow';

export const API_BASE_URL = 'https://mcp.dictamind.fr/v1';

export const MAX_LIMIT = 50;

/** A note as returned by the Dictamind REST API. */
export interface DictamindNote extends IDataObject {
	id: string;
	text: string;
	source: string;
	recorded_at: string;
	duration_s: number | null;
	tags: string[];
	brain?: string | null;
}

type DictamindContext = IExecuteFunctions | IPollFunctions | ILoadOptionsFunctions;

/** Messages shown to the user for the status codes documented by the Dictamind API. */
const STATUS_MESSAGES: Record<number, string> = {
	400: 'Dictamind rejected the request parameters',
	401: 'Dictamind refused the credential. Open the Dictamind credential and click "Connect" again.',
	404: 'Not found in the brains of this Dictamind connection',
	405: 'This method is not supported by the Dictamind API',
	413: 'The note is too large for Dictamind',
	415: 'Dictamind expects a JSON body',
};

/** Removes empty values so that optional query parameters are not sent. */
export function cleanQuery(query: IDataObject): IDataObject {
	const result: IDataObject = {};
	for (const [key, value] of Object.entries(query)) {
		if (value === undefined || value === null) continue;
		if (typeof value === 'string' && value.trim() === '') continue;
		result[key] = typeof value === 'string' ? value.trim() : value;
	}
	return result;
}

/** Splits a comma-separated tag list, trims it and drops empty and duplicate tags. */
export function parseTags(value: string | string[] | undefined): string[] {
	const raw = Array.isArray(value) ? value : (value ?? '').split(',');
	const tags: string[] = [];
	for (const tag of raw) {
		const trimmed = String(tag).trim();
		if (trimmed && !tags.includes(trimmed)) tags.push(trimmed);
	}
	return tags;
}

/** Keeps a limit inside the range accepted by the API (1 to 50). */
export function clampLimit(limit: number | undefined, fallback = 20): number {
	const value = Number.isFinite(limit) ? Math.floor(limit as number) : fallback;
	return Math.min(MAX_LIMIT, Math.max(1, value));
}

/**
 * Returns the notes of a list response, one object per note.
 * In single-brain connections the brain name is only set at the top level,
 * so it is copied to each note to give every item the same shape.
 */
export function notesFromResponse(response: IDataObject): DictamindNote[] {
	const notes = Array.isArray(response.notes) ? (response.notes as DictamindNote[]) : [];
	const brain = typeof response.brain === 'string' ? response.brain : null;
	return notes.map((note) => ({ ...note, brain: note.brain ?? brain }));
}

/** Returns the note of an "add note" response, with the brain name it was written to. */
export function noteFromAddResponse(response: IDataObject): IDataObject {
	const note = (response.note ?? {}) as IDataObject;
	return { ...note, brain: (note.brain as string | undefined) ?? response.brain ?? null };
}

/** Returns one object per brain for profile responses ("all brains" mode returns a list). */
export function brainsFromResponse(response: IDataObject): IDataObject[] {
	if (Array.isArray(response.brains)) return response.brains as IDataObject[];
	return [response];
}

/** Builds a readable error message from an API error body such as `{ error, details }`. */
export function describeApiError(status: number | undefined, body: unknown): string {
	const base = (status !== undefined && STATUS_MESSAGES[status]) || 'The Dictamind request failed';
	if (!body || typeof body !== 'object') return base;
	const { error, details } = body as { error?: unknown; details?: unknown };
	const parts: string[] = [];
	if (typeof error === 'string' && error && status !== 401) parts.push(error);
	if (Array.isArray(details) && details.length) parts.push(details.map(String).join('; '));
	return parts.length ? `${base}: ${parts.join('. ')}` : base;
}

function errorStatus(error: JsonObject): number | undefined {
	const response = error.response as JsonObject | undefined;
	const status =
		error.httpCode ?? error.statusCode ?? response?.status ?? response?.statusCode ?? error.status;
	const value = Number(status);
	return Number.isFinite(value) && value > 0 ? value : undefined;
}

function errorBody(error: JsonObject): unknown {
	const response = error.response as JsonObject | undefined;
	const body = response?.data ?? response?.body ?? error.error;
	if (typeof body === 'string') {
		try {
			return JSON.parse(body);
		} catch {
			return undefined;
		}
	}
	return body;
}

/** Sends an authenticated request to the Dictamind REST API. */
export async function dictamindApiRequest(
	this: DictamindContext,
	method: IHttpRequestMethods,
	path: string,
	options: { qs?: IDataObject; body?: IDataObject; itemIndex?: number } = {},
): Promise<IDataObject> {
	const request: IHttpRequestOptions = {
		method,
		url: `${API_BASE_URL}${path}`,
		headers: { Accept: 'application/json' },
		json: true,
	};
	const qs = cleanQuery(options.qs ?? {});
	if (Object.keys(qs).length) request.qs = qs;
	if (options.body) request.body = options.body;

	try {
		return (await this.helpers.httpRequestWithAuthentication.call(
			this,
			'dictamindOAuth2Api',
			request,
		)) as IDataObject;
	} catch (error) {
		const status = errorStatus(error as JsonObject);
		throw new NodeApiError(this.getNode(), error as JsonObject, {
			message: describeApiError(status, errorBody(error as JsonObject)),
			httpCode: status !== undefined ? String(status) : undefined,
			itemIndex: options.itemIndex,
		});
	}
}
