import sharp, { type Sharp } from "sharp";
import { getPdfium, withPdf, type Pdfium } from "./pdfium.ts";

export type Box = { x0: number; y0: number; x1: number; y1: number };

export type RenderOptions = {
  /** Size (in pixels) of the space the OCR boxes are expressed in. Default: the file's own size. */
  renderW?: number;
  renderH?: number;
  /** Region to crop, in OCR pixels. Omit for the whole page. */
  box?: Box;
  /** Extra margin around the box, in OCR pixels. */
  pad?: number;
  /** Output width in pixels (height follows the aspect ratio). Capped at MAX_OUT. */
  width?: number;
  format?: "jpeg" | "png";
};

const MAX_OUT = 2400;

/** The requested area in OCR pixels, clamped to the page, and the output size in pixels. */
function layout(opts: RenderOptions, W: number, H: number) {
  const pad = opts.pad ?? 0;
  const area = opts.box
    ? {
        x0: Math.max(0, opts.box.x0 - pad), y0: Math.max(0, opts.box.y0 - pad),
        x1: Math.min(W, opts.box.x1 + pad), y1: Math.min(H, opts.box.y1 + pad),
      }
    : { x0: 0, y0: 0, x1: W, y1: H };
  const areaW = Math.max(1, area.x1 - area.x0);
  const areaH = Math.max(1, area.y1 - area.y0);
  const width = Math.min(MAX_OUT, Math.max(16, Math.round(opts.width ?? areaW)));
  const height = Math.max(1, Math.round((areaH * width) / areaW));
  return { x0: area.x0, y0: area.y0, areaW, areaH, width, height };
}

async function encode(img: Sharp, format: RenderOptions["format"]) {
  const png = format === "png";
  const data = await (png ? img.png() : img.jpeg({ quality: 82 })).toBuffer();
  return { data, contentType: png ? "image/png" : "image/jpeg" };
}

/** Renders a page stored as an image file, or a crop of it. */
export async function renderImage(file: Uint8Array, opts: RenderOptions): Promise<{ data: Uint8Array; contentType: string }> {
  const img = sharp(file, { autoOrient: true });
  const { autoOrient: { width: fileW, height: fileH } } = await img.metadata();
  const { x0, y0, areaW, areaH, width, height } = layout(opts, opts.renderW ?? fileW, opts.renderH ?? fileH);
  const k = fileW / (opts.renderW ?? fileW); // OCR pixel → file pixel
  const left = Math.min(fileW - 1, Math.floor(x0 * k)), top = Math.min(fileH - 1, Math.floor(y0 * k));
  return encode(
    img.extract({
      left, top,
      width: Math.min(fileW - left, Math.max(1, Math.round(areaW * k))),
      height: Math.min(fileH - top, Math.max(1, Math.round(areaH * k))),
    }).resize(width, height, { fit: "fill" }).flatten({ background: "white" }),
    opts.format,
  );
}

const FPDF_ANNOT = 0x01; // draw annotations too
const FPDF_REVERSE_BYTE_ORDER = 0x10; // RGB instead of BGR
const FORMAT_BGRX = 3; // 4 bytes per pixel, 4th unused

/**
 * Renders one page of a single-page PDF (or a crop of it) on demand.
 * Only the requested area is rasterised, so small crops of large scans stay cheap.
 */
export async function renderPdfPage(pdf: Uint8Array, opts: RenderOptions): Promise<{ data: Uint8Array; contentType: string }> {
  const { pixels, width, height } = rasterise(await getPdfium(), pdf, opts);
  return encode(sharp(pixels, { raw: { width, height, channels: 4 } }).removeAlpha(), opts.format);
}

/** Draws the requested area into RGBX pixels. Synchronous, so calls never interleave inside the shared PDFium instance. */
function rasterise(m: Pdfium, pdf: Uint8Array, opts: RenderOptions): { pixels: Uint8Array; width: number; height: number } {
  return withPdf(m, pdf, (doc) => {
    const { malloc, free } = m.pdfium.wasmExports;
    let page = 0, bitmap = 0, args = 0;
    try {
      page = m.FPDF_LoadPage(doc, 0);
      if (!page) throw new Error(`PDFium could not load the page (error ${m.FPDF_GetLastError()})`);

      // OCR pixel → PDF point (page size after rotation and cropping, origin top left)
      const pageW = m.FPDF_GetPageWidthF(page);
      const { x0, y0, areaW, width, height } = layout(opts, opts.renderW ?? pageW, opts.renderH ?? m.FPDF_GetPageHeightF(page));
      const k = pageW / (opts.renderW ?? pageW);
      // scale from PDF points to output pixels
      const s = width / (areaW * k);

      bitmap = m.FPDFBitmap_CreateEx(width, height, FORMAT_BGRX, 0, 0);
      if (!bitmap) throw new Error(`PDFium could not allocate a ${width} × ${height} bitmap`);
      m.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0xffffffff);
      // FS_MATRIX {a b c d e f}, then the clip FS_RECTF {left top right bottom}, both in output pixels
      args = malloc(10 * 4);
      if (!args) throw new Error("Out of memory rendering PDF");
      m.pdfium.HEAPF32.set([s, 0, 0, s, -x0 * k * s, -y0 * k * s, 0, 0, width, height], args >> 2);
      m.FPDF_RenderPageBitmapWithMatrix(bitmap, page, args, args + 6 * 4, FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER);

      const start = m.FPDFBitmap_GetBuffer(bitmap); // rows are width × 4 bytes, no padding
      return { pixels: m.pdfium.HEAPU8.slice(start, start + width * height * 4), width, height };
    } finally {
      if (args) free(args);
      if (bitmap) m.FPDFBitmap_Destroy(bitmap);
      if (page) m.FPDF_ClosePage(page);
    }
  });
}
