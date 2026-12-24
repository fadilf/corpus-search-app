import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { getDb } from "../db";
import { appPath, sitePath } from "../paths";

/**
 * Read-only "file system" over the page-text tree built by `corpus build`:
 *   /                          collections
 *   /<collection>/             one directory per item
 *   /<collection>/<item>/      one file per page  (p001.txt)
 * Every path the model supplies is resolved inside the tree root; nothing else is reachable.
 */

const treeRoot = () => sitePath(process.env.CORPUS_TREE || "data/tree");
/** ripgrep, installed with the npm packages. */
export const rgPath = () => appPath(`node_modules/@vscode/ripgrep-${process.platform}-${process.arch}/bin/rg${process.platform === "win32" ? ".exe" : ""}`);

export class ToolInputError extends Error {}

/** Maps a model-supplied path ("/letters/a12/p001.txt", "letters", "") to an absolute path in the tree. */
export function resolveTreePath(p: string | undefined): { abs: string; rel: string } {
  const root = treeRoot();
  const cleaned = (p ?? "/").replace(/\\/g, "/").trim();
  const rel = path.posix.normalize("/" + cleaned).replace(/\/+$/, "") || "/";
  if (rel.split("/").includes("..")) throw new ToolInputError(`Path not allowed: ${p}`);
  const abs = path.join(/* turbopackIgnore: true */ root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) throw new ToolInputError(`Path not allowed: ${p}`);
  return { abs, rel };
}


export async function ls(p: string | undefined, opts: { filter?: string; offset?: number; limit?: number } = {}) {
  const { abs, rel } = resolveTreePath(p);
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(/* turbopackIgnore: true */ abs, { withFileTypes: true });
  } catch {
    throw new ToolInputError(`No such directory: ${rel}`);
  }
  let names = entries.map((e) => e.name + (e.isDirectory() ? "/" : "")).sort();
  if (opts.filter) names = names.filter((n) => n.includes(opts.filter!));
  const offset = Math.max(opts.offset ?? 0, 0);
  const limit = Math.min(Math.max(opts.limit ?? 200, 1), 500);
  const page = names.slice(offset, offset + limit);

  // Annotate item directories with their date, title and page count.
  const depth = rel === "/" ? 0 : rel.split("/").length - 1;
  let lines: string[];
  if (depth === 1) {
    const meta = getDb().prepare("SELECT date, num_pages, title FROM items WHERE id = ?");
    lines = page.map((n) => {
      const m = meta.get(n.replace(/\/$/, "")) as { date: string; num_pages: number; title: string } | undefined;
      return m ? `${n}\t${m.date ?? ""}\t${m.num_pages} pages\t${m.title}` : n;
    });
  } else lines = page;

  return {
    path: rel,
    total: names.length,
    shown: `${offset + 1}–${offset + page.length}`,
    entries: lines.join("\n"),
    ...(offset + page.length < names.length ? { more: `Use offset=${offset + page.length} to see more.` } : {}),
  };
}

export async function readFile(p: string, opts: { offset?: number; limit?: number } = {}) {
  const { abs, rel } = resolveTreePath(p);
  let text: string;
  try {
    text = await fs.readFile(/* turbopackIgnore: true */ abs, "utf8");
  } catch {
    throw new ToolInputError(`No such file: ${rel}. Use ls to find pages; page files are named like p001.txt.`);
  }
  const lines = text.split("\n");
  const offset = Math.max(opts.offset ?? 0, 0);
  const limit = Math.min(Math.max(opts.limit ?? 400, 1), 1000);
  const slice = lines.slice(offset, offset + limit);
  return {
    path: rel,
    lines: `${offset + 1}–${offset + slice.length} of ${lines.length}`,
    content: slice.join("\n"),
    ...(offset + slice.length < lines.length ? { more: `Use offset=${offset + slice.length} to read on.` } : {}),
  };
}

export type GrepMode = "lines" | "files" | "count";

/**
 * Regex search over page files with ripgrep (falls back to grep). Runs without a shell;
 * the pattern is passed as a single argument after -e.
 */
export async function grep(pattern: string, p: string | undefined, opts: { mode?: GrepMode; ignoreCase?: boolean; maxResults?: number } = {}) {
  if (!pattern || pattern.length > 500) throw new ToolInputError("Pattern must be 1–500 characters.");
  const { abs, rel } = resolveTreePath(p);
  const mode = opts.mode ?? "lines";
  const max = Math.min(Math.max(opts.maxResults ?? 100, 1), 500);
  const args = ["--no-config", "--no-messages", "--sort=path", "--max-columns=400", "--max-columns-preview"];
  if (opts.ignoreCase ?? true) args.push("-i");
  if (mode === "files") args.push("-l");
  else if (mode === "count") args.push("-c");
  else args.push("-n");
  args.push("-e", pattern, "--", abs);

  const out = await run(rgPath(), args).catch(async (e) => {
    if (e.code === "ENOENT") {
      const g = ["-r", "-E", ...(opts.ignoreCase ?? true ? ["-i"] : []), mode === "files" ? "-l" : mode === "count" ? "-c" : "-n", "-e", pattern, "--", abs];
      return run("grep", g);
    }
    throw e;
  });
  const root = treeRoot();
  // Output lines start with the absolute path; show tree paths instead ("/letters/a12/p002.txt:14:…").
  let rows = out.split("\n").filter(Boolean).map((l) => (l.startsWith(root) ? l.slice(root.length) : l));
  if (mode === "count") rows = rows.filter((r) => !r.endsWith(":0"));
  const total = rows.length;
  return {
    path: rel,
    pattern,
    mode,
    total: `${total} ${mode === "lines" ? "matching lines" : "matching files"}`,
    results: rows.slice(0, max).join("\n") || "(no matches)",
    ...(total > max ? { truncated: `Showing the first ${max}. Narrow the path or pattern, or use mode "count" / "files".` } : {}),
  };
}

function run(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 20_000, maxBuffer: 32 * 1024 * 1024, cwd: treeRoot() }, (err, stdout, stderr) => {
      // exit code 1 = no matches for both rg and grep
      if (err && (err as any).code === 1) return resolve("");
      if (err && (err as any).killed) return reject(new ToolInputError("Search timed out after 20 s. Narrow the path or make the pattern more specific."));
      if (err && (err as any).code === 2) return reject(new ToolInputError(`Invalid pattern or path: ${String(stderr).trim().slice(0, 300)}`));
      if (err) return reject(err);
      resolve(stdout);
    });
  });
}
