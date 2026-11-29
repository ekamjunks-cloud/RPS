// Load test: many fake players play real matches against the LOCAL test server, and we measure how long each
// server action takes. Never point this at the live server.
//   npx vite-node scripts/loadtest.ts -- 200 120     (200 players for 120 seconds)
import { DbConnection, tables } from '../src/module_bindings';

const PLAYERS = Number(process.argv[2] || 100);
const SECONDS = Number(process.argv[3] || 90);
const HOST = 'http://127.0.0.1:3000', DB = process.env.LOAD_DB || 'rps10';
if (!/127\.0\.0\.1|localhost/.test(HOST)) throw new Error('local test server only');

const times: Record<string, number[]> = {};
const errors: Record<string, number> = {};
let matchesDone = 0, connected = 0;
const first = <T,>(it: Iterable<T>) => { for (const x of it) return x; return undefined; };

function bot(n: number): Promise<DbConnection> {
  return new Promise(resolve => {
    let busy = false, lastGame = '', counted = new Set<string>();
    const call = async (name: string, args: any = {}) => {
      busy = true;
      const t0 = performance.now();
      try { await (conn.reducers as any)[name](args); (times[name] ??= []).push(performance.now() - t0); }
      catch (e: any) { const k = `${name}: ${String(e?.message || e).replace(/^.*?Error:\s*/, '').slice(0, 60)}`; errors[k] = (errors[k] ?? 0) + 1; }
      busy = false;
      setTimeout(step, 0);
    };
    const step = () => {
      if (busy || stopping) return;
      const me: any = first(conn.db.myPlayer.iter());
      if (!me) return;
      const g: any = first(conn.db.myMatch.iter());
      if (!me.tutorialDone) return void call('finishTutorial');
      if (!g || g.over) {
        if (g && g.over && !counted.has(String(g.gameId))) { counted.add(String(g.gameId)); matchesDone++; }
        if (g) return void call('leaveGame');
        if (!me.practiceDone) return void call('startPractice');
        if (me.waiting === '') return void call(n % 2 ? 'joinQueue' : 'joinCasual'); // half ranked, half unranked
        return;
      }
      lastGame = String(g.gameId);
      if (g.phase === 'prep' && !g.youReady) return void call('ready');
      if (g.phase === 'pick' && !g.youLocked) {
        if (g.youSel === 0n) {
          const hand: any[] = Array.from(conn.db.myMatchHand.iter());
          const c = hand[Math.floor(Math.random() * hand.length)];
          if (c) return void call('selectCard', { cardId: c.id });
        } else return void call('lockIn');
      }
    };
    void lastGame;
    const conn: DbConnection = DbConnection.builder().withUri(HOST).withDatabaseName(DB)
      .onConnect(c => {
        connected++;
        c.subscriptionBuilder().onApplied(() => { resolve(c); step(); })
          .subscribe([tables.myPlayer, tables.myMatch, tables.myMatchHand]);
      })
      .onConnectError((_c, e) => { errors['connect: ' + String(e)] = (errors['connect: ' + String(e)] ?? 0) + 1; resolve(conn); })
      .build();
    for (const t of [conn.db.myPlayer, conn.db.myMatch, conn.db.myMatchHand] as any[]) { t.onInsert(step); t.onDelete(step); if (t.onUpdate) t.onUpdate(step); }

  });
}

let stopping = false;
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))]! : 0; };
const report = () => {
  const all = Object.values(times).flat();
  console.log(`\n${PLAYERS} players, ${connected} connected, ${matchesDone} matches finished, ${all.length} actions`);
  console.log('action'.padEnd(16), 'count'.padStart(6), 'median'.padStart(9), 'p95'.padStart(9), 'max'.padStart(9), '(ms)');
  for (const [k, v] of Object.entries(times).sort()) console.log(k.padEnd(16), String(v.length).padStart(6), pct(v, 0.5).toFixed(0).padStart(9), pct(v, 0.95).toFixed(0).padStart(9), Math.max(...v).toFixed(0).padStart(9));
  const errs = Object.entries(errors);
  console.log(errs.length ? '\nRefused or failed:\n' + errs.map(([k, v]) => `  ${v} × ${k}`).join('\n') : '\nNo errors.');
};

const conns: DbConnection[] = [];
const t0 = Date.now();
for (let i = 0; i < PLAYERS; i++) {
  conns.push(await bot(i));
  if (i % 25 === 24) { await new Promise(r => setTimeout(r, 200)); if (i % 100 === 99) console.log(`  connected ${i + 1} in ${((Date.now() - t0) / 1000).toFixed(1)}s`); }
}
console.log(`${PLAYERS} players connected in ${((Date.now() - t0) / 1000).toFixed(1)}s, playing for ${SECONDS}s…`);
const tick = setInterval(() => console.log(`  ${Math.round((Date.now() - t0) / 1000)}s: ${matchesDone} matches finished`), 15000);
await new Promise(r => setTimeout(r, SECONDS * 1000));
stopping = true;
clearInterval(tick);
report();
for (const c of conns) { try { c.disconnect(); } catch { /* already gone */ } }
setTimeout(() => process.exit(0), 500);
