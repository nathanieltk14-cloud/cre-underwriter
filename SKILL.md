---
name: cre-underwriter
description: Underwrite any commercial real estate deal (multifamily, office, retail, industrial, single-tenant net lease, self-storage, hotel, mixed-use, medical office, student or seniors housing) and hand back an interactive underwriting app with live pro forma, levered and unlevered IRR, debt sizing, JV waterfall, sensitivity grids, maximum bid and checks. Use it whenever someone shares an offering memorandum, rent roll, T-12, broker package or deal terms and wants returns, a bid, a pencil, a pro forma or an underwriting model, or says "underwrite this", "run the numbers", "what's this worth", "max price at a 15%", or "build me a model", even if they never say "skill" or "app".
---

# CRE underwriter

One engine, any asset class. Revenue is built where income is earned (leases, unit mix, or hotel drivers) and everything below revenue is shared: expenses, capital, debt, exit, returns, waterfall, sensitivities and checks. The deliverable is a single HTML file the user can open, edit and share. Nothing to install.

## Files

| Path | What it is |
|------|------------|
| `reference/deal-schema.md` | Every field of the deal file. Read it before writing one. |
| `samples/*.json` | One worked deal per asset class. Start from the closest one. |
| `scripts/build.py` | Builds the app: `python scripts/build.py deal.json -o out.html` |
| `scripts/run.cjs` | Prints headline results as JSON: `node scripts/run.cjs deal.json [base\|downside\|upside]` |
| `engine/engine.cjs` | The model. Pure JavaScript, also embedded in the app. |
| `dist/cre-underwriter.html` | The app with only the samples, for people who want to play. |

## Workflow

1. **Get the facts.** Read what the user gave you: OM, rent roll, T-12, unit mix, STR report, term sheet, LOI, or numbers typed in chat. Note the asking price, property size (SF, units or keys), and the analysis start month.

2. **Pick the revenue stream(s).**
   - Office, medical office, retail, industrial, net lease, life science, data center: `leases` stream, one row per lease plus one per vacant suite.
   - Multifamily, student, seniors, manufactured housing, single-family rental, self-storage: `units` stream, one row per unit type.
   - Hotels: `hotel` stream.
   - Mixed-use: one stream per income type in the same deal.

3. **Write the deal file.** Copy the closest sample from `samples/`, then replace every number with the deal's. Follow `reference/deal-schema.md` exactly: rates are decimals (5.5% is `0.055`), lease rent is $/SF per year, unit rent is $ per month, dates are `YYYY-MM`.
   - Use what the documents say. Where they are silent, fill from market convention and record it in `notes` with source `Assumed`.
   - Do not carry a broker pro forma into the base case. Underwrite in-place income, and model upside as a plan (renovations, lease-up, rollover to market).
   - Property tax: if the jurisdiction reassesses on sale, use basis `pct_price`.
   - Reserves go in `capital.reserves`, never in `expenses`.
   - Replace real tenant names with descriptive placeholders ("Regional grocer") unless the user asks to keep them.
   - Set `hurdle` to the user's target IRR. Ask once if it matters and was not given. The default is 15% levered, or 8% unlevered when there is no loan.

4. **Check the numbers before building.** If Node is available, run `node scripts/run.cjs deal.json` and `node scripts/run.cjs deal.json downside`. Look at:
   - every check is OK
   - year-1 NOI and going-in cap rate match the T-12 and rent roll, or the gap is explained
   - the binding debt test makes sense, and downside DSCR stays above 1.0x
   - whether cap-rate compression supplies most of the profit (the output flags it)

   Fix the deal file and run again until it is right. Without Node, build the app and read the numbers off it.

5. **Build the app.** Run `python scripts/build.py deal.json -o <output folder>/<deal-name>-underwriting.html`. Save it where the user can open it: `/mnt/user-data/outputs/` in Claude.ai, or the working folder in Claude Code. Then give them the file. The page runs without a server and works offline, apart from its web font.

6. **Report in a few lines,** base and downside:
   - What is it worth: max price at the hurdle vs the ask
   - How much debt: loan, binding test, DSCR
   - What we earn: levered and unlevered IRR, multiple, LP net IRR
   - What has to go right: the top drivers, and the share of profit from cap-rate movement
   - What if it doesn't: downside IRR, breakeven occupancy, the exit cap that returns equity
   - How much cash and when: equity, peak equity
   - Every `Assumed` input

   Call it a draft for a qualified professional to review, not investment advice.

## Using the app

- Sample chips load a worked deal for each asset class.
- Every input is editable: rent roll, unit mix, leasing profiles, expenses, capital, debt, exit, waterfall and scenario deltas. Results update as you type.
- Base, Downside and Upside switch the whole model.
- **Deal file** shows the deal as JSON, to copy, save, send to someone, or paste a new deal in.
- **Copy to Excel** puts the annual pro forma on the clipboard as tab-separated values, ready to paste.
- Edits are kept in the browser. Undo works with the button or Ctrl+Z.

## Method notes

- Monthly periods. Growth steps once a year. IRR is computed on monthly flows and annualized.
- Lease rollover uses ARGUS-style blending: the renewal probability weights downtime, free rent, TI and commissions between the renew and new-tenant terms. Recoveries can be NNN, base-year stop, or gross. Management fees are not recoverable.
- In a unit mix, loss to lease closes as units turn over. Renovated units earn market rent plus the premium once they come back online.
- The loan is the lowest of the LTV, LTC, DSCR and debt-yield tests, sized on year-1 NOI after reserves. Interest-only first, then amortizing.
- The exit is valued on the NOI for the year after the sale.
- The waterfall uses IRR hurdles on the LP's capital, compounded monthly. Each tier has a GP promote.

## Limits to state when they matter

The engine does not cover floating-rate debt or hedges, refinancing, mezzanine or preferred equity, construction loans and draw schedules, for-sale or condo absorption, percentage rent, expense gross-ups, asset management fees in the waterfall, or income taxes. For these, model the closest approximation, say so plainly, and suggest a full Excel model.
