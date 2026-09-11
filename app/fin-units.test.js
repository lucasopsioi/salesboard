// 财务单位归一：实际/预测/预算三表单位不同(如 实际=USD、预算=MUSD)时,达成率不能被单位放大。
// p.finUnits={actual,forecast,budget} 把每个来源金额换算成统一单位(USD)再算;数量指标(量)不缩放。
// 行格式: [type,brand,region,rep,country,lv1,lv2,lv3,lv4,metric,order,ym,val,version]
//   type 'A'=实际(src0) / 'F'=预测(src1) / 'B'=预算(src2)
const fs=require('fs'),os=require('os'),path=require('path');
const E=require('../engine.js');
let f=0; const ok=(n,c,x)=>{console.log((c?'PASS ':'FAIL ')+n+(c?'':'  <<< '+JSON.stringify(x))); if(!c)f++;};
const near=(a,b,e)=>a!=null&&b!=null&&Math.abs(a-b)<=(e||1e-6);
const REV='净销售收入', QTY='Sell in量', VER='国家组工作底稿', BR='Acme';
const A=(metric,ym,val)=>['A',BR,'拉美','巴西国家组','','平板','','','',metric,metric===REV?10:30,ym,val];
const B=(metric,ym,val)=>['B',BR,'拉美','巴西国家组','','平板','','','',metric,metric===REV?10:30,ym,val,VER];

// 实际收入 = 20,000,000 USD (1~3月) ; 预算收入 = 25 MUSD(全年,记在1月) ; 真实达成率 = 20MUSD/25MUSD = 0.8
// 实际量 = 1000 台 ; 预算量 = 1200 台 (数量无货币单位,不缩放) ; 量达成 = 1000/1200
const rows=[
  A(REV,202601,8000000),A(REV,202602,7000000),A(REV,202603,5000000),
  A(QTY,202601,400),A(QTY,202602,350),A(QTY,202603,250),
  B(REV,202601,25),
  B(QTY,202601,1200),
];
const eng=new E.Engine(fs.mkdtempSync(path.join(os.tmpdir(),'finu-')));
eng._buildFin(rows);
ok('hasFin', eng.hasFin);

// 不传 finUnits(默认不缩放) -> 实际 20,000,000 USD 对预算 25 MUSD，未归一时比值 800000(=8000万%)。
// 2026-09-07 起分母守卫会判掉这种塌缩比值，返回 null(界面显「—」)——单位没对齐时**明确报不出来**，
// 而不是照直显示一个 8000 万% 的假达成率。守卫存在与否，都证明「不传 finUnits 就是错的」。
const bad=eng.financeBudgetBoard({});
const badTot=(bad.revByFamily||[]).find(x=>x.key==='total');
ok('默认(无单位)时达成率被守卫判掉为 null(不再显示 8000万%)', badTot && badTot.attain===null, {attain:badTot&&badTot.attain});

// 传 finUnits 实际=USD / 预算=MUSD -> 归一后达成率 = 0.8
const U={finUnits:{actual:'USD',forecast:'MUSD',budget:'MUSD'}};
const good=eng.financeBudgetBoard(U);
const goodTot=(good.revByFamily||[]).find(x=>x.key==='total');
ok('归一后 BudgetBoard 收入达成 ≈ 0.8', goodTot && near(goodTot.attain,0.8), {attain:goodTot&&goodTot.attain});

// financeBudget: 收入(金额)被归一=0.8 ; 数量(量)不缩放=1000/1200
const budget=eng.financeBudget(U);
const rcell=budget.rep.total.cells[REV], qcell=budget.rep.total.cells[QTY];
ok('financeBudget 收入达成归一 ≈ 0.8', rcell && near(rcell.attain,0.8), {a:rcell&&rcell.attain});
ok('financeBudget 数量不缩放 (1000/1200)', qcell && near(qcell.attain,1000/1200), {a:qcell&&qcell.attain, exp:1000/1200});

// financeAchieve: 全年预算口径下 rev26 归一(USD), 与不归一相差 1e6 抵消; 用达成率 attain=ra26/rfc 需同单位
//   这里没有预测(F)数据, attainFc/attain 主要看 rev26 数值量级是否被正确归一(=20,000,000 USD)
const ach=eng.financeAchieve(U);
ok('financeAchieve rev26 归一到USD(=20,000,000)', ach && near(ach.regionRow.rev26,20000000,1), {rev26:ach&&ach.regionRow.rev26});

console.log(f?('\n'+f+' FAILED'):'\nALL PASS'); process.exit(f?1:0);
