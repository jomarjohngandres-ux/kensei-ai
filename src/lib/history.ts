import { get, set, del } from "idb-keyval";
import type { ChatMessage } from "../../shared/types";

export interface UIMessage extends ChatMessage { id: string; meta?: string; error?: boolean }
export interface Conversation { id: string; title: string; updatedAt: number; messages: UIMessage[] }
export interface ConvIndex { id: string; title: string; updatedAt: number }

const INDEX = "kensei:index";
export const listConversations = async () => ((await get<ConvIndex[]>(INDEX)) ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
export const loadConversation = (id: string) => get<Conversation>(`kensei:c:${id}`);
let timer: number | undefined;
/** Debounced: streaming updates don't write IndexedDB on every token. */
export function saveConversation(c: Conversation, immediate = false) {
  const write = async () => {
    await set(`kensei:c:${c.id}`, c);
    const idx = (await get<ConvIndex[]>(INDEX)) ?? [];
    const i = idx.findIndex((x) => x.id === c.id);
    const entry = { id: c.id, title: c.title, updatedAt: c.updatedAt };
    if (i >= 0) idx[i] = entry; else idx.push(entry);
    await set(INDEX, idx);
  };
  clearTimeout(timer);
  if (immediate) return write();
  timer = window.setTimeout(write, 400);
}
export async function deleteConversation(id: string) {
  await del(`kensei:c:${id}`);
  await set(INDEX, ((await get<ConvIndex[]>(INDEX)) ?? []).filter((x) => x.id !== id));
}
