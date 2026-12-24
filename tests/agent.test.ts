import { test } from "node:test";
import assert from "node:assert/strict";
import "./sample.ts";
import { parseRegionId } from "../src/lib/ids.ts";
import sharp from "sharp";
import { showImagesTool, viewRegionTool } from "../src/lib/agent/tools.ts";
import { getMockAgent } from "../src/lib/agent/mock.ts";

// Drives the real tools and agent loop with a scripted model (no API key needed).

test("agent loop runs real tools, sub-agent report reaches the lead, images are validated and viewed", async () => {
  const agent = getMockAgent();
  const result = await agent.generate({ prompt: "What is in here?" });
  const calls = result.steps.flatMap((s) => s.toolResults);
  const byName = Object.fromEntries(calls.map((c: any) => [c.toolName, c.output]));

  const [, id] = result.text.match(/\[\[(.+?)\]\]/)!;
  const { idx } = parseRegionId(id)!;
  assert.ok(byName.search.totalPages > 0, "search ran against the corpus");
  assert.ok(byName.read.content.includes(`[r${idx} `), "read returned the cited page");
  assert.deepEqual(byName.show_images.shown.map((s: any) => s.id), [id]);
  assert.deepEqual(byName.view_region.viewed.map((v: any) => v.id), [id], "view_region ran");
  assert.ok(byName.delegate.parts.some((p: any) => p.type === "tool-grep"), "sub-agent's own tool calls are kept for the UI");
});

test("text beside a scan has no boxes, so images show its whole page, once", async () => {
  const ids = ["poems-the-tiger.p1.r2", "poems-the-tiger.p1.r3"];
  const opts = { toolCallId: "t", messages: [] } as any;
  const shown = await showImagesTool.execute!({ regions: [...ids, "speeches-1789-washington.p1.r1"] }, opts) as any;
  assert.deepEqual(shown.shown.map((s: any) => [s.id, s.kind]), [[ids[0], "whole page"]]);
  assert.match(shown.rejected, /speeches-1789-washington\.p1\.r1/);
  const out = await viewRegionTool.execute!({ regions: ids }, opts) as any;
  assert.deepEqual(out.viewed.map((v: any) => v.width ?? v.error), [1000, "On a page already shown here"]);
  const sent = await viewRegionTool.toModelOutput!({ toolCallId: "t", input: { regions: ids }, output: out }) as any;
  const { width, height } = await sharp(sent.value.find((p: any) => p.type === "file").data.data).metadata();
  assert.deepEqual([width, Math.round(height! / 10)], [1000, 129]);
});
