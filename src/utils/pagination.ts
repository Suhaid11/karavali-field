export interface CursorPage<T extends { id: string }, TCursor> {
  items: T[];
  lastCursor: TCursor | null;
  hasMore: boolean;
}

export interface PaginatedLoadResult<T extends { id: string }> {
  items: T[];
  pagesFetched: number;
  truncated: boolean;
}

export interface PaginatedLoadOptions<T extends { id: string }, TCursor> {
  pageSize?: number;
  maxPages?: number;
  fetchPage: (cursor: TCursor | null, pageSize: number) => Promise<CursorPage<T, TCursor>>;
  onProgress?: (progress: { loaded: number; pagesFetched: number }) => void;
}

export const DEFAULT_PAGINATION_PAGE_SIZE = 250;
export const DEFAULT_PAGINATION_MAX_PAGES = 80; // Up to 20,000 docs per collection before explicit truncation warning

/**
 * Fetches all pages deterministically using caller-supplied cursor pagination.
 * Deduplicates by record `id` so overlapping or retried cursor reads never double-count.
 * If `maxPages` is reached while `hasMore` is still true, sets `truncated: true`
 * so the UI never displays partial financial totals as final.
 */
export async function fetchAllCursorPages<T extends { id: string }, TCursor>(
  options: PaginatedLoadOptions<T, TCursor>,
): Promise<PaginatedLoadResult<T>> {
  const pageSize = Math.max(1, Math.min(options.pageSize ?? DEFAULT_PAGINATION_PAGE_SIZE, 1000));
  const maxPages = Math.max(1, options.maxPages ?? DEFAULT_PAGINATION_MAX_PAGES);

  const byId = new Map<string, T>();
  let cursor: TCursor | null = null;
  let pagesFetched = 0;
  let truncated = false;

  while (pagesFetched < maxPages) {
    const page = await options.fetchPage(cursor, pageSize);
    pagesFetched += 1;

    for (const item of page.items) {
      byId.set(item.id, item);
    }

    options.onProgress?.({ loaded: byId.size, pagesFetched });

    if (!page.hasMore || page.items.length === 0 || page.lastCursor === null) {
      return {
        items: Array.from(byId.values()),
        pagesFetched,
        truncated: false,
      };
    }

    // Defensive guard against stuck cursors that would otherwise loop infinitely.
    if (cursor !== null && page.lastCursor === cursor) {
      truncated = true;
      break;
    }

    cursor = page.lastCursor;
  }

  if (pagesFetched >= maxPages) {
    truncated = true;
  }

  return {
    items: Array.from(byId.values()),
    pagesFetched,
    truncated,
  };
}

/**
 * Merges base paginated records with newer live-listener records by `id`,
 * keeping the copy with the greater `updatedAtMs` when both exist.
 */
export function mergeRecordsById<T extends { id: string; updatedAtMs: number }>(
  baseRecords: T[],
  liveRecords: T[],
): T[] {
  const merged = new Map<string, T>();
  for (const item of baseRecords) {
    merged.set(item.id, item);
  }
  for (const item of liveRecords) {
    const prev = merged.get(item.id);
    if (!prev || item.updatedAtMs >= prev.updatedAtMs) {
      merged.set(item.id, item);
    }
  }
  return Array.from(merged.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
}
