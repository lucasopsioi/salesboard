const { computePricing } = require('./pricing-core.js');

let fails = 0;
function approx(name, got, exp, tol) {
  const ok = got != null && Math.abs(got - exp) <= tol;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + '  got=' + (got == null ? 'null' : got.toFixed(4)) + ' exp=' + exp);
  if (!ok) fails++;
}

const globals = { fx: 17.85, vat: 0.16, hqRebate: 0 };
const costFloor = 690;

// 共用列
const base = { shipping: 20, serviceRate: 0.015, excessiveRate: 0, customsRate: 0.008,
               erBufferRate: 0.02, bundle: 38, promoPrice: 29999, coInvestBrand: 0 };

const telcel = Object.assign(base, { channel:'Telmax', customer:'Telmax', rrp:34999, retailFront:0.25,
  distMargin:0, retailRebate:0.025, jointMkt:0.07, sampleRate:0.06, weight:0 });
const liverpool = Object.assign({...base}, { channel:'RetailKA', customer:'Casona', rrp:34999, retailFront:0.22,
  distMargin:0.05, retailRebate:0.07, jointMkt:0.015, sampleRate:0.05, weight:0.1, coInvestBrand:0.04 });

const r = computePricing({ globals, costFloor, customers: [telcel, liverpool] });
const T = r.rows[0], L = r.rows[1];

approx('Telmax 净均价-1', T.netAsp1, 1147.3, 0.2);
approx('Telmax FOB-1', T.fob1, 1006.7, 0.2);
approx('Telmax GM-1', T.gm1, 0.276, 0.001);
approx('Casona 净均价-1', L.netAsp1, 1144.5, 0.2);
approx('Casona FOB-1', L.fob1, 1015.9, 0.2);
approx('Casona GM-1', L.gm1, 0.285, 0.001);

// 促销 + 对投
approx('Telmax AON激励', T.aonIncentive, 181.1, 0.2);
approx('Telmax 净均价-2', T.netAsp2, 928.2, 0.3);
approx('Telmax GM-2', T.gm2, 0.105, 0.001);
approx('Telmax GM-3(无对投=GM-2)', T.gm3, 0.105, 0.001);
approx('Casona 对投激励', L.coInvestIncentive, 52.7, 0.2);
approx('Casona GM-3', L.gm3, 0.054, 0.001);

// 13 客户全量加权（验收线）
const C = (o) => Object.assign({ shipping:20, serviceRate:0.015, excessiveRate:0, customsRate:0.008,
  erBufferRate:0.02, bundle:38, coInvestBrand:0 }, o);
const all = [
  C({channel:'Telmax',customer:'Telmax',rrp:34999,retailFront:0.25,distMargin:0,retailRebate:0.025,jointMkt:0.07,sampleRate:0.06,promoPrice:29999,weight:0}),
  C({channel:'Riomart',customer:'Riomart',rrp:34999,retailFront:0.1,distMargin:0,retailRebate:0.11,jointMkt:0.04,sampleRate:0,promoPrice:29999,weight:0.15}),
  C({channel:'RS',customer:'Norte',rrp:34999,retailFront:0.24,distMargin:0,retailRebate:0,jointMkt:0.08,sampleRate:0.05,promoPrice:29999,weight:0.1}),
  C({channel:'RetailKA',customer:'Casona',rrp:34999,retailFront:0.22,distMargin:0.05,retailRebate:0.07,jointMkt:0.015,sampleRate:0.05,promoPrice:29999,weight:0.1,coInvestBrand:0.04}),
  C({channel:'RetailKA',customer:'Corella',rrp:34999,retailFront:0.26,distMargin:0.05,retailRebate:0,jointMkt:0.015,sampleRate:0.05,promoPrice:29999,weight:0.05}),
  C({channel:'RetailKA',customer:'Searl',rrp:34999,retailFront:0.22,distMargin:0.05,retailRebate:0.03,jointMkt:0.015,sampleRate:0.05,promoPrice:29999,weight:0.02}),
  C({channel:'RetailKA',customer:'Sotano',rrp:34999,retailFront:0.22,distMargin:0.05,retailRebate:0.025,jointMkt:0.015,sampleRate:0.05,promoPrice:29999,weight:0.03}),
  C({channel:'RetailKA',customer:'Plaza',rrp:34999,retailFront:0.15,distMargin:0.05,retailRebate:0.02,jointMkt:0.03,sampleRate:0,promoPrice:29999,weight:0.1}),
  C({channel:'RetailKA',customer:'Volt',rrp:34999,retailFront:0.17,distMargin:0.05,retailRebate:0.02,jointMkt:0.015,sampleRate:0,promoPrice:29999,weight:0}),
  C({channel:'RetailKA',customer:'Mercantil',rrp:34999,retailFront:0.14,distMargin:0.05,retailRebate:0.06,jointMkt:0.015,sampleRate:0,promoPrice:29999,weight:0}),
  C({channel:'Intradex',customer:'Vitrina',rrp:34999,retailFront:0.18,distMargin:0.08,retailRebate:0.02,jointMkt:0.025,sampleRate:0.07,promoPrice:29999,weight:0.1}),
  C({channel:'Intradex',customer:'Others',rrp:34999,retailFront:0.18,distMargin:0.08,retailRebate:0.02,jointMkt:0.025,sampleRate:0,promoPrice:29999,weight:0}),
  C({channel:'ESHOP',customer:'ESHOP',rrp:22999,retailFront:0,distMargin:0,retailRebate:0,jointMkt:0.06,sampleRate:0,promoPrice:22999,weight:0.35}),
];
const W = computePricing({ globals, costFloor, customers: all }).weighted;
approx('加权 GM-1', W.gm1, 0.318, 0.0015);
approx('加权 GM-2', W.gm2, 0.2071, 0.0015);
approx('加权 GM-3', W.gm3, 0.2017, 0.0015);
approx('权重合计', W.weightSum, 1.0, 0.0001);

console.log(fails ? ('\n' + fails + ' FAILED') : '\nALL PASS');
process.exit(fails ? 1 : 0);
