import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig } from "../src/lib/config.ts";
import { describeCorpus } from "../src/lib/agent/agent.ts";
import { sourceName } from "../src/lib/labels.ts";
import { collectSeenIds } from "../src/components/chat/Markdown.tsx";

const config = parseConfig("name: Family letters\ncollections: { letters: { name: Letters, item: letter }, news: { name: The Daily News, label: Newspaper, item: issue, cite: date } }");

test("the agent is told about the corpus from its settings and contents", () => {
  const text = describeCorpus({
    ...config,
    stats: { pages: 1200, groups: ["body"], hasImages: false, collections: {
      letters: { items: 1, pages: 2, yearFrom: null, yearTo: null, exampleItem: "a1" },
      news: { items: 1198, pages: 1198, yearFrom: 1901, yearTo: 1905, exampleItem: "dn19030502" },
    } },
  }, "Transcribed by hand.");
  assert.match(text, /"Family letters"\. Transcribed by hand\./);
  assert.match(text, /- \/letters — Letters, 1 letter\. One directory each, e\.g\. a1\./);
  assert.match(text, /- \/news — The Daily News \(newspaper\), 1,198 issues, 1901–1905\./);
  assert.match(text, /\/letters\/a1\/p001\.txt/);
});

test("sources are named by title, or by date for periodicals", () => {
  const r = { title: "To Ada", date: "1912~", page: 2, pageLabel: null };
  assert.equal(sourceName({ ...r, collection: "letters" }, config.collections), "To Ada · c. 1912 · p. 2");
  assert.equal(sourceName({ ...r, collection: "news", date: "1903-05-02", pageLabel: "B1" }, config.collections), "The Daily News · May 2, 1903 · p. B1");
  assert.equal(sourceName({ ...r, collection: "news", date: null }, config.collections), "To Ada · p. 2");
});

test("citations count as seen from page files in any collection", () => {
  const seen = new Set<string>();
  collectSeenIds("/letters/a1/p001.txt:4:[r1 body] x\n/news/dn1/p012.txt:9:[r30 Text] y", seen);
  assert.deepEqual([...seen], ["a1.p1.r1", "dn1.p12.r30"]);
});
