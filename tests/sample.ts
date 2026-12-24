/** Imports and builds the sample corpus in a temporary folder and points the app's settings at it. Import before app modules are used. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig } from "../src/lib/config.ts";
import { readFolder } from "../scripts/adapters/folder.ts";
import { buildCorpus } from "../scripts/build.ts";
import { Report, writeBundle } from "../scripts/bundle.ts";

const root = path.resolve(import.meta.dirname, "../sample");
export const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sample-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
export const bundle = path.join(dir, "bundle");
export const config = loadConfig(path.join(root, "corpus.yaml"));
export const notes: string[] = [];
export const report = new Report();
await writeBundle(bundle, readFolder(path.join(root, "files"), { config, note: (m) => notes.push(m) }));
if (!buildCorpus(bundle, dir, config, report)) throw new Error(String(report));
Object.assign(process.env, {
  CORPUS_CONFIG: path.join(root, "corpus.yaml"), CORPUS_DB: path.join(dir, "corpus.db"), CORPUS_TREE: path.join(dir, "tree"),
  PDF_SOURCE: pathToFileURL(path.join(bundle, "files")).href,
});
