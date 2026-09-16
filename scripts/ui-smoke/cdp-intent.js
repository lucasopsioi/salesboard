/* 意图识别三层在应用内的端到端（2026-09-15 里程碑 8；用 DeepSeek，合成示例数据）
 *  I1 有把握的问题（哪个国家…卖得最好）：意图事件 source=regex、llm=false，代码预排名照常
 *  I2 没把握的问题（卖得最好的是哪个？——正则有排名意图但维度无依据）：调了一次模型，source=regex+llm，dim 由模型补
 *  I3 无意图闲聊：模型判 kind，校验通过；失败也只退回正则，主流程照常出答案
 *  I4 AI trace 里记了 intent 事件
 * 密钥：从 eval/deepseek.key 静默读入注入，测试结束即删。用法：bash scripts/ui-smoke/run-e2e.sh cdp-intent.js */
'use strict';
const fs = require('fs');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && extra ? '  << ' + extra : '')); if (!c) fails++; };
const KEY = fs.readFileSync('D:/workspace/Salesboard/eval/deepseek.key', 'utf8').trim();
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
  await ev("(function(){ window.alert=function(){}; window.confirm=function(){return true;}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); return 1; })()");
  await ev("(function(){ const c=Object.assign({}, (window.AIPanel.loadCfg&&window.AIPanel.loadCfg())||{}, {provider:'deepseek', dsModel:'deepseek-chat', dsKey:" + JSON.stringify(KEY) + "}); window.AIPanel.saveCfg(c); return 1; })()");
  await ev("(function(){ const b=[...document.querySelectorAll('button,a')].find(x=>/载入示例/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 40; i++) { const busy = await ev("(function(){ const l=document.getElementById('loading'); return !!(l && !l.classList.contains('hidden')); })()"); if (busy.v !== true) break; await sleep(1000); }
  await sleep(1500);
  const cleanup = async () => { await ev("(function(){ const c=Object.assign({}, (window.AIPanel.loadCfg&&window.AIPanel.loadCfg())||{}); delete c.dsKey; window.AIPanel.saveCfg(c); return 1; })()"); };

  const ASK = async (q) => J("(async function(){ const deps=window.AIPanel.makeOrchDeps(window.AIPanel.loadCfg(),()=>{}); const ev=[]; let intent=null; const up=deps.onProgress; deps.onProgress=e=>{ if(e&&e.type==='intent') intent=e; if(e&&/^(prerank|prediag|preoutlook|preest|precmp)$/.test(e.type)) ev.push(e.type); try{ up&&up(e); }catch(x){} };"
    + " try{ const out=await window.AIOrch.orchestrate(" + JSON.stringify(q) + ",'stockflow',deps,{mode:'fast'}); return JSON.stringify({len:String(out.answer||'').length, intent, ev}); }catch(e){ return JSON.stringify({len:0, err:String(e), intent, ev}); } })()", 300000);

  const i1 = await ASK('哪个国家 Cedar 1 卖得最好？');
  ok('I1 有把握：source=regex，未调模型，代码预排名照常，出了答案', i1.intent && i1.intent.source === 'regex' && i1.intent.llm === false && i1.ev.includes('prerank') && i1.len > 50, JSON.stringify(i1).slice(0, 300));
  console.log('   ' + JSON.stringify(i1.intent));

  const i2 = await ASK('卖得最好的是哪个？');
  ok('I2 没把握：调了模型，source=regex+llm，维度由模型补（非空），代码预排名照常', i2.intent && i2.intent.source === 'regex+llm' && i2.intent.llm === true && i2.intent.dim && i2.ev.includes('prerank') && i2.len > 50, JSON.stringify(i2).slice(0, 300));
  console.log('   ' + JSON.stringify(i2.intent));

  const i3 = await ASK('最近整体情况怎么样，简单说说');
  ok('I3 闲聊/开放题：意图层不阻塞主流程（regex+llm 或退回正则），仍出答案', i3.intent && /^(regex\+llm|regex-fallback|regex)$/.test(i3.intent.source) && i3.len > 50, JSON.stringify(i3).slice(0, 300));
  console.log('   ' + JSON.stringify(i3.intent));

  const i4 = await J("(function(){ const rec=window.AITrace.begin('q',{board:'stockflow'}); window.AITrace.event(rec,{type:'intent',source:'regex+llm',kind:'rank',dim:'series',llm:true,ms:900,error:null}); return JSON.stringify({has:!!rec.intent, kind:rec.intent&&rec.intent.kind, llm:rec.intent&&rec.intent.llm, line:String(window.AITrace.line?window.AITrace.line(rec):'')}); })()");
  ok('I4 AI trace 记录 intent 事件（source/kind/dim/llm/ms）', i4.has && i4.kind === 'rank' && i4.llm === true, JSON.stringify(i4));

  await cleanup();
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
