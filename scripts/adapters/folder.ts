/** The generic adapter: a folder of PDFs, images and text files, with an optional metadata.csv. Rules: docs/folder-import.md. */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { CorpusConfig } from "../../src/lib/config.ts";
import { getPdfium } from "../../src/lib/pdfium.ts";
import type { BundleEntry, BundleFile, BundleItem, BundlePage } from "../bundle.ts";
import { parseCsv } from "./csv.ts";
import { readPdf } from "./pdf.ts";
import { decode, paragraphs, readHtml, readMarkdown, readText, type TextDocument } from "./text.ts";

const IMAGE = /\.(jpe?g|png|webp|tiff?)$/i;
const TEXT = /\.(txt|text|md|markdown|html?|xhtml)$/i;
const PDF = /\.pdf$/i;
/** Files operating systems leave behind. */
const JUNK = /^(\.|~\$|Thumbs\.db$|desktop\.ini$|__MACOSX$)/i;
const METADATA = "metadata.csv";

/** One item to import: a file, or a folder of page images. Paths are relative to the root, with forward slashes. */
type Source = { path: string; images?: string[] };
type Row = { line: number; values: Record<string, string> };

const natural = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true }) || (a < b ? -1 : a > b ? 1 : 0);
const stem = (p: string) => p.replace(/\.[^./]+$/, "");

/** An id from the path: stable as long as the file isn't renamed or moved. */
export function idFor(p: string): string {
  const ascii = stem(p).normalize("NFKD").replace(/\p{M}/gu, "");
  const id = ascii.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase();
  // Letters that don't survive, or a very long path: a hash of the path keeps ids apart.
  if (id && id.length <= 100 && !/[^\x00-\x7f]/.test(ascii.replace(/[^\p{L}\p{N}]/gu, ""))) return id;
  return [id.slice(0, 80), createHash("sha1").update(p.normalize("NFC")).digest("hex").slice(0, 8)].filter(Boolean).join("-");
}

export type FolderOptions = {
  config: CorpusConfig;
  /** Put everything in this collection. */
  collection?: string;
  /** Called with anything the person should know: files left out, metadata without a file. */
  note: (message: string) => void;
};

export async function* readFolder(root: string, { config, collection, note }: FolderOptions): AsyncGenerator<BundleEntry> {
  const known = Object.keys(config.collections);
  if (collection && !known.includes(collection)) throw new Error(`Collection "${collection}" is not in corpus.yaml (it has: ${known.join(", ")})`);
  const single = collection ?? (known.length === 1 ? known[0] : undefined);
  const abs = (p: string) => path.join(root, p);

  // --- find the items and the text files that belong to scans ---
  const sources: Source[] = [];
  const sidecars = new Map<string, string>(); // scan or PDF → its .txt
  const unsupported = new Map<string, string[]>();
  const walk = (dir: string) => {
    const entries = fs.readdirSync(abs(dir), { withFileTypes: true }).filter((e) => !JUNK.test(e.name)).sort((a, b) => natural(a.name, b.name));
    const at = (name: string) => (dir ? `${dir}/${name}` : name);
    const files = entries.filter((e) => e.isFile()).map((e) => at(e.name)).filter((f) => f !== METADATA);
    for (const e of entries) if (!e.isFile() && !e.isDirectory()) note(`${at(e.name)}: links are not followed; left out`);
    const scans = files.filter((f) => IMAGE.test(f) || PDF.test(f));
    const byName = new Map(files.filter((f) => /\.txt$/i.test(f)).map((f) => [f.toLowerCase(), f]));
    const taken = new Set<string>();
    for (const s of scans) {
      const txt = byName.get(`${stem(s)}.txt`.toLowerCase()) ?? byName.get(`${s}.txt`.toLowerCase());
      if (txt) { sidecars.set(s, txt); taken.add(txt); }
    }
    const rest = files.filter((f) => !taken.has(f));
    const dirs = entries.filter((e) => e.isDirectory());
    // A folder holding only page images is one item; the root and the collections' own folders are not.
    const isCollection = !single && !dir.includes("/");
    if (dir && !isCollection && rest.length && !dirs.length && rest.every((f) => IMAGE.test(f))) { sources.push({ path: dir, images: rest }); return; }
    for (const f of rest) {
      if (IMAGE.test(f) || PDF.test(f) || TEXT.test(f)) sources.push({ path: f });
      else { const ext = path.extname(f).toLowerCase() || "(no extension)"; unsupported.set(ext, [...(unsupported.get(ext) ?? []), f]); }
    }
    for (const d of dirs) walk(at(d.name));
  };
  walk("");
  for (const [ext, files] of unsupported) note(`${files.length} ${ext} file${files.length === 1 ? "" : "s"} left out: this file type isn't supported (e.g. ${files[0]})`);
  if (!sources.length) throw new Error(`No PDF, image, text, Markdown or HTML files in ${root}`);

  // --- metadata and ids, checked before any slow work ---
  const rows = readMetadata(abs(METADATA), config, note);
  const ids = new Map<string, string>();
  const planned = sources.map((source) => {
    const key = source.path.normalize("NFC");
    const meta = rows.get(key)?.values ?? {};
    rows.delete(key);
    const top = source.path.includes("/") ? source.path.split("/")[0] : undefined;
    const col = meta.collection || single || (top && known.includes(top) ? top : undefined);
    if (!col) throw new Error(`${source.path}: which collection is it in? Put it in a folder named after one (${known.join(", ")}), pass --collection, or fill in "collection" in ${METADATA}`);
    const id = meta.id || idFor(source.path);
    const clash = ids.get(id.toLowerCase());
    if (clash) throw new Error(`${clash} and ${source.path} would both get the id "${id}". Rename one, or give one an "id" in ${METADATA}`);
    ids.set(id.toLowerCase(), source.path);
    return { source, meta, id, collection: col };
  });
  for (const [file, { line }] of rows) note(`${METADATA}:${line}: there is no item for "${file}"`);

  // --- read them ---
  for (const { source, meta, id, collection } of planned) {
    let content: { title?: string; date?: string; pages: BundlePage[]; files?: BundleFile[] };
    try {
      content = source.images ? await readImages(source.images)
        : PDF.test(source.path) ? await readPdfFile(source.path)
        : IMAGE.test(source.path) ? await readImages([source.path])
        : readTextFile(source.path);
    } catch (e: any) {
      note(`${source.path}: could not be read and was left out (${e.message})`);
      continue;
    }
    const fields = Object.fromEntries(Object.keys(config.fields).filter((f) => meta[f]).map((f) => {
      const v = meta[f].split("|").map((s) => s.trim()).filter(Boolean);
      return [f, v.length === 1 ? v[0] : v];
    }));
    const name = path.posix.basename(source.path);
    const item: BundleItem = {
      id, collection,
      title: meta.title || content.title || (source.images ? name : stem(name)).replace(/_/g, " ").trim() || name,
      date: meta.date || content.date || undefined,
      source_url: meta.source_url || undefined,
      rights: meta.rights || undefined,
      ...(Object.keys(fields).length ? { fields } : {}),
    };
    // One file per page, named after the item so names can't collide.
    const width = String(content.pages.length).length;
    const files = content.files?.map((f, i) => ({ ...f, name: `${id}-${String(i + 1).padStart(width, "0")}${f.name}` }));
    yield { item, files, pages: content.pages.map((p, i) => (files ? { ...p, image: files[i].name } : p)) };
  }

  function sidecarPages(scan: string): string[] | undefined {
    const txt = sidecars.get(scan);
    return txt ? decode(fs.readFileSync(abs(txt))).replace(/\f\s*$/, "").split("\f") : undefined;
  }

  /** Page images; `name` of each file is only its extension here. */
  async function readImages(images: string[]) {
    const pages: BundlePage[] = [], files: BundleFile[] = [];
    for (const image of images) {
      const { autoOrient: { width, height }, pages: frames = 1, format } = await sharp(abs(image)).metadata();
      const texts = sidecarPages(image);
      const first = pages.length;
      if (format === "tiff" && frames > 1) {
        for (let i = 0; i < frames; i++) {
          const { data, info } = await sharp(abs(image), { page: i }).autoOrient().tiff({ compression: "deflate" }).toBuffer({ resolveWithObject: true });
          pages.push({ page: pages.length + 1, size: [info.width, info.height], regions: [] });
          files.push({ name: ".tif", data });
        }
      } else {
        pages.push({ page: pages.length + 1, size: [width, height], regions: [] });
        files.push({ name: path.extname(image).toLowerCase(), from: abs(image) });
      }
      const count = pages.length - first;
      if (texts && texts.length > count) note(`${sidecars.get(image)}: has ${texts.length} pages but the scan has ${count}; the rest was added to the last page`);
      for (let i = 0; texts && i < count; i++) pages[first + i].regions = paragraphs(i === count - 1 ? texts.slice(i).join("\n\n") : texts[i] ?? "");
    }
    return { pages, files };
  }

  async function readPdfFile(file: string) {
    const size = fs.statSync(abs(file)).size;
    const read = readPdf(await getPdfium(), fs.readFileSync(abs(file)));
    if (!read.length) throw new Error("it has no pages");
    const texts = sidecarPages(file);
    let used = 0;
    const pages = read.map((p, i): BundlePage => {
      const extra = p.regions.length ? undefined : texts?.[i]?.trim();
      if (extra) used++;
      return { page: i + 1, label: p.label, size: p.size, regions: extra ? paragraphs(extra) : p.regions };
    });
    if (texts && !used) note(`${sidecars.get(file)}: not used, because the PDF has its own text`);
    const total = read.reduce((n, p) => n + p.data.length, 0);
    if (total > size * 4 + 50e6) note(`${file}: grew from ${Math.round(size / 1e6)} MB to ${Math.round(total / 1e6)} MB when split into pages, because its pages share resources`);
    return { pages, files: read.map((p): BundleFile => ({ name: ".pdf", data: p.data })) };
  }

  function readTextFile(file: string) {
    const data = fs.readFileSync(abs(file));
    const doc: TextDocument = /\.x?html?$/i.test(file) ? readHtml(data) : /\.(md|markdown)$/i.test(file) ? readMarkdown(decode(data)) : readText(decode(data));
    return { title: doc.title, date: doc.date, pages: doc.pages.map((regions, i): BundlePage => ({ page: i + 1, regions })) };
  }
}

const ITEM_COLUMNS = ["id", "collection", "title", "date", "source_url", "rights"];

function readMetadata(file: string, config: CorpusConfig, note: (m: string) => void): Map<string, Row> {
  const rows = new Map<string, Row>();
  if (!fs.existsSync(file)) return rows;
  const [header, ...body] = parseCsv(decode(fs.readFileSync(file)).replace(/^\ufeff/, ""));
  const columns = header?.cells.map((c) => c.trim()) ?? [];
  if (!columns.includes("file")) throw new Error(`${METADATA} needs a "file" column with each file's path in the folder`);
  const twice = columns.find((c, i) => c && columns.indexOf(c) !== i);
  if (twice) throw new Error(`${METADATA} has two "${twice}" columns`);
  const unknown = columns.filter((c) => c && c !== "file" && !ITEM_COLUMNS.includes(c) && !Object.hasOwn(config.fields, c));
  if (unknown.length) note(`${METADATA}: column${unknown.length === 1 ? "" : "s"} not used: ${unknown.join(", ")} (declare them under "fields" in corpus.yaml to keep them)`);
  for (const { cells, line } of body) {
    const values = Object.fromEntries(columns.map((c, i) => [c, cells[i]?.trim() ?? ""]));
    const key = values.file.replaceAll("\\", "/").replace(/^\.?\//, "").replace(/\/$/, "").normalize("NFC");
    if (!key) { if (cells.some((c) => c.trim())) note(`${METADATA}:${line}: no file named`); continue; }
    if (rows.has(key)) throw new Error(`${METADATA}:${line}: "${key}" is listed twice`);
    rows.set(key, { line, values });
  }
  return rows;
}
