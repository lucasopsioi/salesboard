/* 国家看板「备注列」端到端（2026-09-15 用户：每两周 SMR 的国家反馈记在表后面；本地存档、时间戳、随筛选、可隐藏、随表导出、AI 可读）
 *  N1 有开关：默认隐藏 → 表里没有备注格；打开 → 每行（含合计）一个输入框，缩放随表（在 .cb-table-wrap 内）
 *  N2 输入即存：写一句 → localStorage sb.cb.notes 里有；右下角出现「编辑 MM-DD HH:mm」；重绘后内容还在
 *  N3 文字没变不改时间戳；改了才更新
 *  N4 随筛选：筛出某个产品 → 只剩该产品（和合计）的备注格，别的行的备注不显示；换拆分维度看不到系列的备注
 *  N5 隐藏 → 输入框消失，内容仍在
 *  N6 导出：Excel 表头带「备注」「备注时间」且内容对；图片导出不抛错
 *  N7 AI 工具 countryNotes 读得到，带国家/对象/时间
 *  N8 拖拽行时从输入框起手不触发拖拽（preventDefault）
 * 用法：bash scripts/ui-smoke/run-e2e.sh cdp-cbnotes.js */
'use strict';
const fs = require('fs'); const path = require('path'); const os = require('os');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (n, c, extra) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && extra ? '  << ' + extra : '')); if (!c) fails++; };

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
  await ev("(function(){ window.alert=function(){}; const l=document.getElementById('loading'); if(l) l.classList.add('hidden'); const b=[...document.querySelectorAll('button,a')].find(x=>/载入示例/.test(x.textContent||'')); if(b) b.click(); return 1; })()");
  for (let i = 0; i < 40; i++) { const busy = await ev("(function(){ const l=document.getElementById('loading'); return !!(l && !l.classList.contains('hidden')); })()"); if (busy.v !== true) break; await sleep(1000); }
  await sleep(1500);
  await send('Emulation.setDeviceMetricsOverride', { width: 1700, height: 1000, deviceScaleFactor: 1, mobile: false });
  // 干净起点：清掉测试键、备注列先隐藏
  await ev("(function(){ localStorage.removeItem('sb.cb.notes'); localStorage.setItem('sb.cb.notes.show','0'); cb.filters={}; cb.dim='series'; return 1; })()");
  await ev("switchView('country'); 1");
  for (let i = 0; i < 40; i++) { const r = await ev("!!(typeof cb!=='undefined' && cb.last && cb.last.length && document.querySelectorAll('#cbList .cb-card').length)"); if (r.v === true) break; await sleep(1000); }
  await ev("(async function(){ await drawCountryBoard(); return 1; })()", 120000);
  await sleep(600);

  /* ---------- N1 开关 ---------- */
  const s1 = await J("JSON.stringify({btn:!!document.getElementById('cbNotesToggle'), tas:document.querySelectorAll('#cbList textarea.cb-note').length, label:(document.getElementById('cbNotesToggle')||{}).textContent})");
  ok('N1 有备注开关，默认隐藏（表里无备注格）', s1.btn && s1.tas === 0 && /隐藏/.test(s1.label), JSON.stringify(s1));
  await ev("document.getElementById('cbNotesToggle').click(); 1"); await sleep(400);
  const s1b = await J("(function(){ const card=document.querySelector('#cbList .cb-card'); const trs=[...card.querySelectorAll('tbody tr, tr')].filter(tr=>tr.querySelector('td')); const tas=card.querySelectorAll('textarea.cb-note').length; const inWrap=!!card.querySelector('.cb-table-wrap textarea.cb-note'); const th=[...card.querySelectorAll('th')].pop().textContent; return JSON.stringify({rows:trs.length,tas,inWrap,th,all:document.querySelectorAll('#cbList textarea.cb-note').length}); })()");
  ok('N1b 打开后每行（含合计）一个输入框，且在缩放容器内，表头最后一列「备注」', s1b.tas === s1b.rows && s1b.tas > 1 && s1b.inWrap && s1b.th === '备注', JSON.stringify(s1b));
  ok('N1c 每张国家表都有备注列', s1b.all > s1b.tas, JSON.stringify(s1b));
  const shot = async (n) => { try { await send('Page.bringToFront'); const r = await send('Page.captureScreenshot', { format: 'png' }); if (r.result && r.result.data) fs.writeFileSync(path.join(__dirname, n + '.png'), Buffer.from(r.result.data, 'base64')); } catch (e) {} };

  /* ---------- N2 输入即存 + 时间戳 ---------- */
  const TXT = 'W36 促销拉动，渠道说库存偏紧';
  const s2 = await J("(function(){ const card=document.querySelector('#cbList .cb-card'); const v=card.dataset.v; const ta=card.querySelector('tr[data-rowkey] textarea.cb-note'); const rk=decodeURIComponent(ta.dataset.nk); ta.value='" + TXT + "'; ta.dispatchEvent(new Event('input',{bubbles:true})); ta.dispatchEvent(new Event('blur')); const all=JSON.parse(localStorage.getItem('sb.cb.notes')||'{}'); const k=cb.scope+'|'+v+'|'+cb.dim+'|'+rk; const ts=ta.parentNode.querySelector('.cb-note-ts').textContent; return JSON.stringify({v,rk,saved:all[k]?all[k].text:null,ts,tsIso:all[k]?all[k].ts:null}); })()");
  ok('N2 写完失焦即存到 localStorage，右下角出现「编辑 MM-DD HH:mm」', s2.saved === TXT && /^编辑 \d\d-\d\d \d\d:\d\d$/.test(s2.ts), JSON.stringify(s2));
  await ev("renderCbCards(); 1"); await sleep(300);
  await ev("(function(){ const c=document.querySelector('#cbList .cb-card'); c.scrollIntoView(); document.querySelector('#cbList .cb-table-wrap').scrollLeft=99999; return 1; })()"); await sleep(300); await shot('ui-cbnotes');
  const s2b = await J("(function(){ const card=document.querySelector('#cbList .cb-card'); const ta=card.querySelector('tr[data-rowkey] textarea.cb-note'); return JSON.stringify({val:ta.value, ts:ta.parentNode.querySelector('.cb-note-ts').textContent}); })()");
  ok('N2b 重绘后内容与时间戳都在', s2b.val === TXT && /^编辑/.test(s2b.ts), JSON.stringify(s2b));

  /* ---------- N3 时间戳只在文字变了才更新 ---------- */
  const s3 = await J("(function(){ const card=document.querySelector('#cbList .cb-card'); const v=card.dataset.v; const ta=card.querySelector('tr[data-rowkey] textarea.cb-note'); const rk=decodeURIComponent(ta.dataset.nk); const k=cb.scope+'|'+v+'|'+cb.dim+'|'+rk; const before=JSON.parse(localStorage.getItem('sb.cb.notes'))[k].ts; ta.dispatchEvent(new Event('blur')); const same=JSON.parse(localStorage.getItem('sb.cb.notes'))[k].ts; ta.value=ta.value+'；W37 补货'; ta.dispatchEvent(new Event('blur')); const after=JSON.parse(localStorage.getItem('sb.cb.notes'))[k]; return JSON.stringify({before,same,afterTs:after.ts,afterText:after.text}); })()");
  ok('N3 没改文字不动时间戳；改了才更新', s3.before === s3.same && s3.afterTs >= s3.before && /W37 补货$/.test(s3.afterText), JSON.stringify(s3));

  /* ---------- N4 随筛选 ---------- */
  const s4 = await J("(async function(){ const card=document.querySelector('#cbList .cb-card'); const v=card.dataset.v; const rows=[...card.querySelectorAll('tr[data-rowkey]')].map(tr=>decodeURIComponent(tr.dataset.rowkey)); const keep=rows[0], drop=rows[1]; const k2=cb.scope+'|'+v+'|'+cb.dim+'|'+drop; const all=JSON.parse(localStorage.getItem('sb.cb.notes')||'{}'); all[k2]={text:'这条应该被筛掉',ts:new Date().toISOString()}; localStorage.setItem('sb.cb.notes',JSON.stringify(all)); cb.filters={[cb.dim]:[keep]}; await drawCountryBoard(); const c2=document.querySelector('#cbList .cb-card[data-v=\"'+v+'\"]')||document.querySelector('#cbList .cb-card'); const shown=[...c2.querySelectorAll('tr[data-rowkey]')].map(tr=>decodeURIComponent(tr.dataset.rowkey)); const texts=[...c2.querySelectorAll('textarea.cb-note')].map(t=>t.value); return JSON.stringify({keep,drop,shown,texts}); })()", 120000);
  ok('N4 筛出一个对象 → 只剩它（和合计）的备注格，被筛掉的备注不显示', s4.shown.length === 1 && s4.shown[0] === s4.keep && s4.texts.length === 2 && s4.texts[0].indexOf(TXT) === 0 && s4.texts.every(t => t !== '这条应该被筛掉'), JSON.stringify(s4));
  const s4b = await J("(async function(){ cb.filters={}; const d0=cb.dim; cb.dim=(state.dims.includes('product')?'product':'model'); await drawCountryBoard(); const c=document.querySelector('#cbList .cb-card'); const hasOld=[...c.querySelectorAll('textarea.cb-note')].some(t=>t.value.indexOf('" + TXT + "')>=0); cb.dim=d0; await drawCountryBoard(); return JSON.stringify({dimNow:d0,hasOld}); })()", 120000);
  ok('N4b 换拆分维度看不到系列的备注（各维度各存各的）', s4b.hasOld === false, JSON.stringify(s4b));

  /* ---------- N6 导出 ---------- */
  const OUT = path.join(os.tmpdir(), 'sb-ui-test-out');
  try { fs.readdirSync(OUT).filter(f => /^国家看板_/.test(f)).forEach(f => fs.unlinkSync(path.join(OUT, f))); } catch (e) {}
  const s6 = await J("(async function(){ const card=document.querySelector('#cbList .cb-card'); const v=card.dataset.v; const rec=cb.last.find(x=>String(x.v)===String(v)); await exportCbCardXlsx(rec.v,rec.r); let pngOk=true; try{ await exportCbCardPng(rec.v,rec.r); }catch(e){ pngOk=false; } return JSON.stringify({v,pngOk}); })()", 60000);
  await sleep(800);
  let xl = null; try { const f = fs.readdirSync(OUT).find(x => /^国家看板_.*\.xlsx$/.test(x)); if (f) { const XLSX = require(path.join(__dirname, '..', '..', 'node_modules', 'xlsx')); const wb = XLSX.readFile(path.join(OUT, f)); const sh = wb.Sheets[wb.SheetNames[0]]; const aoa = XLSX.utils.sheet_to_json(sh, { header: 1 }); xl = { head: aoa[0], row1: aoa[1] }; } } catch (e) { xl = { err: String(e) }; }
  ok('N6 Excel 表头末尾带「备注」「备注时间」，首行备注内容与时间在', !!xl && xl.head && xl.head.slice(-2).join('|') === '备注|备注时间' && String(xl.row1[xl.head.length - 2]).indexOf(TXT) === 0 && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(String(xl.row1[xl.head.length - 1])), JSON.stringify(xl));
  ok('N6b 图片导出不抛错', s6.pngOk === true, JSON.stringify(s6));
  const png = (() => { try { return fs.readdirSync(OUT).find(x => /^国家看板_.*\.png$/.test(x)); } catch (e) { return null; } })();
  ok('N6c 图片文件已落盘', !!png, String(png));

  /* ---------- N7 AI 工具 ---------- */
  const s7 = await J("(async function(){ const R=AIData.buildToolRegistry(); const r=await R.countryNotes({}); const c=document.querySelector('#cbList .cb-card'); const r2=await R.countryNotes({country:c.dataset.v}); const r3=await R.countryNotes({product:'zzz-不存在'}); return JSON.stringify({n:r.条数, first:r.备注[0], texts:r.备注.map(x=>x.备注), n2:r2.条数, all2:r2.备注.every(x=>x.国家===c.dataset.v), n3:r3.条数}); })()");
  ok('N7 countryNotes 工具读得到备注：国家/拆分维度/对象/备注/备注时间，可按国家/产品筛', s7.n >= 2 && s7.first && s7.first.国家 && s7.first.对象 && s7.first.拆分维度 && s7.texts.some(t => /W36/.test(t)) && /^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(s7.first.备注时间) && s7.n2 >= 1 && s7.all2 && s7.n3 === 0, JSON.stringify(s7));

  /* ---------- N8 输入框起手不触发拖拽 ---------- */
  const s8 = await J("(function(){ const card=document.querySelector('#cbList .cb-card'); const tr=card.querySelector('tr[data-rowkey]'); const ta=tr.querySelector('textarea.cb-note'); const e=new Event('dragstart',{bubbles:true,cancelable:true}); ta.dispatchEvent(e); return JSON.stringify({prevented:e.defaultPrevented}); })()");
  ok('N8 从输入框起手的 dragstart 被 preventDefault', s8.prevented === true, JSON.stringify(s8));

  /* ---------- N5 隐藏 ---------- */
  await ev("document.getElementById('cbNotesToggle').click(); 1"); await sleep(400);
  const s5 = await J("JSON.stringify({tas:document.querySelectorAll('#cbList textarea.cb-note').length, kept:Object.keys(JSON.parse(localStorage.getItem('sb.cb.notes')||'{}')).length, label:document.getElementById('cbNotesToggle').textContent})");
  ok('N5 隐藏 → 输入框消失，内容仍保存', s5.tas === 0 && s5.kept >= 2 && /隐藏/.test(s5.label), JSON.stringify(s5));

  // 收尾：清掉测试备注
  await ev("(function(){ localStorage.removeItem('sb.cb.notes'); localStorage.setItem('sb.cb.notes.show','0'); if(api&&api.cbNotesSave) api.cbNotesSave({}); return 1; })()");
  console.log(fails ? ('FAILED ' + fails) : 'ALL PASS');
  ws.close(); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL 未捕获: ' + (e && e.stack || e)); process.exit(1); });
