import { memo, useCallback, useEffect, useRef, useState } from "react";
import { streamChat, runCommand } from "../lib/api";
import { deleteConversation, listConversations, loadConversation, saveConversation, type Conversation, type ConvIndex, type UIMessage } from "../lib/history";
import type { Prefs } from "../lib/prefs";
import { Markdown } from "./Markdown";

const uid = () => crypto.randomUUID();
const newConv = (): Conversation => ({ id: uid(), title: "New chat", updatedAt: Date.now(), messages: [] });

const Message = memo(function Message({ m, streaming }: { m: UIMessage; streaming: boolean }) {
  return (
    <div className={`msg ${m.role}${m.error ? " error" : ""}`}>
      {m.role === "assistant" ? (m.content ? (streaming ? <div className="md stream">{m.content}</div> : <Markdown text={m.content} />) : <div className="typing" aria-label="KENSEI is thinking"><i /><i /><i /></div>) : <div className="md">{m.content}</div>}
      {m.meta && <div className="meta">{m.meta}</div>}
    </div>
  );
});

export default function Chat({ prefs, setPrefs }: { prefs: Prefs; setPrefs: (p: Prefs) => void }) {
  const [conv, setConv] = useState<Conversation>(newConv);
  const [list, setList] = useState<ConvIndex[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [showList, setShowList] = useState(false);
  const [listening, setListening] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bufRef = useRef("");
  const rafRef = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const convRef = useRef(conv);
  convRef.current = conv;

  useEffect(() => { listConversations().then(setList); }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [conv.messages.length, busy]);

  const update = useCallback((fn: (c: Conversation) => Conversation, persist = true) => {
    setConv((c) => { const n = { ...fn(c), updatedAt: Date.now() }; if (persist) saveConversation(n); return n; });
  }, []);
  const patchLast = (patch: Partial<UIMessage>) => update((c) => ({ ...c, messages: c.messages.map((m, i) => (i === c.messages.length - 1 ? { ...m, ...patch } : m)) }), false);

  const send = async (textArg?: string, history?: UIMessage[]) => {
    const text = (textArg ?? input).trim();
    if (!text || busy) return; // duplicate-send guard
    setInput("");
    const base = history ?? conv.messages;
    const user: UIMessage = { id: uid(), role: "user", content: text };
    const asst: UIMessage = { id: uid(), role: "assistant", content: "" };
    update((c) => ({ ...c, title: c.messages.length ? c.title : text.slice(0, 48), messages: [...base, user, asst] }));
    setBusy(true);

    if (/^\/kensei\b/i.test(text)) {
      const r = await runCommand(text);
      if (r.setMode) setPrefs({ ...prefs, mode: r.setMode });
      patchLast({ content: r.text, error: !r.ok, meta: "command" });
      setBusy(false); saveConversation(convRef.current, true); listConversations().then(setList);
      return;
    }

    const ac = new AbortController();
    abortRef.current = ac;
    bufRef.current = "";
    let meta = "";
    const flush = () => { rafRef.current = 0; patchLast({ content: bufRef.current }); };
    await streamChat({
      messages: [...base, user].map(({ role, content }) => ({ role, content })),
      mode: prefs.mode, pinned: prefs.pinned, allowFallback: prefs.allowFallback, signal: ac.signal,
      onEvent: (e) => {
        if (e.type === "delta") { bufRef.current += e.text; if (!rafRef.current) rafRef.current = requestAnimationFrame(flush); }
        else if (e.type === "meta") { meta = `${e.provider}:${e.model}${e.key_source === "user" ? " · your key" : ""}${e.dropped_messages ? ` · ${e.dropped_messages} older msgs trimmed` : ""}`; if (e.recommendation) meta += ` · ${e.recommendation}`; patchLast({ meta }); }
        else if (e.type === "fallback") { meta = `${e.from.provider}:${e.from.model} failed (${e.error}) → trying ${e.to.provider}:${e.to.model}`; patchLast({ meta }); }
        else if (e.type === "done") { meta += ` · first token ${e.ttft_ms} ms · ${(e.latency_ms / 1000).toFixed(1)} s`; patchLast({ meta }); }
        else if (e.type === "error") { bufRef.current = bufRef.current || ""; patchLast({ content: bufRef.current ? `${bufRef.current}\n\n_${e.error}_` : e.error, error: true, meta }); }
      },
    });
    cancelAnimationFrame(rafRef.current); rafRef.current = 0;
    if (ac.signal.aborted) patchLast({ content: bufRef.current || "Stopped.", meta: meta ? `${meta} · stopped` : "stopped" });
    else if (bufRef.current) patchLast({ content: bufRef.current });
    abortRef.current = null;
    setBusy(false);
    await saveConversation(convRef.current, true);
    listConversations().then(setList);
  };

  const stop = () => abortRef.current?.abort();
  const regenerate = () => {
    const msgs = conv.messages;
    const lastUser = [...msgs].reverse().find((m) => m.role === "user");
    if (!lastUser || busy) return;
    send(lastUser.content, msgs.slice(0, msgs.lastIndexOf(lastUser)));
  };
  const open = async (id: string) => { const c = await loadConversation(id); if (c) { stop(); setConv(c); setShowList(false); } };
  const remove = async (id: string) => { await deleteConversation(id); setList(await listConversations()); if (id === conv.id) setConv(newConv()); };

  const voice = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { alert("Voice input isn't supported in this browser. Try Chrome or Edge."); return; }
    const r = new SR(); r.lang = navigator.language || "en-US"; r.interimResults = false;
    r.onresult = (e: any) => setInput((v) => (v ? v + " " : "") + e.results[0][0].transcript);
    r.onend = () => setListening(false); r.onerror = () => setListening(false);
    setListening(true); r.start();
  };

  const last = conv.messages[conv.messages.length - 1];
  return (
    <div className="chat">
      <aside className={`history ${showList ? "open" : ""}`}>
        <button className="primary" onClick={() => { stop(); setConv(newConv()); setShowList(false); }}>+ New chat</button>
        {list.map((c) => (
          <div key={c.id} className={`conv ${c.id === conv.id ? "on" : ""}`}>
            <button onClick={() => open(c.id)}>{c.title}</button>
            <button aria-label="Delete chat" onClick={() => remove(c.id)}>×</button>
          </div>
        ))}
      </aside>
      <section className="thread">
        <button className="history-toggle" onClick={() => setShowList((v) => !v)}>☰ Chats</button>
        <div className="messages" aria-live="polite">
          {conv.messages.length === 0 && <div className="empty"><div className="logo">剣</div><p>Ask anything, in English or Tagalog. Type <code>/kensei help</code> for commands.</p></div>}
          {conv.messages.map((m) => <Message key={m.id} m={m} streaming={busy && m === last} />)}
          <div ref={endRef} />
        </div>
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <textarea rows={1} value={input} placeholder={`Message KENSEI (${prefs.mode})…`} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <button type="button" className={`icon ${listening ? "rec" : ""}`} onClick={voice} aria-label="Voice input">Mic</button>
          {busy ? <button type="button" className="stop" onClick={stop}>Stop</button> : <button className="primary" disabled={!input.trim()}>Send</button>}
          {!busy && last?.role === "assistant" && <button type="button" className="ghost" onClick={regenerate}>Retry</button>}
        </form>
      </section>
    </div>
  );
}
