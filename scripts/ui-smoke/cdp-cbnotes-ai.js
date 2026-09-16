/* 国家看板备注 → AI 真读真用（2026-09-15 用户：「你自己测试一下，AI 能不能读到备注，读到后能不能结合数据分析和总结」）
 *  在真实应用里：写三条备注 → 用应用自己的 Agent 编排（DeepSeek）问四个问题 → 检查答案：
 *   A1 结合备注分析某国：引用了备注原话关键词 + 备注时间 + 该国真实数据（累计SO/DOS）
 *   A2 「渠道说 X 库存偏紧，数据支持吗」：引用 X 的 DOS 数字并给出判断（DOS 绿灯 → 应说数据不支持/偏紧不成立）
 *   A3 「国家承诺 Q4 目标 6 万，按节奏能达成吗」：引用目标 6 万 + 代码前瞻 13 周中性预测，方向一致
 *   A4 汇总所有国家备注并找出与数据不一致的：两国备注都点到，指出「报量延迟」那条与数据的关系
 *  key 走 CDP 注入到应用配置，测完删除；不打印。
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-cbnotes-ai.js */
'use strict';
const fs = require('fs'); const path = require('path');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && extra ? '  << ' + extra : '')); if (!c) fails++; };
const KEY = fs.readFileSync('D:/workspace/Salesboard/eval/deepseek.key', 'utf8').trim();
const OUT = path.join(__dirname, 'cbnotes-ai-answers.txt');
try { fs.unlinkSync(OUT); } catch (e) {}
const dump = (t, a) => fs.appendFileSync(OUT, '\n\n==================== ' + t + ' ====================\n' + a);

(async () => {
  let target = null;
  for (let i = 0; i < 30 && !target; i++) { try { const l = await (await fetch('http://127.0.0.1:9224/json')).json(); target = l.find(t => t.type === 'page' && /index\.html/.test(t.url || '')); } catch (e) {} if (!target) await sleep(1000); }
  if (!target) { console.log('FAIL 连不上 CDP'); process.exit(1); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let mid = 0; const pend = new Map();
  ws.onmessage = (ev) => { try { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } if (m.method === 'Page.javascriptDialogOpening') ws.send(JSON.stringify({ id: ++mid, method: 'Page.handleJavaScriptDialog', params: { accept: true } })); } catch (e) {} };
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
  await ev("(function(){ localStorage.removeItem('sb.cb.notes'); localStorage.setItem('sb.cb.notes.show','1'); cb.filters={}; cb.dim='series'; return 1; })()");
  await ev("switchView('country'); 1");
  for (let i = 0; i < 40; i++) { const r = await ev("!!(typeof cb!=='undefined' && cb.last && cb.last.length && document.querySelectorAll('#cbList .cb-card').length)"); if (r.v === true) break; await sleep(1000); }
  await ev("(async function(){ await drawCountryBoard(); return 1; })()", 120000);

  /* 写备注：第一个国家的第 1 个系列 + 国家整体；第二个国家一条「报量延迟」 */
  const W = await J("(function(){ const cards=[...document.querySelectorAll('#cbList .cb-card')]; const v1=cards[0].dataset.v, v2=cards[1].dataset.v; const rk1=decodeURIComponent(cards[0].querySelector('tr[data-rowkey]').dataset.rowkey); const rec=cb.last.find(x=>String(x.v)===String(v1)); const row=rec.r.rows.find(o=>o.key===rk1);"
    + " cbNoteSet(v1,rk1,'W36 促销拉动，渠道说库存偏紧，要求 W38 补货 300 台'); cbNoteSet(v1,'__total__','国家承诺 Q4 目标 6 万台，主推 '+rk1); cbNoteSet(v2,'__total__','报量延迟两周，末端两周的 0 不是断货，是没报量');"
    + " return JSON.stringify({v1,v2,rk1,cum:rec.r.total.cumCur,dos:rec.r.total.dos,rowDos:row.dos,rowInv:row.inv,rowCum:row.cumCur}); })()");
  ok('准备：三条备注已写入', W.v1 && W.v2 && W.rk1 && (await J("JSON.stringify(Object.keys(JSON.parse(localStorage.getItem('sb.cb.notes')||'{}')).length)")) === 3, JSON.stringify(W));
  console.log('   国家1=' + W.v1 + ' 系列=' + W.rk1 + ' 累计SO=' + W.cum + ' DOS=' + W.dos + '；系列 DOS=' + W.rowDos + ' 库存=' + W.rowInv);
  // 代码前瞻真值：国家1 未来 13 周中性
  const OL = await J("(async function(){ const R=AIData.buildToolRegistry(); const o=await R.outlook({dim:'country',weeks:13}); const it=o.items.find(i=>i.name==='" + W.v1 + "'); return JSON.stringify({mid:it&&it['未来13周预测'].中性, year:it&&it.全年预测_中性}); })()", 60000);
  console.log('   代码前瞻：' + W.v1 + ' 未来13周中性=' + OL.mid + ' 全年=' + OL.year);

  const ASK = async (q) => { const r = await J("(async function(){ const deps=window.AIPanel.makeOrchDeps(window.AIPanel.loadCfg(),()=>{}); const ev=[]; deps.onProgress=e=>{ if(e&&/^(prenotes|prescope|preoutlook|tool|verify)$/.test(e.type)) ev.push(e.type+(e.type==='tool'?':'+e.tool:'')+(e.n!=null?':'+e.n:'')); };"
    + " try{ const out=await window.AIOrch.orchestrate(" + JSON.stringify(q) + ",'country',deps,{mode:'fast'}); return JSON.stringify({a:String(out.answer||''), ev, blocked:(out.provenanceBlocked||[]).slice(0,8)}); }catch(e){ return JSON.stringify({a:'',err:String(e)}); } })()", 300000); dump(q, (r.a || '') + '\n[events] ' + JSON.stringify(r.ev) + '\n[blocked] ' + JSON.stringify(r.blocked)); return r; };
  const num = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const hasNum = (a, n) => n != null && (a.indexOf(num(n)) >= 0 || a.indexOf(String(Math.round(n))) >= 0);
  const today = new Date(); const p = x => String(x).padStart(2, '0'); const dStr = today.getFullYear() + '-' + p(today.getMonth() + 1) + '-' + p(today.getDate());

  /* A1 */
  const a1 = await ASK('结合我的备注，分析一下 ' + W.v1 + ' 现在的问题和下一步动作');
  const facts1 = [/促销拉动/, /库存偏紧/, /300/, /W38/, /6\s*万/].filter(re => re.test(a1.a)).length;
  ok('A1 读到备注：答案引用了备注里的事实（促销/库存偏紧/300 台/W38/6 万，至少 3 项）', facts1 >= 3, '命中 ' + facts1 + ' 项：' + (a1.a || a1.err || '').slice(0, 200));
  ok('A1b 引用了备注时间（今天日期）并标明是用户备注', a1.a.indexOf(dStr) >= 0 && /备注/.test(a1.a), a1.a.slice(0, 200));
  ok('A1c 结合了数据：出现该国累计SO 或 DOS 真实数字', hasNum(a1.a, W.cum) || hasNum(a1.a, W.rowCum) || (W.dos != null && new RegExp('DOS[^0-9]{0,12}' + W.dos + '\\b').test(a1.a)), '累计=' + W.cum + ' DOS=' + W.dos);
  ok('A1d 事件里有 prenotes（代码把备注塞给了专家）', (a1.ev || []).some(e => /^prenotes/.test(e)), JSON.stringify(a1.ev));

  /* A2 */
  const a2 = await ASK('渠道说 ' + W.rk1 + ' 在 ' + W.v1 + ' 库存偏紧，数据上支持这个说法吗？');
  const dosOk = W.rowDos != null && new RegExp('(' + W.rowDos + ')\\s*天').test(a2.a);
  const judge = W.rowDos != null && W.rowDos < 90 ? /(不支持|不成立|不算|并不|偏紧.{0,12}(不|未)|健康|绿灯|充足|够)/.test(a2.a) : /(支持|成立|偏紧|偏高)/.test(a2.a);
  ok('A2 拿系列的 DOS 数字核对渠道说法，并给出判断', dosOk && judge, 'DOS=' + W.rowDos + ' → ' + a2.a.slice(0, 220));

  /* A3 */
  const a3 = await ASK('国家承诺 Q4 目标 6 万台，按现在的节奏 ' + W.v1 + ' 能达成吗？差多少？');
  const tgtOk = /6\s*万|60,?000/.test(a3.a);
  const midOk = OL.mid != null && hasNum(a3.a, OL.mid);
  const dir = OL.mid != null && (OL.mid < 60000 ? /(达不成|难以|无法|缺口|差|不足|完不成|达不到)/.test(a3.a) : /(能达成|可以达成|超额|够)/.test(a3.a));
  ok('A3 目标（备注）× 代码前瞻：引用目标 6 万 + 未来 13 周中性预测，判断方向与数字一致', tgtOk && midOk && dir, 'mid=' + OL.mid + ' → ' + a3.a.slice(0, 220));
  ok('A3b 只算点名的那个国家，不把别的国家加进来', !/(三国合计|3 个实体|三个国家合计|三国全部|巴西 \+ 墨西哥|全部 3 个)/.test(a3.a), a3.a.slice(0, 220));

  /* A4 */
  const a4 = await ASK('把所有国家的 SMR 备注汇总一下，哪些反馈和数据对不上？');
  ok('A4 汇总覆盖两个国家的备注', a4.a.indexOf(W.v1) >= 0 && a4.a.indexOf(W.v2) >= 0 && /报量延迟/.test(a4.a) && /促销拉动|库存偏紧|6 万|6万/.test(a4.a), a4.a.slice(0, 220));
  ok('A4b 对「库存偏紧」这条给出了与 DOS 的核对（说明支持或不支持）', new RegExp(String(W.rowDos)).test(a4.a) || /(不支持|对不上|一致|支持|矛盾|不矛盾)/.test(a4.a), a4.a.slice(0, 220));

  // 收尾：删 key、删备注
  await ev("(function(){ const c=window.AIPanel.loadCfg()||{}; delete c.dsKey; window.AIPanel.saveCfg(c); localStorage.removeItem('sb.cb.notes'); localStorage.setItem('sb.cb.notes.show','0'); if(api&&api.cbNotesSave) api.cbNotesSave({}); return 1; })()");
  console.log('答案全文：' + OUT);
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
