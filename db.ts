import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export const DATA_DIR = process.env.APEX_DATA_DIR || "./data";
mkdirSync(DATA_DIR, { recursive: true });
mkdirSync(join(DATA_DIR, "uploads"), { recursive: true });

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

  CREATE TABLE IF NOT EXISTS investments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    assetType TEXT NOT NULL DEFAULT 'Stock',
    symbol TEXT NOT NULL,
    name TEXT,
    quantity REAL NOT NULL DEFAULT 0,
    avgPrice REAL NOT NULL DEFAULT 0,
    currentPrice REAL NOT NULL DEFAULT 0,
    notes TEXT,
    isDemo INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS investment_trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    investmentId INTEGER NOT NULL,
    date TEXT NOT NULL,
    txnType TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 0,
    price REAL NOT NULL DEFAULT 0,
    amount REAL NOT NULL DEFAULT 0,
    charges REAL NOT NULL DEFAULT 0,
    ratio REAL,
    realizedPl REAL NOT NULL DEFAULT 0,
    notes TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(investmentId) REFERENCES investments(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS mtf_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    symbol TEXT NOT NULL,
    name TEXT,
    quantity REAL NOT NULL DEFAULT 0,
    buyPrice REAL NOT NULL DEFAULT 0,
    ownContribution REAL NOT NULL DEFAULT 0,
    borrowedAmount REAL NOT NULL DEFAULT 0,
    interestRate REAL NOT NULL DEFAULT 0,
    openedDate TEXT NOT NULL,
    currentPrice REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Open',
    sellPrice REAL,
    closedDate TEXT,
    notes TEXT,
    isDemo INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS mtf_repayments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    positionId INTEGER NOT NULL,
    date TEXT NOT NULL,
    amount REAL NOT NULL,
    notes TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(positionId) REFERENCES mtf_positions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS day_trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    symbol TEXT NOT NULL,
    side TEXT NOT NULL DEFAULT 'Long',
    quantity REAL NOT NULL DEFAULT 0,
    entryPrice REAL NOT NULL DEFAULT 0,
    exitPrice REAL,
    entryDate TEXT NOT NULL,
    exitDate TEXT,
    brokerage REAL NOT NULL DEFAULT 0,
    taxes REAL NOT NULL DEFAULT 0,
    otherCharges REAL NOT NULL DEFAULT 0,
    notes TEXT,
    screenshot TEXT,
    screenshotType TEXT,
    isDemo INTEGER NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS targets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    kind TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(userId, kind),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    action TEXT NOT NULL,
    entity TEXT NOT NULL,
    entityId INTEGER,
    details TEXT,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS allocations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'expense',
    percent REAL NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(userId, name),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS wealth_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER NOT NULL,
    date TEXT NOT NULL,
    netWorth REAL NOT NULL,
    assets REAL NOT NULL,
    liabilities REAL NOT NULL,
    investments REAL NOT NULL DEFAULT 0,
    cash REAL NOT NULL DEFAULT 0,
    createdAt TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(userId, date),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_prefs (
    userId INTEGER PRIMARY KEY,
    data TEXT NOT NULL DEFAULT '{}',
    updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(userId) REFERENCES users(id) ON DELETE CASCADE
  );
  `);

  // Safe column upgrades for existing databases (keeps all old data)
  ensureColumn("day_trades", "segment", "TEXT NOT NULL DEFAULT 'Intraday'");
  ensureColumn("day_trades", "strategy", "TEXT");
  ensureColumn("day_trades", "contractNote", "TEXT");
  ensureColumn("reminders", "kind", "TEXT NOT NULL DEFAULT 'Bill'");
  ensureColumn("investment_trades", "accountId", "INTEGER");
  ensureColumn("investment_trades", "transactionId", "INTEGER");
}

function ensureColumn(table: string, col: string, ddl: string) {
  const cols = db.query(`PRAGMA table_info(${table})`).all() as any[];
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
  }
}

migrate();

export function nowIso() {
  return new Date().toISOString();
}
