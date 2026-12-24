import { apiGuard } from "@/auth";
import { getPage } from "@/lib/pages";
import { imageResponse, renderPage } from "@/lib/page-files";

export const runtime = "nodejs";

/** Whole-page image. ?w= output width in pixels (default 1200). */
export async function GET(req: Request, ctx: { params: Promise<{ pageId: string }> }) {
  const denied = await apiGuard();
  if (denied) return denied;
  const page = getPage((await ctx.params).pageId);
  if (!page) return new Response("Not found", { status: 404 });
  const w = Number(new URL(req.url).searchParams.get("w") ?? 1200);
  const img = await renderPage(page, { width: Number.isFinite(w) ? w : 1200 });
  return img ? imageResponse(img) : new Response("Page image unavailable", { status: 404 });
}
