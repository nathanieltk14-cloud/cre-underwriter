"""Independent recompute of headline numbers, written separately from engine.cjs.

1. Net lease sample, built from scratch: unlevered IRR, DSCR loan size, levered IRR.
2. JV waterfall on the multifamily sample's levered flows: LP and GP IRR.

Expected values are what engine.cjs produced for the same inputs. Run:
  python tests/independent_check.py
"""
import json, math, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent


def irr_monthly(cf):
    def npv(r):
        return sum(c / (1 + r) ** t for t, c in enumerate(cf))
    lo, hi = -0.5, 0.5
    for _ in range(200):
        mid = (lo + hi) / 2
        if npv(mid) > 0:
            lo = mid
        else:
            hi = mid
    return (1 + (lo + hi) / 2) ** 12 - 1


def net_lease():
    d = json.loads((ROOT / "tests" / "net_lease_fixture.json").read_text())
    price = d["acquisition"]["price"]
    closing = price * d["acquisition"]["closingPct"]
    hold = d["analysis"]["holdYears"] * 12
    annual_rent = d["streams"][0]["leases"][0]["annualRent"]
    # lease starts Nov 2026, analysis Jan 2027: anniversaries of a 5-year bump fall in Nov 2031 (month 58), Nov 2036 (118)
    def rent(m):
        bumps = (m + 2) // 60
        return annual_rent * 1.1 ** bumps / 12
    def admin(m):  # only non-recoverable cost; taxes and insurance pass through 100%
        return 1500 * 1.03 ** (m // 12) / 12
    noi = [rent(m) - admin(m) for m in range(hold + 12)]
    exit_value = sum(noi[hold:hold + 12]) / d["exit"]["capRate"]
    net_sale = exit_value * (1 - d["exit"]["sellingPct"])
    unlev = [-(price + closing)] + noi[:hold]
    unlev[-1] += net_sale
    # loan: lower of 60% LTV and 1.30x DSCR on year-1 NOI, 25-year amortization at 6.25%
    D = d["debt"]
    r = D["rate"] / 12
    pmt = r / (1 - (1 + r) ** -(D["amortYears"] * 12))
    noi1 = sum(noi[:12])
    loan = min(D["ltv"] * price, noi1 / (D["dscr"] * 12 * pmt))
    pay = loan * pmt
    bal, lev = loan, [-(price + closing + D["feePct"] * loan - loan)]
    for m in range(hold):
        i = bal * r
        bal -= pay - i
        lev.append(noi[m] - pay)
    lev[-1] += net_sale - bal
    return {"unlev_irr": irr_monthly(unlev), "loan": loan, "lev_irr": irr_monthly(lev)}


def waterfall(flows, lp_share, tiers):
    """Tiers: list of (hurdle or None, promote). LP hurdle accounts compound monthly."""
    owed = [0.0 for _ in tiers]
    lp, gp = [], []
    for t, c in enumerate(flows):
        if t:
            owed = [o * (1 + h) ** (1 / 12) if h is not None else 0 for o, (h, _) in zip(owed, tiers)]
        if c < 0:
            lp.append(c * lp_share); gp.append(c * (1 - lp_share))
            owed = [o - c * lp_share if h is not None else 0 for o, (h, _) in zip(owed, tiers)]
            continue
        left, to_lp, to_gp = c, 0.0, 0.0
        for k, (h, promote) in enumerate(tiers):
            if left <= 0:
                break
            lp_cut = (1 - promote) * lp_share
            amt = left if h is None else min(left, max(0.0, owed[k]) / lp_cut)
            to_lp += amt * lp_cut; to_gp += amt * (1 - lp_cut); left -= amt
            owed = [max(0.0, o - amt * lp_cut) if hh is not None else 0 for o, (hh, _) in zip(owed, tiers)]
        lp.append(to_lp); gp.append(to_gp)
    return irr_monthly(lp), irr_monthly(gp)


def main():
    nl = net_lease()
    engine = {"unlev_irr": 0.06474864270693637, "loan": 1132074.4851039832, "lev_irr": 0.06381321707813958}
    ok = True
    for k, v in nl.items():
        diff = abs(v - engine[k])
        tol = 1.0 if k == "loan" else 1e-6
        ok &= diff <= tol
        print(f"net lease {k:10s} python {v:,.6f}  engine {engine[k]:,.6f}  {'OK' if diff <= tol else 'MISMATCH'}")

    mf_flows = json.loads((ROOT / "tests" / "multifamily_lev_flows.json").read_text())
    lp_irr, gp_irr = waterfall(mf_flows, 0.9, [(0.08, 0), (0.12, 0.2), (0.15, 0.3), (None, 0.4)])
    for name, v, e in [("LP IRR", lp_irr, 0.14515734286221593), ("GP IRR", gp_irr, 0.29018172347654514)]:
        diff = abs(v - e)
        ok &= diff < 1e-4
        print(f"waterfall {name:7s}    python {v:.6f}  engine {e:.6f}  {'OK' if diff < 1e-4 else 'MISMATCH'}")
    print("ALL OK" if ok else "SOME CHECKS FAILED")


if __name__ == "__main__":
    main()
