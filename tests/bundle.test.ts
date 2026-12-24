import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { parseConfig } from "../src/lib/config.ts";
import { search } from "../src/lib/search.ts";
import { getStats } from "../src/lib/stats.ts";
import { buildCorpus } from "../scripts/build.ts";
import { readBundle, Report, writeBundle } from "../scripts/bundle.ts";

// Deliberately unlike a newspaper: no scans, mostly undated, unnumbered sections.
const config = parseConfig(`
name: Family letters
collections:
  letters: { name: Letters, item: letter }
  diary: { name: Diary, item: entry, items: entries }
fields:
  to: { label: Recipient }
`);

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "bundle-"));
/** Writes a bundle from raw lines, so tests can write wrong ones. */
function bundle(items: unknown[], pages: Record<string, unknown[]>) {
  const dir = tmp();
  const jsonl = (rows: unknown[]) => rows.map((r) => (typeof r === "string" ? r : JSON.stringify(r))).join("\n");
  fs.mkdirSync(path.join(dir, "pages"));
  fs.writeFileSync(path.join(dir, "items.jsonl"), jsonl(items));
  for (const [id, rows] of Object.entries(pages)) fs.writeFileSync(path.join(dir, "pages", `${id}.jsonl`), jsonl(rows));
  return dir;
}
function check(dir: string) {
  const report = new Report();
  const items = [...readBundle(dir, config, report)];
  return { report, items, text: String(report) };
}
const letter = { id: "a1", collection: "letters", title: "To Ada" };

test("a text-only, undated corpus builds and can be searched", () => {
  const dir = bundle(
    [{ ...letter, fields: { to: ["Ada", "Grace"] } }, { id: "d1", collection: "diary", title: "War diary", date: "1914/1918~" }],
    { a1: [{ page: 1, text: "Dear Ada,\n\nThe orchard is\nin blossom.\n\n\nYours" }], d1: [{ page: 3, label: "iii", text: "Rain on the orchard." }, { page: 1, text: "Mud." }] },
  );
  const out = tmp();
  assert.equal(buildCorpus(dir, out, config), true);
  assert.equal(fs.readFileSync(path.join(out, "tree/letters/a1/p001.txt"), "utf8"),
    "# To Ada | page 1 of 1\n# collection=letters item=a1 page_id=a1.p1 date=\n\n[r1 body] Dear Ada,\n[r2 body] The orchard is / in blossom.\n[r3 body] Yours\n");
  assert.match(fs.readFileSync(path.join(out, "tree/diary/d1/p003.txt"), "utf8"), /page 3 of 3 \(printed iii\)/);

  const db = new Database(path.join(out, "corpus.db"), { readonly: true });
  const all = search({ q: "orchard" }, db);
  assert.ok(all.ok && all.totalPages === 2 && all.results.every((h) => !h.hasImage));
  assert.deepEqual(all.ok && all.facets.collections, { letters: 1, diary: 1 });
  // A date range matches when any of its years do; undated items never match a year filter.
  const ids = (p: object) => { const r = search({ q: "orchard", ...p }, db); return r.ok ? r.results.map((h) => h.pageId) : r.error; };
  assert.deepEqual(ids({ yearFrom: 1916, yearTo: 1917 }), ["d1.p3"]);
  assert.deepEqual(ids({ yearFrom: 1919 }), []);
  assert.deepEqual(ids({ collections: ["letters"] }), ["a1.p1"]);
  assert.deepEqual(getStats(db), {
    pages: 3, groups: ["body"], hasImages: false,
    collections: { letters: { items: 1, pages: 1, yearFrom: null, yearTo: null, exampleItem: "a1" }, diary: { items: 1, pages: 2, yearFrom: 1914, yearTo: 1918, exampleItem: "d1" } },
  });
  assert.deepEqual(JSON.parse(db.prepare("SELECT fields FROM items WHERE id = 'a1'").pluck().get() as string), { to: ["Ada", "Grace"] });
});

test("regions keep the number they are given, in the order they are listed", () => {
  const dir = bundle([letter], { a1: [{ page: 1, regions: [{ n: 7, text: "first" }, { n: 2, text: "second" }] }] });
  const out = tmp();
  assert.ok(buildCorpus(dir, out, config));
  const db = new Database(path.join(out, "corpus.db"), { readonly: true });
  assert.deepEqual(db.prepare("SELECT id FROM regions ORDER BY rowid").pluck().all(), ["a1.p1.r7", "a1.p1.r2"]);
});

test("errors name the file, line and problem", () => {
  const { text, report } = check(bundle(
    [letter, "{oops", { ...letter, id: "A1" }, { ...letter, id: "../x" }, { ...letter, id: "b", date: "May 1912" }, { ...letter, id: "c", colection: "x" },
      { ...letter, id: "e", collection: "nope", fields: { from: "x" } }, { ...letter, id: "f" }],
    {
      a1: [{ page: 1, text: "ok" }, { page: 1, text: "again" }, { page: 2 }, { page: 3, regions: [{ bbox: [0, 0, 1, 1] }] }, { page: 4, regions: [{ n: 1 }, { n: 1 }] },
        { page: 5, text: "x", image: "../secret.pdf" }, { page: 6, text: "x", image: "a.docx" }],
      e: [{ page: 1, text: "x" }],
    },
  ));
  for (const expected of [
    "items.jsonl:2: not valid JSON", 'items.jsonl:3: item id "A1" is already used on items.jsonl:1', "items.jsonl:4: id: may use only", "items.jsonl:5: date: must be",
    'items.jsonl:6: line: Unrecognized key: "colection"', 'items.jsonl:7: collection "nope" is not in corpus.yaml', 'items.jsonl:7: field "from" is not in corpus.yaml',
    "items.jsonl:8: pages/f.jsonl not found", "pages/a1.jsonl:2: page 1 appears twice", 'pages/a1.jsonl:3: needs either "regions" or "text"',
    "pages/a1.jsonl:4: region 1 has a bbox but the page has no size", "pages/a1.jsonl:5: region number 1 appears twice", "pages/a1.jsonl:6: image: must be a relative path", "pages/a1.jsonl:7: image: must be a PDF",
  ]) assert.ok(text.includes(expected), `${expected}\n---\n${text}`);
  assert.equal(report.errors, 14);
});

test("odd but usable data is counted as warnings", () => {
  const dir = bundle([letter], {
    a1: [{ page: 1, size: [100, 100], image: "missing.jpg", regions: [{ bbox: [50, 0, 10, 10], text: "a" }, { bbox: [0, 0, 150, 10] }, { bbox: [-0.4, 0, 101, 10] }] }, { page: 2, regions: [] }],
    stray: [],
  });
  fs.mkdirSync(path.join(dir, "files"));
  const { report } = check(dir);
  assert.equal(report.errors, 0);
  for (const kind of ["region box is empty or inverted", "page has no text", "image file missing from files/", "file has no line in items.jsonl"]) assert.equal(report.warnings(kind), 1, kind);
  assert.equal(report.warnings("region box extends past the page"), 2);
});

test("a bundle with errors leaves the previous build in place", () => {
  const out = tmp();
  assert.ok(buildCorpus(bundle([letter], { a1: [{ page: 1, text: "good" }] }), out, config));
  const before = fs.readFileSync(path.join(out, "corpus.db"));
  assert.equal(buildCorpus(bundle([letter], { a1: [{ page: 0, text: "bad" }] }), out, config), false);
  assert.deepEqual(fs.readFileSync(path.join(out, "corpus.db")), before);
  assert.deepEqual(fs.readdirSync(out).sort(), ["corpus.db", "tree"]);
});

test("writing a bundle replaces an old one, and refuses any other folder", async () => {
  const dir = bundle([letter], { a1: [{ page: 1, text: "old" }] });
  fs.mkdirSync(path.join(dir, "files"));
  assert.deepEqual(await writeBundle(dir, [{ item: { ...letter, id: "b2" }, pages: [{ page: 1, text: "new" }] }]), { items: 1, pages: 1 });
  assert.deepEqual(fs.readdirSync(path.join(dir, "pages")), ["b2.jsonl"]);
  assert.ok(fs.existsSync(path.join(dir, "files")), "page files are kept");
  assert.equal(check(dir).report.errors, 0);
  const other = tmp();
  fs.writeFileSync(path.join(other, "thesis.docx"), "x");
  await assert.rejects(writeBundle(other, []), /not a bundle/);
});

test("corpus.yaml: defaults, and typos are reported", () => {
  assert.deepEqual(config.collections.letters, { name: "Letters", label: "Letters", item: "letter", items: "letters", cite: "title" });
  assert.throws(() => parseConfig("name: X\ncollections: { a: { name: A, lable: B } }"), /lable/);
  assert.throws(() => parseConfig("name: X\ncollections: {}"), /at least one/);
  assert.throws(() => parseConfig("name: [X"), /not valid YAML/);
});
