import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { SCHEMA } from "../src/lib/schema.ts";
import { makePdf } from "./make-pdf.ts";

// A one-page fixture corpus: one issue, two positioned regions and one without a box, plus its PDF.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "view-region-"));
const pdfDir = path.join(dir, "pdfs");
fs.mkdirSync(pdfDir);
{
  const db = new Database(path.join(dir, "corpus.db"));
  db.exec(SCHEMA);
  db.prepare("INSERT INTO items (id, collection, title, date, year, year_end, num_pages) VALUES ('thr19691113', 'thresher', 'Thresher', '1969-11-13', 1969, 1969, 1)").run();
  // OCR boxes are in a 2448 × 3168 pixel space (4× the 612 × 792 pt page).
  db.prepare("INSERT INTO pages (id, item_id, page, render_w, render_h, image) VALUES ('thr19691113.p1', 'thr19691113', 1, 2448, 3168, 'thr19691113-1.pdf')").run();
  const region = db.prepare("INSERT INTO regions (id, page_id, item_id, idx, cls, grp, x0, y0, x1, y1, text) VALUES (?, 'thr19691113.p1', 'thr19691113', ?, ?, ?, ?, ?, ?, ?, ?)");
  region.run("thr19691113.p1.r1", 1, "Picture", "other", 400, 400, 1600, 800, "");
  region.run("thr19691113.p1.r2", 2, "Text", "body", 200, 0, 1000, 3168, "a full-height column");
  region.run("thr19691113.p1.r4", 4, "Caption", "caption", 400, 900, 700, 960, "a small caption");
  region.run("thr19691113.p1.r3", 3, "Text", "body", null, null, null, null, "no box");
  db.close();

  fs.writeFileSync(path.join(pdfDir, "thr19691113-1.pdf"), makePdf({ content: "0 0 0 rg 100 492 200 100 re f" }));
}
process.env.CORPUS_DB = path.join(dir, "corpus.db");
process.env.PDF_SOURCE = `file://${pdfDir}`;
process.env.CORPUS_CONFIG = "examples/rice/corpus.yaml";

const { viewRegionTool } = await import("../src/lib/agent/tools.ts");

const run = (input: { regions: string[]; width?: number }, toolCallId: string) =>
  viewRegionTool.execute!(input, { toolCallId, messages: [] } as any) as Promise<{ viewed: any[] }>;
const toModel = (output: unknown, toolCallId: string) => viewRegionTool.toModelOutput!({ toolCallId, input: {} as any, output: output as any }) as Promise<any>;
const isJpeg = (d: Uint8Array) => d[0] === 0xff && d[1] === 0xd8;

test("view_region: renders crops for the model, reports bad IDs, and stores no image in its output", async () => {
  const output = await run({ regions: ["thr19691113.p1.r1", "thr19691113.p1.r3", "thr19691113.p1.r99", "nonsense"] }, "c1");
  assert.deepEqual(output.viewed, [
    { id: "thr19691113.p1.r1", kind: "Picture", source: "The Thresher · Nov 13, 1969 · p. 1", width: 1000 },
    { id: "thr19691113.p1.r3", kind: "whole page", source: "The Thresher · Nov 13, 1969 · p. 1", width: 1000 },
    { id: "thr19691113.p1.r99", error: "Unknown region ID" },
    { id: "nonsense", error: "Unknown region ID" },
  ]);
  assert.ok(JSON.stringify(output).length < 1000, "the stored/streamed output has no image data");

  const model = await toModel(output, "c1");
  assert.equal(model.type, "content");
  const files = model.value.filter((p: any) => p.type === "file");
  assert.equal(files.length, 2);
  assert.equal(files[0].mediaType, "image/jpeg");
  assert.ok(isJpeg(files[0].data.data));
  assert.match(model.value[0].text, /^thr19691113\.p1\.r1 \(Picture, The Thresher/);
  assert.ok(model.value.some((p: any) => p.type === "text" && p.text.startsWith("nonsense:")));
});

test("view_region: re-renders when the history is rebuilt (no cached crop)", async () => {
  const output = await run({ regions: ["thr19691113.p1.r1"] }, "c2");
  const first = await toModel(output, "c2");
  const again = await toModel(output, "c2"); // cache entry already consumed
  const bytes = (m: any) => m.value.find((p: any) => p.type === "file").data.data;
  assert.deepEqual(bytes(again), bytes(first));
});

test("view_region: width defaults to 1000, honours the request, never upscales, and caps the height", async () => {
  // r1 is 1232 px wide with padding.
  assert.equal((await run({ regions: ["thr19691113.p1.r1"], width: 300 }, "c3")).viewed[0].width, 300);
  assert.equal((await run({ regions: ["thr19691113.p1.r1"], width: 1600 }, "c4")).viewed[0].width, 1232);
  // r4 is 332 px wide: never upscaled.
  assert.equal((await run({ regions: ["thr19691113.p1.r4"], width: 1600 }, "c5")).viewed[0].width, 332);
  // r2 is 832 × 3200 px with padding: scaled so it is at most 2400 px tall.
  assert.equal((await run({ regions: ["thr19691113.p1.r2"] }, "c6")).viewed[0].width, 624);
});

test("view_region: a missing PDF is reported, not thrown", async () => {
  fs.renameSync(path.join(pdfDir, "thr19691113-1.pdf"), path.join(pdfDir, "moved.pdf"));
  try {
    const output = await run({ regions: ["thr19691113.p1.r1"] }, "c7");
    assert.deepEqual(output.viewed, [{ id: "thr19691113.p1.r1", error: "Scan image not available" }]);
    const model = await toModel(output, "c7");
    assert.deepEqual(model.value, [{ type: "text", text: "thr19691113.p1.r1: Scan image not available" }]);
  } finally {
    fs.renameSync(path.join(pdfDir, "moved.pdf"), path.join(pdfDir, "thr19691113-1.pdf"));
  }
});

test("view_region in the agent loop: the next model call sees the image, and so does a rebuilt history", async () => {
  const { MockLanguageModelV4 } = await import("ai/test");
  const { convertToModelMessages, readUIMessageStream, toUIMessageStream } = await import("ai");
  const { createArchiveAgent } = await import("../src/lib/agent/agent.ts");
  const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } };
  const prompts: any[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (options: any) => {
      prompts.push(options.prompt);
      return prompts.length === 1
        ? { content: [{ type: "tool-call", toolCallId: "v1", toolName: "view_region", input: JSON.stringify({ regions: ["thr19691113.p1.r1"] }) }], finishReason: { unified: "tool-calls", raw: undefined }, usage, warnings: [] }
        : { content: [{ type: "text", text: "A black box." }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] };
    },
    doStream: async (options: any) => {
      prompts.push(options.prompt);
      const chunks: any[] = prompts.length === 1
        ? [{ type: "tool-call", toolCallId: "v2", toolName: "view_region", input: JSON.stringify({ regions: ["thr19691113.p1.r1"] }) }, { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage }]
        : [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "A black box." }, { type: "text-end", id: "t" }, { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage }];
      return { stream: new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(x); c.close(); } }) };
    },
  });
  const imageIn = (prompt: any[]) =>
    prompt.filter((m) => m.role === "tool").flatMap((m) => m.content).flatMap((p: any) => (p.output?.type === "content" ? p.output.value : [])).find((p: any) => p.type === "file");

  const agent = createArchiveAgent(model);
  assert.ok("view_region" in agent.tools);
  const result = await agent.generate({ prompt: "What does the photo show?" });
  assert.equal(result.text, "A black box.");
  assert.equal(imageIn(prompts[1])?.mediaType, "image/jpeg", "the step after the call carries the crop");

  // The route's path: stream → UI message (what's saved) → model messages on the next turn.
  prompts.length = 0;
  const streamed = await agent.stream({ prompt: "What does the photo show?" });
  let ui: any;
  for await (const m of readUIMessageStream({ stream: toUIMessageStream({ stream: streamed.stream }) })) ui = m;
  assert.ok(!JSON.stringify(ui).includes("base64") && JSON.stringify(ui).length < 5000, "the saved message holds no image");
  const rebuilt = await convertToModelMessages([{ id: "u", role: "user", parts: [{ type: "text", text: "q" }] }, ui], { tools: agent.tools });
  assert.equal(imageIn(rebuilt)?.mediaType, "image/jpeg", "history re-renders the crop");

  assert.ok(!("view_region" in createArchiveAgent(model, model, { vision: false }).tools));
});
