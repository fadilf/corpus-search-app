import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { accountOf, requireReader } from "@/auth";
import { CorpusProvider } from "@/components/CorpusContext";
import { Shell } from "@/components/Shell";
import { getCorpusInfo } from "@/lib/corpus";
import { itemName } from "@/lib/labels";
import { fileType } from "@/lib/page-files";
import { getPage, getRegions, neighbours } from "@/lib/pages";
import { pageId as makePageId } from "@/lib/ids";
import { PageImage } from "@/components/PageImage";
import { OcrText } from "@/components/OcrText";

const GROUP_LABEL: Record<string, string> = { headline: "Headline", body: "Body text", caption: "Caption", listing: "Listing", other: "Header/footer", picture: "Picture" };

export default async function PageViewer({ params, searchParams }: { params: Promise<{ pageId: string }>; searchParams: Promise<{ r?: string }> }) {
  const { pageId } = await params;
  const { r } = await searchParams;
  const user = await requireReader(`/page/${pageId}`);
  const page = getPage(pageId);
  if (!page) notFound();
  const regions = getRegions(pageId);
  const selected = regions.find((x) => x.id === r) ?? null;
  const W = page.renderW ?? 1, H = page.renderH ?? 1;
  const { prev, next } = neighbours(page.itemId, page.page);
  const corpus = getCorpusInfo();
  const name = itemName(page, corpus.collections);
  const itemWord = corpus.collections[page.collection].item;
  const pageName = page.pageLabel ? `page ${page.pageLabel} (${page.page} of ${page.numPages})` : `page ${page.page} of ${page.numPages}`;

  return (
    <CorpusProvider value={corpus}>
    <Shell
      mode="direct"
      account={accountOf(user)}
      sideLabel="Navigation"
      startOpen={false}
      side={<Link className="btn side-new" href="/search">Direct search</Link>}
    >
      <main className="wrap">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, marginBottom: 16 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ margin: 0, font: "600 24px/1.25 var(--serif)" }}>{name} · {pageName}</h1>
            {!name.startsWith(page.title) && <p style={{ margin: "4px 0 0", fontSize: 13, color: "var(--muted)" }}>{page.title}</p>}
          </div>
          <nav aria-label={`Pages of this ${itemWord}`} style={{ display: "flex", gap: 8 }}>
            {prev ? <Link className="btn" href={`/page/${makePageId(page.itemId, prev)}`}>← Page {prev}</Link> : <span className="btn" aria-disabled="true" style={{ opacity: 0.5 }}>← Previous</span>}
            {next ? <Link className="btn" href={`/page/${makePageId(page.itemId, next)}`}>Page {next} →</Link> : <span className="btn" aria-disabled="true" style={{ opacity: 0.5 }}>Next →</span>}
          </nav>
        </div>

        <div className="viewer">
          <div className="viewer-page">
            {page.image ? <div className="page-img" style={page.renderW && page.renderH ? { aspectRatio: `${W} / ${H}` } : undefined}>
              <PageImage src={`/api/render/${pageId}?w=1400`} alt={`Scan of ${name}, page ${page.pageLabel ?? page.page}`} />
              {regions.filter((x) => x.x0 != null).map((x) => (
                <Link key={x.id} href={`/page/${pageId}?r=${x.id}`} scroll={false} className={`region${x.id === selected?.id ? " on" : ""}`}
                  aria-label={`${GROUP_LABEL[x.grp] ?? x.cls}: ${x.text.slice(0, 60) || "no text"}`}
                  style={{ left: `${(x.x0! / W) * 100}%`, top: `${(x.y0! / H) * 100}%`, width: `${((x.x1! - x.x0!) / W) * 100}%`, height: `${((x.y1! - x.y0!) / H) * 100}%` }} />
              ))}
            </div> : (
              <div className="page-text">
                {regions.map((x) => (
                  <Link key={x.id} href={`/page/${pageId}?r=${x.id}`} scroll={false} className={`${x.grp === "headline" ? "headline" : ""}${x.id === selected?.id ? " on" : ""}`}>
                    <OcrText text={x.text} />
                  </Link>
                ))}
              </div>
            )}
          </div>

          <div className="viewer-side">
            {selected ? (
              <section aria-label="Selected region" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: "var(--muted)", textTransform: "uppercase", letterSpacing: ".04em" }}>
                  {GROUP_LABEL[selected.grp] ?? selected.cls}{page.ocrModel ? " · OCR text" : ""}
                </span>
                {page.image && selected.x0 != null && <PageImage className="crop" src={`/api/crop/${selected.id}?w=720`} alt="Scan of the selected region" missingText="" />}
                <p className="ocr">{selected.text ? <OcrText text={selected.text} /> : "(no text)"}</p>
              </section>
            ) : (
              <p className="notice">{page.image && regions.some((x) => x.x0 != null) ? "Select a region on the page to see its scan and text." : "Select a passage to get its ID and a link to it."}</p>
            )}

            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {page.sourceUrl && <a className="btn btn-primary" href={page.sourceUrl} target="_blank" rel="noreferrer">Open on {corpus.source.label} ↗</a>}
              {page.image && <a className="btn" href={`/api/pdf/${pageId}`} target="_blank" rel="noreferrer">{fileType(page.image) === "application/pdf" ? "Page PDF" : "Page image"}</a>}
            </div>

            <dl className="meta">
              <dt>Item</dt><dd>{page.itemId}</dd>
              {Object.entries(corpus.fields).filter(([f]) => page.fields[f]?.length).map(([f, { label }]) => <Fragment key={f}><dt>{label}</dt><dd>{[page.fields[f]].flat().join(", ")}</dd></Fragment>)}
              <dt>Page</dt><dd>{pageName.replace(/^page /, "")}</dd>
              {selected && <><dt>Region</dt><dd style={{ fontFamily: "var(--mono)", fontSize: 12 }}>{selected.id}{selected.x0 != null && ` · ${selected.x0},${selected.y0} → ${selected.x1},${selected.y1}`}</dd></>}
              {page.ocrModel && <><dt>OCR</dt><dd>{page.ocrModel}</dd></>}
              {(page.rights || page.sourceUrl) && <><dt>Rights</dt><dd>{page.rights ? page.rights.match(/^.*?\.(?=\s|$)/)?.[0] ?? page.rights : "See the item record."}</dd></>}
            </dl>

            <details>
              <summary style={{ cursor: "pointer", fontSize: 14, fontWeight: 600 }}>All text on this page ({regions.length} regions)</summary>
              <div className="regions-list" style={{ marginTop: 8 }}>
                {regions.map((x) => (
                  <Link key={x.id} href={`/page/${pageId}?r=${x.id}`} scroll={false} aria-current={x.id === selected?.id ? "true" : undefined}>
                    <span className="kind">{GROUP_LABEL[x.grp] ?? x.cls}</span>
                    <span>{x.text ? <OcrText text={x.text.slice(0, 140)} /> : "(no text)"}</span>
                  </Link>
                ))}
              </div>
            </details>
            {page.ocrModel && <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>Text comes from machine OCR and may contain errors.</p>}
          </div>
        </div>
      </main>
    </Shell>
    </CorpusProvider>
  );
}
