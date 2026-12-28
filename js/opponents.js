/**
 * Simulated opponent profiles, table presets, and leak-free probabilistic bot AI.
 * Bots ONLY receive public table state + their own private cards.
 * They NEVER inspect other players' hole cards or undealt future cards.
 */

import { createDeck, randomFloat, shuffleDeck } from './deck.js';
import { classifyMadeHand, analyzeDraws, analyzeBoardTexture } from './evaluator.js';
import { calculatePotOdds, scoreStartingHand } from './equity.js';

// Precompute empirical starting-hand percentile rank (0.0 = AA, 1.0 = worst hand)
// across all 1,326 Texas Hold'em two-card combinations so bot VPIP/PFR settings
// calibrate accurately to real realized frequencies.
const ALL_HAND_SCORES_DESC = (() => {
  const deck = createDeck();
  const scores = [];
  for (let i = 0; i < deck.length; i++) {
    for (let j = i + 1; j < deck.length; j++) {
      scores.push(scoreStartingHand(deck[i], deck[j]));
    }
  }
  scores.sort((a, b) => b - a);
  return scores;
})();

function getHandTopPercentile(c1, c2) {
  const s = scoreStartingHand(c1, c2);
  let lo = 0;
  let hi = ALL_HAND_SCORES_DESC.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ALL_HAND_SCORES_DESC[mid] > s) lo = mid + 1;
    else hi = mid;
  }
  return (lo + 1) / ALL_HAND_SCORES_DESC.length;
}

export const TRAIT_METADATA = [
  { key: 'vpip', label: 'VPIP (Hands Played)', min: 0.12, max: 0.80, step: 0.02 },
  { key: 'pfr', label: 'Preflop Raise Freq', min: 0.03, max: 0.40, step: 0.01 },
  { key: 'limpFreq', label: 'Limp Frequency', min: 0.0, max: 0.65, step: 0.02 },
  { key: 'callRaiseFreq', label: 'Call Raises Freq', min: 0.15, max: 0.90, step: 0.02 },
  { key: 'postflopAggression', label: 'Postflop Aggression', min: 0.10, max: 0.85, step: 0.02 },
  { key: 'bluffFreq', label: 'Bluff Frequency', min: 0.02, max: 0.45, step: 0.01 },
  { key: 'drawChase', label: 'Draw Chasing', min: 0.20, max: 0.95, step: 0.02 },
  { key: 'weakPairCall', label: 'Call Weak Pairs', min: 0.15, max: 0.95, step: 0.02 },
  { key: 'betSizeSensitivity', label: 'Bet-Size Sensitivity', min: 0.10, max: 0.90, step: 0.02 },
  { key: 'positionalAwareness', label: 'Positional Awareness', min: 0.05, max: 0.95, step: 0.02 }
];

export const DEFAULT_HOME_GAME_OPPONENTS = [
  {
    id: 'opp-1',
    name: 'Marcus',
    archetype: 'Loose-Passive Rec',
    description: 'Limps almost any playable hand for a dime, calls raises wide, rarely bluffs or raises preflop.',
    profile: {
      vpip: 0.72,
      pfr: 0.03,
      limpFreq: 0.66,
      callRaiseFreq: 0.78,
      postflopAggression: 0.22,
      bluffFreq: 0.07,
      drawChase: 0.78,
      weakPairCall: 0.76,
      betSizeSensitivity: 0.28,
      positionalAwareness: 0.12
    }
  },
  {
    id: 'opp-2',
    name: 'Devon',
    archetype: 'Calling Station',
    description: 'Sees almost every flop, hates folding any pair or draw, virtually never bluffs or raises preflop.',
    profile: {
      vpip: 0.82,
      pfr: 0.02,
      limpFreq: 0.76,
      callRaiseFreq: 0.88,
      postflopAggression: 0.16,
      bluffFreq: 0.04,
      drawChase: 0.88,
      weakPairCall: 0.90,
      betSizeSensitivity: 0.16,
      positionalAwareness: 0.08
    }
  },
  {
    id: 'opp-3',
    name: 'Tessa',
    archetype: 'Loose-Passive Rec',
    description: 'Limps most flops, calls down with pairs and draws, and only rarely takes a stab when checked to.',
    profile: {
      vpip: 0.70,
      pfr: 0.04,
      limpFreq: 0.64,
      callRaiseFreq: 0.76,
      postflopAggression: 0.26,
      bluffFreq: 0.10,
      drawChase: 0.76,
      weakPairCall: 0.72,
      betSizeSensitivity: 0.30,
      positionalAwareness: 0.14
    }
  },
  {
    id: 'opp-4',
    name: 'Priya',
    archetype: 'Loose-Passive Rec',
    description: 'Limps frequently, calls wide with pairs and draws, and mostly bets or raises with real hands.',
    profile: {
      vpip: 0.68,
      pfr: 0.04,
      limpFreq: 0.62,
      callRaiseFreq: 0.74,
      postflopAggression: 0.28,
      bluffFreq: 0.08,
      drawChase: 0.74,
      weakPairCall: 0.70,
      betSizeSensitivity: 0.32,
      positionalAwareness: 0.16
    }
  },
  {
    id: 'opp-5',
    name: 'Sam',
    archetype: 'Loose Draw Chaser',
    description: 'Limps almost any suited or connected cards and chases flush and straight draws relentlessly.',
    profile: {
      vpip: 0.76,
      pfr: 0.03,
      limpFreq: 0.70,
      callRaiseFreq: 0.82,
      postflopAggression: 0.24,
      bluffFreq: 0.07,
      drawChase: 0.92,
      weakPairCall: 0.74,
      betSizeSensitivity: 0.24,
      positionalAwareness: 0.12
    }
  }
];

export const TABLE_PRESETS = {
  casual_home: {
    id: 'casual_home',
    name: 'Casual Home Game',
    summary: 'Default loose-passive friends table with frequent limpers, multiway flops, and low bluffing.',
    opponents: () => cloneOpponents(DEFAULT_HOME_GAME_OPPONENTS)
  },
  extreme_loose_passive: {
    id: 'extreme_loose_passive',
    name: 'Extremely Loose-Passive',
    summary: 'Heavy limp trains, 4-to-6-way flops, calling stations who hate folding any pair or draw.',
    opponents: () =>
      cloneOpponents(DEFAULT_HOME_GAME_OPPONENTS).map((opp) => ({
        ...opp,
        archetype: opp.id === 'opp-2' ? 'Super Calling Station' : 'Very Loose-Passive',
        profile: {
          ...opp.profile,
          vpip: clamp(opp.profile.vpip + 0.16, 0.45, 0.78),
          pfr: clamp(opp.profile.pfr - 0.04, 0.04, 0.12),
          limpFreq: clamp(opp.profile.limpFreq + 0.18, 0.35, 0.65),
          callRaiseFreq: clamp(opp.profile.callRaiseFreq + 0.16, 0.65, 0.90),
          postflopAggression: clamp(opp.profile.postflopAggression - 0.10, 0.12, 0.32),
          bluffFreq: clamp(opp.profile.bluffFreq - 0.06, 0.02, 0.10),
          drawChase: clamp(opp.profile.drawChase + 0.14, 0.72, 0.95),
          weakPairCall: clamp(opp.profile.weakPairCall + 0.16, 0.68, 0.94),
          betSizeSensitivity: clamp(opp.profile.betSizeSensitivity - 0.15, 0.12, 0.38)
        }
      }))
  },
  balanced_rec: {
    id: 'balanced_rec',
    name: 'Balanced Recreational',
    summary: 'Mix of loose limpers and a couple of tighter, more positionally aware players.',
    opponents: () =>
      cloneOpponents(DEFAULT_HOME_GAME_OPPONENTS).map((opp, idx) => ({
        ...opp,
        profile: {
          ...opp.profile,
          vpip: clamp(opp.profile.vpip - (idx % 2 === 0 ? 0.08 : 0.04), 0.20, 0.50),
          pfr: clamp(opp.profile.pfr + 0.05, 0.10, 0.26),
          limpFreq: clamp(opp.profile.limpFreq - 0.12, 0.04, 0.26),
          postflopAggression: clamp(opp.profile.postflopAggression + 0.10, 0.28, 0.66),
          positionalAwareness: clamp(opp.profile.positionalAwareness + 0.18, 0.35, 0.85)
        }
      }))
  },
  tight_aggressive: {
    id: 'tight_aggressive',
    name: 'Tight-Aggressive',
    summary: 'Disciplined raise-or-fold preflop play, sharper positional ranges, and more postflop pressure.',
    opponents: () =>
      cloneOpponents(DEFAULT_HOME_GAME_OPPONENTS).map((opp, idx) => ({
        ...opp,
        archetype: idx % 2 === 0 ? 'Tight-Aggressive' : 'Solid Regular',
        profile: {
          vpip: 0.22 + (idx % 3) * 0.03,
          pfr: 0.18 + (idx % 3) * 0.02,
          limpFreq: 0.02,
          callRaiseFreq: 0.34 + (idx % 2) * 0.05,
          postflopAggression: 0.62 + (idx % 3) * 0.05,
          bluffFreq: 0.22 + (idx % 2) * 0.04,
          drawChase: 0.52,
          weakPairCall: 0.30,
          betSizeSensitivity: 0.72,
          positionalAwareness: 0.84
        }
      }))
  },
  custom: {
    id: 'custom',
    name: 'Custom Table',
    summary: 'Your custom per-opponent tendencies.',
    opponents: () => cloneOpponents(DEFAULT_HOME_GAME_OPPONENTS)
  }
};

export function cloneOpponents(list) {
  return list.map((o) => ({
    ...o,
    avatar: o.avatar || null,
    profile: { ...o.profile }
  }));
}

/**
 * Randomly assigns distinct character avatars and names from avatars.json
 * to the table's simulated opponents without duplicates.
 */
export function assignRandomAvatars(opponents, catalog, rng = null) {
  if (!Array.isArray(catalog) || catalog.length === 0) {
    return cloneOpponents(opponents);
  }
  const pool = shuffleDeck(catalog, rng);
  return opponents.map((opp, idx) => {
    const pick = pool[idx % pool.length];
    const relPath = pick.file?.startsWith('./') ? pick.file : `./${pick.file}`;
    return {
      ...opp,
      name: pick.name || opp.name,
      avatar: relPath,
      profile: { ...opp.profile }
    };
  });
}

/**
 * Randomly assigns distinct character avatars for both Hero (seat 0) and all
 * opponents from a single shuffle so no character ever appears twice at the table.
 */
export function assignRandomTableAvatars(opponents, catalog, rng = null) {
  if (!Array.isArray(catalog) || catalog.length === 0) {
    return {
      heroAvatar: null,
      heroCharacterName: null,
      opponents: cloneOpponents(opponents)
    };
  }
  const pool = shuffleDeck(catalog, rng);
  const heroPick = pool[0];
  const heroAvatar = heroPick.file?.startsWith('./') ? heroPick.file : `./${heroPick.file}`;
  const oppList = opponents.map((opp, idx) => {
    const pick = pool[(idx + 1) % pool.length];
    const relPath = pick.file?.startsWith('./') ? pick.file : `./${pick.file}`;
    return {
      ...opp,
      name: pick.name || opp.name,
      avatar: relPath,
      profile: { ...opp.profile }
    };
  });
  return {
    heroAvatar,
    heroCharacterName: heroPick.name || null,
    opponents: oppList
  };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function positionPercentileAdj(position, awareness) {
  // Negative tightens range (early pos), positive widens range (late pos)
  const map = { UTG: -0.10, LJ: -0.06, HJ: -0.02, CO: 0.05, BTN: 0.12, 'BTN/SB': 0.08, SB: 0.03, BB: 0.06 };
  return (map[position] || 0) * awareness;
}

/**
 * Chooses a legal, realistic action for a bot using ONLY `publicView` and `ownHoleCards`.
 * Strictly leak-free: cannot access other players' hole cards or future community cards.
 */
export function chooseOpponentAction(publicView, ownHoleCards, legalActions, profile, rng = null) {
  if (!legalActions || !legalActions.canAct) {
    throw new Error('chooseOpponentAction called when opponent cannot act.');
  }
  const me = publicView.players[legalActions.seat];
  if (!ownHoleCards || ownHoleCards.length !== 2) {
    throw new Error('Opponent must have 2 private hole cards.');
  }

  if (publicView.street === 'preflop') {
    return choosePreflopAction(publicView, me, ownHoleCards, legalActions, profile, rng);
  }
  return choosePostflopAction(publicView, me, ownHoleCards, legalActions, profile, rng);
}

function choosePreflopAction(view, me, holeCards, legal, prof, rng) {
  const roll = randomFloat(rng);
  const topPct = getHandTopPercentile(holeCards[0], holeCards[1]); // 0.01 = AA, 0.50 = median
  const posAdj = positionPercentileAdj(me.position, prof.positionalAwareness);
  const suited = holeCards[0].suit === holeCards[1].suit;
  const pair = holeCards[0].rank === holeCards[1].rank;

  // Count prior preflop raises, limps, and callers
  const preActions = view.actions.filter((a) => a.street === 'preflop');
  const raises = preActions.filter((a) => ['raise', 'reraise', 'allin_raise'].includes(a.type));
  const limps = preActions.filter((a) => a.type === 'limp');
  const callersAfterRaise = raises.length > 0 ? preActions.filter((a) => a.type === 'call').length : 0;

  // Slight organic randomness + beginner "it's suited / it's a pair!" bias
  const noise = (randomFloat(rng) - 0.5) * 0.08;
  const casualBias = clamp(prof.limpFreq * 1.4, 0, 0.7);
  const suitedPairBonus = (suited ? 0.05 + casualBias * 0.14 : 0) + (pair ? 0.08 + casualBias * 0.25 : 0);

  // Case 1: Unopened or only limpers before us (no raises yet)
  if (raises.length === 0) {
    const raiseCutoff = clamp(prof.pfr + posAdj * 0.45 + noise * 0.25, 0.012, 0.45);

    // Big Blind option: check for free or raise strong hands over limpers
    if (legal.canCheck) {
      if (legal.canRaise && topPct <= raiseCutoff * (limps.length >= 2 ? 0.75 : 0.9) && roll < 0.75) {
        const size = clampRaise(Math.round((3 + Math.min(3, limps.length)) * view.bigBlind), legal, view.smallBlind);
        return { type: 'raise', amount: size };
      }
      return { type: 'check' };
    }

    // Should this player raise (open-raise or isolate limpers)?
    // Passive high-limp players often limp even good hands instead of raising preflop
    const passiveLimpTrap = topPct > 0.025 && roll < prof.limpFreq * 0.55;
    if (legal.canRaise && topPct <= raiseCutoff && !passiveLimpTrap) {
      const mult = limps.length > 0
        ? 3 + Math.min(3, limps.length)
        : 2.5 + (randomFloat(rng) < 0.45 ? 0.5 : 0);
      const target = clampRaise(Math.round(mult * view.bigBlind), legal, view.smallBlind);
      return { type: 'raise', amount: target };
    }

    // Limping / overlimping: calibrated directly to prof.vpip and prof.limpFreq
    // When limpers are already in (or SB completing for 0.5 BB), loose players widen further
    const multiLimpPull = limps.length > 0 ? Math.min(0.18, limps.length * 0.07) * (0.45 + prof.limpFreq) : 0;
    const sbDiscount = me.position === 'SB' ? 0.10 * (0.45 + prof.limpFreq) : 0;
    const vpipCutoff = clamp(prof.vpip + posAdj + multiLimpPull + sbDiscount + suitedPairBonus + noise, 0.08, 0.95);

    if (legal.canCall && topPct <= vpipCutoff) {
      // Tight-aggressive players (very low limpFreq) prefer raising or folding over open-limping
      if (prof.limpFreq < 0.08 && limps.length === 0) {
        if (legal.canRaise && topPct <= raiseCutoff + 0.06) {
          return { type: 'raise', amount: clampRaise(Math.round(2.5 * view.bigBlind), legal, view.smallBlind) };
        }
        return { type: 'fold' };
      }
      // Casual / loose-passive players limp directly whenever hand is in their VPIP range
      if (prof.limpFreq >= 0.18 || limps.length > 0 || me.position === 'SB') {
        return { type: 'call' };
      }
      if (roll < clamp(0.65 + prof.limpFreq * 1.2, 0.65, 0.98)) {
        return { type: 'call' };
      }
    }

    return { type: 'fold' };
  }

  // Case 2: Facing a raise or reraise
  const facingReraise = raises.length >= 2;
  const raiseSizeBB = view.currentBet / view.bigBlind;
  const sizePenalty = Math.max(0, (raiseSizeBB - 3) * (0.025 + prof.betSizeSensitivity * 0.055));
  const potOdds = calculatePotOdds(view.pot, legal.toCall);

  // 3-bet / 4-bet with top premiums (wider for aggressive players)
  const threeBetCutoff = facingReraise
    ? clamp(0.025 + prof.pfr * 0.08, 0.02, 0.055)
    : clamp(0.03 + prof.pfr * 0.28 + posAdj * 0.15 - sizePenalty * 0.3, 0.025, 0.14);

  if (legal.canRaise && topPct <= threeBetCutoff && roll < 0.72 + prof.pfr * 0.5) {
    const target = clampRaise(Math.round(view.currentBet * (facingReraise ? 2.4 : 2.8)), legal, view.smallBlind);
    return { type: 'raise', amount: target };
  }

  // Calling a raise: loose-passive players call raises wide (especially if already limped or in BB)
  const alreadyInvestedBonus = me.currentBet > 0 ? 0.08 + (me.position === 'BB' ? 0.06 : 0.04) : 0;
  const multiwayCallBonus = callersAfterRaise > 0 ? Math.min(0.10, callersAfterRaise * 0.04) : 0;
  const potOddsBonus = potOdds.requiredEquity < 0.24 ? 0.06 : 0;
  const baseCallRange = prof.vpip * (0.45 + prof.callRaiseFreq * 0.75);
  const callCutoff = clamp(
    baseCallRange + posAdj * 0.5 + alreadyInvestedBonus + multiwayCallBonus + potOddsBonus + suitedPairBonus * 0.7 - sizePenalty - (facingReraise ? 0.24 : 0) + noise,
    facingReraise ? 0.04 : 0.09,
    0.85
  );

  if (legal.canCall && topPct <= callCutoff) {
    return { type: 'call' };
  }

  return legal.canCheck ? { type: 'check' } : { type: 'fold' };
}

function choosePostflopAction(view, me, holeCards, legal, prof, rng) {
  const board = view.board;
  const made = classifyMadeHand(holeCards, board);
  const drawInfo = analyzeDraws(holeCards, board);
  const tex = analyzeBoardTexture(board);
  const potOdds = calculatePotOdds(view.pot, legal.toCall);
  const activeOpps = view.players.filter((p) => !p.sittingOut && !p.folded && p.seat !== me.seat).length;
  const multiwayFactor = Math.max(0, activeOpps - 1);

  // Map made hand + draws into a practical 0..100 postflop strength score
  const tierBase = {
    monster: 90,
    strong: 74,
    medium: 56,
    marginal: 39,
    weak: 18
  };
  let strength = tierBase[made.strengthTier] || 20;

  if (made.subType === 'top_pair_strong' || made.subType === 'overpair') strength = 76;
  if (made.subType === 'top_pair_weak') strength = 61;
  if (made.subType === 'second_pair' || made.subType === 'middle_pair') strength = 46;
  if (made.subType === 'third_pair' || made.subType === 'third_pocket_pair') strength = 40;
  if (made.subType === 'bottom_pair' || made.subType === 'fourth_pair' || made.subType === 'underpair') strength = 34;
  if (made.boardPlays) strength = 16;

  // Multiway caution for one-pair hands
  if (made.category === 1 && multiwayFactor >= 2) {
    strength -= multiwayFactor * (2.5 + prof.positionalAwareness * 3.5);
  }
  // Dangerous wet board adjustment for vulnerable pairs
  if (made.category <= 1 && (tex.fourToFlush || tex.fourToStraight)) {
    strength -= 10;
  }

  // Draw equity value (flop/turn only)
  const drawValue =
    board.length < 5
      ? Math.min(34, drawInfo.cleanOuts * (board.length === 3 ? 2.5 : 1.7))
      : 0;
  const combined = Math.min(99, Math.max(strength, strength * 0.72 + drawValue));

  const roll = randomFloat(rng);
  const noise = (randomFloat(rng) - 0.5) * 10;

  // Situation A: Checked to us (canCheck)
  if (legal.canCheck) {
    // Value bet strong/monster hands (and sometimes medium hands if aggressive)
    const valueThreshold = clamp(68 - prof.postflopAggression * 24, 46, 68);
    if (legal.canBet && strength + noise >= valueThreshold) {
      // Passive players occasionally slow-play monsters or check medium hands
      const betChance = strength >= 82 ? 0.78 + prof.postflopAggression * 0.2 : 0.42 + prof.postflopAggression * 0.55;
      if (roll < betChance) {
        const frac = strength >= 82 ? 0.65 : tex.wetness === 'wet' ? 0.6 : 0.45;
        const size = clampRaise(Math.max(view.bigBlind, Math.round(view.pot * frac)), legal, view.smallBlind);
        return { type: 'bet', amount: size };
      }
    }

    // Semi-bluff strong draws or stab-bluff air according to bluffFreq
    const canSemiBluff = drawInfo.cleanOuts >= 8 && roll < prof.postflopAggression * 0.55 + prof.bluffFreq * 0.6;
    const canPureBluff = activeOpps <= 2 && roll < prof.bluffFreq * (view.street === 'river' ? 0.75 : 0.9);
    if (legal.canBet && (canSemiBluff || canPureBluff)) {
      const frac = canSemiBluff ? 0.55 : 0.5;
      const size = clampRaise(Math.max(view.bigBlind, Math.round(view.pot * frac)), legal, view.smallBlind);
      return { type: 'bet', amount: size };
    }

    return { type: 'check' };
  }

  // Situation B: Facing a bet or raise (canCall)
  const betFractionOfPot = view.pot > legal.toCall ? legal.toCall / Math.max(1, view.pot - legal.toCall) : 1;
  const betPressure = betFractionOfPot * (8 + prof.betSizeSensitivity * 22);

  // Raise for value with monsters / very strong hands (rarely bluff-raise for passive bots)
  const raiseThresh = clamp(86 - prof.postflopAggression * 14, 74, 88);
  if (legal.canRaise && strength + noise >= raiseThresh && roll < 0.35 + prof.postflopAggression * 0.55) {
    const target = clampRaise(Math.round(view.currentBet * 2.5 + view.pot * 0.25), legal, view.smallBlind);
    return { type: 'raise', amount: target };
  }
  if (legal.canRaise && drawInfo.hasComboDraw && roll < prof.postflopAggression * 0.35) {
    const target = clampRaise(Math.round(view.currentBet * 2.4), legal, view.smallBlind);
    return { type: 'raise', amount: target };
  }

  // Evaluate calling with made hand
  if (strength >= 64) {
    return { type: 'call' };
  }

  // Weak/medium pair calling tendency (crucial for realistic home-game calling stations!)
  if (made.category === 1 && !made.boardPlays) {
    const pairScore = strength - betPressure + prof.weakPairCall * 40;
    if (
      pairScore >= 44 ||
      (made.subType === 'top_pair_weak' && prof.weakPairCall >= 0.42 && betFractionOfPot <= 1.25) ||
      (view.street === 'flop' && prof.weakPairCall >= 0.55 && betFractionOfPot <= 0.85 && roll < prof.weakPairCall)
    ) {
      return { type: 'call' };
    }
  }

  // Draw chasing tendency (beginners chase flush draws, OESDs, and even gutshots aggressively!)
  if (board.length < 5 && drawInfo.totalOuts >= 4) {
    const drawProb = board.length === 3 ? drawInfo.byRiverProb * 0.82 : drawInfo.nextCardProb;
    const effectiveNeeded = potOdds.requiredEquity * (1.28 - prof.drawChase * 0.65);
    const strongDraw = drawInfo.hasFlushDraw || drawInfo.hasOESD || drawInfo.hasDoubleGutshot;
    const gutshotChase =
      drawInfo.hasGutshot &&
      betFractionOfPot <= (view.street === 'flop' ? 0.9 : 0.65) &&
      roll < prof.drawChase * (view.street === 'flop' ? 0.78 : 0.48);

    if (drawProb >= effectiveNeeded || (strongDraw && roll < Math.min(0.96, prof.drawChase + 0.18)) || gutshotChase) {
      return { type: 'call' };
    }
  }

  // Calling stations sometimes float overcards or board pairs on flop against small bets
  if (
    view.street === 'flop' &&
    betFractionOfPot <= 0.55 &&
    (drawInfo.overcardCount >= 2 || drawInfo.backdoorFlush) &&
    roll < prof.weakPairCall * 0.5
  ) {
    return { type: 'call' };
  }

  // Combined strength vs bet pressure fallback
  if (combined - betPressure >= 50) {
    return { type: 'call' };
  }

  return { type: 'fold' };
}

function clampRaise(target, legal, step = 1) {
  const minR = legal.minRaiseTo;
  const maxR = legal.maxRaiseTo;
  const unit = Math.max(1, Math.round(step || 1));
  const snapped = Math.round(target / unit) * unit;
  if (snapped <= minR) return minR;
  if (snapped >= maxR) return maxR;
  return snapped;
}
