/* ============================================================
   Salesboard — ai-provider-core.js（纯逻辑，渲染层 + 主进程共用，可 Node 单测）
   2026-09-18 用户：AI 面板要能接 Claude（Anthropic API / 本机 Claude Code CLI）与 OpenAI，
   模型自选、还要能调「难度系数」（思考/推理强度）。本文件只放不碰 DOM、不碰网络的部分：
     · 强度档位与各家参数名的映射（OpenAI reasoning_effort / Anthropic output_config.effort / Claude Code --effort）
     · 各家 400 拒参的「剥参重试」规则（新模型常拒 temperature/max_tokens/reasoning_effort，剥掉再发而不是直接报错）
     · 模型列表过滤（/models 会混进 embedding/tts/whisper 等非对话模型）
     · Claude Code CLI 参数拼装（-p 打印模式、禁内置工具、不落会话）
     · 面板宽度夹取、pptx XML → 幻灯片文本（预览小窗用）、csv 切行
   ============================================================ */
'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AIProviderCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  /* ---------- 强度档位 ----------
     统一给用户五档（默认/低/中/高/极高/最大），各家能接几档就映射几档，接不了的取最近档。 */
  const EFFORT_LEVELS = ['', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const EFFORT_LABEL = { '': '默认（不传）', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最大' };
  // 各提供方支持的档（2026-09 依公开文档；不认的档会被 400 拒参 → 剥参重试兜底）
  const EFFORT_SUPPORT = {
    openai: ['minimal', 'low', 'medium', 'high', 'xhigh'],       // reasoning_effort（gpt-5.x / o 系列；xhigh 仅新款）
    anthropic: ['low', 'medium', 'high', 'max'],                   // output_config.effort（Opus 4.5+；max 为新款）
    claudecode: ['low', 'medium', 'high', 'xhigh', 'max'],         // claude --effort
  };
  function effortOptions(provider) { return [''].concat(EFFORT_SUPPORT[provider] || []); }
  function normalizeEffort(provider, effort) {
    const e = String(effort || '').toLowerCase();
    if (!e) return '';
    const sup = EFFORT_SUPPORT[provider] || [];
    if (sup.indexOf(e) >= 0) return e;
    // 取最近档：按 EFFORT_LEVELS 顺序找离得最近且支持的
    const idx = EFFORT_LEVELS.indexOf(e); if (idx < 0) return '';
    for (let d = 1; d < EFFORT_LEVELS.length; d++) {
      const lo = EFFORT_LEVELS[idx - d], hi = EFFORT_LEVELS[idx + d];
      if (hi && sup.indexOf(hi) >= 0) return hi;
      if (lo && sup.indexOf(lo) >= 0) return lo;
    }
    return '';
  }
  /* 推理/思考会吃 max_tokens：开了强度、或本身是推理模型，预算不给足就返空（DeepSeek 早踩过）。 */
  function needsBigBudget(provider, model, effort) {
    const m = String(model || '');
    if (/pro|reasoner|thinking|r1|m3/i.test(m)) return true;
    if (provider === 'openai' && (/^(o\d|gpt-5)/i.test(m) || (effort && effort !== 'minimal'))) return true;
    // Claude 5 / Opus 4.7+ 默认自适应思考（评审 2026-09-18）：不设强度也会先想再答，小预算会被思考吃光返空
    if (provider === 'anthropic' && (effort || /claude-(opus-5|sonnet-5|fable|mythos|opus-4-[7-9])/i.test(m))) return true;
    return false;
  }

  /* ---------- OpenAI 兼容口 400 拒参 → 剥参重试 ----------
     返回 {body, removed:true/false, note}。只按错误文案里点名的参数剥，不盲剥。 */
  function stripRejectedParam(body, errMsg) {
    const em = String(errMsg || '');
    const out = Object.assign({}, body || {});
    const say = (what) => ({ body: out, removed: true, note: what });
    if (/max_completion_tokens/i.test(em) && out.max_tokens != null && out.max_completion_tokens == null) {
      out.max_completion_tokens = out.max_tokens; delete out.max_tokens;
      return say('该模型要求 max_completion_tokens，已自动改名重发');
    }
    if (/temperature/i.test(em) && out.temperature != null) {
      delete out.temperature; delete out.top_p;
      return say('该模型不接受 temperature 参数（推理模型只允许默认值），已去掉重发');
    }
    if (/top_p/i.test(em) && out.top_p != null) { delete out.top_p; return say('该模型不接受 top_p，已去掉重发'); }
    if (/reasoning[_.]?effort|reasoning/i.test(em) && out.reasoning_effort != null) {
      const v = out.reasoning_effort; delete out.reasoning_effort;
      return say('该模型不支持推理强度「' + v + '」，已按默认强度重发');
    }
    if (/\bmax_tokens\b/i.test(em) && out.max_tokens != null && !/max_completion_tokens/i.test(em)) {
      delete out.max_tokens; return say('该模型不接受 max_tokens，已去掉重发');
    }
    if (/\btools?\b.*(not supported|unsupported|does not support)/i.test(em) && out.tools) {
      delete out.tools; delete out.tool_choice; return say('该模型不支持工具调用，已去掉 tools 重发（取数将退回文本协议/无工具）');
    }
    return { body: out, removed: false, note: '' };
  }
  /* Anthropic 400：effort 是新参数，老模型/老网关会拒——先去 beta 头，再去 output_config。 */
  function stripRejectedAnthropic(body, headers, errMsg) {
    const em = String(errMsg || '');
    const b = Object.assign({}, body || {}), h = Object.assign({}, headers || {});
    if (/anthropic-beta|beta/i.test(em) && h['anthropic-beta']) {
      delete h['anthropic-beta'];
      return { body: b, headers: h, removed: true, note: '该网关不认 effort beta 头，已去掉重发' };
    }
    if (/effort|output_config/i.test(em) && b.output_config) {
      const v = b.output_config.effort; delete b.output_config; delete h['anthropic-beta'];
      return { body: b, headers: h, removed: true, note: '该模型不支持思考强度「' + v + '」，已按默认重发' };
    }
    if (/temperature/i.test(em) && b.temperature != null) { delete b.temperature; return { body: b, headers: h, removed: true, note: '该模型不接受 temperature，已去掉重发' }; }
    return { body: b, headers: h, removed: false, note: '' };
  }

  /* ---------- /models 结果过滤：只留对话模型 ---------- */
  const OA_NONCHAT = /embed|tts|whisper|transcri|dall-e|image|audio|realtime|moderation|babbage|davinci|instruct|search|similarity|edit|omni-moderation|sora|computer-use|codex-mini/i;
  function filterChatModels(ids, provider) {
    const list = (ids || []).map(x => (x && typeof x === 'object') ? x.id : x).filter(x => typeof x === 'string' && x);
    let out;
    if (provider === 'openai') out = list.filter(id => /^(gpt|o\d|chatgpt)/i.test(id) && !OA_NONCHAT.test(id));
    else if (provider === 'anthropic') out = list.filter(id => /^claude/i.test(id));
    else out = list.slice();
    out = out.filter((x, i, a) => a.indexOf(x) === i);
    // 新款在前：按名字里的版本号降序，同版本按字母
    const ver = s => { const m = String(s).match(/(\d+)(?:[.-](\d+))?/); return m ? (+m[1]) * 100 + (+(m[2] || 0)) : 0; };
    out.sort((a, b) => (ver(b) - ver(a)) || a.localeCompare(b));
    return out;
  }

  /* ---------- Claude Code CLI 参数 ----------
     -p 打印模式、stdin 喂 prompt、--tools "" 禁掉它自带的 Bash/Edit 等（取数工具走我们的文本协议）、
     不落会话；--bare 不能加（会跳过凭据读取直接「未登录」，2026-09-18 实测）。 */
  const CC_MODELS = ['fable', 'opus', 'sonnet', 'haiku'];
  /* 压住 Claude Code 的「编码助手」人格（实测 2026-09-18：--system-prompt 整体替换会被模型当成注入而拒绝，
     --append-system-prompt 追加则照办）；长的口径/快照/工具协议仍走 stdin 的【系统指令】。 */
  const CC_PERSONA = '你现在运行在「Salesboard」桌面软件里，是数据分析助手，不是编码助手：没有任何文件、终端、MCP 工具可用。严格执行输入里的【系统指令】与【可用数据工具】文本协议——需要取数时整条回复只能是一行 JSON {"tool":"工具名","args":{...}}，不要解释；其它情况直接用中文作答，不要提及你的工具限制。';
  // 评审 2026-09-18：--strict-mcp-config（不带 --mcp-config ⇒ 零 MCP 服务器，含插件 MCP）、禁技能、settings 内联 JSON 关全部钩子，
  // 免得看板数据经用户层 MCP/钩子外流、也免得每轮问答被无关插件拖慢
  const CC_SETTINGS = '{"disableAllHooks":true}';
  function claudeCodeArgs(cfg) {
    cfg = cfg || {};
    const args = ['-p', '--output-format', 'text', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands', '--settings', CC_SETTINGS, '--append-system-prompt', CC_PERSONA];
    const model = String(cfg.ccModel || 'sonnet').trim();
    if (model) args.push('--model', model);
    const eff = normalizeEffort('claudecode', cfg.ccEffort);
    if (eff) args.push('--effort', eff);
    return args;
  }
  function claudeCodeSpec(cfg) {
    return { cmd: String((cfg && cfg.ccCmd) || 'claude').trim() || 'claude', args: claudeCodeArgs(cfg), inputMode: 'stdin', cleanEnv: true, cwdKind: 'userData', strictExit: true, resolve: true };
  }

  /* ---------- npm 垫片解析：claude.cmd 里是 "%dp0%\node_modules\@anthropic-ai\claude-code\bin\claude.exe" %* ----------
     评审 2026-09-18：.cmd 走 cmd.exe /c 回退时，「命令路径含空格 + 空串参数」会被 cmd 的引号剥离规则截断——
     所以解析出真正的 exe/js 直接 spawn（shell:false），不再进 cmd.exe。返回 {rel, kind} 或 null。 */
  function parseCmdShim(text) {
    const m = String(text || '').match(/"?%dp0%\\?([^"\r\n]+?\.(exe|js))"?/i);
    if (!m) return null;
    return { rel: m[1].replace(/^[\\/]+/, ''), kind: m[2].toLowerCase() };
  }
  /* 错误对象 → 文案（网关返回非标准 error 时别显示 [object Object]） */
  function errText(e) {
    if (e == null || e === '') return '';
    if (typeof e === 'string') return e;
    if (typeof e !== 'object') return String(e);
    const s = e.message || e.msg || e.error || e.type || e.code;
    if (typeof s === 'string' && s) return s;
    try { return JSON.stringify(e).slice(0, 300); } catch (x) { return String(e); }
  }
  /* CLI 报错 → 可操作提示（cliChat 与「测试连接」共用） */
  function cliHint(msg) {
    const s = String(msg || '');
    if (/not logged in|\/login|invalid api key|authentication/i.test(s)) return s + '　→ 先在终端运行一次 claude 完成登录';
    if (/没找到|ENOENT|not found|不是内部或外部命令|9009/i.test(s)) return s + '　→ 没找到 claude 命令：安装 Claude Code，或在设置里把 CLI 命令写成 claude.exe 全路径';
    return s;
  }

  /* ---------- 面板宽度 ---------- */
  const DOCK_DEFAULT = 440, DOCK_MIN = 360, DOCK_RESERVE = 528;   // 侧栏 208 + 主区最少 320，拖到底也不能把看板整个盖掉
  function clampDockWidth(w, viewportW) {
    const vw = +viewportW || 1280;
    const max = Math.max(DOCK_MIN, Math.min(Math.floor(vw * 0.92), vw - DOCK_RESERVE));
    let x = Math.round(+w);
    if (!isFinite(x) || x <= 0) x = DOCK_DEFAULT;
    return Math.min(max, Math.max(DOCK_MIN, x));
  }

  /* ---------- pptx 解包后的 XML → 幻灯片文本结构（预览小窗用） ----------
     files: { 'ppt/slides/slide1.xml': '<p:sld…' } → [{n, title, paras:[…], tables:[[row…]…]}]
     纯正则、不依赖 DOMParser（Node 单测可跑）。 */
  const unesc = s => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');
  function paraText(pXml) {
    const parts = []; const re = /<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>|<a:br\s*\/>|<a:tab\s*\/>/g; let m;
    while ((m = re.exec(pXml))) { if (m[1] != null) parts.push(unesc(m[1])); else if (/<a:br/.test(m[0])) parts.push('\n'); else parts.push('\t'); }
    return parts.join('').trim();
  }
  function parasOf(xml) {
    const out = []; const re = /<a:p(?:\s[^>]*)?>([\s\S]*?)<\/a:p>/g; let m;
    while ((m = re.exec(xml))) { const t = paraText(m[1]); if (t) out.push(t); }
    return out;
  }
  function pptxSlidesFromXml(files) {
    const names = Object.keys(files || {}).filter(n => /^ppt\/slides\/slide\d+\.xml$/i.test(n));
    names.sort((a, b) => (+a.match(/slide(\d+)/i)[1]) - (+b.match(/slide(\d+)/i)[1]));
    return names.map(n => {
      const xml = String(files[n] || '');
      let title = '';
      const paras = [], tables = [];
      // 形状：<p:sp>…</p:sp>；标题占位符 type="title"/"ctrTitle"
      const spRe = /<p:sp>([\s\S]*?)<\/p:sp>|<p:sp\s[^>]*>([\s\S]*?)<\/p:sp>/g; let m;
      while ((m = spRe.exec(xml))) {
        const body = m[1] != null ? m[1] : m[2];
        const ps = parasOf(body);
        if (!ps.length) continue;
        if (!title && /<p:ph[^>]*type="(?:ctrTitle|title)"/.test(body)) { title = ps.join(' '); continue; }
        ps.forEach(t => paras.push(t));
      }
      // 表格：<a:tbl> → <a:tr> → <a:tc>
      const tblRe = /<a:tbl>([\s\S]*?)<\/a:tbl>/g;
      while ((m = tblRe.exec(xml))) {
        const rows = []; const trRe = /<a:tr(?:\s[^>]*)?>([\s\S]*?)<\/a:tr>/g; let r;
        while ((r = trRe.exec(m[1]))) {
          const cells = []; const tcRe = /<a:tc(?:\s[^>]*)?>([\s\S]*?)<\/a:tc>/g; let c;
          while ((c = tcRe.exec(r[1]))) cells.push(parasOf(c[1]).join(' '));
          rows.push(cells);
        }
        if (rows.length) tables.push(rows);
      }
      if (!title && paras.length) title = paras.shift();
      return { n: +n.match(/slide(\d+)/i)[1], title, paras, tables };
    });
  }

  /* ---------- csv → 行（够预览用：支持引号包裹与引号内逗号/换行） ---------- */
  function csvToRows(text, maxRows) {
    const rows = []; let row = [], cell = '', q = false; const s = String(text || '');
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (q) { if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; continue; }
      if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; if (maxRows && rows.length >= maxRows) return rows; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }

  /* ---------- 提供方显示名（面板标题/空状态/设置摘要/Agent 会话顶栏共用一处） ---------- */
  function providerLabel(c) {
    c = c || {};
    const p = c.provider || 'deepseek';
    const eff = (k) => (c[k] ? '·' + (EFFORT_LABEL[c[k]] || c[k]) : '');
    return p === 'deepseek' ? ('DeepSeek ' + (c.dsModel || 'deepseek-chat'))
      : p === 'minimax' ? ('MiniMax ' + (c.model || ''))
      : p === 'anthropic' ? ('Claude ' + (c.anModel || '') + eff('anEffort'))
      : p === 'openai' ? ('OpenAI ' + (c.oaModel || '') + eff('oaEffort'))
      : p === 'claudecode' ? ('Claude Code ' + (c.ccModel || 'sonnet') + eff('ccEffort'))
      : p === 'lmstudio' ? ('LM Studio ' + (c.lmModel || ''))
      : p === 'corplink' ? 'CorpLink CLI' : '本地模型';
  }

  return {
    EFFORT_LEVELS, EFFORT_LABEL, EFFORT_SUPPORT, effortOptions, normalizeEffort, needsBigBudget,
    stripRejectedParam, stripRejectedAnthropic, filterChatModels,
    CC_MODELS, CC_PERSONA, CC_SETTINGS, claudeCodeArgs, claudeCodeSpec, parseCmdShim, errText, cliHint,
    DOCK_DEFAULT, DOCK_MIN, DOCK_RESERVE, clampDockWidth,
    pptxSlidesFromXml, csvToRows, providerLabel,
  };
});
