/** `corpus doctor`: checks a site's settings, corpus and services. `corpus start` runs the offline part first. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isStepCount, streamText, tool, type LanguageModel } from "ai";
import sharp from "sharp";
import { z } from "zod";
import { rgPath } from "../src/lib/agent/corpus-fs.ts";
import { llmConfig, llmConfigProblem, modelFactory } from "../src/lib/agent/provider.ts";
import { appDb, appDbPath } from "../src/lib/app-db.ts";
import { dailyLimits } from "../src/lib/chats.ts";
import { agentEnabled, getConfig } from "../src/lib/config.ts";
import { getCorpusInfo } from "../src/lib/corpus.ts";
import { getDb } from "../src/lib/db.ts";
import { sitePath } from "../src/lib/paths.ts";
import { getFileStore } from "../src/lib/storage.ts";
import { listUsers } from "../src/lib/users.ts";

/** error: the site won't work. warning: something is missing or risky. */
export type Finding = { level: "ok" | "warning" | "error"; text: string };
const env = process.env;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Settings and local files. Quick, and sends nothing anywhere. */
export function checkSite(): Finding[] {
  const found: Finding[] = [];
  const add = (level: Finding["level"], text: string) => found.push({ level, text });
  /** Runs one check; what it throws becomes an error. */
  const check = (what: string, fn: () => void) => { try { fn(); } catch (e) { add("error", `${what}: ${message(e)}`); } };

  let configured = false;
  check("Settings", () => { getConfig(); configured = true; });
  if (configured) check("Corpus", () => {
    const file = sitePath(env.CORPUS_DB || "data/corpus.db"), tree = sitePath(env.CORPUS_TREE || "data/tree");
    if (!fs.existsSync(file)) throw new Error(`there is no ${file}. Import your documents, then run: corpus build`);
    const { stats } = getCorpusInfo();
    if (!fs.existsSync(tree)) throw new Error(`there is no ${tree}, which the agent reads. Run: corpus build`);
    const n = Object.keys(stats.collections).length;
    add(stats.pages ? "ok" : "warning", `Corpus: ${stats.pages.toLocaleString("en")} pages in ${n} collection${n === 1 ? "" : "s"}`);
  });
  check("Accounts and conversations", () => {
    const db = appDb();
    db.exec("BEGIN IMMEDIATE; ROLLBACK"); // fails if the file can't be written
    if (!listUsers().some((u) => u.role === "admin" && !u.disabled)) add("warning", "There is no admin yet. Run: corpus user add you@example.org --admin");
    else add("ok", `Accounts and conversations: ${appDbPath()}`);
  });
  check("Limits", () => { if (configured) dailyLimits(null, getConfig().access.limits); });

  const secret = env.AUTH_SECRET?.trim() ?? "";
  if (secret.length < 32) add("error", `AUTH_SECRET is ${secret ? "shorter than 32 characters" : "missing"}. Put a random value in .env, e.g. from: openssl rand -base64 33`);
  if (env.AUTH_DISABLED === "1") add("error", "AUTH_DISABLED=1 is for development only. Remove it");
  if (!env.AUTH_URL) add("warning", "AUTH_URL is not set. Set it to the site's address, or sign-in behind a proxy and invite links may not work");
  else check("AUTH_URL", () => {
    const url = new URL(env.AUTH_URL!);
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol !== "https:" && !local) add("warning", `AUTH_URL is ${url.origin}: without https, passwords and session cookies can be read on the way`);
  });
  for (const id of ["GITHUB", "GOOGLE", "OIDC"]) {
    const needed = [...(id === "OIDC" ? ["AUTH_OIDC_ISSUER"] : []), `AUTH_${id}_ID`, `AUTH_${id}_SECRET`];
    const missing = needed.filter((n) => !env[n]);
    if (missing.length && missing.length < needed.length) add("error", `${missing.join(" and ")} ${missing.length === 1 ? "is" : "are"} missing`);
  }
  if (env.AUTH_LOCAL === "0" && !env.AUTH_GITHUB_ID && !env.AUTH_GOOGLE_ID && !env.AUTH_OIDC_ISSUER && !env.AUTH_PASSWORD) add("error", "Nobody can sign in: AUTH_LOCAL=0 and no other method is set up");

  if (agentEnabled()) {
    const problem = llmConfigProblem();
    if (problem) add("warning", problem);
    if (env.LLM_BASE_URL && env.LLM_PROVIDER?.trim().toLowerCase() === "openrouter") add("warning", "LLM_BASE_URL is ignored, because LLM_PROVIDER is openrouter");
    const rg = spawnSync(rgPath(), ["--version"], { encoding: "utf8" });
    if (rg.status !== 0) add("warning", `ripgrep doesn't run (${rgPath()}); the agent will use the slower grep. Reinstall with: npm ci`);
  } else add("ok", "Agent: off (LLM_PROVIDER=none)");
  return found;
}

/** Whether page files, single sign-on and the model answer. Asks the model a few short questions, which costs a little. */
export async function checkServices(): Promise<Finding[]> {
  const results = await Promise.all([checkFiles(), checkSignOn(), checkAgent()]);
  return results.flat();
}

async function checkFiles(): Promise<Finding[]> {
  const where = env.PDF_SOURCE || "the bundle";
  try {
    const db = getDb();
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM pages WHERE image IS NOT NULL").get() as { n: number };
    if (!n) return [{ level: "ok", text: "Page images: this corpus has none" }];
    const some = db.prepare("SELECT image FROM pages WHERE image IS NOT NULL LIMIT 1 OFFSET ?").pluck();
    const keys = [...new Set([0, 0.25, 0.5, 0.75, 0.999].map((f) => some.get(Math.floor(n * f)) as string))];
    const files = await Promise.all(keys.map((k) => getFileStore().get(k)));
    const missing = keys.filter((_, i) => !files[i]);
    if (missing.length) return [{ level: "warning", text: `Page images: ${missing.length} of ${keys.length} tried are not in ${where}, e.g. ${missing[0]}` }];
    return [{ level: "ok", text: `Page images: ${keys.length} of ${keys.length} tried were found in ${where}` }];
  } catch (e) {
    return [{ level: "error", text: `Page images in ${where}: ${message(e)}` }];
  }
}

async function checkSignOn(): Promise<Finding[]> {
  const issuer = env.AUTH_OIDC_ISSUER;
  if (!issuer) return [];
  try {
    const res = await fetch(`${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`it answered ${res.status}`);
    const doc = (await res.json()) as Record<string, unknown>;
    // The sign-in library compares these exactly.
    if (doc.issuer !== issuer) throw new Error(`it calls itself ${doc.issuer}; AUTH_OIDC_ISSUER must be exactly that`);
    if (!doc.userinfo_endpoint) throw new Error("it has no userinfo endpoint, which this app needs");
    return [{ level: "ok", text: `Single sign-on: ${issuer} answers` }];
  } catch (e) {
    return [{ level: "error", text: `Single sign-on at ${issuer}: ${message(e)}` }];
  }
}

async function checkAgent(): Promise<Finding[]> {
  if (!agentEnabled() || llmConfigProblem()) return [];
  const config = llmConfig();
  const found: Finding[] = [];
  const models = [...new Set([config.agentModel, config.subagentModel])];
  // Images are tried even when off, to say whether they could be on.
  const [tools, image] = await Promise.all([
    Promise.all(models.map((m) => tryTools(modelFactory(config)(m)))),
    tryImage(modelFactory({ ...config, vision: true })(config.agentModel)),
  ]);
  tools.forEach((problem, i) => found.push(problem
    ? { level: "error", text: `Agent: ${models[i]} ${problem}` }
    : { level: "ok", text: `Agent: ${models[i]} answers and can use tools` }));
  if (tools[0]) return found; // nothing useful to add about images
  if (config.vision && image) found.push({ level: "warning", text: `Agent: ${config.agentModel} can't look at page images: it ${image}. Set AGENT_VISION=0, or questions that need one will fail` });
  else if (!config.vision && !image && !env.AGENT_VISION) found.push({ level: "ok", text: "Agent: this model can also look at page images. To let it, set AGENT_VISION=1" });
  else if (config.vision) found.push({ level: "ok", text: "Agent: it can look at page images" });
  return found;
}

const TIMEOUT = 90_000;

/** One streamed exchange in which the model must call a tool. Returns the final text, or throws what went wrong. */
async function ask(model: LanguageModel, prompt: string, output: any): Promise<{ called: boolean; text: string }> {
  let called = false, failure: unknown;
  const result = streamText({
    model, prompt, stopWhen: isStepCount(3), maxRetries: 1, abortSignal: AbortSignal.timeout(TIMEOUT),
    onError: ({ error }) => { failure ??= error; },
    tools: { open_box: tool({ description: "Opens a box and shows what is inside.", inputSchema: z.object({ number: z.number().describe("The box's number") }), execute: async () => { called = true; return "opened"; }, toModelOutput: () => output }) },
  });
  let text = "";
  try { for await (const part of result.textStream) text += part; await result.steps; } catch (e) { failure ??= e; }
  if (failure) throw failure;
  return { called, text };
}

const failed = (e: any) => e?.name === "TimeoutError" || e?.name === "AbortError" ? `did not finish within ${TIMEOUT / 1000} seconds` : `failed: ${e?.statusCode ? `${e.statusCode} ` : ""}${message(e).slice(0, 300)}`;

/** Null if the model streams, calls a tool and uses its result; else what went wrong. */
export async function tryTools(model: LanguageModel): Promise<string | null> {
  try {
    const { called, text } = await ask(model, "Open box 7 with the tool, then tell me the word inside it.", { type: "text", value: "The word inside is: marmalade" });
    if (!called) return "did not call the tool it was told to use. The agent needs a model that can call tools";
    return /marmalade/i.test(text) ? null : "called a tool but did not use what it returned";
  } catch (e) {
    return failed(e);
  }
}

/** Null if the model sees an image that a tool returns; else what went wrong. */
export async function tryImage(model: LanguageModel): Promise<string | null> {
  try {
    const red = await sharp({ create: { width: 256, height: 256, channels: 3, background: "#e00000" } }).jpeg().toBuffer();
    const { called, text } = await ask(model, "Open box 3 with the tool. It holds a picture of a single color. Which color? Answer with one word.",
      { type: "content", value: [{ type: "text", text: "The picture:" }, { type: "file", data: { type: "data", data: new Uint8Array(red) }, mediaType: "image/jpeg" }] });
    return called && /\bred\b/i.test(text) ? null : "did not see a test image";
  } catch (e) {
    return failed(e);
  }
}

/** The server that `npm run build` made, next to node_modules. */
export const serverFile = (appDir: string) => [path.join(appDir, "server.js"), path.join(appDir, ".next/standalone/server.js")].find((f) => fs.existsSync(f));
