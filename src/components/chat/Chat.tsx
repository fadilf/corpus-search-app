"use client";

import Link from "next/link";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart, type UIMessage } from "ai";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AssistantMessage } from "./Parts";
import { collectSeenIds } from "./Markdown";
import { useCorpus } from "../CorpusContext";
import { Shell } from "../Shell";
import type { Account } from "@/auth";
import { deleteChatAction } from "@/app/actions";

type ChatSummary = { id: string; title: string; updatedAt: number };

const DISCLAIMER = "Answers come from an AI model reading the archive's text, which may contain errors. Check the cited sources.";

export function Chat({ id, initialMessages, chats, account }: { id: string; initialMessages: UIMessage[]; chats: ChatSummary[]; account: Account }) {
  const { name, agent } = useCorpus();
  const [input, setInput] = useState("");
  const [limitError, setLimitError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const bottom = useRef<HTMLDivElement>(null);

  const { messages, sendMessage, status, stop, error, regenerate } = useChat({
    id,
    messages: initialMessages,
    transport: new DefaultChatTransport({
      api: "/api/chat",
      // History lives on the server; send only the new message.
      prepareSendMessagesRequest: ({ messages, id }) => ({ body: { id, message: messages[messages.length - 1] } }),
      fetch: async (url, init) => {
        const res = await fetch(url, init);
        if (!res.ok) {
          const body = await res.clone().json().catch(() => null);
          setLimitError(body?.error ?? `Request failed (${res.status}).`);
        } else setLimitError(null);
        return res;
      },
    }),
  });

  const busy = status === "submitted" || status === "streaming";
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [messages.length, status]);
  // Give a new conversation its own URL once it starts.
  useEffect(() => {
    if (messages.length && !location.pathname.endsWith(id)) history.replaceState(null, "", `/agent/${id}`);
  }, [messages.length, id]);

  // Region IDs the agent actually retrieved (any tool output in the conversation) — the basis for "verified" citations.
  const seen = useMemo(() => {
    const s = new Set<string>();
    for (const m of messages) for (const p of m.parts) if (isToolUIPart(p) && (p as any).output) collectSeenIds((p as any).output, s);
    return s;
  }, [messages]);

  const submit = (text: string) => {
    if (!text.trim() || busy) return;
    sendMessage({ text: text.trim() });
    setInput("");
  };
  const onSubmit = (e: FormEvent) => { e.preventDefault(); submit(input); };

  const visibleChats = chats.filter((c) => !removed.has(c.id));
  const remove = async (c: ChatSummary) => {
    if (!confirm(`Delete "${c.title}"? This can't be undone.`)) return;
    setRemoved((r) => new Set(r).add(c.id));
    const res = await deleteChatAction(c.id).catch(() => ({ ok: false }));
    if (!res.ok) {
      setRemoved((r) => { const n = new Set(r); n.delete(c.id); return n; });
      alert("Couldn't delete that search. Try again.");
    } else if (c.id === id) {
      if (busy) stop();
      location.assign("/agent");
    }
  };

  return (
    <Shell
      mode="agent"
      account={account}
      sideLabel="Searches"
      side={
        <>
          <a className="btn side-new" href="/agent">
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
            New search
          </a>
          <span className="side-title">Searches</span>
          <div className="side-list">
            {visibleChats.length === 0 && <span className="muted" style={{ padding: "0 10px", fontSize: 13 }}>No searches yet.</span>}
            {visibleChats.map((c) => (
              <div key={c.id} className="side-item">
                <Link href={`/agent/${c.id}`} aria-current={c.id === id ? "page" : undefined}>{c.title}</Link>
                <button type="button" className="side-del" aria-label={`Delete "${c.title}"`} title="Delete" onClick={() => remove(c)}>
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
                </button>
              </div>
            ))}
          </div>
        </>
      }
      topExtra={() => messages.length > 0 && (
        <a className="icon-btn boxed" href="/agent" aria-label="New search">
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h8M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>
        </a>
      )}
    >
      <main className="chat-main">
        <div className="transcript">
          <p className="print-note">{name}. {DISCLAIMER}</p>
          {messages.length === 0 && (
            <div className="empty">
              <h1>Agent Search</h1>
              <p>Ask anything. An agent searches the whole archive, then answers with citations you can check against the sources.</p>
              <div className="starters">
                {agent.examples.map((s) => <button key={s} type="button" onClick={() => submit(s)}>{s}</button>)}
              </div>
            </div>
          )}

          {messages.map((m, i) =>
            m.role === "user" ? (
              <div key={m.id} className="user-msg">{m.parts.map((p, j) => (p.type === "text" ? <span key={j}>{p.text}</span> : null))}</div>
            ) : (
              <AssistantMessage key={m.id} message={m} seen={seen} streaming={busy && i === messages.length - 1} />
            ),
          )}

          {status === "submitted" && <div className="thinking no-print"><span className="spinner" aria-hidden="true" /> Working…</div>}
          {(error || limitError) && (
            <div className="notice error" role="alert">
              {limitError ?? "Something went wrong."}{" "}
              {!limitError?.includes("limit") && <button type="button" className="linkbtn" onClick={() => regenerate()}>Retry</button>}
            </div>
          )}
          <div ref={bottom} />
        </div>

        <div className="dock">
        <form className="composer" onSubmit={onSubmit}>
          <label htmlFor="msg" className="sr-only">Message the agent</label>
          <textarea id="msg" rows={messages.length ? 1 : 3} value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(input); } }}
            placeholder={messages.length ? "Ask a follow-up…" : agent.placeholder ?? "Ask a question about the archive"} />
          {busy ? (
            <button type="button" className="send stop" aria-label="Stop" onClick={() => stop()}>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor" /></svg>
            </button>
          ) : (
            <button type="submit" className="send" aria-label="Send" disabled={!input.trim()}>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
            </button>
          )}
        </form>
        <p className="fineprint">{DISCLAIMER}</p>
        </div>
      </main>
    </Shell>
  );
}
