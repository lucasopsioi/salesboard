// app/intent-core.test.js — 意图识别三层：正则快速路径 / 模型结构化输出 / 代码校验与合并
const IC = require('./intent-core.js');
const CC = require('./conclusion-check.js');
const AC = require('./analytics-core.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 400) : '')); if (!c) f++; };
const ctx = { products: ['Cedar 1', 'Cedar 1 Plus', 'Willow 4', 'Alder Tab 2'], countries: ['墨西哥', '巴西', '智利', '南美区'] };

// ① 正则快速路径
const r1 = IC.fromRegex('哪个国家 Cedar 1 卖得最好？', CC, AC, ctx);
ok('R1 排名题：kind=rank dim=country by=cumCur desc，实体逐字命中，有把握', r1.kind === 'rank' && r1.dim === 'country' && r1.rank.by === 'cumCur' && r1.rank.order === 'desc' && r1.entities.products.join() === 'Cedar 1' && r1.confident, r1);
const r2 = IC.fromRegex('哪些产品在走弱？', CC, AC, ctx);
ok('R2 清单题：kind=health 周销走弱，dim=product 明确', r2.kind === 'health' && r2.health.join() === '周销走弱' && r2.dim === 'product' && r2.confident, r2);
const r3 = IC.fromRegex('Cedar 1 Plus 拿到巴西能卖多少？参考 Cedar 1 的历史', CC, AC, ctx);
ok('R3 预估题：本品/类比品/目标国角色齐全，长名不被短名截断', r3.kind === 'estimate' && r3.estimate && r3.estimate.product === 'Cedar 1 Plus' && r3.estimate.analogs.join() === 'Cedar 1' && r3.estimate.countries.join() === '巴西' && r3.entities.products.join() === 'Cedar 1 Plus,Cedar 1', r3);
const r4 = IC.fromRegex('未来 8 周哪个系列会断货？DOS 要压到 90 天需要减多少库存', CC, AC, ctx);
ok('R4 前瞻题：weeks=8 明确、dosTarget=90、dim=series，rank 让位（DOS 目标题不做单指标排名）', r4.kind === 'outlook' && r4.outlook.weeks === 8 && r4.weeksExplicit && r4.outlook.dosTarget === 90 && r4.dim === 'series' && r4.rank === null, r4);
const r5 = IC.fromRegex('聊聊最近的情况', CC, AC, ctx);
ok('R5 无意图：kind=other，没把握 → 该问模型', r5.kind === 'other' && !r5.confident, r5);
const r6 = IC.fromRegex('卖得最好的是哪个？', CC, AC, ctx);
ok('R6 有排名意图但维度没依据 → 没把握（正则 dim 落到默认值）', r6.kind === 'rank' && !r6.dimExplicit && !r6.confident, r6);

// ② JSON 解析 + 校验
const p1 = IC.parseJson('```json\n{"kind":"rank","dim":"country","rank":{"by":"cumCur","order":"desc"}}\n```');
ok('P1 去围栏解析', p1.kind === 'rank' && p1.rank.by === 'cumCur');
const v1 = IC.validate({ kind: 'rank', dim: 'galaxy', rank: { by: 'sales', order: 'desc' }, health: ['周销走弱', '瞎编'], entities: { products: ['cedar1', 'Laurel 99'], countries: ['巴西'] }, outlook: { weeks: 999, dosTarget: 5 } }, ctx);
ok('V1 校验：坏枚举丢弃并记错，实体名大小写/空格容错，超范围周数与 DOS 目标丢弃', v1.value.dim === null && v1.value.rank === null && v1.value.health.join() === '周销走弱' && v1.value.entities.products.join() === 'Cedar 1' && v1.value.entities.countries.join() === '巴西' && v1.value.outlook.weeks === 12 && v1.value.outlook.dosTarget === null && v1.errors.length >= 5, v1);
ok('V2 校验：非对象拒绝', IC.validate('x', ctx).value === null && IC.validate(null, ctx).value === null);
ok('V3 matchName：歧义（多个候选）不猜', IC.matchName('cedar 1', ['Cedar 1', 'CEDAR 1']) === null && IC.matchName('cedar-1', ['Cedar 1']) === 'Cedar 1');

// ③ 合并：正则优先，模型补空
const m1 = IC.merge(r6, { kind: 'rank', dim: 'series', rank: { by: 'yoy', order: 'desc' }, health: null, estimate: null, outlook: null, entities: { products: [], countries: [] } });
ok('M1 正则有 rank（cumCur）→ 模型的 rank 不覆盖；正则 dim 无依据 → 采纳模型 dim=series', m1.rank.by === 'cumCur' && m1.dim === 'series' && m1.source === 'regex+llm', m1);
const m2 = IC.merge(r5, { kind: 'health', dim: 'product', rank: null, health: ['压货嫌疑'], estimate: null, outlook: null, entities: { products: [], countries: ['墨西哥'] } });
ok('M2 正则无意图 → 模型定 kind=health + 清单 + 国家实体', m2.kind === 'health' && m2.health.join() === '压货嫌疑' && m2.dim === 'product' && m2.entities.countries.join() === '墨西哥', m2);
const m3 = IC.merge(r4, { kind: 'outlook', dim: 'country', rank: null, health: null, estimate: null, outlook: { weeks: 'toYearEnd', dosTarget: 60, plan: true }, entities: { products: [], countries: [] } });
ok('M3 前瞻题：正则周数明确、DOS 目标已有 → 模型不覆盖；plan 可补 true；dim 明确不改', m3.outlook.weeks === 8 && m3.outlook.dosTarget === 90 && m3.outlook.plan === true && m3.dim === 'series', m3);

// ④ resolve：有把握不调模型；没把握调模型；模型坏 JSON / 超时 / 拒答 → 回退正则
(async () => {
  let calls = 0;
  const chatOk = async (p) => { calls++; return { content: '{"kind":"rank","dim":"series","rank":{"by":"yoy","order":"desc"},"entities":{"products":[],"countries":[]}}' }; };
  const a1 = await IC.resolve('哪个国家 Cedar 1 卖得最好？', { CC, AC, ctx, chat: chatOk });
  ok('S1 有把握：不调模型，source=regex', a1.source === 'regex' && a1.llmCalled === false && calls === 0, a1);
  const a2 = await IC.resolve('卖得最好的是哪个？', { CC, AC, ctx, chat: chatOk });
  ok('S2 没把握：调模型一次，维度补成 series，rank 仍是正则的 cumCur', calls === 1 && a2.source === 'regex+llm' && a2.dim === 'series' && a2.rank.by === 'cumCur' && a2.llmCalled, a2);
  const a3 = await IC.resolve('聊聊最近的情况', { CC, AC, ctx, chat: async () => ({ content: '抱歉我无法判断' }) });
  ok('S3 模型没给 JSON → regex-fallback，仍返回正则结果', a3.source === 'regex-fallback' && /bad json/.test(a3.llmError) && a3.kind === 'other', a3);
  const a4 = await IC.resolve('聊聊最近的情况', { CC, AC, ctx, chat: () => new Promise(() => {}), timeoutMs: 50 });
  ok('S4 模型超时 → regex-fallback（不阻塞）', a4.source === 'regex-fallback' && /timeout/.test(a4.llmError), a4);
  const a5 = await IC.resolve('聊聊最近的情况', { CC, AC, ctx, chat: chatOk, useLLM: false });
  ok('S5 useLLM=false：纯正则', a5.source === 'regex' && a5.llmCalled === false);
  const pr = IC.buildPrompt('x', ctx);
  ok('S6 提示词带 schema、产品名单、国家名单，要求只出 JSON', /JSON Schema/.test(pr.system) && pr.system.indexOf('Cedar 1 Plus') > 0 && pr.system.indexOf('南美区') > 0 && /只输出一个 JSON/.test(pr.system));
  console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
})();
