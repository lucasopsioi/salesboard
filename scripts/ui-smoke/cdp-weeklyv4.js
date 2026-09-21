/* 周报 v4 端到端（2026-09-21 重做：模块导出勾选 / Outlook 版式 / 新品↔路线图模糊匹配与目标记忆 / AI 叙述用完整事实+原因候选）
 *  K1 每个模块标题左侧有「导出」勾选框（≥8 个），去勾 fin/cost 后导出模型对应字段为空，勾回来恢复；按产业记忆
 *  K2 导出 HTML：每个 td/th 都是微软雅黑；外层 colgroup 合计 = 页宽；每张内嵌表 colgroup 合计 = 内框；没有比内框宽的表
 *  K3 新品：路线图卡「Product A」↔ 进销存「Product A 13.2-inch」自动对上；填首销目标 → 换产品再换回，目标还在；删卡重加也在
 *  K4 AI 生成（真调 DeepSeek）：国家段事实 ≥ 10 条含累计SO同比/累计SI同比；填本周背景后生成的段落含「累计」「同比」「WoW」「主要原因」；
 *     再点一次整段替换（.wk-ai 只有一段）；编数校验通过
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-weeklyv4.js */
'use strict';
const fs = require('fs'), path = require('path');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && extra ? '  << ' + extra : '')); if (!c) fails++; };
let KEY = ''; try { KEY = fs.readFileSync('D:/workspace/Salesboard/eval/deepseek.key', 'utf8').trim(); } catch (e) { KEY = ''; }
if (process.argv.includes('--prep')) process.exit(0);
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
  await sleep(1500);
  // 路线图：先放一张「Product A」卡（进销存里叫 Product A 13.2-inch）——K3 用
  await ev("(function(){ localStorage.setItem('sb.roadmap.products.v1', JSON.stringify({ products: [{ id: 'rmA', name: 'Product A', certModel: 'PA-13', internalCode: 'Alpha', skus: [{ name: 'Alpha-PA13 8+256', color: '灰', ram: '8GB', rom: '256GB' }] }] })); localStorage.setItem('sb.roadmap.launch.v1', JSON.stringify({ launches: [{ productId: 'rmA', template: 'C', countryRows: [{ country: '墨西哥', target: '1,500', online: '2026/3/1' }] }], nodeLib: [] })); return 1; })()");
  await ev("switchView('audio'); 1");
  for (let i = 0; i < 60; i++) { const r = await J("(async function(){ const m=await auEnsureWeeklyData(); return JSON.stringify({m, cb:(auW.cbLast||[]).length}); })()", 20000); if (r && r.cb > 0) break; await sleep(1000); }
  await sleep(1000);

  // K1
  const k1 = await J("(async function(){ const chks=[...document.querySelectorAll('#auRoot .au-modchk input[data-mod]')].map(i=>i.dataset.mod); const m0=window.auBuildWeeklyV3Model(); window.AuMods.set('fin',false); window.AuMods.set('cost',false); window.AuMods.set('issues',false); const m1=window.auBuildWeeklyV3Model(); await new Promise(r=>setTimeout(r,500)); const saved=JSON.parse(localStorage.getItem('sb.audio.v1')||'{}'); window.AuMods.set('fin',true); window.AuMods.set('cost',true); window.AuMods.set('issues',true); const m2=window.auBuildWeeklyV3Model(); const miss=await auEnsureWeeklyData(); return JSON.stringify({chks, fin0:!!m0.fin, fin1:m1.fin, title1:m1.finTitle, issues1:m1.issues, cost1:m1.costChange, fin2:!!m2.fin, issues2:Array.isArray(m2.issues), ind:auW.industry, saved:saved.expMod, miss, errs:window.__errs.length}); })()", 30000);
  ok('K1 模块勾选：≥8 个勾选框；去勾 fin/cost/issues → 模型里 fin/finTitle/issues/costChange 为空；勾回恢复；存档按产业记录 false', Array.isArray(k1.chks) && k1.chks.length >= 8 && k1.fin0 && k1.fin1 === null && k1.title1 === null && k1.issues1 === null && k1.cost1 === null && k1.fin2 && k1.issues2 && k1.saved && k1.saved[k1.ind] && k1.saved[k1.ind].fin === false && k1.errs === 0, JSON.stringify(k1).slice(0, 500));
  console.log('   勾选框: ' + JSON.stringify(k1.chks));

  // K2 导出 HTML 版式
  // 页内检查函数写成普通 JS 再 toString 送进去（字符串层层转义会把 \b \d 吃掉）
  function k2fn() {
    const AX = window.AudioExport; const m = window.auBuildWeeklyV3Model(); AX.setMeasure(null);
    const html = AX.buildWeeklyV3Html(JSON.parse(JSON.stringify(m)), 'data');
    const cells = html.split('<t').filter(s => /^[dh][\s>]/.test(s)).map(s => s.slice(0, s.indexOf('>'))); const noFont = cells.filter(c => c.indexOf('Microsoft YaHei') < 0).length;
    const W = m.v3W || 1200, I = W - 16;
    // 逐张表：width 属性 + 紧随的 colgroup 合计（不用带转义的 RegExp，字符串层层转义会吃掉反斜杠）
    const tables = html.split('<table').slice(1).map(s => { const tag = s.slice(0, s.indexOf('>')); const wm = tag.match(/width="(\d+)"/); const cg = s.indexOf('<colgroup>'); const ce = s.indexOf('</colgroup>'); let sum = 0; if (cg >= 0 && ce > cg && cg === s.indexOf('>') + 1) s.slice(cg, ce).split('<col ').slice(1).forEach(c => { const mm = c.match(/width="(\d+)"/); if (mm) sum += +mm[1]; }); return { w: wm ? +wm[1] : 0, sum }; });
    const outer = tables.filter(t => t.w === W), inners = tables.filter(t => t.w === I);
    return JSON.stringify({ cells: cells.length, noFont, W, outerSum: outer.length ? outer[0].sum : -1, inners: inners.length, innerBad: inners.filter(t => t.sum !== I).length, tooWide: tables.filter(t => t.w > W).length, nbsp: html.indexOf('&nbsp;</div>') >= 0, len: html.length });
  }
  const k2 = await J('(' + k2fn.toString() + ')()', 30000);
  ok('K2 导出 HTML：' + (k2.cells || 0) + ' 个单元格全部微软雅黑；外层 colgroup=' + k2.outerSum + '=页宽 ' + k2.W + '；' + (k2.inners || 0) + ' 张内嵌表 colgroup 都=内框；没有比页宽还宽的表；无 nbsp 占位', k2.cells > 30 && k2.noFont === 0 && k2.outerSum === k2.W && k2.inners >= 3 && k2.innerBad === 0 && k2.tooWide === 0 && k2.nbsp === false, JSON.stringify(k2));
  // 预览窗真开一次（canvas 度量 + 装不下转图）看无异常
  const k2b = await J("(async function(){ window.auExportWeeklyEml(); await new Promise(r=>setTimeout(r,2500)); const f=document.querySelector('[data-v3frame]'); const doc=f&&f.contentDocument; const ok=!!(doc&&doc.body&&doc.body.innerHTML.length>2000); const tables=doc?[...doc.querySelectorAll('table')]:[]; const W=(window.auLoad().v3W)||1200; const over=tables.filter(t=>t.getBoundingClientRect().width>W+2).length; const m=document.querySelector('.au-v3-preview-mask'); const out={ok, tables:tables.length, over, errs:window.__errs.length}; return JSON.stringify(out); })()", 40000);
  ok('K2b 预览窗（真实度量+转图）渲染出 ' + (k2b.tables || 0) + ' 张表，没有一张比页宽宽', k2b.ok && k2b.tables >= 4 && k2b.over === 0 && k2b.errs === 0, JSON.stringify(k2b));
  await shot('ui-weekly-v4-preview.png');
  await ev("(function(){ const m=document.querySelector('.au-v3-preview-mask'); if(m) m.remove(); return 1; })()");

  // K3 新品 ↔ 路线图 + 目标记忆
  const k3 = await J("(async function(){ const NP=(auLoad().np); NP.list=[]; NP.adjByName={}; NP.list.push({id:'npT', name:'Product A 13.2-inch', pred:'', adj:{}}); auSave(); await renderAuNewprod(); await new Promise(r=>setTimeout(r,2500)); const box=document.querySelector('#npList > div'); const note=box?box.querySelector('[data-np-rmnote]').textContent:''; const info=box?box.querySelector('[data-np-info]').textContent:''; const np=NP.list[0]; const d=(auW.npData||{})[np.id]; const ctry=d?d.ctrys[0]:null; const rtTarget=d&&ctry&&d.byCountry[ctry]&&d.byCountry[ctry].adj?d.byCountry[ctry].adj.target:null; np.adj[ctry]={target:777}; NP.adjByName[NewprodCore.adjKey(np.name)]=np.adj; auSave(); const sel=box.querySelector('[data-np-name]'); sel.value='Product B 11-inch'; sel.onchange({target:sel}); await new Promise(r=>setTimeout(r,1500)); const afterSwitch=JSON.stringify(NP.list[0].adj); const box2=document.querySelector('#npList > div'); const sel2=box2.querySelector('[data-np-name]'); sel2.value='Product A 13.2-inch'; sel2.onchange({target:sel2}); await new Promise(r=>setTimeout(r,2500)); const back=NP.list[0].adj[ctry]&&NP.list[0].adj[ctry].target; const box3=document.querySelector('#npList > div'); box3.querySelector('[data-np-del]').onclick(); await new Promise(r=>setTimeout(r,500)); NP.list.push({id:'npT2', name:'Product A 13.2-inch', pred:'', adj:{}}); auSave(); await renderAuNewprod(); await new Promise(r=>setTimeout(r,2500)); const readd=NP.list[0].adj[ctry]&&NP.list[0].adj[ctry].target; const cell=[...document.querySelectorAll('#npList input[data-npc]')].find(i=>i.dataset.npc===ctry&&i.dataset.npk==='target'); return JSON.stringify({note, hasInfo:/产品主档/.test(info)&&/PA-13/.test(info), ctry, rtTarget, afterSwitch, back, readd, cellVal:cell?cell.value:null, errs:window.__errs.length}); })()", 60000);
  ok('K3 新品：自动对上路线图卡「Product A」（传播名前缀）且带出主档；墨西哥目标缺省回退路线图 1500；填 777 → 换产品再换回仍是 777；删卡重加仍是 777 且表格里显示', /已对上路线图卡「Product A」/.test(k3.note || '') && k3.hasInfo && (k3.ctry !== '墨西哥' || k3.rtTarget === 1500) && k3.afterSwitch === '{}' && k3.back === 777 && k3.readd === 777 && String(k3.cellVal) === '777' && k3.errs === 0, JSON.stringify(k3).slice(0, 600));
  console.log('   ' + String(k3.note || '').slice(0, 80) + ' · 国家 ' + k3.ctry + ' 路线图目标 ' + k3.rtTarget);

  // K4 AI（真调 DeepSeek）
  if (!KEY) { console.log('SKIP K4 没有 eval/deepseek.key'); }
  else {
    await ev("(function(){ const c=Object.assign({}, (window.AIPanel.loadCfg&&window.AIPanel.loadCfg())||{}, {provider:'deepseek', dsModel:'deepseek-chat', dsKey:" + JSON.stringify(KEY) + "}); window.AIPanel.saveCfg(c); return 1; })()");
    const k4a = await J("(function(){ const h=document.querySelector('#auSecCountry .wk-nared'); if(!h||!h._opts) return JSON.stringify({err:'no-editor'}); const o=h._opts; const facts=o.getFacts?o.getFacts():[]; const cx=o.getContext?o.getContext():null; const labels=facts.map(f=>f.label); return JSON.stringify({n:facts.length, hasSoYoy:labels.indexOf('累计SO同比')>=0, hasSiYoy:labels.some(l=>/累计SI同比/.test(l)), hasWow:labels.some(l=>/WoW环比/.test(l)), hasTrend:labels.some(l=>/近\\d+周SO/.test(l)), scope:o.scopeLabel, week:cx&&cx.weekRange, country:h.dataset.cbNar||h.parentElement.dataset.cbNar}); })()", 20000);
    ok('K4a 国家段事实 ' + (k4a.n || 0) + ' 条：含 累计SO同比 / 累计SI同比 / WoW环比（写明两周）/ 近N周序列', k4a.n >= 10 && k4a.hasSoYoy && k4a.hasSiYoy && k4a.hasWow && k4a.hasTrend, JSON.stringify(k4a));
    const k4 = await J("(async function(){ const h=document.querySelector('#auSecCountry .wk-nared'); const ta=h.querySelector('.wk-ctx-ta'); ta.value='本周该国 9/16 独立日放假，整体消费热度下降，消费者假期度假；渠道备货偏保守。'; ta.dispatchEvent(new Event('input',{bubbles:true})); await new Promise(r=>setTimeout(r,600)); const btn=h.querySelector('button.wk-ai'); btn.click(); for(let i=0;i<180;i++){ await new Promise(r=>setTimeout(r,1000)); const st=h.querySelector('.wk-status'); if(st && /已生成|生成失败|已插入/.test(st.textContent)) break; } const st=(h.querySelector('.wk-status')||{}).textContent||''; const runs=[...h.querySelectorAll('.wk-editor .wk-ai')]; const text=runs.map(r=>r.textContent).join('\\n'); btn.click(); for(let i=0;i<180;i++){ await new Promise(r=>setTimeout(r,1000)); const st2=h.querySelector('.wk-status'); if(st2 && /已生成|生成失败|已插入/.test(st2.textContent) && st2.textContent!==st) break; } const runs2=[...h.querySelectorAll('.wk-editor .wk-ai')]; const D=auLoad(); const saved=JSON.stringify(D.nar.country||{}); return JSON.stringify({status:st.slice(0,160), text:text.slice(0,600), runs:runs.length, runs2:runs2.length, savedAi:/\"ai\":true/.test(saved), errs:window.__errs.length}); })()", 400000);
    console.log('   状态: ' + String(k4.status || ''));
    console.log('   生成: ' + String(k4.text || '').replace(/\n/g, ' ').slice(0, 400));
    ok('K4 AI 生成：段落含 累计SO/同比/WoW/主要原因；数字全部出自清单（状态 ✓）；再点一次整段替换（.wk-ai 仍只 1 段）；AI 段落随存档保存', /✓ 已生成/.test(k4.status || '') && /累计/.test(k4.text || '') && /同比/.test(k4.text || '') && /WoW|环比/.test(k4.text || '') && /主要原因/.test(k4.text || '') && k4.runs === 1 && k4.runs2 === 1 && k4.savedAi && k4.errs === 0, JSON.stringify(k4).slice(0, 700));
    await shot('ui-weekly-v4-ai.png');
  }
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
