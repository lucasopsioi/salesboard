// app/logger.test.js — 主进程日志：按日文件、密钥打码、tail、prune、IPC 计时包装、崩溃捕获
const fs = require('fs'), path = require('path'), os = require('os');
const L = require('../logger.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 300) : '')); if (!c) f++; };
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-log-'));
  const lg = L.createLogger(dir);
  lg.info('hello', { a: 1, dsKey: 'sk-secret', nested: { token: 'x', b: 2 }, long: 'x'.repeat(200), arr: [1, 2, 3] });
  lg.error('boom', undefined, 'renderer');
  await lg.flush();
  const txt = fs.readFileSync(lg.file(), 'utf8'); const recs = txt.trim().split('\n').map(l => JSON.parse(l));
  ok('L1 每行一条 JSON，字段齐', recs.length === 2 && recs[0].lvl === 'info' && recs[0].src === 'main' && recs[1].src === 'renderer' && /^\d{4}-\d\d-\d\dT/.test(recs[0].ts), recs);
  ok('L2 密钥字段打码、长串只记长度、短数组原样长数组只记长度', recs[0].data.dsKey === '***' && recs[0].data.nested === 'obj(2)' && recs[0].data.long === 'str(200)' && JSON.stringify(recs[0].data.arr) === '[1,2,3]' && recs[0].data.a === 1, recs[0].data);
  // 旧文件 prune
  fs.writeFileSync(path.join(dir, 'sb-2020-01-01.log'), '{}\n'); fs.writeFileSync(path.join(dir, 'sb-2020-01-02.log'), '{}\n');
  ok('L3 prune 只删过期文件', lg.prune(14) === 2 && lg.files().length === 1);
  lg.warn('w1'); lg.info('i1'); lg.error('e1'); await lg.flush();
  const tail = lg.tail(10);
  ok('L4 tail 默认只取 warn/error 且倒序', tail.length === 3 && tail[0].msg === 'e1' && tail[1].msg === 'w1' && tail[2].msg === 'boom', tail.map(t => t.msg));
  // IPC 包装
  const handlers = {}; const fakeIpc = { handle: (ch, fn) => { handlers[ch] = fn; } };
  const fakeProc = { on: () => {} };
  L.install(lg, { ipcMain: fakeIpc, process: fakeProc, slowMs: 30 });
  fakeIpc.handle('fast', async () => ({ ok: 1 }));
  fakeIpc.handle('slow', async () => { await new Promise(r => setTimeout(r, 60)); return { ok: 1 }; });
  fakeIpc.handle('bad', async () => { throw new Error('kaboom'); });
  fakeIpc.handle('softErr', async () => ({ error: 'nope' }));
  await handlers.fast({}, { dsKey: 'k' }); await handlers.slow({}, 1); await handlers.softErr({});
  let threw = false; try { await handlers.bad({}, 'x'); } catch (e) { threw = true; }
  await lg.flush();
  const t2 = lg.tail(20, ['warn', 'error']).map(r => r.msg);
  ok('L5 IPC：慢调用记 warn 带耗时、抛错记 error 并原样抛出、返回 {error} 记 warn、快调用不记', threw && t2.some(m => /ipc slow slow \d+ms/.test(m)) && t2.some(m => /ipc bad threw: Error: kaboom/.test(m)) && t2.some(m => /ipc softErr returned error: nope/.test(m)) && !t2.some(m => /fast/.test(m)), t2);
  ok('L6 IPC 参数只记形状且密钥打码', (() => { const r = lg.tail(20).find(x => /ipc bad/.test(x.msg)); return r && r.data && r.data.ms >= 0 && r.data.args && r.data.args[0] === 'x'; })());
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
  console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
})();
