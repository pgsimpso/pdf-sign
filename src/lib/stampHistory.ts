import type { PlacedStamp } from '../types';

export const MAX_HISTORY_ENTRIES = 30;

export interface StampHistoryState {
  past: PlacedStamp[][];
  future: PlacedStamp[][];
}

export function cloneStamps(stamps: ReadonlyArray<PlacedStamp>): PlacedStamp[] {
  return stamps.map((s) => ({ ...s, rect: { ...s.rect } }));
}

export function createEmptyHistory(): StampHistoryState {
  return { past: [], future: [] };
}

export function pushHistorySnapshot(
  state: StampHistoryState,
  currentStamps: ReadonlyArray<PlacedStamp>,
  maxEntries = MAX_HISTORY_ENTRIES
): StampHistoryState {
  const snapshot = cloneStamps(currentStamps);
  const nextPast = [...state.past, snapshot].slice(-maxEntries);
  return { past: nextPast, future: [] };
}

export function undoHistory(
  state: StampHistoryState,
  currentStamps: ReadonlyArray<PlacedStamp>,
  maxEntries = MAX_HISTORY_ENTRIES
): { history: StampHistoryState; stamps: PlacedStamp[] } | null {
  if (state.past.length === 0) return null;
  const previous = state.past[state.past.length - 1];
  const nextPast = state.past.slice(0, -1);
  const nextFuture = [...state.future, cloneStamps(currentStamps)].slice(-maxEntries);
  return {
    history: { past: nextPast, future: nextFuture },
    stamps: cloneStamps(previous),
  };
}

export function redoHistory(
  state: StampHistoryState,
  currentStamps: ReadonlyArray<PlacedStamp>,
  maxEntries = MAX_HISTORY_ENTRIES
): { history: StampHistoryState; stamps: PlacedStamp[] } | null {
  if (state.future.length === 0) return null;
  const next = state.future[state.future.length - 1];
  const nextFuture = state.future.slice(0, -1);
  const nextPast = [...state.past, cloneStamps(currentStamps)].slice(-maxEntries);
  return {
    history: { past: nextPast, future: nextFuture },
    stamps: cloneStamps(next),
  };
}
