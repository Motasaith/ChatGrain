/**
 * Which previously indexed pages a finished crawl should delete.
 *
 * The rule used to be "anything this run did not index", which treated a page
 * that timed out, returned a 500 or was never reached because the site
 * stopped answering exactly like a page removed from the site. One bad night
 * on the customer's host could wipe most of an index, and the agent then told
 * visitors it knew nothing about pages that were still live.
 *
 * Now a page is deleted only on evidence that it is gone: the run reached it
 * and it was not found, redirected away, excluded, or no longer has content
 * worth indexing; or the run finished normally and never came across it.
 * Anything this run could not settle keeps its last good copy.
 */
export function staleDocumentIds({
  existing,
  keptIds,
  crawledUrls,
  retryableUrls,
  attemptedUrls,
  stoppedEarly,
  partialRun,
}: {
  existing: Array<{ id: string; canonicalUrl: string | null }>;
  /** Unchanged pages this run claimed instead of re-embedding. */
  keptIds: Set<string>;
  /** Pages indexed this run; their old rows were already replaced. */
  crawledUrls: Set<string>;
  /** URLs that failed for a reason that may pass: timeouts, 5xx, rate limits. */
  retryableUrls: Set<string>;
  /** Every URL this run reported anything about. */
  attemptedUrls: Set<string>;
  /** The circuit breaker ended the run, so unreached URLs prove nothing. */
  stoppedEarly: boolean;
  /** A run over a subset (retrying failed pages), which proves nothing about the rest. */
  partialRun: boolean;
}) {
  if (partialRun) return [];
  return existing
    .filter((document) => {
      if (keptIds.has(document.id)) return false;
      const url = document.canonicalUrl ?? "";
      if (crawledUrls.has(url)) return false;
      if (retryableUrls.has(url)) return false;
      if (stoppedEarly && !attemptedUrls.has(url)) return false;
      return true;
    })
    .map((document) => document.id);
}

/**
 * Inventory rows worth another attempt: failures and refusals, not pages
 * skipped on purpose (robots.txt, excluded paths), which would only be
 * skipped again.
 */
export function isRetryableInventoryRow(row: { outcome: string; reason: string | null; selected: boolean }) {
  if (!row.selected) return false;
  if (row.outcome === "failed") return true;
  return row.outcome === "blocked" && !/^Skipped/i.test(row.reason ?? "");
}
