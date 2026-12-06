import { useEffect, useRef, useState } from "react";
import { streamChat } from "../lib/api";
import type { Prefs } from "../lib/prefs";
import type { ChatMessage } from "../../shared/types";
import { Markdown } from "./Markdown";
import { Icon } from "./Icons";

type Phase = "idle" | "listening" | "thinking" | "speaking";
const plain = (md: string) => md.replace(/```[\s\S]*?```/g, " code block ").replace(/[*_#>`|]/g, "").replace(/\[(.*?)\]\(.*?\)/g, "$1");

export default function VoiceAssistant({ prefs }: { prefs: Prefs }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [turns, setTurns] = useState<ChatMessage[]>([]);
  const [err, setErr] = useState("");
  const [speak, setSpeak] = useState(true);
  const recRef = useRef<any>(null);
  const acRef = useRef<AbortController | null>(null);
  const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  useEffect(() => () => { recRef.current?.abort?.(); acRef.current?.abort(); speechSynthesis?.cancel(); }, []);

  const ask = async (text: string) => {
    const history: ChatMessage[] = [...turns, { role: "user", content: text }];
    setTurns([...history, { role: "assistant", content: "" }]);
    setPhase("thinking");
    const ac = new AbortController(); acRef.current = ac;
    let out = "", failed = "";
    await streamChat({ messages: history, mode: prefs.mode, pinned: prefs.pinned, allowFallback: prefs.allowFallback, signal: ac.signal,
      onEvent: (e) => {
        if (e.type === "delta") { out += e.text; setTurns([...history, { role: "assistant", content: out }]); }
        else if (e.type === "error") failed = e.error;
      } });
    if (failed && !out) { setErr(failed); setTurns(history); setPhase("idle"); return; }
    if (speak && out && "speechSynthesis" in window) {
      const u = new SpeechSynthesisUtterance(plain(out)); u.lang = navigator.language || "en-US";
      u.onend = u.onerror = () => setPhase("idle");
      setPhase("speaking"); speechSynthesis.cancel(); speechSynthesis.speak(u);
    } else setPhase("idle");
  };

  const toggle = () => {
    setErr("");
    if (phase === "speaking") { speechSynthesis.cancel(); setPhase("idle"); return; }
    if (phase === "thinking") { acRef.current?.abort(); setPhase("idle"); return; }
    if (phase === "listening") { recRef.current?.stop(); return; }
    if (!SR) { setErr("Speech recognition isn't supported in this browser. Try Chrome, Edge or Safari."); return; }
    const r = new SR(); recRef.current = r; r.lang = navigator.language || "en-US"; r.interimResults = false;
    let heard = "";
    r.onresult = (e: any) => { heard = e.results[0][0].transcript; };
    r.onerror = (e: any) => { setErr(e.error === "not-allowed" ? "Microphone permission was denied." : e.error === "no-speech" ? "I didn't hear anything. Try again." : `Voice error: ${e.error}`); };
    r.onend = () => { if (heard.trim()) ask(heard.trim()); else setPhase((p) => (p === "listening" ? "idle" : p)); };
    setPhase("listening"); r.start();
  };

  const label = { idle: "Tap to speak", listening: "Listening… tap to finish", thinking: "Thinking… tap to cancel", speaking: "Speaking… tap to stop" }[phase];
  return (
    <div className="page voice-page">
      <div className="page-head"><h2>Voice Assistant</h2><p className="muted">Talk to KENSEI and hear the answer read aloud.</p></div>
      <div className="voice-center">
        <button className={`voice-orb ${phase}`} onClick={toggle} aria-label={label}><Icon name={phase === "speaking" ? "speaker" : phase === "thinking" ? "stop" : "mic"} size={36} /></button>
        <p className="muted">{label}</p>
        <label className="check center"><input type="checkbox" checked={speak} onChange={(e) => setSpeak(e.target.checked)} /> Read answers aloud</label>
        {err && <p className="err small" role="alert">{err}</p>}
      </div>
      {turns.length > 0 && (
        <div className="card stack">
          {turns.map((t, i) => <div key={i} className={`vturn ${t.role}`}><span className="muted small">{t.role === "user" ? "You" : "KENSEI"}</span>{t.role === "assistant" ? (t.content ? <Markdown text={t.content} /> : <div className="typing"><i /><i /><i /></div>) : <p>{t.content}</p>}</div>)}
          <button className="btn-ghost self-start" onClick={() => { speechSynthesis?.cancel(); setTurns([]); setPhase("idle"); }}>Clear conversation</button>
        </div>
      )}
    </div>
  );
}
