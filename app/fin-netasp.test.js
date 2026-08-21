// fin-netAsp.test.js — 净均价(净销售价 USD/台)口径 + 内置示例数量单位回归。
// 配合既有 fin-units.test.js(合成数据证"数量不缩放"):本测试在内置示例(走真实解析器)上验证:
//   1. 净均价三口径(实际/预算/预测)都在合理量级且彼此接近 —— 防"预测口径差100×、预算口径被灌成百万($89M)"。
//   2. Sell in/out量 的预算/预测达成率是合理比率 —— 防数量跨来源单位错位(旧 bug 达成率=12644281%)。
//   3. financeProductBoard 行带 netAspYoy(净均价同比=netAsp26-netAsp25,绝对 USD 差) —— 供产品看板"净均价同比"列。
// 前提:内置示例数量必须恒为台(实际/预测/预算同口径),与 view 传的 finQtyUnits:{台,台,台} 一致。
'use strict';
const fs=require('fs'), os=require('os'), path=require('path');
const E=require('../engine.js');

let fail=0;
const ok=(n,c,extra)=>{ console.log((c?'PASS ':'FAIL ')+n+(c?'':'  <<< '+(extra||''))); if(!c) fail++; };

const eng=new E.Engine(fs.mkdtempSync(path.join(os.tmpdir(),'finn-')));
eng.loadSample();

// view 实际传参(finance-view.js finOverviewParams)：金额各来源不同单位、数量恒为台
const UNITS={ finUnits:{actual:'USD',forecast:'MUSD',budget:'MUSD'}, finQtyUnits:{actual:'台',forecast:'台',budget:'台'} };
const sane=v=>v!=null&&isFinite(v)&&v>1&&v<1e5;   // USD/台:个位~万;绝不该是 0.0 或千万

// ---- 1. 总看板净均价三口径 ----
const ov=eng.financeOverview(Object.assign({fromM:1,toM:12}, UNITS));
const N=ov.metrics.netAsp;
ok('净均价实际在合理量级(USD/台)', sane(N.actual), 'actual='+N.actual);
ok('净均价 预算口径在合理量级', sane(N.budget), 'budget='+N.budget);
ok('净均价预测口径在合理量级', sane(N.fc), 'fc='+N.fc);
const arr=[N.actual,N.budget,N.fc].filter(v=>v!=null&&isFinite(v));
const spread=Math.max.apply(null,arr)/Math.min.apply(null,arr);
ok('净均价三口径量级一致(max/min<5)', spread<5, 'spread='+spread.toFixed(2)+' ['+arr.map(x=>x.toFixed(1)).join(' / ')+']');

// ---- 2. Sell in/out 量达成率合理 ----
const ratioSane=v=>v==null||(isFinite(v)&&v>0.001&&v<1000);   // 0.1%~100000%;旧 bug=126442
ok('Sell in量预算达成率合理(非单位错位)', ratioSane(ov.metrics.sellIn.budgetAttain), 'budgetAttain='+ov.metrics.sellIn.budgetAttain);
ok('Sell in量 预测达成率合理', ratioSane(ov.metrics.sellIn.fcAttain), 'fcAttain='+ov.metrics.sellIn.fcAttain);
ok('Sell out量预算达成率合理', ratioSane(ov.metrics.sellOut.budgetAttain), 'budgetAttain='+ov.metrics.sellOut.budgetAttain);

// ---- 3. 产品看板净均价 + 净均价同比 ----
const pb=eng.financeProductBoard(Object.assign({fromM:1,toM:12}, UNITS));
const tot=pb.line.total;
ok('产品看板 25/26 净均价合理量级', sane(tot.netAsp25)&&sane(tot.netAsp26), 'netAsp25='+tot.netAsp25+' netAsp26='+tot.netAsp26);
ok('产品看板行含 netAspYoy(供净均价同比列)', ('netAspYoy' in tot), 'keys='+Object.keys(tot).join(','));
if('netAspYoy' in tot){
  const expect=(tot.netAsp25&&tot.netAsp26)?(tot.netAsp26-tot.netAsp25):null;
  const got=tot.netAspYoy;
  const eq=(expect==null&&got==null)||(expect!=null&&got!=null&&Math.abs(got-expect)<1e-6);
  ok('netAspYoy=netAsp26-netAsp25(绝对USD差,非百分比)', eq, 'got='+got+' expect='+expect);
}

console.log(fail?('\n'+fail+' FAILED'):'\nALL PASS');
process.exit(fail?1:0);
