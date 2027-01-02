const API_BASE = "";
const state = { user: null, view: "dashboard", accounts: [], categories: [], modules: {}, theme: localStorage.getItem("theme") || "light" };

// ---------- Modules (on/off switches in Settings) ----------
const MODULE_DEFS = [
  {key:"categories", label:"Category", desc:"Categories page and spending by category card", views:["categories"]},
  {key:"reminders", label:"EMI alert", desc:"Reminders, EMI alerts and upcoming payments card", views:["reminders"]},
  {key:"budgets", label:"Budget allocation", desc:"Budgets page, allocation rules and budget vs actual card", views:["budgets"]},
  {key:"incomeexp", label:"Income & Expenditure", desc:"Income and expense pages and the cash flow chart", views:["income","expenses"]},
  {key:"mtf", label:"MTF Position", desc:"MTF positions page and MTF snapshot on the dashboard", views:["mtf"]},
  {key:"daytrading", label:"Trading journal", desc:"Trading journal page and trading snapshot on the dashboard", views:["daytrading"]},
];
function moduleStoreKey(user){ return "apexModules:" + ((user && (user.id || user.email)) || "user"); }
function loadModules(user){
  const out = {};
  for(const m of MODULE_DEFS) out[m.key] = true;
  try{
    const raw = JSON.parse(localStorage.getItem(moduleStoreKey(user)) || "{}");
    for(const m of MODULE_DEFS) if(raw[m.key] === false) out[m.key] = false;
  }catch{}
  return out;
}
function saveModules(){
  try{ localStorage.setItem(moduleStoreKey(state.user), JSON.stringify(state.modules)); }catch{}
  if(state.user){ try{ api("/api/prefs",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({modules:state.modules})}).catch(()=>{}); }catch{} }
}
// Load module switches and theme saved on the server so the same login looks the same on every device
async function syncPrefsOnBoot(){
  try{
    const d = await api("/api/prefs");
    const p = d?.prefs || {};
    const push = {};
    const m = p.modules;
    if(m && typeof m === "object"){
      for(const def of MODULE_DEFS) state.modules[def.key] = m[def.key] !== false;
      try{ localStorage.setItem(moduleStoreKey(state.user), JSON.stringify(state.modules)); }catch{}
    } else push.modules = state.modules;
    if(p.theme === "light" || p.theme === "dark") setTheme(p.theme);
    else push.theme = state.theme;
    if(Object.keys(push).length) api("/api/prefs",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(push)}).catch(()=>{});
  }catch{}
}
function moduleOn(key){ return state.modules[key] !== false; }
function moduleHiddenViews(){
  const hidden = new Set();
  for(const m of MODULE_DEFS){ if(!moduleOn(m.key)) m.views.forEach(v=>hidden.add(v)); }
  return hidden;
}
function syncModuleNav(){
  const hidden = moduleHiddenViews();
  document.querySelectorAll(".nav-item[data-view]").forEach(n=>{ n.style.display = hidden.has(n.dataset.view) ? "none" : ""; });
  document.querySelectorAll(".nav-group").forEach(g=>{
    const items = Array.from(g.querySelectorAll(".nav-item[data-view]"));
    g.style.display = items.some(n=>n.style.display !== "none") ? "" : "none";
  });
}
function setModule(key, on){
  state.modules[key] = !!on;
  saveModules();
  syncModuleNav();
  if(moduleHiddenViews().has(state.view)) navigate("dashboard");
}
window.MODULE_DEFS = MODULE_DEFS;
window.isModuleOn = moduleOn;
window.setModule = setModule;
window.getModules = () => state.modules;

function money(n){ return new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR",maximumFractionDigits:2}).format(Number(n||0)); }
function fmtDate(iso){ if(!iso) return ""; const [y,m,d]=iso.split("-"); return `${d}-${m}-${y}`; }
function esc(s){ return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function toast(msg){ const t=document.querySelector("#toast"); if(!t) return; t.textContent=msg; t.classList.add("show"); setTimeout(()=>t.classList.remove("show"),3000); }
async function api(path, opts={}){
  const res = await fetch(API_BASE+path, {credentials:"include", ...opts});
  const ct = res.headers.get("content-type")||"";
  const data = ct.includes("application/json") ? await res.json() : await res.text();
  if(!res.ok) throw {status:res.status,data};
  return data;
}

function setTheme(t, sync){
  t = t==="dark" ? "dark" : "light";
  state.theme=t; try{ localStorage.setItem("theme",t); }catch{}
  document.documentElement.setAttribute("data-theme",t);
  if(sync && state.user){ try{ api("/api/prefs",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({theme:t})}).catch(()=>{}); }catch{} }
}

// ---------- Auth ----------
function renderAuth(mode="login", prefillEmail=""){
  const app=document.getElementById("app");
  app.innerHTML = `
  <div class="auth-wrap">
    <div class="card auth-card">
      <div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button class="icon-btn" id="authThemeBtn" title="Toggle theme" aria-label="Toggle theme">${ico(state.theme==="light"?"moon":"sun")}</button></div>
      <div class="auth-brand"><div class="brand-mark">A</div><div><div class="brand-name">Apex<span>Books</span></div><div class="brand-sub">Personal Finance &amp; Wealth</div></div></div>
      <h2 style="margin:0 0 4px">Welcome</h2>
      <p class="muted" style="margin:0 0 14px">Your money, investments and trading in one place.</p>
      <div class="tabs">
        <div class="tab ${mode==="login"?"active":""}" data-mode="login">Login</div>
        <div class="tab ${mode==="register"?"active":""}" data-mode="register">Register</div>
        <div class="tab ${mode==="recover"?"active":""}" data-mode="recover">Forgot password</div>
      </div>
      <div id="authBody"></div>
    </div>
  </div>`;
  document.querySelectorAll(".tab").forEach(t=>t.addEventListener("click",()=>renderAuth(t.dataset.mode)));
  const authTheme=document.getElementById("authThemeBtn");
  if(authTheme) authTheme.addEventListener("click",()=>{ setTheme(state.theme==="light"?"dark":"light"); renderAuth(mode); });
  const body=document.getElementById("authBody");
  if(mode==="login"){
    body.innerHTML = `
      <label>Email</label><input class="input" id="aEmail" type="email" value="${esc(prefillEmail)}">
      <label>Password</label><div class="pass-wrap"><input class="input" id="aPass" type="password" autocomplete="current-password"><button type="button" class="pass-toggle" id="aPassToggle" title="Show password" aria-label="Show password">${ico("eye")}</button></div>
      <div style="margin-top:14px"><button class="btn primary" id="aSubmit" style="width:100%">Login</button></div>`;
    const passToggle=document.getElementById("aPassToggle");
    if(passToggle) passToggle.addEventListener("click", ()=>{
      const inp=document.getElementById("aPass");
      const show=inp.type==="password";
      inp.type=show?"text":"password";
      passToggle.innerHTML=ico(show?"eyeOff":"eye");
      passToggle.title=show?"Hide password":"Show password";
      passToggle.setAttribute("aria-label", passToggle.title);
    });
    document.getElementById("aSubmit").addEventListener("click", async ()=>{
      try{
        const d = await api("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:document.getElementById("aEmail").value,password:document.getElementById("aPass").value})});
        state.user=d.user; await bootApp();
      }catch(e){ toast(e.data?.error||"Login failed"); }
    });
  } else if(mode==="register"){
    body.innerHTML = `
      <label>Name</label><input class="input" id="aName">
      <label>Email</label><input class="input" id="aEmail" type="email">
      <label>Password</label><input class="input" id="aPass" type="password">
      <label>Security question</label>
      <select class="input" id="aQ">
        <option>What is your mother's maiden name?</option>
        <option>What was the name of your first pet?</option>
        <option>What city were you born in?</option>
      </select>
      <label>Security answer</label><input class="input" id="aAns">
      <div style="margin-top:14px"><button class="btn primary" id="aSubmit" style="width:100%">Create account</button></div>`;
    document.getElementById("aSubmit").addEventListener("click", async ()=>{
      try{
        const d = await api("/api/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
          name:document.getElementById("aName").value,
          email:document.getElementById("aEmail").value,
          password:document.getElementById("aPass").value,
          securityQuestion:document.getElementById("aQ").value,
          securityAnswer:document.getElementById("aAns").value
        })});
        state.user=d.user; await bootApp();
      }catch(e){ toast(e.data?.error||"Registration failed"); }
    });
  } else {
    body.innerHTML = `
      <label>Email</label><input class="input" id="rEmail" type="email" value="${esc(prefillEmail)}">
      <button class="btn" id="rQBtn">Get security question</button>
      <div id="rQ" class="muted" style="margin-top:8px"></div>
      <label>Answer</label><input class="input" id="rAns">
      <label>New password</label><input class="input" id="rPass" type="password">
      <div style="margin-top:14px"><button class="btn primary" id="rReset" style="width:100%">Reset password</button></div>`;
    document.getElementById("rQBtn").addEventListener("click", async ()=>{
      try{ const d=await api("/api/auth/security-question",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email:document.getElementById("rEmail").value})}); document.getElementById("rQ").textContent=d.question; }
      catch(e){ toast(e.data?.error||"Failed"); }
    });
    document.getElementById("rReset").addEventListener("click", async ()=>{
      const email=document.getElementById("rEmail").value.trim();
      try{ await api("/api/auth/reset",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,answer:document.getElementById("rAns").value,newPassword:document.getElementById("rPass").value})}); toast("Password reset. Please login with the new password."); renderAuth("login", email); }
      catch(e){ toast(e.data?.error||"Reset failed"); }
    });
  }
}

// ---------- App shell ----------
const ICONS = {
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  calendar:'<rect x="3" y="4" width="18" height="17" rx="3"/><path d="M8 2v4M16 2v4M3 9h18"/>',
  list:'<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  plus:'<path d="M12 5v14M5 12h14"/>',
  wallet:'<path d="M3 7a2 2 0 0 1 2-2h13v4"/><path d="M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H5a2 2 0 0 1-2-2z"/><circle cx="16.5" cy="15" r="1"/>',
  tag:'<path d="M20.6 13.4 12.4 21.6a2 2 0 0 1-2.8 0L3 15V3h12l5.6 5.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.2"/>',
  target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2"/>',
  receipt:'<path d="M6 2h12v20l-3-2-3 2-3-2-3 2V2z"/><path d="M9 7h6M9 11h6"/>',
  bell:'<path d="M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21a2 2 0 0 0 4 0"/>',
  trendUp:'<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  trendDown:'<path d="M3 7l6 6 4-4 8 8"/><path d="M15 17h6v-6"/>',
  briefcase:'<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M3 13h18"/>',
  scale:'<path d="M12 3v18M7 21h10M5 7h14"/><path d="M5 7l-3 7a3 3 0 0 0 6 0L5 7zM19 7l-3 7a3 3 0 0 0 6 0l-3-7z"/>',
  zap:'<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8z"/>',
  chart:'<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  upload:'<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  bot:'<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V5M9 14h.01M15 14h.01M9 17h6"/><circle cx="12" cy="4" r="1"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon:'<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  logout:'<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>',
  chevL:'<path d="m15 18-6-6 6-6"/>',
  chevR:'<path d="m9 18 6-6-6-6"/>',
  coins:'<circle cx="9" cy="9" r="6"/><path d="M15 6.5a6 6 0 1 1-6.5 9"/>',
  home:'<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  download:'<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 20h16"/>',
  shield:'<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3z"/>',
  eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff:'<path d="M3 3l18 18"/><path d="M10.6 5.1A10.7 10.7 0 0 1 12 5c6.5 0 10 7 10 7a17.6 17.6 0 0 1-4.2 5.2"/><path d="M6.5 6.9C3.7 8.7 2 12 2 12s3.5 7 10 7c1.7 0 3.2-.5 4.5-1.2"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
};
function ico(name, cls){ return `<svg class="${cls||''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]||ICONS.grid}</svg>`; }
window.ico = ico;

const NAV_GROUPS = [
  ["Overview", [["dashboard","Dashboard","grid"]]],
  ["Money", [
    ["transactions","Transactions","list"],
    ["add","Add Transaction","plus"],
    ["accounts","Accounts","wallet"],
    ["categories","Categories","tag"],
    ["budgets","Budgets & Allocation","target"],
    ["bills","Bills & Receipts","receipt"],
    ["reminders","Reminders & EMIs","bell"],
    ["income","Income","trendUp"],
    ["expenses","Expenses","trendDown"],
  ]],
  ["Wealth", [
    ["investments","Investments","briefcase"],
    ["mtf","MTF Positions","scale"],
    ["daytrading","Trading Journal","zap"],
  ]],
  ["Insights", [
    ["reports","Reports & Analytics","chart"],
    ["import","Smart Import","upload"],
    ["ai","Smart Assistant","bot"],
  ]],
  ["System", [["settings","Settings","settings"]]],
];
const NAV = NAV_GROUPS.flatMap(g=>g[1]);
const VIEW_SUBS = {
  dashboard:"Your money, investments and trading at a glance",
  transactions:"Search, filter and edit all your records",
  add:"Record an income, expense, transfer or refund",
  accounts:"Cash, bank, credit card and loan accounts",
  categories:"Manage income and expense categories",
  budgets:"Allocation rules, expense limits and goals",
  bills:"Upload bills and receipts",
  reminders:"Upcoming bills, EMIs, SIPs and recurring payments",
  income:"All income records",
  expenses:"All expense records",
  investments:"Stocks, mutual funds, SIPs, gold, FD and more",
  mtf:"Margin trading positions, interest and liabilities",
  daytrading:"Intraday and F&O trade journal",
  reports:"Monthly, quarterly and yearly analytics",
  import:"Upload statements and confirm extracted records",
  ai:"Ask questions about your saved data",
  settings:"Backup, restore, demo data and account",
};

// ---------- Mobile: responsive tables (cards on small screens) ----------
function enhanceTables(root){
  if(!root) return;
  root.querySelectorAll("table").forEach(t=>{
    if(t.classList.contains("inv-table")){
      t.classList.remove("mtable");
      t.querySelectorAll("td[data-label]").forEach(td=>{ td.removeAttribute("data-label"); });
      t.querySelectorAll("td > .mval").forEach(span=>{ const td=span.parentNode; while(span.firstChild) td.insertBefore(span.firstChild, span); td.removeChild(span); });
      return;
    }
    if(t.classList.contains("mtable")) return;
    const heads = Array.from(t.querySelectorAll("thead th")).map(th=>th.textContent.trim());
    if(!heads.length) return;
    t.querySelectorAll("tbody tr").forEach(tr=>{
      const tds = Array.from(tr.children).filter(el=>el.tagName==="TD");
      tds.forEach((td,i)=>{
        if(td.hasAttribute("colspan")){ td.dataset.label=""; return; }
        td.dataset.label = heads[i] || "";
        if(!td.querySelector(".mval")){
          const span=document.createElement("span");
          span.className="mval";
          while(td.firstChild) span.appendChild(td.firstChild);
          td.appendChild(span);
        }
      });
    });
    t.classList.add("mtable");
  });
}
let __tblTick=false;
function scheduleEnhance(){
  if(__tblTick) return;
  __tblTick=true;
  requestAnimationFrame(()=>{
    __tblTick=false;
    enhanceTables(document.getElementById("viewContent"));
    enhanceTables(document.getElementById("modal"));
  });
}
function setSidebar(open){
  const sb=document.getElementById("sidebar"), bd=document.getElementById("sidebarBackdrop");
  if(sb) sb.classList.toggle("open", !!open);
  if(bd) bd.classList.toggle("open", !!open);
}

function initialsOf(name){
  const parts=String(name||"").trim().split(/\s+/).filter(Boolean);
  if(!parts.length) return "U";
  return (parts[0][0]+(parts[1]?parts[1][0]:"")).toUpperCase();
}

function renderShell(){
  const app=document.getElementById("app");
  const hiddenViews=moduleHiddenViews();
  if(localStorage.getItem("navCollapsed")==="1") document.body.classList.add("nav-collapsed");
  const themeIcon = state.theme==="light" ? "moon" : "sun";
  const themeLabel = state.theme==="light" ? "Dark mode" : "Light mode";
  app.innerHTML = `
  <div class="app-shell">
    <aside class="sidebar" id="sidebar">
      <div class="brand-row">
        <div class="brand-wrap">
          <div class="brand-mark">A</div>
          <div class="brand-text"><div class="brand-name">Apex<span>Books</span></div><div class="brand-sub">Wealth Manager</div></div>
        </div>
        <button class="icon-btn collapse-btn" id="collapseBtn" title="Collapse sidebar">${ico("chevL")}</button>
      </div>
      <nav class="nav">
        ${NAV_GROUPS.map(([g,items])=>{ const vis=items.filter(([k])=>!hiddenViews.has(k)); return vis.length?`<div class="nav-group"><div class="nav-group-label">${g}</div>${vis.map(([k,l,i])=>`<div class="nav-item" data-view="${k}" title="${l}"><span class="nav-ico">${ico(i)}</span><span class="nav-label">${l}</span></div>`).join("")}</div>`:""; }).join("")}
      </nav>
      <div class="sidebar-foot">
        <button class="nav-item theme-btn" id="themeToggle"><span class="nav-ico">${ico(themeIcon)}</span><span class="nav-label" id="themeLabel">${themeLabel}</span></button>
        <div class="user-chip">
          <div class="avatar">${esc(initialsOf(state.user?.name))}</div>
          <div class="user-meta"><div class="user-name">${esc(state.user?.name||"")}</div><div class="user-email">${esc(state.user?.email||"")}</div></div>
          <button class="icon-btn" id="logoutBtn" title="Logout" style="width:32px;height:32px">${ico("logout")}</button>
        </div>
      </div>
    </aside>
    <div class="sidebar-backdrop" id="sidebarBackdrop"></div>
    <main class="main">
      <div class="topbar">
        <div class="topbar-left">
          <button class="icon-btn menu-toggle" id="menuToggle" title="Menu">${ico("menu")}</button>
          <div><h1 id="viewTitle">Dashboard</h1><div class="topbar-sub" id="viewSub"></div></div>
        </div>
        <div class="topbar-actions">
          <button class="icon-btn" id="themeTopBtn" title="Toggle theme" aria-label="Toggle theme">${ico(state.theme==="light"?"moon":"sun")}</button>
          <button class="icon-btn mobile-search-btn" id="mobileSearchBtn" title="Search transactions" aria-label="Search transactions">${ico("search")}</button>
          <div class="search-box">${ico("search")}<input id="globalSearch" placeholder="Search transactions..."></div>
          <button class="btn primary" id="quickAdd" style="display:none">+ Add transaction</button>
        </div>
      </div>
      <div id="viewContent"></div>
    </main>
  </div>
  <nav class="bottom-nav" id="bottomNav">
    <div class="bn-item" data-view="dashboard">${ico("home")}Home</div>
    <div class="bn-item" data-view="transactions">${ico("list")}Transactions</div>
    <div class="bn-item bn-add" data-view="add"><span class="bn-plus">${ico("plus")}</span>Add</div>
    <div class="bn-item" data-view="investments">${ico("briefcase")}Invest</div>
    <div class="bn-item" id="bnMenu">${ico("menu")}Menu</div>
  </nav>
  <div class="modal-backdrop" id="modalBackdrop"><div class="modal" id="modal"></div></div>
  <div class="toast" id="toast"></div>`;
  document.querySelectorAll(".nav-item[data-view]").forEach(n=>n.addEventListener("click",()=>navigate(n.dataset.view)));
  document.querySelectorAll(".bn-item[data-view]").forEach(n=>n.addEventListener("click",()=>navigate(n.dataset.view)));
  document.getElementById("bnMenu").addEventListener("click",()=>setSidebar(!document.getElementById("sidebar").classList.contains("open")));
  const sbBd=document.getElementById("sidebarBackdrop");
  if(sbBd) sbBd.addEventListener("click",()=>setSidebar(false));
  document.getElementById("themeToggle").addEventListener("click",()=>{
    setTheme(state.theme==="light"?"dark":"light", true);
    const t=document.getElementById("themeToggle");
    if(t){ const isLight=state.theme==="light"; t.innerHTML=`<span class="nav-ico">${ico(isLight?"moon":"sun")}</span><span class="nav-label">${isLight?"Dark mode":"Light mode"}</span>`; }
    const top=document.getElementById("themeTopBtn"); if(top) top.innerHTML=ico(state.theme==="light"?"moon":"sun");
    renderView(state.view);
  });
  const themeTop=document.getElementById("themeTopBtn");
  if(themeTop) themeTop.addEventListener("click",()=>{
    setTheme(state.theme==="light"?"dark":"light", true);
    const t=document.getElementById("themeToggle");
    if(t){ const isLight=state.theme==="light"; t.innerHTML=`<span class="nav-ico">${ico(isLight?"moon":"sun")}</span><span class="nav-label">${isLight?"Dark mode":"Light mode"}</span>`; }
    themeTop.innerHTML=ico(state.theme==="light"?"moon":"sun");
    renderView(state.view);
  });
  document.getElementById("menuToggle").addEventListener("click",()=>setSidebar(!document.getElementById("sidebar").classList.contains("open")));
  document.getElementById("collapseBtn").addEventListener("click",()=>{
    const collapsed=document.body.classList.toggle("nav-collapsed");
    localStorage.setItem("navCollapsed", collapsed?"1":"0");
  });
  document.getElementById("quickAdd").addEventListener("click",()=>navigate("add"));
  const gs=document.getElementById("globalSearch");
  const closeSearch=()=>{ const tb=document.querySelector(".topbar"); if(tb) tb.classList.remove("search-open"); };
  if(gs) gs.addEventListener("keydown",e=>{
    if(e.key==="Enter"){
      state.pendingSearch=gs.value.trim();
      closeSearch();
      navigate("transactions");
      setSidebar(false);
    } else if(e.key==="Escape"){ closeSearch(); gs.blur(); }
  });
  const msb=document.getElementById("mobileSearchBtn");
  if(msb) msb.addEventListener("click",()=>{
    const tb=msb.closest(".topbar");
    if(tb) tb.classList.add("search-open");
    if(gs) setTimeout(()=>gs.focus(),30);
  });
  document.getElementById("logoutBtn").addEventListener("click", async ()=>{
    try{ await api("/api/auth/logout",{method:"POST"}); }catch{}
    state.user=null; renderAuth("login");
  });
  setTheme(state.theme);
  navigate("dashboard");
}

function navigate(view){
  if(moduleHiddenViews().has(view)) view="dashboard";
  state.view=view;
  document.querySelectorAll(".nav-item[data-view]").forEach(n=>n.classList.toggle("active", n.dataset.view===view));
  document.querySelectorAll(".bn-item[data-view]").forEach(n=>n.classList.toggle("active", n.dataset.view===view));
  const title = NAV.find(x=>x[0]===view)?.[1]||view;
  document.getElementById("viewTitle").textContent=title;
  const sub=document.getElementById("viewSub");
  if(sub) sub.textContent = view==="dashboard" ? `Welcome back, ${String(state.user?.name||"").split(/\s+/)[0]||"there"}. ${VIEW_SUBS[view]}.` : (VIEW_SUBS[view]||"");
  const qa=document.getElementById("quickAdd"); if(qa) qa.style.display = view==="add" ? "" : "none";
  const tb=document.querySelector(".topbar"); if(tb) tb.classList.remove("search-open");
  setSidebar(false);
  renderView(view);
}

async function renderView(view){
  const c=document.getElementById("viewContent");
  c.innerHTML = `<div class="empty">Loading...</div>`;
  try{
    if(view==="dashboard") await renderDashboard(c);
    else if(view==="transactions") await renderTransactions(c);
    else if(view==="add") await renderAddTransaction(c);
    else if(view==="accounts") await renderAccounts(c);
    else if(view==="bills") await renderBills(c);
    else if(view==="income") await renderIncome(c);
    else if(view==="expenses") await renderExpenses(c);
    else if(view==="budgets") await renderBudgets(c);
    else if(view==="reports") await renderReports(c);
    else if(view==="reminders") await renderReminders(c);
    else if(view==="ai") await renderAI(c);
    else if(view==="investments") await renderInvestments(c);
    else if(view==="mtf") await renderMTF(c);
    else if(view==="daytrading") await renderDayTrading(c);
    else if(view==="import") await renderImport(c);
    else if(view==="categories") await renderCategories(c);
    else if(view==="settings") await renderSettings(c);
    enhanceTables(c);
  }catch(e){ c.innerHTML=`<div class="card">Error: ${esc(e?.data?.error||e.message||e)}</div>`; }
}

// ---------- Dashboard ----------
let charts={};
function destroyCharts(){ Object.values(charts).forEach(ch=>{try{ch.destroy();}catch{}}); charts={}; }

async function renderDashboard(c){
  destroyCharts();
  const d = await api("/api/dashboard");
  const t=d.totals, mt=d.monthTotals;
  c.innerHTML = `
  <div class="grid cols-4">
    <div class="card kpi"><div class="label">Available balance</div><div class="value">${money(d.available)}</div></div>
    <div class="card kpi"><div class="label">Total income</div><div class="value">${money(t.Income+t.Refund)}</div></div>
    <div class="card kpi"><div class="label">Total expenses</div><div class="value">${money(t.Expense)}</div></div>
    <div class="card kpi"><div class="label">Savings balance</div><div class="value">${money(d.savings)}</div></div>
  </div>
  <div class="grid cols-4" style="margin-top:16px">
    <div class="card kpi"><div class="label">Cash balance</div><div class="value">${money(d.cash)}</div></div>
    <div class="card kpi"><div class="label">Bank balances</div><div class="value">${money(d.bank)}</div></div>
    <div class="card kpi"><div class="label">UPI transaction total</div><div class="value">${money(d.upiTransactionTotal)}</div></div>
    <div class="card kpi"><div class="label">Credit card outstanding</div><div class="value">${money(d.ccOutstanding)}</div></div>
  </div>
  <div class="grid cols-2" style="margin-top:16px">
    <div class="card kpi"><div class="label">This month income</div><div class="value">${money(mt.Income+mt.Refund)}</div></div>
    <div class="card kpi"><div class="label">This month expenses</div><div class="value">${money(mt.Expense)}</div></div>
  </div>
  <div class="grid cols-2" style="margin-top:16px">
    <div class="card"><h3 class="section-title">Monthly spending</h3><div class="chart-box"><canvas id="chartMonthly"></canvas></div></div>
    <div class="card"><h3 class="section-title">Income vs expense</h3><div class="chart-box"><canvas id="chartIE"></canvas></div></div>
  </div>
  <div class="grid cols-2" style="margin-top:16px">
    <div class="card"><h3 class="section-title">Expense by category</h3><div class="chart-box"><canvas id="chartCat"></canvas></div></div>
    <div class="card"><h3 class="section-title">Upcoming reminders</h3>${renderUpcoming(d.upcoming)}</div>
  </div>
  <div class="card" style="margin-top:16px"><h3 class="section-title">Recent transactions</h3>${renderTxTable(d.recent)}</div>`;
  // charts
  const labels = d.series.map(s=>s.month);
  charts.monthly = new Chart(document.getElementById("chartMonthly"),{type:"line",data:{labels,datasets:[{label:"Expenses",data:d.series.map(s=>s.expense),borderColor:"#dc2626",tension:.3}]},options:{responsive:true,maintainAspectRatio:false}});
  charts.ie = new Chart(document.getElementById("chartIE"),{type:"bar",data:{labels,datasets:[{label:"Income",data:d.series.map(s=>s.income),backgroundColor:"#16a34a"},{label:"Expense",data:d.series.map(s=>s.expense),backgroundColor:"#dc2626"}]},options:{responsive:true,maintainAspectRatio:false}});
  const catLabels = d.categoryBreakdown.map(x=>x.category||"Uncategorized");
  charts.cat = new Chart(document.getElementById("chartCat"),{type:"doughnut",data:{labels:catLabels,datasets:[{data:d.categoryBreakdown.map(x=>x.total)}]},options:{responsive:true,maintainAspectRatio:false}});
}

function renderUpcoming(list){
  if(!list.length) return `<div class="empty">No upcoming reminders</div>`;
  return `<table><thead><tr><th>Title</th><th>Due</th><th>Amount</th></tr></thead><tbody>`+
    list.map(r=>`<tr><td>${esc(r.title)}</td><td>${fmtDate(r.dueDate)}</td><td>${r.amount!=null?money(r.amount):""}</td></tr>`).join("")+`</tbody></table>`;
}

function renderTxTable(list){
  if(!list.length) return `<div class="empty">No transactions</div>`;
  return `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Account</th><th>Merchant</th><th>Amount</th><th></th></tr></thead><tbody>`+
    list.map(t=>`<tr>
      <td>${fmtDate(t.date)}</td>
      <td><span class="badge ${t.type.toLowerCase()}">${esc(t.type)}</span></td>
      <td>${esc(t.categoryName||"-")}</td>
      <td>${esc(t.accountName||"")}</td>
      <td>${esc(t.merchant||t.description||"")}</td>
      <td class="right">${money(t.amount)}</td>
      <td><button class="btn ghost" data-edit-tx="${t.id}">Edit</button> <button class="btn ghost" data-del-tx="${t.id}">Del</button></td>
    </tr>`).join("")+`</tbody></table></div>`;
}

// ---------- Transactions ----------
async function renderTransactions(c){
  state.accounts = await api("/api/accounts").then(d=>d.accounts);
  state.categories = await api("/api/categories").then(d=>d.categories);
  c.innerHTML = `
  <div class="card">
    <div class="flex" style="margin-bottom:12px">
      <input class="input" id="txSearch" placeholder="Search amount, merchant, description..." style="max-width:320px">
      <select class="input" id="txType" style="max-width:140px"><option value="">All types</option><option>Income</option><option>Expense</option><option>Transfer</option><option>Refund</option></select>
      <select class="input" id="txAccount" style="max-width:160px"><option value="">All accounts</option>${state.accounts.map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select>
      <input class="input" id="txFrom" placeholder="From YYYY-MM-DD" style="max-width:150px">
      <input class="input" id="txTo" placeholder="To YYYY-MM-DD" style="max-width:150px">
      <button class="btn" id="txFilter">Filter</button>
      <button class="btn primary" id="txAdd">+ Add</button>
    </div>
    <div id="txTable"></div>
  </div>`;
  if(state.pendingSearch){ document.getElementById("txSearch").value=state.pendingSearch; state.pendingSearch=""; }
  const load = async ()=>{
    const params = new URLSearchParams();
    const s=document.getElementById("txSearch").value.trim(); if(s) params.set("search",s);
    const tp=document.getElementById("txType").value; if(tp) params.set("type",tp);
    const acc=document.getElementById("txAccount").value; if(acc) params.set("accountId",acc);
    const f=document.getElementById("txFrom").value.trim(); if(f) params.set("from",f);
    const t=document.getElementById("txTo").value.trim(); if(t) params.set("to",t);
    const d = await api("/api/transactions?"+params.toString());
    document.getElementById("txTable").innerHTML = renderTxTable(d.transactions);
    window.attachTxActions();
  };
  document.getElementById("txFilter").addEventListener("click", load);
  document.getElementById("txAdd").addEventListener("click", ()=>navigate("add"));
  document.getElementById("txSearch").addEventListener("keydown", e=>{ if(e.key==="Enter") load(); });
  await load();
}

function attachTxActions(){
  document.querySelectorAll("[data-edit-tx]").forEach(b=>b.addEventListener("click",()=>openEditTransaction(Number(b.dataset.editTx))));
  document.querySelectorAll("[data-del-tx]").forEach(b=>b.addEventListener("click", async ()=>{
    if(!confirm("Delete this transaction?")) return;
    await api("/api/transactions/"+b.dataset.delTx,{method:"DELETE"});
    toast("Deleted");
    renderView(state.view);
  }));
}

async function openEditTransaction(id){
  const d = await api("/api/transactions?limit=10000");
  const tx = d.transactions.find(x=>x.id===id);
  if(!tx){ toast("Not found"); return; }
  openTxModal(tx);
}

// ---------- Add Transaction ----------
async function renderAddTransaction(c, existing=null){
  state.accounts = await api("/api/accounts").then(d=>d.accounts);
  state.categories = await api("/api/categories").then(d=>d.categories);
  const isEdit = !!existing;
  c.innerHTML = `
  <div class="card" style="max-width:820px">
    <h3 class="section-title">${isEdit?"Edit transaction":"Add transaction"}</h3>
    <div class="form-grid">
      <div><label>Date</label><input class="input" id="tDate" type="date" value="${existing?existing.date:new Date().toISOString().slice(0,10)}"></div>
      <div><label>Type</label><select class="input" id="tType">${["Income","Expense","Transfer","Refund"].map(x=>`<option ${ (existing?existing.type===x : x==="Expense") ?"selected":""}>${x}</option>`).join("")}</select></div>
      <div><label>Amount (₹)</label><input class="input" id="tAmount" type="number" step="0.01" value="${existing?.amount||""}"></div>
      <div><label>Category</label><select class="input" id="tCategory"><option value="">--</option>${state.categories.map(cat=>`<option value="${cat.id}" ${existing?.categoryId===cat.id?"selected":""}>${esc(cat.name)}</option>`).join("")}</select></div>
      <div><label>Payment method</label><select class="input" id="tPM">${["Cash","UPI","Google Pay","PhonePe","Paytm","Bank transfer","Debit card","Credit card","Net banking"].map(x=>`<option ${existing?.paymentMethod===x?"selected":""}>${x}</option>`).join("")}</select></div>
      <div><label>Account</label><select class="input" id="tAccount">${state.accounts.map(a=>`<option value="${a.id}" ${existing?.accountId===a.id?"selected":""}>${esc(a.name)}</option>`).join("")}</select></div>
      <div id="toAccWrap" style="display:${existing?.type==="Transfer"?"block":"none"}"><label>To account</label><select class="input" id="tToAccount">${state.accounts.map(a=>`<option value="${a.id}" ${existing?.toAccountId===a.id?"selected":""}>${esc(a.name)}</option>`).join("")}</select></div>
      <div><label>Merchant / recipient</label><input class="input" id="tMerchant" value="${esc(existing?.merchant||"")}"></div>
      <div style="grid-column:1/-1"><label>Description</label><input class="input" id="tDesc" value="${esc(existing?.description||"")}"></div>
      <div><label>Reference / transaction ID</label><input class="input" id="tRef" value="${esc(existing?.reference||"")}"></div>
      <div style="grid-column:1/-1"><label>Notes</label><textarea class="input" id="tNotes">${esc(existing?.notes||"")}</textarea></div>
    </div>
    <div style="margin-top:14px;display:flex;gap:8px">
      <button class="btn primary" id="tSave">${isEdit?"Update":"Save"}</button>
      <button class="btn" id="tCancel">Cancel</button>
    </div>
  </div>`;
  const typeSel=document.getElementById("tType");
  const toWrap=document.getElementById("toAccWrap");
  typeSel.addEventListener("change",()=>{ toWrap.style.display = typeSel.value==="Transfer"?"block":"none"; });
  if(!isEdit){
    const suggestCat=async()=>{
      if(document.getElementById("tCategory").value) return;
      const text=((document.getElementById("tMerchant").value||"")+" "+(document.getElementById("tDesc").value||"")).trim();
      if(!text) return;
      try{
        const kind=(typeSel.value==="Income"||typeSel.value==="Refund")?"income":"expense";
        const d=await api("/api/categories/suggest?kind="+kind+"&text="+encodeURIComponent(text));
        if(d.categoryId && !document.getElementById("tCategory").value) document.getElementById("tCategory").value=d.categoryId;
      }catch{}
    };
    document.getElementById("tMerchant").addEventListener("blur", suggestCat);
    document.getElementById("tDesc").addEventListener("blur", suggestCat);
  }
  document.getElementById("tCancel").addEventListener("click",()=>navigate("transactions"));
  document.getElementById("tSave").addEventListener("click", async ()=>{
    const payload = {
      date: document.getElementById("tDate").value,
      type: typeSel.value,
      amount: Number(document.getElementById("tAmount").value),
      categoryId: document.getElementById("tCategory").value||null,
      paymentMethod: document.getElementById("tPM").value,
      accountId: Number(document.getElementById("tAccount").value),
      toAccountId: typeSel.value==="Transfer"?Number(document.getElementById("tToAccount").value):null,
      merchant: document.getElementById("tMerchant").value,
      description: document.getElementById("tDesc").value,
      reference: document.getElementById("tRef").value,
      notes: document.getElementById("tNotes").value,
    };
    try{
      if(isEdit){
        await api("/api/transactions/"+existing.id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
        toast("Updated"); navigate("transactions");
      } else {
        try {
          await api("/api/transactions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
          toast("Saved"); 
          // reset form quickly
          document.getElementById("tAmount").value="";
          document.getElementById("tMerchant").value="";
          document.getElementById("tDesc").value="";
          document.getElementById("tRef").value="";
          document.getElementById("tNotes").value="";
        } catch(e){
          if(e.status===409){
            if(confirm("Possible duplicate transaction. Save anyway?")){
              await api("/api/transactions",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,force:true})});
              toast("Saved"); 
            }
          } else throw e;
        }
      }
    }catch(e){ toast(e.data?.error||"Save failed"); }
  });
}

function openTxModal(tx){ navigate("add"); setTimeout(()=>{},50); /* fallback */ }
// edit via re-render add with existing
async function editTransaction(id){
  const d = await api("/api/transactions?limit=10000");
  const tx = d.transactions.find(x=>x.id===id);
  const c=document.getElementById("viewContent");
  await renderAddTransaction(c, tx);
}

// override attach to use editTransaction
const _origAttach = attachTxActions;
function attachTxActions2(){
  document.querySelectorAll("[data-edit-tx]").forEach(b=>b.addEventListener("click",()=>editTransaction(Number(b.dataset.editTx))));
  document.querySelectorAll("[data-del-tx]").forEach(b=>b.addEventListener("click", async ()=>{
    if(!confirm("Delete this transaction?")) return;
    await api("/api/transactions/"+b.dataset.delTx,{method:"DELETE"});
    toast("Deleted");
    renderView(state.view);
  }));
}
// replace global function reference
window.attachTxActions = attachTxActions2;

// ---------- Accounts ----------
async function renderAccounts(c){
  const d = await api("/api/accounts");
  state.accounts=d.accounts;
  c.innerHTML = `
  <div class="card">
    <div class="flex" style="margin-bottom:12px">
      <button class="btn primary" id="addAcc">+ Add account</button>
    </div>
    <div class="grid cols-3" id="accGrid"></div>
  </div>
  <div class="card" style="margin-top:16px">
    <h3 class="section-title">Account transactions</h3>
    <select class="input" id="accSelect" style="max-width:260px"><option value="">Select account</option>${state.accounts.map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join("")}</select>
    <div id="accTx" style="margin-top:12px"></div>
  </div>`;
  const grid=document.getElementById("accGrid");
  const accIcon=(type)=>{
    const t=String(type||"").toLowerCase();
    if(t.includes("cash")) return "💵"; if(t.includes("credit")) return "💳"; if(t.includes("loan")) return "🏦"; if(t.includes("upi")) return "📱"; if(t.includes("wallet")) return "👛"; if(t.includes("saving")) return "🏛️"; if(t.includes("current")) return "🏢"; return "💰";
  };
  grid.innerHTML = state.accounts.map(a=>`
    <div class="account-card">
      <div class="account-card-top">
        <div class="account-icon">${accIcon(a.type)}</div>
        <div class="account-type">${esc(a.type)}</div>
      </div>
      <div class="account-name">${esc(a.name)}</div>
      <div class="account-balance">${money(a.balance)}</div>
      <div class="account-actions">
        <button class="btn ghost sm" data-edit-acc="${a.id}">Edit</button>
        <button class="btn ghost sm" data-del-acc="${a.id}">Delete</button>
      </div>
    </div>`).join("");
  document.getElementById("addAcc").addEventListener("click",()=>openAccountModal());
  document.querySelectorAll("[data-edit-acc]").forEach(b=>b.addEventListener("click",()=>openAccountModal(Number(b.dataset.editAcc))));
  document.querySelectorAll("[data-del-acc]").forEach(b=>b.addEventListener("click", async ()=>{
    if(!confirm("Delete account?")) return;
    try{ await api("/api/accounts/"+b.dataset.delAcc,{method:"DELETE"}); toast("Deleted"); renderAccounts(c); }
    catch(e){ toast(e.data?.error||"Failed"); }
  }));
  document.getElementById("accSelect").addEventListener("change", async (e)=>{
    const id=e.target.value;
    if(!id){ document.getElementById("accTx").innerHTML=""; return; }
    const td = await api("/api/transactions?accountId="+id);
    document.getElementById("accTx").innerHTML = renderTxTable(td.transactions);
    attachTxActions2();
  });
}

function openAccountModal(id=null){
  const acc = id? state.accounts.find(a=>a.id===id):null;
  const modal=document.getElementById("modal");
  modal.innerHTML = `
    <h2>${id?"Edit":"Add"} account</h2>
    <label>Name</label><input class="input" id="mAccName" value="${esc(acc?.name||"")}">
    <label>Type</label><select class="input" id="mAccType">${["Cash wallet","Savings bank account","Current bank account","UPI wallet","Credit card","Loan account","Digital wallet","Other account"].map(x=>`<option ${acc?.type===x?"selected":""}>${x}</option>`).join("")}</select>
    <label>Opening balance (₹)</label><input class="input" id="mAccBal" type="number" step="0.01" value="${acc?.openingBalance??0}">
    <div class="muted" style="font-size:12px;margin-top:6px">For a credit card or loan, enter the amount you owe as a negative balance (for example -25000). It counts as a liability in net worth.</div>
    <div style="margin-top:14px;display:flex;gap:8px">
      <button class="btn primary" id="mAccSave">Save</button>
      <button class="btn" id="mAccCancel">Cancel</button>
    </div>`;
  document.getElementById("modalBackdrop").classList.add("open");
  document.getElementById("mAccCancel").addEventListener("click",closeModal);
  document.getElementById("mAccSave").addEventListener("click", async ()=>{
    const payload={name:document.getElementById("mAccName").value,type:document.getElementById("mAccType").value,openingBalance:Number(document.getElementById("mAccBal").value)};
    try{
      if(id) await api("/api/accounts/"+id,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      else await api("/api/accounts",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      toast("Saved"); closeModal(); renderView(state.view);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

// ---------- Bills ----------
async function renderBills(c){
  state.accounts = await api("/api/accounts").then(d=>d.accounts);
  c.innerHTML = `
  <div class="card">
    <h3 class="section-title">Upload bill / receipt</h3>
    <div class="dropzone" id="dropzone">Drag & drop or click to select image/PDF</div>
    <input type="file" id="fileInput" accept="image/*,application/pdf" hidden>
    <div class="form-grid" style="margin-top:12px">
      <div><label>Title</label><input class="input" id="bTitle"></div>
      <div><label>Category</label><input class="input" id="bCategory"></div>
      <div><label>Merchant</label><input class="input" id="bMerchant"></div>
      <div><label>Bill date</label><input class="input" id="bDate" type="date"></div>
      <div><label>Amount (₹)</label><input class="input" id="bAmount" type="number" step="0.01"></div>
      <div><label>Link transaction</label><select class="input" id="bTx"><option value="">None</option></select></div>
    </div>
    <div id="ocrStatus" class="muted" style="margin-top:8px"></div>
    <img id="previewImg" class="preview-img hidden">
    <div style="margin-top:12px"><button class="btn primary" id="bUpload">Upload</button></div>
  </div>
  <div class="card" style="margin-top:16px">
    <div class="flex" style="margin-bottom:12px">
      <input class="input" id="billSearch" placeholder="Search bills" style="max-width:240px">
      <input class="input" id="billFrom" placeholder="From YYYY-MM-DD" style="max-width:150px">
      <input class="input" id="billTo" placeholder="To YYYY-MM-DD" style="max-width:150px">
      <button class="btn" id="billFilter">Filter</button>
    </div>
    <div id="billList" class="bill-grid"></div>
  </div>`;
  const drop=document.getElementById("dropzone");
  const fileInput=document.getElementById("fileInput");
  drop.addEventListener("click",()=>fileInput.click());
  drop.addEventListener("dragover",e=>{e.preventDefault();drop.classList.add("drag");});
  drop.addEventListener("dragleave",()=>drop.classList.remove("drag"));
  drop.addEventListener("drop",e=>{e.preventDefault();drop.classList.remove("drag"); if(e.dataTransfer.files.length) handleFile(e.dataTransfer.files[0]);});
  fileInput.addEventListener("change",()=>{ if(fileInput.files.length) handleFile(fileInput.files[0]); });
  document.getElementById("bUpload").addEventListener("click", uploadBill);
  document.getElementById("billFilter").addEventListener("click", loadBills);
  // load tx options
  const txs = await api("/api/transactions?limit=200").then(d=>d.transactions);
  const sel=document.getElementById("bTx");
  sel.innerHTML += txs.map(t=>`<option value="${t.id}">${fmtDate(t.date)} ${money(t.amount)} ${esc(t.merchant||t.description||"")}</option>`).join("");
  await loadBills();
}

let currentFile=null;
async function handleFile(file){
  currentFile=file;
  const drop=document.getElementById("dropzone");
  drop.textContent=file.name;
  const img=document.getElementById("previewImg");
  if(file.type.startsWith("image/")){
    const url=URL.createObjectURL(file);
    img.src=url; img.classList.remove("hidden");
  } else img.classList.add("hidden");
  // OCR
  if (window.pdfjsLib && !pdfjsLib.GlobalWorkerOptions.workerSrc) pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const status=document.getElementById("ocrStatus");
  status.textContent="Extracting text...";
  let text="";
  try{
    if(file.type.startsWith("image/") && window.Tesseract){
      const r = await Tesseract.recognize(file, "eng");
      text = r.data.text || "";
    } else if(file.type==="application/pdf" && window.pdfjsLib){
      const buf = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({data:buf}).promise;
      for(let i=1;i<=Math.min(pdf.numPages,5);i++){
        const page=await pdf.getPage(i);
        const tc=await page.getTextContent();
        text += tc.items.map(x=>x.str).join(" ")+"\n";
      }
    }
  }catch(err){ console.error(err); }
  status.textContent = text ? "OCR complete" : "No text extracted";
  // parse
  if(text){
    document.getElementById("bTitle").value = document.getElementById("bTitle").value || file.name.replace(/\.[^.]+$/,"");
    // amount
    const amtMatch = text.match(/(?:total|amount|grand total|rs\.?|₹)\s*[:\-]?\s*([\d,]+\.\d{2}|[\d,]+)/i);
    if(amtMatch) document.getElementById("bAmount").value = amtMatch[1].replace(/,/g,"");
    // date
    const dateMatch = text.match(/(\d{1,2})[-\/](\d{1,2})[-\/](\d{2,4})/);
    if(dateMatch){
      let [_,dd,mm,yyyy]=dateMatch;
      if(yyyy.length===2) yyyy="20"+yyyy;
      document.getElementById("bDate").value = `${yyyy}-${mm.padStart(2,"0")}-${dd.padStart(2,"0")}`;
    }
    // merchant: first non-empty line
    const lines=text.split(/\n/).map(x=>x.trim()).filter(Boolean);
    if(lines.length && !document.getElementById("bMerchant").value) document.getElementById("bMerchant").value = lines[0].slice(0,60);
  }
  window.__extractedText = text;
}

async function uploadBill(){
  if(!currentFile){ toast("Select a file first"); return; }
  const form=new FormData();
  form.append("file",currentFile);
  form.append("title",document.getElementById("bTitle").value || currentFile.name);
  form.append("category",document.getElementById("bCategory").value);
  form.append("merchant",document.getElementById("bMerchant").value);
  form.append("billDate",document.getElementById("bDate").value);
  form.append("amount",document.getElementById("bAmount").value);
  form.append("transactionId",document.getElementById("bTx").value);
  form.append("extractedText",window.__extractedText||"");
  try{
    await api("/api/bills",{method:"POST",body:form});
    toast("Uploaded");
    currentFile=null;
    document.getElementById("dropzone").textContent="Drag & drop or click to select image/PDF";
    document.getElementById("previewImg").classList.add("hidden");
    await loadBills();
  }catch(e){ toast(e.data?.error||"Upload failed"); }
}

async function loadBills(){
  const params=new URLSearchParams();
  const s=document.getElementById("billSearch")?.value?.trim(); if(s) params.set("search",s);
  const f=document.getElementById("billFrom")?.value?.trim(); if(f) params.set("from",f);
  const t=document.getElementById("billTo")?.value?.trim(); if(t) params.set("to",t);
  const d = await api("/api/bills?"+params.toString());
  const list=document.getElementById("billList");
  if(!d.bills.length){ list.innerHTML=`<div class="empty">No bills</div>`; return; }
  list.innerHTML = d.bills.map(b=>`
    <div class="bill-card">
      ${b.fileType?.startsWith("image/")?`<img src="/api/bills/${b.id}/file">`:`<iframe src="/api/bills/${b.id}/file"></iframe>`}
      <div style="margin-top:8px;font-weight:600">${esc(b.title)}</div>
      <div class="muted" style="font-size:12px">${esc(b.merchant||"")} ${b.billDate?fmtDate(b.billDate):""}</div>
      <div>${b.amount!=null?money(b.amount):""}</div>
      <div class="flex" style="margin-top:6px">
        <button class="btn ghost" onclick="window.open('/api/bills/${b.id}/file','_blank')">Open</button>
        <button class="btn ghost" data-del-bill="${b.id}">Delete</button>
      </div>
    </div>`).join("");
  document.querySelectorAll("[data-del-bill]").forEach(btn=>btn.addEventListener("click", async ()=>{
    if(!confirm("Delete bill?")) return;
    await api("/api/bills/"+btn.dataset.delBill,{method:"DELETE"});
    toast("Deleted"); loadBills();
  }));
}

// ---------- Income / Expenses ----------
async function renderIncome(c){ await renderTypeView(c,"Income"); }
async function renderExpenses(c){ await renderTypeView(c,"Expense"); }
async function renderTypeView(c,type){
  const d = await api("/api/transactions?type="+type+"&limit=100000");
  c.innerHTML = `<div class="card"><h3 class="section-title">${type} records</h3>${renderTxTable(d.transactions)}</div>`;
  // add total
  const total = d.transactions.reduce((s,t)=>s+Number(t.amount),0);
  c.insertAdjacentHTML("afterbegin", `<div class="card kpi" style="margin-bottom:16px"><div class="label">Total ${type}</div><div class="value">${money(total)}</div></div>`);
  attachTxActions2();
}

// ---------- Budgets ----------
async function renderBudgets(c){
  const now=new Date();
  const month=now.getMonth()+1, year=now.getFullYear();
  const d = await api("/api/budgets");
  const cats = await api("/api/categories").then(x=>x.categories).catch(()=>[]);
  const monthStr=String(month).padStart(2,"0");
  const lastDay=new Date(year, month, 0).getDate();
  const txs = await api(`/api/transactions?from=${year}-${monthStr}-01&to=${year}-${monthStr}-${lastDay}&type=Expense`);
  const yearTxs = await api(`/api/transactions?from=${year}-01-01&to=${year}-12-31&type=Expense`);
  const usedMap={}, yearMap={};
  let totalUsed=0, totalYear=0;
  for(const t of txs.transactions){ const cat=t.categoryName||"Uncategorized"; usedMap[cat]=(usedMap[cat]||0)+Number(t.amount); totalUsed+=Number(t.amount); }
  for(const t of yearTxs.transactions){ const cat=t.categoryName||"Uncategorized"; yearMap[cat]=(yearMap[cat]||0)+Number(t.amount); totalYear+=Number(t.amount); }
  const budgets = d.budgets.filter(b => (b.month===month && b.year===year) || (b.month===0 && b.year===year));
  const targets = await api("/api/targets").then(x=>x.targets).catch(()=>({}));
  c.innerHTML = `
  <div class="card">
    <h3 class="section-title">Budgets (${monthStr}-${year})</h3>
    <div class="form-grid">
      <div><label>Budget period</label><select class="input" id="bPeriod"><option value="monthly">Monthly</option><option value="yearly">Yearly (${year})</option></select></div>
      <div><label>Category</label><input class="input" id="bCat" list="bCatList" placeholder="e.g. Food & groceries or Overall"><datalist id="bCatList"><option value="Overall">${cats.map(x=>`<option value="${esc(x.name)}">`).join("")}</datalist></div>
      <div><label>Limit (₹)</label><input class="input" id="bLimit" type="number" step="0.01"></div>
    </div>
    <div style="margin-top:10px"><button class="btn primary" id="bAdd">Set budget</button></div>
  </div>
  <div class="card" style="margin-top:16px">
    <div id="budgetList"></div>
  </div>
  <div class="card" style="margin-top:16px">
    <h3 class="section-title">Savings & investment targets</h3>
    <div class="grid cols-3" id="targetGrid"></div>
  </div>`;
  const renderList=()=>{
    const list=document.getElementById("budgetList");
    if(!budgets.length){ list.innerHTML=`<div class="empty">No budgets set</div>`; return; }
    list.innerHTML = budgets.map(b=>{
      const yearly = b.month===0;
      const used = yearly ? (b.category==="Overall" ? totalYear : (yearMap[b.category]||0)) : (b.category==="Overall" ? totalUsed : (usedMap[b.category]||0));
      const pct = b.limitAmount>0 ? (used/b.limitAmount*100) : 0;
      const color = pct>=100?"var(--danger)":pct>=80?"var(--warning)":"var(--success)";
      return `<div style="margin-bottom:14px">
        <div class="flex" style="justify-content:space-between"><strong>${esc(b.category)} <span class="badge">${yearly?"Yearly":"Monthly"}</span></strong><span>${money(used)} / ${money(b.limitAmount)}</span></div>
        <div style="background:var(--surface2);border-radius:999px;height:10px;margin-top:6px;overflow:hidden"><div style="width:${Math.min(pct,100)}%;background:${color};height:100%"></div></div>
        <div class="muted" style="font-size:12px;margin-top:4px">${pct.toFixed(0)}% used ${pct>=80?"- Alert":""}</div>
        <button class="btn ghost" data-del-budget="${b.id}" style="margin-top:4px">Delete</button>
      </div>`;
    }).join("");
    document.querySelectorAll("[data-del-budget]").forEach(btn=>btn.addEventListener("click", async ()=>{
      await api("/api/budgets/"+btn.dataset.delBudget,{method:"DELETE"});
      toast("Deleted"); renderBudgets(c);
    }));
  };
  renderList();
  const tGrid=document.getElementById("targetGrid");
  tGrid.innerHTML = ["Savings","Emergency fund","Investment"].map(k=>{
    const t=targets[k]||{target:0,actual:0};
    const pct=t.target>0?Math.min(100, t.actual/t.target*100):0;
    return `<div class="card kpi">
      <div class="label">${k} target</div>
      <div class="value">${money(t.actual)} <span class="muted" style="font-size:13px">/ ${money(t.target)}</span></div>
      <div style="background:var(--surface2);border-radius:999px;height:8px;overflow:hidden"><div style="width:${pct}%;background:var(--primary);height:100%"></div></div>
      <div class="flex" style="margin-top:6px"><input class="input" type="number" step="0.01" data-target-input="${k}" value="${t.target||""}" placeholder="Monthly target (₹)" style="max-width:170px"><button class="btn" data-target-save="${k}">Save</button></div>
    </div>`;
  }).join("");
  document.querySelectorAll("[data-target-save]").forEach(btn=>btn.addEventListener("click", async ()=>{
    const kind=btn.dataset.targetSave;
    const val=Number(document.querySelector(`[data-target-input="${kind}"]`).value||0);
    try{ await api("/api/targets",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({kind,amount:val})}); toast("Target saved"); renderBudgets(c); }
    catch(e){ toast(e.data?.error||"Failed"); }
  }));
  document.getElementById("bAdd").addEventListener("click", async ()=>{
    try{
      const period=document.getElementById("bPeriod").value;
      const cat=document.getElementById("bCat").value.trim();
      if(!cat){ toast("Enter a category"); return; }
      await api("/api/budgets",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({month: period==="yearly"?0:month, year, category:cat, limitAmount:Number(document.getElementById("bLimit").value)})});
      toast("Saved"); renderBudgets(c);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

// ---------- Reports ----------
async function renderReports(c){
  const today=new Date().toISOString().slice(0,10);
  const first=new Date(new Date().getFullYear(),new Date().getMonth(),1).toISOString().slice(0,10);
  c.innerHTML = `
  <div class="card">
    <h3 class="section-title">Reports & analytics</h3>
    <div class="flex" style="margin-bottom:12px">
      <input class="input" id="rFrom" value="${first}" style="max-width:160px">
      <input class="input" id="rTo" value="${today}" style="max-width:160px">
      <button class="btn" id="rRun">Run</button>
      <button class="btn" id="rCsv">Export CSV</button>
      <button class="btn" id="rXlsx">Export Excel</button>
      <button class="btn" id="rPdf">Export PDF</button>
    </div>
    <div id="rSummary"></div>
    <div class="grid cols-2" style="margin-top:16px">
      <div><h4>By category</h4><div id="rCat"></div></div>
      <div><h4>By payment method</h4><div id="rPay"></div></div>
    </div>
    <div style="margin-top:16px"><h4>Daily</h4><div id="rDay"></div></div>
  </div>`;
  const run=async()=>{
    const from=document.getElementById("rFrom").value, to=document.getElementById("rTo").value;
    const d=await api(`/api/reports/summary?from=${from}&to=${to}`);
    const t=d.totals;
    document.getElementById("rSummary").innerHTML = `<div class="grid cols-4">
      <div class="card kpi"><div class="label">Income</div><div class="value">${money(t.Income+t.Refund)}</div></div>
      <div class="card kpi"><div class="label">Expenses</div><div class="value">${money(t.Expense)}</div></div>
      <div class="card kpi"><div class="label">Transfers</div><div class="value">${money(t.Transfer)}</div></div>
      <div class="card kpi"><div class="label">Net</div><div class="value">${money((t.Income+t.Refund)-t.Expense)}</div></div>
    </div>`;
    document.getElementById("rCat").innerHTML = tableFrom(d.byCategory,["category","type","total"]);
    document.getElementById("rPay").innerHTML = tableFrom(d.byPayment,["paymentMethod","count","total"]);
    document.getElementById("rDay").innerHTML = tableFrom(d.byDay,["date","income","expense"]);
    window.__reportData=d;
    window.__reportRange={from,to};
  };
  document.getElementById("rRun").addEventListener("click", run);
  document.getElementById("rCsv").addEventListener("click", ()=>exportCSV());
  document.getElementById("rXlsx").addEventListener("click", ()=>exportXLSX());
  document.getElementById("rPdf").addEventListener("click", ()=>window.print());
  await run();
}

function tableFrom(rows, cols){
  if(!rows.length) return `<div class="empty">No data</div>`;
  return `<div class="table-wrap"><table><thead><tr>${cols.map(c=>`<th>${c}</th>`).join("")}</tr></thead><tbody>`+
    rows.map(r=>`<tr>${cols.map(c=>`<td>${c.includes("total")||c==="income"||c==="expense"?money(r[c]):esc(r[c])}</td>`).join("")}</tr>`).join("")+`</tbody></table></div>`;
}

function exportCSV(){
  const d=window.__reportData; if(!d) return;
  const rows=[["Type","Category/Payment/Date","Amount"]];
  for(const r of d.byCategory) rows.push([r.type, r.category, r.total]);
  const csv = rows.map(r=>r.map(x=>`"${String(x).replace(/"/g,'""')}"`).join(",")).join("\n");
  const blob=new Blob([csv],{type:"text/csv"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download="apexbooks-report.csv"; a.click();
}

function exportXLSX(){
  // Use SheetJS if available, else fallback CSV
  if(window.XLSX){
    const d=window.__reportData;
    const wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.byCategory), "ByCategory");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.byPayment), "ByPayment");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.byDay), "Daily");
    XLSX.writeFile(wb, "apexbooks-report.xlsx");
  } else {
    // load sheetjs
    const s=document.createElement("script");
    s.src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    s.onload=exportXLSX;
    document.head.appendChild(s);
  }
}

// ---------- Reminders ----------
async function renderReminders(c){
  const d = await api("/api/reminders");
  c.innerHTML = `
  <div class="card">
    <h3 class="section-title">Reminders & recurring payments</h3>
    <div class="form-grid">
      <div><label>Title</label><input class="input" id="rmTitle"></div>
      <div><label>Category</label><input class="input" id="rmCat"></div>
      <div><label>Amount</label><input class="input" id="rmAmt" type="number"></div>
      <div><label>Account</label><select class="input" id="rmAcc"><option value="">None</option>${state.accounts?state.accounts.map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join(""):""}</select></div>
      <div><label>Frequency</label><select class="input" id="rmFreq"><option value="once">Once</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></div>
      <div><label>Due date</label><input class="input" id="rmDue" type="date"></div>
      <div><label>Remind days before</label><input class="input" id="rmDays" type="number" value="3"></div>
    </div>
    <div style="margin-top:10px"><button class="btn primary" id="rmAdd">Add reminder</button></div>
  </div>
  <div class="card" style="margin-top:16px" id="rmList"></div>`;
  if(!state.accounts.length) state.accounts = await api("/api/accounts").then(d=>d.accounts);
  document.getElementById("rmAcc").innerHTML = `<option value="">None</option>`+state.accounts.map(a=>`<option value="${a.id}">${esc(a.name)}</option>`).join("");
  const list=document.getElementById("rmList");
  const renderList=()=>{
    if(!d.reminders.length){ list.innerHTML=`<div class="empty">No reminders</div>`; return; }
    list.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Title</th><th>Due</th><th>Frequency</th><th>Amount</th><th>Status</th><th></th></tr></thead><tbody>`+
      d.reminders.map(r=>`<tr>
        <td>${esc(r.title)}</td><td>${fmtDate(r.dueDate)}</td><td>${esc(r.frequency)}</td><td>${r.amount!=null?money(r.amount):""}</td>
        <td>${r.paid?"Paid":"Pending"}</td>
        <td>
          ${!r.paid?`<button class="btn ghost" data-paid="${r.id}">Mark paid</button>`:""}
          <button class="btn ghost" data-del-rem="${r.id}">Delete</button>
        </td>
      </tr>`).join("")+`</tbody></table></div>`;
    document.querySelectorAll("[data-paid]").forEach(b=>b.addEventListener("click", async ()=>{
      await api("/api/reminders/"+b.dataset.paid+"/paid",{method:"POST"});
      toast("Marked paid"); renderReminders(c);
    }));
    document.querySelectorAll("[data-del-rem]").forEach(b=>b.addEventListener("click", async ()=>{
      if(!confirm("Delete reminder?")) return;
      await api("/api/reminders/"+b.dataset.delRem,{method:"DELETE"});
      toast("Deleted"); renderReminders(c);
    }));
  };
  renderList();
  document.getElementById("rmAdd").addEventListener("click", async ()=>{
    try{
      await api("/api/reminders",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        title:document.getElementById("rmTitle").value,
        category:document.getElementById("rmCat").value,
        amount:document.getElementById("rmAmt").value?Number(document.getElementById("rmAmt").value):null,
        accountId:document.getElementById("rmAcc").value||null,
        frequency:document.getElementById("rmFreq").value,
        dueDate:document.getElementById("rmDue").value,
        remindDaysBefore:Number(document.getElementById("rmDays").value||3)
      })});
      toast("Saved"); renderReminders(c);
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
}

// ---------- AI ----------
async function renderAI(c){
  c.innerHTML = `
  <div class="card">
    <h3 class="section-title">AI Personal Finance Assistant</h3>
    <div id="aiChat" style="min-height:200px;max-height:400px;overflow:auto;background:var(--surface2);border-radius:10px;padding:12px;margin-bottom:12px"></div>
    <div class="flex">
      <input class="input" id="aiQ" placeholder="Ask about your finances..." style="flex:1">
      <button class="btn primary" id="aiAsk">Ask</button>
    </div>
    <div class="muted" style="margin-top:8px;font-size:12px">Examples: How much did I spend this month? Where did most of my money go? Show all transactions above ₹1,000.</div>
  </div>`;
  const ask=async()=>{
    const q=document.getElementById("aiQ").value.trim();
    if(!q) return;
    const chat=document.getElementById("aiChat");
    chat.innerHTML += `<div style="margin-bottom:8px"><strong>You:</strong> ${esc(q)}</div>`;
    try{
      const d=await api("/api/ai",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({question:q})});
      chat.innerHTML += `<div style="margin-bottom:12px"><strong>Assistant:</strong> ${esc(d.answer)}</div>`;
    }catch(e){ chat.innerHTML += `<div style="margin-bottom:12px;color:var(--danger)">Error</div>`; }
    document.getElementById("aiQ").value="";
    chat.scrollTop=chat.scrollHeight;
  };
  document.getElementById("aiAsk").addEventListener("click", ask);
  document.getElementById("aiQ").addEventListener("keydown", e=>{ if(e.key==="Enter") ask(); });
}

async function ensureXLSX(){
  if(window.XLSX) return;
  await new Promise((res,rej)=>{
    const s=document.createElement("script");
    s.src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    s.onload=res; s.onerror=rej;
    document.head.appendChild(s);
  });
}

// ---------- Settings ----------
async function renderSettings(c){
  c.innerHTML = `<div class="card"><h3 class="section-title">User details</h3><div class="muted">Loading...</div></div>`;
  let d;
  try{ d = await api("/api/profile"); }
  catch(e){ c.innerHTML = `<div class="card">Could not load your details. Try again.</div>`; return; }
  const u = d.user || {}, s = d.stats || {};
  c.innerHTML = `
  <div class="settings-page">
  <div class="card">
    <h3 class="section-title">User details</h3>
    <div class="user-detail">
      <div class="ud-row"><span>Name</span><strong id="udName">${esc(u.name||"")}</strong></div>
      <div class="ud-row"><span>Email</span><strong>${esc(u.email||"")}</strong></div>
      <div class="ud-row"><span>Member since</span><strong>${u.createdAt?fmtDate(String(u.createdAt).slice(0,10)):"-"}</strong></div>
      <div class="ud-row"><span>Accounts</span><strong>${Number(s.accounts||0)}</strong></div>
      <div class="ud-row"><span>Transactions</span><strong>${Number(s.transactions||0)}</strong></div>
      <div class="ud-row"><span>Holdings</span><strong>${Number(s.holdings||0)}</strong></div>
      <div class="ud-row"><span>Investment trades</span><strong>${Number(s.trades||0)}</strong></div>
    </div>
  </div>
  <div class="card">
    <h3 class="section-title">Change name</h3>
    <div class="form-stack">
      <div><label>Your name</label><input class="input" id="udNameInput" value="${esc(u.name||"")}" placeholder="Your name"></div>
      <div><button class="btn primary" id="udNameSave">Save name</button></div>
    </div>
  </div>
  <div class="card">
    <h3 class="section-title">Change password</h3>
    <div class="form-stack">
      <div><label>Current password</label><input class="input" id="pwCur" type="password" autocomplete="current-password"></div>
      <div><label>New password</label><input class="input" id="pwNew" type="password" autocomplete="new-password"></div>
      <div><label>Confirm new password</label><input class="input" id="pwNew2" type="password" autocomplete="new-password"></div>
    </div>
    <div class="muted" style="margin-top:8px;font-size:12px">Use at least 8 characters. Other devices are logged out after the change.</div>
    <div class="form-actions">
      <button class="btn primary" id="pwSave">Change password</button>
      <button class="btn ghost" id="pwForgot" type="button">Forgot current password?</button>
    </div>
  </div>
  <div class="card">
    <h3 class="section-title">Backup and restore</h3>
    <p class="muted" style="margin:0 0 12px;font-size:13px">Download all your data. You can also upload a backup file to restore it.</p>
    <div class="backup-actions">
      <button class="btn" id="bkJson">Download backup (JSON)</button>
      <button class="btn" id="bkExcel">Download Excel</button>
      <button class="btn" id="bkPdf">Download PDF</button>
      <label class="btn primary" style="cursor:pointer">Upload / restore backup<input type="file" id="bkRestore" accept="application/json,.json" style="display:none"></label>
    </div>
    <div id="bkStatus" class="muted" style="margin-top:10px;font-size:12px"></div>
  </div>
  <div class="card">
    <h3 class="section-title">Demo data</h3>
    <p class="muted" style="margin:0 0 12px;font-size:13px">Load sample records for testing, or remove them.</p>
    <div class="backup-actions">
      <button class="btn" id="demoLoad">Load demo data</button>
      <button class="btn ghost" id="demoClear">Clear demo data</button>
    </div>
  </div>
  <div class="card logout-card">
    <div class="logout-head">
      <div class="logout-ico">${ico("logout")}</div>
      <div>
        <h3 class="section-title" style="margin:0 0 4px">Account</h3>
        <p class="muted" style="margin:0;font-size:13px">Log out from this device. Your data stays safe in your account.</p>
      </div>
    </div>
    <button class="btn danger" id="settingsLogout">${ico("logout")}Logout</button>
  </div>
  </div>`;
  document.getElementById("udNameSave").addEventListener("click", async ()=>{
    const name=document.getElementById("udNameInput").value.trim();
    if(!name){ toast("Enter your name"); return; }
    try{
      await api("/api/profile",{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify({name})});
      if(state.user) state.user.name=name;
      const ud=document.getElementById("udName"); if(ud) ud.textContent=name;
      const sideName=document.querySelector(".user-name"); if(sideName) sideName.textContent=name;
      const av=document.querySelector(".avatar"); if(av) av.textContent=initialsOf(name);
      toast("Name saved");
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
  document.getElementById("pwSave").addEventListener("click", async ()=>{
    const cur=document.getElementById("pwCur").value, nw=document.getElementById("pwNew").value, nw2=document.getElementById("pwNew2").value;
    if(!cur || !nw){ toast("Fill all password fields"); return; }
    if(nw!==nw2){ toast("New passwords do not match"); return; }
    if(nw.length<8){ toast("Use at least 8 characters"); return; }
    try{
      await api("/api/profile/password",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({currentPassword:cur,newPassword:nw})});
      document.getElementById("pwCur").value=""; document.getElementById("pwNew").value=""; document.getElementById("pwNew2").value="";
      toast("Password changed");
    }catch(e){ toast(e.data?.error||"Failed"); }
  });
  document.getElementById("pwForgot").addEventListener("click", ()=>{ renderAuth("recover", state.user?.email || ""); });

  const bkStatus = (msg, bad)=>{ const el=document.getElementById("bkStatus"); if(el){ el.textContent=msg; el.style.color=bad?"var(--danger)":"var(--muted)"; } };
  const downloadBlob=(blob,name)=>{ const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href),1500); };
  document.getElementById("bkJson").addEventListener("click", async ()=>{
    try{
      bkStatus("Preparing backup...");
      const data = await api("/api/export");
      downloadBlob(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}), `apexbooks-backup-${new Date().toISOString().slice(0,10)}.json`);
      bkStatus("Backup downloaded.");
    }catch(e){ bkStatus("Backup download failed.", true); toast("Export failed"); }
  });
  document.getElementById("bkExcel").addEventListener("click", async ()=>{
    try{
      bkStatus("Preparing Excel...");
      const data = await api("/api/export");
      await ensureXLSX();
      const wb = XLSX.utils.book_new();
      const add=(name, rows)=>{ if(Array.isArray(rows) && rows.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), name.slice(0,31)); };
      add("Accounts", data.accounts); add("Transactions", data.transactions); add("Categories", data.categories);
      add("Budgets", data.budgets); add("Reminders", data.reminders); add("Bills", data.bills);
      add("Investments", data.investments); add("InvTrades", data.investment_trades);
      add("MTF", data.mtf_positions); add("MTFRepay", data.mtf_repayments);
      add("DayTrades", data.day_trades); add("Targets", data.targets); add("Allocations", data.allocations);
      if(!wb.SheetNames.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet([{note:"No data"}]), "Data");
      XLSX.writeFile(wb, `apexbooks-data-${new Date().toISOString().slice(0,10)}.xlsx`);
      bkStatus("Excel downloaded.");
    }catch(e){ console.error(e); bkStatus("Excel download failed.", true); toast("Excel export failed"); }
  });
  document.getElementById("bkPdf").addEventListener("click", async ()=>{
    try{
      bkStatus("Preparing PDF...");
      const w = window.open("", "_blank");
      if(!w){ bkStatus("Popup blocked. Allow popups and try again.", true); return; }
      const data = await api("/api/export");
      const rows=(arr, cols)=> (arr||[]).slice(0,200).map(r=>`<tr>${cols.map(c=>`<td>${esc(r[c.key]??"")}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${cols.length}" class="muted">No data</td></tr>`;
      const table=(title, arr, cols)=>`<h2>${esc(title)} (${(arr||[]).length})</h2><table><thead><tr>${cols.map(c=>`<th>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows(arr,cols)}</tbody></table>`;
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>ApexBooks Backup</title>
        <style>body{font-family:Arial,sans-serif;padding:20px;color:#111} h1{margin:0 0 6px} h2{margin:22px 0 8px;font-size:16px} table{width:100%;border-collapse:collapse;font-size:11px;margin-bottom:8px} th,td{border:1px solid #ddd;padding:5px;text-align:left;vertical-align:top} th{background:#f5f7fb} .muted{color:#666}</style>
      </head><body>
        <h1>ApexBooks data backup</h1>
        <div class="muted">Exported on ${esc(new Date().toLocaleString("en-IN"))}</div>
        ${table("Accounts", data.accounts, [{key:"name",label:"Name"},{key:"type",label:"Type"},{key:"openingBalance",label:"Opening"}])}
        ${table("Transactions", data.transactions, [{key:"date",label:"Date"},{key:"type",label:"Type"},{key:"amount",label:"Amount"},{key:"paymentMethod",label:"Method"},{key:"merchant",label:"Merchant"},{key:"description",label:"Description"}])}
        ${table("Investments", data.investments, [{key:"assetType",label:"Type"},{key:"symbol",label:"Symbol"},{key:"name",label:"Name"},{key:"quantity",label:"Qty"},{key:"avgPrice",label:"Avg"},{key:"currentPrice",label:"LTP"}])}
        ${table("Investment trades", data.investment_trades, [{key:"date",label:"Date"},{key:"type",label:"Type"},{key:"quantity",label:"Qty"},{key:"price",label:"Price"},{key:"total",label:"Total"}])}
        <script>window.onload=()=>window.print()<\/script>
      </body></html>`;
      w.document.open(); w.document.write(html); w.document.close();
      bkStatus("PDF print window opened. Save as PDF there.");
    }catch(e){ console.error(e); bkStatus("PDF export failed.", true); toast("PDF export failed"); }
  });
  document.getElementById("bkRestore").addEventListener("change", async (ev)=>{
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    if(!file) return;
    if(!confirm("Restore this backup? This will replace your current data.")) return;
    try{
      bkStatus("Restoring backup...");
      const text = await file.text();
      const data = JSON.parse(text);
      await api("/api/import", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(data)});
      bkStatus("Backup restored. Reloading...");
      toast("Backup restored");
      await bootApp();
      navigate("settings");
    }catch(e){ console.error(e); bkStatus("Restore failed. Check the file.", true); toast(e.data?.error||"Restore failed"); }
  });

  const refreshLookups = async ()=>{
    state.accounts = await api("/api/accounts").then(d=>d.accounts).catch(()=>state.accounts);
    state.categories = await api("/api/categories").then(d=>d.categories).catch(()=>state.categories);
  };
  const demoLoad=document.getElementById("demoLoad");
  if(demoLoad) demoLoad.addEventListener("click", async ()=>{
    try{ await api("/api/demo/load",{method:"POST"}); await refreshLookups(); toast("Demo data loaded"); renderView(state.view); }
    catch(e){ toast(e.data?.error||"Failed"); }
  });
  const demoClear=document.getElementById("demoClear");
  if(demoClear) demoClear.addEventListener("click", async ()=>{
    if(!confirm("Clear demo data?")) return;
    try{ await api("/api/demo/clear",{method:"POST"}); await refreshLookups(); toast("Demo data cleared"); renderView(state.view); }
    catch(e){ toast(e.data?.error||"Failed"); }
  });

  document.getElementById("settingsLogout").addEventListener("click", async ()=>{
    try{ await api("/api/auth/logout",{method:"POST"}); }catch{}
    state.user=null; renderAuth("login");
  });
}

// ---------- Modal ----------
function closeModal(){ document.getElementById("modalBackdrop").classList.remove("open"); }

// ---------- Boot ----------
async function bootApp(){
  try { const d=await api("/api/me"); state.user=d.user; } catch { state.user=null; }
  if(!state.user){ renderAuth("login"); return; }
  state.modules = loadModules(state.user);
  await syncPrefsOnBoot();
  state.accounts = await api("/api/accounts").then(d=>d.accounts).catch(()=>[]);
  state.categories = await api("/api/categories").then(d=>d.categories).catch(()=>[]);
  renderShell();
}
// attachTxActions alias
window.attachTxActions = () => { if(window.attachTxActions2) window.attachTxActions2(); };

setTheme(state.theme);
new MutationObserver(scheduleEnhance).observe(document.body,{childList:true,subtree:true});
bootApp();