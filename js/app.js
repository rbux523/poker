/**
 * Main application controller wiring together the 7-player Texas Hold'em engine,
 * realistic opponent loop with smooth card-dealing animations, async Web Worker
 * equity calculations, post-hand coaching review, secondary training modes,
 * statistics, reference charts, and LocalStorage persistence.
 */

import { formatCards, formatMoney } from './deck.js';
import {
  createTableState,
  startNewHand,
  getLegalActions,
  applyAction,
  getPublicTableView,
  formatActionLog,
  dealRemainingBoardPreview
} from './engine.js';
import { evaluateBestHand } from './evaluator.js';
import { chooseOpponentAction, TABLE_PRESETS, cloneOpponents, assignRandomTableAvatars } from './opponents.js';
import { estimateRangeEquity, estimateActualCardsEquity, calculateBroadcastOdds, buildDeterministicEquitySeed } from './equity.js';
import { evaluateHandDecisions } from './coaching.js';
import { recordCompletedHand, recordDrillDecision, attachHandLogEquities } from './stats.js';
import {
  loadPersistedState,
  savePersistedState,
  createDefaultSettings,
  resetSessionStats,
  resetAllStats,
  clearActiveGame
} from './storage.js';
import {
  generatePreflopDrillScenario,
  generatePostflopDrillScenario,
  FOCUSED_DRILLS,
  buildCuratedScenario,
  gradeDrillAction
} from './trainers.js';
import {
  escapeHtml,
  renderCardHtml,
  renderPotChipsHtml,
  renderChipLegend,
  renderTableSeats,
  renderBoardCards,
  renderSidePots,
  renderBroadcastOddsHtml,
  renderDecisionCardHtml,
  renderStatsView,
  renderReferenceView,
  renderSettingsModal,
  renderActionSummaryLine,
  buildAiHandSummary,
  renderFinishGameSummary,
  buildAiSessionSummary
} from './ui.js';

const SPEED_TIMINGS = {
  normal: { botMs: 520, flopCardMs: 320, streetMs: 420 },
  fast: { botMs: 180, flopCardMs: 130, streetMs: 180 },
  instant: { botMs: 12, flopCardMs: 10, streetMs: 10 }
};

class PokerTrainerApp {
  constructor() {
    this.persisted = loadPersistedState();
    this.avatarCatalog = [];
    this.activeView = 'table';
    this.statsScope = 'session';
    this.chartScenarioId = 'rfi_utg';
    this.chartSelectedHand = null;

    this.tableState = null;
    this.visibleBoardCount = 0;
    this.isAnimating = false;
    this.pendingTimers = [];
    this.watchAfterFold = false;
    this.postFoldRevealOpponents = false;
    this.postFoldRunoutBoard = null;
    this.lastReviews = [];
    this.lastEquityMap = {};
    this.lastBroadcastMap = {};
    this.latestAiSummaryText = '';

    // Secondary trainer state
    this.preflopSession = this.createNewPreflopSession();
    this.postflopCurrent = null;
    this.postflopFeedback = null;
    this.mistakeIndex = 0;
    this.mistakeFeedback = null;
    this.activeDrillPack = null;
    this.activeDrillIdx = 0;
    this.drillFeedback = null;

    // Web Worker for non-blocking Monte Carlo range equity
    this.worker = null;
    this.workerReqId = 0;
    this.workerPending = new Map();
    this.initWorker();

    this.bindElements();
    this.bindEvents();
    this.updateTopbarState();
    this.bootWithRandomCast();
  }

  async bootWithRandomCast() {
    try {
      const res = await fetch('./avatars.json');
      if (res.ok) {
        const list = await res.json();
        if (Array.isArray(list) && list.length > 0) {
          this.avatarCatalog = list;
        }
      }
    } catch {
      // Fallback to built-in names if avatars.json is unavailable
    }

    // Resume saved live game state from LocalStorage if present
    const saved = this.persisted.activeGame;
    if (saved && saved.tableState && Array.isArray(saved.tableState.players) && saved.tableState.players.length === 6) {
      this.tableState = saved.tableState;
      this.visibleBoardCount = saved.visibleBoardCount ?? this.tableState.board.length;
      this.watchAfterFold = Boolean(saved.watchAfterFold);
      this.postFoldRevealOpponents = Boolean(saved.postFoldRevealOpponents);
      this.postFoldRunoutBoard = saved.postFoldRunoutBoard || null;
      this.lastReviews = Array.isArray(saved.lastReviews) ? saved.lastReviews : [];

      // Backfill avatars cleanly if resuming an older saved state missing Hero or opponent avatars
      const needsOppAvatars = this.tableState.players.some((p) => !p.isHuman && !p.avatar);
      const needsHeroAvatar = !this.tableState.players[0]?.avatar;
      if ((needsOppAvatars || needsHeroAvatar) && this.avatarCatalog.length) {
        if (needsOppAvatars) {
          const cast = assignRandomTableAvatars(this.persisted.settings.opponents, this.avatarCatalog);
          this.persisted.settings.heroAvatar = cast.heroAvatar;
          this.persisted.settings.heroCharacterName = cast.heroCharacterName;
          this.persisted.settings.opponents = cast.opponents;
          this.tableState.players[0].avatar = cast.heroAvatar;
          this.tableState.players[0].characterName = cast.heroCharacterName;
          for (let i = 1; i < this.tableState.players.length; i++) {
            this.tableState.players[i].name = cast.opponents[i - 1].name;
            this.tableState.players[i].avatar = cast.opponents[i - 1].avatar;
          }
        } else if (needsHeroAvatar) {
          const used = new Set(this.tableState.players.slice(1).map((p) => p.avatar));
          const available = this.avatarCatalog.filter((a) => !used.has(`./${a.file}`) && !used.has(a.file));
          const pool = available.length ? available : this.avatarCatalog;
          const pick = pool[Math.floor(Math.random() * pool.length)];
          const rel = pick.file.startsWith('./') ? pick.file : `./${pick.file}`;
          this.persisted.settings.heroAvatar = rel;
          this.persisted.settings.heroCharacterName = pick.name;
          this.tableState.players[0].avatar = rel;
          this.tableState.players[0].characterName = pick.name;
        }
        this.persistActiveGame();
      }

      this.renderFullTable();
      if (this.tableState.handComplete) {
        if (saved.reviewOpen) {
          this.renderPostHandReview();
          this.computeReviewEquitiesAsync(this.tableState.decisionSnapshots);
        }
      } else {
        this.scheduleNextTurn();
      }
      return;
    }

    // Fresh game: randomize 6 distinct character avatars (You + 5 opponents) and start Hand #1
    if (this.avatarCatalog.length) {
      const cast = assignRandomTableAvatars(this.persisted.settings.opponents, this.avatarCatalog);
      this.persisted.settings.heroAvatar = cast.heroAvatar;
      this.persisted.settings.heroCharacterName = cast.heroCharacterName;
      this.persisted.settings.opponents = cast.opponents;
      this.preflopSession = this.createNewPreflopSession();
    }
    this.initTableAndDeal();
  }

  persistActiveGame() {
    if (!this.tableState) return;
    this.persisted.activeGame = {
      tableState: this.tableState,
      visibleBoardCount: this.visibleBoardCount,
      watchAfterFold: this.watchAfterFold,
      postFoldRevealOpponents: this.postFoldRevealOpponents,
      postFoldRunoutBoard: this.postFoldRunoutBoard,
      reviewOpen: !this.el.reviewOverlay.classList.contains('hidden'),
      lastReviews: this.lastReviews
    };
    savePersistedState(this.persisted);
  }

  fullRestartGame() {
    if (!confirm('Start a full restart? This resets all chip stacks to starting stacks, resets current session stats, and deals a fresh table with new random opponents. (Lifetime stats are preserved.)')) {
      return;
    }
    this.startFreshGameNoPrompt();
  }

  startFreshGameNoPrompt() {
    this.clearTimers();
    this.persisted = resetSessionStats(this.persisted);
    this.persisted = clearActiveGame(this.persisted);
    if (this.avatarCatalog.length) {
      const cast = assignRandomTableAvatars(this.persisted.settings.opponents, this.avatarCatalog);
      this.persisted.settings.heroAvatar = cast.heroAvatar;
      this.persisted.settings.heroCharacterName = cast.heroCharacterName;
      this.persisted.settings.opponents = cast.opponents;
      this.preflopSession = this.createNewPreflopSession();
    }
    savePersistedState(this.persisted);
    this.updateTopbarState();
    this.switchView('table');
    this.initTableAndDeal();
  }

  openFinishGameModal() {
    this.clearTimers();
    renderFinishGameSummary(this.el.finishBody, {
      sessionStats: this.persisted.stats.session,
      tableState: this.tableState,
      bigBlind: this.persisted.settings.bigBlind,
      startingStack: this.persisted.settings.startingStack
    });
    this.el.finishModal.classList.remove('hidden');
  }

  closeFinishGameModal() {
    this.el.finishModal.classList.add('hidden');
    if (this.tableState && !this.tableState.handComplete) {
      this.scheduleNextTurn();
    }
  }

  async copySessionSummaryForAi() {
    const presetName = TABLE_PRESETS[this.persisted.settings.presetId]?.name || 'Custom Table';
    const text = buildAiSessionSummary({
      sessionStats: this.persisted.stats.session,
      tableState: this.tableState,
      smallBlind: this.persisted.settings.smallBlind,
      bigBlind: this.persisted.settings.bigBlind,
      startingStack: this.persisted.settings.startingStack,
      presetName
    });
    const btn = this.el.finishCopyAiBtn;
    const orig = btn.textContent;
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      const tmp = document.createElement('textarea');
      tmp.value = text;
      tmp.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
      document.body.appendChild(tmp);
      tmp.select();
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      tmp.remove();
    }
    btn.textContent = copied ? 'Copied!' : 'Copy failed';
    setTimeout(() => { btn.textContent = orig; }, 1800);
  }

  initWorker() {
    if (typeof Worker === 'undefined') return;
    try {
      this.worker = new Worker(new URL('./equity-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev) => {
        const { id, ok, result, error } = ev.data || {};
        const resolver = this.workerPending.get(id);
        if (!resolver) return;
        this.workerPending.delete(id);
        if (ok) resolver.resolve(result);
        else resolver.reject(new Error(error || 'Worker error'));
      };
      this.worker.onerror = () => {
        // Fallback gracefully to synchronous estimation
        this.worker = null;
      };
    } catch {
      this.worker = null;
    }
  }

  runEquityTask(task, payload) {
    if (this.worker) {
      const id = ++this.workerReqId;
      return new Promise((resolve, reject) => {
        this.workerPending.set(id, { resolve, reject });
        this.worker.postMessage({ id, task, payload });
      });
    }
    // Synchronous fallback wrapped in microtask
    return Promise.resolve().then(() => {
      if (task === 'rangeEquity') return estimateRangeEquity(payload);
      if (task === 'actualEquity') return estimateActualCardsEquity(payload);
      if (task === 'batchRangeEquity') {
        return (payload.items || []).map((item) => ({ key: item.key, ...estimateRangeEquity(item) }));
      }
      if (task === 'batchBroadcastOdds') {
        return (payload.items || []).map((item) => ({ key: item.key, data: calculateBroadcastOdds(item) }));
      }
      return null;
    });
  }

  bindElements() {
    this.el = {
      presetBadge: document.getElementById('preset-badge'),
      mistakeBadge: document.getElementById('mistake-count-badge'),
      speedToggleBtn: document.getElementById('speed-toggle-btn'),
      historyToggleBtn: document.getElementById('history-toggle-btn'),
      historyCloseBtn: document.getElementById('history-close-btn'),
      historyDrawer: document.getElementById('history-drawer'),
      historyList: document.getElementById('history-list'),
      finishGameBtn: document.getElementById('finish-game-btn'),
      restartGameBtn: document.getElementById('restart-game-btn'),
      settingsOpenBtn: document.getElementById('settings-open-btn'),
      finishModal: document.getElementById('finish-modal'),
      finishBody: document.getElementById('finish-body'),
      finishCloseBtn: document.getElementById('finish-close-btn'),
      finishCopyAiBtn: document.getElementById('finish-copy-ai-btn'),
      finishContinueBtn: document.getElementById('finish-continue-btn'),
      finishNewGameBtn: document.getElementById('finish-new-game-btn'),
      settingsModal: document.getElementById('settings-modal'),
      settingsBody: document.getElementById('settings-body'),
      settingsCloseBtn: document.getElementById('settings-close-btn'),
      settingsResetBtn: document.getElementById('settings-reset-btn'),
      settingsSaveBtn: document.getElementById('settings-save-btn'),

      seatsLayer: document.getElementById('seats-layer'),
      streetLabel: document.getElementById('street-label'),
      handNumberLabel: document.getElementById('hand-number-label'),
      potChips: document.getElementById('pot-chips'),
      potValue: document.getElementById('pot-value'),
      chipLegend: document.getElementById('chip-legend'),
      sidePotsDisplay: document.getElementById('side-pots-display'),
      boardCards: document.getElementById('board-cards'),
      statusBanner: document.getElementById('table-status-banner'),

      hudPosition: document.getElementById('hud-position'),
      hudToCall: document.getElementById('hud-tocall'),
      hudPot: document.getElementById('hud-pot'),
      hudStack: document.getElementById('hud-stack'),
      betSizingRow: document.getElementById('bet-sizing-row'),
      quickBets: document.getElementById('quick-bets'),
      betSlider: document.getElementById('bet-slider'),
      betInput: document.getElementById('bet-input'),
      actionButtons: document.getElementById('action-buttons'),
      btnFold: document.getElementById('btn-fold'),
      btnCall: document.getElementById('btn-call'),
      btnRaise: document.getElementById('btn-raise'),
      btnAllIn: document.getElementById('btn-allin'),

      postFoldControls: document.getElementById('post-fold-controls'),
      btnWatchRunout: document.getElementById('btn-watch-runout'),
      btnSkipReview: document.getElementById('btn-skip-review'),
      handEndedBar: document.getElementById('hand-ended-bar'),
      btnRevealTableCards: document.getElementById('btn-reveal-table-cards'),
      btnOpenReview: document.getElementById('btn-open-review'),
      btnDealNext: document.getElementById('btn-deal-next'),

      reviewOverlay: document.getElementById('review-overlay'),
      reviewTitle: document.getElementById('review-title'),
      reviewOutcomeBanner: document.getElementById('review-outcome-banner'),
      reviewShowdownStrip: document.getElementById('review-showdown-strip'),
      reviewDecisions: document.getElementById('review-decisions'),
      btnToggleTvOdds: document.getElementById('btn-toggle-tv-odds'),
      btnCopyAiReview: document.getElementById('btn-copy-ai-review'),
      btnCopyAiTable: document.getElementById('btn-copy-ai-table'),
      btnReviewClose: document.getElementById('btn-review-close'),
      btnReviewNext: document.getElementById('btn-review-next'),
      btnReviewNextBottom: document.getElementById('btn-review-next-bottom'),

      viewPreflop: document.getElementById('view-preflop'),
      viewPostflop: document.getElementById('view-postflop'),
      viewMistakes: document.getElementById('view-mistakes'),
      viewDrills: document.getElementById('view-drills'),
      viewStats: document.getElementById('view-stats'),
      viewCharts: document.getElementById('view-charts')
    };
  }

  bindEvents() {
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.addEventListener('click', () => this.switchView(btn.dataset.view));
    });

    this.el.speedToggleBtn.addEventListener('click', () => this.cycleSpeed());
    this.el.historyToggleBtn.addEventListener('click', () => this.el.historyDrawer.classList.toggle('hidden'));
    this.el.historyCloseBtn.addEventListener('click', () => this.el.historyDrawer.classList.add('hidden'));
    this.el.finishGameBtn.addEventListener('click', () => this.openFinishGameModal());
    this.el.restartGameBtn.addEventListener('click', () => this.fullRestartGame());

    this.el.finishCloseBtn.addEventListener('click', () => this.closeFinishGameModal());
    this.el.finishContinueBtn.addEventListener('click', () => this.closeFinishGameModal());
    this.el.finishModal.addEventListener('click', (e) => {
      if (e.target === this.el.finishModal) this.closeFinishGameModal();
    });
    this.el.finishCopyAiBtn.addEventListener('click', () => this.copySessionSummaryForAi());
    this.el.finishNewGameBtn.addEventListener('click', () => {
      this.el.finishModal.classList.add('hidden');
      this.startFreshGameNoPrompt();
    });

    this.el.btnFold.addEventListener('click', () => this.handleHeroAction('fold'));
    this.el.btnCall.addEventListener('click', () => {
      const legal = getLegalActions(this.tableState, 0);
      this.handleHeroAction(legal.canCheck ? 'check' : 'call');
    });
    this.el.btnRaise.addEventListener('click', () => {
      const legal = getLegalActions(this.tableState, 0);
      const valCents = Math.round((Number(this.el.betInput.value) || 0) * 100);
      this.handleHeroAction(legal.canBet ? 'bet' : 'raise', valCents);
    });
    this.el.btnAllIn.addEventListener('click', () => this.handleHeroAction('allin'));

    this.el.betSlider.addEventListener('input', () => {
      this.el.betInput.value = (Number(this.el.betSlider.value) / 100).toFixed(2);
      this.updateRaiseButtonLabel();
    });
    this.el.betInput.addEventListener('input', () => {
      const cents = Math.round((Number(this.el.betInput.value) || 0) * 100);
      this.el.betSlider.value = String(cents);
      this.updateRaiseButtonLabel();
    });

    this.el.btnWatchRunout.addEventListener('click', () => {
      this.watchAfterFold = true;
      this.el.postFoldControls.classList.add('hidden');
      this.scheduleNextTurn();
    });
    this.el.btnSkipReview.addEventListener('click', () => this.fastForwardAfterFold());
    this.el.btnRevealTableCards.addEventListener('click', () => {
      if (!this.tableState?.handComplete) return;
      this.postFoldRevealOpponents = !this.postFoldRevealOpponents;
      this.renderFullTable();
      if (!this.el.reviewOverlay.classList.contains('hidden')) {
        this.renderPostHandReview();
      }
      this.persistActiveGame();
    });
    this.el.btnOpenReview.addEventListener('click', () => {
      this.el.reviewOverlay.classList.remove('hidden');
      this.persistActiveGame();
      this.el.reviewOverlay.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    this.el.btnDealNext.addEventListener('click', () => this.dealNextHand());
    this.el.btnReviewClose.addEventListener('click', () => {
      this.el.reviewOverlay.classList.add('hidden');
      this.persistActiveGame();
    });
    this.el.btnReviewNext.addEventListener('click', () => this.dealNextHand());
    this.el.btnReviewNextBottom.addEventListener('click', () => this.dealNextHand());

    this.el.btnToggleTvOdds.addEventListener('click', () => {
      const next = this.persisted.settings.showBroadcastOdds === false;
      this.persisted.settings.showBroadcastOdds = next;
      savePersistedState(this.persisted);
      this.applyBroadcastOddsVisibility();
    });
    this.el.btnCopyAiReview.addEventListener('click', () => this.copyAiSummary(this.el.btnCopyAiReview));
    this.el.btnCopyAiTable.addEventListener('click', () => this.copyAiSummary(this.el.btnCopyAiTable));

    // Settings Modal
    this.el.settingsOpenBtn.addEventListener('click', () => this.openSettingsModal());
    this.el.settingsCloseBtn.addEventListener('click', () => this.el.settingsModal.classList.add('hidden'));
    this.el.settingsModal.addEventListener('click', (e) => {
      if (e.target === this.el.settingsModal) this.el.settingsModal.classList.add('hidden');
    });
    this.el.settingsResetBtn.addEventListener('click', () => {
      this.draftSettings = createDefaultSettings();
      this.renderDraftSettings();
    });
    this.el.settingsSaveBtn.addEventListener('click', () => this.saveDraftSettings());
  }

  clearTimers() {
    while (this.pendingTimers.length) {
      clearTimeout(this.pendingTimers.pop());
    }
    this.isAnimating = false;
  }

  schedule(fn, ms) {
    const id = setTimeout(() => {
      this.pendingTimers = this.pendingTimers.filter((t) => t !== id);
      fn();
    }, ms);
    this.pendingTimers.push(id);
  }

  getSpeedTimings() {
    return SPEED_TIMINGS[this.persisted.settings.animationSpeed] || SPEED_TIMINGS.normal;
  }

  cycleSpeed() {
    const order = ['normal', 'fast', 'instant'];
    const cur = this.persisted.settings.animationSpeed || 'normal';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    this.persisted.settings.animationSpeed = next;
    savePersistedState(this.persisted);
    this.updateTopbarState();
  }

  updateTopbarState() {
    const presetName = TABLE_PRESETS[this.persisted.settings.presetId]?.name || 'Custom Table';
    this.el.presetBadge.textContent = presetName;
    const speedCap = (this.persisted.settings.animationSpeed || 'normal');
    this.el.speedToggleBtn.textContent = `Speed: ${speedCap[0].toUpperCase() + speedCap.slice(1)}`;
    const unmastered = (this.persisted.stats.mistakeBank || []).filter((m) => !m.mastered).length;
    this.el.mistakeBadge.textContent = String(unmastered);
  }

  switchView(viewId) {
    this.activeView = viewId;
    document.querySelectorAll('.nav-tab').forEach((t) => t.classList.toggle('active', t.dataset.view === viewId));
    document.querySelectorAll('.view-panel').forEach((p) => p.classList.toggle('active', p.id === `view-${viewId}`));

    if (viewId === 'preflop') this.renderPreflopTrainerView();
    if (viewId === 'postflop') this.renderPostflopTrainerView();
    if (viewId === 'mistakes') this.renderMistakeReviewView();
    if (viewId === 'drills') this.renderFocusedDrillsView();
    if (viewId === 'stats') this.renderStatsTab();
    if (viewId === 'charts') this.renderChartsTab();
  }

  /* ==========================================================================
   * FULL 7-PLAYER TABLE LIFECYCLE
   * ======================================================================== */

  initTableAndDeal() {
    const s = this.persisted.settings;
    const players = [
      {
        id: 'hero',
        name: 'You',
        avatar: s.heroAvatar || null,
        characterName: s.heroCharacterName || 'You',
        isHuman: true,
        archetype: 'Hero',
        profile: null,
        stack: s.startingStack
      },
      ...cloneOpponents(s.opponents).map((o) => ({ ...o, isHuman: false, stack: s.startingStack }))
    ];
    this.tableState = createTableState({
      players,
      smallBlind: s.smallBlind,
      bigBlind: s.bigBlind,
      startingStack: s.startingStack,
      buttonSeat: 0,
      handNumber: 0
    });
    this.dealNextHand();
  }

  dealNextHand() {
    this.clearTimers();
    this.watchAfterFold = false;
    this.postFoldRevealOpponents = false;
    this.postFoldRunoutBoard = null;
    this.lastReviews = [];
    this.lastEquityMap = {};
    this.lastBroadcastMap = {};
    this.latestAiSummaryText = '';
    this.visibleBoardCount = 0;
    this.el.reviewOverlay.classList.add('hidden');
    this.el.postFoldControls.classList.add('hidden');
    this.el.handEndedBar.classList.add('hidden');

    this.tableState = startNewHand(this.tableState, {
      autoTopUp: this.persisted.settings.autoTopUp
    });

    this.renderFullTable();
    this.persistActiveGame();
    this.scheduleNextTurn();
  }

  renderFullTable(newlyRevealedBoardIndex = -1) {
    const st = this.tableState;
    if (!st) return;

    this.el.streetLabel.textContent = st.street.toUpperCase();
    this.el.handNumberLabel.textContent = `Hand #${st.handNumber}`;
    this.el.potValue.textContent = formatMoney(st.pot);
    this.el.potChips.innerHTML = renderPotChipsHtml(st, { compact: false, maxPerCol: 6 });
    renderChipLegend(this.el.chipLegend, st.smallBlind);
    renderSidePots(this.el.sidePotsDisplay, st);

    const displayBoard = this.postFoldRunoutBoard || st.board;
    const boardVisible = this.postFoldRunoutBoard ? displayBoard.length : this.visibleBoardCount;
    renderBoardCards(this.el.boardCards, displayBoard, boardVisible, newlyRevealedBoardIndex);

    renderTableSeats(this.el.seatsLayer, st, {
      revealShowdownCards: st.handComplete,
      revealedOpponents: this.postFoldRevealOpponents
    });

    // Status message
    if (st.handComplete && st.showdown) {
      const mainRes = st.showdown.potResults[0];
      if (mainRes) {
        const names = mainRes.winnerSeats.map((seat) => st.players[seat].name).join(' & ');
        this.el.statusBanner.textContent = `${names} won ${formatMoney(mainRes.amount)} (${mainRes.winningLabel}).`;
      }
    } else if (st.actorSeat !== null) {
      const actor = st.players[st.actorSeat];
      this.el.statusBanner.textContent = actor.isHuman
        ? `Your turn (${actor.position}) — choose your action.`
        : renderActionSummaryLine(st);
    }

    this.renderActionDock();
    this.renderHandHistory();
    this.updateAiSummaryBoxes();
  }

  updateAiSummaryBoxes() {
    if (!this.tableState) return;
    const presetName = TABLE_PRESETS[this.persisted.settings.presetId]?.name || 'Custom Table';
    this.latestAiSummaryText = buildAiHandSummary(this.tableState, {
      reviews: this.tableState.handComplete ? this.lastReviews : [],
      equityMap: this.lastEquityMap,
      presetName,
      actionLog: formatActionLog(this.tableState),
      revealedOpponents: this.postFoldRevealOpponents,
      runoutBoard: this.postFoldRunoutBoard
    });
  }

  async copyAiSummary(buttonEl) {
    this.updateAiSummaryBoxes();
    const text = this.latestAiSummaryText;
    if (!text || !buttonEl) return;
    const originalLabel = buttonEl.textContent;
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      const tmp = document.createElement('textarea');
      tmp.value = text;
      tmp.style.cssText = 'position:fixed;opacity:0;pointer-events:none;';
      document.body.appendChild(tmp);
      tmp.select();
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      tmp.remove();
    }
    buttonEl.textContent = copied ? 'Copied!' : 'Copy failed';
    setTimeout(() => { buttonEl.textContent = originalLabel; }, 1800);
  }

  renderActionDock() {
    const st = this.tableState;
    const hero = st.players[0];
    const legal = getLegalActions(st, 0);
    const heroTurn = !st.handComplete && !this.isAnimating && st.actorSeat === 0 && legal.canAct;

    this.el.hudPosition.textContent = hero.position || '—';
    this.el.hudToCall.textContent = formatMoney(heroTurn ? legal.toCall : 0);
    this.el.hudPot.textContent = formatMoney(st.pot);
    this.el.hudStack.textContent = formatMoney(hero.stack);

    if (st.handComplete) {
      this.el.actionButtons.classList.add('hidden');
      this.el.betSizingRow.classList.add('hidden');
      this.el.postFoldControls.classList.add('hidden');
      this.el.handEndedBar.classList.remove('hidden');
      if (this.el.btnRevealTableCards) {
        this.el.btnRevealTableCards.textContent = this.postFoldRevealOpponents
          ? 'Hide Folded Cards'
          : 'Show Opponents’ Cards';
      }
      return;
    }

    if (st.heroFolded && !this.watchAfterFold) {
      this.el.actionButtons.classList.add('hidden');
      this.el.betSizingRow.classList.add('hidden');
      this.el.postFoldControls.classList.remove('hidden');
      this.el.handEndedBar.classList.add('hidden');
      return;
    }

    this.el.actionButtons.classList.remove('hidden');
    this.el.handEndedBar.classList.add('hidden');
    this.el.postFoldControls.classList.add('hidden');

    if (!heroTurn) {
      this.el.betSizingRow.classList.add('hidden');
      this.el.btnFold.disabled = true;
      this.el.btnCall.disabled = true;
      this.el.btnRaise.disabled = true;
      this.el.btnAllIn.disabled = true;
      this.el.btnCall.textContent = st.heroFolded ? 'Watching hand…' : 'Waiting…';
      return;
    }

    this.el.btnFold.disabled = legal.canCheck; // Prevent accidental fold when checking is free
    this.el.btnCall.disabled = false;
    this.el.btnCall.textContent = legal.canCheck ? 'Check' : `Call ${formatMoney(legal.callAmount)}`;

    const canSizeBet = legal.canBet || legal.canRaise;
    this.el.btnRaise.disabled = !canSizeBet;
    this.el.btnAllIn.disabled = !legal.canAllIn;
    this.el.btnAllIn.textContent = `All-In (${formatMoney(legal.maxRaiseTo)})`;

    if (canSizeBet) {
      const step = Math.max(1, st.smallBlind || 5);
      this.el.betSizingRow.classList.remove('hidden');
      this.el.betSlider.min = String(legal.minRaiseTo);
      this.el.betSlider.max = String(legal.maxRaiseTo);
      this.el.betSlider.step = String(step);
      const defaultBet = this.computeDefaultBetSize(st, legal);
      this.el.betSlider.value = String(defaultBet);
      this.el.betInput.min = (legal.minRaiseTo / 100).toFixed(2);
      this.el.betInput.max = (legal.maxRaiseTo / 100).toFixed(2);
      this.el.betInput.step = (step / 100).toFixed(2);
      this.el.betInput.value = (defaultBet / 100).toFixed(2);
      this.renderQuickBetButtons(st, legal);
      this.updateRaiseButtonLabel();
    } else {
      this.el.betSizingRow.classList.add('hidden');
      this.el.btnRaise.textContent = 'Raise';
    }
  }

  computeDefaultBetSize(st, legal) {
    const unit = Math.max(1, st.smallBlind || 5);
    let target;
    if (st.street === 'preflop') {
      const limpers = st.actions.filter((a) => a.street === 'preflop' && a.type === 'limp').length;
      target = st.currentBet === st.bigBlind ? (3 + limpers) * st.bigBlind : Math.round(st.currentBet * 2.8);
    } else {
      target = Math.round(st.pot * 0.55);
    }
    const snapped = Math.round(target / unit) * unit;
    return Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, snapped));
  }

  renderQuickBetButtons(st, legal) {
    const unit = Math.max(1, st.smallBlind || 5);
    const snap = (x) => Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, Math.round(x / unit) * unit));
    const presets =
      st.street === 'preflop' && st.currentBet === st.bigBlind
        ? [
            { label: '2.5 BB', amt: snap(2.5 * st.bigBlind) },
            { label: '3 BB', amt: snap(3 * st.bigBlind) },
            { label: '4 BB', amt: snap(4 * st.bigBlind) },
            { label: '5 BB', amt: snap(5 * st.bigBlind) }
          ]
        : [
            { label: '⅓ Pot', amt: snap(st.pot * 0.33 + st.currentBet) },
            { label: '½ Pot', amt: snap(st.pot * 0.5 + st.currentBet) },
            { label: '⅔ Pot', amt: snap(st.pot * 0.67 + st.currentBet) },
            { label: 'Pot', amt: snap(st.pot + st.currentBet) }
          ];

    this.el.quickBets.innerHTML = presets
      .map((p) => {
        return `<button type="button" class="quick-bet-btn" data-amt="${p.amt}">${p.label} (${formatMoney(p.amt)})</button>`;
      })
      .join('');

    this.el.quickBets.querySelectorAll('.quick-bet-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cents = Number(btn.dataset.amt);
        this.el.betSlider.value = String(cents);
        this.el.betInput.value = (cents / 100).toFixed(2);
        this.updateRaiseButtonLabel();
      });
    });
  }

  updateRaiseButtonLabel() {
    if (!this.tableState) return;
    const legal = getLegalActions(this.tableState, 0);
    const cents = Math.round((Number(this.el.betInput.value) || 0) * 100);
    const val = Math.max(legal.minRaiseTo || 0, Math.min(legal.maxRaiseTo || 0, cents));
    if (legal.canBet) {
      this.el.btnRaise.textContent = `Bet ${formatMoney(val)}`;
    } else if (legal.canRaise) {
      this.el.btnRaise.textContent = `Raise to ${formatMoney(val)}`;
    }
  }

  handleHeroAction(type, amount = 0) {
    if (this.isAnimating || !this.tableState || this.tableState.handComplete || this.tableState.actorSeat !== 0) return;

    const prevBoardLen = this.tableState.board.length;
    this.tableState = applyAction(this.tableState, { type, amount });
    this.handleStateTransition(prevBoardLen);
  }

  handleStateTransition(prevBoardLen) {
    const st = this.tableState;
    const newBoardLen = st.board.length;
    this.persistActiveGame();

    // If Hero just folded and hand isn't over yet, pause and let Hero choose Watch vs Skip to Review
    if (st.heroFolded && !st.handComplete && !this.watchAfterFold) {
      this.visibleBoardCount = newBoardLen;
      this.renderFullTable();
      this.persistActiveGame();
      return;
    }

    // Staged community card reveal (especially 1-by-1 flop animation BEFORE betting begins!)
    if (newBoardLen > prevBoardLen) {
      this.animateBoardReveal(prevBoardLen, newBoardLen, () => {
        this.persistActiveGame();
        if (st.handComplete) {
          this.onHandCompleted();
        } else {
          this.scheduleNextTurn();
        }
      });
      return;
    }

    this.visibleBoardCount = newBoardLen;
    this.renderFullTable();

    if (st.handComplete) {
      this.onHandCompleted();
    } else {
      this.scheduleNextTurn();
    }
  }

  animateBoardReveal(fromCount, toCount, onDone) {
    this.isAnimating = true;
    const timings = this.getSpeedTimings();
    let current = fromCount;

    const step = () => {
      if (current < toCount) {
        current++;
        this.visibleBoardCount = current;
        this.renderFullTable(current - 1);
        const delay = current <= 3 ? timings.flopCardMs : timings.streetMs;
        this.schedule(step, delay);
      } else {
        this.isAnimating = false;
        this.renderFullTable();
        onDone();
      }
    };

    this.schedule(step, timings.streetMs * 0.5);
  }

  scheduleNextTurn() {
    const st = this.tableState;
    if (!st || st.handComplete || st.actorSeat === null) return;
    if (st.heroFolded && !this.watchAfterFold) return;

    const actor = st.players[st.actorSeat];
    if (actor.isHuman) {
      this.renderFullTable();
      return;
    }

    const timings = this.getSpeedTimings();
    this.schedule(() => {
      if (!this.tableState || this.tableState.handComplete) return;
      const curActor = this.tableState.players[this.tableState.actorSeat];
      if (!curActor || curActor.isHuman) return;

      const prevBoardLen = this.tableState.board.length;
      const legal = getLegalActions(this.tableState, curActor.seat);
      // Strictly leak-free view for bot!
      const publicView = getPublicTableView(this.tableState, curActor.seat);
      const botChoice = chooseOpponentAction(publicView, curActor.holeCards, legal, curActor.profile);
      this.tableState = applyAction(this.tableState, botChoice);
      this.handleStateTransition(prevBoardLen);
    }, timings.botMs);
  }

  fastForwardAfterFold() {
    this.clearTimers();
    let guard = 0;
    while (!this.tableState.handComplete && guard < 120) {
      guard++;
      const actor = this.tableState.players[this.tableState.actorSeat];
      if (!actor || actor.isHuman) break;
      const legal = getLegalActions(this.tableState, actor.seat);
      const publicView = getPublicTableView(this.tableState, actor.seat);
      const choice = chooseOpponentAction(publicView, actor.holeCards, legal, actor.profile);
      this.tableState = applyAction(this.tableState, choice);
    }
    this.visibleBoardCount = this.tableState.board.length;
    this.renderFullTable();
    this.onHandCompleted();
  }

  onHandCompleted() {
    const st = this.tableState;
    this.visibleBoardCount = st.board.length;
    this.renderFullTable();

    // Evaluate all Hero decisions strictly from stored immutable snapshots
    const reviews = evaluateHandDecisions(st.decisionSnapshots);
    this.lastReviews = reviews;

    // Persist stats, full hand log, & mistakes
    this.persisted.stats = recordCompletedHand(this.persisted.stats, {
      handState: st,
      reviews,
      snapshots: st.decisionSnapshots,
      actionLog: formatActionLog(st)
    });
    savePersistedState(this.persisted);
    this.updateTopbarState();

    // Show post-hand coaching review
    this.renderPostHandReview();
    this.persistActiveGame();

    // Kick off async Web Worker Monte Carlo range equity for each decision snapshot
    this.computeReviewEquitiesAsync(st.decisionSnapshots);
  }

  renderPostHandReview() {
    const st = this.tableState;
    const hero = st.players[0];
    const payout = st.showdown?.payouts?.[0] || 0;
    const net = payout - hero.totalBet;
    const accurateCount = this.lastReviews.filter((r) => r.assessmentMeta?.isAccurate).length;

    this.el.reviewTitle.textContent = `Hand #${st.handNumber} Review — ${accurateCount}/${this.lastReviews.length} Solid Decisions`;

    const mainPotLine = (st.showdown?.potResults || [])
      .map((r) => {
        const names = r.winnerSeats.map((s) => st.players[s].name).join(' & ');
        return `${r.name} (${formatMoney(r.amount)}): <strong>${escapeHtml(names)}</strong> — ${escapeHtml(r.winningLabel)}`;
      })
      .join('<br>');
    const uncalledEvents = (st.actions || []).filter((a) => a.type === 'uncalled_return' && a.returnedAmount > 0);
    const uncalledLine = uncalledEvents.length
      ? `<div style="font-size:12.5px;color:var(--text-muted);margin-top:4px;">${uncalledEvents
          .map((u) => `Uncalled bet of ${formatMoney(u.returnedAmount)} returned to ${escapeHtml(u.name)} (excluded from contested pot).`)
          .join('<br>')}</div>`
      : '';

    let extraFoldTools = '';
    let processReminder = '';

    const fullBoard = this.postFoldRunoutBoard || (st.board.length === 5 ? st.board : null);
    const hasHiddenOpponents = st.players.some(
      (p) => !p.isHuman && p.holeCards.length === 2 && (p.folded || !st.showdown || st.showdown.uncontested)
    );
    if (!fullBoard || (hasHiddenOpponents && !this.postFoldRevealOpponents)) {
      extraFoldTools = `
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          ${!fullBoard ? '<button class="icon-btn" id="btn-runout-board">Reveal Remaining Board Runout</button>' : ''}
          ${hasHiddenOpponents && !this.postFoldRevealOpponents ? '<button class="icon-btn" id="btn-reveal-opps">Show Opponents’ Cards</button>' : ''}
        </div>`;
    }

    if (st.heroFolded) {
      if (fullBoard) {
        const hypothetical = evaluateBestHand([...hero.holeCards, ...fullBoard]);
        processReminder = `
          <div class="process-note">
            <strong>Non-Results-Oriented Reminder:</strong> With the full runout (${escapeHtml(formatCards(fullBoard))}), your folded hand (${escapeHtml(formatCards(hero.holeCards))}) would have made <strong>${escapeHtml(hypothetical.label)}</strong>. Even if those future cards would have won the pot, folding remains the correct play whenever it was right based on the information available at the time.
          </div>`;
      } else {
        processReminder = `
          <div class="process-note">
            <strong>Process Over Outcome:</strong> Your fold is judged strictly by the cards, pot odds, and opponent actions visible when you decided—never by undealt cards.
          </div>`;
      }
    } else if (net < 0 && this.lastReviews.every((r) => r.assessmentMeta?.isAccurate)) {
      processReminder = `
        <div class="process-note">
          <strong>Good Process Despite Losing the Pot:</strong> You made sound decisions throughout this hand. In poker, loose opponents will occasionally catch lucky cards—staying disciplined is how you win long term.
        </div>`;
    } else if (net > 0 && this.lastReviews.some((r) => r.assessmentMeta?.isMistake)) {
      processReminder = `
        <div class="process-note">
          <strong>Avoid Results-Oriented Thinking:</strong> You won chips on this hand, but at least one decision was flagged as a leak. Winning a pot doesn’t make an unprofitable call or bluff correct long term.
        </div>`;
    }

    this.el.reviewOutcomeBanner.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div style="font-size:14px;line-height:1.5;">${mainPotLine}${uncalledLine}</div>
        <div style="font-family:var(--font-mono);font-weight:800;font-size:16px;color:${net >= 0 ? 'var(--good)' : 'var(--mistake)'};">
          Your Net: ${formatMoney(net, { signed: true })}
        </div>
      </div>
      ${extraFoldTools}
      ${processReminder}
    `;

    // Wire optional post-fold reveal buttons
    const runoutBtn = document.getElementById('btn-runout-board');
    if (runoutBtn) {
      runoutBtn.addEventListener('click', () => {
        this.postFoldRunoutBoard = dealRemainingBoardPreview(this.tableState);
        this.renderFullTable();
        this.renderPostHandReview();
        this.persistActiveGame();
      });
    }
    const revealOppsBtn = document.getElementById('btn-reveal-opps');
    if (revealOppsBtn) {
      revealOppsBtn.addEventListener('click', () => {
        this.postFoldRevealOpponents = true;
        this.renderFullTable();
        this.renderPostHandReview();
        this.persistActiveGame();
      });
    }

    // Showdown revealed hands strip
    const eligibleToShow = st.players.filter(
      (p) =>
        p.holeCards.length === 2 &&
        (p.isHuman || (!p.folded && st.showdown && !st.showdown.uncontested) || this.postFoldRevealOpponents)
    );
    const boardForEval = this.postFoldRunoutBoard || st.board;
    this.el.reviewShowdownStrip.innerHTML = eligibleToShow
      .map((p) => {
        const evalRes = boardForEval.length >= 5 ? evaluateBestHand([...p.holeCards, ...boardForEval]) : null;
        const won = (st.showdown?.payouts?.[p.seat] || 0) > 0;
        return `
          <div class="showdown-player-pill ${won ? 'winner' : ''}">
            ${p.avatar ? `<img class="seat-avatar sm" src="${escapeHtml(p.avatar)}" alt="${escapeHtml(p.name)}">` : ''}
            <div style="display:flex;gap:4px;">${p.holeCards.map((c) => renderCardHtml(c, { size: 'sm' })).join('')}</div>
            <div>
              <strong>${escapeHtml(p.name)}</strong> <span style="color:var(--text-muted);font-size:11px;">(${escapeHtml(p.position)})</span>
              <div style="font-size:12px;color:${won ? '#75e8b0' : 'var(--text-muted)'};">${escapeHtml(evalRes ? evalRes.label : p.folded ? 'Folded' : 'Uncontested')}</div>
            </div>
          </div>`;
      })
      .join('');

    // Render every chronological decision card
    if (this.lastReviews.length === 0) {
      this.el.reviewDecisions.innerHTML = '<div class="card-box">No voluntary decisions were required from you in this hand.</div>';
    } else {
      this.el.reviewDecisions.innerHTML = this.lastReviews
        .map((rev) =>
          renderDecisionCardHtml(rev, {
            broadcastOdds: this.lastBroadcastMap[rev.decisionIndex] || null,
            showBroadcastSlot: true
          })
        )
        .join('');
    }

    this.applyBroadcastOddsVisibility();
    this.el.reviewOverlay.classList.remove('hidden');
    this.updateAiSummaryBoxes();
  }

  applyBroadcastOddsVisibility() {
    const show = this.persisted.settings.showBroadcastOdds !== false;
    if (this.el.reviewDecisions) {
      this.el.reviewDecisions.classList.toggle('hide-tv-odds', !show);
    }
    if (this.el.btnToggleTvOdds) {
      this.el.btnToggleTvOdds.textContent = show ? 'Hide TV Odds' : 'Show TV Odds';
      this.el.btnToggleTvOdds.setAttribute('aria-pressed', String(show));
    }
  }

  async computeReviewEquitiesAsync(snapshots) {
    if (!snapshots || snapshots.length === 0) return;
    const handNum = this.tableState?.handNumber;
    const reviewByKey = new Map((this.lastReviews || []).map((r) => [r.decisionIndex, r]));

    // Preserve synchronous rangeEquity already used by the coaching engine so UI and explanation always match
    const items = [];
    for (const snap of snapshots) {
      const existing = reviewByKey.get(snap.decisionIndex)?.stats?.rangeEquity;
      if (existing) {
        this.lastEquityMap[snap.decisionIndex] = existing;
      } else {
        items.push({
          key: snap.decisionIndex,
          heroCards: snap.heroCards,
          board: snap.board,
          opponents: snap.opponentsInHand,
          allActionsSoFar: snap.allActionsSoFar || snap.streetActions || [],
          heroSeat: snap.heroSeat ?? 0,
          eligiblePots: snap.heroEligiblePots?.length > 1 ? snap.heroEligiblePots : null,
          iterations: 600,
          seed: buildDeterministicEquitySeed(snap)
        });
      }
    }

    try {
      const results = items.length ? await this.runEquityTask('batchRangeEquity', { items }) : [];
      if (!this.tableState || this.tableState.handNumber !== handNum) return;

      for (const res of results || []) {
        this.lastEquityMap[res.key] = res;
        const slot = this.el.reviewDecisions.querySelector(`[data-equity-slot="${res.key}"]`);
        if (slot) {
          const seTxt = res.exact ? 'exact vs range' : `±${res.stdErrorPct ?? 2}% MC, ${res.iterations} sims`;
          slot.innerHTML = `Est. Range Equity: <strong>${res.equityPct}%</strong> <span style="opacity:0.75;">(${seTxt})</span>`;
          if (res.methodology) slot.title = res.methodology;
        }
      }
      this.updateAiSummaryBoxes();
      attachHandLogEquities(this.persisted.stats, handNum, this.lastEquityMap);
      savePersistedState(this.persisted);

      // Post-hand TV Broadcast Odds: show EVERY active player's actual cards & exact/MC win %
      // at each decision point (strictly post-hand reveal — never used for coaching grades!)
      const st = this.tableState;
      if (st && st.handComplete) {
        const broadcastItems = snapshots
          .map((snap) => {
            const activeSeats = [snap.heroSeat, ...(snap.opponentsInHand || []).map((o) => o.seat)];
            const seen = new Set();
            const activePlayers = [];
            for (const sId of activeSeats) {
              if (seen.has(sId)) continue;
              seen.add(sId);
              const pl = st.players[sId];
              if (!pl || !pl.holeCards || pl.holeCards.length !== 2) continue;
              activePlayers.push({
                seat: pl.seat,
                name: pl.name,
                position: pl.position,
                isHuman: pl.isHuman,
                foldedLater: Boolean(pl.folded),
                holeCards: pl.holeCards
              });
            }
            return {
              key: snap.decisionIndex,
              players: activePlayers,
              board: snap.board,
              iterations: 1200,
              seed: buildDeterministicEquitySeed(snap)
            };
          })
          .filter((item) => item.players.length >= 2);

        if (broadcastItems.length) {
          const broadcastResults = await this.runEquityTask('batchBroadcastOdds', { items: broadcastItems });
          if (!this.tableState || this.tableState.handNumber !== handNum) return;
          for (const entry of broadcastResults || []) {
            if (!entry.data) continue;
            this.lastBroadcastMap[entry.key] = entry.data;
            const slot = this.el.reviewDecisions.querySelector(`[data-broadcast-slot="${entry.key}"]`);
            if (slot) {
              slot.innerHTML = renderBroadcastOddsHtml(entry.data);
            }
          }
        }
      }
    } catch {
      // Ignore worker cancellation on rapid hand deal
    }
  }

  renderHandHistory() {
    const entries = formatActionLog(this.tableState);
    let lastStreet = '';
    const html = [];
    for (const e of entries) {
      if (e.street !== lastStreet) {
        lastStreet = e.street;
        html.push(`<div class="history-street-tag">${escapeHtml(e.street)}</div>`);
      }
      const isHero = e.seat === 0;
      html.push(`<div class="history-entry ${isHero ? 'is-hero' : ''}">${escapeHtml(e.text)}</div>`);
    }
    this.el.historyList.innerHTML = html.join('');
    this.el.historyList.scrollTop = this.el.historyList.scrollHeight;
  }

  /* ==========================================================================
   * STARTING-HAND TRAINER (30 RANDOM PREFLOP HANDS)
   * ======================================================================== */

  createNewPreflopSession(target = 30) {
    return {
      target,
      completed: 0,
      accurate: 0,
      current: generatePreflopDrillScenario(this.persisted.settings.opponents),
      feedback: null,
      history: []
    };
  }

  renderPreflopTrainerView() {
    const sess = this.preflopSession;
    const done = sess.completed >= sess.target && !sess.feedback;

    if (done) {
      const pct = Math.round((sess.accurate / sess.target) * 100);
      this.el.viewPreflop.innerHTML = `
        <div class="page-container">
          <div class="card-box" style="text-align:center;padding:30px;">
            <span class="eyebrow">30-Hand Session Complete</span>
            <h1 style="margin:8px 0;">${sess.accurate} / ${sess.target} Solid Decisions (${pct}%)</h1>
            <p style="color:var(--text-muted);max-width:520px;margin:0 auto 20px;">
              Every hand was randomly dealt across 6-handed positions, limpers, and raises—focusing on position-dependent discipline rather than a fixed fold percentage.
            </p>
            <button class="btn btn-raise" id="btn-preflop-restart">Start New 30-Hand Session</button>
          </div>
        </div>`;
      document.getElementById('btn-preflop-restart').addEventListener('click', () => {
        this.preflopSession = this.createNewPreflopSession();
        this.renderPreflopTrainerView();
      });
      return;
    }

    const sc = sess.current;
    const snap = sc.snapshot;
    const accSoFar = sess.completed ? Math.round((sess.accurate / sess.completed) * 100) : 0;

    this.el.viewPreflop.innerHTML = `
      <div class="page-container trainer-stage">
        <div class="section-header">
          <div>
            <h1>Starting-Hand Trainer</h1>
            <p>Hand ${Math.min(sess.target, sess.completed + (sess.feedback ? 0 : 1))} of ${sess.target} · Session Accuracy: <strong>${accSoFar}%</strong></p>
          </div>
          <button class="icon-btn" id="btn-preflop-reset">Restart 30 Hands</button>
        </div>

        <div class="trainer-felt">
          <div class="center-meta">
            <span class="street-pill">${escapeHtml(snap.heroPosition)}</span>
            <span class="hand-num">Pot: ${formatMoney(snap.pot)} · To Call: ${formatMoney(snap.toCall)} · Effective: ${formatMoney(snap.effectiveStack)}</span>
          </div>
          <div class="trainer-prompt">${escapeHtml(sc.promptSummary)}</div>
          <div class="trainer-cards-row">
            ${snap.heroCards.map((c) => renderCardHtml(c, { size: 'lg' })).join('')}
          </div>
          ${
            !sess.feedback
              ? `<div class="trainer-actions">
                  ${snap.toCall > 0 ? '<button class="btn btn-fold" data-pre-act="fold">Fold</button>' : ''}
                  <button class="btn btn-check-call" data-pre-act="${snap.toCall === 0 ? 'check' : 'call'}">${snap.toCall === 0 ? 'Check' : snap.raisesBefore === 0 ? `Limp (${formatMoney(snap.toCall)})` : `Call (${formatMoney(snap.toCall)})`}</button>
                  <button class="btn btn-raise" data-pre-act="raise">Raise</button>
                </div>`
              : `<button class="btn btn-raise" id="btn-preflop-next">${sess.completed >= sess.target ? 'View Session Summary' : 'Next Starting Hand →'}</button>`
          }
        </div>

        ${sess.feedback ? renderDecisionCardHtml(sess.feedback) : ''}
      </div>
    `;

    document.getElementById('btn-preflop-reset').addEventListener('click', () => {
      this.preflopSession = this.createNewPreflopSession();
      this.renderPreflopTrainerView();
    });

    this.el.viewPreflop.querySelectorAll('[data-pre-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.preAct;
        const type = act === 'call' && snap.raisesBefore === 0 ? 'limp' : act;
        const choice = {
          type,
          amount: type === 'call' || type === 'limp' ? snap.toCall : type === 'raise' ? Math.max(snap.bigBlind * 3, snap.currentBet * 3) : 0,
          toAmount: type === 'raise' ? Math.max(snap.bigBlind * 3, snap.currentBet * 3) : snap.currentBet
        };
        const rev = gradeDrillAction(snap, choice);
        sess.feedback = rev;
        sess.completed += 1;
        if (rev.assessmentMeta?.isAccurate) sess.accurate += 1;
        this.persisted.stats = recordDrillDecision(this.persisted.stats, { ...snap, chosenAction: choice }, rev);
        savePersistedState(this.persisted);
        this.updateTopbarState();
        this.renderPreflopTrainerView();
      });
    });

    const nextBtn = document.getElementById('btn-preflop-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        sess.feedback = null;
        if (sess.completed < sess.target) {
          sess.current = generatePreflopDrillScenario(this.persisted.settings.opponents);
        }
        this.renderPreflopTrainerView();
      });
    }
  }

  /* ==========================================================================
   * POSTFLOP TRAINER (COHERENT SIMULATED PREFLOP ACTION)
   * ======================================================================== */

  renderPostflopTrainerView() {
    if (!this.postflopCurrent) {
      this.postflopCurrent = generatePostflopDrillScenario(this.persisted.settings.opponents);
    }
    const sc = this.postflopCurrent;
    const snap = sc.snapshot;

    this.el.viewPostflop.innerHTML = `
      <div class="page-container trainer-stage">
        <div class="section-header">
          <div>
            <h1>Postflop Trainer</h1>
            <p>Realistic flops, turns, and rivers generated from coherent 6-handed preflop action.</p>
          </div>
          <button class="icon-btn" id="btn-postflop-skip">New Postflop Spot</button>
        </div>

        <div class="trainer-felt">
          <div class="center-meta">
            <span class="street-pill">${escapeHtml(snap.street.toUpperCase())} · ${escapeHtml(snap.heroPosition)}</span>
            <span class="hand-num">Pot: ${formatMoney(snap.pot)} · To Call: ${formatMoney(snap.toCall)} · Opponents: ${snap.activeOpponentCount} · SPR: ${snap.spr}</span>
          </div>
          <div class="trainer-prompt">${escapeHtml(sc.promptSummary)}</div>
          <div class="trainer-cards-row">
            <div>
              <div class="mini-cards-label" style="margin-bottom:6px;">Your Cards</div>
              <div style="display:flex;gap:6px;">${snap.heroCards.map((c) => renderCardHtml(c)).join('')}</div>
            </div>
            <div>
              <div class="mini-cards-label" style="margin-bottom:6px;">Board</div>
              <div style="display:flex;gap:6px;">${snap.board.map((c) => renderCardHtml(c)).join('')}</div>
            </div>
          </div>
          ${
            !this.postflopFeedback
              ? this.renderTrainerActionButtons(snap, 'data-post-act')
              : '<button class="btn btn-raise" id="btn-postflop-next">Next Postflop Spot →</button>'
          }
        </div>

        ${this.postflopFeedback ? renderDecisionCardHtml(this.postflopFeedback) : ''}
      </div>
    `;

    document.getElementById('btn-postflop-skip').addEventListener('click', () => {
      this.postflopFeedback = null;
      this.postflopCurrent = generatePostflopDrillScenario(this.persisted.settings.opponents);
      this.renderPostflopTrainerView();
    });

    this.el.viewPostflop.querySelectorAll('[data-post-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const choice = this.buildTrainerChoice(snap, btn.dataset.postAct);
        const rev = gradeDrillAction(snap, choice);
        this.postflopFeedback = rev;
        this.persisted.stats = recordDrillDecision(this.persisted.stats, { ...snap, chosenAction: choice }, rev);
        savePersistedState(this.persisted);
        this.updateTopbarState();
        this.renderPostflopTrainerView();
      });
    });

    const nextBtn = document.getElementById('btn-postflop-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        this.postflopFeedback = null;
        this.postflopCurrent = generatePostflopDrillScenario(this.persisted.settings.opponents);
        this.renderPostflopTrainerView();
      });
    }
  }

  /* ==========================================================================
   * MISTAKE REVIEW (BLIND REPLAY OF PAST MISTAKES)
   * ======================================================================== */

  renderMistakeReviewView() {
    const bank = (this.persisted.stats.mistakeBank || []).filter((m) => !m.mastered);
    if (bank.length === 0) {
      this.el.viewMistakes.innerHTML = `
        <div class="page-container">
          <div class="card-box" style="text-align:center;padding:34px;">
            <span class="eyebrow">Mistake Review Queue</span>
            <h1 style="margin:8px 0;">All Caught Up!</h1>
            <p style="color:var(--text-muted);max-width:500px;margin:0 auto 18px;">
              Whenever you make a likely or significant mistake at the poker table or in trainers, it is saved here so you can replay the exact spot blind without seeing the recommendation first.
            </p>
            <button class="btn btn-raise" id="btn-go-table">Return to Poker Table</button>
          </div>
        </div>`;
      document.getElementById('btn-go-table').addEventListener('click', () => this.switchView('table'));
      return;
    }

    if (this.mistakeIndex >= bank.length) this.mistakeIndex = 0;
    const item = bank[this.mistakeIndex];
    const snap = item.snapshot;

    this.el.viewMistakes.innerHTML = `
      <div class="page-container trainer-stage">
        <div class="section-header">
          <div>
            <h1>Mistake Review (Blind Replay)</h1>
            <p>${bank.length} saved mistake${bank.length === 1 ? '' : 's'} to master · Spot ${this.mistakeIndex + 1} of ${bank.length}</p>
          </div>
          <span class="badge-pill">Answer hidden until you act</span>
        </div>

        <div class="trainer-felt">
          <div class="center-meta">
            <span class="street-pill">${escapeHtml(snap.street.toUpperCase())} · ${escapeHtml(snap.heroPosition)}</span>
            <span class="hand-num">Pot: ${formatMoney(snap.pot)} · To Call: ${formatMoney(snap.toCall)} · Opponents: ${snap.activeOpponentCount}</span>
          </div>
          <div class="trainer-prompt">
            Replay this spot from a previous hand. Previously you chose <strong>${escapeHtml(item.originalChosen)}</strong>. What is the stronger play here?
          </div>
          <div class="trainer-cards-row">
            <div>
              <div class="mini-cards-label" style="margin-bottom:6px;">Your Cards</div>
              <div style="display:flex;gap:6px;">${snap.heroCards.map((c) => renderCardHtml(c)).join('')}</div>
            </div>
            ${
              snap.board?.length
                ? `<div><div class="mini-cards-label" style="margin-bottom:6px;">Board</div><div style="display:flex;gap:6px;">${snap.board.map((c) => renderCardHtml(c)).join('')}</div></div>`
                : ''
            }
          </div>
          ${
            !this.mistakeFeedback
              ? this.renderTrainerActionButtons(snap, 'data-mistake-act')
              : `<div style="display:flex;gap:10px;flex-wrap:wrap;">
                  ${this.mistakeFeedback.assessmentMeta?.isAccurate ? '<button class="btn btn-raise" id="btn-mistake-master">Mark Mastered & Next →</button>' : ''}
                  <button class="btn btn-secondary" id="btn-mistake-next">Next Mistake →</button>
                </div>`
          }
        </div>

        ${this.mistakeFeedback ? renderDecisionCardHtml(this.mistakeFeedback) : ''}
      </div>
    `;

    this.el.viewMistakes.querySelectorAll('[data-mistake-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const choice = this.buildTrainerChoice(snap, btn.dataset.mistakeAct);
        this.mistakeFeedback = gradeDrillAction(snap, choice);
        this.renderMistakeReviewView();
      });
    });

    const masterBtn = document.getElementById('btn-mistake-master');
    if (masterBtn) {
      masterBtn.addEventListener('click', () => {
        const entry = this.persisted.stats.mistakeBank.find((m) => m.id === item.id);
        if (entry) entry.mastered = true;
        savePersistedState(this.persisted);
        this.updateTopbarState();
        this.mistakeFeedback = null;
        this.renderMistakeReviewView();
      });
    }

    const nextBtn = document.getElementById('btn-mistake-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        this.mistakeFeedback = null;
        this.mistakeIndex = (this.mistakeIndex + 1) % bank.length;
        this.renderMistakeReviewView();
      });
    }
  }

  /* ==========================================================================
   * FOCUSED DRILLS (9 CURATED SKILL PACKS)
   * ======================================================================== */

  launchDrillById(drillId) {
    const pack = FOCUSED_DRILLS.find((d) => d.id === drillId) || FOCUSED_DRILLS[0];
    this.activeDrillPack = pack;
    this.activeDrillIdx = 0;
    this.drillFeedback = null;
    this.switchView('drills');
  }

  renderFocusedDrillsView() {
    if (!this.activeDrillPack) {
      this.el.viewDrills.innerHTML = `
        <div class="page-container">
          <div class="section-header">
            <div>
              <h1>Focused Drills</h1>
              <p>Curated home-game training packs kept strictly separate from the unbiased randomized poker table.</p>
            </div>
          </div>
          <div class="drill-grid">
            ${FOCUSED_DRILLS.map(
              (pack) => `
              <button class="drill-tile" data-drill-pack="${escapeHtml(pack.id)}">
                <h3>${escapeHtml(pack.name)}</h3>
                <p>${escapeHtml(pack.description)}</p>
                <span class="drill-meta">${pack.scenarios.length} Curated Scenarios →</span>
              </button>`
            ).join('')}
          </div>
        </div>
      `;
      this.el.viewDrills.querySelectorAll('[data-drill-pack]').forEach((btn) => {
        btn.addEventListener('click', () => this.launchDrillById(btn.dataset.drillPack));
      });
      return;
    }

    const pack = this.activeDrillPack;
    const spec = pack.scenarios[this.activeDrillIdx];
    const sc = buildCuratedScenario(spec, this.persisted.settings.opponents);
    const snap = sc.snapshot;

    this.el.viewDrills.innerHTML = `
      <div class="page-container trainer-stage">
        <div class="section-header">
          <div>
            <h1>${escapeHtml(pack.name)}</h1>
            <p>Scenario ${this.activeDrillIdx + 1} of ${pack.scenarios.length}: ${escapeHtml(sc.title)}</p>
          </div>
          <button class="icon-btn" id="btn-drill-back">← All Drill Packs</button>
        </div>

        <div class="trainer-felt">
          <div class="center-meta">
            <span class="street-pill">${escapeHtml(snap.street.toUpperCase())} · ${escapeHtml(snap.heroPosition)}</span>
            <span class="hand-num">Pot: ${formatMoney(snap.pot)} · To Call: ${formatMoney(snap.toCall)} · Effective Stack: ${formatMoney(snap.effectiveStack)}</span>
          </div>
          <div class="trainer-prompt">${escapeHtml(sc.promptSummary)}</div>
          <div class="trainer-cards-row">
            <div>
              <div class="mini-cards-label" style="margin-bottom:6px;">Your Cards</div>
              <div style="display:flex;gap:6px;">${snap.heroCards.map((c) => renderCardHtml(c)).join('')}</div>
            </div>
            ${
              snap.board.length
                ? `<div><div class="mini-cards-label" style="margin-bottom:6px;">Board</div><div style="display:flex;gap:6px;">${snap.board.map((c) => renderCardHtml(c)).join('')}</div></div>`
                : ''
            }
          </div>
          ${
            !this.drillFeedback
              ? this.renderTrainerActionButtons(snap, 'data-drill-act')
              : `<button class="btn btn-raise" id="btn-drill-next">${this.activeDrillIdx + 1 < pack.scenarios.length ? 'Next Scenario →' : 'Finish Pack & Return'}</button>`
          }
        </div>

        ${this.drillFeedback ? renderDecisionCardHtml(this.drillFeedback) : ''}
      </div>
    `;

    document.getElementById('btn-drill-back').addEventListener('click', () => {
      this.activeDrillPack = null;
      this.drillFeedback = null;
      this.renderFocusedDrillsView();
    });

    this.el.viewDrills.querySelectorAll('[data-drill-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const choice = this.buildTrainerChoice(snap, btn.dataset.drillAct);
        this.drillFeedback = gradeDrillAction(snap, choice);
        this.renderFocusedDrillsView();
      });
    });

    const nextBtn = document.getElementById('btn-drill-next');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        this.drillFeedback = null;
        if (this.activeDrillIdx + 1 < pack.scenarios.length) {
          this.activeDrillIdx += 1;
        } else {
          this.activeDrillPack = null;
        }
        this.renderFocusedDrillsView();
      });
    }
  }

  renderTrainerActionButtons(snap, attr) {
    if (snap.toCall === 0) {
      const betEst = Math.max(snap.bigBlind || 10, Math.round((snap.pot * 0.6) / 5) * 5);
      return `
        <div class="trainer-actions">
          <button class="btn btn-check-call" ${attr}="check">Check</button>
          <button class="btn btn-raise" ${attr}="${snap.street === 'preflop' ? 'raise' : 'bet'}">${snap.street === 'preflop' ? 'Raise' : `Bet (~${formatMoney(betEst)})`}</button>
        </div>`;
    }
    const callLabel = snap.street === 'preflop' && snap.raisesBefore === 0 ? `Limp (${formatMoney(snap.toCall)})` : `Call (${formatMoney(snap.toCall)})`;
    return `
      <div class="trainer-actions">
        <button class="btn btn-fold" ${attr}="fold">Fold</button>
        <button class="btn btn-check-call" ${attr}="call">${callLabel}</button>
        <button class="btn btn-raise" ${attr}="raise">Raise</button>
      </div>`;
  }

  buildTrainerChoice(snap, act) {
    const unit = Math.max(1, snap.smallBlind || 5);
    if (act === 'fold') return { type: 'fold', amount: 0, toAmount: 0 };
    if (act === 'check') return { type: 'check', amount: 0, toAmount: 0 };
    if (act === 'call') {
      const isLimp = snap.street === 'preflop' && snap.raisesBefore === 0;
      return { type: isLimp ? 'limp' : 'call', amount: snap.toCall, toAmount: snap.currentBet };
    }
    if (act === 'bet') {
      const amt = Math.max(snap.bigBlind || 10, Math.round((snap.pot * 0.6) / unit) * unit);
      return { type: 'bet', amount: amt, toAmount: amt };
    }
    const target =
      snap.street === 'preflop'
        ? Math.max((3 + (snap.limpersBefore || 0)) * (snap.bigBlind || 10), snap.currentBet * 3)
        : Math.max(snap.currentBet * 2.5, Math.round((snap.pot * 0.75) / unit) * unit);
    const snapped = Math.round(target / unit) * unit;
    return { type: 'raise', amount: snapped, toAmount: snapped };
  }

  /* ==========================================================================
   * STATS & REFERENCE VIEWS
   * ======================================================================== */

  renderStatsTab() {
    renderStatsView(this.el.viewStats, this.persisted.stats, this.statsScope);

    this.el.viewStats.querySelectorAll('[data-stats-scope]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.statsScope = btn.dataset.statsScope;
        this.renderStatsTab();
      });
    });

    this.el.viewStats.querySelectorAll('[data-launch-drill]').forEach((btn) => {
      btn.addEventListener('click', () => this.launchDrillById(btn.dataset.launchDrill));
    });

    const resetSess = document.getElementById('btn-reset-session-stats');
    if (resetSess) {
      resetSess.addEventListener('click', () => {
        this.persisted = resetSessionStats(this.persisted);
        this.renderStatsTab();
      });
    }
    const resetAll = document.getElementById('btn-reset-all-stats');
    if (resetAll) {
      resetAll.addEventListener('click', () => {
        if (confirm('Reset all lifetime statistics and mistake history?')) {
          this.persisted = resetAllStats(this.persisted);
          this.updateTopbarState();
          this.renderStatsTab();
        }
      });
    }
  }

  renderChartsTab() {
    renderReferenceView(this.el.viewCharts, {
      scenarioId: this.chartScenarioId,
      selectedCell: this.chartSelectedHand,
      opponents: this.persisted.settings.opponents
    });

    const sel = document.getElementById('chart-scenario-select');
    if (sel) {
      sel.addEventListener('change', () => {
        this.chartScenarioId = sel.value;
        this.chartSelectedHand = null;
        this.renderChartsTab();
      });
    }

    this.el.viewCharts.querySelectorAll('[data-matrix-hand]').forEach((cellBtn) => {
      cellBtn.addEventListener('click', () => {
        const handCode = cellBtn.dataset.matrixHand;
        // Re-fetch selected cell object by finding it in matrix
        import('./reference.js').then(({ buildMatrixForScenario }) => {
          const { grid } = buildMatrixForScenario(this.chartScenarioId, this.persisted.settings.opponents);
          this.chartSelectedHand = grid.flat().find((c) => c.notation === handCode) || null;
          this.renderChartsTab();
        });
      });
    });
  }

  /* ==========================================================================
   * SETTINGS MODAL
   * ======================================================================== */

  openSettingsModal() {
    this.draftSettings = structuredClone(this.persisted.settings);
    this.renderDraftSettings();
    this.el.settingsModal.classList.remove('hidden');
  }

  renderDraftSettings() {
    renderSettingsModal(this.el.settingsBody, this.draftSettings);

    document.getElementById('set-preset').addEventListener('change', (e) => {
      const id = e.target.value;
      this.draftSettings.presetId = id;
      if (id !== 'custom' && TABLE_PRESETS[id]) {
        // Preserve current character avatars/names when switching table style preset
        const nextOpps = TABLE_PRESETS[id].opponents();
        this.draftSettings.opponents = nextOpps.map((o, i) => ({
          ...o,
          name: this.draftSettings.opponents[i]?.name || o.name,
          avatar: this.draftSettings.opponents[i]?.avatar || null
        }));
      }
      this.renderDraftSettings();
    });

    const shuffleBtn = document.getElementById('btn-shuffle-avatars');
    if (shuffleBtn) {
      shuffleBtn.addEventListener('click', () => {
        if (this.avatarCatalog.length) {
          const cast = assignRandomTableAvatars(this.draftSettings.opponents, this.avatarCatalog);
          this.draftSettings.heroAvatar = cast.heroAvatar;
          this.draftSettings.heroCharacterName = cast.heroCharacterName;
          this.draftSettings.opponents = cast.opponents;
          this.renderDraftSettings();
        }
      });
    }

    this.el.settingsBody.querySelectorAll('input[data-opp-idx]').forEach((slider) => {
      slider.addEventListener('input', () => {
        const idx = Number(slider.dataset.oppIdx);
        const key = slider.dataset.traitKey;
        const val = Number(slider.value);
        this.draftSettings.opponents[idx].profile[key] = val;
        this.draftSettings.presetId = 'custom';
        const valEl = this.el.settingsBody.querySelector(`[data-trait-val="${idx}-${key}"]`);
        if (valEl) valEl.textContent = `${Math.round(val * 100)}%`;
        const presetSel = document.getElementById('set-preset');
        if (presetSel) presetSel.value = 'custom';
      });
    });
  }

  saveDraftSettings() {
    const sb = Math.max(1, Math.round((Number(document.getElementById('set-sb').value) || 0.05) * 100));
    const bb = Math.max(sb * 2, Math.round((Number(document.getElementById('set-bb').value) || 0.10) * 100));
    const stack = Math.max(bb * 10, Math.round((Number(document.getElementById('set-stack').value) || 10) * 100));
    const speed = document.getElementById('set-speed').value;
    const autoTopUp = document.getElementById('set-autotopup').checked;

    this.persisted.settings = {
      ...this.draftSettings,
      smallBlind: sb,
      bigBlind: bb,
      startingStack: stack,
      animationSpeed: speed,
      autoTopUp
    };
    savePersistedState(this.persisted);
    this.updateTopbarState();
    this.el.settingsModal.classList.add('hidden');
    this.persisted = clearActiveGame(this.persisted);
    this.initTableAndDeal();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__holdemApp = new PokerTrainerApp();
});
