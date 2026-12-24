import fs from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { sitePath } from "./paths";

/** corpus.yaml: what the corpus is called and how its parts are named. Secrets and paths belong in the environment. */

const text = z.string().trim().min(1);

const collection = z.strictObject({
  /** Full name, e.g. "The Daily News". */
  name: text,
  /** Short kind shown on tags and filters, e.g. "Newspaper". Default: name. */
  label: text.optional(),
  /** What one item is called, and its plural (default: item + "s"). */
  item: text.default("item"),
  items: text.optional(),
  /** How sources are named: by item title, or by collection name and date (periodicals). */
  cite: z.enum(["title", "date"]).default("title"),
}).transform((c) => ({ ...c, label: c.label ?? c.name, items: c.items ?? `${c.item}s` }));

export const configSchema = z.strictObject({
  name: text,
  description: text.optional(),
  collections: z.record(z.string().regex(/^[A-Za-z0-9_-]+$/, "Collection ids may use letters, digits, _ and -"), collection)
    .refine((c) => Object.keys(c).length > 0, "Declare at least one collection"),
  /** Extra item metadata the bundle may carry. */
  fields: z.record(z.string(), z.strictObject({ label: text })).default({}),
  /** Text of links to items' source_url. */
  source: z.strictObject({ label: text }).default({ label: "Source" }),
  search: z.strictObject({ placeholder: text.optional() }).default({}),
  agent: z.strictObject({
    /** Told to the agent about the corpus. Names, counts, dates and paths are added automatically. */
    about: text.optional(),
    placeholder: text.optional(),
    examples: z.array(text).max(6).default([]),
  }).default({ examples: [] }),
  /** Who may use the site. The agent always needs sign-in, because every question costs money. */
  access: z.strictObject({
    /** Search and pages: for signed-in people, or for anyone. */
    read: z.enum(["signin", "public"]).default("signin"),
    /** Who may create an account with GitHub, Google or single sign-on: invited people, also anyone at `domains`, or anyone. */
    signup: z.enum(["invite", "domain", "open"]).default("invite"),
    domains: z.array(z.string().trim().regex(/^@?[^@\s]+\.[^@\s]+$/, "Write domains like example.edu")).default([]),
    /** Questions to the agent per 24 hours. */
    limits: z.strictObject({
      user_per_day: z.number().int().min(0).default(40),
      site_per_day: z.number().int().min(0).default(500),
    }).prefault({}),
  }).refine((a) => a.signup !== "domain" || a.domains.length > 0, "signup: domain needs at least one entry under domains").prefault({}),
});

export type CorpusConfig = z.infer<typeof configSchema>;
export type CollectionConfig = CorpusConfig["collections"][string];

export function parseConfig(yaml: string, file = "corpus.yaml"): CorpusConfig {
  let raw: unknown;
  try {
    raw = parse(yaml);
  } catch (e: any) {
    throw new Error(`${file} is not valid YAML: ${e.message}`);
  }
  const r = configSchema.safeParse(raw);
  if (!r.success) throw new Error(`${file} has problems:\n${z.prettifyError(r.error)}`);
  return r.data;
}

export function loadConfig(file: string): CorpusConfig {
  let yaml: string;
  try {
    yaml = fs.readFileSync(/* turbopackIgnore: true */ file, "utf8");
  } catch {
    throw new Error(`Can't read the corpus settings at ${file}. Create corpus.yaml or set CORPUS_CONFIG to its path.`);
  }
  return parseConfig(yaml, file);
}

export const configPath = () => sitePath(process.env.CORPUS_CONFIG || "corpus.yaml");

let config: CorpusConfig | null = null;
/** The running app's corpus.yaml, read once. */
export const getConfig = (): CorpusConfig => (config ??= loadConfig(configPath()));

/** Whether the site offers the agent. LLM_PROVIDER=none leaves only direct search. */
export const agentEnabled = () => process.env.LLM_PROVIDER?.trim().toLowerCase() !== "none";
