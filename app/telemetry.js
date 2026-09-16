/* ============================================================
   Salesboard — telemetry.js（渲染进程错误上报 + 用户动作失败提示，2026-09-15 可观测性）
   · window.onerror / unhandledrejection → 主进程日志（api.log），带视图名
   · console.error 镜像到日志（限速：每 10 秒最多 20 条，防刷屏）
   · window.reportError(scope, err, opts)：用户触发的动作失败时用——toast 出原因 + 写日志；
     opts.silent=true 只记日志不弹。凡是导出/刷新/AI 提问失败，都走这里，别再写空 catch。
   放在所有业务脚本之前加载（index.html 第一个自有脚本）。
   ============================================================ */
(function () {
  'use strict';
  const api = () => (typeof window !== 'undefined' && window.sb) || null;
  const curView = () => { try { const v = document.querySelector('.view.active, section.view[style*="block"]'); return v ? v.id : (typeof currentView === 'function' ? currentView() : ''); } catch (e) { return ''; } };
  const msgOf = e => { if (!e) return ''; if (typeof e === 'string') return e; return (e.message || String(e)) + (e.stack ? '\n' + String(e.stack).split('\n').slice(0, 4).join('\n') : ''); };
  let bucket = 0, bucketT = 0;
  const allow = () => { const now = Date.now(); if (now - bucketT > 10000) { bucketT = now; bucket = 0; } return ++bucket <= 20; };
  const send = (lvl, msg, data) => { try { const a = api(); if (a && a.log && allow()) a.log(lvl, 'renderer', msg, Object.assign({ view: curView() }, data || {})); } catch (e) {} };

  window.addEventListener('error', ev => { send('error', 'window.onerror: ' + (ev && ev.message ? ev.message : '') + ' @' + (ev && ev.filename ? ev.filename.split('/').pop() + ':' + ev.lineno : ''), { stack: ev && ev.error && ev.error.stack ? String(ev.error.stack).slice(0, 600) : undefined }); });
  window.addEventListener('unhandledrejection', ev => { send('error', 'unhandledrejection: ' + msgOf(ev && ev.reason)); });
  const origErr = console.error.bind(console);
  console.error = function () { try { send('error', 'console.error: ' + Array.from(arguments).map(a => typeof a === 'string' ? a : msgOf(a)).join(' ').slice(0, 800)); } catch (e) {} return origErr.apply(console, arguments); };
  const origWarn = console.warn.bind(console);
  console.warn = function () { try { send('warn', 'console.warn: ' + Array.from(arguments).map(a => typeof a === 'string' ? a : msgOf(a)).join(' ').slice(0, 400)); } catch (e) {} return origWarn.apply(console, arguments); };

  /* 用户动作失败：toast + 日志 */
  window.reportError = function (scope, err, opts) {
    opts = opts || {};
    const m = msgOf(err).split('\n')[0];
    send('error', '[' + scope + '] ' + msgOf(err), { scope });
    if (!opts.silent && typeof toast === 'function') toast((opts.label || scope) + '失败：' + (m || '未知错误').slice(0, 160), 'err');
    return m;
  };
  /* 包一个异步用户动作：失败自动 reportError（返回 undefined），成功返回结果 */
  window.guarded = function (scope, fn, opts) {
    return async function () { try { return await fn.apply(this, arguments); } catch (e) { window.reportError(scope, e, opts); return undefined; } };
  };
  window.Telemetry = { send, msgOf, curView };
})();
