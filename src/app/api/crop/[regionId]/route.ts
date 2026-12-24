import { apiGuard } from "@/auth";
import { getPage, getRegion } from "@/lib/pages";
import { imageResponse, renderRegion } from "@/lib/page-files";

export const runtime = "nodejs";

/** Image of one region, cut from the page's file; the whole page if the region's place on it isn't known. ?w= output width (default: region's own size, max 2400). */
export async function GET(req: Request, ctx: { params: Promise<{ regionId: string }> }) {
  const denied = await apiGuard();
  if (denied) return denied;
  const region = getRegion((await ctx.params).regionId);
  if (!region) return new Response("Not found", { status: 404 });
  const page = getPage(region.pageId);
  if (!page) return new Response("Not found", { status: 404 });
  const w = new URL(req.url).searchParams.get("w");
  const img = await renderRegion(page, region, w ? Number(w) : undefined);
  return img ? imageResponse(img) : new Response("Page image unavailable", { status: 404 });
}
