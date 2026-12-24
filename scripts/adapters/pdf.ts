/** Reads a PDF's text layer as regions with boxes, and splits it into one file per page. */
import { withPdf, type Pdfium } from "../../src/lib/pdfium.ts";
import { tidy, type TextRegion } from "./text.ts";

/** Boxes are given in pixels on a page this long on its longer side: enough to place small print exactly. */
const LONG_SIDE = 2400;

type Line = { text: string; h: number; x0: number; y0: number; x1: number; y1: number };
export type PdfPage = { size: [number, number]; label?: string; regions: TextRegion[]; data: Uint8Array };

const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];

/** Quarter turns (clockwise) that make most of the page's text run left to right. */
function uprightTurns(m: Pdfium, page: number, buf: number): number {
  m.FPDFPage_SetRotation(page, 0);
  const textPage = m.FPDFText_LoadPage(page);
  if (!textPage) return 0;
  const votes = [0, 0, 0, 0]; // text running right, up, left, down in PDF space
  const n = m.FPDFText_CountChars(textPage);
  let last: [number, number] | null = null;
  for (let i = 0; i < n; i++) {
    if (m.FPDFText_IsGenerated(textPage, i) === 1 || !m.FPDFText_GetCharOrigin(textPage, i, buf, buf + 8)) { last = null; continue; }
    const at: [number, number] = [m.pdfium.HEAPF64[buf >> 3], m.pdfium.HEAPF64[(buf >> 3) + 1]];
    if (last) {
      const dx = at[0] - last[0], dy = at[1] - last[1];
      if (dx || dy) votes[Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 0 : 2) : dy > 0 ? 1 : 3]++;
    }
    last = at;
  }
  m.FPDFText_ClosePage(textPage);
  return votes.indexOf(Math.max(...votes));
}

/**
 * The page's lines of text. Coordinates are for the page turned so its text is upright, because
 * PDFium only orders text properly that way; `turns` more quarter turns give the page as displayed.
 */
function readLines(m: Pdfium, page: number, [dispW, dispH]: [number, number]): { lines: Line[]; turns: number } {
  const { malloc, free } = m.pdfium.wasmExports;
  const shown = m.FPDFPage_GetRotation(page);
  const buf = malloc(16);
  let textPage = 0;
  try {
    const upright = uprightTurns(m, page, buf);
    const turns = (shown - upright + 4) % 4;
    const [W, H] = turns % 2 ? [dispH, dispW] : [dispW, dispH];
    m.FPDFPage_SetRotation(page, upright);
    textPage = m.FPDFText_LoadPage(page);
    if (!textPage) return { lines: [], turns };
    // From PDF space to pixels is an affine map; find it from three points.
    const FINE = 16; // PageToDevice rounds to whole numbers
    const at = (x: number, y: number) => {
      m.FPDF_PageToDevice(page, 0, 0, W * FINE, H * FINE, 0, x, y, buf, buf + 4);
      return [m.pdfium.HEAP32[buf >> 2] / FINE, m.pdfium.HEAP32[(buf >> 2) + 1] / FINE];
    };
    const o = at(0, 0), ex = at(1000, 0), ey = at(0, 1000);
    const map = (x: number, y: number) => [0, 1].map((i) => o[i] + ((ex[i] - o[i]) * x + (ey[i] - o[i]) * y) / 1000);

    const lines: Line[] = [];
    let text = "", heights: number[] = [], box = [Infinity, Infinity, -Infinity, -Infinity];
    const flush = () => {
      const t = tidy(text).replace(/\s+/g, " ").trim();
      if (t && heights.length) lines.push({ text: t, h: median(heights), x0: box[0], y0: box[1], x1: box[2], y1: box[3] });
      text = ""; heights = []; box = [Infinity, Infinity, -Infinity, -Infinity];
    };
    const n = m.FPDFText_CountChars(textPage);
    for (let i = 0; i < n; i++) {
      const c = m.FPDFText_GetUnicode(textPage, i);
      if (c === 10 || c === 13) { flush(); continue; }
      text += c === 2 || c === 0xfffe ? "-" : c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ""; // 2: a hyphen PDFium found at a line end
      if (c === 32 || m.FPDFText_IsGenerated(textPage, i) === 1 || !m.FPDFText_GetLooseCharBox(textPage, i, buf)) continue;
      const [left, top, right, bottom] = m.pdfium.HEAPF32.slice(buf >> 2, (buf >> 2) + 4);
      const [ax, ay] = map(left, top), [bx, by] = map(right, bottom);
      box = [Math.min(box[0], ax, bx), Math.min(box[1], ay, by), Math.max(box[2], ax, bx), Math.max(box[3], ay, by)];
      heights.push(Math.abs(by - ay));
    }
    flush();
    return { lines, turns };
  } finally {
    free(buf);
    if (textPage) m.FPDFText_ClosePage(textPage);
    m.FPDFPage_SetRotation(page, shown); // the page is copied out of this document later
  }
}

/** A box on a page of this size (as displayed), after turning the upright page clockwise by quarter turns. */
export function turnBox([x0, y0, x1, y1]: number[], turns: number, [W, H]: [number, number]): [number, number, number, number] {
  if (turns === 1) return [W - y1, x0, W - y0, x1];
  if (turns === 2) return [W - x1, H - y1, W - x0, H - y0];
  if (turns === 3) return [y0, H - x1, y1, H - x0];
  return [x0, y0, x1, y1];
}

/**
 * Joins lines into running text, undoing hyphenation at line ends ("blos-" + "som"). A line that
 * stops early although the next word would have fitted was broken on purpose (verse, addresses,
 * lists), so that break is kept, as are all breaks where every line starts with a capital.
 */
function join(lines: Line[]): string {
  const right = Math.max(...lines.map((l) => l.x1));
  const verse = lines.length > 2 && lines.every((l) => /^\P{L}*\p{Lu}/u.test(l.text));
  let out = lines[0].text;
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1], { text } = lines[i];
    const perChar = (prev.x1 - prev.x0) / prev.text.length;
    const word = text.split(" ", 1)[0].length + 1;
    if (/\p{L}-$/u.test(out) && /^\p{Ll}/u.test(text)) out = out.slice(0, -1) + text;
    else out += (verse || prev.x1 + word * perChar * 1.3 < right ? "\n" : " ") + text;
  }
  return out;
}

/** Groups a page's lines, in the PDF's own order, into paragraphs and headlines. */
export function toRegions(lines: Line[], bodyHeight: number): TextRegion[] {
  const below = (a: Line, b: Line) => b.y0 > a.y0 + a.h * 0.3 && b.x0 < a.x1 && b.x1 > a.x0;
  const gaps = lines.slice(1).flatMap((l, i) => (below(lines[i], l) ? [l.y0 - lines[i].y1] : []));
  // Usual space between lines here, so double-spaced typescripts aren't split at every line.
  const usual = gaps.length ? Math.min(Math.max(median(gaps), 0), bodyHeight * 1.5) : 0;

  const blocks: Line[][] = [];
  for (const l of lines) {
    const block = blocks.at(-1), prev = block?.at(-1);
    const h = prev ? Math.min(prev.h, l.h) : 0;
    const left = block ? Math.min(...block.map((b) => b.x0)) : 0;
    const joins = block && prev && below(prev, l)
      && Math.abs(prev.h - l.h) < h * 0.25
      && l.y0 - prev.y1 < usual + h * 0.4
      && !(prev.x0 - left < h * 0.3 && l.x0 - left > h * 0.8 && l.x0 - left < h * 4); // a first-line indent
    if (joins) block.push(l);
    else blocks.push([l]);
  }
  return blocks.map((b) => {
    const text = join(b);
    return {
      type: b[0].h > bodyHeight * 1.2 && text.length < 200 ? "headline" : "body",
      bbox: [Math.floor(Math.min(...b.map((l) => l.x0))), Math.floor(Math.min(...b.map((l) => l.y0))), Math.ceil(Math.max(...b.map((l) => l.x1))), Math.ceil(Math.max(...b.map((l) => l.y1)))],
      text,
    };
  });
}

function pageLabel(m: Pdfium, doc: number, i: number): string | undefined {
  const { malloc, free } = m.pdfium.wasmExports;
  const buf = malloc(128);
  try {
    const bytes = m.FPDF_GetPageLabel(doc, i, buf, 128); // UTF-16, zero-terminated
    const label = bytes > 2 && bytes <= 128 ? new TextDecoder("utf-16le").decode(m.pdfium.HEAPU8.slice(buf, buf + bytes - 2)).trim() : "";
    return label && label !== String(i + 1) ? label : undefined;
  } finally {
    free(buf);
  }
}

/** One page as a PDF of its own. */
function extractPage(m: Pdfium, doc: number, i: number): Uint8Array {
  const { malloc, free } = m.pdfium.wasmExports;
  const out = m.FPDF_CreateNewDocument();
  const writer = m.PDFiumExt_OpenFileWriter();
  let buf = malloc(4);
  try {
    m.pdfium.HEAP32[buf >> 2] = i;
    if (!m.FPDF_ImportPagesByIndex(out, doc, buf, 1, 0) || !m.PDFiumExt_SaveAsCopy(out, writer)) throw new Error(`Could not extract page ${i + 1}`);
    const size = m.PDFiumExt_GetFileWriterSize(writer);
    free(buf);
    buf = malloc(size);
    m.PDFiumExt_GetFileWriterData(writer, buf, size);
    return m.pdfium.HEAPU8.slice(buf, buf + size);
  } finally {
    free(buf);
    m.PDFiumExt_CloseFileWriter(writer);
    m.FPDF_CloseDocument(out);
  }
}

export function readPdf(m: Pdfium, pdf: Uint8Array): PdfPage[] {
  return withPdf(m, pdf, (doc) => {
    const n = m.FPDF_GetPageCount(doc);
    const read = Array.from({ length: n }, (_, i) => {
      const page = m.FPDF_LoadPage(doc, i);
      if (!page) throw new Error(`Page ${i + 1} can't be read`);
      try {
        const w = m.FPDF_GetPageWidthF(page), h = m.FPDF_GetPageHeightF(page), k = LONG_SIDE / Math.max(w, h);
        const size: [number, number] = [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
        return { size, ...readLines(m, page, size) };
      } finally {
        m.FPDF_ClosePage(page);
      }
    });
    // The usual text height, by amount of text; anything clearly larger is a headline.
    const all = read.flatMap((p) => p.lines).sort((a, b) => a.h - b.h);
    let half = all.reduce((s, l) => s + l.text.length, 0) / 2;
    const body = all.find((l) => (half -= l.text.length) <= 0)?.h ?? 0;
    return read.map(({ size, lines, turns }, i) => ({
      size, label: pageLabel(m, doc, i), regions: toRegions(lines, body).map((r) => ({ ...r, bbox: turnBox(r.bbox!, turns, size) })), data: n === 1 ? pdf : extractPage(m, doc, i),
    }));
  });
}
