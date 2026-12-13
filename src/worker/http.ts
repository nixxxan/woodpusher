// Small HTTP helpers for the API worker.

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function fail(status: number, message: string): never {
  throw new HttpError(status, message);
}

/** Parse a JSON body (max 64 KB). */
export async function body<T = Record<string, unknown>>(req: Request, max = 65536): Promise<T> {
  const type = req.headers.get("Content-Type") ?? "";
  if (!type.includes("application/json")) fail(415, "Send JSON.");
  const text = await req.text();
  if (text.length > max) fail(413, "Request too large.");
  try {
    return JSON.parse(text) as T;
  } catch {
    fail(400, "Invalid JSON.");
  }
}

export function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get("Cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function setCookie(name: string, value: string, maxAgeSec: number, secure: boolean): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure ? "; Secure" : ""}`;
}

export function str(v: unknown, field: string, max = 200): string {
  if (typeof v !== "string") fail(400, `${field} is required.`);
  if (v.length > max) fail(400, `${field} is too long.`);
  return v;
}

export function randomId(bytes = 9): string {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return b64url(a);
}

export function b64url(a: Uint8Array): string {
  let s = "";
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64(a: ArrayBuffer | Uint8Array): string {
  const u = a instanceof Uint8Array ? a : new Uint8Array(a);
  let s = "";
  for (const b of u) s += String.fromCharCode(b);
  return btoa(s);
}

export function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
