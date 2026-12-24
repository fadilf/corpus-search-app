/** Builds what the app serves from a bundle: <out>/corpus.db and the text tree <out>/tree for the agent's file tools. */
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import type { CorpusConfig } from "../src/lib/config.ts";
import { parseDate } from "../src/lib/dates.ts";
import { pageFile, pageId, regionId } from "../src/lib/ids.ts";
import { SCHEMA } from "../src/lib/schema.ts";
import { computeStats } from "../src/lib/stats.ts";
import { readBundle, Report } from "./bundle.ts";

/** Returns false, leaving any existing build as it was, if the bundle has errors. */
export function buildCorpus(bundle: string, out: string, config: CorpusConfig, report = new Report(), log: (s: string) => void = () => {}): boolean {
  fs.mkdirSync(out, { recursive: true });
  const dbPath = path.join(out, "corpus.db"), tmpPath = `${dbPath}.building`;
  const treeDir = path.join(out, "tree"), tmpTree = `${treeDir}.building`;
  fs.rmSync(tmpPath, { force: true });
  fs.rmSync(tmpTree, { recursive: true, force: true });

  const db = new Database(tmpPath);
  let done = false;
  try {
    db.pragma("journal_mode = OFF");
    db.pragma("synchronous = OFF");
    db.exec(SCHEMA);
    const insItem = db.prepare(`INSERT INTO items (id, collection, title, date, year, year_end, num_pages, source_url, rights, fields)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const insPage = db.prepare(`INSERT INTO pages (id, item_id, page, label, render_w, render_h, image, ocr_model) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const insRegion = db.prepare(`INSERT INTO regions (id, page_id, item_id, idx, cls, grp, x0, y0, x1, y1, text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

    let nItems = 0, nPages = 0, nRegions = 0;
    const t0 = Date.now();
    const seconds = () => `${((Date.now() - t0) / 1000).toFixed(0)}s`;
    for (const { item, pages } of readBundle(bundle, config, report)) {
      if (report.errors) continue; // only looking for more problems now
      const date = item.date ? parseDate(item.date) : null;
      const numPages = pages.at(-1)!.page;
      db.exec("BEGIN");
      insItem.run(item.id, item.collection, item.title, item.date ?? null, date?.year ?? null, date?.yearEnd ?? null, numPages,
        item.source_url ?? null, item.rights ?? null, item.fields ? JSON.stringify(item.fields) : null);
      fs.mkdirSync(path.join(tmpTree, item.collection, item.id), { recursive: true });
      for (const p of pages) {
        const pid = pageId(item.id, p.page);
        insPage.run(pid, item.id, p.page, p.label ?? null, p.size?.[0] ?? null, p.size?.[1] ?? null, p.image ?? null, p.ocr ?? null);
        const lines = [
          `# ${item.title.replace(/\s+/g, " ")} | page ${p.page} of ${numPages}${p.label ? ` (printed ${p.label})` : ""}`,
          `# collection=${item.collection} item=${item.id} page_id=${pid} date=${item.date ?? ""}`,
          "",
        ];
        for (const r of p.regions) {
          const cls = r.label ?? r.type;
          const [x0, y0, x1, y1] = r.bbox?.map((v) => Math.round(v)) ?? [null, null, null, null];
          insRegion.run(regionId(item.id, p.page, r.n), pid, item.id, r.n, cls, r.type, x0, y0, x1, y1, r.text);
          // One line per region, so a grep hit is always a whole citable region.
          lines.push(`[r${r.n} ${cls}${p.size && !r.bbox ? ", no position" : ""}] ${r.text.replace(/\n/g, " / ") || "(no text)"}`);
          nRegions++;
        }
        fs.writeFileSync(path.join(tmpTree, pageFile(item.collection, item.id, p.page)), lines.join("\n") + "\n");
        nPages++;
      }
      db.exec("COMMIT");
      if (++nItems % 500 === 0) log(`${nItems} items, ${nPages} pages, ${nRegions} regions (${seconds()})`);
    }
    if (report.errors) return false;

    log("building full-text index…");
    db.exec(`INSERT INTO regions_fts(regions_fts) VALUES ('rebuild');`);
    db.exec(`INSERT INTO regions_fts(regions_fts) VALUES ('optimize');`);
    db.prepare("INSERT INTO stats (json) VALUES (?)").run(JSON.stringify(computeStats(db)));
    db.exec("ANALYZE;");
    db.close();
    fs.rmSync(dbPath, { force: true });
    fs.renameSync(tmpPath, dbPath);
    fs.rmSync(treeDir, { recursive: true, force: true });
    fs.renameSync(tmpTree, treeDir);
    done = true;
    log(`done: ${nItems} items, ${nPages} pages, ${nRegions} regions in ${seconds()} → ${out}`);
    return true;
  } finally {
    if (!done) {
      db.close();
      fs.rmSync(tmpPath, { force: true });
      fs.rmSync(tmpTree, { recursive: true, force: true });
    }
  }
}
