import { isStepCount, readUIMessageStream, tool, toUIMessageStream, ToolLoopAgent, type InferAgentUIMessage, type LanguageModel, type UIMessage } from "ai";
import { z } from "zod";
import { llmConfig, modelFactory } from "./provider";
import { getConfig } from "../config";
import { getCorpusInfo, type CorpusInfo } from "../corpus";
import { createCorpusTools, exampleOf, showImagesTool, viewRegionTool } from "./tools";

/** What the agent is told about the corpus: corpus.yaml's description plus facts from the database. */
export function describeCorpus(info: Pick<CorpusInfo, "name" | "collections" | "stats">, about?: string): string {
  const ex = exampleOf(info);
  const collections = Object.entries(info.stats.collections).map(([id, s]) => {
    const c = info.collections[id];
    const years = s.yearFrom === null ? "" : `, ${s.yearFrom === s.yearTo ? s.yearFrom : `${s.yearFrom}–${s.yearTo}`}`;
    return `- /${id} — ${c.name}${c.label !== c.name ? ` (${c.label.toLowerCase()})` : ""}, ${s.items.toLocaleString("en")} ${s.items === 1 ? c.item : c.items}${years}. One directory each, e.g. ${s.exampleItem}.`;
  });
  return `The corpus is "${info.name}".${about ? ` ${about.trim()}` : ""}
Collections:
${collections.join("\n")}
Each page is a text file such as ${ex.file}. Its header names the item, page and date;
each following line is one region of the page: "[r12 kind] text…".
The citation ID of that region is ${ex.region} (item, ".p" + page number without leading zeros, ".r" + region number).`;
}

const SEARCHING = `How to search:
- Start with the search tool to find candidate pages (ranked, with region IDs), then read the pages that matter. Use grep for exact or regex matching, spelling variants, counting, or sweeping a known set of items. Use ls to browse a collection.
- Try variants: names may be misspelled or written differently in different places.
- Prefer primary evidence: read the region you will cite, not just a snippet.`;

const citing = (region: string, images: boolean) => `How to answer:
- Answer in Markdown. Be direct; lead with the answer, then the evidence.
- Every factual claim drawn from the corpus needs a citation immediately after it, written as [[<region ID>]], e.g. "The plan was approved in May [[${region}]]." Several sources: [[id1]][[id2]].
- Cite only region IDs that appeared in your tool results in this conversation. Never invent or guess an ID.
- When you quote, quote the text exactly (you may silently fix obvious OCR noise inside the quote only if the meaning is unchanged).
- Say plainly what the archive does not show, and distinguish what the sources state from your inference.${images ? `
- To show the user original scans (photos, headlines, layouts), call show_images with region IDs; it appears as an image block in your reply.` : ""}`;

const VIEWING = `- To look at a scan yourself, call view_region: use it for photos, cartoons, ads and layouts the OCR text can't describe, for text the OCR garbled or missed, and to check a region before you show or cite it. Describe only what you see; say when the image is unclear. Images are costly, so view only what the answer needs.`;

const SNAPSHOT_INTERVAL_MS = 1000;

/**
 * Passes on at most one item per interval from a stream of snapshots, where each item replaces
 * the one before (so dropping intermediate ones loses nothing). The newest item is sent once its
 * interval is up even if the source is quiet, and the last item is always sent.
 */
export async function* throttleSnapshots<T>(source: AsyncIterable<T>, intervalMs: number): AsyncGenerator<T> {
  const it = source[Symbol.asyncIterator]();
  let lastSent = -Infinity;
  let pending: { value: T } | null = null;
  let next = it.next();
  let finished = false;
  try {
    while (true) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const due: number | null = pending ? Math.max(0, lastSent + intervalMs - Date.now()) : null;
      const r: IteratorResult<T> | "flush" =
        due === null ? await next : await Promise.race([next, new Promise<"flush">((res) => (timer = setTimeout(() => res("flush"), due)))]);
      clearTimeout(timer);
      if (r !== "flush") {
        if (r.done) break;
        pending = { value: r.value };
        next = it.next();
        if (Date.now() - lastSent < intervalMs) continue;
      }
      const value = pending!.value;
      pending = null;
      lastSent = Date.now();
      yield value;
    }
    finished = true;
    if (pending) yield pending.value;
  } finally {
    if (!finished) {
      // Stopped early: drop the outstanding read (so a late rejection can't go unhandled) and close the source.
      next.catch(() => {});
      void Promise.resolve(it.return?.()).catch(() => {});
    }
  }
}

/**
 * Builds the lead agent and its sub-agent around the given models (the configured endpoint in the app; a mock in tests).
 * vision: whether the lead agent gets view_region (the endpoint and model must accept images in tool results).
 * Image tools are left out when the corpus has no page images.
 */
export function createArchiveAgent(model: LanguageModel, subModel: LanguageModel = model, { vision = true }: { vision?: boolean } = {}) {
  const info = getCorpusInfo();
  const corpus = describeCorpus(info, getConfig().agent.about);
  const corpusTools = createCorpusTools(info);
  const images = info.stats.hasImages;
  const view = vision && images;
  const subAgent = new ToolLoopAgent({
    model: subModel,
    instructions: `You are a research assistant searching an archive on behalf of a lead researcher.\n\n${corpus}\n\n${SEARCHING}

When you finish, reply with a concise report of what you found: each finding with its region ID in [[…]] form and a short exact quote, plus what you looked for but did not find (with the searches you ran). Your report goes back to the lead researcher, not the user.`,
    tools: corpusTools,
    stopWhen: isStepCount(30),
  });

  const delegate = tool({
    description:
      "Hand a self-contained research task to a sub-agent with the same search tools and its own context, e.g. 'Read every page from the 1960s that mentions the library and list what each says about it'. Use it for broad sweeps that would need many page reads; run several in parallel for independent parts. It returns a report with region IDs.",
    inputSchema: z.object({
      task: z.string().describe("A complete, standalone description of what to find and report"),
    }),
    execute: async function* ({ task }, { abortSignal }) {
      const result = await subAgent.stream({ prompt: task, abortSignal });
      // Each yield is a full copy of the sub-agent's message, sent to the browser whole. One per
      // streamed token grows quadratically and ran the server out of memory; a few per second is enough.
      yield* throttleSnapshots(readUIMessageStream({ stream: toUIMessageStream({ stream: result.stream }) }), SNAPSHOT_INTERVAL_MS);
    },
    // The UI shows the sub-agent's whole run; the lead agent only reads its final report.
    toModelOutput: ({ output }) => {
      const message = output as UIMessage | undefined;
      const last = message?.parts.findLast((p) => p.type === "text");
      return { type: "text", value: last && "text" in last ? last.text : "The sub-agent finished without a report." };
    },
  });

  return new ToolLoopAgent({
    model,
    instructions: `You are the research agent for ${info.name}. You answer questions by searching the archive with your tools and citing the pages you used.\n\n${corpus}\n\n${SEARCHING}
- For questions that need many pages read (everything on a topic, every mention of a person), use delegate, splitting the work into parallel, independent tasks. Check the sub-agents' key claims by reading the cited regions yourself when they matter to the answer.\n\n${citing(exampleOf(info).region, images)}${view ? `\n${VIEWING}` : ""}`,
    tools: { ...corpusTools, delegate, ...(images ? { show_images: showImagesTool } : {}), ...(view ? { view_region: viewRegionTool } : {}) },
    stopWhen: isStepCount(40),
  });
}

export type ArchiveAgent = ReturnType<typeof createArchiveAgent>;
export type ArchiveAgentMessage = InferAgentUIMessage<ArchiveAgent>;

let agent: ArchiveAgent | null = null;
/** The app's agent: both models on the configured endpoint (OpenRouter unless LLM_BASE_URL is set). */
export function getArchiveAgent(): ArchiveAgent {
  if (!agent) {
    const config = llmConfig();
    const model = modelFactory(config);
    agent = createArchiveAgent(model(config.agentModel), model(config.subagentModel), { vision: config.vision });
  }
  return agent;
}
