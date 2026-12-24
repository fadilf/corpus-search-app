/** `corpus init`: writes corpus.yaml, .env and a Caddyfile into the site folder. Never changes a file that exists. */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createInterface } from "node:readline/promises";
import { stringify } from "yaml";
import { PROVIDERS } from "../src/lib/agent/provider.ts";
import { parseConfig } from "../src/lib/config.ts";

export type Answers = { name: string; collections: string[]; url: string; public: boolean; provider: string; key: string; model: string };

/** "http://…", "https://…" or a bare host name → an origin. */
export function siteUrl(s: string): string {
  const url = new URL(/^https?:\/\//i.test(s) ? s : `${/^(localhost|127\.|\[::1\])/.test(s) ? "http" : "https"}://${s}`);
  if (url.pathname !== "/" || url.search || url.hash) throw new Error("The site must be at the top of its address, without a path");
  return url.origin;
}

const collectionId = (name: string) => name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function corpusYaml(a: Answers): string {
  const collections: Record<string, { name: string }> = {};
  a.collections.forEach((name, i) => {
    let id = collectionId(name) || `collection-${i + 1}`;
    if (Object.hasOwn(collections, id)) id += `-${i + 1}`;
    collections[id] = { name };
  });
  const yaml = `# Settings for this corpus. Everything you can set: docs/bundle-format.md
${stringify({ name: a.name, collections })}
# Who may use the site: docs/users.md
access:
  read: ${a.public ? "public" : "signin"}

# What the agent should know about the corpus: what it is, how good the text is, names that changed.
# agent:
#   about: |
#     Letters written between 1890 and 1920, transcribed by volunteers.
#   examples:
#     - What did people write about the flood?
`;
  parseConfig(yaml);
  return yaml;
}

/** A value both `node --env-file` and process.loadEnvFile read back unchanged. */
function envValue(v: string): string {
  if (/[\r\n]/.test(v)) throw new Error("Values can't contain line breaks");
  if (/^[\w./:@+,-]*$/.test(v)) return v;
  const quote = ["'", '"', "`"].find((q) => !v.includes(q) && !(q === '"' && v.includes("\\")));
  if (!quote) throw new Error("That value has too many kinds of quotes; edit .env by hand");
  return quote + v + quote;
}

export function envFile(a: Answers): string {
  const preset = PROVIDERS[a.provider];
  const custom = a.provider === "custom";
  const lines = [
    "# Secrets and addresses for this site. Keep this file private. All settings: .env.example in the app's repository",
    `AUTH_URL=${a.url}`,
    "# Signs the session cookies. Changing it signs everyone out",
    `AUTH_SECRET=${randomBytes(32).toString("base64url")}`,
    "",
    `# The agent's AI provider: ${Object.keys(PROVIDERS).join(", ")}. See docs/providers.md`,
    `LLM_PROVIDER=${a.provider}`,
  ];
  if (custom) lines.push("# For example http://litellm:4000/v1", "LLM_BASE_URL=");
  if (a.provider === "ollama") lines.push("# From inside Docker, a server on the same machine is http://host.docker.internal:11434/v1", "# LLM_BASE_URL=http://localhost:11434/v1");
  if (a.provider !== "none") {
    if (a.provider !== "ollama") lines.push(`LLM_API_KEY=${envValue(a.key)}`);
    if (a.provider === "openrouter" && !a.model) lines.push("# AGENT_MODEL=");
    else lines.push(`# A model ${preset.baseURL ? `at ${preset.name}` : "there"} that can call tools`, `AGENT_MODEL=${envValue(a.model)}`);
  }
  return lines.join("\n") + "\n";
}

export const caddyfile = (url: string) => `# Reverse proxy for docker compose --profile https. It gets and renews the certificate itself.
# Without Docker, use localhost:3000 in place of app:3000.
${new URL(url).host} {
	encode
	reverse_proxy app:3000
}
`;

type Flags = { name?: string; collections?: string; url?: string; public?: boolean; provider?: string; model?: string };

export async function init(flags: Flags, log: (s: string) => void = console.log): Promise<void> {
  const list = (s: string) => s.split(",").map((c) => c.trim()).filter(Boolean);
  const known = (p: string) => {
    if (!Object.hasOwn(PROVIDERS, p)) throw new Error(`Choose one of: ${Object.keys(PROVIDERS).join(", ")}`);
    return p;
  };
  const a: Answers = {
    name: flags.name?.trim() || "My archive",
    collections: list(flags.collections ?? "Documents"),
    url: siteUrl(flags.url ?? "http://localhost:3000"),
    public: !!flags.public,
    provider: known(flags.provider ?? "openrouter"),
    key: "",
    model: flags.model?.trim() ?? "",
  };
  if (!a.collections.length) throw new Error("Name at least one collection");
  const needYaml = !fs.existsSync("corpus.yaml"), needEnv = !fs.existsSync(".env");

  if (process.stdin.isTTY && (needYaml || needEnv)) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const stopped = new Promise<never>((_, reject) => rl.once("close", () => reject(new Error("\nStopped; nothing was written"))));
    stopped.catch(() => {}); // closing after the last question is normal
    /** Asks until the answer is accepted; an empty answer takes the default. */
    const ask = async <T>(question: string, fallback: string, accept: (s: string) => T): Promise<T> => {
      for (;;) {
        const answer = (await Promise.race([rl.question(`${question}${fallback ? ` [${fallback}]` : ""}: `), stopped])).trim();
        try { return accept(answer || fallback); } catch (e: any) { log(`  ${e.code === "ERR_INVALID_URL" ? "That isn't a web address" : e.message}`); }
      }
    };
    try {
      if (needYaml) {
        if (!flags.name) a.name = await ask("Name of the site", a.name, String);
        if (!flags.collections) a.collections = await ask("Collections, separated by commas", a.collections.join(", "), (s) => { const c = list(s); if (!c.length) throw new Error("Name at least one collection"); return c; });
        if (!flags.public) a.public = await ask("Can anyone search without signing in? (y/n)", "n", (s) => { if (!/^(y|yes|n|no)$/i.test(s)) throw new Error("Answer y or n"); return /^y/i.test(s); });
      }
      if (!flags.url) a.url = await ask("Web address of the site", a.url, siteUrl);
      if (needEnv) {
        if (!flags.provider) {
          for (const [id, p] of Object.entries(PROVIDERS)) log(`  ${id.padEnd(11)} ${p.name}`);
          a.provider = await ask("AI provider for the agent", a.provider, known);
        }
        if (a.provider !== "none") {
          if (a.provider !== "ollama") a.key = await ask("API key (leave empty to add it to .env later)", "", (s) => { envValue(s); return s; });
          if (!flags.model) a.model = await ask(a.provider === "openrouter" ? "Model (leave empty for the default)" : "Model (leave empty to add it to .env later)", "", (s) => { envValue(s); return s; });
        }
      }
    } finally {
      rl.close();
    }
  }

  const write = (file: string, text: string, mode?: number) => {
    try {
      fs.writeFileSync(file, text, { flag: "wx", mode });
      log(`wrote ${file}`);
    } catch (e: any) {
      if (e.code !== "EEXIST") throw e;
      log(`kept  ${file}, which already exists`);
    }
  };
  write("corpus.yaml", corpusYaml(a));
  write(".env", envFile(a), 0o600);
  if (a.url.startsWith("https:")) write("Caddyfile", caddyfile(a.url));
  log(`in ${process.cwd()}`);
}
