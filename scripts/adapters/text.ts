/** Turns text, Markdown and HTML into regions, and long unpaginated text into pages. */
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { toString } from "mdast-util-to-string";
import { gfm } from "micromark-extension-gfm";
import { parse as parseHtml, type DefaultTreeAdapterTypes as Html } from "parse5";
import { parse as parseYaml } from "yaml";
import type { BundlePage } from "../bundle.ts";

export type TextRegion = NonNullable<BundlePage["regions"]>[number] & { text: string };
export type TextDocument = { title?: string; date?: string; pages: TextRegion[][] };

const LIGATURES: Record<string, string> = { "ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl", "ﬅ": "st", "ﬆ": "st" };
/** Removes what would stop a word from being found: ligatures, special hyphens, control characters. */
export const tidy = (s: string) =>
  s.replace(/[ﬀ-ﬆ]/g, (c) => LIGATURES[c]).replace(/[\u00ad\u200b\ufeff]/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/[\u2010\u2011]/g, "-").replace(/\u00a0/g, " ");

/** Decodes text files: byte-order marks, UTF-8, the page's declared charset (HTML), else Windows-1252. */
export function decode(data: Uint8Array, declared?: string): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    try {
      return new TextDecoder(declared ?? "windows-1252").decode(data);
    } catch {
      return new TextDecoder("windows-1252").decode(data); // a charset name nobody knows
    }
  }
}

/** Paragraphs: separated by blank lines, or one per line in files that never use blank lines and have long lines. */
export function paragraphs(text: string): TextRegion[] {
  const clean = tidy(text.replace(/\r\n?/g, "\n"));
  let parts = clean.split(/\n[ \t]*\n/);
  if (parts.length === 1) {
    const lines = clean.split("\n").filter((l) => l.trim());
    const lengths = lines.map((l) => l.length).sort((a, b) => a - b);
    if (lines.length > 1 && lengths[lengths.length >> 1] > 120) parts = lines;
  }
  return parts.map((t) => t.replace(/[ \t]+$/gm, "").replace(/^\n+|\s+$/g, "")).filter((t) => t.trim()).map((text) => ({ text }));
}

const PAGE_CHARS = 4000;
const REGION_CHARS = 2000;

/** Cuts an overlong paragraph at a line end, else a sentence end, else a space. */
function* pieces(r: TextRegion): Generator<TextRegion> {
  let rest = r.text;
  while (rest.length > REGION_CHARS) {
    const head = rest.slice(0, REGION_CHARS);
    const at = [head.lastIndexOf("\n"), Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! ")) + 1, head.lastIndexOf(" ")].find((i) => i > REGION_CHARS / 2) ?? REGION_CHARS;
    yield { ...r, text: rest.slice(0, at).trimEnd() };
    rest = rest.slice(at).trimStart();
  }
  if (rest) yield { ...r, text: rest };
}

/**
 * Divides text that has no pages of its own into pages of about PAGE_CHARS characters, between
 * paragraphs and preferably before a headline. Search matches words per page and the viewer
 * shows one page at a time, so a whole book as one page would serve neither.
 */
export function paginate(regions: TextRegion[]): TextRegion[][] {
  const pages: TextRegion[][] = [[]];
  let size = 0;
  for (const r of regions.flatMap((r) => [...pieces(r)])) {
    if (size && (size + r.text.length > PAGE_CHARS || (r.type === "headline" && size > PAGE_CHARS / 2))) { pages.push([]); size = 0; }
    pages.at(-1)!.push(r);
    size += r.text.length;
  }
  // Don't strand a headline at the foot of a page.
  for (let i = 0; i + 1 < pages.length; i++)
    while (pages[i].length > 1 && pages[i].at(-1)!.type === "headline") pages[i + 1].unshift(pages[i].pop()!);
  return pages;
}

/** Plain text. Form feeds are page breaks, as pdftotext and OCR tools write them. */
export function readText(text: string): TextDocument {
  if (!text.includes("\f")) return { pages: paginate(paragraphs(text)) };
  return { pages: text.replace(/\f\s*$/, "").split("\f").map(paragraphs) };
}

export function readMarkdown(text: string): TextDocument {
  let front: Record<string, unknown> = {};
  const body = text.replace(/^\ufeff?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/, (all, yaml) => {
    try {
      // Text only: YAML would otherwise turn "date: 1912" into a number.
      const parsed: unknown = parseYaml(yaml, { schema: "failsafe" });
      if (!parsed || typeof parsed !== "object") return all;
      front = parsed as Record<string, unknown>;
      return "";
    } catch {
      return all; // a thematic break, not front matter
    }
  });
  const regions: TextRegion[] = [];
  const add = (type: TextRegion["type"], text: string) => { const t = tidy(text).trim(); if (t) regions.push({ type, text: t }); };
  const tree = fromMarkdown(body, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  type Node = (typeof tree.children)[number];
  const plain = (n: Parameters<typeof toString>[0]) => toString(n, { includeImageAlt: false, includeHtml: false });
  const visit = (n: Node) => {
    if (n.type === "heading") add("headline", plain(n));
    else if (n.type === "list") add("listing", n.children.map((li) => li.children.map(plain).filter(Boolean).join("\n")).join("\n"));
    else if (n.type === "table") add("listing", n.children.map((row) => row.children.map(plain).join(" | ")).join("\n"));
    else if (n.type === "blockquote") n.children.forEach(visit);
    else if (n.type !== "html" && n.type !== "definition") add("body", plain(n));
  };
  tree.children.forEach(visit);
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
  return { title: str(front.title) ?? (regions[0]?.type === "headline" ? regions[0].text : undefined), date: str(front.date), pages: paginate(regions) };
}

const SKIP = new Set(["script", "style", "noscript", "template", "nav", "aside", "svg", "math", "iframe", "form", "button", "select", "head"]);
const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "big", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins", "kbd", "label", "mark", "q", "s", "samp", "small", "span", "strike", "strong", "sub", "sup", "time", "tt", "u", "var", "wbr"]);

export function readHtml(data: Uint8Array): TextDocument {
  const charset = new TextDecoder("latin1").decode(data.subarray(0, 2048)).match(/<meta[^>]+charset\s*=\s*["']?([\w-]+)/i)?.[1];
  const doc = parseHtml(decode(data, charset));
  const children = (n: Html.Node): Html.ChildNode[] => ("childNodes" in n ? n.childNodes : []);
  const find = (n: Html.Node, name: string): Html.Node[] => children(n).flatMap((c) => [...(c.nodeName === name ? [c] : []), ...find(c, name)]);
  const flat = (n: Html.Node): string => (n.nodeName === "#text" ? (n as Html.TextNode).value : SKIP.has(n.nodeName) ? "" : children(n).map(flat).join(""));
  const line = (s: string) => tidy(s).replace(/\s+/g, " ").trim();

  const regions: TextRegion[] = [];
  let run = ""; // inline text collected since the last block
  let type: TextRegion["type"] = "body";
  const flush = (pre = false) => {
    const text = pre ? tidy(run).replace(/^\n+|\s+$/g, "") : run.split("\n").map(line).filter(Boolean).join("\n");
    if (text) regions.push({ type, text });
    run = "";
  };
  const block = (t: TextRegion["type"], n: Html.Node, pre = false) => {
    flush();
    const before = type;
    type = t;
    children(n).forEach((c) => visit(c, pre));
    flush(pre);
    type = before;
  };
  const visit = (n: Html.Node, pre = false): void => {
    const name = n.nodeName;
    if (name === "#text") { const v = (n as Html.TextNode).value; run += pre ? v : v.replace(/\s+/g, " "); }
    else if (name === "br") run += "\n";
    else if (SKIP.has(name) || name.startsWith("#")) return;
    else if (/^h[1-6]$/.test(name)) block("headline", n);
    else if (name === "figcaption" || name === "caption") block("caption", n);
    else if (name === "li" || name === "dd" || name === "dt") block("listing", n);
    else if (name === "tr") {
      flush();
      const cells = children(n).filter((c) => c.nodeName === "td" || c.nodeName === "th");
      // Old pages use tables for layout: a row holding blocks or a single cell is not data.
      if (cells.length < 2 || cells.some((c) => ["p", "table", "div", "h1", "h2", "h3", "ul", "ol"].some((b) => find(c, b).length))) cells.forEach((c) => block(type, c));
      else { const text = cells.map((c) => line(flat(c))).join(" | "); if (/[^\s|]/.test(text)) regions.push({ type: "listing", text }); }
    }
    else if (name === "pre") block(type, n, true);
    else if (INLINE.has(name)) children(n).forEach((c) => visit(c, pre));
    else block(type, n, pre);
  };
  const mains = [...find(doc, "main"), ...find(doc, "article")];
  const root = mains[0]?.nodeName === "main" || mains.length === 1 ? mains[0] : find(doc, "body")[0];
  // Page headers and footers are navigation when they sit outside the content.
  for (const c of children(root)) if (root.nodeName !== "body" || (c.nodeName !== "header" && c.nodeName !== "footer")) visit(c);
  flush();
  const title = find(doc, "title")[0];
  return { title: (title && line(flat(title))) || undefined, pages: paginate(regions) };
}
