import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { LanguageModel } from "ai";
import { getConfig } from "../config";

/**
 * Where model calls go: OpenRouter, or any OpenAI-compatible endpoint (POST {baseURL}/chat/completions).
 * LLM_PROVIDER picks one of these; LLM_BASE_URL overrides a preset's address. Unset: custom if
 * LLM_BASE_URL is set, else OpenRouter.
 */
export const PROVIDERS: Record<string, { name: string; baseURL?: string; keyless?: boolean }> = {
  openrouter: { name: "OpenRouter" },
  openai: { name: "OpenAI", baseURL: "https://api.openai.com/v1" },
  gemini: { name: "Google Gemini", baseURL: "https://generativelanguage.googleapis.com/v1beta/openai" },
  ollama: { name: "Ollama", baseURL: "http://localhost:11434/v1", keyless: true },
  custom: { name: "Another OpenAI-compatible endpoint", keyless: true },
  none: { name: "No agent, only search" },
};

/**
 * vision: whether tool results may carry images (the view_region tool). On by default for
 * OpenRouter; an OpenAI-compatible endpoint must opt in with AGENT_VISION=1, since many
 * accept only text in tool messages. AGENT_VISION=0 turns it off everywhere.
 */
export type LlmConfig =
  | { kind: "openrouter"; apiKey: string | undefined; agentModel: string; subagentModel: string; vision: boolean }
  | { kind: "openai-compatible"; baseURL: string; apiKey: string | undefined; agentModel: string; subagentModel: string; vision: boolean };

type Env = Record<string, string | undefined>;

export const DEFAULT_OPENROUTER_MODEL = "google/gemini-4-neon";

const value = (env: Env, name: string) => {
  const v = env[name]?.trim();
  return v ? v : undefined;
};

const providerId = (env: Env) => value(env, "LLM_PROVIDER")?.toLowerCase() ?? (value(env, "LLM_BASE_URL") ? "custom" : "openrouter");

/** Reads the provider settings from the environment. */
export function llmConfig(env: Env = process.env): LlmConfig {
  const provider = providerId(env);
  const baseURL = provider === "openrouter" ? undefined : value(env, "LLM_BASE_URL") ?? PROVIDERS[provider]?.baseURL ?? "";
  const agentModel = value(env, "AGENT_MODEL") ?? DEFAULT_OPENROUTER_MODEL;
  const subagentModel = value(env, "SUBAGENT_MODEL") ?? agentModel;
  const vision = value(env, "AGENT_VISION");
  if (baseURL !== undefined) {
    // Only LLM_API_KEY: the OpenRouter key is never sent to another host.
    return { kind: "openai-compatible", baseURL: baseURL.replace(/\/+$/, ""), apiKey: value(env, "LLM_API_KEY"), agentModel, subagentModel, vision: vision === "1" };
  }
  return { kind: "openrouter", apiKey: value(env, "LLM_API_KEY") ?? value(env, "OPENROUTER_API_KEY"), agentModel, subagentModel, vision: vision !== "0" };
}

/** Why the agent can't run with these settings, or null if it can. Shown to the user as a 503. */
export function llmConfigProblem(env: Env = process.env): string | null {
  const provider = providerId(env);
  if (!Object.hasOwn(PROVIDERS, provider)) return `The agent is not configured (LLM_PROVIDER must be one of ${Object.keys(PROVIDERS).join(", ")}).`;
  if (provider === "none") return "This site has no agent.";
  const config = llmConfig(env);
  if (config.kind === "openrouter") {
    return config.apiKey ? null : "The agent is not configured (OPENROUTER_API_KEY is missing).";
  }
  if (!config.baseURL) return "The agent is not configured (LLM_BASE_URL is missing).";
  let url: URL;
  try {
    url = new URL(config.baseURL);
  } catch {
    return "The agent is not configured (LLM_BASE_URL is not a valid URL).";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "The agent is not configured (LLM_BASE_URL must be an http or https URL).";
  if (!config.apiKey && !PROVIDERS[provider].keyless) return "The agent is not configured (LLM_API_KEY is missing).";
  // The default model ID is an OpenRouter slug; another endpoint needs its own.
  if (!value(env, "AGENT_MODEL")) return `The agent is not configured (set AGENT_MODEL to a model that ${PROVIDERS[provider].baseURL ? PROVIDERS[provider].name : "LLM_BASE_URL"} serves).`;
  return null;
}

/** Returns a function that turns a model ID into a model on the configured endpoint. */
export function modelFactory(config: LlmConfig, fetch?: typeof globalThis.fetch): (modelId: string) => LanguageModel {
  if (config.kind === "openrouter") {
    const openrouter = createOpenRouter({
      apiKey: config.apiKey,
      headers: { "X-Title": getConfig().name.replace(/[^\x20-\x7e]/g, "").trim() || "corpus-search" },
      ...(fetch ? { fetch } : {}),
    });
    return (modelId) => openrouter(modelId);
  }
  const provider = createOpenAICompatible({
    name: "llm",
    baseURL: config.baseURL,
    apiKey: config.apiKey,
    includeUsage: true,
    // Without this, image parts in tool results are JSON-stringified into the text (base64 and all).
    supportsMultiPartToolContent: config.vision,
    ...(fetch ? { fetch } : {}),
  });
  return (modelId) => provider.chatModel(modelId);
}
