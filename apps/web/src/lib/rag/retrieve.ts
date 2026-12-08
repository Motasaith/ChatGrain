import {
  and,
  cosineDistance,
  desc,
  eq,
  isNotNull,
  sql,
} from "drizzle-orm";
import { db } from "@/lib/db/client";
import { chunks, documents, sources } from "@/lib/db/schema";
import { logger } from "@/lib/observability/logger";
import { traceRetrieval } from "@/lib/observability/request-context";
import { embedText } from "./embeddings";
import {
  retrievalQueryTerms,
  siteStopWords,
  termWeights,
  weightedOverlap,
} from "./query-terms";
import { sharedTitleSegmentStripper, titlePrecision } from "./title";

export type RetrievalHit = {
  chunkId: string;
  documentId: string;
  content: string;
  title: string;
  url?: string;
  vectorScore: number;
  keywordScore: number;
  score: number;
  position: number;
  lexicalScore: number;
  titleScore: number;
  /** Share of the title the query accounts for; separates exact from padded. */
  titlePrecision: number;
  rankScore: number;
};

/**
 * The site's own vocabulary, cached per agent.
 *
 * Fetching the source roots on every message would add a query to a path that
 * already runs an embedding plus three searches, and a site's domain changes
 * about never.
 */
const siteWordCache = new Map<string, { words: Set<string>; expiresAt: number }>();
const SITE_WORD_TTL_MS = 5 * 60_000;

export function clearSiteWordCache() {
  siteWordCache.clear();
}

async function agentSiteWords(agentId: string) {
  const cached = siteWordCache.get(agentId);
  if (cached && cached.expiresAt > Date.now()) return cached.words;
  const rows = await db
    .select({ rootUrl: sources.rootUrl })
    .from(sources)
    .where(eq(sources.agentId, agentId));
  const words = siteStopWords(
    rows.map((row) => row.rootUrl).filter((url): url is string => Boolean(url)),
  );
  siteWordCache.set(agentId, {
    words,
    expiresAt: Date.now() + SITE_WORD_TTL_MS,
  });
  return words;
}

export async function findLatestIndexedLink(agentId: string) {
  const rows = await db
    .select({
      chunkId: chunks.id,
      content: chunks.content,
      title: documents.title,
      url: documents.canonicalUrl,
      metadata: documents.metadata,
      fetchedAt: documents.fetchedAt,
      rootUrl: sources.rootUrl,
    })
    .from(documents)
    .innerJoin(
      chunks,
      and(eq(chunks.documentId, documents.id), eq(chunks.position, 0)),
    )
    .innerJoin(sources, eq(sources.id, documents.sourceId))
    .where(
      and(
        eq(chunks.agentId, agentId),
        isNotNull(documents.canonicalUrl),
      ),
    )
    .limit(20_000);
  if (!rows.length) return null;

  const published = rows
    .map((row) => ({
      row,
      value: Date.parse(String(row.metadata?.publishedAt ?? "")),
    }))
    .filter((item) => Number.isFinite(item.value))
    .sort((a, b) => b.value - a.value);
  const numeric = rows
    .map((row) => ({
      row,
      value: Number(row.metadata?.sortValue),
    }))
    .filter((item) => Number.isFinite(item.value))
    .sort((a, b) => b.value - a.value);
  const crawled = rows
    .filter((row) => row.url !== row.rootUrl)
    .map((row) => ({
      row,
      value: Number(row.metadata?.crawlOrder),
    }))
    .filter((item) => Number.isFinite(item.value))
    .sort((a, b) => a.value - b.value);
  const selected =
    published[0]?.row ??
    numeric[0]?.row ??
    crawled[0]?.row ??
    rows.sort((a, b) => b.fetchedAt.getTime() - a.fetchedAt.getTime())[0];
  if (!selected?.url) return null;
  return {
    chunkId: selected.chunkId,
    title: selected.title,
    url: selected.url,
    excerpt: selected.content.slice(0, 260),
  };
}

export async function hybridRetrieve(
  agentId: string,
  query: string,
  limit = 6,
): Promise<RetrievalHit[]> {
  const startedAt = performance.now();
  // The embedding and the site vocabulary are independent, and the cached
  // lookup usually resolves instantly, so neither should wait on the other.
  const [embedding, siteWords] = await Promise.all([
    embedText(query, "query"),
    agentSiteWords(agentId),
  ]);
  const queryTerms = retrievalQueryTerms(query, { siteWords });
  const keywordQuery = queryTerms.length
    ? queryTerms.join(" OR ")
    : query;
  const vectorSimilarity =
    sql<number>`1 - (${cosineDistance(chunks.embedding, embedding)})`;
  const keywordRank = sql<number>`
    ts_rank_cd(
      setweight(to_tsvector('english', coalesce(${documents.title}, '')), 'A')
      ||
      setweight(to_tsvector('english', ${chunks.content}), 'B'),
      websearch_to_tsquery('english', ${keywordQuery})
    )
    + case when ${chunks.position} = 0 then 0.08 else 0 end
    - case
        when ${chunks.content} ~* '(isbn|retrieved [0-9]|archived from|bibliography|references)'
        then 2.0
        else 0
      end
  `;
  const titleKeywordRank = sql<number>`
    ts_rank_cd(
      setweight(to_tsvector('english', coalesce(${documents.title}, '')), 'A'),
      websearch_to_tsquery('english', ${keywordQuery})
    )
  `;

  const [vectorRows, keywordRows, titleRows] = await Promise.all([
    db
      .select({
        chunkId: chunks.id,
        documentId: chunks.documentId,
        content: chunks.content,
        metadata: chunks.metadata,
        title: documents.title,
        url: documents.canonicalUrl,
        score: vectorSimilarity,
        position: chunks.position,
      })
      .from(chunks)
      .innerJoin(documents, eq(documents.id, chunks.documentId))
      .where(
        and(eq(chunks.agentId, agentId), isNotNull(chunks.embedding)),
      )
      .orderBy(desc(vectorSimilarity))
      .limit(40),
    db
      .select({
        chunkId: chunks.id,
        documentId: chunks.documentId,
        content: chunks.content,
        metadata: chunks.metadata,
        title: documents.title,
        url: documents.canonicalUrl,
        score: keywordRank,
        position: chunks.position,
      })
      .from(chunks)
      .innerJoin(documents, eq(documents.id, chunks.documentId))
      .where(
        and(
          eq(chunks.agentId, agentId),
          sql`(
            setweight(to_tsvector('english', coalesce(${documents.title}, '')), 'A')
            ||
            setweight(to_tsvector('english', ${chunks.content}), 'B')
          ) @@ websearch_to_tsquery('english', ${keywordQuery})`,
        ),
      )
      .orderBy(desc(keywordRank))
      .limit(40),
    db
      .select({
        chunkId: chunks.id,
        documentId: chunks.documentId,
        content: chunks.content,
        metadata: chunks.metadata,
        title: documents.title,
        url: documents.canonicalUrl,
        score: titleKeywordRank,
        position: chunks.position,
      })
      .from(chunks)
      .innerJoin(documents, eq(documents.id, chunks.documentId))
      .where(
        and(
          eq(chunks.agentId, agentId),
          eq(chunks.position, 0),
          sql`to_tsvector('english', coalesce(${documents.title}, ''))
            @@ websearch_to_tsquery('english', ${keywordQuery})`,
        ),
      )
      .orderBy(desc(titleKeywordRank))
      .limit(30),
  ]);

  const combined = new Map<string, RetrievalHit>();
  vectorRows.forEach((row, index) => {
    combined.set(row.chunkId, {
      chunkId: row.chunkId,
      documentId: row.documentId,
      content: row.content,
      title: row.title,
      url: row.url ?? undefined,
      vectorScore: Number(row.score ?? 0),
      keywordScore: 0,
      score: 1 / (60 + index + 1),
      position: row.position,
      lexicalScore: 0,
      titleScore: 0,
      titlePrecision: 0,
      rankScore: 0,
    });
  });
  keywordRows.forEach((row, index) => {
    const existing = combined.get(row.chunkId);
    if (existing) {
      existing.keywordScore = Number(row.score ?? 0);
      existing.score += 1 / (60 + index + 1);
    } else {
      combined.set(row.chunkId, {
        chunkId: row.chunkId,
        documentId: row.documentId,
        content: row.content,
        title: row.title,
        url: row.url ?? undefined,
        vectorScore: 0,
        keywordScore: Number(row.score ?? 0),
        score: 1 / (60 + index + 1),
        position: row.position,
        lexicalScore: 0,
        titleScore: 0,
        titlePrecision: 0,
        rankScore: 0,
      });
    }
  });
  titleRows.forEach((row, index) => {
    const existing = combined.get(row.chunkId);
    if (existing) {
      existing.keywordScore = Math.max(
        existing.keywordScore,
        Number(row.score ?? 0),
      );
      existing.score += 1 / (60 + index + 1);
    } else {
      combined.set(row.chunkId, {
        chunkId: row.chunkId,
        documentId: row.documentId,
        content: row.content,
        title: row.title,
        url: row.url ?? undefined,
        vectorScore: 0,
        keywordScore: Number(row.score ?? 0),
        score: 1 / (60 + index + 1),
        position: row.position,
        lexicalScore: 0,
        titleScore: 0,
        titlePrecision: 0,
        rankScore: 0,
      });
    }
  });

  // Identical text wins identical scores, so duplicates arrive adjacent and
  // each one displaces a different page from the evidence the model reads.
  // Deduplicate on content rather than chunk id: the copies are separate rows.
  const byContent = new Map<string, RetrievalHit>();
  for (const hit of combined.values()) {
    const key = `${hit.documentId}:${hit.content.replace(/\s+/g, " ").trim()}`;
    const existing = byContent.get(key);
    if (!existing || hit.score > existing.score) byContent.set(key, hit);
  }

  // Term weights from the pages in the pool: a word on every candidate page
  // says nothing about which one is right.
  const pool = [...byContent.values()];
  const pages = new Map<string, string>();
  for (const hit of pool) {
    const text = pages.get(hit.documentId);
    pages.set(hit.documentId, text ? `${text} ${hit.content}` : `${hit.title} ${hit.content}`);
  }
  const weights = termWeights(queryTerms, [...pages.values()]);
  const pageName = sharedTitleSegmentStripper(pool.map((hit) => hit.title));
  for (const hit of pool) {
    hit.lexicalScore = weightedOverlap(
      `${hit.title} ${hit.content}`.toLowerCase(),
      queryTerms,
      weights,
    );
    // The site name the CMS appends to every title is not part of what the
    // page is about: "first lesson" matched every page of "Ladies First
    // Driving School".
    hit.titleScore = weightedOverlap(
      pageName(hit.title).toLowerCase(),
      queryTerms,
      weights,
    );
    hit.titlePrecision = titlePrecision(hit.title, queryTerms);
  }

  // ts_rank_cd rewards repetition of any query word, however common. Asked
  // for opening hours, thirty course pages that each say "hours" a dozen
  // times all scored the maximum, while the contact page, the only one with
  // "Office Hours: Mon-Sun", was not in the keyword results at all and ranked
  // 48th despite the best vector and lexical scores. The keyword bonus now
  // counts in proportion to how much of the query's distinctive wording the
  // passage holds, relative to the best passage in the pool.
  const bestLexical = Math.max(0, ...pool.map((hit) => hit.lexicalScore));
  const ranked = pool
    .map((hit) => {
      const keyword =
        hit.keywordScore > 0
          ? Math.min(hit.keywordScore, 1) *
            (bestLexical > 0 ? hit.lexicalScore / bestLexical : 1)
          : Math.max(-1, hit.keywordScore);
      hit.rankScore =
        hit.vectorScore * 0.45 +
        keyword * 0.35 +
        hit.lexicalScore * 0.25 +
        hit.titleScore * 0.9 +
        // Without this, "Time Calculator" and "Screen Time Calculator" are
        // indistinguishable for the query "time calculator", and whichever
        // page is longer wins on cover density instead. Scaled by how much of
        // the query the title holds, so "5 HOURS PACKAGE" does not earn a
        // quarter of this for sharing the word "hours" with "opening hours".
        hit.titlePrecision * Math.min(1, hit.titleScore * 2) * 0.35 +
        (hit.position === 0 && hit.keywordScore > 0 ? 0.05 : 0);
      return hit;
    })
    .sort(
      (a, b) => b.rankScore - a.rankScore || b.score - a.score,
    )
    .slice(0, limit);

  const ms = performance.now() - startedAt;
  traceRetrieval({ query, terms: queryTerms, ms, hits: ranked });
  // Debug, because it runs for every message; turn it on with LOG_LEVEL=debug
  // while chasing a wrong answer. A slow search is worth seeing at any level.
  const summary = {
    agentId,
    terms: queryTerms,
    candidates: pool.length,
    returned: ranked.length,
    ms: Math.round(ms),
    top: ranked.slice(0, 3).map((hit) => ({
      title: hit.title.slice(0, 80),
      rank: Math.round(hit.rankScore * 1000) / 1000,
    })),
  };
  if (ms > 3_000) logger.warn(summary, "Retrieval was slow");
  else logger.debug(summary, "Retrieval finished");
  return ranked;
}
