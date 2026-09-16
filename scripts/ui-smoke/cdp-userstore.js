/* 用户数据统一仓端到端（2026-09-15）
 *  U1 快照收齐 sb.* 键、不含 AI 密钥
 *  U2 立即备份 → userData/backups 有文件，列表可读，内容带 schemaVersion/app/keys
 *  U3 改坏一条数据 → 恢复所选（merge 不覆盖已有；replace 覆盖）→ 数据回来
 *  U4 数据源看板有「用户数据」卡：键数、备份列表、四个按钮
 *  U5 自动备份函数可跑（24 小时门槛：刚备过则不再备）
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-userstore.js */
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
  await ev("(function(){ window.alert=function(){}; window.confirm=function(){return true;}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); const b=[...document.querySelectorAll('button,a')].find(x=>/载入示例/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 40; i++) { const busy = await ev("(function(){ const l=document.getElementById('loading'); return !!(l && !l.classList.contains('hidden')); })()"); if (busy.v !== true) break; await sleep(1000); }
  await sleep(1500);
  await ev("localStorage.setItem('sb.cb.notes', JSON.stringify({'country|Mexico|series|Puffin':{text:'E2E-NOTE-4242',ts:new Date().toISOString()}})); localStorage.setItem('minimax.ai.cfg', JSON.stringify(Object.assign({}, JSON.parse(localStorage.getItem('minimax.ai.cfg')||'{}'), {dsKey:'sk-should-not-leak'}))); 1");
  const u1 = await J("(function(){ const s=window.UserStore.snapshot(localStorage,{app:1}); return JSON.stringify({n:s.keyCount, hasNotes:!!s.items['sb.cb.notes'], secret:'minimax.ai.cfg' in s.items, leak:JSON.stringify(s).indexOf('sk-should-not-leak')>=0, sv:s.schemaVersion}); })()");
  ok('U1 快照收齐 sb.* 键、不含 AI 密钥、带 schemaVersion', u1.n >= 2 && u1.hasNotes && !u1.secret && !u1.leak && u1.sv === 1, JSON.stringify(u1));
  const u2 = await J("(async function(){ const r=await api.userDataBackup(window.UserStore.snapshot(localStorage,{app:157}),'e2e'); const l=await api.userDataBackups(); const rd=await api.userDataBackupRead(l[0].name); return JSON.stringify({ok:r&&r.ok, name:r&&r.name, first:l[0]&&l[0].name, reason:l[0]&&l[0].reason, app:rd.snap&&rd.snap.app, sv:rd.snap&&rd.snap.schemaVersion, note:rd.snap&&rd.snap.items['sb.cb.notes']&&JSON.stringify(rd.snap.items['sb.cb.notes'].v).indexOf('E2E-NOTE-4242')>=0}); })()");
  ok('U2 备份落盘并可列出/读回（reason/app/schemaVersion/内容）', u2.ok && u2.first === u2.name && u2.reason === 'e2e' && u2.app === 157 && u2.sv === 1 && u2.note === true, JSON.stringify(u2));
  const u3 = await J("(async function(){ localStorage.setItem('sb.cb.notes', JSON.stringify({'country|Mexico|series|Puffin':{text:'BROKEN',ts:'x'}})); localStorage.removeItem('sb.cb.zoom'); const l=await api.userDataBackups(); const rd=await api.userDataBackupRead(l[0].name); const m=window.UserStore.restore(localStorage, rd.snap, {mode:'merge'}); const afterMerge=JSON.parse(localStorage.getItem('sb.cb.notes'))['country|Mexico|series|Puffin'].text; const r=window.UserStore.restore(localStorage, rd.snap, {mode:'replace'}); const afterReplace=JSON.parse(localStorage.getItem('sb.cb.notes'))['country|Mexico|series|Puffin'].text; return JSON.stringify({mergeSkipped:m.skipped.some(x=>x.key==='sb.cb.notes'&&x.why==='exists'), afterMerge, afterReplace, replaced:r.applied.includes('sb.cb.notes')}); })()");
  ok('U3 merge 不覆盖已有（仍是 BROKEN）；replace 以备份为准（回到 E2E-NOTE-4242）', u3.mergeSkipped && u3.afterMerge === 'BROKEN' && u3.afterReplace === 'E2E-NOTE-4242' && u3.replaced, JSON.stringify(u3));
  await ev("switchView('source'); 1"); await sleep(2000);
  const u4 = await J("(function(){ const h=document.getElementById('srcUserData'); if(!h) return JSON.stringify({no:1}); const t=h.textContent; return JSON.stringify({has:1, keys:/本机 \\d+ 项/.test(t), sel:!!document.getElementById('udList'), btns:['udBackup','udExport','udImport','udRestore'].filter(id=>!!document.getElementById(id)).length, e2e:/e2e/.test(t)}); })()");
  ok('U4 用户数据卡：键数、备份列表（含刚才的 e2e 备份）、四个按钮', u4.has && u4.keys && u4.sel && u4.btns === 4 && u4.e2e, JSON.stringify(u4));
  const u5 = await J("(async function(){ const before=(await api.userDataBackups()).length; await userDataAutoBackup(); const after=(await api.userDataBackups()).length; return JSON.stringify({before, after}); })()");
  ok('U5 自动备份：24 小时内刚备过就不再备', u5.before === u5.after, JSON.stringify(u5));
  await ev("localStorage.removeItem('sb.cb.notes'); const c=JSON.parse(localStorage.getItem('minimax.ai.cfg')||'{}'); delete c.dsKey; localStorage.setItem('minimax.ai.cfg', JSON.stringify(c)); 1");
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
