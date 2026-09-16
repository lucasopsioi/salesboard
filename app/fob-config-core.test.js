// app/fob-config-core.test.js — Floor FOB 配置列 ↔ 路线图联动内核：归一化 / 匹配分层与边界 / 空卡下探 / SKU 细化 / 多 SKU 汇总 / 逐字段优先级
const FC = require('./fob-config-core.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 400) : '')); if (!c) f++; };

// N 归一化
ok('N1 归一化：大小写/空格/连字符/下划线/全角/括号全部抹平', ['Tovik-K10DK', 'tovik – k10dk', 'TOVIK_K10DK', 'Ｔovik－K10DK', 'Tovik (K10DK)', ' tovik k10dk '].every(x => FC.norm(x) === 'TOVIKK10DK'));
ok('N2 canonMem：8 / 8g / 8 GB → 8GB；1T → 1TB；1024 → 1TB；异形值原样；占位符 → 空', FC.canonMem('8') === '8GB' && FC.canonMem('8g') === '8GB' && FC.canonMem('8 GB') === '8GB' && FC.canonMem('1T') === '1TB' && FC.canonMem('1024') === '1TB' && FC.canonMem('8+256') === '8+256' && FC.canonMem('（未填）') === '' && FC.canonMem('手动填写') === '');

const sku = (name, ram, rom, extra) => Object.assign({ name, color: '#000', ean: '', ram, rom, chip: '', matte: false, bom: '' }, extra || {});
const P = [
  { id: 'a', name: 'Product A', internalCode: 'Tovik', certModel: 'Tovik-K10', matteMode: 'bySku', packaging: ['适配器', 'QSG', 'Inbox键盘'], skus: [sku('Tovik-K10DK', '8GB', '256GB', { matte: true, chip: 'Chip X1' }), sku('Tovik-K10CK', '12GB', '512GB', { matte: false, packaging: ['适配器'] })] },
  { id: 'b', name: 'Product B', internalCode: 'PB-K10B', certModel: 'PB-K10', matteMode: 'all', packaging: ['适配器'], skus: [sku('PB-Black', '4GB', '128GB'), sku('PB-Silver', '4', '128')] },
  { id: 'c', name: 'Product C', internalCode: 'PB-K10C', certModel: 'PB-K10', matteMode: 'none', packaging: [], skus: [sku('PC-Black', '6GB', '128GB')] },
  { id: 'd', name: 'Product D', internalCode: 'Tovik', certModel: '', matteMode: 'none', packaging: [], skus: [sku('D-Black', '16GB', '1TB')] },
];
const idx = FC.buildIndex(P);
const l1 = FC.lookup(idx, 'tovik-k10dk');
ok('L1 SKU 名精确命中：只取该 SKU，strong', l1 && l1.layer === 0 && l1.p.id === 'a' && l1.skus.length === 1 && l1.skus[0].name === 'Tovik-K10DK' && l1.strong, l1 && { layer: l1.layer, n: l1.skus.length });
const d1 = FC.deriveScope(l1.p, l1.skus);
ok('D1 单 SKU 推导：RAM 8GB、ROM 256GB、配置「雾面屏、Inbox键盘、Chip X1」', d1.ram === '8GB' && d1.rom === '256GB' && d1.text === '雾面屏、Inbox键盘、Chip X1', d1);
const l2 = FC.lookup(idx, 'Tovik-K10CK');
const d2 = FC.deriveScope(l2.p, l2.skus);
ok('D2 该 SKU 覆盖了包装（无键盘）、bySku 且 matte=false → 配置为空', d2.ram === '12GB' && d2.rom === '512GB' && d2.text === '', d2);
const l3 = FC.lookup(idx, 'PB-K10B');
const d3 = FC.deriveScope(l3.p, l3.skus);
ok('L3/D3 内部代号命中 → 全部 SKU 汇总去重：4GB / 128GB；matteMode=all → 雾面屏', l3 && l3.layer === 1 && l3.strong && d3.ram === '4GB' && d3.rom === '128GB' && d3.text === '雾面屏', d3);
const l4 = FC.lookup(idx, 'Tovik');
ok('L4 内部代号重名（A 与 D，配置不同）→ 取第一个但 ambiguous、非 strong', l4 && l4.p.id === 'a' && l4.ambiguous && !l4.strong && l4.nHit === 2, l4 && { id: l4.p.id, amb: l4.ambiguous, n: l4.nHit });
const l5 = FC.lookup(idx, 'Tovik-K10AP');
ok('L5 前缀推测：Tovik-K10AP 不在路线图，按认证型号 Tovik-K10 前缀匹到 A，非 strong（全部 SKU 汇总 8GB/12GB）', l5 && l5.layer === 9 && !l5.strong && l5.p.id === 'a' && FC.deriveScope(l5.p, l5.skus).ram === '8GB/12GB', l5 && { layer: l5.layer, id: l5.p.id });
ok('L6 前缀歧义：PB-K10 同时是 B、C 的认证型号且并列最长 → null（不猜）', FC.lookup(idx, 'PB-K10DK') === null);
ok('L7 关掉前缀兜底 → null', FC.lookup(idx, 'Tovik-K10AP', { prefix: false }) === null);
ok('L8 只 startsWith 不 contains：K10DK 单独一个字符串不会撞到任何产品', FC.lookup(idx, 'K10DK') === null);
ok('L9 空/无效输入 → null', FC.lookup(idx, '') === null && FC.lookup(null, 'x') === null);

// 前缀边界（评审 3 的样本）
const P2 = [
  { id: 'vn6', name: 'Vantor6', internalCode: 'Vantor6', certModel: '', skus: [sku('VN6-Black', '4GB', '64GB')] },
  { id: 'ev', name: 'Eve', internalCode: 'Everest-K10C', certModel: '', skus: [sku('T-Black', '6GB', '128GB')] },
  { id: 'vnt', name: 'Vernet', internalCode: 'Vernet-K10DK', certModel: 'VNT-K10', skus: [sku('K10DK 黑', '8GB', '256GB'), sku('K10CK 银', '12GB', '512GB')] },
  { id: 'multi', name: 'Multi', internalCode: 'Laurel-K24/K34', certModel: '', skus: [sku('N-Black', '8GB', '128GB')] },
];
const idx2 = FC.buildIndex(P2);
ok('B1 纯代号前缀必须紧跟 "-"：Vantor6R-M10D 不会被 Vantor6 匹到；Vantor6-K20B 会', FC.lookup(idx2, 'Vantor6R-M10D') === null && FC.lookup(idx2, 'Vantor6-K20B') && FC.lookup(idx2, 'Vantor6-K20B').p.id === 'vn6');
ok('B1b 纯代号 Vantor6R（数字+字母结尾）也能当前缀：Vantor6R-M10D 命中，Vantor6-K20B 不命中', (() => { const i = FC.buildIndex([{ id: 'r', name: 'Maple 2 LTE', internalCode: 'Vantor6R', skus: [sku('k', '4GB', '128GB')] }]); return FC.lookup(i, 'Vantor6R-M10D') && FC.lookup(i, 'Vantor6R-M10D').p.id === 'r' && FC.lookup(i, 'Vantor6-K20B') === null; })());
ok('B7 空格写法的代号整字段也是精确键：内部代号 "Tovik K10DK" → Tovik-K10DK 精确 strong', (() => { const i = FC.buildIndex([{ id: 's', name: 'S', internalCode: 'Tovik K10DK', skus: [sku('k', '8GB', '256GB')] }]); const l = FC.lookup(i, 'Tovik-K10DK'); return l && l.layer === 1 && l.strong; })());
ok('B2 自带字母后缀的候选（Everest-K10C）不当前缀：K10CK 不被匹到', FC.lookup(idx2, 'Everest-K10CK') === null);
ok('B3 候选等于 FOB 库里另一个型号 → 不当前缀', FC.lookup(idx2, 'Laurel-K24-X', { otherKeys: new Set(['LAUREL-K24']) }) === null);
const l10 = FC.lookup(idx2, 'Vernet-K10CK');
ok('B4 Vernet-K10CK：internalCode 只对 DK 精确、VNT-K10 不是前缀，但代码样传播名 Vernet 可作前缀 → 再由 SKU「K10CK 银」唯一细化 → strong，12GB/512GB', l10 && l10.p.id === 'vnt' && l10.sku && l10.sku.name === 'K10CK 银' && l10.strong && FC.deriveScope(l10.p, l10.skus).ram === '12GB', l10 && l10.via);
const l11 = FC.lookup(idx2, 'Vernet-K10DK');
ok('B5 SKU 细化：internalCode 精确命中后，sku.name「K10DK 黑」的 token K10DK 是型号后缀 → 只取该 SKU 8GB/256GB', l11 && l11.sku && l11.sku.name === 'K10DK 黑' && FC.deriveScope(l11.p, l11.skus).ram === '8GB', l11 && { via: l11.via });
ok('B6 多码字段：internalCode "Laurel-K24/K34" 切 token → Laurel-K34 精确命中；"Tovik-K10DK/CK" → Tovik-K10CK', FC.lookup(idx2, 'Laurel-K34') && FC.lookup(idx2, 'Laurel-K34').p.id === 'multi' && FC.lookup(idx2, 'Laurel-K34').strong && FC.lookup(FC.buildIndex([{ id: 'w', name: 'W', internalCode: 'Tovik-K10DK/CK', skus: [sku('k', '8GB', '256GB')] }]), 'Tovik-K10CK') !== null);

// 空卡下探
const P3 = [
  { id: 'stockflow', name: 'AutoCard', internalCode: '', certModel: '', skus: [sku('Tovik-K10DK', '', '')] },   // 进销存自动建卡：SKU 名=型号但配置全空
  { id: 'hand', name: 'HandCard', internalCode: 'Tovik-K10DK', certModel: '', skus: [sku('黑', '8GB', '256GB')] },
];
const l12 = FC.lookup(FC.buildIndex(P3), 'Tovik-K10DK');
ok('S1 优先层是空卡 → 下探到有配置的手工卡（internalCode）', l12 && l12.p.id === 'hand' && FC.deriveScope(l12.p, l12.skus).ram === '8GB', l12 && { id: l12.p.id });
const P3b = [{ id: 'stockflow2', name: 'Auto', internalCode: 'Tovik-K10DK', skus: [sku('x', '', '')] }, { id: 'hand2', name: 'Hand', internalCode: 'Tovik-K10DK', skus: [sku('y', '8GB', '256GB')] }];
const l12b = FC.lookup(FC.buildIndex(P3b), 'Tovik-K10DK');
ok('S1b 同层同码：空卡 + 有值卡 → 不算歧义，strong，取有值卡', l12b && l12b.p.id === 'hand2' && l12b.strong && !l12b.ambiguous && l12b.nHit === 1, l12b && { id: l12b.p.id, strong: l12b.strong, n: l12b.nHit });
const P3c = [{ id: 'auto', name: 'Alder Tab(Tovik)', skus: [sku('Tovik-K10AP', '', ''), sku('Tovik-K10CK', '', '')] }, { id: 'hand3', name: 'Alder Tab 2', certModel: 'Tovik-K10', matteMode: 'all', packaging: ['Inbox键盘'], skus: [sku('K10CK 绿', '8GB', '128GB'), sku('K10AP 灰', '8GB', '256GB')] }];
const l12c = FC.lookup(FC.buildIndex(P3c), 'Tovik-K10CK');
ok('S1c 精确层只有空卡（进销存自动卡）→ 下探到前缀+SKU 细化的手工卡：8GB/128GB，strong', l12c && l12c.p.id === 'hand3' && l12c.strong && FC.deriveScope(l12c.p, l12c.skus).ram === '8GB' && FC.deriveScope(l12c.p, l12c.skus).rom === '128GB', l12c && { id: l12c.p.id, via: l12c.via });
const P5 = [{ id: 'm', name: 'Alder Tab', internalCode: 'Tovik-K10DK', skus: [sku('黑', '8GB', '256GB'), sku('银', '12GB', '512GB')] }];
const l13 = FC.lookup(FC.buildIndex(P5), 'Tovik-K10DK');
ok('S4 产品级命中但多 SKU 配置不同（联合值 8GB/12GB）→ 不算强匹配（multi），RAM/ROM 不锁', l13 && !l13.strong && l13.multi === true && FC.deriveScope(l13.p, l13.skus).ram === '8GB/12GB', l13 && { strong: l13.strong, multi: l13.multi });
const e13 = FC.effective({ cfg: { ram: '12GB' } }, Object.assign(FC.deriveScope(l13.p, l13.skus), { product: { id: 'm', name: 'Alder Tab' }, sku: '', via: '内部代号', strong: false, multi: true, nSku: 2, nHit: 1 }));
ok('S4b 联合值场景：手工 12GB 优先可改，tip 提示把 SKU 名写成型号', e13.ram.src === 'manual' && e13.ram.v === '12GB' && !e13.ram.readonly && /SKU 名写成型号/.test(e13.tip), e13.tip);
// 多卡同码但配置一致 → 无害
const P4 = [{ id: 'x1', name: 'X', internalCode: 'X-1', skus: [sku('a', '8GB', '256GB')] }, { id: 'x2', name: 'X clone', internalCode: 'X-1', skus: [sku('b', '8GB', '256GB')] }];
ok('S2 多卡同码但推导结果一致 → 视为无歧义（strong）', FC.lookup(FC.buildIndex(P4), 'X-1').strong === true);
// matteMode 缺省时看 s.matte
ok('S3 matteMode 缺省 + s.matte=true → 雾面屏（与路线图导出口径一致）', FC.deriveScope({ packaging: [] }, [sku('k', '', '', { matte: true })]).text === '雾面屏');

// M 批量 + 别名
const m = FC.mapModels(P, { 'TOVIK-K10DK': 'Tovik-K10DK', 'PB-K10B': 'PB-K10B', 'ZZZ': ['Laurel 99', 'PB-K10C'] });
ok('M1 mapModels：命中带 product/sku/via/strong；别名数组第二个名字命中并标注；未命中缺席', m['TOVIK-K10DK'] && m['TOVIK-K10DK'].sku === 'Tovik-K10DK' && m['TOVIK-K10DK'].strong && m['PB-K10B'].sku === '' && m['ZZZ'] && m['ZZZ'].product.id === 'c' && /别名/.test(m['ZZZ'].via), Object.keys(m));

// E 逐字段优先级
const e1 = FC.effective({ cfg: { ram: '4G', rom: '', text: '教育版' } }, m['TOVIK-K10DK']);
ok('E1 强匹配：RAM/ROM 只读 roadmap；手工 4G(→4GB) 被遮住进 shadow/tip；配置 = 路线图标签；手工文本 叠加', e1.ram.src === 'roadmap' && e1.ram.readonly && e1.ram.shadow === '4GB' && e1.rom.src === 'roadmap' && e1.text.v === '雾面屏、Inbox键盘、Chip X1；教育版' && e1.text.manual === '教育版' && !e1.text.readonly && /RAM 手工值「4GB」/.test(e1.tip), e1);
ok('E1b 手工 8g 与路线图 8GB 是同一个值 → 不报 shadow', FC.effective({ cfg: { ram: '8g' } }, m['TOVIK-K10DK']).ram.shadow === '');
ok('E1c 配置列叠加去重：手工「雾面屏、教育版」与路线图标签重复的片段不再显示', FC.effective({ cfg: { text: '雾面屏、教育版' } }, m['TOVIK-K10DK']).text.v === '雾面屏、Inbox键盘、Chip X1；教育版');
const e2 = FC.effective({ cfg: { ram: '4GB', rom: '', text: '' } }, null);
ok('E2 没对上路线图 → 手工值生效（manual，可改）', e2.ram.src === 'manual' && !e2.ram.readonly && e2.rom.src === '' && e2.text.v === '' && !e2.anyRoadmap && e2.tip === '', e2);
const weak = Object.assign({}, FC.deriveScope(l5.p, l5.skus), { product: { id: 'a', name: 'Product A' }, sku: '', via: l5.via, strong: false, ambiguous: false, nHit: 1 });
const e3 = FC.effective({ cfg: { ram: '6GB', rom: '', text: '' } }, weak);
ok('E3 弱匹配（前缀）：手工 RAM 6GB 优先且可改（hint 记路线图值）；ROM 空 → 显示路线图值但 src=hint 可改', e3.ram.src === 'manual' && e3.ram.v === '6GB' && e3.ram.hint === '8GB/12GB' && !e3.ram.readonly && e3.rom.src === 'hint' && e3.rom.v === '256GB/512GB' && !e3.rom.readonly && /推测/.test(e3.tip), e3);
const e4 = FC.effective({ cfg: { ram: '', rom: '', text: '带手写笔' } }, Object.assign({}, m['PB-K10B'], { text: '' }));
ok('E4 路线图给了 RAM/ROM 但配置为空 → 配置只有手工「带手写笔」', e4.ram.src === 'roadmap' && e4.text.v === '带手写笔' && e4.text.src === 'manual', e4);
ok('E5 旧存档记录没有 cfg / null 记录 → 不抛错', FC.effective({ display: 'X' }, null).ram.src === '' && FC.effective(null, null).text.v === '');
ok('E6 匹配到但路线图没填 RAM/ROM → tip 说明「路线图未填」且不再说「只读」', (() => { const tp = FC.effective({}, Object.assign({}, m['PB-K10B'], { ram: '', rom: '' })).tip; return /路线图未填 RAM\/ROM/.test(tp) && !/只读/.test(tp); })());

console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
