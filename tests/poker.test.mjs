/**
 * Comprehensive zero-dependency automated test suite using Node built-in node:test.
 * Run with: node --test tests/poker.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDeck,
  createShuffledDeck,
  createSeededRng,
  parseCards,
  getHandNotation,
  formatMoney
} from '../js/deck.js';
import {
  evaluateBestHand,
  evaluateScoreFast,
  classifyMadeHand,
  analyzeDraws,
  analyzeBoardTexture
} from '../js/evaluator.js';
import { calculateSidePots, resolveShowdown } from '../js/pots.js';
import {
  createTableState,
  startNewHand,
  getLegalActions,
  applyAction,
  getPublicTableView
} from '../js/engine.js';
import { calculatePotOdds, estimateRangeEquity, estimateValueBetMetrics, calculateBroadcastOdds } from '../js/equity.js';
import { TABLE_PRESETS, chooseOpponentAction, assignRandomAvatars, assignRandomTableAvatars } from '../js/opponents.js';
import { evaluateDecision } from '../js/coaching.js';
import { createInitialStatsState, recordCompletedHand, summarizeStats, attachHandLogEquities } from '../js/stats.js';
import {
  loadPersistedState,
  savePersistedState,
  createDefaultPersistedState,
  resetSessionStats,
  clearActiveGame
} from '../js/storage.js';
import { FOCUSED_DRILLS, buildCuratedScenario, gradeDrillAction, generatePreflopDrillScenario, generatePostflopDrillScenario } from '../js/trainers.js';
import { breakdownChips, collectPlayedChips, buildAiHandSummary, buildAiSessionSummary, renderBroadcastOddsHtml } from '../js/ui.js';

function make6Players(stacks = [200, 200, 200, 200, 200, 200]) {
  const opps = TABLE_PRESETS.casual_home.opponents();
  return [
    { id: 'hero', name: 'You', isHuman: true, archetype: 'Hero', profile: null, stack: stacks[0] },
    ...opps.map((o, i) => ({ ...o, isHuman: false, stack: stacks[i + 1] }))
  ];
}

/* ============================================================================
 * 1. DECK & RANDOMIZATION
 * ========================================================================== */

test('Deck has 52 unique cards and shuffled decks never duplicate or drop cards', () => {
  const base = createDeck();
  assert.equal(base.length, 52);
  assert.equal(new Set(base.map((c) => c.code)).size, 52);

  for (let i = 0; i < 20; i++) {
    const shuffled = createShuffledDeck();
    assert.equal(shuffled.length, 52);
    assert.equal(new Set(shuffled.map((c) => c.code)).size, 52);
  }
});

test('Seeded PRNG produces identical shuffles while unbiased shuffles distribute top cards fairly', () => {
  const s1 = createShuffledDeck(createSeededRng(42)).map((c) => c.code);
  const s2 = createShuffledDeck(createSeededRng(42)).map((c) => c.code);
  const s3 = createShuffledDeck(createSeededRng(99)).map((c) => c.code);
  assert.deepEqual(s1, s2);
  assert.notDeepEqual(s1, s3);

  // Chi-square sanity check on suit distribution of top card over 2,000 unbiased shuffles
  const suitCounts = { s: 0, h: 0, d: 0, c: 0 };
  for (let i = 0; i < 2000; i++) {
    suitCounts[createShuffledDeck()[0].suit]++;
  }
  for (const s of ['s', 'h', 'd', 'c']) {
    assert.ok(suitCounts[s] > 410 && suitCounts[s] < 590, `Suit ${s} count ${suitCounts[s]} looks biased`);
  }
});

/* ============================================================================
 * 2. HAND RANKINGS, TIE-BREAKERS & BEST 5-FROM-7 SELECTION
 * ========================================================================== */

test('Hand ranking hierarchy, Ace-low straight, full house, and flush tie-breakers', () => {
  const royal = evaluateBestHand(parseCards('As Ks Qs Js Ts 2d 3c'));
  const sf9 = evaluateBestHand(parseCards('9h 8h 7h 6h 5h As Kd'));
  const quads = evaluateBestHand(parseCards('Qs Qh Qd Qc As 2d 3c'));
  const fhKingsOverTwos = evaluateBestHand(parseCards('Ks Kh Kd 2c 2s As Qh'));
  const fhQueensOverAces = evaluateBestHand(parseCards('Qs Qh Qd Ac As 7d 8c'));
  const flushAK = evaluateBestHand(parseCards('Ad Kd 9d 6d 2d 3c 4s'));
  const flushAQ = evaluateBestHand(parseCards('Ad Qd 9d 6d 2d 3c 4s'));
  const straight6 = evaluateBestHand(parseCards('6c 5d 4s 3h 2c Kd Qh'));
  const wheel = evaluateBestHand(parseCards('As 2d 3c 4h 5s Kd Qs'));
  const trips = evaluateBestHand(parseCards('8s 8h 8d Ac Ks 2d 3c'));
  const twoPairAK = evaluateBestHand(parseCards('As Ad Ks Kd 9c 2d 3h'));
  const twoPairAQ = evaluateBestHand(parseCards('As Ad Qs Qd Kc 2d 3h'));
  const onePair = evaluateBestHand(parseCards('As Ad Kc Qd 9s 2c 3d'));
  const highCard = evaluateBestHand(parseCards('As Kd Qs 9c 7d 2h 3c'));

  assert.equal(royal.label, 'Royal Flush');
  assert.equal(wheel.category, 4);
  assert.equal(wheel.tiebreakers[0], 5);

  const ordered = [
    royal, sf9, quads, fhKingsOverTwos, fhQueensOverAces,
    flushAK, flushAQ, straight6, wheel, trips, twoPairAK, twoPairAQ, onePair, highCard
  ];
  for (let i = 0; i < ordered.length - 1; i++) {
    assert.ok(
      ordered[i].score > ordered[i + 1].score,
      `${ordered[i].label} should beat ${ordered[i + 1].label}`
    );
  }

  // Verify fast score matches exact evaluator ordering
  assert.ok(evaluateScoreFast(parseCards('Ad Kd 9d 6d 2d 3c 4s')) > evaluateScoreFast(parseCards('Ad Qd 9d 6d 2d 3c 4s')));
  assert.ok(evaluateScoreFast(parseCards('6c 5d 4s 3h 2c Kd Qh')) > evaluateScoreFast(parseCards('As 2d 3c 4h 5s Kd Qs')));
});

test('Distinguishes hero-made hands from board-only hands ("playing the board")', () => {
  // Board has a pair of 9s; Hero holds QJ (board pair only)
  const boardPairOnly = classifyMadeHand(parseCards('Qc Jd'), parseCards('9s 9h 5c 3d 2s'));
  assert.equal(boardPairOnly.subType, 'board_pair_only');
  assert.ok(boardPairOnly.boardOnlyNote);

  // Board has a full straight T-J-Q-K-A; Hero holds 7-2 (plays the board)
  const boardStraight = classifyMadeHand(parseCards('7c 2d'), parseCards('Ts Jh Qd Kc As'));
  assert.equal(boardStraight.boardPlays, true);
  assert.equal(boardStraight.subType, 'board_straight');
});

/* ============================================================================
 * 3. SIDE POTS, SPLIT POTS & ODD-CHIP DISTRIBUTION
 * ========================================================================== */

test('Side pots handle multi-way uneven all-ins and folded dead money accurately', () => {
  const players = [
    { seat: 0, totalBet: 50, folded: false, holeCards: parseCards('As Ad') },   // Short all-in, best hand
    { seat: 1, totalBet: 150, folded: false, holeCards: parseCards('Ks Kd') },  // Medium all-in, second best
    { seat: 2, totalBet: 150, folded: false, holeCards: parseCards('Qs Qd') },  // Calls 150, third best
    { seat: 3, totalBet: 20, folded: true, holeCards: parseCards('7c 2d') }     // Folded dead money
  ];
  const board = parseCards('9c 8h 4s 3d 2c');
  const pots = calculateSidePots(players);

  // Main pot: 20*4 + 30*3 = 170 (seats 0,1,2 eligible)
  // Side pot 1: 100*2 = 200 (seats 1,2 eligible)
  assert.equal(pots.length, 2);
  assert.equal(pots[0].amount, 170);
  assert.deepEqual(pots[0].eligibleSeats, [0, 1, 2]);
  assert.equal(pots[1].amount, 200);
  assert.deepEqual(pots[1].eligibleSeats, [1, 2]);

  const res = resolveShowdown(players, board, 2);
  assert.equal(res.payouts[0], 170);
  assert.equal(res.payouts[1], 200);
  assert.equal(res.payouts[2] || 0, 0);
  assert.equal(170 + 200, 50 + 150 + 150 + 20);
});

test('Split pot divides evenly and awards odd chip clockwise left of dealer button', () => {
  const players = [
    { seat: 0, totalBet: 50, folded: false, holeCards: parseCards('As Kh') },
    { seat: 1, totalBet: 50, folded: false, holeCards: parseCards('Ad Kc') },
    { seat: 2, totalBet: 1, folded: true, holeCards: parseCards('7d 2s') } // Creates 101 odd pot
  ];
  const board = parseCards('Qs Js Ts 4d 3c'); // Both players tie with Broadway straight!
  // Button at seat 0 -> seat 1 is first left of button and gets the odd chip!
  const res = resolveShowdown(players, board, 0);
  assert.equal(res.payouts[1], 51);
  assert.equal(res.payouts[0], 50);
  assert.equal(res.payouts[0] + res.payouts[1], 101);
});

/* ============================================================================
 * 4. TURN ORDER, LEGAL BETTING, SHORT ALL-IN REOPENING & CHIP CONSERVATION
 * ========================================================================== */

test('Turn order, blinds, dealer rotation, and illegal action guards work accurately', () => {
  const table = createTableState({ players: make6Players(), smallBlind: 1, bigBlind: 2, buttonSeat: 0 });
  const h1 = startNewHand(table, { rng: createSeededRng(101) });

  assert.equal(h1.buttonSeat, 0);
  assert.equal(h1.sbSeat, 1);
  assert.equal(h1.bbSeat, 2);
  assert.equal(h1.actorSeat, 3); // UTG acts first preflop
  assert.equal(h1.players[3].position, 'UTG');
  assert.equal(h1.pot, 3);

  // Checking facing the big blind is illegal
  assert.throws(() => applyAction(h1, { type: 'check' }), /Illegal check/);
  // Raising below min-raise (4) is illegal
  assert.throws(() => applyAction(h1, { type: 'raise', amount: 3 }), /below minimum raise/);

  // Next hand rotates button clockwise to seat 1
  const h2 = startNewHand(h1, { rng: createSeededRng(102) });
  assert.equal(h2.buttonSeat, 1);
  assert.equal(h2.sbSeat, 2);
  assert.equal(h2.bbSeat, 3);
  assert.equal(h2.actorSeat, 4);
});

test('Short all-in raises currentBet without reopening betting for players who already acted', () => {
  // Seat 0: BTN (200), Seat 1: SB (200), Seat 2: BB (200), Seat 3: UTG (200), Seat 4: HJ (11 chips!), Seat 5: CO (200)
  const players = make6Players([200, 200, 200, 200, 11, 200]);
  const table = createTableState({ players, smallBlind: 1, bigBlind: 2, buttonSeat: 0 });
  let st = startNewHand(table, { rng: createSeededRng(7) });

  // Seat 3 (UTG) raises to 10 (raise delta = 8, so min reraise would be 18)
  st = applyAction(st, { type: 'raise', amount: 10 });
  assert.equal(st.lastFullRaiseSize, 8);
  assert.equal(st.actorSeat, 4);

  // Seat 4 (HJ) moves all-in for 11 (only +1 over 10 — a SHORT all-in, < 8!)
  st = applyAction(st, { type: 'allin' });
  assert.equal(st.currentBet, 11);

  // Seats 5, 0, 1, 2 fold around back to Seat 3 (who ALREADY acted since last full raise)
  for (const expectedSeat of [5, 0, 1, 2]) {
    assert.equal(st.actorSeat, expectedSeat);
    st = applyAction(st, { type: 'fold' });
  }

  // Action is back on Seat 3 (facing 1 more chip), but because seat 4's short all-in
  // was smaller than a full raise (8), Seat 3 CANNOT reraise (reopening is blocked)!
  assert.equal(st.actorSeat, 3);
  const legalSeat3 = getLegalActions(st, 3);
  assert.equal(legalSeat3.canCall, true);
  assert.equal(legalSeat3.toCall, 1);
  assert.equal(legalSeat3.canRaise, false);
});

test('Strict chip conservation and zero duplicate cards across 100 simulated 6-player hands', () => {
  let table = createTableState({ players: make6Players(), smallBlind: 1, bigBlind: 2, startingStack: 200 });
  const rng = createSeededRng(2026);
  const heroProfile = TABLE_PRESETS.balanced_rec.opponents()[0].profile;

  for (let hand = 0; hand < 100; hand++) {
    let st = startNewHand(table, { rng, autoTopUp: true });
    const startTotal = st.players.reduce((s, p) => s + p.stack + p.totalBet, 0);

    // Check no duplicate cards across all 6 players + remaining deck
    const allDealt = [...st.players.flatMap((p) => p.holeCards), ...st.deck];
    assert.equal(allDealt.length, 52);
    assert.equal(new Set(allDealt.map((c) => c.code)).size, 52);

    let guard = 0;
    while (!st.handComplete && guard < 150) {
      guard++;
      const actor = st.players[st.actorSeat];
      const legal = getLegalActions(st, actor.seat);
      const view = getPublicTableView(st, actor.seat);
      // Verify strict information hiding in public view
      for (const vp of view.players) {
        if (vp.seat !== actor.seat) {
          assert.equal(vp.holeCards, null);
        }
      }
      const profile = actor.profile || heroProfile;
      const choice = chooseOpponentAction(view, actor.holeCards, legal, profile, rng);
      st = applyAction(st, choice);
    }

    assert.equal(st.handComplete, true, `Hand #${hand + 1} did not complete cleanly`);
    const endTotal = st.players.reduce((s, p) => s + p.stack, 0);
    assert.equal(endTotal, startTotal, `Chip conservation failed on hand #${hand + 1}: ${startTotal} vs ${endTotal}`);
    table = st;
  }
});

/* ============================================================================
 * 5. POT ODDS, DRAWS, DIRTY OUTS & EQUITY
 * ========================================================================== */

test('Pot odds matches Section 8 exact example (100 pot + 50 bet -> 25% required equity)', () => {
  // Pot was 100 before opponent bet 50 -> current pot in middle is 150, toCall is 50 -> final pot 200
  const po = calculatePotOdds(150, 50);
  assert.equal(po.finalPot, 200);
  assert.equal(po.requiredEquityPct, 25);
  assert.equal(po.ratioLabel, '3.0 : 1');
});

test('Draw analyzer detects flush draws, OESD, double-gutshot, overlapping combo outs, and dirty outs', () => {
  // Nut flush draw (9 clean outs)
  const fd = analyzeDraws(parseCards('Ah 8h'), parseCards('Kh 9h 3c'));
  assert.equal(fd.hasFlushDraw, true);
  assert.equal(fd.hasNutFlushDraw, true);
  assert.equal(fd.totalOuts, 9);

  // Combo draw: flush draw + OESD (9 + 8 - 2 overlapping = 15 unique outs, never 17!)
  const combo = analyzeDraws(parseCards('Jh Th'), parseCards('9h 8h 2c'));
  assert.equal(combo.hasComboDraw, true);
  assert.equal(combo.totalOuts, 15);

  // Double-gutshot (double belly-buster): Hero holds Q-6 on T-9-8 -> 7 makes 6-7-8-9-T, J makes 8-9-T-J-Q!
  const dg = analyzeDraws(parseCards('Qc 6d'), parseCards('Ts 9h 8c'));
  assert.equal(dg.hasDoubleGutshot, true);
  assert.equal(dg.totalOuts, 8);

  // Wheel-side OESD: Hero holds 5-4 on 3-2-K -> A or 6 completes straight (8 outs, OESD)
  const wheelOesd = analyzeDraws(parseCards('5c 4d'), parseCards('3s 2h Kc'));
  assert.equal(wheelOesd.hasOESD, true);
  assert.equal(wheelOesd.totalOuts, 8);

  // Dirty straight outs on two-tone board: Hero has 9c 8d on Ts 7s 2d -> 6 and J complete straight, 2 of the 8 outs are spades (dirty!)
  const dirty = analyzeDraws(parseCards('9c 8d'), parseCards('Ts 7s 2d'));
  assert.equal(dirty.hasOESD, true);
  assert.equal(dirty.totalOuts, 8);
  assert.ok(dirty.dirtyOuts >= 2, 'Spade straight outs should be flagged as dirty');
  assert.ok(dirty.cleanOuts < dirty.totalOuts);

  // Board texture turn/river change detection
  const tex = analyzeBoardTexture(parseCards('Kh 9h 3c 2h'));
  assert.equal(tex.flushPossible, true);
  assert.ok(tex.turnOrRiverChanges.some((c) => c.toLowerCase().includes('flush')));
});

test('Monte Carlo range equity estimates AA heavily favored over random loose opponent range', () => {
  const opps = [{ profile: TABLE_PRESETS.casual_home.opponents()[0].profile, preflopAction: 'limp' }];
  const res = estimateRangeEquity({
    heroCards: parseCards('As Ah'),
    board: [],
    opponents: opps,
    iterations: 300,
    seed: 1234
  });
  assert.ok(res.equity > 0.72, `Expected AA equity > 72% vs loose limp range, got ${res.equityPct}%`);
});

/* ============================================================================
 * 6. INFORMATION LEAKAGE PREVENTION & NON-RESULTS-ORIENTED COACHING
 * ========================================================================== */

test('Decision snapshots exclude opponent hole cards and coaching is strictly non-results-oriented', () => {
  // Button at seat 3 -> SB=4, BB=5, UTG=0!
  const players = make6Players();
  const table2 = createTableState({ players, smallBlind: 1, bigBlind: 2, buttonSeat: 3 });
  let st = startNewHand(table2, { rng: createSeededRng(55) });
  // Overwrite Hero's cards to 7c 2d cleanly before decision
  st.players[0].holeCards = parseCards('7c 2d');

  assert.equal(st.actorSeat, 0);
  st = applyAction(st, { type: 'fold' });

  const snap = st.decisionSnapshots[0];
  assert.ok(snap);
  // Snapshot must NEVER contain opponents' holeCards or deck
  assert.equal(snap.deck, undefined);
  for (const opp of snap.opponentsInHand) {
    assert.equal(opp.holeCards, undefined);
  }

  const rev = evaluateDecision(snap);
  assert.equal(rev.assessment, 'good');
  assert.equal(rev.recommendedAction, 'fold');
});

/* ============================================================================
 * 7. REPRODUCIBLE COACHING SCENARIOS (SECTION 6, 7, 9, 17)
 * ========================================================================== */

test('Coaching scenarios cover loose-passive multi-limpers, 65s, A6o, 44, JTo, draws, and multiway pots', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();

  // 1. A6o on BTN vs 3 limpers -> Fold (calling/limping is a mistake!)
  const a6o = buildCuratedScenario(FOCUSED_DRILLS[0].scenarios[0], opps);
  const a6oFold = gradeDrillAction(a6o.snapshot, { type: 'fold', amount: 0, toAmount: 0 });
  const a6oLimp = gradeDrillAction(a6o.snapshot, { type: 'limp', amount: 2, toAmount: 2 });
  assert.equal(a6oFold.assessment, 'good');
  assert.equal(a6oLimp.assessmentMeta.isMistake, true);

  // 2. KQs in CO vs 3 limpers -> Raise for value!
  const kqs = buildCuratedScenario(FOCUSED_DRILLS[0].scenarios[1], opps);
  const kqsRaise = gradeDrillAction(kqs.snapshot, { type: 'raise', amount: 60, toAmount: 60 });
  assert.equal(kqsRaise.assessment, 'good');
  assert.equal(kqsRaise.recommendedAction, 'raise');

  // 3. 65s on BTN vs 3 passive limpers deep -> Call (overlimp) is Good / Reasonable!
  const scBtn = buildCuratedScenario(FOCUSED_DRILLS[2].scenarios[0], opps);
  const scBtnCall = gradeDrillAction(scBtn.snapshot, { type: 'limp', amount: 10, toAmount: 10 });
  assert.equal(scBtnCall.assessmentMeta.isAccurate, true);

  // 4. 65s UTG unopened -> Fold!
  const scUtg = buildCuratedScenario(FOCUSED_DRILLS[2].scenarios[1], opps);
  const scUtgFold = gradeDrillAction(scUtg.snapshot, { type: 'fold', amount: 0, toAmount: 0 });
  assert.equal(scUtgFold.assessment, 'good');

  // 5. Section 9 Example: 6s 5s flopping bottom pair on Ad 6c Kh facing half-pot bet + caller -> Calling is a mistake!
  const bottomPair = buildCuratedScenario(FOCUSED_DRILLS[2].scenarios[2], opps);
  const bpCall = gradeDrillAction(bottomPair.snapshot, { type: 'call', amount: 30, toAmount: 30 });
  const bpFold = gradeDrillAction(bottomPair.snapshot, { type: 'fold', amount: 0, toAmount: 0 });
  assert.equal(bpCall.assessmentMeta.isMistake, true);
  assert.equal(bpFold.assessment, 'good');

  // 6. Pocket fours facing 3BB raise deep (set-mining) -> Call is Good; shallow 6BB raise -> Fold is Good!
  const p44Deep = buildCuratedScenario(FOCUSED_DRILLS[1].scenarios[0], opps);
  assert.equal(gradeDrillAction(p44Deep.snapshot, { type: 'call', amount: 30, toAmount: 30 }).assessment, 'good');

  const p44Shallow = buildCuratedScenario(FOCUSED_DRILLS[1].scenarios[1], opps);
  assert.equal(gradeDrillAction(p44Shallow.snapshot, { type: 'fold', amount: 0, toAmount: 0 }).assessment, 'good');

  // 7. Nut flush draw facing half-pot flop bet -> Call is Good; Gutshot facing full-pot bet -> Fold is Good!
  const nfd = buildCuratedScenario(FOCUSED_DRILLS[6].scenarios[0], opps);
  assert.equal(gradeDrillAction(nfd.snapshot, { type: 'call', amount: 50, toAmount: 50 }).assessment, 'good');

  const gutshotBig = buildCuratedScenario(FOCUSED_DRILLS[4].scenarios[1], opps);
  assert.equal(gradeDrillAction(gutshotBig.snapshot, { type: 'fold', amount: 0, toAmount: 0 }).assessment, 'good');

  // 8. River value betting Top Two Pair vs calling station -> Bet is Good!
  const riverVal = buildCuratedScenario(FOCUSED_DRILLS[7].scenarios[0], opps);
  assert.equal(gradeDrillAction(riverVal.snapshot, { type: 'bet', amount: 130, toAmount: 130 }).assessment, 'good');

  // 9. Missed river draw vs two calling stations -> Check is Good; Bluffing is a mistake!
  const missedRiv = buildCuratedScenario(FOCUSED_DRILLS[8].scenarios[1], opps);
  assert.equal(gradeDrillAction(missedRiv.snapshot, { type: 'check', amount: 0, toAmount: 0 }).assessment, 'good');
  assert.equal(gradeDrillAction(missedRiv.snapshot, { type: 'bet', amount: 100, toAmount: 100 }).assessmentMeta.isMistake, true);

  // 10. Trainers generate valid preflop & postflop spots
  const preSpot = generatePreflopDrillScenario(opps, createSeededRng(11));
  assert.equal(preSpot.snapshot.heroCards.length, 2);
  const postSpot = generatePostflopDrillScenario(opps, createSeededRng(22));
  assert.ok(postSpot.snapshot.board.length >= 3);
});

/* ============================================================================
 * 8. STATISTICS & LOCALSTORAGE PERSISTENCE
 * ========================================================================== */

test('Statistics track contextual fold rates, mistakes, and LocalStorage persists cleanly', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const a6o = buildCuratedScenario(FOCUSED_DRILLS[0].scenarios[0], opps);
  const revMistake = gradeDrillAction(a6o.snapshot, { type: 'limp', amount: 2, toAmount: 2 });

  const mockHandState = {
    handNumber: 1,
    board: [],
    players: [{ seat: 0, isHuman: true, totalBet: 2, folded: false }],
    actions: [{ street: 'preflop', seat: 0, type: 'limp', amount: 2 }],
    showdown: { payouts: { 0: 0 } }
  };

  let stats = createInitialStatsState();
  stats = recordCompletedHand(stats, {
    handState: mockHandState,
    reviews: [revMistake],
    snapshots: [{ ...a6o.snapshot, chosenAction: { type: 'limp', amount: 2, toAmount: 2 } }]
  });

  const summary = summarizeStats(stats.session);
  assert.equal(summary.handsPlayed, 1);
  assert.equal(summary.actualPreflopFoldPct, 0);
  assert.equal(summary.recommendedPreflopFoldPct, 100);
  assert.equal(summary.vpipPct, 100);
  assert.equal(stats.mistakeBank.length, 1);

  // LocalStorage mock round-trip
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v))
  };

  const persisted = createDefaultPersistedState();
  persisted.stats = stats;
  persisted.settings.bigBlind = 10;
  assert.equal(savePersistedState(persisted, mockStorage), true);

  const loaded = loadPersistedState(mockStorage);
  assert.equal(loaded.settings.bigBlind, 10);
  assert.equal(loaded.stats.lifetime.handsPlayed, 1);
  assert.equal(loaded.stats.mistakeBank.length, 1);

  const afterReset = resetSessionStats(loaded, mockStorage);
  assert.equal(afterReset.stats.session.handsPlayed, 0);
  assert.equal(afterReset.stats.lifetime.handsPlayed, 1);
});

test('Random avatar assignment selects 5 unique characters with relative SVG paths', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const sampleCatalog = [
    { name: 'Shrek', file: 'SVG/shrek.svg' },
    { name: 'Grogu', file: 'SVG/grogu.svg' },
    { name: 'Stitch', file: 'SVG/stitch.svg' },
    { name: 'Spider-Man', file: 'SVG/spider-man.svg' },
    { name: 'Yoda', file: 'SVG/yoda.svg' },
    { name: 'Thor', file: 'SVG/thor.svg' },
    { name: 'Simba', file: 'SVG/simba.svg' }
  ];
  const assigned = assignRandomAvatars(opps, sampleCatalog, createSeededRng(42));
  assert.equal(assigned.length, 5);
  assert.equal(new Set(assigned.map((o) => o.name)).size, 5);
  assert.equal(new Set(assigned.map((o) => o.avatar)).size, 5);
  for (const o of assigned) {
    assert.ok(o.avatar.startsWith('./SVG/'));
  }

  const fullCast = assignRandomTableAvatars(opps, sampleCatalog, createSeededRng(42));
  assert.ok(fullCast.heroAvatar.startsWith('./SVG/'));
  const allAvatars = [fullCast.heroAvatar, ...fullCast.opponents.map((o) => o.avatar)];
  assert.equal(new Set(allAvatars).size, 6);
});

test('Chip stack breakdown and currency formatting use exact 5c/10c/25c/50c/$1 denominations', () => {
  assert.equal(formatMoney(5), '$0.05');
  assert.equal(formatMoney(10), '$0.10');
  assert.equal(formatMoney(1000), '$10.00');
  assert.equal(formatMoney(-35, { signed: true }), '-$0.35');
  assert.equal(formatMoney(100, { compactChip: true }), '$1');
  assert.equal(formatMoney(25, { compactChip: true }), '25¢');

  // SB = 5c -> 1 Red
  assert.deepEqual(
    breakdownChips(5, 5).map((s) => [s.color, s.count]),
    [['red', 1]]
  );
  // BB = 10c -> 1 Blue
  assert.deepEqual(
    breakdownChips(10, 5).map((s) => [s.color, s.count]),
    [['blue', 1]]
  );
  // $1.85 (185c) -> 1 Black ($1) + 1 Yellow (50c) + 1 Green (25c) + 1 Blue (10c)
  assert.deepEqual(
    breakdownChips(185, 5).map((s) => [s.color, s.count]),
    [['black', 1], ['yellow', 1], ['green', 1], ['blue', 1]]
  );

  // Actual played chips in pot: SB(5c) + BB(10c) + 3 limps(10c each) = 4 Blue + 1 Red ($0.45)
  const played = collectPlayedChips([
    { amount: 5 },
    { amount: 10 },
    { amount: 10 },
    { amount: 10 },
    { amount: 10 }
  ], 5);
  assert.deepEqual(
    played.map((s) => [s.color, s.count]),
    [['blue', 4], ['red', 1]]
  );
  assert.equal(played.reduce((sum, s) => sum + s.count * s.value, 0), 45);
});

test('Active mid-hand game state persists and resumes cleanly through LocalStorage', () => {
  const mem = new Map();
  const mockStorage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v))
  };

  const table = createTableState({ players: make6Players(), smallBlind: 1, bigBlind: 2, startingStack: 200 });
  let st = startNewHand(table, { rng: createSeededRng(314) });
  // Take one action mid-hand (UTG calls/limps)
  st = applyAction(st, { type: 'call' });
  const savedPot = st.pot;
  const savedActor = st.actorSeat;
  const startTotal = st.players.reduce((s, p) => s + p.stack + p.totalBet, 0);

  const persisted = createDefaultPersistedState();
  persisted.activeGame = { tableState: st, visibleBoardCount: 0, reviewOpen: false, lastReviews: [] };
  savePersistedState(persisted, mockStorage);

  // Reload from LocalStorage and continue playing the resumed hand to completion
  const reloaded = loadPersistedState(mockStorage);
  assert.ok(reloaded.activeGame);
  let resumed = reloaded.activeGame.tableState;
  assert.equal(resumed.pot, savedPot);
  assert.equal(resumed.actorSeat, savedActor);

  const rng = createSeededRng(315);
  const heroProfile = TABLE_PRESETS.casual_home.opponents()[0].profile;
  let guard = 0;
  while (!resumed.handComplete && guard < 120) {
    guard++;
    const actor = resumed.players[resumed.actorSeat];
    const legal = getLegalActions(resumed, actor.seat);
    const view = getPublicTableView(resumed, actor.seat);
    const choice = chooseOpponentAction(view, actor.holeCards, legal, actor.profile || heroProfile, rng);
    resumed = applyAction(resumed, choice);
  }
  assert.equal(resumed.handComplete, true);
  assert.equal(resumed.players.reduce((s, p) => s + p.stack, 0), startTotal);

  const cleared = clearActiveGame(reloaded, mockStorage);
  assert.equal(cleared.activeGame, null);
  assert.equal(loadPersistedState(mockStorage).activeGame, null);
});

test('AI hand summary never leaks opponent hole cards mid-hand and includes decisions/coach notes after completion', () => {
  const table = createTableState({ players: make6Players(), smallBlind: 1, bigBlind: 2, buttonSeat: 3 });
  let st = startNewHand(table, { rng: createSeededRng(88) });
  // Mid-hand: Hero is UTG (seat 0), opponents have secret hole cards
  const opp1CardLabel = st.players[1].holeCards[0].label;
  const opp1Card2Label = st.players[1].holeCards[1].label;
  const liveSummary = buildAiHandSummary(st, { reviews: [], actionLog: [] });
  assert.ok(liveSummary.includes('Hand #1'));
  assert.ok(!liveSummary.includes('Revealed hands'));
  assert.ok(!liveSummary.includes(`${opp1CardLabel} ${opp1Card2Label}`));

  // Complete the hand (Hero folds UTG, fast-forward remaining bots)
  st = applyAction(st, { type: 'fold' });
  const rng = createSeededRng(89);
  while (!st.handComplete) {
    const actor = st.players[st.actorSeat];
    const legal = getLegalActions(st, actor.seat);
    const view = getPublicTableView(st, actor.seat);
    st = applyAction(st, chooseOpponentAction(view, actor.holeCards, legal, actor.profile, rng));
  }
  const rev = evaluateDecision(st.decisionSnapshots[0]);
  const doneSummary = buildAiHandSummary(st, { reviews: [rev], actionLog: [] });
  assert.ok(doneSummary.includes('Result & Showdown'));
  assert.ok(doneSummary.includes("My Decisions & App Coach's Review"));
  assert.ok(doneSummary.includes('Coach reasoning:'));
});

test('Players who bust to $0 automatically buy back in for $10.00 on the next hand', () => {
  const players = make6Players([0, 1000, 0, 1000, 1000, 1000]);
  const table = createTableState({ players, smallBlind: 5, bigBlind: 10, startingStack: 1000 });
  const h1 = startNewHand(table, { rng: createSeededRng(999), autoTopUp: true });

  // Seat 0 (You) and Seat 2 busted at $0 -> both rebought to $10.00 (1000 cents, minus any blind posted)
  assert.equal(h1.players[0].rebuys, 1);
  assert.equal(h1.players[2].rebuys, 1);
  assert.equal(h1.players[0].stack + h1.players[0].totalBet, 1000);
  assert.equal(h1.players[2].stack + h1.players[2].totalBet, 1000);
  assert.equal(h1.reboughtNames.length, 2);
  assert.ok(h1.actions.some((a) => a.type === 'rebuy' && a.rebuyAmount === 1000));
});

test('Session finish stats track biggest pot won/lost, best hand, streaks, showdowns, and AI summary', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const kqs = buildCuratedScenario(FOCUSED_DRILLS[0].scenarios[1], opps);
  const goodRev = gradeDrillAction(kqs.snapshot, { type: 'raise', amount: 60, toAmount: 60 });

  let stats = createInitialStatsState();
  const winHand = {
    handNumber: 1,
    board: parseCards('Ah Kh Qh 4c 2d'),
    players: [{ seat: 0, isHuman: true, name: 'You', totalBet: 120, stack: 1240, folded: false, holeCards: parseCards('Jh Th') }],
    actions: [{ street: 'preflop', seat: 0, type: 'raise', amount: 60 }],
    showdown: {
      uncontested: false,
      payouts: { 0: 360 },
      evaluations: { 0: evaluateBestHand(parseCards('Jh Th Ah Kh Qh 4c 2d')) }
    }
  };
  stats = recordCompletedHand(stats, { handState: winHand, reviews: [goodRev], snapshots: [kqs.snapshot] });

  const loseHand = {
    handNumber: 2,
    board: parseCards('9s 8d 3c 2h 7s'),
    players: [{ seat: 0, isHuman: true, name: 'You', totalBet: 150, stack: 1090, folded: false, holeCards: parseCards('As Kd') }],
    actions: [{ street: 'preflop', seat: 0, type: 'raise', amount: 50 }],
    showdown: {
      uncontested: false,
      payouts: { 0: 0 },
      evaluations: { 0: evaluateBestHand(parseCards('As Kd 9s 8d 3c 2h 7s')) }
    }
  };
  stats = recordCompletedHand(stats, { handState: loseHand, reviews: [goodRev], snapshots: [kqs.snapshot] });

  const s = summarizeStats(stats.session);
  assert.equal(s.handsPlayed, 2);
  assert.equal(s.handsWon, 1);
  assert.equal(s.showdownsReached, 2);
  assert.equal(s.showdownsWon, 1);
  assert.equal(s.longestWinStreak, 1);
  assert.equal(s.peakStack, 1240);
  assert.equal(s.biggestPotWon.amount, 360);
  assert.equal(s.biggestPotLost.loss, 150);
  assert.equal(s.bestHandMade.label, 'Royal Flush');

  const aiReport = buildAiSessionSummary({ sessionStats: stats.session, tableState: loseHand, bigBlind: 10, startingStack: 1000 });
  assert.ok(aiReport.includes('Royal Flush'));
  assert.ok(aiReport.includes('$3.60'));
  // Verify full hand-by-hand log + decisions + coach advice are included in session AI export
  assert.equal(stats.session.handLogs.length, 2);
  assert.equal(stats.lifetime.handLogs.length, 0, 'Detailed handLogs stay in session scope to keep lifetime storage compact');
  assert.ok(aiReport.includes('Complete Hand-by-Hand Log & App Coach Advice (2 Hands)'));
  assert.ok(aiReport.includes('### Hand #1'));
  assert.ok(aiReport.includes('### Hand #2'));
  assert.ok(aiReport.includes('Coach advice:'));
  assert.ok(aiReport.includes('agree or disagree with the app coach'));

  // Backfilling async equity updates the session handLog cleanly
  attachHandLogEquities(stats, 1, { 0: { equityPct: 68.4, iterations: 380 } });
  const aiReportWithEq = buildAiSessionSummary({ sessionStats: stats.session, tableState: loseHand, bigBlind: 10, startingStack: 1000 });
  assert.ok(aiReportWithEq.includes('68.4%'));
});

/* ============================================================================
 * REGRESSION TESTS FOR COACHING ENGINE & GAME LOGIC FEEDBACK (SECTIONS 1–22)
 * ========================================================================== */

test('Section 17: Dynamic 6-handed player counting excludes Hero (UTG has 5 behind, never 6)', () => {
  // Position order around button: SB=btn+1, BB=btn+2, UTG=btn+3, HJ=btn+4, CO=btn+5, BTN=btn
  const expectedBehindByButton = [
    { buttonSeat: 3, heroPos: 'UTG', expectedBehind: 5 },
    { buttonSeat: 2, heroPos: 'HJ', expectedBehind: 4 },
    { buttonSeat: 1, heroPos: 'CO', expectedBehind: 3 },
    { buttonSeat: 0, heroPos: 'BTN', expectedBehind: 2 },
    { buttonSeat: 5, heroPos: 'SB', expectedBehind: 1 },
    { buttonSeat: 4, heroPos: 'BB', expectedBehind: 0 }
  ];

  for (const tc of expectedBehindByButton) {
    const table = createTableState({
      players: make6Players(),
      smallBlind: 5,
      bigBlind: 10,
      startingStack: 1000,
      buttonSeat: tc.buttonSeat
    });
    let st = startNewHand(table, { rng: createSeededRng(700 + tc.buttonSeat) });
    assert.equal(st.players[0].position, tc.heroPos);

    // Let seats before Hero call/limp until it's Hero's turn
    let guard = 0;
    while (!st.handComplete && st.actorSeat !== 0 && guard < 12) {
      guard++;
      st = applyAction(st, { type: 'call' });
    }
    assert.equal(st.actorSeat, 0);
    const legal = getLegalActions(st, 0);
    st = applyAction(st, { type: legal.canCheck ? 'check' : 'call' });

    const snap = st.decisionSnapshots[0];
    assert.equal(snap.heroPosition, tc.heroPos);
    assert.equal(snap.playersLeftToAct.length, tc.expectedBehind, `${tc.heroPos} should have ${tc.expectedBehind} players behind`);
    assert.equal(snap.playersYetToActCount, tc.expectedBehind);
    assert.ok(!snap.playersLeftToAct.some((p) => p.seat === 0), 'Hero must never appear in playersLeftToAct');
  }
});

test('Section 15: Bet-size percentages use pot immediately before original bet, not pot after callers', () => {
  // Build a real postflop engine state where Hero faces a bet + callers
  const players = make6Players([1000, 1000, 1000, 1000, 1000, 1000]);
  const table = createTableState({ players, smallBlind: 5, bigBlind: 10, startingStack: 1000, buttonSeat: 0 });
  let st = startNewHand(table, { rng: createSeededRng(515) });

  // Preflop: everyone calls/checks to see a 3-way+ flop with a known pot
  // Seat order preflop when BTN=0: UTG=3, HJ=4, CO=5, BTN=0, SB=1, BB=2
  // Let's fold UTG(3), HJ(4), CO(5); BTN(0) raises to 35, SB(1) calls 35, BB(2) calls 35 -> pot = 105 ($1.05)!
  st = applyAction(st, { type: 'fold' }); // UTG
  st = applyAction(st, { type: 'fold' }); // HJ
  st = applyAction(st, { type: 'fold' }); // CO
  st = applyAction(st, { type: 'raise', amount: 35 }); // BTN (Hero)
  st = applyAction(st, { type: 'call' }); // SB
  st = applyAction(st, { type: 'call' }); // BB
  assert.equal(st.street, 'flop');
  assert.equal(st.pot, 105);

  // Example 1: Pot before bet is $1.05 (105). SB bets $0.70 (70) -> 66.7% pot. BB calls $0.70 -> pot is now $2.45 (245).
  st = applyAction(st, { type: 'bet', amount: 70 });
  st = applyAction(st, { type: 'call' });
  assert.equal(st.actorSeat, 0);
  st = applyAction(st, { type: 'call' });

  const flopSnap = st.decisionSnapshots.find((s) => s.street === 'flop');
  assert.equal(flopSnap.potBeforeOriginalBet, 105);
  assert.equal(flopSnap.originalBetSize, 70);
  assert.equal(flopSnap.originalBetPctOfPot, 66.7);
  assert.equal(flopSnap.pot, 245);
  assert.equal(flopSnap.toCall, 70);
  const rev1 = evaluateDecision(flopSnap);
  assert.equal(rev1.stats.originalBetPct, 66.7);
  assert.equal(rev1.stats.potOdds.requiredEquityPct, 22.2); // 70 / (245 + 70)

  // Example 2 (direct snapshot check): $0.35 into $0.50 pot + 2 callers -> 70.0% pot (NOT 29%!)
  const opps = TABLE_PRESETS.casual_home.opponents();
  const snapEx2 = {
    decisionIndex: 0,
    street: 'flop',
    heroPosition: 'BTN',
    heroCards: parseCards('Kc Jd'),
    board: parseCards('As 8c 3d'),
    pot: 155, // 50 + 35 + 35 + 35
    toCall: 35,
    currentBet: 35,
    heroStack: 900,
    bigBlind: 10,
    effectiveStack: 900,
    spr: 5.8,
    potBeforeOriginalBet: 50,
    originalBetSize: 35,
    originalBetPctOfPot: 70.0,
    potBeforeLastAgg: 50,
    lastAggAmount: 35,
    lastAggPctOfPot: 70.0,
    streetAggressorCount: 1,
    streetCallersAfterLastAgg: 2,
    activeOpponentCount: 3,
    playersInHandCount: 4,
    isInPosition: true,
    isOutOfPosition: false,
    opponentsInHand: opps.slice(0, 3),
    streetActions: [
      { street: 'flop', seat: 1, name: 'Marcus', type: 'bet', amount: 35, toAmount: 35, potBefore: 50 },
      { street: 'flop', seat: 2, name: 'Devon', type: 'call', amount: 35, toAmount: 35, potBefore: 85 },
      { street: 'flop', seat: 3, name: 'Tessa', type: 'call', amount: 35, toAmount: 35, potBefore: 120 }
    ],
    lastAggressor: { street: 'flop', seat: 1, name: 'Marcus', type: 'bet', amount: 35, toAmount: 35, potBefore: 50 },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  };
  const rev2 = evaluateDecision(snapEx2);
  assert.equal(rev2.stats.originalBetPct, 70);
  assert.ok(!rev2.explanation.includes('29%'));
});

test('Section 18: Uncalled bets and uncalled raise portions are returned and excluded from contested pot', () => {
  // Hand #6 Turn scenario: Player A (seat 1) is all-in for $0.80, contested pot is $2.45
  // (e.g., SB=80 all-in, BB=80, BTN=85 total -> let's construct exact engine run to turn!).
  // Seat 1 (SB) starts with 80c, Seat 2 (BB) 1000c, Seat 0 (BTN) 1000c; seats 3,4,5 fold.
  const players = make6Players([1000, 80, 1000, 1000, 1000, 1000]);
  const table = createTableState({ players, smallBlind: 5, bigBlind: 10, startingStack: 1000, buttonSeat: 0 });
  let st = startNewHand(table, { rng: createSeededRng(618) });
  const initialTotalChips = st.players.reduce((s, p) => s + p.stack + p.totalBet, 0);

  // UTG(3) limps 10 (wait: fold 4,5; UTG folds? Let's fold UTG, HJ, CO; SB=5, BB=10)
  // Actually let's have UTG(3) limp 10? No, if BTN raises to 80, SB calls all-in 80, BB calls 80, UTG(3) had limped 5? Better:
  // UTG(3) folds, HJ(4) folds, CO(5) folds -> BTN(0) raises to 80, SB(1) calls all-in (80), BB(2) calls 80 -> contested pot = 240 ($2.40).
  st = applyAction(st, { type: 'fold' }); // UTG
  st = applyAction(st, { type: 'fold' }); // HJ
  st = applyAction(st, { type: 'fold' }); // CO
  st = applyAction(st, { type: 'raise', amount: 80 }); // BTN
  st = applyAction(st, { type: 'call' }); // SB all-in (80)
  st = applyAction(st, { type: 'call' }); // BB calls 80
  assert.equal(st.street, 'flop');
  assert.equal(st.pot, 240);
  assert.equal(st.players[1].allIn, true);

  // Flop: BB checks, BTN checks -> Turn
  st = applyAction(st, { type: 'check' }); // BB
  st = applyAction(st, { type: 'check' }); // BTN
  assert.equal(st.street, 'turn');

  // Turn: BB bets $1.60 (160), BTN folds -> SB is still all-in!
  // Uncalled $1.60 MUST be returned to BB and excluded from final contested pot ($2.40, NOT $4.00!).
  st = applyAction(st, { type: 'bet', amount: 160 }); // BB
  st = applyAction(st, { type: 'fold' }); // BTN folds
  assert.equal(st.handComplete, true);
  assert.equal(st.pot, 240, 'Final contested pot must exclude the $1.60 uncalled turn bet');
  assert.equal(st.showdown.contestedPot, 240);
  const uncalledAct = st.actions.find((a) => a.type === 'uncalled_return');
  assert.ok(uncalledAct, 'Uncalled return action must be logged');
  assert.equal(uncalledAct.returnedAmount, 160);
  assert.equal(uncalledAct.seat, 2);

  // Strict chip conservation
  assert.equal(st.players.reduce((s, p) => s + p.stack, 0), initialTotalChips);

  // Pot visual chips must also match the contested pot ($2.40), not $4.00
  const potChips = collectPlayedChips(st.actions, st.smallBlind, st.pot);
  assert.equal(potChips.reduce((s, c) => s + c.count * c.value, 0), 240);

  // Also test uncalled portion of a raise when opponent folds preflop
  let st2 = startNewHand(createTableState({ players: make6Players(), smallBlind: 5, bigBlind: 10, startingStack: 1000, buttonSeat: 0 }), { rng: createSeededRng(619) });
  const total2 = st2.players.reduce((s, p) => s + p.stack + p.totalBet, 0);
  st2 = applyAction(st2, { type: 'fold' }); // UTG
  st2 = applyAction(st2, { type: 'fold' }); // HJ
  st2 = applyAction(st2, { type: 'fold' }); // CO
  st2 = applyAction(st2, { type: 'raise', amount: 30 }); // BTN raises to 30
  st2 = applyAction(st2, { type: 'fold' }); // SB folds (5 dead)
  st2 = applyAction(st2, { type: 'fold' }); // BB folds (10 dead)
  assert.equal(st2.handComplete, true);
  // Contested pot is SB(5) + BB(10) + BTN matched(10) = 25; uncalled 20 returned to BTN!
  assert.equal(st2.pot, 25);
  assert.ok(st2.actions.some((a) => a.type === 'uncalled_return' && a.returnedAmount === 20));
  assert.equal(st2.players.reduce((s, p) => s + p.stack, 0), total2);
});

test('Section 12: Postflop pair classification accurately distinguishes Top, Second, Third, and Bottom Pair', () => {
  const board = parseCards('4s 6d Qs 7h');
  const thirdPair = classifyMadeHand(parseCards('As 6s'), board);
  assert.equal(thirdPair.subType, 'third_pair');
  assert.equal(thirdPair.detailedCategory, 'Third Pair');

  const bottomPair = classifyMadeHand(parseCards('As 4h'), board);
  assert.equal(bottomPair.subType, 'bottom_pair');
  assert.equal(bottomPair.detailedCategory, 'Bottom Pair');

  const secondPair = classifyMadeHand(parseCards('As 7c'), board);
  assert.equal(secondPair.subType, 'second_pair');
  assert.equal(secondPair.detailedCategory, 'Second Pair');

  const topPair = classifyMadeHand(parseCards('As Qh'), board);
  assert.equal(topPair.subType, 'top_pair_strong');
  assert.equal(topPair.detailedCategory, 'Top Pair, Top Kicker');

  const topPairStrong = classifyMadeHand(parseCards('Ks Qh'), board);
  assert.equal(topPairStrong.subType, 'top_pair_strong');
  assert.equal(topPairStrong.detailedCategory, 'Top Pair, Strong Kicker');
});

test('Section 3 (Hand #1): Small pocket pair set mining accepts BOTH calling and folding deep, prefers folding shallow', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const baseSnap = {
    decisionIndex: 0,
    street: 'preflop',
    heroPosition: 'BTN',
    heroCards: parseCards('4s 4c'),
    board: [],
    pot: 65, // SB 5 + BB 10 + 25 raise + 25 call
    toCall: 25,
    currentBet: 25,
    heroStack: 1000,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 1000, // 40x the $0.25 call!
    limpersBefore: 0,
    raisesBefore: 1,
    opponentsInHand: opps,
    playersLeftToAct: opps.slice(0, 2), // 2 passive blinds behind
    playersYetToActCount: 2,
    preflopAggressor: { seat: 1, name: 'Marcus', type: 'raise', amount: 25, toAmount: 25 },
    streetActions: [
      { street: 'preflop', seat: 1, name: 'Marcus', type: 'raise', amount: 25, toAmount: 25 },
      { street: 'preflop', seat: 2, name: 'Devon', type: 'call', amount: 25, toAmount: 25 }
    ],
    legalActions: { canFold: true, canCall: true, canRaise: true }
  };

  const callRev = evaluateDecision({ ...baseSnap, chosenAction: { type: 'call', amount: 25, toAmount: 25 } });
  const foldRev = evaluateDecision({ ...baseSnap, chosenAction: { type: 'fold', amount: 0, toAmount: 0 } });

  assert.equal(callRev.assessment, 'good');
  assert.ok(['good', 'reasonable'].includes(foldRev.assessment), `Folding 44 should be accepted, got ${foldRev.assessment}`);
  assert.ok(foldRev.explanation.includes('11.8%'));
  assert.ok(foldRev.explanation.includes('15–20'));

  // Shallow stack (only 6x the call): folding must be preferred
  const shallowFold = evaluateDecision({
    ...baseSnap,
    effectiveStack: 150,
    heroStack: 150,
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.equal(shallowFold.assessment, 'good');
  assert.equal(shallowFold.recommendedLabel, 'Fold');
});

test('Sections 4 & 6 (Hands #4 & #10): Early-position 98o and A9o UTG are disciplined folds with clear explanations', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const utgBase = {
    decisionIndex: 0,
    street: 'preflop',
    heroPosition: 'UTG',
    board: [],
    pot: 15,
    toCall: 10,
    currentBet: 10,
    heroStack: 1000,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 1000,
    limpersBefore: 0,
    raisesBefore: 0,
    opponentsInHand: opps,
    playersLeftToAct: opps, // 5 players behind
    playersYetToActCount: 5,
    streetActions: [],
    legalActions: { canFold: true, canCall: true, canRaise: true }
  };

  // Hand #4: 98o UTG raise -> mistake, explains suited vs offsuit connectors, never says "6 players behind"
  const rev98o = evaluateDecision({
    ...utgBase,
    heroCards: parseCards('9h 8d'),
    chosenAction: { type: 'raise', amount: 30, toAmount: 30 }
  });
  assert.equal(rev98o.recommendedLabel, 'Fold');
  assert.ok(['likely_mistake', 'significant_mistake'].includes(rev98o.assessment));
  assert.ok(/suited/i.test(rev98o.explanation));
  assert.ok(!rev98o.explanation.includes('6 players behind'));
  assert.equal(rev98o.stats.potOdds, null, 'Unopened pot must not show misleading BB call pot odds');

  // Hand #10: A9o UTG open-limp -> fold preferred, explains kicker domination
  const revA9o = evaluateDecision({
    ...utgBase,
    heroCards: parseCards('As 9d'),
    chosenAction: { type: 'limp', amount: 10, toAmount: 10 }
  });
  assert.equal(revA9o.recommendedLabel, 'Fold');
  assert.ok(['likely_mistake', 'significant_mistake'].includes(revA9o.assessment));
  assert.ok(/dominat/i.test(revA9o.explanation));
});

test('Section 5 (Hand #6): Small Blind completion with KJo vs 3 limpers is preferred over folding', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const sbSnap = {
    decisionIndex: 0,
    street: 'preflop',
    heroPosition: 'SB',
    heroCards: parseCards('Kh Jd'),
    board: [],
    pot: 45, // 3 limpers (30) + SB (5) + BB (10)
    toCall: 5,
    currentBet: 10,
    heroCurrentBet: 5,
    heroStack: 995,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 1000,
    limpersBefore: 3,
    raisesBefore: 0,
    opponentsInHand: opps.slice(0, 4),
    playersLeftToAct: opps.slice(0, 1), // only BB behind
    playersYetToActCount: 1,
    streetActions: [
      { street: 'preflop', seat: 1, name: 'Marcus', type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 2, name: 'Devon', type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 3, name: 'Tessa', type: 'limp', amount: 10, toAmount: 10 }
    ],
    legalActions: { canFold: true, canCall: true, canRaise: true }
  };

  const completeRev = evaluateDecision({ ...sbSnap, chosenAction: { type: 'limp', amount: 5, toAmount: 10 } });
  const raiseSmallRev = evaluateDecision({ ...sbSnap, chosenAction: { type: 'raise', amount: 20, toAmount: 25 } });
  const foldRev = evaluateDecision({ ...sbSnap, chosenAction: { type: 'fold', amount: 0, toAmount: 0 } });

  assert.equal(completeRev.assessment, 'good');
  assert.equal(completeRev.stats.potOdds.ratioLabel, '9.0 : 1');
  assert.equal(completeRev.stats.potOdds.requiredEquityPct, 10);
  assert.equal(raiseSmallRev.assessment, 'marginal');
  assert.ok(/sizing|limper/i.test(raiseSmallRev.explanation));
  assert.ok(['reasonable', 'marginal'].includes(foldRev.assessment), `Folding KJo SB should not be a severe error, got ${foldRev.assessment}`);
});

test('Section 7 (Hand #15): ATo in HJ vs wide 76% VPIP UTG limper accepts both Fold and Raise', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const wideLimper = {
    seat: 1,
    name: 'Marcus',
    position: 'UTG',
    stack: 990,
    archetype: 'Loose-Passive Friend',
    profile: { ...opps[0].profile, vpip: 0.76, limpFreq: 0.70 }
  };
  const hjSnap = {
    decisionIndex: 0,
    street: 'preflop',
    heroPosition: 'HJ',
    heroCards: parseCards('Ah Td'),
    board: [],
    pot: 25,
    toCall: 10,
    currentBet: 10,
    heroStack: 1000,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 1000,
    limpersBefore: 1,
    raisesBefore: 0,
    opponentsInHand: [wideLimper, ...opps.slice(1, 5)],
    playersLeftToAct: opps.slice(1, 5), // 4 players behind
    playersYetToActCount: 4,
    streetActions: [{ street: 'preflop', seat: 1, name: 'Marcus', position: 'UTG', type: 'limp', amount: 10, toAmount: 10 }],
    legalActions: { canFold: true, canCall: true, canRaise: true }
  };

  const foldRev = evaluateDecision({ ...hjSnap, chosenAction: { type: 'fold', amount: 0, toAmount: 0 } });
  const raiseRev = evaluateDecision({ ...hjSnap, chosenAction: { type: 'raise', amount: 40, toAmount: 40 } });
  const limpRev = evaluateDecision({ ...hjSnap, chosenAction: { type: 'limp', amount: 10, toAmount: 10 } });

  assert.ok(['good', 'reasonable'].includes(foldRev.assessment), `Folding ATo HJ should be accepted, got ${foldRev.assessment}`);
  assert.ok(['good', 'reasonable'].includes(raiseRev.assessment), `Raising ATo HJ vs 76% VPIP limper should be accepted, got ${raiseRev.assessment}`);
  assert.ok(['marginal', 'mistake'].includes(limpRev.assessment), `Limping ATo HJ should be less desirable, got ${limpRev.assessment}`);
});

test('Sections 8 & 9 (Hand #35 Preflop): A6s in BB vs 3 limpers prefers Check, does not label Raise as likely mistake', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const bbSnap = {
    decisionIndex: 0,
    street: 'preflop',
    heroPosition: 'BB',
    heroCards: parseCards('As 6s'),
    board: [],
    pot: 45,
    toCall: 0,
    currentBet: 10,
    heroCurrentBet: 10,
    heroStack: 990,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 1000,
    limpersBefore: 3,
    raisesBefore: 0,
    opponentsInHand: opps.slice(0, 3),
    playersLeftToAct: [],
    playersYetToActCount: 0,
    streetActions: [
      { street: 'preflop', seat: 1, name: 'Marcus', type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 2, name: 'Devon', type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 3, name: 'Tessa', type: 'limp', amount: 10, toAmount: 10 }
    ],
    legalActions: { canFold: false, canCheck: true, canCall: false, canRaise: true }
  };

  const checkRev = evaluateDecision({ ...bbSnap, chosenAction: { type: 'check', amount: 0, toAmount: 10 } });
  const raiseRev = evaluateDecision({ ...bbSnap, chosenAction: { type: 'raise', amount: 20, toAmount: 30 } });

  assert.equal(checkRev.assessment, 'good');
  assert.ok(['reasonable', 'marginal'].includes(raiseRev.assessment), `Raising A6s in BB should not be a likely mistake, got ${raiseRev.assessment}`);
  assert.ok(/sizing|small|3\.0 BB/i.test(raiseRev.explanation), 'Should give raise-sizing feedback for raising only 3 BB over 3 limpers');
  assert.ok(!/out of position against every/i.test(checkRev.explanation));
});

test('Section 10 (Hand #4 Flop): Monotone 1-card flush draw + gutshot counts 12 unique outs, integer cleanOuts, call is marginal', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const draws = analyzeDraws(parseCards('9h 8d'), parseCards('Jd 6d Qd'));
  assert.equal(draws.totalOuts, 12);
  assert.equal(Number.isInteger(draws.cleanOuts), true, 'Clean outs must not use arbitrary fractional discounts');
  assert.equal(draws.isOneCardFlushDraw, true);
  assert.equal(draws.flushDrawQuality, 'weak_one_card');
  assert.ok(draws.drawCautions.length > 0);

  const flopSnap = {
    decisionIndex: 0,
    street: 'flop',
    heroPosition: 'UTG',
    heroCards: parseCards('9h 8d'),
    board: parseCards('Jd 6d Qd'),
    pot: 360, // e.g. 180 prior + 60 bet + 60 call + 60 call
    toCall: 60,
    currentBet: 60,
    heroStack: 970,
    bigBlind: 10,
    effectiveStack: 970,
    spr: 2.7,
    potBeforeOriginalBet: 180,
    originalBetSize: 60,
    originalBetPctOfPot: 33.3,
    potBeforeLastAgg: 180,
    lastAggAmount: 60,
    lastAggPctOfPot: 33.3,
    streetAggressorCount: 1,
    streetCallersAfterLastAgg: 2,
    activeOpponentCount: 3,
    playersInHandCount: 4,
    isInPosition: false,
    isOutOfPosition: true,
    opponentsInHand: opps.slice(0, 3),
    streetActions: [
      { street: 'flop', seat: 1, name: 'Marcus', type: 'bet', amount: 60, toAmount: 60, potBefore: 180 },
      { street: 'flop', seat: 2, name: 'Devon', type: 'call', amount: 60, toAmount: 60, potBefore: 240 },
      { street: 'flop', seat: 3, name: 'Tessa', type: 'call', amount: 60, toAmount: 60, potBefore: 300 }
    ],
    lastAggressor: { street: 'flop', seat: 1, name: 'Marcus', type: 'bet', amount: 60, toAmount: 60, potBefore: 180 },
    chosenAction: { type: 'call', amount: 60, toAmount: 60 }
  };

  const callRev = evaluateDecision(flopSnap);
  const foldRev = evaluateDecision({ ...flopSnap, chosenAction: { type: 'fold', amount: 0, toAmount: 0 } });
  assert.notEqual(callRev.assessment, 'good', 'Calling with weak 1-card 8-high flush draw + gutshot multiway must NOT be graded Good');
  assert.ok(['marginal', 'mistake'].includes(callRev.assessment));
  assert.ok(['good', 'reasonable'].includes(foldRev.assessment), 'Folding must be strongly defensible here');
  assert.equal(callRev.stats.outs, 12);
  assert.equal(Number.isInteger(callRev.stats.cleanOuts), true);
});

test('Section 11 (Hand #35 Flop): Pair + Nut Flush Draw recognizes showdown value + equity and accepts both Check and Bet', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const snap = {
    decisionIndex: 0,
    street: 'flop',
    heroPosition: 'BB',
    heroCards: parseCards('As 6s'),
    board: parseCards('4s 6d Qs'),
    pot: 120,
    toCall: 0,
    currentBet: 0,
    heroStack: 970,
    bigBlind: 10,
    effectiveStack: 970,
    spr: 8.1,
    activeOpponentCount: 3,
    playersInHandCount: 4,
    isInPosition: false,
    isOutOfPosition: true,
    opponentsInHand: opps.slice(0, 3),
    streetActions: [],
    lastAggressor: null
  };

  const checkRev = evaluateDecision({ ...snap, chosenAction: { type: 'check', amount: 0, toAmount: 0 } });
  const betRev = evaluateDecision({ ...snap, chosenAction: { type: 'bet', amount: 60, toAmount: 60 } });

  assert.equal(checkRev.madeHand, 'Second Pair');
  assert.equal(checkRev.assessment, 'good');
  assert.ok(['good', 'reasonable'].includes(betRev.assessment), `Betting pair + nut flush draw should be accepted, got ${betRev.assessment}`);
  assert.ok(/not a pure bluff/i.test(betRev.explanation) || /value, equity/i.test(betRev.explanation));
  assert.ok(/nut flush draw/i.test(checkRev.explanation));
});

test('Section 13: Completed flush on unpaired 4-flush board never claims it loses to "two pair or better"', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const snap = {
    decisionIndex: 0,
    street: 'turn',
    heroPosition: 'CO',
    heroCards: parseCards('6d 5c'),
    board: parseCards('Jd 8d 3d 2d'),
    pot: 220,
    toCall: 100,
    currentBet: 100,
    heroStack: 800,
    bigBlind: 10,
    effectiveStack: 800,
    spr: 3.6,
    potBeforeOriginalBet: 120,
    originalBetSize: 100,
    originalBetPctOfPot: 83.3,
    potBeforeLastAgg: 120,
    lastAggAmount: 100,
    lastAggPctOfPot: 83.3,
    streetAggressorCount: 1,
    streetCallersAfterLastAgg: 0,
    activeOpponentCount: 2,
    playersInHandCount: 3,
    isInPosition: true,
    isOutOfPosition: false,
    opponentsInHand: opps.slice(0, 2),
    streetActions: [{ street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 100, toAmount: 100, potBefore: 120 }],
    lastAggressor: { street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 100, toAmount: 100, potBefore: 120 },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  };

  const rev = evaluateDecision(snap);
  assert.ok(!/two pair or better/i.test(rev.explanation), 'A flush beats two pair, trips, and straights!');
  assert.ok(/higher flush/i.test(rev.explanation), 'Should explain genuine stronger hands (higher flushes)');
});

test('Section 14: River coaching never mentions remaining draws or future-card protection', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const riverCases = [
    // Value bet spot on a coordinated river
    {
      heroCards: parseCards('Ad Kh'),
      board: parseCards('As Jh 8h 4c 2h'),
      toCall: 0,
      chosenAction: { type: 'bet', amount: 50, toAmount: 50 }
    },
    // Facing a big river bet with top pair
    {
      heroCards: parseCards('Ad 9c'),
      board: parseCards('As Qh Js 5c 2d'),
      toCall: 100,
      potBeforeOriginalBet: 100,
      originalBetSize: 100,
      originalBetPctOfPot: 100,
      chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
    },
    // Missed hand checked to Hero on the river
    {
      heroCards: parseCards('9h 8h'),
      board: parseCards('Kh 7h 2c Qd 3s'),
      toCall: 0,
      chosenAction: { type: 'check', amount: 0, toAmount: 0 }
    }
  ];

  for (const c of riverCases) {
    const rev = evaluateDecision({
      decisionIndex: 0,
      street: 'river',
      heroPosition: 'BTN',
      heroCards: c.heroCards,
      board: c.board,
      pot: 100 + c.toCall,
      toCall: c.toCall,
      currentBet: c.toCall,
      heroStack: 850,
      bigBlind: 10,
      effectiveStack: 850,
      spr: 4.5,
      potBeforeOriginalBet: c.potBeforeOriginalBet ?? null,
      originalBetSize: c.originalBetSize ?? 0,
      originalBetPctOfPot: c.originalBetPctOfPot ?? 0,
      activeOpponentCount: 2,
      playersInHandCount: 3,
      isInPosition: true,
      isOutOfPosition: false,
      opponentsInHand: opps.slice(0, 2),
      streetActions: c.toCall > 0 ? [{ street: 'river', seat: 1, name: 'Marcus', type: 'bet', amount: c.toCall, toAmount: c.toCall, potBefore: 100 }] : [],
      lastAggressor: c.toCall > 0 ? { street: 'river', seat: 1, name: 'Marcus', type: 'bet', amount: c.toCall, toAmount: c.toCall, potBefore: 100 } : null,
      chosenAction: c.chosenAction
    });
    assert.ok(!/charge draws|free card|outs to improve|cards to come|protect against draws/i.test(rev.explanation), `River explanation referenced future draws/cards: ${rev.explanation}`);
  }
});

test('Section 16: Monte Carlo range equity exposes transparent methodology and public-range metadata', () => {
  const opps = TABLE_PRESETS.casual_home.opponents().slice(0, 2).map((o, i) => ({
    ...o,
    seat: i + 1,
    preflopAction: 'limp'
  }));
  const res = estimateRangeEquity({
    heroCards: parseCards('As Kd'),
    board: parseCards('Ah 7c 2d'),
    opponents: opps,
    iterations: 200,
    seed: 123
  });
  assert.equal(res.iterations, 200);
  assert.equal(res.opponentCount, 2);
  assert.equal(res.rangeSummaries.length, 2);
  assert.ok(res.methodology.includes('200'));
  assert.ok(/public/i.test(res.methodology));
  assert.ok(/never using hidden opponent cards/i.test(res.methodology));
});

test('KTo positional matrix (UTG fold, HJ usually fold, BTN raise, SB 4 limpers complete, BB 4 limpers check) & river medium-hand no-draws check', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const kto = parseCards('Kh Td');

  const utgRev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'UTG', heroCards: kto, board: [],
    pot: 15, toCall: 10, currentBet: 10, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 0, raisesBefore: 0, opponentsInHand: opps, playersLeftToAct: opps,
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.equal(utgRev.recommendedAction, 'fold');

  const hjRev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'HJ', heroCards: kto, board: [],
    pot: 15, toCall: 10, currentBet: 10, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 0, raisesBefore: 0, opponentsInHand: opps, playersLeftToAct: opps.slice(0, 4),
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.equal(hjRev.recommendedAction, 'fold');
  assert.ok(hjRev.acceptableActions.includes('raise'));

  const btnRev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'BTN', heroCards: kto, board: [],
    pot: 15, toCall: 10, currentBet: 10, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 0, raisesBefore: 0, opponentsInHand: opps, playersLeftToAct: opps.slice(0, 2),
    chosenAction: { type: 'raise', amount: 30, toAmount: 30 }
  });
  assert.equal(btnRev.recommendedAction, 'raise');

  const sb4Rev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'SB', heroCards: kto, board: [],
    pot: 55, toCall: 5, currentBet: 10, heroCurrentBet: 5, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 4, raisesBefore: 0, opponentsInHand: opps, playersLeftToAct: opps.slice(0, 1),
    chosenAction: { type: 'limp', amount: 5, toAmount: 10 }
  });
  assert.equal(sb4Rev.recommendedAction, 'call');
  assert.equal(sb4Rev.assessment, 'good');

  const bb4Rev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'BB', heroCards: kto, board: [],
    pot: 55, toCall: 0, currentBet: 10, heroCurrentBet: 10, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 4, raisesBefore: 0, opponentsInHand: opps.slice(0, 4), playersLeftToAct: [],
    chosenAction: { type: 'check', amount: 0, toAmount: 10 }
  });
  assert.equal(bb4Rev.recommendedAction, 'check');
  assert.equal(bb4Rev.assessment, 'good');

  // Steep 11:1 SB completion also accepts suited/connected hands like Q5s and T9o, while still folding 72o
  const sbQ5s = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'SB', heroCards: parseCards('Qs 5s'), board: [],
    pot: 55, toCall: 5, currentBet: 10, heroCurrentBet: 5, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 4, raisesBefore: 0, opponentsInHand: opps, playersLeftToAct: opps.slice(0, 1),
    chosenAction: { type: 'limp', amount: 5, toAmount: 10 }
  });
  assert.equal(sbQ5s.recommendedAction, 'call');

  const sb72o = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'SB', heroCards: parseCards('7h 2d'), board: [],
    pot: 55, toCall: 5, currentBet: 10, heroCurrentBet: 5, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 4, raisesBefore: 0, opponentsInHand: opps, playersLeftToAct: opps.slice(0, 1),
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.equal(sb72o.recommendedAction, 'fold');

  // Medium-strength river check explanation must NEVER refer to "strong draws"
  const riverMedCheck = evaluateDecision({
    decisionIndex: 0, street: 'river', heroPosition: 'SB', heroCards: kto,
    board: parseCards('Kd 8s 4c 2h 7d'), pot: 90, toCall: 0, currentBet: 0,
    heroStack: 950, bigBlind: 10, effectiveStack: 950, spr: 10.5,
    activeOpponentCount: 3, playersInHandCount: 4, isInPosition: false, isOutOfPosition: true,
    opponentsInHand: opps.slice(0, 3), streetActions: [], lastAggressor: null,
    chosenAction: { type: 'check', amount: 0, toAmount: 0 }
  });
  assert.ok(!/strong draw|drawing hand/i.test(riverMedCheck.explanation), `River explanation mentioned draws: ${riverMedCheck.explanation}`);
});

/* ============================================================================
 * REGRESSION TESTS FOR HEAVILY RERAISED PREFLOP & ACTION-CLOSING ALL-IN BUGS
 * ========================================================================== */

test('Hand #7 regression: AA facing $1.10 all-in into $10.40 pot (canRaise=false) must ALWAYS recommend Call, never Fold', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const passiveAllInOpp = {
    seat: 1,
    name: 'Marcus',
    position: 'CO',
    stack: 0,
    allIn: true,
    archetype: 'Loose-Passive Friend',
    profile: { ...opps[0].profile, pfr: 0.03 },
    preflopAction: 'allin_raise',
    preflopBetLevel: 5
  };

  const snap = {
    decisionIndex: 2,
    street: 'preflop',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('As Ah'),
    board: [],
    pot: 1040, // $10.40
    toCall: 110, // $1.10
    effectiveToCall: 110,
    eligibleCurrentPot: 1040,
    eligibleFinalPot: 1150,
    currentBet: 575,
    heroCurrentBet: 465,
    heroStack: 535,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 575,
    limpersBefore: 0,
    raisesBefore: 4, // 5-bet all-in!
    preflopBetLevel: 5,
    facingAllIn: true,
    closesAction: true,
    allInClosesHand: true,
    opponentsAllInCount: 1,
    opponentsAbleToActCount: 0,
    opponentsInHand: [passiveAllInOpp],
    playersLeftToAct: [],
    lastAggressor: { seat: 1, name: 'Marcus', type: 'allin_raise', amount: 110, toAmount: 575, isAllIn: true },
    preflopAggressor: { seat: 1, name: 'Marcus', type: 'allin_raise', amount: 110, toAmount: 575, isAllIn: true },
    legalActions: { canAct: true, canFold: true, canCall: true, canRaise: false, canAllIn: false }
  };

  const callRev = evaluateDecision({ ...snap, chosenAction: { type: 'call', amount: 110, toAmount: 575 } });
  const foldRev = evaluateDecision({ ...snap, chosenAction: { type: 'fold', amount: 0, toAmount: 465 } });

  assert.equal(callRev.recommendedAction, 'call');
  assert.equal(callRev.assessment, 'good');
  assert.equal(callRev.stats.potOdds.requiredEquityPct, 9.6);
  assert.ok(callRev.stats.rangeEquity.equityPct >= 75, `AA equity should be high, got ${callRev.stats.rangeEquity.equityPct}%`);
  assert.ok(!/far behind/i.test(callRev.explanation), 'AA must NEVER be described as far behind JJ+, AK');
  assert.ok(/5-bet/i.test(callRev.situationLabel), `Expected 5-bet label, got ${callRev.situationLabel}`);
  assert.equal(foldRev.assessment, 'significant_mistake', 'Folding AA facing $1.10 into $10.40 must be graded Significant Mistake');
});

test('Distinguishes 3-bets, 4-bets, 5-bets, and 6-bets accurately in engine snapshots and coaching labels', () => {
  const players = make6Players([1000, 1000, 1000, 1000, 1000, 1000]);
  const table = createTableState({ players, smallBlind: 5, bigBlind: 10, startingStack: 1000, buttonSeat: 0 });
  let st = startNewHand(table, { rng: createSeededRng(777) });

  // Seat order preflop when BTN=0: UTG=3, HJ=4, CO=5, BTN=0, SB=1, BB=2
  st = applyAction(st, { type: 'fold' }); // UTG
  st = applyAction(st, { type: 'fold' }); // HJ
  st = applyAction(st, { type: 'raise', amount: 30 }); // CO open raises (2-bet)
  st = applyAction(st, { type: 'raise', amount: 100 }); // BTN (Hero) 3-bets!
  st = applyAction(st, { type: 'fold' }); // SB
  st = applyAction(st, { type: 'fold' }); // BB
  st = applyAction(st, { type: 'raise', amount: 260 }); // CO 4-bets!
  st = applyAction(st, { type: 'raise', amount: 600 }); // BTN (Hero) 5-bets!
  st = applyAction(st, { type: 'allin' }); // CO 6-bet jams all-in ($10.00)!
  st = applyAction(st, { type: 'call' }); // BTN (Hero) calls closing all-in!

  const heroSnaps = st.decisionSnapshots;
  assert.equal(heroSnaps.length, 3);
  assert.equal(heroSnaps[0].preflopBetLevel, 2); // Hero faced CO's open raise (2-bet)
  assert.equal(heroSnaps[1].preflopBetLevel, 4); // Hero faced CO's 4-bet
  assert.equal(heroSnaps[2].preflopBetLevel, 6); // Hero faced CO's 6-bet all-in!
  assert.equal(heroSnaps[2].facingAllIn, true);
  assert.equal(heroSnaps[2].closesAction, true);
  assert.equal(heroSnaps[2].allInClosesHand, true);
  assert.equal(heroSnaps[2].legalActions.canRaise, false);

  const rev4Bet = evaluateDecision(heroSnaps[1]);
  const rev6Bet = evaluateDecision(heroSnaps[2]);
  assert.ok(/4-bet/i.test(rev4Bet.situationLabel), `Expected 4-bet label, got ${rev4Bet.situationLabel}`);
  assert.ok(/6-bet/i.test(rev6Bet.situationLabel), `Expected 6-bet label, got ${rev6Bet.situationLabel}`);
});

test('AA, KK, QQ, and AK facing 3-bets, 4-bets, and 5-bets evaluate actual hand equity vs range accurately', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeReraiseSnap = ({ cards, betLevel, pot, toCall, heroStack = 800, canRaise = true, allInCloses = false }) => {
    const opp = {
      seat: 1,
      name: 'Priya',
      position: 'CO',
      stack: allInCloses ? 0 : 800,
      allIn: allInCloses,
      archetype: 'Loose-Passive Friend',
      profile: { ...opps[3].profile, pfr: 0.04 },
      preflopAction: allInCloses ? 'allin_raise' : 'reraise',
      preflopBetLevel: betLevel
    };
    return {
      decisionIndex: 0,
      street: 'preflop',
      heroSeat: 0,
      heroPosition: 'BTN',
      heroCards: parseCards(cards),
      board: [],
      pot,
      toCall,
      effectiveToCall: Math.min(toCall, heroStack),
      eligibleCurrentPot: pot,
      eligibleFinalPot: pot + Math.min(toCall, heroStack),
      currentBet: toCall,
      heroCurrentBet: 0,
      heroStack,
      bigBlind: 10,
      smallBlind: 5,
      effectiveStack: heroStack,
      limpersBefore: 0,
      raisesBefore: betLevel - 1,
      preflopBetLevel: betLevel,
      facingAllIn: allInCloses,
      closesAction: allInCloses,
      allInClosesHand: allInCloses,
      opponentsAllInCount: allInCloses ? 1 : 0,
      opponentsAbleToActCount: allInCloses ? 0 : 1,
      opponentsInHand: [opp],
      playersLeftToAct: [],
      lastAggressor: { seat: 1, name: 'Priya', type: allInCloses ? 'allin_raise' : 'reraise', amount: toCall, toAmount: toCall, isAllIn: allInCloses },
      preflopAggressor: { seat: 1, name: 'Priya', type: allInCloses ? 'allin_raise' : 'reraise', amount: toCall, toAmount: toCall, isAllIn: allInCloses },
      legalActions: { canAct: true, canFold: true, canCall: true, canRaise },
      chosenAction: { type: 'call', amount: toCall, toAmount: toCall }
    };
  };

  // AA: raises when canRaise=true on 3-bet/4-bet/5-bet, calls when allInCloses/!canRaise — NEVER folds
  for (const lvl of [3, 4, 5]) {
    const openRev = evaluateDecision(makeReraiseSnap({ cards: 'As Ac', betLevel: lvl, pot: 250, toCall: 100, canRaise: true, allInCloses: false }));
    assert.equal(openRev.recommendedAction, 'raise', `AA should raise ${lvl}-bet when canRaise=true`);
    const closedRev = evaluateDecision(makeReraiseSnap({ cards: 'As Ac', betLevel: lvl, pot: 1200, toCall: 400, canRaise: false, allInCloses: true }));
    assert.equal(closedRev.recommendedAction, 'call', `AA should call closing all-in ${lvl}-bet`);
  }

  // KK: never folds to a passive 3-bet, 4-bet, or 5-bet all-in
  const kk3 = evaluateDecision(makeReraiseSnap({ cards: 'Ks Kh', betLevel: 3, pot: 140, toCall: 70, canRaise: true, allInCloses: false }));
  assert.equal(kk3.recommendedAction, 'raise');
  const kk5AllIn = evaluateDecision(makeReraiseSnap({ cards: 'Ks Kh', betLevel: 5, pot: 1200, toCall: 400, canRaise: false, allInCloses: true }));
  assert.equal(kk5AllIn.recommendedAction, 'call');
  assert.ok(kk5AllIn.stats.rangeEquity.equityPct >= 52, `KK vs tight passive 5-bet range (AA/KK/QQ/AK) should be ~55-60%, got ${kk5AllIn.stats.rangeEquity.equityPct}%`);

  // QQ: continues vs 3-bet, and calls a closing 4-bet all-in with favorable pot odds (25% needed vs ~50%+ equity)
  const qq3 = evaluateDecision(makeReraiseSnap({ cards: 'Qs Qh', betLevel: 3, pot: 140, toCall: 70, canRaise: true, allInCloses: false }));
  assert.ok(['call', 'raise'].includes(qq3.recommendedAction));
  const qq4AllIn = evaluateDecision(makeReraiseSnap({ cards: 'Qs Qh', betLevel: 4, pot: 900, toCall: 300, canRaise: false, allInCloses: true }));
  assert.equal(qq4AllIn.recommendedAction, 'call', `QQ facing 25% pot odds closing 4-bet all-in must call (equity ~${qq4AllIn.stats.rangeEquity.equityPct}%)`);

  // AKs & AKo: continue vs 3-bet, and call closing 4-bet/5-bet all-in when equity exceeds pot odds
  const aks3 = evaluateDecision(makeReraiseSnap({ cards: 'As Ks', betLevel: 3, pot: 140, toCall: 70, canRaise: true, allInCloses: false }));
  assert.ok(['call', 'raise'].includes(aks3.recommendedAction));
  const ako4AllIn = evaluateDecision(makeReraiseSnap({ cards: 'As Kd', betLevel: 4, pot: 900, toCall: 250, canRaise: false, allInCloses: true }));
  assert.equal(ako4AllIn.recommendedAction, 'call', `AKo facing 21.7% pot odds closing 4-bet all-in must call (equity ~${ako4AllIn.stats.rangeEquity.equityPct}%)`);
});

test('Generic conservative fold rules cannot override profitable action-closing all-in calls (including side pots)', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  // Even a non-premium hand like 99 facing $1.10 closing all-in into $10.40 (9.6% required equity) has ~22-35% equity -> MUST call!
  const nonPremSnap = {
    decisionIndex: 0,
    street: 'preflop',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('9s 9d'),
    board: [],
    pot: 1040,
    toCall: 110,
    effectiveToCall: 110,
    eligibleCurrentPot: 1040,
    eligibleFinalPot: 1150,
    currentBet: 575,
    heroCurrentBet: 465,
    heroStack: 535,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 575,
    limpersBefore: 0,
    raisesBefore: 3,
    preflopBetLevel: 4,
    facingAllIn: true,
    closesAction: true,
    allInClosesHand: true,
    opponentsAllInCount: 1,
    opponentsAbleToActCount: 0,
    opponentsInHand: [{
      seat: 1, name: 'Marcus', position: 'CO', stack: 0, allIn: true,
      profile: { ...opps[0].profile, pfr: 0.04 }, preflopAction: 'allin_raise', preflopBetLevel: 4
    }],
    playersLeftToAct: [],
    lastAggressor: { seat: 1, name: 'Marcus', type: 'allin_raise', amount: 110, toAmount: 575, isAllIn: true },
    legalActions: { canAct: true, canFold: true, canCall: true, canRaise: false },
    chosenAction: { type: 'call', amount: 110, toAmount: 575 }
  };
  const rev99 = evaluateDecision(nonPremSnap);
  assert.equal(rev99.recommendedAction, 'call', `99 needing only 9.6% equity vs ~${rev99.stats.rangeEquity.equityPct}% closing all-in must call`);

  // Side-pot effective pot odds in real engine:
  // Seat 1 (SB) has 300, Seat 2 (BB) has 1000, Seat 0 (BTN/Hero) has 500; seats 3,4,5 fold.
  const players = make6Players([500, 300, 1000, 1000, 1000, 1000]);
  const table = createTableState({ players, smallBlind: 5, bigBlind: 10, startingStack: 1000, buttonSeat: 0 });
  let st = startNewHand(table, { rng: createSeededRng(808) });
  st = applyAction(st, { type: 'fold' }); // UTG
  st = applyAction(st, { type: 'fold' }); // HJ
  st = applyAction(st, { type: 'fold' }); // CO
  st = applyAction(st, { type: 'raise', amount: 400 }); // BTN (Hero) raises to 400 (100 left)
  st = applyAction(st, { type: 'allin' }); // SB all-in for 300
  st = applyAction(st, { type: 'allin' }); // BB all-in for 1000!
  st = applyAction(st, { type: 'call' }); // BTN calls remaining 100 (all-in for 500)!

  const snapSide = st.decisionSnapshots[1];
  assert.equal(snapSide.effectiveToCall, 100, 'Effective call must be capped at Hero remaining stack (100), not 600');
  assert.equal(snapSide.hasSidePots, true);
  // Main pot: 300 * 3 = 900 (all 3 eligible); Side pot 1: (500 - 300) * 2 = 400 (Hero + BB eligible) -> total eligible final pot = 1300!
  assert.equal(snapSide.eligibleFinalPot, 1300);
  const revSide = evaluateDecision(snapSide);
  assert.equal(revSide.stats.potOdds.requiredEquityPct, 7.7); // 100 / 1300 = 7.69%
  assert.equal(revSide.stats.rangeEquity.sidePotWeighted, true);
});

test('Small pocket pairs (22–66) in late position accept overlimping against 1 or multiple passive limpers', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  for (const cards of ['2s 2d', '4h 4c', '5s 5h', '6d 6c']) {
    // Facing 1 passive limper on BTN with 46 BB ($4.60) effective stacks
    const rev1 = evaluateDecision({
      decisionIndex: 0,
      street: 'preflop',
      heroPosition: 'BTN',
      heroCards: parseCards(cards),
      board: [],
      pot: 25,
      toCall: 10,
      currentBet: 10,
      heroStack: 1895,
      bigBlind: 10,
      smallBlind: 5,
      effectiveStack: 460, // 46 BB effective (46x the 1 BB limp!)
      limpersBefore: 1,
      raisesBefore: 0,
      opponentsInHand: opps,
      playersLeftToAct: opps.slice(0, 2),
      streetActions: [{ street: 'preflop', seat: 1, name: 'Marcus', type: 'limp', amount: 10, toAmount: 10 }],
      legalActions: { canFold: true, canCall: true, canRaise: true },
      chosenAction: { type: 'limp', amount: 10, toAmount: 10 }
    });
    assert.ok(['good', 'reasonable'].includes(rev1.assessment), `Overlimping ${cards} on BTN vs 1 limper should be accepted, got ${rev1.assessment}`);

    // Facing 2 passive limpers on CO with 46 BB effective stacks
    const rev2 = evaluateDecision({
      decisionIndex: 0,
      street: 'preflop',
      heroPosition: 'CO',
      heroCards: parseCards(cards),
      board: [],
      pot: 35,
      toCall: 10,
      currentBet: 10,
      heroStack: 1895,
      bigBlind: 10,
      smallBlind: 5,
      effectiveStack: 460,
      limpersBefore: 2,
      raisesBefore: 0,
      opponentsInHand: opps,
      playersLeftToAct: opps.slice(0, 3),
      streetActions: [
        { street: 'preflop', seat: 1, name: 'Marcus', type: 'limp', amount: 10, toAmount: 10 },
        { street: 'preflop', seat: 2, name: 'Devon', type: 'limp', amount: 10, toAmount: 10 }
      ],
      legalActions: { canFold: true, canCall: true, canRaise: true },
      chosenAction: { type: 'limp', amount: 10, toAmount: 10 }
    });
    assert.equal(rev2.assessment, 'good', `Overlimping ${cards} on CO vs 2 limpers (46 BB effective) should be Preferred`);
  }
});

test('Postflop bet sizing is evaluated separately from betting action and uses effective contestable all-in ($4.60 vs $18.95)', () => {
  // Real engine hand: Hero (seat 0, BTN) starts with $18.95 (1895), Opponent (seat 2, BB) has $4.70 (470)
  const players = make6Players([1895, 1000, 470, 1000, 1000, 1000]);
  const table = createTableState({ players, smallBlind: 5, bigBlind: 10, startingStack: 1000, buttonSeat: 0 });
  let st = startNewHand(table, { rng: createSeededRng(909) });

  // UTG, HJ, CO fold; BTN (Hero) limps $0.10, SB folds, BB checks -> Flop pot = $0.25 (25), BB has $4.60 (460) left!
  st = applyAction(st, { type: 'fold' });
  st = applyAction(st, { type: 'fold' });
  st = applyAction(st, { type: 'fold' });
  st = applyAction(st, { type: 'call' }); // BTN limps 10 (1885 left)
  st = applyAction(st, { type: 'fold' }); // SB folds (5 dead)
  st = applyAction(st, { type: 'check' }); // BB checks (460 left)
  assert.equal(st.street, 'flop');
  assert.equal(st.pot, 25);
  assert.equal(st.players[2].stack, 460);

  // BB checks flop, Hero shoves nominal all-in ($18.85) when only $4.60 can be contested!
  st = applyAction(st, { type: 'check' });
  st = applyAction(st, { type: 'allin' });

  const flopSnap = st.decisionSnapshots.find((s) => s.street === 'flop');
  assert.equal(flopSnap.nominalWagerTo, 1885);
  assert.equal(flopSnap.effectiveWagerTo, 460, 'Effective contestable wager must be capped at opponent stack ($4.60)');
  assert.equal(flopSnap.effectiveWagerAmount, 460);

  // Give Hero a flopped Set on a dry board into an $0.80 pot to test oversized effective $4.60 shove vs $18.95 nominal
  const setOverbetSnap = {
    ...flopSnap,
    heroCards: parseCards('3s 3d'),
    board: parseCards('Kc 9d 3h'),
    pot: 80,
    nominalWagerTo: 1895,
    nominalWagerAmount: 1895,
    effectiveWagerTo: 460,
    effectiveWagerAmount: 460,
    maxOpponentTotalRemaining: 460,
    chosenAction: { type: 'allin_bet', amount: 1895, toAmount: 1895 }
  };
  const overbetRev = evaluateDecision(setOverbetSnap);
  assert.equal(overbetRev.actionAssessment, 'good', 'Value betting a set is the right action');
  assert.equal(overbetRev.sizingFeedback.verdict, 'severely_oversized');
  assert.equal(overbetRev.sizingFeedback.effectiveAmount, 460);
  assert.equal(overbetRev.sizingFeedback.nominalAmount, 1895);
  assert.equal(overbetRev.sizingFeedback.effectivePctOfPot, 575); // $4.60 / $0.80 = 575% (NOT $18.95 / $0.80 = 2369%!)
  assert.ok(overbetRev.chosenLabel.includes('$4.60 effective'));
  assert.ok(overbetRev.explanation.includes('$4.60'));
  assert.notEqual(overbetRev.assessment, 'good', 'Heavily oversized bet should be flagged separately from the correct bet action');

  // Same $18.95 nominal shove when opponent only has $0.70 left into an $0.80 pot (88% pot effective!) -> Solid Sizing & Good!
  const shallowAllInRev = evaluateDecision({
    ...setOverbetSnap,
    effectiveWagerTo: 70,
    effectiveWagerAmount: 70,
    maxOpponentTotalRemaining: 70
  });
  assert.equal(shallowAllInRev.sizingFeedback.verdict, 'good');
  assert.equal(shallowAllInRev.sizingFeedback.effectivePctOfPot, 88);
  assert.equal(shallowAllInRev.assessment, 'good', 'Nominal $18.95 shove that is only $0.70 effective (88% pot) must NOT be penalized as oversized');

  // Normal well-sized 63% pot value bet ($0.50 into $0.80) -> Good action + Solid Sizing
  const normalBetRev = evaluateDecision({
    ...setOverbetSnap,
    nominalWagerTo: 50,
    nominalWagerAmount: 50,
    effectiveWagerTo: 50,
    effectiveWagerAmount: 50,
    chosenAction: { type: 'bet', amount: 50, toAmount: 50 }
  });
  assert.equal(normalBetRev.actionAssessment, 'good');
  assert.equal(normalBetRev.sizingFeedback.verdict, 'good');
  assert.equal(normalBetRev.assessment, 'good');
});

test('Post-hand TV Broadcast Odds computes exact flop/turn/river odds and multiway preflop odds summing to 100%', () => {
  // 1. Exact river (5 board cards): winner 100%, loser 0%
  const riverWin = calculateBroadcastOdds({
    players: [
      { seat: 0, name: 'You', position: 'BTN', isHuman: true, holeCards: parseCards('As Ah') },
      { seat: 1, name: 'Marcus', position: 'CO', isHuman: false, holeCards: parseCards('Ks Kh') }
    ],
    board: parseCards('Qd 9c 6s 3d 2h')
  });
  assert.equal(riverWin.exact, true);
  assert.equal(riverWin.samples, 1);
  assert.equal(riverWin.players[0].equityPct, 100);
  assert.equal(riverWin.players[1].equityPct, 0);

  // Exact river chop: 50% / 50%
  const riverChop = calculateBroadcastOdds({
    players: [
      { seat: 0, name: 'You', position: 'BTN', isHuman: true, holeCards: parseCards('As 4h') },
      { seat: 1, name: 'Marcus', position: 'CO', isHuman: false, holeCards: parseCards('Ad 3h') }
    ],
    board: parseCards('Kc Qd Jc Tc 9s')
  });
  assert.equal(riverChop.exact, true);
  assert.equal(riverChop.players[0].equityPct, 50);
  assert.equal(riverChop.players[1].equityPct, 50);
  assert.equal(riverChop.players[0].tiePct, 100);

  // 2. Exact turn (4 board cards): pure 9-out flush draw vs top pair (44 unseen cards -> exact 9/44 = 20.5% vs 35/44 = 79.5%)
  const turnOdds = calculateBroadcastOdds({
    players: [
      { seat: 0, name: 'You', position: 'BTN', isHuman: true, holeCards: parseCards('9s 8s') },
      { seat: 1, name: 'Marcus', position: 'BB', isHuman: false, holeCards: parseCards('Kd Qc') }
    ],
    board: parseCards('Ks 5s 2d 3h')
  });
  assert.equal(turnOdds.exact, true);
  assert.equal(turnOdds.samples, 44);
  // 9 spades (minus Ks, 5s, 9s, 8s = 9 remaining spades) win, 35 non-spades lose (8/9 pair still loses to KQ!)
  // Wait: check if 9s 8s hits 9 or 8 -> KQ still wins! Only the 9 remaining spades win = 9/44 = 20.5%!
  assert.equal(turnOdds.players[0].equityPct, 20.5);
  assert.equal(turnOdds.players[1].equityPct, 79.5);

  // 3. Exact flop (3 board cards, 3-way): exhaustive enumeration C(43, 2) = 903 runouts, equities sum to ~100%
  const flopOdds = calculateBroadcastOdds({
    players: [
      { seat: 0, name: 'You', position: 'BTN', isHuman: true, holeCards: parseCards('As Ah') },
      { seat: 1, name: 'Marcus', position: 'CO', isHuman: false, holeCards: parseCards('Ks Kh') },
      { seat: 2, name: 'Devon', position: 'BB', isHuman: false, holeCards: parseCards('7d 6d') }
    ],
    board: parseCards('Qc 9d 2d')
  });
  assert.equal(flopOdds.exact, true);
  assert.equal(flopOdds.samples, 903);
  const flopSum = flopOdds.players.reduce((s, p) => s + p.equityPct, 0);
  assert.ok(Math.abs(flopSum - 100) <= 0.3, `Flop equities should sum to ~100%, got ${flopSum}`);
  assert.ok(flopOdds.players[0].equityPct > 50, 'AA should lead on Qc 9d 2d vs KK and flush draw');

  // 4. Preflop 3-way Monte Carlo: AA strongly favored over KK and 72o, equities sum to ~100%
  const preOdds = calculateBroadcastOdds({
    players: [
      { seat: 0, name: 'You', position: 'BTN', isHuman: true, holeCards: parseCards('As Ah') },
      { seat: 1, name: 'Marcus', position: 'CO', isHuman: false, holeCards: parseCards('Ks Kh') },
      { seat: 2, name: 'Devon', position: 'BB', isHuman: false, holeCards: parseCards('7c 2d') }
    ],
    board: [],
    iterations: 1200,
    seed: 42
  });
  assert.equal(preOdds.exact, false);
  assert.equal(preOdds.samples, 1200);
  const preSum = preOdds.players.reduce((s, p) => s + p.equityPct, 0);
  assert.ok(Math.abs(preSum - 100) <= 0.3, `Preflop equities should sum to ~100%, got ${preSum}`);
  assert.ok(preOdds.players[0].equityPct >= 65, `AA 3-way vs KK & 72o should be ~70-75%, got ${preOdds.players[0].equityPct}%`);

  // 5. HTML renderer displays player names, cards, exact label, and non-coaching-grade disclaimer
  const html = renderBroadcastOddsHtml(turnOdds);
  assert.ok(html.includes('TV Broadcast Odds'));
  assert.ok(html.includes('Exact (44 runouts)'));
  assert.ok(html.includes('20.5%'));
  assert.ok(html.includes('79.5%'));
  assert.ok(html.includes('not used for coaching grade'));
});

/* ============================================================================
 * REGRESSION TESTS FOR POSTFLOP PREMIUMS, ACTION-CONDITIONED RANGES,
 * VALUE-BETTING CALLING RANGES, SHARED BOARDS & IMPACT-WEIGHTED STATS
 * ========================================================================== */

test('Hand #50 regression: QQ on flush-completing multiway turn prefers Fold, and paired-board river prefers Check over $25.10 bet', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, extra = {}) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack: 900,
    allIn: false,
    archetype: opps[idx].archetype,
    profile: { ...opps[idx].profile },
    preflopAction: 'call',
    preflopBetLevel: 2,
    ...extra
  });

  // Hand #50 Flop: J♠ 2♦ 9♠ — Pot $3.00, bet $1.35 + 1 caller, Hero calls -> reasonable/good
  const flopActions = [
    { street: 'flop', seat: 1, name: 'Marcus', type: 'bet', amount: 135, toAmount: 135, potBefore: 300 },
    { street: 'flop', seat: 2, name: 'Devon', type: 'call', amount: 135, toAmount: 135, potBefore: 435 }
  ];
  const flopSnap = {
    decisionIndex: 0,
    street: 'flop',
    heroSeat: 0,
    heroPosition: 'CO',
    heroCards: parseCards('Qs Qd'),
    board: parseCards('Js 2d 9s'),
    pot: 570,
    toCall: 135,
    effectiveToCall: 135,
    currentBet: 135,
    heroStack: 950,
    bigBlind: 10,
    effectiveStack: 950,
    spr: 1.7,
    potBeforeOriginalBet: 300,
    originalBetSize: 135,
    originalBetPctOfPot: 45,
    streetCallersAfterLastAgg: 1,
    activeOpponentCount: 5,
    playersInHandCount: 6,
    opponentsInHand: [
      makeOpp(0, 1, 'UTG'),
      makeOpp(1, 2, 'HJ'),
      makeOpp(2, 3, 'BTN'),
      makeOpp(3, 4, 'SB'),
      makeOpp(4, 5, 'BB')
    ],
    playersLeftToAct: [makeOpp(2, 3, 'BTN'), makeOpp(3, 4, 'SB'), makeOpp(4, 5, 'BB')],
    streetActions: flopActions,
    allActionsSoFar: flopActions,
    lastAggressor: flopActions[0],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 135, toAmount: 135 }
  };
  const flopRev = evaluateDecision(flopSnap);
  assert.ok(['good', 'reasonable', 'uncertain'].includes(flopRev.assessment), `Calling flop with QQ on Js 2d 9s should be reasonable, got ${flopRev.assessment}`);

  // Hand #50 Turn: J♠ 2♦ 9♠ 6♠ — Pot before $9.75; passive bet $6.35, call $6.35, all-in call $3.45, 1 player behind Hero
  const turnActions = [
    ...flopActions,
    { street: 'flop', seat: 0, name: 'You', type: 'call', amount: 135, toAmount: 135, potBefore: 570 },
    { street: 'flop', seat: 3, name: 'Tessa', type: 'call', amount: 135, toAmount: 135, potBefore: 705 },
    { street: 'flop', seat: 4, name: 'Priya', type: 'call', amount: 135, toAmount: 135, potBefore: 840 },
    { street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 635, toAmount: 635, potBefore: 975 },
    { street: 'turn', seat: 2, name: 'Devon', type: 'call', amount: 635, toAmount: 635, potBefore: 1610 },
    { street: 'turn', seat: 4, name: 'Priya', type: 'call', amount: 345, toAmount: 345, potBefore: 2245, isAllIn: true }
  ];
  const turnSnap = {
    decisionIndex: 1,
    street: 'turn',
    heroSeat: 0,
    heroPosition: 'CO',
    heroCards: parseCards('Qs Qd'),
    board: parseCards('Js 2d 9s 6s'),
    pot: 2590, // 975 + 635 + 635 + 345
    toCall: 635,
    effectiveToCall: 635,
    currentBet: 635,
    heroStack: 815,
    bigBlind: 10,
    effectiveStack: 815,
    spr: 0.31,
    potBeforeOriginalBet: 975,
    originalBetSize: 635,
    originalBetPctOfPot: 65.1,
    streetCallersAfterLastAgg: 2,
    opponentsAllInCount: 1,
    opponentsAbleToActCount: 3,
    activeOpponentCount: 4,
    playersInHandCount: 5,
    opponentsInHand: [
      makeOpp(0, 1, 'UTG', { stack: 180 }),
      makeOpp(1, 2, 'HJ', { stack: 180 }),
      makeOpp(2, 3, 'BTN', { stack: 815 }),
      makeOpp(3, 4, 'SB', { stack: 0, allIn: true })
    ],
    playersLeftToAct: [makeOpp(2, 3, 'BTN', { stack: 815 })],
    streetActions: turnActions.filter((a) => a.street === 'turn'),
    allActionsSoFar: turnActions,
    lastAggressor: turnActions[5],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 635, toAmount: 635 }
  };
  const turnCallRev = evaluateDecision(turnSnap);
  const turnFoldRev = evaluateDecision({ ...turnSnap, chosenAction: { type: 'fold', amount: 0, toAmount: 0 } });
  assert.equal(turnCallRev.recommendedAction, 'fold', 'QQ on flush-completing turn facing $6.35 bet + $6.35 call + all-in + player behind should prefer Fold');
  assert.equal(turnFoldRev.assessment, 'good');
  assert.notEqual(turnCallRev.assessment, 'good', 'Calling $6.35 turn must NOT be graded Preferred');
  assert.ok(turnCallRev.stats.rangeEquity.equityPct < 38, `Action-conditioned equity must be realistic (<38%), got ${turnCallRev.stats.rangeEquity.equityPct}%`);
  assert.ok(/flush/i.test(turnCallRev.explanation));

  // Hand #50 River: J♠ 2♦ 9♠ 6♠ 9♥ — Pot $38.60, opponents check to Hero; QQ is Overpair + Board Pair -> Check preferred!
  const riverActions = [
    ...turnActions,
    { street: 'turn', seat: 0, name: 'You', type: 'call', amount: 635, toAmount: 635, potBefore: 2590 },
    { street: 'turn', seat: 3, name: 'Tessa', type: 'call', amount: 635, toAmount: 635, potBefore: 3225 },
    { street: 'river', seat: 1, name: 'Marcus', type: 'check', amount: 0, toAmount: 0, potBefore: 3860 },
    { street: 'river', seat: 2, name: 'Devon', type: 'check', amount: 0, toAmount: 0, potBefore: 3860 }
  ];
  const riverSnap = {
    decisionIndex: 2,
    street: 'river',
    heroSeat: 0,
    heroPosition: 'CO',
    heroCards: parseCards('Qs Qd'),
    board: parseCards('Js 2d 9s 6s 9h'),
    pot: 3860,
    toCall: 0,
    effectiveToCall: 0,
    currentBet: 0,
    heroStack: 3000,
    bigBlind: 10,
    effectiveStack: 2600,
    spr: 0.67,
    activeOpponentCount: 4,
    playersInHandCount: 5,
    opponentsInHand: [
      makeOpp(0, 1, 'UTG', { stack: 2600 }),
      makeOpp(1, 2, 'HJ', { stack: 2600 }),
      makeOpp(2, 3, 'BTN', { stack: 2600 }),
      makeOpp(3, 4, 'SB', { stack: 0, allIn: true })
    ],
    playersLeftToAct: [makeOpp(2, 3, 'BTN', { stack: 2600 })],
    streetActions: riverActions.filter((a) => a.street === 'river'),
    allActionsSoFar: riverActions,
    lastAggressor: null,
    legalActions: { canCheck: true, canBet: true, canFold: false },
    chosenAction: { type: 'check', amount: 0, toAmount: 0 }
  };
  const riverRev = evaluateDecision(riverSnap);
  assert.equal(riverRev.recommendedAction, 'check', 'QQ (overpair + shared board pair) on 3-flush paired river must prefer Check over a $25.10 value bet');
  assert.equal(riverRev.assessment, 'good');
  assert.ok(riverRev.stats.valueBetMetrics, 'Should compute calling-range equity for river value-bet check');
  assert.ok(riverRev.stats.valueBetMetrics.equityWhenCalledPct < 52, `Calling-range equity on river should be low (<52%), got ${riverRev.stats.valueBetMetrics.equityWhenCalledPct}%`);
});

test('Hand #55 regression: AK TPTK evaluates flop raise/call, turn passive donk-lead + caller as Fold, and cheap $2.70 river all-in accurately', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, extra = {}) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack: 900,
    allIn: false,
    archetype: opps[idx].archetype,
    profile: { ...opps[idx].profile },
    preflopAction: 'call',
    preflopBetLevel: 2,
    ...extra
  });

  // Hand #55 Flop: 2♠ 9♣ K♥ — opp bets $0.90 into $2.00; Call preferred, Raise defensible alternative
  const flopActions = [
    { street: 'flop', seat: 1, name: 'Marcus', type: 'bet', amount: 90, toAmount: 90, potBefore: 200 }
  ];
  const flopSnap = {
    decisionIndex: 0,
    street: 'flop',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Ac Kc'),
    board: parseCards('2s 9c Kh'),
    pot: 290,
    toCall: 90,
    effectiveToCall: 90,
    currentBet: 90,
    heroStack: 950,
    bigBlind: 10,
    effectiveStack: 950,
    potBeforeOriginalBet: 200,
    originalBetSize: 90,
    originalBetPctOfPot: 45,
    streetCallersAfterLastAgg: 0,
    activeOpponentCount: 3,
    playersInHandCount: 4,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'SB'), makeOpp(2, 3, 'BB')],
    playersLeftToAct: [],
    streetActions: flopActions,
    allActionsSoFar: flopActions,
    lastAggressor: flopActions[0],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'raise', amount: 200, toAmount: 200 }
  };
  const flopRaiseRev = evaluateDecision(flopSnap);
  assert.equal(flopRaiseRev.recommendedAction, 'call');
  assert.ok(['good', 'reasonable'].includes(flopRaiseRev.assessment), `Raising AK on dry flop should be reasonable alternative, got ${flopRaiseRev.assessment}`);

  // Hand #55 Turn: 2♠ 9♣ K♥ Q♠ — Pot $8.00; passive opp who called flop raise leads $4.80, another opp calls
  const turnHistory = [
    ...flopActions,
    { street: 'flop', seat: 0, name: 'You', type: 'raise', amount: 200, toAmount: 200, potBefore: 290 },
    { street: 'flop', seat: 1, name: 'Marcus', type: 'call', amount: 110, toAmount: 200, potBefore: 490 },
    { street: 'flop', seat: 2, name: 'Devon', type: 'call', amount: 200, toAmount: 200, potBefore: 600 },
    { street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 480, toAmount: 480, potBefore: 800 },
    { street: 'turn', seat: 2, name: 'Devon', type: 'call', amount: 480, toAmount: 480, potBefore: 1280 }
  ];
  const turnSnap = {
    decisionIndex: 1,
    street: 'turn',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Ac Kc'),
    board: parseCards('2s 9c Kh Qs'),
    pot: 1760, // 800 + 480 + 480
    toCall: 480,
    effectiveToCall: 480,
    currentBet: 480,
    heroStack: 750,
    bigBlind: 10,
    effectiveStack: 750,
    potBeforeOriginalBet: 800,
    originalBetSize: 480,
    originalBetPctOfPot: 60,
    streetCallersAfterLastAgg: 1,
    activeOpponentCount: 2,
    playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG', { stack: 270 }), makeOpp(1, 2, 'SB', { stack: 270 })],
    playersLeftToAct: [],
    streetActions: turnHistory.filter((a) => a.street === 'turn'),
    allActionsSoFar: turnHistory,
    lastAggressor: turnHistory[4],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 480, toAmount: 480 }
  };
  const turnCallRev = evaluateDecision(turnSnap);
  assert.equal(turnCallRev.recommendedAction, 'fold', 'AK TPTK facing passive turn donk-lead after flop raise + caller should prefer Fold');
  assert.notEqual(turnCallRev.assessment, 'good', 'Calling turn must NOT be graded Preferred');
  assert.ok(turnCallRev.stats.rangeEquity.equityPct < 45, `Action-conditioned turn equity should drop below 45%, got ${turnCallRev.stats.rangeEquity.equityPct}%`);

  // Hand #55 River: 2♠ 9♣ K♥ Q♠ 6♠ — Pot $22.40, opp jams $2.70 all-in with 1 player behind (~9.7% needed)
  const riverHistory = [
    ...turnHistory,
    { street: 'turn', seat: 0, name: 'You', type: 'call', amount: 480, toAmount: 480, potBefore: 1760 },
    { street: 'river', seat: 1, name: 'Marcus', type: 'allin_bet', amount: 270, toAmount: 270, potBefore: 2240, isAllIn: true }
  ];
  const riverSnap = {
    decisionIndex: 2,
    street: 'river',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Ac Kc'),
    board: parseCards('2s 9c Kh Qs 6s'),
    pot: 2510, // 2240 + 270
    toCall: 270,
    effectiveToCall: 270,
    currentBet: 270,
    heroStack: 270,
    bigBlind: 10,
    effectiveStack: 270,
    potBeforeOriginalBet: 2240,
    originalBetSize: 270,
    originalBetPctOfPot: 12.1,
    streetCallersAfterLastAgg: 0,
    opponentsAllInCount: 1,
    opponentsAbleToActCount: 1,
    activeOpponentCount: 2,
    playersInHandCount: 3,
    opponentsInHand: [
      makeOpp(0, 1, 'UTG', { stack: 0, allIn: true }),
      makeOpp(1, 2, 'SB', { stack: 270 })
    ],
    playersLeftToAct: [makeOpp(1, 2, 'SB', { stack: 270 })],
    streetActions: riverHistory.filter((a) => a.street === 'river'),
    allActionsSoFar: riverHistory,
    lastAggressor: riverHistory[riverHistory.length - 1],
    legalActions: { canFold: true, canCall: true, canRaise: false },
    chosenAction: { type: 'call', amount: 270, toAmount: 270 }
  };
  const riverCallRev = evaluateDecision(riverSnap);
  assert.equal(riverCallRev.stats.potOdds.requiredEquityPct, 9.7);
  assert.ok(riverCallRev.stats.rangeEquity.equityPct < 48, `Action-conditioned river equity should be realistic (<48%, not 55%), got ${riverCallRev.stats.rangeEquity.equityPct}%`);
  assert.ok(['good', 'reasonable', 'uncertain'].includes(riverCallRev.assessment), `Calling $2.70 into $25.10 (9.7% needed) should remain defensible, got ${riverCallRev.assessment}`);
});

test('Hand #57 & Hands #48/#60: AQo HJ vs loose limper is strict value raise (overlimp tagged overlimp_mistake, not open_limp); SB completions preserved', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();

  // Hand #57: AQo in HJ vs 1 ultra-loose limper
  const aqoSnap = {
    decisionIndex: 0,
    street: 'preflop',
    heroPosition: 'HJ',
    heroCards: parseCards('As Qd'),
    board: [],
    pot: 25,
    toCall: 10,
    currentBet: 10,
    heroStack: 1000,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 1000,
    limpersBefore: 1,
    raisesBefore: 0,
    opponentsInHand: opps,
    playersLeftToAct: opps.slice(1, 5),
    streetActions: [{ street: 'preflop', seat: 1, name: 'Marcus', type: 'limp', amount: 10, toAmount: 10 }],
    legalActions: { canFold: true, canCall: true, canRaise: true }
  };
  const aqoLimpRev = evaluateDecision({ ...aqoSnap, chosenAction: { type: 'limp', amount: 10, toAmount: 10 } });
  assert.equal(aqoLimpRev.recommendedAction, 'raise');
  assert.ok(!aqoLimpRev.acceptableActions.includes('fold'), 'Folding AQo vs a loose limper must NOT be an accepted alternative');
  assert.ok(!/folding is a reasonable/i.test(aqoLimpRev.explanation), 'Explanation must not suggest folding AQo vs a loose limper');
  assert.equal(aqoLimpRev.assessment, 'likely_mistake', 'Overlimping AQo vs a loose limper should be graded Likely Mistake');
  assert.ok(aqoLimpRev.mistakeTags.includes('overlimp_mistake'));
  assert.ok(!aqoLimpRev.mistakeTags.includes('open_limp'), 'Limping behind a limper is overlimping, NOT open-limping');

  // Hand #48: Q7s SB vs 4 limpers ($0.05 into $0.55) -> Complete preferred
  const q7sRev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'SB', heroCards: parseCards('Qs 7s'), board: [],
    pot: 55, toCall: 5, currentBet: 10, heroCurrentBet: 5, heroStack: 995, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 4, raisesBefore: 0, opponentsInHand: opps, playersLeftToAct: opps.slice(0, 1),
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 5, toAmount: 10 }
  });
  assert.equal(q7sRev.recommendedAction, 'call');
  assert.equal(q7sRev.assessment, 'good');

  // Hand #60: 75s SB vs 1 limper -> Complete preferred, Fold accepted
  const s75Rev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'SB', heroCards: parseCards('7s 5s'), board: [],
    pot: 25, toCall: 5, currentBet: 10, heroCurrentBet: 5, heroStack: 995, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 1, raisesBefore: 0, opponentsInHand: opps.slice(0, 2), playersLeftToAct: opps.slice(0, 1),
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.equal(s75Rev.recommendedAction, 'call');
  assert.equal(s75Rev.assessment, 'reasonable');
});

test('Double-paired board Ace-high kicker classification, action-conditioned range narrowing, and impact-weighted session scoring', () => {
  // 1. Double-paired board with Ace kicker (AQ on TT377)
  const madeAQ = classifyMadeHand(parseCards('As Qd'), parseCards('Ts Td 3c 7h 7s'));
  assert.equal(madeAQ.subType, 'board_two_pair_ace_kicker');
  assert.equal(madeAQ.isSharedBoardTwoPair, true);
  assert.ok(/splitting with other Aces/i.test(madeAQ.boardOnlyNote));

  // 2. Action-conditioned range narrowing: equity of QQ on Js 2d 9s 6s drops sharply when passive opp bets big on turn vs checks
  const opps = TABLE_PRESETS.casual_home.opponents();
  const oppBase = {
    seat: 1, name: 'Marcus', position: 'UTG', stack: 900,
    profile: { ...opps[0].profile }, preflopAction: 'limp', preflopBetLevel: 1
  };
  const checkedEq = estimateRangeEquity({
    heroCards: parseCards('Qs Qd'),
    board: parseCards('Js 2d 9s 6s'),
    opponents: [oppBase],
    allActionsSoFar: [
      { street: 'flop', seat: 1, type: 'check', amount: 0, potBefore: 100 },
      { street: 'turn', seat: 1, type: 'check', amount: 0, potBefore: 100 }
    ],
    iterations: 500,
    seed: 505
  });
  const heavyBetEq = estimateRangeEquity({
    heroCards: parseCards('Qs Qd'),
    board: parseCards('Js 2d 9s 6s'),
    opponents: [oppBase],
    allActionsSoFar: [
      { street: 'flop', seat: 1, type: 'bet', amount: 60, potBefore: 100 },
      { street: 'turn', seat: 1, type: 'bet', amount: 200, potBefore: 220 }
    ],
    iterations: 500,
    seed: 505
  });
  assert.ok(heavyBetEq.equity < checkedEq.equity - 0.15, `Action-conditioned betting range must drop QQ equity sharply (checked ${checkedEq.equityPct}% vs bet ${heavyBetEq.equityPct}%)`);

  // 3. Equity vs calling range is lower than equity vs full range for QQ on J♠ 2♦ 9♠ 6♠ 9♥
  const fullRiverEq = estimateRangeEquity({
    heroCards: parseCards('Qs Qd'),
    board: parseCards('Js 2d 9s 6s 9h'),
    opponents: [oppBase],
    allActionsSoFar: [
      { street: 'flop', seat: 1, type: 'call', amount: 135, potBefore: 300 },
      { street: 'turn', seat: 1, type: 'call', amount: 635, potBefore: 975 },
      { street: 'river', seat: 1, type: 'check', amount: 0, potBefore: 3860 }
    ],
    iterations: 500,
    seed: 506
  });
  const vbRiver = estimateValueBetMetrics({
    heroCards: parseCards('Qs Qd'),
    board: parseCards('Js 2d 9s 6s 9h'),
    opponents: [oppBase],
    allActionsSoFar: [
      { street: 'flop', seat: 1, type: 'call', amount: 135, potBefore: 300 },
      { street: 'turn', seat: 1, type: 'call', amount: 635, potBefore: 975 },
      { street: 'river', seat: 1, type: 'check', amount: 0, potBefore: 3860 }
    ],
    betFraction: 0.65,
    boardDanger: true,
    iterations: 500,
    seed: 506
  });
  assert.ok(vbRiver.equityWhenCalled <= fullRiverEq.equity + 0.02, `Calling-range equity (${vbRiver.equityWhenCalledPct}%) should not exceed full-range equity (${fullRiverEq.equityPct}%)`);

  // 4. Impact-weighted scoring penalizes an expensive $6.35 turn mistake far more than a $0.05 preflop spot
  let stats = createInitialStatsState();
  const tinyGoodRev = { street: 'preflop', heroPosition: 'SB', pot: 15, toCall: 5, chosenAction: { type: 'fold' }, recommendedAction: 'fold', assessment: 'good', assessmentMeta: { isAccurate: true }, mistakeTags: [] };
  const bigMistakeRev = { street: 'turn', heroPosition: 'CO', pot: 2590, toCall: 635, chosenAction: { type: 'call', amount: 635 }, recommendedAction: 'fold', assessment: 'significant_mistake', assessmentMeta: { isAccurate: false }, mistakeTags: ['incorrect_call'] };
  const mockHand = {
    handNumber: 1,
    board: parseCards('Js 2d 9s 6s 9h'),
    players: [{ seat: 0, isHuman: true, name: 'You', totalBet: 770, stack: 230, folded: false, holeCards: parseCards('Qs Qd') }],
    actions: [],
    showdown: { uncontested: false, payouts: { 0: 0 } }
  };
  stats = recordCompletedHand(stats, {
    handState: mockHand,
    reviews: [tinyGoodRev, tinyGoodRev, tinyGoodRev, bigMistakeRev],
    snapshots: [
      { bigBlind: 10, effectiveToCall: 5 },
      { bigBlind: 10, effectiveToCall: 5 },
      { bigBlind: 10, effectiveToCall: 5 },
      { bigBlind: 10, effectiveToCall: 635 }
    ]
  });
  const sum = summarizeStats(stats.session);
  assert.equal(sum.accuracyPct, 75); // 3/4 unweighted
  assert.ok(sum.impactWeightedPct < 55, `Expensive $6.35 mistake must pull impact-weighted score far below unweighted 75%, got ${sum.impactWeightedPct}%`);
  assert.equal(sum.bigPotDecisions, 1);
  assert.equal(sum.bigPotAccurate, 0);
  assert.notEqual(sum.decisionGrade, 'A+');
});

test('Pairing the top board card keeps Second Pair as Second Pair + Board Pair (never promotes Fives to Top Pair + Board Pair)', () => {
  // Flop: Qs 5d 2c with Ah 5s -> Second Pair
  const flopMade = classifyMadeHand(parseCards('Ah 5s'), parseCards('Qs 5d 2c'));
  assert.equal(flopMade.subType, 'second_pair');
  assert.equal(flopMade.detailedCategory, 'Second Pair');

  // Turn pairs the top card (Qd): Qs 5d 2c Qd -> MUST be Second Pair + Board Pair (NOT Top Pair + Board Pair!)
  const turnMade = classifyMadeHand(parseCards('Ah 5s'), parseCards('Qs 5d 2c Qd'));
  assert.equal(turnMade.subType, 'second_pair_board_pair');
  assert.equal(turnMade.detailedCategory, 'Two Pair (Second Pair + Board Pair)');
  assert.equal(turnMade.isSharedBoardTwoPair, true);
  assert.equal(turnMade.strengthTier, 'medium');

  // Pocket 88 on Qs 5d 2c Qd must NOT be classified as Overpair + Board Pair (8 < Q!)
  const pocket88 = classifyMadeHand(parseCards('8s 8h'), parseCards('Qs 5d 2c Qd'));
  assert.equal(pocket88.subType, 'second_pair_board_pair');
  assert.ok(!/Overpair/i.test(pocket88.detailedCategory));

  // True Top Pair + Board Pair (Ks 9d on Kd 7s 7c 3h) still classifies accurately!
  const trueTopBoard = classifyMadeHand(parseCards('Ks 9d'), parseCards('Kd 7s 7c 3h'));
  assert.equal(trueTopBoard.subType, 'top_pair_board_pair');
  assert.equal(trueTopBoard.detailedCategory, 'Two Pair (Top Pair + Board Pair)');

  // Coaching on Qs 5d 2c Qd multiway checked to Hero with Ah 5s should prefer Check for pot control, NOT auto value-bet
  const opps = TABLE_PRESETS.casual_home.opponents();
  const turnRev = evaluateDecision({
    decisionIndex: 0,
    street: 'turn',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Ah 5s'),
    board: parseCards('Qs 5d 2c Qd'),
    pot: 90,
    toCall: 0,
    effectiveToCall: 0,
    currentBet: 0,
    heroStack: 950,
    bigBlind: 10,
    effectiveStack: 950,
    activeOpponentCount: 2,
    playersInHandCount: 3,
    opponentsInHand: opps.slice(0, 2).map((o, i) => ({ ...o, seat: i + 1, preflopAction: 'limp', preflopBetLevel: 1 })),
    streetActions: [],
    allActionsSoFar: [],
    lastAggressor: null,
    legalActions: { canCheck: true, canBet: true },
    chosenAction: { type: 'check', amount: 0, toAmount: 0 }
  });
  assert.equal(turnRev.madeHand, 'Two Pair (Second Pair + Board Pair)');
  assert.equal(turnRev.recommendedAction, 'check');
  assert.equal(turnRev.assessment, 'good');
});

/* ============================================================================
 * REGRESSION TESTS FOR 60-HAND SESSION REVIEW (HANDS #13, #18, #20, #22,
 * #23, #31, #34, #46, #48, #50, #60 + ANTI-OVER-CONSERVATISM CHECKS)
 * ========================================================================== */

test('Hands #13 & #20 regression: multiway passive river bet + caller(s) narrows equity and makes folding KQo / TT preferred or reasonable (never significant mistake)', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, extra = {}) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack: 600,
    allIn: false,
    archetype: opps[idx].archetype,
    profile: { ...opps[idx].profile, vpip: 0.78, pfr: 0.03, bluffFreq: 0.05 },
    preflopAction: 'limp',
    preflopBetLevel: 1,
    ...extra
  });

  // Hand #13: KQo on 4-K-3-J-2, calling station bets $3.90 into $6.00 + 1 caller
  const h13Actions = [
    { street: 'flop', seat: 1, name: 'Marcus', type: 'call', amount: 60, toAmount: 60, potBefore: 120 },
    { street: 'flop', seat: 2, name: 'Devon', type: 'call', amount: 60, toAmount: 60, potBefore: 180 },
    { street: 'turn', seat: 1, name: 'Marcus', type: 'call', amount: 150, toAmount: 150, potBefore: 300 },
    { street: 'turn', seat: 2, name: 'Devon', type: 'call', amount: 150, toAmount: 150, potBefore: 450 },
    { street: 'river', seat: 1, name: 'Marcus', type: 'bet', amount: 390, toAmount: 390, potBefore: 600 },
    { street: 'river', seat: 2, name: 'Devon', type: 'call', amount: 390, toAmount: 390, potBefore: 990 }
  ];
  const h13Snap = {
    decisionIndex: 2,
    street: 'river',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Kd Qc'),
    board: parseCards('4s Kh 3d Jc 2h'),
    pot: 1380,
    toCall: 390,
    effectiveToCall: 390,
    currentBet: 390,
    heroStack: 600,
    bigBlind: 10,
    effectiveStack: 600,
    potBeforeOriginalBet: 600,
    originalBetSize: 390,
    originalBetPctOfPot: 65,
    streetCallersAfterLastAgg: 1,
    activeOpponentCount: 2,
    playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO')],
    playersLeftToAct: [],
    streetActions: h13Actions.filter((a) => a.street === 'river'),
    allActionsSoFar: h13Actions,
    lastAggressor: h13Actions[4],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  };
  const h13Fold = evaluateDecision(h13Snap);
  assert.ok(['good', 'reasonable'].includes(h13Fold.assessment), `Folding KQo vs passive $3.90 river bet + caller must be good/reasonable (never significant mistake), got ${h13Fold.assessment}`);
  assert.equal(h13Fold.recommendedAction, 'fold');
  assert.ok(h13Fold.stats.rangeEquity.equityPct < 50, `Action-conditioned river equity vs bet + call must drop well below 66.3%, got ${h13Fold.stats.rangeEquity.equityPct}%`);

  // Hand #20: TT on 7-6-9-J-9 facing river bet + 2 callers
  const h20Actions = [
    { street: 'river', seat: 1, name: 'Marcus', type: 'bet', amount: 200, toAmount: 200, potBefore: 400 },
    { street: 'river', seat: 2, name: 'Devon', type: 'call', amount: 200, toAmount: 200, potBefore: 600 },
    { street: 'river', seat: 3, name: 'Tessa', type: 'call', amount: 200, toAmount: 200, potBefore: 800 }
  ];
  const h20Snap = {
    decisionIndex: 2,
    street: 'river',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Ts Th'),
    board: parseCards('7c 6d 9s Jh 9c'),
    pot: 1000,
    toCall: 200,
    effectiveToCall: 200,
    currentBet: 200,
    heroStack: 700,
    bigBlind: 10,
    effectiveStack: 700,
    potBeforeOriginalBet: 400,
    originalBetSize: 200,
    originalBetPctOfPot: 50,
    streetCallersAfterLastAgg: 2,
    activeOpponentCount: 3,
    playersInHandCount: 4,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'HJ'), makeOpp(2, 3, 'CO')],
    playersLeftToAct: [],
    streetActions: h20Actions,
    allActionsSoFar: h20Actions,
    lastAggressor: h20Actions[0],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 200, toAmount: 200 }
  };
  const h20Call = evaluateDecision(h20Snap);
  assert.equal(h20Call.recommendedAction, 'fold', 'TT on 7-6-9-J-9 facing river bet + 2 callers should prefer Fold');
  assert.ok(!/Overpair/i.test(h20Call.madeHand), `TT on 7-6-9-J-9 is below J, not an overpair: ${h20Call.madeHand}`);
});

test('Hand #18 regression: calling station heavy river bet narrows betting range so QTo equity is realistic (far below 73.6%)', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const callingStation = {
    seat: 1,
    name: 'Devon',
    position: 'CO',
    stack: 500,
    allIn: false,
    profile: { ...opps[1].profile, vpip: 0.80, pfr: 0.03, bluffFreq: 0.04 },
    preflopAction: 'limp',
    preflopBetLevel: 1
  };
  const actions = [
    { street: 'flop', seat: 1, name: 'Devon', type: 'call', amount: 40, potBefore: 60 },
    { street: 'turn', seat: 1, name: 'Devon', type: 'call', amount: 80, potBefore: 140 },
    { street: 'river', seat: 1, name: 'Devon', type: 'bet', amount: 240, potBefore: 300 }
  ];
  const eq = estimateRangeEquity({
    heroCards: parseCards('Qd Tc'),
    board: parseCards('Qs 9s 4d 7h 2s'),
    opponents: [callingStation],
    allActionsSoFar: actions,
    iterations: 600,
    seed: 1818
  });
  assert.ok(eq.equityPct < 55, `Calling station betting 80% pot on 3-flush river should drop QTo equity far below 73.6%, got ${eq.equityPct}%`);
});

test('Hand #22 regression: KTs on 2-T-2-2 turn is Vulnerable Full House (Pair + Board Trips) and prefers Check over shoving into 4 opponents', () => {
  const made = classifyMadeHand(parseCards('Ks Ts'), parseCards('2d Tc 2h 2s'));
  assert.equal(made.subType, 'vulnerable_board_trips_full_house');
  assert.equal(made.detailedCategory, 'Vulnerable Full House (Pair + Board Trips)');
  assert.equal(made.strengthTier, 'medium');
  assert.ok(/four of a kind|quads|higher pocket pair/i.test(made.boardOnlyNote));

  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, extra = {}) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack: 600,
    allIn: false,
    profile: { ...opps[idx].profile },
    preflopAction: 'call',
    preflopBetLevel: 2,
    ...extra
  });
  const history = [
    { street: 'preflop', seat: 1, name: 'Marcus', type: 'raise', amount: 30, toAmount: 30, potBefore: 15 },
    { street: 'flop', seat: 1, name: 'Marcus', type: 'bet', amount: 120, toAmount: 120, potBefore: 205 },
    { street: 'flop', seat: 2, name: 'Devon', type: 'call', amount: 120, toAmount: 120, potBefore: 325 },
    { street: 'flop', seat: 3, name: 'Tessa', type: 'call', amount: 120, toAmount: 120, potBefore: 445 },
    { street: 'flop', seat: 4, name: 'Priya', type: 'call', amount: 120, toAmount: 120, potBefore: 565 }
  ];
  const snap = {
    decisionIndex: 1,
    street: 'turn',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Ks Ts'),
    board: parseCards('2d Tc 2h 2s'),
    pot: 805,
    toCall: 0,
    effectiveToCall: 0,
    currentBet: 0,
    heroStack: 400,
    bigBlind: 10,
    effectiveStack: 400,
    activeOpponentCount: 4,
    playersInHandCount: 5,
    opponentsInHand: [
      makeOpp(0, 1, 'UTG', { preflopAction: 'raise' }),
      makeOpp(1, 2, 'HJ'),
      makeOpp(2, 3, 'CO'),
      makeOpp(3, 4, 'SB')
    ],
    playersLeftToAct: [],
    streetActions: [],
    allActionsSoFar: history,
    lastAggressor: null,
    legalActions: { canCheck: true, canBet: true, canAllIn: true },
    chosenAction: { type: 'allin_bet', amount: 400, toAmount: 400, isAllIn: true }
  };
  const shoveRev = evaluateDecision(snap);
  const checkRev = evaluateDecision({ ...snap, chosenAction: { type: 'check', amount: 0, toAmount: 0 } });
  assert.equal(checkRev.recommendedAction, 'check', 'KTs on 2-T-2-2 multiway vs 4 opponents + preflop raiser should prefer Check');
  assert.equal(checkRev.assessment, 'good');
  assert.notEqual(shoveRev.assessment, 'good', 'Shoving $4 into 4 opponents on 2-T-2-2 must NOT be graded Preferred');
  assert.ok(/JJ\+|higher pocket pair/i.test(shoveRev.explanation));
  assert.ok(/quads|four of a kind/i.test(shoveRev.explanation));
});

test('Hand #23 regression: Q5o on J-5-3-J-4 is Second Pair + Board Pair on turn & river and checking 5-way is Preferred (never missed value)', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack: 950,
    allIn: false,
    profile: { ...opps[idx].profile },
    preflopAction: 'limp',
    preflopBetLevel: 1
  });
  const fiveOpps = [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'HJ'), makeOpp(2, 3, 'CO'), makeOpp(3, 4, 'BTN'), makeOpp(4, 5, 'SB')];

  for (const [street, boardStr] of [['turn', 'Jh 5c 3d Js'], ['river', 'Jh 5c 3d Js 4h']]) {
    const rev = evaluateDecision({
      decisionIndex: 1,
      street,
      heroSeat: 0,
      heroPosition: 'BB',
      heroCards: parseCards('Qc 5d'),
      board: parseCards(boardStr),
      pot: 60,
      toCall: 0,
      effectiveToCall: 0,
      currentBet: 0,
      heroStack: 990,
      bigBlind: 10,
      effectiveStack: 950,
      activeOpponentCount: 5,
      playersInHandCount: 6,
      opponentsInHand: fiveOpps,
      playersLeftToAct: [],
      streetActions: [],
      allActionsSoFar: [],
      lastAggressor: null,
      legalActions: { canCheck: true, canBet: true },
      chosenAction: { type: 'check', amount: 0, toAmount: 0 }
    });
    assert.equal(rev.madeHand, 'Two Pair (Second Pair + Board Pair)', `Hand #23 ${street} must NOT be Top Pair + Board Pair`);
    assert.equal(rev.recommendedAction, 'check', `Hand #23 ${street} should prefer Check 6-way`);
    assert.equal(rev.assessment, 'good');
    assert.ok(!rev.mistakeTags.includes('missed_value'), `Hand #23 ${street} check must NOT be tagged missed_value`);
  }
});

test('Hand #31 regression: Q♣ 6♣ (no spade) on 3♠ 3♥ 6♠ Q♠ 7♠ facing $4.60 passive river bet has low narrowed equity and prefers Fold', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const opp = {
    seat: 1,
    name: 'Marcus',
    position: 'CO',
    stack: 300,
    allIn: false,
    profile: { ...opps[0].profile, vpip: 0.78, pfr: 0.03, bluffFreq: 0.05 },
    preflopAction: 'limp',
    preflopBetLevel: 1
  };
  const actions = [
    { street: 'flop', seat: 1, name: 'Marcus', type: 'call', amount: 50, toAmount: 50, potBefore: 100 },
    { street: 'turn', seat: 1, name: 'Marcus', type: 'call', amount: 150, toAmount: 150, potBefore: 250 },
    { street: 'river', seat: 1, name: 'Marcus', type: 'bet', amount: 460, toAmount: 460, potBefore: 710 }
  ];
  const snap = {
    decisionIndex: 2,
    street: 'river',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Qc 6c'),
    board: parseCards('3s 3h 6s Qs 7s'),
    pot: 1170,
    toCall: 460,
    effectiveToCall: 460,
    currentBet: 460,
    heroStack: 600,
    bigBlind: 10,
    effectiveStack: 600,
    potBeforeOriginalBet: 710,
    originalBetSize: 460,
    originalBetPctOfPot: 64.8,
    streetCallersAfterLastAgg: 0,
    activeOpponentCount: 1,
    playersInHandCount: 2,
    opponentsInHand: [opp],
    playersLeftToAct: [],
    streetActions: [actions[2]],
    allActionsSoFar: actions,
    lastAggressor: actions[2],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 460, toAmount: 460 }
  };
  const callRev = evaluateDecision(snap);
  const foldRev = evaluateDecision({ ...snap, chosenAction: { type: 'fold', amount: 0, toAmount: 0 } });
  assert.equal(callRev.recommendedAction, 'fold', 'Q♣6♣ without a spade facing $4.60 into $7.10 on 4-spade river must prefer Fold');
  assert.equal(foldRev.assessment, 'good');
  assert.notEqual(callRev.assessment, 'good');
  assert.ok(callRev.stats.rangeEquity.equityPct < 30, `Action-conditioned equity on 4-spade river must drop well below 48.4%, got ${callRev.stats.rangeEquity.equityPct}%`);
});

test('Hand #34 regression: 44 facing a 3-bet without deep set-mining stacks prefers Fold and warns against forcing missed sets', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const snap = {
    decisionIndex: 1,
    street: 'preflop',
    heroSeat: 0,
    heroPosition: 'UTG',
    heroCards: parseCards('4s 4d'),
    board: [],
    pot: 145, // Hero opened $0.30, opp 3-bet to $1.00
    toCall: 70,
    effectiveToCall: 70,
    currentBet: 100,
    heroCurrentBet: 30,
    heroStack: 970,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 970, // 970 / 70 = 13.9x (< 18x threshold for 3-bet set mining!)
    limpersBefore: 0,
    raisesBefore: 2,
    preflopBetLevel: 3,
    opponentsInHand: [{
      seat: 1, name: 'Priya', position: 'BTN', stack: 900, allIn: false,
      profile: { ...opps[3].profile, pfr: 0.04 }, preflopAction: 'reraise', preflopBetLevel: 3
    }],
    playersLeftToAct: [],
    lastAggressor: { seat: 1, name: 'Priya', type: 'reraise', amount: 100, toAmount: 100 },
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 70, toAmount: 100 }
  };
  const rev = evaluateDecision(snap);
  assert.equal(rev.recommendedAction, 'fold', 'Calling a 3-bet with 44 at 13.9x stack-to-call OOP should prefer Fold');
  assert.ok(/11\.8%|set-min/i.test(rev.explanation));
  assert.ok(/miss/i.test(rev.explanation));
});

test('Hand #46 regression: stack-capped river all-in ($0.70 remaining) recommends All-In ($0.70) — never impossible $8.80 or Undersized warning', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const snap = {
    decisionIndex: 2,
    street: 'river',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Jh Jd'),
    board: parseCards('Js 8d 4c 2h 6s'),
    pot: 1350, // $13.50 pot (65% of pot would be $8.80, which exceeds Hero's $0.70 stack!)
    toCall: 0,
    effectiveToCall: 0,
    currentBet: 0,
    heroStack: 70, // Only $0.70 left!
    bigBlind: 10,
    effectiveStack: 70,
    activeOpponentCount: 1,
    playersInHandCount: 2,
    opponentsInHand: [{
      seat: 1, name: 'Marcus', position: 'BB', stack: 500, allIn: false,
      profile: { ...opps[0].profile }, preflopAction: 'call', preflopBetLevel: 2
    }],
    playersLeftToAct: [],
    streetActions: [],
    allActionsSoFar: [],
    lastAggressor: null,
    legalActions: { canCheck: true, canBet: true, canAllIn: true },
    chosenAction: { type: 'allin_bet', amount: 70, toAmount: 70, isAllIn: true }
  };
  const rev = evaluateDecision(snap);
  assert.equal(rev.recommendedAction, 'bet');
  assert.ok(/All-In \(\$0\.70\)/i.test(rev.recommendedLabel), `Recommended label must respect $0.70 remaining stack, got ${rev.recommendedLabel}`);
  assert.ok(!/\$8\.80/i.test(rev.recommendedLabel), 'Must NEVER recommend impossible $8.80 bet with $0.70 stack');
  assert.equal(rev.assessment, 'good');
  assert.equal(rev.sizingFeedback?.verdict, 'good');
  assert.equal(rev.sizingFeedback?.label, 'Stack-Capped All-In');
});

test('Hand #48 regression: J5s SB completion ($0.05 into $0.35 = 7:1) is marginal (not significant mistake), and turn top-pair weak-kicker bet is thin value (not pure bluff)', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();

  // Hand #48 Preflop: J5s in SB facing 2 limpers ($0.05 to win $0.35 = 7:1)
  const preRev = evaluateDecision({
    decisionIndex: 0,
    street: 'preflop',
    heroSeat: 0,
    heroPosition: 'SB',
    heroCards: parseCards('Js 5s'),
    board: [],
    pot: 35,
    toCall: 5,
    effectiveToCall: 5,
    currentBet: 10,
    heroCurrentBet: 5,
    heroStack: 995,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 1000,
    limpersBefore: 2,
    raisesBefore: 0,
    opponentsInHand: opps.slice(0, 3),
    playersLeftToAct: opps.slice(0, 1),
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 5, toAmount: 10 }
  });
  assert.equal(preRev.assessment, 'marginal', `Completing J5s in SB at 7:1 should be marginal, got ${preRev.assessment}`);
  assert.notEqual(preRev.assessment, 'significant_mistake');

  // Hand #48 Turn: J5s on 2-6-J-8 after flop checked through, Hero bets top pair weak kicker
  const flopChecks = [
    { street: 'flop', seat: 0, name: 'You', type: 'check', amount: 0, potBefore: 40 },
    { street: 'flop', seat: 1, name: 'Marcus', type: 'check', amount: 0, potBefore: 40 },
    { street: 'flop', seat: 2, name: 'Devon', type: 'check', amount: 0, potBefore: 40 }
  ];
  const turnBetRev = evaluateDecision({
    decisionIndex: 1,
    street: 'turn',
    heroSeat: 0,
    heroPosition: 'SB',
    heroCards: parseCards('Js 5s'),
    board: parseCards('2d 6c Jh 8d'),
    pot: 40,
    toCall: 0,
    effectiveToCall: 0,
    currentBet: 0,
    heroStack: 990,
    bigBlind: 10,
    effectiveStack: 990,
    activeOpponentCount: 2,
    playersInHandCount: 3,
    opponentsInHand: opps.slice(0, 2).map((o, i) => ({ ...o, seat: i + 1, preflopAction: 'limp', preflopBetLevel: 1 })),
    playersLeftToAct: opps.slice(0, 2),
    streetActions: [],
    allActionsSoFar: flopChecks,
    lastAggressor: null,
    legalActions: { canCheck: true, canBet: true },
    chosenAction: { type: 'bet', amount: 25, toAmount: 25 }
  });
  assert.ok(['good', 'reasonable', 'uncertain'].includes(turnBetRev.assessment), `Betting top pair weak kicker after flop checks through should be reasonable thin value, got ${turnBetRev.assessment}`);
  assert.ok(!turnBetRev.mistakeTags.includes('unnecessary_bluff'), 'Top pair weak kicker bet must NEVER be tagged unnecessary_bluff');
  assert.ok(/thin value|protection/i.test(turnBetRev.explanation), `Should classify as thin value / protection, got: ${turnBetRev.explanation}`);
  assert.ok(!/bluffing into passive home-game players/i.test(turnBetRev.explanation));
});

test('Hand #50 Preflop regression: QQ facing a passive 4% PFR 5-bet narrows range heavily and never says "well ahead" below 50% equity', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const passive5Bettor = {
    seat: 1,
    name: 'Priya',
    position: 'CO',
    stack: 600,
    allIn: false,
    profile: { ...opps[3].profile, vpip: 0.72, pfr: 0.04, bluffFreq: 0.04 },
    preflopAction: 'reraise',
    preflopBetLevel: 5
  };
  const snap = {
    decisionIndex: 2,
    street: 'preflop',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards('Qs Qd'),
    board: [],
    pot: 460,
    toCall: 220, // 220 / 680 = 32.4% required equity
    effectiveToCall: 220,
    currentBet: 340,
    heroCurrentBet: 120,
    heroStack: 880,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 880,
    limpersBefore: 0,
    raisesBefore: 4,
    preflopBetLevel: 5,
    facingAllIn: false,
    closesAction: false,
    allInClosesHand: false,
    opponentsInHand: [passive5Bettor],
    playersLeftToAct: [],
    lastAggressor: { seat: 1, name: 'Priya', type: 'reraise', amount: 220, toAmount: 340 },
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'fold', amount: 0, toAmount: 120 }
  };
  const rev = evaluateDecision(snap);
  assert.ok(rev.stats.rangeEquity.equityPct < 44, `QQ vs passive 4% PFR 5-bet range should be well below 49.9%, got ${rev.stats.rangeEquity.equityPct}%`);
  assert.ok(['good', 'reasonable'].includes(rev.assessment), `Folding QQ to a passive 4% PFR 5-bet should be good or reasonable, got ${rev.assessment}`);
  assert.ok(!/well ahead/i.test(rev.explanation), 'Must never describe <50% equity as "well ahead"');
});

test('Hand #60 regression: 44 on 4-5-3-6-8 — flop value bet, turn check/defensible call (10 boat outs), river check (no missed value), river fold vs bet', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack: 700,
    allIn: false,
    profile: { ...opps[idx].profile, vpip: 0.78, pfr: 0.03, bluffFreq: 0.05 },
    preflopAction: 'limp',
    preflopBetLevel: 1
  });

  // 1. Flop 4-5-3: set of fours -> Bet for value preferred
  const flopRev = evaluateDecision({
    decisionIndex: 0, street: 'flop', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('4s 4d'), board: parseCards('4c 5h 3d'),
    pot: 60, toCall: 0, effectiveToCall: 0, currentBet: 0, heroStack: 990, bigBlind: 10, effectiveStack: 990,
    activeOpponentCount: 3, playersInHandCount: 4,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO'), makeOpp(2, 3, 'BB')],
    playersLeftToAct: [], streetActions: [], allActionsSoFar: [], lastAggressor: null,
    legalActions: { canCheck: true, canBet: true },
    chosenAction: { type: 'bet', amount: 40, toAmount: 40 }
  });
  assert.equal(flopRev.recommendedAction, 'bet', 'Flopped set on 4-5-3 should bet for value');
  assert.equal(flopRev.assessment, 'good');

  // 2. Turn 4-5-3-6 (4-card straight): Check preferred; calling a turn bet is defensible (10 boat/quad outs)
  const turnCheckRev = evaluateDecision({
    decisionIndex: 1, street: 'turn', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('4s 4d'), board: parseCards('4c 5h 3d 6s'),
    pot: 180, toCall: 0, effectiveToCall: 0, currentBet: 0, heroStack: 950, bigBlind: 10, effectiveStack: 950,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO')],
    playersLeftToAct: [], streetActions: [], allActionsSoFar: [], lastAggressor: null,
    legalActions: { canCheck: true, canBet: true },
    chosenAction: { type: 'check', amount: 0, toAmount: 0 }
  });
  assert.equal(turnCheckRev.recommendedAction, 'check', 'Turn check with set on 4-to-a-straight board should be preferred');
  assert.equal(turnCheckRev.assessment, 'good');

  const turnCallRev = evaluateDecision({
    decisionIndex: 1, street: 'turn', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('4s 4d'), board: parseCards('4c 5h 3d 6s'),
    pot: 270, toCall: 90, effectiveToCall: 90, currentBet: 90, heroStack: 950, bigBlind: 10, effectiveStack: 950,
    potBeforeOriginalBet: 180, originalBetSize: 90, originalBetPctOfPot: 50,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO')],
    playersLeftToAct: [],
    streetActions: [{ street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 90, toAmount: 90, potBefore: 180 }],
    allActionsSoFar: [{ street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 90, toAmount: 90, potBefore: 180 }],
    lastAggressor: { street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 90, toAmount: 90, potBefore: 180 },
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 90, toAmount: 90 }
  });
  assert.ok(['good', 'reasonable', 'uncertain'].includes(turnCallRev.assessment), `Calling turn bet with set + 10 full-house/quad outs should be defensible, got ${turnCallRev.assessment}`);

  // 3. River 4-5-3-6-8 checked to Hero: Check preferred, NEVER missed_value
  const riverCheckRev = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('4s 4d'), board: parseCards('4c 5h 3d 6s 8c'),
    pot: 360, toCall: 0, effectiveToCall: 0, currentBet: 0, heroStack: 860, bigBlind: 10, effectiveStack: 860,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO')],
    playersLeftToAct: [], streetActions: [], allActionsSoFar: [], lastAggressor: null,
    legalActions: { canCheck: true, canBet: true },
    chosenAction: { type: 'check', amount: 0, toAmount: 0 }
  });
  assert.equal(riverCheckRev.recommendedAction, 'check');
  assert.equal(riverCheckRev.assessment, 'good');
  assert.ok(!riverCheckRev.mistakeTags.includes('missed_value'), 'Checking a set on 4-5-3-6-8 river must NEVER be tagged missed_value');

  // 4. River 4-5-3-6-8 facing substantial passive bet: Fold preferred (NOT Call/Raise), realistic narrowed equity
  const riverBetActions = [
    { street: 'flop', seat: 1, name: 'Marcus', type: 'call', amount: 40, potBefore: 60 },
    { street: 'turn', seat: 1, name: 'Marcus', type: 'call', amount: 80, potBefore: 140 },
    { street: 'river', seat: 1, name: 'Marcus', type: 'bet', amount: 240, toAmount: 240, potBefore: 360 }
  ];
  const riverVsBet = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('4s 4d'), board: parseCards('4c 5h 3d 6s 8c'),
    pot: 600, toCall: 240, effectiveToCall: 240, currentBet: 240, heroStack: 860, bigBlind: 10, effectiveStack: 860,
    potBeforeOriginalBet: 360, originalBetSize: 240, originalBetPctOfPot: 66.7,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO')],
    playersLeftToAct: [],
    streetActions: [riverBetActions[2]],
    allActionsSoFar: riverBetActions,
    lastAggressor: riverBetActions[2],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.equal(riverVsBet.recommendedAction, 'fold', 'Set of fours facing substantial passive river bet on 4-5-3-6-8 must prefer Fold');
  assert.equal(riverVsBet.assessment, 'good');
  assert.ok(!riverVsBet.acceptableActions.includes('raise'), 'Raising a set on 4-5-3-6-8 vs passive river bet must NOT be listed as acceptable');
  assert.ok(riverVsBet.stats.rangeEquity.equityPct < 45, `River equity vs passive betting range on 4-straight board must be far below 64.9%, got ${riverVsBet.stats.rangeEquity.equityPct}%`);
});

test('Counterfeited two pair detection and anti-over-conservatism sanity checks (strong hands on safe boards still value bet)', () => {
  // Counterfeited two pair: 7♠ 6♦ on 7♥ 6♣ K♠ K♦ A♣
  const cf = classifyMadeHand(parseCards('7s 6d'), parseCards('7h 6c Ks Kd Ac'));
  assert.equal(cf.isCounterfeitedTwoPair, true);
  assert.ok(/counterfeited/i.test(cf.boardOnlyNote));

  // Low-end straight on 4-to-a-straight board: 3♠ 2♦ on 4♥ 5♣ 6♠ 7♦ K♣
  const lowStr = classifyMadeHand(parseCards('3s 2d'), parseCards('4h 5c 6s 7d Kc'));
  assert.equal(lowStr.subType, 'vulnerable_straight');
  assert.equal(lowStr.strengthTier, 'medium');

  // Anti-over-conservatism: Genuine top two pair on a dry river STILL prefers value betting!
  const opps = TABLE_PRESETS.casual_home.opponents();
  const safeTwoPairRev = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('As Kd'), board: parseCards('Ah Kc 7d 3s 2c'),
    pot: 200, toCall: 0, effectiveToCall: 0, currentBet: 0, heroStack: 800, bigBlind: 10, effectiveStack: 800,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: opps.slice(0, 2).map((o, i) => ({ ...o, seat: i + 1, preflopAction: 'call', preflopBetLevel: 2 })),
    playersLeftToAct: [], streetActions: [], allActionsSoFar: [], lastAggressor: null,
    legalActions: { canCheck: true, canBet: true },
    chosenAction: { type: 'bet', amount: 140, toAmount: 140 }
  });
  assert.equal(safeTwoPairRev.recommendedAction, 'bet', 'Genuine top two pair on dry A-K-7-3-2 river must still value bet');
  assert.equal(safeTwoPairRev.assessment, 'good');

  // Anti-over-conservatism: Nut flush on unpaired river STILL prefers value betting!
  const nutFlushRev = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('As 9s'), board: parseCards('Ks 7s 3d 2s Jc'),
    pot: 240, toCall: 0, effectiveToCall: 0, currentBet: 0, heroStack: 760, bigBlind: 10, effectiveStack: 760,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: opps.slice(0, 2).map((o, i) => ({ ...o, seat: i + 1, preflopAction: 'limp', preflopBetLevel: 1 })),
    playersLeftToAct: [], streetActions: [], allActionsSoFar: [], lastAggressor: null,
    legalActions: { canCheck: true, canBet: true },
    chosenAction: { type: 'bet', amount: 160, toAmount: 160 }
  });
  assert.equal(nutFlushRev.recommendedAction, 'bet', 'Nut flush on unpaired river must still value bet');
  assert.equal(nutFlushRev.assessment, 'good');
});

test('Hand #15 regression: K♣Q♣ Top Pair Strong Kicker on Q♦8♠3♦ vs 3 passive opps prefers value+protection bet (Check also accepted) & caps river bet at $4.35 stack', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, stack = 800) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack,
    allIn: false,
    archetype: opps[idx].archetype,
    profile: { ...opps[idx].profile, vpip: 0.78, pfr: 0.03, weakPairCall: 0.80, drawChase: 0.85, bluffFreq: 0.05 },
    preflopAction: 'call',
    preflopBetLevel: 2
  });
  const threeOpps = [makeOpp(0, 1, 'CO'), makeOpp(1, 2, 'BTN'), makeOpp(2, 3, 'BB')];

  // 1. Hand #15 Flop: K♣ Q♣ on Q♦ 8♠ 3♦, Pot $2.00, 3 active opponents, checked to Hero -> Bet $1.00 (50% pot)
  const flopBase = {
    decisionIndex: 1,
    street: 'flop',
    heroSeat: 0,
    heroPosition: 'HJ',
    heroCards: parseCards('Kc Qc'),
    board: parseCards('Qd 8s 3d'),
    pot: 200,
    toCall: 0,
    effectiveToCall: 0,
    currentBet: 0,
    heroStack: 950,
    bigBlind: 10,
    effectiveStack: 800,
    activeOpponentCount: 3,
    playersInHandCount: 4,
    opponentsInHand: threeOpps,
    playersLeftToAct: threeOpps.slice(0, 2),
    streetActions: [],
    allActionsSoFar: [],
    lastAggressor: null,
    legalActions: { canCheck: true, canBet: true }
  };

  const flopBetRev = evaluateDecision({ ...flopBase, chosenAction: { type: 'bet', amount: 100, toAmount: 100 } });
  const flopCheckRev = evaluateDecision({ ...flopBase, chosenAction: { type: 'check', amount: 0, toAmount: 0 } });

  assert.equal(flopBetRev.madeHand, 'Top Pair, Strong Kicker');
  assert.equal(flopBetRev.recommendedAction, 'bet', 'K♣Q♣ on Q♦8♠3♦ checked to Hero vs 3 loose-passive opps should prefer betting for value & protection');
  assert.equal(flopBetRev.assessment, 'good', `Betting $1.00 (50% pot) must be graded Good, not likely_mistake (got ${flopBetRev.assessment})`);
  assert.ok(['good', 'reasonable', 'uncertain'].includes(flopCheckRev.assessment), `Checking for pot control should also be accepted, got ${flopCheckRev.assessment}`);
  assert.ok(/charge|draw/i.test(flopBetRev.explanation), 'Explanation should mention charging draws / protection');
  assert.ok(/value/i.test(flopBetRev.explanation), 'Explanation should mention value against weaker pairs');

  // 2. Top Pair Top Kicker (A♣Q♣) classifies cleanly and also prefers betting
  const tptkRev = evaluateDecision({
    ...flopBase,
    heroCards: parseCards('Ac Qc'),
    chosenAction: { type: 'bet', amount: 100, toAmount: 100 }
  });
  assert.equal(tptkRev.madeHand, 'Top Pair, Top Kicker');
  assert.equal(tptkRev.recommendedAction, 'bet');
  assert.equal(tptkRev.assessment, 'good');

  // 3. Top Pair Weak Kicker (Q♣6♣) on same Q♦8♠3♦ multiway: selective pot control (Check preferred, small Bet accepted/thin value, never unnecessary_bluff)
  const tpwkBetRev = evaluateDecision({
    ...flopBase,
    heroCards: parseCards('Qc 6c'),
    chosenAction: { type: 'bet', amount: 90, toAmount: 90 }
  });
  assert.equal(tpwkBetRev.madeHand, 'Top Pair, Weak Kicker');
  assert.equal(tpwkBetRev.recommendedAction, 'check');
  assert.ok(['reasonable', 'uncertain', 'marginal'].includes(tpwkBetRev.assessment), `Small bet with Q6 on Q83 should be thin value, got ${tpwkBetRev.assessment}`);
  assert.ok(!tpwkBetRev.mistakeTags.includes('unnecessary_bluff'));

  // 4. Dangerous monotone flop (Q♦8♦3♦) vs 3 opps: increased caution (Check preferred)
  const monoRev = evaluateDecision({
    ...flopBase,
    board: parseCards('Qd 8d 3d'),
    chosenAction: { type: 'check', amount: 0, toAmount: 0 }
  });
  assert.equal(monoRev.recommendedAction, 'check', 'Top pair without a diamond on monotone Q♦8♦3♦ 4-way should prefer Check');
  assert.equal(monoRev.assessment, 'good');

  // 5. Responding to passive multiway aggression on flush-completing turn (Q♦8♠3♦5♦): still cautious -> Fold preferred!
  const turnAggActions = [
    { street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 300, toAmount: 300, potBefore: 500 },
    { street: 'turn', seat: 2, name: 'Devon', type: 'call', amount: 300, toAmount: 300, potBefore: 800 }
  ];
  const turnVsAggRev = evaluateDecision({
    ...flopBase,
    street: 'turn',
    board: parseCards('Qd 8s 3d 5d'),
    pot: 1100,
    toCall: 300,
    effectiveToCall: 300,
    currentBet: 300,
    potBeforeOriginalBet: 500,
    originalBetSize: 300,
    originalBetPctOfPot: 60,
    streetCallersAfterLastAgg: 1,
    streetActions: turnAggActions,
    allActionsSoFar: turnAggActions,
    lastAggressor: turnAggActions[0],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.equal(turnVsAggRev.recommendedAction, 'fold', 'Facing passive multiway bet + caller on flush-completing turn must still prefer Fold');
  assert.equal(turnVsAggRev.assessment, 'good');

  // 6. Hand #15 River stack cap: Pot $11.00, Hero has only $4.35 left and moves all-in -> baseline MUST cap at $4.35 (never $7.15!)
  const riverCapRev = evaluateDecision({
    decisionIndex: 3,
    street: 'river',
    heroSeat: 0,
    heroPosition: 'HJ',
    heroCards: parseCards('Kc Qc'),
    board: parseCards('Qd 8s 3d Kh 2c'), // Hero turned/rivered top two pair!
    pot: 1100, // 65% pot would be $7.15, which exceeds Hero's $4.35 stack!
    toCall: 0,
    effectiveToCall: 0,
    currentBet: 0,
    heroStack: 435,
    bigBlind: 10,
    effectiveStack: 435,
    activeOpponentCount: 1,
    playersInHandCount: 2,
    opponentsInHand: [makeOpp(0, 1, 'CO', 600)],
    playersLeftToAct: [],
    streetActions: [],
    allActionsSoFar: [],
    lastAggressor: null,
    legalActions: { canCheck: true, canBet: true, canAllIn: true },
    chosenAction: { type: 'allin_bet', amount: 435, toAmount: 435, isAllIn: true }
  });
  assert.equal(riverCapRev.recommendedAction, 'bet');
  assert.ok(/All-In \(\$4\.35\)/i.test(riverCapRev.recommendedLabel), `River rec must cap at $4.35 stack, got ${riverCapRev.recommendedLabel}`);
  assert.ok(!/\$7\.15|65% pot/i.test(riverCapRev.explanation), `River explanation must NOT cite impossible $7.15 / 65% pot when stack is $4.35: ${riverCapRev.explanation}`);
  assert.ok(/\$4\.35/i.test(riverCapRev.explanation), 'River explanation should reference remaining $4.35 effective stack');
  assert.equal(riverCapRev.assessment, 'good');
  assert.equal(riverCapRev.sizingFeedback?.label, 'Stack-Capped All-In');
});

test('TAG session review regressions: river check-fold rate, VPIP/PFR/flops-seen invariants, TAG diagnostics, preflop TAG ranges, and Hands #23, #48 & #63', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, extra = {}) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack: 900,
    allIn: false,
    archetype: opps[idx].archetype,
    profile: { ...opps[idx].profile, vpip: 0.78, pfr: 0.03, limpFreq: 0.70, weakPairCall: 0.80, drawChase: 0.85, bluffFreq: 0.05 },
    preflopAction: 'limp',
    preflopBetLevel: 1,
    ...extra
  });

  // 1. Section 7: River check-fold MUST count toward river fold rate (not 0%!) + VPIP/PFR/Flops Seen invariants
  let stats = createInitialStatsState();
  // Hand A: Hero in BB checks preflop (free BB check -> NOT VPIP, NOT PFR, DOES see flop!), then check-folds on river!
  stats = recordCompletedHand(stats, {
    handState: {
      handNumber: 1,
      board: parseCards('As Kd 7c 4h 2s'),
      players: [{ seat: 0, isHuman: true, name: 'You', position: 'BB', totalBet: 10, stack: 990, folded: true, holeCards: parseCards('8c 3d') }],
      actions: [
        { street: 'preflop', seat: 0, type: 'bb', amount: 10 },
        { street: 'preflop', seat: 0, type: 'check', amount: 0 },
        { street: 'river', seat: 0, type: 'check', amount: 0 },
        { street: 'river', seat: 0, type: 'fold', amount: 0 }
      ],
      showdown: { uncontested: true, payouts: { 0: 0 } }
    },
    reviews: [
      { street: 'preflop', heroPosition: 'BB', pot: 35, toCall: 0, chosenAction: { type: 'check' }, recommendedAction: 'check', assessment: 'good', assessmentMeta: { isAccurate: true }, mistakeTags: [] },
      { street: 'river', heroPosition: 'BB', pot: 35, toCall: 0, chosenAction: { type: 'check' }, recommendedAction: 'check', assessment: 'good', assessmentMeta: { isAccurate: true }, mistakeTags: [] },
      { street: 'river', heroPosition: 'BB', pot: 60, toCall: 25, chosenAction: { type: 'fold' }, recommendedAction: 'fold', assessment: 'good', assessmentMeta: { isAccurate: true }, mistakeTags: [] }
    ],
    snapshots: [{ bigBlind: 10 }, { bigBlind: 10 }, { bigBlind: 10, effectiveToCall: 25 }]
  });
  // Hand B: Hero in SB voluntarily completes ($0.05 limp -> COUNTS as VPIP, NOT PFR!), sees flop, checks river to showdown
  stats = recordCompletedHand(stats, {
    handState: {
      handNumber: 2,
      board: parseCards('Qc 9d 4s 2h 7c'),
      players: [{ seat: 0, isHuman: true, name: 'You', position: 'SB', totalBet: 10, stack: 990, folded: false, holeCards: parseCards('Kd Jh') }],
      actions: [
        { street: 'preflop', seat: 0, type: 'sb', amount: 5 },
        { street: 'preflop', seat: 0, type: 'limp', amount: 5 }
      ],
      showdown: { uncontested: false, payouts: { 0: 40 } }
    },
    reviews: [
      { street: 'preflop', heroPosition: 'SB', pot: 35, toCall: 5, chosenAction: { type: 'limp', amount: 5 }, recommendedAction: 'call', assessment: 'good', assessmentMeta: { isAccurate: true }, mistakeTags: [] },
      { street: 'river', heroPosition: 'SB', pot: 40, toCall: 0, chosenAction: { type: 'check' }, recommendedAction: 'check', assessment: 'good', assessmentMeta: { isAccurate: true }, mistakeTags: [] }
    ],
    snapshots: [{ bigBlind: 10 }, { bigBlind: 10 }]
  });
  // Hand C: Hero raises AND 4-bets preflop (2 raise actions in 1 hand -> counts as 1 PFR hand, NOT 2!)
  stats = recordCompletedHand(stats, {
    handState: {
      handNumber: 3,
      board: [],
      players: [{ seat: 0, isHuman: true, name: 'You', position: 'BTN', totalBet: 120, stack: 1080, folded: false, holeCards: parseCards('As Ah') }],
      actions: [
        { street: 'preflop', seat: 0, type: 'raise', amount: 30 },
        { street: 'preflop', seat: 0, type: 'reraise', amount: 90 }
      ],
      showdown: { uncontested: true, payouts: { 0: 200 } }
    },
    reviews: [
      { street: 'preflop', heroPosition: 'BTN', pot: 15, toCall: 10, chosenAction: { type: 'raise', amount: 30 }, recommendedAction: 'raise', assessment: 'good', assessmentMeta: { isAccurate: true }, mistakeTags: [] }
    ],
    snapshots: [{ bigBlind: 10 }]
  });

  const sum = summarizeStats(stats.session);
  assert.equal(sum.streetFoldPct.river, 50, `River check-fold in 1 of 2 river hands must report 50% (not 0%!), got ${sum.streetFoldPct.river}%`);
  assert.equal(stats.session.vpipHands, 2, 'BB free check must NOT count as VPIP; SB completion + BTN raise = 2 VPIP hands');
  assert.equal(stats.session.pfrHands, 1, 'Multiple preflop raises in one hand must count as 1 PFR hand');
  assert.equal(stats.session.flopsSeen, 2, 'Flops seen (Hands A & B) must be tracked independently from VPIP');

  // 2. Sections 1 & 6: Low VPIP (15.9%) + low PFR (7.9%) over 63 hands identifies insufficient aggression (NOT "fold more!")
  const mockTightPassive = createInitialStatsState().session;
  mockTightPassive.handsPlayed = 63;
  mockTightPassive.vpipHands = 10; // 15.9%
  mockTightPassive.pfrHands = 5; // 7.9%
  mockTightPassive.preflopHands = 63;
  mockTightPassive.preflopFolds = 44; // 69.8%
  mockTightPassive.preflopRecommendedFolds = 43; // 68.3%
  mockTightPassive.totalDecisions = 91;
  mockTightPassive.accurateDecisions = 85;
  const tpSum = summarizeStats(mockTightPassive);
  assert.ok(tpSum.sessionInsights.some((x) => x.key === 'insufficient_aggression'), 'Low VPIP + low PFR must diagnose insufficient preflop aggression');
  assert.ok(/small sample/i.test(tpSum.foldContextNote), '63-hand session must include small-sample caveat');
  assert.equal(tpSum.tagBenchmarks.vpipRange, '25–30%');
  assert.equal(tpSum.tagBenchmarks.vpipCenter, '25%');
  assert.equal(tpSum.tagBenchmarks.pfrRange, '10–15%');

  // 3. Sections 2 & 3: Preflop TAG ranges against 78% VPIP loose-passive limpers
  // ATo & KJo in HJ vs ultra-loose limper -> Raise preferred (Fold still accepted)
  for (const cards of ['Ad Tc', 'Kd Jc']) {
    const rev = evaluateDecision({
      decisionIndex: 0, street: 'preflop', heroPosition: 'HJ', heroCards: parseCards(cards), board: [],
      pot: 25, toCall: 10, currentBet: 10, heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
      limpersBefore: 1, raisesBefore: 0,
      opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO'), makeOpp(2, 3, 'BTN'), makeOpp(3, 4, 'SB'), makeOpp(4, 5, 'BB')],
      playersLeftToAct: [makeOpp(1, 2, 'CO'), makeOpp(2, 3, 'BTN'), makeOpp(3, 4, 'SB'), makeOpp(4, 5, 'BB')],
      streetActions: [{ street: 'preflop', seat: 1, type: 'limp', amount: 10, toAmount: 10 }],
      legalActions: { canFold: true, canCall: true, canRaise: true },
      chosenAction: { type: 'raise', amount: 45, toAmount: 45 }
    });
    assert.equal(rev.recommendedAction, 'raise', `${cards} in HJ vs 78% VPIP UTG limper should prefer Raise`);
    assert.equal(rev.assessment, 'good');
  }
  // QJs & KTs in HJ vs 2 loose limpers -> Raise preferred (not auto-folded!)
  const qjsMulti = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroPosition: 'HJ', heroCards: parseCards('Qs Js'), board: [],
    pot: 35, toCall: 10, currentBet: 10, heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000,
    limpersBefore: 2, raisesBefore: 0,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'LJ'), makeOpp(2, 3, 'CO'), makeOpp(3, 4, 'BTN'), makeOpp(4, 5, 'BB')],
    playersLeftToAct: [makeOpp(2, 3, 'CO'), makeOpp(3, 4, 'BTN'), makeOpp(4, 5, 'BB')],
    streetActions: [
      { street: 'preflop', seat: 1, type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 2, type: 'limp', amount: 10, toAmount: 10 }
    ],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'raise', amount: 50, toAmount: 50 }
  });
  assert.equal(qjsMulti.recommendedAction, 'raise', 'QJs in HJ vs 2 loose limpers should value-raise rather than fold');

  // 4. Hand #63: KJo on K-2-9-3 turn after flop checked through -> betting 50% pot is Good / Preferred!
  const h63Rev = evaluateDecision({
    decisionIndex: 2, street: 'turn', heroSeat: 0, heroPosition: 'CO',
    heroCards: parseCards('Ks Jd'), board: parseCards('Kh 2c 9s 3d'),
    pot: 100, toCall: 0, effectiveToCall: 0, currentBet: 0, heroStack: 950, bigBlind: 10, effectiveStack: 950,
    activeOpponentCount: 3, playersInHandCount: 4,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'BTN'), makeOpp(2, 3, 'BB')],
    playersLeftToAct: [makeOpp(1, 2, 'BTN')],
    streetActions: [],
    allActionsSoFar: [
      { street: 'flop', seat: 3, type: 'check', amount: 0, potBefore: 100 },
      { street: 'flop', seat: 1, type: 'check', amount: 0, potBefore: 100 },
      { street: 'flop', seat: 0, type: 'check', amount: 0, potBefore: 100 },
      { street: 'flop', seat: 2, type: 'check', amount: 0, potBefore: 100 }
    ],
    lastAggressor: null,
    legalActions: { canCheck: true, canBet: true },
    chosenAction: { type: 'bet', amount: 50, toAmount: 50 }
  });
  assert.equal(h63Rev.recommendedAction, 'bet', 'Hand #63: KJo on K-2-9-3 turn after flop checked through should prefer betting for value');
  assert.equal(h63Rev.assessment, 'good');

  // 5. Hand #23: T5o King-high straight on J♥ K♥ Q♠ 8♥ 9♦ facing passive river bet -> Call preferred (NEVER Raise!)
  const h23RiverAct = [{ street: 'river', seat: 1, name: 'Marcus', type: 'bet', amount: 150, toAmount: 150, potBefore: 300 }];
  const h23Rev = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Tc 5d'), board: parseCards('Jh Kh Qs 8h 9d'),
    pot: 450, toCall: 150, effectiveToCall: 150, currentBet: 150, heroStack: 800, bigBlind: 10, effectiveStack: 800,
    potBeforeOriginalBet: 300, originalBetSize: 150, originalBetPctOfPot: 50,
    streetCallersAfterLastAgg: 0, activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'BB')],
    playersLeftToAct: [],
    streetActions: h23RiverAct, allActionsSoFar: h23RiverAct, lastAggressor: h23RiverAct[0],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 150, toAmount: 150 }
  });
  assert.equal(h23Rev.recommendedAction, 'call', 'Hand #23: King-high straight on J-K-Q-8-9 with 3 hearts facing passive river bet must prefer Call, not Raise');
  assert.equal(h23Rev.assessment, 'good');
  assert.ok(!h23Rev.acceptableActions.includes('raise'), 'Raising a non-nut straight on a 3-flush river into a passive bettor must not be recommended');
  assert.ok(/higher straight|flush/i.test(h23Rev.explanation));

  // 6. Hand #48: TT (one spade) on J♠ 5♠ 2♦ 4♠ facing substantial turn bet + caller -> Fold preferred, calling is a MISTAKE (not marginal!)
  const h48TurnActs = [
    { street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 180, toAmount: 180, potBefore: 260 },
    { street: 'turn', seat: 2, name: 'Devon', type: 'call', amount: 180, toAmount: 180, potBefore: 440 }
  ];
  const h48CallRev = evaluateDecision({
    decisionIndex: 2, street: 'turn', heroSeat: 0, heroPosition: 'CO',
    heroCards: parseCards('Ts Tc'), board: parseCards('Js 5s 2d 4s'),
    pot: 620, toCall: 180, effectiveToCall: 180, currentBet: 180, heroStack: 750, bigBlind: 10, effectiveStack: 750,
    potBeforeOriginalBet: 260, originalBetSize: 180, originalBetPctOfPot: 69.2,
    streetCallersAfterLastAgg: 1, activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'HJ')],
    playersLeftToAct: [],
    streetActions: h48TurnActs, allActionsSoFar: h48TurnActs, lastAggressor: h48TurnActs[0],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 180, toAmount: 180 }
  });
  assert.equal(h48CallRev.recommendedAction, 'fold', 'Hand #48: TT w/ one spade on J♠5♠2♦4♠ facing substantial turn bet + caller must prefer Fold');
  assert.ok(['likely_mistake', 'significant_mistake'].includes(h48CallRev.assessment), `Calling Hand #48 turn bet + caller should be a mistake (not marginal), got ${h48CallRev.assessment}`);
  assert.ok(/vulnerable|non-nut|higher/i.test(h48CallRev.explanation));
});

test('Casual Home Game 3-tier preflop strategy: Raise for Value, Speculative Limp/Overlimp, and Fold (plus TAG-table contrast)', () => {
  const casualOpps = TABLE_PRESETS.casual_home.opponents();
  const tagOpps = TABLE_PRESETS.tight_aggressive.opponents();

  const makeSnap = ({ pos, cards, limpers = 0, raises = 0, toCall = 10, pot = 15, opps = casualOpps, behindCount = 3, stack = 1000, chosen }) => ({
    decisionIndex: 0,
    street: 'preflop',
    heroSeat: 0,
    heroPosition: pos,
    heroCards: parseCards(cards),
    board: [],
    pot,
    toCall,
    effectiveToCall: toCall,
    currentBet: toCall,
    heroStack: stack,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: stack,
    limpersBefore: limpers,
    raisesBefore: raises,
    opponentsInHand: opps.map((o, i) => ({ ...o, seat: i + 1, preflopAction: i < limpers ? 'limp' : 'none' })),
    playersLeftToAct: opps.slice(0, behindCount).map((o, i) => ({ ...o, seat: i + 1 })),
    streetActions: Array.from({ length: limpers }, (_, i) => ({ street: 'preflop', seat: i + 1, type: 'limp', amount: 10, toAmount: 10 })),
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: chosen
  });

  // 1. Raise for Value tier: AA–TT, strong broadways, strong suited Aces still strictly prefer Raise (never limp!)
  for (const cards of ['As Ah', 'Ts Td', 'As Qd', 'Ks Qs']) {
    const rev = evaluateDecision(makeSnap({ pos: 'HJ', cards, limpers: 2, pot: 35, behindCount: 3, chosen: { type: 'raise', amount: 50, toAmount: 50 } }));
    assert.equal(rev.recommendedAction, 'raise', `${cards} must Raise for Value over 2 limpers`);
    assert.equal(rev.assessment, 'good');
  }

  // 2. Speculative Limp / Overlimp tier in Casual Home Game:
  // Small pairs (22–66), suited connectors (54s–T9s), suited Aces (A2s–A9s), suited one-gappers (64s–T8s), marginal suited broadways
  const specUnopenedHJ = [
    ['4s 4d', 'HJ', 'good'],
    ['6s 5s', 'HJ', 'good'],
    ['6h 4h', 'HJ', 'good'],
    ['As 4s', 'HJ', 'good'],
    ['Ts 9s', 'CO', 'reasonable'], // Raise preferred, Speculative Limp accepted!
    ['6s 5s', 'UTG', 'marginal'] // Fold preferred UTG, Speculative Limp marginal (not a mistake) in passive home game!
  ];
  for (const [cards, pos, expectedMin] of specUnopenedHJ) {
    const rev = evaluateDecision(makeSnap({ pos, cards, limpers: 0, pot: 15, behindCount: pos === 'UTG' ? 5 : pos === 'HJ' ? 4 : 3, chosen: { type: 'limp', amount: 10, toAmount: 10 } }));
    const allowed = expectedMin === 'marginal' ? ['good', 'reasonable', 'marginal'] : ['good', 'reasonable'];
    assert.ok(allowed.includes(rev.assessment), `Speculative limp with ${cards} from ${pos} in Casual Home Game should be ${allowed.join('/')} (expected ${expectedMin}), got ${rev.assessment}`);
    assert.equal(rev.assessmentMeta.isMistake, false);
  }

  // Overlimping speculative hands behind limpers (including 64s one-gapper & J9s marginal suited broadway)
  for (const cards of ['3s 3c', '5h 4h', '6d 4d', 'As 3s', 'Js 9s']) {
    const rev = evaluateDecision(makeSnap({ pos: 'BTN', cards, limpers: 2, pot: 35, behindCount: 2, chosen: { type: 'limp', amount: 10, toAmount: 10 } }));
    assert.equal(rev.recommendedAction, 'call', `${cards} on BTN vs 2 passive limpers should prefer Overlimp`);
    assert.ok(/Overlimp/i.test(rev.recommendedLabel), `Expected Overlimp label, got ${rev.recommendedLabel}`);
    assert.equal(rev.assessment, 'good');
  }

  // 3. Fold tier: disconnected weak offsuit junk (72o, J3o, Q4o) & dominated weak offsuit Aces (A6o) STILL strictly fold!
  for (const cards of ['7h 2d', 'Jc 3s', 'Qd 4c', 'Ah 6c']) {
    const limpRev = evaluateDecision(makeSnap({ pos: 'HJ', cards, limpers: 2, pot: 35, behindCount: 3, chosen: { type: 'limp', amount: 10, toAmount: 10 } }));
    assert.equal(limpRev.recommendedAction, 'fold', `${cards} must still Fold even in Casual Home Game`);
    assert.equal(limpRev.assessmentMeta.isMistake, true, `Limping ${cards} must still be graded a mistake`);
  }

  // 4. Speculative hands facing real aggression / unfavorable price STILL fold!
  const specVsBigRaise = evaluateDecision(makeSnap({
    pos: 'HJ', cards: '6h 4h', limpers: 0, raises: 1, toCall: 40, pot: 55, behindCount: 3, stack: 500,
    chosen: { type: 'fold', amount: 0, toAmount: 0 }
  }));
  assert.equal(specVsBigRaise.recommendedAction, 'fold', '64s facing a 4 BB raise with 50 BB stacks should Fold');
  assert.equal(specVsBigRaise.assessment, 'good');

  // 5. Table-type adaptation: at a Tight-Aggressive table (higher PFR behind), open-limping 64s/44 is NOT encouraged!
  const tagLimp = evaluateDecision(makeSnap({
    pos: 'HJ', cards: '6h 4h', limpers: 0, pot: 15, opps: tagOpps, behindCount: 4,
    chosen: { type: 'limp', amount: 10, toAmount: 10 }
  }));
  assert.equal(tagLimp.recommendedAction, 'fold', 'At a Tight-Aggressive table, 64s HJ unopened should Fold (not open-limp)');
  assert.equal(tagLimp.assessmentMeta.isMistake, true);
});

test('Casual Home Game Section 5 regression matrix (12 hands vs multiple passive limpers), early-vs-late position, VPIP bands & session feedback', () => {
  const casualOpps = TABLE_PRESETS.casual_home.opponents();
  const makeLateMultiLimpSnap = (cards, chosen, extra = {}) => ({
    decisionIndex: 0,
    street: 'preflop',
    heroSeat: 0,
    heroPosition: 'BTN',
    heroCards: parseCards(cards),
    board: [],
    pot: 45,
    toCall: 10,
    effectiveToCall: 10,
    currentBet: 10,
    heroStack: 1000,
    bigBlind: 10,
    smallBlind: 5,
    effectiveStack: 1000,
    limpersBefore: 3,
    raisesBefore: 0,
    opponentsInHand: casualOpps.map((o, i) => ({ ...o, seat: i + 1, preflopAction: i < 3 ? 'limp' : 'none' })),
    playersLeftToAct: casualOpps.slice(3, 5).map((o, i) => ({ ...o, seat: i + 4 })),
    streetActions: [
      { street: 'preflop', seat: 1, type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 2, type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 3, type: 'limp', amount: 10, toAmount: 10 }
    ],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: chosen,
    ...extra
  });

  // 1. Value raises: KK, AQo, KQs -> Raise for value
  for (const cards of ['Ks Kh', 'As Qd', 'Ks Qs']) {
    const rev = evaluateDecision(makeLateMultiLimpSnap(cards, { type: 'raise', amount: 60, toAmount: 60 }));
    assert.equal(rev.recommendedAction, 'raise', `${cards} vs 3 limpers on BTN must Raise for value`);
    assert.equal(rev.assessment, 'good');
  }

  // 2. Reasonable overlimps: 44, 76s, 97s -> Limp behind is Good/Reasonable
  for (const cards of ['4s 4d', '7s 6s', '9s 7s']) {
    const rev = evaluateDecision(makeLateMultiLimpSnap(cards, { type: 'limp', amount: 10, toAmount: 10 }));
    assert.equal(rev.recommendedAction, 'call', `${cards} vs 3 passive limpers on BTN should prefer Overlimp`);
    assert.equal(rev.assessment, 'good');
  }

  // 3. A5s: Limp OR Raise both accepted!
  const a5sLimp = evaluateDecision(makeLateMultiLimpSnap('As 5s', { type: 'limp', amount: 10, toAmount: 10 }));
  const a5sRaise = evaluateDecision(makeLateMultiLimpSnap('As 5s', { type: 'raise', amount: 60, toAmount: 60 }));
  assert.ok(['good', 'reasonable'].includes(a5sLimp.assessment), `A5s overlimp should be good/reasonable, got ${a5sLimp.assessment}`);
  assert.ok(['good', 'reasonable'].includes(a5sRaise.assessment), `A5s value raise should be good/reasonable, got ${a5sRaise.assessment}`);

  // 4. Q7s & 98o on BTN vs 3 passive limpers: Marginal (NOT significant_mistake!)
  for (const cards of ['Qs 7s', '9h 8d']) {
    const foldRev = evaluateDecision(makeLateMultiLimpSnap(cards, { type: 'fold', amount: 0, toAmount: 0 }));
    const limpRev = evaluateDecision(makeLateMultiLimpSnap(cards, { type: 'limp', amount: 10, toAmount: 10 }));
    assert.equal(foldRev.assessment, 'good', `Folding ${cards} on BTN vs 3 limpers is clean`);
    assert.equal(limpRev.assessment, 'marginal', `Limping ${cards} on BTN vs 3 passive limpers deep should be marginal (NOT significant_mistake), got ${limpRev.assessment}`);
  }

  // 5. J3o, Q4o, 72o: Clear Folds (limping is still a mistake!)
  for (const cards of ['Jc 3d', 'Qh 4c', '7d 2s']) {
    const foldRev = evaluateDecision(makeLateMultiLimpSnap(cards, { type: 'fold', amount: 0, toAmount: 0 }));
    const limpRev = evaluateDecision(makeLateMultiLimpSnap(cards, { type: 'limp', amount: 10, toAmount: 10 }));
    assert.equal(foldRev.recommendedAction, 'fold');
    assert.equal(foldRev.assessment, 'good');
    assert.equal(limpRev.assessmentMeta.isMistake, true, `Limping ${cards} must still be graded a mistake`);
  }

  // 6. Section 4: Early position (UTG) still prefers Raise or Fold first-in (never assumes 5 behind will all limp),
  // while giving limited speculative flexibility for 44/A5s at exceptionally passive deep-stack tables!
  const utg44Fold = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'UTG',
    heroCards: parseCards('4s 4d'), board: [], pot: 15, toCall: 10, effectiveToCall: 10, currentBet: 10,
    heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 0, raisesBefore: 0,
    opponentsInHand: casualOpps.map((o, i) => ({ ...o, seat: i + 1 })),
    playersLeftToAct: casualOpps.map((o, i) => ({ ...o, seat: i + 1 })),
    streetActions: [], legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  const utg44Limp = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'UTG',
    heroCards: parseCards('4s 4d'), board: [], pot: 15, toCall: 10, effectiveToCall: 10, currentBet: 10,
    heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 0, raisesBefore: 0,
    opponentsInHand: casualOpps.map((o, i) => ({ ...o, seat: i + 1 })),
    playersLeftToAct: casualOpps.map((o, i) => ({ ...o, seat: i + 1 })),
    streetActions: [], legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 10, toAmount: 10 }
  });
  assert.equal(utg44Fold.recommendedAction, 'fold', 'UTG unopened should still prefer raising or folding first-in');
  assert.equal(utg44Fold.assessment, 'good');
  assert.equal(utg44Limp.assessment, 'reasonable', 'UTG 44 open-limp at an exceptionally passive 100BB home game is a reasonable limited alternative');

  // 7. Sections 1 & 8: Casual Home Game VPIP bands & session diagnostics
  const mkBucket = (hands, vpip, pfr, pfFolds, pfRecFolds, extra = {}) => ({
    ...createInitialStatsState().session,
    handsPlayed: hands, vpipHands: vpip, pfrHands: pfr,
    preflopHands: hands, preflopFolds: pfFolds, preflopRecommendedFolds: pfRecFolds,
    totalDecisions: hands, accurateDecisions: hands, ...extra
  });
  assert.ok(/restrictive/i.test(summarizeStats(mkBucket(40, 5, 3, 32, 31)).vpipBand)); // 12.5%
  assert.ok(/conservative/i.test(summarizeStats(mkBucket(40, 7, 5, 29, 29)).vpipBand)); // 17.5%
  assert.ok(/20–30%/i.test(summarizeStats(mkBucket(40, 10, 6, 26, 26)).vpipBand)); // 25.0%
  assert.ok(/looser/i.test(summarizeStats(mkBucket(40, 13, 6, 23, 25)).vpipBand)); // 32.5%
  assert.ok(/increasingly loose/i.test(summarizeStats(mkBucket(40, 16, 5, 19, 25)).vpipBand)); // 40.0%

  // Low VPIP on a tight card run where folds matched recommendations -> appropriate discipline (NOT penalized!)
  const tightCardRun = summarizeStats(mkBucket(40, 6, 4, 31, 31));
  assert.ok(tightCardRun.sessionInsights.some((x) => x.key === 'appropriate_discipline_low_vpip'));

  // Strategic overlimping vs missed speculative overlimping & missed value raises
  const missedOps = summarizeStats(mkBucket(40, 9, 5, 28, 25, { missedSpeculativeOverlimps: 3, missedValueRaises: 2 }));
  assert.ok(missedOps.sessionInsights.some((x) => x.key === 'missed_speculative_overlimps'));
  assert.ok(missedOps.sessionInsights.some((x) => x.key === 'missed_value_raises'));
  assert.ok(/voluntary preflop entries/i.test(missedOps.tagBenchmarks.vpipDefinition));

  // 8. BTN positional credit over CO in Casual Home Game multi-limper spots (K4s, JTo, 43s overlimp on BTN; BTN IP defense vs 3BB raise)
  for (const cards of ['Ks 4s', 'Jd Tc', '4h 3h']) {
    const btnRev = evaluateDecision(makeLateMultiLimpSnap(cards, { type: 'limp', amount: 10, toAmount: 10 }, { heroPosition: 'BTN' }));
    assert.equal(btnRev.recommendedAction, 'call', `${cards} on BTN vs 3 passive limpers deep should prefer Overlimp`);
    assert.equal(btnRev.assessment, 'good');
  }
  const btnIpDefend = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('9s 8s'), board: [], pot: 45, toCall: 30, effectiveToCall: 30, currentBet: 30,
    heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 0, raisesBefore: 1,
    opponentsInHand: casualOpps.map((o, i) => ({ ...o, seat: i + 1 })),
    playersLeftToAct: casualOpps.slice(3, 5).map((o, i) => ({ ...o, seat: i + 4 })),
    preflopAggressor: { seat: 2, name: 'Devon', type: 'raise', amount: 30, toAmount: 30 },
    streetActions: [{ street: 'preflop', seat: 2, type: 'raise', amount: 30, toAmount: 30 }],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 30, toAmount: 30 }
  });
  assert.equal(btnIpDefend.recommendedAction, 'call', 'BTN deep (100BB) facing a 3BB open-raise should defend 98s in position');
  assert.equal(btnIpDefend.assessment, 'good');

  // 9. Exact Regression Check: J♦7♦ on BTN vs 3 passive limpers ($0.45 pot, $0.10 to call, SB 3% PFR, BB 2% PFR, 63-159 BB stacks)
  const j7sBtnLimp = evaluateDecision(makeLateMultiLimpSnap('Jd 7d', { type: 'limp', amount: 10, toAmount: 10 }, {
    heroPosition: 'BTN',
    heroStack: 1590,
    effectiveStack: 1200,
    opponentsInHand: casualOpps.map((o, i) => ({
      ...o,
      seat: i + 1,
      stack: i === 0 ? 630 : i === 1 ? 1000 : 1200,
      profile: { ...o.profile, pfr: i === 3 ? 0.03 : i === 4 ? 0.02 : o.profile.pfr },
      preflopAction: i < 3 ? 'limp' : 'none'
    })),
    playersLeftToAct: [
      { ...casualOpps[3], seat: 4, position: 'SB', profile: { ...casualOpps[3].profile, pfr: 0.03 } },
      { ...casualOpps[4], seat: 5, position: 'BB', profile: { ...casualOpps[4].profile, pfr: 0.02 } }
    ]
  }));
  const j7sBtnFold = evaluateDecision(makeLateMultiLimpSnap('Jd 7d', { type: 'fold', amount: 0, toAmount: 0 }, {
    heroPosition: 'BTN',
    heroStack: 1590,
    effectiveStack: 1200,
    playersLeftToAct: [
      { ...casualOpps[3], seat: 4, position: 'SB', profile: { ...casualOpps[3].profile, pfr: 0.03 } },
      { ...casualOpps[4], seat: 5, position: 'BB', profile: { ...casualOpps[4].profile, pfr: 0.02 } }
    ]
  }));
  assert.equal(j7sBtnLimp.recommendedAction, 'call', 'J♦7♦ on BTN vs 3 passive limpers deep should recommend Overlimp, not Fold');
  assert.equal(j7sBtnLimp.assessment, 'good', `Limping J♦7♦ on BTN vs 3 limpers must NOT be likely_mistake, got ${j7sBtnLimp.assessment}`);
  assert.equal(j7sBtnFold.assessment, 'reasonable', 'Folding J♦7♦ conservatively must remain a reasonable alternative');
  assert.ok(/weak kicker|non-nut flush/i.test(j7sBtnLimp.explanation), 'Should acknowledge weak kicker & non-nut flush risk');

  // Verify J7s is NOT blindly hardcoded as always playable: still folds from UTG unopened and at Tight-Aggressive tables!
  const j7sUtg = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'UTG',
    heroCards: parseCards('Jd 7d'), board: [], pot: 15, toCall: 10, effectiveToCall: 10, currentBet: 10,
    heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 0, raisesBefore: 0,
    opponentsInHand: casualOpps.map((o, i) => ({ ...o, seat: i + 1 })),
    playersLeftToAct: casualOpps.map((o, i) => ({ ...o, seat: i + 1 })),
    streetActions: [], legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 10, toAmount: 10 }
  });
  assert.equal(j7sUtg.recommendedAction, 'fold', 'J7s UTG unopened must still Fold');
  assert.equal(j7sUtg.assessmentMeta.isMistake, true);

  const tagOpps2 = TABLE_PRESETS.tight_aggressive.opponents();
  const j7sTagBtn = evaluateDecision(makeLateMultiLimpSnap('Jd 7d', { type: 'limp', amount: 10, toAmount: 10 }, {
    opponentsInHand: tagOpps2.map((o, i) => ({ ...o, seat: i + 1, preflopAction: i < 3 ? 'limp' : 'none' })),
    playersLeftToAct: tagOpps2.slice(3, 5).map((o, i) => ({ ...o, seat: i + 4 }))
  }));
  assert.equal(j7sTagBtn.recommendedAction, 'fold', 'J7s on BTN at a Tight-Aggressive table must still Fold');
});

test('61-hand session feedback regressions: preflop severity (Hands #6/#51/#55), SB KQo raise (Hand #60), JJ river set fold (Hand #25), KQo 3-bet domination (Hand #7), and Largest Mistake diagnostics', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, extra = {}) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack: 1200,
    allIn: false,
    archetype: opps[idx].archetype,
    profile: { ...opps[idx].profile, vpip: 0.78, pfr: 0.03, limpFreq: 0.70, bluffFreq: 0.05 },
    preflopAction: 'limp',
    preflopBetLevel: 1,
    ...extra
  });

  // 1. Hand #6: Q7o SB completing $0.05 after 3 limpers (9:1) -> marginal (not mistake)
  const h6Rev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'SB',
    heroCards: parseCards('Qd 7c'), board: [], pot: 45, toCall: 5, effectiveToCall: 5, currentBet: 10, heroCurrentBet: 5,
    heroStack: 995, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 3, raisesBefore: 0,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'HJ'), makeOpp(2, 3, 'CO'), makeOpp(3, 4, 'BB')],
    playersLeftToAct: [makeOpp(3, 4, 'BB')],
    streetActions: [
      { street: 'preflop', seat: 1, type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 2, type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 3, type: 'limp', amount: 10, toAmount: 10 }
    ],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 5, toAmount: 10 }
  });
  assert.equal(h6Rev.assessment, 'marginal', `Hand #6 Q7o SB $0.05 at 9:1 should be marginal, got ${h6Rev.assessment}`);

  // 2. Hand #51: K9o HJ overlimping $0.10 after 1 ultra-loose limper -> marginal (not significant_mistake)
  const h51Rev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'HJ',
    heroCards: parseCards('Kd 9c'), board: [], pot: 25, toCall: 10, effectiveToCall: 10, currentBet: 10,
    heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 1, raisesBefore: 0,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO'), makeOpp(2, 3, 'BTN'), makeOpp(3, 4, 'SB'), makeOpp(4, 5, 'BB')],
    playersLeftToAct: [makeOpp(1, 2, 'CO'), makeOpp(2, 3, 'BTN'), makeOpp(3, 4, 'SB'), makeOpp(4, 5, 'BB')],
    streetActions: [{ street: 'preflop', seat: 1, type: 'limp', amount: 10, toAmount: 10 }],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 10, toAmount: 10 }
  });
  assert.equal(h51Rev.assessment, 'marginal', `Hand #51 K9o HJ overlimp vs ultra-loose limper should be marginal, got ${h51Rev.assessment}`);

  // 3. Hand #55: 76o BTN overlimping $0.10 after 3 passive limpers deep -> marginal (not mistake)
  const h55Rev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('7d 6c'), board: [], pot: 45, toCall: 10, effectiveToCall: 10, currentBet: 10,
    heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 3, raisesBefore: 0,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'HJ'), makeOpp(2, 3, 'CO'), makeOpp(3, 4, 'SB'), makeOpp(4, 5, 'BB')],
    playersLeftToAct: [makeOpp(3, 4, 'SB'), makeOpp(4, 5, 'BB')],
    streetActions: [
      { street: 'preflop', seat: 1, type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 2, type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 3, type: 'limp', amount: 10, toAmount: 10 }
    ],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 10, toAmount: 10 }
  });
  assert.equal(h55Rev.assessment, 'marginal', `Hand #55 76o BTN overlimp vs 3 passive limpers should be marginal, got ${h55Rev.assessment}`);

  // 4. Hand #60: KQo SB raising to $0.50 after 2 limpers -> reasonable (Good alternative, NOT marginal!)
  const h60RaiseRev = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'SB',
    heroCards: parseCards('Ks Qd'), board: [], pot: 35, toCall: 5, effectiveToCall: 5, currentBet: 10, heroCurrentBet: 5,
    heroStack: 995, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 2, raisesBefore: 0,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO'), makeOpp(2, 3, 'BB')],
    playersLeftToAct: [makeOpp(2, 3, 'BB')],
    streetActions: [
      { street: 'preflop', seat: 1, type: 'limp', amount: 10, toAmount: 10 },
      { street: 'preflop', seat: 2, type: 'limp', amount: 10, toAmount: 10 }
    ],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'raise', amount: 45, toAmount: 50 }
  });
  assert.equal(h60RaiseRev.assessment, 'reasonable', `Hand #60 KQo SB value raise to $0.50 over 2 limpers should be reasonable (Good alternative), got ${h60RaiseRev.assessment}`);

  // 5. Hand #25: JJ flopped set on A-Q-J, river A-Q-J-T-6 with 3 hearts facing bet + all-in raise ($11.15) -> Fold preferred, Call significant_mistake
  const h25Acts = [
    { street: 'river', seat: 1, name: 'Marcus', type: 'bet', amount: 400, toAmount: 400, potBefore: 700 },
    { street: 'river', seat: 2, name: 'Devon', type: 'allin_raise', amount: 1115, toAmount: 1115, potBefore: 1100, isAllIn: true }
  ];
  const h25CallRev = evaluateDecision({
    decisionIndex: 3, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Js Jd'), board: parseCards('Ah Qh Jc Th 6c'),
    pot: 2215, toCall: 1115, effectiveToCall: 1115, currentBet: 1115, heroStack: 1200, bigBlind: 10, effectiveStack: 1115,
    potBeforeOriginalBet: 700, originalBetSize: 400, originalBetPctOfPot: 57.1,
    streetCallersAfterLastAgg: 0, activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO', { stack: 0, allIn: true })],
    playersLeftToAct: [], streetActions: h25Acts, allActionsSoFar: h25Acts, lastAggressor: h25Acts[1],
    legalActions: { canFold: true, canCall: true, canRaise: false },
    chosenAction: { type: 'call', amount: 1115, toAmount: 1115 }
  });
  assert.equal(h25CallRev.recommendedAction, 'fold', 'Hand #25: JJ set on A-Q-J-T-6 (4-straight + 3-flush) facing river bet + all-in raise must prefer Fold');
  assert.equal(h25CallRev.assessment, 'significant_mistake');

  // 6. Hand #7: KQo BTN calling a passive 3-bet with favorable multiway pot odds explicitly discusses domination & future stack commitment
  const h7Rev = evaluateDecision({
    decisionIndex: 1, street: 'preflop', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Ks Qd'), board: [], pot: 200, toCall: 40, effectiveToCall: 40,
    eligibleCurrentPot: 200, eligibleFinalPot: 240, currentBet: 70, heroCurrentBet: 30,
    heroStack: 970, bigBlind: 10, smallBlind: 5, effectiveStack: 970, limpersBefore: 0, raisesBefore: 2, preflopBetLevel: 3,
    opponentsInHand: [makeOpp(0, 1, 'UTG', { preflopAction: 'reraise', preflopBetLevel: 3 }), makeOpp(1, 2, 'CO', { preflopAction: 'call', preflopBetLevel: 3 })],
    playersLeftToAct: [], lastAggressor: { seat: 1, name: 'Marcus', type: 'reraise', amount: 70, toAmount: 70 },
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 40, toAmount: 70 }
  });
  assert.ok(/domination/i.test(h7Rev.explanation) && /stack commitment|multi-street/i.test(h7Rev.explanation), `Hand #7 KQo vs passive 3-bet should discuss domination risk and future stack commitment: ${h7Rev.explanation}`);

  // 7. Item 5: Largest strategic mistake surfaced & caps A+ grade when a massive $11.15 (111.5 BB) blunder occurred + non-punitive wider participation note
  let st = createInitialStatsState();
  const goodRev = { street: 'preflop', heroPosition: 'UTG', pot: 15, toCall: 10, chosenAction: { type: 'fold' }, recommendedAction: 'fold', chosenLabel: 'Fold', recommendedLabel: 'Fold', assessment: 'good', assessmentMeta: { isAccurate: true, label: 'Preferred decision' }, mistakeTags: [] };
  const mockHand = (n) => ({ handNumber: n, board: parseCards('Ah Qh Jc Th 6c'), players: [{ seat: 0, isHuman: true, name: 'You', totalBet: 0, stack: 1000, folded: true, holeCards: parseCards('Js Jd') }], actions: [], showdown: { uncontested: true, payouts: { 0: 0 } } });
  for (let i = 1; i <= 19; i++) {
    st = recordCompletedHand(st, { handState: mockHand(i), reviews: [goodRev], snapshots: [{ bigBlind: 10, effectiveToCall: 10 }] });
  }
  st = recordCompletedHand(st, {
    handState: mockHand(25),
    reviews: [h25CallRev],
    snapshots: [{ bigBlind: 10, effectiveToCall: 1115 }]
  });
  const s = summarizeStats(st.session);
  assert.equal(s.largestMistake?.handNumber, 25);
  assert.equal(s.largestMistake?.riskCents, 1115);
  assert.notEqual(s.decisionGrade, 'A+', 'One massive $11.15 (111.5 BB) river blunder must prevent an A+ process grade');
  assert.ok(s.sessionInsights.some((x) => x.key === 'largest_costly_mistake'), 'Session insights must prominently highlight the largest costly mistake');

  // Higher participation than recommended WITHOUT frequent loose_preflop trash leaks does NOT claim "entering too many weak pots"
  const widerMarginalBucket = {
    ...createInitialStatsState().session,
    handsPlayed: 60, vpipHands: 16, pfrHands: 8,
    preflopHands: 60, preflopFolds: 34, preflopRecommendedFolds: 41, // foldDiff = -11.7%
    totalDecisions: 80, accurateDecisions: 74,
    mistakes: { ...createInitialStatsState().session.mistakes, loose_preflop: 1 }
  };
  const widerSum = summarizeStats(widerMarginalBucket);
  assert.ok(!/entering too many weak pots/i.test(widerSum.foldContextNote), 'Higher participation via marginal calls without trash leaks should not automatically say "entering too many weak pots"');
  assert.ok(widerSum.sessionInsights.some((x) => x.key === 'marginal_preflop_entries'));
});

test('73-hand session regressions: Hand #59 bottom two pair + equity guard, Hands #6/#36 SB K5o/Q8o, Hand #62 CO JTo overlimp, Hand #61 uncontested full house, & non-double-counted mistake tags', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, extra = {}) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    stack: 900,
    allIn: false,
    archetype: opps[idx].archetype,
    profile: { ...opps[idx].profile, vpip: 0.78, pfr: 0.03, limpFreq: 0.70, bluffFreq: 0.05 },
    preflopAction: 'limp',
    preflopBetLevel: 1,
    ...extra
  });

  // 1. Two-pair classification hierarchy on K-6-3-5-Q
  const board59 = parseCards('Kd 6c 3s 5h Qs');
  assert.equal(classifyMadeHand(parseCards('Kc Qd'), board59).subType, 'top_two_pair');
  assert.equal(classifyMadeHand(parseCards('Kc 5d'), board59).subType, 'top_and_other_two_pair');
  assert.equal(classifyMadeHand(parseCards('5d 3c'), board59).subType, 'bottom_two_pair');
  assert.equal(classifyMadeHand(parseCards('5d 3c'), board59).detailedCategory, 'Bottom Two Pair');

  // 2. Hand #59 Turn: 53o on K-6-3-5 facing passive turn raise -> folding is defensible (good/reasonable/uncertain)
  const h59TurnActs = [
    { street: 'turn', seat: 0, name: 'You', type: 'bet', amount: 60, toAmount: 60, potBefore: 100 },
    { street: 'turn', seat: 1, name: 'Marcus', type: 'raise', amount: 180, toAmount: 180, potBefore: 160 }
  ];
  const h59TurnFold = evaluateDecision({
    decisionIndex: 1, street: 'turn', heroSeat: 0, heroPosition: 'BB',
    heroCards: parseCards('5d 3c'), board: parseCards('Kd 6c 3s 5h'),
    pot: 340, toCall: 120, effectiveToCall: 120, currentBet: 180, heroCurrentBet: 60,
    heroStack: 840, bigBlind: 10, effectiveStack: 840,
    potBeforeOriginalBet: 100, originalBetSize: 60, originalBetPctOfPot: 60,
    streetCallersAfterLastAgg: 0, activeOpponentCount: 1, playersInHandCount: 2,
    opponentsInHand: [makeOpp(0, 1, 'CO')], playersLeftToAct: [],
    streetActions: h59TurnActs, allActionsSoFar: h59TurnActs, lastAggressor: h59TurnActs[1],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'fold', amount: 0, toAmount: 60 }
  });
  assert.ok(['good', 'reasonable', 'uncertain'].includes(h59TurnFold.assessment), `Folding bottom two pair to a passive turn raise should be defensible, got ${h59TurnFold.assessment}`);
  assert.notEqual(h59TurnFold.recommendedAction, 'raise');

  // 3. Hand #59 River: 53o on K-6-3-5-Q after passive turn raise + 65% river bet (low equity vs 28.3% required) -> Fold preferred, NEVER raise or grade fold as significant_mistake!
  const h59RivActs = [
    ...h59TurnActs,
    { street: 'turn', seat: 0, name: 'You', type: 'call', amount: 120, toAmount: 180, potBefore: 340 },
    { street: 'river', seat: 1, name: 'Marcus', type: 'bet', amount: 300, toAmount: 300, potBefore: 460 }
  ];
  const h59RivFold = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BB',
    heroCards: parseCards('5d 3c'), board: board59,
    pot: 760, toCall: 300, effectiveToCall: 300, currentBet: 300,
    heroStack: 720, bigBlind: 10, effectiveStack: 720,
    potBeforeOriginalBet: 460, originalBetSize: 300, originalBetPctOfPot: 65.2,
    streetCallersAfterLastAgg: 0, activeOpponentCount: 1, playersInHandCount: 2,
    opponentsInHand: [makeOpp(0, 1, 'CO')], playersLeftToAct: [],
    streetActions: [h59RivActs[3]], allActionsSoFar: h59RivActs, lastAggressor: h59RivActs[3],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.equal(h59RivFold.recommendedAction, 'fold', 'Hand #59 River: bottom two pair facing passive turn raise + 65% river bet must prefer Fold (never Raise!)');
  assert.equal(h59RivFold.assessment, 'good');
  assert.ok(!h59RivFold.acceptableActions.includes('raise'));

  // 4. Hands #6 (K5o SB 9:1 vs 3 limpers) & #36 (Q8o SB 11:1 vs 4 limpers) -> marginal (NOT significant_mistake!)
  const h6K5o = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'SB',
    heroCards: parseCards('Kd 5c'), board: [], pot: 45, toCall: 5, effectiveToCall: 5, currentBet: 10, heroCurrentBet: 5,
    heroStack: 995, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 3, raisesBefore: 0,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'HJ'), makeOpp(2, 3, 'CO'), makeOpp(3, 4, 'BB')],
    playersLeftToAct: [makeOpp(3, 4, 'BB')],
    streetActions: [1, 2, 3].map((s) => ({ street: 'preflop', seat: s, type: 'limp', amount: 10, toAmount: 10 })),
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 5, toAmount: 10 }
  });
  assert.equal(h6K5o.assessment, 'marginal', `Hand #6 K5o SB 9:1 should be marginal, got ${h6K5o.assessment}`);

  const h36Q8o = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'SB',
    heroCards: parseCards('Qd 8c'), board: [], pot: 55, toCall: 5, effectiveToCall: 5, currentBet: 10, heroCurrentBet: 5,
    heroStack: 995, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 4, raisesBefore: 0,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'HJ'), makeOpp(2, 3, 'CO'), makeOpp(3, 4, 'BTN'), makeOpp(4, 5, 'BB')],
    playersLeftToAct: [makeOpp(4, 5, 'BB')],
    streetActions: [1, 2, 3, 4].map((s) => ({ street: 'preflop', seat: s, type: 'limp', amount: 10, toAmount: 10 })),
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 5, toAmount: 10 }
  });
  assert.equal(h36Q8o.assessment, 'marginal', `Hand #36 Q8o SB 11:1 should be marginal, got ${h36Q8o.assessment}`);

  // 5. Hand #62: JTo from CO facing 1 loose limper -> Overlimp is reasonable/uncertain (Good alternative, NOT marginal!)
  const h62JTo = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'CO',
    heroCards: parseCards('Jd Tc'), board: [], pot: 25, toCall: 10, effectiveToCall: 10, currentBet: 10,
    heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 1, raisesBefore: 0,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'BTN'), makeOpp(2, 3, 'SB'), makeOpp(3, 4, 'BB')],
    playersLeftToAct: [makeOpp(1, 2, 'BTN'), makeOpp(2, 3, 'SB'), makeOpp(3, 4, 'BB')],
    streetActions: [{ street: 'preflop', seat: 1, type: 'limp', amount: 10, toAmount: 10 }],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 10, toAmount: 10 }
  });
  assert.ok(['good', 'reasonable', 'uncertain'].includes(h62JTo.assessment), `Hand #62 JTo CO overlimp vs 1 loose limper should be accepted (not marginal), got ${h62JTo.assessment}`);

  // 6. Item 5a: Preflop loose limp mistakes do NOT double-count into `incorrect_call`!
  const trashLimp = evaluateDecision({
    decisionIndex: 0, street: 'preflop', heroSeat: 0, heroPosition: 'HJ',
    heroCards: parseCards('7h 2d'), board: [], pot: 25, toCall: 10, effectiveToCall: 10, currentBet: 10,
    heroStack: 1000, bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 1, raisesBefore: 0,
    opponentsInHand: [makeOpp(0, 1, 'UTG'), makeOpp(1, 2, 'CO'), makeOpp(2, 3, 'BTN')],
    playersLeftToAct: [makeOpp(1, 2, 'CO'), makeOpp(2, 3, 'BTN')],
    streetActions: [{ street: 'preflop', seat: 1, type: 'limp', amount: 10, toAmount: 10 }],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'limp', amount: 10, toAmount: 10 }
  });
  assert.ok(trashLimp.mistakeTags.includes('overlimp_mistake'));
  assert.ok(!trashLimp.mistakeTags.includes('incorrect_call'), 'Preflop limp mistakes must NOT inflate incorrect_call count');

  // 7. Item 5b: Hand #61 — Full house with 77 won UNCONTESTED on flop/turn (3-4 board cards) MUST record as bestHandMade!
  let st = createInitialStatsState();
  st = recordCompletedHand(st, {
    handState: {
      handNumber: 61,
      board: parseCards('7s 9d 9c 2h'), // 4 cards (won uncontested on the turn!)
      players: [{ seat: 0, isHuman: true, name: 'You', totalBet: 40, stack: 1040, folded: false, holeCards: parseCards('7h 7d') }],
      actions: [{ street: 'turn', seat: 0, type: 'bet', amount: 40 }],
      showdown: { uncontested: true, payouts: { 0: 80 } }
    },
    reviews: [],
    snapshots: []
  });
  assert.ok(/Full House/i.test(st.session.bestHandMade?.label || ''), `Uncontested turn Full House with 77 must be recorded in bestHandMade, got ${st.session.bestHandMade?.label}`);

  // 8. Item 4: 73-hand session (21.9% VPIP, 5.5% PFR, 68.5% fold vs 71.2% rec) gives non-contradictory diagnostic (no simultaneous too_loose + don't fold more!)
  const s73 = summarizeStats({
    ...createInitialStatsState().session,
    handsPlayed: 73, vpipHands: 16, pfrHands: 4, flopsSeen: 23,
    preflopHands: 73, preflopFolds: 50, preflopRecommendedFolds: 52,
    totalDecisions: 95, accurateDecisions: 86,
    mistakes: { ...createInitialStatsState().session.mistakes, loose_preflop: 3 }
  });
  assert.ok(s73.sessionInsights.some((x) => x.key === 'insufficient_aggression'));
  assert.ok(!s73.sessionInsights.some((x) => x.key === 'too_loose_preflop'), 'Must not emit contradictory too_loose_preflop when fold rate is within 3% of recommended and PFR is 5.5%');
});

test('71-hand session regressions: Hand #8 (KQs flush-turn straight), Hand #25 (ATo flush-river trips), Hand #71 (A7s paired-river nut flush), Hand #45 (KQ monotone redraw), and Hand #26 (A3s turn equity reconciliation)', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, preflopAction = 'limp', stack = 900) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    profile: opps[idx].profile,
    preflopAction,
    stack,
    currentBet: 0,
    allIn: false
  });

  // 1. Hand #8: K♣Q♣ flopped nut straight on A♦ J♠ T♠, turn 9♠ completes flush, Hero has NO spade,
  // facing substantial bet + 2 callers before calling all-in -> Folding must be considered & explain 0 outs vs flush!
  const h8TurnActs = [
    { street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 300, toAmount: 300, potBefore: 350 },
    { street: 'turn', seat: 2, name: 'Brenda', type: 'call', amount: 300, toAmount: 300, potBefore: 650 },
    { street: 'turn', seat: 3, name: 'Devon', type: 'call', amount: 300, toAmount: 300, potBefore: 950 }
  ];
  const h8AllActs = [
    { street: 'preflop', seat: 1, type: 'limp', amount: 10 },
    { street: 'preflop', seat: 2, type: 'limp', amount: 10 },
    { street: 'preflop', seat: 3, type: 'limp', amount: 10 },
    { street: 'preflop', seat: 0, type: 'raise', amount: 50, toAmount: 50 },
    { street: 'preflop', seat: 1, type: 'call', amount: 40, toAmount: 50 },
    { street: 'preflop', seat: 2, type: 'call', amount: 40, toAmount: 50 },
    { street: 'preflop', seat: 3, type: 'call', amount: 40, toAmount: 50 },
    { street: 'flop', seat: 1, type: 'check', amount: 0 },
    { street: 'flop', seat: 2, type: 'check', amount: 0 },
    { street: 'flop', seat: 3, type: 'check', amount: 0 },
    { street: 'flop', seat: 0, type: 'bet', amount: 150, toAmount: 150, potBefore: 200 },
    ...h8TurnActs
  ];
  const h8Fold = evaluateDecision({
    decisionIndex: 1, street: 'turn', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Kc Qc'), board: parseCards('Ad Js Ts 9s'),
    pot: 1250, toCall: 300, effectiveToCall: 300, currentBet: 300,
    heroStack: 300, bigBlind: 10, effectiveStack: 300,
    potBeforeOriginalBet: 350, originalBetSize: 300, originalBetPctOfPot: 85.7,
    streetCallersAfterLastAgg: 2, activeOpponentCount: 3, playersInHandCount: 4,
    opponentsInHand: [makeOpp(0, 1, 'UTG', 'call', 600), makeOpp(1, 2, 'HJ', 'call', 600), makeOpp(2, 3, 'CO', 'call', 600)],
    playersLeftToAct: [],
    streetActions: h8TurnActs, allActionsSoFar: h8AllActs, lastAggressor: h8TurnActs[0],
    legalActions: { canFold: true, canCall: true, canRaise: false },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.ok(
    h8Fold.recommendedAction === 'fold' || h8Fold.acceptableActions.includes('fold'),
    `Hand #8: folding nut straight with no spade on 9♠ flush turn vs bet + 2 callers must be preferred or accepted, got rec=${h8Fold.recommendedAction}, acc=${h8Fold.acceptableActions}`
  );
  assert.ok(!h8Fold.acceptableActions.includes('raise'), 'Hand #8: must not recommend raising into flush-completing multiway pressure');
  assert.ok(/no spade/i.test(h8Fold.explanation) && /cannot improve|zero outs/i.test(h8Fold.explanation), `Hand #8 explanation must note no spade and inability to beat a flush: ${h8Fold.explanation}`);

  // 2a. Hand #25: ATo trip tens on 2♠ 4♦ T♠ T♣ 3♠ (river completed flush, 2 opponents remaining) -> Check preferred over big $6 into $9.25 bet!
  const h25AllActs = [
    { street: 'preflop', seat: 1, type: 'limp', amount: 10 },
    { street: 'preflop', seat: 2, type: 'limp', amount: 10 },
    { street: 'flop', seat: 1, type: 'bet', amount: 150, toAmount: 150, potBefore: 200 },
    { street: 'flop', seat: 2, type: 'call', amount: 150, toAmount: 150, potBefore: 350 },
    { street: 'flop', seat: 0, type: 'call', amount: 150, toAmount: 150, potBefore: 500 },
    { street: 'turn', seat: 1, type: 'bet', amount: 125, toAmount: 125, potBefore: 650 },
    { street: 'turn', seat: 2, type: 'call', amount: 125, toAmount: 125, potBefore: 775 },
    { street: 'turn', seat: 0, type: 'call', amount: 125, toAmount: 125, potBefore: 900 },
    { street: 'river', seat: 1, type: 'check', amount: 0 },
    { street: 'river', seat: 2, type: 'check', amount: 0 }
  ];
  const h25RivCheck = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Ah Td'), board: parseCards('2s 4d Ts Tc 3s'),
    pot: 925, toCall: 0, effectiveToCall: 0, currentBet: 0,
    heroStack: 715, bigBlind: 10, effectiveStack: 715,
    streetCallersAfterLastAgg: 0, activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'HJ', 'limp', 715), makeOpp(1, 2, 'CO', 'limp', 715)],
    playersLeftToAct: [],
    streetActions: h25AllActs.slice(-2), allActionsSoFar: h25AllActs,
    legalActions: { canFold: false, canCheck: true, canBet: true, canRaise: false },
    chosenAction: { type: 'check', amount: 0, toAmount: 0 }
  });
  assert.equal(h25RivCheck.recommendedAction, 'check', `Hand #25 River: trips on flush-completing river 3-way should prefer Check over $6 into $9.25 bet, got ${h25RivCheck.recommendedAction}`);
  assert.equal(h25RivCheck.assessment, 'good');

  // 2b. Hand #25 separate decision: facing $1.15 all-in raise into $9.25+ pot -> steep pot odds still justify calling!
  const h25TinyCall = evaluateDecision({
    decisionIndex: 3, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Ah Td'), board: parseCards('2s 4d Ts Tc 3s'),
    pot: 1040, toCall: 115, effectiveToCall: 115, currentBet: 115,
    heroStack: 600, bigBlind: 10, effectiveStack: 600,
    potBeforeOriginalBet: 925, originalBetSize: 115, originalBetPctOfPot: 12.4,
    streetCallersAfterLastAgg: 0, activeOpponentCount: 1, playersInHandCount: 2,
    opponentsInHand: [{ ...makeOpp(0, 1, 'HJ', 'limp', 0), allIn: true }],
    playersLeftToAct: [],
    streetActions: [{ street: 'river', seat: 1, name: 'Marcus', type: 'allin_bet', amount: 115, toAmount: 115, potBefore: 925, isAllIn: true }],
    allActionsSoFar: h25AllActs, lastAggressor: { street: 'river', seat: 1, type: 'allin_bet', amount: 115, toAmount: 115, isAllIn: true },
    legalActions: { canFold: true, canCall: true, canRaise: false },
    chosenAction: { type: 'call', amount: 115, toAmount: 115 }
  });
  assert.equal(h25TinyCall.recommendedAction, 'call', `Hand #25 tiny $1.15 all-in call into $9.25 pot should still be justified on pot odds, got ${h25TinyCall.recommendedAction}`);

  // 3a. Hand #71: A7s Nut Flush on paired river 5♣ T♥ 4♣ J♣ J♥ with 4 opponents remaining!
  const pairedNutFlush = classifyMadeHand(parseCards('Ac 7c'), parseCards('5c Th 4c Jc Jh'));
  assert.equal(pairedNutFlush.detailedCategory, 'Nut Flush (Paired Board)');
  assert.equal(pairedNutFlush.subType, 'nut_flush');
  assert.ok(/NOT the absolute nuts|full houses/i.test(pairedNutFlush.boardOnlyNote));

  const h71RivCheck = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Ac 7c'), board: parseCards('5c Th 4c Jc Jh'),
    pot: 540, toCall: 0, effectiveToCall: 0, currentBet: 0,
    heroStack: 850, bigBlind: 10, effectiveStack: 850,
    streetCallersAfterLastAgg: 0, activeOpponentCount: 4, playersInHandCount: 5,
    opponentsInHand: [
      makeOpp(0, 1, 'UTG', 'limp', 850),
      makeOpp(1, 2, 'HJ', 'limp', 850),
      makeOpp(2, 3, 'CO', 'limp', 850),
      makeOpp(3, 4, 'SB', 'limp', 850)
    ],
    playersLeftToAct: [],
    streetActions: [1, 2, 3, 4].map((s) => ({ street: 'river', seat: s, type: 'check', amount: 0 })),
    allActionsSoFar: [
      { street: 'turn', seat: 0, type: 'bet', amount: 100, toAmount: 100, potBefore: 140 },
      { street: 'turn', seat: 1, type: 'call', amount: 100, toAmount: 100, potBefore: 240 },
      { street: 'turn', seat: 2, type: 'call', amount: 100, toAmount: 100, potBefore: 340 },
      { street: 'turn', seat: 3, type: 'call', amount: 100, toAmount: 100, potBefore: 440 },
      { street: 'turn', seat: 4, type: 'call', amount: 100, toAmount: 100, potBefore: 540 }
    ],
    legalActions: { canFold: false, canCheck: true, canBet: true, canRaise: false },
    chosenAction: { type: 'check', amount: 0, toAmount: 0 }
  }, { rangeEquity: { equity: 0.502, equityPct: 50.2 } });
  assert.equal(h71RivCheck.recommendedAction, 'check', `Hand #71: Nut Flush on paired 5-way river (50.2% equity) should prefer Check over a large bet, got ${h71RivCheck.recommendedAction}`);
  assert.ok(h71RivCheck.acceptableActions.includes('bet'), 'Hand #71: smaller thin-value bet should remain a reasonable alternative');
  assert.ok(/NOT the absolute nuts|full houses/i.test(h71RivCheck.explanation), `Hand #71 must distinguish nut flush from absolute nuts: ${h71RivCheck.explanation}`);
  assert.ok(!/higher flushes/i.test(h71RivCheck.explanation), 'Hand #71 must NOT claim the Nut Flush loses to "higher flushes"');

  // 3b. Anti-over-conservatism: Nut Flush on UNPAIRED river & Trips on DRY river still confidently value bet!
  const cleanNutFlush = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Ac 7c'), board: parseCards('5c Th 4c Jc 2d'),
    pot: 400, toCall: 0, effectiveToCall: 0, currentBet: 0,
    heroStack: 850, bigBlind: 10, effectiveStack: 850,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'HJ', 'limp', 850), makeOpp(1, 2, 'CO', 'limp', 850)],
    playersLeftToAct: [], streetActions: [], allActionsSoFar: [],
    legalActions: { canFold: false, canCheck: true, canBet: true, canRaise: false },
    chosenAction: { type: 'bet', amount: 260, toAmount: 260 }
  });
  assert.equal(cleanNutFlush.recommendedAction, 'bet', 'Nut Flush on unpaired river must still confidently value bet');
  assert.equal(cleanNutFlush.assessment, 'good');

  const dryTrips = evaluateDecision({
    decisionIndex: 2, street: 'river', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Ah Td'), board: parseCards('2c 4d Ts Tc 8h'),
    pot: 400, toCall: 0, effectiveToCall: 0, currentBet: 0,
    heroStack: 850, bigBlind: 10, effectiveStack: 850,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [makeOpp(0, 1, 'HJ', 'limp', 850), makeOpp(1, 2, 'CO', 'limp', 850)],
    playersLeftToAct: [], streetActions: [], allActionsSoFar: [],
    legalActions: { canFold: false, canCheck: true, canBet: true, canRaise: false },
    chosenAction: { type: 'bet', amount: 260, toAmount: 260 }
  });
  assert.equal(dryTrips.recommendedAction, 'bet', 'Trips on dry unpaired-flush river must still value bet');
  assert.equal(dryTrips.assessment, 'good');

  // 4. Hand #45: K♠ Q♥ on 5♠ Q♠ T♠ (Top Pair Strong Kicker + K-high 2nd-nut flush draw/blocker) ->
  // Betting (~40% pot) must be recognized as a Good alternative (reasonable/uncertain), NOT marginal!
  const h45Draws = analyzeDraws(parseCards('Ks Qh'), parseCards('5s Qs Ts'));
  assert.equal(h45Draws.hasFlushDraw, true);
  assert.equal(h45Draws.hasSecondNutFlushDraw, true);

  const h45Bet = evaluateDecision({
    decisionIndex: 1, street: 'flop', heroSeat: 0, heroPosition: 'CO',
    heroCards: parseCards('Ks Qh'), board: parseCards('5s Qs Ts'),
    pot: 150, toCall: 0, effectiveToCall: 0, currentBet: 0,
    heroStack: 950, bigBlind: 10, effectiveStack: 950,
    activeOpponentCount: 3, playersInHandCount: 4,
    opponentsInHand: [makeOpp(0, 1, 'UTG', 'limp', 950), makeOpp(1, 2, 'HJ', 'limp', 950), makeOpp(2, 3, 'BB', 'check', 950)],
    playersLeftToAct: [], streetActions: [], allActionsSoFar: [],
    legalActions: { canFold: false, canCheck: true, canBet: true, canRaise: false },
    chosenAction: { type: 'bet', amount: 60, toAmount: 60 }
  });
  assert.ok(
    ['good', 'reasonable', 'uncertain'].includes(h45Bet.assessment),
    `Hand #45: betting ~40% pot with K♠Q♥ on 5♠Q♠T♠ (TPSK + K♠ flush redraw/blocker) must be sound (not marginal), got ${h45Bet.assessment}`
  );
  assert.ok(/blocker|redraw/i.test(h45Bet.explanation), `Hand #45 should credit the redraw and blocker: ${h45Bet.explanation}`);

  // 5. Hand #26: A3s on 7♣ 7♠ A♦ 4♦ facing passive turn bet with 11.5% equity vs 23.7% required ->
  // Classified as Top Pair Weak Kicker + Board Pair and prefers Fold (never overrides unfavorable equity)!
  const h26Made = classifyMadeHand(parseCards('Ac 3c'), parseCards('7c 7s Ad 4d'));
  assert.equal(h26Made.subType, 'top_pair_weak_board_pair');
  assert.equal(h26Made.detailedCategory, 'Two Pair (Top Pair Weak Kicker + Board Pair)');
  assert.equal(h26Made.strengthTier, 'medium');

  const h26TurnActs = [
    { street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 110, toAmount: 110, potBefore: 245 }
  ];
  const h26CallCheck = evaluateDecision({
    decisionIndex: 1, street: 'turn', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Ac 3c'), board: parseCards('7c 7s Ad 4d'),
    pot: 355, toCall: 110, effectiveToCall: 110, currentBet: 110,
    heroStack: 880, bigBlind: 10, effectiveStack: 880,
    potBeforeOriginalBet: 245, originalBetSize: 110, originalBetPctOfPot: 44.9,
    streetCallersAfterLastAgg: 0, activeOpponentCount: 1, playersInHandCount: 2,
    opponentsInHand: [makeOpp(0, 1, 'UTG', 'limp', 880)],
    playersLeftToAct: [],
    streetActions: h26TurnActs,
    allActionsSoFar: [
      { street: 'preflop', seat: 1, type: 'limp', amount: 10 },
      { street: 'flop', seat: 1, type: 'bet', amount: 80, toAmount: 80, potBefore: 85 },
      { street: 'flop', seat: 0, type: 'call', amount: 80, toAmount: 80, potBefore: 165 },
      ...h26TurnActs
    ],
    lastAggressor: h26TurnActs[0],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  }, { rangeEquity: { equity: 0.115, equityPct: 11.5 } });
  assert.equal(h26CallCheck.recommendedAction, 'fold', `Hand #26: A3s on 7♣7♠A♦4♦ with 11.5% equity vs 23.7% required must prefer Fold, got ${h26CallCheck.recommendedAction}`);
  assert.equal(h26CallCheck.assessment, 'good');
  assert.ok(/not genuine independent two pair|shared board pair/i.test(h26CallCheck.explanation), `Hand #26 should explain shared board pair vs genuine two pair: ${h26CallCheck.explanation}`);
});

test('Combo-draw calling (Hand #59 ATs), river top-pair side-pot discipline (Hand #99 KQo), and all-in/effective-stack accounting accuracy', () => {
  const opps = TABLE_PRESETS.casual_home.opponents();
  const makeOpp = (idx, seat, pos, preflopAction = 'limp', stack = 900, allIn = false) => ({
    seat,
    name: opps[idx].name,
    position: pos,
    profile: opps[idx].profile,
    preflopAction,
    stack,
    currentBet: 0,
    allIn
  });

  // 1a. Hand #59: A♣ T♣ on A♦ 3♣ 9♦ J♣ (Top Pair Strong Kicker + 2-card Nut Flush Draw)
  // Facing $0.85 bet into $1.50 prior pot (pot now $4.05 after 2 callers), 0 players behind (closing action).
  // Required equity: 85 / (405 + 85) = 17.3%; flush hit = 19.6% (clean 17.4%), range equity ~38.8% -> MUST prefer Call!
  const h59TurnActs = [
    { street: 'turn', seat: 1, name: 'Marcus', type: 'bet', amount: 85, toAmount: 85, potBefore: 150 },
    { street: 'turn', seat: 2, name: 'Brenda', type: 'call', amount: 85, toAmount: 85, potBefore: 235 },
    { street: 'turn', seat: 3, name: 'Devon', type: 'call', amount: 85, toAmount: 85, potBefore: 320 }
  ];
  const h59Call = evaluateDecision({
    decisionIndex: 2, street: 'turn', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('Ac Tc'), board: parseCards('Ad 3c 9d Jc'),
    pot: 405, toCall: 85, effectiveToCall: 85, currentBet: 85,
    heroStack: 865, bigBlind: 10, effectiveStack: 865,
    potBeforeOriginalBet: 150, originalBetSize: 85, originalBetPctOfPot: 56.7,
    streetCallersAfterLastAgg: 2, activeOpponentCount: 3, playersInHandCount: 4,
    opponentsInHand: [
      makeOpp(0, 1, 'UTG', 'limp', 800),
      makeOpp(1, 2, 'HJ', 'limp', 800),
      makeOpp(2, 3, 'CO', 'limp', 800)
    ],
    playersLeftToAct: [],
    closesAction: true,
    streetActions: h59TurnActs,
    allActionsSoFar: [
      { street: 'preflop', seat: 1, type: 'limp', amount: 10 },
      { street: 'preflop', seat: 2, type: 'limp', amount: 10 },
      { street: 'preflop', seat: 3, type: 'limp', amount: 10 },
      { street: 'preflop', seat: 0, type: 'raise', amount: 35, toAmount: 35 },
      ...h59TurnActs
    ],
    lastAggressor: h59TurnActs[0],
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 85, toAmount: 85 }
  }, { rangeEquity: { equity: 0.388, equityPct: 38.8 } });
  assert.equal(h59Call.recommendedAction, 'call', `Hand #59 ATs (top pair + nut flush draw, 17.3% needed, 38.8% eq) must prefer Call, got ${h59Call.recommendedAction}`);
  assert.equal(h59Call.assessment, 'good', `Hand #59 calling should be Preferred ('good'), got ${h59Call.assessment}`);
  assert.ok(/close the action/i.test(h59Call.explanation), `Hand #59 explanation should note closing the action: ${h59Call.explanation}`);

  // 1b. Similar strong combo draw (9♠ 8♠ on 9♦ 7♠ 6♣ 2♠: Top Pair + OESD + 2-card Flush Draw vs bet + 2 callers) -> prefers Call!
  const comboDrawCall = evaluateDecision({
    decisionIndex: 1, street: 'turn', heroSeat: 0, heroPosition: 'BTN',
    heroCards: parseCards('9s 8s'), board: parseCards('9d 7s 6c 2s'),
    pot: 360, toCall: 80, effectiveToCall: 80, currentBet: 80,
    heroStack: 850, bigBlind: 10, effectiveStack: 850,
    potBeforeOriginalBet: 120, originalBetSize: 80, originalBetPctOfPot: 66.7,
    streetCallersAfterLastAgg: 2, activeOpponentCount: 3, playersInHandCount: 4,
    opponentsInHand: [
      makeOpp(0, 1, 'UTG', 'limp', 800),
      makeOpp(1, 2, 'HJ', 'limp', 800),
      makeOpp(2, 3, 'CO', 'limp', 800)
    ],
    playersLeftToAct: [],
    closesAction: true,
    streetActions: [
      { street: 'turn', seat: 1, type: 'bet', amount: 80, toAmount: 80, potBefore: 120 },
      { street: 'turn', seat: 2, type: 'call', amount: 80, toAmount: 80, potBefore: 200 },
      { street: 'turn', seat: 3, type: 'call', amount: 80, toAmount: 80, potBefore: 280 }
    ],
    allActionsSoFar: [],
    lastAggressor: { street: 'turn', seat: 1, type: 'bet', amount: 80, toAmount: 80, potBefore: 120 },
    legalActions: { canFold: true, canCall: true, canRaise: true },
    chosenAction: { type: 'call', amount: 80, toAmount: 80 }
  });
  assert.equal(comboDrawCall.recommendedAction, 'call', `Top pair + OESD + 2-card flush draw facing reasonable price must prefer Call, got ${comboDrawCall.recommendedAction}`);
  assert.equal(comboDrawCall.assessment, 'good');

  // 2a. Hand #99: K♠ Q♣ on Q♠ T♦ 3♣ 5♠ J♥ river, $15.90 pot, 1 opponent already all-in, 1 active opponent behind with $7.30, Hero has $67.70!
  const h99AllActs = [
    { street: 'preflop', seat: 1, type: 'limp', amount: 10 },
    { street: 'preflop', seat: 2, type: 'limp', amount: 10 },
    { street: 'preflop', seat: 0, type: 'raise', amount: 40, toAmount: 40 },
    { street: 'preflop', seat: 1, type: 'call', amount: 30, toAmount: 40 },
    { street: 'preflop', seat: 2, type: 'call', amount: 30, toAmount: 40 },
    { street: 'flop', seat: 0, type: 'bet', amount: 150, toAmount: 150, potBefore: 125 },
    { street: 'flop', seat: 1, type: 'call', amount: 150, toAmount: 150, potBefore: 275 },
    { street: 'flop', seat: 2, type: 'call', amount: 150, toAmount: 150, potBefore: 425 },
    { street: 'turn', seat: 1, type: 'allin_bet', amount: 340, toAmount: 340, potBefore: 575, isAllIn: true },
    { street: 'turn', seat: 0, type: 'call', amount: 340, toAmount: 340, potBefore: 915 },
    { street: 'turn', seat: 2, type: 'call', amount: 340, toAmount: 340, potBefore: 1255 }
  ];
  const h99Check = evaluateDecision({
    decisionIndex: 3, street: 'river', heroSeat: 0, heroPosition: 'CO',
    heroCards: parseCards('Ks Qc'), board: parseCards('Qs Td 3c 5s Jh'),
    pot: 1590, toCall: 0, effectiveToCall: 0, currentBet: 0,
    heroStack: 6770, bigBlind: 10, effectiveStack: 730,
    maxOpponentTotalRemaining: 730, maxCallableOpponentRemaining: 730,
    opponentsAllInCount: 1, opponentsAbleToActCount: 1,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [
      makeOpp(0, 1, 'HJ', 'call', 0, true),   // already all-in!
      makeOpp(1, 2, 'BTN', 'call', 730, false) // active opponent behind with $7.30
    ],
    playersLeftToAct: [makeOpp(1, 2, 'BTN', 'call', 730, false)],
    streetActions: [],
    allActionsSoFar: h99AllActs,
    legalActions: { canFold: false, canCheck: true, canBet: true, canRaise: false },
    chosenAction: { type: 'check', amount: 0, toAmount: 0 }
  });
  assert.equal(h99Check.recommendedAction, 'check', `Hand #99: KQo top pair on Q-T-3-5-J river with 1 all-in + 1 active opp should prefer Check (not shove $7.30), got ${h99Check.recommendedAction}`);
  assert.equal(h99Check.assessment, 'good');
  assert.ok(/main pot/i.test(h99Check.explanation) && /side pot/i.test(h99Check.explanation), `Hand #99 should distinguish main pot vs side pot: ${h99Check.explanation}`);
  assert.ok(!/your remaining \$7\.30/i.test(h99Check.explanation), `Must NEVER describe opponent's $7.30 effective stack as Hero's remaining stack: ${h99Check.explanation}`);

  // 2b. Effective stack wording check: when Hero ($67.70) has the nuts (AK straight on Q-T-3-5-J) and opponent has $7.30,
  // coach recommends betting $7.30 effective (putting opponent all-in) — NEVER "your remaining $7.30" or "All-In ($7.30)"!
  const h99Nuts = evaluateDecision({
    decisionIndex: 3, street: 'river', heroSeat: 0, heroPosition: 'CO',
    heroCards: parseCards('Ad Kh'), board: parseCards('Qs Td 3c 5s Jh'),
    pot: 1590, toCall: 0, effectiveToCall: 0, currentBet: 0,
    heroStack: 6770, bigBlind: 10, effectiveStack: 730,
    maxOpponentTotalRemaining: 730, maxCallableOpponentRemaining: 730,
    opponentsAllInCount: 1, opponentsAbleToActCount: 1,
    activeOpponentCount: 2, playersInHandCount: 3,
    opponentsInHand: [
      makeOpp(0, 1, 'HJ', 'call', 0, true),
      makeOpp(1, 2, 'BTN', 'call', 730, false)
    ],
    playersLeftToAct: [makeOpp(1, 2, 'BTN', 'call', 730, false)],
    streetActions: [],
    allActionsSoFar: h99AllActs,
    legalActions: { canFold: false, canCheck: true, canBet: true, canRaise: false },
    chosenAction: { type: 'bet', amount: 730, toAmount: 730 }
  });
  assert.equal(h99Nuts.recommendedAction, 'bet');
  assert.ok(!/your remaining \$7\.30/i.test(h99Nuts.explanation), `Covering hero ($67.70 vs $7.30) must NEVER say "your remaining $7.30": ${h99Nuts.explanation}`);
  assert.ok(!/^All-In \(\$7\.30\)$/.test(h99Nuts.recommendedLabel), `Covering hero label must clarify opp all-in, got ${h99Nuts.recommendedLabel}`);

  // 3a. River all-in facing pressure: NEVER say "future betting obligations" on river AND NEVER double-count the current all-in bettor as "already all-in"!
  const rivAllInAct = { street: 'river', seat: 2, name: 'Brenda', type: 'allin_bet', amount: 730, toAmount: 730, potBefore: 1590, isAllIn: true };
  const h99FacingRivAllIn = evaluateDecision({
    decisionIndex: 4, street: 'river', heroSeat: 0, heroPosition: 'CO',
    heroCards: parseCards('Ks Qc'), board: parseCards('Qs Td 3c 5s Js'),
    pot: 2320, toCall: 730, effectiveToCall: 730, currentBet: 730,
    heroStack: 6770, bigBlind: 10, effectiveStack: 730,
    potBeforeOriginalBet: 1590, originalBetSize: 730, originalBetPctOfPot: 45.9,
    opponentsAllInCount: 2, opponentsAbleToActCount: 0,
    activeOpponentCount: 2, playersInHandCount: 3,
    facingAllIn: true, closesAction: true, allInClosesHand: true,
    hasSidePots: true,
    heroEligiblePots: [
      { name: 'Main Pot', amount: 1590, eligibleSeats: [0, 1, 2] },
      { name: 'Side Pot 1', amount: 1460, eligibleSeats: [0, 2] }
    ],
    opponentsInHand: [
      makeOpp(0, 1, 'HJ', 'call', 0, true), // prior all-in
      makeOpp(1, 2, 'BTN', 'call', 0, true) // current river all-in bettor!
    ],
    playersLeftToAct: [],
    streetActions: [rivAllInAct],
    allActionsSoFar: [...h99AllActs, rivAllInAct],
    lastAggressor: rivAllInAct,
    legalActions: { canFold: true, canCall: true, canRaise: false },
    chosenAction: { type: 'fold', amount: 0, toAmount: 0 }
  });
  assert.ok(!/future betting obligations/i.test(h99FacingRivAllIn.explanation), `River all-in explanation must NEVER mention future betting obligations: ${h99FacingRivAllIn.explanation}`);
  assert.ok(!/2 (?:other )?players (?:are|were) already all-in/i.test(h99FacingRivAllIn.explanation), `Must NOT double-count current all-in bettor as "2 players already all-in": ${h99FacingRivAllIn.explanation}`);
  assert.ok(/1 other player was already all-in/i.test(h99FacingRivAllIn.explanation), `Should accurately report 1 other prior all-in player: ${h99FacingRivAllIn.explanation}`);

  // 3b. AI Hand Summary after showdown reports exact Start stack AND End stack cleanly (no contradiction when an all-in player wins the pot!)
  const summaryAfterWin = buildAiHandSummary({
    handNumber: 99,
    smallBlind: 5,
    bigBlind: 10,
    startingStack: 1000,
    street: 'showdown',
    pot: 1590,
    handComplete: true,
    board: parseCards('Qs Td 3c 5s Jh'),
    players: [
      { seat: 0, isHuman: true, name: 'You', position: 'CO', stack: 6770, handStartStack: 7300, totalBet: 530, holeCards: parseCards('Ks Qc'), folded: false, allIn: false },
      { seat: 1, isHuman: false, name: 'Marcus', position: 'HJ', archetype: 'Loose-Passive', stack: 1590, handStartStack: 530, totalBet: 530, holeCards: parseCards('Ah Kh'), folded: false, allIn: true },
      { seat: 2, isHuman: false, name: 'Brenda', position: 'BTN', archetype: 'Calling Station', stack: 730, handStartStack: 1260, totalBet: 530, holeCards: parseCards('Qd 9d'), folded: false, allIn: false }
    ],
    actions: h99AllActs,
    showdown: {
      uncontested: false,
      payouts: { 0: 0, 1: 1590, 2: 0 },
      potResults: [{ name: 'Main Pot', amount: 1590, winnerSeats: [1], winningLabel: 'Straight' }]
    }
  }, { actionLog: [] });
  assert.ok(/Marcus.*Start stack: \$5\.30 \| End stack: \$15\.90/.test(summaryAfterWin), `All-in winner summary must show Start stack ($5.30) and End stack ($15.90) separately:\n${summaryAfterWin}`);
  assert.ok(/You \(CO\).*Start stack: \$73\.00 \| End stack: \$67\.70/.test(summaryAfterWin), `Hero summary must show Start and End stacks cleanly:\n${summaryAfterWin}`);
});
