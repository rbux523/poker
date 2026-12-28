/**
 * Session and lifetime statistics tracking, contextual benchmarking (never using
 * a universal fixed fold target), mistake bank, trend tracking, and practice guidance.
 */

export function createEmptyBucket() {
  return {
    handsPlayed: 0,
    handsWon: 0,
    netChips: 0,
    totalDecisions: 0,
    accurateDecisions: 0,
    preflopHands: 0,
    preflopFolds: 0,
    preflopRecommendedFolds: 0,
    preflopRaises: 0,
    preflopLimps: 0,
    vpipHands: 0,
    pfrHands: 0,
    flopsSeen: 0,
    streetOpportunities: { preflop: 0, flop: 0, turn: 0, river: 0 },
    streetFolds: { preflop: 0, flop: 0, turn: 0, river: 0 },
    mistakes: {
      incorrect_call: 0,
      incorrect_fold: 0,
      missed_value: 0,
      unnecessary_bluff: 0,
      draw_mistake: 0,
      open_limp: 0,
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
    // Recent hand snapshots for improvement-over-time trend chart (last 60 hands)
    history: []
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
  snapshots = []
}) {
  const heroSeat = handState.players.find((p) => p.isHuman)?.seat ?? 0;
  const hero = handState.players[heroSeat];
  const payout = handState.showdown?.payouts?.[heroSeat] || 0;
  const netChips = payout - hero.totalBet;
  const wonHand = payout > 0 && netChips >= 0;

  // Determine hero's preflop VPIP, PFR, and whether Hero saw the flop
  const heroPreflopActions = handState.actions.filter(
    (a) => a.street === 'preflop' && a.seat === heroSeat && !['sb', 'bb'].includes(a.type)
  );
  const vpip = heroPreflopActions.some((a) => ['limp', 'call', 'raise', 'reraise', 'allin_raise'].includes(a.type));
  const pfr = heroPreflopActions.some((a) => ['raise', 'reraise', 'allin_raise'].includes(a.type));
  const sawFlop = handState.board.length >= 3 && (!hero.folded || handState.actions.some((a) => a.street === 'flop' && a.seat === heroSeat));

  const next = {
    session: updateBucket(statsState.session, { reviews, snapshots, netChips, wonHand, vpip, pfr, sawFlop, handNumber: handState.handNumber }),
    lifetime: updateBucket(statsState.lifetime, { reviews, snapshots, netChips, wonHand, vpip, pfr, sawFlop, handNumber: handState.handNumber }),
    mistakeBank: updateMistakeBank(statsState.mistakeBank || [], snapshots, reviews)
  };
  return next;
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

function updateBucket(bucket, { reviews, snapshots, netChips, wonHand, vpip, pfr, sawFlop, handNumber }) {
  const b = structuredClone(bucket);
  b.handsPlayed += 1;
  if (wonHand) b.handsWon += 1;
  b.netChips += netChips;
  if (vpip) b.vpipHands += 1;
  if (pfr) b.pfrHands += 1;
  if (sawFlop) b.flopsSeen += 1;

  // Track first preflop decision for contextual fold-rate comparison
  const firstPreflop = reviews.find((r) => r.street === 'preflop');
  if (firstPreflop) {
    b.preflopHands += 1;
    if (firstPreflop.chosenAction?.type === 'fold') b.preflopFolds += 1;
    if (firstPreflop.recommendedAction === 'fold') b.preflopRecommendedFolds += 1;
    if (['raise', 'reraise', 'allin_raise'].includes(firstPreflop.chosenAction?.type)) b.preflopRaises += 1;
    if (firstPreflop.chosenAction?.type === 'limp') b.preflopLimps += 1;
  }

  let handAccurate = 0;
  let handDecisions = 0;
  let preflopAccurate = 0;
  let preflopTotal = 0;
  let postflopBadCalls = 0;

  const seenStreetForFold = new Set();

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

    const st = rev.street;
    if (b.byStreet[st]) {
      b.byStreet[st].total += 1;
      if (isAcc) b.byStreet[st].accurate += 1;
    }

    if (!seenStreetForFold.has(st) && b.streetOpportunities[st] !== undefined) {
      seenStreetForFold.add(st);
      b.streetOpportunities[st] += 1;
      if (rev.chosenAction?.type === 'fold') {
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

  let foldContextNote = 'Play a few hands to compare your preflop fold rate against the specific spots you faced.';
  if (bucket.preflopHands >= 3) {
    if (foldDiff <= -8) {
      foldContextNote = `You folded ${actualPreflopFoldPct}% preflop vs ${recommendedPreflopFoldPct}% recommended for the exact hands and positions you were dealt — you are entering too many marginal pots.`;
    } else if (foldDiff >= 8) {
      foldContextNote = `You folded ${actualPreflopFoldPct}% preflop vs ${recommendedPreflopFoldPct}% recommended for your exact spots — you may be passing up some profitable playable hands.`;
    } else {
      foldContextNote = `Your preflop fold rate (${actualPreflopFoldPct}%) closely tracks the ${recommendedPreflopFoldPct}% recommended for the exact situations you encountered.`;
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
      label: 'Open-limping / passive limping',
      drillId: 'multi_limpers',
      advice: 'Raise strong hands first-in or over limpers instead of limping along.'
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

  return {
    handsPlayed: bucket.handsPlayed,
    handsWon: bucket.handsWon,
    winPct,
    netChips: bucket.netChips,
    totalDecisions: bucket.totalDecisions,
    accurateDecisions: bucket.accurateDecisions,
    accuracyPct,
    vpipPct,
    pfrPct,
    flopsSeenPct,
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
