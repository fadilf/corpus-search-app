"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { sourceName } from "@/lib/labels";
import { CollectionTag } from "../CollectionTag";
import { useCorpus } from "../CorpusContext";
import { OcrText } from "../OcrText";

type RegionInfo = {
  id: string; kind: string; text: string; hasScan: boolean; pageId: string; page: number; pageLabel: string | null; numPages: number;
  collection: string; title: string; date: string | null; sourceUrl: string | null;
};

const cache = new Map<string, Promise<RegionInfo | null>>();
function fetchRegion(id: string) {
  if (!cache.has(id)) cache.set(id, fetch(`/api/region/${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  return cache.get(id)!;
}

/**
 * A numbered citation chip. "verified" means the agent saw this region in a tool result
 * during the conversation; anything else is flagged rather than presented as evidence.
 */
export function Citation({ id, n, verified }: { id: string; n: number; verified: boolean }) {
  const { collections } = useCorpus();
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<RegionInfo | null | undefined>(undefined);
  const [imgFailed, setImgFailed] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);

  // Place the popover in the viewport: below the chip, or above it when there's more room. It scrolls if it still doesn't fit.
  const place = () => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const width = Math.min(400, window.innerWidth - 32);
    const left = Math.max(16, Math.min(r.left - 40, window.innerWidth - width - 16));
    const below = window.innerHeight - r.bottom - 24, above = r.top - 24; // 8 px from the chip, 16 from the window's edge
    const under = below >= 380 || below >= above, maxHeight = Math.min(560, under ? below : above);
    setPos(under ? { left, top: r.bottom + 8, maxHeight } : { left, bottom: window.innerHeight - r.top + 8, maxHeight });
  };
  useEffect(() => {
    if (!open) return;
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", place, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    fetchRegion(id).then(setInfo);
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open, id]);

  const ok = verified && info !== null;
  return (
    <span className="cite-wrap" ref={ref}>
      <button ref={btn} type="button" className={`cite${ok ? "" : " unverified"}${open ? " on" : ""}`} aria-expanded={open}
        aria-label={`Source ${n}${ok ? "" : " (unverified)"}`} onClick={() => setOpen(!open)}>
        {ok ? n : `${n}?`}
      </button>
      {open && (
        <span className="cite-pop" role="dialog" aria-label={`Source ${n}`} style={pos ?? { visibility: "hidden" }}>
          {info === undefined && <span className="cite-pad">Loading…</span>}
          {info === null && <span className="cite-pad">This source ID doesn't exist in the archive. The agent may have made it up.</span>}
          {info && (
            <>
              {!verified && <span className="cite-warn">The agent didn't retrieve this region during the conversation, so treat this citation with caution.</span>}
              {info.hasScan && !imgFailed && <img className="cite-img" src={`/api/crop/${id}?w=760`} alt={`Scan of the cited ${info.kind.toLowerCase()}`} onError={() => setImgFailed(true)} />}
              <span className="cite-text">{info.text ? <OcrText text={info.text.length > 600 ? info.text.slice(0, 600) + "…" : info.text} /> : "(no text — picture region)"}</span>
              <span className="cite-meta">
                <CollectionTag id={info.collection} />
                <b>{sourceName(info, collections)}</b>
              </span>
              <span className="cite-actions">
                <Link className="btn btn-primary" href={`/page/${info.pageId}?r=${id}`} target="_blank">Page + text</Link>
                {info.sourceUrl && <a className="btn" href={info.sourceUrl} target="_blank" rel="noreferrer">Full {collections[info.collection]?.item ?? "item"} ↗</a>}
              </span>
            </>
          )}
        </span>
      )}
    </span>
  );
}
