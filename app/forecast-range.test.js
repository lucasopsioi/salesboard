// app/forecast-range.test.js — SO 推演期次列头的起止日期：周=ISO 周一..周日，月=1 日..月末，日=当天（2026-09-17）
const FV = require('./views/forecast-view.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d) : '')); if (!c) f++; };
const w06 = FV.fcBucketRange('week', '2027-W06');
ok('W1 2027-W06 = 2027-02-08（周一）~ 2027-02-14（周日），显示 2/8–2/14', w06 && w06.start === '2027-02-08' && w06.end === '2027-02-14' && w06.text === '2/8–2/14', w06);
const w01 = FV.fcBucketRange('week', '2027-W01');
ok('W2 跨年周 2027-W01 = 2027-01-04 ~ 01-10（ISO：含 1 月 4 日的那周）', w01 && w01.start === '2027-01-04' && w01.end === '2027-01-10' && w01.text === '1/4–1/10', w01);
const w53 = FV.fcBucketRange('week', '2026-W53');
ok('W3 2026-W53 = 2026-12-28 ~ 2027-01-03，显示 12/28–1/3', w53 && w53.start === '2026-12-28' && w53.end === '2027-01-03' && w53.text === '12/28–1/3', w53);
ok('W4 周日期与 fcBucketEndYmd 一致', ['2026-W37', '2027-W06', '2026-W53'].every(l => FV.fcBucketRange('week', l).end === FV.fcBucketEndYmd('week', l)));
ok('W5 周一起算：2026-W37 的起点 2026-09-07 是周一', new Date(FV.fcBucketRange('week', '2026-W37').start + 'T00:00:00Z').getUTCDay() === 1 && FV.fcBucketRange('week', '2026-W37').text === '9/7–9/13');
const m = FV.fcBucketRange('month', '2027-02');
ok('M1 月 2027-02 = 2/1–2/28', m && m.start === '2027-02-01' && m.end === '2027-02-28' && m.text === '2/1–2/28', m);
ok('M2 闰月 2028-02 = 2/1–2/29', FV.fcBucketRange('month', '2028-02').text === '2/1–2/29');
const d = FV.fcBucketRange('day', '2027-01-07');
ok('D1 日粒度 = 当天', d && d.start === '2027-01-07' && d.end === '2027-01-07' && d.text === '1/7', d);
ok('X1 认不出的标签返回 null', FV.fcBucketRange('week', 'W+1') === null && FV.fcBucketRange('month', '2027-W06') === null && FV.fcBucketRange('day', '2027-W06') === null);
// 推演期本身由截止日生成：截止 2026-09-15（W38 周二）→ 第 1 个推演周是 W39，起止 9/21–9/27
const per = FV.fcForecastPeriods('week', 2, '2026-09-15');
ok('P1 截止日之后的第一个推演周及其日期', per[0].label === '2026-W39' && FV.fcBucketRange('week', per[0].label).text === '9/21–9/27' && per[1].label === '2026-W40', per.map(p => p.label));
console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
