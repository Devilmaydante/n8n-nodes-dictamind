/**
 * Deduplication state of the "New Note" polling trigger.
 *
 * The API filters notes with `since` (inclusive) on `recorded_at`, the time the note
 * was recorded. A note recorded offline on a watch can reach the server later, with an
 * older `recorded_at`. The trigger therefore asks for notes since the newest note seen
 * minus a lookback window, and remembers the IDs seen inside that window so that each
 * note is emitted once. Notes recorded before the trigger was activated are never
 * emitted, so activating a workflow does not replay the history of the brain.
 */

export interface PollNote {
	id: string;
	recorded_at: string;
}

export interface PollState {
	/** Time of the first poll (ISO 8601). Older notes are never emitted. */
	startedAt?: string;
	/** Newest `recorded_at` seen so far (ISO 8601). */
	lastRecordedAt?: string;
	/** IDs of the notes seen inside the lookback window, with their `recorded_at`. */
	seen?: Record<string, string>;
}

/** Upper bound of remembered IDs, to keep the workflow static data small. */
export const MAX_SEEN_IDS = 500;

const time = (iso: string | undefined): number => {
	const value = iso ? Date.parse(iso) : NaN;
	return Number.isNaN(value) ? -Infinity : value;
};

/** True when the trigger has never stored a state (first poll after activation). */
export function isFirstPoll(state: PollState): boolean {
	return !state.startedAt;
}

/**
 * State stored by the first poll: every note returned now counts as seen,
 * and only notes recorded from now on will be emitted.
 */
export function initialState(notes: PollNote[], now: Date): PollState {
	const startedAt = now.toISOString();
	const { state } = selectNewNotes({ startedAt, lastRecordedAt: startedAt }, notes, 0);
	return state;
}

/** Value of the `since` query parameter for the next poll, or undefined on the first poll. */
export function sinceFor(state: PollState, lookbackMs: number): string | undefined {
	const last = time(state.lastRecordedAt);
	if (last === -Infinity) return undefined;
	const since = Math.max(time(state.startedAt), last - Math.max(0, lookbackMs));
	return new Date(since).toISOString();
}

/**
 * Compares the notes of a poll with the state.
 * Returns the notes not seen yet, oldest first, and the next state.
 */
export function selectNewNotes<T extends PollNote>(
	state: PollState,
	notes: T[],
	lookbackMs: number,
): { newNotes: T[]; state: PollState } {
	const seen: Record<string, string> = { ...(state.seen ?? {}) };
	const floor = time(state.startedAt);
	const newNotes = notes.filter(
		(note) => note.id && !(note.id in seen) && time(note.recorded_at) >= floor,
	);

	let last = time(state.lastRecordedAt);
	for (const note of notes) {
		seen[note.id] = note.recorded_at;
		last = Math.max(last, time(note.recorded_at));
	}

	const nextState: PollState = state.startedAt ? { startedAt: state.startedAt } : {};
	if (last !== -Infinity) {
		nextState.lastRecordedAt = new Date(last).toISOString();
		const cutoff = Math.max(floor, last - Math.max(0, lookbackMs));
		const kept = Object.entries(seen)
			.filter(([, recordedAt]) => time(recordedAt) >= cutoff)
			.sort((a, b) => time(b[1]) - time(a[1]))
			.slice(0, MAX_SEEN_IDS);
		nextState.seen = Object.fromEntries(kept);
	} else {
		nextState.seen = {};
	}

	newNotes.sort((a, b) => time(a.recorded_at) - time(b.recorded_at));
	return { newNotes, state: nextState };
}
