import { useEffect, useState } from "react";
import { deleteConversation, deleteImage, listImages, type ConvIndex, type SavedImage } from "../lib/history";
import { Icon } from "./Icons";

export default function Library({ list, openChat, refreshList }: { list: ConvIndex[]; openChat: (id: string) => void; refreshList: () => void }) {
  const [tab, setTab] = useState<"chats" | "images">("chats");
  const [q, setQ] = useState("");
  const [images, setImages] = useState<SavedImage[]>([]);
  useEffect(() => { listImages().then(setImages); }, []);
  const chats = list.filter((c) => c.title.toLowerCase().includes(q.toLowerCase()));
  const imgs = images.filter((i) => i.prompt.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="page">
      <div className="page-head"><h2>Library</h2><p className="muted">Your saved chats and images, stored on this device.</p></div>
      <div className="row between wrap">
        <div className="seg" role="tablist">{(["chats", "images"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t === "chats" ? `Chats (${list.length})` : `Images (${images.length})`}</button>)}</div>
        <div className="search-box grow"><Icon name="search" size={16} /><input placeholder="Search library" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search library" /></div>
      </div>
      {tab === "chats" ? (chats.length === 0 ? <div className="card empty-card">{q ? "No chats match your search." : "No chats yet. Start one from Home."}</div> : (
        <div className="list-card">{chats.map((c) => (
          <div key={c.id} className="list-row">
            <button className="list-main" onClick={() => openChat(c.id)}><Icon name="chat" size={16} /><span className="ellipsis">{c.title}</span><span className="muted small">{new Date(c.updatedAt).toLocaleDateString()}</span></button>
            <button className="icon-btn sm" aria-label={`Delete ${c.title}`} onClick={async () => { await deleteConversation(c.id); refreshList(); }}><Icon name="trash" size={15} /></button>
          </div>
        ))}</div>
      )) : (imgs.length === 0 ? <div className="card empty-card">{q ? "No images match your search." : "No images yet. Create one in Image Studio."}</div> : (
        <div className="gallery">{imgs.map((g) => <figure key={g.id} className="g-item"><a href={g.url} target="_blank" rel="noreferrer"><img src={g.url} alt={g.prompt} loading="lazy" /></a><figcaption><span className="ellipsis">{g.prompt}</span><button className="icon-btn sm" aria-label="Delete image" onClick={async () => { await deleteImage(g.id); setImages(await listImages()); }}><Icon name="trash" size={15} /></button></figcaption></figure>)}</div>
      ))}
    </div>
  );
}
