"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { PageHit, SearchResult, Snippet } from "@/lib/search";
import { itemName } from "@/lib/labels";
import { CollectionTag } from "./CollectionTag";
import { useCorpus } from "./CorpusContext";
import { Shell } from "./Shell";
import type { Account } from "@/auth";
import { OcrText } from "./OcrText";

const GROUPS = [
  { id: "headline", label: "Headlines" },
  { id: "body", label: "Body text" },
  { id: "caption", label: "Photo captions" },
  { id: "listing", label: "Listings, tables & ads" },
  { id: "other", label: "Page headers & footers" },
] as const;
const GROUP_LABEL: Record<string, string> = { headline: "Headline", body: "Body text", caption: "Caption", listing: "Listing", other: "Header/footer", picture: "Picture" };
const PAGE_SIZE = 20;

function SnippetText({ s }: { s: Snippet }) {
  return <OcrText snippet={s} />;
}

function Thumb({ hit }: { hit: PageHit }) {
  const [failed, setFailed] = useState(false);
  const ratio = hit.renderW && hit.renderH ? `${hit.renderW} / ${hit.renderH}` : "3 / 4";
  return (
    <Link href={`/page/${hit.pageId}?r=${hit.regions[0]?.id ?? ""}`} className="thumb" style={{ aspectRatio: ratio }} aria-label={`Open ${hit.title}, page ${hit.page}`}>
      {!failed && <img src={`/api/render/${hit.pageId}?w=184`} alt="" loading="lazy" onError={() => setFailed(true)} />}
      {hit.renderW && hit.renderH && hit.boxes.slice(0, 30).map((b, i) => (
        <span key={i} className="box" aria-hidden="true" style={{
          left: `${(b.x0 / hit.renderW!) * 100}%`, top: `${(b.y0 / hit.renderH!) * 100}%`,
          width: `${((b.x1 - b.x0) / hit.renderW!) * 100}%`, height: `${((b.y1 - b.y0) / hit.renderH!) * 100}%`,
        }} />
      ))}
    </Link>
  );
}

function Hit({ hit }: { hit: PageHit }) {
  const { collections, source } = useCorpus();
  const [open, setOpen] = useState(false);
  const [first, ...rest] = hit.regions;
  const where = [...new Set(hit.regions.map((r) => GROUP_LABEL[r.grp] ?? r.grp))].join(", ");
  return (
    <article className="hit">
      {hit.hasImage && <Thumb hit={hit} />}
      <div className="hit-body">
        <div className="hit-head">
          <CollectionTag id={hit.collection} />
          <Link className="hit-title" href={`/page/${hit.pageId}?r=${first?.id ?? ""}`}>
            {itemName(hit, collections)} · page {hit.pageLabel ?? hit.page}
          </Link>
        </div>
        {first && <p className={`snip${first.grp === "headline" ? " headline" : ""}`}><SnippetText s={first.snippet} /></p>}
        {open && rest.length > 0 && (
          <ul className="snips">
            {rest.map((r) => (
              <li key={r.id}>
                <span className="kind">{GROUP_LABEL[r.grp] ?? r.cls}</span>
                <Link href={`/page/${hit.pageId}?r=${r.id}`} style={{ color: "inherit", textDecoration: "none" }}><SnippetText s={r.snippet} /></Link>
              </li>
            ))}
          </ul>
        )}
        <div className="hit-meta">
          <span>{where}</span>
          {hit.matchCount > 1 ? (
            <button type="button" className="linkbtn" aria-expanded={open} onClick={() => setOpen(!open)} disabled={rest.length === 0}>
              {hit.matchCount} matches on page {open ? "▴" : "▾"}
            </button>
          ) : (
            <span>1 match on page</span>
          )}
          {hit.sourceUrl && <a className="ext" href={hit.sourceUrl} target="_blank" rel="noreferrer">{source.label} ↗</a>}
        </div>
      </div>
    </article>
  );
}

export function SearchView({ account }: { account: Account }) {
  const { collections: declared, search: { placeholder }, stats } = useCorpus();
  const collectionIds = Object.keys(declared).filter((c) => stats.collections[c]);
  const shownGroups = GROUPS.filter((g) => stats.groups.includes(g.id));
  const years = Object.values(stats.collections).flatMap((c) => (c.yearFrom === null ? [] : [c.yearFrom, c.yearTo!]));
  const router = useRouter();
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const [draft, setDraft] = useState(q);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => setDraft(q), [q]);
  useEffect(() => {
    if (!q.trim()) { setResult(null); return; }
    const ctrl = new AbortController();
    setLoading(true);
    fetch(`/api/search?${params.toString()}`, { signal: ctrl.signal })
      .then((r) => r.json())
      .then((r: SearchResult) => setResult(r))
      .catch((e) => { if (e.name !== "AbortError") setResult({ ok: false, error: "Search failed. Try again." }); })
      .finally(() => setLoading(false));
    return () => ctrl.abort();
  }, [params, q]);

  const update = (changes: Record<string, string | null>, keepPage = false) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) (v == null || v === "" ? next.delete(k) : next.set(k, v));
    if (!keepPage) next.delete("page");
    router.push(`/search?${next.toString()}`);
  };
  const listParam = (key: string, all: readonly string[]) => (params.get(key)?.split(",").filter(Boolean) ?? [...all]);
  const toggle = (key: string, all: readonly string[], id: string) => {
    const cur = new Set(listParam(key, all));
    cur.has(id) ? cur.delete(id) : cur.add(id);
    update({ [key]: cur.size === all.length ? null : [...cur].join(",") || "none" });
  };
  const onSubmit = (e: FormEvent) => { e.preventDefault(); update({ q: draft.trim() }); };

  const collections = listParam("collections", collectionIds);
  const groups = listParam("where", shownGroups.map((g) => g.id));
  const page = Number(params.get("page") ?? 1);
  const ok = result?.ok ? result : null;
  const maxDecade = Math.max(1, ...(ok?.facets.decades.map((d) => d.pages) ?? [1]));

  const filters = (
            <div className="filters" role="group" aria-label="Filters">
              {collectionIds.length > 1 && <fieldset>
                <legend>Collection</legend>
                {collectionIds.map((c) => (
                  <label className="check" key={c}>
                    <input type="checkbox" checked={collections.includes(c)} onChange={() => toggle("collections", collectionIds, c)} />
                    {declared[c].label}
                    {ok && <span className="count">{ok.facets.collections[c].toLocaleString()}</span>}
                  </label>
                ))}
              </fieldset>}
              {years.length > 0 && <fieldset>
                <legend>Date</legend>
                {ok && ok.facets.decades.length > 0 && (
                  <>
                    <div className="hist" role="img" aria-label={"Matching pages by decade: " + ok.facets.decades.map((d) => `${d.decade}s ${d.pages}`).join(", ")}>
                      {ok.facets.decades.map((d) => <div key={d.decade} title={`${d.decade}s: ${d.pages.toLocaleString()} pages`} style={{ height: `${(d.pages / maxDecade) * 100}%` }} />)}
                    </div>
                    <div className="hist-axis" aria-hidden="true"><span>{ok.facets.decades[0].decade}s</span><span>{ok.facets.decades.at(-1)!.decade}s</span></div>
                  </>
                )}
                <form className="years" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); update({ from: String(f.get("from") ?? ""), to: String(f.get("to") ?? "") }); }} key={`${params.get("from")}-${params.get("to")}`}>
                  <label>From<input name="from" inputMode="numeric" pattern="\d{4}" placeholder={String(Math.min(...years))} defaultValue={params.get("from") ?? ""} /></label>
                  <label>To<input name="to" inputMode="numeric" pattern="\d{4}" placeholder={String(Math.max(...years))} defaultValue={params.get("to") ?? ""} /></label>
                  <button type="submit" className="btn" style={{ alignSelf: "flex-end" }}>Apply</button>
                </form>
              </fieldset>}
              {shownGroups.length > 1 && <fieldset>
                <legend>Where on the page</legend>
                {shownGroups.map((g) => (
                  <label className="check" key={g.id}>
                    <input type="checkbox" checked={groups.includes(g.id)} onChange={() => toggle("where", shownGroups.map((x) => x.id), g.id)} />
                    {g.label}
                  </label>
                ))}
              </fieldset>}
            </div>
  );

  return (
    <Shell
      mode="direct"
      account={account}
      sideLabel="Filters"
      side={filters}
      topExtra={(openSide) => (
        <button type="button" className="btn" onClick={openSide}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 6h16M7 12h10M10 18h4" /></svg>
          Filters
        </button>
      )}
    >
    <main className="wrap">
      <form role="search" className="searchbar" onSubmit={onSubmit}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></svg>
        <label htmlFor="q" className="sr-only">Search the archive</label>
        <input id="q" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder ?? "Search every page"} autoFocus />
        <button className="btn btn-primary" type="submit">Search</button>
      </form>
      <p className="hint">
        <code>"exact phrase"</code> · <code>a OR b</code> · <code>-exclude</code> · <code>prefix*</code> — words can be anywhere on the page; matching ignores case.
      </p>

      <div className="layout">

        <section className="results" aria-label="Results" aria-busy={loading}>
          {!q && <div className="notice">Search all {stats.pages.toLocaleString()} pages.</div>}
          {result && !result.ok && <div className="notice error" role="alert">{result.error}</div>}
          {ok && (
            <>
              <div className="results-bar">
                <span><b>{ok.totalPages.toLocaleString()} pages</b> <span style={{ color: "var(--muted)" }}>match “{q}”</span></span>
                <label style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                  Sort
                  <select value={params.get("sort") ?? "relevance"} onChange={(e) => update({ sort: e.target.value === "relevance" ? null : e.target.value })}>
                    <option value="relevance">Relevance</option>
                    <option value="oldest">Oldest first</option>
                    <option value="newest">Newest first</option>
                  </select>
                </label>
              </div>
              {ok.results.length === 0 && <div className="notice">No pages match. Try fewer words or remove a filter.</div>}
              {ok.results.map((h) => <Hit key={h.pageId} hit={h} />)}
              {ok.totalPages > PAGE_SIZE && (
                <nav className="pager" aria-label="Pages of results">
                  <span>Showing {((page - 1) * PAGE_SIZE + 1).toLocaleString()}–{Math.min(page * PAGE_SIZE, ok.totalPages).toLocaleString()} of {ok.totalPages.toLocaleString()}</span>
                  <span style={{ display: "flex", gap: 8 }}>
                    <button className="btn" disabled={page <= 1} onClick={() => update({ page: String(page - 1) }, true)}>Previous</button>
                    <button className="btn" disabled={page * PAGE_SIZE >= ok.totalPages} onClick={() => update({ page: String(page + 1) }, true)}>Next</button>
                  </span>
                </nav>
              )}
            </>
          )}
        </section>
      </div>
    </main>
    </Shell>
  );
}
