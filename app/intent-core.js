/* ============================================================
   Salesboard — intent-core.js（意图识别：正则快速路径 + 小模型结构化输出 + 代码校验兜底，2026-09-15 里程碑 8）
   原来问题意图（排名/清单/预估/前瞻、维度、周数、DOS 目标、产品与国家角色）全靠 conclusion-check 里的正则：
   命中就准（三套评测 100%），没命中就整题失去代码预算的保护。现在三层：
     ① fromRegex：原有正则一次算完 → 有明确意图 + 明确维度 = 「有把握」，直接用（零延迟、零 token）
     ② 没把握 → 让模型按固定 JSON 结构（SCHEMA）判一次：只出结构，不出结论
     ③ validate：枚举/范围/实体名逐字段校验，认不出的字段丢弃；merge 时正则已判出的字段永远优先，模型只补空
   纯函数 + 一个 resolve(async)。浏览器挂 window.IntentCore，Node 单测 require。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.IntentCore = api;
})(this, function () {
  'use strict';
  const KINDS = ['rank', 'health', 'estimate', 'outlook', 'compare', 'other'];
  const DIMS = ['product', 'series', 'line', 'country', 'cluster', 'region', 'model', 'family'];
  const RANK_BY = ['dos', 'flowDos', 'contribution', 'rev', 'netAsp', 'gmr', 'yoy', 'cumCur'];
  const HEALTH_KEYS = ['周销走弱', '周销走强', '同比下滑', '渠道去库存', '压货嫌疑', '库存风险_按渠道DOS降序', '不可比_去年同期为0', '红灯'];
  const SCHEMA = {
    type: 'object',
    properties: {
      kind: { enum: KINDS, description: 'rank=问谁最高/最低/第一（单选）；health=问哪些在走弱/去库存/压货/红灯（清单）；estimate=问某产品拿到某国能卖多少/有没有机会；outlook=问未来/全年/断货/DOS 压到多少/主推组合；compare=A 对比 B；other=以上都不是' },
      dim: { enum: DIMS.concat([null]), description: '问题要比较/列出的对象维度：product 产品、series 系列、line 产品线、country 国家、cluster 国家组、region 区域、model 型号；判断不了给 null' },
      rank: { type: ['object', 'null'], properties: { by: { enum: RANK_BY, description: 'dos 渠道DOS、flowDos 全流程DOS、contribution 贡献量、rev 收入、netAsp 净售价、gmr 销毛率、yoy SO同比、cumCur 累计SO' }, order: { enum: ['asc', 'desc'] } } },
      health: { type: ['array', 'null'], items: { enum: HEALTH_KEYS } },
      estimate: { type: ['object', 'null'], properties: { product: { type: ['string', 'null'], description: '本品（要预估的产品）' }, analogs: { type: 'array', items: { type: 'string' }, description: '类比/参照品' }, countries: { type: 'array', items: { type: 'string' }, description: '目标国家' } } },
      outlook: { type: ['object', 'null'], properties: { weeks: { description: '预测周数：整数，或 "toYearEnd" 表示到年底/全年' }, dosTarget: { type: ['number', 'null'], description: 'DOS 目标天数（问「压到 90 天」就是 90）' }, plan: { type: 'boolean', description: '是否规划题（主推/组合/砍谁/资源怎么放）' } } },
      entities: { type: 'object', properties: { products: { type: 'array', items: { type: 'string' } }, countries: { type: 'array', items: { type: 'string' } } } },
    },
    required: ['kind', 'dim'],
  };
  const DIM_EXPLICIT_RE = /系列|产品|哪款|机型|型号|产品线|条线|哪条|两条|(音频|平板)(线|的|整体)|product ?line|(^|[^a-z])line([^a-z]|$)|国家|哪国|哪个国|国家组|区域|大区|谁/i;
  const PLAN_RE = /(主推|组合|冲量|规划|策略|保留|砍掉|清谁|推谁|留哪|资源)/;
  const CMP_RE = /(对比|比较|相比|比一下|比比|比一比|vs|versus|谁更|谁强|谁卖得|哪个更|哪个卖得|跟.{1,20}比)/i;

  /* ① 正则快速路径：把 conclusion-check 的判定一次算完 */
  function fromRegex(q, CC, AC, ctx) {
    q = String(q || '');
    const r = { source: 'regex', kind: 'other', dim: null, dimExplicit: false, rank: null, health: null, isEstimate: false, isOutlook: false, isCompare: false, outlook: null, weeksExplicit: false, estimate: null, entities: { products: [], countries: [] }, confident: false };
    if (!CC) return r;
    r.dim = CC.dimOf ? CC.dimOf(q) : null; r.dimExplicit = DIM_EXPLICIT_RE.test(q);
    r.isOutlook = !!(CC.outlookIntent && CC.outlookIntent(q));
    r.isEstimate = !!(CC.estimateIntent && CC.estimateIntent(q));
    r.isCompare = CMP_RE.test(q);
    r.health = (CC.healthIntent && CC.healthIntent(q)) || null;
    if (r.isOutlook && CC.outlookParams) { const p = CC.outlookParams(q); r.outlook = { weeks: p.weeks, dosTarget: p.dosTarget, plan: PLAN_RE.test(q) }; r.weeksExplicit = /(\d{1,2})\s*周|(\d{1,2})\s*个?月|季度|Q[34]|下半年|H2|年底|全年/.test(q); }
    const dosQ = r.isOutlook && r.outlook.dosTarget != null, planQ = r.isOutlook && r.outlook.plan;
    r.rank = (dosQ || planQ) ? null : ((CC.intentOf && CC.intentOf(q)) || null);
    if (AC && ctx && Array.isArray(ctx.countries)) { try { r.entities.countries = AC.countriesIn(q, ctx.countries); } catch (e) {} }
    if (ctx && Array.isArray(ctx.products)) {   // 长名先遮蔽再找短名：「Cedar 1 Plus … 参考 Cedar 1」两个都算，「Cedar 1 Plus」不会再被当成「Cedar 1」
      let masked = q; const found = [];
      ctx.products.filter(Boolean).slice().sort((a, b) => b.length - a.length).forEach(pn => { let i = masked.indexOf(pn); if (i < 0) return; found.push(pn); while (i >= 0) { masked = masked.slice(0, i) + ' '.repeat(pn.length) + masked.slice(i + pn.length); i = masked.indexOf(pn); } });
      r.entities.products = found;
    }
    if (r.isEstimate && CC.pickEstimateRoles && r.entities.products.length) { try { const ro = CC.pickEstimateRoles(q, r.entities.products, r.entities.countries); r.estimate = { product: ro.product || null, analogs: ro.analogs || [], countries: ro.countries || [] }; } catch (e) {} }
    r.kind = r.isEstimate ? 'estimate' : r.isOutlook ? 'outlook' : r.rank ? 'rank' : r.health ? 'health' : r.isCompare ? 'compare' : 'other';
    r.confident = r.kind !== 'other' && (r.dimExplicit || r.kind === 'estimate' || r.kind === 'compare');
    return r;
  }

  /* ② 给模型的提示：只出 JSON */
  function buildPrompt(q, ctx) {
    const prods = ((ctx && ctx.products) || []).slice(0, 120), ctys = ((ctx && ctx.countries) || []).slice(0, 60);
    const system = '你是销售数据分析系统的「意图解析器」。只输出一个 JSON 对象，不要解释、不要 markdown 围栏。字段定义（JSON Schema）：' + JSON.stringify(SCHEMA)
      + '\n规则：① kind 按定义选一个；② dim 是问题要比较/列出的对象维度，「哪个国家」→country，「哪款/哪个产品/谁」→product，「哪个系列」→series，「平板线/音频线整体」→line，判断不了给 null；'
      + '③ rank 只在 kind=rank 时给（by/order），「卖得最好」=cumCur desc，「库存最健康」=dos asc，「库存风险最大」=dos desc，「增长最快」=yoy desc，「拖后腿」=yoy asc；'
      + '④ outlook.weeks：「未来 8 周」=8，「下季度」=13，「N 个月」=N×4，「年底/全年」="toYearEnd"，没说给 12；dosTarget 只在问「压到/降到 N 天」时给数字；'
      + '⑤ entities 里只写问题中**逐字出现**的产品名和国家名（从下面名单里挑），没有就给空数组；不要猜、不要补全。'
      + '\n产品名单：' + JSON.stringify(prods) + '\n国家名单：' + JSON.stringify(ctys);
    return { system, messages: [{ role: 'user', content: '问题：' + String(q || '') }] };
  }
  function parseJson(text) {
    const s = String(text || '').replace(/```json|```/gi, '');
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a < 0 || b <= a) throw new Error('no json object');
    return JSON.parse(s.slice(a, b + 1));
  }

  /* ③ 校验：枚举/范围/实体逐字段，认不出就丢，绝不把模型的自由发挥带进代码路径 */
  function matchName(n, list) {
    const s = String(n || '').trim(); if (!s || !Array.isArray(list)) return null;
    if (list.indexOf(s) >= 0) return s;
    const low = s.toLowerCase().replace(/[\s\-_]/g, '');
    const hit = list.filter(x => String(x).toLowerCase().replace(/[\s\-_]/g, '') === low);
    return hit.length === 1 ? hit[0] : null;
  }
  function validate(obj, ctx) {
    const errors = []; const v = { kind: 'other', dim: null, rank: null, health: null, estimate: null, outlook: null, entities: { products: [], countries: [] } };
    if (!obj || typeof obj !== 'object') return { value: null, errors: ['not an object'] };
    if (KINDS.indexOf(obj.kind) >= 0) v.kind = obj.kind; else errors.push('kind:' + obj.kind);
    if (obj.dim == null) v.dim = null; else if (DIMS.indexOf(obj.dim) >= 0) v.dim = obj.dim; else errors.push('dim:' + obj.dim);
    if (obj.rank && typeof obj.rank === 'object') {
      if (RANK_BY.indexOf(obj.rank.by) >= 0 && (obj.rank.order === 'asc' || obj.rank.order === 'desc')) v.rank = { by: obj.rank.by, order: obj.rank.order };
      else errors.push('rank:' + JSON.stringify(obj.rank));
    }
    if (Array.isArray(obj.health)) { const ks = obj.health.filter(k => HEALTH_KEYS.indexOf(k) >= 0); if (ks.length) v.health = ks; if (ks.length !== obj.health.length) errors.push('health:unknown keys'); }
    const prods = (ctx && ctx.products) || [], ctys = (ctx && ctx.countries) || [];
    const mapNames = (arr, list, tag) => { const out = []; (Array.isArray(arr) ? arr : []).forEach(n => { const m = matchName(n, list); if (m) { if (out.indexOf(m) < 0) out.push(m); } else errors.push(tag + ':' + n); }); return out; };
    if (obj.entities && typeof obj.entities === 'object') { v.entities.products = mapNames(obj.entities.products, prods, 'product'); v.entities.countries = mapNames(obj.entities.countries, ctys, 'country'); }
    if (obj.estimate && typeof obj.estimate === 'object') {
      const p = obj.estimate.product == null ? null : matchName(obj.estimate.product, prods); if (obj.estimate.product != null && !p) errors.push('estimate.product:' + obj.estimate.product);
      v.estimate = { product: p, analogs: mapNames(obj.estimate.analogs, prods, 'analog'), countries: mapNames(obj.estimate.countries, ctys, 'estimate.country') };
    }
    if (obj.outlook && typeof obj.outlook === 'object') {
      const o = { weeks: 12, dosTarget: null, plan: !!obj.outlook.plan };
      const w = obj.outlook.weeks;
      if (w === 'toYearEnd') o.weeks = 'toYearEnd'; else if (Number.isInteger(+w) && +w >= 1 && +w <= 104) o.weeks = +w; else if (w != null) errors.push('outlook.weeks:' + w);
      const d = obj.outlook.dosTarget; if (d == null) o.dosTarget = null; else if (isFinite(+d) && +d >= 10 && +d <= 400) o.dosTarget = +d; else errors.push('outlook.dosTarget:' + d);
      v.outlook = o;
    }
    return { value: v, errors };
  }

  /* 合并：正则判出的字段优先，模型只补空；维度只在正则没有明确依据时才听模型的 */
  function merge(rx, llm) {
    const out = Object.assign({}, rx, { source: 'regex+llm', llm: llm });
    if (!llm) return out;
    if (!rx.dimExplicit && llm.dim) out.dim = llm.dim;
    /* 正则已判出任何一种意图 → 模型只能补维度/前瞻参数/实体，不得再添加别的意图、清单或排名
       （v11 评测教训：正则判「前瞻」的题若再被模型追加「库存风险清单」，预诊断块会把答案带偏） */
    const virgin = rx.kind === 'other';
    if (virgin && llm.kind !== 'other') out.kind = llm.kind;
    if (virgin && !rx.rank && llm.rank) { out.rank = llm.rank; if (out.kind === 'other') out.kind = 'rank'; }
    if (virgin && !rx.health && llm.health && llm.health.length) { out.health = llm.health; if (out.kind === 'other') out.kind = 'health'; }
    if (virgin && llm.kind === 'estimate' && !rx.isEstimate) { out.isEstimate = true; out.kind = 'estimate'; }
    if (virgin && llm.kind === 'outlook' && !rx.isOutlook) { out.isOutlook = true; out.kind = 'outlook'; }
    if (virgin && llm.kind === 'compare' && !rx.isCompare) { out.isCompare = true; out.kind = 'compare'; }
    if (out.isOutlook) {
      const base = rx.outlook || { weeks: 12, dosTarget: null, plan: false };
      const o = Object.assign({}, base);
      if (llm.outlook) { if (!rx.weeksExplicit && llm.outlook.weeks != null) o.weeks = llm.outlook.weeks; if (base.dosTarget == null && llm.outlook.dosTarget != null) o.dosTarget = llm.outlook.dosTarget; if (!base.plan && llm.outlook.plan) o.plan = true; }
      out.outlook = o;
    }
    if (out.isEstimate && !rx.estimate && llm.estimate && (llm.estimate.product || llm.estimate.countries.length)) out.estimate = llm.estimate;
    if (!rx.entities.products.length && llm.entities.products.length) out.entities = Object.assign({}, out.entities, { products: llm.entities.products });
    if (!rx.entities.countries.length && llm.entities.countries.length) out.entities = Object.assign({}, out.entities, { countries: llm.entities.countries });
    return out;
  }

  /* 入口：正则有把握直接用；否则问一次模型（超时/坏 JSON/校验失败 → 仍用正则结果，标 source） */
  async function resolve(q, o) {
    o = o || {}; const t0 = Date.now();
    const rx = fromRegex(q, o.CC, o.AC, o.ctx);
    if (rx.confident || typeof o.chat !== 'function' || o.useLLM === false) return Object.assign(rx, { ms: Date.now() - t0, llmCalled: false });
    const p = buildPrompt(q, o.ctx);
    let resp = null, err = null;
    try {
      resp = await Promise.race([o.chat({ system: p.system, messages: p.messages, tools: [], maxTokens: o.maxTokens || 500 }), new Promise((_, rej) => setTimeout(() => rej(new Error('intent timeout')), o.timeoutMs || 15000))]);
      if (!resp || resp.error) throw new Error((resp && resp.error) || 'no response');
    } catch (e) { err = String(e && e.message || e); }
    if (err) return Object.assign(rx, { source: 'regex-fallback', llmCalled: true, llmError: err, ms: Date.now() - t0 });
    let parsed = null; try { parsed = parseJson(resp.content); } catch (e) { return Object.assign(rx, { source: 'regex-fallback', llmCalled: true, llmError: 'bad json: ' + (e && e.message), ms: Date.now() - t0, llmRaw: String(resp.content || '').slice(0, 200) }); }
    const val = validate(parsed, o.ctx);
    if (!val.value) return Object.assign(rx, { source: 'regex-fallback', llmCalled: true, llmError: val.errors.join(';'), ms: Date.now() - t0 });
    const out = merge(rx, val.value);
    out.llmCalled = true; out.llmErrors = val.errors; out.ms = Date.now() - t0;
    return out;
  }

  return { KINDS, DIMS, RANK_BY, HEALTH_KEYS, SCHEMA, fromRegex, buildPrompt, parseJson, validate, merge, resolve, matchName };
});
