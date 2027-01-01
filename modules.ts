import { db } from "./db";
import { json, badRequest, notFound, toIsoDate } from "./utils";
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { safeExt, isSafeFilename, mimeForFile } from "./security";
import { allAccountBalances } from "./finance";

const UPLOAD_ROOT = join(process.env.APEX_DATA_DIR || "./data", "uploads");

function userDir(userId: number) {
  const dir = join(UPLOAD_ROOT, String(userId));
  mkdirSync(dir, { recursive: true });
  return dir;
}
const MAX_JSON = 1024 * 1024;
async function readJson(req: Request) {
  if (Number(req.headers.get("content-length") || 0) > MAX_JSON) return null;
  try {
    const text = await req.text();
    if (text.length > MAX_JSON) return null;
    return JSON.parse(text);
  } catch { return null; }
}
function q(url: URL, key: string) { return url.searchParams.get(key); }

export function logAudit(userId: number, action: string, entity: string, entityId: number | null, details: string) {
  try {
    db.query("INSERT INTO audit_logs (userId,action,entity,entityId,details) VALUES (?,?,?,?,?)").run(userId, action, entity, entityId, details);
  } catch {}
}

// ---------- Category suggestion ----------
const CATEGORY_RULES: [RegExp, string][] = [
  [/salary|payroll|sal cr/i, "Salary"],
  [/dividend/i, "Dividends"],
  [/interest|int cr/i, "Interest"],
  [/refund|reversal|cashback/i, "Refunds"],
  [/freelance/i, "Freelance income"],
  [/swiggy|zomato|restaurant|food|grocer|bigbasket|blinkit|zepto|dmart|d-mart|dominos|kfc/i, "Food & groceries"],
  [/amazon|flipkart|myntra|ajio|shopping|mall|store/i, "Shopping"],
  [/electric|power|bescom|tneb|mseb|bses|tata power|adani elec/i, "Electricity"],
  [/recharge|jio|airtel|vodafone|bsnl|\bvi\b/i, "Mobile recharge"],
  [/broadband|internet|wifi|fiber|airtel xstream|act fiber/i, "Internet"],
  [/rent|landlord/i, "Rent"],
  [/uber|ola|irctc|flight|hotel|travel|makemytrip|redbus|indigo|airlines/i, "Travel"],
  [/petrol|diesel|fuel|indian oil|bharat petroleum|hpcl|shell|fastag/i, "Fuel"],
  [/hospital|pharma|medical|clinic|doctor|apollo|medplus|lab/i, "Medical"],
  [/school|college|tuition|course|udemy|education|exam fee|coursera/i, "Education"],
  [/netflix|spotify|prime|hotstar|youtube|subscription|google one|icloud/i, "Subscriptions"],
  [/movie|cinema|pvr|inox|game|entertain|bookmyshow/i, "Entertainment"],
];

export function suggestCategory(text: string, kind: "income" | "expense" = "expense"): { name: string; id: number | null } {
  for (const [re, name] of CATEGORY_RULES) {
    if (re.test(text)) return { name, id: null };
  }
  return { name: kind === "income" ? "Other income" : "Other", id: null };
}

// ---------- Investments ----------
const ASSET_TYPES = ["Stock", "Mutual fund", "ETF", "Gold", "Silver", "InvIT", "Bond", "Fixed deposit", "Other"];
const TRADE_TYPES = ["Buy", "Sell", "SIP", "Dividend", "Bonus", "Split"];

// Find or create a category used by investment transactions
function invCategory(userId: number, name: string, kind: string): number | null {
  const row = db.query("SELECT id FROM categories WHERE userId=? AND name=?").get(userId, name) as any;
  if (row) return row.id;
  try {
    const ins = db.query("INSERT INTO categories (userId,name,kind,isDemo) VALUES (?,?,?,0)").run(userId, name, kind);
    return Number(ins.lastInsertRowid);
  } catch { return null; }
}

// Keep the linked transaction (money in / money out of the selected account) in step with a trade
export function syncTradeTransaction(tradeId: number) {
  try {
    const t = db.query("SELECT * FROM investment_trades WHERE id=?").get(tradeId) as any;
    if (!t) return;
    const inv = db.query("SELECT * FROM investments WHERE id=?").get(t.investmentId) as any;
    if (!inv) return;
    const oldTxId = t.transactionId ? Number(t.transactionId) : null;
    const acc = t.accountId ? db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(t.accountId, t.userId) as any : null;
    const q = Number(t.quantity || 0), p = Number(t.price || 0), ch = Number(t.charges || 0);
    let txType = "", amount = 0, categoryName = "", categoryKind = "";
    if (acc) {
      if (t.txnType === "Buy" || t.txnType === "SIP") { txType = "Expense"; amount = q * p + ch; categoryName = "Investments"; categoryKind = "expense"; }
      else if (t.txnType === "Sell") { txType = "Income"; amount = q * p - ch; categoryName = "Investments"; categoryKind = "income"; }
      else if (t.txnType === "Dividend") { txType = "Income"; amount = Number(t.amount || 0) - ch; categoryName = "Dividends"; categoryKind = "income"; }
    }
    if (!acc || amount <= 0) {
      if (oldTxId) db.query("DELETE FROM transactions WHERE id=? AND userId=?").run(oldTxId, t.userId);
      if (oldTxId) db.query("UPDATE investment_trades SET transactionId=NULL WHERE id=?").run(tradeId);
      return;
    }
    const categoryId = invCategory(t.userId, categoryName, categoryKind);
    const qtyText = q % 1 === 0 ? String(q) : String(Number(q.toFixed(4)));
    const desc = `${t.txnType} ${inv.symbol} ${qtyText} @ ${p}` + (ch ? ` (charges ${ch})` : "");
    if (oldTxId) {
      const exists = db.query("SELECT id FROM transactions WHERE id=? AND userId=?").get(oldTxId, t.userId) as any;
      if (exists) {
        db.query(
          `UPDATE transactions SET date=?,type=?,amount=?,categoryId=?,paymentMethod=?,accountId=?,toAccountId=NULL,merchant=?,description=?,isDemo=0,updatedAt=datetime('now') WHERE id=? AND userId=?`
        ).run(t.date, txType, amount, categoryId, "Bank transfer", t.accountId, inv.symbol, desc, oldTxId, t.userId);
        return;
      }
    }
    const ins = db.query(
      `INSERT INTO transactions (userId,date,type,amount,categoryId,paymentMethod,accountId,merchant,description,isDemo) VALUES (?,?,?,?,?,?,?,?,?,0)`
    ).run(t.userId, t.date, txType, amount, categoryId, "Bank transfer", t.accountId, inv.symbol, desc);
    db.query("UPDATE investment_trades SET transactionId=? WHERE id=?").run(Number(ins.lastInsertRowid), tradeId);
  } catch {}
}

function removeTradeTransaction(trade: any) {
  if (trade?.transactionId) {
    db.query("DELETE FROM transactions WHERE id=? AND userId=?").run(trade.transactionId, trade.userId);
  }
}

function rebuildHolding(invId: number) {
  const inv = db.query("SELECT * FROM investments WHERE id=?").get(invId) as any;
  if (!inv) return;
  const trades = db.query("SELECT * FROM investment_trades WHERE investmentId=? ORDER BY date ASC, id ASC").all(invId) as any[];
  let qty = 0, avg = 0;
  for (const t of trades) {
    const q = Number(t.quantity || 0), p = Number(t.price || 0), ch = Number(t.charges || 0);
    if (t.txnType === "Buy" || t.txnType === "SIP") {
      const total = qty * avg + q * p + ch;
      qty += q;
      avg = qty > 0 ? total / qty : 0;
      db.query("UPDATE investment_trades SET realizedPl=0 WHERE id=?").run(t.id);
    } else if (t.txnType === "Sell") {
      const rp = (p - avg) * q - ch;
      db.query("UPDATE investment_trades SET realizedPl=? WHERE id=?").run(rp, t.id);
      qty = Math.max(0, qty - q);
      if (qty <= 0) avg = 0;
    } else if (t.txnType === "Bonus") {
      const oldQty = qty;
      qty += q;
      avg = qty > 0 ? (oldQty * avg) / qty : 0;
      db.query("UPDATE investment_trades SET realizedPl=0 WHERE id=?").run(t.id);
    } else if (t.txnType === "Split") {
      const ratio = Number(t.ratio || 1) || 1;
      qty = qty * ratio;
      avg = ratio > 0 ? avg / ratio : avg;
      db.query("UPDATE investment_trades SET realizedPl=0 WHERE id=?").run(t.id);
    } else {
      db.query("UPDATE investment_trades SET realizedPl=0 WHERE id=?").run(t.id);
    }
  }
  db.query("UPDATE investments SET quantity=?, avgPrice=?, updatedAt=datetime('now') WHERE id=?").run(qty, avg, invId);
}

function investmentSummary(userId: number) {
  const holdings = db.query(
    `SELECT i.*, (i.quantity * i.avgPrice) as invested, (i.quantity * i.currentPrice) as value,
      (i.quantity * (i.currentPrice - i.avgPrice)) as unrealizedPl
     FROM investments i WHERE i.userId=? ORDER BY value DESC`
  ).all(userId) as any[];
  const mapped = holdings.map((h) => ({
    ...h,
    invested: Number(h.invested || 0),
    value: Number(h.value || 0),
    unrealizedPl: Number(h.unrealizedPl || 0),
    unrealizedPct: Number(h.invested) > 0 ? (Number(h.unrealizedPl) / Number(h.invested)) * 100 : 0,
  }));
  const invested = mapped.reduce((s, h) => s + h.invested, 0);
  const value = mapped.reduce((s, h) => s + h.value, 0);
  const unrealizedPl = value - invested;
  const realizedRow = db.query("SELECT COALESCE(SUM(realizedPl),0) as total FROM investment_trades WHERE userId=?").get(userId) as any;
  const divRow = db.query("SELECT COALESCE(SUM(amount),0) as total FROM investment_trades WHERE userId=? AND txnType='Dividend'").get(userId) as any;
  const allocationMap: Record<string, number> = {};
  for (const h of mapped) allocationMap[h.assetType] = (allocationMap[h.assetType] || 0) + h.value;
  return {
    holdings: mapped,
    invested,
    value,
    unrealizedPl,
    unrealizedPct: invested > 0 ? (unrealizedPl / invested) * 100 : 0,
    realizedPl: Number(realizedRow?.total || 0),
    dividends: Number(divRow?.total || 0),
    totalPl: unrealizedPl + Number(realizedRow?.total || 0),
    allocation: Object.entries(allocationMap).map(([assetType, total]) => ({ assetType, total })),
  };
}

// ---------- MTF ----------
function daysBetween(from: string, to: string) {
  const a = new Date(from + "T00:00:00").getTime();
  const b = new Date(to + "T00:00:00").getTime();
  return Math.max(0, Math.round((b - a) / 86400000));
}

function mtfSummary(userId: number) {
  const today = new Date().toISOString().slice(0, 10);
  const positions = db.query("SELECT * FROM mtf_positions WHERE userId=? ORDER BY status='Open' DESC, openedDate DESC").all(userId) as any[];
  const mapped = positions.map((p) => {
    const rep = db.query("SELECT COALESCE(SUM(amount),0) as total FROM mtf_repayments WHERE positionId=?").get(p.id) as any;
    const repaid = Number(rep?.total || 0);
    const borrowed = Number(p.borrowedAmount || 0);
    const outstanding = Math.max(0, borrowed - repaid);
    const endDate = p.status === "Open" ? today : (p.closedDate || today);
    const days = daysBetween(p.openedDate, endDate);
    const rate = Number(p.interestRate || 0);
    const accruedInterest = borrowed * (rate / 100) * (days / 365);
    const price = p.status === "Closed" && p.sellPrice != null ? Number(p.sellPrice) : Number(p.currentPrice || 0);
    const qty = Number(p.quantity || 0);
    const buyPrice = Number(p.buyPrice || 0);
    const value = price * qty;
    const pnl = (price - buyPrice) * qty - accruedInterest;
    const own = Number(p.ownContribution || 0);
    const alerts: string[] = [];
    if (p.status === "Open") {
      if (outstanding > 0 && own > 0 && accruedInterest > own * 0.05) alerts.push("Interest is above 5% of your own contribution");
      if (buyPrice > 0 && price > 0 && price < buyPrice * 0.9) alerts.push("Price is more than 10% below buy price");
      if (outstanding > 0) alerts.push(`Borrowed amount outstanding: ${outstanding.toFixed(2)}`);
      if (outstanding > 0 && own > 0 && outstanding > own * 1.5) alerts.push("Borrowing is high compared to own contribution");
    }
    return {
      ...p,
      repaid,
      outstanding,
      days,
      accruedInterest,
      value,
      pnl,
      pnlPct: own > 0 ? (pnl / own) * 100 : 0,
      alerts,
    };
  });
  const open = mapped.filter((p) => p.status === "Open");
  const repayments = db.query("SELECT r.*, p.symbol FROM mtf_repayments r JOIN mtf_positions p ON p.id=r.positionId WHERE r.userId=? ORDER BY r.date DESC, r.id DESC").all(userId);
  return {
    positions: mapped,
    repayments,
    openCount: open.length,
    borrowed: mapped.reduce((s, p) => s + Number(p.borrowedAmount || 0), 0),
    outstanding: mapped.reduce((s, p) => s + (p.status === "Open" ? p.outstanding : 0), 0),
    ownContribution: mapped.reduce((s, p) => s + Number(p.ownContribution || 0), 0),
    value: open.reduce((s, p) => s + p.value, 0),
    accruedInterest: open.reduce((s, p) => s + p.accruedInterest, 0),
    pl: mapped.reduce((s, p) => s + p.pnl, 0),
    equity: open.reduce((s, p) => s + Math.max(0, p.value - p.outstanding - p.accruedInterest), 0),
  };
}

// ---------- Day trading ----------
function dayTradeCalc(t: any) {
  const qty = Number(t.quantity || 0);
  const entry = Number(t.entryPrice || 0);
  const exit = t.exitPrice != null ? Number(t.exitPrice) : null;
  const charges = Number(t.brokerage || 0) + Number(t.taxes || 0) + Number(t.otherCharges || 0);
  let gross = 0;
  if (exit != null) gross = t.side === "Short" ? (entry - exit) * qty : (exit - entry) * qty;
  const net = exit != null ? gross - charges : 0;
  return { ...t, charges, gross, net, closed: exit != null };
}

function dayTradeSummary(userId: number) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = (db.query("SELECT * FROM day_trades WHERE userId=? ORDER BY COALESCE(exitDate, entryDate) DESC, id DESC").all(userId) as any[]).map(dayTradeCalc);
  const closed = rows.filter((t) => t.closed);
  const wins = closed.filter((t) => t.net > 0);
  const losses = closed.filter((t) => t.net < 0);
  const netPl = closed.reduce((s, t) => s + t.net, 0);
  const dayMap: Record<string, { date: string; trades: number; net: number }> = {};
  for (const t of closed) {
    const d = t.exitDate || t.entryDate;
    if (!dayMap[d]) dayMap[d] = { date: d, trades: 0, net: 0 };
    dayMap[d].trades++;
    dayMap[d].net += t.net;
  }
  const segMap: Record<string, { segment: string; trades: number; closed: number; net: number; charges: number }> = {};
  for (const t of rows) {
    const seg = t.segment || "Intraday";
    if (!segMap[seg]) segMap[seg] = { segment: seg, trades: 0, closed: 0, net: 0, charges: 0 };
    segMap[seg].trades++;
    if (t.closed) { segMap[seg].closed++; segMap[seg].net += t.net; segMap[seg].charges += t.charges; }
  }
  return {
    trades: rows,
    bySegment: Object.values(segMap),
    journal: Object.values(dayMap).sort((a, b) => (a.date < b.date ? 1 : -1)),
    total: rows.length,
    closedCount: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length > 0 ? (wins.length / closed.length) * 100 : 0,
    netPl,
    grossPl: closed.reduce((s, t) => s + t.gross, 0),
    charges: closed.reduce((s, t) => s + t.charges, 0),
    todayPl: closed.filter((t) => (t.exitDate || t.entryDate) === today).reduce((s, t) => s + t.net, 0),
    best: closed.reduce((m, t) => (t.net > m ? t.net : m), 0),
    worst: closed.reduce((m, t) => (t.net < m ? t.net : m), 0),
  };
}

// ---------- Planning (savings rate, budgets, targets) ----------
export function getPlanning(userId: number) {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const first = `${y}-${String(m).padStart(2, "0")}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const last = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const tot = db.query("SELECT type, SUM(amount) as total FROM transactions WHERE userId=? AND date>=? AND date<=? GROUP BY type").all(userId, first, last) as any[];
  const totals: Record<string, number> = { Income: 0, Expense: 0, Transfer: 0, Refund: 0 };
  for (const r of tot) totals[r.type] = Number(r.total || 0);
  const income = totals.Income + totals.Refund;
  const expense = totals.Expense;
  const saved = income - expense;
  const savingsRate = income > 0 ? (saved / income) * 100 : 0;

  const budgets = db.query("SELECT * FROM budgets WHERE userId=? AND ((month=? AND year=?) OR (month=0 AND year=?)) ORDER BY category",).all(userId, m, y, y) as any[];
  const spentRows = db.query(
    `SELECT COALESCE(c.name,'Uncategorized') as category, SUM(t.amount) as total
     FROM transactions t LEFT JOIN categories c ON c.id=t.categoryId
     WHERE t.userId=? AND t.type='Expense' AND t.date>=? AND t.date<=? GROUP BY COALESCE(c.name,'Uncategorized')`
  ).all(userId, first, last) as any[];
  const spentMap: Record<string, number> = {};
  let totalSpent = 0;
  for (const r of spentRows) { spentMap[r.category] = Number(r.total || 0); totalSpent += Number(r.total || 0); }
  const budgetStatus = budgets.map((b) => {
    const yearly = Number(b.month) === 0;
    let spent = yearly ? 0 : (b.category === "Overall" ? totalSpent : (spentMap[b.category] || 0));
    if (yearly) {
      const yr = db.query(
        `SELECT COALESCE(SUM(t.amount),0) as total FROM transactions t LEFT JOIN categories c ON c.id=t.categoryId
         WHERE t.userId=? AND t.type='Expense' AND t.date>=? AND t.date<=? AND (?='Overall' OR COALESCE(c.name,'Uncategorized')=?)`
      ).get(userId, `${b.year}-01-01`, `${b.year}-12-31`, b.category, b.category) as any;
      spent = Number(yr?.total || 0);
    }
    const limit = Number(b.limitAmount || 0);
    const pct = limit > 0 ? (spent / limit) * 100 : 0;
    return { ...b, spent, pct, alert: pct >= 80 };
  });

  const targetRows = db.query("SELECT * FROM targets WHERE userId=?").all(userId) as any[];
  const targetMap: Record<string, number> = {};
  for (const t of targetRows) targetMap[t.kind] = Number(t.amount || 0);
  const investedThisMonth = db.query(
    "SELECT COALESCE(SUM(amount),0) as total FROM investment_trades WHERE userId=? AND txnType IN ('Buy','SIP') AND date>=? AND date<=? AND (ratio IS NULL)"
  ).get(userId, first, last) as any;
  // Emergency fund = money in cash, savings bank and UPI wallets
  const accs = allAccountBalances(userId);
  const emergencyActual = accs
    .filter((a: any) => ["Cash wallet", "Savings bank account", "UPI wallet"].includes(a.type))
    .reduce((s: number, a: any) => s + Math.max(0, Number(a.balance || 0)), 0);
  // Income allocation rules (percent of this month income)
  const allocRows = db.query("SELECT * FROM allocations WHERE userId=? ORDER BY id").all(userId) as any[];
  const allocations = allocRows.map((a) => ({
    ...a,
    amount: income > 0 ? (income * Number(a.percent || 0)) / 100 : 0,
  }));
  return {
    savingsRate,
    savedThisMonth: saved,
    spentThisMonth: expense,
    incomeThisMonth: income,
    budgetStatus: budgetStatus.map((b) => ({ ...b, remaining: Number(b.limitAmount || 0) - Number(b.spent || 0) })),
    allocations,
    allocationPercent: allocations.reduce((s, a) => s + Number(a.percent || 0), 0),
    targets: {
      Savings: { target: targetMap["Savings"] || 0, actual: Math.max(0, saved) },
      "Emergency fund": { target: targetMap["Emergency fund"] || 0, actual: emergencyActual },
      Investment: { target: targetMap["Investment"] || 0, actual: Number(investedThisMonth?.total || 0) },
    },
  };
}

export function getModuleSummaries(userId: number) {
  return {
    investments: investmentSummary(userId),
    mtf: mtfSummary(userId),
    dayTrading: dayTradeSummary(userId),
    planning: getPlanning(userId),
  };
}

// ---------- Statement parsing ----------
function normalizeDate(s: string): string | null {
  if (!s) return null;
  const iso = s.match(/(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const dmy = s.match(/(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/);
  if (dmy) {
    let y = dmy[3];
    if (y.length === 2) y = "20" + y;
    const d = Number(dmy[1]), m = Number(dmy[2]);
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  return null;
}

function parseAmountField(s: string): number | null {
  if (s == null) return null;
  const t = String(s).replace(/["']/g, "").replace(/₹|rs\.?|inr/gi, "").replace(/\b(dr|cr)\b/gi, "").replace(/,/g, "").trim();
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return isNaN(n) ? null : n;
}

function parseStatementText(text: string) {
  const rows: any[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const csvLines = lines.filter((l) => (l.match(/,/g) || []).length >= 2).length;
  const isCsv = csvLines >= Math.min(3, Math.max(1, Math.floor(lines.length / 2)));
  let hdr: any = null;
  for (const line of lines) {
    // CSV header row
    if (!normalizeDate(line) && /date/i.test(line) && /(amount|debit|credit|withdraw|deposit|balance|narration|description|particular|details)/i.test(line)) {
      const cols = line.split(",").map((c) => c.trim().replace(/^"|"$/g, "").toLowerCase());
      const find = (re: RegExp) => cols.findIndex((c) => re.test(c));
      hdr = {
        date: find(/date/),
        desc: find(/narration|description|particular|details|remarks/),
        debit: find(/debit|withdraw/),
        credit: find(/credit|deposit/),
        amount: cols.findIndex((c) => /amount/.test(c) && !/debit|credit|withdraw|deposit|balance/.test(c)),
        balance: find(/balance/),
      };
      if (hdr.debit < 0) { const i = cols.findIndex((c) => /\bdr\b/.test(c)); if (i >= 0) hdr.debit = i; }
      if (hdr.credit < 0) { const i = cols.findIndex((c) => /\bcr\b/.test(c)); if (i >= 0) hdr.credit = i; }
      continue;
    }
    const date = normalizeDate(line);
    if (!date) continue;
    let amount: number | null = null;
    let type: "Income" | "Expense" = "Expense";
    let desc = "";
    const lower = line.toLowerCase();
    const creditHint = /\b(credit|cr|deposit|received|salary|refund|interest|dividend|neft cr|imps cr|upi cr)\b/.test(lower);
    const debitHint = /\b(debit|dr|withdraw|withdrawn|paid|purchase|atm|sent|upi\/p2m|pos|payment)\b/.test(lower);
    if (isCsv || (line.match(/,/g) || []).length >= 2) {
      const fields = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      const dateIdx = fields.findIndex((f) => normalizeDate(f) !== null);
      if (hdr) {
        const get = (i: number) => (i >= 0 && i < fields.length ? fields[i] : "");
        const dNum = parseAmountField(get(hdr.debit));
        const cNum = parseAmountField(get(hdr.credit));
        const aRaw = get(hdr.amount);
        const aNum = parseAmountField(aRaw);
        if (dNum != null && Math.abs(dNum) > 0) { amount = Math.abs(dNum); type = "Expense"; }
        else if (cNum != null && Math.abs(cNum) > 0) { amount = Math.abs(cNum); type = "Income"; }
        else if (aNum != null && Math.abs(aNum) > 0) {
          amount = Math.abs(aNum);
          if (aNum < 0 || /\bdr\b/i.test(aRaw)) type = "Expense";
          else if (/\bcr\b/i.test(aRaw) || creditHint) type = "Income";
          else if (debitHint) type = "Expense";
          else type = creditHint ? "Income" : "Expense";
        }
        desc = hdr.desc >= 0 ? get(hdr.desc) : fields.filter((f, i) => i !== dateIdx && parseAmountField(f) === null && normalizeDate(f) === null).join(" ");
      } else {
        const nums: { i: number; v: number }[] = [];
        const textParts: string[] = [];
        fields.forEach((f, i) => {
          if (i === dateIdx || normalizeDate(f) !== null) return;
          const n = parseAmountField(f);
          if (n !== null) { if (Math.abs(n) > 0.0001) nums.push({ i, v: n }); }
          else if (f) textParts.push(f);
        });
        if (nums.length) {
          const first = nums[0];
          amount = Math.abs(first.v);
          const rawField = fields[first.i];
          if (first.v < 0 || /\bdr\b/i.test(rawField)) type = "Expense";
          else if (/\bcr\b/i.test(rawField) || creditHint) type = "Income";
          else if (debitHint) type = "Expense";
        }
        desc = textParts.join(" ");
      }
    } else {
      let rest = line;
      const dm = rest.match(/\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}|\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}/);
      if (dm) rest = rest.replace(dm[0], " ");
      const amounts = [...rest.matchAll(/(?:₹|rs\.?|inr)?\s*(-?\d[\d,]*(?:\.\d{1,2})?)/gi)]
        .map((m) => ({ raw: m[0], value: Math.abs(Number(m[1].replace(/,/g, ""))) }))
        .filter((a) => !isNaN(a.value) && a.value >= 1);
      if (!amounts.length) continue;
      amount = amounts[0].value;
      if (creditHint && !debitHint) type = "Income";
      else if (creditHint && /\bcr\b/.test(lower) && !/\bdr\b/.test(lower)) type = "Income";
      if (amounts[0].raw.trim().startsWith("-")) type = "Expense";
      desc = rest.replace(/(?:₹|rs\.?|inr)?\s*-?\d[\d,]*(?:\.\d{1,2})?/gi, " ").replace(/\b(dr|cr)\b/gi, " ").replace(/\s+/g, " ").trim();
    }
    if (!amount || amount <= 0) continue;
    desc = (desc || "Bank transaction").replace(/\s+/g, " ").replace(/^[,;"'\s]+|[,;"'\s]+$/g, "").trim().slice(0, 120);
    if (!desc) desc = "Bank transaction";
    const sug = suggestCategory(desc, type === "Income" ? "income" : "expense");
    rows.push({ date, type, amount, description: desc, merchant: desc.slice(0, 60), suggestedCategory: sug.name });
    if (rows.length >= 500) break;
  }
  return rows;
}

// ---------- Main handler ----------
export async function handleModules(req: Request, url: URL, userId: number, method: string): Promise<Response | null> {
  const path = url.pathname;

  // Category suggestion
  if (path === "/api/categories/suggest" && method === "GET") {
    const text = q(url, "text") || "";
    const kind = (q(url, "kind") === "income" ? "income" : "expense") as "income" | "expense";
    const sug = suggestCategory(text, kind);
    const row = db.query("SELECT id, name FROM categories WHERE userId=? AND name=?").get(userId, sug.name) as any;
    return json({ categoryName: sug.name, categoryId: row?.id || null });
  }

  // ===== Investments =====
  if (path === "/api/investments" && method === "GET") {
    const s = investmentSummary(userId);
    const trades = db.query(
      `SELECT t.*, i.symbol, i.name, i.assetType, a.name as accountName FROM investment_trades t JOIN investments i ON i.id=t.investmentId
       LEFT JOIN accounts a ON a.id=t.accountId
       WHERE t.userId=? ORDER BY t.date DESC, t.id DESC LIMIT 300`
    ).all(userId);
    return json({ ...s, trades });
  }
  if (path === "/api/investments" && method === "POST") {
    const b = await readJson(req);
    if (!b?.symbol) return badRequest("Symbol or name is required");
    const assetType = ASSET_TYPES.includes(b.assetType) ? b.assetType : "Stock";
    const qty = Number(b.quantity || 0);
    const avg = Number(b.avgPrice || 0);
    const cur = Number(b.currentPrice || avg);
    if (qty < 0 || avg < 0 || cur < 0) return badRequest("Values must be positive");
    const date = toIsoDate(String(b.date || new Date().toISOString().slice(0, 10))) || new Date().toISOString().slice(0, 10);
    const accId = b.accountId ? Number(b.accountId) : null;
    if (accId && !db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(accId, userId)) return badRequest("Invalid account");
    const dup = db.query("SELECT id FROM investments WHERE userId=? AND lower(symbol)=lower(?) AND assetType=?").get(userId, String(b.symbol).trim(), assetType) as any;
    if (dup) return json({ duplicate: true, existingId: dup.id, error: "A holding with this symbol already exists" }, 409);
    const ins = db.query("INSERT INTO investments (userId,assetType,symbol,name,quantity,avgPrice,currentPrice,notes) VALUES (?,?,?,?,?,?,?,?)").run(
      userId, assetType, String(b.symbol).trim(), b.name ? String(b.name).trim() : null, 0, 0, cur, b.notes ? String(b.notes) : null
    );
    const id = Number(ins.lastInsertRowid);
    if (qty > 0) {
      const trIns = db.query("INSERT INTO investment_trades (userId,investmentId,date,txnType,quantity,price,amount,charges,notes,accountId) VALUES (?,?,?,?,?,?,?,?,?,?)").run(
        userId, id, date, "Buy", qty, avg, qty * avg, Number(b.charges || 0), b.notes ? String(b.notes) : null, accId
      );
      rebuildHolding(id);
      syncTradeTransaction(Number(trIns.lastInsertRowid));
    }
    logAudit(userId, "CREATE", "investment", id, `${assetType} ${b.symbol} qty=${qty} avg=${avg}`);
    return json({ investment: { id } });
  }
  const invMatch = path.match(/^\/api\/investments\/(\d+)$/);
  if (invMatch) {
    const id = Number(invMatch[1]);
    const row = db.query("SELECT * FROM investments WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      const assetType = b.assetType && ASSET_TYPES.includes(b.assetType) ? b.assetType : row.assetType;
      const cur = b.currentPrice != null ? Number(b.currentPrice) : row.currentPrice;
      if (cur < 0) return badRequest("Price must be positive");
      db.query("UPDATE investments SET assetType=?, symbol=?, name=?, currentPrice=?, notes=?, updatedAt=datetime('now') WHERE id=? AND userId=?").run(
        assetType, b.symbol ? String(b.symbol).trim() : row.symbol, b.name !== undefined ? (b.name ? String(b.name) : null) : row.name,
        cur, b.notes !== undefined ? (b.notes ? String(b.notes) : null) : row.notes, id, userId
      );
      // Holding quantity, average price and purchase date change the first Buy trade
      const wantsQty = b.quantity != null && b.quantity !== "";
      const wantsAvg = b.avgPrice != null && b.avgPrice !== "";
      const wantsDate = b.date != null && b.date !== "";
      if (wantsQty || wantsAvg || wantsDate) {
        const qtyV = Number(b.quantity), avgV = Number(b.avgPrice);
        if (wantsQty && (isNaN(qtyV) || qtyV < 0)) return badRequest("Quantity must be 0 or more");
        if (wantsAvg && (isNaN(avgV) || avgV < 0)) return badRequest("Price must be 0 or more");
        const first = db.query("SELECT * FROM investment_trades WHERE investmentId=? AND userId=? AND txnType IN ('Buy','SIP') ORDER BY date ASC, id ASC LIMIT 1").get(id, userId) as any;
        if (first) {
          const nq = wantsQty ? qtyV : Number(first.quantity || 0);
          const np = wantsAvg ? avgV : Number(first.price || 0);
          const nd = wantsDate ? (toIsoDate(String(b.date)) || first.date) : first.date;
          db.query("UPDATE investment_trades SET quantity=?, price=?, amount=?, date=? WHERE id=? AND userId=?").run(nq, np, nq * np, nd, first.id, userId);
          rebuildHolding(id);
          syncTradeTransaction(first.id);
        } else if (wantsQty && qtyV > 0) {
          const np = wantsAvg ? avgV : (cur > 0 ? cur : Number(row.avgPrice || 0));
          const nd = wantsDate ? (toIsoDate(String(b.date)) || new Date().toISOString().slice(0, 10)) : new Date().toISOString().slice(0, 10);
          const trIns = db.query("INSERT INTO investment_trades (userId,investmentId,date,txnType,quantity,price,amount,charges,notes) VALUES (?,?,?,?,?,?,?,?,?)").run(
            userId, id, nd, "Buy", qtyV, np, qtyV * np, 0, "Added from holding edit"
          );
          rebuildHolding(id);
          syncTradeTransaction(Number(trIns.lastInsertRowid));
        }
      }
      // Account chosen in the holding edit applies to the first Buy trade
      if (b.accountId !== undefined) {
        const firstBuy = db.query("SELECT * FROM investment_trades WHERE investmentId=? AND userId=? AND txnType IN ('Buy','SIP') ORDER BY date ASC, id ASC LIMIT 1").get(id, userId) as any;
        const accId = b.accountId ? Number(b.accountId) : null;
        if (accId && !db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(accId, userId)) return badRequest("Invalid account");
        if (firstBuy) {
          db.query("UPDATE investment_trades SET accountId=? WHERE id=? AND userId=?").run(accId, firstBuy.id, userId);
          syncTradeTransaction(firstBuy.id);
        }
      }
      logAudit(userId, "UPDATE", "investment", id, `price=${cur}`);
      return json({ ok: true });
    }
    if (method === "DELETE") {
      const tradeRows = db.query("SELECT id, userId, transactionId FROM investment_trades WHERE investmentId=? AND userId=?").all(id, userId) as any[];
      for (const t of tradeRows) removeTradeTransaction(t);
      db.query("DELETE FROM investments WHERE id=? AND userId=?").run(id, userId);
      logAudit(userId, "DELETE", "investment", id, `${row.symbol}`);
      return json({ ok: true });
    }
  }
  if (path === "/api/investments/trades" && method === "POST") {
    const b = await readJson(req);
    if (!b?.investmentId) return badRequest("Select a holding");
    const inv = db.query("SELECT * FROM investments WHERE id=? AND userId=?").get(Number(b.investmentId), userId) as any;
    if (!inv) return badRequest("Holding not found");
    const txnType = String(b.txnType || "Buy");
    if (!TRADE_TYPES.includes(txnType)) return badRequest("Invalid transaction type");
    let date = toIsoDate(String(b.date || ""));
    if (!date) return badRequest("Invalid date");
    const qty = Number(b.quantity || 0);
    const price = Number(b.price || 0);
    const charges = Number(b.charges || 0);
    const amount = txnType === "Dividend" ? Number(b.amount || 0) : qty * price;
    if (txnType !== "Dividend" && txnType !== "Bonus" && txnType !== "Split" && (qty <= 0 || price < 0)) return badRequest("Quantity and price are required");
    if (txnType === "Dividend" && amount <= 0) return badRequest("Dividend amount is required");
    if (txnType === "Split" && (!b.ratio || Number(b.ratio) <= 0)) return badRequest("Split ratio is required");
    if (txnType === "Sell") {
      const curQty = Number(inv.quantity || 0);
      if (qty > curQty + 0.0001) return badRequest(`You hold only ${curQty} units`);
    }
    const dup = db.query(
      "SELECT id FROM investment_trades WHERE userId=? AND investmentId=? AND date=? AND txnType=? AND quantity=? AND price=? AND amount=? LIMIT 1"
    ).get(userId, inv.id, date, txnType, qty, price, amount) as any;
    const accId = b.accountId ? Number(b.accountId) : null;
    if (accId && !db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(accId, userId)) return badRequest("Invalid account");
    if (dup && !b.force) return json({ duplicate: true, existingId: dup.id, error: "Possible duplicate trade" }, 409);
    const ins = db.query(
      "INSERT INTO investment_trades (userId,investmentId,date,txnType,quantity,price,amount,charges,ratio,notes,accountId) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    ).run(userId, inv.id, date, txnType, qty, price, amount, charges, b.ratio != null ? Number(b.ratio) : null, b.notes ? String(b.notes) : null, accId);
    rebuildHolding(inv.id);
    syncTradeTransaction(Number(ins.lastInsertRowid));
    logAudit(userId, "CREATE", "investment_trade", Number(ins.lastInsertRowid), `${txnType} ${inv.symbol} qty=${qty} price=${price}`);
    const after = db.query("SELECT quantity, avgPrice FROM investments WHERE id=?").get(inv.id) as any;
    return json({ trade: { id: Number(ins.lastInsertRowid) }, holding: after });
  }
  const invTradeMatch = path.match(/^\/api\/investments\/trades\/(\d+)$/);
  if (invTradeMatch && method === "DELETE") {
    const id = Number(invTradeMatch[1]);
    const row = db.query("SELECT * FROM investment_trades WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    removeTradeTransaction(row);
    db.query("DELETE FROM investment_trades WHERE id=? AND userId=?").run(id, userId);
    rebuildHolding(row.investmentId);
    logAudit(userId, "DELETE", "investment_trade", id, `${row.txnType} qty=${row.quantity}`);
    return json({ ok: true });
  }
  if (invTradeMatch && method === "PUT") {
    const id = Number(invTradeMatch[1]);
    const row = db.query("SELECT * FROM investment_trades WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    const b = await readJson(req);
    if (!b) return badRequest("Invalid request");
    // A trade can be moved to another holding when it was saved under the wrong one.
    const targetInvId = b.investmentId != null && Number(b.investmentId) > 0 ? Number(b.investmentId) : row.investmentId;
    const inv = db.query("SELECT * FROM investments WHERE id=? AND userId=?").get(targetInvId, userId) as any;
    if (!inv) return badRequest("Holding not found");
    const txnType = String(b.txnType || row.txnType);
    if (!TRADE_TYPES.includes(txnType)) return badRequest("Invalid transaction type");
    const date = toIsoDate(String(b.date || row.date));
    if (!date) return badRequest("Invalid date");
    const qty = b.quantity != null ? Number(b.quantity || 0) : Number(row.quantity || 0);
    const price = b.price != null ? Number(b.price || 0) : Number(row.price || 0);
    const charges = b.charges != null ? Number(b.charges || 0) : Number(row.charges || 0);
    const amount = txnType === "Dividend" ? Number(b.amount != null ? b.amount : row.amount || 0) : qty * price;
    const ratio = txnType === "Split" ? Number(b.ratio != null ? b.ratio : row.ratio || 0) : null;
    const notes = b.notes !== undefined ? (b.notes ? String(b.notes) : null) : row.notes;
    const accountId = b.accountId !== undefined ? (b.accountId ? Number(b.accountId) : null) : (row.accountId ? Number(row.accountId) : null);
    if (accountId && !db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(accountId, userId)) return badRequest("Invalid account");
    if (qty < 0 || price < 0 || charges < 0) return badRequest("Values must be positive");
    if (txnType !== "Dividend" && txnType !== "Bonus" && txnType !== "Split" && (qty <= 0 || price < 0)) return badRequest("Quantity and price are required");
    if (txnType === "Dividend" && amount <= 0) return badRequest("Dividend amount is required");
    if (txnType === "Split" && (!ratio || ratio <= 0)) return badRequest("Split ratio is required");
    try {
      db.exec("BEGIN");
      db.query("DELETE FROM investment_trades WHERE id=? AND userId=?").run(id, userId);
      rebuildHolding(inv.id);
      if (txnType === "Sell") {
        const after = db.query("SELECT quantity FROM investments WHERE id=?").get(inv.id) as any;
        const avail = Number(after?.quantity || 0);
        if (qty > avail + 0.0001) throw new Error(`You hold only ${avail} units`);
      }
      db.query(
        "INSERT INTO investment_trades (id,userId,investmentId,date,txnType,quantity,price,amount,charges,ratio,notes,accountId,transactionId) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)"
      ).run(id, userId, inv.id, date, txnType, qty, price, amount, charges, ratio, notes, accountId, row.transactionId || null);
      rebuildHolding(inv.id);
      db.exec("COMMIT");
      syncTradeTransaction(id);
    } catch (e: any) {
      try { db.exec("ROLLBACK"); } catch {}
      return badRequest(e?.message || "Could not update trade");
    }
    logAudit(userId, "UPDATE", "investment_trade", id, `${txnType} ${inv.symbol} qty=${qty} price=${price}`);
    return json({ ok: true });
  }

  // ===== MTF =====
  if (path === "/api/mtf" && method === "GET") {
    return json(mtfSummary(userId));
  }
  if (path === "/api/mtf" && method === "POST") {
    const b = await readJson(req);
    if (!b?.symbol) return badRequest("Symbol is required");
    const qty = Number(b.quantity || 0);
    const buyPrice = Number(b.buyPrice || 0);
    const own = Number(b.ownContribution || 0);
    const borrowed = Number(b.borrowedAmount || 0);
    if (qty <= 0 || buyPrice <= 0) return badRequest("Quantity and buy price must be greater than zero");
    if (own < 0 || borrowed < 0) return badRequest("Amounts must be positive");
    const openedDate = toIsoDate(String(b.openedDate || new Date().toISOString().slice(0, 10)));
    if (!openedDate) return badRequest("Invalid opened date");
    const cur = b.currentPrice != null && b.currentPrice !== "" ? Number(b.currentPrice) : buyPrice;
    const dup = db.query("SELECT id FROM mtf_positions WHERE userId=? AND lower(symbol)=lower(?) AND openedDate=? AND quantity=? AND buyPrice=? AND status='Open'").get(userId, String(b.symbol).trim(), openedDate, qty, buyPrice) as any;
    if (dup) return json({ duplicate: true, existingId: dup.id, error: "Possible duplicate MTF position" }, 409);
    const ins = db.query(
      "INSERT INTO mtf_positions (userId,symbol,name,quantity,buyPrice,ownContribution,borrowedAmount,interestRate,openedDate,currentPrice,notes) VALUES (?,?,?,?,?,?,?,?,?,?,?)"
    ).run(userId, String(b.symbol).trim(), b.name ? String(b.name).trim() : null, qty, buyPrice, own, borrowed, Number(b.interestRate || 0), openedDate, cur, b.notes ? String(b.notes) : null);
    logAudit(userId, "CREATE", "mtf_position", Number(ins.lastInsertRowid), `${b.symbol} qty=${qty} borrowed=${borrowed}`);
    return json({ position: { id: Number(ins.lastInsertRowid) } });
  }
  const mtfMatch = path.match(/^\/api\/mtf\/(\d+)$/);
  if (mtfMatch) {
    const id = Number(mtfMatch[1]);
    const row = db.query("SELECT * FROM mtf_positions WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      const num = (v: any, d: number) => (v !== undefined && v !== "" && v !== null ? Number(v) : d);
      db.query(
        `UPDATE mtf_positions SET symbol=?, name=?, quantity=?, buyPrice=?, ownContribution=?, borrowedAmount=?, interestRate=?,
         openedDate=?, currentPrice=?, notes=?, updatedAt=datetime('now') WHERE id=? AND userId=?`
      ).run(
        b.symbol ? String(b.symbol).trim() : row.symbol,
        b.name !== undefined ? (b.name ? String(b.name) : null) : row.name,
        num(b.quantity, row.quantity), num(b.buyPrice, row.buyPrice),
        num(b.ownContribution, row.ownContribution), num(b.borrowedAmount, row.borrowedAmount),
        num(b.interestRate, row.interestRate),
        b.openedDate ? toIsoDate(String(b.openedDate)) || row.openedDate : row.openedDate,
        num(b.currentPrice, row.currentPrice),
        b.notes !== undefined ? (b.notes ? String(b.notes) : null) : row.notes,
        id, userId
      );
      logAudit(userId, "UPDATE", "mtf_position", id, `${row.symbol}`);
      return json({ ok: true });
    }
    if (method === "DELETE") {
      db.query("DELETE FROM mtf_positions WHERE id=? AND userId=?").run(id, userId);
      logAudit(userId, "DELETE", "mtf_position", id, `${row.symbol}`);
      return json({ ok: true });
    }
  }
  const mtfRepayMatch = path.match(/^\/api\/mtf\/(\d+)\/repay$/);
  if (mtfRepayMatch && method === "POST") {
    const id = Number(mtfRepayMatch[1]);
    const pos = db.query("SELECT * FROM mtf_positions WHERE id=? AND userId=?").get(id, userId) as any;
    if (!pos) return notFound();
    const b = await readJson(req);
    const amount = Number(b?.amount || 0);
    if (amount <= 0) return badRequest("Repayment amount must be greater than zero");
    const date = toIsoDate(String(b?.date || new Date().toISOString().slice(0, 10)));
    if (!date) return badRequest("Invalid date");
    const rep = db.query("SELECT COALESCE(SUM(amount),0) as total FROM mtf_repayments WHERE positionId=?").get(id) as any;
    const outstanding = Math.max(0, Number(pos.borrowedAmount || 0) - Number(rep?.total || 0));
    if (amount > outstanding + 0.01) return badRequest(`Repayment is more than outstanding (${outstanding.toFixed(2)})`);
    const ins = db.query("INSERT INTO mtf_repayments (userId,positionId,date,amount,notes) VALUES (?,?,?,?,?)").run(userId, id, date, amount, b?.notes ? String(b.notes) : null);
    logAudit(userId, "REPAY", "mtf_position", id, `${pos.symbol} amount=${amount}`);
    return json({ repayment: { id: Number(ins.lastInsertRowid) } });
  }
  const mtfCloseMatch = path.match(/^\/api\/mtf\/(\d+)\/close$/);
  if (mtfCloseMatch && method === "POST") {
    const id = Number(mtfCloseMatch[1]);
    const pos = db.query("SELECT * FROM mtf_positions WHERE id=? AND userId=?").get(id, userId) as any;
    if (!pos) return notFound();
    if (pos.status !== "Open") return badRequest("Position is already closed");
    const b = await readJson(req);
    const sellPrice = Number(b?.sellPrice);
    if (!sellPrice || sellPrice <= 0) return badRequest("Sell price is required");
    const closedDate = toIsoDate(String(b?.closedDate || new Date().toISOString().slice(0, 10)));
    if (!closedDate) return badRequest("Invalid close date");
    db.query("UPDATE mtf_positions SET status='Closed', sellPrice=?, closedDate=?, updatedAt=datetime('now') WHERE id=? AND userId=?").run(sellPrice, closedDate, id, userId);
    logAudit(userId, "CLOSE", "mtf_position", id, `${pos.symbol} sellPrice=${sellPrice}`);
    return json({ ok: true });
  }
  const mtfConvertMatch = path.match(/^\/api\/mtf\/(\d+)\/convert$/);
  if (mtfConvertMatch && method === "POST") {
    const id = Number(mtfConvertMatch[1]);
    const pos = db.query("SELECT * FROM mtf_positions WHERE id=? AND userId=?").get(id, userId) as any;
    if (!pos) return notFound();
    if (pos.status !== "Open") return badRequest("Only open positions can be converted");
    // mark converted: borrowed cleared, position moves to investments as a stock holding
    const b = await readJson(req);
    const price = b?.price ? Number(b.price) : Number(pos.currentPrice || pos.buyPrice);
    const qty = Number(pos.quantity || 0);
    let inv = db.query("SELECT id FROM investments WHERE userId=? AND lower(symbol)=lower(?) AND assetType='Stock'").get(userId, pos.symbol) as any;
    let invId: number;
    if (inv) invId = inv.id;
    else {
      const ins = db.query("INSERT INTO investments (userId,assetType,symbol,name,quantity,avgPrice,currentPrice,notes) VALUES (?,?,?,?,?,?,?,?)").run(
        userId, "Stock", pos.symbol, pos.name || null, 0, 0, price, `Converted from MTF position #${id}`
      );
      invId = Number(ins.lastInsertRowid);
    }
    const date = toIsoDate(String(b?.date || new Date().toISOString().slice(0, 10))) || new Date().toISOString().slice(0, 10);
    db.query("INSERT INTO investment_trades (userId,investmentId,date,txnType,quantity,price,amount,charges,notes) VALUES (?,?,?,?,?,?,?,?,?)").run(
      userId, invId, date, "Buy", qty, Number(pos.buyPrice || 0), qty * Number(pos.buyPrice || 0), 0, `Converted from MTF position #${id}`
    );
    rebuildHolding(invId);
    db.query("UPDATE mtf_positions SET status='Converted', sellPrice=?, closedDate=?, updatedAt=datetime('now') WHERE id=? AND userId=?").run(price, date, id, userId);
    logAudit(userId, "CONVERT", "mtf_position", id, `${pos.symbol} converted to holding at ${price}`);
    return json({ ok: true });
  }

  // ===== Day trading =====
  if (path === "/api/daytrades" && method === "GET") {
    return json(dayTradeSummary(userId));
  }
  if (path === "/api/daytrades" && method === "POST") {
    const b = await readJson(req);
    if (!b?.symbol) return badRequest("Symbol is required");
    const qty = Number(b.quantity || 0);
    const entry = Number(b.entryPrice || 0);
    if (qty <= 0 || entry <= 0) return badRequest("Quantity and entry price must be greater than zero");
    const entryDate = toIsoDate(String(b.entryDate || new Date().toISOString().slice(0, 10)));
    if (!entryDate) return badRequest("Invalid entry date");
    const exitPrice = b.exitPrice !== undefined && b.exitPrice !== "" && b.exitPrice !== null ? Number(b.exitPrice) : null;
    if (exitPrice != null && exitPrice <= 0) return badRequest("Exit price must be greater than zero");
    const exitDate = b.exitDate ? toIsoDate(String(b.exitDate)) : (exitPrice != null ? entryDate : null);
    if (exitPrice != null && !exitDate) return badRequest("Invalid exit date");
    const side = b.side === "Short" ? "Short" : "Long";
    const brokerage = Number(b.brokerage || 0), taxes = Number(b.taxes || 0), otherCharges = Number(b.otherCharges || 0);
    if (brokerage < 0 || taxes < 0 || otherCharges < 0) return badRequest("Charges must be positive");
    if (b.screenshot && !isSafeFilename(String(b.screenshot))) return badRequest("Invalid screenshot name");
    const segment = ["Intraday", "F&O", "Delivery"].includes(b.segment) ? b.segment : "Intraday";
    const strategy = b.strategy ? String(b.strategy).trim().slice(0, 80) : null;
    const contractNote = b.contractNote ? String(b.contractNote) : null;
    if (contractNote && !isSafeFilename(contractNote)) return badRequest("Invalid contract note name");
    const dup = db.query(
      "SELECT id FROM day_trades WHERE userId=? AND lower(symbol)=lower(?) AND side=? AND entryDate=? AND quantity=? AND entryPrice=? AND COALESCE(exitPrice,-1)=COALESCE(?, -1) LIMIT 1"
    ).get(userId, String(b.symbol).trim(), side, entryDate, qty, entry, exitPrice) as any;
    if (dup && !b.force) return json({ duplicate: true, existingId: dup.id, error: "Possible duplicate trade" }, 409);
    const ins = db.query(
      `INSERT INTO day_trades (userId,symbol,side,quantity,entryPrice,exitPrice,entryDate,exitDate,brokerage,taxes,otherCharges,notes,screenshot,screenshotType,segment,strategy,contractNote)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(userId, String(b.symbol).trim(), side, qty, entry, exitPrice, entryDate, exitDate, brokerage, taxes, otherCharges,
      b.notes ? String(b.notes) : null, b.screenshot ? String(b.screenshot) : null, b.screenshotType ? String(b.screenshotType) : null,
      segment, strategy, contractNote);
    logAudit(userId, "CREATE", "day_trade", Number(ins.lastInsertRowid), `${segment} ${side} ${b.symbol} qty=${qty} entry=${entry} exit=${exitPrice ?? "-"}`);
    return json({ trade: { id: Number(ins.lastInsertRowid) } });
  }
  if (path === "/api/daytrades/screenshot" && method === "POST") {
    const form = await req.formData();
    const file = form.get("file") as File | null;
    if (!file) return badRequest("File required");
    if (file.size > 10 * 1024 * 1024) return badRequest("File is larger than 10 MB");
    const ext = safeExt(file.name || "", "png", "image");
    if (!ext) return badRequest("Only PNG, JPG, WEBP or GIF images are allowed");
    const filename = `${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
    writeFileSync(join(userDir(userId), filename), Buffer.from(await file.arrayBuffer()));
    return json({ screenshot: filename, screenshotType: mimeForFile(filename) });
  }
  if (path === "/api/daytrades/contract-note" && method === "POST") {
    const form = await req.formData();
    const file = form.get("file") as File | null;
    if (!file) return badRequest("File required");
    if (file.size > 15 * 1024 * 1024) return badRequest("File is larger than 15 MB");
    const ext = safeExt(file.name || "", "", "doc");
    if (!ext) return badRequest("Only PDF, image, CSV or Excel files are allowed");
    const filename = `${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
    writeFileSync(join(userDir(userId), filename), Buffer.from(await file.arrayBuffer()));
    return json({ contractNote: filename, contractNoteType: mimeForFile(filename) });
  }
  const dtMatch = path.match(/^\/api\/daytrades\/(\d+)$/);
  if (dtMatch) {
    const id = Number(dtMatch[1]);
    const row = db.query("SELECT * FROM day_trades WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      const exitPrice = b.exitPrice !== undefined && b.exitPrice !== "" && b.exitPrice !== null ? Number(b.exitPrice) : null;
      if (exitPrice != null && exitPrice <= 0) return badRequest("Exit price must be greater than zero");
      const exitDate = exitPrice != null ? (b.exitDate ? toIsoDate(String(b.exitDate)) || row.exitDate : (row.exitDate || row.entryDate)) : null;
      const oldShot = row.screenshot;
      const oldNote = row.contractNote;
      const newShot = b.screenshot !== undefined ? (b.screenshot ? String(b.screenshot) : null) : row.screenshot;
      if (newShot && !isSafeFilename(newShot)) return badRequest("Invalid screenshot name");
      const newNote = b.contractNote !== undefined ? (b.contractNote ? String(b.contractNote) : null) : row.contractNote;
      if (newNote && !isSafeFilename(newNote)) return badRequest("Invalid contract note name");
      const segment = b.segment ? ([ "Intraday", "F&O", "Delivery" ].includes(b.segment) ? b.segment : row.segment) : row.segment;
      const strategy = b.strategy !== undefined ? (b.strategy ? String(b.strategy).trim().slice(0, 80) : null) : row.strategy;
      db.query(
        `UPDATE day_trades SET symbol=?, side=?, quantity=?, entryPrice=?, exitPrice=?, entryDate=?, exitDate=?,
         brokerage=?, taxes=?, otherCharges=?, notes=?, screenshot=?, screenshotType=?, segment=?, strategy=?, contractNote=?, updatedAt=datetime('now') WHERE id=? AND userId=?`
      ).run(
        b.symbol ? String(b.symbol).trim() : row.symbol,
        b.side === "Short" ? "Short" : (b.side === "Long" ? "Long" : row.side),
        b.quantity !== undefined ? Number(b.quantity) : row.quantity,
        b.entryPrice !== undefined ? Number(b.entryPrice) : row.entryPrice,
        exitPrice,
        b.entryDate ? toIsoDate(String(b.entryDate)) || row.entryDate : row.entryDate,
        exitDate,
        b.brokerage !== undefined ? Number(b.brokerage) : row.brokerage,
        b.taxes !== undefined ? Number(b.taxes) : row.taxes,
        b.otherCharges !== undefined ? Number(b.otherCharges) : row.otherCharges,
        b.notes !== undefined ? (b.notes ? String(b.notes) : null) : row.notes,
        newShot,
        b.screenshotType !== undefined ? b.screenshotType : row.screenshotType,
        segment, strategy, newNote,
        id, userId
      );
      if (oldShot && newShot !== oldShot) {
        try { const p = join(userDir(userId), oldShot); if (existsSync(p)) unlinkSync(p); } catch {}
      }
      if (oldNote && newNote !== oldNote) {
        try { const p = join(userDir(userId), oldNote); if (existsSync(p)) unlinkSync(p); } catch {}
      }
      logAudit(userId, "UPDATE", "day_trade", id, `${row.symbol}`);
      return json({ ok: true });
    }
    if (method === "DELETE") {
      if (row.screenshot) { try { const p = join(userDir(userId), row.screenshot); if (existsSync(p)) unlinkSync(p); } catch {} }
      if (row.contractNote) { try { const p = join(userDir(userId), row.contractNote); if (existsSync(p)) unlinkSync(p); } catch {} }
      db.query("DELETE FROM day_trades WHERE id=? AND userId=?").run(id, userId);
      logAudit(userId, "DELETE", "day_trade", id, `${row.symbol}`);
      return json({ ok: true });
    }
  }
  const dtShotMatch = path.match(/^\/api\/daytrades\/(\d+)\/screenshot$/);
  if (dtShotMatch && method === "GET") {
    const id = Number(dtShotMatch[1]);
    const row = db.query("SELECT screenshot, screenshotType FROM day_trades WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row || !row.screenshot || !isSafeFilename(row.screenshot)) return notFound();
    const file = Bun.file(join(userDir(userId), row.screenshot));
    if (!(await file.exists())) return notFound();
    return new Response(file, { headers: { "Content-Type": mimeForFile(row.screenshot), "Cache-Control": "private, no-store" } });
  }
  const dtNoteMatch = path.match(/^\/api\/daytrades\/(\d+)\/contract-note$/);
  if (dtNoteMatch && method === "GET") {
    const id = Number(dtNoteMatch[1]);
    const row = db.query("SELECT contractNote FROM day_trades WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row || !row.contractNote || !isSafeFilename(row.contractNote)) return notFound();
    const file = Bun.file(join(userDir(userId), row.contractNote));
    if (!(await file.exists())) return notFound();
    return new Response(file, { headers: { "Content-Type": mimeForFile(row.contractNote), "Content-Disposition": `inline; filename="${row.contractNote}"`, "Cache-Control": "private, no-store" } });
  }

  // ===== Targets =====
  if (path === "/api/targets" && method === "GET") {
    const plan = getPlanning(userId);
    return json({ targets: plan.targets });
  }
  if (path === "/api/targets" && method === "PUT") {
    const b = await readJson(req);
    if (!b?.kind || !["Savings", "Emergency fund", "Investment"].includes(b.kind)) return badRequest("Invalid target type");
    const amount = Number(b.amount || 0);
    if (amount < 0) return badRequest("Amount must be positive");
    db.query(
      "INSERT INTO targets (userId,kind,amount) VALUES (?,?,?) ON CONFLICT(userId,kind) DO UPDATE SET amount=excluded.amount, updatedAt=datetime('now')"
    ).run(userId, b.kind, amount);
    logAudit(userId, "UPDATE", "target", null, `${b.kind}=${amount}`);
    return json({ ok: true });
  }

  // ===== Income allocation rules =====
  if (path === "/api/allocations" && method === "GET") {
    const plan = getPlanning(userId);
    return json({ allocations: plan.allocations, percentTotal: plan.allocationPercent, incomeThisMonth: plan.incomeThisMonth });
  }
  if (path === "/api/allocations" && method === "POST") {
    const b = await readJson(req);
    const name = String(b?.name || "").trim().slice(0, 60);
    if (!name) return badRequest("Enter a name for the allocation");
    const kind = ["Needs", "Wants", "Investment", "Savings", "Emergency", "Other"].includes(b?.kind) ? b.kind : "Other";
    const percent = Number(b?.percent);
    if (!(percent > 0) || percent > 100) return badRequest("Percent must be between 0 and 100");
    try {
      const ins = db.query("INSERT INTO allocations (userId,name,kind,percent) VALUES (?,?,?,?)").run(userId, name, kind, percent);
      logAudit(userId, "CREATE", "allocation", Number(ins.lastInsertRowid), `${name} ${percent}%`);
      return json({ allocation: { id: Number(ins.lastInsertRowid) } });
    } catch {
      return badRequest("An allocation with this name already exists");
    }
  }
  const allocMatch = path.match(/^\/api\/allocations\/(\d+)$/);
  if (allocMatch) {
    const id = Number(allocMatch[1]);
    const row = db.query("SELECT * FROM allocations WHERE id=? AND userId=?").get(id, userId) as any;
    if (!row) return notFound();
    if (method === "PUT") {
      const b = await readJson(req);
      const percent = b.percent !== undefined ? Number(b.percent) : row.percent;
      if (!(percent >= 0) || percent > 100) return badRequest("Percent must be between 0 and 100");
      try {
        db.query("UPDATE allocations SET name=?, kind=?, percent=?, updatedAt=datetime('now') WHERE id=? AND userId=?").run(
          b.name ? String(b.name).trim().slice(0, 60) : row.name,
          b.kind && ["Needs", "Wants", "Investment", "Savings", "Emergency", "Other"].includes(b.kind) ? b.kind : row.kind,
          percent, id, userId
        );
      } catch { return badRequest("An allocation with this name already exists"); }
      logAudit(userId, "UPDATE", "allocation", id, `${row.name} ${percent}%`);
      return json({ ok: true });
    }
    if (method === "DELETE") {
      db.query("DELETE FROM allocations WHERE id=? AND userId=?").run(id, userId);
      logAudit(userId, "DELETE", "allocation", id, `${row.name}`);
      return json({ ok: true });
    }
  }

  // ===== Audit log =====
  if (path === "/api/audit" && method === "GET") {
    const limit = Math.min(Number(q(url, "limit") || 100), 500);
    const rows = db.query("SELECT * FROM audit_logs WHERE userId=? ORDER BY id DESC LIMIT ?").all(userId, limit);
    return json({ logs: rows });
  }

  // ===== Smart AI Import =====
  if (path === "/api/import/parse" && method === "POST") {
    const form = await req.formData();
    const file = form.get("file") as File | null;
    const text = form.get("text") ? String(form.get("text")) : "";
    if (!file && !text) return badRequest("File is required");
    let content = text;
    let filename = "statement";
    if (file) {
      filename = (file.name || "statement").slice(0, 200);
      if (file.size > 15 * 1024 * 1024) return badRequest("File is larger than 15 MB");
      const ext = safeExt(filename, "", "doc");
      if (!ext) return badRequest("File type is not allowed. Use image, PDF, CSV, TXT or Excel.");
      if (!content && ["csv", "txt"].includes(ext)) {
        content = await file.text();
      }
      // store original proof
      const stored = `${Date.now()}-${randomBytes(6).toString("hex")}.${ext}`;
      writeFileSync(join(userDir(userId), stored), Buffer.from(await file.arrayBuffer()));
      const billIns = db.query(
        `INSERT INTO bills (userId,title,category,merchant,billDate,amount,filePath,fileType,extractedText) VALUES (?,?,?,?,?,?,?,?,?)`
      ).run(userId, `Statement: ${filename}`.slice(0, 200), "Statement upload", null, new Date().toISOString().slice(0, 10), null,
        join(UPLOAD_ROOT, String(userId), stored), mimeForFile(stored), content.slice(0, 200000));
      const uploadId = Number(billIns.lastInsertRowid);
      const parsed = parseStatementText(content);
      // duplicate check against existing transactions
      const existing = db.query("SELECT date, amount, type, COALESCE(merchant,'') as merchant, COALESCE(description,'') as description FROM transactions WHERE userId=?").all(userId) as any[];
      const exKeys = new Set(existing.map((t) => `${t.date}|${Number(t.amount).toFixed(2)}|${t.type}`));
      const seen = new Set<string>();
      const rows = parsed.map((r) => {
        const key = `${r.date}|${r.amount.toFixed(2)}|${r.type}`;
        const duplicate = exKeys.has(key) || seen.has(key);
        seen.add(key);
        return { ...r, duplicate };
      });
      logAudit(userId, "UPLOAD", "statement", uploadId, `${filename} (${rows.length} rows)`);
      return json({ uploadId, filename, textFound: content.trim().length > 0, rows });
    }
    const parsed = parseStatementText(content);
    const existing = db.query("SELECT date, amount, type FROM transactions WHERE userId=?").all(userId) as any[];
    const exKeys = new Set(existing.map((t) => `${t.date}|${Number(t.amount).toFixed(2)}|${t.type}`));
    const seen = new Set<string>();
    const rows = parsed.map((r) => {
      const key = `${r.date}|${r.amount.toFixed(2)}|${r.type}`;
      const duplicate = exKeys.has(key) || seen.has(key);
      seen.add(key);
      return { ...r, duplicate };
    });
    return json({ uploadId: null, filename: "pasted text", textFound: true, rows });
  }
  if (path === "/api/import/confirm" && method === "POST") {
    const b = await readJson(req);
    if (!b) return badRequest("Invalid body");
    const accountId = Number(b.accountId);
    const acc = db.query("SELECT id FROM accounts WHERE id=? AND userId=?").get(accountId, userId);
    if (!acc) return badRequest("Select a valid account");
    const rows = Array.isArray(b.rows) ? b.rows : [];
    if (!rows.length) return badRequest("No rows selected");
    const paymentMethod = String(b.paymentMethod || "UPI");
    const force = b.force === true;
    let saved = 0, skipped = 0;
    let firstTxId: number | null = null;
    const savedIds: number[] = [];
    for (const r of rows) {
      if (r.include === false) continue;
      const date = toIsoDate(String(r.date || ""));
      if (!date) { skipped++; continue; }
      const type = r.type === "Income" ? "Income" : "Expense";
      const amount = Number(r.amount);
      if (!amount || amount <= 0) { skipped++; continue; }
      if (!force) {
        const dup = db.query(
          "SELECT id FROM transactions WHERE userId=? AND date=? AND type=? AND ABS(amount-?) < 0.01 LIMIT 1"
        ).get(userId, date, type, amount) as any;
        if (dup) { skipped++; continue; }
      }
      let categoryId: number | null = null;
      const catName = r.categoryName ? String(r.categoryName).trim() : (r.suggestedCategory || "").trim();
      if (catName && catName !== "None" && catName !== "--") {
        let cat = db.query("SELECT id FROM categories WHERE userId=? AND name=?").get(userId, catName) as any;
        if (!cat) {
          const kind = type === "Income" ? "income" : "expense";
          const ins = db.query("INSERT OR IGNORE INTO categories (userId,name,kind) VALUES (?,?,?)").run(userId, catName, kind);
          cat = { id: Number(ins.lastInsertRowid) || (db.query("SELECT id FROM categories WHERE userId=? AND name=?").get(userId, catName) as any)?.id };
        }
        categoryId = cat?.id ? Number(cat.id) : null;
      }
      const desc = r.description ? String(r.description).trim().slice(0, 200) : null;
      const merchant = r.merchant ? String(r.merchant).trim().slice(0, 120) : null;
      const ins = db.query(
        `INSERT INTO transactions (userId,date,type,amount,categoryId,paymentMethod,accountId,merchant,description,reference,notes)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      ).run(userId, date, type, amount, categoryId, paymentMethod, accountId, merchant, desc, "Statement import", b.uploadId ? `Import upload #${b.uploadId}` : "Smart import");
      const txId = Number(ins.lastInsertRowid);
      savedIds.push(txId);
      if (!firstTxId) firstTxId = txId;
      saved++;
    }
    if (b.uploadId && firstTxId) {
      const bill = db.query("SELECT id FROM bills WHERE id=? AND userId=?").get(Number(b.uploadId), userId) as any;
      if (bill) db.query("UPDATE bills SET transactionId=? WHERE id=? AND userId=?").run(firstTxId, bill.id, userId);
    }
    logAudit(userId, "IMPORT", "statement", b.uploadId ? Number(b.uploadId) : null, `saved=${saved} skipped=${skipped}`);
    return json({ saved, skipped, transactionIds: savedIds });
  }

  // ===== Analytics (all modules) =====
  if (path === "/api/analytics" && method === "GET") {
    const from = q(url, "from") || "0000-01-01";
    const to = q(url, "to") || "9999-12-31";
    const txTotals = db.query("SELECT type, SUM(amount) as total FROM transactions WHERE userId=? AND date>=? AND date<=? GROUP BY type").all(userId, from, to) as any[];
    const totals: Record<string, number> = { Income: 0, Expense: 0, Transfer: 0, Refund: 0 };
    for (const r of txTotals) totals[r.type] = Number(r.total || 0);
    const tradeRows = db.query("SELECT * FROM investment_trades WHERE userId=? AND date>=? AND date<=?",).all(userId, from, to) as any[];
    const invRealized = tradeRows.reduce((s, t) => s + Number(t.realizedPl || 0), 0);
    const invBought = tradeRows.filter((t) => t.txnType === "Buy" || t.txnType === "SIP").reduce((s, t) => s + Number(t.amount || 0), 0);
    const invSold = tradeRows.filter((t) => t.txnType === "Sell").reduce((s, t) => s + Number(t.amount || 0), 0);
    const invDividends = tradeRows.filter((t) => t.txnType === "Dividend").reduce((s, t) => s + Number(t.amount || 0), 0);
    const dt = dayTradeSummary(userId).trades.filter((t) => {
      const d = t.exitDate || t.entryDate;
      return d >= from && d <= to;
    });
    const dtClosed = dt.filter((t) => t.closed);
    const dayTrade = {
      trades: dt.length,
      netPl: dtClosed.reduce((s, t) => s + t.net, 0),
      grossPl: dtClosed.reduce((s, t) => s + t.gross, 0),
      charges: dtClosed.reduce((s, t) => s + t.charges, 0),
      wins: dtClosed.filter((t) => t.net > 0).length,
      losses: dtClosed.filter((t) => t.net < 0).length,
      winRate: dtClosed.length ? (dtClosed.filter((t) => t.net > 0).length / dtClosed.length) * 100 : 0,
      journal: dtClosed.map((t) => ({ date: t.exitDate || t.entryDate, symbol: t.symbol, side: t.side, qty: t.quantity, entry: t.entryPrice, exit: t.exitPrice, charges: t.charges, net: t.net })),
    };
    const mtf = mtfSummary(userId);
    const invSummary = investmentSummary(userId);
    // Monthly / quarterly / yearly cash flow series
    const monthly = db.query(
      `SELECT substr(date,1,7) as period,
        SUM(CASE WHEN type IN ('Income','Refund') THEN amount ELSE 0 END) as income,
        SUM(CASE WHEN type='Expense' THEN amount ELSE 0 END) as expense
       FROM transactions WHERE userId=? AND date>=? AND date<=? GROUP BY substr(date,1,7) ORDER BY period`
    ).all(userId, from, to) as any[];
    const quarterly = db.query(
      `SELECT substr(date,1,4) || '-Q' || CAST(((CAST(substr(date,6,2) AS INTEGER)-1)/3)+1 AS TEXT) as period,
        SUM(CASE WHEN type IN ('Income','Refund') THEN amount ELSE 0 END) as income,
        SUM(CASE WHEN type='Expense' THEN amount ELSE 0 END) as expense
       FROM transactions WHERE userId=? AND date>=? AND date<=? GROUP BY period ORDER BY period`
    ).all(userId, from, to) as any[];
    const yearly = db.query(
      `SELECT substr(date,1,4) as period,
        SUM(CASE WHEN type IN ('Income','Refund') THEN amount ELSE 0 END) as income,
        SUM(CASE WHEN type='Expense' THEN amount ELSE 0 END) as expense
       FROM transactions WHERE userId=? AND date>=? AND date<=? GROUP BY substr(date,1,4) ORDER BY period`
    ).all(userId, from, to) as any[];
    const dividendsList = db.query(
      `SELECT t.id, t.date, t.amount, t.notes, i.symbol, i.name FROM investment_trades t JOIN investments i ON i.id=t.investmentId
       WHERE t.userId=? AND t.txnType='Dividend' AND t.date>=? AND t.date<=? ORDER BY t.date DESC, t.id DESC LIMIT 100`
    ).all(userId, from, to);
    const netWorthHistory = db.query(
      "SELECT date, netWorth, assets, liabilities, investments, cash FROM wealth_snapshots WHERE userId=? AND date>=? AND date<=? ORDER BY date"
    ).all(userId, from === "0000-01-01" ? "0000-01-01" : from, to);
    const expenseBreakdown = db.query(
      `SELECT COALESCE(c.name,'Uncategorized') as category, SUM(t.amount) as total
       FROM transactions t LEFT JOIN categories c ON c.id=t.categoryId
       WHERE t.userId=? AND t.type='Expense' AND t.date>=? AND t.date<=? GROUP BY COALESCE(c.name,'Uncategorized') ORDER BY total DESC`
    ).all(userId, from, to);
    const dtMonthMap: Record<string, { period: string; trades: number; net: number }> = {};
    for (const t of dtClosed) {
      const p = String(t.exitDate || t.entryDate || "").slice(0, 7);
      if (!p) continue;
      if (!dtMonthMap[p]) dtMonthMap[p] = { period: p, trades: 0, net: 0 };
      dtMonthMap[p].trades++; dtMonthMap[p].net += t.net;
    }
    const tradingByMonth = Object.values(dtMonthMap).sort((a, b) => (a.period < b.period ? -1 : 1));
    // Budget vs actual for the selected year (fall back to the current year for open-ended ranges)
    let year = Number(String(to).slice(0, 4)) || new Date().getFullYear();
    if (year > new Date().getFullYear()) year = new Date().getFullYear();
    const budgetRows = db.query("SELECT * FROM budgets WHERE userId=? AND year=? ORDER BY month, category").all(userId, year) as any[];
    const budgetVsActual = budgetRows.map((b) => {
      let bFrom: string, bTo: string;
      if (Number(b.month) === 0) { bFrom = `${b.year}-01-01`; bTo = `${b.year}-12-31`; }
      else { const m = String(b.month).padStart(2, "0"); bFrom = `${b.year}-${m}-01`; const ld = new Date(b.year, Number(b.month), 0).getDate(); bTo = `${b.year}-${m}-${String(ld).padStart(2, "0")}`; }
      const r = db.query(
        `SELECT COALESCE(SUM(t.amount),0) as total FROM transactions t LEFT JOIN categories c ON c.id=t.categoryId
         WHERE t.userId=? AND t.type='Expense' AND t.date>=? AND t.date<=? AND (?='Overall' OR COALESCE(c.name,'Uncategorized')=?)`
      ).get(userId, bFrom, bTo, b.category, b.category) as any;
      const spent = Number(r?.total || 0);
      const limit = Number(b.limitAmount || 0);
      return { ...b, spent, remaining: limit - spent, pct: limit > 0 ? (spent / limit) * 100 : 0, label: Number(b.month) === 0 ? `Year ${b.year}` : `${String(b.month).padStart(2, "0")}/${b.year}` };
    });
    return json({
      totals,
      monthly, quarterly, yearly,
      investments: { realizedPl: invRealized, bought: invBought, sold: invSold, dividends: invDividends, ...invSummary },
      mtf: { openCount: mtf.openCount, outstanding: mtf.outstanding, pl: mtf.pl, accruedInterest: mtf.accruedInterest, positions: mtf.positions },
      dayTrading: dayTrade,
      budgetStatus: getPlanning(userId).budgetStatus,
      budgetVsActual,
      expenseBreakdown,
      dividendsList,
      netWorthHistory,
      topHoldings: invSummary.holdings.slice(0, 5),
      tradingByMonth,
    });
  }

  return null;
}
