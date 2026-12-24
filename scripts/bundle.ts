/** The corpus bundle: the one format `corpus build` reads and every adapter writes. Described in docs/bundle-format.md. */
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { CorpusConfig } from "../src/lib/config.ts";
import { parseDate } from "../src/lib/dates.ts";
import { ITEM_ID_RE, REGION_GROUPS } from "../src/lib/ids.ts";

const text = z.string().min(1);
const positive = z.number().int().min(1);

const itemSchema = z.strictObject({
  id: z.string().regex(ITEM_ID_RE, "may use only letters, digits, _ and -"),
  collection: text,
  title: text,
  date: z.string().refine((d) => parseDate(d) !== null, "must be YYYY, YYYY-MM, YYYY-MM-DD or a range a/b, optionally ending in ~").optional(),
  source_url: z.url({ protocol: /^https?$/ }).optional(),
  rights: text.optional(),
  fields: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
});

const regionSchema = z.strictObject({
  n: positive.optional(),
  type: z.enum(REGION_GROUPS).default("body"),
  label: text.optional(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  text: z.string().default(""),
});

const pageSchema = z.strictObject({
  page: positive,
  label: text.optional(),
  size: z.tuple([positive, positive]).optional(),
  image: text.refine((p) => !p.startsWith("/") && !p.split("/").includes(".."), "must be a relative path without ..")
    .refine((p) => /\.(pdf|jpe?g|png|webp|tiff?)$/i.test(p), "must be a PDF, JPEG, PNG, WebP or TIFF file").optional(),
  ocr: text.optional(),
  regions: z.array(regionSchema).optional(),
  text: z.string().optional(),
});

export type BundleItem = z.input<typeof itemSchema>;
export type BundlePage = z.input<typeof pageSchema>;
export type Region = z.output<typeof regionSchema> & { n: number };
export type Page = Omit<z.output<typeof pageSchema>, "regions" | "text"> & { regions: Region[] };
export type Item = z.output<typeof itemSchema>;

// --- problems ---------------------------------------------------------------

/** Collects what is wrong with a bundle. Errors stop a build; warnings are counted by kind. */
export class Report {
  static MAX_SHOWN = 20;
  errors = 0;
  private shown: string[] = [];
  private kinds = new Map<string, { n: number; first: string }>();
  error(where: string, message: string) {
    if (this.errors++ < Report.MAX_SHOWN) this.shown.push(`error  ${where}: ${message}`);
  }
  warn(where: string, kind: string) {
    const k = this.kinds.get(kind);
    if (k) k.n++;
    else this.kinds.set(kind, { n: 1, first: where });
  }
  warnings(kind: string) { return this.kinds.get(kind)?.n ?? 0; }
  toString() {
    const more = this.errors - this.shown.length;
    return [
      ...this.shown,
      ...(more > 0 ? [`…and ${more} more errors`] : []),
      ...[...this.kinds].map(([kind, { n, first }]) => `warning  ${n.toLocaleString("en")} × ${kind} (first: ${first})`),
    ].join("\n");
  }
}

// --- reading ----------------------------------------------------------------

function* lines<T>(file: string, name: string, schema: z.ZodType<T>, report: Report): Generator<{ value: T; where: string }> {
  const all = fs.readFileSync(file, "utf8").split("\n");
  for (let i = 0; i < all.length; i++) {
    if (!all[i].trim()) continue;
    const where = `${name}:${i + 1}`;
    let raw: unknown;
    try {
      raw = JSON.parse(all[i]);
    } catch {
      report.error(where, "not valid JSON");
      continue;
    }
    const r = schema.safeParse(raw);
    if (r.success) yield { value: r.data, where };
    else for (const issue of r.error.issues) report.error(where, `${issue.path.join(".") || "line"}: ${issue.message}`);
  }
}

/**
 * Reads and checks a bundle, one item at a time. Problems go to the report; anything yielded is
 * well formed, but the bundle as a whole is only good if the report has no errors at the end.
 */
export function* readBundle(dir: string, config: CorpusConfig, report: Report): Generator<{ item: Item; pages: Page[] }> {
  const itemsFile = path.join(dir, "items.jsonl");
  if (!fs.existsSync(itemsFile)) { report.error("items.jsonl", `not found in ${dir}`); return; }
  const filesDir = path.join(dir, "files");
  const checkFiles = fs.existsSync(filesDir); // otherwise the images are in a bucket or another folder
  const seen = new Map<string, string>();

  for (const { value: item, where } of lines(itemsFile, "items.jsonl", itemSchema, report)) {
    // Ids name directories, so two that differ only in case collide on macOS and Windows.
    const clash = seen.get(item.id.toLowerCase());
    if (clash) { report.error(where, `item id "${item.id}" is already used on ${clash}`); continue; }
    seen.set(item.id.toLowerCase(), where);
    if (!Object.hasOwn(config.collections, item.collection)) report.error(where, `collection "${item.collection}" is not in corpus.yaml`);
    for (const f of Object.keys(item.fields ?? {})) if (!Object.hasOwn(config.fields, f)) report.error(where, `field "${f}" is not in corpus.yaml`);

    const name = `pages/${item.id}.jsonl`;
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) { report.error(where, `${name} not found`); continue; }
    const pages: Page[] = [];
    const numbers = new Set<number>();
    for (const { value: p, where } of lines(file, name, pageSchema, report)) {
      if (numbers.has(p.page)) { report.error(where, `page ${p.page} appears twice`); continue; }
      numbers.add(p.page);
      if ((p.regions === undefined) === (p.text === undefined)) { report.error(where, 'needs either "regions" or "text"'); continue; }
      if (checkFiles && p.image && !fs.existsSync(path.join(filesDir, p.image))) report.warn(where, "image file missing from files/");

      const { regions: given, text, ...rest } = p;
      const regions = (given ?? text!.split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean).map((t) => ({ type: "body" as const, text: t, n: undefined, bbox: undefined })))
        .map((r, i) => ({ ...r, n: r.n ?? i + 1 }));
      const used = new Set<number>();
      for (const r of regions) {
        if (used.has(r.n)) report.error(where, `region number ${r.n} appears twice`);
        used.add(r.n);
        if (!r.bbox) continue;
        if (!p.size) { report.error(where, `region ${r.n} has a bbox but the page has no size`); continue; }
        const [x0, y0, x1, y1] = r.bbox;
        if (x1 <= x0 || y1 <= y0) report.warn(where, "region box is empty or inverted");
        else if (x0 < 0 || y0 < 0 || x1 > p.size[0] + 1 || y1 > p.size[1] + 1) report.warn(where, "region box extends past the page");
      }
      if (!regions.some((r) => r.text)) report.warn(where, "page has no text");
      pages.push({ ...rest, regions });
    }
    if (!pages.length) report.error(where, `${name} has no usable pages`);
    pages.sort((a, b) => a.page - b.page);
    yield { item, pages };
  }
  if (!seen.size && !report.errors) report.error("items.jsonl", "no items");

  const pagesDir = path.join(dir, "pages");
  if (fs.existsSync(pagesDir)) for (const f of fs.readdirSync(pagesDir)) {
    if (!seen.has(f.replace(/\.jsonl$/, "").toLowerCase())) report.warn(`pages/${f}`, "file has no line in items.jsonl");
  }
}

// --- writing ----------------------------------------------------------------

/** A page file to store under files/: its contents, or a file to copy. */
export type BundleFile = { name: string } & ({ data: Uint8Array } | { from: string });
export type BundleEntry = { item: BundleItem; pages: BundlePage[]; files?: BundleFile[] };

/**
 * Writes a bundle; adapters go through this. An existing bundle is replaced only once the new one is
 * complete. Its files/ folder is left alone if the source supplies no page files.
 */
export async function writeBundle(dir: string, source: Iterable<BundleEntry> | AsyncIterable<BundleEntry>): Promise<{ items: number; pages: number }> {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length && !fs.existsSync(path.join(dir, "items.jsonl")))
    throw new Error(`${dir} is not empty and is not a bundle`);
  const n = { items: 0, pages: 0 };
  const tmp = `${path.resolve(dir)}.importing`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, "pages"), { recursive: true });
  try {
    const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r) + "\n").join("");
    const items: BundleItem[] = [];
    for await (const { item, pages, files } of source) {
      // Checked here too because the id becomes a file name.
      if (!ITEM_ID_RE.test(item.id)) throw new Error(`Item id "${item.id}" may use only letters, digits, _ and -`);
      fs.writeFileSync(path.join(tmp, "pages", `${item.id}.jsonl`), jsonl(pages));
      for (const f of files ?? []) {
        fs.mkdirSync(path.join(tmp, "files"), { recursive: true });
        const to = path.join(tmp, "files", f.name);
        if ("data" in f) fs.writeFileSync(to, f.data);
        else fs.copyFileSync(f.from, to, fs.constants.COPYFILE_FICLONE); // shares disk space where the file system can
      }
      items.push(item);
      n.items++;
      n.pages += pages.length;
    }
    fs.writeFileSync(path.join(tmp, "items.jsonl"), jsonl(items));
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ["items.jsonl", "pages", "files"]) {
      if (!fs.existsSync(path.join(tmp, f))) continue;
      fs.rmSync(path.join(dir, f), { recursive: true, force: true });
      fs.renameSync(path.join(tmp, f), path.join(dir, f));
    }
    return n;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
