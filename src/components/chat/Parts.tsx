"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { CITE_RE, Markdown } from "./Markdown";
import { PrintSources } from "./PrintSources";

type Part = UIMessage["parts"][number];
type ToolPart = Extract<Part, { toolCallId: string }>;

const Chevron = ({ open }: { open: boolean }) => (
  <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={open ? "M6 9l6 6 6-6" : "M9 6l6 6-6 6"} />
  </svg>
);
const Done = () => <svg role="img" aria-label="Done" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--ok)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l4 4 10-10" /></svg>;
const Spinner = () => <span className="spinner" role="img" aria-label="Running" />;
const Failed = () => <svg role="img" aria-label="Failed" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--danger)" strokeWidth="2.4" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>;

/** One-line summary of a tool call's input. */
function summarize(name: string, input: any): string {
  if (!input) return "";
  switch (name) {
    case "search": return [input.query, input.collections?.join("+"), input.yearFrom || input.yearTo ? `${input.yearFrom ?? ""}–${input.yearTo ?? ""}` : ""].filter(Boolean).join(" · ");
    case "grep": return `${input.pattern}  ${input.path ?? "/"}${input.mode && input.mode !== "lines" ? `  (${input.mode})` : ""}`;
    case "ls": return `${input.path}${input.filter ? `  *${input.filter}*` : ""}`;
    case "read": return input.path;
    case "delegate": return input.task;
    case "show_images": return `${input.regions?.length ?? 0} image${input.regions?.length === 1 ? "" : "s"}`;
    case "view_region": return input.regions?.join(", ") ?? "";
    default: return JSON.stringify(input);
  }
}

function outcome(name: string, out: any): string {
  if (!out || typeof out !== "object") return "";
  if ("error" in out) return out.error;
  switch (name) {
    case "search": return `${out.totalPages?.toLocaleString?.() ?? out.totalPages} pages`;
    case "grep": return out.total ?? "";
    case "ls": return `${out.total} entries`;
    case "read": return out.lines ? `lines ${out.lines}` : "";
    case "view_region": {
      const ok = out.viewed?.filter((v: any) => !v.error).length ?? 0;
      const missing = (out.viewed?.length ?? 0) - ok;
      return `viewed ${ok}${missing ? `, ${missing} unavailable` : ""}`;
    }
    default: return "";
  }
}

const pretty = (v: unknown) => {
  const s = typeof v === "string" ? v : JSON.stringify(v, null, 2);
  return s.length > 12000 ? s.slice(0, 12000) + "\n… (truncated)" : s;
};

export function ToolRow({ part, depth = 0 }: { part: ToolPart; depth?: number }) {
  const name = getToolName(part as any);
  const [open, setOpen] = useState(false);
  const running = part.state === "input-streaming" || part.state === "input-available" || (part.state === "output-available" && (part as any).preliminary);
  const failed = part.state === "output-error" || (part.state === "output-available" && (part as any).output && typeof (part as any).output === "object" && "error" in (part as any).output);
  const isAgent = name === "delegate";
  const sub = isAgent && part.state === "output-available" ? ((part as any).output as UIMessage | undefined) : undefined;
  const subTools = sub?.parts.filter((p) => isToolUIPart(p)).length ?? 0;
  const expanded = open || (isAgent && running && depth === 0);

  return (
    <div className={`tool${isAgent ? " tool-agent" : ""}${running ? " running" : ""}`}>
      <button type="button" className="tool-head" aria-expanded={expanded} onClick={() => setOpen(!expanded)}>
        <Chevron open={expanded} />
        <span className={`tool-name${isAgent ? " agent" : ""}`}>{isAgent ? "sub_agent" : name}</span>
        <span className="tool-args">{summarize(name, (part as any).input)}</span>
        {isAgent && sub && <span className="tool-out">{subTools} tool call{subTools === 1 ? "" : "s"}{running ? " · running" : ""}</span>}
        {!isAgent && part.state === "output-available" && <span className="tool-out">{outcome(name, (part as any).output)}</span>}
        {running ? <Spinner /> : failed ? <Failed /> : <Done />}
      </button>
      {expanded && (
        <div className="tool-body">
          {isAgent ? (
            sub ? <SubAgentTranscript message={sub} /> : <span className="muted">Starting…</span>
          ) : (
            <>
              <div className="tool-label">Input</div>
              <pre>{pretty((part as any).input)}</pre>
              {part.state === "output-available" && (<><div className="tool-label">Output</div><pre>{pretty((part as any).output)}</pre></>)}
              {part.state === "output-error" && (<><div className="tool-label">Error</div><pre>{(part as any).errorText}</pre></>)}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function SubAgentTranscript({ message }: { message: UIMessage }) {
  return (
    <div className="sub-transcript">
      {message.parts.map((p, i) =>
        isToolUIPart(p) ? <ToolRow key={i} part={p as ToolPart} depth={1} />
        : p.type === "text" && p.text.trim() ? <div key={i} className="sub-text">{p.text}</div>
        : null,
      )}
    </div>
  );
}

/** The image block the agent produces with show_images. */
export function ImageBlock({ part }: { part: ToolPart }) {
  const out = (part as any).output as { shown: { id: string; kind: string; source: string }[]; caption: string | null } | undefined;
  if (part.state !== "output-available" || !out?.shown?.length) return <ToolRow part={part} />;
  return (
    <figure className="image-block">
      <div className="image-grid">
        {out.shown.map((s) => (
          <div key={s.id} className="image-item">
            <a href={`/page/${s.id.replace(/\.r\d+$/, "")}?r=${s.id}`} target="_blank" className="image-link">
              <ImageOrPlaceholder src={`/api/crop/${s.id}?w=900`} alt={`${s.kind} from ${s.source}`} />
            </a>
            <div className="image-cap"><b>{s.source}</b> <Link href={`/page/${s.id.replace(/\.r\d+$/, "")}?r=${s.id}`} target="_blank">Page + text</Link></div>
          </div>
        ))}
      </div>
      {out.caption && <figcaption>{out.caption}</figcaption>}
    </figure>
  );
}

function ImageOrPlaceholder({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  // The request may fail before hydration attaches onError (e.g. after a reload).
  useEffect(() => { const img = ref.current; if (img?.complete && img.naturalWidth === 0) setFailed(true); }, [src]);
  // Not lazy-loaded: an image that was never scrolled to could be missing from a printout.
  return failed ? <span className="image-missing">Scan not available</span> : <img ref={ref} src={src} alt={alt} onError={() => setFailed(true)} />;
}

/** Renders one assistant message: while streaming everything in order; once done, the work folds into one row above the answer. */
export function AssistantMessage({ message, seen, streaming }: { message: UIMessage; seen: Set<string>; streaming: boolean }) {
  const parts = message.parts.filter((p) => p.type === "text" || isToolUIPart(p));
  // Number citations once, in reading order, so numbers don't shift when the work row is opened.
  const numbering = new Map<string, number>();
  for (const p of parts) if (p.type === "text") for (const m of p.text.matchAll(CITE_RE)) if (!numbering.has(m[1])) numbering.set(m[1], numbering.size + 1);
  let splitAt = 0;
  if (!streaming) {
    // The answer is the trailing run of text and image blocks after the last ordinary tool call.
    let i = parts.length;
    while (i > 0 && (parts[i - 1].type === "text" || (isToolUIPart(parts[i - 1]) && getToolName(parts[i - 1] as any) === "show_images"))) i--;
    splitAt = i;
  }
  const work = parts.slice(0, splitAt);
  const answer = parts.slice(splitAt);
  const toolCount = work.filter((p) => isToolUIPart(p)).length;
  const agents = work.filter((p) => isToolUIPart(p) && getToolName(p as any) === "delegate").length;
  const [open, setOpen] = useState(false);

  // Printed sources cover what is on the page: the answer, plus the work row if it is open.
  const printed = new Set((open ? parts : answer).flatMap((p) => (p.type === "text" ? [...p.text.matchAll(CITE_RE)].map((m) => m[1]) : [])));
  const cited = [...numbering].filter(([id]) => printed.has(id)).map(([id, n]) => ({ id, n }));

  const render = (p: Part, i: number) =>
    p.type === "text" ? (p.text.trim() ? <Markdown key={i} text={p.text} seen={seen} numbering={numbering} /> : null)
    : isToolUIPart(p) && getToolName(p as any) === "show_images" ? <ImageBlock key={i} part={p as ToolPart} />
    : isToolUIPart(p) ? <ToolRow key={i} part={p as ToolPart} />
    : null;

  return (
    <div className="assistant">
      {work.length > 0 && (
        <div className="worked">
          <button type="button" className="worked-head" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Chevron open={open} />
            <Done />
            <span>{toolCount} tool call{toolCount === 1 ? "" : "s"}{agents ? ` · ${agents} sub-agent${agents === 1 ? "" : "s"}` : ""}</span>
          </button>
          {open && <div className="worked-body">{work.map(render)}</div>}
        </div>
      )}
      {answer.map(render)}
      {!streaming && <PrintSources cited={cited} seen={seen} />}
    </div>
  );
}
