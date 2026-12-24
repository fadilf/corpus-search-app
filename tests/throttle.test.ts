import { test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { throttleSnapshots } from "../src/lib/agent/agent.ts";

async function collect<T>(it: AsyncIterable<T>) {
  const out: { value: T; at: number }[] = [];
  const t0 = Date.now();
  for await (const value of it) out.push({ value, at: Date.now() - t0 });
  return out;
}

test("a burst of snapshots collapses to the first and the last", async () => {
  async function* burst() { for (let i = 1; i <= 1000; i++) yield i; }
  const out = await collect(throttleSnapshots(burst(), 200));
  assert.deepEqual(out.map((o) => o.value), [1, 1000]);
});

test("the newest snapshot is sent once its interval is up, even while the source is quiet", async () => {
  async function* slow() {
    yield 1; yield 2; // 2 arrives inside 1's interval
    await sleep(500); // source quiet (e.g. a long tool call)
    yield 3;
  }
  const out = await collect(throttleSnapshots(slow(), 100));
  assert.deepEqual(out.map((o) => o.value), [1, 2, 3]);
  assert.ok(out[1].at < 400, `2 was held until the source spoke again (${out[1].at} ms)`);
});

test("at most one snapshot per interval over a steady stream, always ending with the last", async () => {
  async function* steady() { for (let i = 1; i <= 60; i++) { yield i; await sleep(5); } }
  const out = await collect(throttleSnapshots(steady(), 100));
  assert.equal(out.at(-1)!.value, 60);
  assert.ok(out.length <= 6, `${out.length} snapshots for ~300 ms`);
  for (let i = 2; i < out.length - 1; i++) assert.ok(out[i].at - out[i - 1].at >= 95);
});

test("errors from the source propagate", async () => {
  async function* failing() { yield 1; throw new Error("boom"); }
  await assert.rejects(collect(throttleSnapshots(failing(), 50)), /boom/);
});

test("stopping early closes the source", async () => {
  let closed = false;
  async function* endless() { try { for (let i = 0; ; i++) { yield i; await sleep(1); } } finally { closed = true; } }
  for await (const v of throttleSnapshots(endless(), 10)) if (v > 20) break;
  await sleep(50);
  assert.ok(closed);
});
