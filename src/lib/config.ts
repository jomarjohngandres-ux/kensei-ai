// Public values only. The Supabase publishable (anon) key is designed to be public; RLS protects data.
export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL ?? "https://nnmsgelytgvvcjvnzznj.supabase.co";
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "sb_publishable_nSq8meQ39xFdnXKcCwLmrA_5VhfOiFX";
// Set VITE_API_BASE at build time (GitHub repo variable KENSEI_API_BASE), e.g. https://kensei-ai-api.<subdomain>.workers.dev
export const API_BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");
export const APP_VERSION: string = __APP_VERSION__;
