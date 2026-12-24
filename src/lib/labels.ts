import { formatDate } from "./dates";
import type { CollectionConfig } from "./config";

/** Only what naming needs, so it works on the server and in the browser. */
export type CollectionNames = Record<string, CollectionConfig>;
export type Citable = { collection: string; title: string; date: string | null; page: number; pageLabel: string | null };

/** The item as a source: "The Daily News · Nov 13, 1969" for periodicals, else its title and date. */
export function itemName(r: Omit<Citable, "page" | "pageLabel">, collections: CollectionNames): string {
  const c = collections[r.collection];
  const date = formatDate(r.date);
  return c?.cite === "date" && date ? `${c.name} · ${date}` : [r.title, date].filter(Boolean).join(" · ");
}

/** "The Daily News · Nov 13, 1969 · p. 1" */
export const sourceName = (r: Citable, collections: CollectionNames) => `${itemName(r, collections)} · p. ${r.pageLabel ?? r.page}`;
