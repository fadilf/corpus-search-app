import { convertToModelMessages, createUIMessageStreamResponse, toUIMessageStream, validateUIMessages, type UIMessage } from "ai";
import { currentUser } from "@/auth";
import { getArchiveAgent } from "@/lib/agent/agent";
import { getMockAgent } from "@/lib/agent/mock";
import { llmConfigProblem } from "@/lib/agent/provider";
import { getConfig } from "@/lib/config";
import { CHAT_ID_RE, createChat, loadChat, dailyLimits, saveMessages, takeTurn } from "@/lib/chats";

export const runtime = "nodejs";
export const maxDuration = 600;

/**
 * One agent turn. The client sends only its new message; history comes from storage,
 * so earlier tool results can't be forged by the browser.
 */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in required" }, { status: 401 });
  const owner = user.id;
  const mock = process.env.AGENT_MOCK === "1" && process.env.NODE_ENV !== "production";
  const problem = mock ? null : llmConfigProblem();
  if (problem) return Response.json({ error: problem }, { status: 503 });

  const { id, message } = (await req.json()) as { id?: string; message?: UIMessage };
  if (!id || !CHAT_ID_RE.test(id) || !message || message.role !== "user") return Response.json({ error: "Bad request" }, { status: 400 });

  const existing = loadChat(id, owner);
  if (existing === null) return Response.json({ error: "Not found" }, { status: 404 });
  let limits;
  try {
    limits = dailyLimits(user.dailyLimit, getConfig().access.limits);
  } catch (e) {
    return Response.json({ error: `The agent is not configured (${(e as Error).message}).` }, { status: 503 });
  }
  const reached = takeTurn(owner, limits);
  if (reached) {
    const error = reached === "site" ? "This site has reached its limit of questions for today. Try again later."
      : limits.user === 0 ? "Your account can't ask the agent questions. You can still use direct search."
      : `You've reached your limit of ${limits.user} question${limits.user === 1 ? "" : "s"} in 24 hours. Try again later.`;
    return Response.json({ error }, { status: 429 });
  }
  if (existing === undefined) {
    const firstText = message.parts.find((p) => p.type === "text");
    createChat(id, owner, firstText && "text" in firstText ? firstText.text : "New question");
  }

  const archiveAgent = mock ? getMockAgent() : getArchiveAgent();
  const messages = await validateUIMessages({ messages: [...(existing?.messages ?? []), message], tools: archiveAgent.tools as any });
  const modelMessages = await convertToModelMessages(messages, { tools: archiveAgent.tools, ignoreIncompleteToolCalls: true });

  // Not tied to the request: the turn finishes and is saved even if the browser disconnects.
  const result = await archiveAgent.stream({ messages: modelMessages });
  result.consumeStream();

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: messages,
      onEnd: ({ messages: all }) => saveMessages(id, owner, all),
      onError: (e) => {
        console.error("agent error", e);
        return "The agent hit an error. Try again.";
      },
    }),
  });
}
