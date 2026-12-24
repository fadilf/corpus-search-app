import { test } from "node:test";
import assert from "node:assert/strict";
import { generateText, streamText, tool } from "ai";
import { z } from "zod";
import { llmConfig, llmConfigProblem, modelFactory } from "../src/lib/agent/provider.ts";

process.env.CORPUS_CONFIG = "sample/corpus.yaml";

/** A fetch that records each request and answers with a minimal chat completion. */
function recordingFetch() {
  const requests: { url: string; headers: Headers; body: any }[] = [];
  const fetch = (async (input: any, init?: any) => {
    requests.push({ url: String(input), headers: new Headers(init?.headers), body: JSON.parse(init?.body ?? "{}") });
    return new Response(
      JSON.stringify({
        id: "gen-1",
        object: "chat.completion",
        created: 0,
        model: "m",
        choices: [{ index: 0, message: { role: "assistant", content: "hello" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

test("OpenRouter stays the default, with the current env unchanged", () => {
  const env = { OPENROUTER_API_KEY: "or-key", AGENT_MODEL: "google/gemini-4-neon", SUBAGENT_MODEL: "google/gemini-4-neon" };
  assert.deepEqual(llmConfig(env), { kind: "openrouter", apiKey: "or-key", agentModel: "google/gemini-4-neon", subagentModel: "google/gemini-4-neon", vision: true });
  assert.equal(llmConfigProblem(env), null);
  assert.match(llmConfigProblem({})!, /OPENROUTER_API_KEY is missing/);
  assert.equal(llmConfig({ OPENROUTER_API_KEY: "k" }).agentModel, "google/gemini-4-neon");
  assert.equal(llmConfig({ OPENROUTER_API_KEY: "k", AGENT_MODEL: "a" }).subagentModel, "a");
  assert.equal(llmConfig({ LLM_API_KEY: "llm-key" }).apiKey, "llm-key", "LLM_API_KEY also works for OpenRouter");
});

test("LLM_BASE_URL switches to an OpenAI-compatible endpoint, and the OpenRouter key never goes there", () => {
  const env = { LLM_BASE_URL: "https://api.example.com/v1/", OPENROUTER_API_KEY: "or-key", AGENT_MODEL: "big", SUBAGENT_MODEL: "small" };
  assert.deepEqual(llmConfig(env), { kind: "openai-compatible", baseURL: "https://api.example.com/v1", apiKey: undefined, agentModel: "big", subagentModel: "small", vision: false });
  assert.equal(llmConfig({ ...env, LLM_API_KEY: "llm-key" }).apiKey, "llm-key");
  assert.equal(llmConfigProblem(env), null, "a key is optional, e.g. for a local server");
  assert.match(llmConfigProblem({ LLM_BASE_URL: "https://api.example.com/v1" })!, /AGENT_MODEL/);
  assert.match(llmConfigProblem({ LLM_BASE_URL: "not a url", AGENT_MODEL: "m" })!, /not a valid URL/);
  assert.match(llmConfigProblem({ LLM_BASE_URL: "ftp://x/v1", AGENT_MODEL: "m" })!, /http or https/);
  assert.equal(llmConfig({ LLM_BASE_URL: "  ", OPENROUTER_API_KEY: "k" }).kind, "openrouter", "blank means unset");
});

test("custom endpoint: requests go to its /chat/completions with its key and no OpenRouter headers", async () => {
  const { fetch, requests } = recordingFetch();
  const config = llmConfig({ LLM_BASE_URL: "https://api.example.com/v1", LLM_API_KEY: "llm-key", OPENROUTER_API_KEY: "or-key", AGENT_MODEL: "my-model" });
  const result = await generateText({ model: modelFactory(config, fetch)(config.agentModel), prompt: "hi" });

  assert.equal(result.text, "hello");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://api.example.com/v1/chat/completions");
  assert.equal(requests[0].headers.get("authorization"), "Bearer llm-key");
  assert.equal(requests[0].headers.get("x-title"), null);
  assert.equal(requests[0].body.model, "my-model");
  assert.ok(!JSON.stringify(requests[0]).includes("or-key"));
});

test("custom endpoint without a key sends no Authorization header", async () => {
  const { fetch, requests } = recordingFetch();
  const config = llmConfig({ LLM_BASE_URL: "http://localhost:11434/v1", AGENT_MODEL: "llama" });
  await generateText({ model: modelFactory(config, fetch)(config.agentModel), prompt: "hi" });
  assert.equal(requests[0].url, "http://localhost:11434/v1/chat/completions");
  assert.equal(requests[0].headers.get("authorization"), null);
});

test("OpenRouter: requests go to openrouter.ai with the OpenRouter key and app title", async () => {
  const { fetch, requests } = recordingFetch();
  const config = llmConfig({ OPENROUTER_API_KEY: "or-key" });
  await generateText({ model: modelFactory(config, fetch)(config.agentModel), prompt: "hi" });
  assert.equal(requests[0].url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(requests[0].headers.get("authorization"), "Bearer or-key");
  assert.equal(requests[0].headers.get("x-title"), "Speeches & Songs");
  assert.equal(requests[0].body.model, "google/gemini-4-neon");
});

test("custom endpoint: streamed tool calls (what the agent loop uses) are parsed and usage is requested", async () => {
  const requests: any[] = [];
  const chunk = (delta: any, finish: string | null = null, usage?: any) =>
    `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`;
  const fetch = (async (_input: any, init?: any) => {
    requests.push(JSON.parse(init.body));
    const sse =
      chunk({ role: "assistant", tool_calls: [{ index: 0, id: "call1", type: "function", function: { name: "search", arguments: "" } }] }) +
      chunk({ tool_calls: [{ index: 0, function: { arguments: '{"query":"KTRU"}' } }] }) +
      chunk({}, "tool_calls", { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }) +
      "data: [DONE]\n\n";
    return new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
  }) as typeof globalThis.fetch;

  const config = llmConfig({ LLM_BASE_URL: "https://api.example.com/v1", AGENT_MODEL: "m" });
  const result = streamText({
    model: modelFactory(config, fetch)(config.agentModel),
    prompt: "hi",
    tools: { search: tool({ inputSchema: z.object({ query: z.string() }) }) },
  });
  const calls = await result.toolCalls;
  assert.deepEqual(calls.map((c) => [c.toolName, c.input]), [["search", { query: "KTRU" }]]);
  assert.equal((await result.usage).inputTokens, 5);
  assert.equal(requests[0].stream, true);
  assert.deepEqual(requests[0].stream_options, { include_usage: true });
  assert.equal(requests[0].tools[0].function.name, "search");
});

test("vision (view_region) is on by default for OpenRouter and opt-in for a custom endpoint", () => {
  assert.equal(llmConfig({ OPENROUTER_API_KEY: "k" }).vision, true);
  assert.equal(llmConfig({ OPENROUTER_API_KEY: "k", AGENT_VISION: "0" }).vision, false);
  assert.equal(llmConfig({ LLM_BASE_URL: "https://api.example.com/v1", AGENT_MODEL: "m" }).vision, false);
  assert.equal(llmConfig({ LLM_BASE_URL: "https://api.example.com/v1", AGENT_MODEL: "m", AGENT_VISION: "1" }).vision, true);
});

/** A conversation where a tool returned an image, as view_region's toModelOutput produces it. */
const imageToolResult = () => [
  { role: "user" as const, content: "What does the photo show?" },
  { role: "assistant" as const, content: [{ type: "tool-call" as const, toolCallId: "call1", toolName: "view_region", input: { regions: ["thr19691113.p1.r1"] } }] },
  {
    role: "tool" as const,
    content: [{
      type: "tool-result" as const, toolCallId: "call1", toolName: "view_region",
      output: {
        type: "content" as const,
        value: [
          { type: "text" as const, text: "thr19691113.p1.r1 (Picture, Thresher Nov 13, 1969, p. 1):" },
          { type: "file" as const, data: { type: "data" as const, data: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]) }, mediaType: "image/jpeg" },
        ],
      },
    }],
  },
];
const toolMessage = (body: any) => body.messages.find((m: any) => m.role === "tool");

test("images in tool results reach the model as image_url parts: OpenRouter, and a custom endpoint with AGENT_VISION=1", async () => {
  for (const env of [{ OPENROUTER_API_KEY: "k" }, { LLM_BASE_URL: "https://api.example.com/v1", AGENT_MODEL: "m", AGENT_VISION: "1" }]) {
    const { fetch, requests } = recordingFetch();
    const config = llmConfig(env);
    await generateText({ model: modelFactory(config, fetch)(config.agentModel), messages: imageToolResult() });
    const content = toolMessage(requests[0].body).content;
    assert.ok(Array.isArray(content), `${config.kind}: tool content is multi-part`);
    assert.deepEqual(content.find((p: any) => p.type === "image_url"), { type: "image_url", image_url: { url: "data:image/jpeg;base64,/9j/4A==" } }, config.kind);
  }
});
