import { describe, expect, it } from 'vitest';

import {
	initialState,
	isFirstPoll,
	MAX_SEEN_IDS,
	selectNewNotes,
	sinceFor,
	type PollState,
} from '../nodes/DictamindTrigger/pollState';

const HOUR = 60 * 60 * 1000;
const note = (id: string, recorded_at: string) => ({ id, recorded_at, text: `note ${id}` });

describe('poll state', () => {
	it('detects the first poll and emits nothing from existing notes', () => {
		expect(isFirstPoll({})).toBe(true);
		const state = initialState(
			[note('a', '2026-12-22T09:00:00.000Z'), note('b', '2026-12-22T09:30:00.000Z')],
			new Date('2026-12-22T10:00:00.000Z'),
		);
		expect(isFirstPoll(state)).toBe(false);
		expect(state.startedAt).toBe('2026-12-22T10:00:00.000Z');
		expect(state.lastRecordedAt).toBe('2026-12-22T10:00:00.000Z');
		expect(sinceFor(state, 24 * HOUR)).toBe('2026-12-22T10:00:00.000Z');
	});

	it('remembers a note returned by the first poll with a future recorded_at', () => {
		const state = initialState(
			[note('a', '2026-12-22T10:05:00.000Z')],
			new Date('2026-12-22T10:00:00.000Z'),
		);
		const { newNotes } = selectNewNotes(state, [note('a', '2026-12-22T10:05:00.000Z')], HOUR);
		expect(newNotes).toEqual([]);
	});

	it('emits new notes once, oldest first', () => {
		let state = initialState([], new Date('2026-12-22T10:00:00.000Z'));
		const poll = [note('c', '2026-12-22T10:20:00.000Z'), note('b', '2026-12-22T10:10:00.000Z')];

		const first = selectNewNotes(state, poll, HOUR);
		expect(first.newNotes.map((n) => n.id)).toEqual(['b', 'c']);
		state = first.state;
		expect(state.lastRecordedAt).toBe('2026-12-22T10:20:00.000Z');

		// `since` is inclusive: the same notes come back and must not be emitted again.
		const second = selectNewNotes(state, poll, HOUR);
		expect(second.newNotes).toEqual([]);
	});

	it('catches a note synced late with an older recorded_at inside the lookback window', () => {
		let state = initialState([], new Date('2026-12-22T08:00:00.000Z'));
		state = selectNewNotes(state, [note('new', '2026-12-22T12:00:00.000Z')], 6 * HOUR).state;
		expect(sinceFor(state, 6 * HOUR)).toBe('2026-12-22T08:00:00.000Z');

		const late = note('late', '2026-12-22T09:00:00.000Z');
		const { newNotes } = selectNewNotes(
			state,
			[note('new', '2026-12-22T12:00:00.000Z'), late],
			6 * HOUR,
		);
		expect(newNotes.map((n) => n.id)).toEqual(['late']);
	});

	it('never emits notes recorded before activation', () => {
		const state = initialState([], new Date('2026-12-22T10:00:00.000Z'));
		const { newNotes } = selectNewNotes(
			state,
			[note('old', '2026-12-21T10:00:00.000Z')],
			48 * HOUR,
		);
		expect(newNotes).toEqual([]);
	});

	it('limits since to the activation time and to the lookback window', () => {
		const state: PollState = {
			startedAt: '2026-12-20T00:00:00.000Z',
			lastRecordedAt: '2026-12-22T12:00:00.000Z',
			seen: {},
		};
		expect(sinceFor(state, 2 * HOUR)).toBe('2026-12-22T10:00:00.000Z');
		expect(sinceFor(state, 0)).toBe('2026-12-22T12:00:00.000Z');
		expect(sinceFor({ ...state, startedAt: '2026-12-22T11:00:00.000Z' }, 24 * HOUR)).toBe(
			'2026-12-22T11:00:00.000Z',
		);
		expect(sinceFor({}, HOUR)).toBeUndefined();
	});

	it('forgets IDs outside the lookback window and caps the number of IDs', () => {
		let state = initialState([], new Date('2026-12-01T00:00:00.000Z'));
		state = selectNewNotes(state, [note('a', '2026-12-10T00:00:00.000Z')], HOUR).state;
		state = selectNewNotes(state, [note('b', '2026-12-11T00:00:00.000Z')], HOUR).state;
		expect(Object.keys(state.seen ?? {})).toEqual(['b']);

		const many = Array.from({ length: MAX_SEEN_IDS + 20 }, (_, i) =>
			note(`n${i}`, new Date(Date.parse('2026-12-12T00:00:00.000Z') + i * 1000).toISOString()),
		);
		state = selectNewNotes(state, many, 24 * HOUR).state;
		expect(Object.keys(state.seen ?? {})).toHaveLength(MAX_SEEN_IDS);
		expect(state.seen).toHaveProperty(`n${MAX_SEEN_IDS + 19}`);
	});

	it('compares dates with different time zone offsets', () => {
		let state = initialState([], new Date('2026-12-22T10:00:00.000Z'));
		state = selectNewNotes(state, [note('a', '2026-12-22T12:00:00+01:00')], HOUR).state;
		expect(state.lastRecordedAt).toBe('2026-12-22T11:00:00.000Z');
	});
});
