// ApexBooks extra views: dashboard upgrade, investments, MTF, day trading, smart import
(function(){
const H = {
  kpi(label, value, hint, color){
    return `<div class="card kpi"><div class="label">${label}</div><div class="value" ${color?`style="color:${color}"`:""}>${value}</div>${hint?`<div class="hint">${hint}</div>`:""}</div>`;
  },
  pl(v){ return `<span style="color:${v>=0?"var(--success)":"var(--danger)"}">${money(v)}</span>`; },
  plClass(v){ return v>=0?"var(--success)":"var(--danger)"; },
  openModal(html){
    const m=document.getElementById("modal");
    m.innerHTML=html;
    document.getElementById("modalBackdrop").classList.add("open");
  },
  closeModal(){ document.getElementById("modalBackdrop").classList.remove("open"); },
  async ensureXLSX(){
    if(window.XLSX) return;
    await new Promise((res,rej)=>{
      const s=document.createElement("script");
      s.src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
      s.onload=res; s.onerror=rej;
      document.head.appendChild(s);
    });
  },
};

// ---------- Dashboard ----------
function renderDashboard(c){
  destroyCharts();
  return (async ()=>{
    const d = await api("/api/dashboard");
    const t=d.totals, mt=d.monthTotals;
    const inv=d.investments||{value:0,invested:0,unrealizedPl:0,realizedPl:0,allocation:[],dividends:0};
    const mtf=d.mtf||{outstanding:0,pl:0,openCount:0,accruedInterest:0,equity:0};
    const dt=d.dayTrading||{netPl:0,winRate:0,total:0,closedCount:0,todayPl:0};
    const plan=d.planning||{savingsRate:0,budgetStatus:[],targets:{}};
    const emergencyActual = Number(d.savings||0)+Number(d.cash||0)+Number(d.upi||0);
    const targetRows = ["Savings","Emergency fund","Investment"].map(k=>{
      const tg=plan.targets?.[k]||{target:0,actual:0};
      const actual = k==="Emergency fund" ? emergencyActual : tg.actual;
      const pct = tg.target>0 ? Math.min(100, actual/tg.target*100) : 0;
      return `<div style="margin-bottom:10px">
        <div class="flex" style="justify-content:space-between"><strong>${k}</strong><span>${money(actual)} / ${money(tg.target)}</span></div>
        <div style="background:var(--surface2);border-radius:999px;height:8px;margin-top:4px;overflow:hidden"><div style="width:${pct}%;background:var(--primary);height:100%"></div></div>
      </div>`;
    }).join("");
    const budgetRows = plan.budgetStatus.length ? plan.budgetStatus.map(b=>{
      const pct=Math.min(100, b.pct);
      const color=b.pct>=100?"var(--danger)":b.pct>=80?"var(--warning)":"var(--success)";
      return `<div style="margin-bottom:10px">
        <div class="flex" style="justify-content:space-between"><strong>${esc(b.category)} <span class="badge">${b.month===0?"Yearly":"Monthly"}</span></strong><span>${money(b.spent)} / ${money(b.limitAmount)}</span></div>
        <div style="background:var(--surface2);border-radius:999px;height:8px;margin-top:4px;overflow:hidden"><div style="width:${pct}%;background:${color};height:100%"></div></div>
        <div class="muted" style="font-size:12px">${b.pct.toFixed(0)}% used${b.alert?" - Alert":""}</div>
      </div>`;
    }).join("") : `<div class="empty">No budgets set</div>`;

    c.innerHTML = `
    <div class="grid cols-4">
      ${H.kpi("Total net worth", money(d.netWorth))}
      ${H.kpi("Total income", money(t.Income+t.Refund))}
      ${H.kpi("Total expenses", money(t.Expense))}
      ${H.kpi("Savings rate", plan.savingsRate.toFixed(1)+"%", "Saved "+money(plan.savedThisMonth)+" this month", H.plClass(plan.savingsRate))}
    </div>
    <div class="grid cols-4" style="margin-top:16px">
      ${H.kpi("Bank balances", money(d.bank), "All accounts: "+money(d.totalAccounts))}
      ${H.kpi("Investment portfolio", money(inv.value), "Invested "+money(inv.invested))}
      ${H.kpi("Unrealised P/L", money(inv.unrealizedPl||0), (inv.unrealizedPct||0).toFixed(2)+"%")}
      ${H.kpi("Realised P/L", money(inv.realizedPl||0), "Dividends "+money(inv.dividends||0))}
    </div>
    <div class="grid cols-4" style="margin-top:16px">
      ${H.kpi("MTF outstanding", money(mtf.outstanding||0), (mtf.openCount||0)+" open position(s)")}
      ${H.kpi("MTF profit / loss", money(mtf.pl||0), "Interest accrued "+money(mtf.accruedInterest||0))}
      ${H.kpi("Day trading P/L", money(dt.netPl||0), "Today "+money(dt.todayPl||0))}
      ${H.kpi("Day trading win rate", (dt.winRate||0).toFixed(1)+"%", (dt.closedCount||0)+" closed of "+(dt.total||0))}
    </div>
    <div class="grid cols-2" style="margin-top:16px">
      <div class="card"><h3 class="section-title">Budget status</h3>${budgetRows}</div>
      <div class="card"><h3 class="section-title">Savings & investment targets</h3>${targetRows}</div>
    </div>
    <div class="grid cols-2" style="margin-top:16px">
      <div class="card"><h3 class="section-title">Monthly spending</h3><div class="chart-box"><canvas id="chartMonthly"></canvas></div></div>
      <div class="card"><h3 class="section-title">Income vs expense</h3><div class="chart-box"><canvas id="chartIE"></canvas></div></div>
    </div>
    <div class="grid cols-2" style="margin-top:16px">
      <div class="card"><h3 class="section-title">Expense by category</h3><div class="chart-box"><canvas id="chartCat"></canvas></div></div>
      <div class="card"><h3 class="section-title">Portfolio allocation</h3><div class="chart-box"><canvas id="chartAlloc"></canvas></div><div id="allocList" class="alloc-list"></div></div>
    </div>
    <div class="grid cols-2" style="margin-top:16px">
      <div class="card"><h3 class="section-title">Recent transactions</h3>${renderTxTable(d.recent)}</div>
      <div class="card"><h3 class="section-title">Upcoming reminders</h3>${renderUpcoming(d.upcoming)}</div>
    </div>`;
    attachTxActions2();
    const labels = d.series.map(s=>s.month);
    charts.monthly = new Chart(document.getElementById("chartMonthly"),{type:"line",data:{labels,datasets:[{label:"Expenses",data:d.series.map(s=>s.expense),borderColor:"#dc2626",tension:.3}]},options:{responsive:true,maintainAspectRatio:false}});
    charts.ie = new Chart(document.getElementById("chartIE"),{type:"bar",data:{labels,datasets:[{label:"Income",data:d.series.map(s=>s.income),backgroundColor:"#16a34a"},{label:"Expense",data:d.series.map(s=>s.expense),backgroundColor:"#dc2626"}]},options:{responsive:true,maintainAspectRatio:false}});
    const catLabels = d.categoryBreakdown.map(x=>x.category||"Uncategorized");
    charts.cat = new Chart(document.getElementById("chartCat"),{type:"doughnut",data:{labels:catLabels,datasets:[{data:d.categoryBreakdown.map(x=>x.total)}]},options:{responsive:true,maintainAspectRatio:false}});
    const alloc = inv.allocation||[];
    charts.alloc = new Chart(document.getElementById("chartAlloc"),{type:"doughnut",data:{labels:alloc.length?alloc.map(x=>x.assetType):["No holdings"],datasets:[{data:alloc.length?alloc.map(x=>x.total):[1],backgroundColor:alloc.length?undefined:["#e5e7eb"]}]},options:{responsive:true,maintainAspectRatio:false}});
    const allocTotal = alloc.reduce((s,x)=>s+Number(x.total||0),0) || 1;
    const allocList = document.getElementById("allocList");
    if(allocList){
      allocList.innerHTML = alloc.length ? alloc.map(x=>{
        const pct = (Number(x.total||0)/allocTotal*100);
        return `<div class="alloc-item"><div class="alloc-row"><span>${esc(x.assetType)}</span><span>${money(x.total)} · ${pct.toFixed(1)}%</span></div><div class="alloc-bar"><div class="alloc-fill" style="width:${pct}%"></div></div></div>`;
      }).join("") : `<div class="empty">No allocation data</div>`;
    }
  })();
}
window.renderDashboard = renderDashboard;
renderDashboard = window.renderDashboard;

// ---------- Investments ----------
const ASSET_TYPES=["Stock","Mutual fund","ETF","Gold","Silver","InvIT","Bond","Other"];
const TRADE_TYPES=["Buy","Sell","SIP","Dividend","Bonus","Split"];

function invAccountOptions(accounts, selectedId){
  return `<option value="">— No account —</option>` + (accounts||[]).map(a=>`<option value="${a.id}" ${Number(selectedId)===Number(a.id)?"selected":""}>${esc(a.name)}</option>`).join("");
}

async function renderInvestments(c){
  destroyCharts();
  const [d, accD] = await Promise.all([api("/api/investments"), api("/api/accounts").catch(()=>({accounts:[]}))]);
  const holdings = d.holdings||[], trades = d.trades||[], accounts = accD.accounts||[];
  c.innerHTML = `
  <div class="grid cols-4">
    ${H.kpi("Portfolio value", money(d.value))}
    ${H.kpi("Invested", money(d.invested))}
    ${H.kpi("Unrealised P/L", money(d.unrealizedPl), (d.unrealizedPct||0).toFixed(2)+"%")}
    ${H.kpi("Realised P/L", money(d.realizedPl), "Dividends "+money(d.dividends))}
  </div>
  <div class="grid cols-2" style="margin-top:16px">
    <div class="card">
      <div class="flex" style="justify-content:space-between;margin-bottom:12px">
        <h3 class="section-title" style="margin:0">Holdings</h3>
        <div class="flex"><button class="btn primary" id="invAdd">+ Add holding</button><button class="btn" id="invTrade">Record trade</button></div>
      </div>
      <div class="table-wrap"><table class="inv-table"><thead><tr><th>Asset</th><th>Symbol</th><th class="right">Qty</th><th class="right">Avg price</th><th class="right">Current price</th><th class="right">Value</th><th class="right">Unrealised P/L</th><th></th></tr></thead><tbody>
      ${holdings.length?holdings.map(h=>`<tr>
        <td>${esc(h.assetType)}</td>
        <td><strong>${esc(h.symbol)}</strong>${h.name?`<div class="muted" style="font-size:12px">${esc(h.name)}</div>`:""}</td>
        <td class="right">${Number(h.quantity).toFixed(2)}</td>
        <td class="right">${money(h.avgPrice)}</td>
        <td class="right">${money(h.currentPrice)}</td>
        <td class="right">${money(h.value)}</td>
        <td class="right" style="color:${H.plClass(h.unrealizedPl)}">${money(h.unrealizedPl)}</td>
        <td><button class="btn ghost" data-edit-inv="${h.id}">Edit</button><button class="btn ghost" data-del-inv="${h.id}">Del</button></td>
      </tr>`).join(""):`<tr><td colspan="8"><div class="empty">No holdings yet</div></td></tr>`}
      </tbody></table></div>
      ${holdings.length?`<div class="chart-box" style="margin-top:14px"><canvas id="invAlloc"></canvas></div>`:""}
    </div>
    <div class="card">
      <h3 class="section-title">Recent trades</h3>
      <div class="table-wrap"><table class="inv-table"><thead><tr><th>Date</th><th>Type</th><th>Symbol</th><th class="right">Qty</th><th class="right">Price</th><th class="right">Amount</th><th class="right">Realised P/L</th><th>Account</th><th></th></tr></thead><tbody>
      ${trades.length?trades.map(t=>`<tr>
        <td>${fmtDate(t.date)}</td>
        <td><span class="badge ${t.txnType==="Buy"||t.txnType==="SIP"?"expense":t.txnType==="Sell"?"income":""}">${esc(t.txnType)}</span></td>
        <td>${esc(t.symbol)}</td>
        <td class="right">${Number(t.quantity||0).toFixed(2)}</td>
        <td class="right">${money(t.price)}</td>
        <td class="right">${money(t.amount)}</td>
        <td class="right" style="color:${H.plClass(t.realizedPl)}">${t.txnType==="Sell"?money(t.realizedPl):"-"}</td>
        <td>${t.accountName?esc(t.accountName):'<span class="muted">—</span>'}</td>
        <td><button class="btn ghost" data-edit-trade="${t.id}">Edit</button><button class="btn ghost" data-del-trade="${t.id}">Del</button></td>
      </tr>`).join(""):`<tr><td colspan="9"><div class="empty">No trades yet</div></td></tr>`}
      </tbody></table></div>
    </div>
  </div>`;
  if(holdings.length){
    const alloc=d.allocation||[];
    charts.invAlloc=new Chart(document.getElementById("invAlloc"),{type:"doughnut",data:{labels:alloc.map(x=>x.assetType),datasets:[{data:alloc.map(x=>x.total)}]},options:{responsive:true,maintainAspectRatio:false}});
  }
  document.getElementById("invAdd").addEventListener("click",()=>openInvModal(null, accounts));
  document.getElementById("invTrade").addEventListener("click",()=>openTradeModal(holdings, null, accounts));
  document.querySelectorAll("[data-edit-inv]").forEach(b=>b.addEventListener("click",()=>{
    const h = holdings.find(x=>x.id===Number(b.dataset.editInv));
    if(h) openInvModal(h, accounts, trades);
  }));
  document.querySelectorAll("[data-del-inv]").forEach(b=>b.addEventListener("click",async ()=>{
    if(!confirm("Delete this holding and all its trades?")) return;
    try{ await api("/api/investments/"+b.dataset.delInv,{method:"DELETE"}); toast("Deleted"); renderInvestments(c); }catch(e){ toast(e.data?.error||"Failed"); }
  }));
  document.querySelectorAll("[data-edit-trade]").forEach(b=>b.addEventListener("click",()=>{
    const t=trades.find(x=>x.id===Number(b.dataset.editTrade));
    if(t) openTradeModal(holdings,t,accounts);
  }));
  document.querySelectorAll("[data-del-trade]").forEach(b=>b.addEventListener("click",async ()=>{
    if(!confirm("Delete this trade? The holding will be recalculated.")) return;
    try{ await api("/api/investments/trades/"+b.dataset.delTrade,{method:"DELETE"}); toast("Deleted"); renderInvestments(c); }catch(e){ toast(e.data?.error||"Failed"); }
  }));
}

function openInvModal(h=null, accounts=[], trades=[]){
  const isEdit=!!h;
  const openTrade = isEdit ? (trades||[]).filter(t=>t.investmentId===h.id && (t.txnType==="Buy"||t.txnType==="SIP")).sort((a,b)=>String(a.date).localeCompare(String(b.date)) || a.id-b.id)[0] : null;
  const today = new Date().toISOString().slice(0,10);
  H.openModal(`
    <h2>${isEdit?"Edit holding":"Add holding"}</h2>
    <div class="form-grid">
      <div><label>Asset type</label><select class="input" id="iType">${ASSET_TYPES.map(x=>`<option ${h?.assetType===x?"selected":""}>${x}</option>`).join("")}</select></div>
      <div><label>Symbol / short name</label><input class="input" id="iSymbol" value="${esc(h?.symbol||"")}"></div>
      <div><label>Full name</label><input class="input" id="iName" value="${esc(h?.name||"")}"></div>
      <div><label>Purchase date</label><input class="input" id="iDate" type="date" value="${openTrade?.date?String(openTrade.date).slice(0,10):today}"></div>
      <div><label>Quantity</label><input class="input" id="iQty" type="number" step="0.0001" value="${isEdit?Number(openTrade?.quantity ?? h.quantity):""}"></div>
      <div><label>Average purchase price (₹)</label><input class="input" id="iAvg" type="number" step="0.01" value="${isEdit?Number(openTrade?.price ?? h.avgPrice):""}"></div>
      <div><label>Current price (₹)</label><input class="input" id="iCur" type="number" step="0.01" value="${isEdit?h.currentPrice:""}"></div>
      ${isEdit?"":`<div><label>Charges (₹)</label><input class="input" id="iCharges" type="number" step="0.01" value="0"></div>`}
      <div><label>${isEdit?"Account for first buy (optional)":"Pay from account (optional)"}</label><select class="input" id="iAccount">${invAccountOptions(accounts, openTrade?.accountId)}</select></div>
      <div style="grid-column:1/-1"><label>Notes</label><input class="input" id="iNotes" value="${esc(h?.notes||"")}"></div>
    </div>
    <div class="muted" style="margin-top:8px;font-size:12px">${isEdit?"Quantity, average price and date change the first Buy trade of this holding.":"If you pick an account, the buy amount is recorded as an expense in it."}</div>
    <div style="margin-top:14px;display:flex;gap:8px">
      <button class="btn primary" id="iSave">Save</button>
      <button class="btn" id="iCancel">Cancel</button>
    </div>`);
  document.getElementById("iCancel").addEventListener("click",H.closeModal);
  document.getElementById("iSave").addEventListener("click",async ()=>{
    try{
      if(isEdit){
        const payload={
          assetType:document.getElementById("iType").value, symbol:document.getElementById("iSymbol").value, name:document.getElementById("iName").value,
          currentPrice:Number(document.getElementById("iCur").value), notes:document.getElementById("iNotes").value,
          quantity:Number(document.getElementById("iQty").value||0), avgPrice:Number(document.getElementById("iAvg").value||0), date:document.getElementById("iDate").value,
          accountId:Number(document.getElementById("iAccount").value||0) || null
        };
        await api("/api/investments/"+h.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      } else {
        const payload={
          assetType:document.getElementById("iType").value, symbol:document.getElementById("iSymbol").value, name:document.getElementById("iName").value,
          date:document.getElementById("iDate").value, quantity:Number(document.getElementById("iQty").value||0), avgPrice:Number(document.getElementById("iAvg").value||0),
          currentPrice:Number(document.getElementById("iCur").value||0), charges:Number(document.getElementById("iCharges").value||0), notes:document.getElementById("iNotes").value,
          accountId:Number(document.getElementById("iAccount").value||0) || null
        };
        if(!payload.symbol){ toast("Enter symbol"); return; }
        await api("/api/investments",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      }
      toast("Saved"); H.closeModal(); renderView(state.view);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

function openTradeModal(holdings, trade=null, accounts=[]){
  if(!holdings.length){ toast("Add a holding first"); return; }
  const isEdit=!!trade;
  const type=trade?.txnType||"Buy";
  H.openModal(`
    <h2>${isEdit?"Edit investment trade":"Record investment trade"}</h2>
    <div class="form-grid">
      <div><label>Holding</label><select class="input" id="trHolding">${holdings.map(h=>`<option value="${h.id}" ${trade?.investmentId===h.id?"selected":""}>${esc(h.symbol)} (${esc(h.assetType)}) - qty ${Number(h.quantity).toFixed(2)}</option>`).join("")}</select></div>
      <div><label>Type</label><select class="input" id="trType">${TRADE_TYPES.map(x=>`<option ${type===x?"selected":""}>${x}</option>`).join("")}</select></div>
      <div><label>Date</label><input class="input" id="trDate" type="date" value="${trade?.date?String(trade.date).slice(0,10):new Date().toISOString().slice(0,10)}"></div>
      <div><label>Quantity</label><input class="input" id="trQty" type="number" step="0.0001" value="${trade?.quantity??""}"></div>
      <div><label>Price (₹)</label><input class="input" id="trPrice" type="number" step="0.01" value="${trade?.price??""}"></div>
      <div><label>Charges (₹)</label><input class="input" id="trCharges" type="number" step="0.01" value="${trade?.charges??0}"></div>
      <div><label>Account (optional)</label><select class="input" id="trAccount">${invAccountOptions(accounts, trade?.accountId)}</select></div>
      <div id="trAmountWrap" style="display:none"><label>Dividend amount (₹)</label><input class="input" id="trAmount" type="number" step="0.01" value="${trade?.amount??""}"></div>
      <div id="trRatioWrap" style="display:none"><label>Split ratio (new units per old unit)</label><input class="input" id="trRatio" type="number" step="0.0001" placeholder="e.g. 2 for 1:2 split" value="${trade?.ratio??""}"></div>
      <div style="grid-column:1/-1"><label>Notes</label><input class="input" id="trNotes" value="${esc(trade?.notes||"")}"></div>
    </div>
    <div class="muted" style="margin-top:8px;font-size:12px">Sell uses average purchase price to calculate realised profit or loss. Bonus and split do not add cost. If you pick an account, Buy and SIP are recorded as an expense in it, and Sell and Dividend as income.</div>
    <div style="margin-top:14px;display:flex;gap:8px">
      <button class="btn primary" id="trSave">${isEdit?"Save changes":"Save trade"}</button>
      <button class="btn" id="trCancel">Cancel</button>
    </div>`);
  const typeSel=document.getElementById("trType");
  const sync=()=>{
    document.getElementById("trAmountWrap").style.display=typeSel.value==="Dividend"?"block":"none";
    document.getElementById("trRatioWrap").style.display=typeSel.value==="Split"?"block":"none";
  };
  typeSel.addEventListener("change",sync); sync();
  document.getElementById("trCancel").addEventListener("click",H.closeModal);
  document.getElementById("trSave").addEventListener("click",async ()=>{
    const payload={
      investmentId:Number(document.getElementById("trHolding").value),
      txnType:typeSel.value,
      date:document.getElementById("trDate").value,
      quantity:Number(document.getElementById("trQty").value||0),
      price:Number(document.getElementById("trPrice").value||0),
      charges:Number(document.getElementById("trCharges").value||0),
      amount:typeSel.value==="Dividend"?Number(document.getElementById("trAmount").value||0):undefined,
      ratio:typeSel.value==="Split"?Number(document.getElementById("trRatio").value||0):undefined,
      accountId:Number(document.getElementById("trAccount").value||0) || null,
      notes:document.getElementById("trNotes").value
    };
    try{
      if(isEdit){
        await api("/api/investments/trades/"+trade.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      } else {
        try{ await api("/api/investments/trades",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}); }
        catch(e){
          if(e.status===409){ if(!confirm("Possible duplicate trade. Save anyway?")) return; await api("/api/investments/trades",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,force:true})}); }
          else throw e;
        }
      }
      toast(isEdit?"Trade updated":"Trade saved"); H.closeModal(); renderView(state.view);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

// ---------- MTF ----------
async function renderMTF(c){
  const d = await api("/api/mtf");
  const positions=d.positions||[], repayments=d.repayments||[];
  const alerts=[];
  for(const p of positions) for(const a of (p.alerts||[])) alerts.push(`${p.symbol}: ${a}`);
  c.innerHTML=`
  <div class="grid cols-4">
    ${H.kpi("MTF outstanding", money(d.outstanding), "Borrowed "+money(d.borrowed))}
    ${H.kpi("Own contribution", money(d.ownContribution), d.openCount+" open position(s)")}
    ${H.kpi("MTF profit / loss", money(d.pl), "Interest accrued "+money(d.accruedInterest))}
    ${H.kpi("MTF equity", money(d.equity), "Position value "+money(d.value))}
  </div>
  ${alerts.length?`<div class="card" style="margin-top:16px;border-color:var(--warning)"><h3 class="section-title">MTF alerts</h3>${alerts.map(a=>`<div style="margin-bottom:4px">⚠️ ${esc(a)}</div>`).join("")}</div>`:""}
  <div class="card" style="margin-top:16px">
    <div class="flex" style="justify-content:space-between;margin-bottom:12px">
      <h3 class="section-title" style="margin:0">MTF positions</h3>
      <button class="btn primary" id="mtfAdd">+ Add MTF position</button>
    </div>
    <div class="table-wrap"><table><thead><tr><th>Symbol</th><th>Status</th><th class="right">Qty</th><th class="right">Buy price</th><th class="right">Current / sell price</th><th class="right">Own amount</th><th class="right">Borrowed</th><th class="right">Outstanding</th><th class="right">Rate %</th><th>Opened</th><th class="right">Days</th><th class="right">Interest</th><th class="right">P/L</th><th>Actions</th></tr></thead><tbody>
    ${positions.length?positions.map(p=>`<tr>
      <td><strong>${esc(p.symbol)}</strong>${p.name?`<div class="muted" style="font-size:12px">${esc(p.name)}</div>`:""}</td>
      <td><span class="badge ${p.status==="Open"?"transfer":p.status==="Closed"?"income":"refund"}">${esc(p.status)}</span></td>
      <td class="right">${Number(p.quantity).toFixed(2)}</td>
      <td class="right">${money(p.buyPrice)}</td>
      <td class="right">${money(p.sellPrice!=null&&p.status==="Closed"?p.sellPrice:p.currentPrice)}</td>
      <td class="right">${money(p.ownContribution)}</td>
      <td class="right">${money(p.borrowedAmount)}</td>
      <td class="right">${money(p.outstanding)}</td>
      <td class="right">${Number(p.interestRate).toFixed(2)}</td>
      <td>${fmtDate(p.openedDate)}</td>
      <td class="right">${p.days}</td>
      <td class="right">${money(p.accruedInterest)}</td>
      <td class="right" style="color:${H.plClass(p.pnl)}">${money(p.pnl)}</td>
      <td>
        ${p.status==="Open"?`<button class="btn ghost" data-mtf-price="${p.id}">Edit</button>
        <button class="btn ghost" data-mtf-repay="${p.id}">Repay</button>
        <button class="btn ghost" data-mtf-close="${p.id}">Close</button>
        <button class="btn ghost" data-mtf-convert="${p.id}">Convert</button>`:""}
        <button class="btn ghost" data-mtf-del="${p.id}">Del</button>
      </td>
    </tr>`).join(""):`<tr><td colspan="14"><div class="empty">No MTF positions</div></td></tr>`}
    </tbody></table></div>
  </div>
  <div class="card" style="margin-top:16px">
    <h3 class="section-title">Repayments</h3>
    <div class="table-wrap"><table><thead><tr><th>Date</th><th>Symbol</th><th class="right">Amount</th><th>Notes</th></tr></thead><tbody>
    ${repayments.length?repayments.map(r=>`<tr><td>${fmtDate(r.date)}</td><td>${esc(r.symbol)}</td><td class="right">${money(r.amount)}</td><td>${esc(r.notes||"")}</td></tr>`).join(""):`<tr><td colspan="4"><div class="empty">No repayments yet</div></td></tr>`}
    </tbody></table></div>
  </div>`;
  document.getElementById("mtfAdd").addEventListener("click",()=>openMtfModal());
  const find=id=>positions.find(p=>p.id===Number(id));
  document.querySelectorAll("[data-mtf-price]").forEach(b=>b.addEventListener("click",()=>openMtfModal(find(b.dataset.mtfPrice))));
  document.querySelectorAll("[data-mtf-repay]").forEach(b=>b.addEventListener("click",()=>openMtfRepay(find(b.dataset.mtfRepay))));
  document.querySelectorAll("[data-mtf-close]").forEach(b=>b.addEventListener("click",()=>openMtfClose(find(b.dataset.mtfClose))));
  document.querySelectorAll("[data-mtf-convert]").forEach(b=>b.addEventListener("click",async ()=>{
    const p=find(b.dataset.mtfConvert);
    if(!confirm(`Convert ${p.symbol} to a long-term holding? The borrowed amount will be cleared and the position moves to Investments.`)) return;
    try{ await api(`/api/mtf/${p.id}/convert`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({price:Number(p.currentPrice||p.buyPrice),date:new Date().toISOString().slice(0,10)})}); toast("Converted to holding"); renderMTF(c); }catch(e){ toast(e.data?.error||"Failed"); }
  }));
  document.querySelectorAll("[data-mtf-del]").forEach(b=>b.addEventListener("click",async ()=>{
    if(!confirm("Delete this MTF position and its repayments?")) return;
    try{ await api("/api/mtf/"+b.dataset.mtfDel,{method:"DELETE"}); toast("Deleted"); renderMTF(c); }catch(e){ toast(e.data?.error||"Failed"); }
  }));
}

function openMtfModal(p=null){
  const isEdit=!!p;
  H.openModal(`
    <h2>${isEdit?"Edit MTF position":"Add MTF position"}</h2>
    <div class="form-grid">
      <div><label>Symbol</label><input class="input" id="mSymbol" value="${esc(p?.symbol||"")}"></div>
      <div><label>Name</label><input class="input" id="mName" value="${esc(p?.name||"")}"></div>
      <div><label>Quantity</label><input class="input" id="mQty" type="number" step="0.0001" value="${p?.quantity??""}"></div>
      <div><label>Buy price (₹)</label><input class="input" id="mBuy" type="number" step="0.01" value="${p?.buyPrice??""}"></div>
      <div><label>Own contribution (₹)</label><input class="input" id="mOwn" type="number" step="0.01" value="${p?.ownContribution??""}"></div>
      <div><label>Borrowed amount (₹)</label><input class="input" id="mBorrow" type="number" step="0.01" value="${p?.borrowedAmount??""}"></div>
      <div><label>Interest rate (% per year)</label><input class="input" id="mRate" type="number" step="0.01" value="${p?.interestRate??""}"></div>
      <div><label>Opened date</label><input class="input" id="mDate" type="date" value="${p?.openedDate||new Date().toISOString().slice(0,10)}"></div>
      <div><label>Current price (₹)</label><input class="input" id="mCur" type="number" step="0.01" value="${p?.currentPrice??""}"></div>
      <div><label>Notes</label><input class="input" id="mNotes" value="${esc(p?.notes||"")}"></div>
    </div>
    <div style="margin-top:14px;display:flex;gap:8px">
      <button class="btn primary" id="mSave">Save</button>
      <button class="btn" id="mCancel">Cancel</button>
    </div>`);
  document.getElementById("mCancel").addEventListener("click",H.closeModal);
  document.getElementById("mSave").addEventListener("click",async ()=>{
    const payload={
      symbol:document.getElementById("mSymbol").value, name:document.getElementById("mName").value,
      quantity:Number(document.getElementById("mQty").value||0), buyPrice:Number(document.getElementById("mBuy").value||0),
      ownContribution:Number(document.getElementById("mOwn").value||0), borrowedAmount:Number(document.getElementById("mBorrow").value||0),
      interestRate:Number(document.getElementById("mRate").value||0), openedDate:document.getElementById("mDate").value,
      currentPrice:Number(document.getElementById("mCur").value||0), notes:document.getElementById("mNotes").value
    };
    try{
      if(isEdit) await api("/api/mtf/"+p.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      else await api("/api/mtf",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      toast("Saved"); H.closeModal(); renderView(state.view);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

function openMtfRepay(p){
  H.openModal(`
    <h2>Repay borrowed amount - ${esc(p.symbol)}</h2>
    <div class="muted" style="margin-bottom:8px">Outstanding: ${money(p.outstanding)}</div>
    <div class="form-grid">
      <div><label>Date</label><input class="input" id="rDate" type="date" value="${new Date().toISOString().slice(0,10)}"></div>
      <div><label>Amount (₹)</label><input class="input" id="rAmount" type="number" step="0.01" value="${p.outstanding||""}"></div>
      <div style="grid-column:1/-1"><label>Notes</label><input class="input" id="rNotes"></div>
    </div>
    <div style="margin-top:14px;display:flex;gap:8px">
      <button class="btn primary" id="rSave">Save repayment</button>
      <button class="btn" id="rCancel">Cancel</button>
    </div>`);
  document.getElementById("rCancel").addEventListener("click",H.closeModal);
  document.getElementById("rSave").addEventListener("click",async ()=>{
    try{
      await api(`/api/mtf/${p.id}/repay`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        date:document.getElementById("rDate").value, amount:Number(document.getElementById("rAmount").value||0), notes:document.getElementById("rNotes").value
      })});
      toast("Repayment saved"); H.closeModal(); renderView(state.view);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

function openMtfClose(p){
  H.openModal(`
    <h2>Close MTF position - ${esc(p.symbol)}</h2>
    <div class="form-grid">
      <div><label>Exit price (₹)</label><input class="input" id="cPrice" type="number" step="0.01" value="${p.currentPrice||""}"></div>
      <div><label>Exit date</label><input class="input" id="cDate" type="date" value="${new Date().toISOString().slice(0,10)}"></div>
    </div>
    <div class="muted" style="margin-top:8px;font-size:12px">Profit or loss will include accrued interest up to the exit date.</div>
    <div style="margin-top:14px;display:flex;gap:8px">
      <button class="btn primary" id="cSave">Close position</button>
      <button class="btn" id="cCancel">Cancel</button>
    </div>`);
  document.getElementById("cCancel").addEventListener("click",H.closeModal);
  document.getElementById("cSave").addEventListener("click",async ()=>{
    try{
      await api(`/api/mtf/${p.id}/close`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        sellPrice:Number(document.getElementById("cPrice").value||0), closedDate:document.getElementById("cDate").value
      })});
      toast("Position closed"); H.closeModal(); renderView(state.view);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

// ---------- Day trading ----------
async function renderDayTrading(c){
  const d = await api("/api/daytrades");
  const trades=d.trades||[], journal=d.journal||[];
  c.innerHTML=`
  <div class="grid cols-4">
    ${H.kpi("Net profit / loss", money(d.netPl), "Gross "+money(d.grossPl))}
    ${H.kpi("Win rate", (d.winRate||0).toFixed(1)+"%", d.wins+" wins / "+d.losses+" losses")}
    ${H.kpi("Trades", String(d.total), d.closedCount+" closed")}
    ${H.kpi("Today P/L", money(d.todayPl), "Charges "+money(d.charges))}
  </div>
  <div class="card" style="margin-top:16px">
    <div class="flex" style="justify-content:space-between;margin-bottom:12px">
      <h3 class="section-title" style="margin:0">Trading journal</h3>
      <button class="btn primary" id="dtAdd">+ Add day trade</button>
    </div>
    <div class="table-wrap"><table><thead><tr><th>Entry date</th><th>Exit date</th><th>Symbol</th><th>Side</th><th class="right">Qty</th><th class="right">Entry</th><th class="right">Exit</th><th class="right">Charges</th><th class="right">Net P/L</th><th>Proof</th><th></th></tr></thead><tbody>
    ${trades.length?trades.map(t=>`<tr>
      <td>${fmtDate(t.entryDate)}</td>
      <td>${t.exitDate?fmtDate(t.exitDate):"<span class='badge'>Open</span>"}</td>
      <td><strong>${esc(t.symbol)}</strong></td>
      <td><span class="badge ${t.side==="Short"?"refund":"transfer"}">${esc(t.side)}</span></td>
      <td class="right">${Number(t.quantity).toFixed(2)}</td>
      <td class="right">${money(t.entryPrice)}</td>
      <td class="right">${t.exitPrice!=null?money(t.exitPrice):"-"}</td>
      <td class="right">${money(t.charges)}</td>
      <td class="right" style="color:${H.plClass(t.net)}">${t.closed?money(t.net):"-"}</td>
      <td>${t.screenshot?`<a class="btn ghost" href="/api/daytrades/${t.id}/screenshot" target="_blank">View</a>`:"-"}</td>
      <td><button class="btn ghost" data-edit-dt="${t.id}">Edit</button><button class="btn ghost" data-del-dt="${t.id}">Del</button></td>
    </tr>`).join(""):`<tr><td colspan="11"><div class="empty">No day trades yet</div></td></tr>`}
    </tbody></table></div>
  </div>
  <div class="card" style="margin-top:16px">
    <h3 class="section-title">Daily performance</h3>
    <div class="table-wrap"><table><thead><tr><th>Date</th><th class="right">Trades</th><th class="right">Net P/L</th></tr></thead><tbody>
    ${journal.length?journal.map(j=>`<tr><td>${fmtDate(j.date)}</td><td class="right">${j.trades}</td><td class="right" style="color:${H.plClass(j.net)}">${money(j.net)}</td></tr>`).join(""):`<tr><td colspan="3"><div class="empty">No closed trades yet</div></td></tr>`}
    </tbody></table></div>
  </div>`;
  document.getElementById("dtAdd").addEventListener("click",()=>openDayTradeModal(trades));
  document.querySelectorAll("[data-edit-dt]").forEach(b=>b.addEventListener("click",()=>openDayTradeModal(trades, trades.find(t=>t.id===Number(b.dataset.editDt)))));
  document.querySelectorAll("[data-del-dt]").forEach(b=>b.addEventListener("click",async ()=>{
    if(!confirm("Delete this day trade?")) return;
    try{ await api("/api/daytrades/"+b.dataset.delDt,{method:"DELETE"}); toast("Deleted"); renderDayTrading(c); }catch(e){ toast(e.data?.error||"Failed"); }
  }));
}

function openDayTradeModal(trades, t=null){
  const isEdit=!!t;
  const today=new Date().toISOString().slice(0,10);
  H.openModal(`
    <h2>${isEdit?"Edit day trade":"Add day trade"}</h2>
    <div class="form-grid">
      <div><label>Symbol</label><input class="input" id="dSymbol" value="${esc(t?.symbol||"")}"></div>
      <div><label>Side</label><select class="input" id="dSide"><option ${t?.side!=="Short"?"selected":""}>Long</option><option ${t?.side==="Short"?"selected":""}>Short</option></select></div>
      <div><label>Quantity</label><input class="input" id="dQty" type="number" step="0.0001" value="${t?.quantity??""}"></div>
      <div><label>Entry price (₹)</label><input class="input" id="dEntry" type="number" step="0.01" value="${t?.entryPrice??""}"></div>
      <div><label>Exit price (₹) - leave empty if open</label><input class="input" id="dExit" type="number" step="0.01" value="${t?.exitPrice??""}"></div>
      <div><label>Entry date</label><input class="input" id="dEntryDate" type="date" value="${t?.entryDate||today}"></div>
      <div><label>Exit date</label><input class="input" id="dExitDate" type="date" value="${t?.exitDate||today}"></div>
      <div><label>Brokerage (₹)</label><input class="input" id="dBrok" type="number" step="0.01" value="${t?.brokerage??0}"></div>
      <div><label>Taxes (₹)</label><input class="input" id="dTax" type="number" step="0.01" value="${t?.taxes??0}"></div>
      <div><label>Other charges (₹)</label><input class="input" id="dOther" type="number" step="0.01" value="${t?.otherCharges??0}"></div>
      <div style="grid-column:1/-1"><label>Notes</label><textarea class="input" id="dNotes">${esc(t?.notes||"")}</textarea></div>
      <div style="grid-column:1/-1"><label>Trading screenshot (camera or gallery)</label><input class="input" id="dShot" type="file" accept="image/*"></div>
    </div>
    ${t?.screenshot?`<div class="muted" style="margin-top:6px">Current proof: <a href="/api/daytrades/${t.id}/screenshot" target="_blank">View screenshot</a></div>`:""}
    <div style="margin-top:14px;display:flex;gap:8px">
      <button class="btn primary" id="dSave">Save</button>
      <button class="btn" id="dCancel">Cancel</button>
    </div>`);
  document.getElementById("dCancel").addEventListener("click",H.closeModal);
  document.getElementById("dSave").addEventListener("click",async ()=>{
    try{
      let shot=t?.screenshot, shotType=t?.screenshotType;
      const fileInput=document.getElementById("dShot");
      if(fileInput.files.length){
        const form=new FormData();
        form.append("file", fileInput.files[0]);
        const up=await api("/api/daytrades/screenshot",{method:"POST",body:form});
        shot=up.screenshot; shotType=up.screenshotType;
      }
      const exitRaw=document.getElementById("dExit").value;
      const payload={
        symbol:document.getElementById("dSymbol").value, side:document.getElementById("dSide").value,
        quantity:Number(document.getElementById("dQty").value||0), entryPrice:Number(document.getElementById("dEntry").value||0),
        exitPrice: exitRaw===""?null:Number(exitRaw),
        entryDate:document.getElementById("dEntryDate").value,
        exitDate: exitRaw===""?null:document.getElementById("dExitDate").value,
        brokerage:Number(document.getElementById("dBrok").value||0), taxes:Number(document.getElementById("dTax").value||0),
        otherCharges:Number(document.getElementById("dOther").value||0), notes:document.getElementById("dNotes").value,
        screenshot:shot, screenshotType:shotType
      };
      try{
        if(isEdit) await api("/api/daytrades/"+t.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
        else await api("/api/daytrades",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      }catch(e){
        if(e.status===409){ if(!confirm("Possible duplicate trade. Save anyway?")) return; await api("/api/daytrades",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,force:true})}); }
        else throw e;
      }
      toast("Trade saved"); H.closeModal(); renderView(state.view);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

// ---------- Smart AI Import ----------
let importState={rows:[],uploadId:null,accountId:null,filename:""};

async function extractTextFromFile(file){
  const name=(file.name||"").toLowerCase();
  const ext=name.includes(".")?name.split(".").pop():"";
  if(["csv","txt"].includes(ext) || file.type==="text/csv" || file.type==="text/plain") return await file.text();
  if(["xlsx","xls"].includes(ext)){
    await H.ensureXLSX();
    const buf=await file.arrayBuffer();
    const wb=XLSX.read(buf,{type:"array"});
    const sheet=wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_csv(sheet);
  }
  if(file.type==="application/pdf" || ext==="pdf"){
    if(!window.pdfjsLib) throw new Error("PDF reader is not loaded");
    if(!pdfjsLib.GlobalWorkerOptions.workerSrc) pdfjsLib.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const buf=await file.arrayBuffer();
    const pdf=await pdfjsLib.getDocument({data:buf}).promise;
    let text="";
    for(let i=1;i<=Math.min(pdf.numPages,20);i++){
      const page=await pdf.getPage(i);
      const tc=await page.getTextContent();
      text += tc.items.map(x=>x.str).join(" ") + "\n";
    }
    return text;
  }
  if(file.type.startsWith("image/") || ["png","jpg","jpeg","webp","bmp"].includes(ext)){
    if(!window.Tesseract) throw new Error("Image text reader is not loaded");
    const r=await Tesseract.recognize(file,"eng",{logger:m=>{ if(m.status==="recognizing text"){ const st=document.getElementById("impStatus"); if(st) st.textContent="Reading image text... "+Math.round((m.progress||0)*100)+"%"; } }});
    return r.data.text||"";
  }
  return await file.text();
}

async function renderImport(c){
  const accounts=await api("/api/accounts").then(d=>d.accounts);
  const cats=await api("/api/categories").then(d=>d.categories);
  state._importCats=cats;
  c.innerHTML=`
  <div class="card">
    <h3 class="section-title">Smart AI Import</h3>
    <p class="muted" style="margin-top:0">Upload a bank statement, broker statement, receipt or rough transaction image. The app extracts transactions, suggests categories and shows a confirmation popup. Nothing is saved until you approve it. The original file is stored as proof.</p>
    <div class="form-grid">
      <div><label>Save transactions to account</label><select class="input" id="impAccount">${accounts.length?accounts.map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join(""):`<option value="">Add an account first</option>`}</select></div>
      <div><label>Payment method</label><select class="input" id="impPM">${["UPI","Cash","Bank transfer","Debit card","Credit card","Google Pay","PhonePe","Paytm","Net banking"].map(x=>`<option>${x}</option>`).join("")}</select></div>
    </div>
    <div class="dropzone" id="impDrop" style="margin-top:12px">Tap or drop a file: PDF, Excel, CSV, or image</div>
    <input type="file" id="impFile" accept=".pdf,.csv,.txt,.xlsx,.xls,image/*" hidden>
    <div id="impStatus" class="muted" style="margin-top:8px"></div>
  </div>
  <div class="card" style="margin-top:16px" id="impPreviewCard">
    <h3 class="section-title">Confirmation</h3>
    <div id="impPreview" class="empty">Upload a file to see extracted transactions.</div>
  </div>
  <div class="card" style="margin-top:16px">
    <h3 class="section-title">Uploaded proofs</h3>
    <div id="impProofs" class="muted">Loading...</div>
  </div>`;
  const drop=document.getElementById("impDrop");
  const fileInput=document.getElementById("impFile");
  drop.addEventListener("click",()=>fileInput.click());
  drop.addEventListener("dragover",e=>{e.preventDefault();drop.classList.add("drag");});
  drop.addEventListener("dragleave",()=>drop.classList.remove("drag"));
  drop.addEventListener("drop",e=>{e.preventDefault();drop.classList.remove("drag"); if(e.dataTransfer.files.length) handleImportFile(e.dataTransfer.files[0]);});
  fileInput.addEventListener("change",()=>{ if(fileInput.files.length) handleImportFile(fileInput.files[0]); });
  renderImportProofs();
}

async function renderImportProofs(){
  const box=document.getElementById("impProofs");
  if(!box) return;
  try{
    const d=await api("/api/bills");
    const proofs=(d.bills||[]).filter(b=>b.category==="Statement upload");
    if(!proofs.length){ box.innerHTML="No statement uploads yet."; return; }
    box.classList.remove("muted");
    box.innerHTML=`<div class="table-wrap"><table><thead><tr><th>Uploaded</th><th>Title</th><th>Linked transaction</th><th></th></tr></thead><tbody>`+
      proofs.map(b=>`<tr><td>${fmtDate((b.createdAt||"").slice(0,10))}</td><td>${esc(b.title)}</td><td>${b.transactionId?"#"+b.transactionId:"-"}</td><td><button class="btn ghost" onclick="window.open('/api/bills/${b.id}/file','_blank')">Open</button><button class="btn ghost" data-del-proof="${b.id}">Delete</button></td></tr>`).join("")+
      `</tbody></table></div>`;
    box.querySelectorAll("[data-del-proof]").forEach(btn=>btn.addEventListener("click",async ()=>{
      if(!confirm("Delete this uploaded proof?")) return;
      await api("/api/bills/"+btn.dataset.delProof,{method:"DELETE"});
      renderImportProofs();
    }));
  }catch{ box.textContent="Could not load proofs."; }
}

async function handleImportFile(file){
  const status=document.getElementById("impStatus");
  const accountId=document.getElementById("impAccount").value;
  if(!accountId){ toast("Add an account first"); return; }
  status.textContent="Reading file...";
  try{
    let text="";
    try{ text=await extractTextFromFile(file); }catch(err){ status.textContent="Could not read text from file ("+err.message+"). The file will still be stored as proof."; }
    status.textContent="Analysing transactions...";
    const form=new FormData();
    form.append("file",file);
    form.append("text",text||"");
    form.append("accountId",accountId);
    const res=await api("/api/import/parse",{method:"POST",body:form});
    if(!res.rows || !res.rows.length){
      status.textContent="No transactions found in this file. Check the format or try a clearer image.";
      document.getElementById("impPreview").className="empty";
      document.getElementById("impPreview").textContent="No transactions found.";
      importState={rows:[],uploadId:res.uploadId,accountId:Number(accountId),filename:res.filename};
      renderImportProofs();
      return;
    }
    status.textContent=`Found ${res.rows.length} transaction(s) from ${res.filename}. Please check and approve. Original file stored as proof.`;
    importState={rows:res.rows,uploadId:res.uploadId,accountId:Number(accountId),filename:res.filename};
    renderImportPreview();
    renderImportProofs();
  }catch(e){
    status.textContent="Import failed: "+(e.data?.error||e.message||"unknown error");
    toast(e.data?.error||"Import failed");
  }
}

function renderImportPreview(){
  const box=document.getElementById("impPreview");
  const rows=importState.rows;
  if(!rows.length){ box.className="empty"; box.textContent="No rows to confirm."; return; }
  box.className="";
  const cats=state._importCats||[];
  box.innerHTML=`
  <div class="muted" style="margin-bottom:8px">Edit any row. Uncheck rows you do not want to save. Rows marked Duplicate already exist and are unchecked by default.</div>
  <div class="table-wrap"><table>
    <thead><tr><th>Save</th><th>Date</th><th>Type</th><th class="right">Amount (₹)</th><th>Description</th><th>Category</th><th>Status</th></tr></thead>
    <tbody>
    ${rows.map((r,i)=>`<tr data-imp-row="${i}">
      <td><input type="checkbox" data-imp-f="include" ${r.duplicate?"":"checked"}></td>
      <td><input class="input" type="date" data-imp-f="date" value="${r.date}"></td>
      <td><select class="input" data-imp-f="type"><option ${r.type==="Expense"?"selected":""}>Expense</option><option ${r.type==="Income"?"selected":""}>Income</option></select></td>
      <td><input class="input" type="number" step="0.01" data-imp-f="amount" value="${r.amount}" style="min-width:110px"></td>
      <td><input class="input" data-imp-f="description" value="${esc(r.description||"")}" style="min-width:200px"></td>
      <td><input class="input" data-imp-f="categoryName" list="impCatList" value="${esc(r.suggestedCategory||"Other")}" style="min-width:150px"></td>
      <td>${r.duplicate?`<span class="badge refund">Duplicate</span>`:`<span class="badge transfer">New</span>`}</td>
    </tr>`).join("")}
    </tbody></table></div>
  <datalist id="impCatList">${cats.map(c=>`<option value="${esc(c.name)}">`).join("")}</datalist>
  <div class="flex" style="margin-top:14px">
    <button class="btn primary" id="impConfirm">Save approved transactions</button>
    <button class="btn" id="impCancel">Cancel</button>
    <label class="flex" style="color:var(--text);font-size:13px"><input type="checkbox" id="impForce" style="width:auto"> Save duplicates too</label>
  </div>`;
  document.getElementById("impConfirm").addEventListener("click",confirmImport);
  document.getElementById("impCancel").addEventListener("click",()=>{
    importState.rows=[]; importState.uploadId=null;
    box.className="empty"; box.textContent="Upload a file to see extracted transactions.";
  });
}

async function confirmImport(){
  const box=document.getElementById("impPreview");
  const trs=[...box.querySelectorAll("[data-imp-row]")];
  const rows=trs.map(tr=>{
    const get=f=>tr.querySelector(`[data-imp-f="${f}"]`);
    return {
      include:get("include").checked,
      date:get("date").value,
      type:get("type").value,
      amount:Number(get("amount").value||0),
      description:get("description").value,
      categoryName:get("categoryName").value.trim()
    };
  }).filter(r=>r.include);
  if(!rows.length){ toast("No rows selected"); return; }
  try{
    const res=await api("/api/import/confirm",{
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({accountId:importState.accountId, paymentMethod:document.getElementById("impPM").value, uploadId:importState.uploadId, rows, force:document.getElementById("impForce").checked})
    });
    toast(`Saved ${res.saved} transaction(s)`+(res.skipped?`, skipped ${res.skipped} duplicate(s)`:""));
    importState.rows=[]; importState.uploadId=null;
    box.className="empty"; box.textContent="Saved. Upload another file to import more.";
    document.getElementById("impStatus").textContent="";
    renderImportProofs();
  }catch(e){ toast(e.data?.error||"Save failed"); }
}

// Export views
window.renderInvestments = renderInvestments;
window.renderMTF = renderMTF;
window.renderDayTrading = renderDayTrading;
window.renderImport = renderImport;
renderInvestments = window.renderInvestments;
renderMTF = window.renderMTF;
renderDayTrading = window.renderDayTrading;
renderImport = window.renderImport;

})();
