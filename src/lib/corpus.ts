import { agentEnabled, getConfig, type CorpusConfig } from "./config";
import { getDb } from "./db";
import { getStats, type CorpusStats } from "./stats";

/** What the pages need to know about the corpus: corpus.yaml plus facts from the database. Sent to the browser. */
export type CorpusInfo = Pick<CorpusConfig, "name" | "collections" | "fields" | "source" | "search"> & {
  /** enabled: whether the site offers the agent at all. */
  agent: Omit<CorpusConfig["agent"], "about"> & { enabled: boolean };
  stats: CorpusStats;
};

let info: CorpusInfo | null = null;
export function getCorpusInfo(): CorpusInfo {
  if (!info) {
    const { name, collections, fields, source, search, agent: { about: _, ...agent } } = getConfig();
    const stats = getStats(getDb());
    const undeclared = Object.keys(stats.collections).filter((c) => !Object.hasOwn(collections, c));
    if (undeclared.length) throw new Error(`The corpus database has collections that corpus.yaml doesn't declare: ${undeclared.join(", ")}`);
    info = { name, collections, fields, source, search, agent: { ...agent, enabled: agentEnabled() }, stats };
  }
  return info;
}
