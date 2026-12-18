import type { PlacedStamp, SessionSummary } from '../types';

export function filterRestorableStamps(stamps: PlacedStamp[]): PlacedStamp[] {
  return stamps.filter((stamp) => stamp.kind !== 'text' || Boolean(stamp.text?.trim()));
}

export function formatRelativeTime(isoTimestamp: string, nowMs: number = Date.now()): string {
  const thenMs = Date.parse(isoTimestamp);
  if (!Number.isFinite(thenMs)) return 'Recently';
  const diffSec = Math.max(0, Math.floor((nowMs - thenMs) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  const d = new Date(thenMs);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatSessionMeta(session: SessionSummary, nowMs?: number): string {
  const items = session.stampCount === 1 ? '1 item' : `${session.stampCount} items`;
  const pages = session.pageCount === 1 ? '1 page' : `${session.pageCount} pages`;
  const when = formatRelativeTime(session.updatedAt, nowMs);
  return `${items} · ${pages} · ${when}`;
}

export function upsertSessionSummary(list: SessionSummary[], next: SessionSummary, maxItems = 10): SessionSummary[] {
  const filtered = list.filter((s) => s.id !== next.id);
  return [next, ...filtered]
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, maxItems);
}
