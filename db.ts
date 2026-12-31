import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const DATA_DIR = process.env.APEX_DATA_DIR || "./data";
const uid = typeof process.getuid === "function" ? process.getuid() : -1;
const gid = typeof process.getgid === "function" ? process.getgid() : -1;
console.log(`[apex] uid=${uid} gid=${gid} dataDir=${DATA_DIR} cwd=${process.cwd()}`);
try {
  const { readFileSync } = require("node:fs");
  console.log(`[apex] uid_map=${readFileSync("/proc/self/uid_map", "utf8").trim().replace(/\s+/g, " ")}`);
  console.log(`[apex] gid_map=${readFileSync("/proc/self/gid_map", "utf8").trim().replace(/\s+/g, " ")}`);
} catch (e: any) { console.log(`[apex] map read failed: ${e?.code}`); }
try {
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(join(DATA_DIR, "uploads"), { recursive: true });
} catch (e: any) {
  console.error(`[apex] mkdir failed: code=${e?.code} path=${e?.path} uid=${uid} gid=${gid}`);
  try {
    const { statSync } = require("node:fs");
    const st = statSync(DATA_DIR);
    console.error(`[apex] dataDir mode=${(st.mode & 0o777).toString(8)} uid=${st.uid} gid=${st.gid}`);
  } catch (e2: any) { console.error(`[apex] stat failed: ${e2?.code}`); }
  throw e;
}

export const db = new Database(join(DATA_DIR, "apexbooks.db"), { create: true });
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA foreign_keys = ON;");

export function migrate() {
  db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    passwordHash TEXT NOT NULL,
    name TEXT NOT NULL,
    securityQuestion TEXT,
    securityAnswerHash TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    userId INTEGER NOT NULL,
    expiresAt TEXT NOT NULL,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    openingBalance REAL NOT NULL DEFAULT 0,
    isDemo INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'expense',
    isDefault INTEGER NOT NULL DEFAULT 0,
    isDemo INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(userId, name),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    date TEXT NOT NULL,
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    categoryId INTEGER,
    paymentMethod TEXT NOT NULL,
    accountId INTEGER NOT NULL,
    toAccountId INTEGER,
    merchant TEXT,
    description TEXT,
    reference TEXT,
    notes TEXT,
    isDemo INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(categoryId) REFERENCES categories(id) ON DELETE SET NULL,
    FOREIGN KEY(accountId) REFERENCES accounts(id) ON DELETE RESTRICT,
    FOREIGN KEY(toAccountId) REFERENCES accounts(id) ON DELETE RESTRICT
  );

  CREATE TABLE IF NOT EXISTS bills (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    title TEXT NOT NULL,
    category TEXT,
    merchant TEXT,
    billDate TEXT,
    amount REAL,
    filePath TEXT NOT NULL,
    fileType TEXT NOT NULL,
    extractedText TEXT,
    transactionId INTEGER,
    isDemo INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(transactionId) REFERENCES transactions(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS budgets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    month INTEGER NOT NULL,
    year INTEGER NOT NULL,
    category TEXT NOT NULL,
    limitAmount REAL NOT NULL,
    isDemo INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(userId, month, year, category),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    title TEXT NOT NULL,
    category TEXT,
    amount REAL,
    accountId INTEGER,
    frequency TEXT NOT NULL DEFAULT 'once',
    dueDate TEXT NOT NULL,
    remindDaysBefore INTEGER NOT NULL DEFAULT 3,
    paid INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    isDemo INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(accountId) REFERENCES accounts(id) ON DELETE SET NULL
  );
  `);
}

migrate();

export function nowIso() {
  return new Date().toISOString();
}
