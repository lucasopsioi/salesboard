// app/fob-config-int.test.js — 配置列在存储/出表层的集成：手工值落库与合并搬运、boardSpec/diffSpec 同构列、路线图值紫底只读、导出留空、分页带 colField
const FS = require('./fob-store.js');
const R = require('./fob-reports.js');
const C = require('./fob-core.js');
const FC = require('./fob-config-core.js');
const S = require('./fob-sample.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 400) : '')); if (!c) f++; };

const st = new FS.Store(null, { now: () => '2026-09-16T10:00:00' });
const pr = C.parsePaste(S.toColumn(), { dropZeroTail: true });
const ext = C.extract(pr, S.START_MONTH, false, S.toColumn());
st.addSnapshot(ext, { label: '第一次刷新', category: '平板' });
const keys = Object.keys(st.modelInfo());
ok('S0 示例 22 个型号进了 modelInfo', keys.length === 22, keys.length);
const kDK = keys.find(k => /TOVIK-K10DK/.test(k)), kAP = keys.find(k => /TOVIK-K10AP/.test(k));

// 手工值
st.setModelCfg(kAP, { ram: ' 6g ', text: '带手写笔' });
const cfg = st.modelCfg(kAP);
ok('S1 setModelCfg：trim + 规整（6g→6GB）后落库、ts 记录；未给的字段保持空', cfg.ram === '6GB' && cfg.rom === '' && cfg.text === '带手写笔' && cfg.ts === '2026-09-16T10:00:00', cfg);
ok('S2 旧记录没有 cfg → modelCfg 补默认不抛错', (() => { delete st.modelInfo()[kDK].cfg; const c = st.modelCfg(kDK); return c.ram === '' && c.text === ''; })());
// 再次导入不覆盖
st.addSnapshot(ext, { label: '第二次刷新', category: '平板' });
ok('S3 再次导入不碰手工配置', st.modelCfg(kAP).ram === '6GB');
// 合并搬运
const kCK = keys.find(k => /TOVIK-K10CK/.test(k));
st.setModelCfg(kCK, { rom: '512GB' });
st.mergeModel(kCK, kAP);
ok('S4 合并 CK→AP：dst 空字段从 src 补（ROM 512GB），dst 已有的 RAM 6GB 不被覆盖', st.modelCfg(kAP).rom === '512GB' && st.modelCfg(kAP).ram === '6GB' && !st.modelInfo()[kCK], st.modelCfg(kAP));

// 路线图映射 → 出表
const P = [{ id: 'a', name: 'Alder Tab', internalCode: 'Tovik', certModel: 'Tovik-K10', matteMode: 'all', packaging: ['适配器', 'Inbox键盘'], skus: [{ name: 'Tovik-K10DK', ram: '8GB', rom: '256GB', chip: '', matte: false }] }];
const names = {}; Object.keys(st.modelInfo()).forEach(k => { names[k] = st.modelInfo()[k].display; });
const rm = FC.mapModels(P, names);
ok('M1 映射：K10DK 按 SKU 名精确命中；K10AP 按认证型号前缀命中（同一产品，取全部 SKU）', rm[kDK] && rm[kDK].via === 'SKU名' && rm[kAP] && rm[kAP].via.indexOf('前缀') === 0, Object.keys(rm));
const months = C.M.series(S.START_MONTH, 3);
const spec = R.boardSpec(st, { months, roadmapCfg: rm });
const ri = spec.colField.indexOf('ram');
ok('B1 列序 型号|RAM|ROM|配置|系列|月…，freezeCols=5，colAlign 前五列左对齐', spec.columns.slice(0, 5).join() === '产品型号,RAM,ROM,配置,产品系列' && spec.freezeCols === 5 && spec.colAlign.slice(0, 5).every(a => a === 'l') && spec.colField.length === 5, spec.columns.slice(0, 6));
const rowDK = spec.rows[spec.rowMeta.indexOf(kDK)], rowAP = spec.rows[spec.rowMeta.indexOf(kAP)];
ok('B2 K10DK：RAM/ROM/配置 全部来自路线图（紫底 roadmap，带 tip）：8GB / 256GB / 雾面屏、Inbox键盘', rowDK[ri].text === '8GB' && rowDK[ri].status === 'roadmap' && rowDK[ri + 1].text === '256GB' && rowDK[ri + 2].text === '雾面屏、Inbox键盘' && /来自路线图「Alder Tab」/.test(rowDK[ri].tip), rowDK.slice(0, 5));
ok('B3 K10AP 是前缀推测（弱匹配）：手工 RAM 6GB / ROM 512GB 优先且可改（tip 说明路线图推测值）；配置列 = 路线图标签 + 手工文本叠加、status hint、可改', rowAP[ri].text === '6GB' && rowAP[ri].src === 'manual' && !rowAP[ri].readonly && /路线图推测 RAM=8GB/.test(rowAP[ri].tip) && rowAP[ri + 1].text === '512GB' && rowAP[ri + 2].text === '雾面屏、Inbox键盘；带手写笔' && rowAP[ri + 2].status === 'hint' && rowAP[ri + 2].manual === '带手写笔' && !rowAP[ri + 2].readonly, rowAP.slice(0, 5));
const kOther = spec.rowMeta.find(k => !rm[k]);
const rowO = spec.rows[spec.rowMeta.indexOf(kOther)];
ok('B4 没对上路线图且没手填 → 三列显示「手动填写」灰底（gone），tip 给排查指引', rowO[ri].text === '手动填写' && rowO[ri].status === 'gone' && rowO[ri + 2].status === 'gone' && /路线图里没有找到/.test(rowO[ri].tip), rowO.slice(0, 5));
ok('B5 nRoadmap 计数（强+弱）+ 两条图例', spec.nRoadmap === 2 && spec.legend.length === 2 && spec.legend[0][0] === 'roadmap' && spec.legend[1][0] === 'hint', { n: spec.nRoadmap, legend: spec.legend });
ok('B5b K10DK 的 RAM 只读、配置列可编辑且 manual 为空', rowDK[ri].readonly === true && rowDK[ri + 2].readonly === false && rowDK[ri + 2].manual === '');
ok('B6 月份格从第 5 列开始（rows[r][5] 是首月）', spec.rows[0].length === 5 + months.length && spec.rows[0][5].align === 'r');
const specX = R.boardSpec(st, { months, roadmapCfg: rm, blankCfg: '', markRoadmap: false });
ok('B7 导出态：未填留空且不打灰（gone）、不带 roadmap/hint 状态、无图例、无 tip（颜色与提示不进交付物）', specX.rows[specX.rowMeta.indexOf(kOther)][ri].text === '' && specX.rows[specX.rowMeta.indexOf(kOther)][ri].status === 'none' && specX.rows.every(r => r.slice(0, 4).every(c => c.status === 'none' && !c.tip)) && specX.legend.length === 0 && specX.rows[specX.rowMeta.indexOf(kDK)][ri].text === '8GB');
const specNo = R.boardSpec(st, { months, roadmapCfg: rm, showCfg: false });
ok('B8 showCfg=false：回到 型号|系列，freezeCols=2', specNo.columns.slice(0, 2).join() === '产品型号,产品系列' && specNo.freezeCols === 2 && specNo.colField.join() === 'model,series');
ok('B9 TSV 首行含新列头', R.specToTsv(spec).split('\n')[0].startsWith('产品型号\tRAM\tROM\t配置\t产品系列'));
// diffSpec 同构
const view = R.buildDiff(st);
const d = R.diffSpec(st, view, { roadmapCfg: rm });
ok('D1 diffSpec 与 boardSpec 同构：同样 5 个属性列、同样紫底', d.freezeCols === 5 && d.colField.join() === spec.colField.join() && d.rows[d.rowMeta.indexOf(kDK)][ri].status === 'roadmap', d.columns.slice(0, 5));
const chunks = R.chunkRows(spec, 10);
ok('C1 chunkRows 分页带 colField/freezeCols', chunks.length === 3 && chunks.every(c => c.colField && c.colField.length === 5 && c.freezeCols === 5));
// 往返
const st2 = new FS.Store(JSON.parse(JSON.stringify(st.serialize())));
ok('P1 序列化往返后手工配置仍在', st2.modelCfg(kAP).ram === '6GB' && st2.modelCfg(kAP).text === '带手写笔');
st.clearModelCfg(kAP);
ok('P2 clearModelCfg 清空三字段', st.modelCfg(kAP).ram === '' && st.modelCfg(kAP).text === '');
st.setModelCfg(kAP, { ram: '（未填）', text: '手动填写' });
ok('P3 占位符粘回来当空值，不落库', st.modelCfg(kAP).ram === '' && st.modelCfg(kAP).text === '');
st.setModelSeries(kAP, '（未填）');
ok('P4 系列列粘回占位符也当空值', st.modelInfo()[kAP].series === '');

console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
