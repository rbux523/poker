/**
 * LocalStorage persistence for settings, opponent profiles, statistics,
 * and mistake review bank. Safely falls back to in-memory storage when
 * running in Node tests or privacy-restricted environments.
 */

import { TABLE_PRESETS } from './opponents.js';
import { createInitialStatsState, createEmptyBucket } from './stats.js';

export const STORAGE_KEY = 'holdem-coach-state-v1';
const PROFILE_TUNING_VERSION = 2;

export function createDefaultSettings() {
  return {
    smallBlind: 1,
    bigBlind: 2,
    startingStack: 200,
    animationSpeed: 'normal', // 'normal' | 'fast' | 'instant'
    presetId: 'casual_home',
    profileTuningVersion: PROFILE_TUNING_VERSION,
    heroAvatar: null,
    heroCharacterName: null,
    opponents: TABLE_PRESETS.casual_home.opponents(),
    autoTopUp: true,
    showFoldRunoutOption: true
  };
}

export function createDefaultPersistedState() {
  return {
    version: 1,
    settings: createDefaultSettings(),
    stats: createInitialStatsState(),
    activeGame: null
  };
}

function getStorage(customStorage = null) {
  if (customStorage) return customStorage;
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadPersistedState(customStorage = null) {
  const defaults = createDefaultPersistedState();
  const store = getStorage(customStorage);
  if (!store) return defaults;

  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;

    const presetId = parsed.settings?.presetId || defaults.settings.presetId;
    const needsProfileUpgrade =
      presetId !== 'custom' &&
      TABLE_PRESETS[presetId] &&
      (parsed.settings?.profileTuningVersion || 1) < PROFILE_TUNING_VERSION;

    let loadedOpponents =
      Array.isArray(parsed.settings?.opponents) && parsed.settings.opponents.length === 5
        ? parsed.settings.opponents
        : defaults.settings.opponents;

    if (needsProfileUpgrade) {
      const freshPreset = TABLE_PRESETS[presetId].opponents();
      loadedOpponents = freshPreset.map((fp, i) => ({
        ...fp,
        name: loadedOpponents[i]?.name || fp.name,
        avatar: loadedOpponents[i]?.avatar || null
      }));
    }

    let activeGame =
      parsed.activeGame &&
      parsed.activeGame.tableState &&
      Array.isArray(parsed.activeGame.tableState.players) &&
      parsed.activeGame.tableState.players.length === 6
        ? parsed.activeGame
        : null;

    if (needsProfileUpgrade && activeGame) {
      for (let i = 1; i < activeGame.tableState.players.length; i++) {
        activeGame.tableState.players[i].profile = { ...loadedOpponents[i - 1].profile };
        activeGame.tableState.players[i].archetype = loadedOpponents[i - 1].archetype;
      }
    }

    return {
      version: 1,
      settings: {
        ...defaults.settings,
        ...(parsed.settings || {}),
        profileTuningVersion: PROFILE_TUNING_VERSION,
        opponents: loadedOpponents
      },
      stats: {
        session: { ...createEmptyBucket(), ...(parsed.stats?.session || {}) },
        lifetime: { ...createEmptyBucket(), ...(parsed.stats?.lifetime || {}) },
        mistakeBank: Array.isArray(parsed.stats?.mistakeBank) ? parsed.stats.mistakeBank : []
      },
      activeGame
    };
  } catch {
    return defaults;
  }
}

export function savePersistedState(state, customStorage = null) {
  const store = getStorage(customStorage);
  if (!store) return false;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function resetSessionStats(state, customStorage = null) {
  const next = {
    ...state,
    stats: {
      ...state.stats,
      session: createEmptyBucket()
    }
  };
  savePersistedState(next, customStorage);
  return next;
}

export function clearActiveGame(state, customStorage = null) {
  const next = {
    ...state,
    activeGame: null
  };
  savePersistedState(next, customStorage);
  return next;
}

export function resetAllStats(state, customStorage = null) {
  const next = {
    ...state,
    stats: createInitialStatsState()
  };
  savePersistedState(next, customStorage);
  return next;
}
