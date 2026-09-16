/* ============================================================
   Salesboard — action-guard.js（用户动作失败必见、必记，2026-09-15 错误 UX）
   把所有「导出/刷新」类全局入口函数包一层：抛错 → toast 出原因 + 主进程日志（reportError），
   不再有静默失败。放在所有视图脚本之后、app.js（init 绑定 onclick）之前加载：
   绑定时拿到的就是包过的函数。名字按 export… / refresh… 前缀自动扫，人工列表给中文标签。
   app.js 自己定义的 refresh/refreshSosimConsumers 在本脚本之后才出现——所以 init() 开头再调一次
   ActionGuard.wrap()，把晚到的入口补包（已包过的跳过，幂等）。
   ============================================================ */
(function () {
  'use strict';
  const LABELS = {
    refresh: '刷新数据', refreshSosimConsumers: '刷新推演联动', exportRepXlsx: '导出汇总表 Excel', exportRepPpt: '导出汇总表 PPT', exportPNG: '导出进销存图片', exportXLSX: '导出进销存 Excel',
    exportIndXlsx: '导出产业看板 Excel', exportIndPpt: '导出产业看板 PPT', exportFinDashboardXlsx: '导出经营分析 Excel', exportFinDashboardPpt: '导出经营分析 PPT',
    exportUnitXlsx: '导出经营分析单元 Excel', exportUnitPpt: '导出经营分析单元 PPT', exportUnitPng: '导出经营分析单元图片',
    exportCbXlsx: '导出国家看板 Excel', exportCbPpt: '导出国家看板 PPT', exportCbCardXlsx: '导出单国 Excel', exportCbCardPng: '导出单国图片',
  };
  const names = new Set(Object.keys(LABELS));
  let wrapped = 0;
  function wrapAll() {
    try { Object.getOwnPropertyNames(window).forEach(n => { if (/^(export|refresh)[A-Z]/.test(n) || n === 'refresh') names.add(n); }); } catch (e) {}
    names.forEach(n => {
      const fn = window[n];
      if (typeof fn !== 'function' || fn.__guarded) return;
      const label = LABELS[n] || (n.indexOf('export') === 0 ? '导出' : '刷新');
      const g = function () {
        let r;
        try { r = fn.apply(this, arguments); }
        catch (e) { if (window.reportError) window.reportError(label, e); else throw e; return undefined; }
        if (r && typeof r.then === 'function') return r.catch(e => { if (window.reportError) window.reportError(label, e); else throw e; });
        return r;
      };
      g.__guarded = true; g.__orig = fn;
      try { window[n] = g; wrapped++; } catch (e) {}
    });
    window.ActionGuard.wrapped = wrapped; window.ActionGuard.names = Array.from(names);
    return wrapped;
  }
  window.ActionGuard = { wrap: wrapAll, wrapped: 0, names: [] };
  wrapAll();
})();
