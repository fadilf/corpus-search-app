/**
 * Reads the Rice student publications OCR repository (one JSON file per page, from the
 * nemotron-parse OCR pipeline) into the bundle format.
 */
import fs from "node:fs";
import path from "node:path";
import type { RegionGroup } from "../../src/lib/ids.ts";
import { cleanRegionText } from "../../src/lib/ocrText.ts";
import type { BundleItem, BundlePage } from "../bundle.ts";

const COLLECTIONS = ["thresher", "campanile"];
export const DEFAULT_IMAGE_TEMPLATE = "{item}-{pagePadded}.pdf";

type Json = Record<string, any>;
const readJsonl = (file: string): Json[] =>
  fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Source dates look like "November 13 1969", "October 1944" or "1916". */
export function parseSourceDate(raw: string | null | undefined): string | undefined {
  const year = raw?.match(/\b(1[89]\d\d|20\d\d)\b/)?.[1];
  if (!raw || !year) return undefined;
  const month = MONTHS.findIndex((m) => raw.toLowerCase().includes(m));
  if (month < 0) return year;
  const day = raw.replace(year, "").match(/\b(\d{1,2})\b/)?.[1];
  return `${year}-${String(month + 1).padStart(2, "0")}${day ? `-${day.padStart(2, "0")}` : ""}`;
}

/** The OCR model's layout classes as region types. */
export function regionType(cls: string | undefined): RegionGroup {
  switch (cls) {
    case "Title": case "Section-header": return "headline";
    case "Text": case "Footnote": case undefined: return "body";
    case "Caption": return "caption";
    case "List-item": case "Table": case "TOC": case "Bibliography": return "listing";
    case "Picture": return "picture";
    default: return "other";
  }
}

/**
 * Name of one page's PDF. Placeholders: {collection} {item} {page} {page:N} (zero-padded to N) and
 * {pagePadded} (zero-padded to the digits in the item's page count: thr19160115-1.pdf, campanile1916rice-001.pdf).
 */
export function imageKey(template: string, p: { collection: string; item: string; page: number; numPages: number }): string {
  return template
    .replaceAll("{collection}", p.collection)
    .replaceAll("{item}", p.item)
    .replaceAll("{pagePadded}", String(p.page).padStart(String(Math.max(p.numPages, 1)).length, "0"))
    .replace(/\{page:(\d+)\}/g, (_, n) => String(p.page).padStart(Number(n), "0"))
    .replaceAll("{page}", String(p.page));
}

export function* readRice(src: string, opts: { limit?: number; imageTemplate?: string } = {}): Generator<{ item: BundleItem; pages: BundlePage[] }> {
  const links = new Map(readJsonl(path.join(src, "metadata/source_links.jsonl")).map((l) => [l.digital_collections_name as string, l]));
  const rights = new Map(readJsonl(path.join(src, "source_rights.jsonl")).map((r) => [r.name as string, (r.rights ?? []).join(" ") as string]));
  let n = 0;
  for (const collection of COLLECTIONS) {
    const root = path.join(src, "data", collection, "pages");
    for (const id of fs.readdirSync(root).sort()) {
      if (n++ >= (opts.limit ?? Infinity)) return;
      const link = links.get(id);
      if (!link) throw new Error(`${id} has no line in metadata/source_links.jsonl`);
      const pages = fs.readdirSync(path.join(root, id)).filter((f) => /^page-\d+\.json$/.test(f)).sort().map((file): BundlePage => {
        const d: Json = JSON.parse(fs.readFileSync(path.join(root, id, file), "utf8"));
        const page: number = d.page ?? Number(file.match(/\d+/)![0]);
        const regions = (d.regions ?? []).map((r: Json) => ({
          type: regionType(r.cls), label: r.cls ?? "Text",
          ...(r.bbox ? { bbox: r.bbox.map((v: number) => Math.round(v)) } : {}),
          text: cleanRegionText(r.text ?? ""),
        }));
        // Pages the model couldn't lay out have only running text: one region, no box.
        if (!regions.length && d.raw_text) regions.push({ type: "body", label: "Text", text: cleanRegionText(d.raw_text) });
        return {
          page,
          size: d.render_size ?? d.image_size,
          image: imageKey(opts.imageTemplate ?? DEFAULT_IMAGE_TEMPLATE, { collection, item: id, page, numPages: link.num_pages }),
          ocr: d._ocr?.model,
          regions,
        };
      });
      const item: BundleItem = {
        id, collection, title: link.title, date: parseSourceDate(link.date), source_url: link.source_url,
        rights: (rights.get(link.name) ?? rights.get(id)) || undefined,
      };
      yield { item, pages };
    }
  }
}
