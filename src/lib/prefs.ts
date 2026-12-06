import type { Candidate, Mode } from "../../shared/types";
export interface Prefs { mode: Mode; pinned?: Candidate; allowFallback: boolean }
const KEY = "kensei:prefs";
export const loadPrefs = (): Prefs => { try { return { mode: "balanced", allowFallback: false, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return { mode: "balanced", allowFallback: false }; } };
export const savePrefs = (p: Prefs) => localStorage.setItem(KEY, JSON.stringify(p));
