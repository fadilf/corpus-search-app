import type Database from "better-sqlite3";
import { getDb } from "./db";
import { getStats } from "./stats";
import { parseQuery } from "./query";
import { REGION_GROUPS, type RegionGroup } from "./ids";

export type Sort = "relevance" | "oldest" | "newest";

export type SearchParams = {
  q: string;
  collections?: string[];
  yearFrom?: number;
  yearTo?: number;
  groups?: RegionGroup[];
  sort?: Sort;
  page?: number; // 1-based
  pageSize?: number;
};

/** A snippet as alternating plain/matched segments, so the UI never renders HTML from the index. */
export type Snippet = { text: string; match: boolean }[];
export type Box = { x0: number; y0: number; x1: number; y1: number };

export type RegionHit = { id: string; cls: string; grp: RegionGroup; box: Box | null; snippet: Snippet };

export type PageHit = {
  pageId: string;
  itemId: string;
  collection: string;
  title: string;
  date: string | null;
  page: number;
  pageLabel: string | null;
  numPages: number;
  sourceUrl: string | null;
  hasImage: boolean;
  renderW: number | null;
  renderH: number | null;
  /** Number of matching regions on the page. */
  matchCount: number;
  /** Best-matching regions, best first (up to MAX_REGIONS). */
  regions: RegionHit[];
  /** Every matching region that has a box, for drawing on the thumbnail. */
  boxes: Box[];
};

export type SearchResult =
  | {
      ok: true;
      totalPages: number;
      results: PageHit[];
      facets: { collections: Record<string, number>; decades: { decade: number; pages: number }[] };
      tookMs: number;
    }
  | { ok: false; error: string };

const MAX_REGIONS = 4;
/** Searches whose rarest required term matches more regions than this are refused as too broad. */
const MAX_REGION_HITS = 400_000;
const START = "\u0001";
const END = "\u0002";

type ItemMeta = { id: string; collection: string; title: string; date: string | null; year: number | null; yearEnd: number | null; numPages: number; sourceUrl: string | null };
const itemCache = new WeakMap<Database.Database, Map<string, ItemMeta>>();
function items(db: Database.Database): Map<string, ItemMeta> {
  let m = itemCache.get(db);
  if (!m) {
    m = new Map();
    for (const r of db.prepare("SELECT id, collection, title, date, year, year_end, num_pages, source_url FROM items").all() as any[])
      m.set(r.id, { id: r.id, collection: r.collection, title: r.title, date: r.date, year: r.year, yearEnd: r.year_end, numPages: r.num_pages, sourceUrl: r.source_url });
    itemCache.set(db, m);
  }
  return m;
}

function parseSnippet(s: string): Snippet {
  const out: Snippet = [];
  for (const part of s.split(START)) {
    const [matched, rest] = part.includes(END) ? part.split(END) : [null, part];
    if (matched) out.push({ text: matched, match: true });
    if (rest) out.push({ text: rest, match: false });
  }
  return out;
}

const pageNumOf = (pageId: string) => Number(pageId.slice(pageId.lastIndexOf(".p") + 2));

export function search(p: SearchParams, db: Database.Database = getDb()): SearchResult {
  const t0 = performance.now();
  const parsed = parseQuery(p.q ?? "");
  if (!parsed.ok) return parsed;
  const pageSize = Math.min(Math.max(p.pageSize ?? 20, 1), 100);
  const pageNum = Math.max(p.page ?? 1, 1);
  const known = Object.keys(getStats(db).collections);
  const cols = new Set((p.collections ?? []).filter((c) => known.includes(c)));
  // An explicit but empty selection (e.g. every box unticked) matches nothing.
  const colOk = (c: string) => (cols.size === 0 ? p.collections === undefined : cols.has(c));
  // An item dated with a range matches if any of its years do.
  const yearOk = (m: ItemMeta) => (p.yearFrom == null || (m.yearEnd != null && m.yearEnd >= p.yearFrom)) && (p.yearTo == null || (m.year != null && m.year <= p.yearTo));
  const grps = (p.groups ?? []).filter((g) => REGION_GROUPS.includes(g));
  const grpSql = p.groups !== undefined && grps.length === 0 ? " AND 0"
    : grps.length && grps.length < REGION_GROUPS.length ? ` AND r.grp IN (${grps.map(() => "?").join(",")})` : "";
  const grpParams = grpSql ? grps : [];

  const count = db.prepare("SELECT COUNT(*) AS n FROM regions_fts WHERE regions_fts MATCH ?");
  const rarest = Math.min(...parsed.groups.map((g) => (count.get(g) as { n: number }).n));
  if (rarest > MAX_REGION_HITS) {
    return { ok: false, error: `“${parsed.terms.join(" ")}” appears almost everywhere. Add a more specific word or a phrase in quotes.` };
  }

  try {
    // Page-level AND and NOT: every group must match somewhere on the page; no exclusion may.
    const pageFilters: string[] = [];
    const pageParams: string[] = [];
    if (parsed.groups.length > 1) for (const g of parsed.groups) {
      pageFilters.push(" AND r.page_id IN (SELECT r2.page_id FROM regions_fts f2 JOIN regions r2 ON r2.rowid = f2.rowid WHERE f2.regions_fts MATCH ?)");
      pageParams.push(g);
    }
    for (const n of parsed.negatives) {
      pageFilters.push(" AND r.page_id NOT IN (SELECT r2.page_id FROM regions_fts f2 JOIN regions r2 ON r2.rowid = f2.rowid WHERE f2.regions_fts MATCH ?)");
      pageParams.push(n);
    }
    const whereSql = `regions_fts MATCH ?${grpSql}${pageFilters.join("")}`;
    const whereParams = [parsed.any, ...grpParams, ...pageParams];

    // One scan of the index; filtering, facets and ranking happen here.
    const rows = db.prepare(`SELECT r.page_id, r.item_id, bm25(regions_fts)
      FROM regions_fts JOIN regions r ON r.rowid = regions_fts.rowid WHERE ${whereSql}`).raw().all(...whereParams) as [string, string, number][];

    const meta = items(db);
    type Agg = { pageId: string; itemId: string; n: number; best: number };
    const pages = new Map<string, Agg>();
    const colFacet = new Map<string, Set<string>>();
    const decFacet = new Map<number, Set<string>>();
    for (const [pageId, itemId, score] of rows) {
      const item = meta.get(itemId)!, { collection, year } = item;
      const cOk = colOk(collection), yOk = yearOk(item);
      if (yOk) (colFacet.get(collection) ?? colFacet.set(collection, new Set()).get(collection)!).add(pageId);
      if (cOk && year != null) { const d = Math.floor(year / 10) * 10; (decFacet.get(d) ?? decFacet.set(d, new Set()).get(d)!).add(pageId); }
      if (!cOk || !yOk) continue;
      const a = pages.get(pageId);
      if (a) { a.n++; if (score < a.best) a.best = score; } else pages.set(pageId, { pageId, itemId, n: 1, best: score });
    }

    const byDate = (a: Agg, b: Agg) => (meta.get(a.itemId)!.date ?? "").localeCompare(meta.get(b.itemId)!.date ?? "") || a.itemId.localeCompare(b.itemId) || pageNumOf(a.pageId) - pageNumOf(b.pageId);
    const all = [...pages.values()];
    if (p.sort === "oldest") all.sort(byDate);
    else if (p.sort === "newest") all.sort((a, b) => -byDate(a, b) || pageNumOf(a.pageId) - pageNumOf(b.pageId));
    else all.sort((a, b) => a.best - b.best || byDate(a, b)); // bm25: lower is better
    const slice = all.slice((pageNum - 1) * pageSize, pageNum * pageSize);

    const results: PageHit[] = [];
    if (slice.length) {
      const ids = slice.map((s) => s.pageId);
      const ph = ids.map(() => "?").join(",");
      const pageRows = new Map((db.prepare(`SELECT id, page, label, image, render_w, render_h FROM pages WHERE id IN (${ph})`).all(...ids) as any[]).map((r) => [r.id, r]));
      const byPage = new Map<string, PageHit>();
      for (const s of slice) {
        const m = meta.get(s.itemId)!, pr = pageRows.get(s.pageId);
        const hit: PageHit = {
          pageId: s.pageId, itemId: s.itemId, collection: m.collection, title: m.title, date: m.date,
          page: pr.page, pageLabel: pr.label, numPages: m.numPages, sourceUrl: m.sourceUrl, hasImage: pr.image != null, renderW: pr.render_w, renderH: pr.render_h,
          matchCount: s.n, regions: [], boxes: [],
        };
        byPage.set(s.pageId, hit);
        results.push(hit);
      }
      const regionRows = db.prepare(`
        SELECT r.id, r.page_id, r.cls, r.grp, r.x0, r.y0, r.x1, r.y1,
               snippet(regions_fts, 0, '${START}', '${END}', '…', 40) AS snip
        FROM regions_fts JOIN regions r ON r.rowid = regions_fts.rowid
        WHERE regions_fts MATCH ? AND r.page_id IN (${ph})${grpSql}
        ORDER BY bm25(regions_fts)`).all(parsed.any, ...ids, ...grpParams) as any[];
      for (const r of regionRows) {
        const hit = byPage.get(r.page_id)!;
        const box = r.x0 == null ? null : { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 };
        if (box) hit.boxes.push(box);
        if (hit.regions.length < MAX_REGIONS) hit.regions.push({ id: r.id, cls: r.cls, grp: r.grp, box, snippet: parseSnippet(r.snip) });
      }
    }

    const collections = Object.fromEntries(known.map((c) => [c, colFacet.get(c)?.size ?? 0]));
    return {
      ok: true,
      totalPages: all.length,
      results,
      facets: { collections, decades: [...decFacet].map(([decade, s]) => ({ decade, pages: s.size })).sort((a, b) => a.decade - b.decade) },
      tookMs: Math.round(performance.now() - t0),
    };
  } catch (e: any) {
    if (String(e?.message).includes("fts5")) return { ok: false, error: "That search couldn't be understood. Try simpler terms." };
    throw e;
  }
}
