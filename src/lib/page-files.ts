import { getFileStore } from "./storage";
import { renderImage, renderPdfPage, type RenderOptions } from "./render";
import type { PageMeta, RegionRow } from "./pages";

const TYPES: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", tif: "image/tiff", tiff: "image/tiff",
};
export const fileType = (key: string) => TYPES[key.slice(key.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";

/** Loads the page's PDF or image from storage. Null when it has none or the file isn't there. */
export async function loadPageFile(page: PageMeta): Promise<Uint8Array | null> {
  return page.image ? getFileStore().get(page.image) : null;
}

export async function renderPage(page: PageMeta, opts: Omit<RenderOptions, "renderW" | "renderH">) {
  const file = await loadPageFile(page);
  if (!file) return null;
  const size = page.renderW && page.renderH ? { renderW: page.renderW, renderH: page.renderH } : {};
  return (fileType(page.image!) === "application/pdf" ? renderPdfPage : renderImage)(file, { ...opts, ...size });
}

/** Images are generated per request; browsers may keep them, shared caches may not. */
export function imageResponse(img: { data: Uint8Array; contentType: string }) {
  return new Response(Buffer.from(img.data), {
    headers: { "Content-Type": img.contentType, "Cache-Control": "private, max-age=86400" },
  });
}

/** Margin around a region's crop, in the page's own pixels. */
export const CROP_PAD = 16;

/** Renders one region, or its whole page if the region has no box (text supplied beside a scan). */
export function renderRegion(page: PageMeta, r: Pick<RegionRow, "x0" | "y0" | "x1" | "y1">, width?: number) {
  return renderPage(page, r.x0 == null ? { width } : { box: { x0: r.x0, y0: r.y0!, x1: r.x1!, y1: r.y1! }, pad: CROP_PAD, width });
}
