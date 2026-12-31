/**
 * Pure 7-player No-Limit Texas Hold'em game state machine.
 * Enforces exact turn order, blinds/dealer rotation, minimum raises,
 * short all-in non-reopening rules, side pots, split pots, and leak-free
 * decision snapshots for post-hand coaching.
 */

import { createShuffledDeck, formatCards, formatMoney } from './deck.js';
import { calculateSidePots, resolveShowdown } from './pots.js';

export const STREETS = ['preflop', 'flop', 'turn', 'river', 'showdown'];

/**
 * Position names clockwise starting from BTN for 2 to 7 active players.
 */
export function assignPositions(activeSeats, buttonSeat, totalSeats = 6) {
  const n = activeSeats.length;
  const mod = Math.max(totalSeats, ...activeSeats.map((s) => s + 1));
  const ordered = activeSeats.slice().sort((a, b) => {
    const da = (a - buttonSeat + mod * 2) % mod;
    const db = (b - buttonSeat + mod * 2) % mod;
    return da - db;
  });

  const maps = {
    2: ['BTN/SB', 'BB'],
    3: ['BTN', 'SB', 'BB'],
    4: ['BTN', 'SB', 'BB', 'CO'],
    5: ['BTN', 'SB', 'BB', 'UTG', 'CO'],
    6: ['BTN', 'SB', 'BB', 'UTG', 'HJ', 'CO'],
    7: ['BTN', 'SB', 'BB', 'UTG', 'LJ', 'HJ', 'CO']
  };
  const labels = maps[n] || maps[7];
  const result = {};
  ordered.forEach((seat, idx) => {
    result[seat] = labels[idx] || `Seat ${idx + 1}`;
  });
  return result;
}

export function createTableState({
  players,
  smallBlind = 5,
  bigBlind = 10,
  startingStack = 1000,
  buttonSeat = 0,
  handNumber = 0
}) {
  return {
    smallBlind,
    bigBlind,
    startingStack,
    buttonSeat,
    handNumber,
    players: players.map((p, seat) => ({
      seat,
      id: p.id || `seat-${seat}`,
      name: p.name,
      avatar: p.avatar || null,
      characterName: p.characterName || null,
      isHuman: Boolean(p.isHuman),
      archetype: p.archetype || '',
      profile: p.profile ? { ...p.profile } : null,
      stack: p.stack ?? startingStack,
      rebuys: p.rebuys || 0,
      holeCards: [],
      folded: false,
      allIn: false,
      sittingOut: false,
      currentBet: 0,
      totalBet: 0,
      hasActedThisStreet: false,
      lastAction: null,
      position: ''
    })),
    deck: [],
    board: [],
    street: 'idle',
    pot: 0,
    currentBet: 0,
    lastFullRaiseSize: bigBlind,
    actorSeat: null,
    sbSeat: null,
    bbSeat: null,
    actions: [],
    decisionSnapshots: [],
    showdown: null,
    handComplete: false,
    heroFolded: false,
    startingChipsTotal: 0
  };
}

/**
 * Starts a new hand with a freshly shuffled deck (or seeded RNG for tests).
 * Optionally tops up busted players to startingStack so 7-handed play continues smoothly.
 */
export function startNewHand(table, { rng = null, autoTopUp = true, forcedDeck = null } = {}) {
  const reboughtNames = [];
  const players = table.players.map((p) => {
    let stack = p.stack;
    let rebuys = p.rebuys || 0;
    if (autoTopUp && stack <= 0) {
      stack = table.startingStack;
      rebuys += 1;
      reboughtNames.push(p.name);
    }
    return {
      ...p,
      stack,
      handStartStack: stack,
      rebuys,
      holeCards: [],
      folded: stack <= 0,
      allIn: false,
      sittingOut: stack <= 0,
      currentBet: 0,
      totalBet: 0,
      hasActedThisStreet: false,
      actedSinceFullRaise: false,
      lastAction: null,
      position: ''
    };
  });

  const activeSeats = players.filter((p) => !p.sittingOut).map((p) => p.seat);
  if (activeSeats.length < 2) {
    throw new Error('At least 2 players with chips are required to deal a hand.');
  }

  // Rotate dealer button clockwise on subsequent hands
  let buttonSeat = table.buttonSeat;
  if (table.handNumber > 0) {
    buttonSeat = nextActiveSeat(players, buttonSeat);
  } else if (players[buttonSeat].sittingOut) {
    buttonSeat = nextActiveSeat(players, buttonSeat);
  }

  const positions = assignPositions(activeSeats, buttonSeat, players.length);
  for (const p of players) {
    p.position = positions[p.seat] || 'OUT';
  }

  const deck = forcedDeck ? forcedDeck.slice() : createShuffledDeck(rng);
  let deckIdx = 0;

  // Deal 2 hole cards clockwise from left of button
  const dealOrder = getClockwiseSeats(players, buttonSeat).filter((s) => !players[s].sittingOut);
  for (let round = 0; round < 2; round++) {
    for (const seat of dealOrder) {
      players[seat].holeCards.push(deck[deckIdx++]);
    }
  }

  const startingChipsTotal = players.reduce((sum, p) => sum + p.stack, 0);

  // Determine blinds
  const sbSeat = activeSeats.length === 2 ? buttonSeat : nextActiveSeat(players, buttonSeat);
  const bbSeat = nextActiveSeat(players, sbSeat);

  const actions = [];
  for (const name of reboughtNames) {
    const p = players.find((pl) => pl.name === name);
    if (p) {
      actions.push({
        street: 'preflop',
        seat: p.seat,
        name: p.name,
        position: p.position,
        type: 'rebuy',
        amount: 0,
        rebuyAmount: table.startingStack,
        toAmount: 0,
        isAllIn: false
      });
    }
  }
  const postBlind = (seat, amount, type) => {
    const p = players[seat];
    const posted = Math.min(amount, p.stack);
    p.stack -= posted;
    p.currentBet += posted;
    p.totalBet += posted;
    if (p.stack === 0) p.allIn = true;
    p.lastAction = { type, amount: posted, label: `${type === 'sb' ? 'SB' : 'BB'} ${formatMoney(posted)}` };
    actions.push({
      street: 'preflop',
      seat,
      name: p.name,
      position: p.position,
      type,
      amount: posted,
      toAmount: p.currentBet,
      isAllIn: p.allIn
    });
  };

  postBlind(sbSeat, table.smallBlind, 'sb');
  postBlind(bbSeat, table.bigBlind, 'bb');

  const pot = players.reduce((sum, p) => sum + p.totalBet, 0);
  const currentBet = Math.max(players[sbSeat].currentBet, players[bbSeat].currentBet, table.bigBlind);

  // Preflop first actor is left of BB
  const firstActor = nextEligibleActor(players, bbSeat, currentBet, true);

  const state = {
    ...table,
    handNumber: table.handNumber + 1,
    buttonSeat,
    sbSeat,
    bbSeat,
    players,
    deck: deck.slice(deckIdx),
    board: [],
    street: 'preflop',
    pot,
    currentBet,
    lastFullRaiseSize: table.bigBlind,
    actorSeat: firstActor,
    actions,
    reboughtNames,
    decisionSnapshots: [],
    showdown: null,
    handComplete: false,
    heroFolded: false,
    startingChipsTotal
  };

  // Edge case: blinds put everyone all-in immediately
  if (state.actorSeat === null) {
    return runOutToShowdown(state);
  }
  return state;
}

export function getClockwiseSeats(players, startAfterSeat) {
  const n = players.length;
  const list = [];
  for (let i = 1; i <= n; i++) {
    list.push((startAfterSeat + i) % n);
  }
  return list;
}

export function nextActiveSeat(players, fromSeat) {
  const n = players.length;
  for (let i = 1; i <= n; i++) {
    const s = (fromSeat + i) % n;
    if (!players[s].sittingOut) return s;
  }
  return fromSeat;
}

function nextEligibleActor(players, fromSeat, currentBet, isStartOfStreet = false) {
  const n = players.length;
  for (let i = 1; i <= n; i++) {
    const s = (fromSeat + i) % n;
    const p = players[s];
    if (p.sittingOut || p.folded || p.allIn) continue;
    if (isStartOfStreet || !p.hasActedThisStreet || p.currentBet < currentBet) {
      return s;
    }
  }
  return null;
}

/**
 * Returns exact legal actions and sizing bounds for the current actor.
 */
export function getLegalActions(state, seat = state.actorSeat) {
  if (state.handComplete || seat === null || seat !== state.actorSeat) {
    return { canAct: false };
  }
  const p = state.players[seat];
  if (p.folded || p.allIn || p.sittingOut) return { canAct: false };

  const toCall = Math.max(0, state.currentBet - p.currentBet);
  const canCheck = toCall === 0;
  const canCall = toCall > 0;
  const callAmount = Math.min(toCall, p.stack);
  const maxTotalBet = p.currentBet + p.stack;

  // Betting reopening rule: if player already acted since the last full raise,
  // and someone went short all-in (raising by less than lastFullRaiseSize),
  // betting is NOT reopened for this player.
  const canReopen = !p.actedSinceFullRaise;

  const isBet = state.currentBet === 0;
  const minRaiseTotal = isBet
    ? state.bigBlind
    : state.currentBet + state.lastFullRaiseSize;

  // Can only raise/bet if player has chips beyond calling AND reopening is permitted
  // AND there is at least one other active non-all-in player who could respond
  const othersAbleToAct = state.players.some(
    (other) => other.seat !== seat && !other.sittingOut && !other.folded && !other.allIn
  );
  const canRaise = canReopen && p.stack > toCall && othersAbleToAct;
  const minRaiseTo = Math.min(minRaiseTotal, maxTotalBet);

  return {
    canAct: true,
    seat,
    toCall,
    callAmount,
    canFold: toCall > 0 || true, // Always allow folding, though UI disables fold when checking is free
    canCheck,
    canCall,
    canBet: isBet && canRaise,
    canRaise: !isBet && canRaise,
    canAllIn: p.stack > 0 && (canRaise || (canCall && p.stack <= toCall)),
    minRaiseTo,
    maxRaiseTo: maxTotalBet,
    isShortAllInOnly: canRaise && maxTotalBet < minRaiseTotal
  };
}

/**
 * Captures a strictly leak-free snapshot of everything Hero can observe right before deciding.
 * NEVER includes opponent hole cards or undealt future cards!
 */
export function captureDecisionSnapshot(state, seat, chosenAction) {
  const hero = state.players[seat];
  const legal = getLegalActions(state, seat);

  const activePlayers = state.players.filter((p) => !p.sittingOut && !p.folded);
  const activeOpponents = activePlayers.filter((p) => p.seat !== seat);
  const callableOpponents = activeOpponents.filter((o) => !o.allIn);
  const maxCallableOpponentRemaining = callableOpponents.length > 0
    ? Math.max(...callableOpponents.map((o) => o.stack + o.currentBet))
    : 0;
  const maxOpponentTotalRemaining = activeOpponents.length > 0
    ? Math.max(...activeOpponents.map((o) => o.stack + o.currentBet))
    : hero.stack + hero.currentBet;
  const effectiveStack = callableOpponents.length > 0
    ? Math.min(hero.stack + hero.currentBet, maxCallableOpponentRemaining)
    : activeOpponents.length > 0
      ? Math.min(hero.stack + hero.currentBet, maxOpponentTotalRemaining)
      : hero.stack + hero.currentBet;

  // Effective contestable wager when Hero bets/raises/shoves (never count uncallable excess above max opponent stack!)
  const isHeroAggChoice = ['bet', 'raise', 'reraise', 'allin_bet', 'allin_raise'].includes(chosenAction?.type);
  const nominalWagerTo = isHeroAggChoice ? (chosenAction.toAmount || 0) : 0;
  const nominalWagerAmount = isHeroAggChoice ? (chosenAction.amount || 0) : 0;
  const effectiveWagerTo = isHeroAggChoice ? Math.min(nominalWagerTo, maxOpponentTotalRemaining) : 0;
  const effectiveWagerAmount = isHeroAggChoice ? Math.max(0, effectiveWagerTo - hero.currentBet) : 0;

  const preflopActions = state.actions.filter((a) => a.street === 'preflop');
  const streetActions = state.actions.filter((a) => a.street === state.street);

  // Count limpers and raises before Hero preflop, plus exact bet level per opponent
  const voluntaryPreflop = preflopActions.filter((a) => !['sb', 'bb', 'rebuy', 'uncalled_return'].includes(a.type));
  const limpersBefore = voluntaryPreflop.filter((a) => a.type === 'limp').length;
  let runningBetLevel = 1;
  const seatPreflopInfo = new Map();
  for (const act of voluntaryPreflop) {
    if (act.type === 'raise' || act.type === 'reraise' || act.type === 'allin_raise') {
      runningBetLevel += 1;
      seatPreflopInfo.set(act.seat, { action: act.type, betLevel: runningBetLevel });
    } else if (!seatPreflopInfo.has(act.seat) || act.type === 'call') {
      const prev = seatPreflopInfo.get(act.seat);
      seatPreflopInfo.set(act.seat, {
        action: prev ? prev.action : act.type,
        betLevel: prev ? prev.betLevel : runningBetLevel
      });
    }
  }
  const raisesBefore = runningBetLevel - 1;
  const preflopBetLevel = runningBetLevel; // 1=unopened/limped, 2=open raise, 3=3-bet, 4=4-bet, 5=5-bet+

  // Players behind Hero who still have to act on this street (STRICTLY excluding Hero!)
  const orderAfterHero = getClockwiseSeats(state.players, seat);
  const playersLeftToAct = [];
  for (const s of orderAfterHero) {
    if (s === seat) continue;
    const other = state.players[s];
    if (other.sittingOut || other.folded || other.allIn) continue;
    if (!other.hasActedThisStreet || other.currentBet < state.currentBet) {
      playersLeftToAct.push({
        seat: other.seat,
        name: other.name,
        position: other.position,
        stack: other.stack,
        archetype: other.archetype,
        profile: other.profile ? { ...other.profile } : null
      });
    }
  }

  // Distinct player counts (Section 17)
  const playersInHandCount = activePlayers.length;
  const opponentsAllInCount = activeOpponents.filter((o) => o.allIn).length;
  const opponentsAbleToActCount = activeOpponents.filter((o) => !o.allIn).length;

  // Street betting timeline: separate original bet, raises, callers, and pot before original bet (Section 15)
  const streetAggressors = streetActions.filter((a) =>
    ['bet', 'raise', 'reraise', 'allin_raise', 'allin_bet'].includes(a.type)
  );
  const firstBetAction = streetAggressors[0] || null;
  const lastAggressorAction = streetAggressors[streetAggressors.length - 1] || null;
  const preflopAggressorAction = [...preflopActions]
    .reverse()
    .find((a) => ['raise', 'reraise', 'allin_raise'].includes(a.type)) || null;

  const potBeforeOriginalBet = firstBetAction
    ? (firstBetAction.potBefore ?? Math.max(1, state.pot - streetActions.reduce((s, a) => s + (a.amount || 0), 0)))
    : state.pot;
  const originalBetSize = firstBetAction ? (firstBetAction.toAmount || firstBetAction.amount || 0) : 0;
  const originalBetPctOfPot = firstBetAction && potBeforeOriginalBet > 0
    ? Number(((originalBetSize / potBeforeOriginalBet) * 100).toFixed(1))
    : 0;
  const potBeforeLastAgg = lastAggressorAction
    ? (lastAggressorAction.potBefore ?? potBeforeOriginalBet)
    : state.pot;
  const lastAggAmount = lastAggressorAction ? (lastAggressorAction.amount || 0) : 0;
  const lastAggPctOfPot = lastAggressorAction && potBeforeLastAgg > 0
    ? Number(((lastAggAmount / potBeforeLastAgg) * 100).toFixed(1))
    : 0;
  const streetCallersAfterLastAgg = lastAggressorAction
    ? streetActions
        .slice(streetActions.lastIndexOf(lastAggressorAction) + 1)
        .filter((a) => a.type === 'call').length
    : 0;

  // Current main/side pots before Hero's action (also useful when checking/betting with an all-in opponent)
  const currentPots = calculateSidePots(state.players).map((pt) => ({
    name: pt.name,
    amount: pt.amount,
    eligibleSeats: pt.eligibleSeats.slice()
  }));

  // Effective call & exact side-pot-aware eligible pot calculation when facing a bet/all-in
  const effectiveToCall = Math.min(legal.toCall, hero.stack);
  let heroEligiblePots = currentPots.filter((pt) => pt.eligibleSeats.includes(seat));
  let eligibleFinalPot = state.pot + effectiveToCall;
  let eligibleCurrentPot = state.pot;
  let hasSidePots = currentPots.length > 1;
  if (effectiveToCall > 0) {
    const hypPlayers = state.players.map((pl) => ({
      seat: pl.seat,
      folded: pl.folded,
      totalBet: pl.seat === seat ? pl.totalBet + effectiveToCall : pl.totalBet
    }));
    const hypPots = calculateSidePots(hypPlayers);
    hasSidePots = hypPots.length > 1;
    heroEligiblePots = hypPots
      .filter((pt) => pt.eligibleSeats.includes(seat))
      .map((pt) => ({ name: pt.name, amount: pt.amount, eligibleSeats: pt.eligibleSeats.slice() }));
    const sumEligible = heroEligiblePots.reduce((s, pt) => s + pt.amount, 0);
    if (sumEligible > 0) {
      eligibleFinalPot = sumEligible;
      eligibleCurrentPot = Math.max(0, eligibleFinalPot - effectiveToCall);
    }
  }

  const facingAllIn = Boolean(
    effectiveToCall > 0 &&
    (lastAggressorAction?.isAllIn || (opponentsAllInCount > 0 && opponentsAbleToActCount === 0))
  );
  const closesAction = playersLeftToAct.length === 0;
  const allInClosesHand = Boolean(
    effectiveToCall > 0 &&
    closesAction &&
    (hero.stack <= legal.toCall || opponentsAbleToActCount === 0)
  );

  // Determine whether Hero is in position postflop (acts last among remaining non-folded players)
  const postflopOrder = getClockwiseSeats(state.players, state.buttonSeat).filter(
    (s) => !state.players[s].sittingOut && !state.players[s].folded
  );
  const heroPostflopIdx = postflopOrder.indexOf(seat);
  const isInPosition = heroPostflopIdx === postflopOrder.length - 1;
  const isOutOfPosition = heroPostflopIdx === 0;

  return {
    decisionIndex: state.decisionSnapshots.length,
    handNumber: state.handNumber,
    street: state.street,
    heroSeat: seat,
    heroPosition: hero.position,
    heroCards: hero.holeCards.map((c) => ({ ...c })),
    board: state.board.map((c) => ({ ...c })),
    pot: state.pot,
    toCall: legal.toCall,
    effectiveToCall,
    eligibleCurrentPot,
    eligibleFinalPot,
    currentPots,
    heroEligiblePots,
    hasSidePots,
    facingAllIn,
    closesAction,
    allInClosesHand,
    currentBet: state.currentBet,
    heroCurrentBet: hero.currentBet,
    heroStack: hero.stack,
    bigBlind: state.bigBlind,
    smallBlind: state.smallBlind,
    effectiveStack,
    maxOpponentTotalRemaining,
    maxCallableOpponentRemaining,
    nominalWagerAmount,
    nominalWagerTo,
    effectiveWagerAmount,
    effectiveWagerTo,
    spr: state.pot > 0 ? Number((Math.min(hero.stack, effectiveStack) / state.pot).toFixed(2)) : 0,
    playersInHandCount,
    activeOpponentCount: activeOpponents.length,
    opponentsAllInCount,
    opponentsAbleToActCount,
    playersYetToActCount: playersLeftToAct.length,
    potBeforeOriginalBet,
    originalBetSize,
    originalBetPctOfPot,
    potBeforeLastAgg,
    lastAggAmount,
    lastAggPctOfPot,
    streetAggressorCount: streetAggressors.length,
    streetCallersAfterLastAgg,
    isInPosition,
    isOutOfPosition,
    limpersBefore,
    raisesBefore,
    preflopBetLevel,
    playersLeftToAct,
    opponentsInHand: activeOpponents.map((o) => {
      const pInfo = seatPreflopInfo.get(o.seat);
      return {
        seat: o.seat,
        name: o.name,
        position: o.position,
        stack: o.stack,
        currentBet: o.currentBet,
        totalBet: o.totalBet,
        allIn: o.allIn,
        archetype: o.archetype,
        profile: o.profile ? { ...o.profile } : null,
        lastAction: o.lastAction ? { ...o.lastAction } : null,
        preflopAction: pInfo?.action || o.lastAction?.type || 'call',
        preflopBetLevel: pInfo?.betLevel || 1
      };
    }),
    streetActions: streetActions.map((a) => ({ ...a })),
    allActionsSoFar: state.actions.map((a) => ({ ...a })),
    lastAggressor: lastAggressorAction ? { ...lastAggressorAction } : null,
    heroWasPreflopAggressor: preflopAggressorAction ? preflopAggressorAction.seat === seat : false,
    preflopAggressor: preflopAggressorAction ? { ...preflopAggressorAction } : null,
    legalActions: { ...legal },
    chosenAction: { ...chosenAction }
  };
}

/**
 * Applies a player action ('fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin')
 * and returns the next immutable-style state object.
 */
export function applyAction(state, { type, amount = 0 }) {
  if (state.handComplete || state.actorSeat === null) {
    throw new Error('Cannot apply action when hand is complete or no actor is active.');
  }

  const seat = state.actorSeat;
  const legal = getLegalActions(state, seat);
  if (!legal.canAct) {
    throw new Error(`Seat ${seat} cannot act right now.`);
  }

  const players = state.players.map((p) => ({ ...p }));
  const p = players[seat];
  const actions = state.actions.slice();
  const decisionSnapshots = state.decisionSnapshots.slice();

  let currentBet = state.currentBet;
  let lastFullRaiseSize = state.lastFullRaiseSize;
  let actionRecord = null;
  let normalizedChoice = null;

  if (type === 'fold') {
    p.folded = true;
    p.hasActedThisStreet = true;
    p.actedSinceFullRaise = true;
    p.lastAction = { type: 'fold', amount: 0, label: 'Fold' };
    actionRecord = {
      street: state.street,
      seat,
      name: p.name,
      position: p.position,
      type: 'fold',
      amount: 0,
      toAmount: p.currentBet,
      isAllIn: false
    };
    normalizedChoice = { type: 'fold', amount: 0, toAmount: p.currentBet };
  } else if (type === 'check') {
    if (!legal.canCheck) {
      throw new Error(`Illegal check by ${p.name}: must call ${legal.toCall}.`);
    }
    p.hasActedThisStreet = true;
    p.actedSinceFullRaise = true;
    p.lastAction = { type: 'check', amount: 0, label: 'Check' };
    actionRecord = {
      street: state.street,
      seat,
      name: p.name,
      position: p.position,
      type: 'check',
      amount: 0,
      toAmount: p.currentBet,
      isAllIn: false
    };
    normalizedChoice = { type: 'check', amount: 0, toAmount: p.currentBet };
  } else if (type === 'call') {
    if (!legal.canCall) {
      throw new Error(`Illegal call by ${p.name}: nothing to call.`);
    }
    const paid = Math.min(legal.toCall, p.stack);
    p.stack -= paid;
    p.currentBet += paid;
    p.totalBet += paid;
    if (p.stack === 0) p.allIn = true;
    p.hasActedThisStreet = true;
    p.actedSinceFullRaise = true;

    const isLimp =
      state.street === 'preflop' &&
      state.currentBet === state.bigBlind &&
      !state.actions.some((a) => a.street === 'preflop' && ['raise', 'reraise', 'allin_raise'].includes(a.type));

    const semanticType = isLimp ? 'limp' : 'call';
    p.lastAction = {
      type: semanticType,
      amount: paid,
      label: p.allIn ? `All-In ${formatMoney(p.currentBet)}` : isLimp ? `Limp ${formatMoney(paid)}` : `Call ${formatMoney(paid)}`
    };
    actionRecord = {
      street: state.street,
      seat,
      name: p.name,
      position: p.position,
      type: semanticType,
      amount: paid,
      toAmount: p.currentBet,
      isAllIn: p.allIn
    };
    normalizedChoice = { type: semanticType, amount: paid, toAmount: p.currentBet, isAllIn: p.allIn };
  } else if (type === 'bet' || type === 'raise' || type === 'allin') {
    let targetTotal;
    if (type === 'allin') {
      targetTotal = p.currentBet + p.stack;
    } else {
      targetTotal = Math.round(Number(amount));
      if (!Number.isFinite(targetTotal)) {
        throw new Error(`Invalid bet/raise target: ${amount}`);
      }
      if (targetTotal > legal.maxRaiseTo) targetTotal = legal.maxRaiseTo;
      if (targetTotal < legal.minRaiseTo && targetTotal < legal.maxRaiseTo) {
        throw new Error(`Raise to ${targetTotal} is below minimum raise ${legal.minRaiseTo}.`);
      }
    }

    // Handle all-in that doesn't exceed currentBet -> it's a call
    if (targetTotal <= currentBet) {
      const paid = Math.min(currentBet - p.currentBet, p.stack);
      p.stack -= paid;
      p.currentBet += paid;
      p.totalBet += paid;
      if (p.stack === 0) p.allIn = true;
      p.hasActedThisStreet = true;
      p.actedSinceFullRaise = true;
      p.lastAction = { type: 'call', amount: paid, label: p.allIn ? `All-In ${formatMoney(p.currentBet)}` : `Call ${formatMoney(paid)}` };
      actionRecord = {
        street: state.street,
        seat,
        name: p.name,
        position: p.position,
        type: 'call',
        amount: paid,
        toAmount: p.currentBet,
        isAllIn: p.allIn
      };
      normalizedChoice = { type: 'call', amount: paid, toAmount: p.currentBet, isAllIn: p.allIn };
    } else {
      // Genuine bet or raise
      if (!legal.canBet && !legal.canRaise && type !== 'allin') {
        throw new Error(`Raising is not currently legal for ${p.name}.`);
      }
      if (p.actedSinceFullRaise) {
        throw new Error(`Betting was not reopened for ${p.name} after a short all-in.`);
      }

      const paid = targetTotal - p.currentBet;
      const wasUnopenedPostflop = currentBet === 0;
      const raiseDelta = targetTotal - currentBet;
      const isFullRaise = wasUnopenedPostflop
        ? targetTotal >= state.bigBlind
        : raiseDelta >= lastFullRaiseSize;

      p.stack -= paid;
      p.currentBet = targetTotal;
      p.totalBet += paid;
      if (p.stack === 0) p.allIn = true;
      p.hasActedThisStreet = true;

      currentBet = targetTotal;
      if (isFullRaise) {
        lastFullRaiseSize = wasUnopenedPostflop ? targetTotal : raiseDelta;
        // Full raise reopens betting for everyone else
        for (const other of players) {
          other.actedSinceFullRaise = other.seat === seat;
        }
      } else {
        // Short all-in: does NOT reopen action for players who already acted since last full raise
        p.actedSinceFullRaise = true;
      }

      const priorRaisesOnStreet = state.actions.filter(
        (a) => a.street === state.street && ['bet', 'raise', 'reraise', 'allin_raise', 'allin_bet'].includes(a.type)
      ).length;

      let semanticType;
      if (wasUnopenedPostflop) {
        semanticType = p.allIn ? 'allin_bet' : 'bet';
      } else if (priorRaisesOnStreet > 0) {
        semanticType = p.allIn ? 'allin_raise' : 'reraise';
      } else {
        semanticType = p.allIn ? 'allin_raise' : 'raise';
      }

      const label = p.allIn
        ? `All-In ${formatMoney(targetTotal)}`
        : wasUnopenedPostflop
          ? `Bet ${formatMoney(targetTotal)}`
          : priorRaisesOnStreet > 0
            ? `Reraise ${formatMoney(targetTotal)}`
            : `Raise ${formatMoney(targetTotal)}`;

      p.lastAction = { type: semanticType, amount: paid, toAmount: targetTotal, label };
      actionRecord = {
        street: state.street,
        seat,
        name: p.name,
        position: p.position,
        type: semanticType,
        amount: paid,
        toAmount: targetTotal,
        isAllIn: p.allIn,
        isFullRaise
      };
      normalizedChoice = {
        type: semanticType,
        amount: paid,
        toAmount: targetTotal,
        isAllIn: p.allIn
      };
    }
  } else {
    throw new Error(`Unknown action type: ${type}`);
  }

  // Capture leak-free decision snapshot for Hero BEFORE mutating state
  if (state.players[seat].isHuman) {
    decisionSnapshots.push(captureDecisionSnapshot(state, seat, normalizedChoice));
  }

  // Record exact pot BEFORE this action so bet-size percentages are always accurate
  actionRecord.potBefore = state.pot;
  actions.push(actionRecord);
  const pot = players.reduce((sum, pl) => sum + pl.totalBet, 0);
  const heroFolded = state.heroFolded || (p.isHuman && p.folded);

  const nextState = {
    ...state,
    players,
    pot,
    currentBet,
    lastFullRaiseSize,
    actions,
    decisionSnapshots,
    heroFolded
  };

  // Check if only one non-folded player remains -> return any uncalled bet and finish
  const remaining = players.filter((pl) => !pl.sittingOut && !pl.folded);
  if (remaining.length === 1) {
    return finishHand(returnUncalledStreetBet(nextState));
  }

  // Check if betting round is complete
  const nextActor = findNextActorInRound(nextState, seat);
  if (nextActor !== null) {
    return { ...nextState, actorSeat: nextActor };
  }

  // Return any uncalled bet/raise excess on this street before advancing (e.g. turn bet folded while someone is all-in!)
  const settledState = returnUncalledStreetBet(nextState);

  // Advance street (or run out if <= 1 player can still bet)
  return advanceStreet(settledState);
}

/**
 * Returns any uncalled portion of a bet or raise on the current street back to the bettor
 * so it is NEVER counted inside the contested pot (Section 18).
 */
export function returnUncalledStreetBet(state) {
  const withStreetBet = state.players.filter((p) => p.currentBet > 0);
  if (withStreetBet.length === 0) return state;

  // Find highest currentBet and second-highest currentBet across ALL players on this street
  let highest = 0;
  let highestSeat = -1;
  let secondHighest = 0;
  for (const p of state.players) {
    if (p.currentBet > highest) {
      secondHighest = highest;
      highest = p.currentBet;
      highestSeat = p.seat;
    } else if (p.currentBet > secondHighest) {
      secondHighest = p.currentBet;
    }
  }

  const uncalled = highest - secondHighest;
  if (uncalled <= 0 || highestSeat < 0) return state;

  const players = state.players.map((p) => {
    if (p.seat !== highestSeat) return p;
    return {
      ...p,
      stack: p.stack + uncalled,
      currentBet: p.currentBet - uncalled,
      totalBet: p.totalBet - uncalled,
      allIn: false
    };
  });
  const owner = players[highestSeat];
  const actions = state.actions.concat({
    street: state.street,
    seat: owner.seat,
    name: owner.name,
    position: owner.position,
    type: 'uncalled_return',
    amount: 0,
    returnedAmount: uncalled,
    toAmount: owner.currentBet,
    isAllIn: false
  });
  const pot = players.reduce((sum, pl) => sum + pl.totalBet, 0);

  return {
    ...state,
    players,
    pot,
    currentBet: secondHighest,
    actions
  };
}

function findNextActorInRound(state, lastSeat) {
  const n = state.players.length;
  for (let i = 1; i <= n; i++) {
    const s = (lastSeat + i) % n;
    const p = state.players[s];
    if (p.sittingOut || p.folded || p.allIn) continue;
    if (!p.hasActedThisStreet || p.currentBet < state.currentBet) {
      return s;
    }
  }
  return null;
}

export function advanceStreet(state) {
  const players = state.players.map((p) => ({
    ...p,
    currentBet: 0,
    hasActedThisStreet: false,
    actedSinceFullRaise: false,
    lastAction: p.folded ? p.lastAction : p.allIn ? { type: 'allin', amount: 0, label: 'All-In' } : null
  }));

  const deck = state.deck.slice();
  const board = state.board.slice();
  let nextStreet = state.street;

  if (state.street === 'preflop') {
    nextStreet = 'flop';
    board.push(deck.shift(), deck.shift(), deck.shift());
  } else if (state.street === 'flop') {
    nextStreet = 'turn';
    board.push(deck.shift());
  } else if (state.street === 'turn') {
    nextStreet = 'river';
    board.push(deck.shift());
  } else {
    return finishHand({ ...state, players });
  }

  const nextState = {
    ...state,
    players,
    deck,
    board,
    street: nextStreet,
    currentBet: 0,
    lastFullRaiseSize: state.bigBlind
  };

  // If fewer than 2 players have chips left to bet, run out remaining cards to showdown
  const ableToBet = players.filter((p) => !p.sittingOut && !p.folded && !p.allIn);
  if (ableToBet.length < 2) {
    return runOutToShowdown(nextState);
  }

  // Postflop action starts with first active player left of the button
  const firstActor = nextEligibleActor(players, state.buttonSeat, 0, true);
  return { ...nextState, actorSeat: firstActor };
}

export function runOutToShowdown(state) {
  let cur = state;
  while (cur.board.length < 5) {
    const deck = cur.deck.slice();
    const board = cur.board.slice();
    if (board.length === 0) {
      board.push(deck.shift(), deck.shift(), deck.shift());
    } else {
      board.push(deck.shift());
    }
    const street = board.length === 3 ? 'flop' : board.length === 4 ? 'turn' : 'river';
    cur = { ...cur, deck, board, street };
  }
  return finishHand(cur);
}

export function finishHand(state) {
  const showdown = resolveShowdown(state.players, state.board, state.buttonSeat);
  const players = state.players.map((p) => ({
    ...p,
    stack: p.stack + (showdown.payouts[p.seat] || 0)
  }));

  return {
    ...state,
    players,
    street: 'showdown',
    actorSeat: null,
    showdown,
    handComplete: true
  };
}

/**
 * Utility for optional post-fold board runout (only AFTER hand ends uncontested or Hero folds early).
 * Does not affect payouts or coaching snapshots.
 */
export function dealRemainingBoardPreview(state) {
  const board = state.board.slice();
  const deck = state.deck.slice();
  while (board.length < 5 && deck.length > 0) {
    board.push(deck.shift());
  }
  return board;
}

/**
 * Returns a human-readable hand history log grouped by street.
 */
export function formatActionLog(state) {
  return state.actions.map((a) => {
    let text = `${a.name} (${a.position}) `;
    switch (a.type) {
      case 'rebuy': text += `buys back in for ${formatMoney(a.rebuyAmount || 1000)}`; break;
      case 'uncalled_return': text += `is returned uncalled bet of ${formatMoney(a.returnedAmount || 0)}`; break;
      case 'sb': text += `posts SB ${formatMoney(a.amount)}`; break;
      case 'bb': text += `posts BB ${formatMoney(a.amount)}`; break;
      case 'fold': text += 'folds'; break;
      case 'check': text += 'checks'; break;
      case 'limp': text += `limps ${formatMoney(a.amount)}`; break;
      case 'call': text += `calls ${formatMoney(a.amount)}`; break;
      case 'bet': text += `bets ${formatMoney(a.toAmount)}`; break;
      case 'raise': text += `raises to ${formatMoney(a.toAmount)}`; break;
      case 'reraise': text += `reraises to ${formatMoney(a.toAmount)}`; break;
      case 'allin_bet':
      case 'allin_raise': text += `moves all-in to ${formatMoney(a.toAmount)}`; break;
      default: text += a.type;
    }
    if (a.isAllIn && !text.includes('all-in')) text += ' (All-In)';
    return { ...a, text };
  });
}

export function getPublicTableView(state, viewerSeat) {
  return {
    handNumber: state.handNumber,
    street: state.street,
    board: state.board.slice(),
    pot: state.pot,
    pots: calculateSidePots(state.players),
    currentBet: state.currentBet,
    lastFullRaiseSize: state.lastFullRaiseSize,
    bigBlind: state.bigBlind,
    smallBlind: state.smallBlind,
    buttonSeat: state.buttonSeat,
    actorSeat: state.actorSeat,
    actions: state.actions.slice(),
    players: state.players.map((p) => ({
      seat: p.seat,
      name: p.name,
      avatar: p.avatar || null,
      isHuman: p.isHuman,
      position: p.position,
      stack: p.stack,
      folded: p.folded,
      allIn: p.allIn,
      sittingOut: p.sittingOut,
      currentBet: p.currentBet,
      totalBet: p.totalBet,
      lastAction: p.lastAction,
      archetype: p.archetype,
      profile: p.profile,
      // Strict information hiding: only reveal viewer's own cards!
      holeCards: p.seat === viewerSeat ? p.holeCards.slice() : null
    }))
  };
}

export function describeBoard(board) {
  return board && board.length ? formatCards(board) : 'No board yet';
}
