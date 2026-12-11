import type { Candidate } from "../../shared/types";
export interface Provider { id: string; name: string; available: boolean; key_source: "user" | "platform" | null; models: string[]; error?: string }
export const modelLabel = (p?: Candidate) => (p ? p.model : "Auto");
