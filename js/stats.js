/**
 * Session and lifetime statistics tracking, contextual benchmarking (never using
 * a universal fixed fold target), mistake bank, trend tracking, and practice guidance.
 */

import { formatCards } from './deck.js';
import { evaluateBestHand } from './evaluator.js';

export function createEmptyBucket() {
  return {
    handsPlayed: 0,
    handsWon: 0,
    netChips: 0,
    totalDecisions: 0,
    accurateDecisions: 0,
    weightedScoreSum: 0,
    weightedTotalSum: 0,
    bigPotDecisions: 0,
    bigPotAccurate: 0,
    preflopHands: 0,
    preflopFolds: 0,
    preflopRecommendedFolds: 0,
    preflopRaises: 0,
    preflopLimps: 0,
    strategicOverlimps: 0,
    missedSpeculativeOverlimps: 0,
    missedValueRaises: 0,
    vpipHands: 0,
    pfrHands: 0,
    flopsSeen: 0,
    showdownsReached: 0,
    showdownsWon: 0,
    currentWinStreak: 0,
    longestWinStreak: 0,
    peakStack: null,
    biggestPotWon: null,
    biggestPotLost: null,
    bestHandMade: null,
    largestMistake: null,
    streetOpportunities: { preflop: 0, flop: 0, turn: 0, river: 0 },
    streetFolds: { preflop: 0, flop: 0, turn: 0, river: 0 },
    mistakes: {
      incorrect_call: 0,
      incorrect_fold: 0,
      missed_value: 0,
      unnecessary_bluff: 0,
      draw_mistake: 0,
      open_limp: 0,
      overlimp_mistake: 0,
      loose_preflop: 0,
      overvalued_pair: 0
    },
    byPosition: {},
    byHandCategory: {},
    byStreet: {
      preflop: { total: 0, accurate: 0 },
      flop: { total: 0, accurate: 0 },
      turn: { total: 0, accurate: 0 },
      river: { total: 0, accurate: 0 }
    },
    // Recent hand snapshots for improvement-over-time trend chart (last 80 hands)
    history: [],
    // Full chronological hand-by-hand logs with decisions & coach advice (session scope only)
    handLogs: []
  };
}

export function createInitialStatsState() {
  return {
    session: createEmptyBucket(),
    lifetime: createEmptyBucket(),
    mistakeBank: [] // Stored decision snapshots where Hero made a mistake (for Mistake Review mode)
  };
}

/**
 * Records a completed full-game hand + its coaching reviews into both session & lifetime stats.
 */
export function recordCompletedHand(statsState, {
  handState,
  reviews = [],
  snapshots = [],
  actionLog = [],
  equityMap = {}
}) {
  const heroSeat = handState.players.find((p) => p.isHuman)?.seat ?? 0;
  const hero = handState.players[heroSeat];
  const payout = handState.showdown?.payouts?.[heroSeat] || 0;
  const netChips = payout - hero.totalBet;
  const wonHand = payout > 0 && netChips >= 0;

  // Determine hero's preflop VPIP, PFR, showdown, and hand highlights
  const heroPreflopActions = handState.actions.filter(
    (a) => a.street === 'preflop' && a.seat === heroSeat && !['sb', 'bb', 'rebuy'].includes(a.type)
  );
  const vpip = heroPreflopActions.some((a) => ['limp', 'call', 'raise', 'reraise', 'allin_raise'].includes(a.type));
  const pfr = heroPreflopActions.some((a) => ['raise', 'reraise', 'allin_raise'].includes(a.type));
  const foldedPreflop = heroPreflopActions.some((a) => a.type === 'fold');
  const sawFlop =
    handState.board.length >= 3 &&
    (!foldedPreflop && (!hero.folded || handState.actions.some((a) => a.seat === heroSeat && ['flop', 'turn', 'river'].includes(a.street))));
  const reachedShowdown = Boolean(!hero.folded && handState.showdown && !handState.showdown.uncontested);

  let heroHandEval = handState.showdown?.evaluations?.[heroSeat] || null;
  if (!heroHandEval && !hero.folded && hero.holeCards?.length === 2 && handState.board?.length >= 3) {
    heroHandEval = evaluateBestHand([...hero.holeCards, ...handState.board]);
  }
  const holeLabel = hero.holeCards?.length === 2 ? formatCards(hero.holeCards) : '';
  const handMeta = {
    payout,
    netChips,
    wonHand,
    vpip,
    pfr,
    sawFlop,
    reachedShowdown,
    heroStackAfter: hero.stack,
    holeLabel,
    handLabel: heroHandEval?.label || (handState.showdown?.uncontested && wonHand ? 'Won uncontested' : ''),
    handScore: heroHandEval?.score || 0,
    handNumber: handState.handNumber
  };

  const handLog = buildSessionHandLog({
    handState,
    hero,
    payout,
    netChips,
    wonHand,
    holeLabel,
    reviews,
    actionLog,
    equityMap
  });

  const next = {
    session: updateBucket(statsState.session, { reviews, snapshots, handLog, ...handMeta }),
    lifetime: updateBucket(statsState.lifetime, { reviews, snapshots, ...handMeta }),
    mistakeBank: updateMistakeBank(statsState.mistakeBank || [], snapshots, reviews)
  };
  return next;
}

function buildSessionHandLog({ handState, hero, payout, netChips, wonHand, holeLabel, reviews, actionLog, equityMap }) {
  const boardStr = handState.board?.length ? formatCards(handState.board) : '';
  const potResults = (handState.showdown?.potResults || []).map((r) => ({
    name: r.name,
    amount: r.amount,
    winners: (r.winnerSeats || []).map((s) => handState.players[s]?.name || `Seat ${s}`),
    winningLabel: r.winningLabel || ''
  }));
  const uncalledReturns = (handState.actions || [])
    .filter((a) => a.type === 'uncalled_return' && a.returnedAmount > 0)
    .map((u) => ({ name: u.name, amount: u.returnedAmount }));
  const revealedHands = (handState.players || [])
    .filter((p) => p.holeCards?.length === 2 && (p.isHuman || (!p.folded && handState.showdown && !handState.showdown.uncontested)))
    .map((p) => ({ name: p.name, position: p.position || '', cards: formatCards(p.holeCards) }));

  return {
    handNumber: handState.handNumber,
    heroPosition: hero.position || '',
    heroCards: holeLabel,
    heroStackBefore: Math.max(0, (hero.stack ?? 0) + (hero.totalBet ?? 0) - payout),
    heroStackAfter: hero.stack ?? 0,
    board: boardStr,
    boardCards: {
      flop: handState.board?.length >= 3 ? formatCards(handState.board.slice(0, 3)) : '',
      turn: handState.board?.length >= 4 ? formatCards(handState.board.slice(0, 4)) : '',
      river: handState.board?.length >= 5 ? formatCards(handState.board.slice(0, 5)) : ''
    },
    pot: handState.pot || 0,
    netChips,
    wonHand,
    heroFolded: Boolean(hero.folded),
    potResults,
    uncalledReturns,
    revealedHands,
    actionLog: (actionLog || []).map((e) => ({ street: e.street, text: e.text })),
    decisions: (reviews || []).map((rev) => {
      const eq = equityMap?.[rev.decisionIndex] || rev.stats?.rangeEquity || null;
      return {
        decisionIndex: rev.decisionIndex,
        street: rev.street,
        situationLabel: rev.situationLabel || '',
        heroPosition: rev.heroPosition || hero.position || '',
        board: rev.board?.length ? formatCards(rev.board) : 'Preflop',
        pot: rev.pot,
        toCall: rev.stats?.potOdds?.toCall ?? rev.toCall ?? 0,
        chosenLabel: rev.chosenLabel || '',
        assessmentLabel: rev.assessmentMeta?.label || rev.assessment || '',
        recommendedLabel: rev.recommendedLabel || '',
        acceptableLabels: rev.acceptableLabels || [],
        marginalLabels: rev.marginalLabels || [],
        madeHand: rev.madeHand || '',
        draws: rev.draws || [],
        sizingFeedback: rev.sizingFeedback
          ? {
              label: rev.sizingFeedback.label,
              effectiveAmount: rev.sizingFeedback.effectiveAmount,
              nominalAmount: rev.sizingFeedback.nominalAmount,
              effectivePctOfPot: rev.sizingFeedback.effectivePctOfPot
            }
          : null,
        originalBetPct: rev.stats?.originalBetPct || 0,
        potBeforeOriginalBet: rev.stats?.potBeforeOriginalBet || 0,
        potOddsRatio: rev.stats?.potOdds?.ratioLabel || null,
        requiredEquityPct: rev.stats?.potOdds?.requiredEquityPct ?? null,
        outs: rev.stats?.outs || 0,
        cleanOuts: rev.stats?.cleanOuts || 0,
        nextCardProbPct: rev.stats?.nextCardProbPct || 0,
        rangeEquityPct: eq?.equityPct ?? null,
        rangeEquityIters: eq?.iterations ?? null,
        principle: rev.principle || '',
        explanation: rev.explanation || ''
      };
    })
  };
}

/**
 * Backfills async Web Worker Monte Carlo range equities onto the matching
 * session handLog entry so full-session AI exports include exact equity numbers.
 */
export function attachHandLogEquities(statsState, handNumber, equityMap = {}) {
  const logs = statsState?.session?.handLogs;
  if (!Array.isArray(logs) || !logs.length) return statsState;
  const target = [...logs].reverse().find((h) => h.handNumber === handNumber);
  if (!target || !Array.isArray(target.decisions)) return statsState;
  for (const dec of target.decisions) {
    const eq = equityMap[dec.decisionIndex];
    if (eq && typeof eq.equityPct === 'number') {
      dec.rangeEquityPct = eq.equityPct;
      dec.rangeEquityIters = eq.iterations ?? dec.rangeEquityIters;
    }
  }
  return statsState;
}

/**
 * Records a single trainer/drill decision (doesn't inflate full-game hand netChips,
 * but tracks decision accuracy and saves mistakes to the mistake bank).
 */
export function recordDrillDecision(statsState, snapshot, review) {
  const mistakeBank = updateMistakeBank(statsState.mistakeBank || [], [snapshot], [review]);
  return {
    ...statsState,
    mistakeBank
  };
}

function updateBucket(bucket, {
  reviews,
  snapshots,
  handLog = null,
  payout = 0,
  netChips,
  wonHand,
  vpip,
  pfr,
  sawFlop,
  reachedShowdown = false,
  heroStackAfter = null,
  holeLabel = '',
  handLabel = '',
  handScore = 0,
  handNumber
}) {
  const b = structuredClone(bucket);
  b.handsPlayed += 1;
  if (wonHand) {
    b.handsWon += 1;
    b.currentWinStreak = (b.currentWinStreak || 0) + 1;
    if (b.currentWinStreak > (b.longestWinStreak || 0)) {
      b.longestWinStreak = b.currentWinStreak;
    }
  } else {
    b.currentWinStreak = 0;
  }
  b.netChips += netChips;
  if (vpip) b.vpipHands += 1;
  if (pfr) b.pfrHands += 1;
  if (sawFlop) b.flopsSeen += 1;
  if (reachedShowdown) {
    b.showdownsReached = (b.showdownsReached || 0) + 1;
    if (wonHand) b.showdownsWon = (b.showdownsWon || 0) + 1;
  }
  if (typeof heroStackAfter === 'number') {
    if (b.peakStack === null || b.peakStack === undefined || heroStackAfter > b.peakStack) {
      b.peakStack = heroStackAfter;
    }
  }
  if (wonHand && payout > 0 && (!b.biggestPotWon || payout > b.biggestPotWon.amount)) {
    b.biggestPotWon = {
      amount: payout,
      net: netChips,
      handNumber,
      holeCards: holeLabel,
      handLabel: handLabel || 'Won pot'
    };
  }
  if (netChips < 0 && (!b.biggestPotLost || Math.abs(netChips) > b.biggestPotLost.loss)) {
    b.biggestPotLost = {
      loss: Math.abs(netChips),
      handNumber,
      holeCards: holeLabel,
      handLabel: handLabel || 'Folded / lost'
    };
  }
  if (handScore > 0 && (!b.bestHandMade || handScore > b.bestHandMade.score)) {
    b.bestHandMade = {
      score: handScore,
      label: handLabel,
      handNumber,
      holeCards: holeLabel
    };
  }

  // Track first preflop decision for contextual fold-rate comparison & strategic overlimp / value-raise feedback
  const firstPreflop = reviews.find((r) => r.street === 'preflop');
  if (firstPreflop) {
    b.preflopHands += 1;
    const preChosen = firstPreflop.chosenAction?.type;
    const preRec = firstPreflop.recommendedAction;
    if (preChosen === 'fold') b.preflopFolds += 1;
    if (preRec === 'fold') b.preflopRecommendedFolds += 1;
    if (['raise', 'reraise', 'allin_raise'].includes(preChosen)) b.preflopRaises += 1;
    if (preChosen === 'limp') b.preflopLimps += 1;

    // Distinguish strategic overlimps from missed speculative overlimps & missed preflop value raises
    const isLimpSit = /limper|unopened|small blind/i.test(firstPreflop.situationLabel || '');
    if ((preChosen === 'limp' || preChosen === 'call') && isLimpSit && firstPreflop.assessmentMeta?.isAccurate) {
      b.strategicOverlimps = (b.strategicOverlimps || 0) + 1;
    }
    if (preChosen === 'fold' && preRec === 'call' && /limper|small blind/i.test(firstPreflop.situationLabel || '')) {
      b.missedSpeculativeOverlimps = (b.missedSpeculativeOverlimps || 0) + 1;
    }
    if (preRec === 'raise' && !['raise', 'reraise', 'allin_raise'].includes(preChosen) && !firstPreflop.assessmentMeta?.isAccurate) {
      b.missedValueRaises = (b.missedValueRaises || 0) + 1;
    }
  }

  let handAccurate = 0;
  let handDecisions = 0;
  let preflopAccurate = 0;
  let preflopTotal = 0;
  let postflopBadCalls = 0;

  const seenStreetForOpp = new Set();
  const seenStreetFolded = new Set();

  for (let i = 0; i < reviews.length; i++) {
    const rev = reviews[i];
    const snap = snapshots[i];
    if (!rev) continue;

    handDecisions += 1;
    b.totalDecisions += 1;
    const isAcc = Boolean(rev.assessmentMeta?.isAccurate);
    if (isAcc) {
      b.accurateDecisions += 1;
      handAccurate += 1;
    }

    // Impact-weighted scoring: weights big-pot / high-risk decisions more heavily than tiny spots
    const bbUnit = snap?.bigBlind || 10;
    const riskCents = Math.max(
      snap?.effectiveToCall || rev.toCall || 0,
      snap?.effectiveWagerAmount || 0,
      Math.round((rev.pot || 0) * 0.25)
    );
    const riskBB = riskCents / Math.max(1, bbUnit);
    const impactWeight = 1 + Math.min(8, Math.sqrt(Math.max(0, riskBB)));
    const qualityMap = {
      good: 1.0,
      reasonable: rev.sizingFeedback && rev.sizingFeedback.verdict !== 'good' && rev.sizingFeedback.verdict !== 'info' ? 0.85 : 0.95,
      uncertain: 0.92,
      marginal: 0.60,
      likely_mistake: 0.15,
      significant_mistake: 0.0
    };
    const quality = qualityMap[rev.assessment] ?? (isAcc ? 1.0 : 0.15);
    b.weightedScoreSum = (b.weightedScoreSum || 0) + impactWeight * quality;
    b.weightedTotalSum = (b.weightedTotalSum || 0) + impactWeight;

    const isBigPot = (rev.pot || 0) >= 20 * bbUnit || riskCents >= 10 * bbUnit;
    if (isBigPot) {
      b.bigPotDecisions = (b.bigPotDecisions || 0) + 1;
      if (isAcc) b.bigPotAccurate = (b.bigPotAccurate || 0) + 1;
    }

    // Track the single largest strategic mistake by financial exposure & severity so one costly error isn't hidden by routine folds
    if (rev.assessment === 'likely_mistake' || rev.assessment === 'significant_mistake') {
      const sevMult = rev.assessment === 'significant_mistake' ? 1.5 : 1.0;
      const impactScore = riskCents * sevMult;
      if (!b.largestMistake || impactScore > (b.largestMistake.impactScore || 0)) {
        b.largestMistake = {
          handNumber,
          street: rev.street,
          pot: rev.pot || 0,
          riskCents,
          riskBB: Number(riskBB.toFixed(1)),
          holeCards: holeLabel,
          chosenLabel: rev.chosenLabel || '',
          recommendedLabel: rev.recommendedLabel || '',
          assessment: rev.assessment,
          assessmentLabel: rev.assessmentMeta?.label || rev.assessment,
          principle: rev.principle || '',
          impactScore
        };
      }
    }

    const st = rev.street;
    if (b.byStreet[st]) {
      b.byStreet[st].total += 1;
      if (isAcc) b.byStreet[st].accurate += 1;
    }

    if (b.streetOpportunities[st] !== undefined) {
      if (!seenStreetForOpp.has(st)) {
        seenStreetForOpp.add(st);
        b.streetOpportunities[st] += 1;
      }
      if (rev.chosenAction?.type === 'fold' && !seenStreetFolded.has(st)) {
        seenStreetFolded.add(st);
        b.streetFolds[st] += 1;
      }
    }

    // By position
    const pos = rev.heroPosition || snap?.heroPosition || 'Unknown';
    if (!b.byPosition[pos]) b.byPosition[pos] = { total: 0, accurate: 0, hands: 0 };
    b.byPosition[pos].total += 1;
    if (isAcc) b.byPosition[pos].accurate += 1;
    if (st === 'preflop' && i === 0) b.byPosition[pos].hands += 1;

    // By starting-hand category
    const cat = rev.handCategory || (firstPreflop?.handCategory) || 'Other';
    if (!b.byHandCategory[cat]) b.byHandCategory[cat] = { total: 0, accurate: 0 };
    b.byHandCategory[cat].total += 1;
    if (isAcc) b.byHandCategory[cat].accurate += 1;

    // Mistake tags
    for (const tag of rev.mistakeTags || []) {
      if (b.mistakes[tag] !== undefined) {
        b.mistakes[tag] += 1;
      }
    }

    if (st === 'preflop') {
      preflopTotal += 1;
      if (isAcc) preflopAccurate += 1;
    } else if ((rev.mistakeTags || []).includes('incorrect_call')) {
      postflopBadCalls += 1;
    }
  }

  b.history.push({
    handNumber,
    accuracy: handDecisions ? Math.round((handAccurate / handDecisions) * 100) : 100,
    preflopOk: preflopTotal ? preflopAccurate === preflopTotal : true,
    postflopBadCalls,
    netChips
  });
  if (b.history.length > 80) {
    b.history = b.history.slice(-80);
  }

  if (handLog) {
    if (!Array.isArray(b.handLogs)) b.handLogs = [];
    b.handLogs.push(handLog);
    if (b.handLogs.length > 100) {
      b.handLogs = b.handLogs.slice(-100);
    }
  }

  return b;
}

function updateMistakeBank(existing, snapshots, reviews) {
  const bank = existing.slice();
  for (let i = 0; i < reviews.length; i++) {
    const rev = reviews[i];
    const snap = snapshots[i];
    if (!rev || !snap) continue;
    if (rev.assessment === 'likely_mistake' || rev.assessment === 'significant_mistake') {
      const id = `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${i}`;
      bank.unshift({
        id,
        createdAt: new Date().toISOString(),
        street: snap.street,
        handNotation: rev.handNotation || '',
        mistakeTags: rev.mistakeTags || [],
        originalChosen: rev.chosenLabel,
        originalAssessment: rev.assessment,
        snapshot: structuredClone(snap),
        mastered: false
      });
    }
  }
  return bank.slice(0, 100);
}

/**
 * Computes derived display metrics, contextual insights (comparing actual vs
 * situation-recommended fold frequency), top recurring leaks, and suggested drills.
 */
export function summarizeStats(bucket) {
  const pct = (num, den) => (den > 0 ? Number(((num / den) * 100).toFixed(1)) : 0);

  const accuracyPct = pct(bucket.accurateDecisions, bucket.totalDecisions);
  const vpipPct = pct(bucket.vpipHands, bucket.handsPlayed);
  const pfrPct = pct(bucket.pfrHands, bucket.handsPlayed);
  const flopsSeenPct = pct(bucket.flopsSeen, bucket.handsPlayed);
  const winPct = pct(bucket.handsWon, bucket.handsPlayed);

  const actualPreflopFoldPct = pct(bucket.preflopFolds, bucket.preflopHands);
  const recommendedPreflopFoldPct = pct(bucket.preflopRecommendedFolds, bucket.preflopHands);
  const foldDiff = Number((actualPreflopFoldPct - recommendedPreflopFoldPct).toFixed(1));

  const vpipPfrGap = Number((vpipPct - pfrPct).toFixed(1));
  const strategicOverlimps = bucket.strategicOverlimps || 0;
  const missedSpeculativeOverlimps = bucket.missedSpeculativeOverlimps || 0;
  const missedValueRaises = bucket.missedValueRaises || 0;

  let vpipBand = 'Not enough hands yet';
  if (bucket.handsPlayed >= 3) {
    if (vpipPct < 15) vpipBand = 'Potentially overly restrictive (<15%)';
    else if (vpipPct < 20) vpipBand = 'Conservative (15–20%)';
    else if (vpipPct <= 30) vpipBand = 'Recommended home-game range (20–30%, ~25% central benchmark)';
    else if (vpipPct <= 35) vpipBand = 'Looser approach (30–35%, requires stronger postflop discipline)';
    else vpipBand = 'Increasingly loose for a beginner (>35%)';
  }

  const smallSampleNote =
    bucket.handsPlayed > 0 && bucket.handsPlayed < 100
      ? ` (${bucket.handsPlayed} hands is a small sample—never enter extra hands just to hit a VPIP number; judge decisions by the exact cards and spots dealt.)`
      : '';

  let foldContextNote = 'Play a few hands to compare your preflop fold rate against the specific spots you faced.';
  if (bucket.preflopHands >= 3) {
    const looseLeakCount = bucket.mistakes.loose_preflop || 0;
    if (foldDiff <= -8 && looseLeakCount >= 3) {
      foldContextNote = `You folded ${actualPreflopFoldPct}% preflop vs ${recommendedPreflopFoldPct}% recommended for the exact hands and positions you were dealt (with ${looseLeakCount} loose preflop leaks) — trim weak offsuit entries while keeping profitable speculative overlimps.${smallSampleNote}`;
    } else if (foldDiff <= -8) {
      foldContextNote = `You folded ${actualPreflopFoldPct}% preflop vs ${recommendedPreflopFoldPct}% recommended for your exact spots, mostly via marginal/borderline calls rather than major preflop leaks — review those specific marginal entries rather than assuming high participation alone is wrong.${smallSampleNote}`;
    } else if (foldDiff >= 8) {
      foldContextNote = `You folded ${actualPreflopFoldPct}% preflop vs ${recommendedPreflopFoldPct}% recommended for your exact spots — you may be passing up profitable value raises or inexpensive speculative overlimps.${smallSampleNote}`;
    } else if (vpipPct <= 24 && pfrPct < 12 && vpipPfrGap >= 6 && strategicOverlimps < 3) {
      foldContextNote = `Your preflop fold rate (${actualPreflopFoldPct}%) tracks your exact spots (${recommendedPreflopFoldPct}% recommended), but your VPIP (${vpipPct}%) vs PFR (${pfrPct}%) shows passive entries — look for more value-raising opportunities with strong hands rather than folding more.${smallSampleNote}`;
    } else {
      foldContextNote = `Your preflop fold rate (${actualPreflopFoldPct}%) closely tracks the ${recommendedPreflopFoldPct}% recommended for the exact situations you encountered (remember: VPIP ${vpipPct}% measures voluntary preflop entries, not 100% minus your fold rate, because free Big Blind checks count toward Flops Seen ${flopsSeenPct}% rather than VPIP).${smallSampleNote}`;
    }
  }

  // Session-level diagnostic tags (distinguishes discipline vs tightness, strategic overlimping vs passivity, missed raises/overlimps, and largest costly error)
  const sessionInsights = [];
  const largestMistake = bucket.largestMistake || null;
  if (largestMistake && largestMistake.riskBB >= 20) {
    sessionInsights.push({
      key: 'largest_costly_mistake',
      label: `Largest strategic mistake: Hand #${largestMistake.handNumber} (${largestMistake.street}, ~${largestMistake.riskBB} BB at risk)`,
      detail: `Chose ${largestMistake.chosenLabel} instead of ${largestMistake.recommendedLabel}${largestMistake.holeCards ? ` with ${largestMistake.holeCards}` : ''}. Even with high overall accuracy, one large postflop error can outweigh dozens of routine correct folds.`
    });
  }
  if (bucket.handsPlayed >= 5) {
    const isPassiveLowPfr = vpipPct <= 26 && pfrPct < 10 && vpipPfrGap >= 6 && foldDiff > -8;
    if ((bucket.mistakes.loose_preflop || 0) >= 3 && foldDiff <= -8) {
      sessionInsights.push({
        key: 'too_loose_preflop',
        label: 'Playing too many weak hands',
        detail: `Preflop fold rate (${actualPreflopFoldPct}%) is well below the ${recommendedPreflopFoldPct}% recommended for your exact spots with ${bucket.mistakes.loose_preflop} loose preflop errors—trim disconnected offsuit junk while keeping speculative suited/pair overlimps.`
      });
    } else if (foldDiff <= -8) {
      sessionInsights.push({
        key: 'marginal_preflop_entries',
        label: 'Slightly wider participation via marginal calls',
        detail: `Preflop fold rate (${actualPreflopFoldPct}%) ran below the ${recommendedPreflopFoldPct}% baseline without frequent trash-hand leaks—review the specific marginal spots individually rather than treating higher participation as automatically wrong.`
      });
    } else if (foldDiff >= 8 || (bucket.mistakes.incorrect_fold || 0) >= 3) {
      sessionInsights.push({
        key: 'too_tight_preflop',
        label: 'Folding playable hands',
        detail: `You folded ${actualPreflopFoldPct}% vs ${recommendedPreflopFoldPct}% recommended for your exact spots—look for strong value opens, late-position speculative overlimps, and discounted Small Blind completions.`
      });
    } else if (vpipPct < 20 && Math.abs(foldDiff) < 8) {
      sessionInsights.push({
        key: 'appropriate_discipline_low_vpip',
        label: 'Appropriate discipline on a tight card run',
        detail: `Your VPIP (${vpipPct}%) sits below the ~25–30% long-term Casual Home Game benchmark, but your folds closely matched the ${recommendedPreflopFoldPct}% recommended for the exact hands dealt—stay patient rather than forcing weak hands.`
      });
    }
    if (missedSpeculativeOverlimps >= 2) {
      sessionInsights.push({
        key: 'missed_speculative_overlimps',
        label: 'Missed speculative overlimping opportunities',
        detail: `You folded ${missedSpeculativeOverlimps} inexpensive multiway spots where limping behind with a small pair, suited connector, suited Ace, or discounted Small Blind hand was favorable.`
      });
    }
    if (missedValueRaises >= 2) {
      sessionInsights.push({
        key: 'missed_value_raises',
        label: 'Missed preflop value-raising opportunities',
        detail: `You missed ${missedValueRaises} preflop raises with strong hands—raise strong pairs and broadways for value against wide home-game callers.`
      });
    }
    if (isPassiveLowPfr || (vpipPct <= 24 && pfrPct < 12 && vpipPfrGap >= 6 && (strategicOverlimps < 3 || missedValueRaises >= 1))) {
      sessionInsights.push({
        key: 'insufficient_aggression',
        label: 'Raise more of your strong hands (low PFR, not over-playing)',
        detail: `VPIP ${vpipPct}% / PFR ${pfrPct}% (flexible Casual Home Game benchmarks: ~25–30% VPIP and ~10–15% PFR, not mandatory targets). Your overall fold rate (${actualPreflopFoldPct}% vs ${recommendedPreflopFoldPct}%) is reasonable—the main adjustment is raising more of your stronger hands for value rather than limping passively.`
      });
    } else if ((bucket.mistakes.open_limp || 0) + (bucket.mistakes.overlimp_mistake || 0) >= 2) {
      sessionInsights.push({
        key: 'passive_entries',
        label: 'Unnecessary preflop passivity',
        detail: `Logged ${bucket.mistakes.open_limp || 0} open-limp and ${bucket.mistakes.overlimp_mistake || 0} overlimp mistakes. Distinguish strategic overlimping (small pairs, suited connectors, suited Aces) from limping strong value hands or weak offsuit junk.`
      });
    } else if (strategicOverlimps >= 2 && (bucket.mistakes.overlimp_mistake || 0) === 0) {
      sessionInsights.push({
        key: 'strategic_overlimping',
        label: 'Smart selective overlimping',
        detail: `You made ${strategicOverlimps} disciplined speculative overlimp/completion plays without leaking chips on weak offsuit traps.`
      });
    }
    if ((bucket.mistakes.missed_value || 0) >= 2) {
      sessionInsights.push({
        key: 'missed_value',
        label: 'Missing value bets or preflop raises',
        detail: `Logged ${bucket.mistakes.missed_value} missed value spots—initiate value bets confidently against loose-passive callers when nobody has shown aggression.`
      });
    }
    if ((bucket.mistakes.draw_mistake || 0) >= 2) {
      sessionInsights.push({
        key: 'vulnerable_draws',
        label: 'Chasing vulnerable draws',
        detail: `Logged ${bucket.mistakes.draw_mistake} draw/pot-odds errors—discount non-nut one-card flush draws and dirty outs in multiway pots.`
      });
    }
    if ((bucket.mistakes.incorrect_call || 0) >= 2) {
      sessionInsights.push({
        key: 'calling_aggression',
        label: 'Calling excessive opponent aggression',
        detail: `Logged ${bucket.mistakes.incorrect_call} incorrect calls—tighten up quickly when passive opponents bet heavily across streets or multiple opponents call ahead of you.`
      });
    }
    if (sessionInsights.length === 0) {
      sessionInsights.push({
        key: 'tag_on_track',
        label: 'Solid home-game strategy foundation',
        detail: `VPIP ${vpipPct}% / PFR ${pfrPct}% tracks well for the spots dealt (Casual Home Game long-term benchmark: ~20–30% VPIP with ~25% center, combining value raises with selective speculative overlimps).`
      });
    }
  }

  const streetFoldPct = {
    preflop: pct(bucket.streetFolds.preflop, bucket.streetOpportunities.preflop),
    flop: pct(bucket.streetFolds.flop, bucket.streetOpportunities.flop),
    turn: pct(bucket.streetFolds.turn, bucket.streetOpportunities.turn),
    river: pct(bucket.streetFolds.river, bucket.streetOpportunities.river)
  };

  // Rank recurring mistakes and map to focused drills
  const mistakeCatalog = [
    {
      key: 'incorrect_call',
      label: 'Calling when you should fold',
      drillId: 'give_up',
      advice: 'Practice letting go of weak pairs and missed hands when passive opponents bet.'
    },
    {
      key: 'loose_preflop',
      label: 'Playing too many weak starting hands',
      drillId: 'multi_limpers',
      advice: 'Tighten up from early position and stop calling with dominated offsuit hands.'
    },
    {
      key: 'open_limp',
      label: 'Open-limping first-in',
      drillId: 'multi_limpers',
      advice: 'Raise or fold when first to enter an unopened pot instead of open-limping.'
    },
    {
      key: 'overlimp_mistake',
      label: 'Overlimping strong or trap hands behind limpers',
      drillId: 'multi_limpers',
      advice: 'Raise strong hands like AQo for value over limpers and fold dominated offsuit hands; save overlimping for speculative hands in position.'
    },
    {
      key: 'draw_mistake',
      label: 'Draw & pot-odds errors',
      drillId: 'draws',
      advice: 'Compare clean outs against pot odds and discount dirty outs before calling.'
    },
    {
      key: 'overvalued_pair',
      label: 'Overvaluing one-pair hands',
      drillId: 'top_pair_weak',
      advice: 'Be cautious with weak top pair or middle pair in multiway pots and against raises.'
    },
    {
      key: 'missed_value',
      label: 'Missed value bets / raises',
      drillId: 'river_value',
      advice: 'Bet strong hands for value against calling stations instead of checking back.'
    },
    {
      key: 'unnecessary_bluff',
      label: 'Unnecessary bluffs into passive players',
      drillId: 'multiway_pots',
      advice: 'Cut back bluffs against players who refuse to fold; save bets for value.'
    },
    {
      key: 'incorrect_fold',
      label: 'Folding profitable hands',
      drillId: 'small_pairs',
      advice: 'Continue with strong made hands, profitable draws, and well-priced set-mining spots.'
    }
  ];

  const topMistakes = mistakeCatalog
    .map((m) => ({ ...m, count: bucket.mistakes[m.key] || 0 }))
    .filter((m) => m.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 4);

  // Improvement trend: compare first half vs second half of recorded history
  let trend = null;
  if (bucket.history.length >= 8) {
    const mid = Math.floor(bucket.history.length / 2);
    const early = bucket.history.slice(0, mid);
    const recent = bucket.history.slice(mid);
    const avgAcc = (arr) => Number((arr.reduce((s, x) => s + x.accuracy, 0) / arr.length).toFixed(1));
    const earlyAcc = avgAcc(early);
    const recentAcc = avgAcc(recent);
    trend = {
      earlyAccuracy: earlyAcc,
      recentAccuracy: recentAcc,
      delta: Number((recentAcc - earlyAcc).toFixed(1)),
      earlyHands: early.length,
      recentHands: recent.length
    };
  }

  const showdownWinPct = pct(bucket.showdownsWon || 0, bucket.showdownsReached || 0);
  const impactWeightedPct =
    (bucket.weightedTotalSum || 0) > 0
      ? Number(((bucket.weightedScoreSum / bucket.weightedTotalSum) * 100).toFixed(1))
      : accuracyPct;
  const bigPotDecisions = bucket.bigPotDecisions || 0;
  const bigPotAccurate = bucket.bigPotAccurate || 0;
  const bigPotAccuracyPct = pct(bigPotAccurate, bigPotDecisions);

  // Process-based session grade factoring in impact-weighted score AND capping the grade when one massive blunder occurred
  const gradeBasis = (bucket.weightedTotalSum || 0) > 0 ? Math.min(accuracyPct, impactWeightedPct) : accuracyPct;
  const hasMassiveBlunder = Boolean(largestMistake && largestMistake.assessment === 'significant_mistake' && largestMistake.riskBB >= 40);
  let decisionGrade = '—';
  if (bucket.totalDecisions >= 3) {
    if (gradeBasis >= 90 && !hasMassiveBlunder) decisionGrade = 'A+';
    else if (gradeBasis >= 84 && !hasMassiveBlunder) decisionGrade = 'A';
    else if (gradeBasis >= 78) decisionGrade = 'B+';
    else if (gradeBasis >= 70) decisionGrade = 'B';
    else if (gradeBasis >= 62) decisionGrade = 'C+';
    else if (gradeBasis >= 52) decisionGrade = 'C';
    else decisionGrade = 'Needs Work';
  }

  // Playstyle label from realized session tendencies (Casual Home Game 20–30% VPIP benchmark + selective overlimping)
  let playstyleLabel = 'Not enough hands yet';
  if (bucket.handsPlayed >= 3) {
    if (vpipPct >= 20 && vpipPct <= 30 && pfrPct >= 11) {
      playstyleLabel = 'Exploitative Home-Game TAG (Recommended Range)';
    } else if (vpipPct >= 15 && vpipPct < 20 && pfrPct >= 11) {
      playstyleLabel = 'Conservative TAG (15–20% VPIP)';
    } else if (vpipPct < 15) {
      playstyleLabel = 'Very Tight (<15% VPIP)';
    } else if (vpipPct <= 30 && pfrPct < 11) {
      playstyleLabel = strategicOverlimps >= 3 && (bucket.mistakes.overlimp_mistake || 0) === 0
        ? 'Selective Limp/Value Home-Game Style'
        : 'Tight-Passive (Needs More Value Raises)';
    } else if (vpipPct <= 35) {
      playstyleLabel = 'Looser Home-Game Style (30–35% VPIP)';
    } else if (pfrPct <= 10) {
      playstyleLabel = 'Loose-Passive (Limping Too Wide)';
    } else {
      playstyleLabel = 'Loose-Aggressive (35%+ VPIP)';
    }
  }

  return {
    handsPlayed: bucket.handsPlayed,
    handsWon: bucket.handsWon,
    winPct,
    netChips: bucket.netChips,
    totalDecisions: bucket.totalDecisions,
    accurateDecisions: bucket.accurateDecisions,
    accuracyPct,
    impactWeightedPct,
    bigPotDecisions,
    bigPotAccurate,
    bigPotAccuracyPct,
    decisionGrade,
    playstyleLabel,
    vpipPct,
    pfrPct,
    vpipPfrGap,
    vpipBand,
    strategicOverlimps,
    missedSpeculativeOverlimps,
    missedValueRaises,
    tagBenchmarks: {
      vpipRange: '25–30%',
      vpipCenter: '25%',
      pfrRange: '10–15%',
      vpipDefinition: 'VPIP measures voluntary preflop entries (calls, limps, SB completions, raises)—not 100% minus preflop fold rate (free BB checks count toward Flops Seen, not VPIP).',
      note: 'Approximate flexible Casual Home Game educational benchmarks (~25–30% VPIP, ~10–15% PFR, within the broader 20–30% recommended training band). Never play extra hands just to hit a number.'
    },
    sessionInsights,
    flopsSeenPct,
    showdownsReached: bucket.showdownsReached || 0,
    showdownsWon: bucket.showdownsWon || 0,
    showdownWinPct,
    longestWinStreak: bucket.longestWinStreak || 0,
    peakStack: bucket.peakStack ?? null,
    biggestPotWon: bucket.biggestPotWon || null,
    biggestPotLost: bucket.biggestPotLost || null,
    bestHandMade: bucket.bestHandMade || null,
    largestMistake,
    preflopFolds: bucket.preflopFolds,
    preflopRaises: bucket.preflopRaises,
    preflopLimps: bucket.preflopLimps,
    actualPreflopFoldPct,
    recommendedPreflopFoldPct,
    foldContextNote,
    streetFoldPct,
    mistakes: { ...bucket.mistakes },
    byPosition: bucket.byPosition,
    byHandCategory: bucket.byHandCategory,
    byStreet: bucket.byStreet,
    topMistakes,
    trend
  };
}
