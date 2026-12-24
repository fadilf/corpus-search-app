/** `corpus init`, provider presets, and what `corpus doctor` says about a site and a model. */
import "./sample.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { llmConfig, llmConfigProblem, modelFactory } from "../src/lib/agent/provider.ts";
import { parseConfig } from "../src/lib/config.ts";
import { dir } from "./sample.ts";
import { checkServices, checkSite, tryImage, tryTools } from "../scripts/doctor.ts";
import { corpusYaml, envFile, init, siteUrl } from "../scripts/init.ts";

const answers = { name: "Café: \"Letters\"", collections: ["Lettres d'été", "日記", "Lettres d'ete"], url: "https://a.example.org", public: true, provider: "openai", key: "sk-$x'y#z", model: "m" };

test("init: any names and keys give files the app reads back unchanged", () => {
  const config = parseConfig(corpusYaml(answers));
  assert.equal(config.name, answers.name);
  assert.deepEqual(Object.entries(config.collections).map(([id, c]) => [id, c.name]), [["lettres-d-ete", "Lettres d'été"], ["collection-2", "日記"], ["lettres-d-ete-3", "Lettres d'ete"]]);
  assert.equal(config.access.read, "public");
  const env = parseEnv(envFile(answers));
  assert.equal(env.LLM_API_KEY, answers.key);
  assert.equal(env.AUTH_URL, answers.url);
  assert.ok(env.AUTH_SECRET!.length >= 32);
  assert.equal(llmConfigProblem(env), null);
  assert.throws(() => envFile({ ...answers, key: "a\nAUTH_DISABLED=1" }), /line breaks/);
});

test("init: addresses", () => {
  assert.equal(siteUrl("archive.example.org"), "https://archive.example.org");
  assert.equal(siteUrl("localhost:3000"), "http://localhost:3000");
  assert.equal(siteUrl("http://10.0.0.5:8080/"), "http://10.0.0.5:8080");
  assert.throws(() => siteUrl("https://example.org/archive"), /without a path/);
});

test("init: existing files are kept, and .env is private", async () => {
  const site = fs.mkdtempSync(path.join(os.tmpdir(), "init-")), before = process.cwd();
  try {
    process.chdir(site);
    fs.writeFileSync("corpus.yaml", "mine");
    await init({ url: "https://a.example.org", provider: "none" }, () => {});
    assert.equal(fs.readFileSync("corpus.yaml", "utf8"), "mine");
    assert.equal(fs.statSync(".env").mode & 0o777, 0o600);
    assert.match(fs.readFileSync("Caddyfile", "utf8"), /^a\.example\.org \{$/m);
    const env = fs.readFileSync(".env", "utf8");
    await init({ provider: "openai" }, () => {});
    assert.equal(fs.readFileSync(".env", "utf8"), env);
  } finally {
    process.chdir(before);
    fs.rmSync(site, { recursive: true });
  }
});

test("LLM_PROVIDER presets", () => {
  const openai = llmConfig({ LLM_PROVIDER: "OpenAI", LLM_API_KEY: "k", OPENROUTER_API_KEY: "or", AGENT_MODEL: "m" });
  assert.deepEqual(openai, { kind: "openai-compatible", baseURL: "https://api.openai.com/v1", apiKey: "k", agentModel: "m", subagentModel: "m", vision: false });
  assert.match(llmConfigProblem({ LLM_PROVIDER: "openai", AGENT_MODEL: "m", OPENROUTER_API_KEY: "or" })!, /LLM_API_KEY is missing/);
  assert.match(llmConfigProblem({ LLM_PROVIDER: "gemini", LLM_API_KEY: "k" })!, /AGENT_MODEL to a model that Google Gemini serves/);
  assert.equal(llmConfigProblem({ LLM_PROVIDER: "ollama", AGENT_MODEL: "m" }), null);
  const ollama = llmConfig({ LLM_PROVIDER: "ollama", AGENT_MODEL: "m", LLM_BASE_URL: "http://gpu:11434/v1/" });
  assert.equal(ollama.kind === "openai-compatible" && ollama.baseURL, "http://gpu:11434/v1", "the address can be changed");
  assert.match(llmConfigProblem({ LLM_PROVIDER: "custom", AGENT_MODEL: "m" })!, /LLM_BASE_URL is missing/);
  assert.match(llmConfigProblem({ LLM_PROVIDER: "constructor" })!, /must be one of openrouter/);
  assert.match(llmConfigProblem({ LLM_PROVIDER: "none", OPENROUTER_API_KEY: "k" })!, /no agent/);
  assert.equal(llmConfig({ LLM_PROVIDER: "openrouter", LLM_BASE_URL: "https://x/v1", LLM_API_KEY: "k" }).kind, "openrouter");
});

/** An OpenAI-compatible server whose model behaves as its name says. */
const server = http.createServer(async (req, res) => {
  let raw = "";
  for await (const d of req) raw += d;
  const body = JSON.parse(raw), last = body.messages.at(-1), image = raw.includes("image_url");
  if (body.model === "blind" && image) { res.statusCode = 400; res.end(JSON.stringify({ error: { message: "no images in tool messages" } })); return; }
  res.setHeader("content-type", "text/event-stream");
  const send = (delta: object, finish: string | null = null) => res.write(`data: ${JSON.stringify({ id: "1", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
  if (last.role === "tool") { send({ content: body.model === "careless" ? "Done!" : image ? "Red" : "The word is marmalade." }); send({}, "stop"); }
  else if (body.model === "chatty") { send({ content: "I would open it, if I could." }); send({}, "stop"); }
  else { send({ tool_calls: [{ index: 0, id: "c", type: "function", function: { name: "open_box", arguments: '{"number":7}' } }] }); send({}, "tool_calls"); }
  res.end("data: [DONE]\n\n");
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
server.unref();
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/v1`;
const model = (id: string) => modelFactory(llmConfig({ LLM_BASE_URL: base, AGENT_MODEL: id, AGENT_VISION: "1" }))(id);

test("doctor tells models that can run the agent from ones that can't", async () => {
  assert.equal(await tryTools(model("good")), null);
  assert.match((await tryTools(model("chatty")))!, /did not call the tool/);
  assert.match((await tryTools(model("careless")))!, /did not use what it returned/);
  assert.equal(await tryImage(model("good")), null);
  assert.match((await tryImage(model("blind")))!, /400 no images in tool messages/);
});

test("doctor: a working site, then one thing wrong at a time", async () => {
  const good = { AUTH_SECRET: "x".repeat(40), AUTH_URL: "https://a.example.org", LLM_BASE_URL: base, AGENT_MODEL: "good", APP_DB: path.join(dir, "doctor.db") };
  const names = [...Object.keys(good), "LLM_PROVIDER", "LLM_API_KEY", "AGENT_VISION", "SUBAGENT_MODEL", "AGENT_DAILY_LIMIT", "AUTH_DISABLED", "AUTH_LOCAL", "AUTH_PASSWORD", "AUTH_GITHUB_ID", "AUTH_GITHUB_SECRET", "AUTH_GOOGLE_ID", "AUTH_OIDC_ISSUER", "CORPUS_TREE"];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  const withEnv = (extra: Record<string, string> = {}) => {
    for (const n of names) if (n !== "CORPUS_TREE") delete process.env[n];
    Object.assign(process.env, { CORPUS_TREE: saved.CORPUS_TREE }, good, extra);
    return checkSite();
  };
  const problems = (extra?: Record<string, string>) => withEnv(extra).filter((f) => f.level !== "ok" && !/no admin yet/.test(f.text)).map((f) => `${f.level}: ${f.text}`);
  try {
    assert.deepEqual(problems(), []);
    const services = await checkServices();
    assert.ok(services.every((f) => f.level === "ok"), JSON.stringify(services));
    assert.ok(services.some((f) => /set AGENT_VISION=1/.test(f.text)));
    for (const [extra, expected] of [
      [{ AUTH_SECRET: "" }, /^error: AUTH_SECRET is missing/],
      [{ AUTH_DISABLED: "1" }, /^error: AUTH_DISABLED/],
      [{ AUTH_GITHUB_ID: "x" }, /^error: AUTH_GITHUB_SECRET is missing/],
      [{ AUTH_LOCAL: "0" }, /^error: Nobody can sign in/],
      [{ AUTH_URL: "http://a.example.org" }, /^warning: .*without https/],
      [{ AUTH_URL: "a.example.org" }, /^error: AUTH_URL/],
      [{ AGENT_DAILY_LIMIT: "lots" }, /^error: Limits/],
      [{ CORPUS_TREE: "/nowhere" }, /^error: Corpus: there is no \/nowhere/],
      [{ LLM_PROVIDER: "openai" }, /^warning: .*LLM_API_KEY is missing/],
    ] as const) {
      const found = problems(extra as Record<string, string>);
      assert.equal(found.length, 1, `${JSON.stringify(extra)}: ${found}`);
      assert.match(found[0], expected);
    }
  } finally {
    for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n];
  }
});
