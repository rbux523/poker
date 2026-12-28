/**
 * Poker mathematics: pot odds, required equity, SPR, preflop hand strength index,
 * opponent range construction from public information only, and Monte Carlo equity
 * estimation (both range-based for decision coaching and optional post-hand
 * actual-cards equity, strictly separated).
 */

import { createDeck, createSeededRng, randomInt } from './deck.js';
import { evaluateScoreFast } from './evaluator.js';

const FULL_DECK = createDeck();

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

  // Broadways synergy
  if (hi >= 12 && lo >= 10) score += 4;
  // Dominated weak offsuit Ace / King penalty
  if (hi === 14 && !suited && lo <= 8) score -= 5;
  if (hi === 13 && !suited && lo <= 8) score -= 4;

  return Math.max(5, Math.min(95, Math.round(score)));
}

/**
 * Returns the top percentage threshold (0..1) of starting hands an opponent is
 * plausibly holding given ONLY their public profile and public preflop action.
 */
export function estimateOpponentRangePercent(opponent, preflopActionType = 'call') {
  const vpip = opponent?.profile?.vpip ?? 0.42;
  const pfr = opponent?.profile?.pfr ?? 0.10;

  if (preflopActionType === 'reraise' || preflopActionType === 'allin_raise') {
    return Math.max(0.04, Math.min(0.18, pfr * 0.65));
  }
  if (preflopActionType === 'raise') {
    return Math.max(0.08, Math.min(0.32, pfr * 1.25));
  }
  if (preflopActionType === 'limp') {
    // Limpers have a capped range: wide, typically excluding top ~5% premiums
    return Math.max(0.25, Math.min(0.75, vpip * 1.1));
  }
  return Math.max(0.18, Math.min(0.70, vpip));
}

/**
 * Builds candidate 2-card combos from remaining deck matching an opponent's estimated
 * preflop range percentile (top `pct` of starting hands; capped if they only limped).
 */
function buildRangePool(remainingDeck, pct, capped = false) {
  const scored = [];
  for (let i = 0; i < remainingDeck.length; i++) {
    for (let j = i + 1; j < remainingDeck.length; j++) {
      const c1 = remainingDeck[i];
      const c2 = remainingDeck[j];
      scored.push({ c1, c2, s: scoreStartingHand(c1, c2) });
    }
  }
  scored.sort((a, b) => b.s - a.s);
  const startIdx = capped ? Math.floor(scored.length * 0.04) : 0;
  const endIdx = Math.max(startIdx + 12, Math.min(scored.length, Math.floor(scored.length * pct)));
  return scored.slice(startIdx, endIdx);
}

/**
 * Estimates Hero's equity against plausible opponent RANGES using ONLY public information
 * available at the decision point. Safe for decision coaching!
 */
export function estimateRangeEquity({
  heroCards,
  board = [],
  opponents = [],
  iterations = 450,
  seed = null
}) {
  if (!heroCards || heroCards.length !== 2) {
    return { equity: 0, winRate: 0, tieRate: 0, iterations: 0, mode: 'range' };
  }
  const oppCount = Math.max(1, Math.min(6, opponents.length || 1));
  const rng = seed !== null ? createSeededRng(seed) : null;

  const dead = new Set([...heroCards, ...board].map((c) => c.code));
  const remaining = FULL_DECK.filter((c) => !dead.has(c.code));

  // Build range pools per opponent from public info ONLY (never hidden hole cards)
  const pools = [];
  const rangeSummaries = [];
  for (let i = 0; i < oppCount; i++) {
    const opp = opponents[i] || {};
    const actionType = opp.preflopAction || opp.lastAction?.type || 'call';
    const pct = estimateOpponentRangePercent(opp, actionType);
    const capped = actionType === 'limp';
    pools.push(buildRangePool(remaining, pct, capped));
    const oppName = opp.name || `Opponent ${i + 1}`;
    rangeSummaries.push(`${oppName} (${actionType}: ~${Math.round(pct * 100)}%${capped ? ' capped' : ''})`);
  }

  let wins = 0;
  let ties = 0;
  const needBoard = 5 - board.length;
  const hero7 = new Array(7);
  const opp7 = new Array(7);

  for (let iter = 0; iter < iterations; iter++) {
    const used = new Set();
    const oppHands = [];

    // Sample non-overlapping opponent hands from their range pools
    let samplingOk = true;
    for (let o = 0; o < oppCount; o++) {
      const pool = pools[o];
      let picked = null;
      for (let attempt = 0; attempt < 25; attempt++) {
        const cand = pool[randomInt(pool.length, rng)];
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
    for (let o = 0; o < oppHands.length; o++) {
      opp7[0] = oppHands[o].c1;
      opp7[1] = oppHands[o].c2;
      for (let k = 0; k < 5; k++) opp7[2 + k] = runout[k];
      const s = evaluateScoreFast(opp7);
      if (s > bestOpp) bestOpp = s;
    }

    if (heroScore > bestOpp) wins++;
    else if (heroScore === bestOpp) ties++;
  }

  const total = Math.max(1, iterations);
  const equity = (wins + ties * 0.5) / total;
  const methodology = `Approximate Monte Carlo estimate (${total} random board/hand samples, excluding your hole cards and visible board, never using hidden opponent cards) vs ${oppCount} opponent range${oppCount > 1 ? 's' : ''} estimated from public VPIP/PFR & actions: ${rangeSummaries.join('; ')}. Does not model future betting or equity realization.`;
  return {
    equity,
    equityPct: Number((equity * 100).toFixed(1)),
    winRate: wins / total,
    tieRate: ties / total,
    iterations: total,
    opponentCount: oppCount,
    rangeSummaries,
    methodology,
    mode: 'range',
    label: `Approx. equity vs ${oppCount} public opponent range${oppCount > 1 ? 's' : ''} (${total} samples)`
  };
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
