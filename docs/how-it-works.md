# How it works

## Data

```
your source ──import──▶ bundle ──build──▶ data/corpus.db        SQLite: items, pages, regions, FTS5 index
                                          data/tree/…/pNNN.txt  plain text per page, for the agent's file tools
Page PDFs or images (local dir or S3/R2) ──▶ /api/render, /api/crop   page and region images rendered on request (PDFium)
```

- **Any corpus.** `corpus.yaml` names the corpus and its collections; a *bundle* of JSON lines holds the content. Both are described in [bundle-format.md](bundle-format.md). Filters, scans and dates only appear if the corpus has them.
- **Identifiers.** Page `gazette-1920-11-03.p1`, region `gazette-1920-11-03.p1.r12` (the 12th OCR region on the page). Citations, URLs and the agent's file tree all use these.
- **Images.** OCR boxes are in the pixel space the OCR ran at (`size` in the bundle). The renderer scales them onto the PDF page and rasterises only the requested area. `scripts/check-alignment.ts` shows whether they line up (below).
- **Search semantics.** Whole words, case-insensitive. Every word or phrase must appear somewhere on the page (not necessarily in the same region); `-word` excludes pages containing it. Searches whose rarest term appears in more than 400,000 regions (e.g. "the") are refused with a message.

## Agent

Runs in the app with the [AI SDK](https://ai-sdk.dev) (`ToolLoopAgent`). The model is a setting (`AGENT_MODEL` for the lead agent, `SUBAGENT_MODEL` for sub-agents, defaulting to `AGENT_MODEL`).

**Provider.** See [providers.md](providers.md). An OpenRouter key is never sent anywhere else. On other endpoints, reasoning text is read from `reasoning_content` where one returns it, and Gemini's thought signatures are passed back on tool calls.

Tools (all read-only, over `data/tree`, `data/corpus.db` and the page PDFs; no shell):

| Tool | |
|---|---|
| `search` | Ranked full-text search (same engine as Direct), returns pages, region IDs and snippets |
| `grep` | Regex over page files via ripgrep (falls back to `grep`), run without a shell, paths confined to the tree |
| `ls`, `read` | Browse items by date and read page files (one OCR region per line: `[r12 Section-header] …`) |
| `delegate` | Runs a sub-agent with the search tools on a self-contained task; its run streams into the UI, the lead agent sees only its report |
| `show_images` | Shows scan crops of regions as an image block in the reply (IDs are checked). Left out if the corpus has no page images |
| `view_region` | Lead agent only: renders up to 4 region crops (default 1000 px wide, max 1600, height capped at 2400) and sends them to the model as images, so it can read garbled text or see photos and layouts. The user doesn't see them. Crops are re-rendered from the PDFs when history is rebuilt, so no image is stored in `APP_DB`; each later turn in the conversation sends them again. |

**Vision.** `view_region` needs a model that accepts images in tool results. It is on by default on OpenRouter; elsewhere it is off unless `AGENT_VISION=1` (many OpenAI-compatible servers accept only text in tool messages). `AGENT_VISION=0` turns it off everywhere.

**Citations.** The agent writes `[[gazette-1920-11-03.p1.r12]]` after a claim. The UI turns these into numbered chips that open the scan crop, OCR text and links to the page viewer and the original. A citation is marked unverified (`1?`) if that region never appeared in a tool result in the conversation, and flagged if the ID doesn't exist.

**Printing** a conversation (or saving it as PDF) prints only the questions, answers and images, in the light theme, with a numbered source list after each answer in place of the clickable chips. Expanded tool-call rows print; collapsed ones don't.

**Conversations** are stored per user in `APP_DB` (SQLite, AI SDK UI-message format). The browser sends only its new message; history is loaded on the server. The lead agent stops after 40 steps and sub-agents after 30.

**Without an API key**, `AGENT_MOCK=1` (development only) swaps the model for a scripted one that calls the real tools against the real corpus, for working on the UI. `tests/agent.test.ts` uses the same mock.

## Page PDFs and images

One file per page: a single-page PDF, JPEG, PNG, WebP or TIFF. `import folder` puts them in `bundle/files`, which the app uses unless `PDF_SOURCE` is set. `PDF_SOURCE` points at another folder or a bucket (`s3://bucket/prefix`, with `S3_ENDPOINT` for Cloudflare R2). The bundle gives each page's file name. Pages whose file is missing show a "scan not available" placeholder.

Check that OCR boxes line up, for any pages you have files for:

```bash
PDF_SOURCE=/path/to/files npx tsx scripts/check-alignment.ts --db data/corpus.db --out /tmp/align <page id> …
# open /tmp/align/index.html
```
