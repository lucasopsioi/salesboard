// app/user-store-core.test.js — 用户数据统一仓：快照（剔密钥）/ 恢复（merge/replace/跳偏好）/ 迁移 / 校验
const U = require('./user-store-core.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 300) : '')); if (!c) f++; };
const mem = (init) => { const m = Object.assign({}, init || {}); return { _m: m, get length() { return Object.keys(m).length; }, key: i => Object.keys(m)[i], getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; };
const st = mem({ 'sb.cb.notes': JSON.stringify({ 'country|Mexico|series|Puffin': { text: '促销', ts: 't' } }), 'sb.cb.zoom': '0.9', 'sb.ui.lang': 'zh', 'minimax.ai.cfg': JSON.stringify({ provider: 'deepseek', dsKey: 'sk-xxx', dsModel: 'deepseek-chat' }), 'sb.roadmap.products.v1': JSON.stringify({ products: [{ name: 'A', shipLate: '2026/09', apiKey: 'leak' }] }), 'unrelated': 'x', 'sb.newthing.v9': '{"a":1}' });
const snap = U.snapshot(st, { app: 157 });
ok('S1 快照：只收 sb.* 与登记键，密钥配置整键不进，值内密钥字段剔除', snap.schemaVersion === 1 && snap.app === 157 && !('minimax.ai.cfg' in snap.items) && !('unrelated' in snap.items) && snap.items['sb.cb.notes'].kind === 'data' && snap.items['sb.cb.zoom'].v === 0.9 && snap.items['sb.newthing.v9'].kind === 'pref' && !('apiKey' in snap.items['sb.roadmap.products.v1'].v.products[0]), snap);
const d = U.describe(snap);
ok('S2 描述：键数/数据键/偏好键/中文标签', d.keys === 5 && d.data === 2 && d.pref === 3 && d.labels.includes('国家看板备注（SMR）'), d);
// merge：不覆盖已有
const st2 = mem({ 'sb.cb.zoom': '1.2' });
const r1 = U.restore(st2, snap, { mode: 'merge' });
ok('R1 merge 只补缺：zoom 保留本机 1.2，备注等补进来', st2.getItem('sb.cb.zoom') === '1.2' && JSON.parse(st2.getItem('sb.cb.notes'))['country|Mexico|series|Puffin'].text === '促销' && r1.applied.length === 4 && r1.skipped.some(x => x.key === 'sb.cb.zoom' && x.why === 'exists'), r1);
const r2 = U.restore(st2, snap, { mode: 'replace' });
ok('R2 replace 以备份为准：zoom 变 0.9', st2.getItem('sb.cb.zoom') === '0.9' && r2.applied.length === 5, r2);
const st3 = mem({});
const r3 = U.restore(st3, snap, { mode: 'replace', prefs: false });
ok('R3 prefs=false 跳过界面偏好，只恢复数据键', r3.applied.sort().join() === 'sb.cb.notes,sb.roadmap.products.v1' && r3.skipped.filter(x => x.why === 'pref').length === 3, r3);
// 迁移：schemaVersion 0（裸键值）→ 1
const legacy = { 'sb.cb.notes': { k: { text: 'old' } }, 'sb.cb.zoom': 0.8 };
const st4 = mem({});
const r4 = U.restore(st4, legacy, { mode: 'replace' });
ok('M1 无版本号的裸快照按 0→1 迁移后可恢复', r4.steps.join() === '0→1' && r4.schemaVersion === 1 && JSON.parse(st4.getItem('sb.cb.notes')).k.text === 'old' && st4.getItem('sb.cb.zoom') === '0.8', r4);
let err = null; try { U.restore(mem({}), { schemaVersion: 99, items: {} }); } catch (e) { err = String(e); }
ok('M2 比程序新的备份拒绝并提示升级', /比当前程序/.test(err), err);
ok('V1 校验：非对象/无 items 报错', U.validate(null) && U.validate({ schemaVersion: 1 }) && !U.validate(snap));
console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
