export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}
export function corsHeaders(req: Request, allowed: string): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const list = allowed.split(",").map((s) => s.trim()).filter(Boolean);
  const ok = list.includes(origin) || (origin.startsWith("http://localhost:") && list.includes("http://localhost"));
  return ok ? {
    "access-control-allow-origin": origin, vary: "origin",
    "access-control-allow-headers": "authorization, content-type, x-kensei-signature",
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-max-age": "86400",
  } : { vary: "origin" };
}
