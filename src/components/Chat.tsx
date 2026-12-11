import { memo, useCallback, useEffect, useRef, useState } from "react";
import { streamChat, runCommand } from "../lib/api";
import { loadConversation, saveConversation, type Attachment, type Conversation, type UIMessage } from "../lib/history";
import type { Prefs } from "../lib/prefs";
import { Markdown } from "./Markdown";
import { Icon, Logo } from "./Icons";
import type { View } from "./Sidebar";

const uid = () => crypto.randomUUID();
const newConv = (): Conversation => ({ id: uid(), title: "New chat", updatedAt: Date.now(), messages: [] });
const MAX_TEXT = 200_000, MAX_IMAGE = 4_000_000;
const TEXT_RE = /^(text\/|application\/(json|xml|javascript|x-sh|x-yaml|sql))|\.(md|txt|csv|json|js|jsx|ts|tsx|py|java|c|cpp|h|cs|go|rs|rb|php|html|css|sql|yaml|yml|sh|toml|xml)$/i;

/** What the model receives for a message: text plus inlined text files; images are named (backend has no vision input yet). */
export function toModelContent(m: UIMessage): string {
  if (!m.attachments?.length) return m.content;
  const parts = m.attachments.map((a) => a.kind === "text" ? `\n\n[Attached file: ${a.name}]\n\`\`\`\n${a.dataUrl ?? ""}\n\`\`\`` : `\n\n[User attached an image: ${a.name}. Image contents are not available to the model.]`);
  return m.content + parts.join("");
}

function CopyBtn({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(text); } catch { const t = document.createElement("textarea"); t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); } setDone(true); setTimeout(() => setDone(false), 1500); };
  return <button className="icon-btn sm" onClick={copy} aria-label={done ? "Copied" : "Copy message"} title={done ? "Copied" : "Copy"}><Icon name={done ? "check" : "copy"} size={16} /></button>;
}

const Message = memo(function Message({ m, streaming, isLast, onRegenerate }: { m: UIMessage; streaming: boolean; isLast: boolean; onRegenerate: () => void }) {
  return (
    <div className={`msg ${m.role}${m.error ? " error" : ""}`}>
      {m.role === "assistant" && <span className="msg-avatar"><Logo size={16} /></span>}
      <div className="msg-body">
        {!!m.attachments?.length && <div className="atts">{m.attachments.map((a, i) => a.kind === "image" && a.dataUrl ? <img key={i} src={a.dataUrl} alt={a.name} /> : <span key={i} className="chip"><Icon name="clip" size={14} />{a.name}</span>)}</div>}
        {m.role === "assistant" ? (m.content ? (streaming ? <div className="md stream">{m.content}</div> : <Markdown text={m.content} />) : <div className="typing" aria-label="KENSEI is thinking"><i /><i /><i /></div>) : m.content && <div className="md">{m.content}</div>}
        {m.role === "assistant" && !streaming && m.content && (
          <div className="msg-actions"><CopyBtn text={m.content} />{isLast && <button className="icon-btn sm" onClick={onRegenerate} aria-label="Regenerate response" title="Regenerate"><Icon name="refresh" size={16} /></button>}{m.meta && <span className="meta">{m.meta}</span>}</div>
        )}
      </div>
    </div>
  );
});

const QUICK: [string, string, string][] = [["Ask Anything", "chat", "ask"], ["Create Images", "image", "image"], ["Write Code", "code", "code"], ["Study Assistant", "book", "study"], ["Voice Assistant", "mic", "voice"]];

interface Props { convId: string | null; initialDraft?: string; name: string; prefs: Prefs; setPrefs: (p: Prefs) => void; onSaved: (id: string) => void; go: (v: View) => void; newChat: (text?: string) => void }
export default function Chat({ convId, initialDraft, name, prefs, setPrefs, onSaved, go }: Props) {
  const [conv, setConv] = useState<Conversation>(newConv);
  const [input, setInput] = useState(initialDraft ?? "");
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [attErr, setAttErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bufRef = useRef("");
  const rafRef = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLInputElement>(null);
  const recRef = useRef<any>(null);
  const convRef = useRef(conv);
  convRef.current = conv;

  useEffect(() => { if (convId) loadConversation(convId).then((c) => c && setConv(c)); }, [convId]);
  useEffect(() => { if (initialDraft !== undefined) taRef.current?.focus(); }, []);
  useEffect(() => () => { abortRef.current?.abort(); recRef.current?.abort?.(); }, []);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [conv.messages.length, busy]);
  useEffect(() => { const t = taRef.current; if (t) { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 200) + "px"; } }, [input]);

  const update = useCallback((fn: (c: Conversation) => Conversation, persist = true) => {
    setConv((c) => { const n = { ...fn(c), updatedAt: Date.now() }; if (persist) saveConversation(n); return n; });
  }, []);
  const patchLast = (patch: Partial<UIMessage>) => update((c) => ({ ...c, messages: c.messages.map((m, i) => (i === c.messages.length - 1 ? { ...m, ...patch } : m)) }), false);
  const finish = async () => { setBusy(false); await new Promise((r) => setTimeout(r, 0)); /* let the last patch render so convRef is current */ await saveConversation(convRef.current, true); onSaved(convRef.current.id); };

  const send = async (textArg?: string, history?: UIMessage[], attArg?: Attachment[]) => {
    const text = (textArg ?? input).trim();
    const files = attArg ?? atts;
    if ((!text && !files.length) || busy) return; // duplicate-send guard
    setInput(""); setAtts([]); setAttErr("");
    const base = history ?? conv.messages;
    const user: UIMessage = { id: uid(), role: "user", content: text, ...(files.length ? { attachments: files } : {}) };
    const asst: UIMessage = { id: uid(), role: "assistant", content: "" };
    update((c) => ({ ...c, title: c.messages.length ? c.title : (text || files[0]?.name || "New chat").slice(0, 48), messages: [...base, user, asst] }));
    setBusy(true);

    if (/^\/kensei\b/i.test(text)) {
      const r = await runCommand(text);
      if (r.setMode) setPrefs({ ...prefs, mode: r.setMode });
      patchLast({ content: r.text, error: !r.ok, meta: "command" });
      return finish();
    }

    const ac = new AbortController();
    abortRef.current = ac;
    bufRef.current = "";
    let meta = "";
    const flush = () => { rafRef.current = 0; patchLast({ content: bufRef.current }); };
    await streamChat({
      messages: [...base, user].map((m) => ({ role: m.role, content: toModelContent(m) })),
      mode: prefs.mode, pinned: prefs.pinned, allowFallback: prefs.allowFallback, signal: ac.signal,
      onEvent: (e) => {
        if (e.type === "delta") { bufRef.current += e.text; if (!rafRef.current) rafRef.current = requestAnimationFrame(flush); }
        else if (e.type === "meta") { meta = `${e.provider}:${e.model}${e.key_source === "user" ? " · your key" : ""}${e.dropped_messages ? ` · ${e.dropped_messages} older msgs trimmed` : ""}`; if (e.recommendation) meta += ` · ${e.recommendation}`; patchLast({ meta }); }
        else if (e.type === "fallback") { meta = `${e.from.provider}:${e.from.model} failed (${e.error}) → trying ${e.to.provider}:${e.to.model}`; patchLast({ meta }); }
        else if (e.type === "done") { meta += ` · first token ${e.ttft_ms} ms · ${(e.latency_ms / 1000).toFixed(1)} s`; patchLast({ meta }); }
        else if (e.type === "error") { patchLast({ content: bufRef.current ? `${bufRef.current}\n\n_${e.error}_` : e.error, error: true, meta }); }
      },
    });
    cancelAnimationFrame(rafRef.current); rafRef.current = 0;
    if (ac.signal.aborted) patchLast({ content: bufRef.current || "Stopped.", meta: meta ? `${meta} · stopped` : "stopped" });
    else if (bufRef.current) patchLast({ content: bufRef.current });
    abortRef.current = null;
    await finish();
  };

  const stop = () => abortRef.current?.abort();
  const regenerate = () => {
    const msgs = conv.messages;
    const lastUser = [...msgs].reverse().find((m) => m.role === "user");
    if (!lastUser || busy) return;
    send(lastUser.content, msgs.slice(0, msgs.lastIndexOf(lastUser)), lastUser.attachments ?? []);
  };

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    setAttErr("");
    const out: Attachment[] = [];
    for (const f of Array.from(list).slice(0, 5)) {
      if (f.type.startsWith("image/")) {
        if (f.size > MAX_IMAGE) { setAttErr(`${f.name} is larger than 4 MB.`); continue; }
        out.push({ name: f.name, kind: "image", size: f.size, dataUrl: await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); }) });
      } else if (TEXT_RE.test(f.type) || TEXT_RE.test(f.name)) {
        if (f.size > MAX_TEXT) { setAttErr(`${f.name} is larger than 200 KB.`); continue; }
        out.push({ name: f.name, kind: "text", size: f.size, dataUrl: await f.text() });
      } else setAttErr(`${f.name}: unsupported type. Attach images or text/code files.`);
    }
    setAtts((a) => [...a, ...out].slice(0, 5));
    if (fileRef.current) fileRef.current.value = ""; if (imgRef.current) imgRef.current.value = "";
  };

  const voice = () => {
    if (listening) { recRef.current?.stop(); return; }
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { setAttErr("Voice input isn't supported in this browser. Try Chrome, Edge or Safari."); return; }
    const r = new SR(); recRef.current = r; r.lang = navigator.language || "en-US"; r.interimResults = false;
    r.onresult = (e: any) => setInput((v) => (v ? v + " " : "") + e.results[0][0].transcript);
    r.onend = () => setListening(false); r.onerror = (e: any) => { setListening(false); if (e.error === "not-allowed") setAttErr("Microphone permission was denied."); };
    setListening(true); r.start();
  };

  const quick = (k: string) => {
    if (k === "image") return go("image");
    if (k === "voice") return go("voice");
    setInput(k === "code" ? "Help me write code: " : k === "study" ? "Explain this step by step, like a tutor: " : "");
    taRef.current?.focus();
  };

  const last = conv.messages[conv.messages.length - 1];
  const empty = conv.messages.length === 0;
  return (
    <section className="thread">
      <div className="messages" aria-live="polite">
        {empty ? (
          <div className="welcome">
            <Logo size={72} />
            <h1>KENSEI AI</h1>
            <p className="tag">Your Ultimate AI Assistant</p>
            <h2>Hello, {name}</h2>
            <p className="muted">Ask anything, create, learn, and more with KENSEI AI.</p>
            <div className="quick-grid">
              {QUICK.map(([label, icon, k]) => <button key={k} className="quick-card" onClick={() => quick(k)}><Icon name={icon} size={20} /><span>{label}</span></button>)}
            </div>
          </div>
        ) : (
          <div className="msg-col">
            {conv.messages.map((m) => <Message key={m.id} m={m} streaming={busy && m === last} isLast={m === last} onRegenerate={regenerate} />)}
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
        {(atts.length > 0 || attErr) && (
          <div className="att-row">
            {atts.map((a, i) => <span key={i} className="chip">{a.kind === "image" && a.dataUrl ? <img src={a.dataUrl} alt="" /> : <Icon name="clip" size={14} />}<span className="ellipsis">{a.name}</span><button type="button" aria-label={`Remove ${a.name}`} onClick={() => setAtts((x) => x.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button></span>)}
            {attErr && <span className="err small" role="alert">{attErr}</span>}
          </div>
        )}
        <div className="composer-box">
          <input ref={fileRef} type="file" hidden multiple onChange={(e) => addFiles(e.target.files)} />
          <input ref={imgRef} type="file" hidden multiple accept="image/*" onChange={(e) => addFiles(e.target.files)} />
          <button type="button" className="icon-btn" aria-label="Attach file" title="Attach file" onClick={() => fileRef.current?.click()}><Icon name="clip" /></button>
          <button type="button" className="icon-btn" aria-label="Attach image" title="Attach image" onClick={() => imgRef.current?.click()}><Icon name="image" /></button>
          <button type="button" className={`icon-btn ${listening ? "rec" : ""}`} aria-pressed={listening} aria-label={listening ? "Stop voice input" : "Voice input"} title="Voice input" onClick={voice}><Icon name="mic" /></button>
          <span className="sep" />
          <textarea ref={taRef} rows={1} value={input} placeholder={listening ? "Listening…" : "Type your message here..."} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} aria-label="Message" />
          {busy ? <button type="button" className="send stop" onClick={stop} aria-label="Stop generating"><Icon name="stop" /></button>
            : <button className="send" disabled={!input.trim() && !atts.length} aria-label="Send message"><Icon name="send" /></button>}
        </div>
      </form>
    </section>
  );
}
