import { randomBytes } from "node:crypto";
import { notFound } from "next/navigation";
import { accountOf, requireUser } from "@/auth";
import { CorpusProvider } from "@/components/CorpusContext";
import { getCorpusInfo } from "@/lib/corpus";
import { Chat } from "@/components/chat/Chat";
import { agentEnabled } from "@/lib/config";
import { listChats } from "@/lib/chats";

export default async function AgentHome() {
  if (!agentEnabled()) notFound();
  const user = await requireUser("/agent");
  const id = randomBytes(12).toString("base64url");
  return (
    <CorpusProvider value={getCorpusInfo()}>
      <Chat key={id} id={id} initialMessages={[]} chats={listChats(user.id)} account={accountOf(user)} />
    </CorpusProvider>
  );
}
