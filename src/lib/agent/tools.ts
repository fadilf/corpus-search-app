import { tool } from "ai";
import { z } from "zod";
import { grep, ls as listDir, readFile, ToolInputError } from "./corpus-fs";
import { search } from "../search";
import { getDb } from "../db";
import { getPage, getRegion } from "../pages";
import { CROP_PAD, renderRegion } from "../page-files";
import { pageFile, parseRegionId, REGION_GROUPS } from "../ids";
import { sourceName, type Citable } from "../labels";
import { getConfig } from "../config";
import type { CorpusInfo } from "../corpus";

/** Tool errors the model can act on are returned as results; anything else is a real failure. */
async function guarded<T>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ToolInputError) return { error: e.message };
    throw e;
  }
}

/** How a source is named to the model and in image captions. */
const source = (r: Citable) => sourceName(r, getConfig().collections);
type SourceRow = { collection: string; title: string; date: string | null; page: number; label: string | null };
const rowSource = (r: SourceRow) => source({ ...r, pageLabel: r.label });

/** The first collection's example item, for paths and IDs in instructions to the model. */
export function exampleOf({ stats }: Pick<CorpusInfo, "stats">) {
  const [collection, { exampleItem: item }] = Object.entries(stats.collections)[0];
  return { collection, item, dir: `/${collection}/${item}`, file: pageFile(collection, item, 1), region: `${item}.p1.r12` };
}

/** The search and reading tools, described in terms of this corpus. */
export function createCorpusTools(info: Pick<CorpusInfo, "collections" | "stats">) {
  const ex = exampleOf(info);
  const ids = Object.keys(info.stats.collections);
  const { items } = info.collections[ex.collection];

  const ls = tool({
    description:
      `List a directory of the corpus. '/' lists collections, '/${ex.collection}' lists its ${items} (one directory each, with date, page count and title), '${ex.dir}' lists that one's page files.`,
    inputSchema: z.object({
      path: z.string().describe(`Directory path, e.g. /${ex.collection} or ${ex.dir}`),
      filter: z.string().optional().describe(`Only entries whose name contains this text, e.g. '${ex.item.slice(0, -2) || ex.item}'`),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(500).optional(),
    }),
    execute: (input) => guarded(() => listDir(input.path, input)),
  });

  const read = tool({
    description:
      `Read a page file, e.g. ${ex.file}. Each line after the header is one region of the page: '[r12 kind] text'. The region's citation ID is <item>.p<page>.r<n>, e.g. ${ex.region} (page number without leading zeros).`,
    inputSchema: z.object({
      path: z.string(),
      offset: z.number().int().min(0).optional().describe("First line to return (0-based)"),
      limit: z.number().int().min(1).max(1000).optional(),
    }),
    execute: (input) => guarded(() => readFile(input.path, input)),
  });

  const grepTool = tool({
    description:
      "Regular-expression search (ripgrep syntax) over page files under a path. Case-insensitive by default. mode 'lines' returns matching lines as path:line:text; 'files' returns matching page files; 'count' returns per-file match counts. Searching a whole collection is fast but can return many lines: start narrow (one item, or a specific pattern).",
    inputSchema: z.object({
      pattern: z.string().describe("Regex, e.g. 'color|colour' or '\\bcoed(ucation)?\\b'"),
      path: z.string().describe(`Directory or file to search, e.g. / or /${ex.collection} or ${ex.dir}`),
      mode: z.enum(["lines", "files", "count"]).optional(),
      ignoreCase: z.boolean().optional(),
      maxResults: z.number().int().min(1).max(500).optional(),
    }),
    execute: (input) => guarded(() => grep(input.pattern, input.path, input)),
  });

  const searchTool = tool({
    description:
      "Ranked full-text search over every page (whole words, case-insensitive). Supports \"phrases\", OR, -exclude and prefix*; all terms must appear on the page. Returns the best pages with dates, region IDs and matching snippets. Use it to find where to look, then read the pages.",
    inputSchema: z.object({
      query: z.string(),
      collections: z.array(z.enum(ids)).optional().describe(ids.map((c) => `${c} = ${info.collections[c].label}`).join(", ")),
      yearFrom: z.number().int().optional(),
      yearTo: z.number().int().optional(),
      where: z.array(z.enum(REGION_GROUPS)).optional().describe("Limit to these kinds of region"),
      sort: z.enum(["relevance", "oldest", "newest"]).optional(),
      page: z.number().int().min(1).optional(),
    }),
    execute: async (input) => {
      const r = search({
        q: input.query, collections: input.collections, yearFrom: input.yearFrom, yearTo: input.yearTo,
        groups: input.where, sort: input.sort, page: input.page, pageSize: 15,
      });
      if (!r.ok) return { error: r.error };
      return {
        totalPages: r.totalPages,
        byCollection: r.facets.collections,
        byDecade: Object.fromEntries(r.facets.decades.map((d) => [`${d.decade}s`, d.pages])),
        results: r.results.map((h) => ({
          file: pageFile(h.collection, h.itemId, h.page),
          source: source(h),
          matches: h.matchCount,
          regions: h.regions.map((g) => ({ id: g.id, kind: g.cls, text: g.snippet.map((s) => (s.match ? `«${s.text}»` : s.text)).join("") })),
        })),
      };
    },
  });

  return { search: searchTool, grep: grepTool, ls, read };
}

/** Named as the kind of an image that shows the page because the region has no position on it. */
const WHOLE_PAGE = "whole page";

/**
 * Shows scan images of regions to the user, as its own message block in the chat.
 * The UI renders the crops; the model only learns which IDs were valid.
 */
export const showImagesTool = tool({
  description:
    "Show the user scan images of up to 6 regions (a headline, article, photo or caption) as an image block in your reply. Use it when seeing the original matters: photos, layouts, ads, or when the user asks to see something. Regions marked 'no position' show their whole page. Only use region IDs you have seen in tool results.",
  inputSchema: z.object({
    regions: z.array(z.string()).min(1).max(6).describe("Region IDs, <item>.p<page>.r<n>"),
    caption: z.string().max(300).optional(),
  }),
  execute: async ({ regions, caption }) => {
    const stmt = getDb().prepare(`SELECT r.id, r.cls, r.x0, r.page_id, p.page, p.label, p.image, i.collection, i.title, i.date
      FROM regions r JOIN pages p ON p.id = r.page_id JOIN items i ON i.id = p.item_id WHERE r.id = ?`);
    const shown: { id: string; kind: string; source: string }[] = [];
    const rejected: string[] = [];
    const wholePages = new Set<string>();
    for (const id of regions) {
      const row = parseRegionId(id) ? (stmt.get(id) as any) : null;
      if (!row || !row.image) { rejected.push(id); continue; }
      // Without a position the whole page is shown; once is enough.
      if (row.x0 == null && wholePages.has(row.page_id)) continue;
      if (row.x0 == null) wholePages.add(row.page_id);
      shown.push({ id, kind: row.x0 == null ? WHOLE_PAGE : row.cls, source: rowSource(row) });
    }
    return { shown, caption: caption ?? null, ...(rejected.length ? { rejected: `Unknown region IDs, or pages without a scan: ${rejected.join(", ")}` } : {}) };
  },
});

/** Default and maximum width of a crop the model sees, in pixels; and the cap on its height. */
const VIEW_WIDTH = 1000;
const VIEW_MAX_WIDTH = 1600;
const VIEW_MAX_HEIGHT = 2400;

type Crop = { data: Uint8Array; contentType: string };
type ViewedRegion = { id: string; kind: string; source: string; width: number } | { id: string; error: string };

/** Renders one region at the given output width; null when the page's file is missing. */
async function viewCrop(id: string, width: number): Promise<Crop | null> {
  const region = getRegion(id);
  if (!region) return null;
  const page = getPage(region.pageId);
  return page && renderRegion(page, region, width);
}

/**
 * Crops rendered by execute, held until toModelOutput sends them on in the same agent step.
 * Later turns rebuild the history from storage and re-render, so no image is ever stored or
 * streamed to the browser. Bounded in case a step is aborted before its output is sent.
 */
const pendingCrops = new Map<string, Map<string, Crop>>();
const MAX_PENDING = 16;

/**
 * Lets the model see scan images of regions, to check what OCR text can't show: photos,
 * layouts, ads, garbled text. The user doesn't see these; show_images is for them.
 */
export const viewRegionTool = tool({
  description:
    "Look at the scan image of up to 4 regions yourself (the user does not see them; use show_images for that). Use it when the OCR text is not enough: to read garbled or missing text, to see what a photo, cartoon, ad or layout shows, or to check that a region is what you think before showing or citing it. Images are costly: view only regions you need. Long articles render small; view their individual regions instead. Regions marked 'no position' give their whole page. Only use region IDs you have seen in tool results.",
  inputSchema: z.object({
    regions: z.array(z.string()).min(1).max(4).describe("Region IDs, <item>.p<page>.r<n>"),
    width: z.number().int().min(200).max(VIEW_MAX_WIDTH).optional().describe(`Image width in pixels (default ${VIEW_WIDTH}, or the region's own width if smaller). Raise it for small print.`),
  }),
  execute: async ({ regions, width }, { toolCallId }): Promise<{ viewed: ViewedRegion[] }> => {
    const stmt = getDb().prepare(`SELECT r.cls, r.x0, r.y0, r.x1, r.y1, r.page_id, p.render_w, p.render_h, p.page, p.label, i.collection, i.title, i.date
      FROM regions r JOIN pages p ON p.id = r.page_id JOIN items i ON i.id = p.item_id WHERE r.id = ?`);
    const crops = new Map<string, Crop>();
    const viewed: ViewedRegion[] = [];
    const wholePages = new Set<string>();
    for (const id of [...new Set(regions)]) {
      const row = parseRegionId(id) ? (stmt.get(id) as any) : null;
      if (!row) { viewed.push({ id, error: "Unknown region ID" }); continue; }
      const whole = row.x0 == null;
      if (whole && wholePages.has(row.page_id)) { viewed.push({ id, error: "On a page already shown here" }); continue; }
      if (whole) wholePages.add(row.page_id);
      // Output width: as asked (or the default), no wider than the region itself, and short enough to stay under the height cap.
      const w = whole ? row.render_w ?? VIEW_WIDTH : row.x1 - row.x0 + 2 * CROP_PAD, h = whole ? row.render_h ?? w : row.y1 - row.y0 + 2 * CROP_PAD;
      const outW = Math.max(16, Math.round(Math.min(width ?? VIEW_WIDTH, w, (w * VIEW_MAX_HEIGHT) / h)));
      const crop = await viewCrop(id, outW);
      if (!crop) { viewed.push({ id, error: "Scan image not available" }); continue; }
      crops.set(id, crop);
      viewed.push({ id, kind: whole ? WHOLE_PAGE : row.cls, source: rowSource(row), width: outW });
    }
    if (pendingCrops.size >= MAX_PENDING) pendingCrops.delete(pendingCrops.keys().next().value!);
    pendingCrops.set(toolCallId, crops);
    return { viewed };
  },
  toModelOutput: async ({ toolCallId, output }) => {
    const viewed = (output as { viewed?: ViewedRegion[] } | undefined)?.viewed;
    if (!viewed) return { type: "json", value: (output ?? null) as any };
    const cached = pendingCrops.get(toolCallId);
    pendingCrops.delete(toolCallId);
    const parts: ({ type: "text"; text: string } | { type: "file"; data: { type: "data"; data: Uint8Array }; mediaType: string })[] = [];
    for (const v of viewed) {
      if ("error" in v) { parts.push({ type: "text", text: `${v.id}: ${v.error}` }); continue; }
      const crop = cached?.get(v.id) ?? (await viewCrop(v.id, v.width).catch(() => null));
      if (!crop) { parts.push({ type: "text", text: `${v.id}: Scan image not available` }); continue; }
      parts.push({ type: "text", text: `${v.id} (${v.kind}, ${v.source}):` });
      parts.push({ type: "file", data: { type: "data", data: crop.data }, mediaType: crop.contentType });
    }
    return { type: "content", value: parts };
  },
});
