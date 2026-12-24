import { appDb } from "@/lib/app-db";
import { getCorpusInfo } from "@/lib/corpus";

export const dynamic = "force-dynamic";

/** For monitoring: whether corpus.yaml, the corpus database and app.db can be read. Says nothing else, since anyone can ask. */
export function GET() {
  try {
    getCorpusInfo();
    appDb().prepare("SELECT 1 FROM users LIMIT 1").get();
    return Response.json({ ok: true });
  } catch (e) {
    console.error("health check failed:", e instanceof Error ? e.message : e);
    return Response.json({ ok: false }, { status: 503 });
  }
}
