'use strict';
/* ============================================================
   Salesboard — parse-worker.js（解析子进程，2026-09-15 里程碑 6）
   主进程解析大 xlsx 会把窗口卡成「无响应」，且无法取消。这里把**逐文件解析**挪到子进程：
     · 用的是同一份 engine-core.js 的 Engine._getFileRows —— 解析逻辑一个字节没动，
       产物就是原来那份 userData/cache/<md5>.json（主进程随后 refresh 时命中缓存，不再解析）
     · 每个文件开始前发一条 {type:'file'} 进度；全部完成发 {type:'done'}
     · 取消 = 主进程直接 kill 本进程；已写完的缓存文件保留，没写完的（.json 由 writeFileSync 一次写出）不会半截
   两种宿主都能跑：Electron utilityProcess（process.parentPort）与 Node child_process.fork（process.send），
   后者供 scripts/worker-parse.test.js 在纯 Node 下做字节级比对。
   2026-09-21 追加 {type:'refresh'}：整条 refresh（读缓存 + 合并去重 + 建仓 + 写快照）都在本进程跑，
   主进程只 reloadFromSnapshot() 装回——用户反馈「合并去重特别久像卡住」：那一步原来在主进程同步跑，
   数据大时窗口冻住几十秒。进度原样转发（{type:'progress', d}），完成发 {type:'refreshDone'}。
   ============================================================ */
const { Engine } = require('./engine-core.js');

const port = process.parentPort || null;
const send = (m) => { try { if (port) port.postMessage(m); else if (process.send) process.send(m); } catch (e) {} };
const onMessage = (fn) => { if (port) port.on('message', (e) => fn(e && e.data)); else process.on('message', fn); };

async function doRefresh(msg) {
  let eng;
  try { eng = new Engine(msg.userDir); }
  catch (e) { send({ type: 'fatal', error: String(e && e.stack || e) }); return; }
  try {
    const meta = await eng.refresh(null, d => send({ type: 'progress', d }));
    send({ type: 'refreshDone', records: meta.records || 0, parsedCount: meta.parsedCount || 0, timing: meta.timing || null });
  } catch (e) { send({ type: 'fatal', error: String(e && e.stack || e) }); }
}

onMessage((msg) => {
  if (!msg) return;
  if (msg.type === 'refresh') { doRefresh(msg); return; }
  if (msg.type !== 'parse') return;
  let eng;
  try { eng = new Engine(msg.userDir); }
  catch (e) { send({ type: 'fatal', error: String(e && e.stack || e) }); return; }
  const files = Array.isArray(msg.files) ? msg.files : [];
  let i = 0;
  const next = () => {
    if (i >= files.length) { send({ type: 'done', n: files.length }); return; }
    const fi = files[i++];
    send({ type: 'file', i, n: files.length, name: fi.name });
    try {
      const r = eng._getFileRows(fi);
      send({ type: 'parsed', i, name: fi.name, kind: r.kind, rows: (r.rows || []).length, cached: !!r.cached });
    } catch (e) {
      send({ type: 'error', i, name: fi.name, error: String(e && e.stack || e) });
    }
    setImmediate(next);   // 让 IPC 消息先 flush，进度才是实时的
  };
  next();
});
