/**
 * Secondary training modes kept strictly separate from the unbiased randomized
 * full-game simulation:
 * - Starting-Hand Trainer (30 random preflop spots)
 * - Postflop Trainer (generated from coherent simulated preflop action)
 * - Mistake Review (blind replay of past recorded mistakes)
 * - Focused Drills (all 9 curated skill areas)
 */

import { createShuffledDeck, parseCards, randomInt, formatMoney } from './deck.js';
import { createTableState, startNewHand, getLegalActions, applyAction, getPublicTableView, captureDecisionSnapshot } from './engine.js';
import { chooseOpponentAction, TABLE_PRESETS } from './opponents.js';
import { evaluateDecision } from './coaching.js';

const POSITIONS_6 = ['UTG', 'HJ', 'CO', 'BTN', 'SB', 'BB'];

/**
 * Generates a genuinely random 6-handed preflop scenario (random hole cards,
 * realistic position, limpers, or open raise) for the Starting-Hand Trainer.
 */
export function generatePreflopDrillScenario(opponents = TABLE_PRESETS.casual_home.opponents(), rng = null) {
  const deck = createShuffledDeck(rng);
  const heroCards = [deck[0], deck[1]];
  const bb = 10;
  const sb = 5;
  const stack = 1000;

  // Pick a random position
  const posIdx = randomInt(POSITIONS_6.length, rng);
  const heroPos = POSITIONS_6[posIdx];

  // Realistic action before Hero weighted toward home-game spots (unopened, limpers, occasional raise)
  const scenarioRoll = randomInt(100, rng);
  let limpersBefore = 0;
  let raisesBefore = 0;
  let currentBet = bb;
  let pot = sb + bb;
  let heroCurrentBet = heroPos === 'SB' ? sb : heroPos === 'BB' ? bb : 0;
  const streetActions = [];
  let preflopAggressor = null;

  const actingBeforeCount = posIdx; // 0 for UTG, up to 5 for BB
  const priorPositions = POSITIONS_6.slice(0, actingBeforeCount);
  const oppCount = opponents.length;

  if (actingBeforeCount === 0) {
    // UTG is always unopened
  } else if (scenarioRoll < 28) {
    // Unopened pot (everyone before folded)
    priorPositions.forEach((p, idx) => {
      streetActions.push({ street: 'preflop', seat: idx + 1, name: opponents[idx % oppCount].name, position: p, type: 'fold', amount: 0, toAmount: 0 });
    });
  } else if (scenarioRoll < 74) {
    // 1 to 3 limpers (signature loose-passive home game spot!)
    const maxL = Math.min(3, actingBeforeCount);
    limpersBefore = 1 + randomInt(maxL, rng);
    for (let i = 0; i < actingBeforeCount; i++) {
      const opp = opponents[i % oppCount];
      if (i < limpersBefore) {
        const amt = priorPositions[i] === 'SB' ? sb : bb;
        pot += amt;
        streetActions.push({ street: 'preflop', seat: i + 1, name: opp.name, position: priorPositions[i], type: 'limp', amount: amt, toAmount: bb });
      } else {
        streetActions.push({ street: 'preflop', seat: i + 1, name: opp.name, position: priorPositions[i], type: 'fold', amount: 0, toAmount: 0 });
      }
    }
  } else if (scenarioRoll < 94) {
    // Facing a single open raise (2.5x - 4x BB)
    raisesBefore = 1;
    const raiseMult = [3, 3, 4, 2.5][randomInt(4, rng)];
    currentBet = Math.round(raiseMult * bb);
    const raiserIdx = randomInt(actingBeforeCount, rng);
    const raiserOpp = opponents[raiserIdx % oppCount];
    pot += currentBet;
    preflopAggressor = { street: 'preflop', seat: raiserIdx + 1, name: raiserOpp.name, position: priorPositions[raiserIdx], type: 'raise', amount: currentBet, toAmount: currentBet };
    streetActions.push(preflopAggressor);
    // Optional caller after raiser
    if (actingBeforeCount - raiserIdx > 1 && randomInt(100, rng) < 45) {
      const callerOpp = opponents[(raiserIdx + 1) % oppCount];
      pot += currentBet;
      streetActions.push({ street: 'preflop', seat: raiserIdx + 2, name: callerOpp.name, position: priorPositions[raiserIdx + 1], type: 'call', amount: currentBet, toAmount: currentBet });
    }
  } else {
    // Facing a reraise (3-bet)
    raisesBefore = 2;
    const openAmt = 30;
    currentBet = 90;
    pot += openAmt + currentBet;
    const r1 = opponents[0];
    const r2 = opponents[Math.min(3, oppCount - 1)];
    streetActions.push({ street: 'preflop', seat: 1, name: r1.name, position: priorPositions[0], type: 'raise', amount: openAmt, toAmount: openAmt });
    preflopAggressor = { street: 'preflop', seat: Math.min(4, oppCount), name: r2.name, position: priorPositions[Math.min(1, actingBeforeCount - 1)], type: 'reraise', amount: currentBet, toAmount: currentBet };
    streetActions.push(preflopAggressor);
  }

  const toCall = Math.max(0, currentBet - heroCurrentBet);
  const playersLeftToAct = POSITIONS_6.slice(posIdx + 1).map((p, idx) => {
    const opp = opponents[(posIdx + idx) % oppCount];
    return { seat: idx + 1, name: opp.name, position: p, stack, archetype: opp.archetype, profile: { ...opp.profile } };
  });

  const opponentsInHand = opponents.map((opp, idx) => ({
    seat: idx + 1,
    name: opp.name,
    position: POSITIONS_6[(posIdx + idx + 1) % 6],
    stack,
    currentBet: idx < limpersBefore ? bb : 0,
    totalBet: idx < limpersBefore ? bb : 0,
    allIn: false,
    archetype: opp.archetype,
    profile: { ...opp.profile }
  }));

  const legalActions = {
    canAct: true,
    seat: 0,
    toCall,
    callAmount: toCall,
    canFold: true,
    canCheck: toCall === 0,
    canCall: toCall > 0,
    canBet: false,
    canRaise: true,
    canAllIn: true,
    minRaiseTo: currentBet + Math.max(bb, currentBet - bb),
    maxRaiseTo: stack
  };

  return {
    id: `pre-${Date.now()}-${randomInt(99999, rng)}`,
    mode: 'preflop_trainer',
    title: `${heroPos} Preflop Decision`,
    promptSummary: describePreflopPrompt(heroPos, limpersBefore, raisesBefore, currentBet, bb, streetActions),
    snapshot: {
      decisionIndex: 0,
      handNumber: 0,
      street: 'preflop',
      heroSeat: 0,
      heroPosition: heroPos,
      heroCards,
      board: [],
      pot,
      toCall,
      currentBet,
      heroCurrentBet,
      heroStack: stack - heroCurrentBet,
      bigBlind: bb,
      smallBlind: sb,
      effectiveStack: stack,
      spr: Number((stack / pot).toFixed(2)),
      playersInHandCount: Math.max(2, 1 + limpersBefore + (raisesBefore > 0 ? 1 : 0) + playersLeftToAct.length),
      activeOpponentCount: Math.max(1, limpersBefore + (raisesBefore > 0 ? 1 : 0) + playersLeftToAct.length),
      opponentsAllInCount: 0,
      opponentsAbleToActCount: Math.max(1, limpersBefore + (raisesBefore > 0 ? 1 : 0) + playersLeftToAct.length),
      playersYetToActCount: playersLeftToAct.length,
      isInPosition: heroPos === 'BTN',
      isOutOfPosition: heroPos === 'SB' || heroPos === 'BB',
      limpersBefore,
      raisesBefore,
      playersLeftToAct,
      opponentsInHand,
      streetActions,
      allActionsSoFar: streetActions,
      lastAggressor: preflopAggressor,
      heroWasPreflopAggressor: false,
      preflopAggressor,
      legalActions
    }
  };
}

function describePreflopPrompt(pos, limpers, raises, currentBet, bb, actions) {
  if (raises >= 2) return `You are in ${pos}. There was a raise and a reraise to ${formatMoney(currentBet)} (${currentBet / bb} BB) before you.`;
  if (raises === 1) {
    const raiser = actions.find((a) => a.type === 'raise');
    const callers = actions.filter((a) => a.type === 'call').length;
    return `You are in ${pos}. ${raiser?.name || 'An opponent'} (${raiser?.position || 'HJ'}) raised to ${formatMoney(currentBet)} (${currentBet / bb} BB)${callers ? ` and ${callers} player called` : ''}.`;
  }
  if (limpers >= 2) return `You are in ${pos}. ${limpers} loose-passive opponents limped (${formatMoney(bb)}) before you.`;
  if (limpers === 1) return `You are in ${pos}. One opponent limped (${formatMoney(bb)}) before you.`;
  if (pos === 'BB') return `Everyone folded or limped to your Big Blind. You can check your option or raise.`;
  return `Action folds to you in ${pos} (unopened pot).`;
}

/**
 * Generates a realistic postflop decision by running coherent preflop (and optionally flop/turn)
 * action with the actual engine and bots until Hero reaches a postflop turn.
 */
export function generatePostflopDrillScenario(opponents = TABLE_PRESETS.casual_home.opponents(), rng = null) {
  const players = [
    { id: 'hero', name: 'You', isHuman: true, archetype: 'Hero', profile: null, stack: 1000 },
    ...opponents.map((o) => ({ ...o, isHuman: false, stack: 1000 }))
  ];

  // Try up to 40 simulated hands to land cleanly on a real postflop decision for Hero
  for (let attempt = 0; attempt < 40; attempt++) {
    let table = createTableState({
      players,
      smallBlind: 5,
      bigBlind: 10,
      startingStack: 1000,
      buttonSeat: randomInt(players.length, rng)
    });
    let state = startNewHand(table, { rng });

    let steps = 0;
    while (!state.handComplete && steps < 60) {
      steps++;
      const actor = state.players[state.actorSeat];
      const legal = getLegalActions(state, state.actorSeat);

      if (actor.isHuman) {
        if (state.street !== 'preflop') {
          const snap = captureDecisionSnapshot(state, actor.seat, { type: 'check', amount: 0, toAmount: 0 });
          return {
            id: `post-${Date.now()}-${randomInt(99999, rng)}`,
            mode: 'postflop_trainer',
            title: `${capitalize(state.street)} Decision (${actor.position})`,
            promptSummary: describePostflopPrompt(snap),
            snapshot: snap
          };
        }
        // Auto-play Hero preflop with a sensible continuation so we reach realistic postflop spots
        const heroPreflopChoice = legal.canCheck
          ? { type: 'check' }
          : legal.toCall <= 40
            ? { type: 'call' }
            : { type: 'fold' };
        state = applyAction(state, heroPreflopChoice);
      } else {
        const view = getPublicTableView(state, actor.seat);
        const botChoice = chooseOpponentAction(view, actor.holeCards, legal, actor.profile, rng);
        state = applyAction(state, botChoice);
      }
    }
  }

  // Fallback to a curated postflop scenario if random loop ever exhausts
  return buildCuratedScenario(FOCUSED_DRILLS[3].scenarios[0], opponents);
}

function describePostflopPrompt(snap) {
  const opps = snap.activeOpponentCount;
  const street = capitalize(snap.street);
  if (snap.toCall > 0) {
    const agg = snap.lastAggressor;
    const callers = snap.streetActions.filter((a) => a.type === 'call').length;
    return `${street} · ${opps + 1}-way pot (${formatMoney(snap.pot)}). ${agg?.name || 'Opponent'} bet ${formatMoney(snap.toCall)}${callers ? ` and ${callers} player called` : ''}. Action is on you in ${snap.heroPosition}.`;
  }
  return `${street} · ${opps + 1}-way pot (${formatMoney(snap.pot)}). Action checks to you in ${snap.heroPosition}.`;
}

/**
 * Curated Focused Drills (Section 12) — kept strictly separate from unbiased Full Game.
 */
export const FOCUSED_DRILLS = [
  {
    id: 'multi_limpers',
    name: 'Facing Multiple Limpers',
    description: 'Practice raising premiums for value, folding dominated offsuit hands like A6o, and knowing when to overlimp.',
    scenarios: [
      {
        title: 'A6o on the Button vs 3 Limpers',
        street: 'preflop',
        heroPosition: 'BTN',
        heroCards: 'As 6d',
        board: '',
        pot: 9,
        toCall: 2,
        currentBet: 2,
        heroStack: 200,
        limpersBefore: 3,
        raisesBefore: 0,
        prompt: 'Three loose-passive friends limp in front of you. You look down at A♠ 6♦ on the Button. Calling is only 1 BB — what is the disciplined play?'
      },
      {
        title: 'KQs in Cutoff vs 3 Limpers',
        street: 'preflop',
        heroPosition: 'CO',
        heroCards: 'Kh Qh',
        board: '',
        pot: 9,
        toCall: 2,
        currentBet: 2,
        heroStack: 200,
        limpersBefore: 3,
        raisesBefore: 0,
        prompt: 'Three players limp before you. You hold K♥ Q♥ in the Cutoff. Should you limp along or raise for value?'
      },
      {
        title: 'AJo in Hijack vs 2 Limpers',
        street: 'preflop',
        heroPosition: 'HJ',
        heroCards: 'Ac Jd',
        board: '',
        pot: 7,
        toCall: 2,
        currentBet: 2,
        heroStack: 200,
        limpersBefore: 2,
        raisesBefore: 0,
        prompt: 'Two passive players limp from UTG and LJ. You hold A♣ J♦ in the Hijack.'
      }
    ]
  },
  {
    id: 'small_pairs',
    name: 'Playing Small Pocket Pairs',
    description: 'Learn when deep stacks justify set-mining against raises and limpers—and when stacks are too shallow.',
    scenarios: [
      {
        title: '44 on Button vs 3 BB Raise (Deep Stacks)',
        street: 'preflop',
        heroPosition: 'BTN',
        heroCards: '4s 4c',
        board: '',
        pot: 9,
        toCall: 6,
        currentBet: 6,
        heroStack: 200,
        limpersBefore: 0,
        raisesBefore: 1,
        prompt: 'An opponent opens to $0.30 (3 BB) from Hijack with $10.00 (100 BB) effective stacks. You hold 4♠ 4♣ on the Button.'
      },
      {
        title: '44 in Cutoff vs Big 6 BB Raise (Shallow Effective Stack)',
        street: 'preflop',
        heroPosition: 'CO',
        heroCards: '4h 4d',
        board: '',
        pot: 15,
        toCall: 12,
        currentBet: 12,
        heroStack: 80,
        limpersBefore: 0,
        raisesBefore: 1,
        prompt: 'A tight-passive player raises to $0.60 (6 BB) with only $4.00 (~6.7× the call) effective. You hold 4♥ 4♦.'
      },
      {
        title: '55 on Button vs 3 Limpers',
        street: 'preflop',
        heroPosition: 'BTN',
        heroCards: '5s 5h',
        board: '',
        pot: 9,
        toCall: 2,
        currentBet: 2,
        heroStack: 200,
        limpersBefore: 3,
        raisesBefore: 0,
        prompt: 'Three passive friends limp in before you with 100 BB stacks. You have 5♠ 5♥ on the Button.'
      }
    ]
  },
  {
    id: 'suited_connectors',
    name: 'Playing Suited Connectors',
    description: 'Balance implied odds against reverse implied odds and position with hands like 65s and 87s.',
    scenarios: [
      {
        title: '65s on Button vs 3 Passive Limpers',
        street: 'preflop',
        heroPosition: 'BTN',
        heroCards: '6s 5s',
        board: '',
        pot: 9,
        toCall: 2,
        currentBet: 2,
        heroStack: 200,
        limpersBefore: 3,
        raisesBefore: 0,
        prompt: 'Three loose-passive players limp before you with 100 BB stacks. Only two passive blinds remain behind. You hold 6♠ 5♠ on the Button.'
      },
      {
        title: '65s Under the Gun (6-Handed)',
        street: 'preflop',
        heroPosition: 'UTG',
        heroCards: '6h 5h',
        board: '',
        pot: 3,
        toCall: 2,
        currentBet: 2,
        heroStack: 200,
        limpersBefore: 0,
        raisesBefore: 0,
        prompt: 'First to act Under the Gun with 5 players behind you. You look down at 6♥ 5♥.'
      },
      {
        title: '65s After Flopping Bottom Pair on A♦ 6♣ K♥',
        street: 'flop',
        heroPosition: 'BTN',
        heroCards: '6s 5s',
        board: 'Ad 6c Kh',
        pot: 22,
        toCall: 6,
        currentBet: 6,
        heroStack: 198,
        activeOpponentCount: 3,
        callersBefore: 1,
        prompt: 'You overlimped 6♠ 5♠ on the Button. Flop is A♦ 6♣ K♥. One player bets $0.30 (half pot) and another calls before you.'
      }
    ]
  },
  {
    id: 'top_pair_weak',
    name: 'Top Pair with Weak Kicker',
    description: 'Avoid going broke with weak top pair in multiway pots and against passive aggression.',
    scenarios: [
      {
        title: 'K7o Multiway Checked to You on K♠ J♦ 9♣',
        street: 'flop',
        heroPosition: 'BTN',
        heroCards: 'Kh 7c',
        board: 'Ks Jd 9c',
        pot: 16,
        toCall: 0,
        currentBet: 0,
        heroStack: 194,
        activeOpponentCount: 3,
        prompt: '4-way flop is K♠ J♦ 9♣. You have top pair, weak kicker (K♥ 7♣). Action checks to you on the Button.'
      },
      {
        title: 'A5s Facing Turn Bet + Caller on A♣ Q♠ 8♦ 2♥',
        street: 'turn',
        heroPosition: 'CO',
        heroCards: 'As 5s',
        board: 'Ac Qs 8d 2h',
        pot: 56,
        toCall: 20,
        currentBet: 20,
        heroStack: 170,
        activeOpponentCount: 2,
        callersBefore: 1,
        prompt: 'A tight-passive player bets $1.00 (~75% pot) on the turn and another player calls. You hold A♠ 5♠ (top pair, 5 kicker).'
      }
    ]
  },
  {
    id: 'large_bets',
    name: 'Facing Large Bets',
    description: 'Use pot odds and opponent tendencies to fold marginal holdings against oversized bets.',
    scenarios: [
      {
        title: 'Middle Pair Facing Full-Pot Turn Bet',
        street: 'turn',
        heroPosition: 'CO',
        heroCards: 'Qs Th',
        board: 'Kd Qc 7s 3d',
        pot: 60,
        toCall: 30,
        currentBet: 30,
        heroStack: 160,
        activeOpponentCount: 2,
        prompt: 'Pot was $1.50 before a passive opponent fires a full-pot bet of $1.50 on the turn (pot is now $3.00, $1.50 to call). You hold Q♠ 10♥ (middle pair).'
      },
      {
        title: 'Gutshot Straight Draw Facing Pot-Sized Flop Bet',
        street: 'flop',
        heroPosition: 'BTN',
        heroCards: 'Jh Tc',
        board: 'Kd 9s 3c',
        pot: 36,
        toCall: 18,
        currentBet: 18,
        heroStack: 182,
        activeOpponentCount: 2,
        prompt: 'You have a 4-out gutshot (need a Queen) on K♦ 9♠ 3♣. An opponent bets full pot ($0.90 into $0.90).'
      }
    ]
  },
  {
    id: 'multiway_pots',
    name: 'Multiway Pots',
    description: 'Adjust betting frequency, bluffing, and hand values when 3+ opponents see the flop.',
    scenarios: [
      {
        title: 'Missed Overcards (AKo) 4-Way on 8♠ 7♦ 5♣',
        street: 'flop',
        heroPosition: 'CO',
        heroCards: 'As Kd',
        board: '8s 7d 5c',
        pot: 24,
        toCall: 0,
        currentBet: 0,
        heroStack: 188,
        activeOpponentCount: 3,
        prompt: 'You raised A♠ K♦ preflop and got 3 calling-station callers. The flop is a wet 8♠ 7♦ 5♣ and checks to you.'
      },
      {
        title: 'Top Two Pair 4-Way on J♥ 9♠ 4♥',
        street: 'flop',
        heroPosition: 'BTN',
        heroCards: 'Jd 9d',
        board: 'Jh 9s 4h',
        pot: 16,
        toCall: 0,
        currentBet: 0,
        heroStack: 192,
        activeOpponentCount: 3,
        prompt: '4-way limped pot on J♥ 9♠ 4♥. You flopped Top Two Pair (J♦ 9♦) and it checks to you.'
      }
    ]
  },
  {
    id: 'draws',
    name: 'Flush and Straight Draws',
    description: 'Calculate pot odds, clean vs dirty outs, and know when to call, check, or fold draws.',
    scenarios: [
      {
        title: 'Nut Flush Draw Facing Half-Pot Flop Bet',
        street: 'flop',
        heroPosition: 'BTN',
        heroCards: 'Ah 8h',
        board: 'Kh 9h 3c',
        pot: 30,
        toCall: 10,
        currentBet: 10,
        heroStack: 180,
        activeOpponentCount: 2,
        prompt: 'Pot was $1.00, opponent bets $0.50 (half pot -> 25% required equity). You hold A♥ 8♥ (Nut Flush Draw, 9 clean outs).'
      },
      {
        title: 'Dirty OESD on Three-Spade Turn Facing Heavy Bet',
        street: 'turn',
        heroPosition: 'CO',
        heroCards: '9c 8d',
        board: 'Ts 7s 2d 3s',
        pot: 84,
        toCall: 34,
        currentBet: 34,
        heroStack: 140,
        activeOpponentCount: 2,
        prompt: 'Board is 10♠ 7♠ 2♦ 3♠ (three spades already on board). You have 9♣ 8♦ — an open-ended straight draw with dirty spade outs — facing a large $1.70 turn bet.'
      },
      {
        title: 'Flush Draw Checked to You Multiway vs Calling Stations',
        street: 'flop',
        heroPosition: 'BTN',
        heroCards: 'Qs Js',
        board: 'Ts 6s 2d',
        pot: 16,
        toCall: 0,
        currentBet: 0,
        heroStack: 192,
        activeOpponentCount: 3,
        prompt: 'You have a flush draw + overcards on T♠ 6♠ 2♦ against three calling stations. Everyone checks to you.'
      }
    ]
  },
  {
    id: 'river_value',
    name: 'River Value Betting',
    description: 'Extract maximum chips from calling stations on the river instead of checking back strong hands.',
    scenarios: [
      {
        title: 'Two Pair Checked to You on River vs Calling Station',
        street: 'river',
        heroPosition: 'BTN',
        heroCards: 'Ac Tc',
        board: 'Ad Th 7c 4s 2d',
        pot: 44,
        toCall: 0,
        currentBet: 0,
        heroStack: 156,
        activeOpponentCount: 1,
        prompt: 'Heads-up against Devon (Calling Station) on a dry A♦ T♥ 7♣ 4♠ 2♦ river. He checks to you with Top Two Pair.'
      },
      {
        title: 'Set Facing River Check Against Two Passive Callers',
        street: 'river',
        heroPosition: 'CO',
        heroCards: '8c 8h',
        board: 'Kd 8s 4c 2h 6d',
        pot: 52,
        toCall: 0,
        currentBet: 0,
        heroStack: 148,
        activeOpponentCount: 2,
        prompt: 'Two loose-passive opponents check to you on the K♦ 8♠ 4♣ 2♥ 6♦ river. You hold a Set of Eights.'
      }
    ]
  },
  {
    id: 'give_up',
    name: 'Recognizing When to Give Up',
    description: 'Practice folding missed hands, board-only hands, and hopeless pairs cleanly without tilting.',
    scenarios: [
      {
        title: 'Playing the Board (Board Pair Only) Facing River Bet',
        street: 'river',
        heroPosition: 'CO',
        heroCards: 'Qc Jd',
        board: '9s 9h 5c 3d 2s',
        pot: 45,
        toCall: 15,
        currentBet: 15,
        heroStack: 160,
        activeOpponentCount: 1,
        prompt: 'The board is 9♠ 9♥ 5♣ 3♦ 2♠ (only the board is paired). A passive opponent bets $0.75 on the river. You hold Q♣ J♦.'
      },
      {
        title: 'Missed Draw on the River Against Two Calling Stations',
        street: 'river',
        heroPosition: 'BTN',
        heroCards: '9h 8h',
        board: 'Kh 7h 2c Qd 3s',
        pot: 40,
        toCall: 0,
        currentBet: 0,
        heroStack: 160,
        activeOpponentCount: 2,
        prompt: 'Your flush and straight draws missed completely on the river (9-high). Two calling stations check to you.'
      }
    ]
  }
];

export function buildCuratedScenario(spec, opponents = TABLE_PRESETS.casual_home.opponents()) {
  const heroCards = parseCards(spec.heroCards);
  const board = spec.board ? parseCards(spec.board) : [];
  // Scale curated 1/2 scenarios cleanly by 5x into $0.05/$0.10 ($10.00 stacks)
  const scale = 5;
  const sb = 5;
  const bb = 10;
  const pot = (spec.pot || 0) * scale;
  const toCall = (spec.toCall || 0) * scale;
  const currentBet = (spec.currentBet || spec.toCall || 0) * scale;
  const heroStack = (spec.heroStack || 200) * scale;
  const activeOpps = spec.activeOpponentCount || Math.max(1, (spec.limpersBefore || 0) + 1);
  const selectedOpps = opponents.slice(0, Math.min(opponents.length, activeOpps));

  const streetActions = [];
  let potBeforeOriginalBet = null;
  let originalBetSize = 0;
  let originalBetPctOfPot = 0;
  if (spec.street !== 'preflop' && toCall > 0) {
    const callersBefore = spec.callersBefore || 0;
    potBeforeOriginalBet = Math.max(1, pot - toCall * (1 + callersBefore));
    originalBetSize = toCall;
    originalBetPctOfPot = Number(((originalBetSize / potBeforeOriginalBet) * 100).toFixed(1));
    streetActions.push({
      street: spec.street,
      seat: 1,
      name: selectedOpps[0]?.name || 'Marcus',
      position: 'HJ',
      type: 'bet',
      amount: toCall,
      toAmount: toCall,
      potBefore: potBeforeOriginalBet
    });
    for (let i = 0; i < callersBefore; i++) {
      streetActions.push({
        street: spec.street,
        seat: i + 2,
        name: selectedOpps[(i + 1) % selectedOpps.length]?.name || 'Devon',
        position: 'CO',
        type: 'call',
        amount: toCall,
        toAmount: toCall,
        potBefore: potBeforeOriginalBet + toCall * (1 + i)
      });
    }
  } else if (spec.street === 'preflop' && spec.raisesBefore > 0) {
    streetActions.push({
      street: 'preflop',
      seat: 4,
      name: opponents[3]?.name || 'Priya',
      position: 'HJ',
      type: 'raise',
      amount: toCall,
      toAmount: currentBet
    });
  }

  const posIdx = POSITIONS_6.indexOf(spec.heroPosition);
  const behindPositions = spec.street === 'preflop' && posIdx >= 0 ? POSITIONS_6.slice(posIdx + 1) : [];
  const playersLeftToAct = behindPositions.map((pos, i) => {
    const o = opponents[i % opponents.length];
    return { seat: i + 1, name: o.name, position: pos, stack: heroStack, archetype: o.archetype, profile: { ...o.profile } };
  });

  const legalActions = {
    canAct: true,
    seat: 0,
    toCall,
    callAmount: toCall,
    canFold: true,
    canCheck: toCall === 0,
    canCall: toCall > 0,
    canBet: spec.street !== 'preflop' && toCall === 0,
    canRaise: spec.street === 'preflop' || toCall > 0,
    canAllIn: true,
    minRaiseTo: toCall > 0 ? currentBet * 2 : bb,
    maxRaiseTo: heroStack
  };

  return {
    id: `drill-${spec.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    mode: 'focused_drill',
    title: spec.title,
    promptSummary: spec.prompt,
    snapshot: {
      decisionIndex: 0,
      handNumber: 0,
      street: spec.street,
      heroSeat: 0,
      heroPosition: spec.heroPosition,
      heroCards,
      board,
      pot,
      toCall,
      currentBet,
      heroCurrentBet: 0,
      heroStack,
      bigBlind: bb,
      smallBlind: sb,
      effectiveStack: heroStack,
      spr: pot > 0 ? Number((heroStack / pot).toFixed(2)) : 0,
      playersInHandCount: activeOpps + 1,
      activeOpponentCount: activeOpps,
      opponentsAllInCount: 0,
      opponentsAbleToActCount: activeOpps,
      playersYetToActCount: playersLeftToAct.length,
      potBeforeOriginalBet,
      originalBetSize,
      originalBetPctOfPot,
      potBeforeLastAgg: potBeforeOriginalBet,
      lastAggAmount: originalBetSize,
      lastAggPctOfPot: originalBetPctOfPot,
      streetAggressorCount: spec.street !== 'preflop' && toCall > 0 ? 1 : 0,
      streetCallersAfterLastAgg: spec.callersBefore || 0,
      isInPosition: spec.heroPosition === 'BTN' || spec.heroPosition === 'CO',
      isOutOfPosition: spec.heroPosition === 'SB' || spec.heroPosition === 'BB',
      limpersBefore: spec.limpersBefore || 0,
      raisesBefore: spec.raisesBefore || 0,
      playersLeftToAct,
      opponentsInHand: selectedOpps.map((o, idx) => ({
        seat: idx + 1,
        name: o.name,
        position: POSITIONS_6[(idx + 1) % 6],
        stack: heroStack,
        currentBet: 0,
        totalBet: 0,
        allIn: false,
        archetype: o.archetype,
        profile: { ...o.profile }
      })),
      streetActions,
      allActionsSoFar: streetActions,
      lastAggressor: streetActions.find((a) => a.type === 'bet' || a.type === 'raise') || null,
      heroWasPreflopAggressor: false,
      preflopAggressor: streetActions.find((a) => a.type === 'raise') || null,
      legalActions
    }
  };
}

/**
 * Evaluates Hero's choice on any trainer, drill, or mistake-review snapshot.
 */
export function gradeDrillAction(snapshot, actionChoice) {
  const enriched = {
    ...snapshot,
    chosenAction: actionChoice
  };
  return evaluateDecision(enriched);
}

function capitalize(str) {
  return str ? str[0].toUpperCase() + str.slice(1) : '';
}
