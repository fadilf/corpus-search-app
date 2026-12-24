import { notFound } from "next/navigation";
import { accountOf, requireUser } from "@/auth";
import { CorpusProvider } from "@/components/CorpusContext";
import { getCorpusInfo } from "@/lib/corpus";
import { Chat } from "@/components/chat/Chat";
import { agentEnabled } from "@/lib/config";
import { CHAT_ID_RE, listChats, loadChat } from "@/lib/chats";

export default async function AgentChat({ params }: { params: Promise<{ chatId: string }> }) {
  const { chatId } = await params;
  if (!agentEnabled()) notFound();
  const user = await requireUser(`/agent/${chatId}`);
  if (!CHAT_ID_RE.test(chatId)) notFound();
  const chat = loadChat(chatId, user.id);
  if (!chat) notFound(); // missing, or someone else's
  return (
    <CorpusProvider value={getCorpusInfo()}>
      <Chat key={chatId} id={chatId} initialMessages={chat.messages} chats={listChats(user.id)} account={accountOf(user)} />
    </CorpusProvider>
  );
}
