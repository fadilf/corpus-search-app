import { test } from "node:test";
import assert from "node:assert/strict";
import "./sample.ts";
import { search, type SearchParams } from "../src/lib/search.ts";

function run(params: SearchParams) {
  const r = search(params);
  assert.ok(r.ok, r.ok ? "" : r.error);
  return r;
}
const ids = (params: SearchParams) => run(params).results.map((h) => h.pageId);

test("whole words, any case, with highlighted snippets", () => {
  const r = run({ q: "TIGER" });
  assert.deepEqual(r.results.map((h) => h.pageId), ["poems-the-tiger.p1"]);
  assert.ok(r.results[0].regions[0].snippet.some((s) => s.match && s.text === "Tiger"));
  assert.deepEqual(ids({ q: "tige" }), []);
  assert.deepEqual(ids({ q: "tige*" }), ["poems-the-tiger.p1"]);
});

test("filters narrow results and facets ignore their own filter", () => {
  const all = run({ q: "god" }), poems = run({ q: "god", collections: ["poems"] });
  assert.ok(poems.results.length && poems.results.every((h) => h.collection === "poems"));
  assert.equal(poems.totalPages, poems.facets.collections.poems);
  assert.equal(poems.facets.collections.speeches, all.facets.collections.speeches);
  assert.deepEqual(ids({ q: "union", yearFrom: 1865 }).every((id) => id.startsWith("speeches-1865")), true);
});

test("phrase, exclusion, and terms in different regions of a page", () => {
  assert.deepEqual(ids({ q: '"malice toward none"' }), ["speeches-1865-lincoln.p2"]);
  assert.deepEqual(ids({ q: '"toward malice"' }), []);
  assert.deepEqual(ids({ q: "slavery malice" }), ["speeches-1865-lincoln.p2"]);
  assert.ok(!ids({ q: "god -malice" }).includes("speeches-1865-lincoln.p2"));
});

test("sorting by date", () => {
  const dates = run({ q: "union OR people", sort: "oldest" }).results.map((h) => h.date!);
  assert.deepEqual(dates, [...dates].sort());
  assert.ok(new Set(dates).size > 2);
});
