// Security helpers: headers, rate limit, login lockout, upload checks.

export function isHttps(req: Request) {
  return req.headers.get("x-forwarded-proto") === "https" || new URL(req.url).protocol === "https:";
}

export function clientIp(req: Request) {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  const real = req.headers.get("x-real-ip") || req.headers.get("cf-connecting-ip");
  if (real) return real.trim();
  return "local";
}

// ---------- In-memory rate limiter ----------
type Bucket = { count: number; reset: number };
const buckets = new Map<string, Bucket>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (buckets.size > 20000) {
    for (const [k, b] of buckets) if (b.reset <= now) buckets.delete(k);
  }
  const b = buckets.get(key);
  if (!b || b.reset <= now) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  if (b.count >= limit) return false;
  b.count++;
  return true;
}

// ---------- Login lockout per email ----------
const fails = new Map<string, { count: number; until: number }>();
export const MAX_FAILS = 5;
export const LOCK_MS = 15 * 60 * 1000;

export function loginLockedMs(email: string): number {
  const f = fails.get(email);
  if (!f) return 0;
  if (f.count < MAX_FAILS) return 0;
  const left = f.until - Date.now();
  if (left <= 0) {
    fails.delete(email);
    return 0;
  }
  return left;
}

export function recordLoginFail(email: string) {
  const now = Date.now();
  const f = fails.get(email);
  if (!f || f.until <= now && f.count >= MAX_FAILS) {
    fails.set(email, { count: 1, until: now + LOCK_MS });
  } else {
    f.count++;
    if (f.count >= MAX_FAILS) f.until = now + LOCK_MS;
  }
  if (fails.size > 20000) fails.clear();
}

export function clearLoginFails(email: string) {
  fails.delete(email);
}

// ---------- Upload checks ----------
const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const DOC_EXT = new Set([...IMAGE_EXT, "pdf", "csv", "txt", "xlsx", "xls"]);

export function safeExt(name: string, fallback: string, kind: "image" | "doc"): string | null {
  const m = /\.([A-Za-z0-9]{1,5})$/.exec(name || "");
  const ext = (m ? m[1] : fallback).toLowerCase();
  const allowed = kind === "image" ? IMAGE_EXT : DOC_EXT;
  return allowed.has(ext) ? ext : null;
}

export function isSafeFilename(name: string) {
  return typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/.test(name) && !name.includes("..");
}

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif",
  pdf: "application/pdf", csv: "text/plain; charset=utf-8", txt: "text/plain; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xls: "application/vnd.ms-excel",
};

export function mimeForFile(name: string) {
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(name || "")?.[1]?.toLowerCase() || "";
  return MIME[ext] || "application/octet-stream";
}

export function isInlineSafe(name: string) {
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(name || "")?.[1]?.toLowerCase() || "";
  return ["png", "jpg", "jpeg", "webp", "gif", "pdf"].includes(ext);
}

// ---------- CSRF origin check ----------
export function originAllowed(req: Request): boolean {
  const m = req.method.toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "OPTIONS") return true;
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const o = new URL(origin);
    const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
    return !!host && o.host === host;
  } catch {
    return false;
  }
}

export function emailValid(email: string) {
  return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,20}$/.test(email);
}

// ---------- Response headers ----------
export const HTML_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob:",
  "connect-src 'self' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://tessdata.projectnaptha.com https://raw.githubusercontent.com blob: data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export function addSecurityHeaders(res: Response, req: Request, isHtml = false) {
  const h = res.headers;
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  if (isHtml) h.set("Content-Security-Policy", HTML_CSP);
  if (isHttps(req)) h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  return res;
}
