import type Database from "better-sqlite3";
import type { RegionGroup } from "./ids";

/** Facts about the whole corpus, computed once by the build because they need full scans. */
export type CorpusStats = {
  pages: number;
  collections: Record<string, { items: number; pages: number; yearFrom: number | null; yearTo: number | null; exampleItem: string }>;
  groups: RegionGroup[];
  hasImages: boolean;
};

export function computeStats(db: Database.Database): CorpusStats {
  const collections: CorpusStats["collections"] = {};
  const cols = db.prepare(`SELECT collection AS id, COUNT(*) AS items, MIN(year) AS yearFrom, MAX(year_end) AS yearTo,
    (SELECT COUNT(*) FROM pages p JOIN items i2 ON i2.id = p.item_id WHERE i2.collection = i.collection) AS pages
    FROM items i GROUP BY collection ORDER BY MIN(rowid)`).all() as any[];
  // An item from the middle: more typical than the first one.
  const example = db.prepare("SELECT id FROM items WHERE collection = ? ORDER BY rowid LIMIT 1 OFFSET ?");
  for (const { id, ...c } of cols) collections[id] = { ...c, exampleItem: (example.get(id, Math.floor(c.items / 2)) as { id: string }).id };
  return {
    pages: (db.prepare("SELECT COUNT(*) AS n FROM pages").get() as { n: number }).n,
    collections,
    groups: (db.prepare("SELECT DISTINCT grp FROM regions ORDER BY grp").all() as { grp: RegionGroup }[]).map((r) => r.grp),
    hasImages: !!db.prepare("SELECT 1 FROM pages WHERE image IS NOT NULL LIMIT 1").get(),
  };
}

const cache = new WeakMap<Database.Database, CorpusStats>();
export function getStats(db: Database.Database): CorpusStats {
  let s = cache.get(db);
  if (!s) {
    const row = db.prepare("SELECT json FROM stats").get() as { json: string } | undefined;
    s = row ? (JSON.parse(row.json) as CorpusStats) : computeStats(db);
    cache.set(db, s);
  }
  return s;
}
