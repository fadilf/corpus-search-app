"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { CorpusInfo } from "@/lib/corpus";

const Corpus = createContext<CorpusInfo | null>(null);

/** Set by each signed-in page rather than the layout, so the sign-in page reveals nothing about the corpus. */
export function CorpusProvider({ value, children }: { value: CorpusInfo; children: ReactNode }) {
  return <Corpus value={value}>{children}</Corpus>;
}

export function useCorpus(): CorpusInfo {
  const c = useContext(Corpus);
  if (!c) throw new Error("useCorpus needs a CorpusProvider");
  return c;
}
