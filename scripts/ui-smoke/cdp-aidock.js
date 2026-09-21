/* AI 面板：宽度拖动 / 文件预览小窗 / Claude·OpenAI·Claude Code 设置 端到端（2026-09-18）
 *  D1 面板左缘可拖：拖 300px 后 --ai-w 变宽、.main 推挤边距同步、宽度持久化；双击复位 440
 *  D2 makeExcel 产出 → 面板文件卡片（预览/打开/所在文件夹）→ 预览小窗渲染出真实单元格
 *  D3 makePpt 产出 → 预览小窗按页显示标题/要点/表格（JSZip 真解包）
 *  D4 设置窗：提供方多了 Claude Code CLI；Claude/OpenAI 组有 模型下拉+自定义+拉取列表、强度下拉、Base URL；预设含 claude-fable-5-1
 *  D5 Claude Code 通道真跑：设置 claudecode/haiku → 测试连接 → 「连接成功」
 *  D6 用 Claude Code 通道真问一句（走文本工具协议 + 编排链）→ 有回答、无报错
 *  D7 主进程 aiReadOutput 越权路径被拒
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-aidock.js */
'use strict';
const fs = require('fs'), path = require('path');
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
  const shot = async (name) => { try { await send('Page.bringToFront'); const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result && r.result.data) fs.writeFileSync(path.join(__dirname, name), Buffer.from(r.result.data, 'base64')); } catch (e) {} };
  await new Promise(r => { ws.onopen = r; });
  await send('Runtime.enable'); await send('Page.enable');
  for (let i = 0; i < 30; i++) { if ((await ev("typeof switchView==='function'")).v === true) break; await sleep(1000); }
  await ev("(function(){ window.__errs=[]; window.addEventListener('error',e=>window.__errs.push(String(e.message))); window.alert=function(){}; window.confirm=function(){return true;}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); const b=[...document.querySelectorAll('button,a')].find(x=>/载入示例/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 40; i++) { const busy = await ev("(function(){ const l=document.getElementById('loading'); return !!(l && !l.classList.contains('hidden')); })()"); if (busy.v !== true) break; await sleep(1000); }
  await ev("switchView('stockflow'); 1"); await sleep(800);

  // D1 拖宽
  const d1 = await J("(async function(){ AIPanel.open('stockflow'); AIPanel.setDockWidth(440,true); await new Promise(r=>setTimeout(r,400)); const h=document.getElementById('aiResize'); if(!h) return JSON.stringify({noHandle:true}); const cs=()=>parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ai-w'))||0; const w0=cs(); const r=h.getBoundingClientRect(); const x0=r.left+4; const mk=(t,x)=>new PointerEvent(t,{clientX:x,clientY:300,button:0,buttons:1,pointerId:1,bubbles:true,cancelable:true}); h.dispatchEvent(mk('pointerdown',x0)); h.dispatchEvent(mk('pointermove',x0-150)); h.dispatchEvent(mk('pointermove',x0-300)); h.dispatchEvent(mk('pointerup',x0-300)); await new Promise(r=>setTimeout(r,80)); const w1=cs(); const rootW=document.querySelector('.ai-root').getBoundingClientRect().width; const mr=parseFloat(getComputedStyle(document.querySelector('.main')).marginRight); const saved=+localStorage.getItem('sb.ai.dockw'); h.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})); await new Promise(r=>setTimeout(r,60)); const w2=cs(); const saved2=+localStorage.getItem('sb.ai.dockw'); const r2=h.getBoundingClientRect(); h.dispatchEvent(mk('pointerdown',r2.left+4)); h.dispatchEvent(mk('pointerup',r2.left+5)); await new Promise(r=>setTimeout(r,60)); const w3=cs(); return JSON.stringify({w0,w1,rootW,mr,saved,w2,saved2,w3,errs:window.__errs.length}); })()", 20000);
  ok('D1 拖 300px：--ai-w 由 ' + d1.w0 + ' → ' + d1.w1 + '，面板实宽与 .main 推挤边距同步，宽度持久化；双击复位 440；轻点不改宽', d1.w0 === 440 && Math.abs(d1.w1 - 740) <= 2 && Math.abs(d1.rootW - d1.w1) <= 2 && Math.abs(d1.mr - d1.w1) <= 2 && d1.saved === d1.w1 && d1.w2 === 440 && d1.saved2 === 440 && d1.w3 === 440 && d1.errs === 0, JSON.stringify(d1));
  // 再拖宽一次留着截图
  await ev("(async function(){ AIPanel.setDockWidth(760,true); window.dispatchEvent(new Event('resize')); return 1; })()");

  // D2 Excel 产出 + 文件卡片 + 预览
  const d2 = await J("(async function(){ const AD=window.AIData; const reg=AD.buildToolRegistry(); const r=await AD.dispatchTool(reg,{tool:'makeExcel',args:{fileName:'E2E-预览测试',sheets:[{name:'销量表',rows:[['国家','销量','占比'],['Mexico',1234,'45.6%'],['Peru',567,'21.0%']]},{name:'第二页',rows:[['x'],['y']]}]}}); if(!r||!r.file) return JSON.stringify({err:r}); AIPanel.addFileCard(r.file); await new Promise(x=>setTimeout(x,100)); const card=document.querySelector('#aiMsgs .ai-file'); if(!card) return JSON.stringify({noCard:true,file:r.file}); const btns=[...card.querySelectorAll('button')].map(b=>b.textContent); card.querySelector('.ai-fprev').click(); for(let i=0;i<50;i++){ await new Promise(x=>setTimeout(x,100)); if(document.querySelector('#aiPrevModal table.pv td')) break; } const m=document.getElementById('aiPrevModal'); const tabs=[...m.querySelectorAll('.ai-prev-tab')].map(b=>b.textContent); const cells=[...m.querySelectorAll('table.pv td')].map(td=>td.textContent); const ths=[...m.querySelectorAll('table.pv th')].map(td=>td.textContent); m.querySelectorAll('.ai-prev-tab')[1].click(); await new Promise(x=>setTimeout(x,80)); const cells2=[...m.querySelectorAll('table.pv td')].map(td=>td.textContent); m.querySelectorAll('.ai-prev-tab')[0].click(); await new Promise(x=>setTimeout(x,80)); return JSON.stringify({file:r.file,btns,tabs,ths,cells,cells2,name:(document.getElementById('aiPrevName')||{}).textContent,errs:window.__errs.length}); })()", 30000);
  ok('D2 Excel：文件卡片有 预览/打开/所在文件夹，预览小窗两个页签、表头与单元格是真实内容', Array.isArray(d2.btns) && d2.btns.join() === '预览,打开,所在文件夹' && d2.tabs.join() === '销量表,第二页' && d2.ths.join() === '国家,销量,占比' && d2.cells.join() === 'Mexico,1234,45.6%,Peru,567,21.0%' && d2.cells2.join() === 'y' && /E2E-预览测试.*\.xlsx$/.test(d2.name || '') && d2.errs === 0, JSON.stringify(d2).slice(0, 500));
  await shot('ui-ai-preview-xlsx.png');
  await ev("(function(){ const m=document.getElementById('aiPrevModal'); if(m) m.remove(); return 1; })()");

  // D3 PPT 产出 + 预览（JSZip 真解包）
  const d3 = await J("(async function(){ const AD=window.AIData; const reg=AD.buildToolRegistry(); const r=await AD.dispatchTool(reg,{tool:'makePpt',args:{fileName:'E2E-PPT预览',slides:[{title:'E2E 第一页标题',bullets:['要点甲','要点乙'],table:{headers:['国家','销量'],rows:[['Peru',99]]}},{title:'第二页',bullets:['尾']}]}}); if(!r||!r.file) return JSON.stringify({err:r}); await AIOutputPreview.open(r.file); for(let i=0;i<50;i++){ await new Promise(x=>setTimeout(x,100)); if(document.querySelector('#aiPrevModal .ai-prev-slide')) break; } const m=document.getElementById('aiPrevModal'); const slides=[...m.querySelectorAll('.ai-prev-slide')].map(s=>({t:s.querySelector('.t').textContent, li:[...s.querySelectorAll('li')].map(x=>x.textContent), td:[...s.querySelectorAll('td')].map(x=>x.textContent)})); return JSON.stringify({file:r.file,slides,sz:(document.getElementById('aiPrevSize')||{}).textContent,errs:window.__errs.length}); })()", 40000);
  ok('D3 PPT：预览按页显示标题/要点/表格（真解包 pptx）', Array.isArray(d3.slides) && d3.slides.length === 2 && /E2E 第一页标题/.test(d3.slides[0].t) && d3.slides[0].li.join() === '要点甲,要点乙' && d3.slides[0].td.join() === 'Peru,99' && /第二页/.test(d3.slides[1].t) && /2 页/.test(d3.sz || '') && d3.errs === 0, JSON.stringify(d3).slice(0, 500));
  await ev("(function(){ const m=document.getElementById('aiPrevModal'); if(m) m.remove(); return 1; })()");

  // D4 设置窗
  const d4 = await J("(async function(){ AIPanel.openSettings(); await new Promise(r=>setTimeout(r,150)); const q=s=>document.querySelector(s); const sel=q('#aiSetProvider'); const provs=[...sel.options].map(o=>o.value); sel.value='claudecode'; sel.onchange(); const ccVis=q('#aiGrpCc').style.display!=='none'; const ccEff=[...q('#aiSetCcEffort').options].map(o=>o.value); const ccModels=[...q('#aiSetCcModel').options].map(o=>o.value); sel.value='anthropic'; sel.onchange(); const anVis=q('#aiGrpAn').style.display!=='none' && q('#aiGrpCc').style.display==='none'; const anModels=[...q('#aiSetAnModel').options].map(o=>o.value); const anEff=[...q('#aiSetAnEffort').options].map(o=>o.value); const anFetch=!!q('#aiSetAnModelFetch'); const anBase=!!q('#aiSetAnBase'); q('#aiSetAnModel').value='__custom__'; q('#aiSetAnModel').onchange(); const anCustomShown=q('#aiSetAnModelCustom').style.display!=='none'; sel.value='openai'; sel.onchange(); const oaEff=[...q('#aiSetOaEffort').options].map(o=>o.value); const oaFetch=!!q('#aiSetOaModelFetch'); q('#aiSetOaKey').value=''; q('#aiSetOaModelFetch').click(); await new Promise(r=>setTimeout(r,100)); const noKeyMsg=q('#aiSetStatus').textContent; return JSON.stringify({provs,ccVis,ccEff,ccModels,anVis,anModels,anEff,anFetch,anBase,anCustomShown,oaEff,oaFetch,noKeyMsg,errs:window.__errs.length}); })()", 20000);
  ok('D4 设置窗：提供方含 claudecode；Claude Code 组 模型别名+强度 low..max；Claude 组 预设含 fable、强度 low..max、拉取按钮、Base URL、自定义可手输；OpenAI 组 强度 minimal..xhigh、拉取按钮；无 Key 点拉取给提示',
    d4.provs.indexOf('claudecode') >= 0 && d4.ccVis && d4.ccEff.join() === ',low,medium,high,xhigh,max' && d4.ccModels.join() === 'fable,opus,sonnet,haiku,__custom__' && d4.anVis && d4.anModels.indexOf('claude-fable-5-1') >= 0 && d4.anEff.join() === ',low,medium,high,max' && d4.anFetch && d4.anBase && d4.anCustomShown && d4.oaEff.join() === ',minimal,low,medium,high,xhigh' && d4.oaFetch && /API Key/.test(d4.noKeyMsg || '') && d4.errs === 0, JSON.stringify(d4).slice(0, 600));

  // D5 Claude Code 通道：保存 claudecode/haiku 并测试连接（真跑本机 claude -p）
  const d5 = await J("(async function(){ const q=s=>document.querySelector(s); const sel=q('#aiSetProvider'); sel.value='claudecode'; sel.onchange(); q('#aiSetCcModel').value='haiku'; q('#aiSetCcEffort').value='low'; q('#aiTest').click(); for(let i=0;i<180;i++){ await new Promise(r=>setTimeout(r,1000)); const t=q('#aiSetStatus').textContent; if(/连接成功|失败/.test(t)) break; } const status=q('#aiSetStatus').textContent; q('#aiSetSave').click(); await new Promise(r=>setTimeout(r,100)); const c=AIPanel.loadCfg(); return JSON.stringify({status,provider:c.provider,ccModel:c.ccModel,ccEffort:c.ccEffort,title:(document.getElementById('aiTitle')||{}).textContent,errs:window.__errs.length}); })()", 200000);
  ok('D5 Claude Code 测试连接成功（haiku · low），显示解析到的 claude 路径，配置已保存', /连接成功/.test(d5.status || '') && /用的是 .+claude\.exe/i.test(d5.status || '') && d5.provider === 'claudecode' && d5.ccModel === 'haiku' && d5.ccEffort === 'low' && d5.errs === 0, JSON.stringify(d5).slice(0, 400));
  console.log('   状态: ' + String(d5.status || '').slice(0, 120));

  // D6 真问一句（编排链 + 文本工具协议）
  const d6 = await J("(async function(){ AIPanel.close(); AIPanel.open('stockflow'); await new Promise(r=>setTimeout(r,300)); const ta=document.getElementById('aiText'); ta.value='数据截至哪一天？只回答日期。'; document.getElementById('aiSend').click(); for(let i=0;i<240;i++){ await new Promise(r=>setTimeout(r,1000)); const b=[...document.querySelectorAll('#aiMsgs .ai-bubble.a')].filter(x=>!x.classList.contains('ai-think')&&!x.id); const last=b[b.length-1]; if(last && !/思考中|正在|分析中|规划/.test(last.textContent) && !document.getElementById('aiProgLine')) break; } const b=[...document.querySelectorAll('#aiMsgs .ai-bubble.a')]; const last=b[b.length-1]; const full=(last&&last.textContent)||''; return JSON.stringify({text:full.slice(0,300),has2026:/2026/.test(full),bad:/⚠ 出错了|CLI 退出码/.test(full),title:(document.getElementById('aiTitle')||{}).textContent,errs:window.__errs.length}); })()", 260000);
  ok('D6 Claude Code 通道真问「数据截至哪一天」：有回答、含 2026、无报错；标题显示 Claude Code haiku', d6.has2026 === true && d6.bad === false && /Claude Code haiku/.test(d6.title || '') && d6.errs === 0, JSON.stringify(d6).slice(0, 500));
  console.log('   回答: ' + String(d6.text || '').slice(0, 160).replace(/\n/g, ' '));
  await shot('ui-ai-dock.png');

  // D7 越权读取被拒
  const d7 = await J("(async function(){ const r1=await window.sb.aiReadOutput('C:\\\\Windows\\\\win.ini'); const r2=await window.sb.aiReadOutput(''); return JSON.stringify({e1:r1&&r1.error||'', e2:r2&&r2.error||''}); })()", 10000);
  ok('D7 aiReadOutput：销售团队-AI输出/工作区之外的路径被拒', !!d7.e1 && !!d7.e2, JSON.stringify(d7));

  // 复位（测试实例的 userData 每次新建，这里只是礼貌）
  await ev("(function(){ const c=AIPanel.loadCfg(); c.provider='deepseek'; AIPanel.saveCfg(c); AIPanel.setDockWidth(440,true); return 1; })()");
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
