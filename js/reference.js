/**
 * Reference Charts data & 13x13 starting-hand matrix generator.
 * Matrix recommendations are computed directly from the coaching engine so
 * reference charts and post-hand coaching are always 100% consistent.
 */

import { MATRIX_RANKS, createCard } from './deck.js';
import { recommendPreflopStrategy } from './coaching.js';
import { TABLE_PRESETS } from './opponents.js';
import { getAllSources } from './sources.js';

export const CHART_SCENARIOS = [
  {
    id: 'rfi_utg',
    label: 'Unopened — UTG (6-Handed Home Game)',
    ruleSummary: 'Three casual home-game categories: Raise strong value hands (77+, AJo+, KQo, suited broadways), selectively limp deep-stack speculative hands (22–55, suited connectors, suited Aces A2s–A8s) when players behind rarely raise, and fold disconnected weak offsuit junk (72o, J3o, A9o, 98o).',
    buildSnapshot: (heroCards, opps) => ({
      street: 'preflop', heroPosition: 'UTG', heroCards, pot: 15, toCall: 10, currentBet: 10,
      bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 0, raisesBefore: 0,
      opponentsInHand: opps, playersLeftToAct: opps, playersYetToActCount: opps.length, legalActions: { canRaise: true }
    })
  },
  {
    id: 'rfi_hj',
    label: 'Unopened — HJ (Middle Position)',
    ruleSummary: 'Raise strong value hands (66+, ATo+, KJo+, suited broadways, strong suited Aces), selectively limp deep-stack speculative pairs/suited connectors/one-gappers in passive home games, and fold weak offsuit hands.',
    buildSnapshot: (heroCards, opps) => ({
      street: 'preflop', heroPosition: 'HJ', heroCards, pot: 15, toCall: 10, currentBet: 10,
      bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 0, raisesBefore: 0,
      opponentsInHand: opps, playersLeftToAct: opps.slice(0, 4), playersYetToActCount: 4, legalActions: { canRaise: true }
    })
  },
  {
    id: 'rfi_co',
    label: 'Unopened — CO (Cutoff)',
    ruleSummary: 'Only BTN and blinds (3 players) remain. Open all pocket pairs, suited connectors, suited Aces, suited Kings (K7s+), and solid broadways.',
    buildSnapshot: (heroCards, opps) => ({
      street: 'preflop', heroPosition: 'CO', heroCards, pot: 15, toCall: 10, currentBet: 10,
      bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 0, raisesBefore: 0,
      opponentsInHand: opps, playersLeftToAct: opps.slice(0, 3), playersYetToActCount: 3, legalActions: { canRaise: true }
    })
  },
  {
    id: 'rfi_btn',
    label: 'Unopened — BTN (Button)',
    ruleSummary: 'Guaranteed postflop position with only 2 blinds behind! Widest opening range: pairs, suited Aces/Kings/Queens, suited connectors & one-gappers, and playable broadways.',
    buildSnapshot: (heroCards, opps) => ({
      street: 'preflop', heroPosition: 'BTN', heroCards, pot: 15, toCall: 10, currentBet: 10,
      bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 0, raisesBefore: 0,
      opponentsInHand: opps, playersLeftToAct: opps.slice(0, 2), playersYetToActCount: 2, legalActions: { canRaise: true }
    })
  },
  {
    id: 'vs_one_limper_btn',
    label: 'Vs 1 Limper — Button',
    ruleSummary: 'Isolate strong high-card hands and medium-to-high pairs (~4 BB) to punish a wide, capped limping range. Small pairs & suited connectors can selectively overlimp deep.',
    buildSnapshot: (heroCards, opps) => ({
      street: 'preflop', heroPosition: 'BTN', heroCards, pot: 25, toCall: 10, currentBet: 10,
      bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 1, raisesBefore: 0,
      opponentsInHand: opps, playersLeftToAct: opps.slice(0, 2), playersYetToActCount: 2, legalActions: { canRaise: true }
    })
  },
  {
    id: 'vs_multi_limpers_btn',
    label: 'Vs 3 Limpers — Button (Home Game)',
    ruleSummary: 'Raise strong linear value hands (~5–6 BB over 3 limpers). Speculatively overlimp deep-stack nut-making hands (22–66, 54s–T9s, A2s–A9s, 64s–T8s, marginal suited broadways) cheaply in position; fold dominated offsuit junk like A6o, J3o, and 72o.',
    buildSnapshot: (heroCards, opps) => ({
      street: 'preflop', heroPosition: 'BTN', heroCards, pot: 45, toCall: 10, currentBet: 10,
      bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 3, raisesBefore: 0,
      opponentsInHand: opps, playersLeftToAct: opps.slice(0, 2), playersYetToActCount: 2, legalActions: { canRaise: true }
    })
  },
  {
    id: 'sb_vs_limpers',
    label: 'Small Blind vs 3 Limpers (Discounted Completion)',
    ruleSummary: 'You already posted half a blind ($0.05 to win $0.45 = 9:1 pot odds) with only 1 passive BB behind. Completing with playable broadways (like KJo), pairs, suited Aces, and suited connectors is reasonable—unlike open-limping early—while premiums still raise for value.',
    buildSnapshot: (heroCards, opps) => ({
      street: 'preflop', heroPosition: 'SB', heroCards, pot: 45, toCall: 5, currentBet: 10, heroCurrentBet: 5,
      bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 3, raisesBefore: 0,
      opponentsInHand: opps.slice(0, 4), playersLeftToAct: opps.slice(0, 1), playersYetToActCount: 1, legalActions: { canRaise: true }
    })
  },
  {
    id: 'bb_vs_limpers',
    label: 'Big Blind vs 3 Limpers (Free Flop / Value Raise)',
    ruleSummary: 'You already posted the big blind and can see the flop for free. Raise strong value hands (~5–6 BB) against calling stations, and generally check speculative or playable hands (like A6s) to realize equity without bloating a multiway pot early.',
    buildSnapshot: (heroCards, opps) => ({
      street: 'preflop', heroPosition: 'BB', heroCards, pot: 45, toCall: 0, currentBet: 10, heroCurrentBet: 10,
      bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 3, raisesBefore: 0,
      opponentsInHand: opps.slice(0, 3), playersLeftToAct: [], playersYetToActCount: 0, legalActions: { canCheck: true, canRaise: true }
    })
  },
  {
    id: 'facing_raise_co',
    label: 'Facing a 3 BB Raise — Cutoff',
    ruleSummary: '3-bet premiums (JJ+, AK, AQs) for value, call playable pairs (deep set-mining; ~11.8% flop set rate with ~15–20× stack-to-call heuristic) and strong broadways, and fold easily dominated offsuit hands.',
    buildSnapshot: (heroCards, opps) => ({
      street: 'preflop', heroPosition: 'CO', heroCards, pot: 45, toCall: 30, currentBet: 30,
      bigBlind: 10, smallBlind: 5, effectiveStack: 1000, limpersBefore: 0, raisesBefore: 1,
      opponentsInHand: opps, playersLeftToAct: opps.slice(0, 3), playersYetToActCount: 3,
      preflopAggressor: { seat: 4, name: opps[3]?.name || 'Priya', type: 'raise' },
      streetActions: [], legalActions: { canRaise: true }
    })
  }
];

/**
 * Generates the 13x13 starting-hand matrix for any scenario ID.
 */
export function buildMatrixForScenario(scenarioId, opponents = TABLE_PRESETS.casual_home.opponents()) {
  const scenario = CHART_SCENARIOS.find((s) => s.id === scenarioId) || CHART_SCENARIOS[0];
  const oppList = opponents.map((o, i) => ({ seat: i + 1, name: o.name, profile: o.profile }));

  const grid = [];
  for (let r = 0; r < 13; r++) {
    const row = [];
    for (let c = 0; c < 13; c++) {
      let c1, c2, notation;
      if (r === c) {
        c1 = createCard(MATRIX_RANKS[r], 's');
        c2 = createCard(MATRIX_RANKS[c], 'h');
        notation = `${MATRIX_RANKS[r]}${MATRIX_RANKS[c]}`;
      } else if (r < c) {
        // Above diagonal = suited
        c1 = createCard(MATRIX_RANKS[r], 's');
        c2 = createCard(MATRIX_RANKS[c], 's');
        notation = `${MATRIX_RANKS[r]}${MATRIX_RANKS[c]}s`;
      } else {
        // Below diagonal = offsuit
        c1 = createCard(MATRIX_RANKS[c], 's');
        c2 = createCard(MATRIX_RANKS[r], 'h');
        notation = `${MATRIX_RANKS[c]}${MATRIX_RANKS[r]}o`;
      }

      const snap = scenario.buildSnapshot([c1, c2], oppList);
      const rec = recommendPreflopStrategy(snap);
      row.push({
        notation,
        primary: rec.primary,
        acceptable: rec.acceptable,
        marginal: rec.marginalActions || [],
        principle: rec.principle,
        explanation: rec.explanation,
        closeSpot: rec.closeSpot
      });
    }
    grid.push(row);
  }
  return { scenario, grid };
}

export const HAND_RANKINGS_REF = [
  { rank: 1, name: 'Royal Flush', example: 'A♠ K♠ Q♠ J♠ T♠', desc: 'Ace-high straight flush — unbeatable.' },
  { rank: 2, name: 'Straight Flush', example: '9♥ 8♥ 7♥ 6♥ 5♥', desc: 'Five sequential cards of the same suit.' },
  { rank: 3, name: 'Four of a Kind', example: 'Q♠ Q♥ Q♦ Q♣ A♠', desc: 'All four cards of the same rank plus highest kicker.' },
  { rank: 4, name: 'Full House', example: 'J♠ J♥ J♦ 7♣ 7♠', desc: 'Three of a kind plus a pair (trips rank breaks ties first).' },
  { rank: 5, name: 'Flush', example: 'A♦ J♦ 9♦ 6♦ 2♦', desc: 'Any five cards of the same suit; highest card breaks ties.' },
  { rank: 6, name: 'Straight', example: '8♣ 7♦ 6♠ 5♥ 4♣', desc: 'Five sequential cards of mixed suits (A-2-3-4-5 is the lowest straight).' },
  { rank: 7, name: 'Three of a Kind', example: '8♠ 8♥ 8♦ A♣ K♠', desc: 'Set (pocket pair + 1 on board) or Trips (1 hole card + board pair).' },
  { rank: 8, name: 'Two Pair', example: 'K♠ K♦ 9♣ 9♥ A♠', desc: 'Two distinct pairs plus highest kicker.' },
  { rank: 9, name: 'One Pair', example: 'A♠ A♥ K♦ T♣ 4♠', desc: 'One pair plus three kickers.' },
  { rank: 10, name: 'High Card', example: 'A♣ Q♦ 9♠ 6♥ 3♣', desc: 'No pair or better; highest cards compared in order.' }
];

export const DRAWING_ODDS_REF = [
  { draw: 'Combo Draw (Flush + OESD)', outs: 15, flopToTurn: '31.9%', turnToRiver: '32.6%', flopToRiver: '54.1%', rule42: '~60% / 30%', note: 'Often favorite over one pair; check for paired-board dirty outs.' },
  { draw: 'Flush Draw', outs: 9, flopToTurn: '19.1%', turnToRiver: '19.6%', flopToRiver: '35.0%', rule42: '~36% / 18%', note: 'Nut flush draws (Ace-high) have strong implied odds multiway.' },
  { draw: 'Open-Ended Straight Draw / Double Gutshot', outs: 8, flopToTurn: '17.0%', turnToRiver: '17.4%', flopToRiver: '31.5%', rule42: '~32% / 16%', note: 'Discount 2 outs if board has a flush draw that could beat your straight.' },
  { draw: 'Two Overcards (clean)', outs: 6, flopToTurn: '12.8%', turnToRiver: '13.0%', flopToRiver: '24.1%', rule42: '~24% / 12%', note: 'Rarely clean multiway—an Ace/King can still lose to two pair or sets.' },
  { draw: 'Gutshot Straight Draw', outs: 4, flopToTurn: '8.5%', turnToRiver: '8.7%', flopToRiver: '16.5%', rule42: '~16% / 8%', note: 'Usually a fold against half-pot+ bets unless implied odds are huge.' },
  { draw: 'Pocket Pair to Hit a Set', outs: 2, flopToTurn: '4.3%', turnToRiver: '4.3%', flopToRiver: '8.4%', rule42: '~8% / 4%', note: 'Needs cheap price or ~12–15× implied odds preflop.' }
];

export const POT_ODDS_REF = [
  { betPct: '25% Pot', example: '$0.25 into $1.00', finalPot: '$1.50', ratio: '5.0 : 1', reqEquity: '16.7%' },
  { betPct: '33% Pot (⅓)', example: '$0.35 into $1.00', finalPot: '$1.70', ratio: '4.0 : 1', reqEquity: '20.0%' },
  { betPct: '50% Pot (½)', example: '$0.50 into $1.00', finalPot: '$2.00', ratio: '3.0 : 1', reqEquity: '25.0%' },
  { betPct: '67% Pot (⅔)', example: '$0.65 into $1.00', finalPot: '$2.30', ratio: '2.5 : 1', reqEquity: '28.6%' },
  { betPct: '75% Pot (¾)', example: '$0.75 into $1.00', finalPot: '$2.50', ratio: '2.3 : 1', reqEquity: '30.0%' },
  { betPct: '100% Pot (Full)', example: '$1.00 into $1.00', finalPot: '$3.00', ratio: '2.0 : 1', reqEquity: '33.3%' },
  { betPct: '150% Pot (Overbet)', example: '$1.50 into $1.00', finalPot: '$4.00', ratio: '1.7 : 1', reqEquity: '37.5%' }
];

export const POSTFLOP_GUIDELINES_REF = [
  {
    handType: 'Sets, Straights, Flushes, Full Houses',
    homeGameAction: 'Bet / Raise for Value',
    detail: 'Do not slow-play by default against calling stations—they will call with top pair and draws. Size up on wet boards.'
  },
  {
    handType: 'Two Pair & Overpairs',
    homeGameAction: 'Bet for Value (Reevaluate on Scary Runouts)',
    detail: 'Strong value hands on dry/coordinated boards, but slow down if 4 cards to a flush/straight hit or a passive player check-raises big.'
  },
  {
    handType: 'Top Pair, Strong Kicker (e.g. AK on A-9-4)',
    homeGameAction: 'Value Bet Heads-Up; Smaller or Pot-Control 4-Way',
    detail: 'Great for 2–3 streets of value heads-up vs loose callers; much more cautious in 4+ way pots or facing a passive raise.'
  },
  {
    handType: 'Top Pair, Weak Kicker / Middle Pair',
    homeGameAction: 'Check for Pot Control; Fold to Heavy Multiway Bets',
    detail: 'Classic bluff-catcher / medium showdown hand. Avoid bloating the pot; fold when a passive player bets big with another caller.'
  },
  {
    handType: 'Bottom Pair / Board-Only Hand / High Card',
    homeGameAction: 'Check or Fold (Avoid Bluffing Stations)',
    detail: 'Give up cleanly against bets. Bluffing players who refuse to fold burns chips fast.'
  },
  {
    handType: 'Flush & Open-Ended Straight Draws',
    homeGameAction: 'Take Free Cards; Call When Pot Odds / Implied Odds Fit',
    detail: 'Against passive tables, checking back draws realizes equity for free. When facing a bet, count clean outs and compare next-card odds to required equity.'
  }
];

export const GLOSSARY_REF = [
  { term: 'VPIP', def: 'Voluntarily Put Money In Pot — % of hands where a player calls or raises preflop (excluding blind checks).' },
  { term: 'PFR', def: 'Preflop Raise — % of hands where a player raises or reraises preflop. A huge VPIP–PFR gap signals a loose-passive player.' },
  { term: 'Limp / Overlimp', def: 'Calling the big blind preflop instead of raising. Open-limping is generally weak; overlimping behind multiple passive limpers can be selective in late position.' },
  { term: 'Iso-Raise (Isolation Raise)', def: 'Raising over one or more limpers to build a pot with a stronger hand and reduce the field.' },
  { term: 'Pot Odds', def: 'Ratio of the current pot to the cost of your call, converted into the minimum equity % required to break even.' },
  { term: 'Implied Odds', def: 'Extra chips you expect to win on later streets if you hit a disguised hand (like a set or nut flush).' },
  { term: 'Reverse Implied Odds', def: 'Risk of losing a big pot when you make a second-best hand (e.g., hitting top pair with A6o against AK, or making the low end of a straight).' },
  { term: 'SPR (Stack-to-Pot Ratio)', def: 'Effective stack divided by pot size. Low SPR favors committing with strong top pairs/overpairs; high SPR favors sets, straights, and nut flushes.' },
  { term: 'Dirty Outs', def: 'Cards that complete your draw but simultaneously improve an opponent to a stronger hand (like completing a flush or pairing the board).' },
  { term: 'Rule of 4 and 2', def: 'Mental shortcut: multiply clean outs by 4 on the flop (to hit by river) or by 2 on the turn. It is an approximation—and calling a flop bet does NOT guarantee seeing the river for free.' },
  { term: 'Capped Range', def: 'A range of hands that rarely contains the strongest possible holdings (e.g., a limper usually would have raised AA/KK).' },
  { term: 'Pot Control', def: 'Checking with a medium-strength hand to keep the pot small and reach showdown without getting forced off your hand.' }
];

export function getReferenceSources() {
  return getAllSources();
}
