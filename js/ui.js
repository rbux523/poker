/**
 * Rendering helpers for playing cards, poker table seats, post-hand reviews,
 * trainers, statistics dashboard, interactive 13x13 reference charts, and settings modal.
 */

import { RANK_CHARS, SUIT_SYMBOLS, formatCards, formatMoney } from './deck.js';
import { calculateSidePots } from './pots.js';
import { summarizeStats } from './stats.js';
import { TRAIT_METADATA, TABLE_PRESETS } from './opponents.js';
import {
  CHART_SCENARIOS,
  buildMatrixForScenario,
  HAND_RANKINGS_REF,
  DRAWING_ODDS_REF,
  POT_ODDS_REF,
  POSTFLOP_GUIDELINES_REF,
  GLOSSARY_REF,
  getReferenceSources
} from './reference.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Breaks an integer-cent amount into home-game chip denominations relative to smallBlind:
 * Default (SB = 5¢): Red = 5¢, Blue = 10¢, Green = 25¢, Yellow = 50¢, Black = $1.00
 * (scales cleanly via standard 1 : 2 : 5 : 10 : 20 casino ratios for custom blinds).
 */
export function getChipDenominations(smallBlind = 5) {
  const unit = Math.max(1, Math.round(Number(smallBlind) || 5));
  return [
    { color: 'black', value: unit * 20, label: 'Black' },
    { color: 'yellow', value: unit * 10, label: 'Yellow' },
    { color: 'green', value: unit * 5, label: 'Green' },
    { color: 'blue', value: unit * 2, label: 'Blue' },
    { color: 'red', value: unit * 1, label: 'Red' }
  ];
}

export function breakdownChips(amount, smallBlind = 5) {
  const denoms = getChipDenominations(smallBlind);
  const unit = denoms[denoms.length - 1].value;
  let rem = Math.max(0, Math.round(Number(amount) || 0));
  const stacks = [];
  for (const d of denoms) {
    const count = Math.floor(rem / d.value);
    if (count > 0) {
      stacks.push({ ...d, count });
      rem -= count * d.value;
    }
  }
  if (rem > 0) {
    const existingRed = stacks.find((s) => s.color === 'red');
    if (existingRed) existingRed.count += 1;
    else stacks.push({ color: 'red', value: unit, label: 'Red', count: 1 });
  }
  return stacks;
}

/**
 * Accumulates the actual physical chips played across a list of actions
 * (e.g., SB 1 Red (5¢) + BB 1 Blue (10¢) + 2 limps of 1 Blue (10¢) each = 3 Blue + 1 Red,
 * rather than making change into 1 Green + 1 Blue).
 */
export function collectPlayedChips(actions = [], smallBlind = 5, targetPot = null) {
  const order = getChipDenominations(smallBlind).map((d) => ({ ...d, count: 0 }));
  const unit = order[order.length - 1].value;
  const byColor = Object.fromEntries(order.map((d) => [d.color, d]));

  let netTotal = 0;
  for (const act of actions) {
    if (!act) continue;
    if (act.type === 'uncalled_return' && act.returnedAmount > 0) {
      netTotal -= act.returnedAmount;
      for (const piece of breakdownChips(act.returnedAmount, unit)) {
        if (byColor[piece.color]) {
          byColor[piece.color].count = Math.max(0, byColor[piece.color].count - piece.count);
        }
      }
      continue;
    }
    if (!act.amount || act.amount <= 0) continue;
    netTotal += act.amount;
    for (const piece of breakdownChips(act.amount, unit)) {
      if (byColor[piece.color]) {
        byColor[piece.color].count += piece.count;
      }
    }
  }
  const active = order.filter((d) => d.count > 0);
  const chipSum = active.reduce((acc, d) => acc + d.count * d.value, 0);
  const expected = targetPot !== null ? targetPot : Math.max(0, netTotal);
  if (expected > 0 && chipSum !== expected) {
    return breakdownChips(expected, unit);
  }
  return active;
}

/**
 * Renders tactile stacked chip columns from explicit per-color chip counts.
 */
export function renderChipCountsHtml(stacks, { compact = false, maxPerCol = 6, maxColsPerColor = 3 } = {}) {
  if (!stacks || stacks.length === 0) return '';
  const cols = [];
  for (const s of stacks) {
    let remaining = Math.min(s.count, maxPerCol * maxColsPerColor);
    while (remaining > 0) {
      const h = Math.min(remaining, maxPerCol);
      remaining -= h;
      const discs = [];
      for (let i = 0; i < h; i++) {
        discs.push(`<span class="chip-disc chip-${s.color}"></span>`);
      }
      cols.push(`<span class="chip-col" title="${s.count}× ${s.label} (${formatMoney(s.value)})">${discs.join('')}</span>`);
    }
  }
  return `<div class="chip-stack${compact ? ' compact' : ''}">${cols.join('')}</div>`;
}

/**
 * Renders tactile stacked chip columns for a single chip amount.
 */
export function renderChipStackHtml(amount, smallBlind = 5, { compact = false, maxPerCol = 6 } = {}) {
  if (!amount || amount <= 0) return '';
  return renderChipCountsHtml(breakdownChips(amount, smallBlind), { compact, maxPerCol });
}

/**
 * Renders the pot using the actual chips pushed in across all actions so far.
 */
export function renderPotChipsHtml(state, { compact = false, maxPerCol = 6 } = {}) {
  if (!state || !state.pot || state.pot <= 0) return '';
  const played = collectPlayedChips(state.actions || [], state.smallBlind, state.pot);
  if (played.length === 0) {
    return renderChipStackHtml(state.pot, state.smallBlind, { compact, maxPerCol });
  }
  return renderChipCountsHtml(played, { compact, maxPerCol, maxColsPerColor: 3 });
}

export function renderChipLegend(container, smallBlind = 5) {
  if (!container) return;
  const items = getChipDenominations(smallBlind).slice().reverse();
  container.innerHTML = items
    .map(
      (i) =>
        `<span class="chip-legend-item"><span class="chip-dot chip-${i.color}"></span>${formatMoney(i.value, { compactChip: true })}</span>`
    )
    .join('');
}

export function renderCardHtml(card, { size = '', hidden = false, animate = false } = {}) {
  const classes = ['playing-card', size, animate ? 'deal-anim' : ''];
  if (hidden || !card) {
    classes.push('back');
    return `<div class="${classes.filter(Boolean).join(' ')}" aria-label="Face-down card"></div>`;
  }
  classes.push(card.color);
  const isTen = card.rank === 10;
  const rank = isTen ? '10' : RANK_CHARS[card.rank];
  const suit = SUIT_SYMBOLS[card.suit];
  return `
    <div class="${classes.filter(Boolean).join(' ')}" aria-label="${escapeHtml(rank + suit)}">
      <div class="card-corner">
        <span class="card-rank${isTen ? ' is-ten' : ''}">${rank}</span>
        <span class="card-suit-sm">${suit}</span>
      </div>
      <span class="card-suit-lg">${suit}</span>
    </div>
  `;
}

/**
 * Renders all 7 seats around the poker table.
 */
export function renderTableSeats(container, state, { revealShowdownCards = false, revealedOpponents = false } = {}) {
  const winners = new Set();
  if (state.showdown?.payouts) {
    for (const [seat, amt] of Object.entries(state.showdown.payouts)) {
      if (amt > 0) winners.add(Number(seat));
    }
  }

  container.innerHTML = state.players
    .map((p) => {
      const isActing = !state.handComplete && state.actorSeat === p.seat;
      const isWinner = state.handComplete && winners.has(p.seat);
      const seatClasses = [
        'seat',
        p.isHuman ? 'is-hero' : '',
        isActing ? 'is-acting' : '',
        p.folded ? 'is-folded' : '',
        isWinner ? 'is-winner' : ''
      ]
        .filter(Boolean)
        .join(' ');

      const showCards =
        p.isHuman ||
        (revealShowdownCards && !p.folded && state.showdown && !state.showdown.uncontested) ||
        (revealedOpponents && p.holeCards.length === 2);

      const cardSize = p.isHuman ? '' : 'sm';
      const cardsHtml = p.holeCards.length
        ? p.holeCards.map((c) => renderCardHtml(c, { size: cardSize, hidden: !showCards })).join('')
        : '';

      const posClass =
        p.position === 'BTN' || p.position === 'BTN/SB'
          ? 'is-btn'
          : p.position === 'SB' || p.position === 'BB'
            ? 'is-blind'
            : '';

      const actionBadge = p.lastAction
        ? `<div class="seat-action-badge act-${escapeHtml(p.lastAction.type)}">${escapeHtml(p.lastAction.label)}</div>`
        : '';

      const dealerPuck = state.buttonSeat === p.seat ? '<div class="dealer-puck" title="Dealer Button">D</div>' : '';
      const avatarHtml = p.avatar
        ? `<img class="seat-avatar" src="${escapeHtml(p.avatar)}" alt="${escapeHtml(p.name)}" decoding="async">`
        : '';
      const seatStreetActions = (state.actions || []).filter(
        (a) => a.street === state.street && a.seat === p.seat && a.amount > 0
      );
      const seatChips = seatStreetActions.length
        ? collectPlayedChips(seatStreetActions, state.smallBlind)
        : breakdownChips(p.currentBet, state.smallBlind);
      const betChipsHtml =
        p.currentBet > 0
          ? `<div class="seat-bet-chips" aria-label="${escapeHtml(p.name)} bet ${formatMoney(p.currentBet)}">
               ${renderChipCountsHtml(seatChips, { compact: true, maxPerCol: 5, maxColsPerColor: 2 })}
               <span class="seat-bet-amt">${formatMoney(p.currentBet)}</span>
             </div>`
          : '';

      return `
        <div class="${seatClasses}" data-seat="${p.seat}">
          <div class="seat-cards">${cardsHtml}</div>
          <div class="seat-card">
            ${dealerPuck}
            <div class="seat-row">
              ${avatarHtml}
              <div class="seat-info">
                <div class="seat-top">
                  <span class="seat-name">${escapeHtml(p.name)}</span>
                  <span class="seat-pos ${posClass}">${escapeHtml(p.position)}</span>
                </div>
                <div class="seat-meta">
                  <span class="seat-stack">${formatMoney(p.stack)}</span>
                  <span class="seat-style">${escapeHtml(p.isHuman ? (p.characterName || 'You') : p.archetype)}</span>
                </div>
              </div>
            </div>
            ${actionBadge}
          </div>
          ${betChipsHtml}
        </div>
      `;
    })
    .join('');
}

/**
 * Renders the 5 community card slots (supporting staged flop reveal animation!).
 */
export function renderBoardCards(container, board, visibleCount = board.length, newlyRevealedIndex = -1) {
  const slots = [];
  for (let i = 0; i < 5; i++) {
    if (i < visibleCount && board[i]) {
      slots.push(renderCardHtml(board[i], { animate: i === newlyRevealedIndex }));
    } else {
      slots.push('<div class="card-slot-empty" aria-hidden="true"></div>');
    }
  }
  container.innerHTML = slots.join('');
}

export function renderSidePots(container, state) {
  const hasAllIn = state.players.some((p) => !p.folded && p.allIn);
  if (!hasAllIn) {
    container.innerHTML = '';
    return;
  }
  const pots = calculateSidePots(state.players);
  if (pots.length <= 1) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = pots
    .map((p) => `<span class="side-pot-chip">${escapeHtml(p.name)}: ${formatMoney(p.amount)}</span>`)
    .join('');
}

/**
 * Renders the ESPN/WSOP-style TV Broadcast Odds breakdown for a completed hand's
 * decision point (strictly post-hand reveal; never used to grade coaching).
 */
export function renderBroadcastOddsHtml(broadcast) {
  if (!broadcast || !broadcast.players?.length) return '';
  const maxEq = Math.max(...broadcast.players.map((p) => p.equityPct));
  const methodLabel = broadcast.exact
    ? `Exact (${broadcast.samples.toLocaleString()} runout${broadcast.samples === 1 ? '' : 's'})`
    : `~${broadcast.samples.toLocaleString()} runouts`;

  const rowsHtml = broadcast.players
    .map((p) => {
      const isLeader = p.equityPct === maxEq && maxEq > 0;
      const cardsHtml = (p.holeCards || []).map((c) => renderCardHtml(c, { size: 'xs' })).join('');
      const metaBits = [p.position, p.foldedLater ? 'folded later' : ''].filter(Boolean).join(' · ');
      const tieTip = p.tiePct >= 0.5 ? `Win ${p.winPct}% · Tie ${p.tiePct}%` : `Win ${p.winPct}%`;
      return `
        <div class="broadcast-row ${p.isHuman ? 'is-hero' : ''} ${isLeader ? 'is-leader' : ''}" title="${escapeHtml(tieTip)}">
          <div class="broadcast-who">
            <span class="broadcast-name">${escapeHtml(p.name)}</span>
            <span class="broadcast-meta">${escapeHtml(metaBits)}</span>
          </div>
          <div class="broadcast-cards">${cardsHtml}</div>
          <div class="broadcast-bar-track" aria-hidden="true">
            <div class="broadcast-bar-fill" style="width:${Math.max(2, Math.min(100, p.equityPct))}%;"></div>
          </div>
          <span class="broadcast-pct">${p.equityPct.toFixed(1)}%</span>
        </div>`;
    })
    .join('');

  return `
    <div class="broadcast-header">
      <span class="broadcast-title">TV Broadcast Odds · ${escapeHtml(methodLabel)}</span>
      <span class="broadcast-note">Actual cards revealed post-hand (not used for coaching grade)</span>
    </div>
    <div class="broadcast-rows">${rowsHtml}</div>
  `;
}

/**
 * Renders chronological post-hand coaching review (Section 9 & 10).
 */
export function renderDecisionCardHtml(review, { showActualEquityNote = null, broadcastOdds = null, showBroadcastSlot = false } = {}) {
  const grade = review.assessment;
  const meta = review.assessmentMeta;
  const heroCardsHtml = (review.heroCards || []).map((c) => renderCardHtml(c, { size: 'sm' })).join('');
  const boardHtml = (review.board || []).length
    ? review.board.map((c) => renderCardHtml(c, { size: 'sm' })).join('')
    : '<span style="color:var(--text-dim);font-size:12px;">Preflop (no community cards)</span>';

  const mathChips = [];
  mathChips.push(`<span class="math-chip">Position: <strong>${escapeHtml(review.heroPosition)}</strong></span>`);
  mathChips.push(`<span class="math-chip">Pot: <strong>${formatMoney(review.pot)}</strong></span>`);
  const effectiveCallDisplay = review.stats?.potOdds?.toCall ?? review.toCall;
  if (effectiveCallDisplay > 0) {
    mathChips.push(`<span class="math-chip">To Call: <strong>${formatMoney(effectiveCallDisplay)}</strong></span>`);
    if (review.stats?.originalBetPct > 0 && review.street !== 'preflop') {
      const priorTitle = review.stats.potBeforeOriginalBet
        ? `Original bet relative to ${formatMoney(review.stats.potBeforeOriginalBet)} pot before the bet (excluding subsequent calls)`
        : 'Bet size relative to pot immediately before the bet';
      mathChips.push(`<span class="math-chip" title="${escapeHtml(priorTitle)}">Bet Size: <strong>${review.stats.originalBetPct}% pot</strong></span>`);
    }
    if (review.stats?.potOdds) {
      mathChips.push(`<span class="math-chip">Pot Odds: <strong>${review.stats.potOdds.ratioLabel}</strong> (Need <strong>${review.stats.potOdds.requiredEquityPct}%</strong>)</span>`);
    }
  }
  if (review.stats?.spr !== undefined && review.street !== 'preflop') {
    mathChips.push(`<span class="math-chip">SPR: <strong>${review.stats.spr}</strong></span>`);
  }
  if (review.stats?.effectiveStackBB !== undefined) {
    mathChips.push(`<span class="math-chip">Effective Stack: <strong>${review.stats.effectiveStackBB} BB</strong></span>`);
  }
  if (review.madeHand) {
    mathChips.push(`<span class="math-chip">Made Hand: <strong>${escapeHtml(review.madeHand)}</strong></span>`);
  }
  if (review.stats?.outs > 0) {
    const dirtyTxt = review.stats.dirtyOuts > 0 ? ` (${review.stats.dirtyOuts} dirty → ${review.stats.cleanOuts} clean)` : '';
    mathChips.push(`<span class="math-chip">Draw Outs: <strong>${review.stats.outs}${dirtyTxt}</strong></span>`);
    mathChips.push(`<span class="math-chip">Next Card: <strong>${review.stats.nextCardProbPct}%</strong>${review.street === 'flop' ? ` · By River: <strong>${review.stats.byRiverProbPct}%</strong> (Rule of 4 ≈ ${review.stats.ruleOf4Or2Pct}%)` : ` (Rule of 2 ≈ ${review.stats.ruleOf4Or2Pct}%)`}</span>`);
  }
  if (review.sizingFeedback) {
    const sf = review.sizingFeedback;
    mathChips.push(`<span class="math-chip">Effective Wager: <strong>${formatMoney(sf.effectiveAmount)}</strong> (${sf.effectivePctOfPot}% pot)</span>`);
  }
  if (review.stats?.rangeEquity) {
    const eq = review.stats.rangeEquity;
    const eqTitle = eq.methodology || 'Approximate Monte Carlo equity against action-conditioned opponent ranges from public info only';
    const seTxt = eq.exact ? 'exact vs range' : `±${eq.stdErrorPct ?? 2}% MC, ${eq.iterations || 480} sims`;
    mathChips.push(`<span class="math-chip" title="${escapeHtml(eqTitle)}">Est. Range Equity: <strong>${eq.equityPct}%</strong> <span style="opacity:0.75;">(${seTxt})</span></span>`);
  } else {
    mathChips.push(`<span class="math-chip" data-equity-slot="${review.decisionIndex}">Est. Range Equity: <strong>Calculating…</strong></span>`);
  }
  if (review.stats?.valueBetMetrics) {
    const vb = review.stats.valueBetMetrics;
    mathChips.push(`<span class="math-chip" title="Estimated equity strictly against the subset of opponent hands that would call a ~${Math.round(vb.betFraction * 100)}% pot bet (est. fold rate ${vb.foldProbPct}%)">Eq. vs Calling Range: <strong>${vb.equityWhenCalledPct}%</strong></span>`);
  }

  const altHtml = review.acceptableLabels?.length
    ? `<div class="compare-box"><div class="label">Good Alternatives</div><div class="val">${escapeHtml(review.acceptableLabels.join(', '))}</div></div>`
    : '';
  const marginalHtml = review.marginalLabels?.length
    ? `<div class="compare-box"><div class="label">Marginal Options</div><div class="val" style="color:#ffd479;">${escapeHtml(review.marginalLabels.join(', '))}</div></div>`
    : '';
  const sizingBoxHtml =
    review.sizingFeedback && review.sizingFeedback.verdict !== 'info'
      ? `<div class="compare-box"><div class="label">Bet Sizing</div><div class="val" style="color:${review.sizingFeedback.verdict === 'good' ? 'var(--good)' : '#ffd479'};">${escapeHtml(review.sizingFeedback.label)} (${review.sizingFeedback.effectivePctOfPot}% pot)</div></div>`
      : '';

  const allCautions = [
    ...(review.stats?.dirtyOutNotes || []),
    ...(review.stats?.drawCautions || [])
  ];
  const dirtyListHtml = allCautions.length
    ? `<div style="font-size:12px;color:#ffd479;">Draw & outs cautions: ${escapeHtml(allCautions.join(' · '))}</div>`
    : '';

  const sourcesHtml = (review.sources || [])
    .map(
      (s) =>
        `<a class="source-link" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title)} ↗</a>`
    )
    .join('');

  const broadcastSectionHtml = broadcastOdds
    ? `<div class="broadcast-panel" data-broadcast-slot="${review.decisionIndex}">${renderBroadcastOddsHtml(broadcastOdds)}</div>`
    : showBroadcastSlot
      ? `<div class="broadcast-panel" data-broadcast-slot="${review.decisionIndex}"><div class="broadcast-header"><span class="broadcast-title">TV Broadcast Odds</span><span class="broadcast-note">Calculating exact runout odds…</span></div></div>`
      : '';

  return `
    <article class="decision-card grade-${escapeHtml(grade)}">
      <div class="decision-top">
        <div class="decision-street">
          <span>${escapeHtml(review.street.toUpperCase())}</span>
          <span style="font-weight:500;font-size:13px;color:var(--text-muted);">${escapeHtml(review.situationLabel || '')}</span>
        </div>
        <span class="grade-badge ${escapeHtml(grade)}">${escapeHtml(meta.label)}</span>
      </div>

      <div class="decision-visual-row">
        <div class="mini-cards-group">
          <span class="mini-cards-label">Your Hand</span>
          ${heroCardsHtml}
        </div>
        <div class="mini-cards-group">
          <span class="mini-cards-label">Board</span>
          ${boardHtml}
        </div>
      </div>

      <div class="decision-compare">
        <div class="compare-box">
          <div class="label">Your Decision</div>
          <div class="val">${escapeHtml(review.chosenLabel)}</div>
        </div>
        <div class="compare-box">
          <div class="label">Preferred Baseline</div>
          <div class="val" style="color:var(--brass-bright);">${escapeHtml(review.recommendedLabel)}</div>
        </div>
        ${altHtml}
        ${marginalHtml}
        ${sizingBoxHtml}
      </div>

      <div class="principle-callout">
        <strong>Principle:</strong> ${escapeHtml(review.principle)}
      </div>

      <p class="decision-explanation">${escapeHtml(review.explanation)}</p>
      ${dirtyListHtml}

      <div class="math-grid">${mathChips.join('')}</div>
      ${broadcastSectionHtml}
      ${showActualEquityNote ? `<div style="font-size:12px;color:var(--text-dim);">${escapeHtml(showActualEquityNote)}</div>` : ''}
      ${sourcesHtml ? `<div class="source-links">${sourcesHtml}</div>` : ''}
    </article>
  `;
}

/**
 * Renders the Statistics & Progress Tracking view (Section 11).
 */
export function renderStatsView(container, statsState, scope = 'session') {
  const bucket = scope === 'lifetime' ? statsState.lifetime : statsState.session;
  const s = summarizeStats(bucket);
  const posRows = Object.entries(s.byPosition)
    .map(([pos, d]) => `<tr><td><strong>${escapeHtml(pos)}</strong></td><td class="num">${d.total}</td><td class="num">${d.total ? Math.round((d.accurate / d.total) * 100) : 0}%</td></tr>`)
    .join('');

  const catRows = Object.entries(s.byHandCategory)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([cat, d]) => `<tr><td>${escapeHtml(cat)}</td><td class="num">${d.total}</td><td class="num">${d.total ? Math.round((d.accurate / d.total) * 100) : 0}%</td></tr>`)
    .join('');

  const streetRows = ['preflop', 'flop', 'turn', 'river']
    .map((st) => {
      const d = s.byStreet[st] || { total: 0, accurate: 0 };
      const acc = d.total ? `${Math.round((d.accurate / d.total) * 100)}%` : '—';
      const fold = s.streetFoldPct[st];
      return `<tr><td>${st.toUpperCase()}</td><td class="num">${d.total}</td><td class="num">${acc}</td><td class="num">${fold}%</td></tr>`;
    })
    .join('');

  const leaksHtml = s.topMistakes.length
    ? s.topMistakes
        .map(
          (m) => `
        <div class="leak-row">
          <div>
            <strong>${escapeHtml(m.label)}</strong> <span style="color:var(--mistake);font-family:var(--font-mono);">(${m.count})</span>
            <div style="font-size:12.5px;color:var(--text-muted);margin-top:2px;">${escapeHtml(m.advice)}</div>
          </div>
          <button class="icon-btn accent" data-launch-drill="${escapeHtml(m.drillId)}">Practice Drill</button>
        </div>`
        )
        .join('')
    : '<p style="color:var(--text-muted);margin:0;">No recurring leaks recorded yet. Play hands at the table to populate personalized practice tips.</p>';

  const trendHtml = s.trend
    ? `<div class="process-note">
         <strong>Progress Trend:</strong> Early ${s.trend.earlyHands} hands averaged <strong>${s.trend.earlyAccuracy}%</strong> decision accuracy; your most recent ${s.trend.recentHands} hands averaged <strong>${s.trend.recentAccuracy}%</strong> (${s.trend.delta >= 0 ? '+' : ''}${s.trend.delta}%).
       </div>`
    : `<div class="process-note">Play at least 8 hands in this view to unlock your decision-discipline improvement trend.</div>`;

  container.innerHTML = `
    <div class="page-container">
      <div class="section-header">
        <div>
          <h1>Statistics & Progress</h1>
          <p>Process-first tracking: your decisions are judged by the exact situations you faced, not chips won or fixed fold targets.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="icon-btn ${scope === 'session' ? 'accent' : ''}" data-stats-scope="session">Current Session</button>
          <button class="icon-btn ${scope === 'lifetime' ? 'accent' : ''}" data-stats-scope="lifetime">Lifetime</button>
          <button class="icon-btn" id="btn-reset-session-stats">Reset Session</button>
          <button class="icon-btn" id="btn-reset-all-stats">Reset All</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-label">Hands Played</div><div class="kpi-val">${s.handsPlayed}</div><div class="kpi-sub">Win rate: ${s.winPct}%</div></div>
        <div class="kpi-card"><div class="kpi-label">Decision Accuracy</div><div class="kpi-val ${s.accuracyPct >= 70 ? 'pos' : ''}">${s.accuracyPct}%</div><div class="kpi-sub">${s.accurateDecisions} / ${s.totalDecisions} unweighted</div></div>
        <div class="kpi-card"><div class="kpi-label">Impact-Weighted</div><div class="kpi-val ${s.impactWeightedPct >= 70 ? 'pos' : ''}">${s.impactWeightedPct}%</div><div class="kpi-sub">${s.bigPotDecisions ? `Big pots: ${s.bigPotAccurate}/${s.bigPotDecisions} (${s.bigPotAccuracyPct}%)` : 'Weights big-pot spots higher'}</div></div>
        <div class="kpi-card"><div class="kpi-label">VPIP / PFR</div><div class="kpi-val">${s.vpipPct}% / ${s.pfrPct}%</div><div class="kpi-sub">Flops seen: ${s.flopsSeenPct}%</div></div>
        <div class="kpi-card"><div class="kpi-label">Preflop Fold Rate</div><div class="kpi-val">${s.actualPreflopFoldPct}%</div><div class="kpi-sub">Rec for your spots: ${s.recommendedPreflopFoldPct}%</div></div>
        <div class="kpi-card"><div class="kpi-label">Preflop Limps / Raises</div><div class="kpi-val">${s.preflopLimps} / ${s.preflopRaises}</div><div class="kpi-sub">Folds: ${s.preflopFolds}</div></div>
        <div class="kpi-card"><div class="kpi-label">Net Virtual Chips</div><div class="kpi-val ${s.netChips >= 0 ? 'pos' : 'neg'}">${formatMoney(s.netChips, { signed: true })}</div><div class="kpi-sub">Separate from decision quality</div></div>
      </div>

      <div class="card-box" style="display:flex;flex-direction:column;gap:10px;">
        <div class="principle-callout"><strong>Contextual Preflop Discipline:</strong> ${escapeHtml(s.foldContextNote)}</div>
        ${trendHtml}
      </div>

      <div class="stats-two-col">
        <div class="card-box">
          <h3 style="margin-top:0;">Most Common Leaks & Next Steps</h3>
          ${leaksHtml}
          <div style="margin-top:12px;display:flex;flex-wrap:wrap;gap:8px;">
            <span class="math-chip">Bad Calls: <strong>${s.mistakes.incorrect_call}</strong></span>
            <span class="math-chip">Bad Folds: <strong>${s.mistakes.incorrect_fold}</strong></span>
            <span class="math-chip">Missed Value: <strong>${s.mistakes.missed_value}</strong></span>
            <span class="math-chip">Unnecessary Bluffs: <strong>${s.mistakes.unnecessary_bluff}</strong></span>
            <span class="math-chip">Draw Mistakes: <strong>${s.mistakes.draw_mistake}</strong></span>
          </div>
        </div>

        <div class="card-box">
          <h3 style="margin-top:0;">Performance by Street</h3>
          <table class="data-table">
            <thead><tr><th>Street</th><th>Decisions</th><th>Accuracy</th><th>Fold %</th></tr></thead>
            <tbody>${streetRows}</tbody>
          </table>
        </div>
      </div>

      <div class="stats-two-col">
        <div class="card-box">
          <h3 style="margin-top:0;">Performance by Position</h3>
          ${posRows ? `<table class="data-table"><thead><tr><th>Position</th><th>Decisions</th><th>Accuracy</th></tr></thead><tbody>${posRows}</tbody></table>` : '<p style="color:var(--text-muted);">No positional data yet.</p>'}
        </div>
        <div class="card-box">
          <h3 style="margin-top:0;">Performance by Starting-Hand Category</h3>
          ${catRows ? `<table class="data-table"><thead><tr><th>Hand Category</th><th>Decisions</th><th>Accuracy</th></tr></thead><tbody>${catRows}</tbody></table>` : '<p style="color:var(--text-muted);">No hand category data yet.</p>'}
        </div>
      </div>
    </div>
  `;
}

/**
 * Renders the expandable Reference Charts view (Section 13).
 */
export function renderReferenceView(container, { scenarioId = 'rfi_utg', selectedCell = null, opponents } = {}) {
  const { scenario, grid } = buildMatrixForScenario(scenarioId, opponents);

  let flatSelected = selectedCell;
  const cellsHtml = grid
    .flat()
    .map((cell) => {
      if (!flatSelected && cell.notation === 'A6o') flatSelected = cell;
      const isSel = flatSelected && flatSelected.notation === cell.notation;
      return `<button class="matrix-cell act-${cell.primary} ${isSel ? 'selected' : ''}" data-matrix-hand="${escapeHtml(cell.notation)}" title="${escapeHtml(cell.notation)}: ${cell.primary.toUpperCase()}">${escapeHtml(cell.notation)}</button>`;
    })
    .join('');

  if (!flatSelected) flatSelected = grid[0][0];

  const scenarioOptions = CHART_SCENARIOS.map(
    (sc) => `<option value="${escapeHtml(sc.id)}" ${sc.id === scenarioId ? 'selected' : ''}>${escapeHtml(sc.label)}</option>`
  ).join('');

  const rankingsRows = HAND_RANKINGS_REF.map(
    (r) => `<tr><td>${r.rank}. <strong>${escapeHtml(r.name)}</strong></td><td class="num">${escapeHtml(r.example)}</td><td>${escapeHtml(r.desc)}</td></tr>`
  ).join('');

  const drawRows = DRAWING_ODDS_REF.map(
    (d) => `<tr><td><strong>${escapeHtml(d.draw)}</strong></td><td class="num">${d.outs}</td><td class="num">${d.flopToTurn}</td><td class="num">${d.turnToRiver}</td><td class="num">${d.flopToRiver}</td><td class="num">${escapeHtml(d.rule42)}</td><td>${escapeHtml(d.note)}</td></tr>`
  ).join('');

  const potOddsRows = POT_ODDS_REF.map(
    (p) => `<tr><td><strong>${escapeHtml(p.betPct)}</strong></td><td>${escapeHtml(p.example)}</td><td class="num">${escapeHtml(p.finalPot)}</td><td class="num">${escapeHtml(p.ratio)}</td><td class="num"><strong>${escapeHtml(p.reqEquity)}</strong></td></tr>`
  ).join('');

  const postflopRows = POSTFLOP_GUIDELINES_REF.map(
    (g) => `<tr><td><strong>${escapeHtml(g.handType)}</strong></td><td style="color:var(--brass-bright);font-weight:700;">${escapeHtml(g.homeGameAction)}</td><td>${escapeHtml(g.detail)}</td></tr>`
  ).join('');

  const glossaryHtml = GLOSSARY_REF.map(
    (g) => `<div style="padding:8px 0;border-bottom:1px solid var(--border-subtle);"><strong>${escapeHtml(g.term)}:</strong> <span style="color:var(--text-muted);">${escapeHtml(g.def)}</span></div>`
  ).join('');

  const sourcesHtml = getReferenceSources()
    .map(
      (s) => `
      <div style="padding:8px 0;border-bottom:1px solid var(--border-subtle);">
        <span style="font-size:11px;color:var(--brass-bright);font-weight:700;text-transform:uppercase;">${escapeHtml(s.category)}</span><br>
        <a class="source-link" style="display:inline-block;margin:4px 0;" href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title)} ↗</a>
        <div style="font-size:12.5px;color:var(--text-muted);">${escapeHtml(s.summary)}</div>
      </div>`
    )
    .join('');

  container.innerHTML = `
    <div class="page-container">
      <div class="section-header">
        <div>
          <h1>Reference Charts & Strategy Guide</h1>
          <p>Focus on the principles behind each chart instead of memorizing 169 cells. Click any hand to inspect why it belongs there.</p>
        </div>
      </div>

      <div class="card-box" style="display:flex;flex-direction:column;gap:14px;">
        <div class="matrix-controls">
          <label for="chart-scenario-select" style="font-size:13px;font-weight:700;">Situation:</label>
          <select id="chart-scenario-select" class="select-input">${scenarioOptions}</select>
          <div class="legend-row">
            <span><span class="legend-swatch" style="background:#1e7c52;"></span>Raise for Value</span>
            <span><span class="legend-swatch" style="background:#26608a;"></span>Speculative Limp / Overlimp / Call</span>
            <span><span class="legend-swatch" style="background:#1d252e;border:1px solid #455;"></span>Fold</span>
          </div>
        </div>

        <div class="principle-callout">
          <strong>Rule Behind This Chart:</strong> ${escapeHtml(scenario.ruleSummary)}
        </div>

        <div class="matrix-layout">
          <div class="matrix-grid" id="starting-hand-matrix">${cellsHtml}</div>
          <div class="card-box" style="background:var(--bg-card);">
            <span class="eyebrow">Selected Hand</span>
            <h2 style="margin:4px 0 6px;">${escapeHtml(flatSelected.notation)} — <span style="color:var(--brass-bright);text-transform:uppercase;">${escapeHtml(flatSelected.primary)}</span></h2>
            ${flatSelected.acceptable.length ? `<div style="font-size:12.5px;color:#9ad2ff;margin-bottom:6px;">Good alternative: <strong>${escapeHtml(flatSelected.acceptable.join(', '))}</strong></div>` : ''}
            ${flatSelected.marginal?.length ? `<div style="font-size:12.5px;color:#ffd479;margin-bottom:8px;">Marginal option: <strong>${escapeHtml(flatSelected.marginal.join(', '))}</strong></div>` : ''}
            <p style="font-size:13.5px;line-height:1.5;margin:0 0 10px;">${escapeHtml(flatSelected.explanation)}</p>
            <div style="font-size:12px;color:var(--text-muted);"><strong>Principle:</strong> ${escapeHtml(flatSelected.principle)}</div>
          </div>
        </div>
      </div>

      <details class="card-box" open>
        <summary style="cursor:pointer;font-weight:700;font-size:16px;">Postflop Decision Guidelines (Simplified Home-Game Heuristics)</summary>
        <p style="font-size:12.5px;color:#ffd479;margin:8px 0 12px;">
          <strong>Important:</strong> These are simplified guidelines for loose-passive home games—not universally optimal solver strategies. Always adjust for board texture, opponent count, and stack depth.
        </p>
        <table class="data-table">
          <thead><tr><th>Hand Category</th><th>Typical Home-Game Baseline</th><th>Why / Key Adjustments</th></tr></thead>
          <tbody>${postflopRows}</tbody>
        </table>
      </details>

      <details class="card-box">
        <summary style="cursor:pointer;font-weight:700;font-size:16px;">Common Drawing Odds & Rule of 4 and 2</summary>
        <p style="font-size:13px;color:var(--text-muted);margin:8px 0 12px;">
          The <strong>Rule of 4 and 2</strong> (multiply clean outs by 4 on the flop, 2 on the turn) is a helpful approximation—but calling a flop bet does <em>not</em> guarantee you see both the turn and river for free if your opponent bets again on the turn.
        </p>
        <div style="overflow-x:auto;">
          <table class="data-table">
            <thead><tr><th>Draw</th><th>Outs</th><th>Flop → Turn</th><th>Turn → River</th><th>Flop → River</th><th>Rule of 4 / 2</th><th>Caution</th></tr></thead>
            <tbody>${drawRows}</tbody>
          </table>
        </div>
      </details>

      <details class="card-box">
        <summary style="cursor:pointer;font-weight:700;font-size:16px;">Pot Odds Reference Table</summary>
        <p style="font-size:13px;color:var(--text-muted);margin:8px 0 12px;">
          Formula: <code>Required Equity = Call Amount ÷ (Pot Before Call + Call Amount)</code>. For example, calling 50 into a 150 pot (100 original + 50 bet) risks 50 to contest 200 total → <strong>25% required equity</strong>.
        </p>
        <table class="data-table">
          <thead><tr><th>Opponent Bet</th><th>Example</th><th>Final Pot</th><th>Pot Odds</th><th>Required Equity</th></tr></thead>
          <tbody>${potOddsRows}</tbody>
        </table>
      </details>

      <details class="card-box">
        <summary style="cursor:pointer;font-weight:700;font-size:16px;">Poker Hand Rankings</summary>
        <table class="data-table" style="margin-top:10px;">
          <thead><tr><th>Rank</th><th>Example</th><th>Description</th></tr></thead>
          <tbody>${rankingsRows}</tbody>
        </table>
      </details>

      <details class="card-box">
        <summary style="cursor:pointer;font-weight:700;font-size:16px;">Poker Terminology & Glossary</summary>
        <div style="margin-top:8px;">${glossaryHtml}</div>
      </details>

      <details class="card-box">
        <summary style="cursor:pointer;font-weight:700;font-size:16px;">Strategy Sources & Further Reading</summary>
        <div style="margin-top:8px;">${sourcesHtml}</div>
      </details>
    </div>
  `;
}

/**
 * Renders Settings & Opponent Profile Customization Modal.
 */
export function renderSettingsModal(container, draftSettings) {
  const presetOptions = Object.values(TABLE_PRESETS)
    .map((p) => `<option value="${escapeHtml(p.id)}" ${draftSettings.presetId === p.id ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
    .join('');

  const presetDesc = TABLE_PRESETS[draftSettings.presetId]?.summary || '';

  const opponentsHtml = draftSettings.opponents
    .map(
      (opp, idx) => `
      <details class="opponent-editor" ${idx === 0 ? 'open' : ''}>
        <summary style="cursor:pointer;font-weight:700;font-size:14px;display:flex;align-items:center;gap:8px;list-style:none;">
          ${opp.avatar ? `<img class="seat-avatar sm" src="${escapeHtml(opp.avatar)}" alt="${escapeHtml(opp.name)}">` : ''}
          <span>
            ${escapeHtml(opp.name)} — <span style="color:var(--brass-bright);font-weight:600;">${escapeHtml(opp.archetype)}</span>
            <span style="color:var(--text-muted);font-size:12px;margin-left:6px;">(VPIP ${Math.round(opp.profile.vpip * 100)}% / PFR ${Math.round(opp.profile.pfr * 100)}%)</span>
          </span>
        </summary>
        <div class="trait-grid">
          ${TRAIT_METADATA.map((t) => {
            const val = opp.profile[t.key];
            return `
              <div class="trait-row">
                <div class="trait-row-top">
                  <span>${escapeHtml(t.label)}</span>
                  <strong data-trait-val="${idx}-${t.key}">${Math.round(val * 100)}%</strong>
                </div>
                <input type="range" min="${t.min}" max="${t.max}" step="${t.step}" value="${val}"
                  data-opp-idx="${idx}" data-trait-key="${t.key}">
              </div>
            `;
          }).join('')}
        </div>
      </details>
    `
    )
    .join('');

  container.innerHTML = `
    <div class="settings-grid">
      <div class="field-group">
        <label for="set-sb">Small Blind ($)</label>
        <input type="number" id="set-sb" min="0.01" max="50" step="0.05" value="${(draftSettings.smallBlind / 100).toFixed(2)}">
      </div>
      <div class="field-group">
        <label for="set-bb">Big Blind ($)</label>
        <input type="number" id="set-bb" min="0.02" max="100" step="0.05" value="${(draftSettings.bigBlind / 100).toFixed(2)}">
      </div>
      <div class="field-group">
        <label for="set-stack">Starting Stack ($ — Default 100 BB)</label>
        <input type="number" id="set-stack" min="1" max="5000" step="1" value="${(draftSettings.startingStack / 100).toFixed(2)}">
      </div>
      <div class="field-group">
        <label for="set-speed">Animation Speed</label>
        <select id="set-speed">
          <option value="normal" ${draftSettings.animationSpeed === 'normal' ? 'selected' : ''}>Normal</option>
          <option value="fast" ${draftSettings.animationSpeed === 'fast' ? 'selected' : ''}>Fast</option>
          <option value="instant" ${draftSettings.animationSpeed === 'instant' ? 'selected' : ''}>Instant</option>
        </select>
      </div>
    </div>

    <div class="field-group">
      <label for="set-preset">Table Style Preset</label>
      <select id="set-preset">${presetOptions}</select>
      <span style="font-size:12px;color:var(--text-muted);">${escapeHtml(presetDesc)}</span>
    </div>

    <div style="display:flex;align-items:center;gap:8px;font-size:13px;">
      <input type="checkbox" id="set-autotopup" ${draftSettings.autoTopUp ? 'checked' : ''}>
      <label for="set-autotopup">Automatically rebuy busted players to starting stack between hands (keeps table 6-handed)</label>
    </div>

    <div>
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin:4px 0 8px;">
        <h3 style="margin:0;font-size:15px;">Individual Opponent Profiles</h3>
        <button type="button" class="icon-btn accent small" id="btn-shuffle-avatars">Shuffle Character Cast</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">${opponentsHtml}</div>
    </div>
  `;
}

export function renderActionSummaryLine(state) {
  const last = state.actions[state.actions.length - 1];
  if (!last) return 'New hand dealt.';
  if (last.type === 'sb' || last.type === 'bb') {
    if (state.reboughtNames?.length) {
      return `${state.reboughtNames.join(' & ')} bought back in for ${formatMoney(state.startingStack)} — blinds posted.`;
    }
    return 'Blinds posted — action begins preflop.';
  }
  if (last.type === 'uncalled_return') {
    return `Uncalled bet of ${formatMoney(last.returnedAmount)} returned to ${last.name}.`;
  }
  const verbMap = {
    fold: 'folded',
    check: 'checked',
    limp: `limped (${formatMoney(last.amount)})`,
    call: `called ${formatMoney(last.amount)}`,
    bet: `bet ${formatMoney(last.toAmount)}`,
    raise: `raised to ${formatMoney(last.toAmount)}`,
    reraise: `reraised to ${formatMoney(last.toAmount)}`,
    allin_bet: `moved all-in (${formatMoney(last.toAmount)})`,
    allin_raise: `moved all-in to ${formatMoney(last.toAmount)}`
  };
  return `${last.name} (${last.position}) ${verbMap[last.type] || last.type}.`;
}

export function formatHandRevealLine(player, evalRes, payout) {
  const cards = formatCards(player.holeCards);
  const label = evalRes ? ` — ${evalRes.label}` : '';
  const won = payout > 0 ? ` (+${formatMoney(payout)} pot)` : '';
  return `${player.name} (${player.position}): ${cards}${label}${won}`;
}

/**
 * Generates a structured, leak-free Markdown summary of the current or completed
 * hand suitable for pasting into an AI chatbot to discuss Hero's decisions.
 * Never reveals opponents' hidden cards while the hand is still in progress.
 */
export function buildAiHandSummary(state, {
  reviews = [],
  equityMap = {},
  presetName = 'Casual Home Game',
  actionLog = [],
  revealedOpponents = false,
  runoutBoard = null
} = {}) {
  if (!state || !state.players?.length) return '';

  const hero = state.players.find((p) => p.isHuman) || state.players[0];
  const isFinished = Boolean(state.handComplete);
  const lines = [];

  lines.push(
    `I am practicing ${state.players.length}-handed No-Limit Texas Hold'em for a casual, loose-passive home game (${presetName} preset, blinds ${formatMoney(state.smallBlind)}/${formatMoney(state.bigBlind)}, starting stack ${formatMoney(state.startingStack)}).`
  );
  lines.push(
    isFinished
      ? 'Please review my decisions street by street, tell me whether I played each spot well against these loose-passive opponents, and let me know whether you agree or disagree with the app coach notes below.'
      : 'This hand is currently in progress. Based ONLY on the public info and my hole cards below, how should I think about this spot?'
  );
  lines.push('');

  // Table & Player Profiles (show start-of-hand stacks cleanly so post-showdown payouts never contradict all-in logs!)
  const getHandStartStack = (p) => {
    if (p.handStartStack !== undefined) return p.handStartStack;
    const payout = isFinished ? (state.showdown?.payouts?.[p.seat] || 0) : 0;
    return Math.max(0, (p.stack || 0) + (p.totalBet || 0) - payout);
  };
  const heroStartStack = getHandStartStack(hero);
  lines.push(`## Hand #${state.handNumber} Setup`);
  lines.push(`- Blinds: ${formatMoney(state.smallBlind)} / ${formatMoney(state.bigBlind)} | Street: ${state.street.toUpperCase()} | ${isFinished ? 'Final' : 'Current'} Pot: ${formatMoney(state.pot)}`);
  lines.push(
    isFinished
      ? `- Your seat: **You (${hero.position})** | Hole cards: **${formatCards(hero.holeCards)}** | Start stack: ${formatMoney(heroStartStack)} | End stack: ${formatMoney(hero.stack)}`
      : `- Your seat: **You (${hero.position})** | Hole cards: **${formatCards(hero.holeCards)}** | Current stack: ${formatMoney(hero.stack)} (Start: ${formatMoney(heroStartStack)})`
  );
  lines.push('- Opponents:');
  for (const p of state.players) {
    if (p.isHuman) continue;
    const pr = p.profile || {};
    const statsStr = pr.vpip !== undefined
      ? `VPIP ${Math.round(pr.vpip * 100)}%, PFR ${Math.round(pr.pfr * 100)}%, Limp ${Math.round(pr.limpFreq * 100)}%, Weak-pair call ${Math.round(pr.weakPairCall * 100)}%, Draw chase ${Math.round(pr.drawChase * 100)}%`
      : p.archetype;
    const oppStartStack = getHandStartStack(p);
    const stackLabel = isFinished
      ? `Start stack: ${formatMoney(oppStartStack)} | End stack: ${formatMoney(p.stack)}`
      : `Stack: ${formatMoney(p.stack)}${p.allIn ? ' (All-In)' : ''} (Start: ${formatMoney(oppStartStack)})`;
    lines.push(`  - ${p.name} (${p.position}, ${p.archetype} — ${statsStr}) | ${stackLabel}`);
  }
  lines.push('');

  // Visible Board
  const visibleBoard = runoutBoard || state.board || [];
  if (visibleBoard.length > 0) {
    lines.push(`## Community Board`);
    lines.push(`- ${formatCards(visibleBoard)}${runoutBoard && state.board.length < 5 ? ' (optional post-fold runout)' : ''}`);
    lines.push('');
  }

  // Chronological Action Log
  lines.push('## Hand Action (Chronological)');
  let lastStreet = '';
  for (const entry of actionLog) {
    if (entry.street !== lastStreet) {
      lastStreet = entry.street;
      let boardSnippet = '';
      if (lastStreet === 'flop' && state.board.length >= 3) boardSnippet = ` [${formatCards(state.board.slice(0, 3))}]`;
      else if (lastStreet === 'turn' && state.board.length >= 4) boardSnippet = ` [${formatCards(state.board.slice(0, 4))}]`;
      else if (lastStreet === 'river' && state.board.length >= 5) boardSnippet = ` [${formatCards(state.board.slice(0, 5))}]`;
      lines.push(`**${lastStreet.toUpperCase()}${boardSnippet}**`);
    }
    lines.push(`- ${entry.text}`);
  }
  lines.push('');

  // Showdown & Outcome (ONLY when hand is finished!)
  if (isFinished && state.showdown) {
    const payout = state.showdown.payouts?.[hero.seat] || 0;
    const net = payout - hero.totalBet;
    lines.push('## Result & Showdown');
    for (const potRes of state.showdown.potResults || []) {
      const winners = potRes.winnerSeats.map((s) => state.players[s].name).join(' & ');
      lines.push(`- ${potRes.name} (${formatMoney(potRes.amount)}): Won by ${winners} (${potRes.winningLabel})`);
    }
    const uncalledEvents = (state.actions || []).filter((a) => a.type === 'uncalled_return' && a.returnedAmount > 0);
    for (const u of uncalledEvents) {
      lines.push(`- Uncalled bet returned: ${formatMoney(u.returnedAmount)} returned to ${u.name} (excluded from contested pot)`);
    }
    lines.push(`- Your net: ${formatMoney(net, { signed: true })}`);

    const revealed = state.players.filter(
      (p) =>
        p.holeCards.length === 2 &&
        (p.isHuman || (!p.folded && !state.showdown.uncontested) || revealedOpponents)
    );
    if (revealed.length > 1) {
      lines.push('- Revealed hands:');
      for (const p of revealed) {
        lines.push(`  - ${p.name} (${p.position}): ${formatCards(p.holeCards)}`);
      }
    }
    lines.push('');
  }

  // Hero's Decisions & App Coach Notes (ONLY after hand completes!)
  if (isFinished && reviews.length > 0) {
    lines.push("## My Decisions & App Coach's Review");
    reviews.forEach((rev, idx) => {
      const eq = equityMap[rev.decisionIndex] || rev.stats?.rangeEquity;
      const boardTxt = rev.board?.length ? formatCards(rev.board) : 'Preflop';
      lines.push(`${idx + 1}. **${rev.street.toUpperCase()} (${rev.heroPosition})** — Board: ${boardTxt} | Pot: ${formatMoney(rev.pot)} | To Call: ${formatMoney(rev.toCall)}`);
      lines.push(`   - My decision: **${rev.chosenLabel}**`);
      lines.push(`   - App coach assessment: **${rev.assessmentMeta?.label || rev.assessment}** (Preferred: ${rev.recommendedLabel}${rev.acceptableLabels?.length ? `; Good alternatives: ${rev.acceptableLabels.join(', ')}` : ''}${rev.marginalLabels?.length ? `; Marginal: ${rev.marginalLabels.join(', ')}` : ''})`);
      if (rev.sizingFeedback) {
        lines.push(`   - Bet sizing check: **${rev.sizingFeedback.label}** — effective wager ${formatMoney(rev.sizingFeedback.effectiveAmount)} (${rev.sizingFeedback.effectivePctOfPot}% pot${rev.sizingFeedback.nominalAmount > rev.sizingFeedback.effectiveAmount ? `, nominal ${formatMoney(rev.sizingFeedback.nominalAmount)}` : ''})`);
      }
      if (rev.madeHand) lines.push(`   - Hand / Draws: ${rev.madeHand}${rev.draws?.length ? ` + ${rev.draws.join(', ')}` : ''}`);
      const betPctTxt = rev.stats?.originalBetPct > 0 && rev.street !== 'preflop'
        ? `Original bet ${rev.stats.originalBetPct}% of prior pot (${formatMoney(rev.stats.potBeforeOriginalBet)}) | `
        : '';
      if (rev.toCall > 0 && rev.stats?.potOdds) {
        lines.push(`   - Math: ${betPctTxt}Pot odds ${rev.stats.potOdds.ratioLabel} (need ${rev.stats.potOdds.requiredEquityPct}%)${rev.stats.outs > 0 ? ` | ${rev.stats.outs} outs (${rev.stats.cleanOuts} clean, ${rev.stats.nextCardProbPct}% next card)` : ''}${eq ? ` | Approx. range equity ~${eq.equityPct}% (${eq.iterations || 380} Monte Carlo sims vs public ranges)` : ''}`);
      } else if (eq) {
        lines.push(`   - Approx. range equity vs public ranges: ~${eq.equityPct}% (${eq.iterations || 380} Monte Carlo sims, approximate)`);
      }
      lines.push(`   - Coach reasoning: ${rev.explanation}`);
    });
    lines.push('');
    lines.push('What do you think of each decision? Where did I play well, where did I make a mistake, and do you agree with the coach’s reasoning?');
  }

  return lines.join('\n');
}

/**
 * Renders the Finish Game / Session Wrap-Up Report inside the modal.
 */
export function renderFinishGameSummary(container, { sessionStats, tableState, bigBlind = 10, startingStack = 1000 }) {
  const s = summarizeStats(sessionStats);
  const hero = tableState?.players?.find((p) => p.isHuman) || tableState?.players?.[0];
  const heroStack = hero ? hero.stack : startingStack;
  const heroRebuys = hero?.rebuys || 0;
  const bbPer100 =
    s.handsPlayed > 0 && bigBlind > 0
      ? Number((((s.netChips / bigBlind) / s.handsPlayed) * 100).toFixed(1))
      : 0;

  // Table standings sorted by net profit (stack - (1 + rebuys) * startingStack)
  const standings = (tableState?.players || [])
    .map((p) => {
      const invested = (1 + (p.rebuys || 0)) * startingStack;
      const net = p.stack - invested;
      return { ...p, invested, net };
    })
    .sort((a, b) => b.net - a.net);

  const standingsHtml = standings
    .map(
      (p, idx) => `
      <div class="leaderboard-row ${p.isHuman ? 'is-hero' : ''}">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <span style="width:18px;font-family:var(--font-mono);color:var(--text-muted);">#${idx + 1}</span>
          ${p.avatar ? `<img class="seat-avatar sm" src="${escapeHtml(p.avatar)}" alt="${escapeHtml(p.name)}">` : ''}
          <div>
            <strong>${escapeHtml(p.name)}</strong>${p.isHuman && p.characterName ? ` <span style="color:var(--text-muted);font-size:11.5px;">(${escapeHtml(p.characterName)})</span>` : ''}
            <div style="font-size:11px;color:var(--text-muted);">Stack: ${formatMoney(p.stack)}${p.rebuys ? ` · ${p.rebuys} rebuy${p.rebuys > 1 ? 's' : ''}` : ''}</div>
          </div>
        </div>
        <div style="font-family:var(--font-mono);font-weight:800;color:${p.net >= 0 ? 'var(--good)' : 'var(--mistake)'};">
          ${formatMoney(p.net, { signed: true })}
        </div>
      </div>`
    )
    .join('');

  const streetRows = ['preflop', 'flop', 'turn', 'river']
    .map((st) => {
      const d = s.byStreet[st] || { total: 0, accurate: 0 };
      const acc = d.total ? `${Math.round((d.accurate / d.total) * 100)}%` : '—';
      return `<tr><td><strong>${st.toUpperCase()}</strong></td><td class="num">${d.total}</td><td class="num">${acc}</td><td class="num">${s.streetFoldPct[st]}%</td></tr>`;
    })
    .join('');

  const topLeak = s.topMistakes[0] || null;
  const biggestWon = s.biggestPotWon
    ? `<div class="h-val">${formatMoney(s.biggestPotWon.amount)} <span style="font-size:12px;font-weight:600;color:var(--good);">(net ${formatMoney(s.biggestPotWon.net ?? 0, { signed: true })})</span></div>
       <div class="h-sub">Gross pot · Hand #${s.biggestPotWon.handNumber} · ${escapeHtml(s.biggestPotWon.holeCards || '')} (${escapeHtml(s.biggestPotWon.handLabel)})</div>`
    : `<div class="h-val">—</div><div class="h-sub">No pots won yet</div>`;

  const biggestLost = s.biggestPotLost
    ? `<div class="h-val" style="color:var(--mistake);">${formatMoney(-s.biggestPotLost.loss, { signed: true })}</div>
       <div class="h-sub">Hand #${s.biggestPotLost.handNumber} · ${escapeHtml(s.biggestPotLost.holeCards || '')}</div>`
    : `<div class="h-val">—</div><div class="h-sub">No losing pots yet</div>`;

  const bestHand = s.bestHandMade
    ? `<div class="h-val" style="font-size:14.5px;">${escapeHtml(s.bestHandMade.label)}</div>
       <div class="h-sub">Hand #${s.bestHandMade.handNumber} · Holding ${escapeHtml(s.bestHandMade.holeCards || '')}</div>`
    : `<div class="h-val">—</div><div class="h-sub">Reach a showdown to record your best hand</div>`;

  container.innerHTML = `
    <div class="finish-hero-strip">
      <div style="display:flex;align-items:center;gap:14px;">
        <div class="finish-grade-badge" title="Heuristic process grade from training rubric (not solver-verified EV)">${escapeHtml(s.decisionGrade)}</div>
        <div>
          <div style="font-size:12px;color:var(--brass-bright);font-weight:700;text-transform:uppercase;letter-spacing:0.06em;">Heuristic Process Grade · ${escapeHtml(s.playstyleLabel)}</div>
          <div style="font-size:18px;font-weight:800;margin-top:2px;">
            ${s.handsPlayed} Hand${s.handsPlayed === 1 ? '' : 's'} Played · ${s.handsWon} Won (${s.winPct}%) · ${s.accuracyPct}% Decision Accuracy
          </div>
          <div style="font-size:12.5px;color:var(--text-muted);margin-top:3px;">
            Ending stack ${formatMoney(heroStack)}${heroRebuys ? ` (${heroRebuys} rebuy${heroRebuys > 1 ? 's' : ''})` : ''} · Net: <strong style="color:${s.netChips >= 0 ? 'var(--good)' : 'var(--mistake)'};">${formatMoney(s.netChips, { signed: true })}</strong> (${bbPer100 >= 0 ? '+' : ''}${bbPer100} BB/100)
          </div>
        </div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">Decision Accuracy</div><div class="kpi-val ${s.accuracyPct >= 70 ? 'pos' : ''}">${s.accuracyPct}%</div><div class="kpi-sub">${s.accurateDecisions} / ${s.totalDecisions} unweighted</div></div>
      <div class="kpi-card"><div class="kpi-label">Impact-Weighted</div><div class="kpi-val ${s.impactWeightedPct >= 70 ? 'pos' : ''}">${s.impactWeightedPct}%</div><div class="kpi-sub">${s.bigPotDecisions ? `Big pots: ${s.bigPotAccurate}/${s.bigPotDecisions} (${s.bigPotAccuracyPct}%)` : 'Weights big-pot spots higher'}</div></div>
      <div class="kpi-card"><div class="kpi-label">Net Profit / Loss</div><div class="kpi-val ${s.netChips >= 0 ? 'pos' : 'neg'}">${formatMoney(s.netChips, { signed: true })}</div><div class="kpi-sub">${bbPer100 >= 0 ? '+' : ''}${bbPer100} BB/100</div></div>
      <div class="kpi-card"><div class="kpi-label">VPIP / PFR</div><div class="kpi-val">${s.vpipPct}% / ${s.pfrPct}%</div><div class="kpi-sub">Flops seen: ${s.flopsSeenPct}%</div></div>
      <div class="kpi-card"><div class="kpi-label">Showdowns Won</div><div class="kpi-val">${s.showdownsWon} / ${s.showdownsReached}</div><div class="kpi-sub">${s.showdownsReached ? `${s.showdownWinPct}% win rate` : 'None reached'}</div></div>
      <div class="kpi-card"><div class="kpi-label">Peak Stack</div><div class="kpi-val">${formatMoney(s.peakStack ?? heroStack)}</div><div class="kpi-sub">Longest win streak: ${s.longestWinStreak}</div></div>
      <div class="kpi-card"><div class="kpi-label">Preflop Fold Rate</div><div class="kpi-val">${s.actualPreflopFoldPct}%</div><div class="kpi-sub">Rec for spots: ${s.recommendedPreflopFoldPct}%</div></div>
    </div>

    <div class="finish-highlights">
      <div class="highlight-card">
        <div class="h-label">Biggest Pot Won</div>
        ${biggestWon}
      </div>
      <div class="highlight-card">
        <div class="h-label">Biggest Pot Lost</div>
        ${biggestLost}
      </div>
      <div class="highlight-card">
        <div class="h-label">Best Hand Made</div>
        ${bestHand}
      </div>
    </div>

    <div class="principle-callout">
      <strong>Preflop Discipline Takeaway:</strong> ${escapeHtml(s.foldContextNote)}
      ${s.largestMistake ? `<br><strong>Largest Strategic Mistake:</strong> Hand #${s.largestMistake.handNumber} (${escapeHtml(s.largestMistake.street)}, ${formatMoney(s.largestMistake.riskCents)} at risk${s.largestMistake.holeCards ? `, holding ${escapeHtml(s.largestMistake.holeCards)}` : ''}) — ${escapeHtml(s.largestMistake.chosenLabel)} instead of ${escapeHtml(s.largestMistake.recommendedLabel)}.` : ''}
      ${s.sessionInsights?.length ? `<br><strong>Session Pattern:</strong> ${escapeHtml(s.sessionInsights[0].label)} — ${escapeHtml(s.sessionInsights[0].detail)}` : ''}
      ${topLeak ? `<br><strong>#1 Focus Area Next Game:</strong> ${escapeHtml(topLeak.label)} (${topLeak.count}×) — ${escapeHtml(topLeak.advice)}` : ''}
    </div>

    <div class="stats-two-col">
      <div class="card-box" style="padding:14px;">
        <h3 style="margin:0 0 8px;font-size:14px;">Table Standings</h3>
        ${standingsHtml}
      </div>
      <div class="card-box" style="padding:14px;">
        <h3 style="margin:0 0 8px;font-size:14px;">Accuracy by Street</h3>
        <table class="data-table">
          <thead><tr><th>Street</th><th>Decisions</th><th>Accuracy</th><th>Fold %</th></tr></thead>
          <tbody>${streetRows}</tbody>
        </table>
        <div style="margin-top:10px;display:flex;flex-wrap:wrap;gap:6px;">
          <span class="math-chip">Bad Calls: <strong>${s.mistakes.incorrect_call}</strong></span>
          <span class="math-chip">Bad Folds: <strong>${s.mistakes.incorrect_fold}</strong></span>
          <span class="math-chip">Missed Value: <strong>${s.mistakes.missed_value}</strong></span>
          <span class="math-chip">Draw Errors: <strong>${s.mistakes.draw_mistake}</strong></span>
        </div>
      </div>
    </div>
  `;
}

export function buildAiSessionSummary({
  sessionStats,
  tableState,
  smallBlind = 5,
  bigBlind = 10,
  startingStack = 1000,
  presetName = 'Casual Home Game'
}) {
  const s = summarizeStats(sessionStats);
  const bbPer100 =
    s.handsPlayed > 0 && bigBlind > 0
      ? Number((((s.netChips / bigBlind) / s.handsPlayed) * 100).toFixed(1))
      : 0;
  const hero = tableState?.players?.find((p) => p.isHuman);
  const handLogs = Array.isArray(sessionStats?.handLogs) ? sessionStats.handLogs : [];
  const seatCount = tableState?.players?.length || 6;

  const lines = [
    `I just finished a ${s.handsPlayed}-hand session of ${seatCount}-handed ${formatMoney(smallBlind)}/${formatMoney(bigBlind)} No-Limit Texas Hold'em against simulated loose-passive home-game opponents (${presetName} preset, ${formatMoney(startingStack)} starting stacks).`,
    'Below are my overall session stats, opponent tendencies, and the complete hand-by-hand log including every decision I made and the app coach’s advice. Please review my play, tell me whether you agree or disagree with the app coach’s advice on specific hands, and highlight my biggest leaks and next steps!',
    '',
    '## Session Overview',
    `- Hands Played: ${s.handsPlayed} | Hands Won: ${s.handsWon} (${s.winPct}%)`,
    `- Heuristic Decision Accuracy: ${s.accuracyPct}% unweighted (${s.accurateDecisions}/${s.totalDecisions}) | Impact-Weighted Score: ${s.impactWeightedPct}%${s.bigPotDecisions ? ` | Big-Pot Accuracy: ${s.bigPotAccurate}/${s.bigPotDecisions} (${s.bigPotAccuracyPct}%)` : ''} | Heuristic Process Grade: ${s.decisionGrade} (training rubric estimate, not solver-verified EV)`,
    `- Net Result: ${formatMoney(s.netChips, { signed: true })} (${bbPer100 >= 0 ? '+' : ''}${bbPer100} BB/100) | Ending Stack: ${formatMoney(hero?.stack ?? startingStack)}${hero?.rebuys ? ` (${hero.rebuys} rebuy${hero.rebuys > 1 ? 's' : ''})` : ''}`,
    `- Playstyle: ${s.playstyleLabel} | VPIP: ${s.vpipPct}% (${s.vpipBand}) | PFR: ${s.pfrPct}% (gap ${s.vpipPfrGap}%) | Flops Seen: ${s.flopsSeenPct}%`,
    `- Educational Casual Home Game VPIP Guide: ${s.tagBenchmarks.vpipRange} recommended (~${s.tagBenchmarks.vpipCenter} central benchmark; <15% restrictive, 15–20% conservative, 30–35% looser, >35% very loose) — educational benchmark only, never a quota (${s.handsPlayed} hands is a small sample)`,
    `- Metric Distinction: ${s.tagBenchmarks.vpipDefinition}`,
    `- Preflop Fold Rate: ${s.actualPreflopFoldPct}% vs ${s.recommendedPreflopFoldPct}% recommended for the exact hands/positions dealt | Strategic Overlimps: ${s.strategicOverlimps || 0} | Missed Overlimps: ${s.missedSpeculativeOverlimps || 0} | Missed Value Raises: ${s.missedValueRaises || 0}`,
    `- Contextual Discipline Note: ${s.foldContextNote}`,
    ...(s.sessionInsights?.length ? [`- Session Diagnostics: ${s.sessionInsights.map((x) => `${x.label} (${x.detail})`).join(' | ')}`] : []),
    `- Showdowns Won: ${s.showdownsWon}/${s.showdownsReached} (${s.showdownWinPct}%) | Longest Win Streak: ${s.longestWinStreak} | Peak Stack: ${formatMoney(s.peakStack ?? startingStack)}`,
    s.biggestPotWon ? `- Biggest Pot Won: ${formatMoney(s.biggestPotWon.amount)} gross (net ${formatMoney(s.biggestPotWon.net ?? 0, { signed: true })}, Hand #${s.biggestPotWon.handNumber}, ${s.biggestPotWon.holeCards}, ${s.biggestPotWon.handLabel})` : '- Biggest Pot Won: None',
    s.biggestPotLost ? `- Biggest Pot Lost: ${formatMoney(-s.biggestPotLost.loss, { signed: true })} (Hand #${s.biggestPotLost.handNumber}, ${s.biggestPotLost.holeCards})` : '- Biggest Pot Lost: None',
    s.bestHandMade ? `- Best Hand Made: ${s.bestHandMade.label} (Hand #${s.bestHandMade.handNumber}, ${s.bestHandMade.holeCards})` : '- Best Hand Made: None',
    s.largestMistake ? `- Largest Strategic Mistake: Hand #${s.largestMistake.handNumber} (${s.largestMistake.street}, ${formatMoney(s.largestMistake.riskCents)} / ${s.largestMistake.riskBB} BB at risk${s.largestMistake.holeCards ? `, ${s.largestMistake.holeCards}` : ''}) — chose ${s.largestMistake.chosenLabel} instead of ${s.largestMistake.recommendedLabel} (${s.largestMistake.assessmentLabel})` : '- Largest Strategic Mistake: None',
    '',
    '## Performance by Street & Mistake Breakdown',
    ...['preflop', 'flop', 'turn', 'river'].map((st) => {
      const d = s.byStreet[st] || { total: 0, accurate: 0 };
      const acc = d.total ? `${Math.round((d.accurate / d.total) * 100)}%` : '—';
      return `- ${st.toUpperCase()}: ${d.accurate}/${d.total} solid (${acc}) | Fold rate: ${s.streetFoldPct[st]}%`;
    }),
    `- Mistakes (non-overlapping call vs limp tags): Incorrect calls vs raises/bets ${s.mistakes.incorrect_call} | Incorrect folds ${s.mistakes.incorrect_fold} | Missed value ${s.mistakes.missed_value} | Unnecessary bluffs ${s.mistakes.unnecessary_bluff} | Draw mistakes ${s.mistakes.draw_mistake} | Open-limps ${s.mistakes.open_limp} | Overlimp mistakes ${s.mistakes.overlimp_mistake || 0} (overlapping loose preflop tag: ${s.mistakes.loose_preflop}) | Overvalued pairs ${s.mistakes.overvalued_pair}`
  ];

  const posEntries = Object.entries(s.byPosition || {});
  if (posEntries.length) {
    lines.push(
      `- By Position: ${posEntries
        .map(([pos, d]) => `${pos} ${d.accurate}/${d.total} (${d.total ? Math.round((d.accurate / d.total) * 100) : 0}%)`)
        .join(' | ')}`
    );
  }

  // Opponent Tendencies & Final Table Standings
  if (tableState?.players?.length) {
    lines.push('');
    lines.push('## Opponents & Table Standings');
    for (const p of tableState.players) {
      const invested = (1 + (p.rebuys || 0)) * startingStack;
      const net = p.stack - invested;
      if (p.isHuman) {
        lines.push(`- **You**: Ending stack ${formatMoney(p.stack)} (net ${formatMoney(net, { signed: true })}${p.rebuys ? `, ${p.rebuys} rebuy${p.rebuys > 1 ? 's' : ''}` : ''})`);
      } else {
        const pr = p.profile || {};
        const statsStr = pr.vpip !== undefined
          ? `VPIP ${Math.round(pr.vpip * 100)}%, PFR ${Math.round(pr.pfr * 100)}%, Limp ${Math.round(pr.limpFreq * 100)}%, Weak-pair call ${Math.round(pr.weakPairCall * 100)}%, Draw chase ${Math.round(pr.drawChase * 100)}%, Bluff ${Math.round(pr.bluffFreq * 100)}%`
          : p.archetype;
        lines.push(`- ${p.name} (${p.archetype} — ${statsStr}): Ending stack ${formatMoney(p.stack)} (net ${formatMoney(net, { signed: true })}${p.rebuys ? `, ${p.rebuys} rebuy${p.rebuys > 1 ? 's' : ''}` : ''})`);
      }
    }
  }

  // Complete Hand-by-Hand Log with All Decisions & App Coach Advice
  if (handLogs.length > 0) {
    lines.push('');
    lines.push(`## Complete Hand-by-Hand Log & App Coach Advice (${handLogs.length} Hand${handLogs.length === 1 ? '' : 's'})`);
    for (const h of handLogs) {
      lines.push('');
      lines.push(
        `### Hand #${h.handNumber} — You (${h.heroPosition}): **${h.heroCards || '—'}** | Start stack: ${formatMoney(h.heroStackBefore)} | Board: ${h.board || 'None (ended preflop)'} | Net: ${formatMoney(h.netChips, { signed: true })}`
      );

      // Action grouped compactly by street
      if (h.actionLog?.length) {
        const byStreet = new Map();
        for (const e of h.actionLog) {
          if (!byStreet.has(e.street)) byStreet.set(e.street, []);
          byStreet.get(e.street).push(e.text);
        }
        lines.push('- **Action:**');
        for (const [st, items] of byStreet.entries()) {
          const bCards = h.boardCards?.[st] ? ` [${h.boardCards[st]}]` : '';
          lines.push(`  - ${st.toUpperCase()}${bCards}: ${items.join('; ')}`);
        }
      }

      // Pot results, uncalled returns, and revealed showdown hands
      if (h.potResults?.length) {
        const resTxt = h.potResults
          .map((r) => `${r.name} (${formatMoney(r.amount)}): ${r.winners.join(' & ')} (${r.winningLabel})`)
          .join(' | ');
        lines.push(`- **Result:** ${resTxt}`);
      }
      if (h.uncalledReturns?.length) {
        lines.push(
          `- **Uncalled Bet Returned:** ${h.uncalledReturns.map((u) => `${formatMoney(u.amount)} to ${u.name}`).join('; ')}`
        );
      }
      if (h.revealedHands?.length > 1) {
        lines.push(
          `- **Revealed Hands:** ${h.revealedHands.map((r) => `${r.name} (${r.position}): ${r.cards}`).join(' | ')}`
        );
      }

      // Every Hero decision + App Coach's full review
      if (h.decisions?.length) {
        lines.push('- **My Decisions & App Coach Advice:**');
        h.decisions.forEach((d, idx) => {
          const sitTxt = d.situationLabel ? ` — ${d.situationLabel}` : '';
          lines.push(
            `  ${idx + 1}. **${d.street.toUpperCase()} (${d.heroPosition})${sitTxt}** | Board: ${d.board} | Pot: ${formatMoney(d.pot)} | To Call: ${formatMoney(d.toCall)}`
          );
          lines.push(`     - My action: **${d.chosenLabel}**`);
          const altPart = d.acceptableLabels?.length ? `; Good alternatives: ${d.acceptableLabels.join(', ')}` : '';
          const margPart = d.marginalLabels?.length ? `; Marginal: ${d.marginalLabels.join(', ')}` : '';
          lines.push(`     - App coach: **${d.assessmentLabel}** (Preferred: ${d.recommendedLabel}${altPart}${margPart})`);
          if (d.sizingFeedback) {
            lines.push(
              `     - Bet sizing: **${d.sizingFeedback.label}** — effective wager ${formatMoney(d.sizingFeedback.effectiveAmount)} (${d.sizingFeedback.effectivePctOfPot}% pot${d.sizingFeedback.nominalAmount > d.sizingFeedback.effectiveAmount ? `, nominal ${formatMoney(d.sizingFeedback.nominalAmount)}` : ''})`
            );
          }
          if (d.madeHand || d.draws?.length) {
            lines.push(`     - Hand / Draws: ${d.madeHand || '—'}${d.draws?.length ? ` + ${d.draws.join(', ')}` : ''}`);
          }
          const mathParts = [];
          if (d.originalBetPct > 0 && d.street !== 'preflop') {
            mathParts.push(`Original bet ${d.originalBetPct}% of ${formatMoney(d.potBeforeOriginalBet)} prior pot`);
          }
          if (d.potOddsRatio && d.toCall > 0) {
            mathParts.push(`Pot odds ${d.potOddsRatio} (need ${d.requiredEquityPct}%)`);
          }
          if (d.outs > 0) {
            mathParts.push(`${d.outs} outs (${d.cleanOuts} clean, ${d.nextCardProbPct}% next card)`);
          }
          if (d.rangeEquityPct !== null && d.rangeEquityPct !== undefined) {
            mathParts.push(`Est. range equity ~${d.rangeEquityPct}% (${d.rangeEquityIters || 320} Monte Carlo sims vs public ranges)`);
          }
          if (mathParts.length) {
            lines.push(`     - Math: ${mathParts.join(' | ')}`);
          }
          if (d.principle) lines.push(`     - Principle: ${d.principle}`);
          if (d.explanation) lines.push(`     - Coach advice: ${d.explanation}`);
        });
      } else {
        lines.push('- **My Decisions:** None required.');
      }
    }
  }

  lines.push('');
  lines.push(
    'Please review the whole session: (1) where did I play well and what are my top 2–3 leaks, (2) on which hands do you agree or disagree with the app coach’s advice (and why), and (3) what concrete adjustments should I focus on in my next home game?'
  );
  return lines.join('\n');
}
