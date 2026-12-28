/**
 * Deck, card representation, canonical hand helpers, and randomization.
 * Uses crypto.getRandomValues with rejection sampling for unbiased real play,
 * and a deterministic Mulberry32 PRNG when a seed is supplied for tests/debugging.
 */

export const SUITS = ['s', 'h', 'd', 'c'];
export const SUIT_SYMBOLS = { s: '♠', h: '♥', d: '♦', c: '♣' };
export const SUIT_NAMES = { s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' };
export const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
export const RANK_CHARS = {
  2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9',
  10: 'T', 11: 'J', 12: 'Q', 13: 'K', 14: 'A'
};
export const CHAR_TO_RANK = Object.fromEntries(
  Object.entries(RANK_CHARS).map(([k, v]) => [v, Number(k)])
);
export const RANK_LABELS = {
  2: 'Deuce', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven',
  8: 'Eight', 9: 'Nine', 10: 'Ten', 11: 'Jack', 12: 'Queen', 13: 'King', 14: 'Ace'
};
export const RANK_PLURALS = {
  2: 'Deuces', 3: 'Threes', 4: 'Fours', 5: 'Fives', 6: 'Sixes', 7: 'Sevens',
  8: 'Eights', 9: 'Nines', 10: 'Tens', 11: 'Jacks', 12: 'Queens', 13: 'Kings', 14: 'Aces'
};
export const MATRIX_RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2'];

export function createCard(rank, suit) {
  const r = typeof rank === 'string' ? CHAR_TO_RANK[rank.toUpperCase()] : rank;
  const s = suit.toLowerCase();
  if (!RANK_CHARS[r] || !SUIT_SYMBOLS[s]) {
    throw new Error(`Invalid card: ${rank}${suit}`);
  }
  const displayRank = r === 10 ? '10' : RANK_CHARS[r];
  return Object.freeze({
    rank: r,
    suit: s,
    code: `${RANK_CHARS[r]}${s}`,
    label: `${displayRank}${SUIT_SYMBOLS[s]}`,
    id: (r - 2) * 4 + SUITS.indexOf(s),
    color: s === 'h' || s === 'd' ? 'red' : 'black'
  });
}

export function parseCard(code) {
  if (!code || typeof code !== 'string' || code.length !== 2) {
    throw new Error(`Invalid card code: ${code}`);
  }
  return createCard(code[0], code[1]);
}

export function parseCards(codes) {
  if (typeof codes === 'string') {
    return codes.trim().split(/\s+/).filter(Boolean).map(parseCard);
  }
  return codes.map((c) => (typeof c === 'string' ? parseCard(c) : c));
}

export function createDeck() {
  const deck = [];
  for (const r of RANKS) {
    for (const s of SUITS) {
      deck.push(createCard(r, s));
    }
  }
  return deck;
}

/**
 * Mulberry32 seeded PRNG for reproducible tests and debugging.
 */
export function createSeededRng(seed) {
  let state = (Number(seed) >>> 0) || 1;
  return function nextFloat() {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Unbiased random integer in [0, max) using Web Crypto when available
 * (rejection sampling removes modulo bias), or a seeded RNG if provided.
 */
export function randomInt(max, rng = null) {
  if (max <= 1) return 0;
  if (typeof rng === 'function') {
    return Math.floor(rng() * max);
  }
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const limit = Math.floor(0x100000000 / max) * max;
    const buf = new Uint32Array(1);
    let value;
    do {
      globalThis.crypto.getRandomValues(buf);
      value = buf[0];
    } while (value >= limit);
    return value % max;
  }
  return Math.floor(Math.random() * max);
}

export function randomFloat(rng = null) {
  if (typeof rng === 'function') return rng();
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] / 4294967296;
  }
  return Math.random();
}

/**
 * Fisher-Yates shuffle returning a new shuffled array.
 */
export function shuffleDeck(cards = createDeck(), rng = null) {
  const arr = cards.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomInt(i + 1, rng);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function createShuffledDeck(rng = null) {
  return shuffleDeck(createDeck(), rng);
}

/**
 * Returns canonical 2-card notation such as "AA", "AKs", "65s", "A6o", "JTo".
 */
export function getHandNotation(holeCards) {
  if (!holeCards || holeCards.length !== 2) return '';
  const [c1, c2] = holeCards[0].rank >= holeCards[1].rank ? holeCards : [holeCards[1], holeCards[0]];
  const r1 = RANK_CHARS[c1.rank];
  const r2 = RANK_CHARS[c2.rank];
  if (c1.rank === c2.rank) return `${r1}${r2}`;
  return `${r1}${r2}${c1.suit === c2.suit ? 's' : 'o'}`;
}

/**
 * Broad starting-hand category used for statistics and coaching explanations.
 */
export function getStartingHandCategory(holeCards) {
  if (!holeCards || holeCards.length !== 2) return 'Other';
  const [hi, lo] = holeCards[0].rank >= holeCards[1].rank ? holeCards : [holeCards[1], holeCards[0]];
  const suited = hi.suit === lo.suit;
  const gap = hi.rank - lo.rank;

  if (hi.rank === lo.rank) {
    if (hi.rank >= 11) return 'Premium Pairs';
    if (hi.rank >= 7) return 'Medium Pairs';
    return 'Small Pairs';
  }
  if (hi.rank >= 12 && lo.rank >= 11) return 'Premium Broadways';
  if (hi.rank >= 10 && lo.rank >= 10) return suited ? 'Suited Broadways' : 'Offsuit Broadways';
  if (hi.rank === 14 && suited) return 'Suited Aces';
  if (hi.rank === 14 && !suited) return lo.rank >= 10 ? 'Strong Offsuit Aces' : 'Weak Offsuit Aces';
  if (suited && gap === 1 && lo.rank >= 4) return 'Suited Connectors';
  if (suited && gap === 2 && lo.rank >= 5) return 'Suited One-Gappers';
  if (suited && hi.rank >= 12) return 'Suited Kings/Queens';
  return 'Speculative / Weak';
}

export function formatCard(card) {
  if (!card) return '';
  const displayRank = card.rank === 10 ? '10' : RANK_CHARS[card.rank];
  return `${displayRank}${SUIT_SYMBOLS[card.suit]}`;
}

export function formatCards(cards) {
  return (cards || []).map(formatCard).join(' ');
}

/**
 * Formats integer cents as clean USD currency (e.g., 5 -> "$0.05", 1000 -> "$10.00").
 */
export function formatMoney(cents, { signed = false, compactChip = false } = {}) {
  const raw = Math.round(Number(cents) || 0);
  const abs = Math.abs(raw);
  const sign = raw < 0 ? '-' : signed && raw > 0 ? '+' : '';
  if (compactChip) {
    if (abs < 100) return `${sign}${abs}¢`;
    return abs % 100 === 0 ? `${sign}$${abs / 100}` : `${sign}$${(abs / 100).toFixed(2)}`;
  }
  return `${sign}$${(abs / 100).toFixed(2)}`;
}

/**
 * Generates concrete two-card combos matching a canonical hand notation (e.g. "65s", "44", "A6o")
 * excluding any dead card codes.
 */
export function getCombosForNotation(notation, deadCodes = new Set()) {
  const combos = [];
  const r1 = CHAR_TO_RANK[notation[0]];
  const r2 = CHAR_TO_RANK[notation[1]];
  const type = notation[2] || '';
  if (!r1 || !r2) return combos;

  if (r1 === r2) {
    for (let i = 0; i < SUITS.length; i++) {
      for (let j = i + 1; j < SUITS.length; j++) {
        const c1 = createCard(r1, SUITS[i]);
        const c2 = createCard(r2, SUITS[j]);
        if (!deadCodes.has(c1.code) && !deadCodes.has(c2.code)) {
          combos.push([c1, c2]);
        }
      }
    }
  } else if (type === 's') {
    for (const s of SUITS) {
      const c1 = createCard(r1, s);
      const c2 = createCard(r2, s);
      if (!deadCodes.has(c1.code) && !deadCodes.has(c2.code)) {
        combos.push([c1, c2]);
      }
    }
  } else {
    for (const s1 of SUITS) {
      for (const s2 of SUITS) {
        if (s1 === s2) continue;
        const c1 = createCard(r1, s1);
        const c2 = createCard(r2, s2);
        if (!deadCodes.has(c1.code) && !deadCodes.has(c2.code)) {
          combos.push([c1, c2]);
        }
      }
    }
  }
  return combos;
}
