// app/latam-holidays-core.test.js — 拉美节假日/促销日历：国家别名、区间命中、跨年、合并连续日、事实句格式
const H = require('./latam-holidays-core.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 300) : '')); if (!c) f++; };

ok('C1 国家别名归一：Chile/chile/CL → 智利，México → 墨西哥，未知原样', H.canon('Chile') === '智利' && H.canon('cl') === '智利' && H.canon('México') === '墨西哥' && H.canon('智利') === '智利' && H.canon('拉美其他') === '拉美其他');
const cl = H.holidaysIn('智利', '2026-09-14', '2026-09-20');
ok('H1 智利 2026-W38（9/14~9/20）命中国庆 9/18、9/19 两天法定假日', cl.filter(x => x.kind === 'holiday').map(x => x.from).join() === '2026-09-18,2026-09-19', cl);
ok('H2 事实句：连续同名日合并成一条「9/18(五)~9/19(六) 国庆日…（法定假日）」', (() => { const L = H.factLines('智利', '2026-09-14', '2026-09-20'); return L.length === 1 && /^9\/18\(五\)~9\/19\(六\) 国庆日/.test(L[0]) && /法定假日/.test(L[0]); })(), H.factLines('智利', '2026-09-14', '2026-09-20'));
ok('H3 墨西哥 9/16 独立日（周三）', H.factLines('墨西哥', '20260914', '20260920').join() === '9/16(三) 独立日（法定假日）', H.factLines('墨西哥', '20260914', '20260920'));
ok('H4 随年变动：哥伦比亚 2026-11-02 诸圣节周一在区间内；2025 同一周不在', H.holidaysIn('哥伦比亚', '2026-11-02', '2026-11-08').some(x => /诸圣节/.test(x.name)) && !H.holidaysIn('哥伦比亚', '2025-11-04', '2025-11-09').some(x => /诸圣节/.test(x.name)));
ok('H5 跨年区间：巴西 2025-12-29~2026-01-04 命中 1/1 元旦', H.holidaysIn('巴西', '2025-12-29', '2026-01-04').some(x => x.from === '2026-01-01' && x.name === '元旦'));
ok('H6 无节假日的周返回空；from>to 返回空', H.holidaysIn('秘鲁', '2026-09-14', '2026-09-20').filter(x => x.kind === 'holiday').length === 0 && H.holidaysIn('秘鲁', '2026-09-20', '2026-09-14').length === 0);
const bf = H.holidaysIn('秘鲁', '2025-11-24', '2025-11-30');
ok('P1 促销节点：全球 Black Friday 对任何国家都出现，且标为 promo', bf.some(x => x.kind === 'promo' && /Black Friday/.test(x.name) && x.country === '秘鲁'));
ok('P2 noPromo 选项去掉促销', H.holidaysIn('秘鲁', '2025-11-24', '2025-11-30', { noPromo: true }).length === 0);
ok('P3 Hot Sale 只给墨西哥：智利同一周没有', H.holidaysIn('墨西哥', '2025-05-26', '2025-06-01').some(x => /Hot Sale/.test(x.name)) && !H.holidaysIn('智利', '2025-05-26', '2025-06-01').some(x => /Hot Sale/.test(x.name)));
ok('P4 事实句促销标「（促销节点）」', /促销节点/.test(H.factLines('墨西哥', '2025-11-10', '2025-11-16').find(s => /Buen Fin/.test(s)) || ''));
ok('X1 六个国家都有表；toStr 接受 yyyymmdd/Date', H.countries().length === 6 && H.toStr(20260918) === '2026-09-18' && H.toStr(new Date(2026, 8, 18)) === '2026-09-18');
ok('W1 isoWeekRange：2026-W38 = 9/14~9/20；2026-W1 = 2025-12-29~2026-01-04', JSON.stringify(H.isoWeekRange(2026, 38)) === '{"from":"2026-09-14","to":"2026-09-20"}' && H.isoWeekRange(2026, 1).from === '2025-12-29', H.isoWeekRange(2026, 38));
console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
