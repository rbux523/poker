/**
 * Main pot, side pot, split pot, and odd-chip distribution logic.
 * Guarantees strict chip conservation across all all-in and folded scenarios.
 */

import { evaluateBestHand } from './evaluator.js';

/**
 * Computes main pot and all side pots from players' totalBet contributions.
 * Folded players' chips stay in pots, but only non-folded players are eligible to win.
 */
export function calculateSidePots(players) {
  const contributors = players.filter((p) => p.totalBet > 0);
  if (contributors.length === 0) return [];

  // Unique positive contribution levels from active (non-folded) or all-in players
  const levels = [...new Set(contributors.map((p) => p.totalBet))].sort((a, b) => a - b);

  const rawPots = [];
  let prevLevel = 0;

  for (const level of levels) {
    const slice = level - prevLevel;
    if (slice <= 0) continue;

    let amount = 0;
    const eligibleIds = [];

    for (const p of contributors) {
      if (p.totalBet >= level) {
        amount += slice;
        if (!p.folded) {
          eligibleIds.push(p.seat);
        }
      }
    }

    if (amount > 0) {
      rawPots.push({ amount, eligibleSeats: eligibleIds });
    }
    prevLevel = level;
  }

  // Merge adjacent pots with identical eligible seat lists
  const merged = [];
  for (const pot of rawPots) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.eligibleSeats.length === pot.eligibleSeats.length &&
      prev.eligibleSeats.every((s, idx) => s === pot.eligibleSeats[idx])
    ) {
      prev.amount += pot.amount;
    } else {
      merged.push({ ...pot });
    }
  }

  return merged.map((pot, idx) => ({
    name: idx === 0 ? 'Main Pot' : `Side Pot ${idx}`,
    amount: pot.amount,
    eligibleSeats: pot.eligibleSeats
  }));
}

/**
 * Resolves showdown across main pot and any side pots.
 * Odd chips from uneven splits are awarded clockwise starting left of the dealer button.
 */
export function resolveShowdown(players, board, buttonSeat) {
  const pots = calculateSidePots(players);
  const nonFolded = players.filter((p) => !p.folded && p.holeCards.length === 2);

  // If everyone else folded, award entire pot without requiring 5 board cards
  if (nonFolded.length === 1) {
    const winner = nonFolded[0];
    const totalAmount = pots.reduce((sum, pot) => sum + pot.amount, 0);
    return {
      pots,
      evaluations: {},
      payouts: { [winner.seat]: totalAmount },
      potResults: pots.map((pot) => ({
        name: pot.name,
        amount: pot.amount,
        winnerSeats: [winner.seat],
        winningLabel: 'Uncontested pot (all opponents folded)'
      })),
      uncontested: true
    };
  }

  const evaluations = {};
  for (const p of nonFolded) {
    evaluations[p.seat] = evaluateBestHand([...p.holeCards, ...board]);
  }

  const payouts = {};
  const potResults = [];
  const totalSeats = players.length;

  for (const pot of pots) {
    const eligible = pot.eligibleSeats.filter((seat) => evaluations[seat]);
    if (eligible.length === 0) continue;

    let bestScore = -1;
    let winners = [];
    for (const seat of eligible) {
      const score = evaluations[seat].score;
      if (score > bestScore) {
        bestScore = score;
        winners = [seat];
      } else if (score === bestScore) {
        winners.push(seat);
      }
    }

    // Order winners clockwise from left of button for odd-chip rule
    winners.sort((a, b) => {
      const distA = (a - buttonSeat - 1 + totalSeats * 2) % totalSeats;
      const distB = (b - buttonSeat - 1 + totalSeats * 2) % totalSeats;
      return distA - distB;
    });

    const baseShare = Math.floor(pot.amount / winners.length);
    let remainder = pot.amount - baseShare * winners.length;

    for (const seat of winners) {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder--;
      payouts[seat] = (payouts[seat] || 0) + baseShare + extra;
    }

    potResults.push({
      name: pot.name,
      amount: pot.amount,
      winnerSeats: winners,
      winningLabel: evaluations[winners[0]].label
    });
  }

  return {
    pots,
    evaluations,
    payouts,
    potResults,
    uncontested: false
  };
}
