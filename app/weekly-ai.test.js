// app/weekly-ai.test.js — 周报 AI 叙述：事实清单 / 提示词 / 编数校验
const A = require('./weekly-ai.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d) : '')); if (!c) f++; };

// 假的芯片解析器：按 id 返回值，'—' 代表算不出
const WC = {
  chipLabel: cfg => ({ week: '当前周号', wow: 'WoW%', soYoy: 'SO同比(YTD)', dos: '渠道DOS', topRise: 'WoW涨幅最大', dead: '没数的' }[cfg.id] || cfg.id),
  resolveChip: cfg => ({ week: 'W34', wow: '-8%', soYoy: '+30%', dos: '45', topRise: '墨西哥', dead: '—' }[cfg.id]),
};
const palette = [{ cfg: { id: 'week' } }, { cfg: { id: 'wow' } }, { cfg: { id: 'soYoy' } }, { cfg: { id: 'dos' } }, { cfg: { id: 'topRise' } }, { cfg: { id: 'dead' } }];

// —— 事实清单 ——
const facts = A.factsFrom(palette, {}, WC);
ok('F1 解析出全部有数芯片', facts.length === 5, facts);
ok('F2 算不出的芯片被丢掉(不喂「无数据」诱导模型编)', !facts.some(x => x.label === '没数的'));
ok('F3 标签与值成对', facts[1].label === 'WoW%' && facts[1].value === '-8%', facts[1]);
ok('F4 同标签同值去重', A.factsFrom(palette.concat([{ cfg: { id: 'wow' } }]), {}, WC).length === 5);
ok('F5 空料架给空清单', A.factsFrom([], {}, WC).length === 0);

// —— 提示词 ——
const msgs = A.buildMessages({ facts, style: '大区整体销售：W30 WoW +5%，SO同比 +12%。', scopeLabel: '产业整体' });
ok('P1 system 含「只能使用」铁律', /只能使用/.test(msgs[0].content));
ok('P2 明确禁止自行计算换算', /严禁自己计算|换算/.test(msgs[0].content));
ok('P2b 因果只许引用原因候选；必须覆盖累计/同比/WoW/库存四类；3~6 句', /原因候选/.test(msgs[0].content) && /累计SO与同比/.test(msgs[0].content) && /3~6 句/.test(msgs[0].content));
ok('P3 事实清单进了 user 消息', /WoW%：-8%/.test(msgs[1].content), msgs[1].content.slice(0, 200));
ok('P4 文风样例进了 user 消息且注明只学写法', /文风样例/.test(msgs[1].content) && /不要搬里面的数字/.test(msgs[1].content));
ok('P5 范围写明', /产业整体/.test(msgs[1].content));
const msgs2 = A.buildMessages({ facts, style: '', scopeLabel: '按系列' });
ok('P6 没有文风样例时不出现该段', !/文风样例/.test(msgs2[1].content));

// —— 编数校验 ——
ok('V1 只用清单里的数 → 通过', A.verifyNumbers('W34 WoW -8%，SO同比 +30%，渠道DOS 45 天。', facts).ok);
ok('V2 出现清单外的数 → 抓出来', (() => { const v = A.verifyNumbers('本周卖了 12345 台。', facts); return !v.ok && v.unknown.indexOf('12345') >= 0; })());
ok('V3 周号/连续N周这类小整数不误伤', A.verifyNumbers('连续 4 周下滑，第 34 周。', facts).ok);
ok('V4 千分位与负号归一后能匹配', A.verifyNumbers('DOS 为 45 天，WoW -8%。', facts).ok);
ok('V5 numsIn 抽数正确', JSON.stringify(A.numsIn('a -1,234.5 b 7%')) === JSON.stringify(['1234.5', '7']), A.numsIn('a -1,234.5 b 7%'));

// —— report → 完整事实（2026-09-21 重做的核心）——
const SC = { curYear: 2026, prevYear: 2025, asOf: '2026-09-20', weekLabels: ['W30', 'W31', 'W32', 'W33', 'W34', 'W35', 'W36', 'W37', 'W38'],
  total: { cumCur: 13688, cumPrev: 11279, yoy: 0.2135, siCur: 13426, siPrev: 10887, siYoy: 0.2332, weekly: [603, 693, 773, 758, 695, 690, 576, 612, 578], wow: -0.0556, wowWeeks: [37, 38], inv: 1154, dos: 13, dcfdc: 2367, flowInv: 3521, flowDos: 40, hasAu: 0 },
  rows: [
    { key: 'Product A', cumCur: 3096, cumPrev: 2509, yoy: 0.234, wow: 0.107, dos: 12, flowDos: 31, last4: 601, weekly: [130, 184, 181, 139, 129, 164, 123, 149, 165] },
    { key: 'Product B', cumCur: 2000, cumPrev: 0, yoy: null, wow: -0.32, dos: 130, flowDos: 210, last4: 300, weekly: [90, 80, 70, 60, 50, 45, 40, 35, 30] },
    { key: 'Product C', cumCur: 500, cumPrev: 400, yoy: 0.25, wow: 0.02, dos: 20, flowDos: 50, last4: 100, weekly: [10, 12, 11, 13, 12, 14, 15, 16, 17] },
  ] };
const RF = A.factsFromReport(SC, { scopeLabel: '智利', week: 'W38', rowLabel: '产品' });
const get = l => (RF.find(f => f.label === l) || {}).value;
ok('R1 累计SO/去年同期/同比 全进清单（用户要的「累计SO同比」）', get('26年累计SO') === '13,688' && get('25年同期SO') === '11,279' && get('累计SO同比') === '+21%', RF.slice(0, 6));
ok('R2 累计SI/同期/同比 也进清单', get('26年累计SI') === '13,426' && get('累计SI同比') === '+23%');
ok('R3 近9周序列带周号；WoW 写明比的两周', /W30 603，W31 693/.test(get('近9周SO') || '') && get('WoW环比（W37→W38）') === '-5.6%', RF.filter(f => f.group === 'trend'));
ok('R4 库存/DOS/国家仓/全流程', get('渠道库存') === '1,154' && get('渠道DOS') === '13天' && get('国家仓+FDC库存') === '2,367' && get('全流程DOS') === '40天');
ok('R5 明细 Top 行带同比/WoW/DOS；涨跌幅最大；DOS 超阈值；连续 4 周下滑', /累计SO 3,096，同比\+23%，WoW\+11%，DOS 12天/.test(get('产品 Top1：Product A') || '') && /Product A/.test(get('WoW涨幅最大产品') || '') && /Product B/.test(get('WoW跌幅最大产品') || '') && /Product B\(130天\)/.test(get('渠道DOS超120天产品') || '') && get('连续4周下滑产品') === 'Product B', RF.filter(f => f.group === 'rows'));
ok('R6 去年同期无数据 → 明说「无法同比」而不是静默丢掉', (() => { const sc2 = JSON.parse(JSON.stringify(SC)); sc2.total.cumPrev = 0; sc2.total.siPrev = 0; const F2 = A.factsFromReport(sc2, {}); return (F2.find(f => f.label === '累计SO同比') || {}).value === '去年同期无数据，无法同比' && (F2.find(f => f.label === '累计SI同比') || {}).value === '去年同期无数据，无法同比'; })());
ok('R7 空 scope 给空清单', A.factsFromReport(null, {}).length === 0 && A.factsFromReport({ total: null }, {}).length === 0);

// —— 原因候选 + 校验白名单 ——
const H = require('./latam-holidays-core.js');
const CX = A.contextFacts({ country: '智利', from: '2026-09-14', to: '2026-09-20', userNote: '渠道备货偏保守', countryNotes: '', H });
ok('X1 节假日进原因候选（智利 W38 国庆）', CX.holidays.length === 1 && /国庆日/.test(CX.holidays[0]) && CX.userNote === '渠道备货偏保守', CX);
const m3 = A.buildMessages({ facts: RF, scopeLabel: '智利', week: 'W38', context: CX });
ok('X2 提示词里有【原因候选】含节假日与用户背景；开头句式「智利：截止W38，」', /【原因候选】/.test(m3[1].content) && /国庆日/.test(m3[1].content) && /渠道备货偏保守/.test(m3[1].content) && /「智利：截止W38，」/.test(m3[0].content));
ok('X3 无原因候选时明确要求不写原因', /不要写任何原因或预测/.test(A.buildMessages({ facts: RF, scopeLabel: '智利' })[1].content));
const txt = '智利：截止W38，26年累计SO 13,688台，同比+21%；累计SI 13,426台，同比+23%；W37→W38 WoW -5.6%，主要原因为9/18~9/19国庆放假；渠道DOS 13天，Product B 渠道DOS 130天需关注。预计假期后回升。';
ok('V6 新校验：清单/标签/节假日里的数、周号、日期、年份都不算编数', A.verifyNumbers(txt, RF, CX).ok, A.verifyNumbers(txt, RF, CX));
ok('V7 23.0% 与 23% 视为同一个数；真编的数仍抓出', A.verifyNumbers('同比+23.0%', RF).ok && !A.verifyNumbers('累计SO 99,999 台', RF).ok);

// —— 生成（注入假 chat）——
(async () => {
  const good = await A.generate({ facts, style: '', scopeLabel: '产业整体', chat: async () => ({ content: '```\n根据数据，W34 WoW -8%，SO同比 +30%。\n```' }) });
  ok('G1 去掉代码围栏与「根据数据」前缀', good.text === 'W34 WoW -8%，SO同比 +30%。', good.text);
  ok('G2 附带校验结果', good.verify && good.verify.ok === true);
  const bad = await A.generate({ facts, style: '', scopeLabel: '产业整体', chat: async () => ({ content: '本周售出 98765 台，创新高。' }) });
  ok('G3 编出来的数被标记', bad.verify && bad.verify.ok === false && bad.verify.unknown.indexOf('98765') >= 0, bad.verify);
  const err = await A.generate({ facts, style: '', chat: async () => ({ error: '连不上' }) });
  ok('G4 模型报错如实返回', err.error === '连不上');
  const empty = await A.generate({ facts: [], missing: ['国家块'], chat: async () => ({ content: 'x' }) });
  ok('G5 无数据时不调模型直接提示，并列出缺哪些模块', /没有可用数据/.test(empty.error || '') && /国家块/.test(empty.error || ''));
  const blank = await A.generate({ facts, chat: async () => ({ content: '   ' }) });
  ok('G6 模型返空给可读提示', /为空/.test(blank.error || ''));
  console.log(f ? (f + ' FAILED') : 'ALL PASS');
  process.exit(f ? 1 : 0);
})();
