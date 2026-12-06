import { useEffect, useState } from "react";
import { deleteImage, listImages, saveImage, type SavedImage } from "../lib/history";
import { Icon } from "./Icons";

const SIZES: [string, number, number][] = [["Square", 1024, 1024], ["Portrait", 768, 1152], ["Landscape", 1152, 768]];
/** Keyless image generation via Pollinations (the same free provider the backend uses for text). */
export const imageUrl = (prompt: string, w: number, h: number, seed: number) =>
  `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${w}&height=${h}&seed=${seed}&nologo=true`;

export default function ImageStudio() {
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState(0);
  const [cur, setCur] = useState<SavedImage | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [gallery, setGallery] = useState<SavedImage[]>([]);
  useEffect(() => { listImages().then(setGallery); }, []);

  const generate = (e?: React.FormEvent) => {
    e?.preventDefault();
    const p = prompt.trim(); if (!p || loading) return;
    const [, w, h] = SIZES[size];
    setErr(""); setLoading(true);
    setCur({ id: crypto.randomUUID(), prompt: p, url: imageUrl(p, w, h, Math.floor(Math.random() * 1e9)), createdAt: Date.now(), width: w, height: h });
  };
  const loaded = async () => { setLoading(false); if (cur) { await saveImage(cur); setGallery(await listImages()); } };
  const failed = () => { setLoading(false); setErr("Image generation failed. The free image service may be busy; try again."); setCur(null); };
  const download = async (img: SavedImage) => {
    try { const b = await (await fetch(img.url)).blob(); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `kensei-${img.id.slice(0, 8)}.jpg`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
    catch { window.open(img.url, "_blank", "noopener"); }
  };
  const remove = async (id: string) => { await deleteImage(id); setGallery(await listImages()); if (cur?.id === id) setCur(null); };

  return (
    <div className="page">
      <div className="page-head"><h2>Image Studio</h2><p className="muted">Describe an image and KENSEI will create it.</p></div>
      <form className="card stack" onSubmit={generate}>
        <textarea rows={3} placeholder="A calm mountain lake at dawn, minimalist, black and white" value={prompt} onChange={(e) => setPrompt(e.target.value)} aria-label="Image prompt"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) generate(); }} />
        <div className="row between wrap">
          <div className="seg" role="radiogroup" aria-label="Image size">{SIZES.map(([l], i) => <button type="button" key={l} role="radio" aria-checked={size === i} className={size === i ? "on" : ""} onClick={() => setSize(i)}>{l}</button>)}</div>
          <button className="btn-primary" disabled={!prompt.trim() || loading}>{loading ? "Creating…" : "Create image"}</button>
        </div>
        {err && <p className="err small" role="alert">{err}</p>}
      </form>
      {cur && (
        <div className="card result">
          <div className={`img-frame ${loading ? "loading-shimmer" : ""}`} style={{ aspectRatio: `${cur.width}/${cur.height}` }}>
            <img src={cur.url} alt={cur.prompt} onLoad={loaded} onError={failed} style={{ opacity: loading ? 0 : 1 }} />
          </div>
          {!loading && <div className="row between"><span className="muted small ellipsis">{cur.prompt}</span><span className="row tight"><button className="btn-ghost" onClick={() => download(cur)}><Icon name="download" size={16} /> Download</button><button className="btn-ghost" onClick={() => generate()}><Icon name="refresh" size={16} /> Again</button></span></div>}
        </div>
      )}
      {gallery.length > 0 && <>
        <h3 className="section-title">Your images</h3>
        <div className="gallery">{gallery.map((g) => (
          <figure key={g.id} className="g-item"><img src={g.url} alt={g.prompt} loading="lazy" /><figcaption><span className="ellipsis">{g.prompt}</span><span className="row tight"><button className="icon-btn sm" aria-label="Download" onClick={() => download(g)}><Icon name="download" size={15} /></button><button className="icon-btn sm" aria-label="Delete image" onClick={() => remove(g.id)}><Icon name="trash" size={15} /></button></span></figcaption></figure>
        ))}</div>
      </>}
    </div>
  );
}
