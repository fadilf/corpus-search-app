/** The Rice importer, on a made-up source in the same layout. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../src/lib/config.ts";
import { readRice } from "../scripts/adapters/rice.ts";
import { buildCorpus } from "../scripts/build.ts";
import { Report, writeBundle } from "../scripts/bundle.ts";

const write = (file: string, ...lines: object[]) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n"));
};

test("import rice: pages, regions, dates and rights, and the result builds with the example settings", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rice-"));
  try {
    const src = path.join(dir, "ocr"), bundle = path.join(dir, "bundle");
    write(path.join(src, "metadata/source_links.jsonl"),
      { digital_collections_name: "thr1", name: "one", title: "First issue", date: "November 3 1920", source_url: "https://example.org/1", num_pages: 12 },
      { digital_collections_name: "camp1", name: "two", title: "Yearbook", date: "1921", num_pages: 1 });
    write(path.join(src, "source_rights.jsonl"), { name: "one", rights: ["Public", "domain."] });
    const pages = path.join(src, "data/thresher/pages/thr1");
    write(path.join(pages, "page-001.json"), { page: 1, render_size: [1000, 2000], _ocr: { model: "ocr-1" }, regions: [
      { cls: "Section-header", bbox: [10.4, 20.6, 300, 60], text: "# **Headline**" }, { cls: "Text", bbox: [10, 80, 300, 400], text: "Line one<br>line two" }] });
    write(path.join(pages, "page-002.json"), { page: 2, render_size: [1000, 2000], regions: [], raw_text: "Only running text" });
    fs.writeFileSync(path.join(pages, "notes.txt"), "ignored");
    write(path.join(src, "data/campanile/pages/camp1/page-001.json"), { page: 1, render_size: [1000, 2000], regions: [] });

    const [issue, book] = [...readRice(src)];
    assert.deepEqual(issue.item, { id: "thr1", collection: "thresher", title: "First issue", date: "1920-11-03", source_url: "https://example.org/1", rights: "Public domain." });
    assert.deepEqual(issue.pages[0], { page: 1, size: [1000, 2000], image: "thr1-01.pdf", ocr: "ocr-1", regions: [
      { type: "headline", label: "Section-header", bbox: [10, 21, 300, 60], text: "Headline" }, { type: "body", label: "Text", bbox: [10, 80, 300, 400], text: "Line one\nline two" }] });
    assert.deepEqual(issue.pages[1].regions, [{ type: "body", label: "Text", text: "Only running text" }]);
    assert.equal(book.item.date, "1921");
    assert.equal([...readRice(src, { limit: 1 })].length, 1);

    await writeBundle(bundle, readRice(src));
    const report = new Report();
    assert.ok(buildCorpus(bundle, path.join(dir, "out"), loadConfig("examples/rice/corpus.yaml"), report), String(report));
    assert.ok(fs.existsSync(path.join(dir, "out/tree/thresher/thr1")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
