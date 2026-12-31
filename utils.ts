import { randomBytes } from "node:crypto";
import { db } from "./db";

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

export function badRequest(message: string, status = 400) {
  return json({ error: message }, status);
}

export function unauthorized() {
  return json({ error: "Unauthorized" }, 401);
}

export function notFound() {
  return json({ error: "Not found" }, 404);
}

export function parseCookies(request: Request) {
  const cookie = request.headers.get("cookie") || "";
  const out: Record<string, string> = {};
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k) out[k] = decodeURIComponent(v.join("="));
  }
  return out;
}

export function getSessionUser(request: Request) {
  const cookies = parseCookies(request);
  const sid = cookies.session;
  if (!sid) return null;
  const row = db
    .query("SELECT s.userId, u.id, u.email, u.name FROM sessions s JOIN users u ON u.id=s.userId WHERE s.id=? AND s.expiresAt > datetime('now')")
    .get(sid) as any;
  if (!row) return null;
  return { id: row.userId || row.id, email: row.email, name: row.name };
}

export function createSession(userId: number) {
  const id = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14).toISOString().replace("T", " ").slice(0, 19);
  try { db.query("DELETE FROM sessions WHERE expiresAt <= datetime('now')").run(); } catch {}
  db.query("INSERT INTO sessions (id, userId, expiresAt) VALUES (?,?,?)").run(id, userId, expires);
  return id;
}

export function sessionCookie(id: string, secure = false) {
  return `session=${encodeURIComponent(id)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=1209600${secure ? "; Secure" : ""}`;
}

export function clearSessionCookie(secure = false) {
  return `session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`;
}

export function uid(request: Request) {
  const u = getSessionUser(request);
  return u ? u.id : null;
}

export function toIsoDate(d: string) {
  // Accept DD-MM-YYYY or YYYY-MM-DD or ISO
  if (!d) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const m = d.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const dt = new Date(d);
  if (!isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return null;
}

export function formatInr(n: number) {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n);
}
