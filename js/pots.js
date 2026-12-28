/**
 * Main pot, side pot, split pot, and odd-chip distribution logic.
 * Guarantees strict chip conservation across all all-in and folded scenarios.
 */

import { evaluateBestHand } from './evaluator.js';

/**
 * Computes main pot, side pots, and any uncalled bet excess when a single player
 * contributed more than every other player in the hand.
 * Folded players' chips stay in contested pots, while only non-folded players are eligible to win.
 */
export function calculateSidePots(players) {
  const contributors = players.filter((p) => p.totalBet > 0);
  if (contributors.length === 0) return [];

  // Unique positive contribution levels
  const levels = [...new Set(contributors.map((p) => p.totalBet))].sort((a, b) => a - b);

  const rawPots = [];
  let prevLevel = 0;

  for (const level of levels) {
    const slice = level - prevLevel;
    if (slice <= 0) continue;

    let amount = 0;
    const eligibleIds = [];
    let contributorCountAtLevel = 0;

    for (const p of contributors) {
      if (p.totalBet >= level) {
        amount += slice;
        contributorCountAtLevel++;
        if (!p.folded) {
          eligibleIds.push(p.seat);
        }
      }
    }

    // Skip single-contributor uncalled excess from contested pots (handled as uncalled return)
    if (amount > 0 && contributorCountAtLevel >= 2) {
      rawPots.push({ amount, eligibleSeats: eligibleIds });
    } else if (amount > 0 && contributorCountAtLevel === 1 && contributors.length === 1) {
      // Edge case: only a single contributor exists (e.g., walk in blinds)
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
 * Computes any uncalled excess (when one player has strictly more totalBet than
 * every other player in the hand).
 */
export function calculateUncalledExcess(players) {
  const contributors = players.filter((p) => p.totalBet > 0);
  if (contributors.length < 2) return null;
  const sorted = contributors.slice().sort((a, b) => b.totalBet - a.totalBet);
  const excess = sorted[0].totalBet - sorted[1].totalBet;
  if (excess <= 0) return null;
  return { seat: sorted[0].seat, amount: excess };
}

/**
 * Resolves showdown across main pot and any side pots.
 * Any uncalled excess is returned separately to its owner rather than inflated into the contested pot.
 * Odd chips from uneven splits are awarded clockwise starting left of the dealer button.
 */
export function resolveShowdown(players, board, buttonSeat) {
  const uncalled = calculateUncalledExcess(players);
  const adjustedPlayers = uncalled
    ? players.map((p) => (p.seat === uncalled.seat ? { ...p, totalBet: p.totalBet - uncalled.amount } : p))
    : players;

  const pots = calculateSidePots(adjustedPlayers);
  const nonFolded = adjustedPlayers.filter((p) => !p.folded && p.holeCards.length === 2);

  const basePayouts = {};
  if (uncalled) {
    basePayouts[uncalled.seat] = (basePayouts[uncalled.seat] || 0) + uncalled.amount;
  }

  // If everyone else folded, award entire contested pot without requiring 5 board cards
  if (nonFolded.length === 1) {
    const winner = nonFolded[0];
    const contestedAmount = pots.reduce((sum, pot) => sum + pot.amount, 0);
    basePayouts[winner.seat] = (basePayouts[winner.seat] || 0) + contestedAmount;
    return {
      pots,
      uncalledReturn: uncalled,
      contestedPot: contestedAmount,
      evaluations: {},
      payouts: basePayouts,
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

  const payouts = { ...basePayouts };
  const potResults = [];
  const totalSeats = players.length;
  let contestedPot = 0;

  for (const pot of pots) {
    contestedPot += pot.amount;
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
    uncalledReturn: uncalled,
    contestedPot,
    evaluations,
    payouts,
    potResults,
    uncontested: false
  };
}
