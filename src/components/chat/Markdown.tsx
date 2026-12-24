"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Citation } from "./Citation";

export const CITE_RE = /\[\[\s*([A-Za-z0-9_-]+\.p\d+\.r\d+)\s*\]\]/g;
const CITE_HREF = "#cite:";

/**
 * Agent Markdown with [[region-id]] citations turned into numbered chips.
 * Numbers are assigned in order of first appearance within the message.
 */
export function Markdown({ text, seen, numbering }: { text: string; seen: Set<string>; numbering: Map<string, number> }) {
  const withLinks = text.replace(CITE_RE, (_, id: string) => {
    if (!numbering.has(id)) numbering.set(id, numbering.size + 1);
    return `[${numbering.get(id)}](${CITE_HREF}${id})`;
  });
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            if (href?.startsWith(CITE_HREF)) {
              const id = href.slice(CITE_HREF.length);
              return <Citation id={id} n={numbering.get(id) ?? 0} verified={seen.has(id)} />;
            }
            return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
          },
          table: ({ children }) => <div className="md-table"><table>{children}</table></div>,
          img: () => null, // images come from show_images, never from model-written URLs
        }}
      >
        {withLinks}
      </ReactMarkdown>
    </div>
  );
}

/** Every region ID that appears anywhere in tool output — what the agent actually retrieved. */
export function collectSeenIds(value: unknown, into: Set<string>) {
  const s = typeof value === "string" ? value : JSON.stringify(value ?? "");
  for (const m of s.matchAll(/[A-Za-z0-9_-]+\.p\d+\.r\d+/g)) into.add(m[0]);
  // read/grep results show page files and "[r12 …]" lines rather than full IDs
  for (const m of s.matchAll(/\/[A-Za-z0-9_-]+\/([A-Za-z0-9_-]+)\/p(\d+)\.txt/g)) {
    const item = m[1], page = Number(m[2]);
    const after = s.slice(m.index! + m[0].length, m.index! + m[0].length + 200000);
    const end = after.search(/\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/p\d+\.txt/);
    for (const r of (end > 0 ? after.slice(0, end) : after).matchAll(/\[r(\d+)\s/g)) into.add(`${item}.p${page}.r${r[1]}`);
  }
}
