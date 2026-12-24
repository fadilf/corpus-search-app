import ReactMarkdown from "react-markdown";
import type { Element, ElementContent, Root } from "hast";
import type { Snippet } from "@/lib/search";

/**
 * Block and link syntax that OCR text uses as content, not markup: "1) Insta upload" is a crossword
 * clue, not a list; "[r12]" is not a link; "----" under a line is not a heading. Only inline styling
 * (emphasis, strong, escapes, entities) is interpreted, and line breaks are kept by the CSS.
 */
const DISABLED = [
  "autolink", "blockQuote", "codeFenced", "codeIndented", "codeText", "definition", "headingAtx",
  "htmlFlow", "htmlText", "labelStartImage", "labelStartLink", "list", "setextUnderline", "thematicBreak",
];

function remarkInlineOnly(this: { data(): unknown }) {
  const data = this.data() as { micromarkExtensions?: unknown[] };
  (data.micromarkExtensions ??= []).push({ disable: { null: DISABLED } });
}

const LATEX_TABLE = /\\(begin|end)\{|\\multi|\\\\/;

// Search matches travel through the Markdown as private-use sentinels and come back out as <mark>.
const START = "\uE000", END = "\uE001";

function rehypeMarks() {
  return (tree: Root) => {
    let inMark = false;
    const walk = (children: ElementContent[]): ElementContent[] =>
      children.flatMap((node): ElementContent[] => {
        if (node.type === "element") return [{ ...node, children: walk(node.children) }];
        if (node.type !== "text" || (!inMark && !/[]/.test(node.value))) return [node];
        const out: ElementContent[] = [];
        for (const part of node.value.split(/([])/)) {
          if (part === START) inMark = true;
          else if (part === END) inMark = false;
          else if (part) out.push(inMark ? ({ type: "element", tagName: "mark", properties: {}, children: [{ type: "text", value: part }] } satisfies Element) : { type: "text", value: part });
        }
        return out;
      });
    tree.children = walk(tree.children as ElementContent[]) as Root["children"];
  };
}

/** OCR region text with the model's inline Markdown rendered. Renders inline content only; the caller supplies the wrapper. */
export function OcrText({ text, snippet }: { text?: string; snippet?: Snippet }) {
  const source = snippet ? snippet.map((s) => (s.match ? START + s.text + END : s.text)).join("") : (text ?? "");
  // LaTeX tables (most "Table" regions) are not Markdown: "\multirow{2}{*}{…}" would pair its "*"s as emphasis across cells.
  if (LATEX_TABLE.test(source)) {
    return snippet ? <>{snippet.map((s, i) => (s.match ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>))}</> : <>{source}</>;
  }
  return (
    <ReactMarkdown
      remarkPlugins={[remarkInlineOnly]}
      rehypePlugins={snippet ? [rehypeMarks] : []}
      skipHtml
      components={{ p: ({ children }) => <>{children}</> }}
    >
      {source.replace(/\n\s*\n/g, "\n")}
    </ReactMarkdown>
  );
}
