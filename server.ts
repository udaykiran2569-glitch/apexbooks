import { handleApi } from "./api";
import { join, resolve, sep } from "node:path";
import { existsSync } from "node:fs";
import { addSecurityHeaders } from "./security";

const PORT = Number(process.env.APEX_PORT || 3000);
const PUBLIC_DIR = resolve(process.cwd(), "public");
const MAX_BODY = 25 * 1024 * 1024;

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") {
      return addSecurityHeaders(new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }), req);
    }
    if (url.pathname.startsWith("/api/")) {
      const len = Number(req.headers.get("content-length") || 0);
      if (len > MAX_BODY) {
        return addSecurityHeaders(new Response(JSON.stringify({ error: "Request is too large" }), { status: 413, headers: { "Content-Type": "application/json" } }), req);
      }
      const res = await handleApi(req, url);
      if (res) return addSecurityHeaders(res, req);
      return addSecurityHeaders(new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } }), req);
    }
    // static: only files inside public
    let rel = "/index.html";
    if (url.pathname !== "/") {
      try {
        rel = decodeURIComponent(url.pathname);
      } catch {
        return new Response("Bad request", { status: 400 });
      }
    }
    const full = resolve(PUBLIC_DIR, "." + rel);
    const inside = full === PUBLIC_DIR || full.startsWith(PUBLIC_DIR + sep);
    const blocked = rel.split(/[\\/]/).some((p) => p.startsWith("."));
    if (!inside || blocked) return new Response("Not found", { status: 404 });
    if (rel !== "/index.html" && existsSync(full)) {
      return addSecurityHeaders(new Response(Bun.file(full)), req);
    }
    // SPA fallback
    const index = join(PUBLIC_DIR, "index.html");
    if (existsSync(index)) {
      return addSecurityHeaders(new Response(Bun.file(index), { headers: { "Content-Type": "text/html; charset=utf-8" } }), req, true);
    }
    return new Response("Not found", { status: 404 });
  },
});

console.log(`ApexBooks running at http://127.0.0.1:${PORT}`);
