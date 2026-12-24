import type { UIMessage } from "ai";
import { appDb } from "./app-db";

/** Conversations, stored as the UI message list per chat (AI SDK's recommended format). `owner` is a user id. */

export const CHAT_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export type ChatSummary = { id: string; title: string; updatedAt: number };

export function listChats(owner: string, limit = 50): ChatSummary[] {
  return (appDb().prepare("SELECT id, title, updated_at FROM chats WHERE owner = ? ORDER BY updated_at DESC LIMIT ?").all(owner, limit) as any[])
    .map((r) => ({ id: r.id, title: r.title, updatedAt: r.updated_at }));
}

/** Returns the chat if it exists and belongs to owner; undefined if it doesn't exist; null if it's someone else's. */
export function loadChat(id: string, owner: string): { title: string; messages: UIMessage[] } | undefined | null {
  const r = appDb().prepare("SELECT owner, title, messages FROM chats WHERE id = ?").get(id) as any;
  if (!r) return undefined;
  if (r.owner !== owner) return null;
  return { title: r.title, messages: JSON.parse(r.messages) };
}

export function createChat(id: string, owner: string, title: string) {
  const now = Date.now();
  appDb().prepare("INSERT INTO chats (id, owner, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(id, owner, title.slice(0, 120), now, now);
}

export function saveMessages(id: string, owner: string, messages: UIMessage[]) {
  appDb().prepare("UPDATE chats SET messages = ?, updated_at = ? WHERE id = ? AND owner = ?").run(JSON.stringify(messages), Date.now(), id, owner);
}

export function deleteChat(id: string, owner: string) {
  appDb().prepare("DELETE FROM chats WHERE id = ? AND owner = ?").run(id, owner);
}

export type DailyLimits = { user: number; site: number };

/** Records a question and returns null, or which daily limit (over the last 24 hours) has been reached. */
export function takeTurn(owner: string, limits: DailyLimits): "user" | "site" | null {
  const d = appDb();
  const now = Date.now(), since = now - 24 * 60 * 60 * 1000;
  return d.transaction(() => {
    const { mine, all } = d.prepare("SELECT COUNT(*) FILTER (WHERE owner = ?) AS mine, COUNT(*) AS \"all\" FROM turns WHERE at > ?").get(owner, since) as { mine: number; all: number };
    if (mine >= limits.user) return "user";
    if (all >= limits.site) return "site";
    d.prepare("INSERT INTO turns (owner, at) VALUES (?, ?)").run(owner, now);
    return null;
  }).immediate();
}

/** The limits for one user: their own, else AGENT_DAILY_LIMIT, else corpus.yaml's. */
export function dailyLimits(own: number | null, config: { user_per_day: number; site_per_day: number }): DailyLimits {
  const env = process.env.AGENT_DAILY_LIMIT?.trim();
  if (env && !/^\d+$/.test(env)) throw new Error(`AGENT_DAILY_LIMIT must be a whole number, not "${env}"`);
  return { user: own ?? (env ? Number(env) : config.user_per_day), site: config.site_per_day };
}
