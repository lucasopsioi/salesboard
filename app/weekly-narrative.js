'use strict';
/* ============================================================
   Salesboard — weekly-narrative.js
   周报 v3 的「叙述编辑器」：一段 contenteditable 文字 + 内嵌数据芯片。
   参照 textout-view 的编辑器骨架做的极简复用版 —— 周报每个章节挂一个小编辑区，
   不是整页一个大文档，所以抽成独立小组件：
     WeeklyNarrative.mount(host, {doc, palette, onChange}) → 实例
     WeeklyNarrative.refreshAll(root, ctx)   数据刷新后把所有芯片的显示值重算
   文档模型与 weekly-chips.resolveDoc 一致：{lines:[{runs:[{t:'text',s}|{t:'chip',cfg}]}]}
   芯片 cfg 镜像到 data-cfg 属性（复制/剪切走 DOM 也不丢配置，同 textout 的做法）。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.WeeklyNarrative = api;
})(this, function () {
  const WC = (typeof window !== 'undefined' && window.WeeklyChips) ? window.WeeklyChips
    : (typeof require === 'function' ? require('./weekly-chips.js') : null);

  /* ---------- 芯片元素（点击→配置弹窗：选字段/范围/参数，用户 2026-08-21 要求） ---------- */
  function makeChipEl(cfg) {
    const s = document.createElement('span');
    s.className = 'wk-chip';
    s.contentEditable = 'false';
    s._cfg = cfg || {};
    try { s.dataset.cfg = JSON.stringify(s._cfg); } catch (e) { }
    s.innerHTML = '<i class="wk-chip-v">…</i>';
    s.title = WC.chipLabel(s._cfg) + '（点击改字段/范围/参数；刷新自动更新；Backspace 整体删除）';
    s.addEventListener('click', function (e) { e.stopPropagation(); openChipConfig(s); });
    return s;
  }

  /* 配置弹窗：字段下拉 + 范围下拉(mount 时 opts.scopeOpts 提供) + N/X + 带数值开关。
     保存后立刻用 opts.getCtx() 重算显示值，句子当场变。 */
  const CONFIGURABLE = ['topRise', 'topFall', 'streakUp', 'streakDown', 'dosOver', 'flowDosOver',
    'soYoy', 'siYoy', 'wow', 'weekSo', 'cumSo', 'cumSi', 'dos', 'flowDos', 'inv', 'week'];
  function openChipConfig(el) {
    const host = el.closest('.wk-nared');
    if (!host || !host._opts) return;
    const opts = host._opts;
    document.querySelectorAll('.wk-chip-cfg').forEach(function (x) { x.remove(); });
    const cfg = el._cfg || {};
    const pop = document.createElement('div');
    pop.className = 'wk-chip-cfg';
    const r = el.getBoundingClientRect();
    pop.style.cssText = 'position:fixed;left:' + Math.max(8, Math.min(r.left, window.innerWidth - 330)) + 'px;top:' + (r.bottom + 6) + 'px;z-index:999;'
      + 'background:var(--c-bg-elev);border:1px solid var(--c-line);border-radius:10px;box-shadow:0 12px 34px rgba(0,0,0,.18);padding:10px 12px;width:315px;font-size:12px';
    const fieldOpts = CONFIGURABLE.map(function (id) {
      return '<option value="' + id + '"' + (cfg.id === id ? ' selected' : '') + '>' + WC.chipLabel({ id: id, n: cfg.n || 4, x: cfg.x || 120 }) + '</option>';
    }).join('');
    const scopeOpts = (opts.scopeOpts || []).map(function (o, i) {
      const cur = cfg.scope || {};
      const sel = (cur.level === o.level && (o.level !== 'country' || cur.value === o.value)) ? ' selected' : '';
      return '<option value="' + i + '"' + sel + '>' + o.label + '</option>';
    }).join('');
    pop.innerHTML =
      '<div style="display:flex;flex-direction:column;gap:7px">'
      + '<label>字段 <select data-f style="width:100%">' + fieldOpts + '</select></label>'
      + (scopeOpts ? '<label>范围 <select data-s style="width:100%">' + scopeOpts + '</select></label>' : '')
      + '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">'
      + '  <label data-nwrap>连续N周 <input data-n type="number" min="2" max="8" value="' + (cfg.n || 4) + '" style="width:52px"></label>'
      + '  <label data-xwrap>超X天 <input data-x type="number" min="1" max="999" value="' + (cfg.x || 120) + '" style="width:60px"></label>'
      + '  <label><input data-v type="checkbox"' + (cfg.showVal === false ? '' : ' checked') + '> 带数值</label>'
      + '  <label data-nbwrap>名称用 <select data-nb>'
      + '<option value=""' + (!cfg.nameBy ? ' selected' : '') + '>自动(产品显示系列)</option>'
      + '<option value="series"' + (cfg.nameBy === 'series' ? ' selected' : '') + '>系列名</option>'
      + '<option value="key"' + (cfg.nameBy === 'key' ? ' selected' : '') + '>原名(全名)</option>'
      + '</select></label>'
      + '</div>'
      + '<div style="display:flex;gap:8px;justify-content:flex-end">'
      + '  <button class="btn" data-del style="color:var(--c-brand)">删除芯片</button>'
      + '  <button class="btn" data-cancel>取消</button>'
      + '  <button class="btn primary" data-ok>确定</button>'
      + '</div></div>';
    document.body.appendChild(pop);
    const syncVis = function () {
      const f = pop.querySelector('[data-f]').value;
      pop.querySelector('[data-nwrap]').style.display = /streak/.test(f) ? '' : 'none';
      pop.querySelector('[data-xwrap]').style.display = /dosOver|flowDosOver/i.test(f) ? '' : 'none';
      pop.querySelector('[data-nbwrap]').style.display = /topRise|topFall|streak|dosOver|flowDosOver/i.test(f) ? '' : 'none';
    };
    pop.querySelector('[data-f]').onchange = syncVis; syncVis();
    const outside = function (e) { if (!pop.contains(e.target)) close(); };
    const close = function () { pop.remove(); document.removeEventListener('mousedown', outside, true); };
    document.addEventListener('mousedown', outside, true);
    pop.querySelector('[data-cancel]').onclick = close;
    pop.querySelector('[data-del]').onclick = function () {
      close(); el.remove();
      if (opts.onChange) opts.onChange(serialize(host.querySelector('.wk-editor')));
    };
    pop.querySelector('[data-ok]').onclick = function () {
      const f = pop.querySelector('[data-f]').value;
      const nc = { id: f };
      if (/streak/.test(f)) nc.n = Math.max(2, Math.min(8, +pop.querySelector('[data-n]').value || 4));
      if (/dosOver|flowDosOver/i.test(f)) nc.x = Math.max(1, +pop.querySelector('[data-x]').value || 120);
      if (!pop.querySelector('[data-v]').checked) nc.showVal = false;
      const nbSel = pop.querySelector('[data-nb]');
      if (nbSel && nbSel.value) nc.nameBy = nbSel.value;
      const sSel = pop.querySelector('[data-s]');
      if (sSel && f !== 'week') {
        const o = (opts.scopeOpts || [])[+sSel.value];
        if (o) nc.scope = { level: o.level, value: o.value };
      }
      el._cfg = nc;
      try { el.dataset.cfg = JSON.stringify(nc); } catch (e2) { }
      el.title = WC.chipLabel(nc) + '（点击改字段/范围/参数）';
      if (opts.getCtx) setChipDisplay(el, WC.resolveChip(nc, opts.getCtx()));
      if (opts.onChange) opts.onChange(serialize(host.querySelector('.wk-editor')));
      close();
    };
  }
  function setChipDisplay(el, str) {
    const v = el.querySelector('.wk-chip-v'); if (v) v.textContent = (str == null ? '—' : str);
    el.classList.toggle('nodata', str == null || str === '—');
  }

  function makeAiEl(text, week) {
    const s = document.createElement('span'); s.className = 'wk-ai-run'; s.classList.add('wk-ai');
    s.dataset.week = week || ''; s.title = 'AI 生成的段落（' + (week || '') + '）——可直接编辑；再点「AI 生成」会整段替换';
    s.textContent = text; return s;
  }

  /* ---------- 序列化：DOM → doc ---------- */
  function serialize(editor) {
    const lines = [{ runs: [] }];
    const push = r => lines[lines.length - 1].runs.push(r);
    const walk = node => {
      node.childNodes.forEach(ch => {
        if (ch.nodeType === 3) { if (ch.nodeValue) push({ t: 'text', s: ch.nodeValue }); return; }
        if (ch.nodeType !== 1) return;
        if (ch.classList && ch.classList.contains('wk-chip')) {
          let cfg = ch._cfg;
          if (!cfg) { try { cfg = JSON.parse(ch.dataset.cfg || '{}'); } catch (e) { cfg = {}; } }
          push({ t: 'chip', cfg });
          return;
        }
        if (ch.classList && ch.classList.contains('wk-ai')) {   // AI 写的段：记住是谁写的，重生成时整段替换而不是越攒越长
          String(ch.textContent || '').split('\n').forEach((seg, i) => { if (i > 0) lines.push({ runs: [] }); if (seg) push({ t: 'text', s: seg, ai: true, week: ch.dataset.week || '' }); });
          return;
        }
        if (ch.tagName === 'BR') { lines.push({ runs: [] }); return; }
        const isBlock = /^(DIV|P)$/i.test(ch.tagName);
        if (isBlock && lines[lines.length - 1].runs.length) lines.push({ runs: [] });
        walk(ch);
        if (isBlock && ch.nextSibling) lines.push({ runs: [] });
      });
    };
    walk(editor);
    // 去掉尾部空行
    while (lines.length > 1 && !lines[lines.length - 1].runs.length) lines.pop();
    return { lines };
  }

  /* ---------- 渲染：doc → DOM ---------- */
  function renderDoc(editor, doc) {
    editor.innerHTML = '';
    const lines = (doc && doc.lines) || [];
    lines.forEach((L, i) => {
      if (i > 0) editor.appendChild(document.createElement('br'));
      (L.runs || []).forEach(r => {
        if (r.t === 'chip') editor.appendChild(makeChipEl(JSON.parse(JSON.stringify(r.cfg || {}))));
        else if (r.ai) editor.appendChild(makeAiEl(r.s || '', r.week));
        else editor.appendChild(document.createTextNode(r.s || ''));
      });
    });
  }

  /* ---------- 光标插入（借 textout 的骨架） ---------- */
  function currentRange(editor) {
    const sel = document.getSelection();
    if (sel && sel.rangeCount && editor.contains(sel.anchorNode)) return sel.getRangeAt(0);
    const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false); return r;
  }
  function insertNode(editor, node) {
    editor.focus();
    const range = currentRange(editor);
    range.collapse(false);
    range.insertNode(node);
    const after = document.createRange(); after.setStartAfter(node); after.collapse(true);
    const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(after);
  }
  function placeCaretFromPoint(x, y) {
    let range = null;
    if (document.caretRangeFromPoint) range = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { range = document.createRange(); range.setStart(p.offsetNode, p.offset); } }
    if (range) { const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
  }

  /* ---------- 组件 ----------
     opts = { doc, palette:[{cfg,lab?}], onChange(doc), compact? } */
  function mount(host, opts) {
    const o = opts || {};
    host.classList.add('wk-nared');
    host._opts = o;                     // 芯片配置弹窗要用(scopeOpts/getCtx/onChange)
    host.innerHTML = '';
    // 料架（章节相关的芯片一排小按钮：点击=插入光标处；可拖进句子）
    const shelf = document.createElement('div');
    shelf.className = 'wk-shelf';
    const editor = document.createElement('div');
    editor.className = 'wk-editor';
    editor.contentEditable = 'true';
    editor.spellcheck = false;
    (o.palette || []).forEach(p => {
      const b = document.createElement('button');
      b.className = 'wk-shelf-chip';
      b.type = 'button';
      b.textContent = p.lab || WC.chipLabel(p.cfg);
      b.title = '点击插入到光标处，也可拖进句子';
      b.draggable = true;
      b.addEventListener('click', () => { insertNode(editor, makeChipEl(JSON.parse(JSON.stringify(p.cfg)))); fire(); });
      b.addEventListener('dragstart', e => { if (e.dataTransfer) { e.dataTransfer.setData('text/wk-chip', JSON.stringify(p.cfg)); e.dataTransfer.effectAllowed = 'copy'; } });
      shelf.appendChild(b);
    });
    editor.addEventListener('dragover', e => { if (e.dataTransfer && [...e.dataTransfer.types].includes('text/wk-chip')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
    editor.addEventListener('drop', e => {
      const raw = e.dataTransfer && e.dataTransfer.getData('text/wk-chip');
      if (!raw) return;
      e.preventDefault();
      placeCaretFromPoint(e.clientX, e.clientY);
      try { insertNode(editor, makeChipEl(JSON.parse(raw))); fire(); } catch (err) { }
    });
    // 粘贴一律按纯文本（防止把 Word/网页的花样式带进来）
    editor.addEventListener('paste', e => {
      e.preventDefault();
      const t = (e.clipboardData || window.clipboardData).getData('text');
      insertNode(editor, document.createTextNode(t));
      fire();
    });
    let timer = null;
    const fire = () => { clearTimeout(timer); timer = setTimeout(() => { if (o.onChange) o.onChange(serialize(editor)); }, 400); };
    editor.addEventListener('input', fire);
    /* AI 生成（2026-09-07 用户：销售分析那句话让模型按我的表述方式写）。
       喂给模型的是本料架芯片已解析好的真实数值，模型只组织语言、不碰计算；
       回来后校验答案里的数字是否都出自事实清单，编数会当场告警。生成的是纯文本（数字已写死），
       下周点一下重新生成即可——想要自动跟数的地方仍然用芯片。 */
    if (typeof window !== 'undefined' && window.WeeklyAI) {
      const gap = document.createElement('span'); gap.className = 'wk-shelf-sep';
      const bAi = document.createElement('button');
      bAi.className = 'wk-shelf-chip wk-ai'; bAi.type = 'button'; bAi.textContent = '✨ AI 生成';
      bAi.title = '按你在「文风样例」里存的写法，用本周真实数据生成这段销售分析';
      bAi.addEventListener('click', () => aiGenerate(host, editor, o, bAi, fire));
      const bSt = document.createElement('button');
      bSt.className = 'wk-shelf-chip'; bSt.type = 'button'; bSt.textContent = '✎ 文风样例';
      bSt.title = '把你以往写的销售分析贴进去，AI 会照着你的语气和句式写';
      bSt.addEventListener('click', () => openStyleDialog());
      shelf.appendChild(gap); shelf.appendChild(bAi); shelf.appendChild(bSt);
    }
    host.appendChild(shelf);
    host.appendChild(editor);
    /* 本周背景/原因（2026-09-21）：用户写一句「智利国庆放假」「渠道备货保守」，AI 才被允许写「主要原因为…，预计…」 */
    if (o.onCtxChange) {
      const cw = document.createElement('div'); cw.className = 'wk-ctx';
      cw.innerHTML = '<span class="wk-ctx-l">本周背景/原因（可选，AI 据此写原因与预计；节假日会自动带上）</span>';
      const ta = document.createElement('textarea'); ta.className = 'wk-ctx-ta'; ta.rows = 1; ta.spellcheck = false;
      ta.placeholder = '例：智利 9/18~19 国庆放假整体消费热度下降；墨西哥 Hot Sale 备货前置…';
      ta.value = String(o.ctxNote || '');
      let tt = null; ta.addEventListener('input', () => { clearTimeout(tt); tt = setTimeout(() => o.onCtxChange(ta.value), 400); });
      cw.appendChild(ta); host.appendChild(cw);
    }
    const status = document.createElement('div'); status.className = 'wk-status'; status.style.display = 'none'; host.appendChild(status);
    renderDoc(editor, o.doc);
    return {
      host, editor,
      getDoc: () => serialize(editor),
      setDoc: d => renderDoc(editor, d),
    };
  }

  /* ---- AI 生成叙述 ---- */
  function scopeLabelOf(o) {
    const sc = (o && o.scopeOpts) || [];
    const pal = (o && o.palette) || [];
    const first = pal.find(p => p && p.cfg && p.cfg.scope);
    if (!first) return '产业整体';
    const lv = first.cfg.scope.level, val = first.cfg.scope.value;
    const hit = sc.find(x => x.level === lv && (x.value == null || x.value === val));
    return (hit && hit.label) || (val ? (val + '') : lv);
  }
  // 复用应用既有的模型通道（provider/密钥/超时都在里面），拿不到就给可读提示
  function chatFn() {
    const P = (typeof window !== 'undefined') && window.AIPanel;
    if (!P || !P.makeOrchDeps || !P.loadCfg) return null;
    try { const d = P.makeOrchDeps(P.loadCfg(), () => {}); return d && d.chat ? d.chat : null; } catch (e) { return null; }
  }
  // 状态行：错误/提示写在编辑区下面（不用 alert 一闪而过）
  function setStatus(host, msg, kind) {
    const el = host.querySelector('.wk-status'); if (!el) return;
    if (!msg) { el.style.display = 'none'; el.textContent = ''; return; }
    el.style.display = ''; el.className = 'wk-status' + (kind ? ' ' + kind : ''); el.textContent = msg;
  }
  // 通道就绪检查：provider 缺 Key 时给能操作的提示，而不是 HTTP 401
  function channelProblem() {
    const P = (typeof window !== 'undefined') && window.AIPanel;
    if (!P || !P.loadCfg) return 'AI 模块未加载';
    const c = P.loadCfg() || {};
    const need = { deepseek: ['dsKey', 'DeepSeek API Key'], minimax: ['key', 'MiniMax API Key'], anthropic: ['anKey', 'Anthropic API Key'], openai: ['oaKey', 'OpenAI API Key'] }[c.provider];
    if (need && !c[need[0]]) return '当前提供方（' + c.provider + '）没填 ' + need[1] + '——点 AI 问答面板的 ⚙ 设置填好，或换成本机 Claude Code';
    if (c.provider === 'local') return '内置本地小模型不适合写周报，请在 AI 设置里切到 DeepSeek / Claude / OpenAI / Claude Code';
    if (c.provider === 'corplink' && !c.cliCmd) return 'CorpLink CLI 未配置命令';
    return '';
  }
  async function aiGenerate(host, editor, o, btn, fire) {
    const AI = window.WeeklyAI;
    const prob = channelProblem();
    if (prob) { setStatus(host, '⚠ ' + prob, 'err'); return; }
    const chat = chatFn();
    if (!chat) { setStatus(host, '⚠ AI 通道不可用：请先在 AI 问答面板的设置里填好模型 Key。', 'err'); return; }
    const old = btn.textContent; btn.textContent = '生成中…'; btn.disabled = true;
    setStatus(host, '等待周报各模块取数完成…', '');
    let missing = [];
    try { if (o.missing) missing = (await o.missing()) || []; } catch (e) { missing = []; }
    // 事实：优先 report 全量（getFacts），退回料架芯片
    const ctx = (o.getCtx ? o.getCtx() : {}) || {};
    let facts = [];
    try { if (o.getFacts) facts = o.getFacts() || []; } catch (e) { facts = []; }
    if (!facts.length) facts = AI.factsFrom(o.palette || [], ctx, WC);
    let context = null; try { context = o.getContext ? o.getContext() : null; } catch (e) { context = null; }
    const P = window.AIPanel; const cfgLab = (P && P.providerLabel && P.loadCfg) ? P.providerLabel(P.loadCfg()) : '';
    setStatus(host, '正在用 ' + cfgLab + ' 生成（事实 ' + facts.length + ' 条' + (context && context.holidays && context.holidays.length ? '，节假日 ' + context.holidays.length + ' 条' : '') + (context && context.userNote ? '，含本周背景' : '') + '）…', '');
    let r;
    try { r = await AI.generate({ facts: facts, style: AI.styleGet(), scopeLabel: o.scopeLabel || scopeLabelOf(o), week: ctx.week, context: context, chat: chat, missing: missing }); }
    catch (e) { r = { error: String((e && e.message) || e) }; }
    btn.textContent = old; btn.disabled = false;
    if (!r || r.error) { setStatus(host, '⚠ 生成失败：' + ((r && r.error) || '未知错误') + (cfgLab ? '（' + cfgLab + '）' : ''), 'err'); return; }
    // 整段替换上一次 AI 写的内容（不再越攒越长）；没有旧段则追加到末尾
    const olds = editor.querySelectorAll('.wk-ai');
    const el = makeAiEl(r.text, ctx.week || '');
    if (olds.length) { olds[0].replaceWith(el); for (let i = 1; i < olds.length; i++) olds[i].remove(); }
    else { if (editor.childNodes.length && !/\n$/.test(editor.textContent || '')) editor.appendChild(document.createElement('br')); editor.appendChild(el); }
    if (r.verify && !r.verify.ok) setStatus(host, '⚠ 已插入，但这些数字不在事实清单里（可能是模型算的或编的），请核对：' + r.verify.unknown.join('、'), 'warn');
    else setStatus(host, '✓ 已生成（' + cfgLab + '，事实 ' + facts.length + ' 条，数字全部出自清单）。再点一次会整段重写；可直接在段落里改字。', 'ok');
    if (fire) fire();
  }
  // 文风样例：用户把以往写法贴进来，作为 few-shot 供模型模仿语气
  function openStyleDialog() {
    const AI = window.WeeklyAI;
    const ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.35);z-index:2000;display:flex;align-items:center;justify-content:center;padding:20px';
    ov.innerHTML = '<div style="background:var(--c-bg-elev,#fff);border-radius:14px;box-shadow:var(--sh-3,0 16px 44px rgba(16,24,40,.16));padding:18px;width:min(720px,94vw)">'
      + '<div style="font-weight:600;font-size:15px;margin-bottom:6px">周报文风样例</div>'
      + '<div style="font-size:12px;color:var(--c-ink-3,#8A9099);line-height:1.7;margin-bottom:10px">'
      + '把你以往写的「销售分析」原文贴进来（几段就够，多多益善）。AI 只学你的<b>语气、句式和用词</b>，'
      + '不会引用样例里的旧数字。留空则用默认的客观周报口吻。</div>'
      + '<textarea id="wkStyleTa" spellcheck="false" placeholder="例：大区整体销售：W30 WoW +5%，SO同比 +12%，渠道DOS 42天，整体健康……" '
      + 'style="width:100%;height:260px;border:1px solid var(--c-line,#E6E8EB);border-radius:10px;padding:10px;font:13px/1.7 inherit;resize:vertical"></textarea>'
      + '<div style="margin-top:12px;display:flex;gap:8px;justify-content:flex-end">'
      + '<button class="btn" id="wkStyleCancel">取消</button><button class="btn primary" id="wkStyleSave">保存</button></div></div>';
    document.body.appendChild(ov);
    const ta = ov.querySelector('#wkStyleTa'); ta.value = AI.styleGet(); ta.focus();
    const close = () => { try { document.body.removeChild(ov); } catch (e) {} };
    ov.querySelector('#wkStyleCancel').onclick = close;
    ov.querySelector('#wkStyleSave').onclick = () => { AI.styleSet(ta.value); close(); };
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
  }

  /* 数据刷新后：root 范围内所有芯片重算显示值 */
  function refreshAll(root, ctx) {
    (root || document).querySelectorAll('.wk-chip').forEach(el => {
      let cfg = el._cfg;
      if (!cfg) { try { cfg = JSON.parse(el.dataset.cfg || '{}'); } catch (e) { cfg = {}; } }
      setChipDisplay(el, WC.resolveChip(cfg, ctx));
    });
  }

  const CSS = [
    '.wk-ai-run{background:rgba(185,28,28,.06);border-bottom:1px dashed rgba(185,28,28,.35);border-radius:3px;padding:0 2px}',
    '.wk-ctx{display:flex;flex-direction:column;gap:3px;margin:6px 0 2px}.wk-ctx-l{font-size:11px;color:var(--c-ink-3,#8A9099)}',
    '.wk-ctx-ta{width:100%;box-sizing:border-box;border:1px dashed var(--c-line,#E6E8EB);border-radius:8px;padding:5px 8px;font:12px/1.6 inherit;color:var(--c-ink-1);background:transparent;resize:vertical;min-height:30px}.wk-ctx-ta:focus{border-style:solid;border-color:var(--c-brand,#C62828);outline:none;background:var(--c-bg-elev,#fff)}',
    '.wk-status{font-size:11.5px;line-height:1.6;margin:4px 0 0;padding:4px 8px;border-radius:6px;color:var(--c-ink-2)}.wk-status.err{color:#C62828;background:rgba(185,28,28,.06)}.wk-status.warn{color:#9A6700;background:rgba(210,153,34,.10)}.wk-status.ok{color:#1E9E57;background:rgba(30,158,87,.08)}',
    '.wk-nared{border:1px solid var(--c-line);border-radius:8px;background:var(--c-bg-elev);margin:4px 0 6px}',
    '.wk-shelf{display:flex;flex-wrap:wrap;gap:4px;padding:5px 8px;border-bottom:1px dashed var(--c-line)}',
    '.wk-shelf-chip{font-size:10.5px;padding:1px 8px;border:1px solid var(--c-line);border-radius:10px;background:var(--c-bg);color:var(--c-ink-2);cursor:grab}',
    '.wk-shelf-sep{display:inline-block;width:1px;height:14px;background:var(--c-line);margin:0 6px;vertical-align:middle}',
    '.wk-shelf-chip.wk-ai{cursor:pointer;border-color:var(--c-brand);color:var(--c-brand);font-weight:600}',
    '.wk-shelf-chip.wk-ai:disabled{opacity:.55;cursor:default}',
    '.wk-shelf-chip:hover{border-color:var(--c-brand);color:var(--c-brand)}',
    '.wk-editor{min-height:34px;padding:7px 10px;font-size:12.5px;line-height:1.8;color:var(--c-ink-1);outline:none;font-family:"Microsoft YaHei",微软雅黑,sans-serif}',
    '.wk-chip{display:inline-block;padding:0 5px;margin:0 1px;border-radius:5px;background:rgba(185,28,28,.08);border:1px solid rgba(185,28,28,.25);color:var(--c-brand);font-weight:600;white-space:nowrap;cursor:default}',
    '.wk-chip .wk-chip-v{font-style:normal}',
    '.wk-chip.nodata{background:var(--c-bg);border-color:var(--c-line);color:var(--c-ink-3);font-weight:400}',
  ].join('\n');

  return { mount, refreshAll, makeChipEl, serialize, renderDoc, CSS };
});
