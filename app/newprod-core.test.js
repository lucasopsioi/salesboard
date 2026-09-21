// app/newprod-core.test.js — 新品 ↔ 路线图匹配、手填值按产品名归档、路线图首销目标回退
const N = require('./newprod-core.js');
const F = require('./fob-config-core.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 300) : '')); if (!c) f++; };

const P = [
  { id: 'p1', name: 'Alder Tab', internalCode: 'Tovik', certModel: 'K10DK', skus: [{ name: 'Tovik-K10DK 8+256' }] },
  { id: 'p2', name: 'Spruce 3', stockflowLink: 'Spruce 3 12-inch 2026', skus: [] },
  { id: 'p3', name: 'Willow-3', skus: [] },
  { id: 'p4', name: 'Willow-3 Plus', skus: [] },
  { id: 'p5', name: 'Sprig', skus: [] },
];
// 匹配
ok('M1 用户案例：进销存「Alder Tab 2026」↔ 路线图「Alder Tab」（差年份）', (() => { const r = N.matchRoadmap('Alder Tab 2026', P, F); return r.p && r.p.id === 'p1' && /前缀/.test(r.how); })(), N.matchRoadmap('Alder Tab 2026', P, F));
ok('M2 反向：进销存「Alder Tab」↔ 路线图「Alder Tab 2026」', (() => { const r = N.matchRoadmap('Alder Tab', [{ id: 'x', name: 'Alder Tab 2026' }], F); return r.p && r.p.id === 'x'; })());
ok('M3 stockflowLink 手动关联优先', N.matchRoadmap('Spruce 3 12-inch 2026', P, F).how === '进销存关联');
ok('M4 型号层：进销存名是内部编码/认证型号（Tovik-K10DK）也能对上', (() => { const r = N.matchRoadmap('Tovik-K10DK', P, F); return r.p && r.p.id === 'p1'; })(), N.matchRoadmap('Tovik-K10DK', P, F));
ok('M5 「Willow-3」精确命中 p3，不被 Willow-3 Plus 抢走', N.matchRoadmap('Willow-3', P, F).p.id === 'p3');
ok('M6 「Willow-3 Plus 2026」→ 前缀规则命中 Willow-3 Plus（更长的传播名优先）', N.matchRoadmap('Willow-3 Plus 2026', P, F).p.id === 'p4', N.matchRoadmap('Willow-3 Plus 2026', P, F));
ok('M7 完全不相干的名字不匹配', N.matchRoadmap('Laurel 4', P, F).p === null && !N.matchRoadmap('Laurel 4', P, F).ambiguous);
ok('M8 歧义：两张卡同分且都不是相等 → p=null、ambiguous=true、给候选', (() => { const r = N.matchRoadmap('Sprig 2026', [{ id: 'a', name: 'Sprig' }, { id: 'b', name: 'Sprig' }], null); return r.p === null && r.ambiguous && r.cands.length === 2; })());
ok('M9 差异词不在允许尾巴里（Air vs Air Paper）不算前缀，只算弱匹配（包含，标「请确认」）', N.nameScore('Alder Tab Lux', 'Alder Tab') === 1 && /请确认/.test(N.matchRoadmap('Alder Tab Lux', [{ id: 'a', name: 'Alder Tab' }], null).how));
ok('M10 空输入安全', N.matchRoadmap('', P, F).p === null && N.matchRoadmap('x', [], F).p === null);

// 归档
let by = {};
let r1 = N.migrateAdj(by, 'Alder Tab 2026', 'Spruce', { '智利': { target: 500, first: '2026-06-01' } });
ok('A1 换产品：旧产品的手填值存进归档，新产品无记录 → 空 adj', r1.byName[N.adjKey('Alder Tab 2026')]['智利'].target === 500 && Object.keys(r1.adj).length === 0);
let r2 = N.migrateAdj(r1.byName, 'Spruce', 'Alder Tab 2026', {});
ok('A2 换回原产品：目标从归档回填（深拷贝，不共享引用）', r2.adj['智利'].target === 500 && r2.adj !== r2.byName[N.adjKey('Alder Tab 2026')]);
ok('A3 键归一：「alder tab 2026」与「Alder Tab 2026」同一键', N.adjKey('alder tab 2026') === N.adjKey('Alder Tab 2026'));
ok('A4 pickAdj：卡上已有 adj 用卡上的；没有则回填；归档也没有给空对象', N.pickAdj(r2.byName, 'Alder Tab 2026', { '巴西': { target: 1 } })['巴西'].target === 1 && N.pickAdj(r2.byName, 'Alder Tab 2026', {})['智利'].target === 500 && Object.keys(N.pickAdj(r2.byName, 'Laurel', {})).length === 0);
ok('A5 空 adj 不覆盖归档里已有的记录', (() => { const b = { [N.adjKey('A')]: { '智利': { target: 9 } } }; N.migrateAdj(b, 'A', 'B', {}); return b[N.adjKey('A')]['智利'].target === 9; })());

// 路线图目标回退
const launches = [{ productId: 'p1', countryRows: [{ country: '智利', target: '1,200', online: '2026/6/1', offline: '2026/6/15' }, { country: '秘鲁', targetOn: 300, targetOff: 200 }] }];
const plan = [{ productId: 'p1', country: '墨西哥', firstTarget: 800, onlineDate: '2026/5/20' }, { productId: 'p9', country: '智利', firstTarget: 1 }];
const T = N.roadmapTargets(P[0], launches, plan);
ok('T1 上市节奏 target 千分位数值化、日期归一', T['智利'].target === 1200 && T['智利'].on === '2026-06-01' && T['智利'].off === '2026-06-15');
ok('T2 只给线上/线下目标时相加', T['秘鲁'].target === 500);
ok('T3 旧上市计划 firstTarget 也读；别的产品的不混入', T['墨西哥'].target === 800 && T['墨西哥'].on === '2026-05-20' && Object.keys(T).length === 3);
ok('T4 无路线图卡 → 空', Object.keys(N.roadmapTargets(null, launches, plan)).length === 0);
console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
