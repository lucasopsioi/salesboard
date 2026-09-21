/* 合并建仓进子进程 + 单源刷新遮罩 端到端（2026-09-21）
 *  R1 锚定 demo-data/stockflow：进度里 file/merge/done 都带 worker:true（合并在子进程），结束后加载遮罩已隐藏
 *  R2 数据源看板点「进销存主」行的 ↻ 刷新：只重解进销存文件（parsedCount>0 且 < 总文件数或 = 进销存文件数），
 *     结束后遮罩隐藏、按钮复位、toast「已刷新」、records 不变、parseStatus.last.mode=refresh & kind=utility
 *  R3 全量 refresh（全部命中缓存）：parsedCount=0、合并仍在子进程、遮罩隐藏、records 不变
 *  R4 空闲时 refreshCancel → idle
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-refreshone.js */
'use strict';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && extra ? '  << ' + extra : '')); if (!c) fails++; };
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
  await send('Runtime.enable'); await send('Page.enable');
  for (let i = 0; i < 30; i++) { if ((await ev("typeof switchView==='function'")).v === true) break; await sleep(1000); }
  await ev("(function(){ window.alert=function(){}; window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); window.__prog=[]; api.onProgress(d=>window.__prog.push(d)); const _t=window.toast; window.__toasts=[]; window.toast=function(m,k){ window.__toasts.push(String(m)); try{ return _t.apply(this,arguments);}catch(e){} }; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); return 1; })()");
  const hidden = "document.getElementById('loading').classList.contains('hidden')";

  // R1
  const r1 = await J("(async function(){ window.__prog=[]; const m=await api.setFolderAndRefresh('D:/workspace/Salesboard/demo-data/stockflow'); await new Promise(r=>setTimeout(r,400)); const p=window.__prog; const d=p.find(x=>x.phase==='done'); return JSON.stringify({records:m.records, parsed:m.parsedCount, fileW:p.some(x=>x.phase==='file'&&x.worker), mergeW:p.some(x=>x.phase==='merge'&&x.worker), doneW:!!(d&&d.worker), timing:d&&d.timing, hidden:" + hidden + ", errs:window.__errs.length}); })()", 120000);
  ok('R1 锚定：file/merge/done 进度都带 worker:true，done 带 timing，遮罩已隐藏，records>0', r1.records > 0 && r1.fileW && r1.mergeW && r1.doneW && r1.timing && typeof r1.timing.merge === 'number' && r1.hidden && r1.errs === 0, JSON.stringify(r1).slice(0, 400));
  console.log('   timing: ' + JSON.stringify(r1.timing));

  // R2 数据源看板单源刷新
  const r2 = await J("(async function(){ applyMeta(await api.meta()); switchView('source'); await new Promise(r=>setTimeout(r,300)); if(typeof renderSourceRows==='function') await renderSourceRows(); await new Promise(r=>setTimeout(r,200)); const btn=document.getElementById('srcRf0'); if(!btn) return JSON.stringify({noBtn:true}); if(btn.disabled) return JSON.stringify({disabled:true}); const before=(await api.meta()).records; window.__prog=[]; window.__toasts=[]; btn.click(); let t=0; while(t<90000){ await new Promise(r=>setTimeout(r,250)); t+=250; const b=document.getElementById('srcRf0'); if(b && !b.disabled && /↻/.test(b.textContent)) break; } const p=window.__prog; const d=p.find(x=>x.phase==='done'); const st=await api.parseStatus(); const after=(await api.meta()).records; return JSON.stringify({before, after, parsed:d&&d.parsedCount, nFiles:p.filter(x=>x.phase==='file').length, mergeW:p.some(x=>x.phase==='merge'&&x.worker), hidden:" + hidden + ", btnText:document.getElementById('srcRf0').textContent, toasts:window.__toasts.slice(-3), last:st&&st.last, ms:t, errs:window.__errs.length}); })()", 120000);
  ok('R2 单源刷新进销存：只重解进销存文件，遮罩隐藏、按钮复位、toast「已刷新」、records 不变、子进程 mode=refresh/kind=utility', r2.before > 0 && r2.after === r2.before && r2.parsed > 0 && r2.parsed <= r2.nFiles && r2.mergeW && r2.hidden && /↻/.test(r2.btnText || '') && (r2.toasts || []).some(x => /已刷新/.test(x)) && r2.last && r2.last.mode === 'refresh' && r2.last.kind === 'utility' && !r2.last.fallback && r2.errs === 0, JSON.stringify(r2).slice(0, 500));
  console.log('   单源刷新耗时 ' + r2.ms + 'ms，重解 ' + r2.parsed + '/' + r2.nFiles + ' 个文件');

  // R3 全量刷新（全命中缓存）
  const r3 = await J("(async function(){ const before=(await api.meta()).records; window.__prog=[]; const m=await api.refresh(); await new Promise(r=>setTimeout(r,300)); const p=window.__prog; const d=p.find(x=>x.phase==='done'); return JSON.stringify({before, records:m.records, parsed:m.parsedCount, mergeW:p.some(x=>x.phase==='merge'&&x.worker), hidden:" + hidden + ", errs:window.__errs.length}); })()", 120000);
  ok('R3 全量刷新全命中缓存：parsedCount=0、合并仍在子进程、遮罩隐藏、records 不变', r3.parsed === 0 && r3.records === r3.before && r3.mergeW && r3.hidden && r3.errs === 0, JSON.stringify(r3));

  // R4
  const r4 = await J("(async function(){ const c=await api.refreshCancel(); return JSON.stringify({idle:c.idle===true}); })()");
  ok('R4 空闲 refreshCancel 回 idle', r4.idle, JSON.stringify(r4));

  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
