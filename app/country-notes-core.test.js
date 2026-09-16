// app/country-notes-core.test.js — 国家看板备注内核
const N = require('./country-notes-core.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d) : '')); if (!c) f++; };
const mem = () => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, _m: m }; };

const st = mem(); let all = N.loadAll(st);
ok('K1 空存储 → {}', JSON.stringify(all) === '{}');
const k = N.noteKey('country', 'Mexico', 'series', 'Puffin');
ok('K2 键 = scope|v|dim|rowKey，可反解', k === 'country|Mexico|series|Puffin' && N.parseKey(k).rowKey === 'Puffin' && N.parseKey('country|Mexico|model|SLT11-W|64').rowKey === 'SLT11-W|64');

const t0 = new Date('2026-09-15T14:32:00');
const r1 = N.set(all, k, '渠道说 W36 促销拉动，库存偏紧  ', t0);
ok('S1 首次写入：去尾空白、打时间戳', r1.changed && all[k].text === '渠道说 W36 促销拉动，库存偏紧' && all[k].ts === t0.toISOString());
const r2 = N.set(all, k, '渠道说 W36 促销拉动，库存偏紧', new Date('2026-09-16T09:00:00'));
ok('S2 文字没变 → 不改时间戳', !r2.changed && all[k].ts === t0.toISOString());
const r3 = N.set(all, k, '渠道说 W36 促销拉动，库存偏紧；W37 补货', new Date('2026-09-16T09:00:00'));
ok('S3 文字变了 → 时间戳更新为最近一次', r3.changed && /2026-09-16/.test(all[k].ts));
ok('S4 清空 → 删除', N.set(all, k, '   ', t0).changed && !all[k] && !N.set(all, k, '', t0).changed);

N.set(all, N.noteKey('country', 'Mexico', 'series', 'Puffin'), '促销拉动', t0);
N.set(all, N.noteKey('country', 'Mexico', 'series', 'Dorado'), '压货', t0);
N.set(all, N.noteKey('country', 'Mexico', 'series', N.TOTAL_KEY), '整体：Q4 目标 6 万', t0);
N.set(all, N.noteKey('country', 'Mexico', 'product', 'Cedar 1'), '产品级备注', t0);
N.set(all, N.noteKey('country', 'Brazil', 'series', 'Puffin'), '巴西：报量延迟', t0);
ok('P1 保存/读回一致', N.saveAll(st, all) && JSON.stringify(N.loadAll(st)) === JSON.stringify(all));
const vis = N.forRows(all, 'country', 'Mexico', 'series', ['Puffin']);
ok('V1 只取可见行 + 合计：Dorado 被筛掉就不出现', Object.keys(vis).sort().join(',') === ['__total__', 'Puffin'].sort().join(','), vis);
ok('V2 按型号拆时看不到系列的备注（各存各的）', Object.keys(N.forRows(all, 'country', 'Mexico', 'model', ['Puffin'])).length === 0);
ok('V3 forBlock 取整块', N.forBlock(all, 'country', 'Mexico', 'series').length === 3);
ok('T1 时间戳格式：短「MM-DD HH:mm」，长带年', N.stamp(t0.toISOString()) === '09-15 14:32' && N.stamp(t0.toISOString(), { full: true }) === '2026-09-15 14:32' && N.stamp('bad') === '');
const L = N.listAll(all, { v: 'mex' });
ok('L1 按国家模糊筛，合计排最前', L.length === 4 && L[0].rowKey === N.TOTAL_KEY);
ok('L2 按产品筛不带合计', N.listAll(all, { rowKey: 'puffin' }).length === 2 && N.listAll(all, { v: 'Mexico', rowKey: 'Puffin' }).length === 1);
const S = N.summarize(all, {}, { dimLabel: { series: '产品系列', product: '产品' } });
ok('A1 AI 摘要：按国家分组、带维度与备注时间', /【Brazil】/.test(S) && /【Mexico】/.test(S) && /国家整体：整体：Q4 目标 6 万（备注于 2026-09-15 14:32）/.test(S) && /产品系列 Puffin：促销拉动/.test(S), S);
ok('A2 摘要按 cap 截断并提示', /已截断/.test(N.summarize(all, {}, { cap: 40 })));
ok('A3 没有备注 → 空串', N.summarize({}, {}) === '');
console.log(f ? (f + ' FAILED') : 'ALL PASS');
process.exit(f ? 1 : 0);
