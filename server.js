/* ApexBooks API — email accounts and ledger sync.
 *
 * Env:
 *   DATABASE_URL  postgres connection string (injected by LeafCloud)
 *   APP_SECRET    long random string used to sign session tokens
 *   ALLOW_ORIGIN  comma-separated origins allowed to call this API
 *   PORT          defaults to 8080
 */
import http from 'node:http';
import crypto from 'node:crypto';
import pg from 'pg';

const { Pool } = pg;
const PORT = Number(process.env.PORT || 8080);
const SECRET = process.env.APP_SECRET || '';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const TOKENINFO = process.env.GOOGLE_TOKENINFO_URL || 'https://oauth2.googleapis.com/tokeninfo';
const ORIGINS = (process.env.ALLOW_ORIGIN || 'https://apexbooks-finance.leafcloud.app,http://127.0.0.1:8128')
  .split(',').map((s) => s.trim()).filter(Boolean);

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
if (!SECRET || SECRET.length < 24) throw new Error('APP_SECRET must be at least 24 characters');

/* pg reads sslmode/sslrootcert straight from the URL, and LeafCloud hands out
   `sslrootcert=system`, which pg treats as a literal file name. Strip both and
   turn TLS on explicitly instead. */
const dbUrl = new URL(process.env.DATABASE_URL);
dbUrl.searchParams.delete('sslmode');
dbUrl.searchParams.delete('sslrootcert');
const pool = new Pool({
  connectionString: dbUrl.toString(),
  max: 4,
  ssl: process.env.PGSSL === 'off' ? false : { rejectUnauthorized: false },
  /* Never let a request hang on a blackholed connection: fail fast and say why. */
  connectionTimeoutMillis: 8000,
  statement_timeout: 10000,
  idleTimeoutMillis: 10000,
});

/* ---------- helpers ---------- */
const b64url = (buf) => Buffer.from(buf).toString('base64url');
const hash = (value, salt) => crypto.scryptSync(String(value), salt, 64).toString('hex');
const newSalt = () => crypto.randomBytes(16).toString('hex');
const same = (a, b) => {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const normEmail = (e) => String(e || '').trim().toLowerCase();

function signToken(userId) {
  const payload = b64url(JSON.stringify({ uid: userId, exp: Date.now() + 30 * 24 * 3600 * 1000 }));
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function readToken(req) {
  const raw = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  const expect = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  if (!same(sig, expect)) return null;
  try {
    const body = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (!body.exp || body.exp < Date.now()) return null;
    return body.uid;
  } catch { return null; }
}

const attempts = new Map();
function limited(ip) {
  const now = Date.now();
  const slot = attempts.get(ip) || { n: 0, at: now };
  if (now - slot.at > 60_000) { slot.n = 0; slot.at = now; }
  slot.n += 1;
  attempts.set(ip, slot);
  return slot.n > 20;
}

function cors(req, res) {
  const origin = req.headers.origin || '';
  if (ORIGINS.includes(origin) || ORIGINS.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', origin || ORIGINS[0]);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  res.setHeader('Access-Control-Max-Age', '86400');
}

const send = (res, code, obj) => {
  const body = obj == null ? '' : JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(body);
};

const readBody = (req) => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', (c) => {
    size += c.length;
    if (size > 3_000_000) { reject(new Error('Payload too large')); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => {
    try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); }
     catch { reject(Object.assign(new Error('Invalid JSON'), { code: 400 })); }
  });
  req.on('error', reject);
});

/* ---------- routes ---------- */
async function signup(body) {
  const email = normEmail(body.email);
  const password = String(body.password || '');
  const name = String(body.name || '').trim().slice(0, 80);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email)) throw Object.assign(new Error('Enter a valid email'), { code: 400 });
  if (password.length < 8) throw Object.assign(new Error('Use at least 8 characters for the password'), { code: 400 });

  const exists = await pool.query('select 1 from users where email = $1', [email]);
  if (exists.rowCount) throw Object.assign(new Error('An account with this email already exists'), { code: 409 });

  const salt = newSalt();
  const { rows } = await pool.query(
    `insert into users (email, name, pass_hash, pass_salt)
     values ($1,$2,$3,$4) returning id, email, name`,
    [email, name, hash(password, salt), salt],
  );
  const user = rows[0];
  await pool.query('insert into ledgers (user_id, data) values ($1, $2)', [user.id, JSON.stringify({})]);
  await pool.query('update users set last_seen_at = now() where id = $1', [user.id]);
  return { token: signToken(user.id), user: { id: user.id, email: user.email, name: user.name, is_admin: false } };
}

async function login(body) {
  const email = normEmail(body.email);
  const password = String(body.password || '');
  const { rows } = await pool.query('select * from users where email = $1', [email]);
  if (!rows.length || !same(hash(password, rows[0].pass_salt), rows[0].pass_hash)) {
    throw Object.assign(new Error('Email or password is incorrect'), { code: 401 });
  }
  const user = rows[0];
  if (user.disabled) throw Object.assign(new Error('This account has been disabled'), { code: 403 });
  await pool.query('update users set last_seen_at = now() where id = $1', [user.id]);
  const fresh = await promoteIfAdmin(user);
  return { token: signToken(fresh.id), user: { id: fresh.id, email: fresh.email, name: fresh.name, is_admin: !!fresh.is_admin } };
}

/* Google sign-in: the browser gets an ID token from Google Identity Services and posts it here.
   Google itself validates the signature; we only assert it was minted for this client. */
async function googleLogin(credential) {
  if (!GOOGLE_CLIENT_ID) throw Object.assign(new Error('Google sign-in is not configured'), { code: 501 });
  if (!credential) throw Object.assign(new Error('Missing Google credential'), { code: 400 });

  const res = await fetch(`${TOKENINFO}?id_token=${encodeURIComponent(credential)}`);
  if (!res.ok) throw Object.assign(new Error('Google could not verify that sign-in'), { code: 401 });
  const info = await res.json();

  if (info.aud !== GOOGLE_CLIENT_ID) throw Object.assign(new Error('That token was issued for another app'), { code: 401 });
  if (info.email_verified !== true && info.email_verified !== 'true') {
    throw Object.assign(new Error('Google has not verified that email'), { code: 401 });
  }

  const email = normEmail(info.email);
  if (!email) throw Object.assign(new Error('Google did not return an email'), { code: 400 });

  let { rows } = await pool.query('select * from users where email = $1', [email]);
  let user = rows[0];
  if (!user) {
    const salt = newSalt();
    const throwaway = crypto.randomBytes(32).toString('hex');
    const inserted = await pool.query(
      `insert into users (email, name, pass_hash, pass_salt, provider) values ($1,$2,$3,$4,'google') returning *`,
      [email, String(info.name || '').slice(0, 80), hash(throwaway, salt), salt],
    );
    user = inserted.rows[0];
    await pool.query('insert into ledgers (user_id, data) values ($1, $2)', [user.id, JSON.stringify({})]);
  }
  if (user.disabled) throw Object.assign(new Error('This account has been disabled'), { code: 403 });
  await pool.query('update users set last_seen_at = now() where id = $1', [user.id]);
  const fresh = await promoteIfAdmin(user);
  return { token: signToken(fresh.id), user: { id: fresh.id, email: fresh.email, name: fresh.name, is_admin: !!fresh.is_admin } };
}

async function changePassword(uid, current, next) {
  if (String(next || '').length < 8) throw Object.assign(new Error('Use at least 8 characters for the new password'), { code: 400 });
  const { rows } = await pool.query('select pass_hash, pass_salt from users where id = $1', [uid]);
  if (!rows.length || !same(hash(String(current || ''), rows[0].pass_salt), rows[0].pass_hash)) {
    throw Object.assign(new Error('Current password is incorrect'), { code: 401 });
  }
  const salt = newSalt();
  await pool.query('update users set pass_hash = $2, pass_salt = $3 where id = $1', [uid, hash(next, salt), salt]);
  return { ok: true };
}
async function getLedger(uid) {
  const { rows } = await pool.query('select data, updated_at from ledgers where user_id = $1', [uid]);
  if (!rows.length) return { data: null, updatedAt: null };
  return { data: rows[0].data, updatedAt: rows[0].updated_at };
}

async function putLedger(uid, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw Object.assign(new Error('Ledger must be an object'), { code: 400 });
  }
  await pool.query(
    `insert into ledgers (user_id, data, updated_at) values ($1,$2,now())
     on conflict (user_id) do update set data = excluded.data, updated_at = now()`,
    [uid, JSON.stringify(data)],
  );
  return { ok: true };
}

/* Admin access is decided by the database on every call, never by the client. */
/* Admins are configured by email in the environment, so a fresh sign-in is promoted
   automatically instead of needing a manual SQL edit. */
async function promoteIfAdmin(user) {
  if (!user || user.is_admin) return user;
  if (!ADMIN_EMAILS.includes(String(user.email).toLowerCase())) return user;
  await pool.query('update users set is_admin = true where id = $1', [user.id]);
  return { ...user, is_admin: true };
}
async function requireAdmin(req) {
  const uid = readToken(req);
  if (!uid) throw Object.assign(new Error('Sign in again'), { code: 401 });
  const { rows } = await pool.query('select id, email, is_admin from users where id = $1', [uid]);
  if (!rows.length || !rows[0].is_admin) throw Object.assign(new Error('Admins only'), { code: 403 });
  return rows[0];
}

const audit = (actor, action, target) => pool.query(
  'insert into admin_audit (actor, action, target) values ($1,$2,$3)',
  [actor, action, target],
);

const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url, 'http://localhost');
  const ip = req.socket.remoteAddress || 'unknown';


  try {
    if (url.pathname === '/healthz') return send(res, 200, { ok: true });

    if (req.method === 'POST' && url.pathname === '/auth/signup') {
      if (limited(ip)) return send(res, 429, { error: 'Too many attempts, wait a minute' });
      return send(res, 201, await signup(await readBody(req)));
    }

    if (req.method === 'POST' && url.pathname === '/auth/google') {
      if (limited(ip)) return send(res, 429, { error: 'Too many attempts, wait a minute' });
      const body = await readBody(req);
      return send(res, 200, await googleLogin(body.credential));
    }

    if (req.method === 'POST' && url.pathname === '/auth/login') {
      if (limited(ip)) return send(res, 429, { error: 'Too many attempts, wait a minute' });
      return send(res, 200, await login(await readBody(req)));
    }

    if (url.pathname === '/ledger') {
      const uid = readToken(req);
      if (!uid) return send(res, 401, { error: 'Sign in again' });

      if (url.pathname === '/ledger' && req.method === 'GET') return send(res, 200, await getLedger(uid));
      if (url.pathname === '/ledger' && req.method === 'PUT') {
        const body = await readBody(req);
        return send(res, 200, await putLedger(uid, body.data));
      }
    }

    if (url.pathname === '/auth/password' && req.method === 'POST') {
      const uid = readToken(req);
      if (!uid) return send(res, 401, { error: 'Sign in again' });
      const body = await readBody(req);
      return send(res, 200, await changePassword(uid, body.current, body.next));
    }

    if (url.pathname === '/auth/me' && req.method === 'GET') {
      const uid = readToken(req);
      if (!uid) return send(res, 401, { error: 'Sign in again' });
      const { rows } = await pool.query('select id, email, name from users where id = $1', [uid]);
      return send(res, 200, { user: rows[0] || null });
    }

    /* ---------- admin ---------- */
    if (url.pathname === '/admin/users' && req.method === 'GET') {
      const admin = await requireAdmin(req);
      const q = url.searchParams.get('q') || '';
      const { rows } = await pool.query(
        `select u.id, u.email, u.name, u.provider, u.created_at, u.last_seen_at,
                u.is_admin, u.disabled, l.updated_at,
                coalesce(jsonb_array_length(l.data->'transactions'), 0) as transactions,
                coalesce(jsonb_array_length(l.data->'accounts'), 0) as accounts,
                coalesce(jsonb_array_length(l.data->'holdings'), 0) as holdings,
                coalesce(pg_column_size(l.data), 0) as bytes
           from users u left join ledgers l on l.user_id = u.id
          where ($1 = '' or u.email ilike $2 or u.name ilike $2)
          order by u.created_at desc
          limit 500`,
        [String(q).trim(), `%${String(q).trim()}%`],
      );
      await audit(admin.email, 'list_users', q ? `q=${q}` : null);
      return send(res, 200, { users: rows });
    }

    const adminUserMatch = url.pathname.match(/^\/admin\/users\/([0-9a-f-]{36})$/);
    if (adminUserMatch) {
      const admin = await requireAdmin(req);
      const id = adminUserMatch[1];

      if (req.method === 'DELETE') {
        const del = await pool.query('delete from users where id = $1 returning email', [id]);
        if (!del.rowCount) return send(res, 404, { error: 'User not found' });
        await audit(admin.email, 'delete_user', del.rows[0].email);
        return send(res, 200, { ok: true });
      }

      if (req.method === 'PATCH') {
        const body = await readBody(req);
        const disabled = !!body.disabled;
        const upd = await pool.query('update users set disabled = $2 where id = $1 returning email', [id, disabled]);
        if (!upd.rowCount) return send(res, 404, { error: 'User not found' });
        await audit(admin.email, disabled ? 'disable_user' : 'enable_user', upd.rows[0].email);
        return send(res, 200, { ok: true, disabled });
      }

      /* Reading someone's ledger is audited, deliberately one user at a time. */
      const { rows } = await pool.query(
        `select u.id, u.email, u.name, u.provider, u.created_at, u.last_seen_at, u.is_admin, u.disabled,
                l.data, l.updated_at
           from users u left join ledgers l on l.user_id = u.id where u.id = $1`,
        [id],
      );
      if (!rows.length) return send(res, 404, { error: 'User not found' });
      await audit(admin.email, 'view_user', rows[0].email);
      return send(res, 200, { user: rows[0] });
    }

    if (url.pathname === '/admin/audit' && req.method === 'GET') {
      await requireAdmin(req);
      const { rows } = await pool.query(
        'select id, actor, action, target, at from admin_audit order by at desc limit 200',
      );
      return send(res, 200, { entries: rows });
    }

    return send(res, 404, { error: 'Not found' });
  } catch (err) {
    /* Only numeric 4xx/5xx codes are HTTP statuses; database errors carry strings like ENOENT. */
    const code = Number.isInteger(err.code) && err.code >= 400 && err.code <= 599 ? err.code : 500;
    if (code >= 500) console.error('api error:', err.message);
    return send(res, code, { error: err.message || 'Server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => console.log(`apexbooks api on ${PORT}`));