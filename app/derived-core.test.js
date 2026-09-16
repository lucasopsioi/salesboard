// app/derived-core.test.js — 派生数（占比/倍数/差值/达成率）由代码算，并被溯源门禁认可
const DC = require('./derived-core.js');
const O = require('./ai-orchestrator.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 400) : '')); if (!c) f++; };

const rank = { by: '累计SO', order: '降序', items: [{ name: 'A', 值: 6123 }, { name: 'B', 值: 2877 }] };   // 68.0% / 2.13 倍 / 差 3246：都不能被 ÷100、小整数、两数之差通道撞上
const d1 = DC.derive('rankItems', rank);
ok('D1 items：合计 9000，占比 68/32，第1比第2 倍数 2.13，第1减第2 3246', d1 && d1.items['值'].合计 === 9000 && d1.items['值'].占比_百分比.A === 68 && d1.items['值'].占比_百分比.B === 32 && d1.items['值'].第1比第2倍数 === 2.13 && d1.items['值'].第1减第2 === 3246 && d1.items['值'].占比基数 === '各项之和', d1);

const rep = { rows: [{ key: 'X', cumCur: 700, inv: 50 }, { key: 'Y', cumCur: 300, inv: 150 }], total: { cumCur: 1250, inv: 200 } };
const d2 = DC.derive('report', rep);
ok('D2 rows+total：占比按合计行（700/1250=56%），库存占比 25/75', d2 && d2.rows.cumCur.占比_百分比.X === 56 && d2.rows.cumCur.占比基数 === '合计行' && d2.rows.inv.占比_百分比.Y === 75, d2);

const fin = { metrics: { rev: { actual: 16187166, prev: 9954241, budget: 45656586, fc: 42844500 }, sellIn: { actual: 100, prev: 0, budget: 0 } } };
const d3 = DC.derive('financeOverview', fin);
ok('D3 财务：预算达成率 35.5%、预测达成率 37.8%、同比 62.6%；无预算的指标不出', d3 && d3.财务达成率.rev_BUDGET达成率_百分比 === 35.5 && d3.财务达成率.rev_预测达成率_百分比 === 37.8 && d3.财务达成率.rev_同比_百分比 === 62.6 && !('sellIn_BUDGET达成率_百分比' in d3.财务达成率), d3);

const tgt = { items: [{ name: 'M', 实际: 80, 目标: 100 }, { name: 'N', 实际: 30, 目标: 120 }] };
const d4 = DC.derive('x', tgt);
ok('D4 行内 实际/目标 → 达成率 80% / 25%', d4 && d4.items['达成率_实际÷目标_百分比'].M === 80 && d4.items['达成率_实际÷目标_百分比'].N === 25, d4);

ok('D5 无数组/出错/单项 → null', DC.derive('x', { error: 'e' }) === null && DC.derive('x', { items: [{ name: 'A', 值: 1 }] }) === null && DC.derive('x', { foo: 1 }) === null);

// 门禁：占比只有代码给了才放行
const withDerived = Object.assign({}, rank, { 派生数: d1 });
const trace = [JSON.stringify(withDerived)];
const g1 = O.enforceProvenance('A 占 68%，是 B 的 2.13 倍，领先 3246 台。', trace, '', { detectOnly: true });
ok('G1 答案引用代码派生的占比/倍数/差值 → 门禁放行', g1.blocked.length === 0, g1.blocked);
const g2 = O.enforceProvenance('A 占 71%，是 B 的 2.4 倍。', trace, '', { detectOnly: true });
ok('G2 模型自己算错的占比/倍数（71%、2.4 倍）→ 仍被拦', g2.blocked.length === 2 && g2.blocked.indexOf('71') >= 0 && g2.blocked.indexOf('2.4') >= 0, g2.blocked);
const g3 = O.enforceProvenance('A 占 68%，是 B 的 2.13 倍。', [JSON.stringify(rank)], '', { detectOnly: true });
ok('G3 没有派生数时同样正确的占比/倍数会被拦（这正是里程碑 9a 要补的缺口）', g3.blocked.length === 2, g3.blocked);

console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
