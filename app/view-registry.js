/* ============================================================
   Salesboard — view-registry.js（视图生命周期注册表，2026-09-15 里程碑 7）
   以前 app.js 的 switchView 用一长串 if(v==='xxx') 直接摸各看板的全局（cb/rep/ind/dz/chart…），
   谁都能读谁的状态，改一个看板要翻 app.js。现在：
     · 每个看板在自己的文件末尾 ViewRegistry.register(name, { title, init, render, destroy })
     · app.js 启动时 initAll()（每个 init 单独 try/catch：一个看板炸不拖死其它看板，错误进日志）
     · switchView(v) 只做 DOM 切换 + ViewRegistry.render(v)（离开上一个看板时先调它的 destroy，可选）
     · 跨视图读全局由 app/view-lint.test.js 静态管住（基线白名单只许减不许增）
   render/init/destroy 抛错或 reject → 日志 + reportError(silent)，不向外抛。
   ============================================================ */
(function () {
  'use strict';
  const views = new Map();
  let current = null;
  const log = (lvl, msg, data) => { try { if (window.api && window.api.log) window.api.log(lvl, 'views', msg, data); } catch (e) {} };
  function report(v, hook, e) {
    log('error', hook + ' ' + v.name + ' failed: ' + (e && e.message || e));
    try { if (window.reportError) window.reportError(v.title + ' 看板 ' + hook, e, { silent: true }); } catch (e2) {}
  }
  function safe(v, hook, fn) {
    try {
      const r = fn();
      if (r && typeof r.then === 'function') return r.catch(e => report(v, hook, e));
      return r;
    } catch (e) { report(v, hook, e); }
  }
  function register(name, spec) {
    if (!name || typeof name !== 'string') throw new Error('ViewRegistry.register: 需要视图名');
    spec = spec || {};
    const v = {
      name, title: spec.title || name,
      init: typeof spec.init === 'function' ? spec.init : null,
      render: typeof spec.render === 'function' ? spec.render : null,
      destroy: typeof spec.destroy === 'function' ? spec.destroy : null,
      inited: false, renders: 0, destroys: 0,
    };
    if (views.has(name)) log('warn', 'view registered twice: ' + name);
    views.set(name, v);
    return v;
  }
  function initAll() {
    let n = 0;
    views.forEach(v => { if (v.init && !v.inited) { v.inited = true; n++; safe(v, 'init', () => v.init()); } });
    return n;
  }
  function render(name) {
    const v = views.get(name);
    if (!v) return false;
    if (current && current !== name) { const p = views.get(current); if (p && p.destroy) { p.destroys++; safe(p, 'destroy', () => p.destroy()); } }
    current = name;
    v.renders++;
    if (v.render) safe(v, 'render', () => v.render());
    return true;
  }
  function list() {
    return Array.from(views.values()).map(v => ({ name: v.name, title: v.title, init: !!v.init, render: !!v.render, destroy: !!v.destroy, inited: v.inited, renders: v.renders, destroys: v.destroys }));
  }
  window.ViewRegistry = { register, initAll, render, list, has: n => views.has(n), current: () => current, get: n => views.get(n) || null, title: n => (views.get(n) || {}).title || n };
})();
