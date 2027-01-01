import { db } from "./db";

export const ACCOUNT_TYPES = [
  "Cash wallet",
  "Savings bank account",
  "Current bank account",
  "UPI wallet",
  "Credit card",
  "Loan account",
  "Digital wallet",
  "Other account",
];

export const PAYMENT_METHODS = [
  "Cash",
  "UPI",
  "Google Pay",
  "PhonePe",
  "Paytm",
  "Bank transfer",
  "Debit card",
  "Credit card",
  "Net banking",
];

export const DEFAULT_CATEGORIES = [
  { name: "Food & groceries", kind: "expense" },
  { name: "Shopping", kind: "expense" },
  { name: "Electricity", kind: "expense" },
  { name: "Mobile recharge", kind: "expense" },
  { name: "Internet", kind: "expense" },
  { name: "Rent", kind: "expense" },
  { name: "Travel", kind: "expense" },
  { name: "Fuel", kind: "expense" },
  { name: "Medical", kind: "expense" },
  { name: "Education", kind: "expense" },
  { name: "Entertainment", kind: "expense" },
  { name: "Subscriptions", kind: "expense" },
  { name: "Personal expenses", kind: "expense" },
  { name: "Family expenses", kind: "expense" },
  { name: "Other", kind: "expense" },
  { name: "Salary", kind: "income" },
  { name: "Freelance income", kind: "income" },
  { name: "Business income", kind: "income" },
  { name: "Dividends", kind: "income" },
  { name: "Interest", kind: "income" },
  { name: "Refunds", kind: "income" },
  { name: "Gifts", kind: "income" },
  { name: "Other income", kind: "income" },
];

export function seedCategories(userId: number) {
  const stmt = db.query("INSERT OR IGNORE INTO categories (userId, name, kind, isDefault) VALUES (?,?,?,1)");
  for (const c of DEFAULT_CATEGORIES) stmt.run(userId, c.name, c.kind);
}

export function accountBalance(accountId: number, userId: number): number {
  const acc = db.query("SELECT openingBalance, type FROM accounts WHERE id=? AND userId=?").get(accountId, userId) as any;
  if (!acc) return 0;
  let bal = Number(acc.openingBalance || 0);
  const txs = db
    .query("SELECT type, amount, accountId, toAccountId FROM transactions WHERE userId=? AND (accountId=? OR toAccountId=?)")
    .all(userId, accountId, accountId) as any[];
  for (const t of txs) {
    const amt = Number(t.amount);
    if (t.accountId === accountId) {
      if (t.type === "Income" || t.type === "Refund") bal += amt;
      else if (t.type === "Expense") bal -= amt;
      else if (t.type === "Transfer") bal -= amt;
    }
    if (t.toAccountId === accountId) {
      if (t.type === "Transfer") bal += amt;
    }
  }
  return bal;
}

export function allAccountBalances(userId: number) {
  const accounts = db.query("SELECT * FROM accounts WHERE userId=? ORDER BY id").all(userId) as any[];
  return accounts.map((a) => ({ ...a, balance: accountBalance(a.id, userId) }));
}

export function transactionTotals(userId: number, from?: string, to?: string) {
  let sql = "SELECT type, SUM(amount) as total FROM transactions WHERE userId=?";
  const params: any[] = [userId];
  if (from) { sql += " AND date >= ?"; params.push(from); }
  if (to) { sql += " AND date <= ?"; params.push(to); }
  sql += " GROUP BY type";
  const rows = db.query(sql).all(...params) as any[];
  const totals: Record<string, number> = { Income: 0, Expense: 0, Transfer: 0, Refund: 0 };
  for (const r of rows) totals[r.type] = Number(r.total || 0);
  return totals;
}

export function monthRange(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const first = `${y}-${m}-01`;
  const lastDay = new Date(y, date.getMonth() + 1, 0).getDate();
  const last = `${y}-${m}-${String(lastDay).padStart(2, "0")}`;
  return { first, last };
}

export function indianFinancialYear(date = new Date()) {
  const y = date.getFullYear();
  const m = date.getMonth(); // 0-based
  // Apr-Mar
  if (m >= 3) return `${y}-${String(y + 1).slice(2)}`;
  return `${y - 1}-${String(y).slice(2)}`;
}
