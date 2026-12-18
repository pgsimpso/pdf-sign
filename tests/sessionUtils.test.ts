import { describe, it, expect } from 'vitest';
import { filterRestorableStamps, formatRelativeTime, formatSessionMeta, upsertSessionSummary } from '../src/lib/sessionUtils';
import type { PlacedStamp, SessionSummary } from '../src/types';

describe('sessionUtils', () => {
  it('filters out empty custom text stamps while preserving signatures, initials, dates, and non-empty text', () => {
    const stamps: PlacedStamp[] = [
      { id: '1', pageIndex: 0, kind: 'signature', rect: { x: 0, y: 0, width: 0.2, height: 0.05 }, signatureDataUrl: 'data:image/png;base64,abc' },
      { id: '2', pageIndex: 0, kind: 'text', rect: { x: 0, y: 0, width: 0.2, height: 0.03 }, text: '   ' },
      { id: '3', pageIndex: 0, kind: 'text', rect: { x: 0, y: 0, width: 0.2, height: 0.03 }, text: 'Hello' },
      { id: '4', pageIndex: 0, kind: 'date', rect: { x: 0, y: 0, width: 0.16, height: 0.03 }, text: '12/18/2026' },
    ];
    expect(filterRestorableStamps(stamps).map((s) => s.id)).toEqual(['1', '3', '4']);
  });

  it('formats relative timestamps cleanly', () => {
    const now = Date.parse('2026-12-18T15:00:00.000Z');
    expect(formatRelativeTime('2026-12-18T14:59:30.000Z', now)).toBe('Just now');
    expect(formatRelativeTime('2026-12-18T14:55:00.000Z', now)).toBe('5m ago');
    expect(formatRelativeTime('2026-12-18T12:00:00.000Z', now)).toBe('3h ago');
    expect(formatRelativeTime('2026-12-17T12:00:00.000Z', now)).toBe('Yesterday');
    expect(formatRelativeTime('2026-12-14T12:00:00.000Z', now)).toBe('4d ago');
  });

  it('formats compact session metadata and upserts summaries sorted newest-first', () => {
    const now = Date.parse('2026-12-18T15:00:00.000Z');
    const s1: SessionSummary = {
      id: 'a',
      fileName: 'One.pdf',
      pageCount: 1,
      stampCount: 1,
      createdAt: '2026-12-18T14:00:00.000Z',
      updatedAt: '2026-12-18T14:58:00.000Z',
      hasUnsavedChanges: true,
    };
    const s2: SessionSummary = {
      id: 'b',
      fileName: 'Two.pdf',
      pageCount: 4,
      stampCount: 3,
      createdAt: '2026-12-18T14:30:00.000Z',
      updatedAt: '2026-12-18T14:59:40.000Z',
      hasUnsavedChanges: false,
      lastExportedAt: '2026-12-18T14:59:40.000Z',
    };

    expect(formatSessionMeta(s1, now)).toBe('1 item · 1 page · 2m ago');
    expect(formatSessionMeta(s2, now)).toBe('3 items · 4 pages · Just now');

    const merged = upsertSessionSummary([s1], s2);
    expect(merged.map((s) => s.id)).toEqual(['b', 'a']);

    const updatedS1 = { ...s1, updatedAt: '2026-12-18T15:00:00.000Z' };
    expect(upsertSessionSummary(merged, updatedS1).map((s) => s.id)).toEqual(['a', 'b']);
  });
});
