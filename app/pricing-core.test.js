const { computePricing } = require('./pricing-core.js');

let fails = 0;
function approx(name, got, exp, tol) {
  const ok = got != null && Math.abs(got - exp) <= tol;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + '  got=' + (got == null ? 'null' : got.toFixed(4)) + ' exp=' + exp);
  if (!ok) fails++;
}

const globals = { fx: 20, vat: 0.16, hqRebate: 0 };
const costFloor = 500;

// 共用列
const base = { shipping: 20, serviceRate: 0.01, excessiveRate: 0, customsRate: 0.01,
               erBufferRate: 0.02, bundle: 40, promoPrice: 25000, coInvestBrand: 0 };

const telmax = Object.assign(base, { channel:'Telmax', customer:'Telmax', rrp:30000, retailFront:0.25,
  distMargin:0, retailRebate:0.02, jointMkt:0.05, sampleRate:0.05, weight:0 });
const casona = Object.assign({...base}, { channel:'RetailKA', customer:'Casona', rrp:30000, retailFront:0.2,
  distMargin:0.05, retailRebate:0.05, jointMkt:0.02, sampleRate:0.05, weight:0.1, coInvestBrand:0.05 });

const r = computePricing({ globals, costFloor, customers: [telmax, casona] });
const T = r.rows[0], L = r.rows[1];

approx('Telmax 净均价-1', T.netAsp1, 901.9, 0.2);
approx('Telmax FOB-1', T.fob1, 799.4, 0.2);
approx('Telmax GM-1', T.gm1, 0.332, 0.001);
approx('Casona 净均价-1', L.netAsp1, 913.8, 0.2);
approx('Casona FOB-1', L.fob1, 810.1, 0.2);
approx('Casona GM-1', L.gm1, 0.339, 0.001);

// 促销 + 对投
approx('Telmax AON激励', T.aonIncentive, 161.6, 0.2);
approx('Telmax 净均价-2', T.netAsp2, 700.3, 0.3);
approx('Telmax GM-2', T.gm2, 0.140, 0.001);
approx('Telmax GM-3(无对投=GM-2)', T.gm3, 0.140, 0.001);
approx('Casona 对投激励', L.coInvestIncentive, 51.7, 0.2);
approx('Casona GM-3', L.gm3, 0.071, 0.001);

// 13 客户全量加权（验收线）
const C = (o) => Object.assign({ shipping:20, serviceRate:0.01, excessiveRate:0, customsRate:0.01,
  erBufferRate:0.02, bundle:40, coInvestBrand:0 }, o);
const all = [
  C({channel:'Telmax',customer:'Telmax',rrp:30000,retailFront:0.25,distMargin:0,retailRebate:0.02,jointMkt:0.05,sampleRate:0.05,promoPrice:25000,weight:0}),
  C({channel:'Riomart',customer:'Riomart',rrp:30000,retailFront:0.1,distMargin:0,retailRebate:0.1,jointMkt:0.05,sampleRate:0,promoPrice:25000,weight:0.15}),
  C({channel:'RS',customer:'Norte',rrp:30000,retailFront:0.2,distMargin:0,retailRebate:0,jointMkt:0.05,sampleRate:0.05,promoPrice:25000,weight:0.1}),
  C({channel:'RetailKA',customer:'Casona',rrp:30000,retailFront:0.2,distMargin:0.05,retailRebate:0.05,jointMkt:0.02,sampleRate:0.05,promoPrice:25000,weight:0.1,coInvestBrand:0.05}),
  C({channel:'RetailKA',customer:'Corella',rrp:30000,retailFront:0.25,distMargin:0.05,retailRebate:0,jointMkt:0.02,sampleRate:0.05,promoPrice:25000,weight:0.05}),
  C({channel:'RetailKA',customer:'Searl',rrp:30000,retailFront:0.2,distMargin:0.05,retailRebate:0.02,jointMkt:0.02,sampleRate:0.05,promoPrice:25000,weight:0.02}),
  C({channel:'RetailKA',customer:'Sotano',rrp:30000,retailFront:0.2,distMargin:0.05,retailRebate:0.02,jointMkt:0.02,sampleRate:0.05,promoPrice:25000,weight:0.03}),
  C({channel:'RetailKA',customer:'Plaza',rrp:30000,retailFront:0.15,distMargin:0.05,retailRebate:0.02,jointMkt:0.02,sampleRate:0,promoPrice:25000,weight:0.1}),
  C({channel:'RetailKA',customer:'Volt',rrp:30000,retailFront:0.15,distMargin:0.05,retailRebate:0.02,jointMkt:0.02,sampleRate:0,promoPrice:25000,weight:0}),
  C({channel:'RetailKA',customer:'Mercantil',rrp:30000,retailFront:0.15,distMargin:0.05,retailRebate:0.05,jointMkt:0.02,sampleRate:0,promoPrice:25000,weight:0}),
  C({channel:'Distrimax',customer:'Vitrina',rrp:30000,retailFront:0.2,distMargin:0.1,retailRebate:0.02,jointMkt:0.02,sampleRate:0.05,promoPrice:25000,weight:0.1}),
  C({channel:'Distrimax',customer:'Others',rrp:30000,retailFront:0.2,distMargin:0.1,retailRebate:0.02,jointMkt:0.02,sampleRate:0,promoPrice:25000,weight:0}),
  C({channel:'ESHOP',customer:'ESHOP',rrp:20000,retailFront:0,distMargin:0,retailRebate:0,jointMkt:0.05,sampleRate:0,promoPrice:20000,weight:0.35}),
];
const W = computePricing({ globals, costFloor, customers: all }).weighted;
approx('加权 GM-1', W.gm1, 0.362, 0.0015);
approx('加权 GM-2', W.gm2, 0.231, 0.0015);
approx('加权 GM-3', W.gm3, 0.224, 0.0015);
approx('权重合计', W.weightSum, 1.0, 0.0001);

console.log(fails ? ('\n' + fails + ' FAILED') : '\nALL PASS');
process.exit(fails ? 1 : 0);
