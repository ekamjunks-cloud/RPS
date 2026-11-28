// The admin dashboard: overview and analytics, new players, players (with their locker and progress), flags,
// economy, live matches, the team and the admin log.
// The server only sends this data to admins and moderators (see `admins` in spacetimedb/src/config.ts and the
// Team section), so the page is empty for everyone else even though it is public.
import { DbConnection, tables } from './module_bindings';
import { ITEMS, ITEM } from '../spacetimedb/src/catalog';
import { nameOf, KIND_LABEL, avatarHtml, titleHtml, itemArt } from './catalog';
import { TIERS, tierOf, tierBadge, ACHIEVEMENTS, achievementOf, achIcon } from './ranks';
import { useGameArt } from './adminArt';

const HOST = import.meta.env.VITE_SPACETIMEDB_HOST ?? 'https://maincloud.spacetimedb.com';
const DB_NAME = import.meta.env.VITE_SPACETIMEDB_DB_NAME ?? 'rps-10-b7hi9';
const TOKEN_KEY = `rps10_token:${HOST}/${DB_NAME}`;
const $ = (id: string) => document.getElementById(id) as any;
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, c => (({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }) as any)[c]);
const fmt = (n: number | bigint) => Number(n).toLocaleString('en');
const DAY = 86_400_000;
const dayLabel = (d: number) => new Date(d * DAY).toLocaleDateString('en', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const ms = (t: any) => (typeof t === 'bigint' ? Number(t / 1000n) : t.toDate().getTime());
function ago(t: number) {
  const m = Math.floor((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}
const until = (micros: bigint) => {
  const left = Number(micros / 1000n) - Date.now();
  if (left <= 0) return '';
  const h = Math.ceil(left / 3600000);
  return h < 48 ? `${h}h left` : `${Math.round(h / 24)}d left`;
};
const MODE: Record<string, string> = { ranked: 'Ranked', casual: 'Unranked', room: 'Friend', bot: 'Online vs bot', practice: 'Practice', daily: 'Daily' };
let conn: DbConnection;
let me: any = null;
let section = 'overview';

// ---------- small helpers ----------
let toastT: any = 0;
function toast(m: string, bad = false) {
  const t = $('toast'); t.textContent = m; t.className = 'toast on' + (bad ? ' bad' : '');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2600);
}
async function call(name: string, args: any, done?: string) {
  $('actErr').textContent = '';
  try { await (conn.reducers as any)[name](args); if (done) toast(done); if (name !== 'adminRefresh' && name !== 'adminFind') refresh(); return true; }
  catch (e: any) { const m = String((e && e.message) || e).replace(/^.*?Error:\s*/, ''); toast(m, true); if (section === 'players') $('actErr').textContent = m; return false; }
}
const rows = (t: any) => Array.from(t.iter()) as any[];
const isAdminMe = () => !!me && me.isAdmin;

// ---------- charts (plain SVG, no library) ----------
type Series = { color: string; values: number[] };
function barChart(labels: string[], series: Series[], opts: { stacked?: boolean; height?: number; every?: number } = {}) {
  const W = 640, H = opts.height ?? 200, pad = { l: 34, r: 8, t: 10, b: 22 };
  const n = labels.length;
  if (!n) return '<div class="empty">No data yet</div>';
  const totals = labels.map((_, i) => (opts.stacked ? series.reduce((s, x) => s + (x.values[i] || 0), 0) : Math.max(...series.map(x => x.values[i] || 0))));
  const max = Math.max(1, ...totals);
  const cw = (W - pad.l - pad.r) / n, bw = opts.stacked ? cw * 0.7 : (cw * 0.8) / series.length;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  let out = '';
  for (let g = 0; g <= 4; g++) {
    const v = (max / 4) * g, yy = y(v);
    out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}" stroke="rgba(255,255,255,.07)"/><text x="${pad.l - 6}" y="${yy + 4}" fill="#6f68a3" font-size="10" text-anchor="end">${v >= 1000 ? Math.round(v / 100) / 10 + 'k' : Math.round(v)}</text>`;
  }
  labels.forEach((lb, i) => {
    const x0 = pad.l + cw * i + (cw - (opts.stacked ? bw : bw * series.length)) / 2;
    let acc = 0;
    series.forEach((s, k) => {
      const v = s.values[i] || 0;
      if (opts.stacked) { const top = y(acc + v), h = y(acc) - top; if (h > 0) out += `<rect data-i="${i}" x="${x0}" y="${top}" width="${bw}" height="${h}" fill="${s.color}" rx="2"><title>${esc(lb)}: ${v}</title></rect>`; acc += v; }
      else { const top = y(v); out += `<rect data-i="${i}" x="${x0 + bw * k}" y="${top}" width="${Math.max(1, bw - 1)}" height="${Math.max(0, H - pad.b - top)}" fill="${s.color}" rx="2"><title>${esc(lb)}: ${v}</title></rect>`; }
    });
    if (i % (opts.every ?? Math.ceil(n / 8)) === 0) out += `<text x="${pad.l + cw * i + cw / 2}" y="${H - 6}" fill="#6f68a3" font-size="10" text-anchor="middle">${esc(lb)}</text>`;
  });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">${out}</svg>`;
}
function lineChart(labels: string[], series: Series[], height = 200, every?: number) {
  const W = 640, H = height, pad = { l: 34, r: 8, t: 10, b: 22 };
  const n = labels.length;
  if (!n) return '<div class="empty">No data yet</div>';
  const max = Math.max(1, ...series.flatMap(s => s.values));
  const x = (i: number) => pad.l + ((W - pad.l - pad.r) * i) / Math.max(1, n - 1);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  let out = '';
  for (let g = 0; g <= 4; g++) { const v = (max / 4) * g; out += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.07)"/><text x="${pad.l - 6}" y="${y(v) + 4}" fill="#6f68a3" font-size="10" text-anchor="end">${Math.round(v)}</text>`; }
  for (const s of series) {
    const pts = s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
    out += `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round"/>`;
    out += `<polygon points="${x(0)},${H - pad.b} ${pts} ${x(n - 1)},${H - pad.b}" fill="${s.color}" opacity=".12"/>`;
  }
  labels.forEach((lb, i) => { if (i % (every ?? Math.ceil(n / 8)) === 0) out += `<text x="${x(i)}" y="${H - 6}" fill="#6f68a3" font-size="10" text-anchor="middle">${esc(lb)}</text>`; });
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">${out}</svg>`;
}

// ---------- sortable tables ----------
type Col = { k: string; label: string; html: (r: any) => string; sort?: (r: any) => any };
const sortState: Record<string, { k: string; dir: number }> = {};
function table(id: string, cols: Col[], data: any[], opts: { rowAttr?: (r: any) => string; empty?: string } = {}) {
  const st = sortState[id];
  const col = st && cols.find(c => c.k === st.k);
  if (col && col.sort) data = data.slice().sort((a, b) => { const x = col.sort!(a), y = col.sort!(b); return (x < y ? -1 : x > y ? 1 : 0) * st!.dir; });
  $(id).innerHTML = `<tr>${cols.map(c => `<th data-k="${c.k}" class="${c.sort ? '' : 'nosort'}">${esc(c.label)}${st && st.k === c.k ? (st.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr>`
    + (data.length ? data.map(r => `<tr ${opts.rowAttr ? opts.rowAttr(r) : ''}>${cols.map(c => `<td>${c.html(r)}</td>`).join('')}</tr>`).join('')
      : `<tr><td colspan="${cols.length}" class="empty">${opts.empty ?? 'Nothing here yet'}</td></tr>`);
}
document.addEventListener('click', (e: Event) => {
  const th = (e.target as HTMLElement).closest('th[data-k]:not(.nosort)') as HTMLElement | null;
  if (!th) return;
  const id = th.closest('table')!.id, k = th.dataset.k!;
  const st = sortState[id];
  sortState[id] = { k, dir: st && st.k === k ? -st.dir : -1 };
  draw();
});

// ---------- refresh: the server works out the big lists when asked (at most every 5 seconds) ----------
let refreshT: any = 0, lastRefresh = 0;
function refresh(now = false) {
  clearTimeout(refreshT);
  const go = () => { if (!me || !me.isMod) return; lastRefresh = Date.now(); Promise.resolve((conn.reducers as any).adminRefresh({})).catch(() => {}); };
  const wait = now ? 0 : Math.max(800, 5200 - (Date.now() - lastRefresh)); // right after an action, or as soon as allowed
  refreshT = setTimeout(go, wait);
}
setInterval(() => { if (!document.hidden) refresh(true); }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });

// ---------- connect ----------
async function start() {
  useGameArt();
  let token: string | undefined, provider: (() => Promise<string>) | undefined;
  try {
    const auth = await import('./auth');
    if (auth.configured && await auth.restore()) { token = await auth.token(); provider = () => auth.token(); }
    $('signIn').onclick = async () => { try { await auth.signIn(); location.reload(); } catch (e: any) { $('gateMsg').textContent = `Sign-in failed (${String(e && e.code || e)})`; } };
    $('signIn').hidden = !auth.configured || !!token;
  } catch { $('signIn').hidden = true; }
  if (!token) token = localStorage.getItem(TOKEN_KEY) || undefined;
  let b = DbConnection.builder().withUri(HOST).withDatabaseName(DB_NAME).withToken(token).withAutomaticReconnect();
  if (provider) b = b.withTokenProvider(provider);
  const T = [tables.myPlayer, tables.serverInfo, tables.adminBugs, tables.adminDays, tables.adminHours, tables.adminRetention,
    tables.adminSummary, tables.adminPlayers, tables.adminProfile, tables.adminSales, tables.adminDeals, tables.adminLive, tables.adminLogView, tables.adminStaff,
    tables.adminCases, tables.adminNotes, tables.adminNewPlayers, tables.adminTiers, tables.dailyStats];
  conn = b.onConnect(c => { c.subscriptionBuilder().onApplied(() => { draw(); refresh(true); }).subscribe(T); })
    .onConnectError(() => { $('gateMsg').textContent = "Can't reach the game server."; }).build();
  for (const t of [conn.db.myPlayer, conn.db.serverInfo, conn.db.adminBugs, conn.db.adminDays, conn.db.adminHours, conn.db.adminRetention,
    conn.db.adminSummary, conn.db.adminPlayers, conn.db.adminProfile, conn.db.adminSales, conn.db.adminDeals, conn.db.adminLive, conn.db.adminLogView, conn.db.adminStaff,
    conn.db.adminCases, conn.db.adminNotes, conn.db.adminNewPlayers, conn.db.adminTiers, conn.db.dailyStats] as any[]) {
    t.onInsert(draw); t.onDelete(draw); if (t.onUpdate) t.onUpdate(draw);
  }
}

let queued = false;
function draw() {
  if (queued) return;
  queued = true;
  queueMicrotask(() => { queued = false; render(); });
}
const NAMES: Record<string, string> = { overview: 'Overview', newp: 'New players', players: 'Players', flags: 'Flags', economy: 'Economy', live: 'Live', team: 'Team', log: 'Admin log' };
function show(sec: string) {
  section = sec;
  document.querySelectorAll('section').forEach(s => s.classList.toggle('on', s.id === sec));
  document.querySelectorAll('.nav').forEach(n => n.classList.toggle('on', (n as HTMLElement).dataset.sec === sec));
  $('title').textContent = NAMES[sec];
  render();
}
document.querySelectorAll('.nav').forEach(n => n.addEventListener('click', () => show((n as HTMLElement).dataset.sec!)));

function render() {
  me = rows(conn.db.myPlayer)[0];
  if (!me) return;
  if (!me.isMod) {
    $('gate').hidden = false; $('app').hidden = true;
    $('gateMsg').textContent = `Signed in as ${me.name}. This account isn't on the team. Sign in with an admin account.`;
    return;
  }
  $('gate').hidden = true; $('app').hidden = false;
  $('who').innerHTML = `Signed in as <b>${esc(me.name)}</b><span class="role${me.isAdmin ? '' : ' mod'}">${me.isAdmin ? 'Admin' : 'Moderator'}</span>`;
  // moderators don't see the admin-only controls
  document.querySelectorAll('.adm').forEach(el => ((el as HTMLElement).hidden = !isAdminMe()));
  document.querySelectorAll('#aBanHours [data-admin]').forEach(o => ((o as HTMLOptionElement).hidden = !isAdminMe()));
  $('nReports').textContent = String(new Set(rows(conn.db.adminCases).filter(c => c.status === 'open').map(c => c.target)).size || '');
  $('nNew').textContent = String(rows(conn.db.adminNewPlayers).filter(p => Math.floor(ms(p.createdAt) / DAY) === today()).length || '');
  $('nLive').textContent = String(rows(conn.db.adminLive).length || '');
  if (section === 'overview') renderOverview();
  else if (section === 'newp') renderNewPlayers();
  else if (section === 'players') renderPlayers();
  else if (section === 'flags') renderFlags();
  else if (section === 'economy') renderEconomy();
  else if (section === 'live') renderLive();
  else if (section === 'team') renderTeam();
  else renderLog();
}

// ---------- shared bits for v3 ----------
const formVals: Record<string, any> = {};
const fv = (k: string, def: any = '') => esc(formVals[k] ?? def);
const onInput = (e: Event) => {
  const el = e.target as HTMLInputElement;
  if (el && el.dataset && el.dataset.v) formVals[el.dataset.v] = el.type === 'checkbox' ? el.checked : el.value;
};
document.addEventListener('input', onInput);
document.addEventListener('change', onInput);
const isField = (el: Element | null) => !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
/** Sets an element's HTML only when it changed, and not while someone is typing inside it. */
function setHtml(el: HTMLElement, html: string) {
  if ((el as any)._h === html) return;
  if (el.contains(document.activeElement) && isField(document.activeElement)) return; // the next update draws it
  el.innerHTML = html;
  (el as any)._h = html;
}
const dayOfMs = (t: number) => Math.floor(t / DAY);
const dateStr = (t: number) => new Date(t).toLocaleDateString('en', { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
const dateTime = (t: number) => new Date(t).toLocaleString('en', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const signInLabel = (p: any) => (p.isGuest ? 'Guest' : p.signIn === 'email' ? 'Email account' : p.signIn === 'google' ? 'Google account' : 'Account');

// CSV: every table can be saved, so records can be kept outside the game.
function downloadCsv(name: string, data: any[][]) {
  const cell = (v: any) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const blob = new Blob(['\ufeff' + data.map(r => r.map(cell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `rps10-${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function tableCsv(id: string) {
  const t = $(id) as HTMLTableElement;
  const data = Array.from(t.rows).map(r => Array.from(r.cells).map(c => {
    const x = c.cloneNode(true) as HTMLElement;
    x.querySelectorAll('button,.noCsv').forEach(n => n.remove());
    const v = (x.textContent || '').replace(/[▲▼]/g, '').trim();
    return v === '✓' ? 'yes' : v === '–' ? 'no' : v;
  }));
  downloadCsv(id.replace(/^t/, '').toLowerCase(), data);
}
document.addEventListener('click', (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-csv]') as HTMLElement | null;
  if (b) tableCsv(b.dataset.csv!);
});

// ---------- overview ----------
const days = () => rows(conn.db.adminDays).sort((a, b) => a.day - b.day);
const today = () => { const s = rows(conn.db.serverInfo)[0]; return s ? s.day : Math.floor(Date.now() / DAY); };
const EMPTY_DAY = { matches: 0, newPlayers: 0, active: 0, ranked: 0, casual: 0, room: 0, bot: 0, practice: 0, daily: 0, botFallback: 0, waitMs: 0n, waits: 0, coinsEarned: 0n, coinsSpent: 0n, sales: 0 };
function dayRange(from: number, to: number) {
  const byDay = new Map(days().map(d => [d.day, d]));
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => byDay.get(from + i) ?? { day: from + i, ...EMPTY_DAY });
}
const lastDays = (n: number) => dayRange(today() - n + 1, today());
const sum = (list: any[], k: string) => list.reduce((n, d) => n + Number(d[k] || 0), 0);
let period = 7;
/** The days the period covers, and the same number of days before it. */
function periodRange(p: number) {
  const t = today();
  if (!p) { const first = days()[0]?.day ?? t; return { from: first, to: t, prevFrom: 0, prevTo: -1 }; }
  return { from: t - p + 1, to: t, prevFrom: t - 2 * p + 1, prevTo: t - p };
}
const PERIOD_NAME: Record<number, string> = { 1: 'yesterday', 7: 'the 7 days before', 30: 'the 30 days before' };
function change(now: number, before: number, hasPrev: boolean, unit: '%' | 'pts' = '%') {
  if (!hasPrev) return '<span class="dl mu">all time</span>';
  if (unit === 'pts') { const d = Math.round(now - before); return d ? `<span class="dl ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)} pts</span>` : '<span class="dl mu">same as before</span>'; }
  if (!before) return now ? '<span class="dl up">▲ new</span>' : '<span class="dl mu">—</span>';
  const d = Math.round(((now - before) / before) * 100);
  return d ? `<span class="dl ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}% vs ${PERIOD_NAME[period] || 'before'}</span>` : '<span class="dl mu">same as before</span>';
}
const kTile = (v: string, l: string, d = '') => `<div class="tile"><b>${v}</b><small>${l}</small>${d}</div>`;
function cameBack(from: number, to: number) {
  const ret = rows(conn.db.adminRetention).filter(r => r.day >= from && r.day <= to && r.day + 1 < today());
  const j = sum(ret, 'joined');
  return { pct: j ? (sum(ret, 'd1') / j) * 100 : 0, joined: j };
}
let chartDays: any[] = [];
function renderOverview() {
  const s = rows(conn.db.adminSummary)[0] || {};
  const r = periodRange(period), hasPrev = period > 0;
  const cur = dayRange(r.from, r.to), prev = hasPrev ? dayRange(r.prevFrom, r.prevTo) : [];
  $('ovRange').textContent = period === 1 ? 'Today so far (UTC day)' : period ? `${dayLabel(r.from)} – ${dayLabel(r.to)}` : `Since ${dayLabel(r.from)}`;
  const fromMs = r.from * DAY;
  const players = rows(conn.db.adminPlayers);
  const active = players.filter(p => p.online || ms(p.lastSeen) >= fromMs).length;
  const fresh = rows(conn.db.adminNewPlayers);
  const freshIn = (a: number, b: number) => fresh.filter(p => { const d = dayOfMs(ms(p.createdAt)); return d >= a && d <= b; });
  const newNow = period ? freshIn(r.from, r.to).length : (s.players ?? 0);
  const accNow = period ? freshIn(r.from, r.to).filter(p => !p.isGuest).length : (s.accounts ?? 0);
  const cb = cameBack(r.from, r.to), cbPrev = cameBack(r.prevFrom, r.prevTo);
  $('kpis').innerHTML =
    kTile(fmt(newNow), period ? 'New players' : 'Players ever', change(newNow, freshIn(r.prevFrom, r.prevTo).length, hasPrev))
    + kTile(fmt(active), 'Active players', `<span class="dl mu">played or visited${period === 1 ? ' today' : ''}</span>`)
    + kTile(fmt(sum(cur, 'matches')), 'Matches played', change(sum(cur, 'matches'), sum(prev, 'matches'), hasPrev))
    + kTile(fmt(accNow), period ? 'New accounts' : 'Accounts', `<span class="dl mu">${pct(accNow, newNow)}% of ${period ? 'new players' : 'players'}</span>`)
    + kTile(cb.joined ? `${Math.round(cb.pct)}%` : '—', 'Came back next day', cb.joined && cbPrev.joined && hasPrev ? change(cb.pct, cbPrev.pct, true, 'pts') : `<span class="dl mu">${cb.joined ? `of ${fmt(cb.joined)} who joined` : 'needs a full day'}</span>`)
    + kTile(fmt(s.online ?? 0), 'Online now', `<span class="dl mu">${s.inMatch ?? 0} in a match · ${s.queued ?? 0} searching</span>`);
  // players each day: new and returning
  chartDays = period === 1 ? lastDays(7) : period ? cur : cur.slice(-90);
  $('ovDaysSub').textContent = period === 1 ? 'last 7 days' : `${chartDays.length} days`;
  const joinedOn = new Map<number, number>();
  for (const p of fresh) { const d = dayOfMs(ms(p.createdAt)); joinedOn.set(d, (joinedOn.get(d) ?? 0) + 1); }
  const newOn = (d: any) => (d.day > today() - 60 ? joinedOn.get(d.day) ?? 0 : d.newPlayers);
  $('chDays').innerHTML = barChart(chartDays.map(d => dayLabel(d.day)), [
    { color: '#ffc83d', values: chartDays.map(newOn) },
    { color: '#6a5aa8', values: chartDays.map(d => Math.max(0, d.active - newOn(d))) },
  ], { stacked: true });
  // funnel
  const fp = period ? freshIn(r.from, r.to) : fresh;
  const n = fp.length;
  $('funSub').textContent = period ? `of ${fmt(n)} new players` : `of ${fmt(n)} who joined in the last 60 days`;
  const steps: [string, number][] = [
    ['Opened the game', n], ['Finished the tutorial', fp.filter(p => p.tutorialDone).length],
    ['Played a match', fp.filter(p => p.matches > 0).length], ['Played someone online', fp.filter(p => p.onlineMatches > 0).length],
    ['Made an account', fp.filter(p => !p.isGuest).length], ['Came back another day', fp.filter(p => dayOfMs(ms(p.lastSeen)) > dayOfMs(ms(p.createdAt))).length],
    ['Played a week after joining', fp.filter(p => ms(p.lastSeen) - ms(p.createdAt) >= 7 * DAY).length],
  ];
  $('funnel').innerHTML = n ? steps.map(([l, v], i) => `<div class="fr">${l}<span class="bar"><i style="width:${pct(v, n)}%"></i></span><em>${i ? pct(v, n) + '%' : fmt(v)}</em></div>`).join('') : '<div class="empty">Nobody joined in this period</div>';
  // matches by type
  const total = sum(cur, 'matches');
  const dailies = rows(conn.db.dailyStats).filter(d => d.day >= r.from && d.day <= r.to);
  const dWins = sum(dailies, 'wins'), dPlays = sum(dailies, 'plays');
  $('mtSub').textContent = period === 1 ? 'today' : period ? `${period} days` : 'all time';
  table('tTypes', [
    { k: 't', label: 'Type', html: x => x.l },
    { k: 'm', label: 'Matches', html: x => fmt(x.v), sort: x => x.v },
    { k: 's', label: 'Share', html: x => (x.extra ? x.extra : `${pct(x.v, total)}%`) },
  ], [['ranked', 'Ranked'], ['casual', 'Unranked'], ['room', 'Friend rooms'], ['bot', 'Online vs bot'], ['practice', 'Practice'], ['daily', 'Daily challenge']]
    .map(([k, l]) => ({ l, v: sum(cur, k!), extra: k === 'daily' && dPlays ? `<span class="pill p-blue">${pct(dWins, dPlays)}% won</span> ${pct(sum(cur, k!), total)}%` : '' })));
  // rank spread
  const tr = rows(conn.db.adminTiers)[0];
  if (tr) {
    const counts = [tr.bronze, tr.silver, tr.gold, tr.diamond], all = counts.reduce((a: number, b: number) => a + b, 0), max = Math.max(1, ...counts);
    $('tiers').innerHTML = `<div class="tiersBox">${TIERS.map((t, i) => `<div>${tierBadge(t, 'xs')}<i style="height:${Math.round((counts[i] / max) * 100)}px;background:linear-gradient(${t.c1},${t.c2})"></i>${t.name} ${pct(counts[i], all)}%<span class="mono">${fmt(counts[i])}</span></div>`).join('')}</div>`
      + `<div class="who" style="margin-top:8px">${tr.leader ? `Top of the board: <b style="color:var(--gold)">${esc(tr.leader)}</b> (${tr.leaderRating})` : 'No ranked players yet'}</div>`;
  } else $('tiers').innerHTML = '<div class="empty">No data yet</div>';
  // health
  const waits = sum(cur, 'waits'), online = sum(cur, 'ranked') + sum(cur, 'casual') + sum(cur, 'bot');
  const openTargets = new Set(rows(conn.db.adminCases).filter(c => c.status === 'open').map(c => c.target)).size;
  $('hlSub').textContent = $('mtSub').textContent;
  table('tHealth', [{ k: 'a', label: 'Check', html: x => x[0] }, { k: 'b', label: '', html: x => x[1] }], [
    ['Average wait for a match', waits ? `${(Number(sum(cur, 'waitMs')) / waits / 1000).toFixed(1)} s` : '—'],
    ['Online searches that got a bot', online ? `${pct(sum(cur, 'botFallback'), online)}% <span class="mono">(${fmt(sum(cur, 'botFallback'))})</span>` : '—'],
    ['Players with an open flag', openTargets ? `<span class="pill p-red">${openTargets}</span>` : '0'],
    ['Bug reports waiting', String(rows(conn.db.adminBugs).length)],
    ['Suspended players', fmt(s.banned ?? 0)],
    ['Coins earned / spent', `${fmt(sum(cur, 'coinsEarned'))} / ${fmt(sum(cur, 'coinsSpent'))}`],
  ]);
  // the charts from before
  const hours = new Map(rows(conn.db.adminHours).map(h => [h.hour, h]));
  const nowH = Math.floor(Date.now() / 3600000);
  const hs = Array.from({ length: 48 }, (_, i) => nowH - 47 + i);
  $('chHours').innerHTML = lineChart(hs.map(h => new Date(h * 3600000).toLocaleTimeString('en', { hour: 'numeric' })), [
    { color: '#6fe0ff', values: hs.map(h => hours.get(h)?.peakOnline ?? 0) },
    { color: '#ffc83d', values: hs.map(h => hours.get(h)?.matches ?? 0) },
  ], 200, 6);
  const d14 = lastDays(14);
  const MODES: [string, string][] = [['ranked', '#ffc83d'], ['casual', '#6fe0ff'], ['room', '#ff7ac0'], ['bot', '#a78bfa'], ['practice', '#3ee6a0'], ['daily', '#ffb25b']];
  $('lgModes').innerHTML = MODES.map(([m, c]) => `<span><i style="background:${c}"></i>${MODE[m]}</span>`).join('');
  $('chModes').innerHTML = barChart(d14.map(d => dayLabel(d.day)), MODES.map(([m, c]) => ({ color: c, values: d14.map(d => (d as any)[m]) })), { stacked: true });
  $('chWait').innerHTML = barChart(d14.map(d => dayLabel(d.day)), [
    { color: '#a78bfa', values: d14.map(d => (d.waits ? Math.round(Number(d.waitMs) / d.waits / 1000) : 0)) },
    { color: '#ffb25b', values: d14.map(d => d.botFallback) },
  ]);
  const byHour = Array(24).fill(0);
  for (const h of rows(conn.db.adminHours)) byHour[new Date(h.hour * 3600000).getHours()] += h.matches;
  $('chPeak').innerHTML = barChart(byHour.map((_, i) => `${i}h`), [{ color: '#ffc83d', values: byHour }], { every: 3, height: 170 });
  const ret = rows(conn.db.adminRetention).sort((a, b) => b.day - a.day).slice(0, 30);
  const pc = (a: number, b: number, ready: boolean) => (!ready ? '<span class="mono">not yet</span>' : b ? `${Math.round((a / b) * 100)}% <span class="mono">(${a})</span>` : '—');
  table('tRetention', [
    { k: 'day', label: 'Joined', html: r => dayLabel(r.day) },
    { k: 'joined', label: 'Players', html: r => fmt(r.joined) },
    { k: 'd1', label: 'Next day', html: r => pc(r.d1, r.joined, r.day + 1 < today()) },
    { k: 'd7', label: 'A week later', html: r => pc(r.d7, r.joined, r.day + 7 < today()) },
  ], ret);
}
$('ovPeriod').addEventListener('click', (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-p]') as HTMLElement | null;
  if (!b) return;
  period = Number(b.dataset.p);
  document.querySelectorAll('#ovPeriod button').forEach(x => x.classList.toggle('on', x === b));
  renderOverview();
});
$('ovCsv').onclick = () => {
  const r = periodRange(period);
  downloadCsv('days', [['Day', 'New players', 'Played that day', 'Matches', 'Ranked', 'Unranked', 'Friend', 'Online vs bot', 'Practice', 'Daily', 'Got a bot', 'Average wait (s)', 'Coins earned', 'Coins spent', 'Items sold'],
    ...dayRange(r.from, r.to).map(d => [new Date(d.day * DAY).toISOString().slice(0, 10), d.newPlayers, d.active, d.matches, d.ranked, d.casual, d.room, d.bot, d.practice, d.daily, d.botFallback,
      d.waits ? (Number(d.waitMs) / d.waits / 1000).toFixed(1) : '', Number(d.coinsEarned), Number(d.coinsSpent), d.sales])]);
};
$('chDays').addEventListener('click', (e: Event) => {
  const r = (e.target as Element).closest('[data-i]') as SVGElement | null;
  const d = r && chartDays[Number(r.dataset.i)];
  if (!d) return;
  npDay = d.day;
  show('newp');
});

// ---------- new players ----------
let npPeriod = 7, npDay = -1;
const cameBackP = (p: any) => dayOfMs(ms(p.lastSeen)) > dayOfMs(ms(p.createdAt));
function renderNewPlayers() {
  const q = $('npSearch').value.trim().toLowerCase();
  const t = today();
  let list = rows(conn.db.adminNewPlayers).filter(p => {
    const d = dayOfMs(ms(p.createdAt));
    return npDay >= 0 ? d === npDay : d > t - npPeriod;
  });
  document.querySelectorAll('#npPeriod button').forEach(x => x.classList.toggle('on', npDay < 0 && Number((x as HTMLElement).dataset.p) === npPeriod));
  const n = list.length;
  const k = (v: number, l: string) => kTile(`${pct(v, n)}%`, l, `<span class="dl mu">${fmt(v)} of ${fmt(n)}</span>`);
  $('npKpis').innerHTML = kTile(fmt(n), npDay >= 0 ? `Joined ${dayLabel(npDay)}` : 'Joined', `<span class="dl mu">${list.filter(p => p.online).length} online now</span>`)
    + k(list.filter(p => p.tutorialDone).length, 'Finished the tutorial') + k(list.filter(p => p.matches > 0).length, 'Played a match')
    + k(list.filter(p => p.onlineMatches > 0).length, 'Played someone online') + k(list.filter(p => !p.isGuest).length, 'Made an account')
    + k(list.filter(cameBackP).length, 'Came back another day');
  if (q) list = list.filter(p => p.name.toLowerCase().includes(q));
  $('npCount').innerHTML = npDay >= 0 ? `Joined ${dayLabel(npDay)} · <a href="#" id="npAll">show all</a>` : `${fmt(list.length)} players`;
  const yes = (v: boolean) => (v ? '<span class="up">✓</span>' : '<span class="mu">–</span>');
  table('tNew', [
    { k: 'name', label: 'Player', html: p => `<b>${esc(p.name)}</b>${p.online ? ' <span class="pill p-on noCsv">online</span>' : ''}`, sort: p => p.name.toLowerCase() },
    { k: 'type', label: 'Type', html: p => signInLabel(p).replace(' account', ''), sort: p => signInLabel(p) },
    { k: 'j', label: 'Joined', html: p => dateTime(ms(p.createdAt)), sort: p => ms(p.createdAt) },
    { k: 's', label: 'Last seen', html: p => (p.online ? '<span class="up">now</span>' : ago(ms(p.lastSeen))), sort: p => ms(p.lastSeen) },
    { k: 'tu', label: 'Tutorial', html: p => yes(p.tutorialDone), sort: p => p.tutorialDone },
    { k: 'pr', label: 'Practice', html: p => yes(p.practiceDone), sort: p => p.practiceDone },
    { k: 'm', label: 'Matches', html: p => fmt(p.matches), sort: p => p.matches },
    { k: 'o', label: 'Online', html: p => fmt(p.onlineMatches), sort: p => p.onlineMatches },
    { k: 'c', label: 'Came back', html: p => yes(cameBackP(p)), sort: p => cameBackP(p) },
  ], sortState.tNew ? list : list.sort((a, b) => ms(b.createdAt) - ms(a.createdAt)), { rowAttr: p => `class="click" data-open="${esc(p.name)}"`, empty: 'Nobody joined in this period' });
}
$('npPeriod').addEventListener('click', (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-p]') as HTMLElement | null;
  if (!b) return;
  npPeriod = Number(b.dataset.p); npDay = -1;
  renderNewPlayers();
});
$('npSearch').addEventListener('input', () => renderNewPlayers());
$('npCount').addEventListener('click', (e: Event) => { if ((e.target as HTMLElement).id === 'npAll') { e.preventDefault(); npDay = -1; renderNewPlayers(); } });

// ---------- players ----------
let pFilter = 'all', focusName = '', pTab = 'over';
const openCases = () => rows(conn.db.adminCases).filter(c => c.status === 'open');
const suspended = (p: any) => p.banned || Number(p.banUntil / 1000n) > Date.now();
const muted = (p: any) => Number(p.mutedUntil / 1000n) > Date.now();
function playerPills(p: any, flaggedNow: boolean) {
  return (p.online ? '<span class="pill p-on">online</span>' : '') + (p.isGuest ? '<span class="pill p-guest">guest</span>' : '')
    + (suspended(p) ? '<span class="pill p-ban">suspended</span>' : '') + (muted(p) ? '<span class="pill p-mute">muted</span>' : '')
    + (flaggedNow ? '<span class="pill p-flag">flagged</span>' : '') + (p.role ? `<span class="pill p-${p.role}">${p.role}</span>` : '');
}
function renderPlayers() {
  const q = $('pSearch').value.trim().toLowerCase();
  const flaggedSet = new Set(openCases().map(c => c.target));
  let list = rows(conn.db.adminPlayers);
  const all = list.length;
  list = list.filter(p => (!q || p.name.toLowerCase().includes(q)) && (pFilter === 'all' || (pFilter === 'online' && p.online)
    || (pFilter === 'flagged' && flaggedSet.has(p.name)) || (pFilter === 'suspended' && suspended(p)) || (pFilter === 'accounts' && !p.isGuest) || (pFilter === 'guests' && p.isGuest)));
  $('pCount').textContent = `${fmt(list.length)} of ${fmt(all)}`;
  table('tPlayers', [
    { k: 'name', label: 'Player', html: p => `<b>${esc(p.name)}</b><br>${playerPills(p, flaggedSet.has(p.name))}`, sort: p => p.name.toLowerCase() },
    { k: 'level', label: 'Level', html: p => p.level, sort: p => p.level },
    { k: 'rating', label: 'Rating', html: p => p.rating, sort: p => p.rating },
    { k: 'coins', label: 'Coins', html: p => fmt(p.coins), sort: p => p.coins },
    { k: 'wl', label: 'W–L–D', html: p => `${p.wins}–${p.losses}–${p.draws}`, sort: p => p.wins + p.losses + p.draws },
    { k: 'seen', label: 'Last seen', html: p => (p.online ? '<span class="up">now</span>' : ago(ms(p.lastSeen))), sort: p => ms(p.lastSeen) },
  ], list.slice(0, 300), { rowAttr: p => `class="click${p.name === focusName ? ' sel' : ''}" data-open="${esc(p.name)}"` });
  renderProfile();
}
// the list holds the most recently seen players; typing also searches everyone on the server
let findT: any = 0;
$('pSearch').addEventListener('input', () => {
  renderPlayers();
  clearTimeout(findT);
  const q = $('pSearch').value.trim();
  findT = setTimeout(() => Promise.resolve((conn.reducers as any).adminFind({ q: q.length >= 2 ? q : '' })).catch(() => {}), 350);
});
$('pFilters').addEventListener('click', (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-f]') as HTMLElement | null;
  if (!b) return;
  pFilter = b.dataset.f!;
  document.querySelectorAll('#pFilters .chip').forEach(c => c.classList.toggle('on', c === b));
  renderPlayers();
});
document.addEventListener('click', (e: Event) => {
  const r = (e.target as HTMLElement).closest('[data-open]') as HTMLElement | null;
  if (!r) return;
  e.preventDefault();
  openPlayer(r.dataset.open!, r.dataset.tab);
});
function openPlayer(name: string, tab?: string) {
  if (name !== focusName) for (const k of Object.keys(formVals)) if (!k.startsWith('f')) delete formVals[k];
  focusName = name;
  if (tab) pTab = tab;
  if (section !== 'players') show('players');
  call('adminOpenPlayer', { name });
  $('aNewName').value = ''; $('aDelName').value = ''; $('aWarn').value = ''; $('actErr').textContent = '';
  renderPlayers();
  $('profHead').scrollIntoView({ block: 'nearest' });
}
$('pTabs').addEventListener('click', (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-t]') as HTMLElement | null;
  if (!b) return;
  pTab = b.dataset.t!;
  renderProfile();
});

const KIND_ORDER = ['avatar', 'aura', 'skin', 'back', 'title', 'color', 'fx', 'pack'] as const;
const LOOK_FIELD: Record<string, string> = { avatar: 'avatar', aura: 'frame', skin: 'skin', back: 'back', color: 'color', fx: 'fx', title: 'title' };
const DEFAULT_LOOK: Record<string, string> = { avatar: 'rocky', aura: '', skin: 'classic', back: 'classic', color: 'green', fx: 'confetti', title: '' };
const OUTCOMES = ['No action', 'Warned', 'Muted', 'Suspended', 'Renamed', 'Deleted'];
const outcomeSel = (key: string) => `<select data-v="${esc(key)}">${OUTCOMES.map(o => `<option${(formVals[key] ?? 'No action') === o ? ' selected' : ''}>${o}</option>`).join('')}</select>`;
const outcomePill = (o: string) => `<span class="pill ${o === 'No action' ? 'p-green' : o === 'Suspended' || o === 'Deleted' ? 'p-red' : o === 'Muted' || o === 'Warned' ? 'p-flag' : 'p-blue'}">${esc(o || 'Closed')}</span>`;
const countReasons = (cs: any[]) => { const m = new Map<string, number>(); for (const c of cs) m.set(c.reason, (m.get(c.reason) ?? 0) + 1); return Array.from(m.entries()); };
const reasonChips = (cs: any[]) => countReasons(cs).map(([r, n]) => `<span class="pill ${cs[0].kind === 'auto' ? 'p-flag' : 'p-red'}">${esc(r)}${n > 1 ? ` ×${n}` : ''}</span>`).join('');
/** Closed cases for a player, grouped by when they were closed (one decision = one group). */
function closedGroups(target?: string) {
  const g = new Map<string, any[]>();
  for (const c of rows(conn.db.adminCases)) if (c.status === 'closed' && (!target || c.target === target)) {
    const k = `${c.target}|${c.closedAt}`;
    g.set(k, [...(g.get(k) ?? []), c]);
  }
  return Array.from(g.values()).sort((a, b) => Number(b[0].closedAt - a[0].closedAt));
}

function renderProfile() {
  const p = rows(conn.db.adminProfile)[0];
  if (!p || p.name !== focusName) {
    $('profHead').innerHTML = `<div class="empty">${focusName ? 'Loading…' : 'Pick a player to see everything about them.'}</div>`;
    $('pTabs').hidden = true; setHtml($('profile'), ''); $('pActs').hidden = true;
    return;
  }
  if (pTab === 'prog' && !isAdminMe()) pTab = 'over';
  const mine = openCases().filter(c => c.target === p.name);
  const notes = rows(conn.db.adminNotes);
  const t = tierOf(p.rating);
  const banLeft = p.banned ? 'for good' : until(p.banUntil), muteLeft = until(p.mutedUntil);
  $('profHead').innerHTML = `<div class="pHero"><span class="gameArt">${avatarHtml(p.avatar, p.frame, 64)}</span><div style="min-width:0">`
    + `<div class="ph"><b>${esc(p.name)}</b>${p.title ? `<span class="gameArt">${titleHtml(p.title)}</span>` : ''}${playerPills(p, mine.length > 0)}${p.inMatch ? '<span class="pill p-on">in a match</span>' : ''}</div>`
    + `<div class="who">${tierBadge(t, 'xs')} ${t.name} ${p.rating} · Level ${p.level} · ${signInLabel(p)} · joined ${dateStr(ms(p.createdAt))} · last seen ${p.online ? 'now' : ago(ms(p.lastSeen))}</div></div></div>`
    + (banLeft ? `<p class="err" style="margin:6px 0 0">Suspended ${banLeft}${p.banReason ? ` · "${esc(p.banReason)}"` : ''}</p>` : '')
    + (muteLeft ? `<p style="color:var(--orange);font-weight:700;margin:4px 0 0">Chat muted · ${muteLeft}</p>` : '');
  $('pTabs').hidden = false;
  document.querySelectorAll('#pTabs [data-t]').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.t === pTab));
  $('nHist').textContent = mine.length ? String(mine.length) : '';
  $('nNotes').textContent = notes.length ? String(notes.length) : '';
  const body = pTab === 'locker' ? lockerTab(p) : pTab === 'matches' ? matchesTab(p) : pTab === 'hist' ? histTab(p, mine) : pTab === 'prog' ? progressTab(p) : pTab === 'notes' ? notesTab(notes) : overviewTab(p);
  setHtml($('profile'), body);
  $('pActs').hidden = false;
  $('pActsWho').textContent = p.name;
  if ($('aRole').dataset.for !== p.name) { $('aRole').value = p.role; $('aRole').dataset.for = p.name; }
}
const kv = (v: any, l: string) => `<div><b>${v}</b><small>${l}</small></div>`;
function overviewTab(p: any) {
  const ach = p.achievements ? p.achievements.split(',').filter(Boolean) : [];
  return `<div class="kv">${kv(p.level, `Level · ${fmt(p.xp)} XP`)}${kv(p.rating, 'Rating')}${kv(fmt(p.coins), 'Coins now')}`
    + `${kv(`${p.wins}–${p.losses}–${p.draws}`, 'Won–lost–drawn')}${kv(fmt(p.earned), 'Coins earned ever')}${kv(fmt(p.spent), 'Coins spent')}`
    + `${kv(p.weekPoints, 'Points this week')}${kv(p.bestStreak, 'Best win streak')}${kv(p.dailyStreak, 'Daily streak')}`
    + `${kv(p.friends, 'Friends')}${kv(p.owns, 'Items owned')}${kv(p.dailyBest || '—', 'Best daily score')}</div>`
    + `<div class="who">Awards (${ach.length} of ${ACHIEVEMENTS.length}): ${ach.length ? ach.map((k: string) => `<span title="${esc(achievementOf(k)?.name || k)}">${achIcon(k, 28)}</span>`).join('') : 'none yet'}</div>`
    + `<div class="who mono" style="margin-top:8px">ID ${esc(p.identity.slice(0, 16))}…</div>`;
}
function lockerTab(p: any) {
  const owned = new Set(String(p.items || '').split(',').filter(Boolean));
  const bought = new Set(String(p.bought || '').split(',').filter(Boolean));
  const adm = isAdminMe();
  let html = adm ? `<div class="acts"><div class="act"><label>Reason (kept in the admin log; needed to equip)</label><input data-v="why" value="${fv('why')}" placeholder="e.g. Gift after a bug" style="flex:1"></div>`
    + `<div class="act"><label>Coins: ${fmt(p.coins)} now</label><input data-v="lkCoins" type="number" min="0" max="100000" value="${fv('lkCoins')}" placeholder="Coins" style="width:110px">`
    + `<button class="btn sm go" data-l="giveCoins" type="button">Give</button><button class="btn sm" data-l="takeCoins" type="button">Take</button>`
    + `<button class="btn sm bad" data-l="resetLook" type="button" style="margin-left:auto">Reset look to default</button></div></div>` : '<p class="hint">Only admins can change the locker.</p>';
  for (const kind of KIND_ORDER) {
    const items = ITEMS.filter(i => i.kind === kind && i.key !== '');
    const field = LOOK_FIELD[kind];
    const on = field ? String(p[field] || '') : '';
    html += `<div class="lockKind">${esc(KIND_LABEL[kind])} · owns ${items.filter(i => owned.has(i.id)).length} of ${items.length}</div><div class="lockGrid">`;
    html += items.map(i => {
      const has = owned.has(i.id), eq = !!field && on === i.key, buy = bought.has(i.id);
      const state = eq ? 'Equipped' : buy ? 'Bought' : has ? (i.free ? 'Free' : i.level ? `Level ${i.level}` : i.ach ? 'Award' : 'Owned') : 'Not owned';
      const btns = !adm ? '' : (!has ? `<button class="btn sm" data-l="give" data-id="${i.id}" type="button">Give</button>` : '')
        + (has && field && !eq ? `<button class="btn sm" data-l="equip" data-kind="${kind}" data-key="${i.key}" type="button">Equip</button>` : '')
        + (eq && i.key !== DEFAULT_LOOK[kind] ? `<button class="btn sm" data-l="equip" data-kind="${kind}" data-key="" type="button">Unequip</button>` : '')
        + (buy ? `<button class="btn sm bad" data-l="take" data-id="${i.id}" type="button">Take</button>` : '');
      return `<div class="lk${eq ? ' eq' : ''}${has ? '' : ' no'}"><span class="gameArt">${itemArt(i.id, 52, p.avatar)}</span><b title="${esc(nameOf(i.id))}">${esc(nameOf(i.id))}</b><small>${state}</small>${btns ? `<div class="row">${btns}</div>` : ''}</div>`;
    }).join('') + '</div>';
  }
  return html;
}
function matchesTab(p: any) {
  const hist = JSON.parse(p.history || '[]');
  return `<div class="tableWrap" style="max-height:520px"><table id="tHist"><tr><th class="nosort">When</th><th class="nosort">Type</th><th class="nosort">Against</th><th class="nosort">Result</th><th class="nosort">Rating</th></tr>`
    + (hist.length ? hist.map((h: any) => `<tr><td>${dateTime(h.at)}</td><td>${MODE[h.mode] || h.mode}</td><td>${esc(h.opp)}</td><td class="${h.result === 'win' ? 'up' : h.result === 'loss' ? 'down' : ''}">${h.result} ${h.you}–${h.them}${h.reason !== 'points' ? ` (${h.reason})` : ''}</td><td>${h.rating ? (h.rating > 0 ? '+' : '') + h.rating : ''}</td></tr>`).join('')
      : '<tr><td colspan="5" class="empty">No matches yet</td></tr>') + '</table></div>'
    + (hist.length ? '<div class="row" style="margin-top:8px"><button class="btn sm" data-csv="tHist" type="button">Export CSV</button><span class="who">The last matches the game keeps for this player.</span></div>' : '');
}
type Ev = { at: number; color: string; when: string; title: string; text: string };
function histTab(p: any, mine: any[]) {
  const evs: Ev[] = [];
  if (mine.length) {
    const reps = mine.filter(c => c.kind === 'report'), auto = mine.filter(c => c.kind === 'auto');
    evs.push({ at: Math.max(...mine.map(c => ms(c.at))), color: 'var(--red)', when: 'open now', title: [reps.length ? `Reported: ${countReasons(reps).map(([r, n]) => `${r}${n > 1 ? ` (${n})` : ''}`).join(', ')}` : '', auto.map(a => a.reason).join(', ')].filter(Boolean).join(' · '),
      text: (reps.length ? `By ${esc(Array.from(new Set(reps.map(r => r.by))).join(', '))}. ` : '') + 'Waiting for a decision.'
        + reps.filter(r => r.chat).slice(0, 2).map(r => `<details><summary>Chat when ${esc(r.by)} reported</summary><pre class="chat">${esc(r.chat)}</pre></details>`).join('')
        + `<div class="row" style="margin-top:6px">${outcomeSel('ho')}<input data-v="hn" value="${fv('hn')}" placeholder="Note: what happened, why" style="flex:1"><button class="btn sm go" data-c="close" type="button">Close case</button></div>` });
  }
  for (const g of closedGroups(p.name)) {
    const c = g[0];
    evs.push({ at: ms(c.closedAt), color: c.kind === 'auto' ? 'var(--gold)' : 'var(--blue)', when: `${dateStr(ms(c.closedAt))} · closed by ${esc(c.closedBy || '?')}`,
      title: `${esc(c.outcome || 'Closed')}`, text: `Case: ${countReasons(g).map(([r, n]) => esc(r) + (n > 1 ? ` ×${n}` : '')).join(', ')}${c.kind === 'report' ? ` (by ${esc(Array.from(new Set(g.map(x => x.by))).join(', '))})` : ' (auto-flag)'}${c.note ? `. Note: "${esc(c.note)}"` : ''}` });
  }
  for (const l of rows(conn.db.adminLogView)) if (l.target === p.name && l.action !== 'close case' && l.action !== 'open player') {
    evs.push({ at: ms(l.at), color: 'var(--violet)', when: `${dateStr(ms(l.at))} · ${esc(l.by)}`, title: esc(l.action[0]!.toUpperCase() + l.action.slice(1)), text: esc(l.detail) });
  }
  evs.sort((a, b) => b.at - a.at);
  evs.push({ at: ms(p.createdAt), color: 'var(--green)', when: dateStr(ms(p.createdAt)), title: `Joined${p.isGuest ? ' as a guest' : ''}`, text: p.isGuest ? 'Has not made an account.' : `Has a ${signInLabel(p).toLowerCase()}.` });
  const flagged = closedGroups(p.name).length;
  return `<p class="hint">${flagged ? `Flagged ${flagged} time${flagged === 1 ? '' : 's'} before.` : 'Never flagged before.'} Everything staff did to this player, newest first.</p>`
    + `<div class="tl">${evs.map(e => `<div class="ev"><i style="background:${e.color}"></i><span><span class="when">${e.when}</span><b>${e.title}</b><small>${e.text}</small></span></div>`).join('')}</div>`;
}
function progressTab(p: any) {
  const t = tierOf(p.rating);
  const got = new Set(String(p.achievements || '').split(',').filter(Boolean));
  const from = String(formVals.pFrom ?? '').trim();
  const src = from ? rows(conn.db.adminPlayers).find(x => x.name.toLowerCase() === from.toLowerCase()) : null;
  const dst = rows(conn.db.adminPlayers).find(x => x.name === p.name);
  const names = rows(conn.db.adminPlayers).filter(x => x.name !== p.name).slice(0, 3000).map(x => `<option value="${esc(x.name)}">`).join('');
  const into = p.xpNeed ? pct(p.xpInto, p.xpNeed) : 100;
  return `<div class="pg">`
    + `<div class="act"><label>Reason (needed for every change here, kept in the admin log)</label><input data-v="pWhy" value="${fv('pWhy')}" placeholder="e.g. Lost progress after changing phones" style="flex:1"></div>`
    + `<div class="act"><label><span>Rating</span><span>${tierBadge(t, 'xs')} ${p.rating} · ${t.name}</span></label>`
    + TIERS.map(x => `<button class="btn sm" data-g="rate" data-r="${Math.max(1000, x.min)}" type="button">${tierBadge(x, 'xs')} ${x.name} ${Math.max(1000, x.min)}</button>`).join('')
    + `<button class="btn sm" data-g="rate" data-r="${p.rating - 25}" type="button">−25</button><button class="btn sm" data-g="rate" data-r="${p.rating + 25}" type="button">+25</button>`
    + `<input data-v="pRate" type="number" min="0" max="3000" value="${fv('pRate')}" placeholder="Exact" style="width:90px"><button class="btn sm" data-g="rateSet" type="button">Set</button>`
    + `<button class="btn sm bad" data-g="rateReset" type="button" title="Takes them off both boards">Reset to 1000, off the boards</button></div>`
    + `<div class="act"><label><span>Level and XP</span><span>Level ${p.level} · ${fmt(p.xp)} XP${p.xpNeed ? ` · ${fmt(p.xpInto)} / ${fmt(p.xpNeed)} to level ${p.level + 1}` : ' · max level'}</span></label><div class="xpBar"><i style="width:${into}%"></i></div>`
    + `<input data-v="pXp" type="number" value="${fv('pXp')}" placeholder="XP (minus takes)" style="width:140px"><button class="btn sm" data-g="xp" type="button">Give XP</button>`
    + `<input data-v="pLevel" type="number" min="1" max="50" value="${fv('pLevel')}" placeholder="Level 1–50" style="width:110px"><button class="btn sm" data-g="level" type="button">Set level</button>`
    + `<label class="who" style="width:auto;display:inline-flex;gap:6px;align-items:center"><input type="checkbox" data-v="pRewards"${formVals.pRewards ? ' checked' : ''}> Also give the level-up coins</label></div>`
    + `<div class="act"><label><span>Awards</span><span>${got.size} of ${ACHIEVEMENTS.length} · tap one to give or take it</span></label><div class="awGrid" style="width:100%">`
    + ACHIEVEMENTS.map(a => `<button class="aw${got.has(a.key) ? ' on' : ''}" data-g="award" data-k="${a.key}" data-on="${got.has(a.key) ? 1 : 0}" type="button" title="${esc(a.how)}">${achIcon(a.key, 40, !got.has(a.key))}${esc(a.name)}</button>`).join('') + `</div></div>`
    + `<div class="act"><label>Streaks</label><span class="who">Daily challenge streak</span><input data-v="pDaily" type="number" min="0" value="${fv('pDaily', p.dailyStreak)}" style="width:80px">`
    + `<span class="who">Points this week</span><input data-v="pWeek" type="number" min="0" value="${fv('pWeek', p.weekPoints)}" style="width:80px"><button class="btn sm" data-g="streaks" type="button">Save</button></div>`
    + `<div class="act"><label>Restore lost progress from another profile</label><input data-v="pFrom" list="allNames" value="${fv('pFrom')}" placeholder="Their old username" style="flex:1"><datalist id="allNames">${names}</datalist><button class="btn sm" data-g="preview" type="button">Preview</button>`
    + (src && dst ? `<table class="cmp"><tr><th></th><th>Level</th><th>Rating</th><th>Coins</th><th>W–L–D</th></tr>`
      + `<tr><td>${esc(src.name)} (old)</td><td>${src.level}</td><td>${src.rating}</td><td>${fmt(src.coins)}</td><td>${src.wins}–${src.losses}–${src.draws}</td></tr>`
      + `<tr><td>${esc(dst.name)} (now)</td><td>${dst.level}</td><td>${dst.rating}</td><td>${fmt(dst.coins)}</td><td>${dst.wins}–${dst.losses}–${dst.draws}</td></tr>`
      + `<tr><td><b>After</b></td><td><b>${Math.max(src.level, dst.level)}</b></td><td><b>${Math.max(src.rating, dst.rating)}</b></td><td><b>${fmt(src.coins + dst.coins)}</b></td><td><b>${src.wins + dst.wins}–${src.losses + dst.losses}–${src.draws + dst.draws}</b></td></tr></table>`
      + `<button class="btn go" data-g="copy" type="button">Copy onto ${esc(p.name)}</button>`
      : from ? '<span class="err">No player with that name</span>' : '')
    + `<span class="who" style="width:100%">Keeps the best XP, rating and streaks of the two, adds up wins, coins and card stats, and gives every item and award from the old profile. The old profile is left as it is.</span></div>`
    + `</div>`;
}
function notesTab(notes: any[]) {
  return `<div class="stack"><textarea data-v="noteText" maxlength="500" placeholder="A note only staff can see, e.g. Second name problem. Next time: suspend 3 days.">${fv('noteText')}</textarea>`
    + `<div class="row"><button class="btn gold sm" data-n="add" type="button">Add note</button></div>`
    + (notes.length ? notes.sort((a, b) => ms(b.at) - ms(a.at)).map(n => `<div class="note">${esc(n.text)}<div class="who">${esc(n.by)} · ${dateTime(ms(n.at))}${n.by === me.name || isAdminMe() ? ` · <a href="#" data-n="del" data-id="${n.id}">delete</a>` : ''}</div></div>`).join('') : '<div class="empty">No notes yet</div>')
    + `</div>`;
}
const whyOr = (k: string) => { const w = String(formVals[k] ?? '').trim(); if (!w) toast('Add a reason first', true); return w; };
$('profile').addEventListener('click', async (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-l],[data-g],[data-n],[data-c]') as HTMLElement | null;
  const name = focusName;
  if (!b || !name) return;
  e.preventDefault();
  const d = b.dataset;
  if (d.l) {
    if (d.l === 'give') await call('adminGrant', { name, coins: 0, item: d.id }, `Gave ${nameOf(d.id!)}`);
    else if (d.l === 'take') { if (confirm(`Take ${nameOf(d.id!)} from ${name}?`)) await call('adminTakeItem', { name, item: d.id }, 'Item taken'); }
    else if (d.l === 'equip') { const why = whyOr('why'); if (why) await call('adminEquip', { name, kind: d.kind, key: d.key, reason: why }, d.key ? `Equipped ${nameOf(`${d.kind}:${d.key}`)}` : 'Back to the default'); }
    else if (d.l === 'resetLook') { const why = whyOr('why'); if (why && confirm(`Put ${name}'s whole look back to the default?`)) await call('adminResetLook', { name, reason: why }, 'Look reset'); }
    else {
      const coins = Math.max(0, Math.min(100000, Number(formVals.lkCoins) || 0));
      if (!coins) { toast('Enter how many coins', true); return; }
      if (await call(d.l === 'giveCoins' ? 'adminGrant' : 'adminTakeCoins', d.l === 'giveCoins' ? { name, coins, item: '' } : { name, coins }, `${d.l === 'giveCoins' ? 'Gave' : 'Took'} ${fmt(coins)} coins`)) formVals.lkCoins = '';
    }
  } else if (d.g) {
    if (d.g === 'preview') { (document.activeElement as HTMLElement)?.blur(); renderProfile(); return; }
    if (d.g === 'rateReset') { if (confirm(`Take ${name} off the leaderboards and set their rating back to 1000?`)) await call('adminResetRating', { name }, 'Rating reset'); render(); return; }
    const why = whyOr('pWhy');
    if (!why) return;
    const rewards = !!formVals.pRewards;
    if (d.g === 'rate') await call('adminSetRating', { name, rating: Number(d.r), reason: why }, `Rating set to ${d.r}`);
    else if (d.g === 'rateSet') { const r = Number(formVals.pRate); if (!Number.isFinite(r) || formVals.pRate === '' || formVals.pRate == null) toast('Enter a rating', true); else await call('adminSetRating', { name, rating: Math.round(r), reason: why }, `Rating set to ${Math.round(r)}`); }
    else if (d.g === 'xp') { const x = Math.round(Number(formVals.pXp) || 0); if (!x) toast('Enter XP to give (or minus to take)', true); else if (await call('adminGiveXp', { name, xp: x, withRewards: rewards, reason: why }, `${x > 0 ? 'Gave' : 'Took'} ${fmt(Math.abs(x))} XP`)) formVals.pXp = ''; }
    else if (d.g === 'level') { const l = Math.round(Number(formVals.pLevel) || 0); if (l < 1 || l > 50) toast('Pick a level from 1 to 50', true); else if (await call('adminSetLevel', { name, level: l, withRewards: rewards, reason: why }, `Now level ${l}`)) formVals.pLevel = ''; }
    else if (d.g === 'award') { const give = d.on === '0'; if (give || confirm(`Take the ${achievementOf(d.k!)?.name} award from ${name}?`)) await call('adminSetAward', { name, key: d.k, give, reason: why }, give ? 'Award given' : 'Award taken'); }
    else if (d.g === 'streaks') { if (await call('adminSetStreaks', { name, dailyStreak: Math.max(0, Number(formVals.pDaily ?? 0) | 0), weekPoints: Math.max(0, Number(formVals.pWeek ?? 0) | 0), reason: why }, 'Streaks saved')) { delete formVals.pDaily; delete formVals.pWeek; } }
    else if (d.g === 'copy') { const from = String(formVals.pFrom || '').trim(); if (confirm(`Copy ${from}'s progress onto ${name}? ${from} is left as it is.`) && await call('adminCopyProgress', { from, to: name, reason: why }, `Copied ${from}'s progress`)) formVals.pFrom = ''; }
  } else if (d.n) {
    if (d.n === 'add') { const text = String(formVals.noteText || '').trim(); if (!text) { toast('Write the note first', true); return; } if (await call('adminAddNote', { name, text }, 'Note added')) formVals.noteText = ''; }
    else if (confirm('Delete this note?')) await call('adminDeleteNote', { id: BigInt(d.id!) }, 'Note deleted');
  } else if (d.c === 'close') {
    if (await call('adminCloseCase', { name, outcome: formVals.ho ?? 'No action', note: String(formVals.hn || '') }, 'Case closed')) { formVals.hn = ''; }
  }
  (document.activeElement as HTMLElement)?.blur?.();
  render();
});
$('pActs').addEventListener('click', async (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-a]') as HTMLButtonElement | null;
  const name = focusName;
  if (!b || !name) return;
  b.disabled = true;
  switch (b.dataset.a) {
    case 'rename': {
      const nn = $('aNewName').value.trim();
      if (await call('adminRename', { name, newName: nn }, `Renamed to ${nn}`)) { focusName = nn; call('adminOpenPlayer', { name: nn }); }
      break;
    }
    case 'suspend': {
      const h = $('aBanHours').value, reason = $('aBanReason').value.trim();
      if (h === 'perm') { if (confirm(`Suspend ${name} for good?`)) await call('adminBan', { name, banned: true }, `${name} is suspended for good`); }
      else await call('adminSuspend', { name, hours: Number(h), reason }, `${name} is suspended`);
      break;
    }
    case 'unsuspend': await call('adminSuspend', { name, hours: 0, reason: '' }, 'Suspension lifted'); if (isAdminMe()) await call('adminBan', { name, banned: false }); break;
    case 'mute': await call('adminMute', { name, hours: Number($('aMuteHours').value) }, `${name}'s chat is muted`); break;
    case 'unmute': await call('adminMute', { name, hours: 0 }, 'Chat unmuted'); break;
    case 'warn': if (await call('adminWarn', { name, text: $('aWarn').value }, `${name} will see the warning`)) $('aWarn').value = ''; break;
    case 'watch': if (await call('adminWatch', { name })) { toast(`Opening ${name}'s matches…`); setTimeout(() => window.open('./', '_blank'), 400); } break;
    case 'role': await call('adminSetRole', { name, role: $('aRole').value }, 'Role saved'); break;
    case 'delete':
      if ($('aDelName').value.trim() !== name) { toast(`Type ${name} to confirm`, true); break; }
      if (confirm(`Delete ${name}'s account and everything on it? This can't be undone.`) && await call('adminDeleteAccount', { name, confirm: name }, `${name} was deleted`)) { focusName = ''; }
      break;
  }
  b.disabled = false;
  render();
});

// ---------- flags ----------
let fTab = 'open';
function renderFlags() {
  document.querySelectorAll('#fTabs [data-t]').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.t === fTab));
  for (const k of ['open', 'closed', 'repeat', 'bugs']) $('f' + k[0]!.toUpperCase() + k.slice(1)).hidden = k !== fTab;
  const open = openCases();
  const byWho = new Map<string, any[]>();
  for (const c of open) byWho.set(c.target, [...(byWho.get(c.target) ?? []), c]);
  const closed = closedGroups();
  const before = (who: string) => closed.filter(g => g[0].target === who).length;
  const players = new Map(rows(conn.db.adminPlayers).map(p => [p.name, p]));
  $('nOpen').textContent = byWho.size ? String(byWho.size) : '';
  $('nBugs').textContent = rows(conn.db.adminBugs).length ? String(rows(conn.db.adminBugs).length) : '';
  if (fTab === 'open') {
    const list = Array.from(byWho.entries()).sort((a, b) => b[1].length + before(b[0]) * 2 - (a[1].length + before(a[0]) * 2));
    setHtml($('fOpen'), list.length ? list.map(([who, cs]) => {
      const p = players.get(who), reps = cs.filter(c => c.kind === 'report'), auto = cs.filter(c => c.kind === 'auto'), bf = before(who);
      const hot = reps.length >= 3 || bf > 0;
      const info = p ? ` · ${tierOf(p.rating).name} ${p.rating} · ${fmt(p.wins + p.losses + p.draws)} matches · joined ${ago(ms(p.createdAt))}${p.isGuest ? ' · guest' : ''}` : '';
      return `<div class="case${hot ? ' hot' : ''}">
        <div class="ch"><b>${esc(who)}</b><span class="who">${info}</span><span class="r">${reps.length ? `<span class="pill p-red">${reps.length} report${reps.length === 1 ? '' : 's'}</span>` : ''}${auto.length ? '<span class="pill p-flag">auto-flag</span>' : ''}${bf ? `<span class="pill p-flag">flagged before ×${bf}</span>` : ''}${p && suspended(p) ? '<span class="pill p-ban">suspended</span>' : ''}${p && muted(p) ? '<span class="pill p-mute">muted</span>' : ''}</span></div>
        <div class="row">${reps.length ? reasonChips(reps) : ''}${auto.length ? reasonChips(auto) : ''}</div>
        ${reps.length ? `<div class="who">${reps.sort((a, b) => Number(b.at - a.at)).slice(0, 6).map(r => `<b>${esc(r.by)}</b> · ${esc(r.reason)} · ${ago(ms(r.at))}`).join('<br>')}</div>` : '<div class="who">Left a lot of matches early. No reports.</div>'}
        ${reps.filter(r => r.chat).slice(0, 2).map(r => `<details><summary>Chat when ${esc(r.by)} reported (${esc(r.reason)})</summary><pre class="chat">${esc(r.chat)}</pre></details>`).join('')}
        <div class="row"><button class="btn sm" data-open="${esc(who)}" data-tab="hist" type="button">Open profile</button>
          <button class="btn sm" data-q="mute" data-who="${esc(who)}" type="button">Mute chat 24 h</button>
          <button class="btn sm bad" data-q="suspend" data-who="${esc(who)}" type="button">Suspend 24 h</button>
          <button class="btn sm" data-q="warn" data-who="${esc(who)}" type="button">Warn…</button></div>
        <div class="row">${outcomeSel('fo:' + who)}<input data-v="fn:${esc(who)}" value="${fv('fn:' + who)}" placeholder="Note: what you did and why" style="flex:1;min-width:160px"><button class="btn sm go" data-q="closeCase" data-who="${esc(who)}" type="button">Close case</button></div>
      </div>`;
    }).join('') : '<div class="empty">No open flags. Nice and quiet.</div>');
  } else if (fTab === 'closed') {
    table('tClosed', [
      { k: 'p', label: 'Player', html: g => `<b>${esc(g[0].target)}</b>`, sort: g => g[0].target.toLowerCase() },
      { k: 'f', label: 'Flagged for', html: g => `<span style="white-space:normal">${countReasons(g).map(([r, n]) => esc(r) + (n > 1 ? ` ×${n}` : '')).join(', ')}${g[0].kind === 'report' ? ` <span class="mono">by ${esc(Array.from(new Set(g.map((x: any) => x.by))).join(', '))}</span>` : ' <span class="mono">auto</span>'}</span>` },
      { k: 'o', label: 'Outcome', html: g => outcomePill(g[0].outcome), sort: g => g[0].outcome },
      { k: 'n', label: 'Note', html: g => `<span style="white-space:normal">${esc(g[0].note)}</span>` },
      { k: 'b', label: 'Closed by', html: g => esc(g[0].closedBy), sort: g => g[0].closedBy },
      { k: 'w', label: 'When', html: g => dateTime(ms(g[0].closedAt)), sort: g => Number(g[0].closedAt) },
    ], closed, { rowAttr: g => `class="click" data-open="${esc(g[0].target)}" data-tab="hist"`, empty: 'No closed cases yet' });
  } else if (fTab === 'repeat') {
    const who = new Set([...closed.map(g => g[0].target), ...byWho.keys()]);
    const rep = Array.from(who).map(n => {
      const gs = closed.filter(g => g[0].target === n);
      const all = [...gs.flat(), ...(byWho.get(n) ?? [])];
      return { n, times: gs.length + (byWho.has(n) ? 1 : 0), openNow: byWho.has(n), last: gs[0], all };
    }).filter(r => r.times >= 2).sort((a, b) => b.times - a.times);
    table('tRepeat', [
      { k: 'p', label: 'Player', html: r => `<b>${esc(r.n)}</b>`, sort: r => r.n.toLowerCase() },
      { k: 't', label: 'Times flagged', html: r => `<b>${r.times}</b>`, sort: r => r.times },
      { k: 'o', label: 'Open now', html: r => (r.openNow ? '<span class="pill p-red">open</span>' : '–') },
      { k: 'l', label: 'Last outcome', html: r => (r.last ? `${outcomePill(r.last[0].outcome)} <span class="mono">${dateStr(ms(r.last[0].closedAt))}</span>` : '–') },
      { k: 'r', label: 'For', html: r => `<span style="white-space:normal">${countReasons(r.all).map(([x, n]) => esc(x) + (n > 1 ? ` ×${n}` : '')).join(', ')}</span>` },
    ], rep, { rowAttr: r => `class="click" data-open="${esc(r.n)}" data-tab="hist"`, empty: 'Nobody has been flagged more than once' });
  } else {
    const bugs = rows(conn.db.adminBugs).sort((a, b) => (a.id < b.id ? 1 : -1));
    table('tBugs', [
      { k: 'at', label: 'When', html: b => dateTime(ms(b.at)) },
      { k: 'n', label: 'From', html: b => `${esc(b.name)}<br><span class="mono">v${esc(b.version)}</span>` },
      { k: 't', label: 'What happened', html: b => `<div style="white-space:normal;min-width:200px">${esc(b.text)}</div><span class="mono" title="${esc(b.device)}">${esc(b.device.slice(0, 60))}…</span>` },
      { k: 'x', label: '', html: b => `<button class="btn sm" data-q="bug" data-id="${b.id}" type="button">Done</button>` },
    ], bugs, { empty: 'No bug reports' });
  }
}
$('fTabs').addEventListener('click', (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-t]') as HTMLElement | null;
  if (!b) return;
  fTab = b.dataset.t!;
  renderFlags();
});
$('fCsv').onclick = () => {
  if (fTab === 'open') downloadCsv('open-flags', [['Player', 'Kind', 'Reason', 'By', 'When'], ...openCases().map(c => [c.target, c.kind, c.reason, c.by, new Date(ms(c.at)).toISOString()])]);
  else if (fTab === 'closed') downloadCsv('closed-cases', [['Player', 'Kind', 'Reason', 'By', 'Flagged', 'Outcome', 'Note', 'Closed by', 'Closed'],
    ...rows(conn.db.adminCases).filter(c => c.status === 'closed').map(c => [c.target, c.kind, c.reason, c.by, new Date(ms(c.at)).toISOString(), c.outcome, c.note, c.closedBy, new Date(ms(c.closedAt)).toISOString()])]);
  else tableCsv(fTab === 'repeat' ? 'tRepeat' : 'tBugs');
};
document.addEventListener('click', async (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-q]') as HTMLElement | null;
  if (!b) return;
  const q = b.dataset.q, who = b.dataset.who!;
  if (q === 'suspend') await call('adminSuspend', { name: who, hours: 24, reason: 'Reported by other players' }, `${who} suspended for 24 hours`);
  else if (q === 'mute') await call('adminMute', { name: who, hours: 24 }, `${who}'s chat is muted for 24 hours`);
  else if (q === 'warn') { const text = prompt(`The warning ${who} will see next time they open the game:`, 'Please keep it friendly. More reports can lead to a suspension.'); if (text) await call('adminWarn', { name: who, text }, `${who} will see the warning`); }
  else if (q === 'closeCase') { if (await call('adminCloseCase', { name: who, outcome: formVals['fo:' + who] ?? 'No action', note: String(formVals['fn:' + who] || '') }, `${who}'s case is closed`)) { delete formVals['fo:' + who]; delete formVals['fn:' + who]; } }
  else if (q === 'bug') await call('adminDismiss', { kind: 'bug', id: BigInt(b.dataset.id!) }, 'Closed');
  render();
});

// ---------- economy ----------
const saleItems = ITEMS.filter(i => i.price !== undefined);
/** Options grouped by kind, so two items with the same name (a Neon card style and a Neon aura) can't be confused. */
function groupedOpts(list: typeof ITEMS, sel = '') {
  const kinds = Array.from(new Set(list.map(i => i.kind)));
  return kinds.map(k => `<optgroup label="${esc(KIND_LABEL[k])}">${list.filter(i => i.kind === k)
    .map(i => `<option value="${i.id}"${i.id === sel ? ' selected' : ''}>${esc(nameOf(i.id))}</option>`).join('')}</optgroup>`).join('');
}
const itemOpts = (blank: string) => `<option value="">${blank}</option>` + groupedOpts(ITEMS.filter(i => i.key !== ''));
$('giftItem').innerHTML = itemOpts('No item');
function renderEconomy() {
  const d30 = lastDays(30), t = d30[d30.length - 1]!;
  const s = rows(conn.db.adminSummary)[0] || {};
  const tile = (v: any, l: string) => `<div class="tile"><b>${fmt(v ?? 0)}</b><small>${l}</small></div>`;
  const week = d30.slice(-7);
  $('ecoKpis').innerHTML = tile(t.coinsEarned, 'Coins earned today') + tile(t.coinsSpent, 'Coins spent today') + tile(t.sales, 'Items sold today')
    + tile(week.reduce((n, d) => n + d.sales, 0), 'Items sold this week') + tile(s.coinsInWallets, 'Coins in all wallets');
  $('chCoins').innerHTML = barChart(d30.map(d => dayLabel(d.day)), [{ color: '#ffc83d', values: d30.map(d => Number(d.coinsEarned)) }, { color: '#ff7ac0', values: d30.map(d => Number(d.coinsSpent)) }]);
  table('tSales', [
    { k: 'item', label: 'Item', html: r => `${esc(nameOf(r.item))} <span class="mono">${esc(KIND_LABEL[ITEM.get(r.item)?.kind as keyof typeof KIND_LABEL] || '')}</span>`, sort: r => nameOf(r.item) },
    { k: 'sold', label: 'Sold', html: r => fmt(r.sold), sort: r => r.sold },
    { k: 'w', label: 'Last 7 days', html: r => fmt(r.last7), sort: r => r.last7 },
    { k: 'd', label: 'On deal day', html: r => fmt(r.onDeal), sort: r => r.onDeal },
    { k: 'p', label: 'Price', html: r => fmt(ITEM.get(r.item)?.price ?? 0), sort: r => ITEM.get(r.item)?.price ?? 0 },
  ], sortState.tSales ? rows(conn.db.adminSales) : rows(conn.db.adminSales).sort((a, b) => b.sold - a.sold), { empty: 'Nothing sold yet' });
  // deals for the week
  const deals = rows(conn.db.adminDeals).sort((a, b) => a.daysFromToday - b.daysFromToday);
  const html = deals.map(d => `<div class="dd"><b>${d.daysFromToday === 0 ? 'Today' : d.daysFromToday === 1 ? 'Tomorrow' : dayLabel(today() + d.daysFromToday)}</b>`
    + `<select data-deal="${d.daysFromToday}">${groupedOpts(saleItems, d.item)}</select>`
    + `<span class="pk">${d.picked ? 'Picked by you · <a href="#" data-auto="' + d.daysFromToday + '">undo</a>' : 'Automatic'}</span></div>`).join('');
  if ($('dealDays').dataset.h !== html && !$('dealDays').contains(document.activeElement)) { $('dealDays').innerHTML = html; $('dealDays').dataset.h = html; }
  // event
  const info = rows(conn.db.serverInfo)[0];
  const evOn = info && info.eventName && Number(info.eventEndsAt / 1000n) > Date.now();
  const starts = info ? Number(info.eventStartsAt / 1000n) : 0;
  $('evNow').innerHTML = evOn ? `<b class="up">${esc(info.eventName)}</b>: coins ×${info.eventCoinPct / 100}, XP ×${info.eventXpPct / 100} · ${starts > Date.now() ? `starts ${new Date(starts).toLocaleString()}` : 'running now'} · ends ${new Date(Number(info.eventEndsAt / 1000n)).toLocaleString()}` : 'No event running.';
}
$('dealDays').addEventListener('change', (e: Event) => {
  const s = e.target as HTMLSelectElement;
  if (s.dataset.deal) call('adminSetDeal', { daysFromToday: Number(s.dataset.deal), item: s.value }, 'Deal saved');
});
$('dealDays').addEventListener('click', (e: Event) => {
  const a = (e.target as HTMLElement).closest('[data-auto]') as HTMLElement | null;
  if (a) { e.preventDefault(); call('adminSetDeal', { daysFromToday: Number(a.dataset.auto), item: '' }, 'Back to the automatic deal'); }
});
$('evGo').onclick = () => {
  const name = $('evName').value.trim() || 'Bonus event';
  call('adminEvent', { name, coinPct: Number($('evCoins').value), xpPct: Number($('evXp').value), hours: Number($('evHours').value), startInHours: Number($('evStart').value) }, `${name} is set`);
};
$('evStop').onclick = () => call('adminEvent', { name: '', coinPct: 100, xpPct: 100, hours: 0, startInHours: 0 }, 'Event stopped');
$('giftGo').onclick = async () => {
  const coins = Math.max(0, Math.min(10000, Number($('giftCoins').value) || 0)), item = $('giftItem').value;
  if (!coins && !item) { toast('Enter coins or pick an item', true); return; }
  const what = [coins ? `${coins} coins` : '', item ? nameOf(item) : ''].filter(Boolean).join(' and ');
  if (!confirm(`Give every player ${what}?`)) return;
  if (await call('adminGiftAll', { coins, item }, `Everyone got ${what}`)) { $('giftCoins').value = ''; $('giftItem').value = ''; }
};

// ---------- live ----------
function renderLive() {
  const live = rows(conn.db.adminLive);
  $('liveSub').textContent = `${live.length} playing`;
  table('tLive', [
    { k: 'm', label: 'Type', html: g => MODE[g.mode] || g.mode, sort: g => g.mode },
    { k: 'p', label: 'Players', html: g => `<b>${esc(g.name0)}</b> vs <b>${esc(g.name1)}</b>` },
    { k: 's', label: 'Score', html: g => `${g.score0}–${g.score1}` },
    { k: 'r', label: 'Round', html: g => `${g.round} / 10 <span class="mono">${g.phase}</span>`, sort: g => g.round },
    { k: 'w', label: '', html: g => `<button class="btn sm" data-watch="${esc(g.name0)}" type="button">Watch</button>` },
  ], live, { empty: 'No matches being played right now' });
  const info = rows(conn.db.serverInfo)[0];
  const ends = info ? Number(info.noticeEndsAt / 1000n) : 0;
  const on = info && (info.message || info.maintenance) && (!ends || ends > Date.now());
  $('noticeNow').innerHTML = on ? `Showing now: ${info.maintenance ? '<b class="down">[maintenance]</b> ' : ''}${esc(info.message)}${info.backAt ? ` · back ${new Date(Number(info.backAt / 1000n)).toLocaleTimeString()}` : ''}${ends ? ` · hides ${new Date(ends).toLocaleString()}` : ''}` : 'No notice showing.';
}
document.addEventListener('click', async (e: Event) => {
  const b = (e.target as HTMLElement).closest('[data-watch]') as HTMLElement | null;
  if (b && await call('adminWatch', { name: b.dataset.watch })) { toast('Opening the match…'); setTimeout(() => window.open('./', '_blank'), 400); }
});
$('nGo').onclick = () => call('adminNotice', { maintenance: $('nMaint').checked, message: $('nMsg').value, backInMinutes: Number($('nBack').value), hideAfterHours: Number($('nHide').value) }, 'Notice is showing');
$('nClear').onclick = () => { $('nMaint').checked = false; call('adminNotice', { maintenance: false, message: '', backInMinutes: 0, hideAfterHours: 0 }, 'Notice removed'); };

// ---------- team and log ----------
function renderTeam() {
  table('tStaff', [
    { k: 'n', label: 'Name', html: s => `<b>${esc(s.name)}</b>`, sort: s => s.name },
    { k: 'r', label: 'Role', html: s => `<span class="pill p-${s.role}">${s.role === 'admin' ? 'Admin' : 'Moderator'}</span>${s.fixed ? '<span class="mono">set in config.ts</span>' : ''}` },
    { k: 'o', label: '', html: s => (s.online ? '<span class="pill p-on">online</span>' : '') },
    { k: 'x', label: '', html: s => (!s.fixed && isAdminMe() ? `<button class="btn sm" data-open="${esc(s.name)}" type="button">Change</button>` : '') },
  ], rows(conn.db.adminStaff));
}
function renderLog() {
  table('tLog', [
    { k: 'at', label: 'When', html: l => `${new Date(ms(l.at)).toLocaleString()}`, sort: l => ms(l.at) },
    { k: 'by', label: 'Who', html: l => esc(l.by), sort: l => l.by },
    { k: 'a', label: 'Did', html: l => `<b>${esc(l.action)}</b>`, sort: l => l.action },
    { k: 't', label: 'To', html: l => esc(l.target) },
    { k: 'd', label: 'Details', html: l => `<span style="white-space:normal">${esc(l.detail)}</span>` },
  ], rows(conn.db.adminLogView).sort((a, b) => ms(b.at) - ms(a.at)), { empty: 'Nothing yet' });
}

setInterval(() => { if (me && me.isMod && (section === 'overview' || section === 'live')) render(); }, 30000);
start();
