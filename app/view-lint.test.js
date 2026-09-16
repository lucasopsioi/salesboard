// app/view-lint.test.js — 视图边界静态检查（2026-09-15 里程碑 7）
//   ① views/*.js 每个看板文件都通过 ViewRegistry.register 声明生命周期（audio-ind/audio-newprod 是 audio 的子模块，豁免）
//   ② 禁止跨视图读全局：A 视图文件用了 B 视图文件顶层声明的名字 → 必须在 view-lint-allow.json 基线里；
//      基线只许减不许增：新出现的跨视图引用直接 FAIL；基线里已经不再存在的条目打印出来提醒清理
//   ③ app.js 不再直接摸看板全局（cb/rep/ind/dz/fin/chart 之外的看板内部函数）
'use strict';
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, 'views');
const allowPath = path.join(__dirname, 'view-lint-allow.json');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 600) : '')); if (!c) f++; };

const files = fs.readdirSync(dir).filter(n => n.endsWith('.js') && !n.endsWith('.test.js')).sort();
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/g, '$1 ').replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g, '""');
const decl = Object.create(null); const src = {};
files.forEach(n => {
  src[n] = strip(fs.readFileSync(path.join(dir, n), 'utf8'));
  const re = /^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm; let m;
  while ((m = re.exec(src[n]))) { const id = m[1] || m[2]; if (!(id in decl)) decl[id] = n; }
});
const pairs = {};
files.forEach(n => {
  const ids = new Set(src[n].match(/\b[A-Za-z_$][\w$]*\b/g) || []);
  ids.forEach(id => { const owner = decl[id]; if (owner && owner !== n) { const k = n + ' -> ' + owner; (pairs[k] = pairs[k] || []).push(id); } });
});
Object.keys(pairs).forEach(k => pairs[k].sort());

// ① 注册
const SUBMODULES = new Set(['audio-ind.js', 'audio-newprod.js']);
const unregistered = files.filter(n => !SUBMODULES.has(n) && !/ViewRegistry\.register\(/.test(src[n]));
ok('① 每个看板文件都注册了生命周期（' + (files.length - SUBMODULES.size) + ' 个）', unregistered.length === 0, unregistered);

// ② 跨视图引用：与基线比（基线文件里 'app.js' 键是 ③ 的基线，不参与这里）
let allow = {};
try { allow = JSON.parse(fs.readFileSync(allowPath, 'utf8')); } catch (e) { allow = {}; }
const added = [], stale = [];
Object.keys(pairs).forEach(k => { const a = new Set(allow[k] || []); pairs[k].forEach(id => { if (!a.has(id)) added.push(k + ' : ' + id); }); });
Object.keys(allow).filter(k => k !== 'app.js').forEach(k => { const cur = new Set(pairs[k] || []); (allow[k] || []).forEach(id => { if (!cur.has(id)) stale.push(k + ' : ' + id); }); });
const total = Object.keys(pairs).reduce((s, k) => s + pairs[k].length, 0);
ok('② 跨视图读全局没有新增（当前 ' + Object.keys(pairs).length + ' 对 / ' + total + ' 个名字，基线只许减不许增）', added.length === 0, added.slice(0, 20));
if (stale.length) console.log('  提示：基线里 ' + stale.length + ' 条已不再存在，可从 view-lint-allow.json 清理：' + stale.slice(0, 8).join('; '));
if (process.argv.includes('--write-baseline')) { fs.writeFileSync(allowPath, JSON.stringify(pairs, null, 1) + '\n', 'utf8'); console.log('  基线已重写 → ' + allowPath); }

// ③ app.js 不摸看板内部
const appSrc = strip(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'));
const appIds = new Set(appSrc.match(/\b[A-Za-z_$][\w$]*\b/g) || []);
const APP_ALLOWED = new Set(['applyMeta', 'draw', 'initFilters', 'renderFilters', 'pptMaybeRefresh', 'refreshAll', 'invRebuildCtx', 'invAutoLoadSources', 'renderPricing', 'renderPricingLib', 'renderRoadmap', 'renderAgentChat', 'renderInventory', 'renderTextout', 'renderAudio', 'renderFob', 'renderForecast', 'renderPptOutput', 'renderQualityCard', 'renderDiagCard', 'renderUserDataCard', 'currentView', 'RM_API', 'SbDemoSeed', 'renderDataBar']);
const appTouches = Array.from(appIds).filter(id => decl[id] && !APP_ALLOWED.has(id)).map(id => id + '(' + decl[id] + ')').sort();
/* switchView 已清干净；applyMeta/draw 等启动链路还摸着看板内部（状态恢复、首绘），同样按基线 ratchet：只许减不许增 */
const appAllow = new Set(allow['app.js'] || []);
const appAdded = appTouches.filter(t => !appAllow.has(t)), appStale = Array.from(appAllow).filter(t => !appTouches.includes(t));
ok('③ app.js 直接摸看板内部全局没有新增（当前 ' + appTouches.length + ' 个，基线只许减不许增）', appAdded.length === 0, appAdded);
if (appStale.length) console.log('  提示：app.js 基线里 ' + appStale.length + ' 条已不再存在，可清理：' + appStale.slice(0, 8).join('; '));
if (process.argv.includes('--write-baseline')) { const cur = JSON.parse(fs.readFileSync(allowPath, 'utf8')); cur['app.js'] = appTouches; fs.writeFileSync(allowPath, JSON.stringify(cur, null, 1) + '\n', 'utf8'); }
const swSrc = strip((appSrc.match(/function switchView\(v\)\{[\s\S]*?\n\}/) || [''])[0]);
const swTouches = Array.from(new Set(swSrc.match(/\b[A-Za-z_$][\w$]*\b/g) || [])).filter(id => decl[id]);
ok('④ switchView 不摸任何看板内部全局（进页逻辑全在各看板的 register 里）', swTouches.length === 0, swTouches);

console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
