/* ============================================================
   Salesboard — ai-output-preview.js
   AI 产出文件的预览小窗（2026-09-18 用户：Agent 输出的文件要有一个单独的小对话框展示内容）。
   对话里的文件卡片点「预览」→ 主进程读文件（只允许 文档\销售团队-AI输出 与工作区内）→ 本窗按类型渲染：
     xlsx：每个工作表一个页签，表格渲染（前 300 行 × 60 列，多的折叠提示）
     pptx：JSZip 解包 → ai-provider-core.pptxSlidesFromXml → 一页一卡（标题/要点/表格）
     csv：切行成表；md/txt/json/log：文本（md 走 AIPanel.md 渲染）；png/jpg：图
   业务数据只读；本窗不改文件。
   ============================================================ */
'use strict';
(function () {
  const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const core = () => (typeof window !== 'undefined' ? window.AIProviderCore : null);
  const api = () => (typeof window !== 'undefined' ? window.sb : null);
  const MAX_ROWS = 300, MAX_COLS = 60;

  function injectStyles() {
    if (document.getElementById('aiPrevStyle')) return;
    const css =
      '.ai-prev-box{background:var(--c-bg-elev,#fff);border-radius:14px;box-shadow:var(--shadow-l);width:min(980px,94vw);max-height:min(82vh,900px);min-height:200px;display:flex;flex-direction:column;overflow:hidden}' +
      '.ai-prev-h{padding:12px 16px;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px;font-size:13px;font-weight:600;color:var(--ink)}' +
      '.ai-prev-h .nm{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '.ai-prev-h .sz{font-weight:400;color:var(--ink3);font-size:11px}' +
      '.ai-prev-tabs{display:flex;gap:4px;padding:8px 16px 0;flex-wrap:wrap;flex-shrink:0}' +
      '.ai-prev-tab{border:1px solid var(--line);background:transparent;border-radius:7px;padding:4px 10px;font-size:12px;cursor:pointer;color:var(--ink2)}' +
      '.ai-prev-tab.on{background:var(--red);border-color:var(--red);color:#fff}' +
      '.ai-prev-body{flex:1;overflow:auto;padding:12px 16px 16px;font-size:12.5px;color:var(--ink);line-height:1.6}' +
      '.ai-prev-body table.pv{border-collapse:collapse;font-size:12px;white-space:nowrap}' +
      '.ai-prev-body table.pv th,.ai-prev-body table.pv td{border:1px solid var(--line);padding:3px 8px;text-align:left;max-width:320px;overflow:hidden;text-overflow:ellipsis}' +
      '.ai-prev-body table.pv th{background-color:var(--panel,#F4F6F8);background-image:linear-gradient(var(--c-table-head,rgba(0,0,0,.03)),var(--c-table-head,rgba(0,0,0,.03)));position:sticky;top:0;z-index:1}' +
      '.ai-prev-body table.pv td.num{text-align:right;font-variant-numeric:tabular-nums}' +
      '.ai-prev-more{color:var(--ink3);font-size:11px;margin-top:8px}' +
      '.ai-prev-slide{border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin-bottom:12px;background:var(--c-bg-elev,#fff)}' +
      '.ai-prev-slide .t{font-weight:600;font-size:14px;color:var(--red);margin-bottom:6px}' +
      '.ai-prev-slide .t .n{color:var(--ink3);font-weight:400;font-size:11px;margin-right:8px}' +
      '.ai-prev-slide ul{margin:4px 0 6px 18px;padding:0}' +
      '.ai-prev-text{white-space:pre-wrap;font-family:Consolas,Monaco,monospace;font-size:12px}' +
      '.ai-prev-img{max-width:100%;height:auto;display:block;margin:0 auto}' +
      '.ai-prev-md.ai-bubble{max-width:none;border:none;padding:0;background:transparent;color:var(--ink)}' +   /* 复用 md 内部样式但不带白底（暗色可读） */
      '.ai-prev-err{color:#C62828}';
    const style = document.createElement('style'); style.id = 'aiPrevStyle'; style.textContent = css; document.head.appendChild(style);
  }

  const kindOf = (name) => {
    const ext = String(name || '').split('.').pop().toLowerCase();
    if (ext === 'xlsx' || ext === 'xlsm' || ext === 'xls') return 'xlsx';
    if (ext === 'pptx') return 'pptx';
    if (ext === 'csv') return 'csv';
    if (['png', 'jpg', 'jpeg', 'gif', 'webp'].indexOf(ext) >= 0) return 'img:' + (ext === 'jpg' ? 'jpeg' : ext);
    if (ext === 'md' || ext === 'markdown') return 'md';
    if (['txt', 'json', 'log', 'js', 'py', 'html', 'xml', 'yaml', 'yml', 'ini', 'cfg'].indexOf(ext) >= 0) return 'text';
    if (ext === 'docx') return 'docx';
    return 'unknown';
  };
  const fmtSize = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B';
  const b64ToText = (b64) => { try { const bin = atob(b64); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return new TextDecoder('utf-8').decode(bytes); } catch (e) { return ''; } };

  function tableHtml(rows, opts) {
    opts = opts || {};
    const head = opts.header ? rows[0] : null; const body = opts.header ? rows.slice(1) : rows;
    const nCols = Math.min(MAX_COLS, rows.reduce((m, r) => Math.max(m, (r || []).length), 0));
    const cell = (v, tag) => { const s = v == null ? '' : String(v); const num = tag === 'td' && /^-?[\d,]+(\.\d+)?%?$/.test(s.trim()) && s.trim() !== ''; return '<' + tag + (num ? ' class="num"' : '') + ' title="' + esc(s) + '">' + esc(s) + '</' + tag + '>'; };
    let h = '<table class="pv">';
    if (head) h += '<thead><tr>' + Array.from({ length: nCols }, (_, i) => cell(head[i], 'th')).join('') + '</tr></thead>';
    h += '<tbody>' + body.slice(0, MAX_ROWS).map(r => '<tr>' + Array.from({ length: nCols }, (_, i) => cell((r || [])[i], 'td')).join('') + '</tr>').join('') + '</tbody></table>';
    const moreR = body.length - MAX_ROWS, moreC = rows.reduce((m, r) => Math.max(m, (r || []).length), 0) - MAX_COLS;
    if (moreR > 0 || moreC > 0) h += '<div class="ai-prev-more">预览只显示前 ' + MAX_ROWS + ' 行 × ' + MAX_COLS + ' 列' + (moreR > 0 ? '，还有 ' + moreR + ' 行' : '') + (moreC > 0 ? '，还有 ' + moreC + ' 列' : '') + '——完整内容请「打开」文件。</div>';
    return h;
  }

  async function renderXlsx(b64) {
    if (typeof XLSX === 'undefined') return { html: '<div class="ai-prev-err">Excel 引擎不可用</div>' };
    const wb = XLSX.read(b64, { type: 'base64' });
    const tabs = wb.SheetNames.map(n => ({ label: n, html: tableHtml(XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false, defval: '' }), { header: true }) }));
    return { tabs };
  }
  async function renderPptx(b64) {
    if (typeof JSZip === 'undefined') return { html: '<div class="ai-prev-err">PPT 解包引擎不可用</div>' };
    const zip = await JSZip.loadAsync(b64, { base64: true });
    const files = {}; const names = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/i.test(n));
    for (const n of names) files[n] = await zip.file(n).async('string');
    const slides = core().pptxSlidesFromXml(files);
    if (!slides.length) return { html: '<div class="ai-prev-err">这个 PPT 里没有幻灯片</div>' };
    const html = slides.map(s =>
      '<div class="ai-prev-slide"><div class="t"><span class="n">第 ' + s.n + ' 页</span>' + esc(s.title || '（无标题）') + '</div>' +
      (s.paras.length ? '<ul>' + s.paras.map(p => '<li>' + esc(p).replace(/\n/g, '<br>') + '</li>').join('') + '</ul>' : '') +
      s.tables.map(t => tableHtml(t, { header: true })).join('') + '</div>').join('');
    return { html, note: slides.length + ' 页' };
  }
  function renderCsv(b64) { const rows = core().csvToRows(b64ToText(b64), MAX_ROWS + 1); return { html: rows.length ? tableHtml(rows, { header: true }) : '<div class="ai-prev-err">空文件</div>' }; }
  function renderText(b64, md) {
    const t = b64ToText(b64); const MAX = 200000;
    const cut = t.length > MAX ? t.slice(0, MAX) : t;
    let inner;
    if (md && window.AIPanel && window.AIPanel.md) inner = '<div class="ai-bubble a ai-prev-md">' + window.AIPanel.md(cut) + '</div>';
    else inner = '<div class="ai-prev-text">' + esc(cut) + '</div>';
    return { html: inner + (t.length > MAX ? '<div class="ai-prev-more">只显示前 20 万字，完整内容请「打开」文件。</div>' : '') };
  }
  async function renderDocx(b64) {
    if (typeof JSZip === 'undefined') return { html: '<div class="ai-prev-err">解包引擎不可用</div>' };
    const zip = await JSZip.loadAsync(b64, { base64: true }); const f = zip.file('word/document.xml');
    if (!f) return { html: '<div class="ai-prev-err">不是有效的 docx</div>' };
    const xml = await f.async('string');
    const paras = []; const re = /<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g; let m;
    while ((m = re.exec(xml))) { const t = (m[1].match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g) || []).map(x => x.replace(/<[^>]+>/g, '')).join(''); if (t.trim()) paras.push(t); }
    return { html: '<div class="ai-prev-text">' + esc(paras.join('\n')) + '</div>' };
  }

  async function open(filePath, opts) {
    opts = opts || {};
    injectStyles();
    let m = document.getElementById('aiPrevModal'); if (m) m.remove();
    m = document.createElement('div'); m.id = 'aiPrevModal'; m.className = 'ai-modal';
    const name = String(filePath || '').split(/[\\/]/).pop();
    m.innerHTML = '<div class="ai-prev-box">' +
      '<div class="ai-prev-h"><span>📄</span><span class="nm" id="aiPrevName" title="' + esc(filePath) + '">' + esc(name) + '</span><span class="sz" id="aiPrevSize"></span>' +
        '<button class="ai-btn" id="aiPrevOpen">打开</button><button class="ai-btn" id="aiPrevReveal">所在文件夹</button><button class="ai-modal-x" id="aiPrevX">✕</button></div>' +
      '<div class="ai-prev-tabs" id="aiPrevTabs" style="display:none"></div>' +
      '<div class="ai-prev-body" id="aiPrevBody">读取中…</div></div>';
    document.body.appendChild(m);
    const q = s => m.querySelector(s);
    const close = () => { m.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };   // 别让 Esc 顺带把 AI 面板关了
    document.addEventListener('keydown', onKey);
    q('#aiPrevX').onclick = close; m.onclick = e => { if (e.target === m) close(); };
    try { q('#aiPrevX').focus(); } catch (e) {}
    q('#aiPrevOpen').onclick = () => { try { api().openPathAbs(filePath); } catch (e) {} };
    q('#aiPrevReveal').onclick = () => { try { api().revealPath(filePath); } catch (e) {} };
    const body = q('#aiPrevBody');
    try {
      const a = api();
      if (!a || !a.aiReadOutput) { body.innerHTML = '<div class="ai-prev-err">当前环境不支持读取文件</div>'; return m; }
      const r = await a.aiReadOutput(filePath);
      if (!r || r.error) { body.innerHTML = '<div class="ai-prev-err">读取失败：' + esc((r && r.error) || '无响应') + '</div>'; return m; }
      q('#aiPrevSize').textContent = fmtSize(r.size || 0);
      const kind = kindOf(r.name || name);
      let out;
      if (kind === 'xlsx') out = await renderXlsx(r.b64);
      else if (kind === 'pptx') out = await renderPptx(r.b64);
      else if (kind === 'csv') out = renderCsv(r.b64);
      else if (kind === 'md') out = renderText(r.b64, true);
      else if (kind === 'text') out = renderText(r.b64, false);
      else if (kind === 'docx') out = await renderDocx(r.b64);
      else if (kind.indexOf('img:') === 0) out = { html: '<img class="ai-prev-img" src="data:image/' + kind.slice(4) + ';base64,' + r.b64 + '">' };
      else out = { html: '<div class="ai-prev-err">这种文件（.' + esc(String(name).split('.').pop()) + '）暂不支持预览，请「打开」查看。</div>' };
      if (out.tabs) {
        const tabs = q('#aiPrevTabs'); tabs.style.display = '';
        tabs.innerHTML = out.tabs.map((t, i) => '<button class="ai-prev-tab' + (i === 0 ? ' on' : '') + '" data-i="' + i + '">' + esc(t.label) + '</button>').join('');
        const show = i => { body.innerHTML = out.tabs[i].html; tabs.querySelectorAll('.ai-prev-tab').forEach(b => b.classList.toggle('on', +b.dataset.i === i)); };
        tabs.querySelectorAll('.ai-prev-tab').forEach(b => { b.onclick = () => show(+b.dataset.i); });
        show(0);
      } else body.innerHTML = out.html;
      if (out.note) q('#aiPrevSize').textContent += ' · ' + out.note;
    } catch (e) { body.innerHTML = '<div class="ai-prev-err">预览失败：' + esc((e && e.message) || e) + '</div>'; }
    return m;
  }

  // 文件卡片 HTML（面板与 Agent 对话共用同一款）
  function cardHtml(filePath, cls) {
    const base = String(filePath || '').split(/[\\/]/).pop();
    const ico = /\.pptx?$/i.test(base) ? '📊' : /\.xlsx?$/i.test(base) ? '📗' : /\.(png|jpe?g|gif|webp)$/i.test(base) ? '🖼' : '📄';
    return '<div class="' + (cls || 'ai-file') + '" data-file="' + esc(filePath) + '"><span class="ai-fico">' + ico + '</span><span class="ai-fname" title="' + esc(filePath) + '">' + esc(base) + '</span>' +
      '<button class="ai-btn ai-fprev">预览</button><button class="ai-btn ai-fopen">打开</button><button class="ai-btn ai-freveal">所在文件夹</button></div>';
  }
  function bindCards(container) {
    (container || document).querySelectorAll('[data-file]').forEach(n => {
      if (n._bound) return; n._bound = 1;
      const p = n.getAttribute('data-file');
      const pv = n.querySelector('.ai-fprev'), op = n.querySelector('.ai-fopen'), rv = n.querySelector('.ai-freveal');
      if (pv) pv.onclick = () => open(p);
      if (op) op.onclick = () => { try { api().openPathAbs(p); } catch (e) {} };
      if (rv) rv.onclick = () => { try { api().revealPath(p); } catch (e) {} };
    });
  }
  window.AIOutputPreview = { open, cardHtml, bindCards, kindOf };
})();
