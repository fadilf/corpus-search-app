import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { parseConfig } from "../src/lib/config.ts";
import { getPdfium, withPdf } from "../src/lib/pdfium.ts";
import { parseCsv } from "../scripts/adapters/csv.ts";
import { idFor, readFolder } from "../scripts/adapters/folder.ts";
import { readPdf, turnBox } from "../scripts/adapters/pdf.ts";
import { decode, paginate, paragraphs, readHtml, readMarkdown, readText } from "../scripts/adapters/text.ts";
import type { BundleEntry } from "../scripts/bundle.ts";
import { bundle, notes, report } from "./sample.ts";

const one = parseConfig("name: X\ncollections: { docs: { name: Docs } }\nfields: { to: { label: To } }");
const two = parseConfig("name: X\ncollections: { a: { name: A }, b: { name: B } }");
/** Imports a folder made of these files; a null file is an empty directory entry. */
async function run(files: Record<string, string | Uint8Array>, config = one, collection?: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "folder-"));
  for (const [f, data] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), data); }
  const notes: string[] = [], entries: BundleEntry[] = [];
  try {
    for await (const e of readFolder(root, { config, collection, note: (m) => notes.push(m) })) entries.push(e);
  } finally { fs.rmSync(root, { recursive: true }); }
  return { entries, notes: notes.join("\n"), items: entries.map((e) => e.item), texts: entries.map((e) => e.pages.map((p) => p.regions!.map((r) => r.text))) };
}
const png = (w = 20, h = 10) => sharp({ create: { width: w, height: h, channels: 3, background: "#fff" } }).png().toBuffer();
const sample = (f: string) => fs.readFileSync(path.join(import.meta.dirname, "../sample/files", f));

test("the sample imports without notes, errors or warnings, one file per scanned page", () => {
  assert.deepEqual(notes, []);
  assert.equal(String(report), "");
  assert.deepEqual(fs.readdirSync(path.join(bundle, "files")).sort(), [
    "poems-songs-of-experience-1.pdf", "poems-songs-of-experience-2.pdf", "poems-the-tiger-1.jpg", "poems-two-poems-1.jpg", "poems-two-poems-2.jpg",
    "speeches-1801-jefferson-1.pdf", "speeches-1801-jefferson-2.pdf", "speeches-1801-jefferson-3.pdf", "speeches-1801-jefferson-4.pdf", "speeches-1865-lincoln-1.pdf", "speeches-1865-lincoln-2.pdf",
  ]);
});

test("PDF text: headlines, verse line breaks, rejoined hyphens, boxes in reading order", async () => {
  const m = await getPdfium();
  const [london] = readPdf(m, sample("poems/songs-of-experience.pdf"));
  assert.deepEqual(london.regions.slice(0, 2).map((r) => [r.type, r.text]), [
    ["headline", "London"],
    ["body", "I wandered through each chartered street,\nNear where the chartered Thames does flow,\nA mark in every face I meet,\nMarks of weakness, marks of woe."],
  ]);
  const tops = london.regions.map((r) => r.bbox![1]);
  assert.deepEqual(tops, [...tops].sort((a, b) => a - b));
  const speech = readPdf(m, sample("speeches/1801-jefferson.pdf"));
  assert.equal(speech.length, 4);
  const text = speech.flatMap((p) => p.regions.map((r) => r.text)).join("\n");
  assert.match(text, /the animation of discussions and of exertions/);
  assert.equal(text.match(/\p{L}[-‐] \p{Ll}/gu), null);
  for (const p of speech) for (const { bbox: [x0, y0, x1, y1] } of p.regions as { bbox: number[] }[]) assert.ok(0 <= x0 && x0 < x1 && x1 <= p.size[0] && 0 <= y0 && y0 < y1 && y1 <= p.size[1]);
});

test("rotated PDF pages read the same, with boxes turned to match", async () => {
  const m = await getPdfium();
  const pdf = sample("poems/songs-of-experience.pdf");
  const [upright] = readPdf(m, pdf);
  for (const turns of [1, 2, 3]) {
    const rotated = withPdf(m, pdf, (doc) => {
      const page = m.FPDF_LoadPage(doc, 0);
      m.FPDFPage_SetRotation(page, turns);
      m.FPDF_ClosePage(page);
      const w = m.PDFiumExt_OpenFileWriter();
      m.PDFiumExt_SaveAsCopy(doc, w);
      const n = m.PDFiumExt_GetFileWriterSize(w), buf = m.pdfium.wasmExports.malloc(n);
      m.PDFiumExt_GetFileWriterData(w, buf, n);
      const out = m.pdfium.HEAPU8.slice(buf, buf + n);
      m.pdfium.wasmExports.free(buf); m.PDFiumExt_CloseFileWriter(w);
      return out;
    });
    const [page] = readPdf(m, rotated);
    assert.deepEqual(page.size, turns % 2 ? [...upright.size].reverse() : upright.size);
    assert.deepEqual(page.regions.map((r) => r.text), upright.regions.map((r) => r.text));
    page.regions.forEach((r, i) => turnBox(upright.regions[i].bbox!, turns, page.size).forEach((v, k) => assert.ok(Math.abs(v - r.bbox![k]) <= 2, `turns ${turns}, region ${i}`)));
  }
});

test("page images: folders, sidecar text, multi-page TIFF, camera rotation", async () => {
  const frames = await sharp([await png(), await png()], { join: { animated: true } }).tiff().toBuffer();
  const sideways = await sharp(await png()).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  const { entries, items, texts, notes } = await run({
    "album/p10.png": await png(), "album/p2.png": await png(), "album/p2.txt": "two\n\nmore", "album/Thumbs.db": "x",
    "fax.tif": frames, "fax.txt": "first\fsecond\fthird", "photo.jpg": sideways, "mixed/a.png": await png(), "mixed/notes.txt": "hello",
  });
  assert.deepEqual(items.map((i) => i.id), ["fax", "photo", "album", "mixed-a", "mixed-notes"]);
  assert.deepEqual(texts[0], [["first"], ["second", "third"]]);
  assert.match(notes, /fax\.txt: has 3 pages but the scan has 2/);
  assert.deepEqual(entries[1].pages[0].size, [10, 20]);
  assert.deepEqual(texts[2], [["two", "more"], []], "p2 comes before p10");
  assert.deepEqual(entries[2].pages.map((p) => p.image), ["album-1.png", "album-2.png"]);
});

test("metadata.csv fills in items; mistakes are reported", async () => {
  const files = { "x/One.txt": "text", "two.txt": "text" };
  const { items, notes } = await run({ ...files, "metadata.csv": '\ufefffile,title,date,to,shelf\r\nx\\One.txt,"A ""quoted"", title",1912-04~,Ada | Grace,B2\r\ngone.txt,,,,\r\n' });
  assert.deepEqual(items.find((i) => i.id === "x-one"), { id: "x-one", collection: "docs", title: 'A "quoted", title', date: "1912-04~", source_url: undefined, rights: undefined, fields: { to: ["Ada", "Grace"] } });
  assert.match(notes, /column not used: shelf/);
  assert.match(notes, /metadata\.csv:3: there is no item for "gone\.txt"/);
  await assert.rejects(run({ ...files, "metadata.csv": "name\nx" }), /needs a "file" column/);
  await assert.rejects(run({ ...files, "metadata.csv": "file\ntwo.txt\n./two.txt" }), /metadata\.csv:3: "two\.txt" is listed twice/);
});

test("collections come from folders, --collection or metadata", async () => {
  const image = await png();
  const { items } = await run({ "a/1.txt": "x", "b/1.txt": "x", "b/2.png": image, "other/3.txt": "x", "metadata.csv": "file,collection\nother/3.txt,a" }, two);
  assert.deepEqual(items.map((i) => [i.id, i.collection]), [["a-1", "a"], ["b-1", "b"], ["b-2", "b"], ["other-3", "a"]]);
  // A collection's own folder holds items, even if they are all images.
  assert.equal((await run({ "a/1.png": image, "a/2.png": image }, two)).items.length, 2);
  await assert.rejects(run({ "1.txt": "x" }, two), /1\.txt: which collection is it in\?/);
  assert.deepEqual((await run({ "1.txt": "x" }, two, "b")).items.map((i) => i.collection), ["b"]);
  await assert.rejects(run({ "1.txt": "x" }, two, "c"), /"c" is not in corpus\.yaml/);
});

test("clashing ids stop the import; unreadable and unsupported files are noted", async () => {
  await assert.rejects(run({ "a b.txt": "x", "a-b.md": "x" }), /would both get the id "a-b"/);
  const { items, notes } = await run({ "ok.txt": "x", "broken.pdf": "not a pdf", "torn.png": "no", "book.epub": "x" });
  assert.deepEqual(items.map((i) => i.id), ["ok"]);
  assert.match(notes, /broken\.pdf: could not be read/);
  assert.match(notes, /torn\.png: could not be read/);
  assert.match(notes, /1 \.epub file left out/);
  await assert.rejects(run({ "book.epub": "x" }), /No PDF, image, text/);
});

test("ids are readable, and distinct where letters are lost", () => {
  assert.equal(idFor("Lettres/Été 1912.pdf"), "lettres-ete-1912");
  assert.match(idFor("письма/1.txt"), /^1-[0-9a-f]{8}$/);
  assert.notEqual(idFor("письма/1.txt"), idFor("книги/1.txt"));
  assert.ok(idFor(`${"long/".repeat(60)}x.txt`).length < 100);
});

test("plain text: paragraphs, form feeds, long paragraphs, old encodings", () => {
  assert.deepEqual(paragraphs("a\r\nb\r\n \r\n\r\nc  \n").map((r) => r.text), ["a\nb", "c"]);
  assert.deepEqual(paragraphs(`${"x ".repeat(100)}\n${"y ".repeat(100)}`).length, 2);
  assert.deepEqual(readText("one\n\f\ftwo\n\f").pages.map((p) => p.map((r) => r.text)), [["one"], [], ["two"]]);
  const words = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(" ");
  const pages = paginate([{ text: words }]);
  assert.ok(pages.length > 2 && pages.every((p) => p.reduce((n, r) => n + r.text.length, 0) <= 4000));
  assert.equal(pages.flat().map((r) => r.text).join(" "), words);
  const long = "x".repeat(3000);
  assert.deepEqual(paginate([{ text: long }, { type: "headline", text: "H" }, { text: long }]).map((p) => p[0].type), [undefined, "headline"]);
  assert.equal(decode(Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x97])), "café—");
  assert.equal(decode(Buffer.from("\ufeffhé", "utf16le")), "hé");
  assert.equal(paragraphs("e\u00adffi\u00adcient oﬃce").at(0)!.text, "efficient office");
});

test("Markdown: front matter, structure", () => {
  const doc = readMarkdown("---\ntitle: A Title\ndate: 1912\n---\n\n# Head *line*\n\nSome [linked](http://x) text\nwrapped.\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quoted\n\n<div>html</div>\n");
  assert.equal(doc.title, "A Title");
  assert.equal(doc.date, "1912");
  assert.deepEqual(doc.pages[0].map((r) => [r.type, r.text]), [["headline", "Head line"], ["body", "Some linked text\nwrapped."], ["listing", "one\ntwo"], ["listing", "a | b\n1 | 2"], ["body", "quoted"]]);
  assert.equal(readMarkdown("# Only heading\n\nx").title, "Only heading");
  assert.equal(readMarkdown("---\n\ntext\n\n---\n\nmore").pages[0].length, 2);
});

test("HTML: content only, structure, declared encoding", () => {
  const doc = readHtml(Buffer.from('<html><head><meta charset="iso-8859-1"><title> The  Page </title><style>x{}</style></head><body><header>Site</header><nav>Menu</nav><h2>Caf\xe9</h2><p>One <b>two</b>\n three<br>four</p>loose<table><tr><th>a</th><td>b</td></tr></table><table><tr><td><p>laid out</p></td></tr></table><ul><li>x</li></ul><pre>  a\n  b</pre><script>no()</script><footer>Foot</footer></body></html>', "latin1"));
  assert.equal(doc.title, "The Page");
  assert.deepEqual(doc.pages[0].map((r) => [r.type, r.text]), [["headline", "Café"], ["body", "One two three\nfour"], ["body", "loose"], ["listing", "a | b"], ["body", "laid out"], ["listing", "x"], ["body", "  a\n  b"]]);
});

test("CSV: quotes, line breaks and line numbers", () => {
  assert.deepEqual(parseCsv('a,b\n"x\ny",""\n\n,z\n'), [{ line: 1, cells: ["a", "b"] }, { line: 2, cells: ["x\ny", ""] }, { line: 5, cells: ["", "z"] }]);
  assert.deepEqual(parseCsv("a,"), [{ line: 1, cells: ["a", ""] }]);
  assert.throws(() => parseCsv('a\n"b'), /line 2/);
});
