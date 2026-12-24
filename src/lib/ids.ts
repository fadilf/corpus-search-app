/** Stable identifiers used across the database, the agent's file tree, URLs and citations. */

export const pageId = (item: string, page: number) => `${item}.p${page}`;
export const regionId = (item: string, page: number, idx: number) => `${item}.p${page}.r${idx}`;
/** The page's text file in the agent's tree. */
export const pageFile = (collection: string, item: string, page: number) => `/${collection}/${item}/p${String(page).padStart(3, "0")}.txt`;

export const ITEM_ID_RE = /^[A-Za-z0-9_-]+$/;
const PAGE_RE = /^([A-Za-z0-9_-]+)\.p(\d+)$/;
const REGION_RE = /^([A-Za-z0-9_-]+)\.p(\d+)\.r(\d+)$/;

export function parsePageId(id: string): { item: string; page: number } | null {
  const m = PAGE_RE.exec(id);
  return m ? { item: m[1], page: Number(m[2]) } : null;
}

export function parseRegionId(id: string): { item: string; page: number; idx: number } | null {
  const m = REGION_RE.exec(id);
  return m ? { item: m[1], page: Number(m[2]), idx: Number(m[3]) } : null;
}

/** Region types: the filters the UI offers ("where on the page"). */
export const REGION_GROUPS = ["headline", "body", "caption", "listing", "picture", "other"] as const;
export type RegionGroup = (typeof REGION_GROUPS)[number];
