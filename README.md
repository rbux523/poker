# Hold'em Coach — Interactive Texas Hold'em Poker Trainer

A static, zero-dependency, browser-native 6-player No-Limit Texas Hold'em simulator and post-hand coaching tool built specifically for improving decision-making in casual, loose-passive home games with friends.

## Features

- **6-Player No-Limit Texas Hold'em Table:** Full preflop through showdown gameplay with a rotating dealer button, blinds, minimum-raise enforcement, short all-in non-reopening rules, side pots, split pots (with clockwise odd-chip distribution), and strict chip conservation.
- **Unbiased Randomness:** Uses Web Crypto (`crypto.getRandomValues` with rejection sampling) + Fisher-Yates shuffle for live play, and a deterministic seeded PRNG (`Mulberry32`) for automated testing and debugging.
- **Realistic Loose-Passive Home-Game Opponents:** Five individualized opponents (*Marcus*, *Devon*, *Tessa*, *Priya*, and *Sam*) with 10 configurable tendency sliders each, plus 5 table presets (*Casual Home Game*, *Extremely Loose-Passive*, *Balanced Recreational*, *Tight-Aggressive*, and *Custom*). Bots never see other players' hole cards or future community cards.
- **Post-Hand Coaching & Review (Non-Results-Oriented):** Zero spoilers during play. After each hand concludes, every decision is reviewed chronologically using an immutable snapshot captured at the exact moment you acted—never judging decisions by undealt cards or opponents' revealed hands.
- **Poker Math & Non-Blocking Equity Worker:** Exact pot odds, required equity, clean vs. dirty out discounting, overlapping combo-draw accounting, Rule of 4 and 2 notes, SPR, and asynchronous Web Worker Monte Carlo range equity.
- **Multiple Training Modes:**
  - Full 6-handed game (unbiased random dealing)
  - Starting-Hand Trainer (30-hand random preflop sessions)
  - Postflop Trainer (flops, turns, and rivers from coherent simulated preflop action)
  - Mistake Review (blind replay of past recorded mistakes stored in LocalStorage)
  - 9 Curated Focused Drills (strictly separate from the randomized full-game table)
- **Progress Tracking & Reference Charts:** Session vs. lifetime statistics comparing your actual preflop fold rate against the recommended fold rate for the exact hands and positions you faced (never a fixed universal fold target), plus an interactive 13×13 starting-hand matrix, hand rankings, drawing odds, pot odds table, glossary, and direct links to supporting strategy sources.

## Run Locally

This is a plain static HTML5/CSS/JS site with no npm dependencies or build step. Start any local HTTP server from the repository root so ES modules and Web Workers load cleanly:

```sh
python3 -m http.server 8765
```

Then open <http://localhost:8765> in your browser.

## Deploy on GitHub Pages

All asset and module paths are relative (`./styles.css`, `./js/app.js`, `new URL('./equity-worker.js', import.meta.url)`), so the repository deploys directly via GitHub Pages from the `main` branch root—whether served under a repository subpath (e.g., `https://<user>.github.io/poker/`) or a custom domain (`CNAME`).

## Automated Tests

Tests use Node.js's built-in `node:test` runner with zero external packages:

```sh
node --test tests/poker.test.mjs
```

Coverage includes deck uniqueness, shuffle fairness and seeded reproducibility, hand ranking and tie-breaking (Ace-low wheel straights, full houses, flushes, board-only hands), side pots, split pots and odd-chip rules, short all-in betting reopening rules, 100-hand full-table chip conservation, pot odds and dirty-out math, information-leakage prevention, reproducible coaching scenarios, statistics, and LocalStorage persistence.

## Architecture

```text
.
├── index.html            # Application shell, 6-seat table, action dock, review & secondary views
├── styles.css            # Independent "Clubroom Felt & Brass" desktop & iPhone-responsive styling
├── favicon.svg           # Vector spade emblem
├── avatars.json          # Character avatar manifest (158 SVGs randomly assigned to opponents each session)
├── SVG/                  # Character avatar SVG portraits
├── js/
│   ├── deck.js           # 52-card deck, notation helpers, crypto & seeded Fisher-Yates shuffle
│   ├── evaluator.js      # Best 5-of-7 evaluator, made-hand classifier, draw/dirty-out & board texture analyzer
│   ├── pots.js           # Main pot, side pot, split pot, and clockwise odd-chip distribution
│   ├── engine.js         # 6-handed NLHE state machine, legal actions, short all-in rules, leak-free snapshots
│   ├── equity.js         # Pot odds, preflop strength scoring, public-range Monte Carlo & revealed-hand curiosity math
│   ├── equity-worker.js  # Web Worker running Monte Carlo equity off the main UI thread
│   ├── opponents.js      # 5 default home-game profiles, 5 table presets, and leak-free bot AI
│   ├── sources.js        # Registry of official rules, strategy articles, and supplemental discussions
│   ├── coaching.js       # Source-linked heuristic coaching engine (preflop & postflop)
│   ├── stats.js          # Session/lifetime statistics, contextual fold benchmarks, leak summary & trends
│   ├── storage.js        # Versioned LocalStorage persistence (holdem-coach-state-v1)
│   ├── trainers.js       # Preflop trainer, coherent postflop trainer, and 9 focused drill packs
│   ├── reference.js      # 13×13 matrix generator (synced with coaching.js) and strategy reference tables
│   ├── ui.js             # DOM rendering for table, cards, reviews, stats, charts, and settings modal
│   └── app.js            # Main browser controller, animations, Web Worker bridge, and mode routing
└── tests/
    └── poker.test.mjs    # Comprehensive zero-dependency automated test suite
```

## Strategy Sources & Coaching Engine Mapping

> **Implementation Assumption — Heuristic Training Engine:**
> The coaching module (`js/coaching.js`) is a **configurable heuristic training engine**, not a solved Game Theory Optimal (GTO) poker solver. It never fabricates solver EV losses or confidence percentages, accepts multiple reasonable actions in close spots, and explicitly highlights strategy debates where reputable sources emphasize different tradeoffs.

| Coaching Rule Area | Key Heuristic Behavior | Supporting Sources |
|---|---|---|
| **Official NLHE Rules** | Turn order, blinds, min raises, short all-ins, side pots, best 5-of-7 showdown | [PokerStars Learn — Texas Hold'em Rules](https://www.pokerstars.com/poker/learn/lesson/texas-holdem-rules/), [PokerStars — Texas Hold'em](https://www.pokerstars.com/poker/games/texas-holdem/) |
| **Position-Dependent Opening (7-Handed)** | Tighter UTG/LJ than 6-max; raise-or-fold first-in instead of open-limping; wider CO/BTN | [Upswing Poker — 6-Max Strategy](https://upswingpoker.com/6-handed-max-poker-strategy/), [Upswing Poker — 10 Quick Tips](https://upswingpoker.com/quick-poker-tips-texas-holdem/) |
| **Handling Loose-Passive & Multiple Limpers** | Isolate 1 limper ~4 BB; tighten to linear value vs multiple limpers (~3 + 1 BB/limper); fold dominated offsuit hands (`A6o`); selective deep-stack late-position overlimping (`65s`, small pairs) with reverse-implied-odds warning | [GTO Wizard — Loose-Passive Limpers](https://blog.gtowizard.com/how-to-handle-loose-passive-limpers/), [Upswing Poker — vs Multiple Limpers](https://upswingpoker.com/vs-multiple-limpers/), [Upswing Poker — Multiway Preflop Leaks](https://upswingpoker.com/multiway-pot-preflop-squeezing-leaks/), [r/Poker_Theory](https://www.reddit.com/r/Poker_Theory/comments/1jnhqzx/), [r/poker (low suited connectors)](https://www.reddit.com/r/poker/comments/18y2age/), [r/poker (passive limping tables)](https://www.reddit.com/r/poker/comments/1cuyxmg/), [r/poker (live limping)](https://www.reddit.com/r/poker/comments/13glp32/) |
| **Beating Calling Stations & Passive Tables** | Cut bluffs drastically; bet strong hands and thin value relentlessly; fold vulnerable one-pair hands when passive opponents wake up with raises | [Upswing Poker — How to Beat Calling Stations](https://upswingpoker.com/calling-stations-poker-strategy/), [Upswing Poker — Passive Poker Tables](https://upswingpoker.com/passive-poker-tables-strategy/) |
| **Multiway Postflop Play** | Downgrade one-pair hands (especially top pair weak kicker) multiway; check medium pairs for pot control; smaller protective bets; take free cards with draws | [GTO Wizard — 10 Tips for Multiway Pots](https://blog.gtowizard.com/10-tips-multiway-pots-in-poker/), [GTO Wizard — IP vs Two Callers](https://blog.gtowizard.com/playing-in-position-against-two-callers/) |
| **Pot Odds, Outs & Rule of 4 and 2** | Exact `toCall / (pot + toCall)` required equity; clean vs. dirty out discounting; overlapping out deduplication; Rule of 4 & 2 labeled as approximation (flop call does not guarantee free river) | [PokerStars Learn — Pot Odds](https://www.pokerstars.com/poker/learn/lesson/pot-odds/), [PokerStars Learn — Calculating Outs](https://www.pokerstars.com/poker/learn/lesson/calculating-outs/) |

## Data Persistence

Settings, custom opponent profiles, session/lifetime statistics, and the Mistake Review bank are stored exclusively in browser `localStorage` under `holdem-coach-state-v1`. Clearing browser site data or using the in-app reset buttons clears saved data.
