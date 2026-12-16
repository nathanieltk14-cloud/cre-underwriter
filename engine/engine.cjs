/* CRE Underwriter engine. Pure functions, no DOM. Runs in a browser (window.CRE) or Node (require).
 *
 * One deal object in, one results object out. Revenue is built at the level income is earned:
 *   leases  - lease-by-lease with rollover, renewal probability, downtime, free rent, TI/LC, recoveries
 *   units   - unit mix with loss-to-lease burn-off, renovation program, lease-up, other income
 *   hotel   - keys x occupancy x ADR x days, departmental revenue and expense
 * A property can carry several streams (mixed-use). Everything below revenue is shared:
 * expenses, capital, debt sizing, exit, returns, attribution, waterfall, sensitivities, checks.
 * Periods are monthly. Returns are computed on monthly cash flows and annualized.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CRE = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const clone = o => JSON.parse(JSON.stringify(o));
  const num = (v, d = 0) => (v === '' || v == null || isNaN(+v)) ? d : +v;
  const sum = a => a.reduce((s, x) => s + x, 0);
  const zeros = n => new Array(n).fill(0);
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

  function parseYM(s) { const m = /^(\d{4})-(\d{1,2})/.exec(String(s || '')); return m ? { y: +m[1], m: +m[2] } : null; }
  function monthIndex(s, start) { const a = parseYM(s), b = parseYM(start); if (!a || !b) return null; return (a.y - b.y) * 12 + (a.m - b.m); }
  function addMonths(start, i) { const b = parseYM(start) || { y: 2027, m: 1 }; const t = b.y * 12 + (b.m - 1) + i; return Math.floor(t / 12) + '-' + String(t % 12 + 1).padStart(2, '0'); }
  function daysInMonth(start, i) { const [y, m] = addMonths(start, i).split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

  // Stepwise annual growth. g is a rate or an array of rates by analysis year (last one carries).
  function gf(g, i, delta = 0) {
    const yrs = Math.floor(i / 12);
    if (!Array.isArray(g)) return Math.pow(1 + num(g) + delta, yrs);
    let f = 1;
    for (let y = 0; y < yrs; y++) f *= 1 + num(g[Math.min(y, g.length - 1)]) + delta;
    return f;
  }

  const DEFAULT_MLA = { market: 30, growth: 0.03, renew: 0.65, term: 60, down: 6, freeNew: 3, freeRenew: 1, tiNew: 30, tiRenew: 10, lcNew: 0.06, lcRenew: 0.03, bump: 0.03, bumpEvery: 1, recovery: 'nnn' };

  // ---------- scenarios ----------
  function applyScenario(deal, name, ov) {
    const d = clone(deal);
    const s = (name && name !== 'base' && (d.scenarios || {})[name]) || {};
    ov = ov || {};
    d._delta = { growth: num(s.rentGrowth) + num(ov.growth), vacancy: num(s.vacancy) + num(ov.vacancy), expGrowth: num(s.expenseGrowth) };
    d.exit = d.exit || {}; d.debt = d.debt || {}; d.acquisition = d.acquisition || {};
    d.exit.capRate = num(d.exit.capRate, 0.065) + num(s.exitCap);
    d.debt.rate = num(d.debt.rate) + num(s.rate);
    if (ov.price != null) d.acquisition.price = ov.price;
    if (ov.exitCap != null) d.exit.capRate = ov.exitCap + num(s.exitCap);
    return d;
  }

  // ---------- revenue streams ----------
  function leaseStream(s, ctx, R) {
    const { N, H, start, dl } = ctx;
    const leases = (s.leases || []).filter(l => num(l.sf) > 0);
    const leasedSf = sum(leases.map(l => num(l.sf)));
    const propSf = ctx.sf || leasedSf;
    const mlas = s.mla || {};
    const getM = k => Object.assign({}, DEFAULT_MLA, mlas.default || {}, (k && mlas[k]) || {});
    const pbr = zeros(N), absVac = zeros(N), free = zeros(N), rec = zeros(N), ti = zeros(N), lc = zeros(N), occSf = zeros(N), contract = zeros(N);
    const expiries = zeros(Math.ceil(N / 12));
    const detail = [];
    for (const L of leases) {
      const sf = num(L.sf), m = getM(L.mla), g = num(m.growth) + dl.growth;
      const mkt = i => num(m.market) * gf(g, i);
      const share = propSf ? sf / propSf : 0;
      const vacant = !L.tenant || /^vacant/i.test(L.tenant) || !L.end;
      const segs = [];
      let rentNow = 0;
      if (!vacant) {
        const s0 = monthIndex(L.start, start), e0 = monthIndex(L.end, start);
        let r = num(L.rent);
        if (!r && num(L.annualRent)) r = num(L.annualRent) / sf;
        segs.push({ s: s0 == null ? -1 : s0, e: e0, rent: r, bump: num(L.bump), every: Math.max(1, num(L.bumpEvery, 1)) * 12, steps: L.steps, rec: L.recovery || 'nnn', stop: num(L.stop), free: num(L.free), spec: false, ti: 0, lc: 0 });
        rentNow = r;
        if (e0 != null && e0 >= 0 && e0 < N) expiries[Math.floor(e0 / 12)] += sf;
      }
      let prevEnd = vacant ? null : segs[0].e, first = vacant;
      for (let guard = 0; guard < 200; guard++) {
        let ns, p;
        if (first) { ns = Math.max(0, Math.round(num(L.leaseUp, num(m.down)))); p = 0; first = false; }
        else { if (prevEnd == null || prevEnd >= N - 1) break; p = clamp(num(m.renew), 0, 1); ns = Math.max(0, prevEnd + 1 + Math.round((1 - p) * num(m.down))); }
        if (ns > N - 1) break;
        const term = Math.max(1, Math.round(num(m.term, 60)));
        const r0 = mkt(ns), bump = num(m.bump), every = Math.max(1, num(m.bumpEvery, 1)) * 12;
        const seg = { s: ns, e: ns + term - 1, rent: r0, bump, every, rec: m.recovery || 'nnn', stop: 0, free: p * num(m.freeRenew) + (1 - p) * num(m.freeNew), spec: true, p };
        seg.ti = (p * num(m.tiRenew) + (1 - p) * num(m.tiNew)) * gf(g, ns) * sf;
        let agg = 0; for (let k = 0; k < term; k++) agg += r0 * Math.pow(1 + bump, Math.floor(k / every)) * sf / 12;
        seg.lc = (p * num(m.lcRenew) + (1 - p) * num(m.lcNew)) * agg;
        if (seg.rec === 'stop') seg.stop = propSf ? R[Math.min(ns, N - 1)] * 12 / propSf : 0;
        segs.push(seg); prevEnd = seg.e;
      }
      for (const sg of segs) if (sg.s >= 0 && sg.s < N) { ti[sg.s] += sg.ti || 0; lc[sg.s] += sg.lc || 0; }
      for (let i = 0; i < N; i++) {
        const sg = segs.find(x => x.s <= i && (x.e == null || i <= x.e));
        if (!sg) { const v = mkt(i) * sf / 12; pbr[i] += v; absVac[i] += v; continue; }
        const ref = sg.s > 0 ? sg.s : 0;
        let psf = sg.rent * Math.pow(1 + sg.bump, Math.floor((i - sg.s) / sg.every) - Math.floor((ref - sg.s) / sg.every));
        if (Array.isArray(sg.steps) && sg.steps.length) {
          for (const st of sg.steps) { const k = monthIndex(st.date, start); if (k != null && k <= i) psf = num(st.rent, psf); }
        }
        const mb = psf * sf / 12;
        pbr[i] += mb; contract[i] += mb; occSf[i] += sf;
        const k = i - ref, fm = sg.free;
        if (k < Math.floor(fm)) free[i] -= mb; else if (k < fm) free[i] -= mb * (fm - Math.floor(fm));
        if (sg.rec === 'nnn') rec[i] += share * R[i];
        else if (sg.rec === 'stop') rec[i] += Math.max(0, share * R[i] - sg.stop * sf / 12);
      }
      const e0 = vacant ? null : monthIndex(L.end, start);
      detail.push({ tenant: L.tenant || 'Vacant', sf, rent: rentNow, market: num(m.market), mtm: rentNow ? num(m.market) / rentNow - 1 : null, monthsLeft: e0 == null ? 0 : Math.max(0, e0 + 1), recovery: L.recovery || 'nnn', vacant });
    }
    const vr = clamp(num(s.vacancy) + dl.vacancy, 0, 1), cr = num(s.creditLoss);
    const genVac = pbr.map((x, i) => -Math.max(0, vr * (x + rec[i]) - absVac[i]));
    const credit = pbr.map((x, i) => -cr * (x - absVac[i] + free[i] + rec[i]));
    const egi = pbr.map((x, i) => x - absVac[i] + free[i] + rec[i] + genVac[i] + credit[i]);
    const occ0 = detail.filter(x => !x.vacant);
    const rentW = sum(occ0.map(x => x.rent * x.sf));
    const walt = rentW ? sum(occ0.map(x => x.rent * x.sf * x.monthsLeft)) / rentW / 12 : 0;
    const physOcc = occSf.map(x => propSf ? x / leasedSf : 0);
    const name = s.name || 'Leases';
    return {
      name, type: 'leases', egi, potential: pbr.map((x, i) => x + rec[i]),
      lines: [
        { label: name + ': potential base rent', m: pbr },
        { label: 'Absorption and turnover vacancy', m: absVac.map(x => -x) },
        { label: 'Free rent', m: free },
        { label: 'Expense recoveries', m: rec },
        { label: 'General vacancy', m: genVac },
        { label: 'Credit loss', m: credit }
      ].filter(l => l.m.some(x => Math.abs(x) > 0.005)),
      expenses: [],
      capital: [{ label: 'Tenant improvements', m: ti }, { label: 'Leasing commissions', m: lc }],
      occupancy: physOcc,
      stats: { leasedSf, sf: propSf, occupancy0: physOcc[0], walt, inPlaceRentPsf: occ0.length ? rentW / sum(occ0.map(x => x.sf)) : 0, tenants: occ0.length, expiries: expiries.slice(0, Math.ceil(H / 12)).map(x => leasedSf ? x / leasedSf : 0) },
      detail
    };
  }

  function unitStream(s, ctx) {
    const { N, dl } = ctx;
    const rows = (s.units || []).filter(r => num(r.count) > 0);
    const g = s.growth == null ? 0.03 : s.growth;
    const t = clamp(num(s.turnover, 0.5), 0, 1);
    const total = sum(rows.map(r => num(r.count)));
    // renovation program: shared pace across rows, rows filled in order
    const renoStart = Math.max(0, Math.round(num(s.renoStart))), down = Math.max(0, Math.round(num(s.renoDown, 1)));
    const want = rows.map(r => Math.min(num(r.renoCount), num(r.count)));
    let pace = num(s.renoPace); const totalReno = sum(want); if (pace <= 0) pace = totalReno;
    const rowStarts = rows.map(() => zeros(N));
    const left = want.slice();
    for (let i = renoStart; i < N && sum(left) > 0; i++) {
      let cap = pace;
      for (let r = 0; r < rows.length && cap > 0; r++) { const n = Math.min(cap, left[r]); rowStarts[r][i] += n; left[r] -= n; cap -= n; }
    }
    const gpr = zeros(N), ltl = zeros(N), downL = zeros(N), offlineT = zeros(N), renoCost = zeros(N);
    rows.forEach((r, ri) => {
      const count = num(r.count), market = num(r.market, num(r.rent)), rent = num(r.rent, market);
      const ltl0 = market > 0 ? 1 - rent / market : 0;
      let started = 0;
      const cum = zeros(N);
      for (let i = 0; i < N; i++) { started += rowStarts[ri][i]; cum[i] = started; renoCost[i] += rowStarts[ri][i] * num(r.renoCost); }
      for (let i = 0; i < N; i++) {
        const done = i - down >= 0 ? cum[i - down] : 0;
        const off = cum[i] - done;
        const mk = market * gf(g, i, dl.growth), eff = mk * (1 - ltl0 * Math.pow(1 - t / 12, i));
        const prem = num(r.renoPremium) * gf(g, i, dl.growth);
        gpr[i] += count * mk + done * prem;
        ltl[i] += (count - done - off) * (mk - eff);
        downL[i] += off * mk;
        offlineT[i] += off;
      }
    });
    const v = clamp(num(s.vacancy, 0.05) + dl.vacancy, 0, 1);
    const lu = s.leaseUp || {}, luM = Math.round(num(lu.months)), occ0 = clamp(num(lu.startOcc, 1 - v), 0, 1);
    const vacRate = zeros(N).map((_, i) => luM > 0 && i < luM ? clamp(1 - (occ0 + (1 - v - occ0) * (i / luM)), 0, 1) : v);
    const base = gpr.map((x, i) => x - ltl[i] - downL[i]);
    const vac = base.map((x, i) => -vacRate[i] * x);
    const conc = base.map((x, i) => -num(s.concessions) * (x + vac[i]));
    const bad = base.map((x, i) => -num(s.badDebt) * (x + vac[i]));
    const occUnits = offlineT.map((o, i) => (total - o) * (1 - vacRate[i]));
    const other = (s.otherIncome || []).map(o => ({ label: o.name || 'Other income', m: occUnits.map((u, i) => u * num(o.perUnit) * gf(o.growth == null ? g : o.growth, i)) }));
    const egi = base.map((x, i) => x + vac[i] + conc[i] + bad[i] + sum(other.map(o => o.m[i])));
    const name = s.name || 'Units';
    const avg = k => total ? sum(rows.map(r => num(r[k], num(r.market)) * num(r.count))) / total : 0;
    return {
      name, type: 'units', egi, potential: gpr.map((x, i) => x + sum(other.map(o => o.m[i])) / Math.max(1e-9, 1 - vacRate[i])),
      lines: [
        { label: name + ': gross potential rent', m: gpr },
        { label: 'Loss to lease', m: ltl.map(x => -x) },
        { label: 'Renovation downtime', m: downL.map(x => -x) },
        { label: 'Vacancy', m: vac },
        { label: 'Concessions', m: conc },
        { label: 'Bad debt', m: bad },
        ...other
      ].filter(l => l.m.some(x => Math.abs(x) > 0.005)),
      expenses: [],
      capital: [{ label: 'Unit renovations', m: renoCost }],
      occupancy: vacRate.map((x, i) => total ? (1 - x) * (total - offlineT[i]) / total : 0),
      stats: { units: total, avgRent: avg('rent'), avgMarket: avg('market'), lossToLease: avg('market') ? 1 - avg('rent') / avg('market') : 0, renovations: totalReno, occupancy0: 1 - vacRate[0] },
      detail: rows.map(r => ({ type: r.type, count: num(r.count), sf: num(r.sf), rent: num(r.rent), market: num(r.market), reno: num(r.renoCount) }))
    };
  }

  function hotelStream(s, ctx) {
    const { N, start, dl } = ctx;
    const keys = num(s.keys, ctx.keys);
    const occArr = Array.isArray(s.occupancy) ? s.occupancy : [num(s.occupancy, 0.7)];
    const occ = i => clamp(num(occArr[Math.min(Math.floor(i / 12), occArr.length - 1)]) - dl.vacancy, 0, 1);
    const adr = i => num(s.adr) * gf(s.adrGrowth == null ? 0.03 : s.adrGrowth, i, dl.growth);
    const rooms = zeros(N).map((_, i) => keys * occ(i) * adr(i) * daysInMonth(start, i));
    const others = (s.departments || []).map(d => ({ label: d.name || 'Other revenue', m: rooms.map(x => x * num(d.pctRooms)), cost: num(d.costPct) }));
    const egi = rooms.map((x, i) => x + sum(others.map(o => o.m[i])));
    const name = s.name || 'Hotel';
    const y1 = a => sum(a.slice(0, 12));
    const roomNights = sum(zeros(12).map((_, i) => keys * daysInMonth(start, i)));
    return {
      name, type: 'hotel', egi, potential: rooms.map((x, i) => (x / Math.max(1e-9, occ(i))) + sum(others.map(o => o.m[i])) / Math.max(1e-9, occ(i))),
      lines: [{ label: name + ': rooms revenue', m: rooms }, ...others.map(o => ({ label: o.label, m: o.m }))],
      expenses: [{ label: 'Rooms department expense', m: rooms.map(x => x * num(s.roomsCostPct, 0.25)) }, ...others.map(o => ({ label: o.label + ' department expense', m: o.m.map(x => x * o.cost) }))].filter(l => l.m.some(x => x > 0)),
      capital: [],
      occupancy: zeros(N).map((_, i) => occ(i)),
      stats: { keys, occupancy0: occ(0), adr0: num(s.adr), revpar1: roomNights ? y1(rooms) / roomNights : 0, adr1: sum(zeros(12).map((_, i) => occ(i) * keys * daysInMonth(start, i))) ? y1(rooms) / sum(zeros(12).map((_, i) => occ(i) * keys * daysInMonth(start, i))) : 0 },
      detail: []
    };
  }

  // ---------- helpers for expenses, debt, returns ----------
  function basisAmount(e, ctx, i) {
    const a = num(e.amount), f = gf(e.growth == null ? 0.03 : e.growth, i, ctx.dl.expGrowth);
    switch (e.basis) {
      case 'psf': return a * ctx.sf / 12 * f;
      case 'per_unit': return a * ctx.units / 12 * f;
      case 'pct_price': return a * ctx.price / 12 * f;
      case 'pct_egi': return 0;
      default: return a / 12 * f; // annual
    }
  }

  function pmtFactor(r, n) { return n <= 0 ? 0 : (r === 0 ? 1 / n : r / (1 - Math.pow(1 + r, -n))); }

  function irr(cf) { // monthly flows -> annualized IRR, or null
    if (!cf.some(x => x < 0) || !cf.some(x => x > 0)) return null;
    const npv = r => { let s = 0, d = 1; for (let t = 0; t < cf.length; t++) { s += cf[t] / d; d *= 1 + r; } return s; };
    let lo = -0.5, hi = 0.5, flo = npv(lo), fhi = npv(hi);
    if (!isFinite(flo) || !isFinite(fhi) || flo * fhi > 0) return null;
    for (let k = 0; k < 120; k++) {
      const mid = (lo + hi) / 2, f = npv(mid);
      if (Math.abs(f) < 1e-6 || hi - lo < 1e-12) { lo = hi = mid; break; }
      if (f * flo > 0) { lo = mid; flo = f; } else { hi = mid; }
    }
    return Math.pow(1 + (lo + hi) / 2, 12) - 1;
  }

  function waterfall(flows, W) {
    W = W || {};
    const lp = clamp(num(W.lpShare, 0.9), 0, 1), gpS = 1 - lp;
    let tiers = (W.tiers && W.tiers.length ? W.tiers : [{ hurdle: 0.08, promote: 0 }, { hurdle: 0.12, promote: 0.2 }, { hurdle: null, promote: 0.3 }]).map(t => ({ hurdle: t.hurdle === '' || t.hurdle == null ? null : num(t.hurdle), promote: clamp(num(t.promote), 0, 1) }));
    const capped = tiers.filter(t => t.hurdle != null).sort((a, b) => a.hurdle - b.hurdle);
    const residual = tiers.find(t => t.hurdle == null) || { hurdle: null, promote: capped.length ? capped[capped.length - 1].promote : 0 };
    tiers = [...capped, residual];
    let bal = tiers.map(() => 0);
    const lpCF = [], gpCF = [], byTier = tiers.map(t => ({ hurdle: t.hurdle, promote: t.promote, lp: 0, gp: 0 }));
    let maxGap = 0;
    flows.forEach((c, t) => {
      if (t > 0) bal = bal.map((b, k) => tiers[k].hurdle == null ? 0 : b * Math.pow(1 + tiers[k].hurdle, 1 / 12));
      if (c < 0) {
        const l = -c * lp;
        lpCF[t] = -l; gpCF[t] = -(-c * gpS);
        bal = bal.map((b, k) => tiers[k].hurdle == null ? 0 : b + l);
        return;
      }
      let rem = c, lpD = 0, gpD = 0;
      for (let k = 0; k < tiers.length && rem > 1e-9; k++) {
        const lpFrac = (1 - tiers[k].promote) * lp;
        let take;
        if (tiers[k].hurdle == null) take = rem;
        else { if (bal[k] <= 1e-9) continue; take = lpFrac > 0 ? Math.min(rem, bal[k] / lpFrac) : rem; }
        const l = take * lpFrac, g = take - l;
        lpD += l; gpD += g; rem -= take; byTier[k].lp += l; byTier[k].gp += g;
        bal = bal.map((b, j) => tiers[j].hurdle == null ? 0 : Math.max(0, b - l));
      }
      lpCF[t] = lpD; gpCF[t] = gpD;
      maxGap = Math.max(maxGap, Math.abs(lpD + gpD - c));
    });
    const inv = a => -sum(a.filter(x => x < 0)), out = a => sum(a.filter(x => x > 0));
    return {
      lpShare: lp, tiers: byTier,
      lp: { cf: lpCF, irr: irr(lpCF), em: inv(lpCF) ? out(lpCF) / inv(lpCF) : 0, invested: inv(lpCF), distributed: out(lpCF) },
      gp: { cf: gpCF, irr: irr(gpCF), em: inv(gpCF) ? out(gpCF) / inv(gpCF) : 0, invested: inv(gpCF), distributed: out(gpCF) },
      tieGap: maxGap
    };
  }

  const annual = (m, years) => zeros(years).map((_, y) => sum(m.slice(y * 12, y * 12 + 12)));

  // ---------- core model ----------
  function core(input, scenario, ov) {
    const d = applyScenario(input, scenario, ov);
    const dl = d._delta;
    const P = d.property || {}, A = d.acquisition, D = d.debt, X = d.exit;
    const years = clamp(Math.round(num((d.analysis || {}).holdYears, 5)), 1, 30);
    const H = years * 12, N = H + 12, start = (d.analysis || {}).start || '2027-01';
    const price = num(A.price);
    const streamsIn = d.streams || [];
    const leaseSf = sum(streamsIn.filter(s => s.type === 'leases').flatMap(s => (s.leases || []).map(l => num(l.sf))));
    const ctx = { d, dl, N, H, start, price, sf: num(P.sf) || leaseSf, units: num(P.units) || num(P.keys), keys: num(P.keys) };

    // fixed-basis expenses first (they drive recoveries)
    const exps = (d.expenses || []).map(e => ({ e, label: e.name || 'Expense', m: zeros(N).map((_, i) => basisAmount(e, ctx, i)) }));
    const R = zeros(N).map((_, i) => sum(exps.filter(x => x.e.recoverable && x.e.basis !== 'pct_egi').map(x => x.m[i])));

    const streams = streamsIn.map(s => s.type === 'leases' ? leaseStream(s, ctx, R) : s.type === 'hotel' ? hotelStream(s, ctx) : unitStream(s, ctx));
    const propOther = (P.otherIncome || []).map(o => ({ label: o.name || 'Other income', m: zeros(N).map((_, i) => basisAmount(o, ctx, i)) }));
    const egi = zeros(N).map((_, i) => sum(streams.map(s => s.egi[i])) + sum(propOther.map(o => o.m[i])));
    for (const x of exps) if (x.e.basis === 'pct_egi') x.m = egi.map(v => v * num(x.e.amount));
    const expLines = [...streams.flatMap(s => s.expenses), ...exps.map(x => ({ label: x.label, m: x.m, recoverable: !!x.e.recoverable && x.e.basis !== 'pct_egi' }))];
    const opex = zeros(N).map((_, i) => sum(expLines.map(l => l.m[i])));
    const noi = egi.map((v, i) => v - opex[i]);

    // capital below NOI
    const C = d.capital || {};
    const resv = C.reserves || {};
    const reserves = zeros(N).map((_, i) => resv.basis === 'pct_egi' ? num(resv.amount) * egi[i] : basisAmount(Object.assign({}, resv, { basis: resv.basis || 'annual' }), ctx, i));
    const items = zeros(N);
    for (const it of C.items || []) { const k = it.date ? monthIndex(it.date, start) : Math.round(num(it.month)); if (k != null && k >= 0 && k < N) items[k] += num(it.amount); }
    const capLines = [{ label: 'Replacement reserves', m: reserves }, ...streams.flatMap(s => s.capital), { label: 'Capital projects', m: items }]
      .filter(l => l.m.some(x => Math.abs(x) > 0.005));
    const capital = zeros(N).map((_, i) => sum(capLines.map(l => l.m[i])));
    const cfbd = noi.map((v, i) => v - capital[i]);

    // debt sizing and schedule
    const closing = num(A.closingPct, 0.02) * price + num(A.closingFixed);
    const noi1 = sum(noi.slice(0, 12)), lenderNoi = noi1 - sum(reserves.slice(0, 12));
    const rate = num(D.rate), am = num(D.amortYears, 30), io = Math.round(num(D.ioMonths));
    const constant = am > 0 ? 12 * pmtFactor(rate / 12, am * 12) : rate;
    const tests = [];
    if (num(D.ltv) > 0) tests.push({ name: 'LTV', limit: num(D.ltv), amount: num(D.ltv) * price });
    if (num(D.ltc) > 0) tests.push({ name: 'LTC', limit: num(D.ltc), amount: num(D.ltc) * (price + closing + sum(capital.slice(0, H)) - sum(reserves.slice(0, H))) });
    if (num(D.dscr) > 0 && constant > 0) tests.push({ name: 'DSCR', limit: num(D.dscr), amount: Math.max(0, lenderNoi) / (num(D.dscr) * constant) });
    if (num(D.debtYield) > 0) tests.push({ name: 'Debt yield', limit: num(D.debtYield), amount: Math.max(0, lenderNoi) / num(D.debtYield) });
    const on = D.on !== false && (D.sizing === 'manual' ? num(D.amount) > 0 : tests.length > 0);
    const maxLoan = tests.length ? Math.min(...tests.map(t => t.amount)) : Infinity;
    const loan = !on ? 0 : D.sizing === 'manual' ? num(D.amount) : Math.max(0, maxLoan);
    const binding = tests.length ? tests.reduce((a, b) => (b.amount < a.amount ? b : a)).name : null;
    const fee = num(D.feePct) * loan;
    const pay = am > 0 ? loan * pmtFactor(rate / 12, am * 12) : 0;
    const interest = zeros(H), principal = zeros(H), open = zeros(H), close = zeros(H);
    let bal = loan;
    for (let i = 0; i < H; i++) {
      open[i] = bal; interest[i] = bal * rate / 12;
      principal[i] = i < io || am <= 0 ? 0 : Math.min(bal, pay - interest[i]);
      bal -= principal[i]; close[i] = bal;
    }
    const ds = interest.map((x, i) => x + principal[i]);

    // exit
    const fwdNoi = sum(noi.slice(H, H + 12));
    const capRate = num(X.capRate, 0.065);
    const exitValue = capRate > 0 ? fwdNoi / capRate : 0;
    const sellCosts = num(X.sellingPct, 0.02) * exitValue;
    const netSale = exitValue - sellCosts;

    // sources and uses
    const uses = [{ label: 'Purchase price', v: price }, { label: 'Closing costs', v: closing }, { label: 'Loan fees', v: fee }];
    const totalUses = sum(uses.map(u => u.v));
    const equity = totalUses - loan;
    const sources = [{ label: 'Senior loan', v: loan }, { label: 'Equity', v: equity }];

    // cash flows (t = 0 close, t = 1..H month ends)
    const unlev = [-(price + closing), ...cfbd.slice(0, H)]; unlev[H] += netSale;
    const lev = [-equity, ...cfbd.slice(0, H).map((v, i) => v - ds[i])]; lev[H] += netSale - bal;
    const uIrr = irr(unlev), lIrr = irr(lev);
    const inv = a => -sum(a.filter(x => x < 0)), out = a => sum(a.filter(x => x > 0));
    let cum = 0, peak = 0; for (const x of lev) { cum += x; peak = Math.max(peak, -cum); }
    const cfadY = annual(cfbd.map((v, i) => i < H ? v - ds[i] : 0), years);
    const noiY = annual(noi, years + 1), dsY = annual(ds, years);
    const goingIn = price ? noi1 / price : 0;
    const allIn = price + closing + sum(capital.slice(0, H)) - sum(reserves.slice(0, H));
    const levProfit = sum(lev), unlevProfit = sum(unlev);
    const attribution = [
      { label: 'NOI growth', v: goingIn > 0 ? fwdNoi / goingIn - price : 0 },
      { label: 'Cap rate movement', v: goingIn > 0 && capRate > 0 ? fwdNoi / capRate - fwdNoi / goingIn : 0 },
      { label: 'Cash flow during hold', v: sum(cfbd.slice(0, H)) },
      { label: 'Transaction costs', v: -(closing + sellCosts) },
      { label: 'Leverage', v: levProfit - unlevProfit }
    ];

    const occ = zeros(N).map((_, i) => {
      const w = streams.map(s => Math.max(0, s.egi.slice(0, 12).reduce((a, b) => a + b, 0)));
      const tw = sum(w); return tw ? sum(streams.map((s, k) => s.occupancy[i] * w[k])) / tw : 0;
    });

    const potential1 = sum(zeros(12).map((_, i) => sum(streams.map(s => s.potential[i])) + sum(propOther.map(o => o.m[i]))));
    const wf = waterfall(lev, d.waterfall);

    const checks = [
      { name: 'Sources equal uses', ok: Math.abs(sum(sources.map(s => s.v)) - totalUses) < 0.5 },
      { name: 'Loan within sizing tests', ok: !on || D.sizing !== 'manual' || loan <= maxLoan + 0.5, detail: D.sizing === 'manual' && loan > maxLoan ? 'Manual loan exceeds the binding test' : '' },
      { name: 'Loan balance rolls each month', ok: open.every((o, i) => Math.abs(o - principal[i] - close[i]) < 0.01) },
      { name: 'Waterfall distributes all cash', ok: wf.tieGap < 0.5 },
      { name: 'Occupancy between 0 and 100%', ok: occ.every(o => o >= -1e-9 && o <= 1 + 1e-9) },
      { name: 'Leased area within property area', ok: !ctx.sf || leaseSf <= ctx.sf + 0.5, detail: leaseSf > ctx.sf ? 'Rent roll SF exceeds property SF' : '' },
      { name: 'Equity is positive', ok: equity > 0 },
      { name: 'Returns solve', ok: lIrr != null && uIrr != null },
      { name: 'Scenario is valid', ok: ['base', 'downside', 'upside'].includes(scenario || 'base') }
    ];

    return {
      deal: d, scenario: scenario || 'base', start, years, H, N, ctx,
      streams, propOther, expLines, capLines,
      m: { egi, opex, noi, reserves, capital, cfbd, ds, interest, principal, balance: close, occ },
      y: { egi: annual(egi, years + 1), opex: annual(opex, years + 1), noi: noiY, capital: annual(capital, years), cfbd: annual(cfbd, years), ds: dsY, cfad: cfadY },
      debt: { on, loan, binding, tests, maxLoan, rate, amortYears: am, ioMonths: io, fee, constant, balanceAtExit: bal, dscr1: dsY[0] ? noiY[0] / dsY[0] : null, minDscr: dsY.length && dsY.every(x => x > 0) ? Math.min(...dsY.map((x, y) => noiY[y] / x)) : null, debtYield1: loan ? noi1 / loan : null, ltv: price ? loan / price : 0 },
      exit: { fwdNoi, capRate, value: exitValue, sellCosts, netSale, balance: bal, toEquity: netSale - bal },
      su: { uses, sources, totalUses, equity, closing },
      flows: { unlev, lev },
      returns: { unlevIrr: uIrr, levIrr: lIrr, unlevEm: inv(unlev) ? out(unlev) / inv(unlev) : 0, levEm: inv(lev) ? out(lev) / inv(lev) : 0, levProfit, unlevProfit, peakEquity: peak, goingInCap: goingIn, yieldOnCost: allIn ? fwdNoi / allIn : 0, avgCoc: equity > 0 ? sum(cfadY) / years / equity : 0, coc1: equity > 0 ? cfadY[0] / equity : 0, noi1, allIn },
      attribution, waterfall: wf, checks,
      breakevenOcc: potential1 ? (sum(opex.slice(0, 12)) + sum(ds.slice(0, 12))) / potential1 : null
    };
  }

  // ---------- analysis: sensitivities, max bid, breakevens ----------
  function bisect(f, lo, hi, target, decreasing, it = 40) {
    for (let k = 0; k < it; k++) {
      const mid = (lo + hi) / 2, v = f(mid);
      if (v == null) { hi = mid; continue; }
      if ((v > target) === decreasing) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  function analyze(deal, scenario) {
    const r = core(deal, scenario);
    const levered = r.debt.on && r.debt.loan > 0;
    const pick = x => levered ? x.returns.levIrr : x.returns.unlevIrr;
    const sd = scenario && scenario !== 'base' ? num(((deal.scenarios || {})[scenario] || {}).exitCap) : 0;
    const price = r.ctx.price, cap = r.exit.capRate - sd;
    const hurdle = num(deal.hurdle, levered ? 0.15 : 0.08);
    const priceSteps = [-0.1, -0.05, 0, 0.05, 0.1], capSteps = [-0.005, -0.0025, 0, 0.0025, 0.005], gSteps = [-0.02, -0.01, 0, 0.01, 0.02];
    const grid1 = { rows: capSteps.map(c => cap + c + sd), cols: priceSteps.map(p => price * (1 + p)), v: capSteps.map(c => priceSteps.map(p => pick(core(deal, scenario, { exitCap: cap + c, price: price * (1 + p) })))) };
    const grid2 = { rows: capSteps.map(c => cap + c + sd), cols: gSteps, v: capSteps.map(c => gSteps.map(g => pick(core(deal, scenario, { exitCap: cap + c, growth: g })))) };
    let maxBid = null;
    if (price > 0) {
      const f = p => pick(core(deal, scenario, { price: p }));
      const lo = price * 0.2, hi = price * 3;
      const fl = f(lo), fh = f(hi);
      if (fl != null && fl >= hurdle && (fh == null || fh <= hurdle)) maxBid = bisect(f, lo, hi, hurdle, true, 36);
    }
    let beCap = null;
    {
      const f = c => { const x = core(deal, scenario, { exitCap: c }); return levered ? x.returns.levEm : x.returns.unlevEm; };
      if (f(0.01) > 1 && f(0.5) < 1) beCap = bisect(f, 0.01, 0.5, 1, true, 36); else if (f(0.5) >= 1) beCap = Infinity;
    }
    r.analysis = { grid1, grid2, maxBid, hurdle, breakevenExitCap: beCap, levered, metric: levered ? 'Levered IRR' : 'Unlevered IRR' };
    return r;
  }

  return { run: analyze, core, irr, waterfall, monthIndex, addMonths, gf, annual, DEFAULT_MLA, version: '1.0.0' };
});
