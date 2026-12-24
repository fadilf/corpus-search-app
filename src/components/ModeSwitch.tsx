import Link from "next/link";
import { useCorpus } from "./CorpusContext";

export function ModeSwitch({ mode }: { mode: "agent" | "direct" | null }) {
  if (!useCorpus().agent.enabled) return mode === "direct" ? null : <nav aria-label="Pages" className="modes"><Link href="/search">Search</Link></nav>;
  return (
    <nav aria-label="Search mode" className="modes">
      <Link href="/agent" aria-current={mode === "agent" ? "page" : undefined}>Agent</Link>
      <Link href="/search" aria-current={mode === "direct" ? "page" : undefined}>Direct</Link>
    </nav>
  );
}
