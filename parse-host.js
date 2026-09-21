'use strict';
/* ============================================================
   Salesboard — parse-host.js（主进程侧的解析子进程宿主，2026-09-15 里程碑 6）
   run(engine, progress, fn)：
     ① engine.uncachedFiles() 找出缓存未命中的文件
     ② 有 → fork parse-worker.js 逐个解析进缓存（进度转发给渲染层，带 worker:true）
     ③ 再执行 fn()（原来的 engine.open / engine.refresh）：此时全部命中缓存，主进程只做合并建仓
   取消：cancel() kill 子进程 → run 返回 engine.meta() + {canceled:true}，引擎里的旧数据原样保留。
   子进程异常退出（非取消）→ 记日志后照常走 fn()，主进程按老路径解析（行为与改造前完全一致）。
   ============================================================ */
const path = require('path');
let electron = null; try { electron = require('electron'); } catch (e) { electron = null; }
let logger = null;
let active = null;          // { w, canceled }
let last = null;            // 最近一次子进程解析的统计（诊断用）

function fork() {
  const script = path.join(__dirname, 'parse-worker.js');
  if (electron && electron.utilityProcess && typeof electron.utilityProcess.fork === 'function') {
    const c = electron.utilityProcess.fork(script, [], { serviceName: 'sb-parse-worker' });
    return { kind: 'utility', on: (ev, fn) => c.on(ev, fn), post: (m) => c.postMessage(m), kill: () => { try { c.kill(); } catch (e) {} } };
  }
  const cp = require('child_process');
  const c = cp.fork(script, [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  return { kind: 'child', on: (ev, fn) => c.on(ev, fn), post: (m) => c.send(m), kill: () => { try { c.kill(); } catch (e) {} } };
}

function preParse(engine, progress) {
  return new Promise((resolve, reject) => {
    let files = [];
    try { files = engine.uncachedFiles(); } catch (e) { return resolve({ n: 0, skipped: 'scan: ' + e }); }
    if (!files.length) return resolve({ n: 0 });
    let w;
    try { w = fork(); } catch (e) { return resolve({ n: 0, skipped: 'fork: ' + e, fallback: true }); }
    const me = { w, canceled: false }; active = me;
    const t0 = Date.now(); let parsed = 0; const errors = []; let settled = false;
    const settle = (fn, v) => { if (settled) return; settled = true; if (active === me) active = null; fn(v); };
    w.on('message', (m) => {
      if (!m || settled) return;
      if (m.type === 'file') { if (progress) progress({ phase: 'file', i: m.i, n: m.n, name: m.name, worker: true }); }
      else if (m.type === 'parsed') parsed++;
      else if (m.type === 'error') errors.push(m.name + ': ' + String(m.error).split('\n')[0]);
      else if (m.type === 'fatal') { errors.push('fatal: ' + String(m.error).split('\n')[0]); w.kill(); settle(resolve, { n: files.length, parsed, errors, ms: Date.now() - t0, fallback: true }); }
      else if (m.type === 'done') { w.kill(); settle(resolve, { n: files.length, parsed, errors, ms: Date.now() - t0, kind: w.kind }); }
    });
    w.on('exit', (code) => {
      if (settled) return;
      if (me.canceled) settle(reject, Object.assign(new Error('canceled'), { canceled: true }));
      else settle(resolve, { n: files.length, parsed, errors: errors.concat(['worker exit ' + code]), ms: Date.now() - t0, fallback: true });
    });
    try { w.post({ type: 'parse', userDir: engine.dir, files }); }
    catch (e) { w.kill(); settle(resolve, { n: files.length, parsed: 0, errors: ['post: ' + e], fallback: true }); }
  });
}

async function run(engine, progress, fn) {
  try {
    const r = await preParse(engine, progress);
    last = Object.assign({ at: Date.now() }, r);
    if (logger) {
      if (r.n) logger.info('parse worker', { files: r.n, parsed: r.parsed, ms: r.ms, kind: r.kind || null, errors: (r.errors || []).length, fallback: !!r.fallback });
      if (r.errors && r.errors.length) logger.warn('parse worker errors (主进程将按老路径重解这些文件)', { errors: r.errors.slice(0, 10) });
    }
  } catch (e) {
    if (e && e.canceled) { if (logger) logger.info('parse canceled by user'); return Object.assign(engine.meta(), { canceled: true }); }
    throw e;
  }
  return fn();
}

/* 整条 refresh 挪进子进程（2026-09-21）：子进程解析未缓存文件 + 合并去重 + 建仓 + 写快照，
   主进程只 engine.reloadFromSnapshot() 把快照装回（定型数组直接读，毫秒级）——主进程从此不再被合并阶段锁住。
   取消（任意阶段）= kill 子进程 → 返回 engine.meta()+{canceled:true}，主进程旧数据原样保留（装快照在 refreshDone 之后才发生）。
   子进程起不来 / 异常退出 / 快照签名对不上 → 记日志后退回主进程老路径 engine.refresh（行为与改造前一致）。 */
function runRefresh(engine, progress) {
  return new Promise((resolve) => {
    let w;
    try { w = fork(); } catch (e) { return fallback('fork: ' + e); }
    const me = { w, canceled: false }; active = me;
    const t0 = Date.now(); let settled = false; let doneEv = null;
    const settle = (v) => { if (settled) return; settled = true; if (active === me) active = null; resolve(v); };
    async function fallback(why) {
      if (settled) return;
      if (logger) logger.warn('refresh worker fallback → 主进程老路径', { why: String(why).slice(0, 300) });
      last = { at: Date.now(), mode: 'refresh', fallback: true, why: String(why).slice(0, 120), ms: Date.now() - t0 };
      try { settle(await engine.refresh(null, progress)); } catch (e) { settle({ error: String((e && e.message) || e) }); }
    }
    w.on('message', (m) => {
      if (!m || settled) return;
      if (m.type === 'progress') {
        const d = m.d || {};
        if (d.phase === 'done') { doneEv = d; return; }            // done 要等主进程装完快照再发，否则渲染层会拿到旧数据重绘
        if (progress) progress(Object.assign({}, d, { worker: true }));
      } else if (m.type === 'refreshDone') {
        w.kill();
        let meta = null;
        try { meta = engine.reloadFromSnapshot(); } catch (e) { meta = null; }
        if (!meta) return fallback('snapshot 未命中（文件在刷新中被改动？）');
        last = { at: Date.now(), mode: 'refresh', kind: w.kind, parsed: m.parsedCount || 0, records: m.records || 0, ms: Date.now() - t0, timing: m.timing || null, fallback: false };
        if (logger) logger.info('refresh worker', last);
        if (progress && doneEv) progress(Object.assign({}, doneEv, { worker: true }));
        settle(Object.assign(meta, { parsedCount: m.parsedCount || 0, timing: m.timing || null }));
      } else if (m.type === 'fatal') { w.kill(); fallback('worker fatal: ' + String(m.error).split('\n')[0]); }
    });
    w.on('exit', (code) => {
      if (settled) return;
      if (me.canceled) { if (logger) logger.info('refresh canceled by user'); settle(Object.assign(engine.meta(), { canceled: true })); }
      else fallback('worker exit ' + code);
    });
    try { w.post({ type: 'refresh', userDir: engine.dir }); }
    catch (e) { w.kill(); fallback('post: ' + e); }
  });
}

function cancel() {
  if (!active) return { ok: false, idle: true };
  active.canceled = true; active.w.kill();
  return { ok: true };
}

module.exports = { run, runRefresh, cancel, preParse, init: (o) => { logger = (o && o.logger) || null; }, status: () => ({ busy: !!active, last }) };
