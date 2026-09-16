/* ============================================================
   Salesboard — user-store-core.js（用户数据统一仓，2026-09-15）
   备注、隐藏行、行顺序、路线图、定价库、自定义图表、AI 会话、界面偏好……原先散在十几个 localStorage 键里，
   格式一变旧数据就静默失效、清缓存就全丢。这里统一：
     · snapshot(store)：把全部用户数据打成一份带 schemaVersion / 应用版本 / 时间的 JSON（密钥字段一律剔除）
     · restore(store, snap, mode)：校验 → 迁移到当前 schemaVersion → 写回（merge=只补缺/replace=以备份为准）
     · MIGRATIONS：按版本号逐级升级；新增字段/改名都写在这里，老备份永远能恢复
     · 分类：data（一手信息，必须备份）/ pref（界面偏好，备份但恢复时可跳过）/ secret（不备份）
   纯函数，浏览器挂 window.UserStore，Node 单测 require。备份文件写盘走主进程（userData/backups/）。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.UserStore = api;
})(this, function () {
  'use strict';
  const SCHEMA_VERSION = 1;
  /* 键 → 分类；未登记但以 sb. 开头的键按 pref 处理（不丢） */
  const REGISTRY = {
    'sb.cb.notes': { kind: 'data', label: '国家看板备注（SMR）' },
    'sb.roadmap.products.v1': { kind: 'data', label: '路线图产品' },
    'sb.roadmap.series.v1': { kind: 'data', label: '路线图系列' },
    'sb.roadmap.fob.v1': { kind: 'data', label: '路线图 FOB' },
    'sb.roadmap.samples.v1': { kind: 'data', label: '路线图样例' },
    'sb.roadmap.chart.v1': { kind: 'pref', label: '路线图图样式' },
    'sb.roadmap.boxstyle.v1': { kind: 'pref', label: '路线图框样式' },
    'sb.roadmap.samplestyle.v1': { kind: 'pref', label: '路线图样例样式' },
    'sb.roadmap.detect.opt.v1': { kind: 'pref', label: '路线图识别选项' },
    'sb.pricing.lib.v1': { kind: 'data', label: '产品定价库' },
    'sb.pricing.v4': { kind: 'data', label: '定价测算' },
    'sb.sosim.v1': { kind: 'data', label: 'SO 推演存档' },
    'sb.custom.v1': { kind: 'data', label: '自定义图表' },
    'sb.textout.v1': { kind: 'data', label: '文字输出' },
    'sb.agentchat': { kind: 'data', label: 'Agent 对话会话' },
    'sb.weekly.style': { kind: 'data', label: '周报文风样例' },
    'sb.cb.hidden': { kind: 'pref', label: '国家看板隐藏行' },
    'sb.cb.roworder': { kind: 'pref', label: '国家看板行顺序' },
    'sb.cb.customSort': { kind: 'pref', label: '国家看板排序开关' },
    'sb.cb.zoom': { kind: 'pref', label: '国家看板缩放' },
    'sb.cb.notes.show': { kind: 'pref', label: '备注列显示' },
    'sb.rep.hidden': { kind: 'pref', label: '汇总表隐藏行' },
    'sb.rep.roworder': { kind: 'pref', label: '汇总表行顺序' },
    'sb.fin.rowhide': { kind: 'pref', label: '经营分析隐藏行' },
    'sb.audio.roworder': { kind: 'pref', label: '周报行顺序' },
    'sb.stockflow.order.v1': { kind: 'pref', label: '进销存顺序' },
    'sb.stockflow.v1': { kind: 'pref', label: '进销存看板状态' }, 'sb.report.v1': { kind: 'pref', label: '汇总表状态' }, 'sb.industry.v1': { kind: 'pref', label: '产业看板状态' }, 'sb.finance.v1': { kind: 'pref', label: '经营分析状态' }, 'sb.audio.v1': { kind: 'pref', label: '周报状态' }, 'sb.audio.ind.v1': { kind: 'pref', label: '周报产业状态' },
    'sb.navOrder': { kind: 'pref', label: '导航顺序' }, 'sb.ui.lastView': { kind: 'pref', label: '上次看板' }, 'sb.ui.homeSeen': { kind: 'pref', label: '首页已看' }, 'sb.ui.lang': { kind: 'pref', label: '语言' },
    'sb.rm.dlgSize': { kind: 'pref', label: '路线图对话框尺寸' }, 'sb.rm.skuColW': { kind: 'pref', label: '路线图列宽' },
    'paneo.sosim.monthColors.v1': { kind: 'pref', label: '推演月份颜色' },
    'salesboard': { kind: 'pref', label: '旧版状态' },
    'minimax.ai.cfg': { kind: 'secret', label: 'AI 配置（含密钥，不备份）' },
  };
  const SECRET_FIELD_RE = /(key|token|secret|password|authorization)/i;
  const stripSecrets = (v) => { if (!v || typeof v !== 'object') return v; if (Array.isArray(v)) return v.map(stripSecrets); const o = {}; Object.keys(v).forEach(k => { if (!SECRET_FIELD_RE.test(k)) o[k] = stripSecrets(v[k]); }); return o; };

  function kindOf(key) { const r = REGISTRY[key]; if (r) return r.kind; if (/^sb[._]/.test(key)) return 'pref'; return null; }
  function listKeys(store) { const out = []; try { for (let i = 0; i < store.length; i++) { const k = store.key(i); if (kindOf(k)) out.push(k); } } catch (e) { Object.keys(store._m || {}).forEach(k => { if (kindOf(k)) out.push(k); }); } return out.sort(); }

  /* 快照：值能 JSON.parse 的存对象，否则存字符串；secret 一律不进 */
  function snapshot(store, meta) {
    const keys = listKeys(store).filter(k => kindOf(k) !== 'secret');
    const items = {}; let bytes = 0;
    keys.forEach(k => { const raw = store.getItem(k); if (raw == null) return; bytes += raw.length; let v; try { v = JSON.parse(raw); } catch (e) { v = raw; } items[k] = { kind: kindOf(k), v: stripSecrets(v) }; });
    return { schemaVersion: SCHEMA_VERSION, app: (meta && meta.app) || null, exportedAt: new Date().toISOString(), keyCount: keys.length, bytes, items };
  }
  /* 迁移表：snapshot 的 schemaVersion → 下一个版本；恢复时逐级跑到当前 */
  const MIGRATIONS = {
    // 0 → 1：最早的散键快照没有 schemaVersion；把裸 {key: value} 包成 {items:{key:{kind,v}}}
    0: (snap) => { const items = {}; Object.keys(snap.items || snap).forEach(k => { if (k === 'items' || k === 'schemaVersion') return; const v = (snap.items || snap)[k]; items[k] = (v && typeof v === 'object' && 'v' in v && 'kind' in v) ? v : { kind: kindOf(k) || 'pref', v }; }); return Object.assign({}, snap, { schemaVersion: 1, items }); },
  };
  function migrate(snap) {
    let s = Object.assign({}, snap); let ver = +s.schemaVersion || 0; const steps = [];
    while (ver < SCHEMA_VERSION) { const m = MIGRATIONS[ver]; if (!m) throw new Error('没有 ' + ver + '→' + (ver + 1) + ' 的迁移'); s = m(s); steps.push(ver + '→' + (ver + 1)); ver = +s.schemaVersion || (ver + 1); s.schemaVersion = ver; }
    if (ver > SCHEMA_VERSION) throw new Error('备份的 schemaVersion ' + ver + ' 比当前程序（' + SCHEMA_VERSION + '）新，请先升级程序');
    return { snap: s, steps };
  }
  function validate(snap) {
    if (!snap || typeof snap !== 'object') return '不是有效的备份文件';
    const items = snap.items || (snap.schemaVersion ? null : snap);
    if (!items || typeof items !== 'object') return '备份里没有 items';
    return null;
  }
  /* 恢复：mode = 'merge'（只补本机没有的键）| 'replace'（备份为准，覆盖同名键）；prefs=false 时跳过界面偏好 */
  function restore(store, snap, opts) {
    opts = opts || {}; const mode = opts.mode === 'replace' ? 'replace' : 'merge';
    const bad = validate(snap); if (bad) throw new Error(bad);
    const { snap: s, steps } = migrate(snap);
    const applied = [], skipped = [];
    Object.keys(s.items || {}).forEach(k => {
      const it = s.items[k]; const kind = (it && it.kind) || kindOf(k) || 'pref';
      if (kind === 'secret') { skipped.push({ key: k, why: 'secret' }); return; }
      if (kind === 'pref' && opts.prefs === false) { skipped.push({ key: k, why: 'pref' }); return; }
      const exists = store.getItem(k) != null;
      if (mode === 'merge' && exists) { skipped.push({ key: k, why: 'exists' }); return; }
      const v = it && typeof it === 'object' && 'v' in it ? it.v : it;
      try { store.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); applied.push(k); } catch (e) { skipped.push({ key: k, why: String(e) }); }
    });
    return { applied, skipped, steps, schemaVersion: s.schemaVersion };
  }
  function describe(snap) {
    const items = (snap && snap.items) || {}; const byKind = { data: 0, pref: 0 };
    Object.keys(items).forEach(k => { const kd = (items[k] && items[k].kind) || kindOf(k) || 'pref'; byKind[kd] = (byKind[kd] || 0) + 1; });
    return { schemaVersion: snap && snap.schemaVersion, app: snap && snap.app, exportedAt: snap && snap.exportedAt, keys: Object.keys(items).length, data: byKind.data || 0, pref: byKind.pref || 0, labels: Object.keys(items).map(k => (REGISTRY[k] && REGISTRY[k].label) || k) };
  }
  return { SCHEMA_VERSION, REGISTRY, kindOf, listKeys, snapshot, restore, migrate, validate, describe, stripSecrets, MIGRATIONS };
});
