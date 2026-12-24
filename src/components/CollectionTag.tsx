"use client";

import { useCorpus } from "./CorpusContext";

/** The collection's short label; every second collection gets the other colour. */
export function CollectionTag({ id }: { id: string }) {
  const { collections } = useCorpus();
  return <span className={`tag${Object.keys(collections).indexOf(id) % 2 === 1 ? " alt" : ""}`}>{collections[id]?.label ?? id}</span>;
}
