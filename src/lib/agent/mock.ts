import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { getDb } from "../db";
import { pageFile } from "../ids";
import { getStats } from "../stats";
import { createArchiveAgent, type ArchiveAgent } from "./agent";

/**
 * A scripted stand-in for the model, for tests and for UI work without an API key
 * (AGENT_MOCK=1, never in production). The tools it calls are real and run against
 * the real corpus; only the model's decisions and wording are scripted.
 */

type Step = { text?: string; tool?: { name: string; input: unknown } };

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 10, text: 10, reasoning: undefined },
};

let ids = 0;
function scripted(script: Step[]) {
  // Which step are we on? Count the tool results the model has been shown so far.
  const stepFor = (options: any) => script[Math.min((options.prompt as any[]).filter((m) => m.role === "tool").length, script.length - 1)];
  const finish = (step: Step) => ({ unified: step.tool ? "tool-calls" : "stop", raw: undefined }) as const;
  return new MockLanguageModelV4({
    doGenerate: async (options: any) => {
      const step = stepFor(options);
      const content: any[] = [];
      if (step.text) content.push({ type: "text", text: step.text });
      if (step.tool) content.push({ type: "tool-call", toolCallId: `call${++ids}`, toolName: step.tool.name, input: JSON.stringify(step.tool.input) });
      return { content, finishReason: finish(step), usage, warnings: [] };
    },
    doStream: async (options: any) => {
      const step = stepFor(options);
      const chunks: any[] = [];
      if (step.text) {
        const id = `t${++ids}`;
        chunks.push({ type: "text-start", id });
        for (const word of step.text.match(/\S+\s*/g) ?? []) chunks.push({ type: "text-delta", id, delta: word });
        chunks.push({ type: "text-end", id });
      }
      if (step.tool) chunks.push({ type: "tool-call", toolCallId: `call${++ids}`, toolName: step.tool.name, input: JSON.stringify(step.tool.input) });
      chunks.push({ type: "finish", finishReason: finish(step), usage });
      return { stream: simulateReadableStream({ chunks, chunkDelayInMs: 15 }) };
    },
  });
}

/** A short passage from the middle of the corpus for the script to be about, with a scan if there is one. */
function pickSubject() {
  const db = getDb();
  const { n } = db.prepare("SELECT MAX(rowid) AS n FROM regions").get() as { n: number };
  const { hasImages } = getStats(db);
  const rows = db.prepare(`SELECT r.id, r.idx, r.text, p.page, i.id AS item, i.collection FROM regions r
    JOIN pages p ON p.id = r.page_id JOIN items i ON i.id = r.item_id
    WHERE r.rowid >= ? AND length(r.text) BETWEEN 20 AND 200 ${hasImages ? "AND r.x0 IS NOT NULL AND p.image IS NOT NULL" : ""} LIMIT 200`);
  const from = (start: number) => rows.all(start) as { id: string; idx: number; text: string; page: number; item: string; collection: string }[];
  for (const r of [...from(Math.floor(n / 2)), ...from(0)]) {
    const word = r.text.match(/\p{L}{6,}/gu)?.sort((a, b) => b.length - a.length)[0];
    if (word) return { ...r, word, hasImages, dir: `/${r.collection}/${r.item}`, file: pageFile(r.collection, r.item, r.page) };
  }
  throw new Error("AGENT_MOCK needs a corpus with some text");
}

function scripts(): { lead: Step[]; sub: Step[] } {
  const s = pickSubject();
  return {
    lead: [
      { text: `I'll start by searching for "${s.word}".`, tool: { name: "search", input: { query: s.word, collections: [s.collection] } } },
      { tool: { name: "delegate", input: { task: `Find every mention of "${s.word}" in ${s.dir} and report them with region IDs.` } } },
      { text: "Reading the key page in full.", tool: { name: "read", input: { path: s.file } } },
      ...(s.hasImages ? [
        { text: "Checking the scan against the text.", tool: { name: "view_region", input: { regions: [s.id] } } },
        { tool: { name: "show_images", input: { regions: [s.id], caption: "The passage this answer relies on." } } },
      ] : []),
      {
        text: `> Demo mode: a scripted model is driving real tools.

### Where "${s.word}" appears

One passage that mentions **${s.word}** reads "${s.text.replace(/\s+/g, " ")}" [[${s.id}]].

| Item | Page | Source |
|---|---|---|
| ${s.item} | ${s.page} | [[${s.id}]] |

A real model would read more pages and answer your question.`,
      },
    ],
    sub: [
      { tool: { name: "grep", input: { pattern: s.word, path: s.dir } } },
      { text: `Report: "${s.word}" is mentioned in [[${s.id}]].` },
    ],
  };
}

let mock: ArchiveAgent | null = null;
export function getMockAgent(): ArchiveAgent {
  if (!mock) {
    const { lead, sub } = scripts();
    mock = createArchiveAgent(scripted(lead), scripted(sub));
  }
  return mock;
}
