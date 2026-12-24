import { apiGuard } from "@/auth";
import { getPage } from "@/lib/pages";
import { fileType, loadPageFile } from "@/lib/page-files";

export const runtime = "nodejs";

/** The page's stored PDF or image, unchanged. */
export async function GET(_req: Request, ctx: { params: Promise<{ pageId: string }> }) {
  const denied = await apiGuard();
  if (denied) return denied;
  const page = getPage((await ctx.params).pageId);
  if (!page) return new Response("Not found", { status: 404 });
  const file = await loadPageFile(page);
  if (!file) return new Response("File unavailable", { status: 404 });
  return new Response(Buffer.from(file), {
    headers: {
      "Content-Type": fileType(page.image!),
      "Content-Disposition": `inline; filename="${page.id}${page.image!.slice(page.image!.lastIndexOf("."))}"`,
      "Cache-Control": "private, max-age=86400",
    },
  });
}
