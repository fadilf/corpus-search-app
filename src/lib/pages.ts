import { getDb } from "./db";
import { parsePageId, parseRegionId, type RegionGroup } from "./ids";

export type PageMeta = {
  id: string;
  itemId: string;
  collection: string;
  title: string;
  date: string | null;
  page: number;
  /** Printed page number, when it differs from `page`. */
  pageLabel: string | null;
  numPages: number;
  sourceUrl: string | null;
  rights: string | null;
  fields: Record<string, string | string[]>;
  /** Key of the page's PDF or image; null for text-only pages. */
  image: string | null;
  renderW: number | null;
  renderH: number | null;
  ocrModel: string | null;
};

export type RegionRow = {
  id: string; idx: number; cls: string; grp: RegionGroup;
  x0: number | null; y0: number | null; x1: number | null; y1: number | null; text: string;
};

export function getPage(pageId: string): PageMeta | null {
  if (!parsePageId(pageId)) return null;
  const r = getDb().prepare(`
    SELECT p.id, p.item_id, p.page, p.label, p.image, p.render_w, p.render_h, p.ocr_model,
           i.collection, i.title, i.date, i.num_pages, i.source_url, i.rights, i.fields
    FROM pages p JOIN items i ON i.id = p.item_id WHERE p.id = ?`).get(pageId) as any;
  if (!r) return null;
  return {
    id: r.id, itemId: r.item_id, collection: r.collection, title: r.title, date: r.date, page: r.page, pageLabel: r.label,
    numPages: r.num_pages, sourceUrl: r.source_url, rights: r.rights, fields: r.fields ? JSON.parse(r.fields) : {}, image: r.image, renderW: r.render_w, renderH: r.render_h, ocrModel: r.ocr_model,
  };
}

export function getRegions(pageId: string): RegionRow[] {
  return getDb().prepare("SELECT id, idx, cls, grp, x0, y0, x1, y1, text FROM regions WHERE page_id = ? ORDER BY rowid").all(pageId) as RegionRow[];
}

export function getRegion(regionId: string): (RegionRow & { pageId: string }) | null {
  if (!parseRegionId(regionId)) return null;
  const r = getDb().prepare("SELECT id, page_id, idx, cls, grp, x0, y0, x1, y1, text FROM regions WHERE id = ?").get(regionId) as any;
  return r ? { ...r, pageId: r.page_id } : null;
}

/** Numbers of the pages before and after this one (a bundle may leave numbers out). */
export function neighbours(itemId: string, page: number): { prev: number | null; next: number | null } {
  return getDb().prepare(`SELECT (SELECT MAX(page) FROM pages WHERE item_id = @itemId AND page < @page) AS prev,
    (SELECT MIN(page) FROM pages WHERE item_id = @itemId AND page > @page) AS next`).get({ itemId, page }) as { prev: number | null; next: number | null };
}
