// ApexBooks pro views: redesigned dashboard, categories, budgets & allocation,
// reminders & EMIs, trading journal (Intraday / F&O / Delivery), reports & analytics.
(function(){
"use strict";

// ---------- helpers ----------
function cssVar(name){ return getComputedStyle(document.documentElement).getPropertyValue(name).trim(); }
function themeColors(){
  const dark = document.documentElement.getAttribute("data-theme")==="dark";
  return {
    dark, text: cssVar("--text"), muted: cssVar("--muted"), border: cssVar("--border"), surface: cssVar("--surface"),
    grid: dark ? "rgba(255,255,255,.06)" : "rgba(15,23,42,.07)",
    green: "#22c55e", red: "#ef4444", blue: "#3b82f6", purple: "#a855f7", amber: "#f59e0b", teal: "#14b8a6", pink: "#ec4899", indigo: "#6366f1", orange: "#f97316"
  };
}
function palette(C){ return [C.green, C.blue, C.purple, C.amber, C.teal, C.pink, C.orange, C.indigo, C.red, "#84cc16"]; }
function hexA(hex, a){
  const h = String(hex||"").replace("#","");
  const n = parseInt(h.length===3 ? h.split("").map(x=>x+x).join("") : h, 16);
  return `rgba(${(n>>16)&255},${(n>>8)&255},${n&255},${a})`;
}
function fmtShort(n){
  const v = Number(n||0), a = Math.abs(v);
  if(a >= 10000000) return (v/10000000).toFixed(2).replace(/\.00$/,"")+"Cr";
  if(a >= 100000) return (v/100000).toFixed(2).replace(/\.00$/,"")+"L";
  if(a >= 1000) return (v/1000).toFixed(1).replace(/\.0$/,"")+"k";
  return String(Math.round(v));
}
function monthLabel(m){ if(!m) return ""; const [y,mm]=String(m).split("-"); const d=new Date(Number(y), Number(mm)-1, 1); return d.toLocaleString("en",{month:"short"})+" "+String(y).slice(2); }
function deltaRender(cur, prev, label, invert){
  if(prev===undefined || prev===null) return "";
  const p = prev===0 ? (cur===0 ? 0 : null) : ((cur-prev)/Math.abs(prev))*100;
  if(p===null) return `<span class="delta flat">new <span class="delta-vs">${esc(label||"")}</span></span>`;
  const up = p>0.05, down = p<-0.05;
  const cls = up ? (invert?"down":"up") : down ? (invert?"up":"down") : "flat";
  return `<span class="delta ${cls}">${p>0?"+":""}${p.toFixed(1)}% <span class="delta-vs">${esc(label||"vs prev period")}</span></span>`;
}
function ppDelta(cur, prev, label){
  if(prev===undefined || prev===null) return "";
  const d = cur - prev;
  const cls = d>0.05 ? "up" : d<-0.05 ? "down" : "flat";
  return `<span class="delta ${cls}">${d>0?"+":""}${d.toFixed(1)} pp <span class="delta-vs">${esc(label||"vs prev period")}</span></span>`;
}
function openModalHtml(html){
  document.getElementById("modal").innerHTML = html;
  document.getElementById("modalBackdrop").classList.add("open");
}
function closeModalHtml(){ document.getElementById("modalBackdrop").classList.remove("open"); }
function chartBase(C){
  return {
    responsive: true, maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: C.surface, titleColor: C.text, bodyColor: C.text, borderColor: C.border, borderWidth: 1, padding: 10, cornerRadius: 8,
        callbacks: { label: (ctx)=> ` ${ctx.dataset.label ? ctx.dataset.label+": " : ""}${money(ctx.parsed.y != null ? ctx.parsed.y : ctx.parsed)}` }
      }
    },
    scales: {
      x: { grid: { display: false }, border: { display: false }, ticks: { color: C.muted, font: { size: 11 } } },
      y: { grid: { color: C.grid }, border: { display: false }, ticks: { color: C.muted, font: { size: 11 }, callback: (v)=> fmtShort(v) } }
    }
  };
}
function drawArea(id, labels, series, C){
  const el = document.getElementById(id); if(!el || !window.Chart) return;
  charts[id] = new Chart(el, {
    type: "line",
    data: {
      labels,
      datasets: series.map(ds=>({
        label: ds.label, data: ds.data, borderColor: ds.color, borderWidth: 2, tension: .4,
        pointRadius: 0, pointHoverRadius: 4, pointHoverBackgroundColor: ds.color, fill: true,
        backgroundColor: (ctx)=>{
          const chart = ctx.chart;
          if(!chart.chartArea) return hexA(ds.color, .15);
          const g = chart.ctx.createLinearGradient(0, chart.chartArea.top, 0, chart.chartArea.bottom);
          g.addColorStop(0, hexA(ds.color, .34)); g.addColorStop(1, hexA(ds.color, 0));
          return g;
        }
      }))
    },
    options: chartBase(C)
  });
}
function drawBars(id, labels, series, C){
  const el = document.getElementById(id); if(!el || !window.Chart) return;
  charts[id] = new Chart(el, {
    type: "bar",
    data: { labels, datasets: series.map(ds=>({ label: ds.label, data: ds.data, backgroundColor: ds.colors || hexA(ds.color, .85), borderRadius: 6, borderSkipped: false, maxBarThickness: 34 })) },
    options: chartBase(C)
  });
}
function drawDoughnut(id, labels, values, C){
  const el = document.getElementById(id); if(!el || !window.Chart) return;
  const pal = palette(C);
  charts[id] = new Chart(el, {
    type: "doughnut",
    data: { labels, datasets: [{ data: values, backgroundColor: labels.map((_,i)=>pal[i%pal.length]), borderWidth: 0, hoverOffset: 4 }] },
    options: {
      responsive: true, maintainAspectRatio: false, cutout: "72%",
      plugins: {
        legend: { display: false },
        tooltip: { backgroundColor: C.surface, titleColor: C.text, bodyColor: C.text, borderColor: C.border, borderWidth: 1, padding: 10, cornerRadius: 8,
          callbacks: { label: (ctx)=> ` ${ctx.label}: ${money(ctx.parsed)}` } }
      }
    }
  });
}

// ---------- Dashboard ----------
let dashFilter = { mode: "6m", from: "", to: "" };
const DASH_RANGES = [["month","1M"],["3m","3M"],["6m","6M"],["1y","1Y"],["all","All"]];
const RANGE_TEXT = { month:"This month", "3m":"Last 3 months", "6m":"Last 6 months", "1y":"Last 12 months", all:"All time" };

// ---------- Dashboard date & time ----------
let dashClockTimer = null;
function clearDashClock(){ if(dashClockTimer){ clearInterval(dashClockTimer); dashClockTimer = null; } }
function tickDashClock(){
  const dateEl = document.getElementById("dashClockDate");
  const timeEl = document.getElementById("dashClockTime");
  if(!dateEl || !timeEl){ clearDashClock(); return; }
  const now = new Date();
  dateEl.textContent = now.toLocaleDateString(undefined, { weekday:"long", day:"numeric", month:"long", year:"numeric" });
  timeEl.textContent = [now.getHours(), now.getMinutes(), now.getSeconds()].map(n=>String(n).padStart(2,"0")).join(":");
  const tzEl = document.getElementById("dashClockTz");
  if(tzEl){
    const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || "").split("/").pop().replace(/_/g," ");
    tzEl.textContent = tz;
  }
}
function startDashClock(){ clearDashClock(); tickDashClock(); dashClockTimer = setInterval(tickDashClock, 1000); }

window.renderDashboard = async function(c){
  clearDashClock();
  destroyCharts();
  const f = dashFilter;
  const params = new URLSearchParams();
  if(f.mode==="custom" && f.from && f.to){ params.set("from", f.from); params.set("to", f.to); }
  else params.set("range", f.mode==="custom" ? "6m" : f.mode);
  const d = await api("/api/dashboard?"+params.toString());
  const C = themeColors();
  const pal = palette(C);
  const p = d.periodTotals || d.totals || {};
  const prev = d.prevTotals || {};
  const inv = d.investments || {};
  const mtf = d.mtf || {};
  const dt = d.dayTrading || {};
  const plan = d.planning || { budgetStatus: [], targets: {} };
  const pInc = Number(p.Income||0) + Number(p.Refund||0);
  const pExp = Number(p.Expense||0);
  const prevInc = Number(prev.Income||0) + Number(prev.Refund||0);
  const prevExp = Number(prev.Expense||0);
  const savings = Number(d.savingsThisPeriod != null ? d.savingsThisPeriod : (pInc - pExp));
  const prevSavings = Number(d.prevSavings||0);
  const rate = pInc > 0 ? (savings / pInc) * 100 : 0;
  const prevRate = prevInc > 0 ? (prevSavings / prevInc) * 100 : null;
  const rangeText = f.mode==="custom" ? `${fmtDate(f.from)} to ${fmtDate(f.to)}` : (RANGE_TEXT[f.mode] || "Selected period");
  const hasPrev = f.mode !== "all" && !!(d.prevRange && d.prevRange.from);
  const modOn = window.isModuleOn || (()=>true);
  const showIE = modOn("incomeexp"), showBudget = modOn("budgets"), showReminders = modOn("reminders"), showCats = modOn("categories"), showMtf = modOn("mtf"), showDay = modOn("daytrading");
  const showTrading = showDay || showMtf;

  const kpi = (label, value, hint, iconName, color, delta, valueColor) => `
    <div class="card kpi">
      <div class="kpi-top">
        <div><div class="label">${label}</div><div class="value" style="${valueColor?`color:${valueColor}`:""}">${value}</div></div>
        <div class="kpi-ico ${color}">${ico(iconName)}</div>
      </div>
      ${delta ? `<div style="margin-top:2px">${delta}</div>` : ""}
      ${hint ? `<div class="hint">${hint}</div>` : ""}
    </div>`;

  const plColor = (v)=> Number(v) >= 0 ? "var(--success)" : "var(--danger)";

  // Portfolio allocation
  const alloc = d.portfolioAllocation || [];
  const allocTotal = alloc.reduce((s,x)=>s+Number(x.total||0), 0);
  const allocHtml = alloc.length ? `
    <div class="donut-wrap">
      <div class="donut-box"><canvas id="chartAlloc"></canvas></div>
      <div class="legend">
        ${alloc.map((x,i)=>`<div class="legend-row">
          <div class="legend-name"><span class="dot" style="background:${pal[i%pal.length]}"></span><span>${esc(x.assetType)}</span></div>
          <div class="legend-val">${allocTotal>0?((Number(x.total)/allocTotal)*100).toFixed(1):"0"}%<small>${money(x.total)}</small></div>
        </div>`).join("")}
      </div>
    </div>` : `<div class="empty">No assets yet. Add an account or a holding to see allocation.</div>`;

  // Spending by category
  const cats = d.categoryBreakdown || [];
  const catTotal = cats.reduce((s,x)=>s+Number(x.total||0), 0);
  let catTop = cats.slice(0,5).map(x=>({ category:x.category, total:Number(x.total||0) }));
  const catRest = cats.slice(5).reduce((s,x)=>s+Number(x.total||0), 0);
  if(catRest > 0) catTop.push({ category:"Other categories", total:catRest });
  const catBars = catTop.length ? catTop.map((x,i)=>`
    <div class="bar-list-row">
      <div class="bar-list-head"><span class="legend-name"><span class="dot" style="background:${pal[i%pal.length]}"></span><strong>${esc(x.category||"Uncategorized")}</strong></span><span class="num">${money(x.total)} <span class="muted">${catTotal>0?((x.total/catTotal)*100).toFixed(0):"0"}%</span></span></div>
      <div class="progress"><span style="width:${catTotal>0?Math.min(100,(x.total/catTotal)*100):0}%;background:${pal[i%pal.length]}"></span></div>
    </div>`).join("") : `<div class="empty">No expenses in ${rangeText.toLowerCase()}.</div>`;

  // Top holdings
  const holdings = d.topHoldings || [];
  const holdingsHtml = holdings.length ? holdings.map(h=>`
    <div class="list-row">
      <div class="list-main">
        <div class="sym-chip">${esc(String(h.symbol||"?").slice(0,2).toUpperCase())}</div>
        <div><div class="list-title">${esc(h.symbol)}</div><div class="list-sub">${esc(h.assetType)}${h.name?" · "+esc(h.name):""} · qty ${Number(h.quantity||0).toFixed(2)}</div></div>
      </div>
      <div class="list-val num">${money(h.value)}<small style="color:${plColor(h.unrealizedPl)}">${Number(h.unrealizedPl)>=0?"+":""}${money(h.unrealizedPl)}</small></div>
    </div>`).join("") : `<div class="empty">No holdings yet. Add your first investment.</div>`;

  // Upcoming payments
  const upcoming = d.upcoming || [];
  const upcomingHtml = upcoming.length ? upcoming.map(r=>`
    <div class="list-row">
      <div class="list-main">
        <div class="sym-chip">${ico("bell")}</div>
        <div><div class="list-title">${esc(r.title)}</div><div class="list-sub"><span class="badge">${esc(r.kind||"Bill")}</span> Due ${fmtDate(r.dueDate)}${r.frequency && r.frequency!=="once"?" · "+esc(r.frequency):""}</div></div>
      </div>
      <div class="list-val num">${r.amount!=null?money(r.amount):""}</div>
    </div>`).join("") : `<div class="empty">No upcoming payments.</div>`;

  // Budget vs actual (current month)
  const budgets = plan.budgetStatus || [];
  const budgetHtml = budgets.length ? budgets.map(b=>{
    const pct = Number(b.pct||0);
    const cls = pct>=100 ? "over" : pct>=80 ? "warn" : "";
    const rem = Number(b.limitAmount||0) - Number(b.spent||0);
    return `<div class="bar-list-row">
      <div class="bar-list-head"><span><strong>${esc(b.category)}</strong> <span class="badge">${b.month===0?"Yearly":"Monthly"}</span></span><span class="num">${money(b.spent)} / ${money(b.limitAmount)}</span></div>
      <div class="progress ${cls}"><span style="width:${Math.min(100,pct)}%"></span></div>
      <div class="list-sub" style="margin-top:4px">${Math.round(pct)}% used · ${rem>=0 ? money(rem)+" left" : money(-rem)+" over limit"}</div>
    </div>`;
  }).join("") : `<div class="empty">No budgets set. Create one to track limits.</div>`;

  // Savings goals
  const goals = ["Savings","Emergency fund","Investment"].map(k=>{
    const t = (plan.targets && plan.targets[k]) || { target:0, actual:0 };
    const pct = t.target>0 ? Math.min(100,(t.actual/t.target)*100) : 0;
    return `<div class="bar-list-row">
      <div class="bar-list-head"><strong>${k}</strong><span class="num">${money(t.actual)} <span class="muted">/ ${money(t.target)}</span></span></div>
      <div class="progress"><span style="width:${pct}%"></span></div>
    </div>`;
  }).join("");

  const series = (d.series || []).map(s=>({ label: monthLabel(s.month), income:Number(s.income||0), expense:Number(s.expense||0) }));
  const hasSeries = series.length > 0;

  c.innerHTML = `
  <div class="dash-clock">
    <div class="dash-clock-left">
      <div class="dash-clock-ico">${ico("calendar")}</div>
      <div>
        <div class="dash-clock-label">Today</div>
        <div class="dash-clock-date" id="dashClockDate"></div>
      </div>
    </div>
    <div class="dash-clock-right">
      <div class="dash-clock-time" id="dashClockTime">--:--:--</div>
      <div class="dash-clock-tz" id="dashClockTz"></div>
    </div>
  </div>
  <div class="dash-toolbar">
    <div class="seg" id="dashRange">
      ${DASH_RANGES.map(([k,l])=>`<button data-range="${k}" class="${f.mode===k?"active":""}">${l}</button>`).join("")}
    </div>
    <div class="flex">
      <input class="input sm" type="date" id="dashFrom" value="${f.mode==="custom"?f.from:""}" style="width:136px" title="From date">
      <input class="input sm" type="date" id="dashTo" value="${f.mode==="custom"?f.to:""}" style="width:136px" title="To date">
      <button class="btn sm" id="dashApply">Apply</button>
    </div>
    <div class="quick-actions">
      <button class="qa-chip" data-go="add">${ico("plus")}Add transaction</button>
      <button class="qa-chip" data-go="bills">${ico("receipt")}Upload bill</button>
      <button class="qa-chip" data-go="import">${ico("upload")}Smart import</button>
      <button class="qa-chip" data-go="investments">${ico("briefcase")}Add investment</button>
      ${showDay?`<button class="qa-chip" data-go="daytrading">${ico("zap")}Add trade</button>`:""}
    </div>
  </div>

  <div class="grid cols-4">
    ${kpi("Total net worth", money(d.netWorth), `Assets ${money(d.assets)} · Liabilities ${money(d.liabilities)}`, "wallet", "green", deltaRender(d.netWorth, hasPrev?d.netWorthBase:null, "since period start"))}
    ${kpi("Bank & cash", money(d.available), `Cash ${money(d.cash)} · Bank ${money(d.bank)} · UPI ${money(d.upi)}`, "trendUp", "blue", "", "")}
    ${kpi("Income", money(pInc), rangeText, "trendUp", "green", hasPrev?deltaRender(pInc, prevInc, "vs prev period"):"")}
    ${kpi("Expenses", money(pExp), rangeText, "trendDown", "red", hasPrev?deltaRender(pExp, prevExp, "vs prev period", true):"")}
  </div>
  <div class="grid cols-4" style="margin-top:16px">
    ${kpi("Investment value", money(inv.value), `Invested ${money(inv.invested)}`, "briefcase", "purple", "", "")}
    ${kpi("Unrealised P/L", money(inv.unrealizedPl), `${Number(inv.unrealizedPct||0).toFixed(2)}% on invested capital`, "chart", "amber", "", plColor(inv.unrealizedPl))}
    ${kpi("Realised P/L", money(inv.realizedPl), `Dividends ${money(inv.dividends)}`, "coins", "green", "", plColor(inv.realizedPl))}
    ${kpi("Savings", money(savings), `Savings rate ${rate.toFixed(1)}%`, "target", "blue", hasPrev?ppDelta(rate, prevRate, "vs prev period"):"", plColor(savings))}
  </div>

  <div class="row-2 ${showIE?"":"single"}">
    ${showIE?`<div class="card">
      <div class="card-head">
        <div><h3 class="card-title">Cash flow</h3><div class="card-sub">Income and expenses · ${esc(rangeText)}</div></div>
        <div class="flex" style="font-size:12px;color:var(--muted)">
          <span class="legend-name"><span class="dot" style="background:${C.green}"></span>Income</span>
          <span class="legend-name"><span class="dot" style="background:${C.red}"></span>Expense</span>
        </div>
      </div>
      ${hasSeries ? `<div class="chart-box"><canvas id="chartFlow"></canvas></div>` : `<div class="empty">No transactions in this period. Add a transaction to see your cash flow.</div>`}
    </div>`:""}
    <div class="card">
      <div class="card-head"><h3 class="card-title">Portfolio allocation</h3></div>
      ${allocHtml}
    </div>
  </div>

  <div class="row-2 equal ${showCats?"":"single"}">
    <div class="card">
      <div class="card-head"><div><h3 class="card-title">Net worth history</h3><div class="card-sub">Recorded daily from your accounts, holdings and loans</div></div></div>
      ${(d.netWorthHistory||[]).length >= 2 ? `<div class="chart-box sm"><canvas id="chartNW"></canvas></div>` : `<div class="empty">Net worth is ${money(d.netWorth)} today. The history chart builds as the dashboard records your net worth each day.</div>`}
    </div>
    ${showCats?`<div class="card">
      <div class="card-head"><div><h3 class="card-title">Spending by category</h3><div class="card-sub">${esc(rangeText)}</div></div></div>
      ${catBars}
    </div>`:""}
  </div>

  <div class="row-2 equal ${showReminders?"":"single"}">
    <div class="card">
      <div class="card-head"><h3 class="card-title">Top holdings</h3><button class="btn sm ghost" data-go="investments">View all</button></div>
      ${holdingsHtml}
    </div>
    ${showReminders?`<div class="card">
      <div class="card-head"><h3 class="card-title">Upcoming payments</h3><button class="btn sm ghost" data-go="reminders">View all</button></div>
      ${upcomingHtml}
    </div>`:""}
  </div>

  <div class="row-2 equal ${showBudget?"":"single"}">
    ${showBudget?`<div class="card">
      <div class="card-head"><h3 class="card-title">Budget vs actual</h3><button class="btn sm ghost" data-go="budgets">Manage</button></div>
      ${budgetHtml}
    </div>`:""}
    <div class="card">
      <div class="card-head"><h3 class="card-title">Savings goals</h3>${showBudget?`<button class="btn sm ghost" data-go="budgets">Set targets</button>`:""}</div>
      ${goals}
      <div class="muted" style="font-size:11.5px;margin-top:10px">Emergency fund shows money in cash, savings bank and UPI wallets.</div>
    </div>
  </div>

  <div class="row-2 equal ${showTrading?"":"single"}" style="margin-top:16px">
    ${showTrading?`<div class="card">
      <div class="card-head"><div><h3 class="card-title">Trading snapshot</h3><div class="card-sub">${showDay&&showMtf?"Intraday, F&amp;O and MTF (separate from investments)":showDay?"Intraday and F&amp;O (separate from investments)":"MTF positions and margin"}</div></div>${showDay?`<button class="btn sm ghost" data-go="daytrading">Open journal</button>`:""}</div>
      <div class="grid ${showDay&&showMtf?"cols-2":"single"}" style="gap:12px">
        ${showDay?`<div class="kpi"><div class="label">Day trading net P/L</div><div class="value" style="color:${plColor(dt.netPl)}">${money(dt.netPl||0)}</div><div class="hint">${Number(dt.closedCount||0)} closed of ${Number(dt.total||0)} · Win rate ${Number(dt.winRate||0).toFixed(1)}%</div></div>`:""}
        ${showMtf?`<div class="kpi"><div class="label">MTF outstanding</div><div class="value">${money(mtf.outstanding||0)}</div><div class="hint">${Number(mtf.openCount||0)} open · Interest ${money(mtf.accruedInterest||0)} · P/L ${money(mtf.pl||0)}</div></div>`:""}
      </div>
    </div>`:""}
    <div class="card">
      <div class="card-head"><h3 class="card-title">Recent transactions</h3><button class="btn sm ghost" data-go="transactions">View all</button></div>
      ${renderTxTable(d.recent || [])}
    </div>
  </div>`;

  attachTxActions2();
  startDashClock();

  // toolbar events
  c.querySelectorAll("#dashRange button").forEach(b=>b.addEventListener("click",()=>{
    dashFilter = { mode: b.dataset.range, from: "", to: "" };
    renderDashboard(c);
  }));
  const applyBtn = document.getElementById("dashApply");
  if(applyBtn) applyBtn.addEventListener("click",()=>{
    const from = document.getElementById("dashFrom").value, to = document.getElementById("dashTo").value;
    if(!from || !to){ toast("Choose both dates"); return; }
    if(from > to){ toast("From date must be before To date"); return; }
    dashFilter = { mode: "custom", from, to };
    renderDashboard(c);
  });
  c.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",()=>navigate(b.dataset.go)));

  // charts
  if(hasSeries && showIE){
    drawArea("chartFlow", series.map(s=>s.label), [
      { label: "Income", data: series.map(s=>s.income), color: C.green },
      { label: "Expense", data: series.map(s=>s.expense), color: C.red },
    ], C);
  }
  if(alloc.length){
    drawDoughnut("chartAlloc", alloc.map(x=>x.assetType), alloc.map(x=>Number(x.total||0)), C);
  }
  const nwh = d.netWorthHistory || [];
  if(nwh.length >= 2){
    drawArea("chartNW", nwh.map(x=>fmtDate(x.date).slice(0,5)), [{ label: "Net worth", data: nwh.map(x=>Number(x.netWorth||0)), color: C.green }], C);
  }
};
window.renderDashboard = window.renderDashboard;

// ---------- Categories ----------
function catRows(rows){
  if(!rows.length) return `<div class="empty">No categories</div>`;
  const catColor=(name)=>{
    const pal=["#6366f1","#ec4899","#f59e0b","#10b981","#3b82f6","#8b5cf6","#ef4444","#14b8a6","#f97316","#06b6d4"];
    let h=0; for(const ch of String(name||"")) h=(h*31+ch.charCodeAt(0))>>>0;
    return pal[h%pal.length];
  };
  return `<div class="cat-list">`+
    rows.map(x=>{ const col=catColor(x.name); return `
      <div class="cat-row">
        <div class="cat-avatar" style="background:${col}1f;color:${col};border-color:${col}55">${esc(String(x.name||"?").trim().charAt(0).toUpperCase())}</div>
        <div class="cat-info"><div class="cat-name">${esc(x.name)} ${x.isDefault?'<span class="badge">Default</span>':""}</div><div class="cat-sub">${Number(x.txCount||0)} transaction(s)</div></div>
        <div class="cat-actions"><button class="btn ghost sm" data-edit-cat="${x.id}">Edit</button><button class="btn ghost sm" data-del-cat="${x.id}">Delete</button></div>
      </div>`; }).join("")+`</div>`;
}

window.renderCategories = async function(c){
  const d = await api("/api/categories");
  const cats = d.categories || [];
  const exp = cats.filter(x=>x.kind!=="income"), inc = cats.filter(x=>x.kind==="income");
  c.innerHTML = `
  <div class="card">
    <div class="card-head"><div><h3 class="card-title">Add category</h3><div class="card-sub">Categories are used in transactions, budgets, imports and reports</div></div></div>
    <div class="form-grid" style="max-width:640px">
      <div><label>Name</label><input class="input" id="catName" placeholder="e.g. House maintenance"></div>
      <div><label>Type</label><select class="input" id="catKind"><option value="expense">Expense</option><option value="income">Income</option></select></div>
    </div>
    <div style="margin-top:12px"><button class="btn primary" id="catAdd">+ Add category</button></div>
  </div>
  <div class="row-2 equal">
    <div class="card"><div class="card-head"><h3 class="card-title">Expense categories</h3><span class="badge expense">${exp.length}</span></div>${catRows(exp)}</div>
    <div class="card"><div class="card-head"><h3 class="card-title">Income categories</h3><span class="badge income">${inc.length}</span></div>${catRows(inc)}</div>
  </div>`;

  document.getElementById("catAdd").addEventListener("click", async ()=>{
    const name = document.getElementById("catName").value.trim();
    if(!name){ toast("Enter a category name"); return; }
    try{
      await api("/api/categories",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name, kind:document.getElementById("catKind").value})});
      toast("Category added"); renderCategories(c);
    }catch(e){ toast(e.data?.error||"Could not add category"); }
  });
  const find = (id)=> cats.find(x=>x.id===Number(id));
  c.querySelectorAll("[data-edit-cat]").forEach(b=>b.addEventListener("click",()=>{
    const cat = find(b.dataset.editCat); if(!cat) return;
    openModalHtml(`
      <h2>Edit category</h2>
      <label>Name</label><input class="input" id="mcName" value="${esc(cat.name)}">
      <label style="margin-top:10px">Type</label><select class="input" id="mcKind"><option value="expense" ${cat.kind!=="income"?"selected":""}>Expense</option><option value="income" ${cat.kind==="income"?"selected":""}>Income</option></select>
      <div style="margin-top:14px;display:flex;gap:8px"><button class="btn primary" id="mcSave">Save</button><button class="btn" id="mcCancel">Cancel</button></div>`);
    document.getElementById("mcCancel").addEventListener("click", closeModalHtml);
    document.getElementById("mcSave").addEventListener("click", async ()=>{
      try{
        await api("/api/categories/"+cat.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:document.getElementById("mcName").value, kind:document.getElementById("mcKind").value})});
        toast("Saved"); closeModalHtml(); renderCategories(c);
      }catch(e){ toast(e.data?.error||"Could not save"); }
    });
  }));
  c.querySelectorAll("[data-del-cat]").forEach(b=>b.addEventListener("click", async ()=>{
    const cat = find(b.dataset.delCat); if(!cat) return;
    if(!confirm(`Delete category "${cat.name}"?`)) return;
    try{
      await api("/api/categories/"+cat.id,{method:"DELETE"});
      toast("Deleted"); renderCategories(c);
    }catch(e){ toast(e.data?.error||"Could not delete"); }
  }));
};

// ---------- Budgets, allocation & goals ----------
window.renderBudgets = async function(c){
  const now = new Date();
  const month = now.getMonth()+1, year = now.getFullYear();
  const mm = String(month).padStart(2,"0");
  const lastDay = new Date(year, month, 0).getDate();
  const [d, allocD, cats, txs, yearTxs, targets] = await Promise.all([
    api("/api/budgets"),
    api("/api/allocations").catch(()=>({allocations:[],percentTotal:0,incomeThisMonth:0})),
    api("/api/categories").then(x=>x.categories).catch(()=>[]),
    api(`/api/transactions?from=${year}-${mm}-01&to=${year}-${mm}-${lastDay}&type=Expense`),
    api(`/api/transactions?from=${year}-01-01&to=${year}-12-31&type=Expense`),
    api("/api/targets").then(x=>x.targets).catch(()=>({})),
  ]);
  const usedMap = {}, yearMap = {};
  let totalUsed = 0, totalYear = 0;
  for(const t of txs.transactions){ const cat = t.categoryName||"Uncategorized"; usedMap[cat]=(usedMap[cat]||0)+Number(t.amount); totalUsed+=Number(t.amount); }
  for(const t of yearTxs.transactions){ const cat = t.categoryName||"Uncategorized"; yearMap[cat]=(yearMap[cat]||0)+Number(t.amount); totalYear+=Number(t.amount); }
  const budgets = (d.budgets||[]).filter(b => (b.month===month && b.year===year) || (b.month===0 && b.year===year));
  const allocs = allocD.allocations || [];
  const allocTotal = Number(allocD.percentTotal||0);
  const income = Number(allocD.incomeThisMonth||0);
  const KINDS = ["Needs","Wants","Investment","Savings","Emergency","Other"];

  c.innerHTML = `
  <div class="card">
    <div class="card-head">
      <div><h3 class="card-title">Income allocation</h3><div class="card-sub">Split your monthly income into needs, wants, investments and savings. Amounts use this month's income (${money(income)}).</div></div>
      <span class="badge ${Math.abs(allocTotal-100)<0.01?"primary":allocTotal>100?"expense":"refund"}">${allocTotal.toFixed(0)}% allocated</span>
    </div>
    <div id="allocList"></div>
    <div class="form-grid" style="margin-top:14px;max-width:820px">
      <div><label>Name</label><input class="input" id="alName" placeholder="e.g. Monthly SIP"></div>
      <div><label>Kind</label><select class="input" id="alKind">${KINDS.map(k=>`<option>${k}</option>`).join("")}</select></div>
      <div><label>Percent of income (%)</label><input class="input" id="alPct" type="number" step="0.01" min="0" max="100" placeholder="e.g. 20"></div>
      <div style="display:flex;align-items:flex-end"><button class="btn primary" id="alAdd" style="width:100%">+ Add allocation rule</button></div>
    </div>
  </div>

  <div class="card" style="margin-top:16px">
    <div class="card-head"><div><h3 class="card-title">Monthly & yearly budgets</h3><div class="card-sub">Expense limits with budget vs actual for ${mm}/${year}</div></div></div>
    <div class="form-grid" style="max-width:820px">
      <div><label>Budget period</label><select class="input" id="bPeriod"><option value="monthly">Monthly (${mm}/${year})</option><option value="yearly">Yearly (${year})</option></select></div>
      <div><label>Category</label><input class="input" id="bCat" list="bCatList" placeholder="e.g. Food & groceries or Overall"><datalist id="bCatList"><option value="Overall">${cats.map(x=>`<option value="${esc(x.name)}">`).join("")}</datalist></div>
      <div><label>Limit (₹)</label><input class="input" id="bLimit" type="number" step="0.01"></div>
      <div style="display:flex;align-items:flex-end"><button class="btn primary" id="bAdd" style="width:100%">Set budget</button></div>
    </div>
    <div id="budgetList" style="margin-top:16px"></div>
  </div>

  <div class="card" style="margin-top:16px">
    <div class="card-head"><div><h3 class="card-title">Savings & investment goals</h3><div class="card-sub">Monthly targets compared with actual progress</div></div></div>
    <div class="grid cols-3" id="targetGrid"></div>
  </div>`;

  // allocation list
  const alBox = document.getElementById("allocList");
  if(!allocs.length){
    alBox.innerHTML = `<div class="empty">No allocation rules yet. Example: Needs 50%, Wants 20%, Investment 20%, Emergency 10%.</div>`;
  } else {
    alBox.innerHTML = allocs.map(a=>{
      const pct = Number(a.percent||0);
      const amt = income>0 ? income*pct/100 : 0;
      const kindCls = a.kind==="Investment"?"transfer":a.kind==="Savings"||a.kind==="Emergency"?"income":a.kind==="Wants"?"refund":"";
      return `<div class="bar-list-row">
        <div class="bar-list-head">
          <span><strong>${esc(a.name)}</strong> <span class="badge ${kindCls}">${esc(a.kind)}</span></span>
          <span class="num">${pct.toFixed(1)}% · ${money(amt)}</span>
        </div>
        <div class="progress"><span style="width:${Math.min(100,pct)}%"></span></div>
        <div class="flex" style="margin-top:6px"><button class="btn ghost sm" data-edit-al="${a.id}">Edit</button><button class="btn ghost sm" data-del-al="${a.id}">Delete</button></div>
      </div>`;
    }).join("");
  }
  const findAl = (id)=> allocs.find(a=>a.id===Number(id));
  alBox.querySelectorAll("[data-del-al]").forEach(b=>b.addEventListener("click", async ()=>{
    const a = findAl(b.dataset.delAl); if(!a) return;
    if(!confirm(`Delete allocation "${a.name}"?`)) return;
    try{ await api("/api/allocations/"+a.id,{method:"DELETE"}); toast("Deleted"); renderBudgets(c); }catch(e){ toast(e.data?.error||"Failed"); }
  }));
  alBox.querySelectorAll("[data-edit-al]").forEach(b=>b.addEventListener("click", ()=>{
    const a = findAl(b.dataset.editAl); if(!a) return;
    openModalHtml(`
      <h2>Edit allocation rule</h2>
      <label>Name</label><input class="input" id="maName" value="${esc(a.name)}">
      <label style="margin-top:10px">Kind</label><select class="input" id="maKind">${KINDS.map(k=>`<option ${a.kind===k?"selected":""}>${k}</option>`).join("")}</select>
      <label style="margin-top:10px">Percent of income (%)</label><input class="input" id="maPct" type="number" step="0.01" min="0" max="100" value="${Number(a.percent||0)}">
      <div style="margin-top:14px;display:flex;gap:8px"><button class="btn primary" id="maSave">Save</button><button class="btn" id="maCancel">Cancel</button></div>`);
    document.getElementById("maCancel").addEventListener("click", closeModalHtml);
    document.getElementById("maSave").addEventListener("click", async ()=>{
      try{
        await api("/api/allocations/"+a.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:document.getElementById("maName").value, kind:document.getElementById("maKind").value, percent:Number(document.getElementById("maPct").value||0)})});
        toast("Saved"); closeModalHtml(); renderBudgets(c);
      }catch(e){ toast(e.data?.error||"Failed"); }
    });
  }));
  document.getElementById("alAdd").addEventListener("click", async ()=>{
    const name = document.getElementById("alName").value.trim();
    const percent = Number(document.getElementById("alPct").value||0);
    if(!name){ toast("Enter a name"); return; }
    if(!(percent>0)){ toast("Enter a percent above 0"); return; }
    try{
      await api("/api/allocations",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name, kind:document.getElementById("alKind").value, percent})});
      toast("Allocation added"); renderBudgets(c);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });

  // budget list
  const list = document.getElementById("budgetList");
  if(!budgets.length){
    list.innerHTML = `<div class="empty">No budgets set for this month or year.</div>`;
  } else {
    list.innerHTML = budgets.map(b=>{
      const yearly = b.month===0;
      const used = yearly ? (b.category==="Overall" ? totalYear : (yearMap[b.category]||0)) : (b.category==="Overall" ? totalUsed : (usedMap[b.category]||0));
      const pct = b.limitAmount>0 ? (used/b.limitAmount*100) : 0;
      const cls = pct>=100 ? "over" : pct>=80 ? "warn" : "";
      const rem = Number(b.limitAmount||0) - used;
      return `<div class="bar-list-row">
        <div class="bar-list-head"><span><strong>${esc(b.category)}</strong> <span class="badge">${yearly?"Yearly":"Monthly"}</span></span><span class="num">${money(used)} / ${money(b.limitAmount)}</span></div>
        <div class="progress ${cls}"><span style="width:${Math.min(100,pct)}%"></span></div>
        <div class="flex" style="justify-content:space-between;margin-top:5px">
          <span class="muted" style="font-size:12px">${pct.toFixed(0)}% used · ${rem>=0?money(rem)+" left":money(-rem)+" over limit"}${pct>=80?" · Alert":""}</span>
          <button class="btn ghost sm" data-del-budget="${b.id}">Delete</button>
        </div>
      </div>`;
    }).join("");
    list.querySelectorAll("[data-del-budget]").forEach(btn=>btn.addEventListener("click", async ()=>{
      if(!confirm("Delete this budget?")) return;
      await api("/api/budgets/"+btn.dataset.delBudget,{method:"DELETE"});
      toast("Deleted"); renderBudgets(c);
    }));
  }
  document.getElementById("bAdd").addEventListener("click", async ()=>{
    try{
      const period = document.getElementById("bPeriod").value;
      const cat = document.getElementById("bCat").value.trim();
      const limit = Number(document.getElementById("bLimit").value||0);
      if(!cat){ toast("Enter a category"); return; }
      if(!(limit>0)){ toast("Enter a limit above 0"); return; }
      await api("/api/budgets",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({month: period==="yearly"?0:month, year, category:cat, limitAmount:limit})});
      toast("Budget saved"); renderBudgets(c);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });

  // targets
  const tGrid = document.getElementById("targetGrid");
  tGrid.innerHTML = ["Savings","Emergency fund","Investment"].map(k=>{
    const t = targets[k] || {target:0, actual:0};
    const pct = t.target>0 ? Math.min(100, t.actual/t.target*100) : 0;
    return `<div class="card kpi">
      <div class="label">${k} target</div>
      <div class="value" style="font-size:18px">${money(t.actual)} <span class="muted" style="font-size:13px;font-weight:500">/ ${money(t.target)}</span></div>
      <div class="progress"><span style="width:${pct}%"></span></div>
      <div class="flex" style="margin-top:6px"><input class="input sm" type="number" step="0.01" data-target-input="${k}" value="${t.target||""}" placeholder="Monthly target (₹)" style="max-width:160px"><button class="btn sm" data-target-save="${k}">Save</button></div>
    </div>`;
  }).join("");
  tGrid.querySelectorAll("[data-target-save]").forEach(btn=>btn.addEventListener("click", async ()=>{
    const kind = btn.dataset.targetSave;
    const val = Number(tGrid.querySelector(`[data-target-input="${kind}"]`).value||0);
    try{ await api("/api/targets",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind, amount:val})}); toast("Target saved"); renderBudgets(c); }
    catch(e){ toast(e.data?.error||"Failed"); }
  }));
};

// ---------- Reminders & EMIs ----------
const REMINDER_KINDS = ["Bill","EMI","Credit card","Insurance","SIP","Subscription","Dividend","Other"];
const FREQUENCIES = [["once","Once"],["daily","Daily"],["weekly","Weekly"],["monthly","Monthly"],["yearly","Yearly"]];

window.renderReminders = async function(c){
  const [accounts, catD, d] = await Promise.all([
    api("/api/accounts").then(x=>x.accounts).catch(()=>[]),
    api("/api/categories").catch(()=>({categories:[]})),
    api("/api/reminders"),
  ]);
  const cats = catD.categories || [];
  const reminders = d.reminders || [];
  const today = new Date().toISOString().slice(0,10);
  const accOpts = (sel)=>`<option value="">None</option>`+accounts.map(a=>`<option value="${a.id}" ${Number(sel)===a.id?"selected":""}>${esc(a.name)}</option>`).join("");

  c.innerHTML = `
  <div class="card">
    <div class="card-head"><div><h3 class="card-title">Add bill, EMI or recurring payment</h3><div class="card-sub">Bills, EMIs, credit card dues, insurance, SIPs, subscriptions and dividend reminders</div></div></div>
    <div class="form-grid">
      <div><label>Title</label><input class="input" id="rmTitle" placeholder="e.g. Home loan EMI"></div>
      <div><label>Kind</label><select class="input" id="rmKind">${REMINDER_KINDS.map(k=>`<option>${k}</option>`).join("")}</select></div>
      <div><label>Category</label><input class="input" id="rmCat" list="rmCatList" placeholder="e.g. Electricity"><datalist id="rmCatList">${cats.map(x=>`<option value="${esc(x.name)}">`).join("")}</datalist></div>
      <div><label>Amount (₹)</label><input class="input" id="rmAmt" type="number" step="0.01"></div>
      <div><label>Account</label><select class="input" id="rmAcc">${accOpts(null)}</select></div>
      <div><label>Frequency</label><select class="input" id="rmFreq">${FREQUENCIES.map(([v,l])=>`<option value="${v}">${l}</option>`).join("")}</select></div>
      <div><label>Due date</label><input class="input" id="rmDue" type="date" value="${today}"></div>
      <div><label>Remind days before</label><input class="input" id="rmDays" type="number" min="0" value="3"></div>
    </div>
    <div style="margin-top:12px"><button class="btn primary" id="rmAdd">+ Add reminder</button></div>
  </div>
  <div class="card" style="margin-top:16px" id="rmList"></div>`;

  const list = document.getElementById("rmList");
  const renderList = ()=>{
    if(!reminders.length){ list.innerHTML = `<div class="empty">No reminders yet.</div>`; return; }
    list.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>Title</th><th>Kind</th><th>Due</th><th>Frequency</th><th class="right">Amount</th><th>Status</th><th></th></tr></thead>
      <tbody>${reminders.map(r=>{
        const overdue = !r.paid && r.dueDate < today;
        return `<tr>
          <td><strong>${esc(r.title)}</strong>${r.category?`<div class="muted" style="font-size:11.5px">${esc(r.category)}</div>`:""}</td>
          <td><span class="badge ${r.kind==="Dividend"?"income":"transfer"}">${esc(r.kind||"Bill")}</span></td>
          <td>${fmtDate(r.dueDate)}</td>
          <td>${esc(r.frequency||"once")}</td>
          <td class="right num">${r.amount!=null?money(r.amount):"-"}</td>
          <td>${r.paid?`<span class="badge income">Paid</span>`:overdue?`<span class="badge expense">Overdue</span>`:`<span class="badge refund">Pending</span>`}</td>
          <td class="right">
            ${!r.paid?`<button class="btn sm primary" data-post-rem="${r.id}">Post & pay</button> <button class="btn ghost sm" data-paid="${r.id}">Mark paid</button> `:""}
            <button class="btn ghost sm" data-del-rem="${r.id}">Delete</button>
          </td>
        </tr>`;
      }).join("")}</tbody></table></div>
      <div class="muted" style="font-size:12px;margin-top:10px">"Post &amp; pay" saves the payment as a real transaction (expense, or income for dividends) and moves recurring reminders to their next due date.</div>`;
    list.querySelectorAll("[data-paid]").forEach(b=>b.addEventListener("click", async ()=>{
      try{ await api("/api/reminders/"+b.dataset.paid+"/paid",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}); toast("Marked paid"); renderReminders(c); }
      catch(e){ toast(e.data?.error||"Failed"); }
    }));
    list.querySelectorAll("[data-del-rem]").forEach(b=>b.addEventListener("click", async ()=>{
      if(!confirm("Delete this reminder?")) return;
      await api("/api/reminders/"+b.dataset.delRem,{method:"DELETE"});
      toast("Deleted"); renderReminders(c);
    }));
    list.querySelectorAll("[data-post-rem]").forEach(b=>b.addEventListener("click", ()=>{
      const r = reminders.find(x=>x.id===Number(b.dataset.postRem)); if(!r) return;
      if(r.amount==null){ toast("Set an amount on this reminder first"); return; }
      if(!accounts.length){ toast("Add an account first"); return; }
      openModalHtml(`
        <h2>Post payment: ${esc(r.title)}</h2>
        <div class="muted" style="margin-bottom:10px">This saves a transaction of ${money(r.amount)} and marks the reminder as paid${r.frequency && r.frequency!=="once"?" (next due date is created automatically)":""}.</div>
        <div class="form-grid">
          <div><label>Pay from / into account</label><select class="input" id="prAcc">${accounts.map(a=>`<option value="${a.id}" ${Number(r.accountId)===a.id?"selected":""}>${esc(a.name)} (${esc(a.type)})</option>`).join("")}</select></div>
          <div><label>Payment method</label><select class="input" id="prPM">${["UPI","Cash","Bank transfer","Debit card","Credit card","Google Pay","PhonePe","Paytm","Net banking"].map(x=>`<option ${x==="Bank transfer"?"selected":""}>${x}</option>`).join("")}</select></div>
          <div><label>Date</label><input class="input" id="prDate" type="date" value="${today}"></div>
        </div>
        <div style="margin-top:14px;display:flex;gap:8px"><button class="btn primary" id="prSave">Save transaction &amp; mark paid</button><button class="btn" id="prCancel">Cancel</button></div>`);
      document.getElementById("prCancel").addEventListener("click", closeModalHtml);
      document.getElementById("prSave").addEventListener("click", async ()=>{
        try{
          await api("/api/reminders/"+r.id+"/paid",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
            post:true, accountId:Number(document.getElementById("prAcc").value), paymentMethod:document.getElementById("prPM").value, date:document.getElementById("prDate").value
          })});
          toast("Transaction saved and reminder paid"); closeModalHtml(); renderReminders(c);
        }catch(e){ toast(e.data?.error||"Failed"); }
      });
    }));
  };
  renderList();

  document.getElementById("rmAdd").addEventListener("click", async ()=>{
    try{
      await api("/api/reminders",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        title: document.getElementById("rmTitle").value,
        kind: document.getElementById("rmKind").value,
        category: document.getElementById("rmCat").value,
        amount: document.getElementById("rmAmt").value ? Number(document.getElementById("rmAmt").value) : null,
        accountId: document.getElementById("rmAcc").value || null,
        frequency: document.getElementById("rmFreq").value,
        dueDate: document.getElementById("rmDue").value,
        remindDaysBefore: Number(document.getElementById("rmDays").value||3),
      })});
      toast("Reminder saved"); renderReminders(c);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
};

// ---------- Trading journal (Intraday / F&O / Delivery) ----------
let dtSegment = "All";
const SEGMENTS = ["Intraday","F&O","Delivery"];

window.renderDayTrading = async function(c){
  const d = await api("/api/daytrades");
  const all = d.trades || [];
  const trades = dtSegment==="All" ? all : all.filter(t=>(t.segment||"Intraday")===dtSegment);
  const bySeg = d.bySegment || [];
  const segNet = (seg)=> seg==="All" ? Number(d.netPl||0) : Number((bySeg.find(x=>x.segment===seg)||{}).net||0);
  const segCount = (seg)=> seg==="All" ? all.length : all.filter(t=>(t.segment||"Intraday")===seg).length;
  const plColor = (v)=> Number(v)>=0 ? "var(--success)" : "var(--danger)";

  c.innerHTML = `
  <div class="grid cols-4">
    <div class="card kpi"><div class="kpi-top"><div><div class="label">Net profit / loss</div><div class="value" style="color:${plColor(d.netPl)}">${money(d.netPl)}</div></div><div class="kpi-ico green">${ico("zap")}</div></div><div class="hint">Today ${money(d.todayPl)} · Gross ${money(d.grossPl)}</div></div>
    <div class="card kpi"><div class="kpi-top"><div><div class="label">Win rate</div><div class="value">${Number(d.winRate||0).toFixed(1)}%</div></div><div class="kpi-ico blue">${ico("target")}</div></div><div class="hint">${d.wins} wins / ${d.losses} losses</div></div>
    <div class="card kpi"><div class="kpi-top"><div><div class="label">Charges paid</div><div class="value">${money(d.charges)}</div></div><div class="kpi-ico amber">${ico("receipt")}</div></div><div class="hint">Brokerage, taxes and other charges</div></div>
    <div class="card kpi"><div class="kpi-top"><div><div class="label">Trades</div><div class="value">${d.total}</div></div><div class="kpi-ico purple">${ico("list")}</div></div><div class="hint">${d.closedCount} closed · best ${money(d.best)} · worst ${money(d.worst)}</div></div>
  </div>

  <div class="card" style="margin-top:16px">
    <div class="card-head">
      <div><h3 class="card-title">Trading journal</h3><div class="card-sub">Intraday and F&amp;O trades are kept separate from long-term investments. Delivery holdings live in Investments.</div></div>
      <button class="btn primary" id="dtAdd">+ Add trade</button>
    </div>
    <div class="seg" id="dtSegs" style="margin-bottom:12px">
      ${["All",...SEGMENTS].map(s=>`<button data-seg="${s}" class="${dtSegment===s?"active":""}">${s} (${segCount(s)}) · ${fmtShort(segNet(s))}</button>`).join("")}
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Entry</th><th>Exit</th><th>Segment</th><th>Symbol</th><th>Side</th><th class="right">Qty</th><th class="right">Entry ₹</th><th class="right">Exit ₹</th><th>Strategy</th><th class="right">Charges</th><th class="right">Net P/L</th><th>Proof</th><th></th></tr></thead>
      <tbody>${trades.length ? trades.map(t=>`<tr>
        <td>${fmtDate(t.entryDate)}</td>
        <td>${t.exitDate?fmtDate(t.exitDate):`<span class="badge">Open</span>`}</td>
        <td><span class="badge ${t.segment==="F&O"?"refund":t.segment==="Delivery"?"transfer":""}">${esc(t.segment||"Intraday")}</span></td>
        <td><strong>${esc(t.symbol)}</strong></td>
        <td><span class="badge ${t.side==="Short"?"refund":"transfer"}">${esc(t.side)}</span></td>
        <td class="right num">${Number(t.quantity).toFixed(2)}</td>
        <td class="right num">${money(t.entryPrice)}</td>
        <td class="right num">${t.exitPrice!=null?money(t.exitPrice):"-"}</td>
        <td>${esc(t.strategy||"-")}</td>
        <td class="right num">${money(t.charges)}</td>
        <td class="right num" style="color:${plColor(t.net)}">${t.closed?money(t.net):"-"}</td>
        <td>${t.screenshot?`<a class="btn ghost sm" href="/api/daytrades/${t.id}/screenshot" target="_blank" rel="noopener">Chart</a>`:""}${t.contractNote?`<a class="btn ghost sm" href="/api/daytrades/${t.id}/contract-note" target="_blank" rel="noopener">Note</a>`:""}${!t.screenshot && !t.contractNote?"-":""}</td>
        <td class="right"><button class="btn ghost sm" data-edit-dt="${t.id}">Edit</button><button class="btn ghost sm" data-del-dt="${t.id}">Del</button></td>
      </tr>`).join("") : `<tr><td colspan="13"><div class="empty">No trades in this segment yet.</div></td></tr>`}</tbody>
    </table></div>
  </div>

  <div class="card" style="margin-top:16px">
    <div class="card-head"><h3 class="card-title">Daily performance</h3></div>
    <div class="table-wrap"><table><thead><tr><th>Date</th><th class="right">Trades</th><th class="right">Net P/L</th></tr></thead><tbody>
      ${(d.journal||[]).length ? d.journal.map(j=>`<tr><td>${fmtDate(j.date)}</td><td class="right num">${j.trades}</td><td class="right num" style="color:${plColor(j.net)}">${money(j.net)}</td></tr>`).join("") : `<tr><td colspan="3"><div class="empty">No closed trades yet</div></td></tr>`}
    </tbody></table></div>
  </div>`;

  c.querySelectorAll("#dtSegs button").forEach(b=>b.addEventListener("click",()=>{ dtSegment = b.dataset.seg; renderDayTrading(c); }));
  document.getElementById("dtAdd").addEventListener("click", ()=>openTradeModalPro());
  c.querySelectorAll("[data-edit-dt]").forEach(b=>b.addEventListener("click",()=>openTradeModalPro(all.find(t=>t.id===Number(b.dataset.editDt)))));
  c.querySelectorAll("[data-del-dt]").forEach(b=>b.addEventListener("click", async ()=>{
    if(!confirm("Delete this trade?")) return;
    try{ await api("/api/daytrades/"+b.dataset.delDt,{method:"DELETE"}); toast("Deleted"); renderDayTrading(c); }catch(e){ toast(e.data?.error||"Failed"); }
  }));
};

function openTradeModalPro(t=null){
  const isEdit = !!t;
  const today = new Date().toISOString().slice(0,10);
  openModalHtml(`
    <h2>${isEdit?"Edit trade":"Add trade"}</h2>
    <div class="form-grid">
      <div><label>Segment</label><select class="input" id="dSegment">${SEGMENTS.map(s=>`<option ${ (t?.segment||"Intraday")===s?"selected":""}>${s}</option>`).join("")}</select></div>
      <div><label>Symbol</label><input class="input" id="dSymbol" value="${esc(t?.symbol||"")}" placeholder="e.g. RELIANCE or NIFTY 24500 CE"></div>
      <div><label>Side</label><select class="input" id="dSide"><option ${t?.side!=="Short"?"selected":""}>Long</option><option ${t?.side==="Short"?"selected":""}>Short</option></select></div>
      <div><label>Strategy</label><input class="input" id="dStrategy" value="${esc(t?.strategy||"")}" placeholder="e.g. Breakout, Option buying, Scalping"></div>
      <div><label>Quantity (units; F&amp;O = lots × lot size)</label><input class="input" id="dQty" type="number" step="0.0001" value="${t?.quantity??""}"></div>
      <div><label>Entry price (₹)</label><input class="input" id="dEntry" type="number" step="0.01" value="${t?.entryPrice??""}"></div>
      <div><label>Exit price (₹) - leave empty if open</label><input class="input" id="dExit" type="number" step="0.01" value="${t?.exitPrice??""}"></div>
      <div><label>Entry date</label><input class="input" id="dEntryDate" type="date" value="${t?.entryDate||today}"></div>
      <div><label>Exit date</label><input class="input" id="dExitDate" type="date" value="${t?.exitDate||today}"></div>
      <div><label>Brokerage (₹)</label><input class="input" id="dBrok" type="number" step="0.01" value="${t?.brokerage??0}"></div>
      <div><label>Taxes (₹) (STT, GST, stamp duty)</label><input class="input" id="dTax" type="number" step="0.01" value="${t?.taxes??0}"></div>
      <div><label>Other charges (₹)</label><input class="input" id="dOther" type="number" step="0.01" value="${t?.otherCharges??0}"></div>
      <div style="grid-column:1/-1"><label>Notes</label><textarea class="input" id="dNotes">${esc(t?.notes||"")}</textarea></div>
      <div><label>Trading screenshot (image)</label><input class="input" id="dShot" type="file" accept="image/*"></div>
      <div><label>Contract note (PDF, image, Excel, CSV)</label><input class="input" id="dNote" type="file" accept=".pdf,.csv,.txt,.xlsx,.xls,image/*"></div>
    </div>
    ${t?.screenshot||t?.contractNote?`<div class="muted" style="margin-top:8px;font-size:12px">Saved proof: ${t?.screenshot?`<a href="/api/daytrades/${t.id}/screenshot" target="_blank" rel="noopener">Screenshot</a>`:""}${t?.screenshot&&t?.contractNote?" · ":""}${t?.contractNote?`<a href="/api/daytrades/${t.id}/contract-note" target="_blank" rel="noopener">Contract note</a>`:""}</div>`:""}
    <div class="muted" style="margin-top:8px;font-size:12px">Net P/L = (exit − entry) × quantity − brokerage − taxes − other charges. Short trades use (entry − exit).</div>
    <div style="margin-top:14px;display:flex;gap:8px"><button class="btn primary" id="dSave">Save</button><button class="btn" id="dCancel">Cancel</button></div>`);
  document.getElementById("dCancel").addEventListener("click", closeModalHtml);
  document.getElementById("dSave").addEventListener("click", async ()=>{
    try{
      let shot = t?.screenshot, shotType = t?.screenshotType;
      const shotInput = document.getElementById("dShot");
      if(shotInput.files.length){
        const form = new FormData(); form.append("file", shotInput.files[0]);
        const up = await api("/api/daytrades/screenshot",{method:"POST",body:form});
        shot = up.screenshot; shotType = up.screenshotType;
      }
      let note = t?.contractNote || null;
      const noteInput = document.getElementById("dNote");
      if(noteInput.files.length){
        const form = new FormData(); form.append("file", noteInput.files[0]);
        const up = await api("/api/daytrades/contract-note",{method:"POST",body:form});
        note = up.contractNote;
      }
      const exitRaw = document.getElementById("dExit").value;
      const payload = {
        segment: document.getElementById("dSegment").value,
        symbol: document.getElementById("dSymbol").value,
        side: document.getElementById("dSide").value,
        strategy: document.getElementById("dStrategy").value,
        quantity: Number(document.getElementById("dQty").value||0),
        entryPrice: Number(document.getElementById("dEntry").value||0),
        exitPrice: exitRaw==="" ? null : Number(exitRaw),
        entryDate: document.getElementById("dEntryDate").value,
        exitDate: exitRaw==="" ? null : document.getElementById("dExitDate").value,
        brokerage: Number(document.getElementById("dBrok").value||0),
        taxes: Number(document.getElementById("dTax").value||0),
        otherCharges: Number(document.getElementById("dOther").value||0),
        notes: document.getElementById("dNotes").value,
        screenshot: shot, screenshotType: shotType, contractNote: note
      };
      if(!payload.symbol){ toast("Enter a symbol"); return; }
      try{
        if(isEdit) await api("/api/daytrades/"+t.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
        else await api("/api/daytrades",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      }catch(e){
        if(e.status===409){ if(!confirm("Possible duplicate trade. Save anyway?")) return; await api("/api/daytrades",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload, force:true})}); }
        else throw e;
      }
      toast("Trade saved"); closeModalHtml(); renderView(state.view);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

// ---------- Reports & analytics ----------
const R_GROUP = [["monthly","Monthly"],["quarterly","Quarterly"],["yearly","Yearly"]];
let reportFrom = "", reportTo = "", reportGroup = "monthly", reportData = null;

async function ensureXLSX(){
  if(window.XLSX) return;
  await new Promise((res,rej)=>{ const s=document.createElement("script"); s.src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js"; s.onload=res; s.onerror=rej; document.head.appendChild(s); });
}

window.renderReports = async function(c){
  destroyCharts();
  const now = new Date();
  const today = now.toISOString().slice(0,10);
  if(!reportFrom){
    // Default range: current Indian financial year (1 April to 31 March)
    const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
    reportFrom = `${fyStartYear}-04-01`;
  }
  if(!reportTo) reportTo = today;
  c.innerHTML = `
  <div class="card">
    <div class="dash-toolbar" style="margin-bottom:0">
      <div class="flex">
        <label style="margin:0">From</label><input class="input sm" type="date" id="rFrom" value="${reportFrom}" style="width:140px">
        <label style="margin:0 0 0 6px">To</label><input class="input sm" type="date" id="rTo" value="${reportTo}" style="width:140px">
        <button class="btn sm primary" id="rRun">Run report</button>
      </div>
      <div class="flex">
        <div class="seg" id="rGroup">${R_GROUP.map(([k,l])=>`<button data-group="${k}" class="${reportGroup===k?"active":""}">${l}</button>`).join("")}</div>
        <button class="btn sm" id="rCsv">${ico("download")}CSV</button>
        <button class="btn sm" id="rXlsx">Excel</button>
        <button class="btn sm" id="rPdf">Print / PDF</button>
      </div>
    </div>
  </div>
  <div id="rBody" style="margin-top:16px"><div class="empty">Loading report...</div></div>`;

  const run = async ()=>{
    const from = document.getElementById("rFrom").value || "0000-01-01";
    const to = document.getElementById("rTo").value || "9999-12-31";
    reportFrom = document.getElementById("rFrom").value; reportTo = document.getElementById("rTo").value;
    if(reportFrom && reportTo && reportFrom > reportTo){ toast("From date must be before To date"); return; }
    destroyCharts();
    const body = document.getElementById("rBody");
    body.innerHTML = `<div class="empty">Loading report...</div>`;
    const d = await api(`/api/analytics?from=${from}&to=${to}`);
    reportData = d;
    const C = themeColors();
    const pal = palette(C);
    const plColor = (v)=> Number(v)>=0 ? "var(--success)" : "var(--danger)";
    const t = d.totals || {};
    const income = Number(t.Income||0) + Number(t.Refund||0);
    const expense = Number(t.Expense||0);
    const saved = income - expense;
    const rate = income>0 ? (saved/income)*100 : 0;
    const inv = d.investments || {};
    const dt = d.dayTrading || {};
    const mtf = d.mtf || {};
    const series = d[reportGroup] || [];
    const flow = series.map(s=>({ label: reportGroup==="monthly"?monthLabel(s.period):s.period, income:Number(s.income||0), expense:Number(s.expense||0) }));
    const exp = d.expenseBreakdown || [];
    const expTotal = exp.reduce((s,x)=>s+Number(x.total||0), 0);
    const tradeMonths = d.tradingByMonth || [];
    const dividends = d.dividendsList || [];
    const divPeriod = dividends.reduce((s,x)=>s+Number(x.amount||0), 0);
    const budgets = d.budgetVsActual || [];
    const nwh = d.netWorthHistory || [];

    body.innerHTML = `
    <div class="grid cols-4">
      <div class="card kpi"><div class="kpi-top"><div><div class="label">Income</div><div class="value">${money(income)}</div></div><div class="kpi-ico green">${ico("trendUp")}</div></div><div class="hint">Includes refunds</div></div>
      <div class="card kpi"><div class="kpi-top"><div><div class="label">Expenses</div><div class="value">${money(expense)}</div></div><div class="kpi-ico red">${ico("trendDown")}</div></div><div class="hint">Transfers excluded</div></div>
      <div class="card kpi"><div class="kpi-top"><div><div class="label">Net savings</div><div class="value" style="color:${plColor(saved)}">${money(saved)}</div></div><div class="kpi-ico blue">${ico("target")}</div></div><div class="hint">Savings rate ${rate.toFixed(1)}%</div></div>
      <div class="card kpi"><div class="kpi-top"><div><div class="label">Dividends received</div><div class="value">${money(divPeriod)}</div></div><div class="kpi-ico purple">${ico("coins")}</div></div><div class="hint">${dividends.length} record(s) in range · All time ${money(inv.dividends)}</div></div>
    </div>
    <div class="grid cols-4" style="margin-top:16px">
      <div class="card kpi"><div class="kpi-top"><div><div class="label">Portfolio value</div><div class="value">${money(inv.value)}</div></div><div class="kpi-ico green">${ico("briefcase")}</div></div><div class="hint">Invested ${money(inv.invested)}</div></div>
      <div class="card kpi"><div class="kpi-top"><div><div class="label">Unrealised P/L</div><div class="value" style="color:${plColor(inv.unrealizedPl)}">${money(inv.unrealizedPl)}</div></div><div class="kpi-ico amber">${ico("chart")}</div></div><div class="hint">${Number(inv.unrealizedPct||0).toFixed(2)}%</div></div>
      <div class="card kpi"><div class="kpi-top"><div><div class="label">Realised P/L (period)</div><div class="value" style="color:${plColor(inv.realizedPl)}">${money(inv.realizedPl)}</div></div><div class="kpi-ico purple">${ico("coins")}</div></div><div class="hint">Bought ${money(inv.bought)} · Sold ${money(inv.sold)}</div></div>
      <div class="card kpi"><div class="kpi-top"><div><div class="label">Trading net P/L (period)</div><div class="value" style="color:${plColor(dt.netPl)}">${money(dt.netPl)}</div></div><div class="kpi-ico blue">${ico("zap")}</div></div><div class="hint">${dt.trades} trades · Win rate ${Number(dt.winRate||0).toFixed(1)}% · Charges ${money(dt.charges)}</div></div>
    </div>

    <div class="row-2">
      <div class="card">
        <div class="card-head"><div><h3 class="card-title">Income vs expense</h3><div class="card-sub">Grouped by ${reportGroup}</div></div>
          <div class="flex" style="font-size:12px;color:var(--muted)"><span class="legend-name"><span class="dot" style="background:${C.green}"></span>Income</span><span class="legend-name"><span class="dot" style="background:${C.red}"></span>Expense</span></div></div>
        ${flow.length ? `<div class="chart-box"><canvas id="chartRFlow"></canvas></div>` : `<div class="empty">No transactions in this range.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><div><h3 class="card-title">Expense breakdown</h3><div class="card-sub">${exp.length} categories</div></div></div>
        ${exp.length ? `<div class="donut-wrap"><div class="donut-box"><canvas id="chartRExp"></canvas></div><div class="legend">${exp.slice(0,7).map((x,i)=>`<div class="legend-row"><div class="legend-name"><span class="dot" style="background:${pal[i%pal.length]}"></span><span>${esc(x.category)}</span></div><div class="legend-val">${expTotal>0?((Number(x.total)/expTotal)*100).toFixed(1):"0"}%<small>${money(x.total)}</small></div></div>`).join("")}</div></div>` : `<div class="empty">No expenses in this range.</div>`}
      </div>
    </div>

    <div class="row-2 equal">
      <div class="card">
        <div class="card-head"><div><h3 class="card-title">Trading performance</h3><div class="card-sub">Net P/L after charges by month</div></div></div>
        ${tradeMonths.length ? `<div class="chart-box sm"><canvas id="chartRTrade"></canvas></div>` : `<div class="empty">No closed day trades in this range.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><div><h3 class="card-title">Net worth history</h3><div class="card-sub">Recorded daily snapshots</div></div></div>
        ${nwh.length >= 2 ? `<div class="chart-box sm"><canvas id="chartRNW"></canvas></div>` : `<div class="empty">No net worth history in this range yet. Open the dashboard each day to record snapshots.</div>`}
      </div>
    </div>

    <div class="row-2 equal">
      <div class="card">
        <div class="card-head"><div><h3 class="card-title">Dividend history</h3><div class="card-sub">From investment holdings</div></div></div>
        ${dividends.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Symbol</th><th class="right">Amount</th><th>Notes</th></tr></thead><tbody>${dividends.map(x=>`<tr><td>${fmtDate(x.date)}</td><td><strong>${esc(x.symbol)}</strong>${x.name?` <span class="muted">${esc(x.name)}</span>`:""}</td><td class="right num">${money(x.amount)}</td><td>${esc(x.notes||"")}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No dividends recorded in this range.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><div><h3 class="card-title">Budget vs actual</h3><div class="card-sub">Budgets for ${String(to).slice(0,4)}</div></div></div>
        ${budgets.length ? `<div class="table-wrap"><table><thead><tr><th>Period</th><th>Category</th><th class="right">Limit</th><th class="right">Spent</th><th class="right">Remaining</th><th class="right">Used</th></tr></thead><tbody>${budgets.map(b=>`<tr><td>${esc(b.label)}</td><td><strong>${esc(b.category)}</strong></td><td class="right num">${money(b.limitAmount)}</td><td class="right num">${money(b.spent)}</td><td class="right num" style="color:${b.remaining>=0?"var(--success)":"var(--danger)"}">${money(b.remaining)}</td><td class="right num">${Number(b.pct||0).toFixed(0)}%</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No budgets set for this year.</div>`}
      </div>
    </div>

    <div class="row-2 equal">
      <div class="card">
        <div class="card-head"><div><h3 class="card-title">Top holdings</h3><div class="card-sub">Current value and unrealised P/L</div></div></div>
        ${(d.topHoldings||[]).length ? `<div class="table-wrap"><table><thead><tr><th>Asset</th><th>Symbol</th><th class="right">Qty</th><th class="right">Avg</th><th class="right">Current</th><th class="right">Value</th><th class="right">Unrealised P/L</th></tr></thead><tbody>${d.topHoldings.map(h=>`<tr><td>${esc(h.assetType)}</td><td><strong>${esc(h.symbol)}</strong></td><td class="right num">${Number(h.quantity).toFixed(2)}</td><td class="right num">${money(h.avgPrice)}</td><td class="right num">${money(h.currentPrice)}</td><td class="right num">${money(h.value)}</td><td class="right num" style="color:${plColor(h.unrealizedPl)}">${money(h.unrealizedPl)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">No holdings yet.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><div><h3 class="card-title">MTF summary</h3><div class="card-sub">Margin trading positions in this range</div></div></div>
        <div class="grid cols-2" style="gap:12px">
          <div class="kpi"><div class="label">Open positions</div><div class="value" style="font-size:18px">${Number(mtf.openCount||0)}</div></div>
          <div class="kpi"><div class="label">Outstanding borrowed</div><div class="value" style="font-size:18px">${money(mtf.outstanding||0)}</div></div>
          <div class="kpi"><div class="label">Accrued interest</div><div class="value" style="font-size:18px">${money(mtf.accruedInterest||0)}</div></div>
          <div class="kpi"><div class="label">MTF profit / loss</div><div class="value" style="font-size:18px;color:${plColor(mtf.pl)}">${money(mtf.pl||0)}</div></div>
        </div>
        <div class="muted" style="font-size:12px;margin-top:10px">Interest is calculated daily on the borrowed amount. Profit or loss includes accrued interest.</div>
      </div>
    </div>`;
    document.getElementById("rBody").querySelectorAll("[data-go]").forEach(()=>{});
    window.__reportData = {
      byCategory: exp.map(x=>({ type:"Expense", category:x.category, total:x.total })),
      byPayment: [],
      byDay: flow.map(x=>({ date:x.label, income:x.income, expense:x.expense })),
    };
    window.__reportRange = { from, to };

    if(flow.length){
      drawBars("chartRFlow", flow.map(x=>x.label), [
        { label:"Income", data: flow.map(x=>x.income), color: C.green },
        { label:"Expense", data: flow.map(x=>x.expense), color: C.red },
      ], C);
    }
    if(exp.length){
      drawDoughnut("chartRExp", exp.slice(0,7).map(x=>x.category), exp.slice(0,7).map(x=>Number(x.total||0)), C);
    }
    if(tradeMonths.length){
      drawBars("chartRTrade", tradeMonths.map(x=>monthLabel(x.period)), [{ label:"Net P/L", data: tradeMonths.map(x=>Number(x.net||0)), colors: tradeMonths.map(x=>hexA(Number(x.net)>=0?C.green:C.red,.85)) }], C);
    }
    if(nwh.length >= 2){
      drawArea("chartRNW", nwh.map(x=>fmtDate(x.date).slice(0,5)), [{ label:"Net worth", data: nwh.map(x=>Number(x.netWorth||0)), color: C.green }], C);
    }
  };

  document.getElementById("rRun").addEventListener("click", run);
  c.querySelectorAll("#rGroup button").forEach(b=>b.addEventListener("click",()=>{
    reportGroup = b.dataset.group;
    c.querySelectorAll("#rGroup button").forEach(x=>x.classList.toggle("active", x===b));
    run();
  }));
  document.getElementById("rCsv").addEventListener("click", ()=>{
    const d = reportData; if(!d) return;
    const rows = [["Section","Item","Value"]];
    rows.push(["Range","From",reportFrom],["Range","To",reportTo]);
    rows.push(["Totals","Income",Number(d.totals?.Income||0)+Number(d.totals?.Refund||0)],["Totals","Expenses",Number(d.totals?.Expense||0)],["Totals","Transfers",Number(d.totals?.Transfer||0)]);
    for(const m of d.monthly||[]) rows.push(["Monthly cash flow", m.period, `income=${m.income}; expense=${m.expense}`]);
    for(const x of d.expenseBreakdown||[]) rows.push(["Expense by category", x.category, x.total]);
    for(const x of d.budgetVsActual||[]) rows.push(["Budget", `${x.label} ${x.category}`, `limit=${x.limitAmount}; spent=${x.spent}; remaining=${x.remaining}`]);
    for(const x of d.dividendsList||[]) rows.push(["Dividend", `${x.date} ${x.symbol}`, x.amount]);
    for(const x of d.tradingByMonth||[]) rows.push(["Trading", x.period, `trades=${x.trades}; net=${x.net}`]);
    for(const x of d.netWorthHistory||[]) rows.push(["Net worth", x.date, x.netWorth]);
    for(const h of d.topHoldings||[]) rows.push(["Holding", h.symbol, `qty=${h.quantity}; value=${h.value}; unrealised=${h.unrealizedPl}`]);
    const csv = rows.map(r=>r.map(x=>`"${String(x??"").replace(/"/g,'""')}"`).join(",")).join("\n");
    const blob = new Blob([csv],{type:"text/csv"});
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `apexbooks-report-${reportFrom}-to-${reportTo}.csv`; a.click();
  });
  document.getElementById("rXlsx").addEventListener("click", async ()=>{
    const d = reportData; if(!d) return;
    try{
      await ensureXLSX();
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.monthly||[]), "Monthly");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.expenseBreakdown||[]), "Expenses");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.budgetVsActual||[]), "Budgets");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.dividendsList||[]), "Dividends");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.tradingByMonth||[]), "Trading");
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.topHoldings||[]), "Holdings");
      XLSX.writeFile(wb, `apexbooks-report-${reportFrom}-to-${reportTo}.xlsx`);
    }catch(e){ toast("Could not load Excel export"); }
  });
  document.getElementById("rPdf").addEventListener("click", ()=>window.print());

  await run();
};

// ---------- Settings: module switches ----------
const __proPrevSettings = renderSettings;
renderSettings = async function(c){
  await __proPrevSettings(c);
  const mods = window.MODULE_DEFS || [];
  const card = document.createElement("div");
  card.className = "card"; card.style.marginTop = "16px";
  card.innerHTML = `
    <div class="card-head"><div><h3 class="card-title">Modules</h3><div class="card-sub">Switch sections on or off. Hidden sections are removed from the menu and the dashboard.</div></div></div>
    <div class="module-list module-cards">
      ${mods.map(m=>`
        <div class="module-card">
          <div class="module-card-text"><div class="module-name">${esc(m.label)}</div><div class="module-desc">${esc(m.desc)}</div></div>
          <label class="switch" title="${esc(m.label)}"><input type="checkbox" data-module="${m.key}" ${window.isModuleOn(m.key)?"checked":""}><span class="switch-track"></span></label>
        </div>`).join("")}
    </div>`;
  c.appendChild(card);
  card.querySelectorAll("input[data-module]").forEach(inp=>inp.addEventListener("change",()=>{
    window.setModule(inp.dataset.module, inp.checked);
    const def = mods.find(m=>m.key===inp.dataset.module);
    toast(`${inp.checked?"Enabled":"Disabled"}${def?": "+def.label:""}`);
  }));
};

// expose api for debugging? no.
})();
