import { apiGuard } from "@/auth";
import { getPage, getRegion } from "@/lib/pages";

export const runtime = "nodejs";

const MAX_IDS = 300;

/** Where each cited region was published (?ids=a,b,c), for the printed source list. Unknown IDs are left out. */
export async function GET(req: Request) {
  const denied = await apiGuard();
  if (denied) return denied;
  const ids = [...new Set((new URL(req.url).searchParams.get("ids") ?? "").split(","))].slice(0, MAX_IDS);
  const sources = ids.flatMap((id) => {
    const region = getRegion(id);
    const page = region && getPage(region.pageId);
    return page ? [{ id, collection: page.collection, title: page.title, date: page.date, page: page.page, pageLabel: page.pageLabel, sourceUrl: page.sourceUrl }] : [];
  });
  return Response.json({ sources });
}
