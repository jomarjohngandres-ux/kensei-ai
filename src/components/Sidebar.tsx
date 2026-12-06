import { useState } from "react";
import { supabase } from "../lib/supabase";
import { deleteConversation, type ConvIndex } from "../lib/history";
import { APP_VERSION } from "../lib/config";
import type { Role } from "../../shared/types";
import { Icon, Logo } from "./Icons";

export type View = "home" | "models" | "image" | "voice" | "library" | "settings" | "dashboard";
const NAV: [View, string, string][] = [
  ["home", "Home", "home"], ["models", "Explore Models", "search"], ["image", "Image Studio", "image"], ["voice", "Voice Assistant", "mic"],
  ["library", "Library", "folder"], ["settings", "Settings", "settings"], ["dashboard", "Dashboard", "chart"],
];
const roleLabel = (r: Role) => (r === "MASTER_ADMIN" ? "Master Admin" : r === "ADMIN" ? "Admin" : "Member");

interface Props { view: View; go: (v: View) => void; list: ConvIndex[]; activeId: string | null; openChat: (id: string) => void; newChat: () => void; refreshList: () => void; onCleared: () => void; name: string; email: string; role: Role; close: () => void }
export default function Sidebar(p: Props) {
  const [menu, setMenu] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const clearAll = async () => { for (const c of p.list) await deleteConversation(c.id); setConfirmClear(false); p.refreshList(); p.onCleared(); };
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <div className="side-head">
        <button className="brand" onClick={() => p.go("home")}><Logo size={34} /><span><b>KENSEI AI</b><small>Your Ultimate AI Assistant</small></span></button>
        <button className="icon-btn only-mobile" aria-label="Close menu" onClick={p.close}><Icon name="x" /></button>
      </div>
      <nav className="nav">
        {NAV.map(([v, label, icon]) => (
          <button key={v} className={`nav-item ${p.view === v ? "on" : ""}`} aria-current={p.view === v ? "page" : undefined} onClick={() => p.go(v)}><Icon name={icon} /> {label}</button>
        ))}
      </nav>
      <div className="recents">
        <div className="recents-head"><span>Recent Chats</span>{p.list.length > 0 && (confirmClear
          ? <span className="row tight"><button className="link danger" onClick={clearAll}>Confirm</button><button className="link" onClick={() => setConfirmClear(false)}>Cancel</button></span>
          : <button className="link" onClick={() => setConfirmClear(true)}>Clear All</button>)}</div>
        <button className="nav-item" onClick={p.newChat}><Icon name="plus" /> New Chat</button>
        <div className="recent-list">
          {p.list.slice(0, 30).map((c) => (
            <button key={c.id} className={`nav-item recent ${c.id === p.activeId && p.view === "home" ? "on" : ""}`} title={c.title} onClick={() => p.openChat(c.id)}><Icon name="clock" size={16} /><span className="ellipsis">{c.title}</span></button>
          ))}
        </div>
      </div>
      <div className="profile">
        <button className="profile-btn" onClick={() => setMenu((v) => !v)} aria-expanded={menu}>
          <span className="avatar">{p.name[0]?.toUpperCase()}</span>
          <span className="who"><b className="ellipsis">{p.name} {p.role === "MASTER_ADMIN" && <Icon name="crown" size={14} />}</b><small>{roleLabel(p.role)}</small></span>
          <Icon name="chev" size={16} />
        </button>
        {menu && (
          <div className="menu up" role="menu">
            <div className="menu-note ellipsis">{p.email}</div>
            <button role="menuitem" onClick={() => { setMenu(false); p.go("settings"); }}><Icon name="settings" size={16} /> Settings</button>
            <button role="menuitem" onClick={() => supabase.auth.signOut()}><Icon name="logout" size={16} /> Sign out</button>
            <div className="menu-note">Version {APP_VERSION}</div>
          </div>
        )}
      </div>
    </aside>
  );
}
