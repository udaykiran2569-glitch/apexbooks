import { db } from "./db";
import { randomBytes } from "node:crypto";
import { unlinkSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  json, badRequest, unauthorized, notFound, uid, toIsoDate, getSessionUser,
  createSession, sessionCookie, clearSessionCookie, parseCookies,
} from "./utils";
import {
  seedCategories, accountBalance, allAccountBalances, transactionTotals, monthRange,
} from "./finance";
import { handleModules, getModuleSummaries, logAudit } from "./modules";
import {
  clientIp, rateLimit, loginLockedMs, recordLoginFail, clearLoginFails,
  safeExt, isSafeFilename, mimeForFile, isInlineSafe, originAllowed, emailValid, isHttps,
} from "./security";

const UPLOAD_ROOT = join(process.env.APEX_DATA_DIR || "./data", "uploads");

function userDir(userId: number) {
  const dir = join(UPLOAD_ROOT, String(userId));
  mkdirSync(dir, { recursive: true });
  return dir;
}

function auth(req: Request) {
  const id = uid(req);
  if (!id) return null;
  return id;
}

const MAX_JSON = 1024 * 1024;
async function readJson(req: Request) {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_JSON) return null;
  try {
    const text = await req.text();
    if (text.length > MAX_JSON) return null;
    return JSON.parse(text);
  } catch { return null; }
}

function q(url: URL, key: string) {
  return url.searchParams.get(key);
}

export async function handleApi(req: Request, url: URL): Promise<Response | null> {
  const path = url.pathname;
  if (!path.startsWith("/api/")) return null;
  const method = req.method.toUpperCase();

  // Block cross-site state-changing requests (CSRF)
  if (!originAllowed(req)) return json({ error: "Request blocked: bad origin" }, 403);

  const ip = clientIp(req);
  const secure = isHttps(req);

  // Auth routes
  if (path === "/api/auth/register" && method === "POST") {
    if (!rateLimit(`register:${ip}`, 10, 60 * 60 * 1000)) return badRequest("Too many attempts. Try again later.", 429);
    const b = await readJson(req);
    if (!b?.email || !b?.password || !b?.name) return badRequest("Missing fields");
    const email = String(b.email).trim().toLowerCase();
    const password = String(b.password);
    const name = String(b.name).trim().slice(0, 100);
    if (!emailValid(email)) return badRequest("Enter a valid email address");
    if (!name) return badRequest("Missing fields");
    if (password.length < 8) return badRequest("Password must be at least 8 characters");
    if (password.length > 200) return badRequest("Password is too long");
    const exists = db.query("SELECT id FROM users WHERE email=?").get(email);
    if (exists) return badRequest("Email already registered");
    const hash = await Bun.password.hash(password, { algorithm: "argon2id" });
    const ansHash = b.securityAnswer ? await Bun.password.hash(String(b.securityAnswer).trim().toLowerCase(), { algorithm: "argon2id" }) : null;
    const ins = db.query("INSERT INTO users (email,passwordHash,name,securityQuestion,securityAnswerHash) VALUES (?,?,?,?,?)").run(
      email, hash, name, b.securityQuestion ? String(b.securityQuestion).slice(0, 200) : null, ansHash
    );
    const userId = Number(ins.lastInsertRowid);
    seedCategories(userId);
    const sid = createSession(userId);
    logAudit(userId, "LOGIN", "user", userId, "Account created and logged in");
    return json({ user: { id: userId, email, name } }, 200, { "Set-Cookie": sessionCookie(sid, secure) });
  }

  if (path === "/api/auth/login" && method === "POST") {
    if (!rateLimit(`login:${ip}`, 20, 15 * 60 * 1000)) return badRequest("Too many attempts. Try again in 15 minutes.", 429);
    const b = await readJson(req);
    if (!b?.email || !b?.password) return badRequest("Missing fields");
    const email = String(b.email).trim().toLowerCase();
    const locked = loginLockedMs(email);
    if (locked > 0) return badRequest(`Too many failed logins. Try again in ${Math.ceil(locked / 60000)} minutes.`, 429);
    const row = db.query("SELECT id,email,name,passwordHash FROM users WHERE email=?").get(email) as any;
    if (!row) {
      // hash anyway so timing does not show if the email exists
      try { await Bun.password.verify(String(b.password), "$2b$10$abcdefghijklmnopqrstuu7Q0bQ4b6Qn9tJ0hV9h1Qm1eK2eH0e"); } catch {}
      recordLoginFail(email);
      return badRequest("Invalid email or password", 401);
    }
    const ok = await Bun.password.verify(String(b.password), row.passwordHash);
    if (!ok) {
      recordLoginFail(email);
      logAudit(row.id, "LOGIN_FAIL", "user", row.id, `Failed login from ${ip}`);
      return badRequest("Invalid email or password", 401);
    }
    clearLoginFails(email);
    const sid = createSession(row.id);
    logAudit(row.id, "LOGIN", "user", row.id, `Login from ${ip}`);
    return json({ user: { id: row.id, email: row.email, name: row.name } }, 200, { "Set-Cookie": sessionCookie(sid, secure) });
  }

  if (path === "/api/auth/logout" && method === "POST") {
    const cookies = (await import("./utils")).parseCookies(req);
    const sid = cookies.session;
    if (sid) db.query("DELETE FROM sessions WHERE id=?").run(sid);
    return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(secure) });
  }

  if (path === "/api/auth/security-question" && method === "POST") {
    if (!rateLimit(`sq:${ip}`, 20, 15 * 60 * 1000)) return badRequest("Too many attempts. Try again later.", 429);
    const b = await readJson(req);
    const email = String(b?.email || "").trim().toLowerCase();
    const row = db.query("SELECT securityQuestion FROM users WHERE email=?").get(email) as any;
    if (!row) return badRequest("User not found", 404);
    return json({ question: row.securityQuestion || "What is your favorite color?" });
  }

  if (path === "/api/auth/reset" && method === "POST") {
    if (!rateLimit(`reset:${ip}`, 10, 15 * 60 * 1000)) return badRequest("Too many attempts. Try again in 15 minutes.", 429);
    const b = await readJson(req);
    const email = String(b?.email || "").trim().toLowerCase();
    const locked = loginLockedMs(email);
    if (locked > 0) return badRequest(`Too many failed attempts. Try again in ${Math.ceil(locked / 60000)} minutes.`, 429);
    const row = db.query("SELECT id, securityAnswerHash FROM users WHERE email=?").get(email) as any;
    if (!row) return badRequest("User not found", 404);
    if (!row.securityAnswerHash) return badRequest("No security answer set");
    const rawAnswer = String(b?.answer || "");
    let ok = await Bun.password.verify(rawAnswer.trim().toLowerCase(), row.securityAnswerHash);
    if (!ok) ok = await Bun.password.verify(rawAnswer, row.securityAnswerHash).catch(() => false);
    if (!ok) {
      recordLoginFail(email);
      return badRequest("Incorrect answer", 401);
    }
    clearLoginFails(email);
    const newPassword = String(b?.newPassword || "");
    if (newPassword.length < 8) return badRequest("Password must be at least 8 characters");
    if (newPassword.length > 200) return badRequest("Password is too long");
    const hash = await Bun.password.hash(newPassword, { algorithm: "argon2id" });
    db.query("UPDATE users SET passwordHash=? WHERE id=?").run(hash, row.id);
    db.query("DELETE FROM sessions WHERE userId=?").run(row.id);
    logAudit(row.id, "PASSWORD_RESET", "user", row.id, "Password reset and all sessions ended");
    return json({ ok: true });
  }

  if (path === "/api/me" && method === "GET") {
    const u = getSessionUser(req);
    if (!u) return unauthorized();
    return json({ user: u });
  }

  // All below require auth
  const userId = auth(req);
  if (!userId) return unauthorized();

  // User profile (details shown on the Settings page)
  if (path === "/api/profile" && method === "GET") {
    const u = db.query("SELECT id, name, email, createdAt FROM users WHERE id=?").get(userId) as any;
    if (!u) return unauthorized();
    const count = (sql: string) => Number((db.query(sql).get(userId) as any)?.n || 0);
    return json({
      user: { id: u.id, name: u.name, email: u.email, createdAt: u.createdAt },
      stats: {
        accounts: count("SELECT COUNT(*) as n FROM accounts WHERE userId=?"),
        transactions: count("SELECT COUNT(*) as n FROM transactions WHERE userId=?"),
        holdings: count("SELECT COUNT(*) as n FROM investments WHERE userId=?"),
        trades: count("SELECT COUNT(*) as n FROM investment_trades WHERE userId=?"),
      },
    });
  }
  if (path === "/api/profile" && method === "PUT") {
    const b = await readJson(req);
    const name = String(b?.name || "").trim().slice(0, 100);
    if (!name) return badRequest("Enter your name");
    db.query("UPDATE users SET name=? WHERE id=?").run(name, userId);
    logAudit(userId, "UPDATE", "user", userId, "Name updated");
    return json({ ok: true, user: { ...(getSessionUser(req) || {}), name } });
  }
  if (path === "/api/profile/password" && method === "POST") {
    if (!rateLimit(`pw:${ip}`, 10, 15 * 60 * 1000)) return badRequest("Too many attempts. Try again later.", 429);
    const b = await readJson(req);
    const cur = String(b?.currentPassword || "");
    const next = String(b?.newPassword || "");
    if (next.length < 8) return badRequest("New password must be at least 8 characters");
    if (next.length > 200) return badRequest("Password is too long");
    const row = db.query("SELECT passwordHash FROM users WHERE id=?").get(userId) as any;
    if (!row) return unauthorized();
    const ok = await Bun.password.verify(cur, row.passwordHash);
    if (!ok) return badRequest("Current password is wrong");
    const hash = await Bun.password.hash(next, { algorithm: "argon2id" });
    db.query("UPDATE users SET passwordHash=? WHERE id=?").run(hash, userId);
    const sid = parseCookies(req).session;
    if (sid) db.query("DELETE FROM sessions WHERE userId=? AND id<>?").run(userId, sid);
    logAudit(userId, "PASSWORD_CHANGE", "user", userId, "Password changed");
    return json({ ok: true });
  }

  // Synced preferences (module switches) so the same login shows the same setup on every device
  if (path === "/api/prefs" && method === "GET") {
    const row = db.query("SELECT data FROM user_prefs WHERE userId=?").get(userId) as any;
    let prefs: any = {};
    try { prefs = JSON.parse(row?.data || "{}") || {}; } catch { prefs = {}; }
    return json({ prefs });
  }
  if (path === "/api/prefs" && method === "PUT") {
    const b = await readJson(req);
    if (!b || typeof b !== "object") return badRequest("Invalid settings");
    const row = db.query("SELECT data FROM user_prefs WHERE userId=?").get(userId) as any;
    let cur: any = {};
    try { cur = JSON.parse(row?.data || "{}") || {}; } catch { cur = {}; }
    const next = { ...cur };
    if (b.modules && typeof b.modules === "object" && !Array.isArray(b.modules)) {
      const mods: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(b.modules)) if (/^[a-z]{1,30}$/.test(k)) mods[k] = v !== false;
      next.modules = mods;
    }
    if (b.theme === "light" || b.theme === "dark") next.theme = b.theme;
    db.query("INSERT INTO user_prefs (userId,data,updatedAt) VALUES (?,?,datetime('now')) ON CONFLICT(userId) DO UPDATE SET data=excluded.data, updatedAt=datetime('now')").run(userId, JSON.stringify(next));
    return json({ ok: true, prefs: next });
  }

  // New modules: investments, MTF, day trading, smart import, targets, audit, analytics
  const modRes = await handleModules(req, url, userId, method);
  if (modRes) return modRes;

  // Accounts
  if (path === "/api/accounts" && method === "GET") {
    return json({ accounts: allAccountBalances(userId) });
  }
  if (path === "/api/accounts" && method === "POST") {
    const b = await readJson(req);
    if (!b?.name || !b?.type) return badRequest("Missing name or type");
    const ins = db.query("INSERT INTO accounts (userId,name,type,openingBalance,isDemo) VALUES (?,?,?,?,?)").run(
      userId, String(b.name).trim(), String(b.type), Number(b.openingBalance || 0), b.isDemo ? 1 : 0
    );
    return json({ account: { id: Number(ins.lastInsertRowid), ...b, balance: Number(b.openingBalance || 0) } });
  }
  const accMatch = path.match(/^\/api\/accounts\/(\d+)$/);
  if (accMatch) {
    const id = Number(accMatch[1]);
    const owns = db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(id, userId);
    if (!owns) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      db.query("UPDATE accounts SET name=?, type=?, openingBalance=?, updatedAt=datetime('now') WHERE id=? AND userId=?").run(
        String(b.name).trim(), String(b.type), Number(b.openingBalance || 0), id, userId
      );
      return json({ ok: true });
    }
    if (method === "DELETE") {
      const used = db.query("SELECT id FROM transactions WHERE userId=? AND (accountId=? OR toAccountId=?) LIMIT 1").get(userId, id, id);
      if (used) return badRequest("Account has transactions; delete or reassign them first");
      db.query("DELETE FROM accounts WHERE id=? AND userId=?").run(id, userId);
      return json({ ok: true });
    }
  }

  // Categories
  if (path === "/api/categories" && method === "GET") {
    const rows = db.query(`SELECT c.*, (SELECT COUNT(*) FROM transactions t WHERE t.userId=c.userId AND t.categoryId=c.id) as txCount
      FROM categories c WHERE c.userId=? ORDER BY c.kind, c.name`).all(userId);
    return json({ categories: rows });
  }
  if (path === "/api/categories" && method === "POST") {
    const b = await readJson(req);
    if (!b?.name) return badRequest("Missing name");
    try {
      const ins = db.query("INSERT INTO categories (userId,name,kind,isDemo) VALUES (?,?,?,?)").run(
        userId, String(b.name).trim(), String(b.kind || "expense"), b.isDemo ? 1 : 0
      );
      return json({ category: { id: Number(ins.lastInsertRowid), name: b.name, kind: b.kind || "expense" } });
    } catch {
      return badRequest("Category already exists");
    }
  }
  const catMatch = path.match(/^\/api\/categories\/(\d+)$/);
  if (catMatch) {
    const id = Number(catMatch[1]);
    const owns = db.query("SELECT id FROM categories WHERE id=? AND userId=?").get(id, userId);
    if (!owns) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      db.query("UPDATE categories SET name=?, kind=? WHERE id=? AND userId=?").run(String(b.name).trim(), String(b.kind || "expense"), id, userId);
      return json({ ok: true });
    }
    if (method === "DELETE") {
      const used = db.query("SELECT id FROM transactions WHERE userId=? AND categoryId=? LIMIT 1").get(userId, id);
      if (used) return badRequest("Category is used by transactions");
      db.query("DELETE FROM categories WHERE id=? AND userId=?").run(id, userId);
      return json({ ok: true });
    }
  }

  // Transactions
  if (path === "/api/transactions" && method === "GET") {
    const from = q(url, "from");
    const to = q(url, "to");
    const type = q(url, "type");
    const categoryId = q(url, "categoryId");
    const accountId = q(url, "accountId");
    const paymentMethod = q(url, "paymentMethod");
    const merchant = q(url, "merchant");
    const search = q(url, "search");
    const minAmount = q(url, "minAmount");
    const maxAmount = q(url, "maxAmount");
    let sql = `SELECT t.*, c.name as categoryName, a.name as accountName, ta.name as toAccountName
               FROM transactions t
               LEFT JOIN categories c ON c.id=t.categoryId
               LEFT JOIN accounts a ON a.id=t.accountId
               LEFT JOIN accounts ta ON ta.id=t.toAccountId
               WHERE t.userId=?`;
    const params: any[] = [userId];
    if (from) { sql += " AND t.date >= ?"; params.push(from); }
    if (to) { sql += " AND t.date <= ?"; params.push(to); }
    if (type) { sql += " AND t.type = ?"; params.push(type); }
    if (categoryId) { sql += " AND t.categoryId = ?"; params.push(Number(categoryId)); }
    if (accountId) { sql += " AND (t.accountId=? OR t.toAccountId=?)"; params.push(Number(accountId), Number(accountId)); }
    if (paymentMethod) { sql += " AND t.paymentMethod = ?"; params.push(paymentMethod); }
    if (merchant) { sql += " AND t.merchant LIKE ?"; params.push(`%${merchant}%`); }
    if (search) {
      sql += " AND (t.description LIKE ? OR t.merchant LIKE ? OR t.reference LIKE ? OR t.notes LIKE ? OR CAST(t.amount AS TEXT) LIKE ?)";
      const s = `%${search}%`;
      params.push(s, s, s, s, `%${search}%`);
    }
    if (minAmount) { sql += " AND t.amount >= ?"; params.push(Number(minAmount)); }
    if (maxAmount) { sql += " AND t.amount <= ?"; params.push(Number(maxAmount)); }
    sql += " ORDER BY t.date DESC, t.id DESC";
    const limit = q(url, "limit");
    if (limit) { sql += " LIMIT ?"; params.push(Number(limit)); }
    const rows = db.query(sql).all(...params);
    return json({ transactions: rows });
  }

  if (path === "/api/transactions" && method === "POST") {
    const b = await readJson(req);
    if (!b) return badRequest("Invalid body");
    const date = toIsoDate(String(b.date || ""));
    if (!date) return badRequest("Invalid date");
    const type = String(b.type || "");
    if (!["Income", "Expense", "Transfer", "Refund"].includes(type)) return badRequest("Invalid type");
    const amount = Number(b.amount);
    if (!amount || amount <= 0) return badRequest("Amount must be > 0");
    const accountId = Number(b.accountId);
    const acc = db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(accountId, userId);
    if (!acc) return badRequest("Invalid account");
    let toAccountId = b.toAccountId ? Number(b.toAccountId) : null;
    if (type === "Transfer") {
      if (!toAccountId || toAccountId === accountId) return badRequest("Invalid destination account");
      const toAcc = db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(toAccountId, userId);
      if (!toAcc) return badRequest("Invalid destination account");
    } else {
      toAccountId = null;
    }
    const paymentMethod = String(b.paymentMethod || "Cash");
    const categoryId = b.categoryId ? Number(b.categoryId) : null;
    if (categoryId) {
      const cat = db.query("SELECT id FROM categories WHERE id=? AND userId=?").get(categoryId, userId);
      if (!cat) return badRequest("Invalid category");
    }
    // duplicate check
    const force = b.force === true;
    if (!force) {
      const dup = db.query(`SELECT id FROM transactions WHERE userId=? AND date=? AND type=? AND amount=? AND accountId=? AND COALESCE(merchant,'')=COALESCE(?,'') AND COALESCE(description,'')=COALESCE(?,'') LIMIT 1`)
        .get(userId, date, type, amount, accountId, b.merchant ?? null, b.description ?? null) as any;
      if (dup) return json({ duplicate: true, existingId: dup.id, message: "Possible duplicate transaction" }, 409);
    }
    const ins = db.query(`INSERT INTO transactions (userId,date,type,amount,categoryId,paymentMethod,accountId,toAccountId,merchant,description,reference,notes,isDemo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      userId, date, type, amount, categoryId, paymentMethod, accountId, toAccountId,
      b.merchant ? String(b.merchant).trim() : null,
      b.description ? String(b.description).trim() : null,
      b.reference ? String(b.reference).trim() : null,
      b.notes ? String(b.notes).trim() : null,
      b.isDemo ? 1 : 0
    );
    const newId = Number(ins.lastInsertRowid);
    logAudit(userId, "CREATE", "transaction", newId, `${type} ${amount} on ${date}`);
    return json({ transaction: { id: newId } });
  }

  const txMatch = path.match(/^\/api\/transactions\/(\d+)$/);
  if (txMatch) {
    const id = Number(txMatch[1]);
    const row = db.query("SELECT * FROM transactions WHERE id=? AND userId=?").get(id, userId);
    if (!row) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      const date = toIsoDate(String(b.date || ""));
      if (!date) return badRequest("Invalid date");
      const type = String(b.type || "");
      if (!["Income", "Expense", "Transfer", "Refund"].includes(type)) return badRequest("Invalid type");
      const amount = Number(b.amount);
      if (!amount || amount <= 0) return badRequest("Amount must be > 0");
      const accountId = Number(b.accountId);
      const acc = db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(accountId, userId);
      if (!acc) return badRequest("Invalid account");
      let toAccountId = b.toAccountId ? Number(b.toAccountId) : null;
      if (type === "Transfer") {
        if (!toAccountId || toAccountId === accountId) return badRequest("Invalid destination account");
        const toAcc = db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(toAccountId, userId);
        if (!toAcc) return badRequest("Invalid destination account");
      } else toAccountId = null;
      const categoryId = b.categoryId ? Number(b.categoryId) : null;
      if (categoryId) {
        const cat = db.query("SELECT id FROM categories WHERE id=? AND userId=?").get(categoryId, userId);
        if (!cat) return badRequest("Invalid category");
      }
      db.query(`UPDATE transactions SET date=?,type=?,amount=?,categoryId=?,paymentMethod=?,accountId=?,toAccountId=?,merchant=?,description=?,reference=?,notes=?,updatedAt=datetime('now') WHERE id=? AND userId=?`)
        .run(date, type, amount, categoryId, String(b.paymentMethod || "Cash"), accountId, toAccountId,
          b.merchant ? String(b.merchant).trim() : null,
          b.description ? String(b.description).trim() : null,
          b.reference ? String(b.reference).trim() : null,
          b.notes ? String(b.notes).trim() : null, id, userId);
      logAudit(userId, "UPDATE", "transaction", id, `${type} ${amount} on ${date}`);
      return json({ ok: true });
    }
    if (method === "DELETE") {
      db.query("DELETE FROM transactions WHERE id=? AND userId=?").run(id, userId);
      logAudit(userId, "DELETE", "transaction", id, `${(row as any).type} ${(row as any).amount} on ${(row as any).date}`);
      return json({ ok: true });
    }
  }

  // Bills
  if (path === "/api/bills" && method === "GET") {
    const from = q(url, "from");
    const to = q(url, "to");
    const category = q(url, "category");
    const search = q(url, "search");
    let sql = `SELECT b.*, t.date as transactionDate, t.amount as transactionAmount
               FROM bills b LEFT JOIN transactions t ON t.id=b.transactionId
               WHERE b.userId=?`;
    const params: any[] = [userId];
    if (from) { sql += " AND b.billDate >= ?"; params.push(from); }
    if (to) { sql += " AND b.billDate <= ?"; params.push(to); }
    if (category) { sql += " AND b.category = ?"; params.push(category); }
    if (search) { sql += " AND (b.title LIKE ? OR b.merchant LIKE ? OR b.category LIKE ?)"; const s=`%${search}%`; params.push(s,s,s); }
    sql += " ORDER BY b.billDate DESC, b.id DESC";
    const rows = db.query(sql).all(...params);
    return json({ bills: rows });
  }
  if (path === "/api/bills" && method === "POST") {
    const form = await req.formData();
    const file = form.get("file") as File | null;
    if (!file) return badRequest("File required");
    if (file.size > 15 * 1024 * 1024) return badRequest("File is larger than 15 MB");
    const ext = safeExt(file.name || "", "", "doc");
    if (!ext) return badRequest("File type is not allowed. Use image, PDF, CSV, TXT or Excel.");
    const title = String(form.get("title") || file.name).slice(0, 200);
    const category = form.get("category") ? String(form.get("category")) : null;
    const merchant = form.get("merchant") ? String(form.get("merchant")) : null;
    const billDate = form.get("billDate") ? toIsoDate(String(form.get("billDate"))) : null;
    const amount = form.get("amount") ? Number(form.get("amount")) : null;
    const transactionId = form.get("transactionId") ? Number(form.get("transactionId")) : null;
    const extractedText = form.get("extractedText") ? String(form.get("extractedText")) : null;
    const isDemo = form.get("isDemo") === "true" ? 1 : 0;
    const filename = `${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
    const dir = userDir(userId);
    const fullPath = join(dir, filename);
    const buf = Buffer.from(await file.arrayBuffer());
    writeFileSync(fullPath, buf);
    const ins = db.query(`INSERT INTO bills (userId,title,category,merchant,billDate,amount,filePath,fileType,extractedText,transactionId,isDemo)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
      userId, title, category, merchant, billDate, amount, join(UPLOAD_ROOT, String(userId), filename), mimeForFile(filename), extractedText, transactionId, isDemo
    );
    return json({ bill: { id: Number(ins.lastInsertRowid) } });
  }
  const billMatch = path.match(/^\/api\/bills\/(\d+)$/);
  if (billMatch) {
    const id = Number(billMatch[1]);
    const row = db.query("SELECT * FROM bills WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      db.query(`UPDATE bills SET title=?, category=?, merchant=?, billDate=?, amount=?, transactionId=? WHERE id=? AND userId=?`)
        .run(
          b.title ? String(b.title) : row.title,
          b.category ?? row.category,
          b.merchant ?? row.merchant,
          b.billDate ? toIsoDate(String(b.billDate)) : row.billDate,
          b.amount !== undefined ? Number(b.amount) : row.amount,
          b.transactionId !== undefined ? (b.transactionId ? Number(b.transactionId) : null) : row.transactionId,
          id, userId
        );
      return json({ ok: true });
    }
    if (method === "DELETE") {
      try { if (existsSync(row.filePath)) unlinkSync(row.filePath); } catch {}
      db.query("DELETE FROM bills WHERE id=? AND userId=?").run(id, userId);
      return json({ ok: true });
    }
  }
  const billFileMatch = path.match(/^\/api\/bills\/(\d+)\/file$/);
  if (billFileMatch && method === "GET") {
    const id = Number(billFileMatch[1]);
    const row = db.query("SELECT * FROM bills WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    const full = join(userDir(userId), row.filePath.split(/[\\/]/).pop() || "");
    const file = Bun.file(full);
    if (!(await file.exists())) return notFound();
    const name = full.split(/[\\/]/).pop() || "file";
    return new Response(file, {
      headers: {
        "Content-Type": mimeForFile(name),
        "Content-Disposition": `${isInlineSafe(name) ? "inline" : "attachment"}; filename="${name}"`,
        "Cache-Control": "private, no-store",
      },
    });
  }

  // Budgets
  if (path === "/api/budgets" && method === "GET") {
    const month = q(url, "month");
    const year = q(url, "year");
    let sql = "SELECT * FROM budgets WHERE userId=?";
    const params: any[] = [userId];
    if (month) { sql += " AND month=?"; params.push(Number(month)); }
    if (year) { sql += " AND year=?"; params.push(Number(year)); }
    sql += " ORDER BY category";
    return json({ budgets: db.query(sql).all(...params) });
  }
  if (path === "/api/budgets" && method === "POST") {
    const b = await readJson(req);
    if (!b?.category || !b?.limitAmount || b?.month === undefined || b?.month === "" || !b?.year) return badRequest("Missing fields");
    if (Number(b.month) === 0) {
      const exists = db.query("SELECT id FROM budgets WHERE userId=? AND month=0 AND year=? AND category=?").get(userId, Number(b.year), String(b.category));
      if (exists) return badRequest("Budget already exists for this category/year");
    }
    try {
      const ins = db.query("INSERT INTO budgets (userId,month,year,category,limitAmount,isDemo) VALUES (?,?,?,?,?,?)").run(
        userId, Number(b.month), Number(b.year), String(b.category), Number(b.limitAmount), b.isDemo ? 1 : 0
      );
      return json({ budget: { id: Number(ins.lastInsertRowid) } });
    } catch {
      return badRequest("Budget already exists for this category/month");
    }
  }
  const budMatch = path.match(/^\/api\/budgets\/(\d+)$/);
  if (budMatch) {
    const id = Number(budMatch[1]);
    const owns = db.query("SELECT id FROM budgets WHERE id=? AND userId=?").get(id, userId);
    if (!owns) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      db.query("UPDATE budgets SET month=?,year=?,category=?,limitAmount=?,updatedAt=datetime('now') WHERE id=? AND userId=?")
        .run(Number(b.month), Number(b.year), String(b.category), Number(b.limitAmount), id, userId);
      return json({ ok: true });
    }
    if (method === "DELETE") {
      db.query("DELETE FROM budgets WHERE id=? AND userId=?").run(id, userId);
      return json({ ok: true });
    }
  }

  // Reminders
  if (path === "/api/reminders" && method === "GET") {
    const rows = db.query("SELECT r.*, a.name as accountName FROM reminders r LEFT JOIN accounts a ON a.id=r.accountId WHERE r.userId=? ORDER BY r.dueDate ASC").all(userId);
    return json({ reminders: rows });
  }
  const REMINDER_KINDS = ["Bill", "EMI", "Credit card", "Insurance", "SIP", "Subscription", "Dividend", "Other"];
  if (path === "/api/reminders" && method === "POST") {
    const b = await readJson(req);
    if (!b?.title || !b?.dueDate) return badRequest("Missing title or due date");
    const due = toIsoDate(String(b.dueDate));
    if (!due) return badRequest("Invalid due date");
    const kind = REMINDER_KINDS.includes(b.kind) ? b.kind : "Bill";
    const ins = db.query(`INSERT INTO reminders (userId,title,category,amount,accountId,frequency,dueDate,remindDaysBefore,paid,notes,isDemo,kind)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      userId, String(b.title).trim(), b.category ? String(b.category) : null,
      b.amount !== undefined && b.amount !== null ? Number(b.amount) : null,
      b.accountId ? Number(b.accountId) : null,
      String(b.frequency || "once"), due, Number(b.remindDaysBefore || 3),
      b.paid ? 1 : 0, b.notes ? String(b.notes) : null, b.isDemo ? 1 : 0, kind
    );
    return json({ reminder: { id: Number(ins.lastInsertRowid) } });
  }
  const remMatch = path.match(/^\/api\/reminders\/(\d+)$/);
  if (remMatch) {
    const id = Number(remMatch[1]);
    const row = db.query("SELECT * FROM reminders WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      const due = b.dueDate ? toIsoDate(String(b.dueDate)) : row.dueDate;
      const kind = b.kind && REMINDER_KINDS.includes(b.kind) ? b.kind : row.kind;
      db.query(`UPDATE reminders SET title=?,category=?,amount=?,accountId=?,frequency=?,dueDate=?,remindDaysBefore=?,paid=?,notes=?,kind=?,updatedAt=datetime('now') WHERE id=? AND userId=?`)
        .run(
          b.title ? String(b.title).trim() : row.title,
          b.category !== undefined ? (b.category ? String(b.category) : null) : row.category,
          b.amount !== undefined ? (b.amount === null ? null : Number(b.amount)) : row.amount,
          b.accountId !== undefined ? (b.accountId ? Number(b.accountId) : null) : row.accountId,
          b.frequency ? String(b.frequency) : row.frequency,
          due, b.remindDaysBefore !== undefined ? Number(b.remindDaysBefore) : row.remindDaysBefore,
          b.paid !== undefined ? (b.paid ? 1 : 0) : row.paid,
          b.notes !== undefined ? (b.notes ? String(b.notes) : null) : row.notes,
          kind,
          id, userId
        );
      return json({ ok: true });
    }
    if (method === "DELETE") {
      db.query("DELETE FROM reminders WHERE id=? AND userId=?").run(id, userId);
      return json({ ok: true });
    }
  }
  const remPaidMatch = path.match(/^\/api\/reminders\/(\d+)\/paid$/);
  if (remPaidMatch && method === "POST") {
    const id = Number(remPaidMatch[1]);
    const row = db.query("SELECT * FROM reminders WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    const b = (await readJson(req)) || {};
    let transactionId: number | null = null;
    // Optionally post this payment as a real transaction (recurring payment -> transaction)
    if (b.post === true) {
      const amount = Number(row.amount || 0);
      if (!amount || amount <= 0) return badRequest("Set an amount on the reminder before posting a transaction");
      const accountId = Number(b.accountId || row.accountId || 0);
      const acc = db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(accountId, userId);
      if (!acc) return badRequest("Select a valid account");
      const date = toIsoDate(String(b.date || new Date().toISOString().slice(0, 10))) || new Date().toISOString().slice(0, 10);
      const isIncomeReminder = row.kind === "Dividend";
      const type = isIncomeReminder ? "Income" : "Expense";
      let categoryId: number | null = null;
      const catName = row.category ? String(row.category).trim() : (isIncomeReminder ? "Dividends" : "Other");
      if (catName) {
        let cat = db.query("SELECT id FROM categories WHERE userId=? AND name=?").get(userId, catName) as any;
        if (!cat) {
          const insCat = db.query("INSERT OR IGNORE INTO categories (userId,name,kind) VALUES (?,?,?)").run(userId, catName, isIncomeReminder ? "income" : "expense");
          cat = { id: Number(insCat.lastInsertRowid) || (db.query("SELECT id FROM categories WHERE userId=? AND name=?").get(userId, catName) as any)?.id };
        }
        categoryId = cat?.id ? Number(cat.id) : null;
      }
      const paymentMethod = String(b.paymentMethod || (acc ? "Bank transfer" : "UPI"));
      const ins = db.query(
        `INSERT INTO transactions (userId,date,type,amount,categoryId,paymentMethod,accountId,merchant,description,notes)
         VALUES (?,?,?,?,?,?,?,?,?,?)`
      ).run(userId, date, type, amount, categoryId, paymentMethod, accountId, row.title, `${row.kind || "Bill"}: ${row.title}`, `Auto-posted from reminder #${row.id}`);
      transactionId = Number(ins.lastInsertRowid);
      logAudit(userId, "CREATE", "transaction", transactionId, `${type} ${amount} from reminder #${id}`);
    }
    db.query("UPDATE reminders SET paid=1, updatedAt=datetime('now') WHERE id=? AND userId=?").run(id, userId);
    // create next occurrence for recurring
    if (row.frequency && row.frequency !== "once") {
      const d = new Date(row.dueDate + "T00:00:00");
      if (row.frequency === "daily") d.setDate(d.getDate() + 1);
      else if (row.frequency === "weekly") d.setDate(d.getDate() + 7);
      else if (row.frequency === "monthly") d.setMonth(d.getMonth() + 1);
      else if (row.frequency === "yearly") d.setFullYear(d.getFullYear() + 1);
      const next = d.toISOString().slice(0, 10);
      db.query(`INSERT INTO reminders (userId,title,category,amount,accountId,frequency,dueDate,remindDaysBefore,paid,notes,isDemo,kind)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        userId, row.title, row.category, row.amount, row.accountId, row.frequency, next, row.remindDaysBefore, 0, row.notes, row.isDemo, row.kind || "Bill"
      );
    }
    return json({ ok: true, transactionId });
  }

  // Dashboard
  if (path === "/api/dashboard" && method === "GET") {
    const accounts = allAccountBalances(userId);
    const totals = transactionTotals(userId);
    const { first, last } = monthRange();
    const monthTotals = transactionTotals(userId, first, last);
    const today = new Date().toISOString().slice(0, 10);
    const pad = (n: number) => String(n).padStart(2, "0");
    const rangeKey = q(url, "range") || "6m";
    const to = toIsoDate(q(url, "to") || "") || today;
    let from = toIsoDate(q(url, "from") || "");
    if (!from) {
      const d = new Date(to + "T00:00:00");
      if (rangeKey === "month") from = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
      else if (rangeKey === "all") from = "0000-01-01";
      else {
        const monthsBack = rangeKey === "3m" ? 2 : rangeKey === "1y" ? 11 : 5;
        d.setMonth(d.getMonth() - monthsBack);
        from = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
      }
    }
    const periodTotals = transactionTotals(userId, from, to);
    let prevTotals: Record<string, number> = { Income: 0, Expense: 0, Transfer: 0, Refund: 0 };
    let prevRange = { from: "", to: "" };
    if (from !== "0000-01-01") {
      const f = new Date(from + "T00:00:00"), t = new Date(to + "T00:00:00");
      const spanDays = Math.max(1, Math.round((t.getTime() - f.getTime()) / 86400000) + 1);
      const pt = new Date(f.getTime() - 86400000);
      const pf = new Date(pt.getTime() - (spanDays - 1) * 86400000);
      prevRange = { from: pf.toISOString().slice(0, 10), to: pt.toISOString().slice(0, 10) };
      prevTotals = transactionTotals(userId, prevRange.from, prevRange.to);
    }
    const recent = db.query(`SELECT t.*, c.name as categoryName, a.name as accountName
      FROM transactions t LEFT JOIN categories c ON c.id=t.categoryId LEFT JOIN accounts a ON a.id=t.accountId
      WHERE t.userId=? ORDER BY t.date DESC, t.id DESC LIMIT 10`).all(userId);
    const upcoming = db.query(`SELECT * FROM reminders WHERE userId=? AND paid=0 AND dueDate >= date('now') ORDER BY dueDate ASC LIMIT 10`).all(userId);
    const series = db.query(
      `SELECT substr(date,1,7) as month,
        SUM(CASE WHEN type IN ('Income','Refund') THEN amount ELSE 0 END) as income,
        SUM(CASE WHEN type='Expense' THEN amount ELSE 0 END) as expense
       FROM transactions WHERE userId=? AND date>=? AND date<=? GROUP BY substr(date,1,7) ORDER BY month LIMIT 24`
    ).all(userId, from, to) as any[];
    const catRows = db.query(`SELECT COALESCE(c.name,'Uncategorized') as category, SUM(t.amount) as total
      FROM transactions t LEFT JOIN categories c ON c.id=t.categoryId
      WHERE t.userId=? AND t.type='Expense' AND t.date >= ? AND t.date <= ?
      GROUP BY COALESCE(c.name,'Uncategorized') ORDER BY total DESC`).all(userId, from, to) as any[];
    const cash = accounts.filter((a: any) => a.type === "Cash wallet").reduce((s: number, a: any) => s + a.balance, 0);
    const savings = accounts.filter((a: any) => a.type === "Savings bank account").reduce((s: number, a: any) => s + a.balance, 0);
    const bank = accounts.filter((a: any) => a.type === "Current bank account" || a.type === "Savings bank account").reduce((s: number, a: any) => s + a.balance, 0);
    const upi = accounts.filter((a: any) => a.type === "UPI wallet").reduce((s: number, a: any) => s + a.balance, 0);
    const upiTx = db.query(`SELECT COALESCE(SUM(amount),0) as total FROM transactions WHERE userId=? AND paymentMethod IN ('UPI','Google Pay','PhonePe','Paytm')`).get(userId) as any;
    let ccOutstanding = 0, loanOutstanding = 0, assets = 0, liabilities = 0;
    for (const a of accounts as any[]) {
      const bal = Number(a.balance || 0);
      if (a.type === "Credit card") ccOutstanding += bal < 0 ? -bal : 0;
      if (a.type === "Loan account") loanOutstanding += bal < 0 ? -bal : 0;
      if (a.type === "Loan account") { liabilities += Math.max(0, -bal); if (bal > 0) assets += bal; }
      else if (bal >= 0) assets += bal;
      else liabilities += -bal;
    }
    const available = accounts.filter((a: any) => a.type !== "Credit card" && a.type !== "Loan account").reduce((s: number, a: any) => s + a.balance, 0);
    const mods = getModuleSummaries(userId);
    const inv = mods.investments;
    const mtf = mods.mtf;
    assets += inv.value + mtf.equity;
    const netWorth = assets - liabilities;
    const totalAccounts = accounts.reduce((s: number, a: any) => s + Number(a.balance || 0), 0);
    // Record today's snapshot (once per day) so net worth history is real data
    try {
      db.query(`INSERT INTO wealth_snapshots (userId,date,netWorth,assets,liabilities,investments,cash) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(userId,date) DO UPDATE SET netWorth=excluded.netWorth, assets=excluded.assets, liabilities=excluded.liabilities, investments=excluded.investments, cash=excluded.cash`)
        .run(userId, today, netWorth, assets, liabilities, inv.value, cash + bank + upi);
    } catch {}
    const netWorthHistory = db.query("SELECT date, netWorth, assets, liabilities, investments, cash FROM wealth_snapshots WHERE userId=? AND date>=? AND date<=? ORDER BY date").all(userId, from, to) as any[];
    const base = db.query("SELECT netWorth FROM wealth_snapshots WHERE userId=? AND date<? ORDER BY date DESC LIMIT 1").get(userId, from) as any;
    const firstEarlier = netWorthHistory.find((h: any) => h.date < today);
    const netWorthBase = base ? Number(base.netWorth) : (firstEarlier ? Number(firstEarlier.netWorth) : null);
    const portfolioAllocation = [...inv.allocation];
    const cashAndBank = cash + bank + upi;
    if (cashAndBank > 0) portfolioAllocation.push({ assetType: "Cash & bank", total: cashAndBank });
    if (mtf.equity > 0) portfolioAllocation.push({ assetType: "MTF equity", total: mtf.equity });
    const savingsThisPeriod = (periodTotals.Income + periodTotals.Refund) - periodTotals.Expense;
    return json({
      totals, monthTotals, accounts, recent, upcoming, series, categoryBreakdown: catRows,
      cash, savings, bank, upi, upiTransactionTotal: Number(upiTx.total || 0), ccOutstanding, loanOutstanding, available,
      totalAccounts, netWorth, assets, liabilities,
      range: { key: rangeKey, from, to }, prevRange, periodTotals, prevTotals,
      savingsThisPeriod, prevSavings: (prevTotals.Income + prevTotals.Refund) - prevTotals.Expense,
      portfolioAllocation, topHoldings: inv.holdings.slice(0, 5), netWorthHistory,
      netWorthBase, netWorthChange: netWorthBase != null ? netWorth - netWorthBase : null,
      ...mods,
    });
  }

  // Reports summary
  if (path === "/api/reports/summary" && method === "GET") {
    const from = q(url, "from") || "0000-01-01";
    const to = q(url, "to") || "9999-12-31";
    const totals = transactionTotals(userId, from, to);
    const byCategory = db.query(`SELECT COALESCE(c.name,'Uncategorized') as category, t.type, SUM(t.amount) as total
      FROM transactions t LEFT JOIN categories c ON c.id=t.categoryId
      WHERE t.userId=? AND t.date >= ? AND t.date <= ? GROUP BY COALESCE(c.name,'Uncategorized'), t.type ORDER BY total DESC`).all(userId, from, to);
    const byAccount = db.query(`SELECT a.name as account, t.type, SUM(t.amount) as total
      FROM transactions t JOIN accounts a ON a.id=t.accountId
      WHERE t.userId=? AND t.date >= ? AND t.date <= ? GROUP BY a.name, t.type ORDER BY total DESC`).all(userId, from, to);
    const byPayment = db.query(`SELECT paymentMethod, SUM(amount) as total, COUNT(*) as count
      FROM transactions WHERE userId=? AND date >= ? AND date <= ? GROUP BY paymentMethod ORDER BY total DESC`).all(userId, from, to);
    const byDay = db.query(`SELECT date, SUM(CASE WHEN type IN ('Income','Refund') THEN amount ELSE 0 END) as income,
      SUM(CASE WHEN type='Expense' THEN amount ELSE 0 END) as expense
      FROM transactions WHERE userId=? AND date >= ? AND date <= ? GROUP BY date ORDER BY date`).all(userId, from, to);
    return json({ totals, byCategory, byAccount, byPayment, byDay });
  }

  // Demo
  if (path === "/api/demo/load" && method === "POST") {
    // accounts
    const accs: any[] = [];
    const demoAccounts = [
      { name: "Cash Wallet", type: "Cash wallet", openingBalance: 5000 },
      { name: "HDFC Savings", type: "Savings bank account", openingBalance: 75000 },
      { name: "ICICI Credit Card", type: "Credit card", openingBalance: 0 },
      { name: "GPay UPI", type: "UPI wallet", openingBalance: 2000 },
    ];
    for (const a of demoAccounts) {
      const ins = db.query("INSERT INTO accounts (userId,name,type,openingBalance,isDemo) VALUES (?,?,?,?,1)").run(userId, a.name, a.type, a.openingBalance);
      accs.push({ id: Number(ins.lastInsertRowid), ...a });
    }
    const cashAcc = accs[0].id, bankAcc = accs[1].id, ccAcc = accs[2].id, upiAcc = accs[3].id;
    const catId = (name: string) => (db.query("SELECT id FROM categories WHERE userId=? AND name=?").get(userId, name) as any)?.id;
    const demoTx = [
      { date: new Date().toISOString().slice(0,10), type: "Income", amount: 85000, category: "Salary", pm: "Bank transfer", acc: bankAcc, merchant: "Employer", desc: "Monthly salary" },
      { date: new Date(Date.now()-86400000*2).toISOString().slice(0,10), type: "Expense", amount: 1200, category: "Food & groceries", pm: "UPI", acc: upiAcc, merchant: "BigBasket", desc: "Groceries" },
      { date: new Date(Date.now()-86400000*3).toISOString().slice(0,10), type: "Expense", amount: 2500, category: "Fuel", pm: "Credit card", acc: ccAcc, merchant: "HP Petrol", desc: "Fuel" },
      { date: new Date(Date.now()-86400000*5).toISOString().slice(0,10), type: "Expense", amount: 15000, category: "Rent", pm: "Bank transfer", acc: bankAcc, merchant: "Landlord", desc: "Monthly rent" },
      { date: new Date(Date.now()-86400000*7).toISOString().slice(0,10), type: "Transfer", amount: 5000, category: null, pm: "Bank transfer", acc: bankAcc, to: cashAcc, merchant: null, desc: "ATM withdrawal" },
      { date: new Date(Date.now()-86400000*10).toISOString().slice(0,10), type: "Expense", amount: 999, category: "Subscriptions", pm: "Credit card", acc: ccAcc, merchant: "Netflix", desc: "Subscription" },
    ];
    for (const t of demoTx) {
      db.query(`INSERT INTO transactions (userId,date,type,amount,categoryId,paymentMethod,accountId,toAccountId,merchant,description,isDemo)
        VALUES (?,?,?,?,?,?,?,?,?,?,1)`).run(
        userId, t.date, t.type, t.amount, t.category ? catId(t.category) : null, t.pm, t.acc, (t as any).to || null, t.merchant, t.desc
      );
    }
    // budgets
    const now = new Date();
    db.query("INSERT INTO budgets (userId,month,year,category,limitAmount,isDemo) VALUES (?,?,?,?,?,1)").run(userId, now.getMonth()+1, now.getFullYear(), "Food & groceries", 6000);
    db.query("INSERT INTO budgets (userId,month,year,category,limitAmount,isDemo) VALUES (?,?,?,?,?,1)").run(userId, now.getMonth()+1, now.getFullYear(), "Overall", 50000);
    // reminder
    const due = new Date(Date.now()+86400000*5).toISOString().slice(0,10);
    db.query("INSERT INTO reminders (userId,title,category,amount,accountId,frequency,dueDate,remindDaysBefore,paid,isDemo) VALUES (?,?,?,?,?,?,?,?,?,1)").run(
      userId, "Electricity Bill", "Electricity", 1800, bankAcc, "monthly", due, 3, 0
    );
    return json({ ok: true });
  }

  if (path === "/api/demo/clear" && method === "POST") {
    // delete demo bills files
    const bills = db.query("SELECT filePath FROM bills WHERE userId=? AND isDemo=1").all(userId) as any[];
    for (const b of bills) try { if (existsSync(b.filePath)) unlinkSync(b.filePath); } catch {}
    db.query("DELETE FROM bills WHERE userId=? AND isDemo=1").run(userId);
    // demo data in every section
    db.query("DELETE FROM mtf_repayments WHERE userId=? AND positionId IN (SELECT id FROM mtf_positions WHERE userId=? AND isDemo=1)").run(userId, userId);
    db.query("DELETE FROM mtf_positions WHERE userId=? AND isDemo=1").run(userId);
    db.query("DELETE FROM investment_trades WHERE userId=? AND investmentId IN (SELECT id FROM investments WHERE userId=? AND isDemo=1)").run(userId, userId);
    db.query("DELETE FROM investments WHERE userId=? AND isDemo=1").run(userId);
    db.query("DELETE FROM day_trades WHERE userId=? AND isDemo=1").run(userId);
    db.query("DELETE FROM reminders WHERE userId=? AND isDemo=1").run(userId);
    db.query("DELETE FROM budgets WHERE userId=? AND isDemo=1").run(userId);
    db.query("DELETE FROM transactions WHERE userId=? AND isDemo=1").run(userId);
    db.query("DELETE FROM categories WHERE userId=? AND isDemo=1 AND id NOT IN (SELECT categoryId FROM transactions WHERE userId=? AND categoryId IS NOT NULL)").run(userId, userId);
    // keep a demo account as a normal account if a real record still uses it
    db.query("UPDATE accounts SET isDemo=0 WHERE userId=? AND isDemo=1 AND (id IN (SELECT accountId FROM transactions WHERE userId=?) OR id IN (SELECT toAccountId FROM transactions WHERE userId=? AND toAccountId IS NOT NULL) OR id IN (SELECT accountId FROM reminders WHERE userId=? AND accountId IS NOT NULL))")
      .run(userId, userId, userId, userId);
    db.query("DELETE FROM accounts WHERE userId=? AND isDemo=1").run(userId);
    return json({ ok: true });
  }

  // Export
  if (path === "/api/export" && method === "GET") {
    const data = {
      accounts: db.query("SELECT * FROM accounts WHERE userId=?").all(userId),
      categories: db.query("SELECT * FROM categories WHERE userId=?").all(userId),
      transactions: db.query("SELECT * FROM transactions WHERE userId=?").all(userId),
      bills: db.query("SELECT id,title,category,merchant,billDate,amount,fileType,extractedText,transactionId,isDemo,createdAt FROM bills WHERE userId=?").all(userId),
      budgets: db.query("SELECT * FROM budgets WHERE userId=?").all(userId),
      reminders: db.query("SELECT * FROM reminders WHERE userId=?").all(userId),
      investments: db.query("SELECT * FROM investments WHERE userId=?").all(userId),
      investment_trades: db.query("SELECT * FROM investment_trades WHERE userId=?").all(userId),
      mtf_positions: db.query("SELECT * FROM mtf_positions WHERE userId=?").all(userId),
      mtf_repayments: db.query("SELECT * FROM mtf_repayments WHERE userId=?").all(userId),
      day_trades: db.query("SELECT * FROM day_trades WHERE userId=?").all(userId),
      targets: db.query("SELECT * FROM targets WHERE userId=?").all(userId),
      allocations: db.query("SELECT * FROM allocations WHERE userId=?").all(userId),
      wealth_snapshots: db.query("SELECT * FROM wealth_snapshots WHERE userId=?").all(userId),
    };
    return json(data);
  }

  // Import
  if (path === "/api/import" && method === "POST") {
    const b = await readJson(req);
    if (!b) return badRequest("Invalid body");
    // delete existing user data
    const bills = db.query("SELECT filePath FROM bills WHERE userId=?").all(userId) as any[];
    for (const x of bills) try { if (existsSync(x.filePath)) unlinkSync(x.filePath); } catch {}
    db.query("DELETE FROM bills WHERE userId=?").run(userId);
    db.query("DELETE FROM reminders WHERE userId=?").run(userId);
    db.query("DELETE FROM budgets WHERE userId=?").run(userId);
    db.query("DELETE FROM transactions WHERE userId=?").run(userId);
    db.query("DELETE FROM accounts WHERE userId=?").run(userId);
    db.query("DELETE FROM categories WHERE userId=?").run(userId);
    db.query("DELETE FROM investment_trades WHERE userId=?").run(userId);
    db.query("DELETE FROM investments WHERE userId=?").run(userId);
    db.query("DELETE FROM mtf_repayments WHERE userId=?").run(userId);
    db.query("DELETE FROM mtf_positions WHERE userId=?").run(userId);
    db.query("DELETE FROM day_trades WHERE userId=?").run(userId);
    db.query("DELETE FROM targets WHERE userId=?").run(userId);
    db.query("DELETE FROM allocations WHERE userId=?").run(userId);
    db.query("DELETE FROM wealth_snapshots WHERE userId=?").run(userId);
    // insert accounts mapping
    const accMap = new Map();
    for (const a of b.accounts || []) {
      const ins = db.query("INSERT INTO accounts (userId,name,type,openingBalance,isDemo,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)").run(
        userId, a.name, a.type, a.openingBalance, a.isDemo || 0, a.createdAt || new Date().toISOString(), a.updatedAt || new Date().toISOString()
      );
      accMap.set(a.id, Number(ins.lastInsertRowid));
    }
    const catMap = new Map();
    for (const c of b.categories || []) {
      const ins = db.query("INSERT INTO categories (userId,name,kind,isDefault,isDemo,createdAt) VALUES (?,?,?,?,?,?)").run(
        userId, c.name, c.kind, c.isDefault || 0, c.isDemo || 0, c.createdAt || new Date().toISOString()
      );
      catMap.set(c.id, Number(ins.lastInsertRowid));
    }
    for (const t of b.transactions || []) {
      db.query(`INSERT INTO transactions (userId,date,type,amount,categoryId,paymentMethod,accountId,toAccountId,merchant,description,reference,notes,isDemo,createdAt,updatedAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        userId, t.date, t.type, t.amount, t.categoryId ? catMap.get(t.categoryId) ?? null : null, t.paymentMethod,
        accMap.get(t.accountId), t.toAccountId ? accMap.get(t.toAccountId) : null,
        t.merchant, t.description, t.reference, t.notes, t.isDemo || 0,
        t.createdAt || new Date().toISOString(), t.updatedAt || new Date().toISOString()
      );
    }
    for (const r of b.reminders || []) {
      db.query(`INSERT INTO reminders (userId,title,category,amount,accountId,frequency,dueDate,remindDaysBefore,paid,notes,isDemo,createdAt,updatedAt,kind)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        userId, r.title, r.category, r.amount, r.accountId ? accMap.get(r.accountId) : null, r.frequency, r.dueDate, r.remindDaysBefore, r.paid, r.notes, r.isDemo || 0,
        r.createdAt || new Date().toISOString(), r.updatedAt || new Date().toISOString(), r.kind || "Bill"
      );
    }
    for (const bd of b.budgets || []) {
      db.query("INSERT INTO budgets (userId,month,year,category,limitAmount,isDemo,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?)").run(
        userId, bd.month, bd.year, bd.category, bd.limitAmount, bd.isDemo || 0,
        bd.createdAt || new Date().toISOString(), bd.updatedAt || new Date().toISOString()
      );
    }
    // investments and trades
    const invMap = new Map();
    for (const inv of b.investments || []) {
      const ins = db.query("INSERT INTO investments (userId,assetType,symbol,name,quantity,avgPrice,currentPrice,notes,isDemo,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?)").run(
        userId, inv.assetType || "Stock", inv.symbol, inv.name, inv.quantity || 0, inv.avgPrice || 0, inv.currentPrice || 0, inv.notes, inv.isDemo || 0,
        inv.createdAt || new Date().toISOString(), inv.updatedAt || new Date().toISOString()
      );
      invMap.set(inv.id, Number(ins.lastInsertRowid));
    }
    for (const t of b.investment_trades || []) {
      const newInv = invMap.get(t.investmentId);
      if (!newInv) continue;
      db.query("INSERT INTO investment_trades (userId,investmentId,date,txnType,quantity,price,amount,charges,ratio,realizedPl,notes,createdAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)").run(
        userId, newInv, t.date, t.txnType, t.quantity || 0, t.price || 0, t.amount || 0, t.charges || 0, t.ratio ?? null, t.realizedPl || 0, t.notes, t.createdAt || new Date().toISOString()
      );
    }
    for (const p of b.mtf_positions || []) {
      db.query("INSERT INTO mtf_positions (userId,symbol,name,quantity,buyPrice,ownContribution,borrowedAmount,interestRate,openedDate,currentPrice,status,sellPrice,closedDate,notes,isDemo,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
        userId, p.symbol, p.name, p.quantity || 0, p.buyPrice || 0, p.ownContribution || 0, p.borrowedAmount || 0, p.interestRate || 0, p.openedDate, p.currentPrice || 0,
        p.status || "Open", p.sellPrice ?? null, p.closedDate ?? null, p.notes, p.isDemo || 0, p.createdAt || new Date().toISOString(), p.updatedAt || new Date().toISOString()
      );
    }
    for (const t of b.day_trades || []) {
      db.query("INSERT INTO day_trades (userId,symbol,side,quantity,entryPrice,exitPrice,entryDate,exitDate,brokerage,taxes,otherCharges,notes,isDemo,createdAt,updatedAt,segment,strategy,contractNote) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
        userId, t.symbol, t.side || "Long", t.quantity || 0, t.entryPrice || 0, t.exitPrice ?? null, t.entryDate, t.exitDate ?? null, t.brokerage || 0, t.taxes || 0, t.otherCharges || 0, t.notes, t.isDemo || 0,
        t.createdAt || new Date().toISOString(), t.updatedAt || new Date().toISOString(), t.segment || "Intraday", t.strategy || null, t.contractNote || null
      );
    }
    for (const tg of b.targets || []) {
      db.query("INSERT INTO targets (userId,kind,amount) VALUES (?,?,?)").run(userId, tg.kind, tg.amount || 0);
    }
    for (const al of b.allocations || []) {
      db.query("INSERT OR IGNORE INTO allocations (userId,name,kind,percent) VALUES (?,?,?,?)").run(userId, al.name, al.kind || "Other", al.percent || 0);
    }
    for (const sn of b.wealth_snapshots || []) {
      db.query("INSERT OR IGNORE INTO wealth_snapshots (userId,date,netWorth,assets,liabilities,investments,cash) VALUES (?,?,?,?,?,?,?)").run(userId, sn.date, sn.netWorth || 0, sn.assets || 0, sn.liabilities || 0, sn.investments || 0, sn.cash || 0);
    }
    // bills without files
    for (const bl of b.bills || []) {
      db.query(`INSERT INTO bills (userId,title,category,merchant,billDate,amount,filePath,fileType,extractedText,transactionId,isDemo,createdAt)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        userId, bl.title, bl.category, bl.merchant, bl.billDate, bl.amount, bl.filePath || "", bl.fileType || "application/octet-stream", bl.extractedText, bl.transactionId, bl.isDemo || 0,
        bl.createdAt || new Date().toISOString()
      );
    }
    return json({ ok: true });
  }

  // Account deletion
  if (path === "/api/account" && method === "DELETE") {
    const bills = db.query("SELECT filePath FROM bills WHERE userId=?").all(userId) as any[];
    for (const b of bills) try { if (existsSync(b.filePath)) unlinkSync(b.filePath); } catch {}
    db.query("DELETE FROM users WHERE id=?").run(userId);
    return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(secure) });
  }

  // AI assistant query (answers only from stored data)
  if (path === "/api/ai" && method === "POST") {
    const b = await readJson(req);
    const qtext = String(b?.question || "").toLowerCase().trim();
    const fmt = (n: number) => "₹" + Math.round(Number(n || 0)).toLocaleString("en-IN");
    const txs = db.query(`SELECT t.*, c.name as categoryName, a.name as accountName
      FROM transactions t LEFT JOIN categories c ON c.id=t.categoryId LEFT JOIN accounts a ON a.id=t.accountId
      WHERE t.userId=? ORDER BY t.date DESC`).all(userId) as any[];
    const accounts = allAccountBalances(userId);
    const mods = getModuleSummaries(userId);
    const inv = mods.investments;
    const mtf = mods.mtf;
    const dt = mods.dayTrading;
    const plan = mods.planning;
    const pad = (n: number) => String(n).padStart(2, "0");
    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10);
    // Period detection
    let from = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
    let to = todayStr;
    let periodLabel = "this month";
    if (/last month|previous month/.test(qtext)) {
      const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      from = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`;
      const ld = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      to = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(ld)}`; periodLabel = "last month";
    } else if (/this year|financial year|\bfy\b/.test(qtext)) {
      from = `${now.getFullYear()}-01-01`; periodLabel = "this year";
    } else if (/last year/.test(qtext)) {
      from = `${now.getFullYear() - 1}-01-01`; to = `${now.getFullYear() - 1}-12-31`; periodLabel = "last year";
    } else if (/last week/.test(qtext)) {
      const d = new Date(now.getTime() - 7 * 86400000);
      from = d.toISOString().slice(0, 10); periodLabel = "the last 7 days";
    }
    const periodTx = txs.filter((t) => t.date >= from && t.date <= to);
    const income = periodTx.filter((t) => t.type === "Income" || t.type === "Refund").reduce((s, t) => s + Number(t.amount), 0);
    const expense = periodTx.filter((t) => t.type === "Expense").reduce((s, t) => s + Number(t.amount), 0);
    const savedAmt = income - expense;
    const catTotals: Record<string, number> = {};
    for (const t of periodTx.filter((t) => t.type === "Expense")) {
      const c = t.categoryName || "Uncategorized";
      catTotals[c] = (catTotals[c] || 0) + Number(t.amount);
    }
    const catSorted = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);
    const topCat = catSorted[0];
    // Wealth
    let assets = 0, liabilities = 0;
    for (const a of accounts as any[]) {
      const bal = Number(a.balance || 0);
      if (a.type === "Loan account") { liabilities += Math.max(0, -bal); if (bal > 0) assets += bal; }
      else if (bal >= 0) assets += bal; else liabilities += -bal;
    }
    assets += inv.value + mtf.equity;
    const netWorth = assets - liabilities;
    const cats = db.query("SELECT name FROM categories WHERE userId=?").all(userId) as any[];
    const mentionedCat = cats.map((c) => String(c.name)).filter((n) => {
      const l = n.toLowerCase();
      const firstTok = l.split(/[^a-z]+/).filter((w) => w.length >= 4)[0] || "";
      return qtext.includes(l) || (firstTok && qtext.includes(firstTok));
    }).sort((a, b) => b.length - a.length)[0];
    const help = "I answer from your saved records only. Try: What is my net worth? How much did I spend this month? How much did I spend on food? Show my top expenses. What is my portfolio worth? How is my day trading? What is my MTF outstanding? Which budgets are over? Which bills are due?" ;
    let answer = "";
    if (!qtext) answer = help;
    else if (/net ?worth|networth/.test(qtext)) {
      const parts = [];
      const cashBank = accounts.filter((a: any) => a.type !== "Credit card" && a.type !== "Loan account").reduce((s: number, a: any) => s + Number(a.balance || 0), 0);
      parts.push(`cash and bank ${fmt(cashBank)}`);
      if (inv.value > 0) parts.push(`investments ${fmt(inv.value)}`);
      if (mtf.equity > 0) parts.push(`MTF equity ${fmt(mtf.equity)}`);
      answer = `Your net worth is ${fmt(netWorth)}. Assets ${fmt(assets)} minus liabilities ${fmt(liabilities)} (credit card and loans). Includes ${parts.join(", ")}. Changes are recorded daily on the dashboard.`;
    } else if (/duplicate/.test(qtext)) {
      const seen = new Set(); const dups: any[] = [];
      for (const t of txs) { const key = `${t.date}|${t.amount}|${t.type}|${t.merchant || ""}|${t.description || ""}`; if (seen.has(key)) dups.push(t); else seen.add(key); }
      answer = dups.length ? `Possible duplicates: ` + dups.slice(0, 10).map((t) => `${t.date} ${fmt(t.amount)} ${t.merchant || t.description || ""}`.trim()).join("; ") : "No duplicate transactions found.";
    } else if (/above\s*₹?\s*[\d,]+/.test(qtext)) {
      const m = qtext.match(/above\s*₹?\s*([\d,]+)/);
      const amt = Number((m?.[1] || "0").replace(/,/g, ""));
      const found = txs.filter((t) => Number(t.amount) >= amt).slice(0, 20);
      answer = found.length ? `Found ${found.length} transaction(s) at or above ${fmt(amt)}: ` + found.map((t) => `${t.date} ${fmt(t.amount)} ${t.merchant || t.description || ""}`.trim()).join("; ") : `No transactions at or above ${fmt(amt)}.`;
    } else if (mentionedCat && /(spend|spent|paid|expense|cost|how much)/.test(qtext)) {
      const total = periodTx.filter((t) => t.type === "Expense" && (t.categoryName || "Uncategorized") === mentionedCat).reduce((s, t) => s + Number(t.amount), 0);
      answer = `You spent ${fmt(total)} on ${mentionedCat} ${periodLabel}. Total expenses ${periodLabel}: ${fmt(expense)}.`;
    } else if (/compare/.test(qtext)) {
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const pr = monthRange(prev);
      const ptx = txs.filter((t) => t.date >= pr.first && t.date <= pr.last);
      const pInc = ptx.filter((t) => t.type === "Income" || t.type === "Refund").reduce((s, t) => s + Number(t.amount), 0);
      const pExp = ptx.filter((t) => t.type === "Expense").reduce((s, t) => s + Number(t.amount), 0);
      const cur = monthRange();
      const cInc = txs.filter((t) => t.date >= cur.first && t.date <= cur.last && (t.type === "Income" || t.type === "Refund")).reduce((s, t) => s + Number(t.amount), 0);
      const cExp = txs.filter((t) => t.date >= cur.first && t.date <= cur.last && t.type === "Expense").reduce((s, t) => s + Number(t.amount), 0);
      answer = `This month: income ${fmt(cInc)}, expenses ${fmt(cExp)}. Last month: income ${fmt(pInc)}, expenses ${fmt(pExp)}.`;
    } else if (/biggest|largest|top expense|highest expense/.test(qtext)) {
      const big = [...periodTx].filter((t) => t.type === "Expense").sort((a, b) => Number(b.amount) - Number(a.amount)).slice(0, 5);
      answer = big.length ? `Biggest expenses ${periodLabel}: ` + big.map((t) => `${fmt(t.amount)} ${t.merchant || t.description || t.categoryName || ""}`.trim()).join("; ") : `No expenses recorded ${periodLabel}.`;
    } else if (/portfolio|investment|holding|stock|mutual|equity|gold|sip|etf/.test(qtext) && !/broker|trading|intraday|\bf&o\b/.test(qtext)) {
      const tops = inv.holdings.slice(0, 5).map((h: any) => `${h.symbol} ${fmt(h.value)}`).join(", ");
      answer = inv.holdings.length
        ? `Your investments are worth ${fmt(inv.value)} (invested ${fmt(inv.invested)}). Unrealised P/L ${fmt(inv.unrealizedPl)} (${Number(inv.unrealizedPct || 0).toFixed(2)}%), realised P/L ${fmt(inv.realizedPl)}, dividends ${fmt(inv.dividends)}. Top holdings: ${tops}.`
        : "You have no holdings recorded yet.";
    } else if (/dividend/.test(qtext)) {
      const list = db.query("SELECT t.date, t.amount, i.symbol FROM investment_trades t JOIN investments i ON i.id=t.investmentId WHERE t.userId=? AND t.txnType='Dividend' ORDER BY t.date DESC LIMIT 5").all(userId) as any[];
      answer = `Total dividends recorded: ${fmt(inv.dividends)}.` + (list.length ? " Recent: " + list.map((d) => `${d.date} ${d.symbol} ${fmt(d.amount)}`).join("; ") + "." : "");
    } else if (/\bmtf\b|margin|borrowed|borrow/.test(qtext)) {
      answer = `MTF: ${mtf.openCount} open position(s), borrowed outstanding ${fmt(mtf.outstanding)}, accrued interest ${fmt(mtf.accruedInterest)}, profit or loss ${fmt(mtf.pl)}, own contribution ${fmt(mtf.ownContribution)}.`;
    } else if (/trading|intraday|day trade|f&o|options|futures/.test(qtext)) {
      answer = `Day trading: ${dt.closedCount} closed trade(s) of ${dt.total}. Net P/L after charges ${fmt(dt.netPl)}, gross ${fmt(dt.grossPl)}, charges ${fmt(dt.charges)}, win rate ${Number(dt.winRate || 0).toFixed(1)}%.`;
    } else if (/budget/.test(qtext)) {
      const b = plan.budgetStatus;
      if (!b.length) answer = "You have no budgets set.";
      else {
        const over = b.filter((x: any) => x.pct >= 100);
        answer = `Budget status: ` + b.map((x: any) => `${x.category} ${fmt(x.spent)} of ${fmt(x.limitAmount)} (${Number(x.pct).toFixed(0)}%)`).join("; ") + "." + (over.length ? ` Over limit: ${over.map((x: any) => x.category).join(", ")}.` : " All within limit.");
      }
    } else if (/bill|due|upcoming|reminder|emi|insurance|subscription/.test(qtext)) {
      const ups = db.query("SELECT title, amount, dueDate, kind, frequency FROM reminders WHERE userId=? AND paid=0 ORDER BY dueDate ASC LIMIT 8").all(userId) as any[];
      answer = ups.length ? `Upcoming payments: ` + ups.map((r) => `${r.dueDate} ${r.title}${r.amount != null ? " " + fmt(r.amount) : ""} (${r.kind || "Bill"})`).join("; ") + "." : "No unpaid reminders.";
    } else if (/loan|credit card|liability|debt/.test(qtext)) {
      const cc = accounts.filter((a: any) => a.type === "Credit card").map((a: any) => `${a.name} ${fmt(Math.max(0, -Number(a.balance || 0)))}`);
      const loans = accounts.filter((a: any) => a.type === "Loan account").map((a: any) => `${a.name} ${fmt(Math.max(0, -Number(a.balance || 0)))}`);
      answer = `Liabilities: credit cards ${cc.length ? cc.join(", ") : "none"}; loans ${loans.length ? loans.join(", ") : "none"}. Total liabilities ${fmt(liabilities)}.`;
    } else if (/balance|bank|account|cash|how much money|money do i have|available/.test(qtext)) {
      const list = accounts.map((a: any) => `${a.name} (${a.type}) ${fmt(a.balance)}`);
      answer = list.length ? `Account balances: ${list.join("; ")}. Total available (without credit cards and loans): ${fmt(accounts.filter((a: any) => a.type !== "Credit card" && a.type !== "Loan account").reduce((s: number, a: any) => s + Number(a.balance || 0), 0))}.` : "You have no accounts yet.";
    } else if (/save|saved|saving/.test(qtext)) {
      const rate = income > 0 ? (savedAmt / income) * 100 : 0;
      answer = `You saved ${fmt(savedAmt)} ${periodLabel} (income ${fmt(income)} minus expenses ${fmt(expense)}). Savings rate ${rate.toFixed(1)}%.`;
    } else if (/income|earn|salary|earned/.test(qtext)) {
      answer = `Your income ${periodLabel} is ${fmt(income)} (including refunds).`;
    } else if (/spend|spent|expense|where.*money|went/.test(qtext)) {
      answer = `You spent ${fmt(expense)} ${periodLabel}. ` + (catSorted.length ? `Top categories: ` + catSorted.slice(0, 3).map(([c, v]) => `${c} ${fmt(v)}`).join(", ") + "." : "No expenses recorded.");
    } else if (/summar|overview|how am i doing|report/.test(qtext)) {
      answer = `${periodLabel[0].toUpperCase() + periodLabel.slice(1)}: income ${fmt(income)}, expenses ${fmt(expense)}, savings ${fmt(savedAmt)}. Net worth ${fmt(netWorth)}. Top category: ${topCat ? topCat[0] : "none"}. Investments ${fmt(inv.value)}, day trading net P/L ${fmt(dt.netPl)}.`;
    } else {
      answer = help;
    }
    return json({ answer });
  }

  return null;
}
