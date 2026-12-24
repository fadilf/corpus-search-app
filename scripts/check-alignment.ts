/**
 * Visual check that OCR boxes line up with the page files.
 * Renders each listed page with its OCR region boxes drawn over it, plus one headline crop,
 * into an HTML file you can open in a browser.
 *
 *   npx tsx scripts/check-alignment.ts --db data/corpus.db --out /tmp/align thr19160115.p1 campanile1916rice.p1
 * (PDF_SOURCE is read from the environment, as in the app.)
 */
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import Database from "better-sqlite3";
import { fileType } from "../src/lib/page-files.ts";
import { renderImage, renderPdfPage } from "../src/lib/render.ts";
import { getFileStore } from "../src/lib/storage.ts";

const { values, positionals } = parseArgs({ options: { db: { type: "string", default: "data/corpus.db" }, out: { type: "string" } }, allowPositionals: true });
if (!values.out || !positionals.length) { console.error("usage: --out <dir> <pageId>..."); process.exit(1); }
fs.mkdirSync(values.out, { recursive: true });
const db = new Database(values.db!, { readonly: true });
const store = getFileStore();
const WIDTH = 800;
let html = "<!doctype html><meta charset=utf-8><body style='margin:0;background:#fff;font:13px sans-serif'>";

for (const pid of positionals) {
  const p: any = db.prepare("select p.*, i.collection, i.num_pages from pages p join items i on i.id = p.item_id where p.id = ?").get(pid);
  if (!p) { console.log(`${pid}: not in database`); continue; }
  const file = p.image && (await store.get(p.image));
  if (!file) { console.log(`${pid}: no file at ${p.image}`); continue; }
  const render = fileType(p.image) === "application/pdf" ? renderPdfPage : renderImage;
  const size = p.render_w ? { renderW: p.render_w, renderH: p.render_h } : {};
  let t = Date.now();
  const full = await render(file, { ...size, width: WIDTH });
  console.log(`${pid}: full page ${Date.now() - t} ms`);
  fs.writeFileSync(path.join(values.out, `${pid}.jpg`), full.data);
  const regions: any[] = db.prepare("select * from regions where page_id = ? and x0 is not null order by idx").all(pid);
  const sc = WIDTH / p.render_w;
  html += `<div style="position:relative;width:${WIDTH}px;display:inline-block;vertical-align:top;margin:4px"><img src="${pid}.jpg" style="width:${WIDTH}px;display:block">`;
  for (const r of regions)
    html += `<div style="position:absolute;left:${r.x0 * sc}px;top:${r.y0 * sc}px;width:${(r.x1 - r.x0) * sc}px;height:${(r.y1 - r.y0) * sc}px;outline:2px solid rgba(230,0,0,.8)"></div>`;
  html += `</div>`;
  const head = regions.find((r) => r.grp === "headline" && r.text.length > 8) ?? regions[0];
  if (head) {
    t = Date.now();
    const crop = await render(file, { ...size, box: head, pad: 12, width: 600, format: "png" });
    console.log(`${pid}: crop of ${head.id} ${Date.now() - t} ms — OCR text: ${JSON.stringify(head.text.slice(0, 70))}`);
    fs.writeFileSync(path.join(values.out, `${pid}-crop.png`), crop.data);
  }
}
fs.writeFileSync(path.join(values.out, "index.html"), html);
console.log(`wrote ${path.join(values.out, "index.html")}`);
