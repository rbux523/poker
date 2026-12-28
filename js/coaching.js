/**
 * Heuristic Texas Hold'em Coaching Engine tailored for casual, loose-passive
 * 7-player home games.
 *
 * IMPORTANT DESIGN GUARANTEES:
 * - Strictly non-results-oriented: evaluates ONLY the decision snapshot captured
 *   at the moment Hero acted. Never inspects opponent hole cards or future streets.
 * - Explicitly heuristic: recommends principled actions and acceptable alternatives,
 *   never claiming solver optimality or inventing unsupported EV loss numbers.
 * - Source-linked: every recommendation references its supporting strategy articles.
 */

import { getHandNotation, formatCards, formatMoney, getStartingHandCategory } from './deck.js';
import { classifyMadeHand, analyzeDraws, analyzeBoardTexture } from './evaluator.js';
import { calculatePotOdds } from './equity.js';
import { getSources } from './sources.js';

export const ASSESSMENT_META = {
  good: {
    key: 'good',
    label: 'Good decision',
    shortLabel: 'Good',
    isAccurate: true,
    isMistake: false
  },
  reasonable: {
    key: 'reasonable',
    label: 'Reasonable alternative',
    shortLabel: 'Reasonable',
    isAccurate: true,
    isMistake: false
  },
  marginal: {
    key: 'marginal',
    label: 'Marginal decision',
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
    label: 'Uncertain / close spot',
    shortLabel: 'Close / Uncertain',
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

  // Explicit strategic tiers (7-handed adapted from 6-max, tightening UTG/LJ by ~1 seat)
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
  const isSuitedOneGapper = suited && gap === 2 && lo.rank >= 5 && hi.rank <= 10; // 75s..T8s
  const isSuitedAce = hi.rank === 14 && suited;
  const isSuitedKing = hi.rank === 13 && suited && lo.rank <= 9;
  const isOffsuitBroadway = !suited && hi.rank >= 11 && lo.rank >= 10 && !pair; // JTo, QTo, QJo, KTo, KJo, KQo, ATo+
  const isBorderlineOffsuitBroadway = notation === 'JTo' || notation === 'QTo' || notation === 'KTo' || notation === 'QJo';
  const isDominatedOffsuitAce = hi.rank === 14 && !suited && lo.rank <= 9; // A9o..A2o
  const isWeakOffsuitAce = hi.rank === 14 && !suited && lo.rank <= 8; // A8o..A2o (e.g. A6o)
  const isDominatedOffsuitKing = hi.rank === 13 && !suited && lo.rank <= 9;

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
    isSuitedOneGapper,
    isSuitedAce,
    isSuitedKing,
    isOffsuitBroadway,
    isBorderlineOffsuitBroadway,
    isDominatedOffsuitAce,
    isWeakOffsuitAce,
    isDominatedOffsuitKing,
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
  const behind = snapshot.playersLeftToAct || [];
  const avg = (arr, key, fallback) =>
    arr.length ? arr.reduce((s, o) => s + (o.profile?.[key] ?? fallback), 0) / arr.length : fallback;

  const avgVpip = avg(opps, 'vpip', 0.44);
  const avgCallRaise = avg(opps, 'callRaiseFreq', 0.60);
  const avgPfr = avg(opps, 'pfr', 0.11);
  const avgLimp = avg(opps, 'limpFreq', 0.30);
  const avgPostflopAgg = avg(opps, 'postflopAggression', 0.30);
  const avgWeakPairCall = avg(opps, 'weakPairCall', 0.58);
  const avgBluff = avg(opps, 'bluffFreq', 0.10);
  const behindPfr = avg(behind, 'pfr', 0.10);

  const isLoosePassiveTable = avgVpip >= 0.38 && avgPfr <= 0.16;
  const lowFoldEquity = avgCallRaise >= 0.55;
  const lowSqueezeRisk = behind.length <= 2 && behindPfr <= 0.15;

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
    isLoosePassiveTable,
    lowFoldEquity,
    lowSqueezeRisk
  };
}

/**
 * Produces the preflop strategy recommendation for a given snapshot.
 * Also reused by the Reference Charts (13x13 matrix) so charts and coach always agree!
 */
export function recommendPreflopStrategy(snapshot) {
  const hand = classifyPreflopHand(snapshot.heroCards);
  const pos = snapshot.heroPosition;
  const bb = snapshot.bigBlind || 2;
  const effBB = (snapshot.effectiveStack || 200) / bb;
  const limpers = snapshot.limpersBefore || 0;
  const raises = snapshot.raisesBefore || 0;
  const toCall = snapshot.toCall || 0;
  const toCallBB = toCall / bb;
  const potOdds = calculatePotOdds(snapshot.pot, toCall);
  const table = summarizeTableTendencies(snapshot);

  const isEarly = pos === 'UTG' || pos === 'LJ';
  const isMiddle = pos === 'HJ';
  const isLate = pos === 'CO' || pos === 'BTN' || pos === 'BTN/SB';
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
  let acceptable = [];
  let recommendedSizeBB = null;
  let principle = 'Position-dependent starting-hand selection';
  let explanation = '';
  let sources = ['preflop_6max_upswing'];
  let closeSpot = false;

  // --- 1. UNOPENED POT (no limpers, no raises, not BB) ---
  if (situation === 'unopened' || situation === 'sb_unopened') {
    recommendedSizeBB = table.lowFoldEquity ? 3 : 2.5;
    sources = ['preflop_6max_upswing', 'quick_tips_upswing'];

    let shouldOpen = false;
    let borderlineOpen = false;

    if (pos === 'UTG') {
      // 7-handed UTG is slightly tighter than 6-max UTG/LJ
      shouldOpen = hand.isSolidPlayable || (hand.pair && hand.hi >= 7);
      borderlineOpen = hand.notation === '66' || hand.notation === 'A9s' || hand.notation === 'A5s' || hand.notation === 'KTs';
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
        (hand.hi === 14 && !suitedFromHand(hand) && hand.lo >= 6 && pos === 'BTN');
    }

    // Adjustment when opponents behind rarely fold to raises: tighten bottom of early/mid steals slightly
    if (table.lowFoldEquity && !hand.isSolidPlayable && (isEarly || isMiddle) && hand.isBorderlineOffsuitBroadway) {
      shouldOpen = false;
      borderlineOpen = false;
    }

    if (shouldOpen) {
      primary = 'raise';
      if (isSB && !hand.isStrongValue && table.isLoosePassiveTable) {
        acceptable = ['call']; // SB completing vs passive BB can be reasonable
      }
      principle = 'Raise or fold first-in rather than open-limping';
      explanation = `${hand.notation} is strong enough to open-raise from ${pos}. Raising builds the pot with good cards, takes the betting initiative, and avoids inviting multiway cheap flops.${table.lowFoldEquity ? ' Because this table calls raises frequently, a slightly larger 3 BB open extracts extra value from weaker calls.' : ''}`;
    } else if (borderlineOpen) {
      primary = table.lowFoldEquity ? 'fold' : 'raise';
      acceptable = [primary === 'raise' ? 'fold' : 'raise'];
      closeSpot = true;
      principle = 'Adapt borderline hands to position and table fold equity';
      explanation = `${hand.notation} sits right on the edge of a ${pos} opening range. ${table.lowFoldEquity ? 'At a loose-passive table where players behind rarely fold, folding marginal hands avoids tough multiway pots.' : 'Raising is reasonable when players behind fold often, while folding is also disciplined.'}`;
    } else {
      primary = 'fold';
      if (isSB && (hand.isSuitedConnector || hand.isSmallPair || hand.isSuitedAce)) {
        acceptable = ['call'];
      }
      principle = 'Fold weak hands early and avoid open-limping';
      explanation = `${hand.notation} is too weak to profitably open from ${pos} with ${table.behindCount} player${table.behindCount === 1 ? '' : 's'} left to act behind you. Open-limping puts chips in with a weak, easily dominated hand and invites raises or multiway trouble.`;
    }
  }

  // --- 2. FACING ONE LIMPER ---
  else if (situation === 'one_limper') {
    recommendedSizeBB = 4; // 3BB + 1BB per limper
    sources = ['limpers_gtowizard', 'multi_limpers_upswing'];

    const isoStrong = hand.isSolidPlayable || (isLate && hand.isMediumPlayable);
    const isoBorderline =
      (isLate && (hand.isBorderlineOffsuitBroadway || hand.isSuitedConnector || hand.isSmallPair)) ||
      (isMiddle && (hand.notation === 'ATo' || hand.notation === 'KJo' || hand.notation === '77' || hand.notation === '66'));

    if (isoStrong) {
      primary = 'raise';
      principle = 'Isolate a single limper with strong hands and larger sizing';
      explanation = `Against one limper, ${hand.notation} is far ahead of a capped limping range. Raising to roughly ${recommendedSizeBB} BB builds value, punishes weak calls, and tries to play heads-up in position.`;
    } else if (hand.isSmallPair || (hand.isSuitedConnector && isLate)) {
      if (isLate && effBB >= 60 && table.lowSqueezeRisk) {
        primary = 'call';
        acceptable = ['raise', 'fold'];
        principle = 'Selective overlimping with speculative hands in position';
        explanation = `With ${hand.notation} on the ${pos} and deep stacks (${Math.round(effBB)} BB) against a passive limper, limping behind is defensible to chase a disguised set, straight, or flush cheaply. Raising to isolate or folding are also reasonable depending on how sticky the limper is.`;
        sources = ['multi_limpers_upswing', 'reddit_limp_sc', 'reddit_critique_sc'];
      } else {
        primary = 'fold';
        acceptable = ['call'];
        principle = 'Speculative hands need position and low raise risk';
        explanation = `${hand.notation} struggles when you are out of position or have multiple players left to act who could raise behind you. Folding saves chips in tough multiway spots.`;
      }
    } else if (isoBorderline && !table.lowFoldEquity) {
      primary = 'raise';
      acceptable = ['fold'];
      closeSpot = true;
      principle = 'Adjust isolation range to how often limpers fold';
      explanation = `${hand.notation} can profitably isolate a single limper from ${pos} when opponents fold reasonably often. If they call almost everything, folding or sticking to stronger high-card hands is safer.`;
    } else {
      primary = 'fold';
      if (hand.isWeakOffsuitAce) {
        principle = 'Avoid dominated weak offsuit Aces against limpers';
        explanation = `${hand.notation} looks tempting because of the Ace, but weak offsuit Aces suffer from reverse implied odds: when an Ace flops, a limper who continues often has a better kicker or two pair.`;
      } else {
        principle = 'Do not limp weak hands just because the price looks cheap';
        explanation = `${hand.notation} lacks the high-card strength to isolate for value and lacks the nutted multiway potential to justify limping behind from ${pos}. Folding is the disciplined play.`;
      }
    }
  }

  // --- 3. FACING MULTIPLE LIMPERS (2+) ---
  else if (situation === 'multiple_limpers' || situation === 'sb_facing_limps') {
    recommendedSizeBB = Math.min(7, 3 + limpers);
    sources = ['multi_limpers_upswing', 'limpers_gtowizard', 'reddit_passive_preflop'];

    // Against multiple limpers who rarely fold, tighten isolation range to strong linear value!
    const valueIso =
      hand.isStrongValue ||
      (!isEarly && (hand.notation === 'AJs' || hand.notation === 'AJo' || hand.notation === 'KQo' || hand.notation === 'KJs' || hand.notation === '88')) ||
      (isLate && (hand.notation === 'ATs' || hand.notation === 'QJs' || hand.notation === 'KTs' || hand.notation === '77'));

    const goodOverlimp =
      (hand.isSmallPair || hand.isSuitedAce || hand.isSuitedConnector || (hand.isSuitedOneGapper && isLate)) &&
      effBB >= 50 &&
      (isLate || isSB || (isMiddle && hand.isSmallPair && table.lowSqueezeRisk));

    if (valueIso) {
      primary = 'raise';
      // On SB with medium pair like 77/88 or AJo against 3+ limpers, overlimping can be an acceptable alternative
      if (isSB && !hand.isPremium && limpers >= 3) {
        acceptable = ['call'];
      }
      principle = 'Raise strong hands for value against multiple limpers — and tighten your isolation range';
      explanation = `With ${limpers} limpers already in, ${hand.notation} is a clear value raise (around ${recommendedSizeBB} BB). Against multiple loose-passive players, you have less fold equity, so you raise for value with a tighter, stronger range rather than isolating light.`;
    } else if (goodOverlimp) {
      primary = 'call';
      acceptable = hand.isLowSuitedConnector ? ['fold'] : ['fold'];
      if (hand.isSuitedAce && isLate && limpers === 2) acceptable.push('raise');
      principle = 'Overlimp speculative hands only with position, deep stacks, and low raise risk';
      const scDebate = hand.isLowSuitedConnector
        ? ' Note that strategy sources debate low suited connectors multiway: while deep passive pots offer cheap implied odds, you must beware reverse implied odds (making the lower end of a straight or a dominated flush) and be ready to fold if you miss.'
        : ' Pocket pairs and suited Aces play well multiway because sets and nut flushes win big pots against loose opponents.';
      explanation = `Limping behind with ${hand.notation} from ${pos} after ${limpers} passive limpers is reasonable with deep stacks (~${Math.round(effBB)} BB) and low squeeze risk behind (${table.behindCount} left to act).${scDebate}`;
      sources = ['multi_limpers_upswing', 'reddit_limp_sc', 'reddit_critique_sc', 'reddit_live_limping'];
    } else {
      primary = 'fold';
      if (hand.isBorderlineOffsuitBroadway && isLate && table.lowSqueezeRisk) {
        acceptable = ['call'];
        closeSpot = true;
      }
      if (hand.isWeakOffsuitAce) {
        principle = 'Fold weak offsuit Aces in multiway limped pots';
        explanation = `Even with ${limpers} limpers making the call look cheap, ${hand.notation} is a classic multiway trap. It rarely makes straights or flushes, and when you hit an Ace in a 4- or 5-way pot, you frequently lose a medium-to-large pot to a stronger Ace or two pair.`;
        sources = ['multi_limpers_upswing', 'multiway_preflop_upswing'];
      } else if (hand.isBorderlineOffsuitBroadway) {
        principle = 'Offsuit broadways lose value multiway and out of position';
        explanation = `${hand.notation} plays much worse in multiway limped pots than it looks, especially ${isLate ? 'if someone behind raises' : 'out of position'}. It gets dominated by better broadways and misses flops often. Folding is generally cleaner${isLate ? ', though overlimping in late position is a marginal alternative if players behind are very passive' : ''}.`;
      } else {
        principle = 'Resist limping weak hands just because everyone else limped';
        explanation = `${hand.notation} does not have the high-card strength to raise ${limpers} limpers or the nut-making potential to justify overlimping from ${pos}. Folding protects your stack from tricky multiway flops.`;
      }
    }
  }

  // --- 4. BIG BLIND CHECKING / RAISING OVER LIMPERS ---
  else if (situation === 'bb_facing_limps' || situation === 'bb_option') {
    recommendedSizeBB = Math.min(7, 3 + limpers);
    sources = ['multi_limpers_upswing', 'limpers_gtowizard'];

    if (hand.isStrongValue || (limpers === 1 && hand.isSolidPlayable)) {
      primary = 'raise';
      acceptable = !hand.isPremium && limpers >= 3 ? ['check'] : [];
      principle = 'Punish limpers from the Big Blind with premium hands';
      explanation = `You have ${hand.notation} in the Big Blind against ${limpers} limper${limpers > 1 ? 's' : ''}. Raising to ~${recommendedSizeBB} BB builds a pot with a major hand-strength advantage instead of letting everyone realize equity for free.`;
    } else {
      primary = 'check';
      if (hand.isSolidPlayable && limpers >= 2) acceptable = ['raise'];
      principle = 'Take your free flop in the Big Blind with non-premium hands';
      explanation = `In the Big Blind you will be out of position for the rest of the hand. Checking your option with ${hand.notation} realizes your equity for free without bloating a multiway pot out of position.`;
    }
  }

  // --- 5. FACING A SINGLE RAISE ---
  else if (situation === 'facing_raise' || situation === 'bb_facing_raise') {
    sources = ['preflop_6max_upswing', 'multiway_preflop_upswing', 'pot_odds_pokerstars'];

    // Determine raiser's tightness from public profile
    const raiserAction = snapshot.preflopAggressor;
    const raiserOpp = (snapshot.opponentsInHand || []).find((o) => o.seat === raiserAction?.seat);
    const raiserPfr = raiserOpp?.profile?.pfr ?? 0.12;
    const raiserIsTightPassive = raiserPfr <= 0.10;
    const callersAlready = (snapshot.streetActions || []).filter((a) => a.type === 'call').length;

    const strong3Bet =
      hand.isPremium ||
      (!raiserIsTightPassive && (hand.notation === 'TT' || hand.notation === 'AQs' || hand.notation === 'AQo' || hand.notation === 'KQs'));

    // Set mining math: call with small/medium pocket pair if effective stack >= ~13x toCall (or 11x with extra callers)
    const stackToCallRatio = toCall > 0 ? snapshot.effectiveStack / toCall : 99;
    const setMineGood =
      hand.pair &&
      stackToCallRatio >= (callersAlready >= 1 ? 11 : 14) &&
      toCallBB <= 6;

    const solidCall =
      hand.isStrongValue ||
      hand.isSolidPlayable ||
      setMineGood ||
      (isBB && toCallBB <= 3.5 && (hand.isMediumPlayable || hand.isSuitedConnector || hand.isSuitedAce)) ||
      (isLate && toCallBB <= 3.5 && (hand.isSuitedAce || (hand.isSuitedConnector && effBB >= 75 && callersAlready >= 1)));

    if (strong3Bet && snapshot.legalActions?.canRaise) {
      primary = 'raise';
      recommendedSizeBB = Math.round(((snapshot.currentBet * (isLate ? 2.8 : 3.2)) / bb) * 2) / 2;
      if (!hand.isPremium) acceptable = ['call'];
      principle = '3-bet premium hands for value rather than slow-playing';
      explanation = `${hand.notation} is strong enough to reraise (3-bet) for value against an open raise.${raiserIsTightPassive ? ' Even against a tighter raiser, your premium hand wants to build the pot and avoid going multiway.' : ' Reraising charges loose callers behind and builds the pot while you are ahead.'}`;
    } else if (solidCall) {
      primary = 'call';
      if (hand.isSmallPair) {
        acceptable = toCallBB >= 4.5 ? ['fold'] : [];
        principle = 'Use stack depth and implied odds when set-mining with small pocket pairs';
        explanation = `Calling a ${toCallBB.toFixed(1)} BB raise with ${hand.notation} is profitable primarily for set-mining: you have about ${Math.round(stackToCallRatio)}× the call amount in effective stacks${callersAlready ? ` plus ${callersAlready} other caller(s)` : ''}. Plan to play cautiously if you miss a set on the flop.`;
        sources = ['pot_odds_pokerstars', 'multiway_preflop_upswing'];
      } else if (isBB) {
        principle = 'Defend the Big Blind selectively when pot odds are favorable';
        explanation = `You already have 1 BB invested and face ${toCallBB.toFixed(1)} BB more (needing ${potOdds.requiredEquityPct}% equity to break even on raw pot odds). ${hand.notation} has enough playability to defend here.`;
      } else {
        if (hand.isBorderlineOffsuitBroadway || (raiserIsTightPassive && !hand.isStrongValue)) {
          acceptable = ['fold'];
          closeSpot = true;
        }
        principle = 'Call raises with hands that play well against the raiser’s range';
        explanation = `${hand.notation} has solid playability to call from ${pos} against a ${toCallBB.toFixed(1)} BB raise.${raiserIsTightPassive ? ' Keep in mind this opponent raises infrequently, so their range is stronger than a typical limper’s.' : ''}`;
      }
    } else {
      primary = 'fold';
      if (hand.pair && stackToCallRatio >= 9 && stackToCallRatio < 14) {
        acceptable = ['call'];
        closeSpot = true;
      }
      principle = 'Respect raises — especially from passive opponents — and fold dominated hands';
      explanation = `${hand.notation} is too weak or too easily dominated facing a ${toCallBB.toFixed(1)} BB raise from ${raiserOpp?.name || 'an opponent'}${raiserIsTightPassive ? ' (who rarely raises without a strong hand)' : ''}.${hand.pair ? ` With only ~${Math.round(stackToCallRatio)}× the call amount behind, your implied odds to set-mine are too thin.` : ' Folding preserves chips for better spots.'}`;
    }
  }

  // --- 6. FACING A RERAISE (3-BET+) ---
  else if (situation === 'facing_reraise') {
    sources = ['preflop_6max_upswing', 'passive_tables_upswing'];
    const ultraPremium = hand.notation === 'AA' || hand.notation === 'KK' || hand.notation === 'QQ' || hand.notation === 'AKs';
    const continueCall = hand.notation === 'JJ' || hand.notation === 'TT' || hand.notation === 'AKo' || hand.notation === 'AQs';

    if (ultraPremium && snapshot.legalActions?.canRaise) {
      primary = 'raise';
      acceptable = hand.notation === 'QQ' || hand.notation === 'AKs' ? ['call'] : [];
      principle = 'Continue aggressively with top-of-range premiums facing a 3-bet';
      explanation = `${hand.notation} is among the very strongest hands in Hold’em. Reraising (4-betting) for value builds the pot while you are heavily favored.`;
    } else if (continueCall) {
      primary = 'call';
      acceptable = hand.notation === 'TT' ? ['fold'] : ['raise'];
      principle = 'Defend strong hands selectively against 3-bets';
      explanation = `${hand.notation} is strong enough to continue against a reraise, though against passive home-game players whose 3-bets skew very strong, calling in control is often safer than bloating the pot further.`;
    } else {
      primary = 'fold';
      principle = 'Fold non-premium hands against rare passive reraises';
      explanation = `Reraises at casual loose-passive tables heavily represent premium hands (JJ+, AK). ${hand.notation} is far behind that range, making a disciplined fold the best play.`;
    }
  }

  return {
    situation,
    hand,
    primary,
    acceptable,
    recommendedSizeBB,
    principle,
    explanation,
    sources,
    closeSpot,
    potOdds,
    table
  };
}

function suitedFromHand(hand) {
  return hand.suited;
}

function evaluatePreflopDecision(snapshot, rangeEquity) {
  const rec = recommendPreflopStrategy(snapshot);
  const chosenRaw = snapshot.chosenAction?.type || 'fold';
  const chosen = normalizeActionGroup(chosenRaw);
  const bb = snapshot.bigBlind || 2;

  let assessment = 'good';
  const mistakeTags = [];

  if (chosen === rec.primary) {
    assessment = 'good';
    // Check if Hero open-raised with a wildly oversized/undersized bet? Keep gentle
    if (chosen === 'raise' && rec.recommendedSizeBB && snapshot.chosenAction?.toAmount) {
      const heroBB = snapshot.chosenAction.toAmount / bb;
      if (heroBB > Math.max(rec.recommendedSizeBB * 2.4, 10) && !rec.hand.isPremium) {
        assessment = 'reasonable';
      }
    }
  } else if (rec.acceptable.includes(chosen)) {
    assessment = rec.closeSpot ? 'uncertain' : 'reasonable';
  } else {
    // Classify the specific mistake
    if (chosen === 'call' && rec.primary === 'raise' && rec.situation === 'unopened') {
      assessment = 'likely_mistake';
      mistakeTags.push('open_limp');
    } else if (chosen === 'call' && rec.primary === 'fold') {
      assessment = rec.hand.isWeakOffsuitAce || rec.hand.tier === 'trash' ? 'significant_mistake' : 'likely_mistake';
      mistakeTags.push('incorrect_call', 'loose_preflop');
      if (chosenRaw === 'limp') mistakeTags.push('open_limp');
    } else if (chosen === 'raise' && rec.primary === 'fold') {
      assessment = rec.hand.tier === 'trash' ? 'significant_mistake' : 'likely_mistake';
      mistakeTags.push('loose_preflop', 'unnecessary_bluff');
    } else if (chosen === 'fold' && rec.primary === 'raise') {
      assessment = rec.hand.isPremium || rec.hand.isStrongValue ? 'significant_mistake' : 'likely_mistake';
      mistakeTags.push('incorrect_fold');
    } else if (chosen === 'fold' && (rec.primary === 'call' || rec.primary === 'check')) {
      assessment = rec.primary === 'check' ? 'significant_mistake' : 'likely_mistake';
      mistakeTags.push('incorrect_fold');
    } else if (chosen === 'call' && rec.primary === 'raise') {
      assessment = rec.hand.isPremium ? 'likely_mistake' : 'marginal';
      mistakeTags.push('missed_value');
    } else if (chosen === 'check' && rec.primary === 'raise') {
      assessment = rec.hand.isPremium ? 'likely_mistake' : 'marginal';
      mistakeTags.push('missed_value');
    } else if (chosen === 'raise' && rec.primary === 'call') {
      assessment = 'marginal';
    } else {
      assessment = 'likely_mistake';
    }
  }

  const chosenLabel = formatChosenAction(snapshot.chosenAction);
  const recLabel = formatRecommendedAction(rec.primary, rec.recommendedSizeBB, bb);
  const altLabels = rec.acceptable.map((a) => formatRecommendedAction(a, rec.recommendedSizeBB, bb));

  // Tailor feedback sentence directly to what Hero did
  let feedbackTail = '';
  if (assessment === 'good') {
    feedbackTail = `Your ${chosenLabel.toLowerCase()} aligns well with this situation.`;
  } else if (assessment === 'reasonable' || assessment === 'uncertain') {
    feedbackTail = `Your ${chosenLabel.toLowerCase()} is a defensible alternative here, though ${recLabel.toLowerCase()} is the primary baseline.`;
  } else if (mistakeTags.includes('open_limp') && rec.situation === 'unopened') {
    feedbackTail = `Open-limping with ${rec.hand.notation} gives up the initiative and lets players behind see cheap flops. Raising or folding is much stronger.`;
  } else if (chosen === 'fold' && rec.primary === 'check') {
    feedbackTail = 'Never fold when checking is free!';
  } else {
    feedbackTail = `Instead of ${chosenLabel.toLowerCase()}, ${recLabel.toLowerCase()} is generally better in this spot.`;
  }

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
    assessment,
    assessmentMeta: ASSESSMENT_META[assessment],
    mistakeTags,
    principle: rec.principle,
    explanation: `${rec.explanation} ${feedbackTail}`.trim(),
    situationLabel: formatPreflopSituation(rec.situation, snapshot.limpersBefore),
    handCategory: rec.hand.category,
    handNotation: rec.hand.notation,
    stats: {
      potOdds: rec.potOdds,
      effectiveStackBB: Number(((snapshot.effectiveStack || 0) / bb).toFixed(1)),
      spr: snapshot.spr,
      rangeEquity
    },
    sources: getSources(rec.sources),
    engineNote: 'Heuristic training recommendation (not a solved GTO output).'
  };
}

/* ============================================================================
 * POSTFLOP COACHING ENGINE
 * ========================================================================== */

function evaluatePostflopDecision(snapshot, rangeEquity) {
  const made = classifyMadeHand(snapshot.heroCards, snapshot.board);
  const drawInfo = analyzeDraws(snapshot.heroCards, snapshot.board);
  const tex = analyzeBoardTexture(snapshot.board);
  const potOdds = calculatePotOdds(snapshot.pot, snapshot.toCall);
  const table = summarizeTableTendencies(snapshot);
  const opps = snapshot.activeOpponentCount || 1;
  const isMultiway = opps >= 2;
  const isVeryMultiway = opps >= 3;
  const isRiver = snapshot.street === 'river';
  const facingBet = snapshot.toCall > 0;
  const potBeforeBet = Math.max(1, snapshot.pot - snapshot.toCall);
  const betPctOfPot = facingBet ? snapshot.toCall / potBeforeBet : 0;

  // Identify the aggressor's style if facing a bet/raise
  const aggSeat = snapshot.lastAggressor?.seat;
  const aggOpp = (snapshot.opponentsInHand || []).find((o) => o.seat === aggSeat);
  const aggIsPassive = aggOpp ? (aggOpp.profile?.postflopAggression ?? 0.3) <= 0.30 && (aggOpp.profile?.bluffFreq ?? 0.1) <= 0.12 : table.avgPostflopAgg <= 0.32;
  const callersOfBet = facingBet
    ? (snapshot.streetActions || []).filter((a) => a.type === 'call').length
    : 0;
  const facingRaisePostflop =
    facingBet &&
    (snapshot.streetActions || []).filter((a) => ['bet', 'raise', 'reraise', 'allin_bet', 'allin_raise'].includes(a.type)).length >= 2;

  // Check if Hero's hand is vulnerable or downgraded by dangerous board texture
  const boardDanger =
    (tex.fourToFlush && made.category < 5) ||
    (tex.fourToStraight && made.category < 4) ||
    (tex.flushPossible && made.category <= 2 && isMultiway) ||
    (tex.isPaired && made.category === 4);

  // Determine effective hand bucket adjusted for multiway & board texture
  let effectiveStrength = made.strengthTier; // monster | strong | medium | marginal | weak
  if (made.boardPlays) {
    effectiveStrength = 'weak';
  } else if (made.subType === 'top_pair_weak' && (isMultiway || boardDanger)) {
    effectiveStrength = 'marginal';
  } else if (made.subType === 'top_pair_strong' && (isVeryMultiway || tex.fourToFlush || tex.fourToStraight)) {
    effectiveStrength = 'medium';
  } else if (made.subType === 'overpair' && (tex.fourToFlush || tex.fourToStraight)) {
    effectiveStrength = 'medium';
  } else if ((made.subType === 'two_pair' || made.subType === 'top_two_pair') && (tex.fourToFlush || tex.fourToStraight)) {
    effectiveStrength = 'medium';
  } else if (made.subType === 'middle_pair' && isMultiway) {
    effectiveStrength = 'weak';
  }

  let primary = 'check'; // 'fold' | 'check' | 'call' | 'bet' | 'raise'
  let acceptable = [];
  let recommendedSizeFraction = null;
  let principle = '';
  let explanation = '';
  let sources = [];
  let closeSpot = false;

  // --- BRANCH A: NOT FACING A BET (Checked to Hero -> Check or Bet) ---
  if (!facingBet) {
    if (effectiveStrength === 'monster' || (effectiveStrength === 'strong' && made.category >= 2)) {
      primary = 'bet';
      recommendedSizeFraction = tex.wetness === 'wet' ? 0.67 : isMultiway ? 0.55 : 0.6;
      if (effectiveStrength === 'strong' && isVeryMultiway && boardDanger) {
        acceptable = ['check'];
      }
      principle = 'Value bet strong hands relentlessly against loose-passive opponents';
      explanation = `You hold ${made.detailedCategory} on ${formatCards(snapshot.board)}. Against loose-passive home-game opponents who call too wide with weaker pairs and draws, betting for value (~${Math.round(recommendedSizeFraction * 100)}% pot) is the clearest way to win chips.`;
      sources = ['calling_stations_upswing', 'passive_tables_upswing'];
    } else if (effectiveStrength === 'strong') {
      // Top pair strong kicker / overpair
      if (isVeryMultiway && boardDanger) {
        primary = 'check';
        acceptable = ['bet'];
        closeSpot = true;
        principle = 'Exercise caution with one-pair hands in big multiway pots on scary boards';
        explanation = `You have ${made.detailedCategory}, but against ${opps} opponents on a dangerous board (${tex.suitPattern}, ${tex.wetness}), one pair is much more vulnerable. Checking for pot control is safe; a small value bet is an alternative.`;
        sources = ['multiway_tips_gtowizard', 'ip_two_callers_gtowizard'];
      } else {
        primary = 'bet';
        recommendedSizeFraction = isMultiway ? 0.45 : 0.6;
        acceptable = isMultiway ? ['check'] : [];
        principle = isMultiway ? 'Size smaller and stay selective when betting one pair multiway' : 'Bet strong top pairs and overpairs for value and protection';
        explanation = `${made.detailedCategory} is ahead of most hands loose opponents continue with. ${isMultiway ? `Against ${opps} opponents, a smaller protective value bet (~45% pot) charges draws without bloating the pot out of control.` : 'Betting ~60% pot extracts clear value from weaker pairs and draws.'}`;
        sources = isMultiway ? ['ip_two_callers_gtowizard', 'calling_stations_upswing'] : ['calling_stations_upswing', 'passive_tables_upswing'];
      }
    } else if (effectiveStrength === 'medium') {
      // Top pair weak kicker, second pocket pair, or downgraded strong hand
      if (isRiver && !isMultiway && table.avgWeakPairCall >= 0.55 && !boardDanger) {
        primary = 'bet';
        recommendedSizeFraction = 0.45;
        acceptable = ['check'];
        closeSpot = true;
        principle = 'Go for thin value heads-up against calling stations';
        explanation = `Heads-up against a calling station on a safe runout, ${made.detailedCategory} can bet small (~45% pot) for thin value because weaker pairs will still call. Checking back is also a safe pot-control option.`;
        sources = ['calling_stations_upswing'];
      } else {
        primary = 'check';
        acceptable = !isMultiway && !boardDanger ? ['bet'] : [];
        principle = 'Check medium-strength hands for pot control, especially multiway';
        explanation = `${made.detailedCategory} is a classic pot-control hand${isMultiway ? ` against ${opps} opponents` : ''}. Betting risks getting called mostly by better hands or strong draws while folding out worse. Checking keeps the pot manageable and lets you reach showdown cheaply.`;
        sources = ['ip_two_callers_gtowizard', 'multiway_tips_gtowizard', 'passive_tables_upswing'];
      }
    } else if (!isRiver && drawInfo.cleanOuts >= 9) {
      // Strong draw (flush draw, combo draw)
      if (!isMultiway && !table.lowFoldEquity) {
        primary = 'bet';
        recommendedSizeFraction = 0.55;
        acceptable = ['check'];
        closeSpot = true;
        principle = 'Semi-bluff strong draws selectively when fold equity exists';
        explanation = `With ${drawInfo.draws.join(' + ')} (~${drawInfo.cleanOuts} clean outs), semi-bluffing heads-up can win immediately or build a pot when you hit. Taking a free card by checking is also reasonable.`;
        sources = ['outs_pokerstars', 'multiway_tips_gtowizard'];
      } else {
        primary = 'check';
        acceptable = drawInfo.hasComboDraw ? ['bet'] : [];
        principle = 'Take the free card with draws against calling stations and multiway fields';
        explanation = `You have ${drawInfo.draws.join(' + ')} (~${drawInfo.cleanOuts} clean outs). Because loose-passive opponents rarely fold${isMultiway ? ` and ${opps} players are still in` : ''}, semi-bluffing has low fold equity. Checking realizes your equity for free!`;
        sources = ['calling_stations_upswing', 'multiway_tips_gtowizard', 'outs_pokerstars'];
      }
    } else {
      // Marginal / weak hand or small draw when checked to
      primary = 'check';
      if (!isMultiway && !table.isLoosePassiveTable && snapshot.heroWasPreflopAggressor && tex.wetness === 'dry' && snapshot.street === 'flop') {
        acceptable = ['bet'];
      }
      principle = isMultiway || table.isLoosePassiveTable
        ? 'Avoid bluffing loose-passive opponents and multiway pots'
        : 'Check weak hands and avoid turning marginal pairs into bluffs';
      explanation = `${made.boardOnlyNote ? `${made.boardOnlyNote} ` : ''}With ${made.detailedCategory}${drawInfo.draws.length ? ` (${drawInfo.draws.join(', ')})` : ''} against ${opps} opponent${opps > 1 ? 's' : ''}, checking is best. Bluffing into passive home-game players who hate folding is one of the fastest ways to leak chips.`;
      sources = ['calling_stations_upswing', 'passive_tables_upswing', 'multiway_tips_gtowizard'];
    }
  }

  // --- BRANCH B: FACING A BET OR RAISE (Fold, Call, or Raise) ---
  else {
    const drawNextPct = Math.round(drawInfo.cleanNextCardProb * 1000) / 10;
    const drawRiverPct = Math.round(drawInfo.cleanByRiverProb * 1000) / 10;
    const neededPct = potOdds.requiredEquityPct;
    const deepImplied = snapshot.spr >= 3 && (drawInfo.hasNutFlushDraw || drawInfo.hasOESD || drawInfo.hasComboDraw);
    const drawHasDirectOdds = !isRiver && drawInfo.cleanOuts >= 4 && drawNextPct >= neededPct - 1.5;
    const drawHasImpliedOdds =
      !isRiver &&
      drawInfo.cleanOuts >= 7 &&
      deepImplied &&
      drawNextPct >= neededPct - 8 &&
      betPctOfPot <= 0.85 &&
      !facingRaisePostflop;

    // 1. Monster hands -> raise for value (unless board heavily downgrades or raise not legal)
    if (effectiveStrength === 'monster') {
      if (snapshot.legalActions?.canRaise && !boardDanger) {
        primary = 'raise';
        acceptable = ['call'];
        principle = 'Raise monster hands for value against loose callers';
        explanation = `${made.detailedCategory} is a powerhouse here. Raising builds the pot for maximum value against loose-passive opponents who will often call with top pair, two pair, or draws. Calling is a lower-variance alternative on dry boards.`;
        sources = ['calling_stations_upswing', 'passive_tables_upswing'];
      } else {
        primary = 'call';
        acceptable = snapshot.legalActions?.canRaise ? ['raise'] : [];
        principle = 'Continue with very strong hands while respecting board texture';
        explanation = `With ${made.detailedCategory}, calling keeps weaker hands and draws in the pot.`;
        sources = ['passive_tables_upswing'];
      }
    }
    // 2. Strong hands (two pair, trips, overpair, strong top pair)
    else if (effectiveStrength === 'strong') {
      if (facingRaisePostflop && aggIsPassive && made.category <= 1) {
        // Classic calling-station / passive player wake-up alarm!
        primary = betPctOfPot > 0.8 ? 'fold' : 'call';
        acceptable = primary === 'fold' ? ['call'] : ['fold'];
        closeSpot = true;
        principle = 'Respect sudden raises from passive opponents';
        explanation = `You have ${made.detailedCategory}, which is normally strong—but a passive player (${aggOpp?.name || 'your opponent'}) raising postflop rarely bluffs. Their range is heavily weighted toward two pair, sets, or straights. Do not stack off lightly with one pair.`;
        sources = ['calling_stations_upswing', 'passive_tables_upswing'];
      } else if (made.category >= 2 && !boardDanger && !facingRaisePostflop && snapshot.legalActions?.canRaise && betPctOfPot <= 0.75) {
        primary = 'raise';
        acceptable = ['call'];
        principle = 'Raise strong two-pair+ hands for value and protection on wet boards';
        explanation = `With ${made.detailedCategory} facing a bet, raising extracts value from top pairs and charges draws. Calling to keep the pot controlled is also reasonable, especially if the board is scary or the bettor is very tight.`;
        sources = ['calling_stations_upswing', 'passive_tables_upswing'];
      } else {
        primary = 'call';
        if (made.category >= 2 && snapshot.legalActions?.canRaise && !boardDanger) acceptable = ['raise'];
        principle = 'Call with strong one-pair hands rather than over-raising into stronger ranges';
        explanation = `${made.detailedCategory} is strong enough to continue against a ${Math.round(betPctOfPot * 100)}% pot bet, while calling keeps bluffs and weaker value bets in your opponent’s range.`;
        sources = ['passive_tables_upswing', 'multiway_tips_gtowizard'];
      }
    }
    // 3. Medium hands (top pair weak kicker, second pocket pair, downgraded strong hands)
    else if (effectiveStrength === 'medium') {
      const scarySpot =
        facingRaisePostflop ||
        (aggIsPassive && betPctOfPot >= 0.75) ||
        (callersOfBet >= 1 && betPctOfPot >= 0.6) ||
        (isRiver && aggIsPassive && betPctOfPot >= 0.65);

      if (scarySpot) {
        primary = 'fold';
        acceptable = betPctOfPot <= 0.75 && !facingRaisePostflop ? ['call'] : [];
        principle = 'Release vulnerable one-pair hands facing heavy multiway or passive aggression';
        explanation = `${made.detailedCategory} looks decent in isolation, but facing a ${Math.round(betPctOfPot * 100)}% pot bet${callersOfBet ? ` with ${callersOfBet} caller(s) already in` : ''}${aggIsPassive ? ' from a passive opponent' : ''}, you are frequently outkicked or behind two pair+. Folding saves chips.`;
        sources = ['multiway_tips_gtowizard', 'passive_tables_upswing'];
      } else {
        primary = 'call';
        acceptable = betPctOfPot >= 0.55 || isMultiway ? ['fold'] : [];
        closeSpot = betPctOfPot >= 0.55;
        principle = 'Call reasonable bets with medium-strength hands, but avoid raising';
        explanation = `Facing a manageable ${Math.round(betPctOfPot * 100)}% pot bet (needing ${neededPct}% equity), calling with ${made.detailedCategory} is reasonable to protect your showdown value without inflating the pot.`;
        sources = ['pot_odds_pokerstars', 'passive_tables_upswing'];
      }
    }
    // 4. Drawing hands (non-river)
    else if (!isRiver && drawInfo.totalOuts >= 4 && (drawHasDirectOdds || drawHasImpliedOdds || drawInfo.hasComboDraw)) {
      primary = 'call';
      if (drawInfo.hasComboDraw && snapshot.legalActions?.canRaise && !isMultiway && !table.lowFoldEquity) {
        acceptable = ['raise'];
      } else if (!drawHasDirectOdds) {
        acceptable = ['fold'];
      }
      principle = 'Call draws when clean outs + pot odds (and implied odds) justify the price';
      const dirtyNote =
        drawInfo.dirtyOuts > 0
          ? ` Note that ${drawInfo.dirtyOuts} of your ${drawInfo.totalOuts} raw outs may be dirty (${drawInfo.dirtyOutCards[0]?.reason}), leaving ~${drawInfo.cleanOuts} clean outs.`
          : '';
      const ruleNote =
        snapshot.street === 'flop'
          ? ` Your next-card hit chance is ~${drawNextPct}% (by-river ~${drawRiverPct}% if you see both cards; the Rule of 4 gives ~${Math.round(drawInfo.ruleOf4Or2Approx * 100)}% as an approximation, though calling the flop does NOT guarantee a free river).`
          : ` Your river hit chance is ~${drawNextPct}% (Rule of 2 approximation: ~${Math.round(drawInfo.ruleOf4Or2Approx * 100)}%).`;
      explanation = `With ${drawInfo.draws.join(' + ')}, calling costs ${formatMoney(snapshot.toCall)} to win a final pot of ${formatMoney(potOdds.finalPot)} (${potOdds.ratioLabel}, requiring ${neededPct}% equity).${dirtyNote}${ruleNote}${!drawHasDirectOdds && drawHasImpliedOdds ? ' While direct next-card odds fall slightly short, deep stacks and loose opponents who pay off completed draws provide implied odds to justify calling.' : ''}`;
      sources = ['pot_odds_pokerstars', 'outs_pokerstars'];
    }
    // 5. Marginal / weak hands & insufficient draws -> Fold!
    else {
      primary = 'fold';
      if (made.subType === 'middle_pair' && !isMultiway && betPctOfPot <= 0.35 && !aggIsPassive) {
        acceptable = ['call'];
        closeSpot = true;
      }

      if (!isRiver && drawInfo.totalOuts >= 4) {
        principle = 'Fold draws when the bet price beats your clean-out odds';
        const dirtyNote =
          drawInfo.dirtyOuts > 0
            ? ` Even worse, ${drawInfo.dirtyOuts} of your ${drawInfo.totalOuts} outs are dirty (${drawInfo.dirtyOutCards[0]?.reason}), leaving ~${drawInfo.cleanOuts} clean outs.`
            : '';
        explanation = `Calling ${formatMoney(snapshot.toCall)} into a final pot of ${formatMoney(potOdds.finalPot)} requires ${neededPct}% equity, but your ${drawInfo.draws.join(' + ')} only completes on the next card ~${drawNextPct}% of the time.${dirtyNote} Chasing draws at bad prices is a major long-term leak—even on the hands where you happen to get lucky.`;
        sources = ['pot_odds_pokerstars', 'outs_pokerstars'];
      } else {
        principle = 'Fold weak pairs and missed hands when facing aggression';
        const multiwayNote = callersOfBet > 0 ? ` and ${callersOfBet} other player${callersOfBet > 1 ? 's' : ''} already called` : '';
        const boardNote = made.boardOnlyNote ? ` ${made.boardOnlyNote}` : '';
        explanation = `You hold ${made.detailedCategory} facing a ${Math.round(betPctOfPot * 100)}% pot bet${multiwayNote}.${boardNote} ${tex.turnOrRiverChanges.length ? `The latest board card also changed the texture (${tex.turnOrRiverChanges.join('; ')}). ` : ''}Continuing with weak one-pair or high-card hands against bets is one of the costliest beginner leaks—folding is clearly best.`;
        sources = ['passive_tables_upswing', 'multiway_tips_gtowizard', 'quick_tips_upswing'];
      }
    }
  }

  // Grade Hero's actual chosen action
  const chosenRaw = snapshot.chosenAction?.type || 'fold';
  const chosen = normalizeActionGroup(chosenRaw);
  let assessment = 'good';
  const mistakeTags = [];

  if (chosen === primary) {
    assessment = 'good';
  } else if (acceptable.includes(chosen)) {
    assessment = closeSpot ? 'uncertain' : 'reasonable';
  } else {
    if (chosen === 'call' && primary === 'fold') {
      const isDrawSpot = !isRiver && drawInfo.totalOuts >= 4;
      assessment =
        made.strengthTier === 'weak' || betPctOfPot >= 0.65 || callersOfBet >= 1 || facingRaisePostflop
          ? 'significant_mistake'
          : 'likely_mistake';
      mistakeTags.push('incorrect_call');
      if (isDrawSpot) mistakeTags.push('draw_mistake');
      if (made.category === 1 && !made.boardPlays) mistakeTags.push('overvalued_pair');
    } else if (chosen === 'fold' && (primary === 'call' || primary === 'raise' || primary === 'bet' || primary === 'check')) {
      assessment = primary === 'check' || effectiveStrength === 'monster' || effectiveStrength === 'strong'
        ? 'significant_mistake'
        : 'likely_mistake';
      mistakeTags.push('incorrect_fold');
      if (!isRiver && drawInfo.cleanOuts >= 8) mistakeTags.push('draw_mistake');
    } else if (chosen === 'check' && primary === 'bet') {
      assessment = effectiveStrength === 'monster' ? 'likely_mistake' : 'marginal';
      mistakeTags.push('missed_value');
    } else if ((chosen === 'bet' || chosen === 'raise') && (primary === 'check' || primary === 'fold')) {
      assessment = effectiveStrength === 'weak' && (table.isLoosePassiveTable || isMultiway)
        ? 'significant_mistake'
        : 'likely_mistake';
      mistakeTags.push('unnecessary_bluff');
    } else if (chosen === 'call' && primary === 'raise') {
      assessment = 'marginal';
      mistakeTags.push('missed_value');
    } else if (chosen === 'raise' && primary === 'call') {
      assessment = made.category <= 1 ? 'likely_mistake' : 'marginal';
      if (made.category <= 1) mistakeTags.push('overvalued_pair');
    } else {
      assessment = 'likely_mistake';
    }
  }

  const chosenLabel = formatChosenAction(snapshot.chosenAction);
  const recLabel = formatPostflopRec(primary, recommendedSizeFraction, snapshot.pot);
  const altLabels = acceptable.map((a) => formatPostflopRec(a, recommendedSizeFraction, snapshot.pot));

  let tail = '';
  if (assessment === 'good') {
    tail = `Your ${chosenLabel.toLowerCase()} was well played.`;
  } else if (assessment === 'reasonable' || assessment === 'uncertain') {
    tail = `Your ${chosenLabel.toLowerCase()} is a reasonable alternative, though ${recLabel.toLowerCase()} is the primary line.`;
  } else if (chosen === 'fold' && !facingBet) {
    tail = 'Never fold when you can check for free!';
  } else {
    tail = `Here, ${recLabel.toLowerCase()} is preferable to ${chosenLabel.toLowerCase()}.`;
  }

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
    assessment,
    assessmentMeta: ASSESSMENT_META[assessment],
    mistakeTags,
    principle,
    explanation: `${explanation} ${tail}`.trim(),
    situationLabel: `${capitalize(snapshot.street)} · ${facingBet ? `Facing ${Math.round(betPctOfPot * 100)}% pot bet` : 'Checked to you'} (${opps} opp${opps > 1 ? 's' : ''})`,
    madeHand: made.detailedCategory,
    madeHandLabel: made.label,
    boardOnlyNote: made.boardOnlyNote,
    draws: drawInfo.draws,
    boardTexture: tex,
    stats: {
      potOdds,
      spr: snapshot.spr,
      effectiveStack: snapshot.effectiveStack,
      outs: drawInfo.totalOuts,
      cleanOuts: drawInfo.cleanOuts,
      dirtyOuts: drawInfo.dirtyOuts,
      dirtyOutNotes: drawInfo.dirtyOutCards.slice(0, 4).map((d) => `${d.card.label}: ${d.reason}`),
      nextCardProbPct: Number((drawInfo.cleanNextCardProb * 100).toFixed(1)),
      byRiverProbPct: Number((drawInfo.cleanByRiverProb * 100).toFixed(1)),
      ruleOf4Or2Pct: Number((drawInfo.ruleOf4Or2Approx * 100).toFixed(1)),
      rangeEquity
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

function formatChosenAction(action) {
  if (!action) return 'Fold';
  switch (action.type) {
    case 'fold': return 'Fold';
    case 'check': return 'Check';
    case 'limp': return `Limp (${formatMoney(action.amount)})`;
    case 'call': return `Call (${formatMoney(action.amount)})`;
    case 'bet': return `Bet ${formatMoney(action.toAmount)}`;
    case 'raise': return `Raise to ${formatMoney(action.toAmount)}`;
    case 'reraise': return `Reraise to ${formatMoney(action.toAmount)}`;
    case 'allin_bet':
    case 'allin_raise': return `All-In (${formatMoney(action.toAmount)})`;
    default: return action.type;
  }
}

function formatRecommendedAction(action, sizeBB, bb) {
  if (action === 'raise' && sizeBB) {
    return `Raise (~${formatMoney(Math.round(sizeBB * bb))} / ${sizeBB} BB)`;
  }
  return capitalize(action);
}

function formatPostflopRec(action, sizeFrac, pot) {
  if (action === 'bet' && sizeFrac && pot > 0) {
    const cents = Math.max(5, Math.round((pot * sizeFrac) / 5) * 5);
    return `Bet (~${formatMoney(cents)}, ${Math.round(sizeFrac * 100)}% pot)`;
  }
  return capitalize(action);
}

function formatPreflopSituation(sit, limpers) {
  const map = {
    unopened: 'Unopened pot',
    sb_unopened: 'Small Blind (unopened)',
    one_limper: 'Facing 1 limper',
    multiple_limpers: `Facing ${limpers} limpers`,
    sb_facing_limps: `Small Blind vs ${limpers} limper${limpers > 1 ? 's' : ''}`,
    bb_facing_limps: `Big Blind option vs ${limpers} limper${limpers > 1 ? 's' : ''}`,
    bb_option: 'Big Blind option',
    facing_raise: 'Facing a raise',
    bb_facing_raise: 'Big Blind facing a raise',
    facing_reraise: 'Facing a reraise (3-bet+)'
  };
  return map[sit] || sit;
}

function capitalize(str) {
  return str ? str[0].toUpperCase() + str.slice(1) : '';
}
