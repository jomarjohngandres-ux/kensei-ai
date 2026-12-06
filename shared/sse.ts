/**
 * Incremental Server-Sent-Events parser. Feed it decoded text chunks; it returns
 * complete `data:` payloads and buffers partial lines across network chunks.
 */
export class SSEParser {
  private buf = "";
  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    let idx: number;
    while ((idx = this.buf.indexOf("\n")) >= 0) {
      const line = this.buf.slice(0, idx).replace(/\r$/, "");
      this.buf = this.buf.slice(idx + 1);
      if (line.startsWith("data:")) out.push(line.slice(5).trimStart());
    }
    return out;
  }
  flush(): string[] {
    const rest = this.buf.trim();
    this.buf = "";
    return rest.startsWith("data:") ? [rest.slice(5).trimStart()] : [];
  }
}

/** Extracts visible answer text from an OpenAI-compatible stream chunk (ignores reasoning). */
export function deltaText(payload: string): string | null {
  if (payload === "[DONE]") return null;
  try {
    const j = JSON.parse(payload);
    const c = j?.choices?.[0]?.delta?.content;
    return typeof c === "string" ? c : "";
  } catch {
    return "";
  }
}
