/* Multi-Agent Personal CFO — SPA logic.
   All financial numbers come from the backend (deterministic engine). This file
   only fetches, renders, and edits via the FastAPI endpoints. No math here. */

'use strict';

// ---------- tiny helpers ----------
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

function grp(n) {                       // Indian digit grouping
  n = Math.round(Number(n) || 0);
  const neg = n < 0; n = Math.abs(n).toString();
  let last3 = n.slice(-3), rest = n.slice(0, -3);
  if (rest) { last3 = ',' + last3; rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ','); }
  return (neg ? '-' : '') + rest + last3;
}
const inr = (n) => '₹' + grp(n);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Base path so the app works both at "/" (local) and when served under a sub-path
// (e.g. behind a Kaggle cloudflared tunnel). Endpoints are called relative to this.
const BASE = (location.pathname.endsWith('/')
  ? location.pathname.slice(0, -1)
  : location.pathname.replace(/\/[^/]*$/, ''));
const API = {
  async get(u) { const r = await fetch(BASE + u); if (!r.ok) throw await err(r); return r.json(); },
  async send(m, u, b) {
    const r = await fetch(BASE + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
    if (!r.ok) throw await err(r); return r.json();
  },
};
async function err(r) { let d; try { d = await r.json(); } catch { d = {}; } const e = new Error(d.detail ? JSON.stringify(d.detail) : r.statusText); e.status = r.status; e.detail = d.detail; return e; }

let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400); }

function confirmModal(title, msg, okLabel = 'Confirm') {
  return new Promise(res => {
    $('#modalTitle').textContent = title; $('#modalMsg').textContent = msg; $('#modalOk').textContent = okLabel;
    const s = $('#modalScrim'); s.classList.add('open');
    const done = (v) => { s.classList.remove('open'); $('#modalOk').onclick = $('#modalCancel').onclick = s.onclick = null; res(v); };
    $('#modalOk').onclick = () => done(true);
    $('#modalCancel').onclick = () => done(false);
    s.onclick = (e) => { if (e.target === s) done(false); };
  });
}

const ICON = {
  grid: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  flow: '<path d="M3 3v18h18"/><path d="M7 15l4-4 4 3 5-6"/>',
  bill: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 7h6M9 11h6"/>',
  loan: '<path d="M3 21h18M4 10l8-6 8 6M6 10v8M18 10v8M10 10v8M14 10v8"/>',
  invest: '<path d="M3 3v18h18"/><path d="M19 9l-5 5-4-4-4 4"/>',
  score: '<path d="M12 20a8 8 0 1 0-8-8"/><path d="M12 12l4-2"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  user: '<path d="M20 21a8 8 0 1 0-16 0"/><circle cx="12" cy="7" r="4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1A1.6 1.6 0 0 0 6.6 19l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3 13.4H3a2 2 0 1 1 0-4h.1A1.6 1.6 0 0 0 4.6 6.6l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 10 3.6V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
};
const svg = (n, sz = 17) => `<svg class="ic" width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[n] || ''}</svg>`;

// ---------- nav / routing ----------
const NAV = [
  { id: 'overview', label: 'Overview', icon: 'grid', title: 'Overview', sub: 'Your financial position at a glance' },
  { id: 'advisor', label: 'AI Advisor', icon: 'chat', title: 'AI Advisor', sub: 'Ask your multi-agent CFO' },
  { id: 'cashflow', label: 'Cash Flow', icon: 'flow', title: 'Cash Flow', sub: 'Income, spending and disposable income' },
  { id: 'bills', label: 'Bills', icon: 'bill', title: 'Bills', sub: 'Upcoming payments and liabilities' },
  { id: 'loans', label: 'Loans & EMI', icon: 'loan', title: 'Loans & EMI', sub: 'Existing EMI and affordability' },
  { id: 'investments', label: 'Investments', icon: 'invest', title: 'Investments', sub: 'Holdings, liquidity and SIP' },
  { id: 'cibil', label: 'Credit / CIBIL', icon: 'score', title: 'Credit / CIBIL', sub: 'Your credit standing' },
  { id: 'fraud', label: 'Security / Fraud', icon: 'shield', title: 'Security / Fraud', sub: 'Check merchants and payment safety' },
  { sep: true },
  { id: 'profile', label: 'Financial Profile', icon: 'user', title: 'Financial Profile', sub: 'Your core financial details' },
  { id: 'settings', label: 'Settings', icon: 'gear', title: 'Settings', sub: 'Demo data and preferences' },
];

let DASH = null, DATA = null, route = 'overview', SESSION = null;

function buildNav() {
  const nav = $('#nav'); nav.innerHTML = '';
  NAV.forEach(n => {
    if (n.sep) { nav.appendChild(h('<div class="nav-sep"></div>')); return; }
    const b = h(`<button class="nav-item" data-r="${n.id}">${svg(n.icon)}<span class="label">${n.label}</span></button>`);
    b.onclick = () => go(n.id);
    nav.appendChild(b);
  });
}
function go(id) {
  route = id;
  const meta = NAV.find(n => n.id === id);
  $('#secTitle').textContent = meta.title; $('#secSub').textContent = meta.sub;
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.r === id));
  $$('.section').forEach(s => s.classList.remove('active'));
  $('#sec-' + id).classList.add('active');
  RENDER[id] && RENDER[id]();
}

// ---------- status label helper ----------
function statusPill(kind, text) { return `<span class="pill ${kind}">${text}</span>`; }

// ---------- charts (inline SVG) ----------
function hbars(items, max) {
  max = max || Math.max(1, ...items.map(i => i.v));
  return items.map(i => `
    <div class="barrow">
      <div class="lbl">${esc(i.k)}</div>
      <div class="hbar"><span style="width:${Math.max(2, 100 * i.v / max)}%"></span></div>
      <div class="amt">${inr(i.v)}</div>
    </div>`).join('');
}

function cibilGauge(score, min, max) {
  const pct = Math.max(0, Math.min(1, (score - min) / (max - min)));
  const a = Math.PI * (1 - pct);                   // semicircle
  const cx = 90, cy = 90, r = 74;
  const x = cx + r * Math.cos(a), y = cy - r * Math.sin(a);
  const bg = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;
  const fg = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${x} ${y}`;
  return `<svg width="180" height="104" viewBox="0 0 180 104">
    <path d="${bg}" fill="none" stroke="#f0f0f1" stroke-width="12" stroke-linecap="round"/>
    <path d="${fg}" fill="none" stroke="#0a0a0b" stroke-width="12" stroke-linecap="round"/>
  </svg>`;
}

// ---------- section renderers ----------
function metric(k, v, foot) {
  return `<div class="card metric"><div class="k">${k}</div><div class="v">${v}</div>${foot ? `<div class="foot">${foot}</div>` : ''}</div>`;
}

const RENDER = {};

RENDER.overview = () => {
  const d = DASH; if (!d) return skeleton('sec-overview');
  const ef = d.emergency_fund, efHealthy = ef.adequate;
  const cats = Object.entries(d.budget.by_category).map(([k, v]) => ({ k, v }));
  const el = $('#sec-overview');
  el.innerHTML = `
    <div class="grid cols-6">
      ${metric('Monthly Income', inr(d.budget.income))}
      ${metric('Monthly Expenses', inr(d.budget.expenses))}
      ${metric('Disposable', inr(d.budget.disposable), d.budget.disposable >= 0 ? statusPill('pos', 'Positive') : statusPill('neg', 'Negative'))}
      ${metric('Savings', inr(d.profile.savings_balance))}
      ${metric('CIBIL Score', d.cibil.score, statusPill(d.cibil.score >= 750 ? 'pos' : 'warn', d.cibil.band))}
      ${metric('Emergency Fund', ef.months_covered != null ? ef.months_covered.toFixed(1) + ' mo' : '—', statusPill(efHealthy ? 'pos' : 'warn', efHealthy ? 'Healthy' : 'Attention'))}
    </div>

    <div class="section-h">Cash flow</div>
    <div class="grid cols-2">
      <div class="card">
        <div class="card-head"><div class="card-title">Income vs Expenses</div><div class="hint">this month</div></div>
        ${hbars([{ k: 'Income', v: d.budget.income }, { k: 'Expenses', v: d.budget.expenses }], d.budget.income)}
        <div style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line);display:flex;justify-content:space-between">
          <span class="muted">Disposable income</span><b class="mono">${inr(d.budget.disposable)}</b>
        </div>
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title">Spending breakdown</div><div class="hint">${cats.length} categories</div></div>
        ${hbars(cats.slice(0, 6))}
      </div>
    </div>

    <div class="section-h">Position</div>
    <div class="grid cols-2">
      ${emergencyCard(ef)}
      ${cibilCard(d.cibil)}
    </div>

    <div class="section-h">Obligations & assets</div>
    <div class="grid cols-2">
      ${billsCard(d.bills, 4)}
      ${investCard(d.investments)}
    </div>
    <div class="grid cols-1" style="margin-top:16px">${loansCard(d)}</div>`;
};

function emergencyCard(ef) {
  const cov = ef.months_covered ?? 0, pct = Math.min(100, (cov / 3) * 100);
  const cls = ef.adequate ? 'pos' : 'warn';
  return `<div class="card">
    <div class="card-head"><div class="card-title">Emergency Fund</div>${statusPill(cls, ef.adequate ? 'Healthy' : 'Attention')}</div>
    <div style="display:flex;justify-content:space-between;align-items:baseline">
      <div class="metric" style="padding:0"><div class="v sm">${inr(ef.emergency_fund)}</div></div>
      <div class="muted" style="font-size:12px">of ${inr(ef.recommended_minimum)} recommended</div>
    </div>
    <div class="track" style="margin-top:14px"><div class="fill ${cls}" style="width:${pct}%"></div></div>
    <div class="foot muted" style="margin-top:9px;font-size:12px">${ef.months_covered != null ? ef.months_covered.toFixed(1) : '—'} of 3 months of expenses covered</div>
  </div>`;
}
function cibilCard(c) {
  return `<div class="card">
    <div class="card-head"><div class="card-title">Credit / CIBIL</div>${statusPill(c.score >= 750 ? 'pos' : 'warn', c.band)}</div>
    <div class="gauge">${cibilGauge(c.score, c.min, c.max)}<div><div class="score">${c.score}</div><div class="band">${c.band} · ${c.min}–${c.max}</div></div></div>
  </div>`;
}
function billsCard(b, limit) {
  const rows = b.upcoming_bills.slice(0, limit || 99).map(x => `
    <tr class="row"><td>${esc(x.name)}</td><td class="num mono">${inr(x.amount)}</td>
    <td class="num muted">${x.days_until}d</td><td class="num">${x.autopay ? statusPill('pos', 'Auto') : '<span class="muted">Manual</span>'}</td></tr>`).join('');
  return `<div class="card pad-lg">
    <div class="card-head"><div class="card-title">Upcoming Bills</div><div class="hint">${inr(b.total_upcoming)} total</div></div>
    <table class="table"><thead><tr><th>Bill</th><th class="num">Amount</th><th class="num">Due in</th><th class="num">Pay</th></tr></thead><tbody>${rows}</tbody></table>
  </div>`;
}
function investCard(iv) {
  return `<div class="card pad-lg">
    <div class="card-head"><div class="card-title">Investments</div>${statusPill(iv.market_trend === 'down' ? 'warn' : 'pos', 'Market ' + iv.market_trend)}</div>
    <div class="grid cols-3" style="gap:10px;margin-bottom:14px">
      <div><div class="muted" style="font-size:11px">Invested</div><b class="mono">${inr(iv.total_invested)}</b></div>
      <div><div class="muted" style="font-size:11px">Liquid</div><b class="mono">${inr(iv.liquid_value)}</b></div>
      <div><div class="muted" style="font-size:11px">SIP / mo</div><b class="mono">${inr(iv.monthly_sip)}</b></div>
    </div>
    ${hbars(iv.holdings.map(x => ({ k: x.instrument, v: x.value })))}
  </div>`;
}
function loansCard(d) {
  const ratio = d.emi_to_income_pct;
  const safe = ratio != null && ratio <= 40;
  return `<div class="card pad-lg">
    <div class="card-head"><div class="card-title">Loans & EMI</div>${ratio != null ? statusPill(safe ? 'pos' : 'neg', safe ? 'Within limit' : 'Above limit') : ''}</div>
    <div class="grid cols-3" style="gap:14px">
      <div><div class="muted" style="font-size:11px">Existing EMI</div><div class="metric"><div class="v sm">${inr(d.existing_emi)}</div></div></div>
      <div><div class="muted" style="font-size:11px">EMI-to-income</div><div class="metric"><div class="v sm">${ratio != null ? ratio + '%' : '—'}</div></div></div>
      <div><div class="muted" style="font-size:11px">Safe ceiling</div><div class="metric"><div class="v sm">40%</div></div></div>
    </div>
    <div class="track" style="margin-top:16px"><div class="fill ${safe ? 'pos' : 'neg'}" style="width:${Math.min(100, (ratio || 0) / 40 * 100)}%"></div></div>
  </div>`;
}

RENDER.cashflow = () => {
  const d = DASH; const cats = Object.entries(d.budget.by_category).map(([k, v]) => ({ k, v }));
  $('#sec-cashflow').innerHTML = `
    <div class="grid cols-3">
      ${metric('Income', inr(d.budget.income))}${metric('Expenses', inr(d.budget.expenses))}
      ${metric('Disposable', inr(d.budget.disposable), d.budget.disposable >= 0 ? statusPill('pos', 'Positive') : statusPill('neg', 'Negative'))}
    </div>
    <div class="section-h">Where your money goes</div>
    <div class="card pad-lg">${hbars(cats)}</div>`;
};

RENDER.bills = () => { $('#sec-bills').innerHTML = billsCard(DASH.bills); };
RENDER.investments = () => { $('#sec-investments').innerHTML = investCard(DASH.investments); };
RENDER.loans = () => { $('#sec-loans').innerHTML = loansCard(DASH); };
RENDER.cibil = () => {
  const c = DASH.cibil;
  $('#sec-cibil').innerHTML = `<div class="grid cols-2">${cibilCard(c)}
    <div class="card pad-lg"><div class="card-title" style="margin-bottom:14px">Score bands</div>
    ${[['Excellent', '750–900'], ['Good', '700–749'], ['Fair', '650–699'], ['Poor', '300–649']].map(([b, r]) =>
      `<div class="jrow"><span class="k">${b}</span><span class="v ${c.band === b ? '' : 'muted'}">${r}${c.band === b ? ' ' + svg('check', 14) : ''}</span></div>`).join('')}
    </div></div>`;
};

RENDER.fraud = () => {
  $('#sec-fraud').innerHTML = `
    <div class="card pad-lg" style="max-width:640px">
      <div class="card-title" style="margin-bottom:6px">Check a merchant or payment link</div>
      <p class="muted" style="margin:0 0 14px;font-size:13px">The Fraud agent + Judge assess the target deterministically, then Gemma explains the verdict.</p>
      <div style="display:flex;gap:10px">
        <input id="fraudInput" placeholder="e.g. apple-sale-90off.xyz" style="flex:1;border:1px solid var(--line-2);border-radius:9px;padding:10px 12px;font-size:13px;font-family:inherit">
        <button class="btn primary" id="fraudCheck">Check</button>
      </div>
      <div id="fraudResult" style="margin-top:16px"></div>
    </div>`;
  $('#fraudCheck').onclick = async () => {
    const v = $('#fraudInput').value.trim(); if (!v) return;
    const box = $('#fraudResult'); box.innerHTML = `<div class="typing"><i></i><i></i><i></i></div>`;
    try {
      const a = await API.send('POST', '/advise', { query: `Is it safe to pay on ${v}?` });
      const jv = a.judge_verdict || {};
      box.innerHTML = judgePanel(jv, a.confidence) + `<div class="card" style="margin-top:12px">${esc(a.answer).replace(/\n/g, '<br>')}</div>`;
    } catch (e) { box.innerHTML = `<div class="pill neg">Error: ${esc(e.message)}</div>`; }
  };
  $('#fraudInput').addEventListener('keydown', e => { if (e.key === 'Enter') $('#fraudCheck').click(); });
};

RENDER.profile = () => {
  const p = DASH.profile;
  $('#sec-profile').innerHTML = `<div class="card pad-lg" style="max-width:560px">
    <div class="card-head"><div class="card-title">Core financial details</div><button class="btn sm" onclick="openDrawer('profile')">Edit</button></div>
    ${[['Name', p.name], ['Monthly income', inr(p.monthly_income)], ['Savings balance', inr(p.savings_balance)],
      ['Emergency fund', inr(p.emergency_fund)], ['CIBIL score', p.credit_score], ['Currency', p.currency]]
      .map(([k, v]) => `<div class="jrow"><span class="k">${k}</span><span class="v mono">${esc(v)}</span></div>`).join('')}
  </div>`;
};

RENDER.settings = () => {
  $('#sec-settings').innerHTML = `<div class="card pad-lg" style="max-width:560px">
    <div class="card-title" style="margin-bottom:6px">Demo data</div>
    <p class="muted" style="margin:0 0 16px;font-size:13px">Reset all financial data back to the original demo values. This cannot be undone.</p>
    <button class="btn danger" id="resetBtn">${svg('trash', 15)} Reset demo data</button>
  </div>`;
  $('#resetBtn').onclick = async () => {
    if (!await confirmModal('Reset demo data?', 'All edits to profile, transactions, bills and investments will be discarded and restored to defaults.', 'Reset')) return;
    await API.send('POST', '/financial-data/reset'); await refreshAll(); toast('Demo data reset');
  };
};

function skeleton(id) {
  $('#' + id).innerHTML = `<div class="grid cols-6">${Array(6).fill('<div class="card"><div class="skel line" style="width:50%"></div><div class="skel big" style="margin-top:12px"></div></div>').join('')}</div>`;
}

// ---------- AI Advisor ----------
const PROMPTS = [
  'Can I afford a ₹90,000 iPhone?', 'Should I take this loan?', 'What bills are coming up?',
  'How healthy are my finances?', 'Is this merchant safe?', 'How can I improve my monthly cash flow?',
];
let chat = [];

RENDER.advisor = () => {
  $('#sec-advisor').innerHTML = `
    <div class="advisor">
      <div class="card chatcard">
        <div class="chat-head"><div class="card-title">Conversation</div><button class="btn ghost sm" id="newChat">New conversation</button></div>
        <div class="messages" id="messages"></div>
        <div class="composer">
          <textarea id="composer" rows="1" placeholder="Ask a financial question…"></textarea>
          <button class="send" id="sendBtn" aria-label="Send"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></svg></button>
        </div>
      </div>
      <div class="card tracepanel">
        <div class="tp-head"><span>Agent activity</span><span class="muted" id="tpMeta"></span></div>
        <div class="tp-body" id="tpBody"><div class="tp-empty">Agent execution will appear here when you ask a question.</div></div>
      </div>
    </div>`;
  renderMessages(); renderTrace(lastTrace);
  const ta = $('#composer');
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(140, ta.scrollHeight) + 'px'; });
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendQuery(); } });
  $('#sendBtn').onclick = sendQuery;
  $('#newChat').onclick = async () => {
    try { if (SESSION) await API.send('POST', `/conversation/${SESSION}/clear`); } catch {}
    try { SESSION = (await API.send('POST', '/conversation/new')).session_id; } catch {}
    chat = []; lastTrace = null; stopStages(); renderMessages(); renderTrace(null); toast('New conversation');
  };
};

function renderMessages() {
  const m = $('#messages'); if (!m) return;
  if (!chat.length) {
    m.innerHTML = `<div class="empty"><h3>Your multi-agent CFO</h3><p>Ask anything about your finances. Specialist agents will analyse and a Judge will validate the recommendation.</p>
      <div class="chips">${PROMPTS.map(p => `<button class="chip">${esc(p)}</button>`).join('')}</div></div>`;
    $$('.chip', m).forEach(c => c.onclick = () => { $('#composer').value = c.textContent; sendQuery(); });
    return;
  }
  m.innerHTML = chat.map(msg => `
    <div class="msg ${msg.role}">
      <div class="who">${msg.role === 'user' ? 'You' : 'AI'}</div>
      <div class="bubble">${msg.typing ? '<span class="typing"><i></i><i></i><i></i></span>' : esc(msg.text).replace(/\n/g, '<br>')}</div>
    </div>`).join('');
  m.scrollTop = m.scrollHeight;
}

let lastTrace = null, busy = false;
const STAGES = ['Understanding request', 'Checking affordability', 'Reviewing budget',
  'Validating recommendation', 'Preparing answer'];
let stageTimer = null;
function startStages() {
  const body = $('#tpBody'); if (!body) return;
  let i = 0;
  const paint = () => {
    body.innerHTML = `<div style="padding:6px 0">${STAGES.map((s, k) => `
      <div class="agent-item" style="animation:none;${k > i ? 'opacity:.4' : ''}">
        <div class="st ${k < i ? 'done' : 'run'}">${k < i ? svg('check', 12) : '<span class="typing" style="padding:0"><i></i></span>'}</div>
        <div class="nm" style="font-weight:${k === i ? 600 : 500}">${s}</div></div>`).join('')}</div>`;
  };
  paint();
  stageTimer = setInterval(() => { i = Math.min(i + 1, STAGES.length - 1); paint(); }, 750);
}
function stopStages() { if (stageTimer) { clearInterval(stageTimer); stageTimer = null; } }

async function sendQuery() {
  if (busy) return;
  const ta = $('#composer'); const q = ta.value.trim(); if (!q) return;
  ta.value = ''; ta.style.height = 'auto'; busy = true; $('#sendBtn').disabled = true;
  chat.push({ role: 'user', text: q }); chat.push({ role: 'ai', typing: true }); renderMessages();
  startStages();
  try {
    const a = await API.send('POST', '/advise', { query: q, session_id: SESSION });
    if (a.session_id) SESSION = a.session_id;
    if (a.timings) console.debug('[cfo] intent=%s gemma_calls=%s timings=%o', a.intent, a.gemma_calls, a.timings);
    chat.pop(); chat.push({ role: 'ai', text: a.answer }); renderMessages();
    lastTrace = a; stopStages(); renderTrace(a);
  } catch (e) {
    chat.pop(); chat.push({ role: 'ai', text: '⚠️ Something went wrong: ' + e.message }); renderMessages();
    stopStages(); $('#tpBody').innerHTML = `<div class="tp-empty" style="color:var(--neg)">Request failed.</div>`;
  } finally { busy = false; $('#sendBtn').disabled = false; }
}

function judgePanel(jv, conf) {
  const riskCls = jv.risk_level === 'high' ? 'neg' : jv.risk_level === 'caution' ? 'warn' : 'pos';
  const yn = (b) => b ? `<span class="tick">${svg('check', 14)} Yes</span>` : `<span class="cross">${svg('x', 14)} No</span>`;
  const c = Math.round((conf ?? 0) * 100);
  return `<div class="judge">
    <h4>Judge · Reflection</h4>
    <div class="jrow"><span class="k">Response valid</span><span class="v">${yn(jv.response_ok)}</span></div>
    <div class="jrow"><span class="k">Transaction safe</span><span class="v">${yn(jv.transaction_safe)}</span></div>
    <div class="jrow"><span class="k">Risk level</span><span class="v">${statusPill(riskCls, (jv.risk_level || 'n/a').toUpperCase())}</span></div>
    <div class="conf-wrap"><div class="jrow" style="padding-bottom:4px"><span class="k">Confidence</span><span class="v mono">${c}%</span></div>
      <div class="track"><div class="fill" style="width:${c}%"></div></div></div>
    ${(jv.advisories && jv.advisories.length) ? `<div class="advisories">${jv.advisories.map(a => `<div class="a">${svg('shield', 13)}<span>${esc(a)}</span></div>`).join('')}</div>` : ''}
  </div>`;
}

function renderTrace(a) {
  const body = $('#tpBody'); if (!body) return;
  if (!a) { body.innerHTML = `<div class="tp-empty">Agent execution will appear here when you ask a question.</div>`; return; }
  $('#tpMeta').textContent = a.iterations > 1 ? a.iterations + ' passes' : '1 pass';
  // group by iteration
  const iters = {};
  a.trace.forEach(s => { const it = s.iteration || 1; (iters[it] = iters[it] || []).push(s); });
  let html = `<div class="pipe-node"><span class="cap">Understanding request</span></div><div class="pipe-line"></div>`;
  const its = Object.keys(iters).map(Number).sort();
  its.forEach((it, idx) => {
    if (its.length > 1) html += `<div class="iter-tag">Iteration ${it}</div>`;
    const steps = iters[it];
    steps.filter(s => s.step === 'agent').forEach((s, i) => {
      html += `<div class="agent-item" style="animation-delay:${i * 60}ms">
        <div class="st done">${svg('check', 12)}</div>
        <div><div class="nm">${esc(s.agent)} Agent</div><div class="sm">${esc(s.summary || '')}</div></div></div>`;
    });
    const j = steps.find(s => s.step === 'judge');
    if (j) {
      if (!j.response_ok || (j.advisories && j.advisories.length && it < its.length)) {
        // a revision followed
      }
      if (it < its.length) html += `<div class="revision">${svg('flow', 14)} Revision requested — refining recommendation</div>`;
    }
  });
  // final judge verdict from the response
  html += `<div class="pipe-line"></div><div class="pipe-node"><span class="cap">Judge</span></div>`;
  html += judgePanel(a.judge_verdict || {}, a.confidence);
  html += `<div class="pipe-line"></div><div class="pipe-node"><span class="cap">Recommendation ready</span></div>`;
  body.innerHTML = html;
}

// ---------- Edit drawer ----------
let drawerTab = 'profile';
const DTABS = [['profile', 'Profile'], ['transactions', 'Transactions'], ['bills', 'Bills'], ['investments', 'Investments']];

window.openDrawer = function (tab) {
  drawerTab = tab || 'profile';
  $('#scrim').classList.add('open'); $('#drawer').classList.add('open'); $('#drawer').setAttribute('aria-hidden', 'false');
  $('#drawerTabs').innerHTML = DTABS.map(([id, l]) => `<button class="dtab ${id === drawerTab ? 'active' : ''}" data-t="${id}">${l}</button>`).join('');
  $$('#drawerTabs .dtab').forEach(b => b.onclick = () => { drawerTab = b.dataset.t; renderDrawer(); });
  renderDrawer();
};
function closeDrawer() { $('#scrim').classList.remove('open'); $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); }

function fieldHTML(id, label, val, type = 'number', opts) {
  if (opts) return `<div class="field" data-f="${id}"><label>${label}</label><select id="f_${id}">${opts.map(o => `<option ${o === val ? 'selected' : ''}>${o}</option>`).join('')}</select><div class="msg"></div></div>`;
  const t = type === 'checkbox' ? '' : `<input id="f_${id}" type="${type}" value="${esc(val ?? '')}">`;
  if (type === 'checkbox') return `<label class="checkline"><input id="f_${id}" type="checkbox" ${val ? 'checked' : ''}> ${label}</label>`;
  return `<div class="field" data-f="${id}"><label>${label}</label>${t}<div class="msg"></div></div>`;
}
const fval = (id) => { const e = $('#f_' + id); return e.type === 'checkbox' ? e.checked : (e.type === 'number' ? (e.value === '' ? null : Number(e.value)) : e.value); };
function ferr(id, msg) { const f = $(`[data-f="${id}"]`); if (!f) return; f.classList.toggle('err', !!msg); if (msg) $('.msg', f).textContent = msg; }
function clearErrs() { $$('#drawerBody .field').forEach(f => f.classList.remove('err')); }

function renderDrawer() {
  $$('#drawerTabs .dtab').forEach(b => b.classList.toggle('active', b.dataset.t === drawerTab));
  const body = $('#drawerBody'), foot = $('#drawerFoot'); foot.innerHTML = '';
  if (drawerTab === 'profile') {
    const p = DATA.profile;
    body.innerHTML =
      fieldHTML('name', 'Name', p.name, 'text') +
      `<div class="field-row">${fieldHTML('monthly_income', 'Monthly income (₹)', p.monthly_income)}${fieldHTML('savings_balance', 'Savings balance (₹)', p.savings_balance)}</div>` +
      `<div class="field-row">${fieldHTML('emergency_fund', 'Emergency fund (₹)', p.emergency_fund)}${fieldHTML('credit_score', 'CIBIL score (300–900)', p.credit_score)}</div>` +
      fieldHTML('currency', 'Currency', p.currency, 'text');
    foot.innerHTML = `<button class="btn" onclick="closeDrawer()">Cancel</button><button class="btn primary" id="saveProfile">Save changes</button>`;
    $('#saveProfile').onclick = saveProfile;
  } else {
    body.innerHTML = editList(drawerTab);
    foot.innerHTML = `<button class="btn" onclick="closeDrawer()">Close</button>`;
    wireEditList(drawerTab);
  }
}
window.closeDrawer = closeDrawer;

async function saveProfile() {
  clearErrs();
  const patch = { name: fval('name'), monthly_income: fval('monthly_income'), savings_balance: fval('savings_balance'),
    emergency_fund: fval('emergency_fund'), credit_score: fval('credit_score'), currency: fval('currency') };
  // client validation
  let ok = true;
  [['monthly_income', 'Cannot be negative'], ['savings_balance', 'Cannot be negative'], ['emergency_fund', 'Cannot be negative']]
    .forEach(([k, m]) => { if (patch[k] != null && patch[k] < 0) { ferr(k, m); ok = false; } });
  if (patch.credit_score != null && (patch.credit_score < 300 || patch.credit_score > 900)) { ferr('credit_score', 'Must be 300–900'); ok = false; }
  if (!ok) return;
  try { await API.send('PATCH', '/financial-data/profile', patch); await refreshAll(); toast('Profile updated'); closeDrawer(); }
  catch (e) { mapServerErrors(e); }
}

const COLS = {
  transactions: [['date', 'Date', 'date'], ['merchant', 'Merchant', 'text'], ['category', 'Category', 'text'], ['amount', 'Amount', 'number']],
  bills: [['name', 'Name', 'text'], ['due_date', 'Due date', 'date'], ['amount', 'Amount', 'number'], ['autopay', 'Autopay', 'checkbox']],
  investments: [['instrument', 'Instrument', 'text'], ['value', 'Value', 'number'], ['monthly_contribution', 'SIP / mo', 'number'], ['liquid', 'Liquid', 'checkbox']],
};
function editList(kind) {
  const items = DATA[kind]; const cols = COLS[kind];
  const addFields = cols.map(([k, l, t]) => fieldHTML('new_' + k, l, t === 'checkbox' ? true : '', t)).join('');
  const rows = items.map(it => `
    <div class="eitem" data-id="${it.id}">
      ${cols.map(([k, l, t]) => fieldHTML(`${it.id}_${k}`, l, it[k], t)).join('')}
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:4px">
        <button class="btn sm" data-save="${it.id}">Save</button>
        <button class="iconbtn danger" data-del="${it.id}" title="Delete">${svg('trash', 14)}</button>
      </div>
    </div>`).join('');
  return `<div class="editlist">
    <div class="eitem" style="border-style:dashed">
      <div class="nm" style="margin-bottom:10px">Add new</div>${addFields}
      <div style="display:flex;justify-content:flex-end"><button class="btn primary sm" data-add="${kind}">${svg('plus', 14)} Add</button></div>
    </div>${rows}</div>`;
}
function wireEditList(kind) {
  const cols = COLS[kind];
  $('[data-add="' + kind + '"]').onclick = async () => {
    const body = {}; let ok = true; clearErrs();
    cols.forEach(([k, l, t]) => { const v = fval('new_' + k); body[k] = v;
      if (t === 'number' && (v == null || v <= 0)) { ferr('new_' + k, 'Enter a value > 0'); ok = false; }
      if ((t === 'text' || t === 'date') && !v) { ferr('new_' + k, 'Required'); ok = false; } });
    if (!ok) return;
    try { await API.send('POST', '/financial-data/' + kind, body); DATA = await API.get('/financial-data'); renderDrawer(); await refreshAll(); toast('Added'); }
    catch (e) { mapServerErrors(e, 'new_'); }
  };
  $$('[data-save]').forEach(b => b.onclick = async () => {
    const id = b.dataset.save; const patch = {}; clearErrs();
    cols.forEach(([k]) => patch[k] = fval(`${id}_${k}`));
    try { await API.send('PATCH', `/financial-data/${kind}/${id}`, patch); DATA = await API.get('/financial-data'); await refreshAll(); toast('Saved'); }
    catch (e) { mapServerErrors(e, id + '_'); }
  });
  $$('[data-del]').forEach(b => b.onclick = async () => {
    const id = b.dataset.del;
    if (!await confirmModal('Delete item?', 'This will be removed and all calculations will update.', 'Delete')) return;
    await API.send('DELETE', `/financial-data/${kind}/${id}`); DATA = await API.get('/financial-data'); renderDrawer(); await refreshAll(); toast('Deleted');
  });
}
function mapServerErrors(e, prefix = '') {
  clearErrs();
  if (Array.isArray(e.detail)) {
    e.detail.forEach(d => { const f = d.loc && d.loc[d.loc.length - 1]; if (f) ferr(prefix + f, d.msg); });
    toast('Please fix the highlighted fields');
  } else { toast('Error: ' + e.message); }
}

// ---------- boot ----------
async function refreshAll() {
  [DASH, DATA] = await Promise.all([API.get('/dashboard'), API.get('/financial-data')]);
  RENDER[route] && RENDER[route]();
}
async function health() {
  try { const s = await API.get('/health'); const dot = $('#status');
    dot.className = 'status-dot ok'; $('#statusText').textContent = (s.load_mode ? 'Gemma 4 · ' + s.load_mode : s.backend_kind) + ' · online';
  } catch { $('#status').className = 'status-dot err'; $('#statusText').textContent = 'Offline'; }
}
async function boot() {
  buildNav();
  $('#toggleSidebar').onclick = () => $('#app').classList.toggle('collapsed');
  $('#editBtn').onclick = () => openDrawer('profile');
  $('#drawerClose').onclick = closeDrawer;
  $('#scrim').onclick = closeDrawer;
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeDrawer(); });
  go('overview');
  await health();
  try { SESSION = (await API.send('POST', '/conversation/new')).session_id; } catch {}
  try { await refreshAll(); }
  catch (e) { toast('Could not load data: ' + e.message); }
  if (DASH) $('#avatar').textContent = (DASH.profile.name || 'A')[0].toUpperCase();
}
boot();
