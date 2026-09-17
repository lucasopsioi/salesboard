/* 冻结列透光扫描（2026-09-17 用户：汇总表冻结首列右滑时数字叠在冻结列下面）
 *  对每个看板里所有「position:sticky 且 left 不为 auto」的单元格，在 表头 / 普通行 / 斑马行 / hover 行（CDP 强制 :hover）/ 合计行 四种行态下
 *  读 getComputedStyle：最终背景若是 alpha<1 且没有 background-image 叠层 → 判「透光」。
 *  同时真滚动一次：把容器 scrollLeft 拉到 200，截图留档 ui-sticky-<view>.png 供目视。
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-sticky.js */
'use strict';
const fs = require('fs'), path = require('path');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && extra ? '  << ' + extra : '')); if (!c) fails++; };
const VIEWS = ['report', 'country', 'industry', 'finance', 'inventory', 'forecast', 'fob', 'pricinglib', 'audio', 'stockflow'];
(async () => {
  let target = null;
  for (let i = 0; i < 30 && !target; i++) { try { const l = await (await fetch('http://127.0.0.1:9224/json')).json(); target = l.find(t => t.type === 'page' && /index\.html/.test(t.url || '')); } catch (e) {} if (!target) await sleep(1000); }
  if (!target) { console.log('FAIL 连不上 CDP'); process.exit(1); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let mid = 0; const pend = new Map();
  ws.onmessage = (ev) => { try { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } } catch (e) {} };
  const send = (m, p, t) => new Promise(res => { const id = ++mid; pend.set(id, res); ws.send(JSON.stringify({ id, method: m, params: p || {} })); setTimeout(() => { if (pend.has(id)) { pend.delete(id); res({ timeout: true }); } }, t || 30000); });
  const ev = async (e, t) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }, t); if (r.result && r.result.exceptionDetails) return { err: String((r.result.exceptionDetails.exception || {}).description || r.result.exceptionDetails.text) }; return { v: r.result && r.result.result ? r.result.result.value : undefined }; };
  const J = async (e, t) => { const r = await ev(e, t); if (r.err) return { __err: r.err }; try { return JSON.parse(r.v); } catch (x) { return { __raw: r.v }; } };
  await new Promise(r => { ws.onopen = r; });
  await send('Runtime.enable'); await send('Page.enable'); await send('DOM.enable'); await send('CSS.enable');
  for (let i = 0; i < 30; i++) { if ((await ev("typeof switchView==='function'")).v === true) break; await sleep(1000); }
  await ev("(function(){ window.alert=function(){}; window.confirm=function(){return true;}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); const b=[...document.querySelectorAll('button,a')].find(x=>/载入示例/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 40; i++) { const busy = await ev("(function(){ const l=document.getElementById('loading'); return !!(l && !l.classList.contains('hidden')); })()"); if (busy.v !== true) break; await sleep(1000); }
  await sleep(1500);
  // 汇总表用 Cluster 维度 + 冻结列（用户截图的场景）；国家看板/FOB 载入示例
  await ev("(async function(){ try{ switchView('report'); await new Promise(r=>setTimeout(r,800)); const sel=document.querySelector('#repDim'); if(sel){ sel.value='cluster'; sel.dispatchEvent(new Event('change')); } }catch(e){} return 1; })()", 20000);
  await sleep(1500);
  await ev("(async function(){ try{ switchView('fob'); await fobEnsureStore(); if(!Object.keys(fobW.store.modelInfo()).length){ fobW.tab='import'; await renderFob(); const ta=document.querySelector('#fobPaste'); ta.value=FobSample.toColumn(); document.querySelector('#fobStart').value=FobSample.START_MONTH; document.querySelector('#fobApplyFrom').value=FobSample.START_MONTH; fobDoParse(); await new Promise(r=>setTimeout(r,600)); document.querySelector('#fobApply').click(); await new Promise(r=>setTimeout(r,300)); const yes=[...document.querySelectorAll('#view-fob button')].find(b=>/^确认$/.test(b.textContent.trim())); if(yes) yes.click(); await new Promise(r=>setTimeout(r,1000)); } fobW.tab='board'; await renderFob(); }catch(e){} return 1; })()", 60000);

  /* 在页面里标记候选：每张表的 sticky-left 单元格所在的 (表头行 / 第1数据行 / 第2数据行 / 合计行)，给 tr 打 data-stk 记号供 CDP 找 nodeId */
  const MARK = `(function(view){
    const out=[]; let n=0;
    document.querySelectorAll('#view-'+view+' table').forEach((tbl,ti)=>{
      const cells=[...tbl.querySelectorAll('th,td')].filter(c=>{ const s=getComputedStyle(c); return s.position==='sticky' && s.left!=='auto' && parseFloat(s.left)>=0; });
      if(!cells.length) return;
      const rows=[...tbl.querySelectorAll('tr')].filter(tr=>[...tr.children].some(c=>cells.includes(c)));
      const pick=[]; const head=rows.find(r=>r.querySelector('th')); if(head) pick.push(['head',head]);
      const body=rows.filter(r=>!r.querySelector('th'));
      if(body[0]) pick.push(['row1',body[0]]); if(body[1]) pick.push(['row2',body[1]]);
      const sub=body.find(r=>/fc-model/.test(r.className)); if(sub && pick.every(p=>p[1]!==sub)) pick.push(['subrow',sub]);
      const tot=body.find(r=>/total|tot\\b|sum|合计/.test(r.className+' '+r.textContent.slice(0,4))); if(tot && pick.every(p=>p[1]!==tot)) pick.push(['total',tot]);
      pick.forEach(([state,tr])=>{ tr.setAttribute('data-stk', view+'|'+ti+'|'+state); out.push({tbl:ti, cls:tbl.className, state, sel:'[data-stk="'+view+'|'+ti+'|'+state+'"]'}); n++; });
      const wrap=tbl.closest('[style*="overflow"],.rep-table-wrap,.fob-wrap,.fc-wrap,.inv-wrap,div'); if(wrap && wrap.scrollWidth>wrap.clientWidth+50) wrap.scrollLeft=200;
    });
    return JSON.stringify(out);
  })`;
  const CHECK = `(function(sel){
    const tr=document.querySelector(sel); if(!tr) return JSON.stringify({miss:1});
    const cells=[...tr.children].filter(c=>{ const s=getComputedStyle(c); return s.position==='sticky' && s.left!=='auto'; });
    return JSON.stringify(cells.map(c=>{ const s=getComputedStyle(c); const m=/rgba?\\(([^)]+)\\)/.exec(s.backgroundColor); const parts=m?m[1].split(',').map(x=>parseFloat(x)):[]; const a=parts.length===4?parts[3]:(parts.length===3?1:0); return {tag:c.tagName, text:(c.textContent||'').trim().slice(0,18), bg:s.backgroundColor, alpha:a, img:s.backgroundImage!=='none', z:s.zIndex}; }));
  })`;
  const problems = [];
  const themes = ['light', 'dark'];
  for (const theme of themes) {
  await ev("(function(){ try{ document.documentElement.setAttribute('data-theme','" + theme + "'); }catch(e){} return 1; })()"); await sleep(300);
  for (const view of VIEWS) {
    const has = await ev("!!document.getElementById('view-" + view + "')");
    if (has.v !== true) continue;
    await ev("switchView('" + view + "'); 1"); await sleep(1200);
    if (view === 'forecast') { await ev("(function(){ const c=document.querySelector('#view-forecast tbody td.fz1'); if(c && !document.querySelector('#view-forecast tr.fc-model')) c.click(); return 1; })()"); await sleep(600); }
    const marks = await J(MARK + "('" + view + "')");
    if (!Array.isArray(marks) || !marks.length) { console.log('   ' + view + ': 无冻结列表格'); continue; }
    for (const mk of marks) {
      // hover 行态：CDP 强制 :hover
      let forced = false;
      if (mk.state === 'row1') {
        try {
          const doc = await send('DOM.getDocument', { depth: 0 });
          const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: mk.sel });
          if (q.result && q.result.nodeId) { await send('CSS.forcePseudoState', { nodeId: q.result.nodeId, forcedPseudoClasses: ['hover'] }); forced = true; }
        } catch (e) {}
      }
      const cells = await J(CHECK + "(" + JSON.stringify(mk.sel) + ")");
      if (Array.isArray(cells)) cells.forEach(c => { if ((c.alpha < 1 && !c.img) || c.alpha === 0) problems.push({ view: theme + ':' + view, table: mk.cls, state: mk.state + (forced ? '(hover)' : ''), cell: c }); });
      if (forced) { try { const doc = await send('DOM.getDocument', { depth: 0 }); const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: mk.sel }); if (q.result && q.result.nodeId) await send('CSS.forcePseudoState', { nodeId: q.result.nodeId, forcedPseudoClasses: [] }); } catch (e) {} }
    }
    console.log('   ' + theme + ':' + view + ': 冻结列表格 ' + new Set(marks.map(m => m.tbl)).size + ' 张，检查行态 ' + marks.length + ' 处');
    if (theme === 'light') { try { await send('Page.bringToFront'); const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result && r.result.data) fs.writeFileSync(path.join(__dirname, 'ui-sticky-' + view + '.png'), Buffer.from(r.result.data, 'base64')); } catch (e) {} }
  }
  }
  await ev("(function(){ try{ document.documentElement.setAttribute('data-theme','light'); }catch(e){} return 1; })()");
  problems.forEach(p => console.log('   透光: ' + p.view + ' ' + p.table + ' [' + p.state + '] ' + p.cell.tag + '「' + p.cell.text + '」 bg=' + p.cell.bg + ' img=' + p.cell.img));
  ok('S1 全部看板的冻结列在 表头/普通行/斑马行/hover 行/合计行 下都不透光（alpha=1 或有不透明底+叠层）', problems.length === 0, problems.length + ' 处');
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
