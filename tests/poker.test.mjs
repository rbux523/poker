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
import { calculatePotOdds, estimateRangeEquity } from '../js/equity.js';
import { TABLE_PRESETS, chooseOpponentAction, assignRandomAvatars, assignRandomTableAvatars } from '../js/opponents.js';
import { evaluateDecision } from '../js/coaching.js';
import { createInitialStatsState, recordCompletedHand, summarizeStats } from '../js/stats.js';
import {
  loadPersistedState,
  savePersistedState,
  createDefaultPersistedState,
  resetSessionStats,
  clearActiveGame
} from '../js/storage.js';
import { FOCUSED_DRILLS, buildCuratedScenario, gradeDrillAction, generatePreflopDrillScenario, generatePostflopDrillScenario } from '../js/trainers.js';
import { breakdownChips, collectPlayedChips, buildAiHandSummary, buildAiSessionSummary } from '../js/ui.js';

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
});
