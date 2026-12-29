/**
 * Texas Hold'em hand evaluator, made-hand classifier, draw/out analyzer,
 * and board texture analyzer.
 */

import { createDeck, RANK_CHARS, RANK_LABELS, RANK_PLURALS, SUITS } from './deck.js';

export const HAND_CATEGORIES = [
  'High Card',
  'One Pair',
  'Two Pair',
  'Three of a Kind',
  'Straight',
  'Flush',
  'Full House',
  'Four of a Kind',
  'Straight Flush'
];

const FULL_DECK = createDeck();

/**
 * Evaluates exactly 5 cards and returns a comparable numeric score.
 * Higher score always beats lower score; equal scores are exact ties.
 */
export function evaluate5Cards(cards) {
  const ranks = [cards[0].rank, cards[1].rank, cards[2].rank, cards[3].rank, cards[4].rank];
  ranks.sort((a, b) => b - a);

  const isFlush =
    cards[0].suit === cards[1].suit &&
    cards[1].suit === cards[2].suit &&
    cards[2].suit === cards[3].suit &&
    cards[3].suit === cards[4].suit;

  // Count rank frequencies
  const counts = new Map();
  for (let i = 0; i < 5; i++) {
    const r = ranks[i];
    counts.set(r, (counts.get(r) || 0) + 1);
  }

  let isStraight = false;
  let straightHigh = 0;
  if (counts.size === 5) {
    if (ranks[0] - ranks[4] === 4) {
      isStraight = true;
      straightHigh = ranks[0];
    } else if (ranks[0] === 14 && ranks[1] === 5 && ranks[2] === 4 && ranks[3] === 3 && ranks[4] === 2) {
      // Ace-low wheel straight (A-2-3-4-5)
      isStraight = true;
      straightHigh = 5;
    }
  }

  // Sort groups by frequency desc, then rank desc
  const groups = [...counts.entries()].sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));

  let category = 0;
  let tiebreakers = [];

  if (isStraight && isFlush) {
    category = 8;
    tiebreakers = [straightHigh];
  } else if (groups[0][1] === 4) {
    category = 7;
    tiebreakers = [groups[0][0], groups[1][0]];
  } else if (groups[0][1] === 3 && groups[1][1] === 2) {
    category = 6;
    tiebreakers = [groups[0][0], groups[1][0]];
  } else if (isFlush) {
    category = 5;
    tiebreakers = ranks;
  } else if (isStraight) {
    category = 4;
    tiebreakers = [straightHigh];
  } else if (groups[0][1] === 3) {
    category = 3;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0]];
  } else if (groups[0][1] === 2 && groups[1][1] === 2) {
    category = 2;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0]];
  } else if (groups[0][1] === 2) {
    category = 1;
    tiebreakers = [groups[0][0], groups[1][0], groups[2][0], groups[3][0]];
  } else {
    category = 0;
    tiebreakers = ranks;
  }

  // Base-15 packing ensures unique, strictly ordered scores
  let score = category;
  for (let i = 0; i < 5; i++) {
    score = score * 15 + (tiebreakers[i] || 0);
  }

  return {
    category,
    score,
    tiebreakers,
    bestFive: cards.slice(),
    label: describeHand(category, tiebreakers)
  };
}

export function describeHand(category, tiebreakers) {
  switch (category) {
    case 8:
      return tiebreakers[0] === 14 ? 'Royal Flush' : `Straight Flush (${RANK_CHARS[tiebreakers[0]]}-high)`;
    case 7:
      return `Four of a Kind, ${RANK_PLURALS[tiebreakers[0]]}`;
    case 6:
      return `Full House, ${RANK_PLURALS[tiebreakers[0]]} full of ${RANK_PLURALS[tiebreakers[1]]}`;
    case 5:
      return `Flush (${RANK_LABELS[tiebreakers[0]]}-high)`;
    case 4:
      return `Straight (${RANK_CHARS[tiebreakers[0]]}-high)`;
    case 3:
      return `Three of a Kind, ${RANK_PLURALS[tiebreakers[0]]}`;
    case 2:
      return `Two Pair, ${RANK_PLURALS[tiebreakers[0]]} & ${RANK_PLURALS[tiebreakers[1]]}`;
    case 1:
      return `Pair of ${RANK_PLURALS[tiebreakers[0]]}`;
    default:
      return `${RANK_LABELS[tiebreakers[0]]} High`;
  }
}

/**
 * Evaluates 5, 6, or 7 cards by checking all 5-card combinations and selecting the highest.
 */
export function evaluateBestHand(cards) {
  const n = cards.length;
  if (n < 5) {
    throw new Error(`Need at least 5 cards to evaluate a hand; got ${n}`);
  }
  if (n === 5) return evaluate5Cards(cards);

  let best = null;
  const combo = [null, null, null, null, null];

  for (let a = 0; a < n - 4; a++) {
    combo[0] = cards[a];
    for (let b = a + 1; b < n - 3; b++) {
      combo[1] = cards[b];
      for (let c = b + 1; c < n - 2; c++) {
        combo[2] = cards[c];
        for (let d = c + 1; d < n - 1; d++) {
          combo[3] = cards[d];
          for (let e = d + 1; e < n; e++) {
            combo[4] = cards[e];
            const res = evaluate5Cards(combo);
            if (!best || res.score > best.score) {
              best = res;
            }
          }
        }
      }
    }
  }
  return best;
}

/**
 * Fast numeric score only (avoids string formatting inside Monte Carlo loops).
 */
export function evaluateScoreFast(cards) {
  const n = cards.length;
  let bestScore = -1;
  const combo = [null, null, null, null, null];

  const evalFiveScore = (c0, c1, c2, c3, c4) => {
    const r0 = c0.rank, r1 = c1.rank, r2 = c2.rank, r3 = c3.rank, r4 = c4.rank;
    const isFlush = c0.suit === c1.suit && c1.suit === c2.suit && c2.suit === c3.suit && c3.suit === c4.suit;

    // Insertion sort 5 ranks descending
    let a = r0, b = r1, c = r2, d = r3, e = r4, t;
    if (a < b) { t = a; a = b; b = t; }
    if (c < d) { t = c; c = d; d = t; }
    if (a < c) { t = a; a = c; c = t; }
    if (b < d) { t = b; b = d; d = t; }
    if (b < c) { t = b; b = c; c = t; }
    if (e > d) {
      t = e; e = d; d = t;
      if (d > c) {
        t = d; d = c; c = t;
        if (c > b) {
          t = c; c = b; b = t;
          if (b > a) { t = b; b = a; a = t; }
        }
      }
    }

    // All 5 distinct?
    if (a !== b && b !== c && c !== d && d !== e) {
      let straightHigh = 0;
      if (a - e === 4) straightHigh = a;
      else if (a === 14 && b === 5 && c === 4 && d === 3 && e === 2) straightHigh = 5;

      if (straightHigh) {
        const cat = isFlush ? 8 : 4;
        return (((((cat * 15) + straightHigh) * 15) * 15) * 15) * 15;
      }
      const cat = isFlush ? 5 : 0;
      return (((((cat * 15 + a) * 15 + b) * 15 + c) * 15 + d) * 15 + e);
    }

    // Frequencies on sorted descending a >= b >= c >= d >= e
    // Quads
    if (a === d) return (((((7 * 15 + a) * 15 + e) * 15) * 15) * 15);
    if (b === e) return (((((7 * 15 + b) * 15 + a) * 15) * 15) * 15);
    // Full house
    if (a === c && d === e) return (((((6 * 15 + a) * 15 + d) * 15) * 15) * 15);
    if (a === b && c === e) return (((((6 * 15 + c) * 15 + a) * 15) * 15) * 15);
    // Trips
    if (a === c) return (((((3 * 15 + a) * 15 + d) * 15 + e) * 15) * 15);
    if (b === d) return (((((3 * 15 + b) * 15 + a) * 15 + e) * 15) * 15);
    if (c === e) return (((((3 * 15 + c) * 15 + a) * 15 + b) * 15) * 15);
    // Two pair
    if (a === b && c === d) return (((((2 * 15 + a) * 15 + c) * 15 + e) * 15) * 15);
    if (a === b && d === e) return (((((2 * 15 + a) * 15 + d) * 15 + c) * 15) * 15);
    if (b === c && d === e) return (((((2 * 15 + b) * 15 + d) * 15 + a) * 15) * 15);
    // One pair
    if (a === b) return (((((1 * 15 + a) * 15 + c) * 15 + d) * 15 + e) * 15);
    if (b === c) return (((((1 * 15 + b) * 15 + a) * 15 + d) * 15 + e) * 15);
    if (c === d) return (((((1 * 15 + c) * 15 + a) * 15 + b) * 15 + e) * 15);
    return (((((1 * 15 + d) * 15 + a) * 15 + b) * 15 + c) * 15);
  };

  if (n === 5) return evalFiveScore(cards[0], cards[1], cards[2], cards[3], cards[4]);

  for (let a = 0; a < n - 4; a++) {
    combo[0] = cards[a];
    for (let b = a + 1; b < n - 3; b++) {
      combo[1] = cards[b];
      for (let c = b + 1; c < n - 2; c++) {
        combo[2] = cards[c];
        for (let d = c + 1; d < n - 1; d++) {
          combo[3] = cards[d];
          for (let e = d + 1; e < n; e++) {
            const s = evalFiveScore(combo[0], combo[1], combo[2], combo[3], cards[e]);
            if (s > bestScore) bestScore = s;
          }
        }
      }
    }
  }
  return bestScore;
}

/**
 * Analyzes community board texture: wetness, paired status, flush/straight threats,
 * and how the latest turn/river card changed the board.
 */
export function analyzeBoardTexture(board) {
  if (!board || board.length < 3) {
    return {
      wetness: 'none',
      isPaired: false,
      isDoublePaired: false,
      hasBoardTrips: false,
      suitPattern: 'none',
      maxSuitCount: 0,
      flushSuit: null,
      flushPossible: false,
      fourToFlush: false,
      straightPossible: false,
      fourToStraight: false,
      highCard: 0,
      connectedness: 0,
      turnOrRiverChanges: []
    };
  }

  const ranks = board.map((c) => c.rank).sort((a, b) => b - a);
  const rankCounts = new Map();
  const suitCounts = new Map();
  for (const c of board) {
    rankCounts.set(c.rank, (rankCounts.get(c.rank) || 0) + 1);
    suitCounts.set(c.suit, (suitCounts.get(c.suit) || 0) + 1);
  }

  const pairCount = [...rankCounts.values()].filter((v) => v === 2).length;
  const maxRankCount = Math.max(...rankCounts.values());
  const isPaired = maxRankCount >= 2;
  const isDoublePaired = pairCount >= 2;
  const hasBoardTrips = maxRankCount >= 3;

  let maxSuitCount = 0;
  let flushSuit = null;
  for (const [s, cnt] of suitCounts.entries()) {
    if (cnt > maxSuitCount) {
      maxSuitCount = cnt;
      flushSuit = s;
    }
  }

  let suitPattern = 'rainbow';
  if (maxSuitCount >= 4) suitPattern = 'four-to-flush';
  else if (maxSuitCount === 3) suitPattern = board.length === 3 ? 'monotone' : 'three-to-flush';
  else if (maxSuitCount === 2) suitPattern = 'two-tone';

  const flushPossible = maxSuitCount >= 3;
  const fourToFlush = maxSuitCount >= 4;

  // Check straight windows (length-5 windows across Ace-low 1..14)
  const uniqueRanks = [...new Set(ranks)];
  const extRanks = uniqueRanks.includes(14) ? [...uniqueRanks, 1] : uniqueRanks;
  let maxInWindow = 0;
  for (let start = 1; start <= 10; start++) {
    let cnt = 0;
    for (const r of extRanks) {
      if (r >= start && r <= start + 4) cnt++;
    }
    if (cnt > maxInWindow) maxInWindow = cnt;
  }

  const straightPossible = maxInWindow >= 3;
  const fourToStraight = maxInWindow >= 4;

  // Connectedness score
  let connectedness = 0;
  if (maxInWindow >= 4) connectedness = 3;
  else if (maxInWindow === 3) connectedness = 2;
  else if (uniqueRanks.length >= 2) {
    for (let i = 0; i < uniqueRanks.length - 1; i++) {
      if (uniqueRanks[i] - uniqueRanks[i + 1] <= 2) {
        connectedness = Math.max(connectedness, 1);
      }
    }
  }

  let wetScore = 0;
  if (maxSuitCount >= 3) wetScore += 2;
  else if (maxSuitCount === 2) wetScore += 1;
  wetScore += connectedness;
  if (isPaired) wetScore -= 1;

  const wetness = wetScore >= 3 ? 'wet' : wetScore >= 2 ? 'coordinated' : 'dry';

  // Detect what the newest card (turn or river) changed
  const turnOrRiverChanges = [];
  if (board.length >= 4) {
    const prevBoard = board.slice(0, -1);
    const newCard = board[board.length - 1];
    const prevTex = analyzeBoardTexture(prevBoard);
    if (!prevTex.flushPossible && flushPossible) {
      turnOrRiverChanges.push('Completes a possible flush');
    } else if (!prevTex.fourToFlush && fourToFlush) {
      turnOrRiverChanges.push('Puts four cards to a flush on the board');
    }
    if (!prevTex.fourToStraight && fourToStraight) {
      turnOrRiverChanges.push('Puts a four-card straight threat on the board');
    } else if (!prevTex.straightPossible && straightPossible) {
      turnOrRiverChanges.push('Brings new straight possibilities');
    }
    if (!prevTex.isPaired && isPaired) {
      turnOrRiverChanges.push('Pairs the board (full houses now possible)');
    } else if (prevTex.isPaired && hasBoardTrips && !prevTex.hasBoardTrips) {
      turnOrRiverChanges.push('Puts trips on the board');
    }
    if (newCard.rank > prevTex.highCard) {
      turnOrRiverChanges.push(`Brings an overcard (${RANK_CHARS[newCard.rank]})`);
    }
  }

  return {
    wetness,
    isPaired,
    isDoublePaired,
    hasBoardTrips,
    suitPattern,
    maxSuitCount,
    flushSuit,
    flushPossible,
    fourToFlush,
    straightPossible,
    fourToStraight,
    highCard: ranks[0],
    connectedness,
    turnOrRiverChanges
  };
}

/**
 * Classifies Hero's postflop made hand in detail, explicitly distinguishing
 * Hero's contributed hand vs combinations existing solely on the board.
 */
export function classifyMadeHand(holeCards, board) {
  const all = [...holeCards, ...board];
  const best = evaluateBestHand(all);
  const heroCodes = new Set(holeCards.map((c) => c.code));
  const usedHeroCards = best.bestFive.filter((c) => heroCodes.has(c.code));
  const usesHeroCount = usedHeroCards.length;

  let boardPlays = false;
  if (board.length === 5) {
    const boardOnly = evaluate5Cards(board);
    if (boardOnly.score === best.score) {
      boardPlays = true;
    }
  }

  const boardRanks = board.map((c) => c.rank).sort((a, b) => b - a);
  const uniqueBoardRanks = [...new Set(boardRanks)];
  const boardRankCounts = new Map();
  for (const r of boardRanks) boardRankCounts.set(r, (boardRankCounts.get(r) || 0) + 1);

  const [h1, h2] = holeCards[0].rank >= holeCards[1].rank ? holeCards : [holeCards[1], holeCards[0]];
  const isPocketPair = h1.rank === h2.rank;

  let detailedCategory = HAND_CATEGORIES[best.category];
  let subType = 'high_card';
  let strengthTier = 'weak'; // 'monster' | 'strong' | 'medium' | 'marginal' | 'weak'
  let boardOnlyNote = null;
  let isSharedBoardTwoPair = false;
  let isCounterfeitedTwoPair = false;
  let isTopPairTopKicker = false;
  let kickerRank = 0;

  if (boardPlays) {
    boardOnlyNote = `The ${best.label.toLowerCase()} is entirely on the board ("playing the board"); every remaining player has at least this hand.`;
  }

  if (best.category === 8) {
    detailedCategory = best.tiebreakers[0] === 14 ? 'Royal Flush' : 'Straight Flush';
    subType = 'straight_flush';
    strengthTier = boardPlays ? 'weak' : 'monster';
  } else if (best.category === 7) {
    detailedCategory = 'Four of a Kind';
    subType = 'quads';
    strengthTier = boardPlays ? 'marginal' : 'monster';
  } else if (best.category === 6) {
    const tripRank = best.tiebreakers[0];
    const pairRank = best.tiebreakers[1];
    const boardTripCount = boardRankCounts.get(tripRank) || 0;
    const boardPairRanks = [...boardRankCounts.entries()].filter(([, cnt]) => cnt >= 2).map(([r]) => r).sort((a, b) => b - a);
    const highestBoardRank = uniqueBoardRanks[0] || 0;

    if (boardPlays) {
      detailedCategory = 'Board Full House (Playing the Board)';
      subType = 'board_full_house';
      strengthTier = 'weak';
      boardOnlyNote = 'The full house is entirely on the community board; any player with a higher pocket pair or matching higher card beats you.';
    } else if (boardTripCount >= 3) {
      // Trips are ENTIRELY on the board (e.g., KTs on 2-T-2-2): vulnerable to higher pocket pairs and quads!
      if (pairRank === 14) {
        detailedCategory = 'Strong Full House (Aces over Board Trips)';
        subType = 'strong_full_house';
        strengthTier = 'monster';
      } else {
        detailedCategory = 'Vulnerable Full House (Pair + Board Trips)';
        subType = 'vulnerable_board_trips_full_house';
        strengthTier = 'medium';
        boardOnlyNote = `The three of a kind is on the community board. Any higher pocket pair makes a bigger full house, any matching board-trip card makes four of a kind, and another ${RANK_CHARS[pairRank]} chops.`;
      }
    } else if (boardPairRanks.length >= 1 && tripRank < boardPairRanks[0]) {
      // Underfull: Hero's trips are lower than a higher paired rank on board (e.g., 55 on K-K-5)
      detailedCategory = 'Vulnerable Underfull (Full House)';
      subType = 'underfull';
      strengthTier = 'strong';
    } else if (tripRank === highestBoardRank && (isPocketPair || pairRank >= (uniqueBoardRanks[1] || 0))) {
      detailedCategory = 'Nut / Top Full House';
      subType = 'nut_full_house';
      strengthTier = 'monster';
    } else {
      detailedCategory = 'Full House';
      subType = 'full_house';
      strengthTier = 'monster';
    }
  } else if (best.category === 5) {
    const flushSuit = best.bestFive[0].suit;
    const heroFlushCards = holeCards.filter((c) => c.suit === flushSuit).sort((a, b) => b.rank - a.rank);
    const boardFlushCards = board.filter((c) => c.suit === flushSuit);
    if (boardPlays || heroFlushCards.length === 0) {
      detailedCategory = 'Board Flush (Playing the Board)';
      subType = 'board_flush';
      strengthTier = 'weak';
      boardOnlyNote = 'All five flush cards are on the board; any player with a higher card in that suit beats you.';
    } else {
      // Check if nut flush (hero holds highest unseen card of that suit)
      const boardFlushRanks = new Set(boardFlushCards.map((c) => c.rank));
      const boardIsPaired = [...boardRankCounts.values()].some((cnt) => cnt >= 2);
      let highestMissing = 14;
      while (boardFlushRanks.has(highestMissing)) highestMissing--;
      const isNutFlush = heroFlushCards[0].rank === highestMissing;
      if (isNutFlush && boardIsPaired) {
        detailedCategory = 'Nut Flush (Paired Board)';
        boardOnlyNote = 'You hold the nut flush, but the paired board means this is NOT the absolute nuts — full houses and four of a kind beat all flushes.';
      } else {
        detailedCategory = isNutFlush ? 'Nut Flush' : heroFlushCards[0].rank >= 12 ? 'Strong Flush' : 'Low/Medium Flush';
        if (boardIsPaired) {
          boardOnlyNote = 'The board is paired, so full houses and four of a kind beat all flushes.';
        }
      }
      subType = isNutFlush ? 'nut_flush' : 'flush';
      strengthTier =
        boardFlushCards.length >= 4 && heroFlushCards[0].rank <= 9
          ? 'medium'
          : boardIsPaired
            ? 'strong'
            : 'monster';
    }
  } else if (best.category === 4) {
    if (boardPlays) {
      detailedCategory = 'Board Straight (Playing the Board)';
      subType = 'board_straight';
      strengthTier = 'weak';
      boardOnlyNote = 'The straight is entirely on the community board; you are at best chopping unless you hold a higher straight card.';
    } else {
      const heroStraightHi = best.tiebreakers[0];
      // Check if a higher straight is possible with 2 unseen cards on this board
      const texStraight = analyzeBoardTexture(board);
      const maxBoardRank = uniqueBoardRanks[0] || 0;
      const isVulnerableStraight = texStraight.fourToStraight && heroStraightHi <= maxBoardRank;
      detailedCategory = isVulnerableStraight ? 'Low-End Straight' : 'Straight';
      subType = isVulnerableStraight ? 'vulnerable_straight' : 'straight';
      strengthTier = isVulnerableStraight ? 'medium' : 'monster';
    }
  } else if (best.category === 3) {
    const tripRank = best.tiebreakers[0];
    const boardTripCount = boardRankCounts.get(tripRank) || 0;
    if (boardTripCount === 3) {
      detailedCategory = 'Board Three of a Kind';
      subType = 'board_trips';
      strengthTier = 'weak';
      boardOnlyNote = 'The three of a kind is on the board — your hand strength depends solely on your kicker or whether someone has a pair for a full house.';
    } else if (isPocketPair && h1.rank === tripRank) {
      detailedCategory = 'Set (Three of a Kind)';
      subType = 'set';
      strengthTier = 'monster';
    } else {
      detailedCategory = 'Trips (Three of a Kind)';
      subType = 'trips';
      strengthTier = 'strong';
    }
  } else if (best.category === 2) {
    const hiPair = best.tiebreakers[0];
    const loPair = best.tiebreakers[1];
    const hiOnBoard = (boardRankCounts.get(hiPair) || 0) >= 2;
    const loOnBoard = (boardRankCounts.get(loPair) || 0) >= 2;

    if (hiOnBoard && loOnBoard) {
      isSharedBoardTwoPair = true;
      const kickerRank = best.tiebreakers[2] || 0;
      const heroHoldsAce = h1.rank === 14 || h2.rank === 14;
      const boardHasAce = boardRankCounts.has(14);
      if (kickerRank === 14 && heroHoldsAce && !boardHasAce) {
        detailedCategory = 'Board Two Pair (Ace-High Kicker)';
        subType = 'board_two_pair_ace_kicker';
        strengthTier = 'marginal';
        boardOnlyNote = 'Both pairs are on the community board; your Ace is the strongest single-card kicker (beating lower kickers and splitting with other Aces, while still losing to trips, full houses, or a higher pocket pair).';
      } else {
        detailedCategory = 'Board Two Pair';
        subType = 'board_two_pair';
        strengthTier = 'weak';
        boardOnlyNote = 'Both pairs are on the community board; you only have a high-card kicker.';
      }
    } else if (hiOnBoard || loOnBoard) {
      // One pair is on the board, hero made the other pair — rank Hero's pair against ALL board ranks!
      isSharedBoardTwoPair = true;
      const heroPairRank = hiOnBoard ? loPair : hiPair;
      // Detect counterfeited two pair: hero paired BOTH hole cards with the board, but a higher board pair knocked out the lower one!
      if (!isPocketPair && boardRankCounts.has(h1.rank) && boardRankCounts.has(h2.rank) && hiOnBoard) {
        isCounterfeitedTwoPair = true;
      }
      if (isPocketPair) {
        if (h1.rank > uniqueBoardRanks[0]) {
          detailedCategory = 'Two Pair (Overpair + Board Pair)';
          subType = 'overpair_board_pair';
          strengthTier = 'strong';
        } else if (uniqueBoardRanks.length >= 2 && h1.rank > uniqueBoardRanks[1]) {
          detailedCategory = 'Two Pair (Second-Best Pocket Pair + Board Pair)';
          subType = 'second_pair_board_pair';
          strengthTier = 'medium';
        } else {
          detailedCategory = 'Two Pair (Low Pocket Pair + Board Pair)';
          subType = 'low_pair_board_pair';
          strengthTier = 'marginal';
        }
      } else {
        const pairIdx = uniqueBoardRanks.indexOf(heroPairRank);
        const lastIdx = uniqueBoardRanks.length - 1;
        if (pairIdx === 0) {
          const kicker = h1.rank === heroPairRank ? h2.rank : h1.rank;
          kickerRank = kicker;
          const isWeakSharedKicker = kicker <= 8 || (heroPairRank === 14 && kicker <= 9);
          if (isWeakSharedKicker) {
            detailedCategory = 'Two Pair (Top Pair Weak Kicker + Board Pair)';
            subType = 'top_pair_weak_board_pair';
            strengthTier = 'medium';
            boardOnlyNote = 'Your two pair combines top pair (weak kicker) with a shared board pair — it is not genuine independent two pair and loses to trips, full houses, or any better kicker.';
          } else {
            detailedCategory = 'Two Pair (Top Pair + Board Pair)';
            subType = 'top_pair_board_pair';
            strengthTier = 'strong';
          }
        } else if (pairIdx === 1) {
          detailedCategory = isCounterfeitedTwoPair
            ? 'Counterfeited Two Pair (Second Pair + Board Pair)'
            : 'Two Pair (Second Pair + Board Pair)';
          subType = 'second_pair_board_pair';
          strengthTier = 'medium';
        } else if (pairIdx === lastIdx) {
          detailedCategory = isCounterfeitedTwoPair
            ? 'Counterfeited Two Pair (Bottom Pair + Board Pair)'
            : 'Two Pair (Bottom Pair + Board Pair)';
          subType = 'low_pair_board_pair';
          strengthTier = 'marginal';
        } else {
          detailedCategory = isCounterfeitedTwoPair
            ? 'Counterfeited Two Pair (Third Pair + Board Pair)'
            : 'Two Pair (Third Pair + Board Pair)';
          subType = 'low_pair_board_pair';
          strengthTier = 'marginal';
        }
        if (isCounterfeitedTwoPair) {
          boardOnlyNote = 'Your original two pair was counterfeited by the higher pair on the board; you now play the board pair plus only your higher hole-card pair.';
        }
      }
    } else {
      // Hero paired BOTH hole cards with the board — distinguish Top Two, Top & Low, Intermediate, and Bottom Two Pair!
      const isTopTwo = hiPair === uniqueBoardRanks[0] && loPair === uniqueBoardRanks[1];
      const isTopAndOther = !isTopTwo && hiPair === uniqueBoardRanks[0];
      const isBottomTwo =
        uniqueBoardRanks.length >= 4 &&
        hiPair <= uniqueBoardRanks[uniqueBoardRanks.length - 2];
      if (isTopTwo) {
        detailedCategory = 'Top Two Pair';
        subType = 'top_two_pair';
        strengthTier = 'strong';
      } else if (isTopAndOther) {
        detailedCategory = 'Top & Low Two Pair';
        subType = 'top_and_other_two_pair';
        strengthTier = 'strong';
      } else if (isBottomTwo) {
        detailedCategory = 'Bottom Two Pair';
        subType = 'bottom_two_pair';
        strengthTier = 'medium';
      } else {
        detailedCategory = 'Two Pair';
        subType = 'two_pair';
        strengthTier = 'strong';
      }
    }
  } else if (best.category === 1) {
    const pairRank = best.tiebreakers[0];
    const pairOnBoard = (boardRankCounts.get(pairRank) || 0) >= 2;

    if (pairOnBoard) {
      detailedCategory = `Board Pair (${RANK_CHARS[h1.rank]}-high kicker)`;
      subType = 'board_pair_only';
      strengthTier = 'weak';
      boardOnlyNote = 'The pair is on the board — you have not paired either of your hole cards.';
    } else if (isPocketPair) {
      if (h1.rank > uniqueBoardRanks[0]) {
        detailedCategory = 'Overpair';
        subType = 'overpair';
        strengthTier = 'strong';
      } else if (h1.rank < uniqueBoardRanks[uniqueBoardRanks.length - 1]) {
        detailedCategory = 'Underpair';
        subType = 'underpair';
        strengthTier = 'weak';
      } else if (uniqueBoardRanks.length >= 2 && h1.rank > uniqueBoardRanks[1]) {
        detailedCategory = 'Pocket Pair (Second-Best Pair)';
        subType = 'second_pocket_pair';
        strengthTier = 'medium';
      } else if (uniqueBoardRanks.length >= 3 && h1.rank > uniqueBoardRanks[2]) {
        detailedCategory = 'Pocket Pair (Third-Best Pair)';
        subType = 'third_pocket_pair';
        strengthTier = 'marginal';
      } else {
        detailedCategory = 'Pocket Pair (Low Pair)';
        subType = 'underpair';
        strengthTier = 'weak';
      }
    } else {
      const kicker = h1.rank === pairRank ? h2.rank : h1.rank;
      const pairIdx = uniqueBoardRanks.indexOf(pairRank);
      const lastIdx = uniqueBoardRanks.length - 1;
      if (pairIdx === 0) {
        kickerRank = kicker;
        isTopPairTopKicker = kicker === 14 || (pairRank === 14 && kicker === 13);
        const strongKicker = kicker >= 11 || (pairRank === 14 && kicker >= 10);
        detailedCategory = isTopPairTopKicker
          ? 'Top Pair, Top Kicker'
          : strongKicker
            ? 'Top Pair, Strong Kicker'
            : 'Top Pair, Weak Kicker';
        subType = strongKicker ? 'top_pair_strong' : 'top_pair_weak';
        strengthTier = strongKicker ? 'strong' : 'medium';
      } else if (pairIdx === lastIdx) {
        detailedCategory = 'Bottom Pair';
        subType = 'bottom_pair';
        strengthTier = 'weak';
      } else if (pairIdx === 1) {
        detailedCategory = 'Second Pair';
        subType = 'second_pair';
        strengthTier = 'marginal';
      } else if (pairIdx === 2) {
        detailedCategory = 'Third Pair';
        subType = 'third_pair';
        strengthTier = 'marginal';
      } else {
        detailedCategory = 'Fourth Pair';
        subType = 'fourth_pair';
        strengthTier = 'weak';
      }
    }
  } else {
    // High card
    const overcards = [h1, h2].filter((c) => c.rank > uniqueBoardRanks[0]).length;
    detailedCategory = overcards === 2 ? 'High Card (Two Overcards)' : 'High Card';
    subType = overcards === 2 ? 'two_overcards' : 'high_card';
    strengthTier = 'weak';
  }

  return {
    ...best,
    detailedCategory,
    subType,
    strengthTier,
    usesHeroCount,
    boardPlays,
    isSharedBoardTwoPair,
    isCounterfeitedTwoPair,
    isTopPairTopKicker,
    kickerRank,
    boardOnlyNote
  };
}

/**
 * Analyzes Hero's draws and exact outs on flop (3 board cards) or turn (4 board cards).
 * Accounts for overlapping outs, dirty outs, backdoor draws, and overcards.
 */
export function analyzeDraws(holeCards, board) {
  if (!board || board.length < 3 || board.length >= 5) {
    return {
      draws: [],
      hasFlushDraw: false,
      hasNutFlushDraw: false,
      hasSecondNutFlushDraw: false,
      isOneCardFlushDraw: false,
      flushHighCardRank: 0,
      flushDrawQuality: 'none',
      hasOESD: false,
      hasDoubleGutshot: false,
      hasGutshot: false,
      hasComboDraw: false,
      hasStrongComboDraw: false,
      backdoorFlush: false,
      backdoorStraight: false,
      overcardCount: 0,
      totalOuts: 0,
      cleanOuts: 0,
      dirtyOuts: 0,
      outCards: [],
      dirtyOutCards: [],
      drawCautions: [],
      nextCardProb: 0,
      byRiverProb: 0,
      cleanNextCardProb: 0,
      cleanByRiverProb: 0,
      ruleOf4Or2Approx: 0,
      unseenCount: 52 - (holeCards.length + (board ? board.length : 0))
    };
  }

  const knownCodes = new Set([...holeCards, ...board].map((c) => c.code));
  const unseen = FULL_DECK.filter((c) => !knownCodes.has(c.code));
  const currentBest = evaluateBestHand([...holeCards, ...board]);
  const boardTex = analyzeBoardTexture(board);
  const all = [...holeCards, ...board];

  // 1. Flush draw detection (distinguishing 2-card flush draws vs 1-card flush draws on monotone boards)
  let flushDrawSuit = null;
  let hasNutFlushDraw = false;
  let hasSecondNutFlushDraw = false;
  let isOneCardFlushDraw = false;
  let flushHighCardRank = 0;
  let flushDrawQuality = 'none';
  let backdoorFlush = false;
  for (const s of SUITS) {
    const heroInSuit = holeCards.filter((c) => c.suit === s).sort((a, b) => b.rank - a.rank);
    const totalInSuit = all.filter((c) => c.suit === s);
    if (totalInSuit.length === 4 && heroInSuit.length >= 1 && currentBest.category < 5) {
      flushDrawSuit = s;
      isOneCardFlushDraw = heroInSuit.length === 1;
      flushHighCardRank = heroInSuit[0].rank;
      const boardRanksInSuit = new Set(board.filter((c) => c.suit === s).map((c) => c.rank));
      let topNeeded = 14;
      while (boardRanksInSuit.has(topNeeded)) topNeeded--;
      hasNutFlushDraw = heroInSuit.some((c) => c.rank === topNeeded);
      let secondTopNeeded = topNeeded - 1;
      while (boardRanksInSuit.has(secondTopNeeded)) secondTopNeeded--;
      hasSecondNutFlushDraw = !hasNutFlushDraw && heroInSuit.some((c) => c.rank === secondTopNeeded);
      if (hasNutFlushDraw) flushDrawQuality = 'nut';
      else if (isOneCardFlushDraw) flushDrawQuality = hasSecondNutFlushDraw ? 'second_nut_one_card' : flushHighCardRank >= 12 ? 'medium' : 'weak_one_card';
      else flushDrawQuality = flushHighCardRank >= 12 ? 'high' : 'medium';
    } else if (board.length === 3 && totalInSuit.length === 3 && heroInSuit.length >= 1 && currentBest.category < 5) {
      backdoorFlush = true;
    }
  }
  const hasFlushDraw = flushDrawSuit !== null;

  // 2. Straight draw detection by testing every rank 2..14
  const straightOutRanks = new Set();
  const boardStraightRanks = new Set();

  if (currentBest.category < 4) {
    // Ranks that complete a straight for Hero (using at least one hero card)
    for (let testRank = 2; testRank <= 14; testRank++) {
      const heroWithTest = new Set([...all.map((c) => c.rank), testRank]);
      const boardWithTest = new Set([...board.map((c) => c.rank), testRank]);
      const heroStraightHigh = highestStraightFromRanks(heroWithTest);
      const boardStraightHigh = highestStraightFromRanks(boardWithTest);
      if (heroStraightHigh > 0 && heroStraightHigh > boardStraightHigh) {
        straightOutRanks.add(testRank);
      } else if (boardStraightHigh > 0) {
        boardStraightRanks.add(testRank);
      }
    }
  }

  let hasOESD = false;
  let hasDoubleGutshot = false;
  let hasGutshot = false;

  if (straightOutRanks.size >= 2) {
    // Distinguish OESD (2 ranks separated by 4, e.g. 6 and J for 7-8-9-T) vs Double-Gutshot (2+ ranks not forming a simple open-ender)
    const rankList = [...straightOutRanks].sort((a, b) => a - b);
    let foundOpenEnd = false;
    for (let i = 0; i < rankList.length; i++) {
      for (let j = i + 1; j < rankList.length; j++) {
        const diff = rankList[j] - rankList[i];
        if (diff === 5 || (rankList[i] === 6 && rankList[j] === 14)) {
          // OESD: e.g. 7-8-9-T needs 6 and J (11 - 6 = 5), or 2-3-4-5 needs A(1) and 6
          foundOpenEnd = true;
        }
      }
    }
    if (foundOpenEnd && rankList.length === 2) {
      hasOESD = true;
    } else if (rankList.length >= 2) {
      hasDoubleGutshot = true;
    }
  } else if (straightOutRanks.size === 1) {
    hasGutshot = true;
  }

  // Backdoor straight draw on flop
  let backdoorStraight = false;
  if (board.length === 3 && currentBest.category < 4 && !hasOESD && !hasDoubleGutshot && !hasGutshot) {
    const heroRanks = new Set(all.map((c) => c.rank));
    const ext = heroRanks.has(14) ? new Set([...heroRanks, 1]) : heroRanks;
    for (let start = 1; start <= 10; start++) {
      let count = 0;
      let heroContrib = 0;
      for (let r = start; r <= start + 4; r++) {
        if (ext.has(r)) {
          count++;
          if (holeCards.some((c) => c.rank === r || (r === 1 && c.rank === 14))) {
            heroContrib++;
          }
        }
      }
      if (count >= 3 && heroContrib >= 1) {
        backdoorStraight = true;
        break;
      }
    }
  }

  // Overcards (only count if Hero has High Card or lower than top pair)
  const boardHigh = Math.max(...board.map((c) => c.rank));
  const overcardCount =
    currentBest.category === 0
      ? holeCards.filter((c) => c.rank > boardHigh).length
      : 0;

  // 3. Exact union of draw outs (no double counting!) + dirty out classification
  const outCards = [];
  const dirtyOutCards = [];
  const outSet = new Set();

  for (const card of unseen) {
    let improvesToFlush = false;
    let improvesToStraight = false;

    if (hasFlushDraw && card.suit === flushDrawSuit) {
      improvesToFlush = true;
    }
    if (straightOutRanks.has(card.rank)) {
      improvesToStraight = true;
    }

    if (!improvesToFlush && !improvesToStraight) continue;
    if (outSet.has(card.code)) continue;
    outSet.add(card.code);

    // Check whether this out is "dirty"
    let dirtyReason = null;
    const nextBoard = [...board, card];
    const nextTex = analyzeBoardTexture(nextBoard);

    if (improvesToFlush) {
      if (nextTex.isPaired) {
        dirtyReason = 'Pairs the board (full house danger)';
      } else if (isOneCardFlushDraw && !hasNutFlushDraw) {
        dirtyReason =
          flushDrawQuality === 'weak_one_card'
            ? 'Low one-card flush on a 4-flush board (loses to existing flushes and any single higher flush card)'
            : 'Four-to-a-flush board risks a higher single-card flush or existing made flush';
      }
    } else if (improvesToStraight) {
      if (boardTex.flushPossible) {
        dirtyReason = 'A flush is already possible on this board (straight can already be drawing dead)';
      } else if (nextTex.flushPossible && !boardTex.flushPossible) {
        dirtyReason = 'Completes a possible flush for opponents';
      } else if (nextTex.isPaired) {
        dirtyReason = 'Pairs the board (full house danger)';
      } else {
        const nextHeroBest = evaluateBestHand([...holeCards, ...nextBoard]);
        const straightHi = nextHeroBest.tiebreakers[0];
        if (nextTex.fourToStraight && straightHi <= Math.max(...nextBoard.map((c) => c.rank))) {
          dirtyReason = 'Lower end of a straight';
        }
      }
    }

    outCards.push({ card, improvesToFlush, improvesToStraight, dirtyReason });
    if (dirtyReason) {
      dirtyOutCards.push({ card, reason: dirtyReason });
    }
  }

  const totalOuts = outCards.length;
  const dirtyOuts = dirtyOutCards.length;
  // Exact integer clean outs (uncontested, non-flagged outs — never an arbitrary fractional discount!)
  const cleanOuts = Math.max(0, totalOuts - dirtyOuts);

  const unseenCount = unseen.length;
  const nextCardProb = totalOuts / unseenCount;
  const byRiverProb =
    board.length === 3
      ? 1 - ((unseenCount - totalOuts) / unseenCount) * ((unseenCount - 1 - totalOuts) / (unseenCount - 1))
      : nextCardProb;

  const cleanNextCardProb = cleanOuts / unseenCount;
  const cleanByRiverProb =
    board.length === 3
      ? 1 - ((unseenCount - cleanOuts) / unseenCount) * ((unseenCount - 1 - cleanOuts) / (unseenCount - 1))
      : cleanNextCardProb;

  const ruleOf4Or2Approx = Math.min(1, (board.length === 3 ? totalOuts * 4 : totalOuts * 2) / 100);

  const drawCautions = [];
  if (isOneCardFlushDraw && !hasNutFlushDraw) {
    drawCautions.push(`One-card ${RANK_CHARS[flushHighCardRank]}-high flush draw on a 3-flush board: an opponent may already hold a completed flush, and any higher single card in that suit beats your flush.`);
  }
  if ((hasOESD || hasDoubleGutshot || hasGutshot) && boardTex.flushPossible) {
    drawCautions.push('A flush is already possible on the board, so completing your straight can still lose to a made flush.');
  }
  if (dirtyOutCards.some((d) => d.reason.includes('Pairs the board'))) {
    drawCautions.push('Some outs pair the board and create full-house danger.');
  }

  const draws = [];
  if (hasNutFlushDraw) draws.push(isOneCardFlushDraw ? 'Nut Flush Draw (1-Card)' : 'Nut Flush Draw');
  else if (hasFlushDraw) draws.push(isOneCardFlushDraw ? `${RANK_CHARS[flushHighCardRank]}-High 1-Card Flush Draw` : 'Flush Draw');
  if (hasOESD) draws.push('Open-Ended Straight Draw');
  else if (hasDoubleGutshot) draws.push('Double-Gutshot Straight Draw');
  else if (hasGutshot) draws.push('Gutshot Straight Draw');
  if (backdoorFlush && !hasFlushDraw) draws.push('Backdoor Flush Draw');
  if (backdoorStraight && !hasOESD && !hasDoubleGutshot && !hasGutshot) draws.push('Backdoor Straight Draw');
  if (overcardCount === 2) draws.push('Two Overcards');
  else if (overcardCount === 1) draws.push('One Overcard');

  const hasComboDraw = hasFlushDraw && (hasOESD || hasDoubleGutshot || hasGutshot);
  const hasStrongComboDraw = hasComboDraw && (hasNutFlushDraw || (!isOneCardFlushDraw && flushDrawQuality !== 'weak_one_card'));

  return {
    draws,
    hasFlushDraw,
    hasNutFlushDraw,
    hasSecondNutFlushDraw,
    isOneCardFlushDraw,
    flushHighCardRank,
    flushDrawQuality,
    hasOESD,
    hasDoubleGutshot,
    hasGutshot,
    hasComboDraw,
    hasStrongComboDraw,
    backdoorFlush,
    backdoorStraight,
    overcardCount,
    totalOuts,
    cleanOuts,
    dirtyOuts,
    outCards,
    dirtyOutCards,
    drawCautions,
    nextCardProb,
    byRiverProb,
    cleanNextCardProb,
    cleanByRiverProb,
    ruleOf4Or2Approx,
    unseenCount
  };
}

function highestStraightFromRanks(rankSet) {
  const ext = rankSet.has(14) ? new Set([...rankSet, 1]) : rankSet;
  for (let high = 14; high >= 5; high--) {
    let ok = true;
    for (let r = high; r >= high - 4; r--) {
      if (!ext.has(r)) {
        ok = false;
        break;
      }
    }
    if (ok) return high;
  }
  return 0;
}
