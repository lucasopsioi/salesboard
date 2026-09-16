'use strict';
/* ============================================================
   Salesboard — logger.js（主进程日志，2026-09-15 可观测性）
   · userData/logs/sb-YYYY-MM-DD.log，每行一条 JSON：{ts, lvl, src, msg, data}
   · 只保留最近 KEEP_DAYS 天；写失败静默（日志不能把主流程拖死）
   · install(app, ipcMain)：接管 uncaughtException / unhandledRejection，
     给 ipcMain.handle 包一层计时（慢于 SLOW_MS 记 warn，抛错记 error 并带耗时）
   · 不记业务数据本身：IPC 只记通道名、参数摘要（键名 + 长度）、耗时；密钥字段一律打码
   纯 Node，可单测（传假的 app/ipcMain）。
   ============================================================ */
const fs = require('fs');
const path = require('path');

const KEEP_DAYS = 14;
const SLOW_MS = 500;
const SECRET_RE = /(key|token|secret|password|authorization)/i;

function dayStr(d) { const p = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }

/* 参数摘要：不带值，只带形状（键名 / 长度 / 类型），密钥打码 */
function summarize(v, depth) {
  depth = depth || 0;
  if (v == null) return v;
  if (typeof v === 'string') return v.length > 80 ? ('str(' + v.length + ')') : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.length <= 6 ? v.map(x => summarize(x, depth + 1)) : ('arr(' + v.length + ')');
  if (typeof v === 'object') {
    if (depth >= 1) return 'obj(' + Object.keys(v).length + ')';
    const o = {}; Object.keys(v).slice(0, 12).forEach(k => { o[k] = SECRET_RE.test(k) ? '***' : summarize(v[k], depth + 1); });
    return o;
  }
  return String(v);
}

function createLogger(dir) {
  let curDay = '', stream = null, failed = false;
  const ensure = () => { try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {} };
  const open = () => {
    const d = dayStr(new Date());
    if (d === curDay && stream) return stream;
    try { if (stream) stream.end(); } catch (e) {}
    curDay = d; ensure();
    try { stream = fs.createWriteStream(path.join(dir, 'sb-' + d + '.log'), { flags: 'a' }); stream.on('error', () => { failed = true; }); failed = false; }
    catch (e) { stream = null; failed = true; }
    return stream;
  };
  const write = (lvl, src, msg, data) => {
    const rec = { ts: new Date().toISOString(), lvl, src: src || 'main', msg: String(msg == null ? '' : msg).slice(0, 2000) };
    if (data !== undefined) { try { rec.data = JSON.parse(JSON.stringify(summarize(data))); } catch (e) { rec.data = String(data).slice(0, 500); } }
    const line = JSON.stringify(rec) + '\n';
    try { const s = open(); if (s && !failed) s.write(line); } catch (e) {}
    return rec;
  };
  const api = {
    dir,
    info: (msg, data, src) => write('info', src, msg, data),
    warn: (msg, data, src) => write('warn', src, msg, data),
    error: (msg, data, src) => write('error', src, msg, data),
    log: (lvl, src, msg, data) => write(/^(info|warn|error|debug)$/.test(lvl) ? lvl : 'info', src, msg, data),
    file: () => path.join(dir, 'sb-' + dayStr(new Date()) + '.log'),
    files: () => { try { return fs.readdirSync(dir).filter(n => /^sb-\d{4}-\d\d-\d\d\.log$/.test(n)).sort(); } catch (e) { return []; } },
    prune: (keepDays) => { const keep = keepDays || KEEP_DAYS; const cut = new Date(); cut.setDate(cut.getDate() - keep); const cutS = 'sb-' + dayStr(cut) + '.log'; let n = 0; api.files().forEach(f => { if (f < cutS) { try { fs.unlinkSync(path.join(dir, f)); n++; } catch (e) {} } }); return n; },
    /* 最近 N 条（默认只要 warn/error），倒序；给诊断卡和诊断包用 */
    tail: (n, levels) => {
      const want = levels || ['warn', 'error']; const out = [];
      const fl = api.files().slice(-3).reverse();
      for (const f of fl) { let txt = ''; try { txt = fs.readFileSync(path.join(dir, f), 'utf8'); } catch (e) { continue; }
        const lines = txt.split('\n').filter(Boolean).reverse();
        for (const ln of lines) { try { const r = JSON.parse(ln); if (want.indexOf(r.lvl) >= 0) { out.push(r); if (out.length >= (n || 50)) return out; } } catch (e) {} } }
      return out;
    },
    flush: () => new Promise(res => { try { if (stream) stream.end(() => res()); else res(); } catch (e) { res(); } stream = null; curDay = ''; }),
    summarize,
  };
  return api;
}

/* 接管主进程：崩溃捕获 + IPC 计时 */
function install(logger, opts) {
  opts = opts || {};
  const proc = opts.process || process;
  const ipcMain = opts.ipcMain;
  try {
    proc.on('uncaughtException', (e) => { logger.error('uncaughtException: ' + (e && e.stack || e), undefined, 'main'); });
    proc.on('unhandledRejection', (e) => { logger.error('unhandledRejection: ' + (e && e.stack || e), undefined, 'main'); });
  } catch (e) {}
  if (ipcMain && typeof ipcMain.handle === 'function') {
    const orig = ipcMain.handle.bind(ipcMain);
    ipcMain.handle = (channel, fn) => orig(channel, async (ev, ...args) => {
      const t0 = Date.now();
      try {
        const r = await fn(ev, ...args);
        const ms = Date.now() - t0;
        if (ms >= (opts.slowMs || SLOW_MS)) logger.warn('ipc slow ' + channel + ' ' + ms + 'ms', { args: args.map(a => summarize(a)) }, 'ipc');
        if (r && typeof r === 'object' && r.error && !opts.quietErrors) logger.warn('ipc ' + channel + ' returned error: ' + String(r.error).slice(0, 300), { ms, args: args.map(a => summarize(a)) }, 'ipc');
        return r;
      } catch (e) {
        logger.error('ipc ' + channel + ' threw: ' + (e && e.stack || e), { ms: Date.now() - t0, args: args.map(a => summarize(a)) }, 'ipc');
        throw e;
      }
    });
  }
  return logger;
}

module.exports = { createLogger, install, summarize, dayStr, KEEP_DAYS, SLOW_MS };
