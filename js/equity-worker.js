/**
 * Web Worker for asynchronous Monte Carlo equity estimation so the UI never blocks.
 */

import { estimateRangeEquity, estimateActualCardsEquity, calculateBroadcastOdds } from './equity.js';

self.onmessage = (event) => {
  const { id, task, payload } = event.data || {};
  try {
    let result = null;
    if (task === 'rangeEquity') {
      result = estimateRangeEquity(payload);
    } else if (task === 'actualEquity') {
      result = estimateActualCardsEquity(payload);
    } else if (task === 'batchRangeEquity') {
      result = (payload.items || []).map((item) => ({
        key: item.key,
        ...estimateRangeEquity(item)
      }));
    } else if (task === 'batchBroadcastOdds') {
      result = (payload.items || []).map((item) => ({
        key: item.key,
        data: calculateBroadcastOdds(item)
      }));
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};
