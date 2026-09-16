/* 数据质量报告卡（2026-09-15 数据契约）端到端
 *  Q1 数据源看板有「数据质量报告」卡：等级徽章、数据截至/距今/文件统计
 *  Q2 展开后有文件表（每个文件一行：扫描/留下/丢弃/期间/列）与问题清单
 *  Q3 AI 工具 dataQuality 读得到：等级、锚点、文件
 *  Q4 dataCatalog 带「数据质量」摘要；report() 带 asOf
 *  Q5 「复制报告」得到 Markdown
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-quality.js */
'use strict';
const fs = require('fs'); const path = require('path');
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
  await ev("(function(){ window.alert=function(){}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); const b=[...document.querySelectorAll('button,a')].find(x=>/载入示例/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 40; i++) { const busy = await ev("(function(){ const l=document.getElementById('loading'); return !!(l && !l.classList.contains('hidden')); })()"); if (busy.v !== true) break; await sleep(1000); }
  await sleep(1500);
  await ev("switchView('source'); 1"); await sleep(1500);
  const q1 = await J("(function(){ const h=document.getElementById('srcQuality'); if(!h) return JSON.stringify({no:1}); const t=h.textContent; return JSON.stringify({has:1, badge:/正常|有警告|有错误/.test(t), asof:/数据截至/.test(t), days:/距今/.test(t), files:/文件 \\d+/.test(t)}); })()");
  ok('Q1 数据源看板有质量报告卡（徽章/截至/距今/文件统计）', q1.has && q1.badge && q1.asof && q1.days && q1.files, JSON.stringify(q1));
  await ev("document.getElementById('srcQHead').click(); 1"); await sleep(300);
  const q2 = await J("(function(){ const b=document.getElementById('srcQBody'); const rows=b?b.querySelectorAll('table tr').length-1:0; return JSON.stringify({open:b&&b.style.display!=='none', rows, hasCaliber:/口径：/.test(b?b.textContent:''), hasIssueOrClean:/⚠️|ℹ️|⛔|没有问题/.test(b?b.textContent:'')}); })()");
  ok('Q2 展开后有文件表与问题清单/口径', q2.open && q2.rows >= 1 && q2.hasCaliber && q2.hasIssueOrClean, JSON.stringify(q2));
  const q3 = await J("(async function(){ const R=AIData.buildToolRegistry(); const r=await R.dataQuality({}); const c=await R.dataCatalog({}); const rep=await api.report({groupDim:'product'}); return JSON.stringify({lv:r.等级, to:r.锚点&&r.锚点.dataTo, nf:(r.文件||[]).length, cat:!!(c&&c.数据质量&&c.数据质量.数据截至), asOf:rep.asOf}); })()", 60000);
  ok('Q3 AI 工具 dataQuality：等级/截至/文件', /^(ok|warn|error)$/.test(q3.lv || '') && /^\d{4}-\d\d-\d\d$/.test(q3.to || '') && q3.nf >= 1, JSON.stringify(q3));
  ok('Q4 dataCatalog 带数据质量摘要；report() 带 asOf', q3.cat === true && q3.asOf === q3.to, JSON.stringify(q3));
  const q5 = await J("(async function(){ const md=await api.dataQualityMd(); return JSON.stringify({len:(md||'').length, head:/数据质量报告/.test(md||''), table:/\\| 文件 \\|/.test(md||'')}); })()");
  ok('Q5 Markdown 报告可取', q5.len > 100 && q5.head && q5.table, JSON.stringify(q5));
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
