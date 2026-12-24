import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuery } from "../src/lib/query.ts";

const match = (q: string) => {
  const r = parseQuery(q);
  assert.ok(r.ok, `expected ${q} to parse`);
  return r.match;
};

test("single word", () => assert.equal(match("KTRU"), '"KTRU"'));
test("implicit AND", () => assert.equal(match("KTRU radio"), '"KTRU" AND "radio"'));
test("phrase", () => assert.equal(match('"rice radio" KTRU'), '"rice radio" AND "KTRU"'));
test("OR binds adjacent terms", () => assert.equal(match("KTRU OR KOWL studio"), '("KTRU" OR "KOWL") AND "studio"'));
test("prefix", () => assert.equal(match("KTR*"), '"KTR"*'));
test("exclusions", () => assert.equal(match('KTRU -apollo -"space center"'), '("KTRU") NOT "apollo" NOT "space center"'));
test("FTS operators in input are neutralised", () => {
  assert.equal(match('NEAR(a b) AND x:y'), '"NEAR(a" AND "b)" AND "AND" AND "x:y"');
  assert.equal(match('say "hi'), '"say" AND "hi"');
});
test("only exclusions is an error", () => assert.equal(parseQuery("-ktru").ok, false));
test("empty is an error", () => assert.equal(parseQuery("   ").ok, false));
test("leading OR is ignored", () => assert.equal(match("OR ktru"), '"ktru"'));
test("page-level parts", () => {
  const r = parseQuery('KTRU OR KOWL "carrier current" -apollo');
  assert.ok(r.ok);
  assert.deepEqual(r.groups, ['("KTRU" OR "KOWL")', '"carrier current"']);
  assert.deepEqual(r.negatives, ['"apollo"']);
  assert.equal(r.any, '"KTRU" OR "KOWL" OR "carrier current"');
});
