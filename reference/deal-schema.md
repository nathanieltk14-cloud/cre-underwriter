# Deal file schema

One JSON object per deal. All rates are decimals (`0.055` is 5.5%). Dates are `YYYY-MM`. Month numbers count from 0, the first month of the analysis. Omitted fields take the defaults shown.

## Top level

| Field | Type | Meaning |
|-------|------|---------|
| `id` | string | Short slug, used to keep the user's edits in their browser |
| `name` | string | Deal name shown in the app |
| `assetClass` | string | `multifamily`, `office`, `medical_office`, `retail`, `industrial`, `net_lease`, `self_storage`, `hotel`, `mixed_use`, `student`, `senior`, `mhc`, `life_science`, `data_center`, `other`. Sets labels and price-per-unit basis only |
| `property` | object | `sf` (total rentable area, used for $/SF expenses and pro rata shares), `units`, `keys`, `yearBuilt`, `otherIncome` (list, below) |
| `analysis` | object | `start` (`YYYY-MM`, default `2027-01`), `holdYears` (default 5) |
| `acquisition` | object | `price`, `closingPct` (default 0.02), `closingFixed` ($) |
| `streams` | list | One or more revenue streams (below). Required |
| `expenses` | list | Operating expenses (below) |
| `capital` | object | `reserves` and `items` (below) |
| `debt` | object | Senior loan (below) |
| `exit` | object | `capRate` (default 0.065), `sellingPct` (default 0.02) |
| `waterfall` | object | JV split (below) |
| `hurdle` | number | Target IRR for the maximum bid. Default 0.15 levered, 0.08 unlevered |
| `scenarios` | object | `downside` and `upside`, each with deltas (below) |
| `notes` | list | `{ "item": "...", "source": "..." }`. Use source `Assumed` for anything not in the documents |

## Streams

### `leases`: lease by lease

```json
{ "type": "leases", "name": "Retail", "vacancy": 0.03, "creditLoss": 0.01,
  "mla": { "default": { ... }, "anchor": { ... } },
  "leases": [ { "tenant": "Regional grocer", "sf": 48000, "start": "2014-06", "end": "2034-05",
                "rent": 13.75, "bump": 0.10, "bumpEvery": 5, "recovery": "nnn", "mla": "anchor" },
              { "tenant": "Vacant", "sf": 4300, "leaseUp": 9 } ] }
```

| Lease field | Meaning |
|-------------|---------|
| `tenant` | Name, or `Vacant` for empty space |
| `sf` | Area |
| `start`, `end` | Lease dates. `end` is the last month of the lease. Leave `end` out for vacant space |
| `rent` | Rent in effect at the analysis start, $/SF per year. Or give `annualRent` in $ |
| `bump`, `bumpEvery` | Increase of `bump` every `bumpEvery` years on the lease anniversary (default 1 year) |
| `steps` | Optional fixed schedule: `[{ "date": "2029-06", "rent": 24.5 }]`. Overrides `bump` |
| `recovery` | `nnn` (pro rata share of recoverable expenses), `stop` (share above `stop` $/SF), `gross` (none) |
| `stop` | Expense stop in $/SF per year, for `stop` leases |
| `free` | Months of free rent still to run from the analysis start |
| `mla` | Name of the leasing profile used when this lease rolls. Default `default` |
| `leaseUp` | For vacant space: months from the start until a new lease begins. Default: the profile's downtime |

Leasing profile (`mla`) fields, used for vacant space and every rollover: `market` ($/SF/yr at the start), `growth`, `renew` (probability), `term` (months), `down` (months of downtime for a new tenant), `freeNew`, `freeRenew` (months), `tiNew`, `tiRenew` ($/SF), `lcNew`, `lcRenew` (share of total base rent over the term), `bump`, `bumpEvery` (years), `recovery`. Renewal probability blends the renew and new-tenant terms.

A pro rata share is the lease's SF divided by `property.sf`. In a mixed-use building, the other uses carry the rest of the recoverable expenses.

### `units`: unit mix

```json
{ "type": "units", "name": "Apartments", "growth": [0.035, 0.03], "turnover": 0.5,
  "vacancy": 0.05, "concessions": 0.01, "badDebt": 0.01,
  "leaseUp": { "startOcc": 0.6, "months": 12 },
  "renoStart": 2, "renoPace": 4, "renoDown": 1,
  "units": [ { "type": "2BR / 2BA", "count": 110, "sf": 980, "rent": 1925, "market": 2050,
               "renoCount": 55, "renoCost": 15500, "renoPremium": 195 } ],
  "otherIncome": [ { "name": "Utility reimbursement", "perUnit": 55, "growth": 0.03 } ] }
```

- `rent` is the in-place average and `market` is the market rent, both $ per unit per month. Loss to lease closes as units turn over at the annual `turnover` rate.
- `growth` is one rate, or a list of rates by year where the last one carries forward.
- `leaseUp` is optional. Occupancy rises in a straight line from `startOcc` to stabilized over `months`.
- Renovations start in month `renoStart`, `renoPace` units per month across all types in order. Each unit is offline for `renoDown` months, then earns market rent plus `renoPremium`. Cost is `renoCost` per unit.
- `otherIncome.perUnit` is $ per occupied unit per month.
- For self-storage, a row is a unit size, `rent` is the in-place rent, and `market` is the street rate.

### `hotel`: operating drivers

```json
{ "type": "hotel", "keys": 165, "occupancy": [0.71, 0.73, 0.75], "adr": 172, "adrGrowth": 0.035,
  "roomsCostPct": 0.24,
  "departments": [ { "name": "Food and beverage", "pctRooms": 0.06, "costPct": 0.75 } ] }
```

Rooms revenue is keys × occupancy × ADR × days in the month. Each department earns `pctRooms` of rooms revenue and costs `costPct` of its own revenue. Put undistributed costs, franchise fees and the management fee in `expenses` as `pct_egi`, and the FF&E reserve in `capital.reserves` as `pct_egi`.

## Expenses

```json
{ "name": "Real estate taxes", "amount": 3.8, "basis": "psf", "growth": 0.03, "recoverable": true }
```

| Basis | `amount` means |
|-------|----------------|
| `annual` | $ per year |
| `psf` | $ per SF of `property.sf` per year |
| `per_unit` | $ per unit (or key) per year |
| `pct_egi` | Share of effective gross income. Use it for management fees and hotel undistributed costs. Never recoverable |
| `pct_price` | Share of the purchase price per year. Use it for property tax reassessed on sale |

`growth` defaults to 0.03 a year. `recoverable: true` puts the expense in the pool that `nnn` and `stop` leases reimburse.

`property.otherIncome` takes the same shape, with basis `annual`, `psf` or `per_unit`. Use it for parking, signage or a cell tower.

## Capital

```json
"capital": { "reserves": { "basis": "per_unit", "amount": 300, "growth": 0.03 },
             "items": [ { "name": "Roof replacement", "amount": 650000, "month": 6 } ] }
```

Reserves sit below NOI, with basis `annual`, `psf`, `per_unit` or `pct_egi`. Items fall in their month, or give `date` as `YYYY-MM`. TI, leasing commissions and unit renovations come from the streams.

## Debt

```json
"debt": { "on": true, "sizing": "auto", "ltv": 0.65, "ltc": 0, "dscr": 1.25, "debtYield": 0.075,
          "rate": 0.0585, "amortYears": 30, "ioMonths": 24, "feePct": 0.01 }
```

With `sizing: "auto"`, the loan is the lowest of the tests you set (leave a test out or at 0 to skip it). Tests use year-1 NOI after reserves. With `sizing: "manual"`, `amount` fixes the loan, and the checks flag it if it exceeds a test. `amortYears: 0` means interest only for the whole term. `on: false` gives an all-cash deal.

## Waterfall

```json
"waterfall": { "lpShare": 0.9, "tiers": [ { "hurdle": 0.08, "promote": 0 },
                                          { "hurdle": 0.12, "promote": 0.2 },
                                          { "hurdle": null, "promote": 0.3 } ] }
```

Cash goes to each tier until the LP reaches that tier's IRR hurdle, compounded monthly. Inside a tier the GP takes `promote`, and the rest is split by equity share. A tier with `hurdle: null` takes everything left over.

## Scenarios

```json
"scenarios": { "downside": { "rentGrowth": -0.015, "vacancy": 0.03, "exitCap": 0.005, "rate": 0.0075, "expenseGrowth": 0.01 },
               "upside": { "rentGrowth": 0.01, "vacancy": -0.01, "exitCap": -0.0025 } }
```

Each delta is added to the base case. `rentGrowth` applies to market rents, unit rents and ADR. `vacancy` adds to the vacancy rates and lowers hotel occupancy. `exitCap` and `rate` add to the exit cap rate and the loan rate. `expenseGrowth` adds to every expense growth rate.
