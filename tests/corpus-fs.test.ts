import { test } from "node:test";
import assert from "node:assert/strict";
import "./sample.ts";
import { grep, ls, readFile, resolveTreePath, ToolInputError } from "../src/lib/agent/corpus-fs.ts";

test("paths cannot escape the tree", () => {
  const root = resolveTreePath("/").abs;
  for (const p of ["../../etc/passwd", "/poems/../../x", "..\\..\\x"]) {
    const { abs, rel } = resolveTreePath(p);
    assert.ok(abs.startsWith(root), `${p} stays inside the tree`);
    assert.ok(!rel.includes(".."));
  }
  assert.equal(resolveTreePath("poems/").rel, "/poems");
  assert.equal(resolveTreePath("").rel, "/");
});

test("ls annotates items", async () => {
  const r = await ls("/speeches", { filter: "lincoln" });
  assert.match(r.entries, /^speeches-1861-lincoln\/\t1861-03-04\t7 pages\t/m);
  assert.match(r.entries, /^speeches-1865-lincoln\/\t1865-03-04\t2 pages\t/m);
});

test("read a page", async () => {
  const r = await readFile("/speeches/speeches-1865-lincoln/p002.txt");
  assert.match(r.content, /^\[r2 body, no position\] With malice toward none/m);
});

test("grep lines, files and count; bad regex is reported", async () => {
  assert.match((await grep("fearful symmetry", "/poems")).results, /^\/poems\/poems-the-tiger\/p001\.txt:\d+:/m);
  assert.equal((await grep("union", "/speeches", { mode: "files" })).total, "9 matching files");
  assert.match((await grep("tiger", "/poems/poems-the-tiger", { mode: "count" })).results, /p001\.txt:\d+/);
  await assert.rejects(grep("(unclosed", "/poems"), ToolInputError);
});
