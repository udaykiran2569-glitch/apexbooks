// Test script for profile name change and password change.
// Run:  bun run scripts/test-profile.ts
// It starts its own server on a temp database, runs the checks, then stops the server.
// To test a server that is already running:  APEX_TEST_URL=http://127.0.0.1:3000 bun run scripts/test-profile.ts

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const useExisting = !!process.env.APEX_TEST_URL;
const PORT = Number(process.env.APEX_TEST_PORT || 3999);
const BASE = (process.env.APEX_TEST_URL || `http://127.0.0.1:${PORT}`).replace(/\/+$/, "");

let passed = 0;
let failed = 0;
function check(label: string, cond: boolean, detail?: any) {
  if (cond) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.log(`  FAIL  ${label}${detail !== undefined ? " -> " + JSON.stringify(detail) : ""}`);
  }
}

let server: ReturnType<typeof Bun.spawn> | null = null;
let dataDir = "";

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(BASE + "/healthz");
      if (r.ok) return;
    } catch {}
    await Bun.sleep(200);
  }
  throw new Error("Server did not start at " + BASE);
}

async function call(path: string, method = "GET", body?: any, cookie?: string) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  let data: any = null;
  try { data = await res.json(); } catch {}
  const setCookie = res.headers.get("set-cookie") || "";
  const sid = setCookie.match(/session=([^;]+)/)?.[0] || "";
  return { status: res.status, data, cookie: sid };
}

async function main() {
  if (!useExisting) {
    dataDir = mkdtempSync(join(tmpdir(), "apex-profile-test-"));
    const root = resolve(import.meta.dir, "..");
    server = Bun.spawn([process.execPath, "run", "server.ts"], {
      cwd: root,
      env: { ...process.env, APEX_PORT: String(PORT), APEX_DATA_DIR: dataDir },
      stdout: "ignore",
      stderr: "ignore",
    });
    await waitForServer();
  }
  console.log("Testing " + BASE);

  const stamp = Date.now();
  const email = `profile-test-${stamp}@example.com`;
  const oldPass = "OldPass1234";
  const newPass = "NewPass5678";
  const firstName = "First Name";
  const secondName = "Changed Name";

  // 1. Register a new test user
  const reg = await call("/api/auth/register", "POST", { email, password: oldPass, name: firstName });
  check("register new test user", reg.status === 200 && !!reg.cookie, reg);
  const cookieA = reg.cookie;

  // 2. Read profile
  const p0 = await call("/api/profile", "GET", undefined, cookieA);
  check("profile shows original name", p0.status === 200 && p0.data?.user?.name === firstName, p0);
  check("profile shows stats", p0.status === 200 && typeof p0.data?.stats?.accounts === "number", p0);

  // 3. Change name
  const put = await call("/api/profile", "PUT", { name: secondName }, cookieA);
  check("change name succeeds", put.status === 200 && put.data?.user?.name === secondName, put);
  const p1 = await call("/api/profile", "GET", undefined, cookieA);
  check("profile shows new name", p1.data?.user?.name === secondName, p1);

  // 4. Empty name is rejected
  const empty = await call("/api/profile", "PUT", { name: "   " }, cookieA);
  check("empty name is rejected (400)", empty.status === 400, empty);

  // 5. Second device logs in with old password
  const loginB = await call("/api/auth/login", "POST", { email, password: oldPass });
  check("login on second device with old password", loginB.status === 200 && !!loginB.cookie, loginB);
  const cookieB = loginB.cookie;
  const pB = await call("/api/profile", "GET", undefined, cookieB);
  check("second device sees the new name", pB.data?.user?.name === secondName, pB);

  // 6. Wrong current password is rejected
  const wrong = await call("/api/profile/password", "POST", { currentPassword: "WrongPass999", newPassword: newPass }, cookieA);
  check("wrong current password is rejected (400)", wrong.status === 400 && /wrong/i.test(wrong.data?.error || ""), wrong);

  // 7. Short new password is rejected
  const short = await call("/api/profile/password", "POST", { currentPassword: oldPass, newPassword: "short" }, cookieA);
  check("short new password is rejected (400)", short.status === 400, short);

  // 8. Change password with correct current password
  const change = await call("/api/profile/password", "POST", { currentPassword: oldPass, newPassword: newPass }, cookieA);
  check("change password succeeds", change.status === 200 && change.data?.ok === true, change);

  // 9. Current session still works
  const meA = await call("/api/me", "GET", undefined, cookieA);
  check("current session still logged in", meA.status === 200, meA);

  // 10. Other device session was ended
  const meB = await call("/api/me", "GET", undefined, cookieB);
  check("other device session is ended (401)", meB.status === 401, meB);

  // 11. Old password no longer works
  const oldLogin = await call("/api/auth/login", "POST", { email, password: oldPass });
  check("login with old password fails (401)", oldLogin.status === 401, oldLogin);

  // 12. New password works
  const newLogin = await call("/api/auth/login", "POST", { email, password: newPass });
  check("login with new password works", newLogin.status === 200 && !!newLogin.cookie, newLogin);

  // 13. New login still sees the changed name
  const pNew = await call("/api/profile", "GET", undefined, newLogin.cookie);
  check("new login sees the changed name", pNew.data?.user?.name === secondName, pNew);

  console.log(`\n${passed} passed, ${failed} failed`);
}

try {
  await main();
} catch (e: any) {
  failed++;
  console.log("ERROR: " + (e?.message || String(e)));
} finally {
  if (server) {
    server.kill();
    await server.exited.catch(() => {});
  }
  if (dataDir) {
    try { rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
}

process.exit(failed ? 1 : 0);
