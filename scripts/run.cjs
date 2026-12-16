#!/usr/bin/env node
// Print a deal's headline results as JSON.
// Usage: node scripts/run.cjs deal.json [base|downside|upside]
'use strict';
const fs = require('fs');
const path = require('path');
const CRE = require(path.join(__dirname, '..', 'engine', 'engine.cjs'));

const file = process.argv[2];
const scenario = process.argv[3] || 'base';
if (!file) { console.error('Usage: node scripts/run.cjs deal.json [base|downside|upside]'); process.exit(1); }
const deal = JSON.parse(fs.readFileSync(file, 'utf8'));
const r = CRE.run(deal, scenario);
const p = (v, d = 2) => v == null || !isFinite(v) ? null : +(v * 100).toFixed(d);
const $ = v => v == null || !isFinite(v) ? null : Math.round(v);
// Share of profit from cap-rate compression; null when there is no compression or no profit.
const capShare = r.returns.levProfit > 0 && r.attribution[1].v > 0 ? r.attribution[1].v / r.returns.levProfit : null;

console.log(JSON.stringify({
  deal: deal.name, scenario, holdYears: r.years,
  price: $(r.ctx.price), equity: $(r.su.equity), peakEquity: $(r.returns.peakEquity),
  noiYear1: $(r.returns.noi1), goingInCapPct: p(r.returns.goingInCap), exitCapPct: p(r.exit.capRate), exitValue: $(r.exit.value),
  levIrrPct: p(r.returns.levIrr), unlevIrrPct: p(r.returns.unlevIrr), levMultiple: +r.returns.levEm.toFixed(2), levProfit: $(r.returns.levProfit),
  lpIrrPct: p(r.waterfall.lp.irr), gpIrrPct: p(r.waterfall.gp.irr),
  loan: $(r.debt.loan), bindingTest: r.debt.binding, ltvPct: p(r.debt.ltv), dscrYear1: r.debt.dscr1 && +r.debt.dscr1.toFixed(2), minDscr: r.debt.minDscr && +r.debt.minDscr.toFixed(2), debtYieldPct: p(r.debt.debtYield1),
  hurdlePct: p(r.analysis.hurdle), maxBid: $(r.analysis.maxBid),
  breakevenOccupancyPct: p(r.breakevenOcc, 1), breakevenExitCapPct: r.analysis.breakevenExitCap === Infinity ? 'above 50' : p(r.analysis.breakevenExitCap),
  attribution: Object.fromEntries(r.attribution.map(a => [a.label, $(a.v)])),
  capRateShareOfProfitPct: p(capShare, 0),
  annual: { egi: r.y.egi.map($), opex: r.y.opex.map($), noi: r.y.noi.map($), capital: r.y.capital.map($), debtService: r.y.ds.map($), cashAfterDebt: r.y.cfad.map($) },
  checks: r.checks.map(c => (c.ok ? 'OK   ' : 'ERROR') + ' ' + c.name + (c.detail ? ' (' + c.detail + ')' : '')),
  allChecksOk: r.checks.every(c => c.ok)
}, null, 2));
