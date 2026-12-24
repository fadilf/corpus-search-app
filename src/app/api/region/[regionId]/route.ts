import { apiGuard } from "@/auth";
import { getPage, getRegion } from "@/lib/pages";

export const runtime = "nodejs";

/** Region details for citation popovers. */
export async function GET(_req: Request, ctx: { params: Promise<{ regionId: string }> }) {
  const denied = await apiGuard();
  if (denied) return denied;
  const region = getRegion((await ctx.params).regionId);
  if (!region) return Response.json({ error: "Not found" }, { status: 404 });
  const page = getPage(region.pageId)!;
  return Response.json({
    id: region.id, kind: region.cls, group: region.grp, text: region.text, hasScan: page.image != null,
    pageId: page.id, page: page.page, pageLabel: page.pageLabel, numPages: page.numPages, collection: page.collection,
    title: page.title, date: page.date, sourceUrl: page.sourceUrl,
  });
}
