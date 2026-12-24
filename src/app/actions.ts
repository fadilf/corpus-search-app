"use server";

import { currentUser, signOut } from "@/auth";
import { CHAT_ID_RE, deleteChat } from "@/lib/chats";

export async function signOutAction() {
  await signOut({ redirectTo: "/signin" });
}

/**
 * Deletes one of the signed-in user's chats. Scoped to the owner, so another user's id is a no-op.
 * No revalidation: re-rendering /agent would mint a new chat id and remount an open conversation;
 * the sidebar drops the entry on the client instead.
 */
export async function deleteChatAction(id: string): Promise<{ ok: boolean }> {
  const user = await currentUser();
  if (!user || typeof id !== "string" || !CHAT_ID_RE.test(id)) return { ok: false };
  deleteChat(id, user.id);
  return { ok: true };
}
