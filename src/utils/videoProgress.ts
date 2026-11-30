export type WatchRange = { start: number; end: number };

export const MAX_ACCEPTED_SEGMENT_SECONDS = 12;

export function normalizeRange(range: WatchRange, duration: number): WatchRange | null {
  if (!Number.isFinite(range.start) || !Number.isFinite(range.end)) return null;
  const start = Math.max(0, Math.min(range.start, range.end));
  const end = Math.min(duration, Math.max(range.start, range.end));
  if (end - start < 0.25) return null;
  if (end - start > MAX_ACCEPTED_SEGMENT_SECONDS) return null;
  return { start, end };
}

export function mergeRanges(ranges: WatchRange[]): WatchRange[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const merged: WatchRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (!last || range.start > last.end + 0.35) {
      merged.push({ ...range });
    } else {
      last.end = Math.max(last.end, range.end);
    }
  }
  return merged;
}

export function watchedCoverage(ranges: WatchRange[], duration: number): { seconds: number; ratio: number } {
  if (!(duration > 0)) return { seconds: 0, ratio: 0 };
  const seconds = mergeRanges(ranges).reduce((sum, range) => sum + (range.end - range.start), 0);
  return { seconds, ratio: Math.min(1, seconds / duration) };
}
