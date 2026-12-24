import { apiGuard } from "@/auth";
import { search, type Sort } from "@/lib/search";
import type { RegionGroup } from "@/lib/ids";

export const runtime = "nodejs";

const list = (v: string | null) => (v ? v.split(",").filter(Boolean) : undefined);
const int = (v: string | null) => (v && /^\d{1,4}$/.test(v) ? Number(v) : undefined);

export async function GET(req: Request) {
  const denied = await apiGuard();
  if (denied) return denied;
  const u = new URL(req.url).searchParams;
  const res = search({
    q: u.get("q") ?? "",
    collections: list(u.get("collections")),
    groups: list(u.get("where")) as RegionGroup[] | undefined,
    yearFrom: int(u.get("from")),
    yearTo: int(u.get("to")),
    sort: (["relevance", "oldest", "newest"].includes(u.get("sort") ?? "") ? u.get("sort") : "relevance") as Sort,
    page: int(u.get("page")),
  });
  return Response.json(res, { status: res.ok ? 200 : 400 });
}
