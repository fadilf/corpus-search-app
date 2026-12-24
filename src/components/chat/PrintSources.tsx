"use client";

import { useEffect, useState } from "react";
import { sourceName, type Citable } from "@/lib/labels";
import { useCorpus } from "../CorpusContext";

type Source = Citable & { id: string; sourceUrl: string | null };

/**
 * The answer's numbered sources, shown only in print, where citation chips can't be opened.
 * Loaded as soon as the answer is done: the browser doesn't wait for requests started by printing.
 */
export function PrintSources({ cited, seen }: { cited: { id: string; n: number }[]; seen: Set<string> }) {
  const { collections } = useCorpus();
  const [sources, setSources] = useState<Map<string, Source> | null>(null);
  const ids = cited.map((c) => c.id).join(",");
  useEffect(() => {
    if (!ids) return;
    let stale = false;
    fetch(`/api/regions?ids=${encodeURIComponent(ids)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { sources: Source[] } | null) => { if (body && !stale) setSources(new Map(body.sources.map((s) => [s.id, s]))); })
      .catch(() => {}); // the list then shows bare region IDs
    return () => { stale = true; };
  }, [ids]);

  if (!cited.length) return null;
  return (
    <section className="print-sources">
      <h2>Sources</h2>
      <ol>
        {cited.map(({ id, n }) => {
          const s = sources?.get(id);
          const note = sources && !s ? "not found in the archive" : !seen.has(id) ? "unverified: the agent didn't retrieve this region" : null;
          return (
            <li key={id} value={n}>
              {s ? sourceName(s, collections) : id}
              {note && <em> ({note})</em>}
              {s?.sourceUrl && <> · <a href={s.sourceUrl}>{s.sourceUrl.replace(/^https?:\/\//, "")}</a></>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
