// fin-bpversion.test.js — 验证「工作底稿口径」选择器驱动预算取数。
// 真实场景: 预算表同时有 国家组工作底稿 / 大区工作底稿 两套版本。
// 视图把所选口径作为 budgetVersion 传给 financeOverview/ProductBoard/RepBoard。
// 期望: budgetVersion=国家组工作底稿 → 取国家组那套预算; =大区工作底稿 → 取大区那套; 默认=国家组工作底稿。
const os = require('os'), fs = require('fs'), path = require('path');
const { Engine } = require('../engine-core'); require('../engine-finance');
let f = 0;
const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (c ? '' : '  <<< ' + JSON.stringify(d))); if (!c) f++; };
const near = (a, b, e) => a != null && b != null && Math.abs(a - b) <= (e || 1e-6);

const e = new Engine(fs.mkdtempSync(path.join(os.tmpdir(), 'bpv-')));
const fin = [];
// 实际(13元素,无版本): 2026 1~3月 净销售收入 → rev26=300000, curYear=2026
const A = (metric, ym, v) => fin.push(['A', 'ACME', '拉美大区', '巴西国家组', '巴西', '平板', '平板', 'Spruce', 'Tarvos', metric, 1110, ym, v]);
// 预算(14元素,末位版本): 全年12月 净销售收入
const B = (metric, ym, v, ver) => fin.push(['B', '', '拉美大区', '巴西国家组', '', '平板', '平板', 'Spruce', 'Tarvos', metric, 0, ym, v, ver]);
for (let m = 1; m <= 12; m++) {
  if (m <= 3) A('净销售收入', 2026 * 100 + m, 100000);
  B('净销售收入', 2026 * 100 + m, 100, '国家组工作底稿');   // 国家组预算全年 = 1200
  B('净销售收入', 2026 * 100 + m, 90, '大区工作底稿');     // 大区预算全年 = 1080
}
e._buildFin(fin);
ok('budgetVersions 两套都在', JSON.stringify(e.finMeta.budgetVersions) === JSON.stringify(['国家组工作底稿', '大区工作底稿'].sort()), e.finMeta.budgetVersions);

const U = { actual: 'USD', forecast: 'USD', budget: 'USD' }, Q = { actual: '台', forecast: '台', budget: '台' };
const ovRep = e.financeOverview({ year: 2026, fromM: 1, toM: 3, budgetVersion: '国家组工作底稿', finUnits: U, finQtyUnits: Q });
const ovReg = e.financeOverview({ year: 2026, fromM: 1, toM: 3, budgetVersion: '大区工作底稿', finUnits: U, finQtyUnits: Q });
const ovDef = e.financeOverview({ year: 2026, fromM: 1, toM: 3, finUnits: U, finQtyUnits: Q });

ok('国家组工作底稿: 全年预算=1200', near(ovRep.metrics.rev.budget, 1200), ovRep.metrics.rev.budget);
ok('大区工作底稿: 全年预算=1080', near(ovReg.metrics.rev.budget, 1080), ovReg.metrics.rev.budget);
ok('两口径预算不同(选择器确实生效)', !near(ovRep.metrics.rev.budget, ovReg.metrics.rev.budget), { rep: ovRep.metrics.rev.budget, reg: ovReg.metrics.rev.budget });
ok('默认=国家组工作底稿(=1200)', near(ovDef.metrics.rev.budget, 1200), ovDef.metrics.rev.budget);
// 预算达成率随口径变: act=300000, 国家组达成=300000/1200, 大区=300000/1080
ok('国家组预算达成率=250', near(ovRep.metrics.rev.budgetAttain, 250), ovRep.metrics.rev.budgetAttain);
ok('大区预算达成率≈277.78', near(ovReg.metrics.rev.budgetAttain, 300000 / 1080, 1e-3), ovReg.metrics.rev.budgetAttain);

console.log(f === 0 ? 'ALL PASS' : ('FAILED ' + f));
if (f) process.exitCode = 1;
