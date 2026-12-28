/**
 * Poker mathematics: pot odds, required equity, SPR, preflop hand strength index,
 * opponent range construction from public information only, and Monte Carlo equity
 * estimation (both range-based for decision coaching and optional post-hand
 * actual-cards equity, strictly separated).
 */

import { createDeck, createSeededRng, randomInt } from './deck.js';
import { evaluateScoreFast } from './evaluator.js';

const FULL_DECK = createDeck();
const EQUITY_CACHE = new Map();
const MAX_EQUITY_CACHE = 96;

/**
 * Computes exact pot odds and required equity to call.
 * `currentPot` is the pot currently in the middle (INCLUDING the opponent's bet).
 * Example: pot was 100, opponent bets 50 -> currentPot = 150, toCall = 50 ->
 * finalPot = 200, ratio = 3.0:1, requiredEquity = 50 / 200 = 25.0%.
 */
export function calculatePotOdds(currentPot, toCall) {
  if (!toCall || toCall <= 0) {
    return {
      toCall: 0,
      currentPot,
      finalPot: currentPot,
      ratio: Infinity,
      ratioLabel: 'Free',
      requiredEquity: 0,
      requiredEquityPct: 0
    };
  }
  const finalPot = currentPot + toCall;
  const requiredEquity = toCall / finalPot;
  const ratio = currentPot / toCall;
  return {
    toCall,
    currentPot,
    finalPot,
    ratio,
    ratioLabel: `${ratio.toFixed(1)} : 1`,
    requiredEquity,
    requiredEquityPct: Number((requiredEquity * 100).toFixed(1))
  };
}

/**
 * Fast, transparent preflop hand strength score (0..100) used for range ordering
 * and bot preflop evaluation (based on Chen-style high-card, pair, suitedness,
 * and connectedness factors).
 */
export function scoreStartingHand(c1, c2) {
  const hi = Math.max(c1.rank, c2.rank);
  const lo = Math.min(c1.rank, c2.rank);
  const suited = c1.suit === c2.suit;
  const pair = hi === lo;
  const gap = hi - lo;

  if (pair) {
    // 22 -> ~53, 77 -> ~68, JJ -> ~84, AA -> 100
    const pairTable = {
      14: 100, 13: 96, 12: 91, 11: 86, 10: 81, 9: 76, 8: 71,
      7: 66, 6: 62, 5: 58, 4: 55, 3: 52, 2: 50
    };
    return pairTable[hi];
  }

  let score = 0;
  // Base high-card value
  const hiVal = {
    14: 48, 13: 42, 12: 37, 11: 32, 10: 28, 9: 24, 8: 21,
    7: 18, 6: 15, 5: 13, 4: 11, 3: 9, 2: 7
  }[hi];
  const loVal = {
    14: 34, 13: 30, 12: 26, 11: 22, 10: 19, 9: 15, 8: 12,
    7: 9, 6: 7, 5: 6, 4: 4, 3: 2, 2: 1
  }[lo];

  score = hiVal + loVal * 0.72;
  if (suited) score += 8.5;

  // Connectedness bonus / gap penalty
  if (gap === 1) {
    score += lo >= 9 ? 7 : lo >= 5 ? 6 : 3;
  } else if (gap === 2) {
    score += lo >= 9 ? 4 : lo >= 5 ? 3 : 1;
  } else if (gap === 3) {
    score -= 1;
  } else if (gap >= 4) {
    // Small wheel bonus for A5s/A4s/A3s/A2s
    if (hi === 14 && lo <= 5 && suited) {
      score += 3;
    } else {
      score -= Math.min(8, (gap - 3) * 1.6);
    }
  }

  // Broadways synergy & Ace-King nut-blocker/4-bet-5-bet priority (AKs > QQ > AKo > JJ)
  if (hi >= 12 && lo >= 10) score += 4;
  if (hi === 14 && lo === 13) score += 6;
  // Dominated weak offsuit Ace / King penalty
  if (hi === 14 && !suited && lo <= 8) score -= 5;
  if (hi === 13 && !suited && lo <= 8) score -= 4;

  return Math.max(5, Math.min(95, Math.round(score)));
}

/**
 * Returns the top percentage threshold (0..1) of starting hands an opponent is
 * plausibly holding given ONLY their public profile, public preflop action,
 * and preflop bet level (2-bet open, 3-bet, 4-bet, 5-bet+).
 */
export function estimateOpponentRangePercent(opponent, preflopActionType = 'call', betLevel = null) {
  const vpip = opponent?.profile?.vpip ?? 0.42;
  const pfr = opponent?.profile?.pfr ?? 0.10;
  const callRaise = opponent?.profile?.callRaise ?? 0.60;
  const level = betLevel ?? opponent?.preflopBetLevel ?? null;

  if (level >= 5 && (preflopActionType === 'reraise' || preflopActionType === 'allin_raise')) {
    // 5-bet+ range: ultra-narrow top premiums (passive 2-4% PFR players are heavily weighted to AA/KK/AKs -> ~1.6-2.4%)
    return Math.max(0.015, Math.min(0.045, pfr * 0.30 + 0.008));
  }
  if (level === 4 && (preflopActionType === 'reraise' || preflopActionType === 'allin_raise')) {
    // 4-bet range: narrow premium range (approx. QQ+, AK — ~2.5-7%)
    return Math.max(0.025, Math.min(0.075, pfr * 0.45 + 0.015));
  }
  if (preflopActionType === 'reraise' || preflopActionType === 'allin_raise') {
    // 3-bet range: strong linear/premium range (~4.5-16%)
    return Math.max(0.045, Math.min(0.16, pfr * 0.75 + 0.025));
  }
  if (preflopActionType === 'raise') {
    return Math.max(0.08, Math.min(0.32, pfr * 1.25));
  }
  if (preflopActionType === 'limp') {
    // Limpers have a capped range: wide, typically excluding top ~4% premiums
    return Math.max(0.25, Math.min(0.78, vpip * 1.05));
  }
  // Calling a preflop raise / 3-bet narrows even a loose opponent's range relative to limping
  if (preflopActionType === 'call' && level >= 3) {
    return Math.max(0.08, Math.min(0.35, vpip * (0.28 + 0.25 * callRaise)));
  }
  if (preflopActionType === 'call' && level === 2) {
    return Math.max(0.14, Math.min(0.62, vpip * (0.55 + 0.35 * callRaise)));
  }
  return Math.max(0.18, Math.min(0.70, vpip));
}

/**
 * Deterministic numeric seed derived solely from public decision info so
 * synchronous coaching equity checks and worker equity results stay consistent.
 */
export function buildDeterministicEquitySeed({ heroCards = [], board = [], pot = 0, toCall = 0, heroPosition = '' } = {}) {
  const key = `${heroCards.map((c) => c.code).join('')}|${board.map((c) => c.code).join('')}|${pot}|${toCall}|${heroPosition}`;
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 1;
}

/**
 * Fast lightweight postflop hand/draw bucket classifier for a candidate 2-card
 * opponent combo on a given visible street board (3, 4, or 5 cards).
 */
function classifyCandidateComboFast(c1, c2, streetBoard) {
  const n = streetBoard.length;
  const isRiver = n >= 5;
  const hiR = c1.rank >= c2.rank ? c1.rank : c2.rank;
  const loR = c1.rank >= c2.rank ? c2.rank : c1.rank;
  const isPP = hiR === loR;

  // Board statistics
  const suitCounts = [0, 0, 0, 0];
  const suitIdx = { s: 0, h: 1, d: 2, c: 3 };
  const boardRankCounts = new Map();
  let topBoardRank = 0;
  let secondBoardRank = 0;
  for (let i = 0; i < n; i++) {
    const bc = streetBoard[i];
    suitCounts[suitIdx[bc.suit]]++;
    boardRankCounts.set(bc.rank, (boardRankCounts.get(bc.rank) || 0) + 1);
    if (bc.rank > topBoardRank) {
      secondBoardRank = topBoardRank;
      topBoardRank = bc.rank;
    } else if (bc.rank > secondBoardRank && bc.rank !== topBoardRank) {
      secondBoardRank = bc.rank;
    }
  }

  // Exact hand category via fast evaluator (base-15 packing: category * 15^5)
  const SCORE_CAT_BASE = 759375; // 15 ** 5
  const score = evaluateScoreFast([c1, c2, ...streetBoard]);
  const cat = Math.floor(score / SCORE_CAT_BASE); // 0=HC, 1=Pair, 2=2P, 3=Trips, 4=Str, 5=Flush, 6=FH, 7=Quads, 8=SF

  // Check if a made flush/straight/trips/pair actually uses at least one hole card
  if (cat >= 6) return 'flush_or_better';
  if (cat === 5) {
    // Ensure opponent holds at least one card of the flush suit (not purely a 5-card board flush)
    const maxBS = Math.max(suitCounts[0], suitCounts[1], suitCounts[2], suitCounts[3]);
    if (maxBS === 5) {
      const fSuit = suitCounts.indexOf(5);
      const uses = suitIdx[c1.suit] === fSuit || suitIdx[c2.suit] === fSuit;
      return uses ? 'flush_or_better' : 'air';
    }
    return 'flush_or_better';
  }
  if (cat === 4) {
    // Check if board alone already has a 5-card straight
    if (n === 5 && Math.floor(evaluateScoreFast(streetBoard) / SCORE_CAT_BASE) === 4 && score === evaluateScoreFast(streetBoard)) {
      return 'air';
    }
    return 'straight';
  }
  if (cat === 3) {
    // Board trips vs personal set/trips
    const hasBoardTrips = [...boardRankCounts.values()].some((v) => v >= 3);
    if (hasBoardTrips && !boardRankCounts.has(c1.rank) && !boardRankCounts.has(c2.rank)) {
      return 'air';
    }
    return 'set_or_trips';
  }
  if (cat === 2) {
    const c1Hits = boardRankCounts.has(c1.rank);
    const c2Hits = boardRankCounts.has(c2.rank);
    if (!isPP && c1Hits && c2Hits) return 'genuine_two_pair';
    const boardPairCount = [...boardRankCounts.values()].filter((v) => v >= 2).length;
    if (boardPairCount >= 2 && !c1Hits && !c2Hits && !isPP) return 'air';
    // Distinguish overpair / true top-pair + board pair vs second/low-pair + board pair (compare against ALL board ranks!)
    const heroPairedRank = isPP ? hiR : (c1Hits ? c1.rank : c2.rank);
    return heroPairedRank >= topBoardRank ? 'shared_two_pair' : 'low_shared_two_pair';
  }
  if (cat === 1) {
    const c1Hits = boardRankCounts.has(c1.rank);
    const c2Hits = boardRankCounts.has(c2.rank);
    if (!isPP && !c1Hits && !c2Hits) {
      // Board pair only — fall through to draw/air check!
    } else if (isPP) {
      if (hiR > topBoardRank) return 'overpair';
      if (hiR > secondBoardRank) return 'middle_or_second_pair';
      return 'weak_pair';
    } else {
      const pairedRank = c1Hits ? c1.rank : c2.rank;
      const kicker = c1Hits ? c2.rank : c1.rank;
      if (pairedRank === topBoardRank) {
        return kicker >= 11 ? 'top_pair_strong' : 'top_pair_weak';
      }
      if (pairedRank === secondBoardRank) return 'middle_or_second_pair';
      return 'weak_pair';
    }
  }

  // On river, no draws remain
  if (isRiver) return 'air';

  // Fast draw detection (flop or turn)
  const s1 = suitIdx[c1.suit];
  const s2 = suitIdx[c2.suit];
  if (s1 === s2 && suitCounts[s1] === 2) return 'strong_draw'; // 2-card flush draw!
  if ((suitCounts[s1] === 3) || (suitCounts[s2] === 3)) return 'one_card_flush_draw';

  // Check straight draw (OESD vs gutshot)
  const rankMask = new Set([c1.rank, c2.rank]);
  for (let i = 0; i < n; i++) rankMask.add(streetBoard[i].rank);
  if (rankMask.has(14)) rankMask.add(1);
  let fourCardWindows = 0;
  let hasOesd = false;
  for (let start = 1; start <= 10; start++) {
    let hit = 0;
    for (let r = start; r < start + 5; r++) {
      if (rankMask.has(r)) hit++;
    }
    if (hit === 4) {
      fourCardWindows++;
      // Interior 4 consecutive (e.g. 6-7-8-9) triggers two adjacent 5-card windows -> OESD!
    }
  }
  if (fourCardWindows >= 2) hasOesd = true;
  if (hasOesd) return 'strong_draw';
  if (fourCardWindows === 1) return 'weak_draw';
  return 'air';
}

/**
 * Returns probabilistic likelihood P(action | bucket, context) for an opponent's
 * observed postflop action. Keeps small non-zero tails so unusual lines remain possible.
 */
function postflopActionLikelihood(bucket, {
  actionType,
  betPct = 0.5,
  isAllIn = false,
  street = 'flop',
  multiwayCount = 2,
  facingRaise = false,
  heroRaisedPriorStreet = false,
  boardFlushPossible = false,
  boardFourToFlush = false,
  boardFourToStraight = false,
  boardHasTrips = false,
  profile = null
}) {
  const bluffFreq = profile?.bluffFreq ?? 0.08;
  const weakPairCall = profile?.weakPairCall ?? 0.72;
  const drawChase = profile?.drawChase ?? 0.80;
  const agg = profile?.postflopAggression ?? 0.25;
  const isRiver = street === 'river';
  const isTinyCommittedAllIn = isAllIn && betPct < 0.25;
  const isHeavy = betPct >= 0.50 || (isAllIn && betPct >= 0.35);

  // High VPIP NEVER inflates bluff frequency for passive calling stations!
  const multiwayBluffDamp = multiwayCount >= 3 ? 0.28 : multiwayCount === 2 ? 0.50 : 1.0;
  const sizeBluffDamp = betPct >= 0.60 ? 0.60 : betPct >= 0.40 ? 0.80 : 1.0;
  const bluffW = Math.max(0.01, Math.min(0.28, bluffFreq * multiwayBluffDamp * sizeBluffDamp));

  if (actionType === 'raise' || actionType === 'reraise' || actionType === 'allin_raise') {
    const raiseTable = {
      flush_or_better: 1.0,
      straight: 0.96,
      set_or_trips: 0.96,
      genuine_two_pair: 0.92,
      shared_two_pair: 0.42,
      overpair: 0.36,
      top_pair_strong: 0.24,
      top_pair_weak: 0.06,
      middle_or_second_pair: 0.025,
      weak_pair: 0.015,
      strong_draw: isRiver ? bluffW * 0.5 : Math.min(0.35, 0.12 + agg * 0.45),
      one_card_flush_draw: isRiver ? bluffW * 0.4 : 0.05,
      weak_draw: isRiver ? bluffW * 0.4 : 0.03,
      air: bluffW * 0.45
    };
    return raiseTable[bucket] ?? bluffW * 0.5;
  }

  if (actionType === 'bet' || actionType === 'allin_bet') {
    // A tiny pot-committed all-in (<25% pot) puts in nearly all continuing pairs, not only monsters!
    if (isTinyCommittedAllIn) {
      const committedTable = {
        flush_or_better: 1.0,
        straight: 0.98,
        set_or_trips: 0.98,
        genuine_two_pair: 0.96,
        shared_two_pair: 0.90,
        low_shared_two_pair: 0.72,
        overpair: 0.92,
        top_pair_strong: 0.90,
        top_pair_weak: 0.78,
        middle_or_second_pair: 0.60,
        weak_pair: 0.38,
        strong_draw: isRiver ? Math.max(0.20, bluffW * 3) : 0.75,
        one_card_flush_draw: isRiver ? Math.max(0.15, bluffW * 2) : 0.55,
        weak_draw: isRiver ? Math.max(0.10, bluffW * 2) : 0.35,
        air: Math.max(0.08, bluffW * 2)
      };
      return committedTable[bucket] ?? 0.15;
    }

    // Extreme board textures (4-flush, 4-straight, tripled board) heavily polarize passive betting ranges!
    if (boardFourToFlush && isHeavy) {
      const fourFlushBet = {
        flush_or_better: 1.0,
        straight: 0.12,
        set_or_trips: 0.14,
        genuine_two_pair: 0.10,
        shared_two_pair: 0.06,
        low_shared_two_pair: 0.02,
        overpair: 0.08,
        top_pair_strong: 0.07,
        top_pair_weak: 0.03,
        middle_or_second_pair: 0.015,
        weak_pair: 0.01,
        strong_draw: isRiver ? bluffW : 0.15,
        one_card_flush_draw: isRiver ? bluffW : 0.12,
        weak_draw: bluffW,
        air: bluffW
      };
      return fourFlushBet[bucket] ?? bluffW;
    }

    if (boardFourToStraight && isHeavy) {
      const fourStraightBet = {
        flush_or_better: 1.0,
        straight: 1.0,
        set_or_trips: isRiver ? 0.22 : 0.45,
        genuine_two_pair: isRiver ? 0.12 : 0.30,
        shared_two_pair: isRiver ? 0.06 : 0.15,
        low_shared_two_pair: 0.02,
        overpair: isRiver ? 0.08 : 0.22,
        top_pair_strong: isRiver ? 0.08 : 0.20,
        top_pair_weak: 0.03,
        middle_or_second_pair: 0.015,
        weak_pair: 0.01,
        strong_draw: isRiver ? bluffW : 0.22,
        one_card_flush_draw: isRiver ? bluffW : 0.10,
        weak_draw: bluffW,
        air: bluffW
      };
      return fourStraightBet[bucket] ?? bluffW;
    }

    const scaryBoardForLead = boardFlushPossible || boardFourToFlush || boardFourToStraight || boardHasTrips;
    const highStrengthLead =
      (heroRaisedPriorStreet && isHeavy) ||
      (boardFlushPossible && isHeavy && multiwayCount >= 2) ||
      (boardHasTrips && isHeavy) ||
      (isRiver && isHeavy && (profile?.bluffFreq ?? 0.08) <= 0.12) ||
      (street === 'turn' && isHeavy && multiwayCount >= 3);

    if (highStrengthLead) {
      const dryRiverLead = isRiver && !scaryBoardForLead && !heroRaisedPriorStreet;
      const leadTable = {
        flush_or_better: 1.0,
        straight: 0.94,
        set_or_trips: 0.94,
        genuine_two_pair: 0.90,
        shared_two_pair: isRiver ? (dryRiverLead ? 0.56 : 0.36) : 0.55,
        low_shared_two_pair: isRiver ? (dryRiverLead ? 0.16 : 0.08) : 0.16,
        overpair: isRiver ? (dryRiverLead ? 0.58 : 0.40) : 0.55,
        top_pair_strong: isRiver ? (dryRiverLead ? 0.54 : 0.36) : 0.52,
        top_pair_weak: isRiver ? (dryRiverLead ? 0.30 : 0.14) : 0.26,
        middle_or_second_pair: isRiver ? (dryRiverLead ? 0.08 : 0.04) : 0.08,
        weak_pair: 0.02,
        strong_draw: isRiver ? bluffW : Math.min(0.35, 0.14 + agg * 0.4),
        one_card_flush_draw: isRiver ? bluffW : 0.10,
        weak_draw: isRiver ? bluffW : 0.04,
        air: bluffW
      };
      return leadTable[bucket] ?? bluffW;
    }

    const betTable = {
      flush_or_better: 0.96,
      straight: 0.94,
      set_or_trips: 0.94,
      genuine_two_pair: 0.92,
      shared_two_pair: 0.78,
      overpair: 0.78,
      top_pair_strong: 0.74,
      top_pair_weak: isHeavy ? 0.30 : 0.48,
      middle_or_second_pair: isHeavy ? 0.12 : 0.28,
      weak_pair: isHeavy ? 0.035 : 0.09,
      strong_draw: isRiver ? bluffW : Math.min(0.42, 0.18 + agg * 0.5),
      one_card_flush_draw: isRiver ? bluffW : 0.12,
      weak_draw: isRiver ? bluffW : 0.07,
      air: bluffW
    };
    return betTable[bucket] ?? bluffW;
  }

  if (actionType === 'call') {
    const streetDamp = street === 'river' ? 0.55 : street === 'turn' ? 0.72 : 1.0;
    const sizeDamp = betPct >= 0.60 ? 0.42 : betPct >= 0.45 ? 0.68 : 1.0;
    const multiDamp = multiwayCount >= 3 && isHeavy ? 0.55 : 1.0;
    const flushDamp = boardFlushPossible && isHeavy && multiwayCount >= 2 ? 0.55 : 1.0;
    const raiseDamp = facingRaise ? (betPct >= 0.45 ? 0.40 : 0.68) : 1.0;
    const weakCall = Math.max(0.02, weakPairCall * streetDamp * sizeDamp * multiDamp * flushDamp * raiseDamp);
    const drawCall = isRiver ? 0.01 : Math.max(0.10, drawChase * (betPct >= 0.75 ? 0.62 : 1.0) * (facingRaise ? 0.70 : 1.0));

    const callTable = {
      flush_or_better: 1.0,
      straight: 0.96,
      set_or_trips: 0.96,
      genuine_two_pair: 0.94,
      shared_two_pair: facingRaise ? 0.72 : 0.80 * flushDamp,
      low_shared_two_pair: weakCall * 0.75,
      overpair: facingRaise ? 0.78 : 0.86 * flushDamp,
      top_pair_strong: facingRaise ? (betPct >= 0.45 ? 0.68 : 0.84) : 0.86 * flushDamp,
      top_pair_weak: facingRaise ? (betPct >= 0.45 ? 0.42 : 0.68) : Math.max(0.24, weakCall * 1.15),
      middle_or_second_pair: weakCall * 0.80,
      weak_pair: weakCall * 0.45,
      strong_draw: drawCall,
      one_card_flush_draw: drawCall * 0.62,
      weak_draw: drawCall * (betPct >= 0.50 ? 0.18 : 0.42),
      air: isHeavy ? 0.008 : 0.025
    };
    return callTable[bucket] ?? 0.02;
  }

  // Check: passive opponents frequently check flushes/trips OOP on river after big turn action
  if (actionType === 'check') {
    if (bucket === 'flush_or_better' || bucket === 'set_or_trips' || bucket === 'straight') return isRiver ? 0.82 : 0.65;
    if (bucket === 'genuine_two_pair') return isRiver ? 0.85 : 0.72;
    return 0.95;
  }

  return 1.0;
}

/**
 * Computes an opponent's calling probability against a hypothetical Hero value bet
 * of size `betFraction` (e.g., 0.65 = 65% pot) on the current board (Section 7).
 */
function hypotheticalCallProbability(bucket, {
  betFraction = 0.60,
  street = 'river',
  profile = null,
  boardDanger = false
}) {
  const weakPairCall = profile?.weakPairCall ?? 0.72;
  const drawChase = profile?.drawChase ?? 0.80;
  const sensitivity = profile?.betSizeSensitivity ?? 0.45;
  const isRiver = street === 'river';

  // Even calling stations fold more often against big bets on scary boards
  const sizePenalty = Math.max(0.18, 1 - Math.max(0, betFraction - 0.30) * (0.55 + sensitivity * 0.55));
  const dangerPenalty = boardDanger ? 0.48 : 1.0;

  const table = {
    flush_or_better: 0.98,
    straight: 0.96,
    set_or_trips: 0.96,
    genuine_two_pair: 0.90,
    shared_two_pair: boardDanger ? 0.38 * sizePenalty : 0.76 * sizePenalty,
    low_shared_two_pair: boardDanger ? 0.12 * sizePenalty : 0.36 * sizePenalty,
    overpair: 0.74 * sizePenalty * dangerPenalty,
    top_pair_strong: 0.76 * sizePenalty * dangerPenalty,
    top_pair_weak: Math.min(0.80, (0.50 + weakPairCall * 0.30) * sizePenalty * dangerPenalty),
    middle_or_second_pair: Math.min(0.68, weakPairCall * 0.68 * sizePenalty * dangerPenalty),
    weak_pair: Math.min(0.45, weakPairCall * 0.38 * sizePenalty * dangerPenalty),
    strong_draw: isRiver ? 0.01 : Math.min(0.90, drawChase * sizePenalty),
    one_card_flush_draw: isRiver ? 0.01 : Math.min(0.65, drawChase * 0.55 * sizePenalty),
    weak_draw: isRiver ? 0.01 : Math.min(0.35, drawChase * 0.25 * sizePenalty),
    air: 0.01
  };
  return Math.max(0.005, Math.min(0.99, table[bucket] ?? 0.02));
}

/**
 * Builds an action-conditioned weighted range pool for one opponent using ONLY
 * public information (preflop action, bet level, and every postflop action observed).
 */
function buildWeightedRangePool(remainingDeck, opponent, {
  board = [],
  allActionsSoFar = [],
  heroSeat = 0,
  activeOpponentCount = 1
} = {}) {
  const actionType = opponent?.preflopAction || opponent?.lastAction?.type || 'call';
  const betLevel = opponent?.preflopBetLevel || null;
  const pct = estimateOpponentRangePercent(opponent, actionType, betLevel);
  const capped = actionType === 'limp';

  const scored = [];
  for (let i = 0; i < remainingDeck.length; i++) {
    for (let j = i + 1; j < remainingDeck.length; j++) {
      const c1 = remainingDeck[i];
      const c2 = remainingDeck[j];
      scored.push({ c1, c2, s: scoreStartingHand(c1, c2) });
    }
  }
  scored.sort((a, b) => b.s - a.s);

  const capCut = capped ? Math.floor(scored.length * 0.04) : 0;
  const endIdx = Math.max(capCut + 18, Math.min(scored.length, Math.floor(scored.length * pct)));

  // Collect observed postflop actions for this opponent grouped by street
  const oppSeat = opponent?.seat;
  const postflopStreets = ['flop', 'turn', 'river'];
  const oppPostflopActs = [];
  if (board.length >= 3 && oppSeat !== undefined && Array.isArray(allActionsSoFar) && allActionsSoFar.length > 0) {
    let heroRaisedStreet = null;
    for (const st of postflopStreets) {
      const stLen = st === 'flop' ? 3 : st === 'turn' ? 4 : 5;
      if (board.length < stLen) break;
      const stActs = allActionsSoFar.filter((a) => a.street === st);
      let sawAggThisStreet = 0;
      let boardFlushPossible = false;
      const sb = board.slice(0, stLen);
      const sCounts = { s: 0, h: 0, d: 0, c: 0 };
      const rCounts = new Map();
      const uniqR = new Set();
      for (const c of sb) {
        sCounts[c.suit]++;
        rCounts.set(c.rank, (rCounts.get(c.rank) || 0) + 1);
        uniqR.add(c.rank);
      }
      if (uniqR.has(14)) uniqR.add(1);
      const maxS = Math.max(sCounts.s, sCounts.h, sCounts.d, sCounts.c);
      boardFlushPossible = maxS >= 3;
      const boardFourToFlush = maxS >= 4;
      const boardHasTrips = [...rCounts.values()].some((v) => v >= 3);
      let boardFourToStraight = false;
      for (let start = 1; start <= 10; start++) {
        let hit = 0;
        for (let r = start; r < start + 5; r++) if (uniqR.has(r)) hit++;
        if (hit >= 4) { boardFourToStraight = true; break; }
      }

      for (const a of stActs) {
        const isAgg = ['bet', 'raise', 'reraise', 'allin_bet', 'allin_raise'].includes(a.type);
        if (a.seat === oppSeat && ['bet', 'raise', 'reraise', 'allin_bet', 'allin_raise', 'call', 'check'].includes(a.type)) {
          const priorPot = Math.max(1, a.potBefore || 100);
          const wagerAmt = a.amount || a.toAmount || 0;
          oppPostflopActs.push({
            street: st,
            boardLen: stLen,
            actionType: a.type,
            betPct: wagerAmt > 0 ? wagerAmt / priorPot : 0,
            isAllIn: Boolean(a.isAllIn || a.type === 'allin_bet' || a.type === 'allin_raise'),
            facingRaise: sawAggThisStreet >= 2,
            heroRaisedPriorStreet: heroRaisedStreet !== null && heroRaisedStreet !== st,
            boardFlushPossible,
            boardFourToFlush,
            boardFourToStraight,
            boardHasTrips
          });
        }
        if (isAgg) {
          sawAggThisStreet++;
          if (a.seat === heroSeat && (a.type === 'raise' || a.type === 'reraise' || a.type === 'allin_raise')) {
            heroRaisedStreet = st;
          }
        }
      }
    }
  }

  // Assign probabilistic weights to every candidate combo
  const entries = [];
  let totalWeight = 0;
  for (let idx = 0; idx < endIdx; idx++) {
    const item = scored[idx];
    // Preflop weight: capped limpers keep a small 0.15 tail on top premiums (never rigid 0)
    let w = idx < capCut ? 0.15 : 1.0;

    for (let aIdx = 0; aIdx < oppPostflopActs.length; aIdx++) {
      const act = oppPostflopActs[aIdx];
      const sb = board.slice(0, act.boardLen);
      const bucket = classifyCandidateComboFast(item.c1, item.c2, sb);
      w *= postflopActionLikelihood(bucket, {
        ...act,
        multiwayCount: activeOpponentCount,
        profile: opponent?.profile
      });
    }

    if (w > 1e-6) {
      totalWeight += w;
      entries.push({ c1: item.c1, c2: item.c2, weight: w, cumWeight: totalWeight });
    }
  }

  // Defensive fallback if weights ever collapse
  if (entries.length === 0) {
    const fallback = scored.slice(0, Math.min(24, scored.length));
    let sum = 0;
    for (const item of fallback) {
      sum += 1;
      entries.push({ c1: item.c1, c2: item.c2, weight: 1, cumWeight: sum });
    }
    totalWeight = sum;
  }

  const levelTag = betLevel >= 3 && (actionType === 'reraise' || actionType === 'allin_raise') ? `${betLevel}-bet` : actionType;
  const postTag = oppPostflopActs.length
    ? ` → ${oppPostflopActs.map((a) => `${a.street} ${a.actionType}`).join(', ')}`
    : '';
  const summary = `${opponent?.name || 'Opponent'} (${levelTag}: ~${Math.round(pct * 100)}%${capped ? ' capped' : ''}${postTag})`;

  return { entries, totalWeight, summary, postflopConditioned: oppPostflopActs.length > 0 };
}

function sampleWeightedCombo(pool, rng) {
  const target = (rng ? rng() : Math.random()) * pool.totalWeight;
  let lo = 0;
  let hi = pool.entries.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (pool.entries[mid].cumWeight < target) lo = mid + 1;
    else hi = mid;
  }
  return pool.entries[lo];
}

function buildCacheKey({ heroCards, board, opponents, allActionsSoFar, eligiblePots, iterations, seed, extra = '' }) {
  const hc = heroCards.map((c) => c.code).join('');
  const bd = board.map((c) => c.code).join('');
  const op = opponents
    .map((o) => `${o.seat ?? ''}:${o.preflopAction ?? ''}:${o.preflopBetLevel ?? ''}:${o.profile?.vpip ?? ''}:${o.profile?.bluffFreq ?? ''}`)
    .join(',');
  const ac = (allActionsSoFar || [])
    .filter((a) => a.street !== 'preflop')
    .map((a) => `${a.street[0]}${a.seat}${a.type[0]}${a.amount || 0}`)
    .join('.');
  const ep = (eligiblePots || []).map((p) => `${p.amount}:${p.eligibleSeats?.join('-')}`).join(';');
  return `${hc}|${bd}|${op}|${ac}|${ep}|${iterations}|${seed ?? ''}|${extra}`;
}

/**
 * Estimates Hero's equity against plausible ACTION-CONDITIONED opponent ranges
 * using ONLY public information available at the decision point.
 * Safe for decision coaching!
 */
export function estimateRangeEquity({
  heroCards,
  board = [],
  opponents = [],
  allActionsSoFar = [],
  heroSeat = 0,
  eligiblePots = null,
  iterations = 600,
  seed = null
}) {
  if (!heroCards || heroCards.length !== 2) {
    return { equity: 0, winRate: 0, tieRate: 0, iterations: 0, stdErrorPct: 0, mode: 'range' };
  }
  const oppCount = Math.max(1, Math.min(6, opponents.length || 1));
  const cacheKey = seed !== null
    ? buildCacheKey({ heroCards, board, opponents, allActionsSoFar, eligiblePots, iterations, seed })
    : null;
  if (cacheKey && EQUITY_CACHE.has(cacheKey)) {
    return EQUITY_CACHE.get(cacheKey);
  }

  const rng = seed !== null ? createSeededRng(seed) : null;
  const dead = new Set([...heroCards, ...board].map((c) => c.code));
  const remaining = FULL_DECK.filter((c) => !dead.has(c.code));

  // Build action-conditioned weighted range pools per opponent from public info ONLY
  const pools = [];
  const oppSeats = [];
  const rangeSummaries = [];
  let anyPostflopConditioned = false;
  for (let i = 0; i < oppCount; i++) {
    const opp = opponents[i] || {};
    const pool = buildWeightedRangePool(remaining, opp, {
      board,
      allActionsSoFar,
      heroSeat,
      activeOpponentCount: oppCount
    });
    if (pool.postflopConditioned) anyPostflopConditioned = true;
    pools.push(pool);
    oppSeats.push(opp.seat ?? (i + 1));
    rangeSummaries.push(pool.summary);
  }

  const useSidePots = Array.isArray(eligiblePots) && eligiblePots.length > 1;
  const totalEligiblePot = useSidePots
    ? eligiblePots.reduce((s, p) => s + (p.amount || 0), 0)
    : 0;

  let wins = 0;
  let ties = 0;
  let potWeightedShareSum = 0;
  let completedIters = 0;
  const needBoard = 5 - board.length;
  const hero7 = new Array(7);
  const opp7 = new Array(7);

  // Exact enumeration on river heads-up! Zero Monte Carlo sampling noise!
  let exactEnumeration = false;
  if (needBoard === 0 && oppCount === 1 && !useSidePots) {
    exactEnumeration = true;
    const heroScore = evaluateScoreFast([...heroCards, ...board]);
    const pool = pools[0];
    let wWin = 0;
    let wTie = 0;
    let wTot = 0;
    for (let i = 0; i < pool.entries.length; i++) {
      const e = pool.entries[i];
      const oppScore = evaluateScoreFast([e.c1, e.c2, ...board]);
      wTot += e.weight;
      if (heroScore > oppScore) wWin += e.weight;
      else if (heroScore === oppScore) wTie += e.weight;
    }
    const denom = Math.max(1e-9, wTot);
    const equity = (wWin + 0.5 * wTie) / denom;
    const result = {
      equity,
      equityPct: Number((equity * 100).toFixed(1)),
      winRate: wWin / denom,
      tieRate: wTie / denom,
      iterations: pool.entries.length,
      exact: true,
      stdErrorPct: 0,
      opponentCount: 1,
      actionConditioned: anyPostflopConditioned,
      rangeSummaries,
      sidePotWeighted: false,
      methodology: `Exact weighted evaluation across ${pool.entries.length} plausible opponent combos (excluding your cards & board, never using hidden cards) against action-conditioned range: ${rangeSummaries.join('; ')}. Range-model uncertainty still applies.`,
      mode: 'range',
      label: `Range equity vs 1 action-conditioned range (exact over ${pool.entries.length} combos)`
    };
    if (cacheKey) {
      if (EQUITY_CACHE.size >= MAX_EQUITY_CACHE) EQUITY_CACHE.clear();
      EQUITY_CACHE.set(cacheKey, result);
    }
    return result;
  }

  for (let iter = 0; iter < iterations; iter++) {
    const used = new Set();
    const oppHands = [];

    // Sample non-overlapping opponent hands from their action-conditioned weighted pools
    let samplingOk = true;
    for (let o = 0; o < oppCount; o++) {
      const pool = pools[o];
      let picked = null;
      for (let attempt = 0; attempt < 30; attempt++) {
        const cand = sampleWeightedCombo(pool, rng);
        if (!used.has(cand.c1.id) && !used.has(cand.c2.id)) {
          picked = cand;
          used.add(cand.c1.id);
          used.add(cand.c2.id);
          break;
        }
      }
      if (!picked) {
        samplingOk = false;
        break;
      }
      oppHands.push(picked);
    }
    if (!samplingOk) continue;

    // Sample remaining board cards
    const runout = board.slice();
    let drawn = 0;
    while (drawn < needBoard) {
      const card = remaining[randomInt(remaining.length, rng)];
      if (!used.has(card.id)) {
        used.add(card.id);
        runout.push(card);
        drawn++;
      }
    }

    hero7[0] = heroCards[0];
    hero7[1] = heroCards[1];
    for (let k = 0; k < 5; k++) hero7[2 + k] = runout[k];
    const heroScore = evaluateScoreFast(hero7);

    let bestOpp = -1;
    const scoreBySeat = useSidePots ? new Map([[heroSeat, heroScore]]) : null;
    for (let o = 0; o < oppHands.length; o++) {
      opp7[0] = oppHands[o].c1;
      opp7[1] = oppHands[o].c2;
      for (let k = 0; k < 5; k++) opp7[2 + k] = runout[k];
      const s = evaluateScoreFast(opp7);
      if (s > bestOpp) bestOpp = s;
      if (scoreBySeat) scoreBySeat.set(oppSeats[o], s);
    }

    completedIters++;
    if (heroScore > bestOpp) wins++;
    else if (heroScore === bestOpp) ties++;

    if (useSidePots && totalEligiblePot > 0) {
      let iterWon = 0;
      for (const ep of eligiblePots) {
        let bestInPot = heroScore;
        let tiedCount = 1;
        for (const sId of ep.eligibleSeats) {
          if (sId === heroSeat) continue;
          const oppScore = scoreBySeat.get(sId);
          if (oppScore === undefined) continue;
          if (oppScore > bestInPot) {
            bestInPot = oppScore;
            tiedCount = 0;
          } else if (oppScore === bestInPot && tiedCount > 0) {
            tiedCount++;
          }
        }
        if (bestInPot === heroScore && tiedCount > 0) {
          iterWon += ep.amount / tiedCount;
        }
      }
      potWeightedShareSum += iterWon / totalEligiblePot;
    }
  }

  const total = Math.max(1, completedIters);
  const rawEquity = (wins + ties * 0.5) / total;
  const equity = useSidePots && totalEligiblePot > 0 ? potWeightedShareSum / total : rawEquity;
  const stdErrorPct = Number((Math.sqrt(Math.max(0, equity * (1 - equity)) / total) * 100).toFixed(1));
  const methodology = `Approximate Monte Carlo estimate (${total} samples, ±${stdErrorPct}% sampling SE, excluding your hole cards & visible board, never using hidden opponent cards) vs ${oppCount} public ${anyPostflopConditioned ? 'action-conditioned ' : ''}opponent range${oppCount > 1 ? 's' : ''}: ${rangeSummaries.join('; ')}.${useSidePots ? ' Weighted across main and side pots Hero is eligible to win.' : ''} Range-model assumptions carry more uncertainty than simulation noise.`;

  const result = {
    equity,
    equityPct: Number((equity * 100).toFixed(1)),
    winRate: wins / total,
    tieRate: ties / total,
    iterations: total,
    exact: exactEnumeration,
    stdErrorPct,
    opponentCount: oppCount,
    actionConditioned: anyPostflopConditioned,
    rangeSummaries,
    sidePotWeighted: useSidePots,
    methodology,
    mode: 'range',
    label: `Approx. equity vs ${oppCount} public opponent range${oppCount > 1 ? 's' : ''} (${total} samples, ±${stdErrorPct}%)`
  };

  if (cacheKey) {
    if (EQUITY_CACHE.size >= MAX_EQUITY_CACHE) EQUITY_CACHE.clear();
    EQUITY_CACHE.set(cacheKey, result);
  }
  return result;
}

/**
 * Evaluates a proposed Hero value bet by separating (Section 6 & 7):
 * 1. Equity vs opponents' full action-conditioned ranges.
 * 2. Equity strictly against the subset of opponent hands that would CALL the proposed bet size.
 * 3. Estimated probability that all opponents fold to the proposed bet.
 *
 * Strictly uses public information only (never hidden opponent cards).
 */
export function estimateValueBetMetrics({
  heroCards,
  board = [],
  opponents = [],
  allActionsSoFar = [],
  heroSeat = 0,
  betFraction = 0.60,
  boardDanger = false,
  iterations = 450,
  seed = null
}) {
  if (!heroCards || heroCards.length !== 2 || board.length < 3 || opponents.length === 0) {
    return null;
  }
  // Only non-all-in opponents can actually call or fold to a proposed value bet!
  const callableOpps = opponents.filter((o) => !o.allIn);
  const targetOpps = callableOpps.length ? callableOpps : opponents;
  const street = board.length >= 5 ? 'river' : board.length === 4 ? 'turn' : 'flop';
  const oppCount = Math.min(5, targetOpps.length);
  const cacheKey = seed !== null
    ? buildCacheKey({ heroCards, board, opponents: targetOpps, allActionsSoFar, iterations, seed, extra: `vb:${betFraction.toFixed(2)}:${boardDanger ? 1 : 0}` })
    : null;
  if (cacheKey && EQUITY_CACHE.has(cacheKey)) {
    return EQUITY_CACHE.get(cacheKey);
  }

  const rng = seed !== null ? createSeededRng(seed) : null;
  const dead = new Set([...heroCards, ...board].map((c) => c.code));
  const remaining = FULL_DECK.filter((c) => !dead.has(c.code));

  const fullPools = [];
  const callPools = [];
  const oppFoldProbs = [];

  for (let i = 0; i < oppCount; i++) {
    const opp = targetOpps[i] || {};
    const basePool = buildWeightedRangePool(remaining, opp, {
      board,
      allActionsSoFar,
      heroSeat,
      activeOpponentCount: oppCount
    });
    fullPools.push(basePool);

    let callSum = 0;
    const callEntries = [];
    for (const e of basePool.entries) {
      const bucket = classifyCandidateComboFast(e.c1, e.c2, board);
      const pCall = hypotheticalCallProbability(bucket, {
        betFraction,
        street,
        profile: opp.profile,
        boardDanger
      });
      const cw = e.weight * pCall;
      if (cw > 1e-6) {
        callSum += cw;
        callEntries.push({ c1: e.c1, c2: e.c2, weight: cw, cumWeight: callSum, bucket });
      }
    }
    const callRate = Math.max(0.02, Math.min(0.98, callSum / Math.max(1e-9, basePool.totalWeight)));
    oppFoldProbs.push(1 - callRate);
    callPools.push({
      entries: callEntries.length ? callEntries : basePool.entries,
      totalWeight: callEntries.length ? callSum : basePool.totalWeight
    });
  }

  // Joint probability that ALL opponents fold
  const allFoldProb = oppFoldProbs.reduce((prod, fp) => prod * fp, 1);

  // Sample equity strictly when AT LEAST ONE opponent calls (weighted by each opponent's calling range!)
  let callWins = 0;
  let callTies = 0;
  let callIters = 0;
  const needBoard = 5 - board.length;
  const hero7 = new Array(7);
  const opp7 = new Array(7);

  for (let iter = 0; iter < iterations; iter++) {
    const used = new Set();
    // Pick which opponents call on this iteration (at least one caller conditioned on being called)
    const callers = [];
    for (let o = 0; o < oppCount; o++) {
      const callProb = 1 - oppFoldProbs[o];
      if ((rng ? rng() : Math.random()) < callProb) callers.push(o);
    }
    if (callers.length === 0) {
      // Condition on being called: pick the opponent most likely to call (weighted)
      let bestO = 0;
      let bestP = -1;
      for (let o = 0; o < oppCount; o++) {
        if (1 - oppFoldProbs[o] > bestP) {
          bestP = 1 - oppFoldProbs[o];
          bestO = o;
        }
      }
      callers.push(bestO);
    }

    const oppHands = [];
    let ok = true;
    for (const o of callers) {
      let picked = null;
      for (let attempt = 0; attempt < 25; attempt++) {
        const cand = sampleWeightedCombo(callPools[o], rng);
        if (!used.has(cand.c1.id) && !used.has(cand.c2.id)) {
          picked = cand;
          used.add(cand.c1.id);
          used.add(cand.c2.id);
          break;
        }
      }
      if (!picked) { ok = false; break; }
      oppHands.push(picked);
    }
    if (!ok) continue;

    const runout = board.slice();
    let drawn = 0;
    while (drawn < needBoard) {
      const card = remaining[randomInt(remaining.length, rng)];
      if (!used.has(card.id)) {
        used.add(card.id);
        runout.push(card);
        drawn++;
      }
    }

    hero7[0] = heroCards[0];
    hero7[1] = heroCards[1];
    for (let k = 0; k < 5; k++) hero7[2 + k] = runout[k];
    const heroScore = evaluateScoreFast(hero7);

    let bestOpp = -1;
    for (let o = 0; o < oppHands.length; o++) {
      opp7[0] = oppHands[o].c1;
      opp7[1] = oppHands[o].c2;
      for (let k = 0; k < 5; k++) opp7[2 + k] = runout[k];
      const s = evaluateScoreFast(opp7);
      if (s > bestOpp) bestOpp = s;
    }

    callIters++;
    if (heroScore > bestOpp) callWins++;
    else if (heroScore === bestOpp) callTies++;
  }

  const denom = Math.max(1, callIters);
  const equityWhenCalled = (callWins + 0.5 * callTies) / denom;
  const result = {
    equityWhenCalled,
    equityWhenCalledPct: Number((equityWhenCalled * 100).toFixed(1)),
    foldProb: allFoldProb,
    foldProbPct: Number((allFoldProb * 100).toFixed(1)),
    betFraction,
    iterations: denom
  };

  if (cacheKey) {
    if (EQUITY_CACHE.size >= MAX_EQUITY_CACHE) EQUITY_CACHE.clear();
    EQUITY_CACHE.set(cacheKey, result);
  }
  return result;
}

/**
 * Computes equity against opponents' ACTUAL revealed cards (for post-hand curiosity ONLY).
 * NEVER pass this into coaching evaluations (Sections 8 & 10).
 */
export function estimateActualCardsEquity({
  heroCards,
  opponentHands,
  board = [],
  iterations = 500,
  seed = null
}) {
  if (!heroCards || heroCards.length !== 2 || !opponentHands || opponentHands.length === 0) {
    return null;
  }
  const rng = seed !== null ? createSeededRng(seed) : null;
  const dead = new Set([...heroCards, ...board, ...opponentHands.flat()].map((c) => c.code));
  const remaining = FULL_DECK.filter((c) => !dead.has(c.code));
  const needBoard = 5 - board.length;

  // If board already has 5 cards, exact deterministic result
  if (needBoard === 0) {
    const heroScore = evaluateScoreFast([...heroCards, ...board]);
    let bestOpp = -1;
    for (const h of opponentHands) {
      const s = evaluateScoreFast([...h, ...board]);
      if (s > bestOpp) bestOpp = s;
    }
    const eq = heroScore > bestOpp ? 1 : heroScore === bestOpp ? 0.5 : 0;
    return {
      equity: eq,
      equityPct: Number((eq * 100).toFixed(1)),
      iterations: 1,
      mode: 'actual_revealed',
      label: 'Exact showdown result vs revealed hands (not used to grade decisions)'
    };
  }

  let wins = 0;
  let ties = 0;
  const hero7 = new Array(7);
  const opp7 = new Array(7);

  for (let iter = 0; iter < iterations; iter++) {
    const used = new Set();
    const runout = board.slice();
    while (runout.length < 5) {
      const c = remaining[randomInt(remaining.length, rng)];
      if (!used.has(c.id)) {
        used.add(c.id);
        runout.push(c);
      }
    }

    hero7[0] = heroCards[0];
    hero7[1] = heroCards[1];
    for (let k = 0; k < 5; k++) hero7[2 + k] = runout[k];
    const heroScore = evaluateScoreFast(hero7);

    let bestOpp = -1;
    for (let o = 0; o < opponentHands.length; o++) {
      opp7[0] = opponentHands[o][0];
      opp7[1] = opponentHands[o][1];
      for (let k = 0; k < 5; k++) opp7[2 + k] = runout[k];
      const s = evaluateScoreFast(opp7);
      if (s > bestOpp) bestOpp = s;
    }

    if (heroScore > bestOpp) wins++;
    else if (heroScore === bestOpp) ties++;
  }

  const eq = (wins + ties * 0.5) / iterations;
  return {
    equity: eq,
    equityPct: Number((eq * 100).toFixed(1)),
    iterations,
    mode: 'actual_revealed',
    label: 'Equity vs revealed opponent cards (informational only; not used for coaching)'
  };
}

/**
 * Computes TV-broadcast style per-player winning odds given ALL active players'
 * actual hole cards at a historical decision point (POST-HAND REVIEW ONLY!).
 *
 * - River (5 board cards): exact deterministic evaluation.
 * - Turn (4 board cards): exact exhaustive enumeration over all remaining river cards.
 * - Flop (3 board cards): exact exhaustive enumeration over all remaining turn+river pairs.
 * - Preflop (0 board cards): Monte Carlo simulation (default 1,200 random runouts).
 *
 * NEVER use this output to grade decisions (Section 10: non-results-oriented coaching).
 */
export function calculateBroadcastOdds({
  players = [],
  board = [],
  iterations = 1200,
  seed = null
}) {
  const valid = players.filter((p) => p && Array.isArray(p.holeCards) && p.holeCards.length === 2);
  if (valid.length < 2) return null;

  const n = valid.length;
  const dead = new Set([...board, ...valid.flatMap((p) => p.holeCards)].map((c) => c.code));
  const remaining = FULL_DECK.filter((c) => !dead.has(c.code));
  const needBoard = Math.max(0, 5 - board.length);

  const wins = new Float64Array(n);
  const ties = new Float64Array(n);
  const equityShares = new Float64Array(n);
  const hand7 = new Array(7);
  const scores = new Float64Array(n);
  let totalRunouts = 0;

  const scoreRunout = (b0, b1, b2, b3, b4) => {
    hand7[2] = b0;
    hand7[3] = b1;
    hand7[4] = b2;
    hand7[5] = b3;
    hand7[6] = b4;

    let best = -1;
    let bestCount = 0;
    for (let i = 0; i < n; i++) {
      hand7[0] = valid[i].holeCards[0];
      hand7[1] = valid[i].holeCards[1];
      const s = evaluateScoreFast(hand7);
      scores[i] = s;
      if (s > best) {
        best = s;
        bestCount = 1;
      } else if (s === best) {
        bestCount++;
      }
    }
    const share = 1 / bestCount;
    for (let i = 0; i < n; i++) {
      if (scores[i] === best) {
        equityShares[i] += share;
        if (bestCount === 1) wins[i] += 1;
        else ties[i] += 1;
      }
    }
    totalRunouts++;
  };

  let exact = false;
  if (needBoard === 0) {
    exact = true;
    scoreRunout(board[0], board[1], board[2], board[3], board[4]);
  } else if (needBoard === 1) {
    exact = true;
    for (let i = 0; i < remaining.length; i++) {
      scoreRunout(board[0], board[1], board[2], board[3], remaining[i]);
    }
  } else if (needBoard === 2) {
    exact = true;
    for (let i = 0; i < remaining.length; i++) {
      for (let j = i + 1; j < remaining.length; j++) {
        scoreRunout(board[0], board[1], board[2], remaining[i], remaining[j]);
      }
    }
  } else {
    // Preflop (or <3 board cards): fast Fisher-Yates partial sample per iteration
    const rng = seed !== null ? createSeededRng(seed) : null;
    const pool = remaining.slice();
    const m = pool.length;
    for (let iter = 0; iter < iterations; iter++) {
      for (let k = 0; k < needBoard; k++) {
        const swapIdx = k + randomInt(m - k, rng);
        const tmp = pool[k];
        pool[k] = pool[swapIdx];
        pool[swapIdx] = tmp;
      }
      const b = board.length === 0
        ? [pool[0], pool[1], pool[2], pool[3], pool[4]]
        : [...board, ...pool.slice(0, needBoard)];
      scoreRunout(b[0], b[1], b[2], b[3], b[4]);
    }
  }

  const denom = Math.max(1, totalRunouts);
  const results = valid.map((p, i) => ({
    seat: p.seat,
    name: p.name,
    position: p.position || '',
    isHuman: Boolean(p.isHuman),
    foldedLater: Boolean(p.foldedLater),
    holeCards: p.holeCards,
    winPct: Number(((wins[i] / denom) * 100).toFixed(1)),
    tiePct: Number(((ties[i] / denom) * 100).toFixed(1)),
    equityPct: Number(((equityShares[i] / denom) * 100).toFixed(1))
  }));

  // Keep Hero on top, then sort opponents by highest equity descending
  results.sort((a, b) => {
    if (a.isHuman !== b.isHuman) return a.isHuman ? -1 : 1;
    return b.equityPct - a.equityPct;
  });

  return {
    exact,
    samples: totalRunouts,
    mode: 'broadcast_revealed',
    players: results
  };
}
