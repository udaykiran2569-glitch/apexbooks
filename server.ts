import { handleApi } from "./api";
import { join } from "node:path";
import { existsSync } from "node:fs";

const PORT = Number(process.env.APEX_PORT || 3000);

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/healthz") {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (url.pathname.startsWith("/api/")) {
      const res = await handleApi(req, url);
      if (res) return res;
      return new Response(JSON.stringify({ error: "Not found" }), { status: 404, headers: { "Content-Type": "application/json" } });
    }
    // static
    let filePath = url.pathname === "/" ? "/index.html" : url.pathname;
    const full = join(process.cwd(), "public", filePath.replace(/^\//, ""));
    if (existsSync(full)) {
      return new Response(Bun.file(full));
    }
    // SPA fallback
    const index = join(process.cwd(), "public", "index.html");
    if (existsSync(index)) return new Response(Bun.file(index));
    return new Response("Not found", { status: 404 });
  },
});

console.log(`ApexBooks running at http://127.0.0.1:${PORT}`);