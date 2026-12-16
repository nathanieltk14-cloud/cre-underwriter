# CRE underwriter, a Claude skill

Underwrite any commercial real estate deal and get back an interactive model you can edit and share. It covers multifamily, office, retail, industrial, net lease, self-storage, hotels and mixed-use.

Give Claude an offering memorandum, a rent roll, a T-12 or just the deal terms, and say "underwrite this". Claude writes the deal file, checks the numbers, and hands you an app with:

- a live pro forma (monthly model, annual view)
- levered and unlevered IRR, equity multiple and profit
- loan sizing on LTV, LTC, DSCR and debt yield, with the binding test marked
- a JV waterfall with IRR hurdles and promote, showing LP and GP returns
- sensitivity heat maps, maximum price at your target IRR, and breakevens
- lease rollover, unit mix and hotel detail
- Base, Downside and Upside cases, plus checks that the model ties

## Install

**Claude.ai or the Claude desktop app:** Settings → Capabilities → Skills → Upload skill, then choose `cre-underwriter.zip`. Code execution must be on.

**Claude Code:** unzip into `~/.claude/skills/`, so the path is `~/.claude/skills/cre-underwriter/SKILL.md`.

## Just want to play?

Open `dist/cre-underwriter.html` in any browser. It has a sample deal for each asset class, and every input is editable.

## Good to know

The model is a draft for a qualified professional to review, not investment advice. The sample deals use invented numbers. See the limits section of `SKILL.md` for what the engine does not model yet.
