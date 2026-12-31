/**
 * Heuristic Texas Hold'em Coaching Engine tailored for casual, loose-passive
 * 6-handed home games.
 *
 * IMPORTANT DESIGN GUARANTEES:
 * - Strictly non-results-oriented: evaluates ONLY the decision snapshot captured
 *   at the moment Hero acted. Never inspects opponent hole cards or future streets.
 * - Explicitly heuristic: recommends a preferred baseline, good alternatives, and
 *   marginal options—never claiming solver optimality or inventing fake EV losses.
 * - Street-specific and hand-ranking accurate: river explanations never discuss draws,
 *   and stronger-hand warnings only cite combinations that genuinely beat Hero's hand.
 * - Source-linked: every recommendation references its supporting strategy articles.
 */

import { getHandNotation, formatCards, formatMoney, getStartingHandCategory } from './deck.js';
import { classifyMadeHand, analyzeDraws, analyzeBoardTexture } from './evaluator.js';
import { calculatePotOdds, estimateRangeEquity, estimateValueBetMetrics, buildDeterministicEquitySeed } from './equity.js';
import { getSources } from './sources.js';

export const ASSESSMENT_META = {
  good: {
    key: 'good',
    label: 'Preferred decision',
    shortLabel: 'Preferred',
    isAccurate: true,
    isMistake: false
  },
  reasonable: {
    key: 'reasonable',
    label: 'Good alternative',
    shortLabel: 'Good Alt',
    isAccurate: true,
    isMistake: false
  },
  marginal: {
    key: 'marginal',
    label: 'Reasonable but marginal',
    shortLabel: 'Marginal',
    isAccurate: false,
    isMistake: false
  },
  likely_mistake: {
    key: 'likely_mistake',
    label: 'Likely mistake',
    shortLabel: 'Likely Mistake',
    isAccurate: false,
    isMistake: true
  },
  significant_mistake: {
    key: 'significant_mistake',
    label: 'Significant mistake',
    shortLabel: 'Mistake',
    isAccurate: false,
    isMistake: true
  },
  uncertain: {
    key: 'uncertain',
    label: 'Insufficient info / close spot',
    shortLabel: 'Close Spot',
    isAccurate: true,
    isMistake: false
  }
};

/**
 * Classifies a 2-card starting hand into transparent strategic buckets used across
 * both preflop coaching and the interactive 13x13 reference chart.
 */
export function classifyPreflopHand(holeCards) {
  const [hi, lo] = holeCards[0].rank >= holeCards[1].rank ? holeCards : [holeCards[1], holeCards[0]];
  const suited = hi.suit === lo.suit;
  const pair = hi.rank === lo.rank;
  const gap = hi.rank - lo.rank;
  const notation = getHandNotation(holeCards);

  const isPremium =
    (pair && hi.rank >= 11) || // JJ+
    (hi.rank === 14 && lo.rank === 13) || // AKs, AKo
    (hi.rank === 14 && lo.rank === 12 && suited); // AQs

  const isStrongValue =
    isPremium ||
    (pair && hi.rank >= 9) || // 99, TT
    (hi.rank === 14 && lo.rank === 12) || // AQo
    (hi.rank === 14 && lo.rank === 11 && suited) || // AJs
    (hi.rank === 13 && lo.rank === 12 && suited); // KQs

  const isSolidPlayable =
    isStrongValue ||
    (pair && hi.rank >= 7) || // 77, 88
    (hi.rank === 14 && lo.rank >= 10 && suited) || // ATs
    (hi.rank === 14 && lo.rank === 11) || // AJo
    (hi.rank === 13 && lo.rank === 12) || // KQo
    (hi.rank === 13 && lo.rank >= 10 && suited) || // KJs, KTs
    (hi.rank === 12 && lo.rank >= 10 && suited) || // QJs, QTs
    (hi.rank === 11 && lo.rank === 10 && suited); // JTs

  const isMediumPlayable =
    isSolidPlayable ||
    (pair && hi.rank >= 5) || // 55, 66
    (hi.rank === 14 && lo.rank === 10) || // ATo
    (hi.rank === 13 && lo.rank === 11) || // KJo
    (hi.rank === 12 && lo.rank === 11) || // QJo
    (hi.rank === 14 && suited && lo.rank >= 2) || // A9s-A2s
    (suited && gap === 1 && lo.rank >= 7) || // T9s, 98s, 87s
    (hi.rank === 11 && lo.rank === 9 && suited) || // J9s
    (hi.rank === 10 && lo.rank === 8 && suited); // T8s

  const isSmallPair = pair && hi.rank <= 6; // 22-66
  const isSuitedConnector = suited && gap === 1 && lo.rank >= 4 && hi.rank <= 10; // 54s..T9s
  const isLowSuitedConnector = suited && gap === 1 && lo.rank >= 4 && hi.rank <= 8; // 54s..87s
  const isOffsuitConnector = !suited && !pair && gap === 1 && hi.rank <= 10 && lo.rank >= 4; // 54o..T9o (e.g. 98o, 87o)
  const isSuitedOneGapper = suited && gap === 2 && lo.rank >= 4 && hi.rank <= 10; // 64s, 75s, 86s, 97s, T8s
  const isSuitedAce = hi.rank === 14 && suited;
  const isSpeculativeSuitedAce = isSuitedAce && lo.rank <= 9; // A2s-A9s
  const isSuitedKing = hi.rank === 13 && suited && lo.rank <= 9;
  const isMarginalSuitedBroadway =
    notation === 'KTs' ||
    notation === 'QTs' ||
    notation === 'JTs' ||
    notation === 'K9s' ||
    notation === 'Q9s' ||
    notation === 'J9s';
  const isSpeculativeLimpHand =
    isSmallPair ||
    isSuitedConnector ||
    isSpeculativeSuitedAce ||
    isSuitedOneGapper ||
    isMarginalSuitedBroadway;
  const isOffsuitBroadway = !suited && hi.rank >= 11 && lo.rank >= 10 && !pair; // JTo, QTo, QJo, KTo, KJo, KQo, ATo+
  const isMarginalBroadway =
    notation === 'ATo' ||
    notation === 'KJo' ||
    notation === 'QJo' ||
    notation === 'KTo' ||
    notation === 'QTo' ||
    notation === 'JTo';
  const isBorderlineOffsuitBroadway = notation === 'JTo' || notation === 'QTo' || notation === 'KTo' || notation === 'QJo';
  const isDominatedOffsuitAce = hi.rank === 14 && !suited && lo.rank <= 9; // A9o..A2o
  const isWeakOffsuitAce = hi.rank === 14 && !suited && lo.rank <= 8; // A8o..A2o (e.g. A6o)
  const isDominatedOffsuitKing = hi.rank === 13 && !suited && lo.rank <= 9;

  // Playable hands worth completing in the Small Blind at steep pot odds (e.g., 7:1 to 9:1)
  const isSbCompletable =
    isMediumPlayable ||
    isSmallPair ||
    isSuitedConnector ||
    isSuitedOneGapper ||
    isSuitedKing ||
    isMarginalBroadway ||
    (suited && hi.rank >= 11 && lo.rank >= 7) || // Q7s+, J7s+
    (suited && gap === 1 && lo.rank >= 3) || // 43s+
    (suited && gap === 2 && lo.rank >= 4) || // 64s+
    (hi.rank === 14 && !suited && lo.rank >= 9); // A9o+

  const isLateSteal =
    isMediumPlayable ||
    isSmallPair ||
    isSuitedConnector ||
    isSuitedOneGapper ||
    isSuitedKing ||
    isBorderlineOffsuitBroadway ||
    (hi.rank === 14 && !suited && lo.rank >= 8) || // A8o, A9o on BTN/SB
    (suited && hi.rank === 12 && lo.rank >= 8) || // Q8s, Q9s
    (suited && hi.rank === 11 && lo.rank >= 8) || // J8s
    (suited && hi.rank === 9 && lo.rank === 7) || // 97s
    (suited && hi.rank === 8 && lo.rank === 6); // 86s

  let tier = 'trash';
  if (isPremium) tier = 'premium';
  else if (isStrongValue) tier = 'strong';
  else if (isSolidPlayable) tier = 'solid';
  else if (isMediumPlayable) tier = 'medium';
  else if (isSmallPair) tier = 'small_pair';
  else if (isSuitedConnector) tier = 'suited_connector';
  else if (isLateSteal) tier = 'late_speculative';

  return {
    notation,
    hi: hi.rank,
    lo: lo.rank,
    suited,
    pair,
    gap,
    tier,
    category: getStartingHandCategory(holeCards),
    isPremium,
    isStrongValue,
    isSolidPlayable,
    isMediumPlayable,
    isSmallPair,
    isSuitedConnector,
    isLowSuitedConnector,
    isOffsuitConnector,
    isSuitedOneGapper,
    isSuitedAce,
    isSpeculativeSuitedAce,
    isSuitedKing,
    isMarginalSuitedBroadway,
    isSpeculativeLimpHand,
    isOffsuitBroadway,
    isMarginalBroadway,
    isBorderlineOffsuitBroadway,
    isDominatedOffsuitAce,
    isWeakOffsuitAce,
    isDominatedOffsuitKing,
    isSbCompletable,
    isLateSteal
  };
}

/**
 * Evaluates a single Hero decision snapshot (preflop or postflop).
 * Optional `rangeEquity` (from Monte Carlo against public ranges) may be passed in.
 */
export function evaluateDecision(snapshot, { rangeEquity = null } = {}) {
  if (!snapshot) return null;
  if (snapshot.street === 'preflop') {
    return evaluatePreflopDecision(snapshot, rangeEquity);
  }
  return evaluatePostflopDecision(snapshot, rangeEquity);
}

/**
 * Evaluates all Hero decisions in a completed hand using ONLY their stored snapshots.
 */
export function evaluateHandDecisions(snapshots, equityMap = {}) {
  return (snapshots || []).map((snap) =>
    evaluateDecision(snap, { rangeEquity: equityMap[snap.decisionIndex] || null })
  );
}

/* ============================================================================
 * PREFLOP COACHING ENGINE
 * ========================================================================== */

function summarizeTableTendencies(snapshot) {
  const opps = snapshot.opponentsInHand || [];
  // Filter defensively in case an older snapshot included heroSeat
  const behind = (snapshot.playersLeftToAct || []).filter((p) => p.seat !== snapshot.heroSeat);
  const avg = (arr, key, fallback) =>
    arr.length ? arr.reduce((s, o) => s + (o.profile?.[key] ?? fallback), 0) / arr.length : fallback;

  const avgVpip = avg(opps, 'vpip', 0.55);
  const avgCallRaise = avg(opps, 'callRaiseFreq', 0.65);
  const avgPfr = avg(opps, 'pfr', 0.06);
  const avgLimp = avg(opps, 'limpFreq', 0.45);
  const avgPostflopAgg = avg(opps, 'postflopAggression', 0.25);
  const avgWeakPairCall = avg(opps, 'weakPairCall', 0.68);
  const avgBluff = avg(opps, 'bluffFreq', 0.08);
  const behindPfr = avg(behind, 'pfr', 0.06);

  // Identify limpers specifically (if street actions are present)
  const limpSeats = new Set(
    (snapshot.streetActions || []).filter((a) => a.type === 'limp').map((a) => a.seat)
  );
  const limperOpps = opps.filter((o) => limpSeats.has(o.seat));
  const limperAvgVpip = limperOpps.length ? avg(limperOpps, 'vpip', avgVpip) : avgVpip;
  const limperAvgLimp = limperOpps.length ? avg(limperOpps, 'limpFreq', avgLimp) : avgLimp;

  const bbOpp = behind.find((o) => o.position === 'BB') || opps.find((o) => o.position === 'BB') || null;
  const bbPfr = bbOpp?.profile?.pfr ?? behindPfr;

  const isLoosePassiveTable = avgVpip >= 0.42 && avgPfr <= 0.14;
  const isVeryLooseTable = avgVpip >= 0.60 && avgCallRaise >= 0.70;
  const lowFoldEquity = avgCallRaise >= 0.55;
  const lowSqueezeRisk = behind.length <= 2 && behindPfr <= 0.12;

  return {
    avgVpip,
    avgCallRaise,
    avgPfr,
    avgLimp,
    avgPostflopAgg,
    avgWeakPairCall,
    avgBluff,
    behindCount: behind.length,
    behindPfr,
    limperAvgVpip,
    limperAvgLimp,
    bbPfr,
    isLoosePassiveTable,
    isVeryLooseTable,
    lowFoldEquity,
    lowSqueezeRisk
  };
}

/**
 * Computes deterministic public-range equity synchronously for high-leverage
 * spots (all-ins, heavy reraises) so coaching recommendations and equity readouts
 * stay mathematically consistent.
 */
function resolveDecisionRangeEquity(snapshot, existingRangeEquity = null) {
  if (existingRangeEquity && typeof existingRangeEquity.equity === 'number') {
    return existingRangeEquity;
  }
  const opponents = snapshot.opponentsInHand || [];
  if (!snapshot.heroCards || snapshot.heroCards.length !== 2 || opponents.length === 0) {
    return null;
  }
  return estimateRangeEquity({
    heroCards: snapshot.heroCards,
    board: snapshot.board || [],
    opponents,
    allActionsSoFar: snapshot.allActionsSoFar || snapshot.streetActions || [],
    heroSeat: snapshot.heroSeat ?? 0,
    eligiblePots: snapshot.heroEligiblePots?.length > 1 ? snapshot.heroEligiblePots : null,
    iterations: 480,
    seed: buildDeterministicEquitySeed(snapshot)
  });
}

function resolveValueBetMetrics(snapshot, betFraction = 0.6, boardDanger = false) {
  const opponents = snapshot.opponentsInHand || [];
  if (!snapshot.heroCards || snapshot.heroCards.length !== 2 || !snapshot.board || snapshot.board.length < 3 || opponents.length === 0) {
    return null;
  }
  return estimateValueBetMetrics({
    heroCards: snapshot.heroCards,
    board: snapshot.board,
    opponents,
    allActionsSoFar: snapshot.allActionsSoFar || snapshot.streetActions || [],
    heroSeat: snapshot.heroSeat ?? 0,
    betFraction,
    boardDanger,
    iterations: 450,
    seed: buildDeterministicEquitySeed(snapshot) + 17
  });
}

function getAllInAndPotContext(snapshot) {
  const rawToCall = snapshot.toCall || 0;
  const effectiveToCall =
    snapshot.effectiveToCall !== undefined
      ? snapshot.effectiveToCall
      : Math.min(rawToCall, snapshot.heroStack !== undefined ? snapshot.heroStack : rawToCall);
  const eligibleCurrentPot =
    snapshot.eligibleCurrentPot !== undefined ? snapshot.eligibleCurrentPot : (snapshot.pot || 0);
  const potOdds = calculatePotOdds(eligibleCurrentPot, effectiveToCall);
  const canRaise = Boolean(snapshot.legalActions?.canRaise);
  const lastAgg = snapshot.lastAggressor || snapshot.preflopAggressor || null;
  const behindCount = (snapshot.playersLeftToAct || []).filter((p) => p.seat !== snapshot.heroSeat).length;
  const closesAction = snapshot.closesAction !== undefined ? snapshot.closesAction : behindCount === 0;
  const facingAllIn =
    snapshot.facingAllIn !== undefined
      ? snapshot.facingAllIn
      : Boolean(
          effectiveToCall > 0 &&
            (lastAgg?.isAllIn ||
              lastAgg?.type === 'allin_raise' ||
              lastAgg?.type === 'allin_bet' ||
              (snapshot.opponentsAllInCount > 0 && snapshot.opponentsAbleToActCount === 0))
        );
  const heroAllInOnCall = snapshot.heroStack !== undefined && effectiveToCall > 0 && snapshot.heroStack <= rawToCall;
  const allOppsAllIn =
    snapshot.opponentsAbleToActCount !== undefined
      ? snapshot.opponentsAbleToActCount === 0
      : facingAllIn && !canRaise;
  const allInClosesHand =
    snapshot.allInClosesHand !== undefined
      ? snapshot.allInClosesHand
      : Boolean(effectiveToCall > 0 && closesAction && (heroAllInOnCall || allOppsAllIn));

  const heroEligiblePots = snapshot.heroEligiblePots || [];
  const hasSidePots = Boolean(snapshot.hasSidePots && heroEligiblePots.length > 1);
  const sidePotNote = hasSidePots
    ? ` (accounting for eligible side pots: ${heroEligiblePots.map((p) => `${p.name} ${formatMoney(p.amount)}`).join(' + ')})`
    : '';

  return {
    effectiveToCall,
    eligibleCurrentPot,
    potOdds,
    canRaise,
    facingAllIn,
    closesAction,
    allInClosesHand,
    heroEligiblePots,
    hasSidePots,
    sidePotNote
  };
}

function formatBetLevel(betLevel) {
  if (betLevel <= 2) return 'open raise';
  return `${betLevel}-bet`;
}

/**
 * Produces the preflop strategy recommendation for a given snapshot.
 * Also reused by the Reference Charts (13x13 matrix) so charts and coach always agree!
 */
export function recommendPreflopStrategy(snapshot, { rangeEquity = null } = {}) {
  const hand = classifyPreflopHand(snapshot.heroCards);
  const pos = snapshot.heroPosition;
  const bb = snapshot.bigBlind || 10;
  const effBB = (snapshot.effectiveStack || 1000) / bb;
  const limpers = snapshot.limpersBefore || 0;
  const raises = snapshot.raisesBefore || 0;
  const betLevel = snapshot.preflopBetLevel || (raises + 1);
  const ctx = getAllInAndPotContext(snapshot);
  const toCall = ctx.effectiveToCall;
  const toCallBB = toCall / bb;
  const potOdds = ctx.potOdds;
  const table = summarizeTableTendencies(snapshot);
  let resolvedEquity = rangeEquity;

  const isEarly = pos === 'UTG' || pos === 'LJ';
  const isMiddle = pos === 'HJ';
  const isCO = pos === 'CO';
  const isBTN = pos === 'BTN' || pos === 'BTN/SB';
  const isLate = isCO || isBTN;
  const isSB = pos === 'SB';
  const isBB = pos === 'BB';

  let situation = 'unopened';
  if (raises >= 2) situation = 'facing_reraise';
  else if (raises === 1) situation = isBB ? 'bb_facing_raise' : 'facing_raise';
  else if (isBB && toCall === 0) situation = limpers > 0 ? 'bb_facing_limps' : 'bb_option';
  else if (isSB && raises === 0) situation = limpers > 0 ? 'sb_facing_limps' : 'sb_unopened';
  else if (limpers === 1) situation = 'one_limper';
  else if (limpers >= 2) situation = 'multiple_limpers';

  let primary = 'fold'; // 'fold' | 'check' | 'call' | 'raise'
  let acceptable = []; // Good alternatives (never penalized as mistakes)
  let marginalActions = []; // Defensible/marginal actions (not graded as clear mistakes)
  let recommendedSizeBB = null;
  let principle = 'Position-dependent starting-hand selection';
  let explanation = '';
  let sources = ['preflop_6max_upswing'];
  let closeSpot = false;

  // Casual loose-passive home game conditions where speculative limping is viable:
  // players behind rarely raise/3-bet (<= 10% PFR), table is loose-passive, and stacks are deep enough for implied odds.
  const isPassiveHomeGame = table.isLoosePassiveTable && table.behindPfr <= 0.10 && effBB >= 35;

  // --- 1. UNOPENED POT (no limpers, no raises, not BB) ---
  if (situation === 'unopened' || situation === 'sb_unopened') {
    recommendedSizeBB = table.lowFoldEquity ? 3 : 2.5;
    sources = ['preflop_6max_upswing', 'quick_tips_upswing'];

    let shouldOpen = false;
    let borderlineOpen = false;

    if (pos === 'UTG') {
      // Conservative 6-max UTG: AJo+ for offsuit aces, ATo borderline, A9o and offsuit connectors folded
      shouldOpen = hand.isSolidPlayable || (hand.pair && hand.hi >= 6) || hand.notation === 'A9s' || hand.notation === 'A5s' || hand.notation === 'T9s';
      borderlineOpen = hand.notation === 'ATo' || hand.notation === '55' || hand.notation === 'KJo' || hand.notation === '98s' || hand.notation === 'A4s';
    } else if (pos === 'LJ') {
      shouldOpen = hand.isSolidPlayable || (hand.pair && hand.hi >= 6) || hand.notation === 'A9s' || hand.notation === 'A5s' || hand.notation === 'T9s';
      borderlineOpen = hand.notation === '55' || hand.notation === 'ATo' || hand.notation === 'KJo' || hand.notation === '98s';
    } else if (pos === 'HJ') {
      shouldOpen = hand.isMediumPlayable || (hand.pair && hand.hi >= 5);
      borderlineOpen = hand.notation === '44' || hand.notation === 'JTo' || hand.notation === 'KTo' || hand.notation === '76s';
    } else if (pos === 'CO') {
      shouldOpen =
        hand.isMediumPlayable ||
        hand.isSmallPair ||
        hand.isSuitedConnector ||
        hand.notation === 'KTo' ||
        hand.notation === 'QTo' ||
        hand.notation === 'A9o' ||
        (hand.isSuitedKing && hand.lo >= 7);
      borderlineOpen = hand.notation === 'JTo' || hand.isSuitedOneGapper || hand.notation === 'A8o';
    } else if (pos === 'BTN' || pos === 'BTN/SB' || pos === 'SB') {
      shouldOpen = hand.isLateSteal;
      borderlineOpen =
        (hand.suited && hand.hi >= 9 && hand.gap <= 3) ||
        (hand.hi === 13 && !hand.suited && hand.lo >= 9) ||
        (hand.hi === 14 && !hand.suited && loRank(hand) >= 6 && pos === 'BTN');
    }

    // Three-tier casual home-game category: Speculative Limp hands that make disguised nuts
    // (22–66, 54s–T9s, A2s–A9s, 64s–T8s, selected marginal suited broadways) when raises get multi-called & squeezes are rare!
    const homeGameSpeculativeLimp =
      isPassiveHomeGame &&
      !hand.isStrongValue &&
      (hand.isSmallPair ||
        hand.isSuitedConnector ||
        hand.isSpeculativeSuitedAce ||
        (hand.isSuitedOneGapper && (!isEarly || hand.lo >= 6)) ||
        (hand.isMarginalSuitedBroadway && !hand.isSolidPlayable && !isEarly));

    // Section 4: Early position still prefers raising or folding first-in (never assuming 5 players behind will all limp!),
    // while allowing limited speculative open-limp flexibility at exceptionally passive deep-stack tables.
    const exceptionallyPassiveDeep = isPassiveHomeGame && table.behindPfr <= 0.08 && effBB >= 60;
    const preferLimpOverRaiseFirstIn =
      homeGameSpeculativeLimp &&
      !hand.isSolidPlayable &&
      !isEarly &&
      ((isMiddle && ((hand.pair && hand.hi <= 5) || hand.isLowSuitedConnector || hand.isSuitedOneGapper || (hand.isSpeculativeSuitedAce && hand.lo <= 7))) ||
        (isLate && ((hand.pair && hand.hi <= 4) || (hand.isLowSuitedConnector && hand.lo <= 6) || (hand.isSuitedOneGapper && hand.lo <= 6))));

    if (preferLimpOverRaiseFirstIn) {
      primary = 'call';
      acceptable = ['raise', 'fold'];
      principle = 'In loose-passive home games, selectively limp speculative nut-making hands cheaply while saving raises for value';
      explanation = `In a competitive game, raise-or-fold is standard—but at a casual loose-passive home game where players behind rarely raise (${Math.round(table.behindPfr * 100)}% avg PFR) and calls go multiway anyway, limping ${hand.notation} from ${pos} (~${Math.round(effBB)} BB deep) is an inexpensive way to see a flop and hit a disguised set, straight, or nut flush. Raising for initiative or folding conservatively are also reasonable alternatives; just check-fold cleanly postflop when you miss rather than bluffing calling stations.`;
      sources = ['reddit_home_game_preflop', 'reddit_sc_limp_tables', 'reddit_family_pots', 'limping_pokerstars'];
    } else if (shouldOpen) {
      primary = 'raise';
      if (homeGameSpeculativeLimp && (!isEarly || exceptionallyPassiveDeep)) {
        acceptable = ['call'];
      } else if (isSB && !hand.isStrongValue && table.isLoosePassiveTable) {
        acceptable = ['call']; // SB completing vs passive BB is a reasonable alternative
      }
      principle = hand.isStrongValue || hand.isSolidPlayable
        ? 'Raise strong value hands aggressively to punish wide home-game calling ranges'
        : isEarly
          ? 'Prefer raising or folding first-in from early position with five players left to act'
          : homeGameSpeculativeLimp
            ? 'Raise playable hands for initiative—or selectively limp speculative suited/pair hands in passive home games'
            : 'Raise or fold first-in rather than open-limping';
      const limpAltNote =
        acceptable.includes('call') && homeGameSpeculativeLimp
          ? isEarly
            ? ' At this exceptionally passive, deep-stack table, speculatively limping is a limited alternative—though keep in mind five players still act behind you and you cannot assume everyone will limp.'
            : ' Because this is a passive, low-3-bet home game with deep stacks, limping cheaply to see a multiway flop is also a reasonable alternative with this speculative holding.'
          : '';
      explanation = `${hand.notation} is strong enough to open-raise from ${pos} with ${table.behindCount} player${table.behindCount === 1 ? '' : 's'} left to act behind you. Raising builds the pot with stronger cards and takes the betting initiative.${table.lowFoldEquity ? ` Because opponents behind call raises often (~${Math.round(table.avgCallRaise * 100)}%), opening to ~${recommendedSizeBB} BB builds value when you are ahead.` : ''}${limpAltNote}`;
      if (homeGameSpeculativeLimp) {
        sources = ['preflop_6max_upswing', 'reddit_home_game_preflop', 'limping_pokerstars'];
      }
    } else if (borderlineOpen) {
      primary = table.isVeryLooseTable && (isEarly || isMiddle) ? 'fold' : 'raise';
      acceptable = [primary === 'raise' ? 'fold' : 'raise'];
      if (homeGameSpeculativeLimp && (!isEarly || exceptionallyPassiveDeep) && !acceptable.includes('call')) {
        acceptable.push('call');
      }
      closeSpot = true;
      principle = 'Adapt borderline hands to position and how often opponents behind fold';
      explanation = `${hand.notation} sits right on the boundary of a ${pos} opening range (${table.behindCount} player${table.behindCount === 1 ? '' : 's'} left to act). ${table.isVeryLooseTable ? 'At a very loose table where multiple players call raises, folding avoids dominated multiway spots out of position, while opening is still a reasonable alternative if you navigate postflop carefully.' : 'Opening for value/initiative and folding conservatively are both reasonable here.'}`;
    } else {
      primary = 'fold';
      const earlySpecFlex = isEarly && exceptionallyPassiveDeep && homeGameSpeculativeLimp;
      if (earlySpecFlex) {
        if (hand.isSmallPair || hand.isSpeculativeSuitedAce || (hand.isSuitedConnector && hand.lo >= 6)) {
          acceptable = ['call'];
        } else {
          marginalActions = ['call'];
        }
      } else if (homeGameSpeculativeLimp && !isEarly) {
        acceptable = ['call'];
      } else if (isSB && hand.isSbCompletable && table.bbPfr <= 0.10) {
        acceptable = ['call'];
      }
      if (earlySpecFlex || (homeGameSpeculativeLimp && !isEarly)) {
        principle = isEarly
          ? 'Prefer raising or folding from early position, allowing only limited speculative limping at exceptionally passive tables'
          : 'Factor in position when deciding whether to fold or speculatively limp low suited hands';
        explanation = `From ${pos} with ${table.behindCount} players still left to act behind you, folding ${hand.notation} is the cleanest baseline because you cannot assume everyone behind will limp and you will often play out of position. However, at an exceptionally passive, deep-stack home game (~${Math.round(effBB)} BB, ${Math.round(table.behindPfr * 100)}% avg PFR behind), speculatively limping for 1 BB is a ${acceptable.includes('call') ? 'reasonable alternative' : 'defensible marginal option'}—just fold cleanly postflop when you miss.`;
        sources = ['reddit_home_game_preflop', 'reddit_sc_limp_tables', 'limping_pokerstars'];
      } else if (hand.isOffsuitConnector && isEarly) {
        principle = 'Avoid opening or limping offsuit connectors from early position';
        explanation = `${hand.notation} is an offsuit connector from ${pos} with ${table.behindCount} players left to act behind you. Unlike suited connectors, offsuit connectors cannot make a two-card flush, often flop weak one-pair hands with poor showdown value, and face domination in multiway pots—especially when loose opponents rarely fold. Save speculative limping for suited connectors, small pairs, and suited Aces.`;
      } else if (hand.isDominatedOffsuitAce && isEarly) {
        principle = 'Avoid dominated offsuit Aces from early position';
        explanation = `${hand.notation} from ${pos} (${table.behindCount} players behind) suffers from kicker domination: when an Ace flops in a multiway pot, continuing opponents frequently hold AT, AJ, AQ, or AK. Unlike suited Aces (A2s–A9s) that can make the nut flush, weak offsuit Aces are best folded rather than limped.`;
      } else {
        principle = 'Fold disconnected weak offsuit hands even at loose home games';
        explanation = `${hand.notation} is a disconnected weak hand from ${pos} (${table.behindCount} player${table.behindCount === 1 ? '' : 's'} left behind) with limited nut-making potential and heavy domination risk. Even in a relaxed casual home game, fold junk like 72o, J3o, and Q4o—save limping for hands that can actually make sets, straights, or flushes.`;
      }
    }
  }

  // --- 2. SMALL BLIND FACING LIMPERS (Section 5: discounted completion!) ---
  else if (situation === 'sb_facing_limps') {
    recommendedSizeBB = Math.min(7, 3.5 + limpers);
    sources = ['blinds_limpers_gtowizard', 'limping_pokerstars', 'passive_tables_upswing'];

    const sbValueRaise = hand.isPremium || hand.notation === 'TT' || hand.notation === 'AQo' || hand.notation === 'AJs' || hand.notation === 'KQs';
    const sbFlexibleValueRaise =
      hand.notation === 'KQo' ||
      hand.notation === 'AJo' ||
      hand.notation === 'ATs' ||
      hand.notation === 'KJs' ||
      hand.notation === '99' ||
      hand.notation === '88';

    const deepMultiLimperOdds = limpers >= 3 && potOdds.ratio >= 8.5;
    const sbMultiLimperComplete =
      deepMultiLimperOdds &&
      (hand.suited || // any two suited cards at 9:1–11:1 pot odds
        (hand.hi >= 11 && hand.lo >= 9) || // K9o, Q9o, J9o
        (hand.gap === 1 && hand.lo >= 8)); // T9o, 98o
    const sbMultiLimperMarginal =
      deepMultiLimperOdds &&
      table.bbPfr <= 0.14 &&
      ((hand.hi === 13 && hand.lo >= 2) || // K2o-K8o (Hand #6: K5o SB $0.05 at 9:1!)
        (hand.hi === 12 && hand.lo >= 7) || // Q7o-Q8o (Hand #36: Q8o SB $0.05 at 11:1!)
        (hand.hi === 11 && hand.lo >= 8) || // J8o
        (hand.isOffsuitConnector && hand.lo >= 5)); // 87o, 76o, 65o

    if (sbValueRaise) {
      primary = 'raise';
      acceptable = !hand.isPremium && limpers >= 3 ? ['call'] : [];
      principle = 'Raise strong hands from the Small Blind for value over limpers';
      explanation = `With ${hand.notation} in the Small Blind against ${limpers} limper${limpers > 1 ? 's' : ''}, your hand is far ahead of wide limping ranges. Raising larger (~${recommendedSizeBB} BB) builds value from worse calls. ${limpers >= 3 && !hand.isPremium ? 'Because you will act first postflop in a multiway pot, completing is also a lower-variance alternative.' : ''}`;
    } else if ((hand.isSbCompletable || sbMultiLimperComplete) && table.bbPfr <= 0.14) {
      primary = 'call';
      // Hand #60: KQo/AJo/ATs/KJs/99/88 from SB vs passive limpers -> completing is defensible OOP,
      // AND raising for value against weaker kings/queens/disconnected callers is a reasonable alternative!
      if (sbFlexibleValueRaise) {
        acceptable = ['raise'];
        marginalActions = ['fold'];
      } else if (hand.isSolidPlayable || hand.notation === 'KJo' || hand.notation === 'ATo' || hand.notation === 'QJo') {
        marginalActions = ['raise', 'fold'];
      } else {
        acceptable = ['fold'];
      }
      principle = sbFlexibleValueRaise
        ? 'Balance discounted Small Blind completion with value-raising strong broadways and medium pairs against loose limpers'
        : 'Distinguish discounted Small Blind completion from early-position open-limping';
      const raiseAltNote = sbFlexibleValueRaise
        ? ` Raising larger (~${recommendedSizeBB} BB) is also a reasonable value-oriented alternative against loose-passive opponents who call with weaker Kings, Queens, and disconnected hands, though completing controls positional disadvantage OOP.`
        : '';
      explanation = `Completing the Small Blind with ${hand.notation} is very different from open-limping early: you already posted half a blind and only pay ${formatMoney(toCall)} into a ${formatMoney(snapshot.pot)} pot (${potOdds.ratioLabel}, ${potOdds.requiredEquityPct}% immediate odds) with a passive Big Blind behind (${Math.round(table.bbPfr * 100)}% PFR). Because you will act first postflop against ${limpers} limper${limpers > 1 ? 's' : ''}, completing cheaply is defensible.${raiseAltNote} If the Big Blind raised aggressively or stacks were very short, folding would become more attractive.`;
    } else if (hand.isWeakOffsuitAce) {
      primary = 'fold';
      marginalActions = ['call'];
      principle = 'Beware reverse implied odds with weak offsuit Aces out of position';
      explanation = `Even at ${potOdds.ratioLabel} from the Small Blind, ${hand.notation} plays awkwardly out of position against ${limpers} limpers because an Ace-high flop frequently gets outkicked. Folding avoids reverse implied odds, though completing for half a blind is a marginal option if you can fold top pair cleanly under pressure.`;
    } else if (sbMultiLimperMarginal || (hand.suited && limpers >= 2 && potOdds.ratio >= 6.5 && table.bbPfr <= 0.14)) {
      // Hand #6 (Q7o SB $0.05 at 9:1) & Hand #48 (J5s SB $0.05 at 7:1): marginal, inexpensive deviation — NOT a major mistake!
      primary = 'fold';
      marginalActions = ['call'];
      principle = 'Weigh steep discounted Small Blind pot odds against kicker domination and poor position';
      explanation = `Completing ${hand.notation} from the Small Blind costs only ${formatMoney(toCall)} into ${formatMoney(snapshot.pot)} (${potOdds.ratioLabel}, ${potOdds.requiredEquityPct}% immediate odds) against ${limpers} limpers and a passive Big Blind (${Math.round(table.bbPfr * 100)}% PFR, ~${Math.round(effBB)} BB effective). Because you act first postflop with poor equity realization and kicker domination risk on single-pair flops, folding is cleaner—but completing for half a blind is a marginal, defensible deviation rather than a substantial mistake (very different from open-limping early).`;
    } else {
      primary = 'fold';
      principle = 'Fold unplayable trash even at discounted Small Blind odds';
      explanation = `Even though completing only costs ${formatMoney(toCall)}, ${hand.notation} rarely flops strong hands and plays poorly acting first against ${limpers} limper${limpers > 1 ? 's' : ''}. Saving half a blind adds up over time.`;
    }
  }

  // --- 3. FACING ONE LIMPER (non-SB, non-BB) ---
  else if (situation === 'one_limper') {
    recommendedSizeBB = table.lowFoldEquity ? 4.5 : 4; // 3–3.5 BB + 1 BB for the limper
    sources = ['limpers_gtowizard', 'multi_limpers_upswing'];

    const limperIsUltraLoose = table.limperAvgVpip >= 0.55 || table.limperAvgLimp >= 0.45;
    const isoStrong =
      hand.isSolidPlayable ||
      (isLate && hand.isMediumPlayable && !hand.isSmallPair) ||
      (limperIsUltraLoose && !isEarly && (hand.notation === 'ATo' || hand.notation === 'KJo' || hand.notation === 'A9s' || hand.notation === 'A8s' || hand.notation === 'A7s' || hand.notation === 'A5s'));

    const isoClose =
      (isMiddle && (hand.notation === 'QJo' || hand.notation === 'KTo')) ||
      (isLate && (hand.isBorderlineOffsuitBroadway || hand.isSuitedConnector || hand.notation === 'A9o' || (hand.isSuitedKing && hand.lo >= 7)));

    // Small pocket pairs (22–66) facing 1 limper: overlimping in late/middle position against passive opponents
    // only risks 1 BB for 25x+ implied odds — accept overlimping cleanly!
    if (hand.isSmallPair) {
      sources = ['set_mining_pokernews', 'multi_limpers_upswing', 'reddit_live_limping'];
      if (isLate && effBB >= 25 && (table.lowSqueezeRisk || table.behindPfr <= 0.14)) {
        primary = hand.notation === '66' && !table.lowFoldEquity ? 'raise' : 'call';
        acceptable = primary === 'call' ? ['raise', 'fold'] : ['call', 'fold'];
        principle = 'Overlimp small pocket pairs selectively in late position against passive opponents';
        explanation = `With ${hand.notation} on the ${pos} and ~${Math.round(effBB)} BB effective stacks (${Math.round(effBB)}× the 1 BB limp, well above the 15–20× set-mining heuristic) against a passive limper and low squeeze risk behind, overlimping is a reasonable, low-cost way to set-mine (~11.8% to flop a set) and win a big pot when you hit. Isolating (~${recommendedSizeBB} BB) or folding conservatively are also reasonable alternatives.`;
      } else if (isMiddle && effBB >= 30 && table.behindPfr <= 0.10) {
        primary = 'call';
        acceptable = ['fold', 'raise'];
        closeSpot = true;
        principle = 'Small pocket pairs can selectively overlimp when stacks are deep and squeeze risk is low';
        explanation = `With ${hand.notation} from ${pos} (~${Math.round(effBB)} BB effective) and passive players behind (${Math.round(table.behindPfr * 100)}% avg PFR), overlimping cheaply to set-mine is reasonable, while folding conservatively to avoid multiway squeeze risk is also defensible.`;
      } else {
        primary = 'fold';
        acceptable = effBB >= 40 ? ['call'] : [];
        principle = 'Small pocket pairs need favorable stacks, position, and low squeeze risk';
        explanation = `With ${hand.notation} from ${pos} (${Math.round(effBB)} BB effective, ${table.behindCount} players left to act), set-mining conditions are less favorable. Folding avoids getting squeezed out preflop${acceptable.includes('call') ? ', though overlimping is a reasonable alternative if players behind rarely raise' : ''}.`;
      }
    } else if (isoStrong) {
      primary = 'raise';
      const allowConservativeFold = isMiddle && !hand.isStrongValue && (hand.notation === 'ATo' || hand.notation === 'KJo');
      const allowSpeculativeOverlimp = isPassiveHomeGame && !hand.isStrongValue && hand.isSpeculativeLimpHand;
      if (allowConservativeFold) acceptable.push('fold');
      if (allowSpeculativeOverlimp) acceptable.push('call');
      principle = hand.isStrongValue
        ? 'Raise strong value hands over loose limpers instead of overlimping passively'
        : 'Punish ultra-loose limpers with value raises instead of folding playable hands automatically';
      const behindNote = allowConservativeFold
        ? ` Even with ${table.behindCount} loose players behind, raising takes initiative and gets called by many worse hands; folding conservatively is still a reasonable alternative if players behind squeeze or over-call heavily, while limping from ${pos} is less desirable.`
        : allowSpeculativeOverlimp
          ? ' Because this is a passive, low-squeeze home game, overlimping cheaply to play a suited/speculative multiway pot is also a reasonable alternative.'
          : hand.isStrongValue
            ? ' Overlimping is for speculative hands that need cheap flops; strong hands like this want to build a pot now against weaker limping ranges.'
            : '';
      explanation = `Against a limper playing roughly ${Math.round(table.limperAvgVpip * 100)}% of hands, ${hand.notation} from ${pos} dominates much of their capped limping range. Raising to ~${recommendedSizeBB} BB builds value and takes the betting initiative.${behindNote}`;
    } else if (isoClose && limperIsUltraLoose) {
      // Hand #62: JTo/QTo/KTo/QJo in CO/BTN vs 1 ultra-loose limper -> raising is preferred, AND overlimping cheaply is a reasonable alternative in passive home games!
      const lateConnectedOverlimpOk =
        isPassiveHomeGame &&
        isLate &&
        effBB >= 35 &&
        (hand.notation === 'JTo' || hand.notation === 'QTo' || hand.notation === 'KTo' || hand.notation === 'QJo');
      primary = isLate ? 'raise' : 'fold';
      acceptable = lateConnectedOverlimpOk ? ['call', 'fold'] : [primary === 'raise' ? 'fold' : 'raise'];
      marginalActions = isLate && !lateConnectedOverlimpOk ? ['call'] : [];
      closeSpot = true;
      principle = lateConnectedOverlimpOk
        ? 'In late position against loose limpers who rarely fold, both raising and inexpensive overlimping are reasonable with connected broadways'
        : 'Balance dominating a wide limper against multiway risk from loose players behind';
      explanation = lateConnectedOverlimpOk
        ? `Against a loose limper (~${Math.round(table.limperAvgVpip * 100)}% VPIP) who rarely folds to raises, ${hand.notation} from ${pos} (~${Math.round(effBB)} BB deep) can raise (~${recommendedSizeBB} BB) for value and initiative, OR overlimp cheaply for 1 BB to realize its straight and two-pair playability in position. Folding conservatively is also reasonable if players behind squeeze frequently.`
        : `Against an opponent limping ~${Math.round(table.limperAvgVpip * 100)}% of hands, ${hand.notation} dominates many of their holdings—so raising (~${recommendedSizeBB} BB) is a reasonable play. However, with ${table.behindCount} loose player${table.behindCount === 1 ? '' : 's'} still left to act behind you who rarely fold, folding is also a reasonable conservative choice to avoid bloated multiway pots. Limping behind from ${pos} is generally less desirable because it gives up initiative while players remain behind.`;
    } else if (
      (hand.isSuitedConnector ||
        hand.isSuitedAce ||
        hand.isSuitedOneGapper ||
        hand.isMarginalSuitedBroadway ||
        (isPassiveHomeGame &&
          ((isBTN && (hand.isSuitedKing || (hand.suited && hand.hi === 12 && hand.lo >= 8) || hand.notation === 'J8s' || hand.notation === 'T7s')) ||
            (isCO && ((hand.isSuitedKing && hand.lo >= 5) || (hand.suited && hand.hi === 12 && hand.lo >= 8) || hand.notation === 'J8s'))))) &&
      (isLate || (isMiddle && isPassiveHomeGame))
    ) {
      if (effBB >= 35 && (table.lowSqueezeRisk || table.behindPfr <= 0.10)) {
        primary = hand.isSuitedAce && isLate && hand.lo >= 8 ? 'raise' : 'call';
        acceptable = primary === 'raise' ? ['call', 'fold'] : ['raise', 'fold'];
        principle = hand.isSuitedAce
          ? 'Play suited Aces aggressively in position or overlimp cheaply for nut-flush potential'
          : 'Speculatively overlimp suited connectors, one-gappers, and suited broadways cheaply in passive home games';
        explanation = `With ${hand.notation} from ${pos} and deep stacks (${Math.round(effBB)} BB) against a passive limper and low raise risk behind (${Math.round(table.behindPfr * 100)}% avg PFR), ${primary === 'raise' ? `raising (~${recommendedSizeBB} BB) takes initiative with nut-flush equity, while overlimping cheaply is also reasonable` : 'overlimping for 1 BB is an inexpensive way to hunt disguised flushes, straights, and two pair against loose callers; isolating or folding conservatively are reasonable alternatives'}.`;
        sources = ['reddit_home_game_preflop', 'reddit_sc_limp_tables', 'multi_limpers_upswing', 'reddit_limp_sc'];
      } else {
        primary = 'fold';
        principle = 'Speculative suited hands need deep stacks, position, and low raise risk';
        explanation = `${hand.notation} needs deep stacks and low squeeze risk to justify playing against a limper. Folding keeps you out of tricky multiway spots.`;
      }
    } else if (isPassiveHomeGame && !isEarly && limperIsUltraLoose && (hand.notation === 'K9o' || hand.notation === 'Q9o' || hand.notation === 'J9o')) {
      // Hand #51: K9o overlimping HJ after 1 ultra-loose limper -> Fold preferred, 1-BB limp is marginal (NOT a major mistake!)
      primary = 'fold';
      marginalActions = ['call'];
      principle = 'Prefer folding dominated offsuit Kings/Queens from middle position, while recognizing 1-BB limps are minor leaks';
      explanation = `${hand.notation} from ${pos} (${table.behindCount} players left behind) faces kicker domination against better Kings/Queens and lacks flush potential, so folding is cleaner. Against an ultra-loose limper, overlimping for 1 BB is a marginal, inexpensive deviation rather than a major strategic error—just avoid paying off with weak one-pair hands postflop.`;
    } else {
      primary = 'fold';
      if (hand.isWeakOffsuitAce) {
        principle = 'Avoid dominated weak offsuit Aces against limpers';
        explanation = `${hand.notation} looks tempting because of the Ace, but weak offsuit Aces suffer from reverse implied odds: when an Ace flops, a continuing opponent often holds a better kicker or two pair.`;
      } else {
        principle = 'Do not limp weak hands just because the price looks cheap';
        explanation = `${hand.notation} lacks the high-card strength to isolate for value from ${pos} (${table.behindCount} players left behind) and lacks the nut-making multiway potential to justify overlimping. Folding is the disciplined play.`;
      }
    }
  }

  // --- 4. FACING MULTIPLE LIMPERS (2+, non-SB, non-BB) ---
  else if (situation === 'multiple_limpers') {
    recommendedSizeBB = Math.min(7, 3 + limpers);
    sources = ['multi_limpers_upswing', 'limpers_gtowizard', 'reddit_passive_preflop'];

    const valueIso =
      hand.isStrongValue ||
      (!isEarly && (hand.notation === 'AJs' || hand.notation === 'AJo' || hand.notation === 'KQo' || hand.notation === 'KJs' || hand.notation === 'ATs' || hand.notation === 'QJs' || hand.notation === 'KTs' || hand.notation === '88')) ||
      (isLate && (hand.notation === 'QTs' || hand.notation === 'JTs' || hand.notation === 'A9s' || hand.notation === '77'));

    const smallPairGoodOverlimp =
      hand.isSmallPair &&
      effBB >= 25 &&
      (isLate || (isMiddle && table.behindPfr <= 0.12));

    const lateSuitedKingQueenOverlimp =
      isPassiveHomeGame &&
      isLate &&
      effBB >= 40 &&
      (
        (isBTN && (hand.isSuitedKing || (hand.suited && hand.hi === 12 && hand.lo >= 8) || hand.notation === 'J8s' || hand.notation === 'J7s' || hand.notation === 'T7s' || hand.notation === '96s' || hand.notation === '43s')) ||
        (isCO && ((hand.isSuitedKing && hand.lo >= 5) || (hand.suited && hand.hi === 12 && hand.lo >= 8) || hand.notation === 'J8s' || hand.notation === 'T7s'))
      );

    const lateBroadwayOverlimp =
      isPassiveHomeGame &&
      isLate &&
      effBB >= 40 &&
      table.limperAvgVpip >= 0.55 &&
      (
        (isBTN && (hand.notation === 'KTo' || hand.notation === 'QTo' || hand.notation === 'JTo')) ||
        (isCO && (hand.notation === 'KTo' || hand.notation === 'QTo'))
      );

    const otherGoodOverlimp =
      ((hand.isSuitedAce || hand.isSuitedConnector || hand.isSuitedOneGapper || hand.isMarginalSuitedBroadway) &&
        effBB >= 35 &&
        (isLate || (isMiddle && table.behindPfr <= 0.10))) ||
      lateSuitedKingQueenOverlimp ||
      lateBroadwayOverlimp ||
      ((hand.isSuitedAce || hand.isSuitedConnector) && isEarly && isPassiveHomeGame && effBB >= 50);

    // Contextual late-position marginal overlimps (Section 3 & Section 5: Q7s, K6s-K2s, and 98o/T9o/87o on CO/BTN vs multiple passive limpers!)
    const lateMarginalSuitedKQ =
      isPassiveHomeGame &&
      isLate &&
      effBB >= 45 &&
      ((hand.suited && hand.hi === 12 && hand.lo === 7) || (hand.isSuitedKing && hand.lo <= 6)); // Q7s, K2s-K6s
    const lateMarginalOffsuitConn =
      isPassiveHomeGame &&
      isLate &&
      effBB >= 50 &&
      hand.isOffsuitConnector &&
      (hand.lo >= 7 || (isBTN && limpers >= 3 && hand.lo >= 5)); // 87o-T9o on CO/BTN, plus 76o/65o on BTN vs 3+ passive limpers (Hand #55)!

    if (valueIso) {
      primary = 'raise';
      const medPairMultiLimper = (hand.notation === '77' || (hand.notation === '88' && limpers >= 3)) && isPassiveHomeGame && effBB >= 30;
      if (
        medPairMultiLimper ||
        (isPassiveHomeGame && !hand.isStrongValue && (hand.isMarginalSuitedBroadway || hand.notation === 'QJs' || hand.notation === 'A9s'))
      ) {
        acceptable = ['call'];
      }
      principle = 'Raise strong hands and suited broadways for value against loose limpers — and size up appropriately';
      explanation = `With ${limpers} loose limpers already in, ${hand.notation} from ${pos} dominates a huge share of their wide ranges and is a profitable value raise (around ${recommendedSizeBB} BB). Against multiple loose-passive players, fold equity is low, so you raise with a strong linear range for value rather than folding playable hands.${acceptable.includes('call') ? ' Overlimping cheaply in a passive home game is also a reasonable lower-variance alternative when several limpers are already in.' : ''}`;
    } else if (smallPairGoodOverlimp || otherGoodOverlimp) {
      primary = 'call';
      acceptable = ['fold'];
      if (hand.isSuitedAce && isLate && limpers <= 3) acceptable.push('raise');
      if (hand.isSmallPair && isLate && effBB >= 35) acceptable.push('raise');
      if (hand.isMarginalSuitedBroadway && isLate && limpers <= 2) acceptable.push('raise');
      principle = hand.isSmallPair
        ? 'Overlimp small pocket pairs selectively against passive limpers to set-mine cheaply'
        : 'Speculatively overlimp suited connectors, one-gappers, suited Aces, and suited broadways cheaply in passive home games';
      const isLowerSpecOverlimp =
        hand.notation === 'J7s' ||
        hand.notation === 'T7s' ||
        hand.notation === '96s' ||
        hand.notation === '43s' ||
        (hand.isSuitedKing && hand.lo <= 6);
      const scDebate = hand.isLowSuitedConnector || hand.isSuitedOneGapper
        ? ' In family-pot home games, seeing a cheap flop with deep stacks gives great implied odds—just beware reverse implied odds (low-end straights or non-nut flushes) and check-fold cleanly when you miss.'
        : isLowerSpecOverlimp
          ? ' Because of the weak kicker and non-nut flush risk, folding remains a reasonable conservative choice—only continue postflop when you hit strong two pair, trips, or well-priced draws, and check-fold cleanly when you miss.'
          : hand.isSuitedAce
            ? ' Suited Aces play well either as an inexpensive overlimp for nut-flush implied odds or as a value/initiative raise in position.'
            : ' Small pocket pairs (~11.8% to flop a set) and playable suited hands extract substantial value when they connect against loose callers.';
      explanation = `Overlimping with ${hand.notation} from ${pos} after ${limpers} passive limpers is a ${isLowerSpecOverlimp ? 'defensible speculative play in position' : 'strong speculative play'} with ~${Math.round(effBB)} BB effective stacks (${Math.round(effBB)}× the 1 BB limp) and low raise risk behind (${table.behindCount} player${table.behindCount === 1 ? '' : 's'} left to act).${scDebate}`;
      sources = ['reddit_home_game_preflop', 'reddit_family_pots', 'reddit_home_vpip_1', 'reddit_home_vpip_3', 'set_mining_pokernews', 'multi_limpers_upswing'];
    } else if (isLate && (hand.notation === 'ATo' || hand.notation === 'KJo' || hand.notation === 'QJo') && table.limperAvgVpip >= 0.55) {
      primary = 'call';
      acceptable = ['fold', 'raise'];
      closeSpot = true;
      principle = 'Adjust playable broadways in late position against very wide limpers';
      explanation = `On the ${pos} against ${limpers} very loose limpers (~${Math.round(table.limperAvgVpip * 100)}% VPIP), ${hand.notation} has solid playability in position. Overlimping cheaply, folding conservatively, or raising larger (~${recommendedSizeBB} BB) for value are all defensible depending on how sticky the table is—just avoid falling in love with top pair if heavy multiway action erupts.`;
    } else if (lateMarginalSuitedKQ || lateMarginalOffsuitConn) {
      // Section 5: Q7s / 98o on CO/BTN vs multiple passive limpers deep -> Marginal (NOT a significant mistake!)
      primary = 'fold';
      marginalActions = ['call'];
      principle = lateMarginalSuitedKQ
        ? 'Treat marginal suited Kings/Queens in late position against limpers as contextual—weigh flush potential against weak kickers'
        : 'Recognize that folding offsuit connectors is generally cleaner, though inexpensive late-position limping is defensible deep';
      explanation = lateMarginalSuitedKQ
        ? `On the ${pos} after ${limpers} passive limpers (~${Math.round(effBB)} BB deep), ${hand.notation} has flush potential but faces kicker domination when it flops one pair. Folding is slightly cleaner, while overlimping for 1 BB is a defensible marginal play if you stay disciplined postflop and avoid paying off with weak one-pair hands.`
        : `On the ${pos} after ${limpers} passive limpers (~${Math.round(effBB)} BB deep), folding ${hand.notation} is generally preferable because offsuit connectors lack two-card flush equity and suffer reverse implied odds multiway. Still, limping cheaply in position for 1 BB is a defensible marginal option rather than a major mistake—just check-fold cleanly when you miss or flop a weak pair.`;
      sources = ['reddit_home_vpip_2', 'reddit_home_vpip_3', 'multi_limpers_upswing'];
    } else {
      primary = 'fold';
      if (hand.isBorderlineOffsuitBroadway && isLate && table.lowSqueezeRisk) {
        marginalActions = ['call'];
      }
      if (hand.isWeakOffsuitAce) {
        principle = 'Fold weak offsuit Aces in multiway limped pots';
        explanation = `Even with ${limpers} limpers making the call look cheap, ${hand.notation} is a classic multiway trap. It rarely makes straights or flushes, and when you hit an Ace in a 4- or 5-way pot, you frequently lose a medium-to-large pot to a stronger Ace or two pair.`;
        sources = ['multi_limpers_upswing', 'multiway_preflop_upswing'];
      } else if (hand.isBorderlineOffsuitBroadway) {
        principle = 'Offsuit broadways lose value multiway and out of position';
        explanation = `${hand.notation} plays much worse in multiway limped pots from ${pos} than it looks. It gets dominated by better broadways and misses flops often. Folding is cleaner${isLate ? ', though overlimping on the Button is a marginal alternative if the blinds rarely raise' : ''}.`;
      } else {
        principle = 'Resist limping weak hands just because everyone else limped';
        explanation = `${hand.notation} does not have the high-card strength to raise ${limpers} limpers or the nut-making potential to justify overlimping from ${pos}. Folding protects your stack from tricky multiway flops.`;
      }
    }
  }

  // --- 5. BIG BLIND CHECKING / RAISING OVER LIMPERS (Section 8) ---
  else if (situation === 'bb_facing_limps' || situation === 'bb_option') {
    recommendedSizeBB = Math.min(7, 3.5 + limpers);
    sources = ['blinds_limpers_gtowizard', 'multi_limpers_upswing', 'limpers_gtowizard'];

    if (hand.isStrongValue || (limpers === 1 && hand.isSolidPlayable)) {
      primary = 'raise';
      acceptable = !hand.isPremium && limpers >= 3 ? ['check'] : [];
      principle = 'Punish limpers from the Big Blind with strong value hands';
      explanation = `You have ${hand.notation} in the Big Blind against ${limpers} limper${limpers > 1 ? 's' : ''}. Raising larger (~${recommendedSizeBB} BB) builds value against wide limping ranges instead of giving everyone a free flop.`;
    } else if (hand.isSuitedAce || hand.isSolidPlayable || (hand.pair && hand.hi >= 7)) {
      // Section 8 (Hand #35): A6s in BB vs 3 limpers -> Check preferred, Raise is a Good Alternative / Marginal (NOT likely mistake!)
      primary = 'check';
      acceptable = ['raise'];
      principle = 'Take your free flop in the Big Blind, or size up selectively with high-potential hands';
      explanation = `Because you already posted the Big Blind, checking ${hand.notation} lets you see the flop for free without inflating a multiway pot (remember, postflop you act after the Small Blind, though before the other ${Math.max(1, limpers - 1)} positions). Raising is also a reasonable alternative with a suited Ace or strong hand—just use a larger size (~${recommendedSizeBB} BB) rather than a small 2.5–3 BB raise that gives every limper an easy call.`;
    } else {
      primary = 'check';
      if (hand.isMediumPlayable) marginalActions = ['raise'];
      principle = 'Take your free flop in the Big Blind with speculative and marginal hands';
      explanation = `You have already posted the Big Blind and can see the flop for free with ${hand.notation}. Checking realizes your equity at zero extra cost without bloating a multiway pot where you act before most opponents postflop (all seats except the Small Blind).`;
    }
  }

  // --- 6. FACING A SINGLE RAISE (2-BET — Section 3: Set-Mining + All-In Guard!) ---
  else if (situation === 'facing_raise' || situation === 'bb_facing_raise') {
    sources = ['preflop_6max_upswing', 'multiway_preflop_upswing', 'pot_odds_pokerstars'];

    const raiserAction = snapshot.preflopAggressor || snapshot.lastAggressor;
    const raiserOpp = (snapshot.opponentsInHand || []).find((o) => o.seat === raiserAction?.seat);
    const raiserPfr = raiserOpp?.profile?.pfr ?? 0.06;
    const raiserIsTightPassive = raiserPfr <= 0.10;
    const callersAlready = (snapshot.streetActions || []).filter((a) => a.type === 'call').length;

    const strong3Bet =
      hand.isPremium ||
      (!raiserIsTightPassive && (hand.notation === 'TT' || hand.notation === 'AQs' || hand.notation === 'AQo' || hand.notation === 'KQs'));

    const stackToCallRatio = toCall > 0 ? snapshot.effectiveStack / toCall : 99;

    // If facing an all-in open shove that closes the action, evaluate showdown equity directly vs pot odds!
    if (ctx.allInClosesHand) {
      resolvedEquity = resolveDecisionRangeEquity(snapshot, resolvedEquity);
      const eq = resolvedEquity?.equity ?? 0;
      const eqPct = resolvedEquity?.equityPct ?? 0;
      const req = potOdds.requiredEquity;
      const reqPct = potOdds.requiredEquityPct;

      if (hand.notation === 'AA' || hand.notation === 'KK' || eq >= req + 0.03) {
        primary = 'call';
        principle = 'Compare showdown equity directly against pot odds when calling an all-in closes the action';
        explanation = `Calling ${formatMoney(toCall)} into ${formatMoney(ctx.eligibleCurrentPot)} (${potOdds.ratioLabel}, requiring ${reqPct}% equity${ctx.sidePotNote}) closes the action so you realize 100% of your showdown equity with no future bets. Against the opponent’s estimated all-in range, ${hand.notation} has ~${eqPct}% estimated equity—clearly above the ${reqPct}% needed, making a call profitable.`;
      } else if (Math.abs(eq - req) < 0.03) {
        primary = eq >= req ? 'call' : 'fold';
        acceptable = [primary === 'call' ? 'fold' : 'call'];
        closeSpot = true;
        principle = 'All-in calls near break-even pot odds are close spots';
        explanation = `Calling ${formatMoney(toCall)} requires ${reqPct}% equity (${potOdds.ratioLabel}${ctx.sidePotNote}), and ${hand.notation} has ~${eqPct}% estimated equity against the opponent’s all-in range. Because this is right near break-even, both calling and folding are defensible.`;
      } else {
        primary = 'fold';
        principle = 'Fold to an all-in when showdown equity falls below required pot odds';
        explanation = `Even though calling ${formatMoney(toCall)} closes the action, you need ${reqPct}% equity (${potOdds.ratioLabel}${ctx.sidePotNote}) while ${hand.notation} has only ~${eqPct}% estimated equity against the opponent’s estimated all-in range. Folding is the disciplined play.`;
      }
    } else if (strong3Bet) {
      if (ctx.canRaise) {
        primary = 'raise';
        recommendedSizeBB = Math.round(((snapshot.currentBet * (isLate ? 2.8 : 3.2)) / bb) * 2) / 2;
        if (!hand.isPremium) acceptable = ['call'];
        principle = '3-bet premium hands for value rather than slow-playing';
        explanation = `${hand.notation} is strong enough to reraise (3-bet) for value against an open raise.${raiserIsTightPassive ? ' Even against a tighter raiser, your premium hand wants to build the pot and avoid going multiway.' : ' Reraising charges loose callers behind and builds the pot while you are ahead.'}`;
      } else {
        // Never fall through to fold when a premium hand simply cannot legally raise (e.g. short all-in)!
        primary = 'call';
        principle = 'Always continue with premium hands when facing an all-in raise';
        explanation = `${hand.notation} is far ahead of an open-raising range. Because reraising is not legally available here, calling ${formatMoney(toCall)} is the clear value play.`;
      }
    } else if (hand.isSmallPair || (hand.pair && hand.hi <= 8)) {
      // Dedicated Set-Mining Model (Section 3 — Hand #1: 44 on BTN vs $0.25 raise + caller)
      sources = ['set_mining_pokernews', 'pot_odds_pokerstars', 'multiway_preflop_upswing'];
      const favorableSetMine =
        stackToCallRatio >= 18 &&
        toCallBB <= 5 &&
        (isLate || isBB || callersAlready >= 1) &&
        table.behindPfr <= 0.12;
      const marginalSetMine = stackToCallRatio >= 12 && toCallBB <= 6;

      if (favorableSetMine) {
        primary = 'call';
        // Crucial Section 3 fix: Folding a small pair is STILL an acceptable conservative alternative — NEVER a likely mistake!
        acceptable = ['fold'];
        principle = 'Evaluate set-mining with stack-to-call ratio, position, callers, and squeeze risk';
        explanation = `A pocket pair flops a set or better about 11.8% of the time (~7.5-to-1). Calling ${formatMoney(toCall)} with ${hand.notation} from ${pos} is reasonable here because effective stacks are deep (~${Math.round(stackToCallRatio)}× the call, well above the common 15–20× heuristic)${callersAlready ? `, ${callersAlready} other player${callersAlready > 1 ? 's have' : ' has'} already called` : ''}, and squeeze risk behind is low (${table.behindCount} passive player${table.behindCount === 1 ? '' : 's'} left). That said, the 15–20× guideline is a heuristic—not a guarantee of profit, since you can still fail to get paid or lose after flopping a set—so folding conservatively is also a reasonable alternative. With shallower stacks, a larger raise, or aggressive squeezers behind, folding becomes clearly preferable.`;
      } else if (marginalSetMine) {
        primary = 'fold';
        acceptable = ['call'];
        closeSpot = true;
        principle = 'Set-mining is borderline when stack depth, position, or squeeze risk is marginal';
        explanation = `Pocket pairs flop a set ~11.8% of the time, and with ~${Math.round(stackToCallRatio)}× the call in effective stacks from ${pos}, this is a borderline set-mining spot. Both folding and calling are defensible depending on how reliably the raiser will pay off a set—if the raise were smaller or stacks deeper (20×+), calling would become more attractive.`;
      } else {
        primary = 'fold';
        principle = 'Fold small pocket pairs when effective stacks are too shallow to set-mine';
        explanation = `Because a pocket pair only flops a set ~11.8% of the time, calling ${formatMoney(toCall)} with only ~${Math.round(stackToCallRatio)}× the call in effective stacks falls well below the 15–20× set-mining heuristic. Folding preserves your stack for better spots.`;
      }
    } else {
      const solidCall =
        hand.isStrongValue ||
        hand.isSolidPlayable ||
        (isBB && toCallBB <= 3.5 && (hand.isMediumPlayable || hand.isSuitedConnector || hand.isSuitedAce)) ||
        (isLate && toCallBB <= 3.5 && (hand.isSuitedAce || (hand.isSuitedConnector && effBB >= 75 && callersAlready >= 1) || (isBTN && effBB >= 60 && (hand.notation === 'T9s' || hand.notation === '98s' || hand.notation === '87s'))));

      if (solidCall) {
        primary = 'call';
        if (isBB) {
          principle = 'Defend the Big Blind selectively when pot odds and playability align';
          explanation = `You already have 1 BB invested and face ${formatMoney(toCall)} more (${potOdds.ratioLabel}, ${potOdds.requiredEquityPct}% immediate pot odds). ${hand.notation} has enough playability to defend here—though keep in mind raw preflop equity is harder to realize out of position in multiway pots.`;
        } else {
          if (hand.isBorderlineOffsuitBroadway || (raiserIsTightPassive && !hand.isStrongValue)) {
            acceptable = ['fold'];
            closeSpot = true;
          }
          principle = 'Call raises with hands that play well against the raiser’s range';
          explanation = `${hand.notation} has solid playability to call from ${pos} against a ${toCallBB.toFixed(1)} BB raise.${raiserIsTightPassive ? ' Because this opponent raises rarely, their range is much stronger than a limper’s—folding marginal hands is also reasonable.' : ''}`;
        }
      } else {
        primary = 'fold';
        principle = 'Respect raises — especially from passive opponents — and fold dominated hands';
        explanation = `${hand.notation} is too weak or too easily dominated facing a ${toCallBB.toFixed(1)} BB raise from ${raiserOpp?.name || 'an opponent'}${raiserIsTightPassive ? ' (who rarely raises without a strong hand)' : ''}. Folding avoids tough postflop spots with reverse implied odds.`;
      }
    }
  }

  // --- 7. FACING A RERAISE (3-BET, 4-BET, 5-BET, 6-BET+ & ALL-INS) ---
  else if (situation === 'facing_reraise') {
    sources = ['preflop_6max_upswing', 'pot_odds_pokerstars', 'passive_tables_upswing'];
    resolvedEquity = resolveDecisionRangeEquity(snapshot, resolvedEquity);

    const betLabel = formatBetLevel(betLevel);
    const nextBetLabel = formatBetLevel(betLevel + 1);
    const eq = resolvedEquity?.equity ?? 0;
    const eqPct = resolvedEquity?.equityPct ?? 0;
    const req = potOdds.requiredEquity;
    const reqPct = potOdds.requiredEquityPct;
    const aggAction = snapshot.lastAggressor || snapshot.preflopAggressor;
    const aggOpp = (snapshot.opponentsInHand || []).find((o) => o.seat === aggAction?.seat);
    const aggIsPassive = (aggOpp?.profile?.pfr ?? table.avgPfr) <= 0.10;
    const rangeDesc =
      betLevel >= 5
        ? 'a narrow 5-bet+ range (heavily weighted toward KK+, QQ, AK)'
        : betLevel === 4
          ? 'a tight 4-bet range (QQ+, JJ, AK)'
          : 'a strong 3-bet range (TT+/JJ+, AQ+/AK)';

    // A) All-in call that closes the action: compare showdown equity DIRECTLY against effective pot odds!
    // Generic conservative rules must NEVER override a mathematically profitable closing all-in call.
    if (ctx.allInClosesHand) {
      if (hand.notation === 'AA') {
        primary = 'call';
        principle = 'Never fold Pocket Aces facing a preflop all-in';
        explanation = `You hold AA—the strongest starting hand in Texas Hold’em—facing an all-in ${betLabel} for ${formatMoney(toCall)} into ${formatMoney(ctx.eligibleCurrentPot)} (${potOdds.ratioLabel}, requiring only ${reqPct}% equity${ctx.sidePotNote}). Against ${rangeDesc}, AA has ~${eqPct}% estimated equity and actively benefits when opponents put chips in with weaker premiums like KK, QQ, JJ, and AK. Calling is mandatory.`;
      } else if (hand.notation === 'KK') {
        primary = 'call';
        principle = 'Call all-ins with Pocket Kings when heavily favored against a premium range';
        explanation = `Calling ${formatMoney(toCall)} into ${formatMoney(ctx.eligibleCurrentPot)} (${potOdds.ratioLabel}, requiring ${reqPct}% equity${ctx.sidePotNote}) closes the action so you realize 100% of your showdown equity. Against ${rangeDesc}, KK has ~${eqPct}% estimated equity—trailing only AA while dominating QQ, JJ, and AK—making calling clearly profitable.`;
      } else if (eq >= req + 0.03) {
        primary = 'call';
        principle = 'Compare estimated showdown equity directly against pot odds on action-closing all-in calls';
        explanation = `Calling ${formatMoney(toCall)} into ${formatMoney(ctx.eligibleCurrentPot)} (${potOdds.ratioLabel}, requiring ${reqPct}% equity${ctx.sidePotNote}) closes the action, meaning you see all five board cards and realize 100% of your showdown equity with no future betting. Against ${rangeDesc}, ${hand.notation} has ~${eqPct}% estimated equity—clearly above the ${reqPct}% needed. Calling is mathematically profitable even against a strong opponent range.`;
      } else if (Math.abs(eq - req) < 0.03) {
        primary = eq >= req ? 'call' : 'fold';
        acceptable = [primary === 'call' ? 'fold' : 'call'];
        closeSpot = true;
        principle = 'Treat action-closing all-in calls right near break-even pot odds as close decisions';
        explanation = `Calling ${formatMoney(toCall)} into ${formatMoney(ctx.eligibleCurrentPot)} requires ${reqPct}% equity (${potOdds.ratioLabel}${ctx.sidePotNote}), and ${hand.notation} has ~${eqPct}% estimated equity against ${rangeDesc}. Because estimated showdown equity sits right next to the break-even threshold, both calling and folding are reasonable.`;
      } else {
        primary = 'fold';
        principle = 'Fold to a closing all-in when showdown equity falls below required pot odds';
        explanation = `Calling ${formatMoney(toCall)} into ${formatMoney(ctx.eligibleCurrentPot)} requires ${reqPct}% equity (${potOdds.ratioLabel}${ctx.sidePotNote}). Even though calling closes the action, ${hand.notation} has only ~${eqPct}% estimated equity against ${rangeDesc}, making a disciplined fold the best play.`;
      }
    }
    // B) Pocket Aces facing any 3-bet / 4-bet / 5-bet+ (action still open or non-closing all-in)
    else if (hand.notation === 'AA') {
      if (ctx.canRaise) {
        primary = 'raise';
        if (betLevel === 3) acceptable = ['call'];
        principle = 'Maximize value with Pocket Aces against preflop aggression';
        explanation = `You hold AA facing a ${betLabel} (~${eqPct}% estimated equity against ${rangeDesc}). Opponent aggression is a huge advantage for AA because opponents will commit chips with weaker premiums (KK, QQ, JJ, AK). Putting in a ${nextBetLabel} (or moving all-in) builds maximum value.${betLevel === 3 ? ' Calling to trap is only an occasional alternative.' : ''}`;
      } else {
        primary = 'call';
        principle = 'Never fold Pocket Aces facing a preflop reraise';
        explanation = `You hold AA—the #1 starting hand in Hold’em (~${eqPct}% estimated equity vs ${rangeDesc}, requiring only ${reqPct}% pot odds${ctx.sidePotNote}). Aggression from weaker premiums (KK, QQ, JJ, AK) is exactly what AA wants. Calling is mandatory.`;
      }
    }
    // C) Pocket Kings facing a 3-bet / 4-bet / 5-bet+
    else if (hand.notation === 'KK') {
      if (ctx.canRaise) {
        primary = 'raise';
        acceptable = ['call'];
        principle = 'Play Pocket Kings aggressively for value against 3-bets and 4-bets';
        explanation = `KK is a big favorite (~${eqPct}% estimated equity) against ${rangeDesc}, losing only to AA while dominating QQ, JJ, and AK. Do not fold KK just because a passive player reraises—putting in a ${nextBetLabel} (or calling to keep worse hands in) is strongly profitable.`;
      } else {
        primary = 'call';
        principle = 'Continue with Pocket Kings when ahead of the opponent’s reraising range';
        explanation = `Facing a ${betLabel} where reraising is unavailable, KK has ~${eqPct}% estimated equity against ${rangeDesc} vs ${reqPct}% required pot odds (${potOdds.ratioLabel}${ctx.sidePotNote}). Calling is clearly profitable.`;
      }
    }
    // D) Pocket Queens facing a 3-bet / 4-bet / 5-bet+
    else if (hand.notation === 'QQ') {
      if (betLevel === 3) {
        const strengthPhrase = eqPct >= 52 ? 'ahead of' : 'competitive with';
        if (ctx.canRaise) {
          primary = aggIsPassive ? 'call' : 'raise';
          acceptable = [primary === 'call' ? 'raise' : 'call'];
          closeSpot = true;
          principle = 'Continue with Pocket Queens against 3-bets, adjusting aggression to opponent tightness';
          explanation = `QQ is ${strengthPhrase} ${rangeDesc} (~${eqPct}% estimated equity). ${aggIsPassive ? 'Against a passive opponent whose 3-bet skews tight, calling keeps worse hands in and controls variance, while 4-betting for value is also a strong alternative.' : '4-betting for value builds the pot against weaker premiums and draws, while calling in control is a solid alternative.'}`;
        } else {
          primary = 'call';
          principle = 'Continue with Pocket Queens against a 3-bet';
          explanation = `Facing a 3-bet (${potOdds.ratioLabel}, needing ${reqPct}% equity${ctx.sidePotNote}), QQ has ~${eqPct}% estimated equity against ${rangeDesc}, making a call clearly preferable.`;
        }
      } else {
        // Facing a 4-bet or 5-bet+ with QQ: compare narrowed equity against pot odds & passive 5-bet tightness (Hand #50 Preflop!)
        const isPassiveFiveBet = betLevel >= 5 && aggIsPassive;
        if (isPassiveFiveBet && eq < req + 0.04) {
          primary = 'fold';
          acceptable = eq >= req - 0.06 ? ['call'] : [];
          if (!acceptable.includes('call') && eq >= req - 0.12) marginalActions = ['call'];
          closeSpot = acceptable.includes('call');
          principle = 'Do not automatically stack off with QQ against a passive player’s 5-bet';
          explanation = `Against an opponent with ~${Math.round((aggOpp?.profile?.pfr ?? table.avgPfr) * 100)}% PFR putting in a ${betLabel}, their range is heavily concentrated on AA, KK, and AKs. QQ holds only ~${eqPct}% estimated equity against that range versus ${reqPct}% required pot odds (${potOdds.ratioLabel}${ctx.sidePotNote}), with remaining commitment risk. Folding is disciplined here${acceptable.includes('call') ? ', though calling remains a reasonable alternative if they can widen to JJ or AKo' : ''}.`;
        } else if (eq >= req + 0.05) {
          primary = 'call';
          if (ctx.canRaise && betLevel === 4) acceptable = ['raise'];
          else if (isPassiveFiveBet) acceptable = ['fold'];
          closeSpot = isPassiveFiveBet;
          principle = 'Weigh Pocket Queens’ equity against pot odds and opponent tightness in 4-bet and 5-bet pots';
          explanation = `Facing a ${betLabel} (${potOdds.ratioLabel}, requiring ${reqPct}% equity${ctx.sidePotNote}), QQ has ~${eqPct}% estimated equity against ${rangeDesc}. Because pot odds are favorable relative to your equity, calling is reasonable${isPassiveFiveBet ? '—though folding conservatively is also defensible against an ultra-tight passive 5-bettor' : acceptable.includes('raise') ? ' (5-betting is an aggressive alternative)' : ''}.`;
        } else if (eq >= req - 0.04) {
          primary = 'call';
          acceptable = ['fold'];
          closeSpot = true;
          principle = 'Pocket Queens faces a close decision against deep, narrow 4-bet/5-bet ranges';
          explanation = `Against ${rangeDesc}, QQ has ~${eqPct}% estimated equity compared to ${reqPct}% required pot odds (${potOdds.ratioLabel}${ctx.sidePotNote}). Both calling and folding are reasonable here—calling is stronger when pot odds are favorable or the opponent can have JJ/AK, while folding gains merit when deep against an ultra-tight passive player.`;
        } else {
          primary = 'fold';
          acceptable = ['call'];
          closeSpot = true;
          principle = 'Consider folding QQ when deep pot odds fall short against an ultra-tight 5-bet range';
          explanation = `Facing a heavy ${betLabel} requiring ${reqPct}% equity (${potOdds.ratioLabel}${ctx.sidePotNote}), QQ’s ~${eqPct}% estimated equity against ${rangeDesc} falls short of the price. Folding is defensible here, though calling remains a reasonable alternative if your opponent can ever widen to JJ or bluff.`;
        }
      }
    }
    // E) AKs / AKo facing a 3-bet / 4-bet / 5-bet+
    else if (hand.notation === 'AKs' || hand.notation === 'AKo') {
      if (betLevel === 3) {
        if (ctx.canRaise) {
          primary = hand.suited && !aggIsPassive ? 'raise' : 'call';
          acceptable = [primary === 'call' ? 'raise' : 'call'];
          closeSpot = true;
          principle = 'Continue with Ace-King against 3-bets using strong equity and AA/KK blockers';
          explanation = `${hand.notation} blocks combinations of AA and KK and carries ~${eqPct}% estimated equity against ${rangeDesc}. Both calling and 4-betting are strong lines depending on whether you want to keep weaker hands in or build the pot preflop.`;
        } else {
          primary = 'call';
          principle = 'Continue with Ace-King against a 3-bet';
          explanation = `With ~${eqPct}% estimated equity against ${rangeDesc} (and blockers to AA/KK) compared to ${reqPct}% required pot odds (${potOdds.ratioLabel}${ctx.sidePotNote}), calling with ${hand.notation} is clearly profitable.`;
        }
      } else {
        if (eq >= req + 0.04) {
          primary = 'call';
          if (ctx.canRaise && hand.suited && betLevel === 4) acceptable = ['raise'];
          principle = 'Evaluate Ace-King against 4-bets and 5-bets using pot odds and blockers';
          explanation = `${hand.notation} blocks AA and KK and holds ~${eqPct}% estimated equity against ${rangeDesc}, clearing the ${reqPct}% pot odds required (${potOdds.ratioLabel}${ctx.sidePotNote}). Calling is preferred here.`;
        } else if (eq >= req - 0.04) {
          primary = 'call';
          acceptable = ['fold'];
          closeSpot = true;
          principle = 'Ace-King is a close equity-vs-odds decision facing heavy 4-bets and 5-bets';
          explanation = `Even though ${hand.notation} blocks AA and KK, its ~${eqPct}% estimated equity against ${rangeDesc} sits close to the ${reqPct}% pot odds required (${potOdds.ratioLabel}${ctx.sidePotNote}). Both calling and folding are reasonable depending on how narrow you judge the opponent’s range.`;
        } else {
          primary = 'fold';
          marginalActions = ['call'];
          principle = 'Fold Ace-King to deep, ultra-tight 5-bets when pot odds do not cover your equity';
          explanation = `Facing a large ${betLabel} requiring ${reqPct}% equity (${potOdds.ratioLabel}${ctx.sidePotNote}), ${hand.notation} has ~${eqPct}% estimated equity against ${rangeDesc}. Even with AA/KK blockers, folding is disciplined when you are deep and need significantly more equity than you hold.`;
        }
      }
    }
    // F) Small pocket pairs facing a 3-bet+ (Section 10 — Hand #34: 44 facing a 3-bet!)
    else if (hand.isSmallPair || (hand.pair && hand.hi <= 7)) {
      const stackToCall = toCall > 0 ? (snapshot.effectiveStack || 0) / toCall : 0;
      const canSetMine3Bet = betLevel === 3 && stackToCall >= 18 && !ctx.facingAllIn && (isLate || table.behindCount === 0);
      if (canSetMine3Bet) {
        primary = 'fold';
        acceptable = ['call'];
        closeSpot = true;
        principle = 'Set-mining against a 3-bet requires deep stacks (~18–20× the call) and discipline when you miss';
        explanation = `Calling a 3-bet with ${hand.notation} requires hitting a set (~11.8% of flops) to overcome ${rangeDesc}. With ~${Math.round(stackToCall)}× the call in effective stacks, calling to set-mine is a borderline alternative alongside folding—just be prepared to check-fold cleanly when you miss rather than forcing postflop bluffs.`;
        sources = ['set_mining_pokernews', 'preflop_6max_upswing'];
      } else {
        primary = 'fold';
        if (betLevel === 3 && stackToCall >= 13 && eq >= req) marginalActions = ['call'];
        principle = 'Fold small pocket pairs against large 3-bets when effective stacks cannot support set-mining';
        explanation = `Pocket pairs flop a set only ~11.8% of the time. Facing a ${betLabel} for ${formatMoney(toCall)} with only ~${Math.round(stackToCall)}× the call in effective stacks falls short of the 15–20× set-mining guideline, and ${hand.notation} (~${eqPct}% raw equity vs ${rangeDesc}) struggles to realize equity postflop against overpairs without hitting a set. Folding saves chips and avoids getting trapped into bluffing when you miss.`;
        sources = ['set_mining_pokernews', 'preflop_6max_upswing'];
      }
    }
    // G) Other hands (JJ, TT, AQs, etc.) — ALWAYS check pot-odds / equity guard first!
    else {
      const clearlyProfitableOdds = eq >= req + 0.06 && (ctx.facingAllIn || toCall <= ctx.eligibleCurrentPot * 0.25);
      const continue3Bet = betLevel === 3 && (hand.notation === 'JJ' || hand.notation === 'TT' || hand.notation === 'AQs');

      if (clearlyProfitableOdds) {
        primary = 'call';
        acceptable = ctx.facingAllIn ? [] : ['fold'];
        const dominationWarn =
          !ctx.facingAllIn && aggIsPassive && (hand.isOffsuitBroadway || hand.notation === 'KQs' || hand.notation === 'AJs' || hand.notation === 'KJs')
            ? ` However, be acutely aware of domination risk and future stack commitment: against a passive player’s rare 3-bet (${rangeDesc}), ${hand.notation} is frequently dominated by AK, AQ, KK, or QQ, so flopping top pair can put you in expensive multi-street spots. Folding conservatively is also reasonable if you expect heavy postflop pressure.`
            : '';
        principle = dominationWarn
          ? 'Weigh favorable multiway 3-bet pot odds against domination risk and future stack commitment'
          : 'Do not fold hands whose estimated equity clearly exceeds favorable pot odds';
        explanation = `Against ${rangeDesc}, you need ${reqPct}% immediate equity to call ${formatMoney(toCall)} into ${formatMoney(ctx.eligibleCurrentPot)} (${potOdds.ratioLabel}${ctx.sidePotNote}), while ${hand.notation} carries ~${eqPct}% estimated raw equity.${dominationWarn || ' Folding here would give up too much pot equity for the price.'}`;
      } else if (continue3Bet && eq >= req - 0.03) {
        primary = 'call';
        acceptable = hand.notation === 'TT' ? ['fold'] : (ctx.canRaise ? ['raise', 'fold'] : ['fold']);
        principle = 'Defend strong hands selectively against 3-bets';
        explanation = `${hand.notation} has ~${eqPct}% estimated equity against ${rangeDesc} (${potOdds.ratioLabel}, ${reqPct}% immediate pot odds). Calling in control is reasonable, though folding conservatively is also acceptable against a very tight passive 3-bettor.`;
      } else {
        primary = 'fold';
        if (eq >= req && !ctx.facingAllIn) {
          marginalActions = ['call'];
        }
        principle = `Fold non-premium hands against a ${betLabel} when equity, domination risk, and playability fall short`;
        const isDominatedBroadway3Bet = aggIsPassive && (hand.isOffsuitBroadway || hand.notation === 'KQs' || hand.notation === 'AJs' || hand.notation === 'KJs');
        const realizationNote =
          eq >= req
            ? isDominatedBroadway3Bet
              ? ` Although favorable multiway pot odds (${potOdds.ratioLabel}, ${reqPct}% needed vs ~${eqPct}% raw equity) make calling defensible on price alone, ${hand.notation} faces severe domination risk against a passive player’s tight ${betLabel} range (AK, AQ, KK, QQ) and heavy future stack commitment whenever you flop top pair.`
              : ` Although raw preflop equity (~${eqPct}%) is near the immediate ${reqPct}% price, non-premium hands struggle to realize that equity across future betting rounds against a tight ${betLabel} range.`
            : ` With only ~${eqPct}% estimated equity against ${rangeDesc} compared to ${reqPct}% required pot odds (${potOdds.ratioLabel}${ctx.sidePotNote}), calling is unprofitable${isDominatedBroadway3Bet ? ' and carries heavy domination risk and future stack commitment' : ''}.`;
        explanation = `A ${betLabel} at a casual loose-passive table heavily represents ${rangeDesc}.${realizationNote} Folding ${hand.notation} preserves your stack for stronger spots.`;
      }
    }
  }

  return {
    situation,
    hand,
    primary,
    acceptable,
    marginalActions,
    recommendedSizeBB,
    betLevel,
    facingAllIn: ctx.facingAllIn,
    allInClosesHand: ctx.allInClosesHand,
    resolvedEquity,
    principle,
    explanation,
    sources,
    closeSpot,
    potOdds,
    table
  };
}

function loRank(hand) {
  return hand.lo;
}

function evaluatePreflopDecision(snapshot, rangeEquity) {
  const rec = recommendPreflopStrategy(snapshot, { rangeEquity });
  const finalRangeEquity = rec.resolvedEquity || rangeEquity;
  const chosenRaw = snapshot.chosenAction?.type || 'fold';
  const chosen = normalizeActionGroup(chosenRaw);
  const bb = snapshot.bigBlind || 10;
  const limpers = snapshot.limpersBefore || 0;

  let assessment = 'good';
  const mistakeTags = [];
  let sizingNote = '';
  let hasSizingIssue = false;
  const wager = getEffectiveWager(snapshot);

  // Evaluate raise sizing whenever Hero chose to raise (Section 9), using EFFECTIVE contestable amount!
  if (chosen === 'raise' && snapshot.chosenAction?.toAmount) {
    const effectiveTo = wager.effectiveWagerTo || snapshot.chosenAction.toAmount;
    const heroBB = effectiveTo / bb;
    const nominalNote = wager.hasUncallableExcess
      ? ` (Effective raise was ${formatMoney(effectiveTo)} rather than the nominal ${formatMoney(wager.nominalWagerTo)} shove, since ${formatMoney(wager.uncallableExcess)} exceeded the largest opponent stack and could not be called.)`
      : '';
    if (limpers >= 2 && heroBB <= 3.2) {
      hasSizingIssue = true;
      sizingNote = ` Sizing note: raising to only ${heroBB.toFixed(1)} BB (${formatMoney(effectiveTo)}) over ${limpers} limpers gives everyone an attractive calling price and rarely isolates—when raising here, sizing larger (~${rec.recommendedSizeBB || Math.min(7, 3 + limpers)} BB) works better for value/isolation, otherwise calling or checking is often preferable.${nominalNote}`;
    } else if (rec.recommendedSizeBB && heroBB > Math.max(rec.recommendedSizeBB * 2.3, 10) && !rec.hand.isPremium) {
      hasSizingIssue = true;
      sizingNote = ` Sizing note: ${heroBB.toFixed(1)} BB (${formatMoney(effectiveTo)}) is oversized for a non-premium hand, risking too many chips when called by stronger hands.${nominalNote}`;
    } else if (nominalNote) {
      sizingNote = nominalNote;
    }
  }

  if (chosen === rec.primary) {
    assessment = hasSizingIssue ? 'reasonable' : 'good';
  } else if (rec.acceptable.includes(chosen)) {
    assessment = hasSizingIssue ? 'marginal' : rec.closeSpot ? 'uncertain' : 'reasonable';
  } else if (rec.marginalActions.includes(chosen)) {
    assessment = 'marginal';
  } else {
    // Classify genuine mistakes cleanly (distinguishing open-limping vs overlimping!)
    if (chosen === 'call' && rec.primary === 'raise' && rec.situation === 'unopened') {
      assessment = 'likely_mistake';
      mistakeTags.push('open_limp');
    } else if (chosen === 'call' && rec.primary === 'fold') {
      // Section 7 / Item 1: Distinguish minor inexpensive 1-BB limps from substantial strategic errors;
      // reserve significant_mistake for genuinely poor disconnected trash (72o, J3o, Q4o) or dominated weak offsuit Aces (A6o, early A9o)!
      const isDisconnectedTrash = !rec.hand.suited && !rec.hand.pair && !rec.hand.isOffsuitConnector && rec.hand.gap >= 3 && rec.hand.hi <= 12 && rec.hand.lo <= 6;
      const cheapMinorLimp =
        chosenRaw === 'limp' &&
        (snapshot.toCall || 0) <= bb &&
        rec.table.isLoosePassiveTable &&
        !rec.hand.isWeakOffsuitAce &&
        !isDisconnectedTrash &&
        !(snapshot.heroPosition === 'UTG' && (rec.hand.isDominatedOffsuitAce || rec.hand.isOffsuitConnector));
      assessment = cheapMinorLimp
        ? 'likely_mistake'
        : rec.hand.isWeakOffsuitAce || rec.hand.tier === 'trash'
          ? 'significant_mistake'
          : 'likely_mistake';
      // Item 5: Do NOT double-count preflop limps as `incorrect_call` — reserve `incorrect_call` for actual calls facing raises/bets!
      if (chosenRaw === 'limp') {
        mistakeTags.push(limpers === 0 ? 'open_limp' : 'overlimp_mistake', 'loose_preflop');
      } else {
        mistakeTags.push('incorrect_call', 'loose_preflop');
      }
    } else if (chosen === 'raise' && rec.primary === 'fold') {
      assessment = rec.hand.tier === 'trash' || rec.hand.isOffsuitConnector ? 'significant_mistake' : 'likely_mistake';
      mistakeTags.push('loose_preflop', 'unnecessary_bluff');
    } else if (chosen === 'fold' && rec.primary === 'raise') {
      assessment = rec.hand.isPremium || rec.hand.isStrongValue ? 'significant_mistake' : 'likely_mistake';
      mistakeTags.push('incorrect_fold');
    } else if (chosen === 'fold' && (rec.primary === 'call' || rec.primary === 'check')) {
      const massiveEquityFold =
        rec.allInClosesHand &&
        finalRangeEquity &&
        finalRangeEquity.equity >= rec.potOdds.requiredEquity + 0.12;
      assessment = rec.primary === 'check' || rec.hand.isPremium || massiveEquityFold ? 'significant_mistake' : 'likely_mistake';
      mistakeTags.push('incorrect_fold');
    } else if (chosen === 'call' && rec.primary === 'raise') {
      assessment = rec.hand.isPremium || rec.hand.isStrongValue ? 'likely_mistake' : 'marginal';
      mistakeTags.push('missed_value');
      if (limpers > 0 && (chosenRaw === 'limp' || chosenRaw === 'call')) {
        mistakeTags.push('overlimp_mistake');
      }
    } else if (chosen === 'check' && rec.primary === 'raise') {
      assessment = rec.hand.isPremium || rec.hand.isStrongValue ? 'likely_mistake' : 'marginal';
      mistakeTags.push('missed_value');
    } else if (chosen === 'raise' && (rec.primary === 'call' || rec.primary === 'check')) {
      assessment = 'marginal';
    } else {
      assessment = 'likely_mistake';
    }
  }

  const heroMaxTotal =
    snapshot.heroStack !== undefined
      ? snapshot.heroStack + (snapshot.heroCurrentBet || 0)
      : Infinity;
  const maxLegalRaiseTo = Math.min(
    heroMaxTotal,
    wager.maxOpponentRemaining > 0 ? wager.maxOpponentRemaining : Infinity
  );
  const chosenLabel = formatChosenAction(snapshot.chosenAction, wager);
  const preflopLabelOpts = { situation: rec.situation, toCall: snapshot.toCall || bb };
  const recLabel = formatRecommendedAction(rec.primary, rec.recommendedSizeBB, bb, maxLegalRaiseTo, preflopLabelOpts);
  const altLabels = rec.acceptable.map((a) => formatRecommendedAction(a, rec.recommendedSizeBB, bb, maxLegalRaiseTo, preflopLabelOpts));
  const marginalLabels = (rec.marginalActions || []).map((a) => formatRecommendedAction(a, rec.recommendedSizeBB, bb, maxLegalRaiseTo, preflopLabelOpts));

  let feedbackTail = '';
  if (assessment === 'good') {
    feedbackTail = `Your ${chosenLabel.toLowerCase()} is the preferred line in this spot.`;
  } else if (assessment === 'reasonable' || assessment === 'uncertain') {
    feedbackTail = `Your ${chosenLabel.toLowerCase()} is a good alternative here alongside ${recLabel.toLowerCase()}.`;
  } else if (assessment === 'marginal') {
    feedbackTail = `Your ${chosenLabel.toLowerCase()} is playable but marginal compared to ${recLabel.toLowerCase()}.`;
  } else if (mistakeTags.includes('open_limp') && rec.situation === 'unopened') {
    feedbackTail = `Open-limping with ${rec.hand.notation} gives up initiative and invites cheap multiway flops—raising or folding is much stronger.`;
  } else if (mistakeTags.includes('overlimp_mistake') && rec.primary === 'raise') {
    feedbackTail = `Overlimping with a strong hand like ${rec.hand.notation} misses clear value against wide limping ranges—save overlimping for speculative hands like small pairs and suited connectors.`;
  } else if (chosen === 'fold' && rec.primary === 'check') {
    feedbackTail = 'Never fold when checking is free!';
  } else {
    feedbackTail = `Instead of ${chosenLabel.toLowerCase()}, ${recLabel.toLowerCase()} is generally preferable here.`;
  }

  // Section 16: do not display misleading "pot odds to call the big blind" on unopened pots
  const includePotOdds = rec.situation !== 'unopened';

  return {
    decisionIndex: snapshot.decisionIndex,
    street: 'preflop',
    heroPosition: snapshot.heroPosition,
    heroCards: snapshot.heroCards,
    board: [],
    pot: snapshot.pot,
    toCall: snapshot.toCall,
    chosenAction: snapshot.chosenAction,
    chosenLabel,
    recommendedAction: rec.primary,
    recommendedLabel: recLabel,
    acceptableActions: rec.acceptable,
    acceptableLabels: altLabels,
    marginalActions: rec.marginalActions,
    marginalLabels,
    assessment,
    assessmentMeta: ASSESSMENT_META[assessment],
    mistakeTags,
    principle: rec.principle,
    explanation: `${rec.explanation}${sizingNote} ${feedbackTail}`.trim(),
    situationLabel: formatPreflopSituation(rec.situation, snapshot.limpersBefore, rec.betLevel, rec.facingAllIn),
    handCategory: rec.hand.category,
    handNotation: rec.hand.notation,
    stats: {
      potOdds: includePotOdds ? rec.potOdds : null,
      effectiveStackBB: Number(((snapshot.effectiveStack || 0) / bb).toFixed(1)),
      spr: snapshot.spr,
      rangeEquity: finalRangeEquity
    },
    sources: getSources(rec.sources),
    engineNote: 'Heuristic training recommendation (not a solved GTO output).'
  };
}

/* ============================================================================
 * POSTFLOP COACHING ENGINE
 * ========================================================================== */

/**
 * Describes ONLY the stronger hands that genuinely beat Hero's made hand on this
 * exact board texture (Section 13: never say a flush loses to "two pair or better"!).
 */
function describeStrongerPossibleHands(made, tex) {
  if (made.category === 6) {
    if (made.subType === 'vulnerable_board_trips_full_house') {
      return 'higher full houses (from higher pocket pairs) or four of a kind';
    }
    return 'higher full houses or four of a kind';
  }
  if (made.category === 5) {
    // Hero has a Flush (beats high card, pair, two pair, trips, straight!)
    if (made.subType === 'nut_flush') {
      return tex.isPaired ? 'full houses or four of a kind' : 'only a straight flush';
    }
    if (tex.isPaired) return 'higher flushes, full houses, or quads';
    return 'higher flushes (or a straight flush if connected)';
  }
  if (made.category === 4) {
    const threats = ['higher straights'];
    if (tex.flushPossible) threats.push('flushes');
    if (tex.isPaired) threats.push('full houses');
    return threats.join(', ');
  }
  if (made.category === 3) {
    const threats = ['higher sets/trips'];
    if (tex.straightPossible) threats.push('straights');
    if (tex.flushPossible) threats.push('flushes');
    if (tex.isPaired) threats.push('full houses');
    return threats.join(', ');
  }
  if (made.category === 2) {
    const threats = ['higher two pair', 'sets/trips'];
    if (tex.straightPossible) threats.push('straights');
    if (tex.flushPossible) threats.push('flushes');
    if (tex.isPaired) threats.push('full houses');
    return threats.join(', ');
  }
  // One pair or high card
  const threats = ['better pairs/kickers', 'two pair', 'sets'];
  if (tex.straightPossible) threats.push('straights');
  if (tex.flushPossible) threats.push('flushes');
  return threats.join(', ');
}

function evaluatePostflopDecision(snapshot, rangeEquity) {
  const made = classifyMadeHand(snapshot.heroCards, snapshot.board);
  const drawInfo = analyzeDraws(snapshot.heroCards, snapshot.board);
  const tex = analyzeBoardTexture(snapshot.board);
  const ctx = getAllInAndPotContext(snapshot);
  const potOdds = ctx.potOdds;
  let resolvedEquity = rangeEquity;
  const table = summarizeTableTendencies(snapshot);
  const opps = snapshot.activeOpponentCount || 1;
  const isMultiway = opps >= 2;
  const isVeryMultiway = opps >= 3;
  const isRiver = snapshot.street === 'river';
  const facingBet = ctx.effectiveToCall > 0;

  // Section 15: Accurate bet-size percentage relative to pot IMMEDIATELY BEFORE the bet!
  const streetActions = snapshot.streetActions || [];
  const streetAggressors = streetActions.filter((a) =>
    ['bet', 'raise', 'reraise', 'allin_bet', 'allin_raise'].includes(a.type)
  );
  const facingRaisePostflop = facingBet && streetAggressors.length >= 2;
  const firstAgg = streetAggressors[0] || null;
  const lastAgg = streetAggressors[streetAggressors.length - 1] || null;

  let originalBetPct = snapshot.originalBetPctOfPot || 0;
  let potBeforeBet = snapshot.potBeforeOriginalBet || Math.max(1, snapshot.pot - snapshot.toCall);
  if (!originalBetPct && facingBet) {
    const firstBetAmt = firstAgg?.toAmount || firstAgg?.amount || snapshot.toCall;
    // Subtract all money added on this street if potBefore wasn't recorded on curated drill
    const streetTotalAdded = streetActions.reduce((s, a) => s + (a.amount || 0), 0);
    potBeforeBet = firstAgg?.potBefore ?? Math.max(1, snapshot.pot - Math.max(snapshot.toCall, streetTotalAdded));
    originalBetPct = Number(((firstBetAmt / potBeforeBet) * 100).toFixed(1));
  }
  const betPctOfPot = facingBet ? originalBetPct / 100 : 0;
  const lastAggIsAllIn = Boolean(lastAgg && (lastAgg.type === 'allin_bet' || lastAgg.type === 'allin_raise' || lastAgg.isAllIn));

  const betDescriptor = !facingBet
    ? ''
    : facingRaisePostflop
      ? `${lastAggIsAllIn ? 'an all-in raise' : 'a raise'} to ${formatMoney(snapshot.currentBet)}`
      : `${lastAggIsAllIn ? 'an all-in bet' : `a ${Math.round(originalBetPct)}% pot bet`} (${formatMoney(firstAgg?.toAmount || snapshot.toCall)} into ${formatMoney(potBeforeBet)})`;

  // Identify aggressor tendencies, callers, and cross-street multiway pressure (Sections 1–4)
  const aggSeat = snapshot.lastAggressor?.seat;
  const aggOpp = (snapshot.opponentsInHand || []).find((o) => o.seat === aggSeat);
  const aggIsPassive = aggOpp
    ? (aggOpp.profile?.postflopAggression ?? 0.3) <= 0.30 && (aggOpp.profile?.bluffFreq ?? 0.1) <= 0.12
    : table.avgPostflopAgg <= 0.32;
  const callersOfBet = facingBet
    ? (snapshot.streetCallersAfterLastAgg ?? streetActions.filter((a) => a.type === 'call').length)
    : 0;
  const playersBehindCount = (snapshot.playersLeftToAct || []).filter((p) => p.seat !== snapshot.heroSeat).length;
  const allOppsList = snapshot.opponentsInHand || [];
  const allInOppsList = allOppsList.filter((o) => o.allIn);
  const callableOppsList = allOppsList.filter((o) => !o.allIn);
  const activeAllInOpps = snapshot.opponentsAllInCount !== undefined
    ? snapshot.opponentsAllInCount
    : allInOppsList.length;
  const callableOppsCount = snapshot.opponentsAbleToActCount !== undefined
    ? snapshot.opponentsAbleToActCount
    : callableOppsList.length;
  // Separate opponents who were ALREADY all-in on prior streets from the current street's all-in aggressor or all-in callers!
  const allInCallersOnStreet = facingBet
    ? streetActions.filter((a) => a.type === 'call' && a.isAllIn && a.seat !== aggSeat)
    : [];
  const allInCallersCount = allInCallersOnStreet.length;
  const priorAllInOppsCount = facingBet
    ? Math.max(
        0,
        allInOppsList.length > 0
          ? allInOppsList.filter((o) => o.seat !== aggSeat && !allInCallersOnStreet.some((c) => c.seat === o.seat)).length
          : activeAllInOpps - (lastAggIsAllIn ? 1 : 0) - allInCallersCount
      )
    : activeAllInOpps;

  const allPostflopActs = (snapshot.allActionsSoFar || []).filter((a) => a.street !== 'preflop');
  const priorPostflopActs = allPostflopActs.filter((a) => a.street !== snapshot.street);
  const heroRaisedPriorStreet = priorPostflopActs.some(
    (a) => a.seat === snapshot.heroSeat && ['raise', 'reraise', 'allin_raise'].includes(a.type)
  );
  const oppRaisedPriorStreet = priorPostflopActs.some(
    (a) => a.seat !== snapshot.heroSeat && ['raise', 'reraise', 'allin_raise'].includes(a.type)
  );
  const oppAggStreets = new Set(
    allPostflopActs
      .filter((a) => a.seat !== snapshot.heroSeat && ['bet', 'raise', 'reraise', 'allin_bet', 'allin_raise'].includes(a.type))
      .map((a) => a.street)
  );
  const multiStreetAggression = oppAggStreets.size;
  const passiveLeadAfterHeroRaise = Boolean(facingBet && heroRaisedPriorStreet && aggIsPassive);

  let flushCompletedThisStreet = false;
  if (tex.flushPossible && snapshot.board.length >= 4) {
    const prevBoard = snapshot.board.slice(0, snapshot.board.length - 1);
    const prevSuitCount = prevBoard.filter((c) => c.suit === tex.flushSuit).length;
    flushCompletedThisStreet = prevSuitCount === 2;
  }

  const severeMultiwayAggression = Boolean(
    facingBet &&
      (
        (tex.flushPossible && aggIsPassive && betPctOfPot >= 0.40 && (callersOfBet >= 1 || activeAllInOpps >= 1 || opps >= 3)) ||
        (passiveLeadAfterHeroRaise && betPctOfPot >= 0.40 && (callersOfBet >= 1 || opps >= 2)) ||
        (isRiver && aggIsPassive && betPctOfPot >= 0.45 && callersOfBet >= 1) ||
        (aggIsPassive && multiStreetAggression >= 2 && betPctOfPot >= 0.45 && (callersOfBet >= 1 || activeAllInOpps >= 1)) ||
        (callersOfBet >= 2 && betPctOfPot >= 0.40)
      )
  );

  // Section 11 + Item 2 (Hand #45) + Item 1 (Hand #59): Pair + Strong Draw
  // Includes: 2-card flush draw, nut flush draw, OESD, OR top pair/overpair + 2nd-nut (e.g. K-high) flush redraw & blocker!
  // Note: weak non-nut 1-card flush draws (like Q♠ on J♠ 2♦ 9♠ 6♠ or T♠ on J♠ 5♠ 2♦ 4♠) still do NOT qualify.
  const hasStrongNonDominatedRedraw =
    !isRiver &&
    (drawInfo.hasNutFlushDraw ||
      (drawInfo.hasFlushDraw && !drawInfo.isOneCardFlushDraw) ||
      drawInfo.hasOESD ||
      drawInfo.hasStrongComboDraw);
  const hasTopPairPlusHighFlushRedraw =
    !isRiver &&
    (made.subType === 'top_pair_strong' || made.subType === 'overpair') &&
    drawInfo.hasFlushDraw &&
    (drawInfo.hasNutFlushDraw || drawInfo.hasSecondNutFlushDraw);
  const hasPairPlusStrongDraw =
    !isRiver &&
    made.category === 1 &&
    !made.boardPlays &&
    (hasStrongNonDominatedRedraw || hasTopPairPlusHighFlushRedraw);

  const heroFlushCardsOnFlushBoard = tex.flushPossible
    ? snapshot.heroCards.filter((c) => c.suit === tex.flushSuit).length
    : 0;
  const flushSuitName = tex.flushSuit
    ? { s: 'spade', h: 'heart', d: 'diamond', c: 'club' }[tex.flushSuit] || 'flush card'
    : 'flush card';

  const chosenRaw = snapshot.chosenAction?.type || 'fold';
  const chosen = normalizeActionGroup(chosenRaw);
  const wager = getEffectiveWager(snapshot);
  const heroRemainingStack = snapshot.heroStack !== undefined ? snapshot.heroStack : Infinity;
  const maxCallableOppRemaining =
    snapshot.maxCallableOpponentRemaining > 0
      ? snapshot.maxCallableOpponentRemaining
      : callableOppsList.length > 0
        ? Math.max(...callableOppsList.map((o) => (o.stack ?? 0) + (o.currentBet ?? 0)))
        : wager.maxOpponentRemaining > 0
          ? wager.maxOpponentRemaining
          : snapshot.opponentsInHand?.length
            ? Math.max(...snapshot.opponentsInHand.map((o) => (o.stack ?? 0) + (o.currentBet ?? 0)))
            : Infinity;
  const maxLegalEffectiveBet = Math.min(
    heroRemainingStack,
    maxCallableOppRemaining > 0 ? maxCallableOppRemaining : Infinity
  );
  const heroIsEffectiveCap = heroRemainingStack <= maxCallableOppRemaining;

  const describeBetSize = (frac) => {
    const rawCents = Math.max(5, Math.round((snapshot.pot * frac) / 5) * 5);
    if (Number.isFinite(maxLegalEffectiveBet) && maxLegalEffectiveBet > 0 && rawCents >= maxLegalEffectiveBet) {
      const actualPct = snapshot.pot > 0 ? Math.round((maxLegalEffectiveBet / snapshot.pot) * 100) : 100;
      const phrase = heroIsEffectiveCap
        ? `moving all-in for your remaining ${formatMoney(maxLegalEffectiveBet)} (~${actualPct}% pot)`
        : `betting ${formatMoney(maxLegalEffectiveBet)} effective (putting the remaining active opponent all-in, ~${actualPct}% pot)`;
      return {
        isCappedAllIn: true,
        heroIsEffectiveCap,
        cents: maxLegalEffectiveBet,
        effFrac: snapshot.pot > 0 ? maxLegalEffectiveBet / snapshot.pot : frac,
        phrase
      };
    }
    return {
      isCappedAllIn: false,
      heroIsEffectiveCap,
      cents: rawCents,
      effFrac: frac,
      phrase: `betting ~${Math.round(frac * 100)}% pot (~${formatMoney(rawCents)})`
    };
  };

  // Board danger assessment (includes flush-possible boards for sets & straights AND paired boards for flushes!)
  const boardDanger =
    (tex.fourToFlush && made.category < 5) ||
    (tex.fourToStraight && made.category < 4) ||
    (tex.flushPossible && made.category <= 4 && (isMultiway || isRiver || facingBet)) ||
    (tex.isPaired && made.category === 5 && (isMultiway || isRiver || facingBet)) ||
    (tex.isPaired && made.category === 4) ||
    (tex.hasBoardTrips && made.subType === 'vulnerable_board_trips_full_house') ||
    (tex.isPaired && made.isSharedBoardTwoPair && (tex.flushPossible || isMultiway || multiStreetAggression >= 2)) ||
    (tex.fourToFlush && made.category === 5 && made.subType !== 'nut_flush');

  // Effective hand strength adjusted for multiway, board texture, shared pairs, vulnerable full houses, and sustained aggression
  let effectiveStrength = made.strengthTier; // monster | strong | medium | marginal | weak
  if (made.subType === 'board_two_pair_ace_kicker') {
    effectiveStrength = 'marginal';
  } else if (made.boardPlays) {
    effectiveStrength = 'weak';
  } else if (made.subType === 'vulnerable_board_trips_full_house') {
    // Hand #22: KTs on 2-T-2-2 — vulnerable to JJ+, quads, and chopping with another T!
    effectiveStrength = isMultiway ? 'medium' : 'strong';
  } else if (
    made.category === 4 &&
    tex.flushPossible &&
    facingBet &&
    (severeMultiwayAggression || (callersOfBet >= 1 && betPctOfPot >= 0.40) || facingRaisePostflop)
  ) {
    // Hand #8: Nut straight on flush-completing board facing heavy multiway bet + callers -> reassess relative strength!
    effectiveStrength = 'medium';
  } else if (made.category === 3 && (tex.fourToStraight || tex.fourToFlush)) {
    // Hand #60: Flopped set of 4s on 4-5-3-6 (turn: still has 10 boat/quad outs) and 4-5-3-6-8 (river: bluff-catcher!)
    effectiveStrength = isRiver ? 'marginal' : 'medium';
  } else if ((made.subType === 'two_pair' || made.subType === 'top_two_pair' || made.subType === 'top_and_other_two_pair' || made.subType === 'bottom_two_pair') && (tex.fourToFlush || tex.fourToStraight)) {
    // Hand #31: Q6s (no spade) on 3♠ 3♥ 6♠ Q♠ 7♠ river — any spade beats Hero!
    effectiveStrength = isRiver ? 'marginal' : 'medium';
  } else if (
    made.subType === 'bottom_two_pair' &&
    facingBet &&
    (facingRaisePostflop || oppRaisedPriorStreet || (aggIsPassive && isRiver && betPctOfPot >= 0.45) || severeMultiwayAggression)
  ) {
    // Hand #59: 53o bottom two pair on K-6-3-5-Q facing passive turn raise + 65% river bet -> vulnerable bluff-catcher!
    effectiveStrength = isRiver && (oppRaisedPriorStreet || facingRaisePostflop) ? 'marginal' : 'medium';
  } else if (
    (made.subType === 'two_pair' || made.subType === 'top_and_other_two_pair') &&
    facingBet &&
    aggIsPassive &&
    (oppRaisedPriorStreet || facingRaisePostflop)
  ) {
    effectiveStrength = 'medium';
  } else if (made.subType === 'top_pair_weak' && (boardDanger || (facingBet && isMultiway) || (!facingBet && isVeryMultiway && tex.wetness === 'wet'))) {
    effectiveStrength = 'marginal';
  } else if (severeMultiwayAggression && (made.subType === 'overpair' || made.subType === 'top_pair_strong') && !hasStrongNonDominatedRedraw) {
    effectiveStrength = 'marginal';
  } else if (
    severeMultiwayAggression &&
    (made.subType === 'second_pocket_pair' || made.subType === 'third_pocket_pair' || made.subType === 'second_pair' || made.subType === 'middle_pair')
  ) {
    // Hand #48: TT (one spade) on J-5-2-4 with 3 spades facing substantial turn bet + caller -> vulnerable pocket pair + non-nut 1-card draw!
    effectiveStrength = 'weak';
  } else if (
    (made.subType === 'overpair' || made.subType === 'top_pair_strong') &&
    (
      tex.fourToFlush ||
      tex.fourToStraight ||
      (tex.flushPossible && (isMultiway || facingBet)) ||
      (facingBet && isVeryMultiway && (tex.wetness !== 'dry' || callersOfBet >= 1)) ||
      (!facingBet && tex.wetness === 'wet' && opps >= 4)
    )
  ) {
    // Distinguish initiating aggression (!facingBet) from facing aggression (facingBet):
    // When nobody has shown aggression, TPTK / Top Pair Strong Kicker / Overpairs stay 'strong' on dry & two-tone flops
    // even 4-way (e.g., KQ on Q♦ 8♠ 3♦ vs 3 passive opponents) so we value-bet & charge draws instead of auto-checking!
    effectiveStrength = 'medium';
  } else if (
    (made.subType === 'overpair_board_pair' || made.subType === 'top_pair_board_pair') &&
    (tex.flushPossible || tex.fourToFlush || tex.fourToStraight || (isMultiway && (isRiver || multiStreetAggression >= 2)))
  ) {
    effectiveStrength = 'medium';
  } else if ((made.subType === 'second_pair' || made.subType === 'middle_pair') && isMultiway && !hasPairPlusStrongDraw) {
    effectiveStrength = 'weak';
  } else if ((made.subType === 'third_pair' || made.subType === 'fourth_pair') && !hasPairPlusStrongDraw) {
    effectiveStrength = 'weak';
  }

  let primary = 'check';
  let acceptable = [];
  let marginalActions = [];
  let recommendedSizeFraction = null;
  let valueBetMetrics = null;
  let principle = '';
  let explanation = '';
  let sources = [];
  let closeSpot = false;

  // --- BRANCH A: NOT FACING A BET (Checked to Hero -> Check or Bet) ---
  if (!facingBet) {
    if (
      !boardDanger &&
      (effectiveStrength === 'monster' || (effectiveStrength === 'strong' && made.category >= 2 && !made.isSharedBoardTwoPair))
    ) {
      primary = 'bet';
      recommendedSizeFraction = isRiver ? 0.65 : tex.wetness === 'wet' ? 0.67 : isMultiway ? 0.55 : 0.6;
      const sizeDesc = describeBetSize(recommendedSizeFraction);
      principle = 'Value bet strong hands relentlessly against loose-passive opponents';
      const targetHands = isRiver
        ? 'weaker made hands (like top pair, second pair, or bluff-catchers)'
        : 'weaker pairs and drawing hands';
      explanation = `You hold ${made.detailedCategory} on ${formatCards(snapshot.board)}. Against loose-passive opponents who call wide with ${targetHands}, ${sizeDesc.phrase} is the clearest way to extract maximum value.`;
      sources = ['calling_stations_upswing', 'passive_tables_upswing'];
    } else if (
      boardDanger &&
      (effectiveStrength === 'monster' || (effectiveStrength === 'strong' && made.category >= 2 && !made.isSharedBoardTwoPair))
    ) {
      // Board-changed / dangerous-board reassessment for strong hands (Hands #25 Trips on flush-completing river & #71 Nut Flush on paired 5-way river!)
      const bigFrac = isRiver ? 0.62 : 0.55;
      const thinFrac = isRiver ? 0.38 : 0.45;
      const bigDesc = describeBetSize(bigFrac);
      const thinDesc = describeBetSize(thinFrac);
      const bigMetrics = resolveValueBetMetrics(snapshot, bigDesc.effFrac, true);
      const thinMetrics = resolveValueBetMetrics(snapshot, thinDesc.effFrac, true);
      valueBetMetrics = thinMetrics || bigMetrics;
      resolvedEquity = resolveDecisionRangeEquity(snapshot, resolvedEquity);

      const eqCalledBig = bigMetrics?.equityWhenCalled ?? 0.50;
      const eqCalledThin = thinMetrics?.equityWhenCalled ?? eqCalledBig;
      const eqCalledThinPct = thinMetrics?.equityWhenCalledPct ?? Math.round(eqCalledThin * 100);
      const fullEq = resolvedEquity?.equity ?? null;
      const fullEqPct = resolvedEquity?.equityPct ?? null;

      if (made.category === 5 && tex.isPaired) {
        // Hand #71: Nut Flush (or Flush) on a paired board — distinguish Nut Flush from the absolute nuts!
        const nutLabel = made.subType === 'nut_flush'
          ? 'Although you hold the nut flush, the paired board means this is NOT the absolute nuts—full houses and quads beat all flushes'
          : `With ${made.detailedCategory} on a paired board, higher flushes, full houses, and quads all beat you`;
        const eqSummary = fullEqPct !== null
          ? ` Against ${opps} opponent${opps > 1 ? 's' : ''}, your estimated equity is ~${fullEqPct}% overall and ~${eqCalledThinPct}% against realistic calling ranges.`
          : '';
        if (isRiver && (isVeryMultiway || eqCalledThin < 0.54 || (fullEq !== null && fullEq < 0.60))) {
          primary = 'check';
          acceptable = made.subType === 'nut_flush' || eqCalledThin >= 0.46 ? ['bet'] : [];
          if (!acceptable.includes('bet') && eqCalledThin >= 0.38) marginalActions = ['bet'];
          recommendedSizeFraction = thinFrac;
          closeSpot = acceptable.includes('bet');
          principle = 'Distinguish the nut flush from the absolute nuts when the board pairs multiway';
          explanation = `${nutLabel}.${eqSummary} Firing a large river bet on ${formatCards(snapshot.board)} risks isolating yourself against ${describeStrongerPossibleHands(made, tex)}. Checking behind preserves your showdown value safely, while a smaller thin-value bet (${thinDesc.phrase}) is a reasonable alternative to target trips and weaker flushes without over-committing.`;
        } else {
          primary = 'bet';
          recommendedSizeFraction = thinFrac;
          acceptable = ['check'];
          closeSpot = isMultiway;
          principle = 'Size down flushes on paired boards to target worse calls without isolating yourself against full houses';
          explanation = `${nutLabel}.${eqSummary} ${capitalize(thinDesc.phrase)} can still extract thin value from weaker flushes and trips, while checking back for pot control is also a very solid alternative.`;
        }
        sources = ['river_strategy_upswing', 'multiway_tips_gtowizard', 'passive_tables_upswing'];
      } else if (isRiver && isMultiway && ((tex.flushPossible && made.category <= 4) || (tex.isPaired && made.category === 4) || eqCalledBig < 0.56)) {
        // Hand #25: Trips / Set / Straight on a river that completed a flush (or paired for a straight) multiway!
        const completedTxt = flushCompletedThisStreet
          ? 'the river completed a possible flush'
          : tex.flushPossible && made.category <= 4
            ? 'a flush is possible on this board'
            : tex.isPaired && made.category === 4
              ? 'the paired board makes full houses possible'
              : 'the board texture is highly coordinated';
        const eqSummary = ` Against ${opps} remaining opponent${opps > 1 ? 's' : ''}, your estimated calling-range equity is ~${eqCalledThinPct}% even for a smaller bet${fullEqPct !== null ? ` (~${fullEqPct}% overall)` : ''}.`;

        if (eqCalledThin < 0.54 || (flushCompletedThisStreet && isMultiway)) {
          primary = 'check';
          acceptable = eqCalledThin >= 0.48 ? ['bet'] : [];
          if (!acceptable.includes('bet') && eqCalledThin >= 0.40) marginalActions = ['bet'];
          recommendedSizeFraction = thinFrac;
          closeSpot = acceptable.includes('bet');
          principle = 'Reassess strong made hands when a river card completes obvious draws multiway';
          explanation = `Even though ${made.detailedCategory} is strong in absolute terms, ${completedTxt} on ${formatCards(snapshot.board)}.${eqSummary} Betting large risks getting called or raised mainly by ${describeStrongerPossibleHands(made, tex)}. Checking behind protects your showdown value${acceptable.includes('bet') ? `, while a smaller thin-value bet (${thinDesc.phrase}) is a reasonable alternative against very sticky opponents` : ''}.`;
        } else {
          primary = 'bet';
          recommendedSizeFraction = thinFrac;
          acceptable = ['check'];
          closeSpot = true;
          principle = 'Size down value bets on draw-completing multiway rivers';
          explanation = `Because ${completedTxt} on ${formatCards(snapshot.board)}, size down (${thinDesc.phrase}) rather than betting large, targeting weaker pairs and worse trips (~${eqCalledThinPct}% equity when called). Checking behind for pot control is also a strong alternative.`;
        }
        sources = ['river_strategy_upswing', 'multiway_tips_gtowizard', 'passive_tables_upswing'];
      } else {
        // Non-river or heads-up dangerous board with trips/set/straight/two-pair: evaluate calling range, default cautious bet + check alternative
        if (eqCalledThin >= 0.52) {
          primary = 'bet';
          recommendedSizeFraction = isRiver ? thinFrac : 0.50;
          acceptable = ['check'];
          closeSpot = isMultiway;
          principle = 'Size value bets carefully when the board texture brings stronger possible hands';
          explanation = `You hold ${made.detailedCategory} on a coordinated board (${formatCards(snapshot.board)}). ${capitalize(describeBetSize(recommendedSizeFraction).phrase)} still extracts value (~${eqCalledThinPct}% estimated equity when called), while checking for pot control is also a reasonable alternative against ${describeStrongerPossibleHands(made, tex)}.`;
        } else {
          primary = 'check';
          acceptable = eqCalledThin >= 0.44 ? ['bet'] : [];
          recommendedSizeFraction = thinFrac;
          closeSpot = acceptable.includes('bet');
          principle = 'Check strong absolute hands when calling ranges on a dangerous board skew ahead of you';
          explanation = `On ${formatCards(snapshot.board)}, ${made.detailedCategory} faces ${describeStrongerPossibleHands(made, tex)} (~${eqCalledThinPct}% estimated equity when called). Checking controls the pot instead of bloating it against stronger holdings.`;
        }
        sources = ['river_strategy_upswing', 'multiway_tips_gtowizard', 'passive_tables_upswing'];
      }
    } else if (effectiveStrength === 'strong' || (made.isSharedBoardTwoPair && effectiveStrength === 'medium')) {
      const hasDrawsToCharge = !isRiver && (tex.suitPattern === 'two-tone' || tex.straightPossible || tex.wetness !== 'dry');
      const isStrongTopPairOrOverpair = made.subType === 'top_pair_strong' || made.subType === 'overpair';
      const riverOnePairDanger =
        isRiver &&
        made.category <= 1 &&
        (tex.straightPossible ||
          tex.flushPossible ||
          tex.wetness === 'wet' ||
          tex.turnOrRiverChanges.length > 0 ||
          activeAllInOpps >= 1 ||
          multiStreetAggression >= 2);
      const sidePotRiverWithAllIn = isRiver && activeAllInOpps >= 1 && callableOppsCount >= 1;
      const proposedFrac = isRiver
        ? (riverOnePairDanger ? 0.40 : 0.55)
        : hasDrawsToCharge
          ? 0.50
          : isMultiway
            ? 0.45
            : 0.60;
      const sizeDesc = describeBetSize(proposedFrac);
      const betDangerForSim = boardDanger || riverOnePairDanger;
      const shouldCheckCallingRange = isRiver || betDangerForSim || made.isSharedBoardTwoPair || isMultiway;
      if (shouldCheckCallingRange) {
        valueBetMetrics = resolveValueBetMetrics(snapshot, sizeDesc.effFrac, betDangerForSim);
        resolvedEquity = resolveDecisionRangeEquity(snapshot, resolvedEquity);
      }
      const eqWhenCalled = valueBetMetrics?.equityWhenCalled ?? 0.55;
      const eqWhenCalledPct = valueBetMetrics?.equityWhenCalledPct ?? 55;
      const fullEqPct = resolvedEquity?.equityPct ?? null;

      const isNonTopSharedTwoPair =
        made.subType === 'second_pair_board_pair' ||
        made.subType === 'low_pair_board_pair' ||
        made.subType === 'top_pair_weak_board_pair';
      const riverOnePairShoveThreshold = sizeDesc.isCappedAllIn || sidePotRiverWithAllIn ? 0.60 : 0.56;
      const shouldCheckDangerousRiverOnePair =
        isRiver &&
        made.category <= 1 &&
        (riverOnePairDanger || sizeDesc.isCappedAllIn) &&
        eqWhenCalled < riverOnePairShoveThreshold;

      if (made.isSharedBoardTwoPair && (isNonTopSharedTwoPair || boardDanger || eqWhenCalled < 0.52 || (isRiver && multiStreetAggression >= 2))) {
        primary = 'check';
        acceptable = !isMultiway && !boardDanger && eqWhenCalled >= 0.47 ? ['bet'] : [];
        marginalActions = eqWhenCalled >= 0.36 && !acceptable.includes('bet') ? ['bet'] : [];
        principle = 'Distinguish shared-board two pair from genuine two pair and evaluate value bets against calling ranges';
        const eqDetail = fullEqPct !== null
          ? ` Even if you hold ~${fullEqPct}% equity against opponents’ entire range, your estimated equity drops to ~${eqWhenCalledPct}% against the stronger hands willing to call a substantial ${isRiver ? 'river ' : ''}bet.`
          : '';
        explanation = `Your ${made.detailedCategory} relies on a shared board pair rather than two independent pairs.${eqDetail} On ${formatCards(snapshot.board)} against ${opps} opponent${opps > 1 ? 's' : ''}, betting risks isolating yourself against ${describeStrongerPossibleHands(made, tex)}. Checking preserves your showdown value.`;
        sources = ['river_strategy_upswing', 'multiway_tips_gtowizard', 'passive_tables_upswing'];
      } else if (shouldCheckDangerousRiverOnePair) {
        // Hand #99: Top pair on a straight/two-pair-completing river (especially with an all-in opponent and side-pot action!)
        primary = 'check';
        const thinBetViable = eqWhenCalled >= 0.50 && !tex.fourToStraight && !tex.fourToFlush;
        acceptable = thinBetViable ? ['bet'] : [];
        if (!thinBetViable && eqWhenCalled >= 0.42) marginalActions = ['bet'];
        recommendedSizeFraction = Math.min(proposedFrac, 0.38);
        closeSpot = thinBetViable;
        principle = sidePotRiverWithAllIn
          ? 'Separate main-pot showdown value from side-pot value betting when an opponent is already all-in'
          : 'Avoid overvaluing top pair on dangerous rivers where calling ranges skew ahead';
        const sidePotDetail = sidePotRiverWithAllIn
          ? ` With ${activeAllInOpps} opponent${activeAllInOpps > 1 ? 's' : ''} already all-in, checking guarantees you showdown for the ${formatMoney(snapshot.pot)} main pot at zero extra risk. Betting only builds a side pot against the ${callableOppsCount} remaining active opponent${callableOppsCount > 1 ? 's' : ''} (${formatMoney(maxLegalEffectiveBet)} effective)`
          : ` On ${formatCards(snapshot.board)} against ${opps} opponent${opps > 1 ? 's' : ''}`;
        const riverChangeTxt = tex.turnOrRiverChanges.length
          ? ` The river changed the board (${tex.turnOrRiverChanges.join('; ')}).`
          : tex.straightPossible
            ? ' The final board connects for possible straights and two-pair combinations.'
            : '';
        const rangeBreakdown = ` Against a substantial bet${sizeDesc.isCappedAllIn ? ' putting the active opponent all-in' : ''}, worse one-pair hands (like weaker top pairs or second pairs) fold much more often while ${describeStrongerPossibleHands(made, tex)} always call (~${eqWhenCalledPct}% estimated equity against likely calling hands${fullEqPct !== null ? `, vs ~${fullEqPct}% overall` : ''}).`;
        explanation = `You hold ${made.detailedCategory}—only one pair.${riverChangeTxt}${sidePotDetail}.${rangeBreakdown} Checking preserves your showdown value cleanly${thinBetViable ? `, while a smaller thin-value bet is a close alternative if the active opponent calls down very wide with weaker pairs` : ''}.`;
        sources = ['river_strategy_upswing', 'multiway_tips_gtowizard', 'passive_tables_upswing'];
      } else if (
        (isVeryMultiway && boardDanger) ||
        (isRiver && valueBetMetrics && eqWhenCalled < 0.50) ||
        (!isRiver && valueBetMetrics && boardDanger && eqWhenCalled < 0.48)
      ) {
        primary = 'check';
        acceptable = eqWhenCalled >= 0.44 || (isStrongTopPairOrOverpair && !isRiver && !tex.flushPossible) ? ['bet'] : [];
        closeSpot = acceptable.includes('bet');
        principle = isRiver
          ? 'Only value bet the river when enough worse hands will call your bet size'
          : 'Exercise caution with one-pair hands in multiway pots on dangerous boards';
        const dangerTxt = isRiver
          ? `completed draws and ${describeStrongerPossibleHands(made, tex)} (~${eqWhenCalledPct}% estimated equity when called)`
          : `vulnerable to ${describeStrongerPossibleHands(made, tex)} and strong draws`;
        explanation = `You have ${made.detailedCategory}, but against ${opps} opponent${opps > 1 ? 's' : ''} on ${formatCards(snapshot.board)} (${tex.suitPattern}, ${tex.wetness}), betting faces ${dangerTxt}. Checking for pot control preserves showdown value instead of getting called mostly by better hands.`;
        sources = ['river_strategy_upswing', 'multiway_tips_gtowizard', 'ip_two_callers_gtowizard'];
      } else {
        primary = 'bet';
        recommendedSizeFraction = proposedFrac;
        acceptable = isMultiway || made.isSharedBoardTwoPair || sidePotRiverWithAllIn ? ['check'] : [];
        closeSpot = (isMultiway || sidePotRiverWithAllIn) && isStrongTopPairOrOverpair && (isRiver || tex.wetness !== 'dry');
        principle = isRiver
          ? 'Value bet when ahead of opponents’ calling range on safe rivers'
          : isStrongTopPairOrOverpair && isMultiway
            ? 'Value bet strong top pairs and overpairs against loose-passive callers when no aggression has been shown—extracting value while charging draws'
            : 'Bet strong top pairs and overpairs for value and protection';
        const callEqNote = valueBetMetrics ? ` (estimated ~${eqWhenCalledPct}% equity against likely calling hands)` : '';
        const drawProtectNote = hasDrawsToCharge
          ? ' and charges drawing hands (like flush draws or overcards) instead of giving multiple opponents a free card'
          : '';
        const sidePotNoteBet = sidePotRiverWithAllIn
          ? ` Because ${activeAllInOpps} opponent${activeAllInOpps > 1 ? 's are' : ' is'} already all-in, this bet strictly contests a side pot against the ${callableOppsCount} active opponent${callableOppsCount > 1 ? 's' : ''}.`
          : '';
        explanation = isRiver
          ? `${made.detailedCategory} is ahead of many worse one-pair hands (such as weaker top pairs and middle pairs) that loose opponents will call with on this river${callEqNote}.${sidePotNoteBet} ${capitalize(sizeDesc.phrase)} extracts clear value${acceptable.includes('check') ? ', while checking back is a conservative pot-control alternative' : ''}.`
          : `No opponent has shown aggression, and ${made.detailedCategory} is ahead of wide loose-passive calling ranges (weaker top pairs, middle/lower pairs, and draws${callEqNote}). ${capitalize(sizeDesc.phrase)} extracts value${drawProtectNote}${acceptable.includes('check') ? '. Checking for pot control is also a defensible lower-variance alternative, though betting captures clear value and protection—reassess if a passive opponent raises back' : ''}.`;
        sources = isMultiway ? ['calling_stations_upswing', 'ip_two_callers_gtowizard', 'passive_tables_upswing'] : ['calling_stations_upswing', 'river_strategy_upswing'];
      }
    } else if (made.subType === 'vulnerable_board_trips_full_house') {
      // Hand #22: KTs on 2-T-2-2 multiway — checking preserves pot control against JJ+, quads, and ties!
      valueBetMetrics = resolveValueBetMetrics(snapshot, 0.5, true);
      resolvedEquity = resolveDecisionRangeEquity(snapshot, resolvedEquity);
      primary = 'check';
      acceptable = !isVeryMultiway && (!valueBetMetrics || valueBetMetrics.equityWhenCalled >= 0.48) ? ['bet'] : [];
      if (!acceptable.includes('bet')) marginalActions = ['bet'];
      principle = 'Do not stack off blindly with a vulnerable full house made primarily from board trips';
      explanation = `${made.boardOnlyNote} Against ${opps} opponent${opps > 1 ? 's' : ''}${snapshot.preflopAggressor && snapshot.preflopAggressor.seat !== snapshot.heroSeat ? ' (including a preflop raiser)' : ''}, shoving or betting big risks isolating yourself against ${describeStrongerPossibleHands(made, tex)}${valueBetMetrics ? ` (~${valueBetMetrics.equityWhenCalledPct}% estimated equity when called)` : ''}. Checking keeps the pot controlled and lets weaker hands bluff or stay in.`;
      sources = ['multiway_tips_gtowizard', 'river_strategy_upswing', 'passive_tables_upswing'];
    } else if (made.subType === 'board_two_pair_ace_kicker') {
      primary = 'check';
      principle = 'Check double-paired boards with an Ace kicker to preserve showdown and split-pot value';
      explanation = `${made.boardOnlyNote} Checking keeps the pot small so you beat lower kickers and chop with other Aces, while avoiding getting called solely by trips, full houses, or higher pocket pairs.`;
      sources = ['river_strategy_upswing', 'passive_tables_upswing'];
    } else if (hasPairPlusStrongDraw) {
      // Section 11 (Hand #35: Pair + Nut Flush Draw) & Item 2 (Hand #45: Top Pair Strong Kicker + K-high 2nd-nut flush draw/blocker on monotone board!)
      const isMonotoneTopPairRedraw = hasTopPairPlusHighFlushRedraw && drawInfo.isOneCardFlushDraw;
      primary = isMultiway ? 'check' : 'bet';
      acceptable = [primary === 'check' ? 'bet' : 'check'];
      recommendedSizeFraction = isMonotoneTopPairRedraw ? 0.40 : 0.50;
      const pairDrawSizeDesc = describeBetSize(recommendedSizeFraction);
      closeSpot = isMonotoneTopPairRedraw;
      principle = isMonotoneTopPairRedraw
        ? 'Credit top pair plus a strong high-card flush redraw and blocker on monotone boards — use smaller sizing when betting'
        : 'Combine showdown value and draw equity when holding a pair plus a strong draw';
      explanation = isMonotoneTopPairRedraw
        ? `You hold ${made.detailedCategory} plus ${drawInfo.draws.join(' + ')} on ${formatCards(snapshot.board)}. Unlike a vulnerable top pair with no flush card, your high ${flushSuitName} gives you both a strong flush redraw (beaten only by a higher single flush card) and a key blocker reducing made-flush combos. Checking in a ${opps + 1}-way pot is a solid pot-control line, while ${pairDrawSizeDesc.phrase} is also a reasonable value/protection alternative using a smaller size suited to coordinated boards.`
        : `You hold ${made.detailedCategory} plus ${drawInfo.draws.join(' + ')} — a much stronger holding than an isolated draw. You already have showdown value, 9 cards to complete your flush, and additional outs to two pair or trips. ${isMultiway ? `Checking in a ${opps + 1}-way pot keeps the pot controlled and realizes equity for free, while ${pairDrawSizeDesc.phrase} is also a good alternative for value, equity, and protection against worse pairs and weaker draws (this is not a pure bluff even when opponents call).` : `${capitalize(pairDrawSizeDesc.phrase)} builds value and equity against weaker pairs and draws, while checking is also a solid pot-control alternative.`}`;
      sources = ['flush_draws_upswing', 'outs_pokerstars', 'multiway_tips_gtowizard'];
    } else if (effectiveStrength === 'medium') {
      const medSizeDesc = describeBetSize(0.45);
      if (isRiver && !isMultiway && table.avgWeakPairCall >= 0.55 && !boardDanger) {
        valueBetMetrics = resolveValueBetMetrics(snapshot, medSizeDesc.effFrac, boardDanger);
        if (!valueBetMetrics || valueBetMetrics.equityWhenCalled >= 0.52) {
          primary = 'bet';
          recommendedSizeFraction = 0.45;
          acceptable = ['check'];
          closeSpot = true;
          principle = 'Go for thin river value heads-up against calling stations when ahead of calling ranges';
          explanation = `Heads-up against a calling station on a clean river, ${made.detailedCategory} can go for thin value (${medSizeDesc.phrase}) against worse pairs${valueBetMetrics ? ` (~${valueBetMetrics.equityWhenCalledPct}% estimated equity when called)` : ''}. Checking back is also a safe pot-control option.`;
          sources = ['calling_stations_upswing', 'river_strategy_upswing'];
        } else {
          primary = 'check';
          acceptable = ['bet'];
          closeSpot = true;
          principle = 'Check medium-strength hands when a river bet isolates you against better hands';
          explanation = `With ${made.detailedCategory} on this river, betting gets called mainly by stronger hands (~${valueBetMetrics.equityWhenCalledPct}% estimated equity when called). Checking preserves your showdown value.`;
          sources = ['river_strategy_upswing', 'passive_tables_upswing'];
        }
      } else if (made.subType === 'top_pair_weak' && !boardDanger && table.avgWeakPairCall >= 0.55) {
        // Selective thin value / protection with Top Pair Weak Kicker when no aggression has been shown on a clean board
        valueBetMetrics = resolveValueBetMetrics(snapshot, medSizeDesc.effFrac, boardDanger);
        const eqCalled = valueBetMetrics?.equityWhenCalled ?? 0.52;
        if (!isMultiway && eqCalled >= 0.52) {
          primary = 'bet';
          recommendedSizeFraction = 0.45;
          acceptable = ['check'];
          closeSpot = true;
          principle = 'Value bet top pair with a weak kicker selectively when opponents call wide with worse pairs';
          explanation = `No opponent has shown aggression on ${formatCards(snapshot.board)}. With ${made.detailedCategory}, ${medSizeDesc.phrase} extracts thin value from weaker pairs and draws (~${valueBetMetrics?.equityWhenCalledPct ?? 52}% estimated equity when called), while checking for pot control is also a solid alternative.`;
        } else {
          primary = 'check';
          recommendedSizeFraction = 0.45;
          acceptable = !isVeryMultiway || (!isRiver && eqCalled >= 0.48) ? ['bet'] : [];
          if (!acceptable.includes('bet')) marginalActions = ['bet'];
          closeSpot = acceptable.includes('bet');
          principle = 'Use selective pot control with top pair weak kicker, betting only when enough worse hands call';
          explanation = `With ${made.detailedCategory} against ${opps} opponent${opps > 1 ? 's' : ''} on ${formatCards(snapshot.board)}, checking keeps the pot controlled against better kickers, while ${medSizeDesc.phrase} is a ${acceptable.includes('bet') ? 'reasonable thin-value and protection alternative' : 'marginal thin-value option'} against looser calling ranges${valueBetMetrics ? ` (~${valueBetMetrics.equityWhenCalledPct}% estimated equity when called)` : ''}.`;
        }
        sources = ['calling_stations_upswing', 'ip_two_callers_gtowizard', 'passive_tables_upswing'];
      } else {
        primary = 'check';
        const allowSelectiveBet =
          !boardDanger &&
          (!isMultiway || ((made.subType === 'top_pair_strong' || made.subType === 'overpair') && !isRiver));
        acceptable = allowSelectiveBet ? ['bet'] : [];
        if (allowSelectiveBet) recommendedSizeFraction = 0.45;
        principle = made.category === 3 && (tex.fourToStraight || tex.fourToFlush)
          ? 'Check sets for pot control when the board brings four to a straight or flush'
          : 'Check medium-strength hands for pot control, especially on coordinated multiway boards';
        const strongerTxt = describeStrongerPossibleHands(made, tex);
        explanation = made.category === 3 && (tex.fourToStraight || tex.fourToFlush)
          ? `Your ${made.detailedCategory} was strong on earlier streets, but ${formatCards(snapshot.board)} puts four to a ${tex.fourToStraight ? 'straight' : 'flush'} on board. Checking controls the pot instead of getting called mainly by ${strongerTxt}—while keeping your full-house/quads outs alive.`
          : `${made.detailedCategory} warrants caution${isMultiway ? ` against ${opps} opponents` : ''} on ${formatCards(snapshot.board)} (${tex.suitPattern}, ${tex.wetness}). Betting risks getting called by ${strongerTxt}${!isRiver ? ' or strong draws' : ''}, so checking keeps the pot manageable${acceptable.includes('bet') ? `, though ${medSizeDesc.phrase} for thin value and protection is also a reasonable alternative` : ''}.`;
        sources = ['ip_two_callers_gtowizard', 'multiway_tips_gtowizard', 'passive_tables_upswing'];
      }
    } else if (effectiveStrength === 'marginal' && made.category >= 1 && !made.boardPlays) {
      // Distinguish thin value / protection (Hand #48 Turn: J5s on 2-6-J-8 after flop checked through!)
      // and downgraded sets/two-pair on scary 4-straight/4-flush rivers (Hand #60: 44 on 4-5-3-6-8) from PURE BLUFFS!
      const flopCheckedThrough =
        snapshot.street === 'turn' &&
        priorPostflopActs.filter((a) => a.street === 'flop' && ['bet', 'raise', 'reraise', 'allin_bet', 'allin_raise'].includes(a.type)).length === 0;

      if (made.category >= 2 && (tex.fourToStraight || tex.fourToFlush)) {
        primary = 'check';
        principle = 'Check formally strong hands on four-straight or four-flush rivers rather than value-betting into better hands';
        explanation = `Although ${made.detailedCategory} is formally strong, ${formatCards(snapshot.board)} makes ${describeStrongerPossibleHands(made, tex)} very easy for opponents to hold. Checking preserves your showdown value instead of getting called primarily by better hands—this is disciplined pot control, not missed value.`;
        sources = ['river_strategy_upswing', 'multiway_tips_gtowizard'];
      } else {
        primary = 'check';
        recommendedSizeFraction = 0.45;
        if (!boardDanger && (flopCheckedThrough || !isMultiway)) {
          acceptable = ['bet'];
          closeSpot = true;
        } else if (!boardDanger) {
          marginalActions = ['bet'];
        }
        principle = flopCheckedThrough
          ? 'Distinguish thin value betting from pure bluffing when opponents show weakness'
          : 'Check marginal made hands for pot control, using small bets only for thin value';
        explanation = `You hold ${made.detailedCategory} on ${formatCards(snapshot.board)}. ${flopCheckedThrough ? 'Because the flop checked through, opponents’ ranges are capped—checking keeps the pot controlled, while betting small (~45% pot) is a reasonable thin-value and protection bet against worse pairs and draws (not a bluff).' : `Checking keeps the pot manageable against ${opps} opponent${opps > 1 ? 's' : ''}; a small bet (~45% pot) is at most a thin-value option against weaker pairs rather than a bluff.`}`;
        sources = ['ip_two_callers_gtowizard', 'calling_stations_upswing', 'river_strategy_upswing'];
      }
    } else if (!isRiver && drawInfo.cleanOuts >= 8 && drawInfo.flushDrawQuality !== 'weak_one_card') {
      if (!isMultiway && !table.lowFoldEquity) {
        primary = 'bet';
        recommendedSizeFraction = 0.55;
        acceptable = ['check'];
        closeSpot = true;
        principle = 'Bet strong draws selectively when fold equity or equity advantage exists';
        explanation = `With ${drawInfo.draws.join(' + ')} (${drawInfo.totalOuts} theoretical outs), betting heads-up can win immediately or build a pot when you hit. Checking for a free card is also a good alternative.`;
        sources = ['flush_draws_upswing', 'outs_pokerstars'];
      } else {
        primary = 'check';
        acceptable = drawInfo.hasStrongComboDraw || drawInfo.hasNutFlushDraw ? ['bet'] : [];
        principle = 'Take the free card with isolated draws in multiway loose-passive pots';
        explanation = `You have ${drawInfo.draws.join(' + ')} (${drawInfo.totalOuts} outs). Because loose-passive opponents rarely fold${isMultiway ? ` and ${opps} opponents remain` : ''}, checking realizes your draw equity for free.${drawInfo.hasNutFlushDraw || drawInfo.hasStrongComboDraw ? ' Betting is still a reasonable alternative to build the pot for when you hit the nuts.' : ''}`;
        sources = ['calling_stations_upswing', 'flush_draws_upswing', 'outs_pokerstars'];
      }
    } else {
      primary = 'check';
      if (!isMultiway && !table.isLoosePassiveTable && snapshot.heroWasPreflopAggressor && tex.wetness === 'dry' && snapshot.street === 'flop') {
        acceptable = ['bet'];
      }
      principle = isMultiway || table.isLoosePassiveTable
        ? 'Avoid bluffing loose-passive opponents and multiway pots'
        : 'Check weak hands and avoid turning marginal holdings into bluffs';
      const riverMissNote = isRiver ? ' With no cards left to come, betting here is a pure bluff into players who hate folding.' : '';
      explanation = `${made.boardOnlyNote ? `${made.boardOnlyNote} ` : ''}With ${made.detailedCategory}${!isRiver && drawInfo.draws.length ? ` (${drawInfo.draws.join(', ')})` : ''} against ${opps} opponent${opps > 1 ? 's' : ''}, checking is best.${riverMissNote} Bluffing into passive home-game players who call down with any pair is one of the fastest ways to leak money.`;
      sources = ['calling_stations_upswing', 'passive_tables_upswing', 'multiway_tips_gtowizard'];
    }
  }

  // --- BRANCH B: FACING A BET OR RAISE (Fold, Call, or Raise) ---
  else {
    const rawNextPct = Math.round(drawInfo.nextCardProb * 1000) / 10;
    const rawRiverPct = Math.round(drawInfo.byRiverProb * 1000) / 10;
    const cleanNextPct = Math.round(drawInfo.cleanNextCardProb * 1000) / 10;
    const neededPct = potOdds.requiredEquityPct;
    const isWeakMonotoneDraw = !isRiver && drawInfo.flushDrawQuality === 'weak_one_card';
    const deepImplied = snapshot.spr >= 3 && (drawInfo.hasNutFlushDraw || drawInfo.hasOESD || drawInfo.hasStrongComboDraw);

    const drawHasDirectOdds = !isRiver && !isWeakMonotoneDraw && drawInfo.cleanOuts >= 4 && cleanNextPct >= neededPct - 1.5;
    const drawHasImpliedOdds =
      !isRiver &&
      !isWeakMonotoneDraw &&
      drawInfo.cleanOuts >= 7 &&
      deepImplied &&
      cleanNextPct >= neededPct - 8 &&
      betPctOfPot <= 0.85 &&
      !facingRaisePostflop;

    const isTinyRiverPrice = isRiver && potOdds.requiredEquity <= 0.16 && made.category >= 1 && !made.boardPlays;
    const isDowngradedPremiumFacingPressure =
      severeMultiwayAggression &&
      (made.subType === 'overpair' || made.subType === 'top_pair_strong') &&
      !hasStrongNonDominatedRedraw &&
      !isTinyRiverPrice;

    // Resolve action-conditioned range equity for high-leverage postflop decisions (including pair+strong draws, side pots, shared board pairs, and straights on flush boards!)
    const isScaryFourCardRiver = isRiver && (tex.fourToFlush || tex.fourToStraight) && made.category <= 3 && !made.boardPlays;
    if (
      isDowngradedPremiumFacingPressure ||
      hasPairPlusStrongDraw ||
      ctx.hasSidePots ||
      isTinyRiverPrice ||
      isScaryFourCardRiver ||
      (effectiveStrength === 'medium' && facingBet) ||
      (made.isSharedBoardTwoPair && facingBet) ||
      (made.category === 4 && tex.flushPossible && facingBet) ||
      (made.category === 2 && facingBet && (isRiver || facingRaisePostflop || oppRaisedPriorStreet))
    ) {
      resolvedEquity = resolveDecisionRangeEquity(snapshot, resolvedEquity);
    }

    // 0. Small river bet / all-in with steep pot odds (e.g., Hand #55 River: $2.70 into $22.40 = 9.7% needed)
    if (isTinyRiverPrice && made.category >= 1) {
      const eq = resolvedEquity?.equity ?? 0.20;
      const eqPct = resolvedEquity?.equityPct ?? 20;
      const behindBuffer = playersBehindCount >= 1 ? 0.04 : 0.01;
      if (eq >= potOdds.requiredEquity + behindBuffer) {
        primary = 'call';
        acceptable = playersBehindCount >= 1 || boardDanger || multiStreetAggression >= 2 ? ['fold'] : [];
        closeSpot = acceptable.includes('fold');
        principle = 'Compare realistic action-conditioned equity against very favorable river pot odds';
        const behindTxt = playersBehindCount >= 1
          ? ` Even though ${playersBehindCount} player${playersBehindCount > 1 ? 's remain' : ' remains'} behind you (who could still raise) and the board completed draws,`
          : '';
        explanation = `Facing ${betDescriptor} requires only ${neededPct}% equity (${potOdds.ratioLabel}${ctx.sidePotNote}).${behindTxt} Against realistic action-conditioned ranges from prior betting, ${made.detailedCategory} retains ~${eqPct}% estimated equity—making a call defensible for this price${acceptable.includes('fold') ? ', while folding conservatively is also reasonable given prior multiway strength and a player left behind' : ''}.`;
        sources = ['pot_odds_pokerstars', 'river_strategy_upswing', 'three_way_heuristics_gtowizard'];
      } else {
        primary = 'fold';
        acceptable = eq >= potOdds.requiredEquity - 0.02 ? ['call'] : [];
        principle = 'Even cheap river prices require enough realistic equity against narrowed betting ranges';
        explanation = `Facing ${betDescriptor} (${potOdds.ratioLabel}, requiring ${neededPct}% equity), prior multiway betting narrows opponent ranges heavily toward ${describeStrongerPossibleHands(made, tex)}, leaving ${made.detailedCategory} with only ~${eqPct}% estimated equity.`;
        sources = ['pot_odds_pokerstars', 'river_strategy_upswing'];
      }
    }
    // 0b. Premium one-pair hand (Overpair / TPTK) facing SEVERE multiway passive aggression (Hands #50 Turn & #55 Turn!)
    else if (isDowngradedPremiumFacingPressure) {
      const eq = resolvedEquity?.equity ?? 0.25;
      const eqPct = resolvedEquity?.equityPct ?? 25;
      const hasDominatedOneCardFlush = !isRiver && drawInfo.isOneCardFlushDraw && !drawInfo.hasNutFlushDraw;
      primary = 'fold';
      // Allow calling only as marginal when price is reasonable and no flush + player behind compounds domination
      if (eq >= potOdds.requiredEquity - 0.02 && !(tex.flushPossible && playersBehindCount >= 1 && callersOfBet >= 1)) {
        marginalActions = ['call'];
      }
      principle = tex.flushPossible
        ? 'Reassess overpairs and top pair when a flush completes and passive opponents show multiway strength'
        : 'Do not stay committed to top pair or an overpair against sustained multiway passive aggression';

      const contextBits = [];
      if (passiveLeadAfterHeroRaise) {
        contextBits.push('a passive opponent called your earlier raise and then led heavily');
      } else if (aggIsPassive) {
        contextBits.push(`a passive opponent fired ${betDescriptor}`);
      }
      if (callersOfBet >= 1) {
        const allInCallerSuffix = allInCallersCount >= 1
          ? ` (${allInCallersCount === callersOfBet ? 'all-in' : `including ${allInCallersCount} all-in`})`
          : '';
        contextBits.push(`${callersOfBet} opponent${callersOfBet > 1 ? 's have' : ' has'} already called${allInCallerSuffix}`);
      }
      if (priorAllInOppsCount >= 1) {
        contextBits.push(`${priorAllInOppsCount} other player${priorAllInOppsCount > 1 ? 's were' : ' was'} already all-in`);
      }
      if (playersBehindCount >= 1) {
        contextBits.push(`${playersBehindCount} player${playersBehindCount > 1 ? 's still remain' : ' still remains'} to act behind you`);
      }
      const flushDrawWarn = hasDominatedOneCardFlush
        ? ` Although you hold a one-card ${drawInfo.draws.join(' / ')} draw, an opponent may already have a completed flush and higher cards in that suit dominate you—and you are not guaranteed to realize raw equity with more action ahead.`
        : '';
      const turnChangeWarn = flushCompletedThisStreet
        ? ' The turn card completed a possible flush.'
        : tex.turnOrRiverChanges.length
          ? ` The board texture worsened (${tex.turnOrRiverChanges.join('; ')}).`
          : '';
      const futureBetClause = isRiver
        ? 'with no more cards left to come'
        : ctx.allInClosesHand
          ? 'with all remaining chips going in and no further betting'
          : 'with future betting obligations still ahead';
      explanation = `Your ${made.detailedCategory} started strong, but you must reassess relative strength when the action intensifies: ${contextBits.join(', ')}.${turnChangeWarn}${flushDrawWarn} Against narrowed, action-conditioned ranges (${describeStrongerPossibleHands(made, tex)}), your estimated equity is ~${eqPct}% versus ${neededPct}% immediate pot odds (${potOdds.ratioLabel}${ctx.sidePotNote}) ${futureBetClause}. Folding preserves your stack rather than paying off multiway strength.`;
      sources = tex.flushPossible
        ? ['flush_turns_upswing', 'multiway_tips_gtowizard', 'three_way_heuristics_gtowizard']
        : ['multiway_tips_gtowizard', 'passive_tables_upswing', 'three_way_heuristics_gtowizard'];
    }
    // 1. Monster hands -> raise for value
    else if (effectiveStrength === 'monster') {
      if (snapshot.legalActions?.canRaise && !boardDanger) {
        primary = 'raise';
        acceptable = ['call'];
        principle = 'Raise monster hands for value against loose callers';
        const calledBy = isRiver
          ? 'top pair, two pair, or worse made hands'
          : 'top pair, two pair, or drawing hands';
        explanation = `${made.detailedCategory} is a powerhouse facing ${betDescriptor}. Raising extracts maximum value from loose-passive opponents who will often call with ${calledBy}. Calling is a lower-variance alternative.`;
        sources = ['calling_stations_upswing', 'passive_tables_upswing'];
      } else {
        primary = 'call';
        acceptable = snapshot.legalActions?.canRaise ? ['raise'] : [];
        principle = 'Continue with very strong hands while respecting board texture';
        explanation = `With ${made.detailedCategory} facing ${betDescriptor}, calling keeps weaker hands in the pot while managing risk against ${describeStrongerPossibleHands(made, tex)}.`;
        sources = ['passive_tables_upswing'];
      }
    }
    // 2. Pair + Strong Draw facing a bet (Section 11 & Item 1 Hand #59: A♣T♣ Top Pair + Nut Flush Draw!)
    // Evaluated BEFORE generic one-pair / passive-aggression heuristics so strong combo draws with favorable odds are NEVER overfolded!
    else if (
      hasPairPlusStrongDraw &&
      !facingRaisePostflop &&
      (drawHasDirectOdds ||
        drawHasImpliedOdds ||
        (resolvedEquity && resolvedEquity.equity >= potOdds.requiredEquity + 0.04) ||
        (!severeMultiwayAggression && betPctOfPot <= 1.05))
    ) {
      primary = 'call';
      const clearlyAheadOfOdds =
        drawHasDirectOdds || (resolvedEquity && resolvedEquity.equity >= potOdds.requiredEquity + 0.08);
      acceptable = snapshot.legalActions?.canRaise && !isMultiway && !severeMultiwayAggression
        ? ['raise']
        : !clearlyAheadOfOdds && betPctOfPot >= 0.85
          ? ['fold']
          : [];
      principle = 'Continue with pair-plus-strong-draw combinations when pot odds, nut outs, and showdown value justify calling';
      const eqSummary = resolvedEquity
        ? ` (~${resolvedEquity.equityPct}% estimated action-conditioned equity)`
        : '';
      const closeActionNote = ctx.closesAction
        ? ' You also close the action with no players left behind, guaranteeing you see the next card cleanly.'
        : '';
      explanation = `Facing ${betDescriptor} (${potOdds.ratioLabel}, requiring ${neededPct}% immediate equity${ctx.sidePotNote}), ${made.detailedCategory} plus ${drawInfo.draws.join(' + ')} gives you ~${rawNextPct}% raw (~${cleanNextPct}% clean-out) flush/straight draw equity on the next card alone—plus existing top-pair/made-hand showdown value${eqSummary} and implied odds when you hit.${closeActionNote} Calling is clearly preferred over folding.`;
      sources = ['flush_draws_upswing', 'pot_odds_pokerstars', 'outs_pokerstars'];
    }
    // 3. Strong hands (genuine top/intermediate two pair, trips, overpair, strong top pair on safe boards)
    else if (effectiveStrength === 'strong') {
      const canValueRaiseTwoPair =
        made.category >= 2 &&
        !made.isSharedBoardTwoPair &&
        made.subType !== 'bottom_two_pair' &&
        !boardDanger &&
        !facingRaisePostflop &&
        !oppRaisedPriorStreet &&
        !(isRiver && aggIsPassive && multiStreetAggression >= 2) &&
        (!resolvedEquity || resolvedEquity.equity >= 0.58) &&
        snapshot.legalActions?.canRaise &&
        betPctOfPot <= 0.75;

      if (facingRaisePostflop && aggIsPassive && (made.category <= 1 || (made.category === 2 && made.subType !== 'top_two_pair'))) {
        primary = betPctOfPot > 0.8 ? 'fold' : 'call';
        acceptable = [primary === 'fold' ? 'call' : 'fold'];
        closeSpot = true;
        principle = 'Respect raises from passive opponents even when holding vulnerable two pair or strong one pair';
        explanation = `You have ${made.detailedCategory}, which looks strong—but a passive player (${aggOpp?.name || 'your opponent'}) making ${betDescriptor} rarely bluffs. Their range skews heavily toward ${describeStrongerPossibleHands(made, tex)}. Calling to evaluate or folding conservatively are both defensible rather than stacking off blindly.`;
        sources = ['calling_stations_upswing', 'passive_tables_upswing'];
      } else if (canValueRaiseTwoPair) {
        primary = 'raise';
        acceptable = ['call'];
        principle = isRiver ? 'Raise strong two-pair+ hands for river value when clearly ahead of betting ranges' : 'Raise strong two-pair+ hands for value and protection';
        explanation = `With ${made.detailedCategory} facing ${betDescriptor}, raising extracts extra value${isRiver ? ' from worse made hands' : ' from top pairs and draws'}. Calling is also a reasonable alternative if the bettor is very tight or the board is coordinated.`;
        sources = ['calling_stations_upswing', 'passive_tables_upswing'];
      } else {
        primary = 'call';
        if (
          snapshot.legalActions?.canRaise &&
          !boardDanger &&
          !facingRaisePostflop &&
          !oppRaisedPriorStreet &&
          made.subType !== 'bottom_two_pair' &&
          (!resolvedEquity || resolvedEquity.equity >= 0.58) &&
          betPctOfPot <= 0.65 &&
          (made.category >= 2 || (made.subType === 'top_pair_strong' && !isRiver && callersOfBet === 0))
        ) {
          acceptable = ['raise'];
        } else if (made.category === 2 && (oppRaisedPriorStreet || (isRiver && aggIsPassive && betPctOfPot >= 0.55))) {
          acceptable = ['fold'];
          closeSpot = true;
        }
        principle = made.category >= 2
          ? 'Call rather than raise vulnerable two pair against multi-street passive strength'
          : 'Call with strong one-pair hands to keep weaker hands in without bloating multiway pots';
        explanation = `${made.detailedCategory} is strong enough to call ${betDescriptor}${ctx.sidePotNote}, keeping weaker pairs and occasional bluffs in your opponent’s range without isolating yourself against ${describeStrongerPossibleHands(made, tex)}${acceptable.includes('fold') ? '. Folding conservatively is also defensible given prior passive aggression' : acceptable.includes('raise') ? '. Raising is also a defensible alternative to extract from weaker hands, though calling keeps the pot controlled' : ''}.`;
        sources = ['passive_tables_upswing', 'multiway_tips_gtowizard'];
      }
    }
    // 4. Medium hands (downgraded set on 4-straight turn, non-nut straight on 3-flush/4-straight board, downgraded overpair/top pair, shared two pair, low flush on 4-flush board)
    else if (effectiveStrength === 'medium') {
      const strongerHandsTxt = describeStrongerPossibleHands(made, tex);
      const eq = resolvedEquity?.equity ?? 0.35;
      // Hand #8: Straight on a flush-completing board facing heavy multiway bet + callers (especially with zero flush redraw!)
      const straightOnFlushBoardVsHeavyPressure =
        made.category === 4 &&
        tex.flushPossible &&
        (severeMultiwayAggression || (callersOfBet >= 1 && betPctOfPot >= 0.40) || facingRaisePostflop);
      // Hand #23: Non-nut straight on 3-flush / 4-straight board (e.g., T5o on J-K-Q-8-9 w/ 3 hearts) facing passive river bet -> Call (NOT Raise!)
      const vulnerableStraightVsBet =
        !straightOnFlushBoardVsHeavyPressure &&
        made.category === 4 &&
        (tex.flushPossible || tex.fourToStraight || tex.isPaired) &&
        !facingRaisePostflop &&
        betPctOfPot <= 0.85;
      // Hand #60 Turn: Set on 4-straight turn still has 10 full-house/quads outs (~22% river redraw!)
      const setWithBoatOutsOnTurn = !isRiver && made.category === 3 && (tex.fourToStraight || tex.fourToFlush) && betPctOfPot <= 0.85 && !facingRaisePostflop;
      // Hand #59 Turn: Bottom Two Pair facing a passive turn raise -> Call or Fold are both defensible (never blindly stack off!)
      const bottomTwoVsTurnRaise =
        !isRiver &&
        made.subType === 'bottom_two_pair' &&
        facingRaisePostflop &&
        aggIsPassive;
      const scarySpot =
        !straightOnFlushBoardVsHeavyPressure &&
        !vulnerableStraightVsBet &&
        !setWithBoatOutsOnTurn &&
        !bottomTwoVsTurnRaise &&
        (facingRaisePostflop ||
          oppRaisedPriorStreet ||
          (aggIsPassive && betPctOfPot >= 0.65) ||
          (callersOfBet >= 2 && betPctOfPot >= 0.35) ||
          (callersOfBet >= 1 && betPctOfPot >= 0.50) ||
          (tex.flushPossible && aggIsPassive && betPctOfPot >= 0.45 && (isMultiway || playersBehindCount >= 1)) ||
          (isRiver && aggIsPassive && betPctOfPot >= 0.55));

      if (straightOnFlushBoardVsHeavyPressure) {
        const eqPct = resolvedEquity?.equityPct ?? Math.round(eq * 100);
        const noFlushCardNote = heroFlushCardsOnFlushBoard === 0
          ? ` Crucially, you hold no ${flushSuitName} and have zero outs to improve against an already completed flush.`
          : ` Even with one ${flushSuitName} redraw, an opponent can already hold a higher made flush.`;
        const changeNote = flushCompletedThisStreet
          ? ' The latest card completed a possible flush'
          : ' Three cards to a flush are on the board';
        if (eq >= potOdds.requiredEquity - 0.03 || (potOdds.requiredEquity <= 0.25 && eq >= potOdds.requiredEquity - 0.06)) {
          primary = 'call';
          acceptable = ['fold'];
          closeSpot = true;
          principle = 'Reassess straights on flush-completing boards when facing multiway aggression with no flush redraw';
          explanation = `${changeNote} (${formatCards(snapshot.board)}) and you face ${betDescriptor}${callersOfBet ? ` plus ${callersOfBet} caller${callersOfBet > 1 ? 's' : ''}` : ''}.${noFlushCardNote} Because your pot odds are attractive (${potOdds.ratioLabel}, requiring ${neededPct}% equity vs ~${eqPct}% estimated against narrowed multiway ranges), calling is defensible—but folding is also a reasonable disciplined alternative against heavy passive multiway strength.`;
        } else {
          primary = 'fold';
          acceptable = eq >= potOdds.requiredEquity - 0.08 ? ['call'] : [];
          closeSpot = acceptable.includes('call');
          principle = 'Consider folding straights with no flush redraw against heavy multiway aggression on flush boards';
          explanation = `${changeNote} (${formatCards(snapshot.board)}) and you face ${betDescriptor}${callersOfBet ? ` plus ${callersOfBet} caller${callersOfBet > 1 ? 's' : ''}` : ''}.${noFlushCardNote} Against narrowed multiway ranges (~${eqPct}% estimated equity vs ${neededPct}% required pot odds), folding avoids drawing dead against a completed flush${acceptable.includes('call') ? ', though calling is a close alternative if pot odds are steep enough' : ''}.`;
        }
        sources = ['flush_turns_upswing', 'multiway_tips_gtowizard', 'pot_odds_pokerstars'];
      } else if (bottomTwoVsTurnRaise) {
        primary = betPctOfPot > 0.85 || (resolvedEquity && resolvedEquity.equity < potOdds.requiredEquity - 0.05) ? 'fold' : 'call';
        acceptable = [primary === 'fold' ? 'call' : 'fold'];
        closeSpot = true;
        principle = 'Treat bottom two pair cautiously when a passive opponent raises the turn';
        explanation = `Even though you made ${made.detailedCategory}, a normally passive opponent (${aggOpp?.name || 'your opponent'}) raising ${betDescriptor} heavily represents ${strongerHandsTxt}. Folding to a passive turn raise is very defensible, while calling once to see a river (with 4 full-house outs and occasional overplayed top pairs) is a close alternative—avoid reraising.`;
        sources = ['passive_tables_upswing', 'multiway_tips_gtowizard', 'pot_odds_pokerstars'];
      } else if (vulnerableStraightVsBet) {
        primary = 'call';
        acceptable = betPctOfPot >= 0.55 || callersOfBet >= 1 ? ['fold'] : [];
        closeSpot = acceptable.includes('fold');
        principle = 'Call rather than raise non-nut straights on flush-possible or four-straight boards against passive bets';
        explanation = `Even though you completed ${made.detailedCategory}, ${formatCards(snapshot.board)} makes ${strongerHandsTxt} clearly possible. Raising a passive opponent’s ${betDescriptor} mostly gets called or reraised by better hands (higher straights or flushes) while folding out worse one- and two-pair hands. Calling preserves your showdown value without over-committing${acceptable.includes('fold') ? ', and folding conservatively is also defensible if the bettor is extremely tight' : ''}.`;
        sources = ['river_strategy_upswing', 'multiway_tips_gtowizard', 'passive_tables_upswing'];
      } else if (setWithBoatOutsOnTurn) {
        primary = 'call';
        acceptable = ['fold'];
        closeSpot = true;
        principle = 'Call manageable turn bets with a set on four-straight boards when full-house redraws and pot odds help';
        explanation = `Even though ${formatCards(snapshot.board)} puts four to a ${tex.fourToStraight ? 'straight' : 'flush'} on board, your ${made.detailedCategory} still has 10 river outs to a full house or quads (~22% to improve on the river) plus live showdown equity if the bettor doesn’t have it. Calling ${betDescriptor} is defensible, while folding conservatively is also reasonable if the bettor is extremely tight—reassess cleanly on the river if you don’t pair the board.`;
        sources = ['pot_odds_pokerstars', 'outs_pokerstars', 'multiway_tips_gtowizard'];
      } else if (scarySpot) {
        primary = 'fold';
        acceptable = betPctOfPot <= 0.65 && !facingRaisePostflop && callersOfBet === 0 && eq >= potOdds.requiredEquity ? ['call'] : [];
        if (!acceptable.includes('call') && eq >= potOdds.requiredEquity - 0.02 && betPctOfPot <= 0.75 && callersOfBet <= 1) {
          marginalActions = ['call'];
        }
        principle = made.category === 5
          ? 'Reevaluate low flushes on four-flush boards against heavy aggression'
          : 'Release vulnerable made hands facing heavy multiway or passive aggression';
        const eqClause = resolvedEquity ? ` (~${resolvedEquity.equityPct}% estimated action-conditioned equity vs ${neededPct}% required pot odds)` : '';
        explanation = `${made.detailedCategory} loses relative value here: facing ${betDescriptor}${oppRaisedPriorStreet ? ' after an opponent already raised an earlier street' : ''}${callersOfBet ? ` with ${callersOfBet} caller${callersOfBet > 1 ? 's' : ''} already in` : ''}${aggIsPassive ? ' from a passive opponent' : ''}${playersBehindCount ? ` and ${playersBehindCount} player${playersBehindCount > 1 ? 's' : ''} behind` : ''}${eqClause}, you are frequently up against ${strongerHandsTxt}. Folding preserves chips${acceptable.includes('call') ? ', though calling is a reasonable alternative against smaller sizing' : ''}.`;
        sources = tex.flushPossible
          ? ['flush_turns_upswing', 'multiway_tips_gtowizard', 'passive_tables_upswing']
          : ['multiway_tips_gtowizard', 'passive_tables_upswing'];
      } else {
        primary = 'call';
        acceptable = betPctOfPot >= 0.50 || isMultiway || playersBehindCount >= 1 ? ['fold'] : [];
        closeSpot = acceptable.includes('fold');
        principle = 'Call manageable bets with medium-strength hands rather than raising';
        explanation = `Facing ${betDescriptor} (${potOdds.ratioLabel}, needing ${neededPct}% equity), calling with ${made.detailedCategory} is reasonable to realize your showdown value while keeping ${strongerHandsTxt} from building a massive pot.`;
        sources = ['pot_odds_pokerstars', 'passive_tables_upswing'];
      }
    }
    // 5. Monotone / 3-Flush Weak One-Card Flush Draw (Section 10 — Hand #4 & Hand #48 TT w/ one spade on J-5-2-4!)
    else if (isWeakMonotoneDraw) {
      primary = 'fold';
      // When facing substantial passive aggression PLUS another caller (e.g., Hand #48: TT w/ one spade on J♠5♠2♦4♠ turn bet + caller),
      // calling is a genuine mistake rather than merely marginal!
      const heavyMultiwayFlushPressure = severeMultiwayAggression || (callersOfBet >= 1 && betPctOfPot >= 0.45);
      marginalActions = !facingRaisePostflop && !heavyMultiwayFlushPressure && betPctOfPot <= 0.70 ? ['call'] : [];
      const pairContext = made.category === 1 && !made.boardPlays
        ? `Your ${made.detailedCategory} is vulnerable to higher pairs, two pair, and already-completed flushes, and your `
        : 'You have ';
      principle = made.category === 1 && !made.boardPlays
        ? 'Fold vulnerable pocket pairs paired with non-nut one-card flush draws against multiway aggression'
        : 'Distinguish theoretical draw outs from clean winning outs on three-flush boards';
      explanation = `${pairContext}${drawInfo.draws.join(' + ')} (${drawInfo.totalOuts} theoretical draw cards, ~${rawNextPct}% on the next card) faces ${betDescriptor}${callersOfBet ? ` plus ${callersOfBet} caller${callersOfBet > 1 ? 's' : ''}` : ''} (${potOdds.ratioLabel}, requiring ${neededPct}% immediate equity). On a three-flush board with only one non-nut flush card, an opponent may already hold a completed flush and higher cards in that suit dominate your draw. Folding cleanly saves chips against multiway strength.`;
      sources = ['flush_draws_upswing', 'outs_pokerstars', 'pot_odds_pokerstars'];
    }
    // 6. Clean Drawing Hands (non-river)
    else if (!isRiver && drawInfo.totalOuts >= 4 && (drawHasDirectOdds || drawHasImpliedOdds || drawInfo.hasStrongComboDraw)) {
      primary = 'call';
      if (drawInfo.hasStrongComboDraw && snapshot.legalActions?.canRaise && !isMultiway && !table.lowFoldEquity) {
        acceptable = ['raise'];
      } else if (!drawHasDirectOdds) {
        acceptable = ['fold'];
      }
      principle = 'Call draws when clean outs, pot odds, and implied odds justify the price';
      const cautionText = drawInfo.drawCautions.length ? ` Caution: ${drawInfo.drawCautions.join(' ')}` : '';
      const ruleNote =
        snapshot.street === 'flop'
          ? ` Next-card completion is ~${cleanNextPct}% using ${drawInfo.cleanOuts} clean out${drawInfo.cleanOuts === 1 ? '' : 's'} out of ${drawInfo.totalOuts} total (~${rawRiverPct}% by the river if both cards are seen; Rule of 4 gives ~${Math.round(drawInfo.ruleOf4Or2Approx * 100)}% as an approximation, though calling the flop does NOT guarantee a free river).`
          : ` River hit chance is ~${cleanNextPct}% (${drawInfo.cleanOuts} clean of ${drawInfo.totalOuts} total outs; Rule of 2 ≈ ${Math.round(drawInfo.ruleOf4Or2Approx * 100)}%).`;
      explanation = `With ${drawInfo.draws.join(' + ')}, calling ${formatMoney(snapshot.toCall)} into a final pot of ${formatMoney(potOdds.finalPot)} gives ${potOdds.ratioLabel} (requiring ${neededPct}% immediate equity).${ruleNote}${cautionText}${!drawHasDirectOdds && drawHasImpliedOdds ? ' While immediate next-card odds fall slightly short, deep stacks and loose opponents who pay off completed draws provide implied odds—though folding is also a reasonable conservative alternative.' : ''}`;
      sources = ['pot_odds_pokerstars', 'outs_pokerstars', 'flush_draws_upswing'];
    }
    // 7. Weak / Marginal Hands & Insufficient Draws -> Fold
    else {
      primary = 'fold';
      if (made.subType === 'second_pair' && !isMultiway && betPctOfPot <= 0.35 && !aggIsPassive) {
        acceptable = ['call'];
        closeSpot = true;
      }

      if (!isRiver && drawInfo.totalOuts >= 4) {
        principle = 'Fold draws when the bet price and dirty outs outweigh your winning chances';
        const cautionText = drawInfo.drawCautions.length ? ` ${drawInfo.drawCautions.join(' ')}` : '';
        explanation = `Facing ${betDescriptor} (${potOdds.ratioLabel}, requiring ${neededPct}% immediate equity), your ${drawInfo.draws.join(' + ')} has ${drawInfo.totalOuts} theoretical outs (${drawInfo.cleanOuts} clean, ~${cleanNextPct}% clean next-card probability).${cautionText} Chasing draws without the right price or strong implied odds is a long-term leak—even on hands where you happen to hit.`;
        sources = ['pot_odds_pokerstars', 'outs_pokerstars', 'flush_draws_upswing'];
      } else if (isScaryFourCardRiver) {
        // Hands #31 (Q6s no spade on 4-spade river) & #60 (44 set on 4-straight river)
        const eqClause = resolvedEquity ? ` (~${resolvedEquity.equityPct}% estimated equity vs ${neededPct}% required pot odds)` : '';
        const threatKind = tex.fourToFlush ? 'four-to-a-flush' : 'four-to-a-straight';
        principle = `Fold one-pair, two-pair, and set hands to substantial passive river bets on ${threatKind} boards`;
        explanation = `Even though ${made.detailedCategory} is formally strong, ${formatCards(snapshot.board)} puts ${threatKind} on board. Facing ${betDescriptor} from a passive opponent${eqClause}, their betting range skews overwhelmingly toward ${describeStrongerPossibleHands(made, tex)}. Folding avoids paying off completed draws on the river.`;
        sources = ['river_strategy_upswing', 'passive_tables_upswing', 'multiway_tips_gtowizard'];
      } else {
        principle = isRiver ? 'Fold weak bluff-catchers against value-heavy river bets' : 'Fold weak pairs and missed hands when facing aggression';
        const multiwayNote = callersOfBet > 0 ? ` with ${callersOfBet} other player${callersOfBet > 1 ? 's' : ''} already calling` : '';
        const boardNote = made.boardOnlyNote ? ` ${made.boardOnlyNote}` : '';
        const changeNote = tex.turnOrRiverChanges.length ? ` The latest card changed the board (${tex.turnOrRiverChanges.join('; ')}).` : '';
        explanation = `You hold ${made.detailedCategory} facing ${betDescriptor}${multiwayNote}.${boardNote}${changeNote} Against loose-passive opponents who rarely bluff, you are far too often behind ${describeStrongerPossibleHands(made, tex)}. Folding cleanly saves money.`;
        sources = ['passive_tables_upswing', 'multiway_tips_gtowizard', 'quick_tips_upswing'];
      }
    }

    // Postflop equity-vs-pot-odds consistency guard (Item 1 Hand #59 on River & Item 3 Hand #26 on Turn!):
    // Never let generic hand-ranking labels override heavily unfavorable action-conditioned equity estimates
    // without real draw / implied-odds justification!
    if (facingBet && resolvedEquity && !made.boardPlays) {
      const eq = resolvedEquity.equity;
      const eqPct = resolvedEquity.equityPct;
      const req = potOdds.requiredEquity;
      const reqPct = potOdds.requiredEquityPct;
      if (isRiver) {
        if (primary === 'raise' && eq < 0.55) {
          primary = eq >= req ? 'call' : 'fold';
          acceptable = primary === 'call' ? ['fold'] : [];
        }
        if ((primary === 'call' || primary === 'raise') && eq < req - 0.05) {
          primary = 'fold';
          acceptable = [];
          marginalActions = eq >= req - 0.09 ? ['call'] : [];
          closeSpot = false;
          principle = 'Never pay off or raise river bets when estimated equity against the betting range falls clearly below pot odds';
          explanation = `Even with ${made.detailedCategory}, prior aggression${oppRaisedPriorStreet ? ' (including an earlier-street raise)' : ''} and ${betDescriptor} from a passive opponent narrow their betting range heavily toward ${describeStrongerPossibleHands(made, tex)}. Your estimated equity (~${eqPct}%) is well below the ${reqPct}% required pot odds (${potOdds.ratioLabel}) with no cards left to come—folding cleanly saves chips.`;
          sources = ['river_strategy_upswing', 'pot_odds_pokerstars', 'passive_tables_upswing'];
        }
      } else {
        // Turn / Flop reconciliation (e.g., Hand #26: A3s on 7♣ 7♠ A♦ 4♦ with 11.5% equity vs 23.7% required!)
        const hasRealImpliedDraw =
          drawInfo.cleanOuts >= 5 ||
          (drawInfo.hasFlushDraw && drawInfo.flushDrawQuality !== 'weak_one_card') ||
          drawInfo.hasOESD ||
          (made.category === 3 && (tex.fourToStraight || tex.fourToFlush));
        if (!hasRealImpliedDraw && (primary === 'call' || primary === 'raise') && eq < req - 0.06) {
          primary = 'fold';
          acceptable = [];
          marginalActions = eq >= req - 0.09 ? ['call'] : [];
          closeSpot = false;
          const sharedNote = made.isSharedBoardTwoPair
            ? ' Your hand is top/paired hole card plus a shared board pair—not genuine independent two pair—and faces strong kicker domination and trips.'
            : '';
          principle = 'Reconcile estimated equity against pot odds instead of calling based on hand-ranking labels alone';
          explanation = `Although you hold ${made.detailedCategory}, facing ${betDescriptor}${aggIsPassive ? ' from a passive opponent' : ''} requires ${reqPct}% immediate equity (${potOdds.ratioLabel}) while your estimated action-conditioned equity is only ~${eqPct}%.${sharedNote} Without a strong draw or realistic implied odds to bridge that gap, folding preserves your stack rather than paying off ${describeStrongerPossibleHands(made, tex)}.`;
          sources = ['pot_odds_pokerstars', 'passive_tables_upswing', 'multiway_tips_gtowizard'];
        }
      }
    }

    // Consistency guard for postflop all-in calls that close the action (100% showdown equity realized)
    if (ctx.allInClosesHand && primary === 'fold' && !isRiver) {
      resolvedEquity = resolveDecisionRangeEquity(snapshot, resolvedEquity);
      const eq = resolvedEquity?.equity ?? 0;
      const eqPct = resolvedEquity?.equityPct ?? 0;
      const req = potOdds.requiredEquity;
      const reqPct = potOdds.requiredEquityPct;
      const isFlushVulnerableStraight =
        made.category === 4 &&
        tex.flushPossible &&
        heroFlushCardsOnFlushBoard === 0 &&
        (callersOfBet >= 1 || severeMultiwayAggression);
      if (eq >= req + 0.05) {
        primary = 'call';
        acceptable = isFlushVulnerableStraight && eq < req + 0.18 ? ['fold'] : [];
        closeSpot = acceptable.includes('fold');
        principle = isFlushVulnerableStraight
          ? 'Weigh attractive action-closing all-in pot odds against having zero outs vs a completed flush'
          : 'Call action-closing all-ins when showdown equity clearly beats required pot odds';
        const straightNoFlushTail = isFlushVulnerableStraight
          ? ` Keep in mind you hold no ${flushSuitName} and cannot improve to beat an already completed flush, so folding conservatively is also defensible when multiple passive opponents show strength.`
          : '';
        explanation = `Facing an all-in that closes the action (${potOdds.ratioLabel}, requiring only ${reqPct}% equity${ctx.sidePotNote}), you see the full runout with zero future betting. Your ${made.detailedCategory}${drawInfo.draws.length ? ` + ${drawInfo.draws.join(' + ')}` : ''} carries ~${eqPct}% estimated showdown equity against the opponent’s estimated range—above the ${reqPct}% needed, making calling defensible.${straightNoFlushTail}`;
        sources = ['pot_odds_pokerstars', 'outs_pokerstars'];
      } else if (eq >= req - 0.02) {
        acceptable = acceptable.includes('call') ? acceptable : [...acceptable, 'call'];
        closeSpot = true;
      }
    }
  }

  // Grade Hero's actual chosen action SEPARATELY from bet/raise sizing!
  let actionAssessment = 'good';
  let assessment = 'good';
  let sizingFeedback = null;
  const mistakeTags = [];

  if (chosen === primary) {
    actionAssessment = 'good';
  } else if (acceptable.includes(chosen)) {
    actionAssessment = closeSpot ? 'uncertain' : 'reasonable';
  } else if (marginalActions.includes(chosen)) {
    actionAssessment = 'marginal';
  } else {
    if (chosen === 'call' && primary === 'fold') {
      const isDrawSpot = !isRiver && drawInfo.totalOuts >= 4;
      actionAssessment =
        made.strengthTier === 'weak' || betPctOfPot >= 0.65 || callersOfBet >= 1 || facingRaisePostflop
          ? 'significant_mistake'
          : 'likely_mistake';
      mistakeTags.push('incorrect_call');
      if (isDrawSpot) mistakeTags.push('draw_mistake');
      if (made.category === 1 && !made.boardPlays) mistakeTags.push('overvalued_pair');
    } else if (chosen === 'fold' && (primary === 'call' || primary === 'raise' || primary === 'bet' || primary === 'check')) {
      actionAssessment = primary === 'check' || effectiveStrength === 'monster' || effectiveStrength === 'strong'
        ? 'significant_mistake'
        : 'likely_mistake';
      mistakeTags.push('incorrect_fold');
      if (!isRiver && drawInfo.cleanOuts >= 8) mistakeTags.push('draw_mistake');
    } else if (chosen === 'check' && primary === 'bet') {
      actionAssessment = effectiveStrength === 'monster' ? 'likely_mistake' : 'marginal';
      mistakeTags.push('missed_value');
    } else if ((chosen === 'bet' || chosen === 'raise') && (primary === 'check' || primary === 'fold')) {
      const isThinValueBet = made.category >= 1 && !made.boardPlays && effectiveStrength !== 'weak';
      actionAssessment = effectiveStrength === 'weak' && (table.isLoosePassiveTable || isMultiway)
        ? 'significant_mistake'
        : isThinValueBet
          ? 'marginal'
          : 'likely_mistake';
      if (!isThinValueBet) mistakeTags.push('unnecessary_bluff');
    } else if (chosen === 'call' && primary === 'raise') {
      actionAssessment = 'marginal';
      mistakeTags.push('missed_value');
    } else if (chosen === 'raise' && primary === 'call') {
      actionAssessment = made.category <= 1 ? 'likely_mistake' : 'marginal';
      if (made.category <= 1) mistakeTags.push('overvalued_pair');
    } else {
      actionAssessment = 'likely_mistake';
    }
  }

  assessment = actionAssessment;

  // Evaluate postflop bet/raise sizing independently using the EFFECTIVE contestable wager & Hero's actual stack!
  const isHeroUnavoidableAllIn =
    chosenRaw === 'allin_bet' ||
    chosenRaw === 'allin_raise' ||
    (Number.isFinite(heroRemainingStack) && wager.effectiveWagerAmount >= heroRemainingStack);

  if ((chosen === 'bet' || chosen === 'raise') && wager.effectiveWagerAmount > 0 && snapshot.pot > 0) {
    const isActionSound = actionAssessment === 'good' || actionAssessment === 'reasonable' || actionAssessment === 'uncertain';
    const basePot = chosen === 'raise' ? snapshot.pot + ctx.effectiveToCall : snapshot.pot;
    const effectiveSizeAmt = chosen === 'raise' ? wager.effectiveWagerTo : wager.effectiveWagerAmount;
    const effectivePct = effectiveSizeAmt / Math.max(1, basePot);
    const effectivePctRounded = Math.round(effectivePct * 100);
    const targetFrac = recommendedSizeFraction || (chosen === 'raise' ? 0.75 : 0.6);
    const targetPct = Math.round(targetFrac * 100);
    const rawTargetCents = Math.max(5, Math.round((snapshot.pot * targetFrac) / 5) * 5);
    const targetCents = Number.isFinite(maxLegalEffectiveBet) ? Math.min(rawTargetCents, maxLegalEffectiveBet) : rawTargetCents;

    const gerund = chosen === 'raise' ? 'Raising' : 'Betting';
    const effectiveCapNote = wager.hasUncallableExcess
      ? ` (Note: although the nominal shove was ${formatMoney(wager.nominalWagerTo)}, only ${formatMoney(effectiveSizeAmt)} could actually be contested against the remaining opponent stack; the extra ${formatMoney(wager.uncallableExcess)} could not be called.)`
      : '';

    if (isActionSound) {
      if (effectivePct > 2.2) {
        sizingFeedback = {
          verdict: 'severely_oversized',
          label: 'Oversized Bet',
          effectiveAmount: effectiveSizeAmt,
          nominalAmount: wager.nominalWagerTo,
          effectivePctOfPot: effectivePctRounded,
          note: `${gerund} for value is the right action, but sizing ${formatMoney(effectiveSizeAmt)} (${effectivePctRounded}% of the ${formatMoney(basePot)} pot) is heavily oversized.${effectiveCapNote} Even against loose opponents, an oversized shove risks folding out weaker pairs and draws that would happily call a ~${targetPct}% pot value bet (~${formatMoney(targetCents)}).`
        };
        if (assessment === 'good') assessment = effectivePct > 2.8 ? 'marginal' : 'reasonable';
      } else if (effectivePct > 1.45) {
        sizingFeedback = {
          verdict: 'oversized',
          label: 'Slightly Oversized',
          effectiveAmount: effectiveSizeAmt,
          nominalAmount: wager.nominalWagerTo,
          effectivePctOfPot: effectivePctRounded,
          note: `${gerund} for value is the right action, though ${formatMoney(effectiveSizeAmt)} (${effectivePctRounded}% pot) is on the large side.${effectiveCapNote} Sizing closer to ~${targetPct}%–100% pot (~${formatMoney(targetCents)}) generally gets called by a wider range of weaker hands.`
        };
        if (assessment === 'good') assessment = 'reasonable';
      } else if (!isHeroUnavoidableAllIn && effectivePct < 0.22 && (effectiveStrength === 'monster' || effectiveStrength === 'strong') && maxLegalEffectiveBet > targetCents) {
        sizingFeedback = {
          verdict: 'undersized',
          label: 'Undersized Value Bet',
          effectiveAmount: effectiveSizeAmt,
          nominalAmount: wager.nominalWagerTo,
          effectivePctOfPot: effectivePctRounded,
          note: `${gerund} for value is right, but ${formatMoney(effectiveSizeAmt)} (${effectivePctRounded}% pot) leaves value on the table against loose callers—sizing closer to ~${targetPct}% pot (~${formatMoney(targetCents)}) builds a bigger pot.`
        };
        if (assessment === 'good') assessment = 'reasonable';
      } else {
        const isHeroOwnStackAllIn = Number.isFinite(heroRemainingStack) && wager.effectiveWagerAmount >= heroRemainingStack;
        sizingFeedback = {
          verdict: 'good',
          label: isHeroOwnStackAllIn ? 'Stack-Capped All-In' : isHeroUnavoidableAllIn ? 'Effective All-In' : 'Solid Sizing',
          effectiveAmount: effectiveSizeAmt,
          nominalAmount: wager.nominalWagerTo,
          effectivePctOfPot: effectivePctRounded,
          note: isHeroOwnStackAllIn
            ? `Moving all-in for your remaining ${formatMoney(effectiveSizeAmt)} is the maximum legal value wager available with your stack.${effectiveCapNote}`
            : isHeroUnavoidableAllIn
              ? `Betting ${formatMoney(effectiveSizeAmt)} effective puts the remaining active opponent all-in.${effectiveCapNote}`
              : `Effective ${chosen} size of ${formatMoney(effectiveSizeAmt)} (${effectivePctRounded}% pot) fits this spot well.${effectiveCapNote}`
        };
      }
    } else if (wager.hasUncallableExcess) {
      sizingFeedback = {
        verdict: 'info',
        label: 'Effective Wager',
        effectiveAmount: effectiveSizeAmt,
        nominalAmount: wager.nominalWagerTo,
        effectivePctOfPot: effectivePctRounded,
        note: `Effective contestable wager was ${formatMoney(effectiveSizeAmt)} (${effectivePctRounded}% pot), not the nominal ${formatMoney(wager.nominalWagerTo)} shove.${effectiveCapNote}`
      };
    }
  }

  const chosenLabel = formatChosenAction(snapshot.chosenAction, wager);
  const recLabel = formatPostflopRec(primary, recommendedSizeFraction, snapshot.pot, maxLegalEffectiveBet, heroIsEffectiveCap);
  const altLabels = acceptable.map((a) => formatPostflopRec(a, recommendedSizeFraction, snapshot.pot, maxLegalEffectiveBet, heroIsEffectiveCap));

  let tail = '';
  if (sizingFeedback && (sizingFeedback.verdict === 'severely_oversized' || sizingFeedback.verdict === 'oversized' || sizingFeedback.verdict === 'undersized')) {
    tail = sizingFeedback.note;
  } else if (assessment === 'good') {
    tail = `Your ${chosenLabel.toLowerCase()} is the preferred line here.${sizingFeedback && wager.hasUncallableExcess ? ` ${sizingFeedback.note}` : ''}`;
  } else if (assessment === 'reasonable' || assessment === 'uncertain') {
    tail = `Your ${chosenLabel.toLowerCase()} is a good alternative alongside ${recLabel.toLowerCase()}.`;
  } else if (assessment === 'marginal') {
    tail = `Your ${chosenLabel.toLowerCase()} is playable but marginal compared to ${recLabel.toLowerCase()}.`;
  } else if (chosen === 'fold' && !facingBet) {
    tail = 'Never fold when you can check for free!';
  } else {
    tail = `Here, ${recLabel.toLowerCase()} is preferable to ${chosenLabel.toLowerCase()}.`;
  }

  const situationBetLabel = !facingBet
    ? 'Checked to you'
    : facingRaisePostflop
      ? `Facing raise to ${formatMoney(snapshot.currentBet)}`
      : `Facing ${Math.round(originalBetPct)}% pot bet`;

  return {
    decisionIndex: snapshot.decisionIndex,
    street: snapshot.street,
    heroPosition: snapshot.heroPosition,
    heroCards: snapshot.heroCards,
    board: snapshot.board,
    pot: snapshot.pot,
    toCall: snapshot.toCall,
    chosenAction: snapshot.chosenAction,
    chosenLabel,
    recommendedAction: primary,
    recommendedLabel: recLabel,
    acceptableActions: acceptable,
    acceptableLabels: altLabels,
    marginalActions,
    marginalLabels: (marginalActions || []).map((a) => formatPostflopRec(a, recommendedSizeFraction, snapshot.pot, maxLegalEffectiveBet, heroIsEffectiveCap)),
    actionAssessment,
    sizingFeedback,
    assessment,
    assessmentMeta: ASSESSMENT_META[assessment],
    mistakeTags,
    principle,
    explanation: `${explanation} ${tail}`.trim(),
    situationLabel: `${capitalize(snapshot.street)} · ${situationBetLabel} (${opps} opp${opps > 1 ? 's' : ''})`,
    madeHand: made.detailedCategory,
    madeHandLabel: made.label,
    boardOnlyNote: made.boardOnlyNote,
    draws: isRiver ? [] : drawInfo.draws,
    boardTexture: tex,
    stats: {
      potOdds: facingBet ? potOdds : null,
      originalBetPct: facingBet ? originalBetPct : 0,
      potBeforeOriginalBet: facingBet ? potBeforeBet : snapshot.pot,
      spr: snapshot.spr,
      effectiveStack: snapshot.effectiveStack,
      outs: isRiver ? 0 : drawInfo.totalOuts,
      cleanOuts: isRiver ? 0 : drawInfo.cleanOuts,
      dirtyOuts: isRiver ? 0 : drawInfo.dirtyOuts,
      dirtyOutNotes: isRiver ? [] : drawInfo.drawCautions,
      nextCardProbPct: isRiver ? 0 : Number((drawInfo.cleanNextCardProb * 100).toFixed(1)),
      rawNextCardProbPct: isRiver ? 0 : Number((drawInfo.nextCardProb * 100).toFixed(1)),
      byRiverProbPct: isRiver ? 0 : Number((drawInfo.cleanByRiverProb * 100).toFixed(1)),
      ruleOf4Or2Pct: isRiver ? 0 : Number((drawInfo.ruleOf4Or2Approx * 100).toFixed(1)),
      rangeEquity: resolvedEquity,
      valueBetMetrics
    },
    sources: getSources(sources),
    engineNote: 'Heuristic training recommendation based strictly on information visible when you acted.'
  };
}

function normalizeActionGroup(type) {
  if (type === 'limp' || type === 'call') return 'call';
  if (type === 'bet' || type === 'allin_bet') return 'bet';
  if (type === 'raise' || type === 'reraise' || type === 'allin_raise') return 'raise';
  return type;
}

function getEffectiveWager(snapshot) {
  const act = snapshot.chosenAction;
  const isAgg = Boolean(act && ['bet', 'raise', 'reraise', 'allin_bet', 'allin_raise'].includes(act.type));
  if (!isAgg) {
    return {
      nominalWagerTo: 0,
      nominalWagerAmount: 0,
      effectiveWagerTo: 0,
      effectiveWagerAmount: 0,
      maxOpponentRemaining: snapshot.maxOpponentTotalRemaining || snapshot.effectiveStack || 0,
      uncallableExcess: 0,
      hasUncallableExcess: false
    };
  }
  const oppMax =
    snapshot.maxOpponentTotalRemaining !== undefined
      ? snapshot.maxOpponentTotalRemaining
      : (snapshot.opponentsInHand?.length
          ? Math.max(...snapshot.opponentsInHand.map((o) => (o.stack ?? 0) + (o.currentBet ?? 0)))
          : (snapshot.effectiveStack || act.toAmount || 0));
  const nominalWagerTo = snapshot.nominalWagerTo || act.toAmount || act.amount || 0;
  const nominalWagerAmount = snapshot.nominalWagerAmount || act.amount || act.toAmount || 0;
  const heroCurr = snapshot.heroCurrentBet || 0;
  const effectiveWagerTo =
    snapshot.effectiveWagerTo > 0
      ? snapshot.effectiveWagerTo
      : oppMax > 0
        ? Math.min(nominalWagerTo, oppMax)
        : nominalWagerTo;
  const effectiveWagerAmount =
    snapshot.effectiveWagerAmount > 0
      ? snapshot.effectiveWagerAmount
      : Math.max(0, effectiveWagerTo - heroCurr);
  const uncallableExcess = Math.max(0, nominalWagerTo - effectiveWagerTo);
  return {
    nominalWagerTo,
    nominalWagerAmount,
    effectiveWagerTo,
    effectiveWagerAmount,
    maxOpponentRemaining: oppMax,
    uncallableExcess,
    hasUncallableExcess: uncallableExcess > 0
  };
}

function formatChosenAction(action, wager = null) {
  if (!action) return 'Fold';
  const effSuffix =
    wager && wager.hasUncallableExcess
      ? ` (${formatMoney(wager.effectiveWagerTo)} effective)`
      : '';
  switch (action.type) {
    case 'fold': return 'Fold';
    case 'check': return 'Check';
    case 'limp': return `Limp (${formatMoney(action.amount)})`;
    case 'call': return `Call (${formatMoney(action.amount)})`;
    case 'bet': return `Bet ${formatMoney(action.toAmount)}${effSuffix}`;
    case 'raise': return `Raise to ${formatMoney(action.toAmount)}${effSuffix}`;
    case 'reraise': return `Reraise to ${formatMoney(action.toAmount)}${effSuffix}`;
    case 'allin_bet':
    case 'allin_raise':
      return wager && wager.hasUncallableExcess
        ? `All-In (${formatMoney(wager.effectiveWagerTo)} effective / ${formatMoney(action.toAmount)} nominal)`
        : `All-In (${formatMoney(action.toAmount)})`;
    default: return action.type;
  }
}

function formatRecommendedAction(action, sizeBB, bb, maxLegalRaiseTo = Infinity, opts = {}) {
  if (action === 'raise' && sizeBB) {
    const rawCents = Math.round(sizeBB * bb);
    if (Number.isFinite(maxLegalRaiseTo) && maxLegalRaiseTo > 0 && rawCents >= maxLegalRaiseTo) {
      return `All-In (${formatMoney(maxLegalRaiseTo)})`;
    }
    return `Raise (~${formatMoney(rawCents)} / ${sizeBB} BB)`;
  }
  if (action === 'call' && opts.situation) {
    if (opts.situation === 'unopened') return `Speculative Limp (${formatMoney(opts.toCall || bb)})`;
    if (opts.situation === 'one_limper' || opts.situation === 'multiple_limpers') return `Overlimp (${formatMoney(opts.toCall || bb)})`;
    if (opts.situation === 'sb_facing_limps' || opts.situation === 'sb_unopened') return `Complete SB (${formatMoney(opts.toCall || Math.round(bb / 2))})`;
  }
  return capitalize(action);
}

function formatPostflopRec(action, sizeFrac, pot, maxLegalBet = Infinity, heroIsEffectiveCap = true) {
  if (action === 'bet' && sizeFrac && pot > 0) {
    const rawCents = Math.max(5, Math.round((pot * sizeFrac) / 5) * 5);
    if (Number.isFinite(maxLegalBet) && maxLegalBet > 0 && rawCents >= maxLegalBet) {
      return heroIsEffectiveCap
        ? `All-In (${formatMoney(maxLegalBet)})`
        : `Bet ${formatMoney(maxLegalBet)} (puts opp all-in)`;
    }
    return `Bet (~${formatMoney(rawCents)}, ${Math.round(sizeFrac * 100)}% pot)`;
  }
  return capitalize(action);
}

function formatPreflopSituation(sit, limpers, betLevel = 2, facingAllIn = false) {
  const map = {
    unopened: 'Unopened pot',
    sb_unopened: 'Small Blind (unopened)',
    one_limper: 'Facing 1 limper',
    multiple_limpers: `Facing ${limpers} limpers`,
    sb_facing_limps: `Small Blind vs ${limpers} limper${limpers > 1 ? 's' : ''}`,
    bb_facing_limps: `Big Blind option vs ${limpers} limper${limpers > 1 ? 's' : ''}`,
    bb_option: 'Big Blind option',
    facing_raise: facingAllIn ? 'Facing an all-in open raise' : 'Facing a raise',
    bb_facing_raise: facingAllIn ? 'Big Blind facing an all-in raise' : 'Big Blind facing a raise',
    facing_reraise: `Facing ${facingAllIn ? 'an all-in ' : 'a '}${formatBetLevel(Math.max(3, betLevel))}`
  };
  return map[sit] || sit;
}

function capitalize(str) {
  return str ? str[0].toUpperCase() + str.slice(1) : '';
}
