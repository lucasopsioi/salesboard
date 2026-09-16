/* ============================================================
   Salesboard — ai-trace.js（AI 问答 trace，2026-09-15 可观测性）
   每次编排一条记录：问题 → 理解/规划 → 代码预算块 → 每个工具调用（名/参数摘要/耗时/成败）
   → 模型调用次数与 token → 门禁拦了什么 → 结论核对 → 答案长度 → 总耗时。
   落盘：userData/ai-trace/ai-YYYY-MM-DD.jsonl（主进程 aiTraceAppend）。
   不存密钥；工具参数只存摘要（键名 + 短值）；答案只存前 400 字 + 长度。
   浏览器挂 window.AITrace，Node 单测 require。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.AITrace = api;
})(this, function () {
  'use strict';
  const SECRET_RE = /(key|token|secret|password|authorization)/i;
  const brief = (v) => { if (v == null) return v; if (typeof v === 'string') return v.length > 60 ? v.slice(0, 60) + '…(' + v.length + ')' : v; if (typeof v === 'number' || typeof v === 'boolean') return v; if (Array.isArray(v)) return v.length <= 6 ? v.map(brief) : ('arr(' + v.length + ')'); if (typeof v === 'object') { const o = {}; Object.keys(v).slice(0, 10).forEach(k => { o[k] = SECRET_RE.test(k) ? '***' : brief(v[k]); }); return o; } return String(v); };

  function begin(question, opts) {
    return { id: 'tr_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ts: new Date().toISOString(), question: String(question || '').slice(0, 500), board: (opts && opts.board) || null, mode: (opts && opts.mode) || null, provider: (opts && opts.provider) || null, model: (opts && opts.model) || null,
      t0: Date.now(), understand: null, plan: null, pre: [], tools: [], chat: { calls: 0, ms: 0, promptTokens: 0, completionTokens: 0, errors: 0 }, verify: [], agents: [], _open: {} };
  }
  /* 编排进度事件 → 记录 */
  function event(rec, e) {
    if (!rec || !e || !e.type) return;
    const t = Date.now() - rec.t0;
    switch (e.type) {
      case 'intent': rec.intent = { source: e.source, kind: e.kind, dim: e.dim, llm: !!e.llm, ms: e.ms || 0, error: e.error || null }; break;   // 意图识别三层（2026-09-15）
      case 'understand': rec.understand = { from: String(e.from || '').slice(0, 200), to: String(e.to || '').slice(0, 300), carried: e.carried || [] }; break;
      case 'planner': rec.plan = { standalone: String(e.standalone || '').slice(0, 300), tasks: (e.tasks || []).map(x => ({ agent: x.agent, label: x.label })) }; break;
      case 'plan': if (!rec.plan) rec.plan = { tasks: (e.tasks || []).map(a => ({ agent: a })) }; break;
      case 'prerank': case 'prediag': case 'preest': case 'precmp': case 'preoutlook': case 'prescope': case 'prenotes': { const c = Object.assign({}, e); delete c.type; rec.pre.push(Object.assign({ type: e.type, at: t }, brief(c))); } break;
      case 'agentStart': rec.agents.push({ agent: e.agent, start: t }); break;
      case 'agentDone': { const a = rec.agents.slice().reverse().find(x => x.agent === e.agent && x.end == null); if (a) { a.end = t; a.ms = t - a.start; a.error = e.result && e.result.error ? String(e.result.error).slice(0, 200) : undefined; } break; }
      case 'tool': { const rec2 = { agent: e.agent, tool: e.tool, args: brief(e.args), start: t }; rec.tools.push(rec2); rec._open[e.tool] = rec2; break; }
      case 'toolDone': { const o = rec._open[e.tool] || rec.tools.slice().reverse().find(x => x.tool === e.tool && x.ms == null); if (o) { o.ms = e.ms != null ? e.ms : (t - o.start); o.ok = e.ok !== false; o.error = e.result && e.result.error ? String(e.result.error).slice(0, 160) : undefined; o.rows = e.result && Array.isArray(e.result.rows) ? e.result.rows.length : undefined; delete rec._open[e.tool]; } break; }
      case 'verify': rec.verify.push({ at: t, ok: e.ok, fixed: e.fixed, pinned: e.pinned, expected: e.expected, line: e.line ? String(e.line).slice(0, 300) : undefined }); break;
      case 'synth': rec.synthAt = t; break;
      default: break;
    }
  }
  /* 模型调用记账（makeOrchDeps 里包 chat 时调） */
  function chatCall(rec, ms, resp) {
    if (!rec) return; rec.chat.calls++; rec.chat.ms += ms || 0;
    if (resp && resp.error) rec.chat.errors++;
    const u = resp && resp.usage; if (u) { rec.chat.promptTokens += +u.prompt_tokens || +u.input_tokens || 0; rec.chat.completionTokens += +u.completion_tokens || +u.output_tokens || 0; }
  }
  function end(rec, out, err) {
    if (!rec) return null;
    const a = out ? String(out.answer || '') : '';
    rec.ms = Date.now() - rec.t0;
    rec.answer = { chars: a.length, head: a.slice(0, 400) };
    rec.blocked = out && out.provenanceBlocked ? out.provenanceBlocked.slice(0, 20) : [];
    rec.verified = out && out.verified ? brief(out.verified) : null;
    rec.singleAgent = !!(out && out.singleAgent);
    rec.error = err ? String(err && err.stack || err).slice(0, 500) : (out && out.error ? String(out.error).slice(0, 300) : undefined);
    rec.ok = !rec.error && a.length > 0;
    delete rec._open; delete rec.t0;
    return rec;
  }
  /* 一行摘要（日志 / 诊断卡） */
  function line(rec) { return [rec.ts, rec.ok ? 'OK' : 'ERR', rec.ms + 'ms', 'tools=' + rec.tools.length, 'chat=' + rec.chat.calls + '/' + rec.chat.ms + 'ms', 'tok=' + rec.chat.promptTokens + '+' + rec.chat.completionTokens, 'blocked=' + (rec.blocked || []).length, 'verify=' + rec.verify.map(v => v.pinned ? 'pinned' : v.fixed ? 'fixed' : v.ok ? 'ok' : 'retry').join(','), 'q=' + rec.question.slice(0, 60)].join(' | '); }
  /* 浏览器侧：编排结束后收尾并写盘（deps.__trace 由 makeOrchDeps 挂上） */
  function finish(deps, question, out, err) {
    try {
      const rec = deps && deps.__trace; if (!rec) return null;
      if (question) rec.question = String(question).slice(0, 500);
      const done = end(rec, out, err);
      const api = (typeof window !== 'undefined' && window.sb) || null;
      if (api && api.aiTraceAppend) api.aiTraceAppend(done);
      deps.__trace = null;
      return done;
    } catch (e) { return null; }
  }
  return { begin, event, chatCall, end, line, brief, finish };
});
