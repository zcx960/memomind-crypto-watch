import { createGMPlugin } from './vendor/gm-plugin-web-sdk.esm.js';
import { createMarketFeed, verifyWatchlist } from './market.js';
import { createHud } from './hud.js';
import { DEFAULT_WATCHLIST, normalizeWatchlist, QUOTES } from './watchlist.js';

const get = (id) => document.getElementById(id);
const statusLabels = {
  waiting: '正在连接行情',
  offline: '暂未收到行情 · 请检查网络',
  live: '实时行情',
  polling: '轮询更新 · 约 5 秒',
  stale: '部分或全部行情已过期',
  paused: '已暂停',
};
const market = createMarketFeed();
const gm = createGMPlugin({ timeoutMs: 6_000 });
const hud = createHud(gm.display);
const STORAGE_KEY = 'watchlist-v1';
const form = get('watchlist-form');
const symbolsInput = get('symbols');
const quoteInput = get('quote');
let rows = [];
let settingsRevision = 0;
let verification;
let bridgeReady = false;
let lifecycle = 'running';
let connected = true;
let disposed = false;
let retryDisplayAt = 0;
let subscriptionId;
let interval;
let bridgeStarting = false;

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function formatTime(timestamp) {
  return timestamp ? new Date(timestamp).toLocaleTimeString('en-GB', { hour12: false }) : '';
}

function showSettings(config) {
  symbolsInput.value = config.symbols.join(', ');
  quoteInput.value = config.quote;
}

function applySettings(config) {
  showSettings(config);
  market.setWatchlist(config);
  render();
}

function syncRows(view) {
  setText(get('quote-heading'), '最新价 · ' + view.quote);
  if (rows.length === view.rows.length && rows.every(({ symbol }, index) => symbol === view.rows[index].symbol)) return;
  const body = get('quotes');
  body.replaceChildren();
  rows = view.rows.map(({ symbol }) => {
    const row = body.insertRow();
    const title = document.createElement('th');
    title.scope = 'row';
    title.textContent = symbol;
    row.append(title);
    return { symbol, row, price: row.insertCell(), change: row.insertCell() };
  });
}

function renderPhone(view) {
  syncRows(view);
  const time = formatTime(view.latest);
  setText(get('market-state'), statusLabels[view.state] + (time ? ' · 最近报价 ' + time : ''));
  get('market-state').dataset.live = String(view.state === 'live');
  view.rows.forEach((quote, index) => {
    const { row, price, change } = rows[index];
    setText(price, quote.price);
    setText(change, quote.change);
    change.dataset.direction = quote.change.startsWith('+') ? 'up' : quote.change.startsWith('-') ? 'down' : '';
    row.dataset.stale = String(Boolean(quote.at && (!quote.fresh || view.state === 'paused')));
  });
}

function render() {
  if (disposed) return;
  const now = Date.now();
  market.tick(now);
  const view = market.view(now);
  renderPhone(view);
  if (!bridgeReady || lifecycle !== 'running' || document.hidden || !connected || now < retryDisplayAt) return;
  void hud.present(view, formatTime(view.latest)).then((presented) => {
    if (presented && connected && lifecycle === 'running' && !disposed) {
      setText(get('device-state'), '行情已同步到眼镜');
    }
  }).catch((error) => {
    if (disposed || lifecycle !== 'running') return;
    retryDisplayAt = Date.now() + 3_000;
    const message = error.code === 'DEVICE_DISCONNECTED' ? '眼镜未连接，等待恢复' :
      error.code === 'PERMISSION_DENIED' ? '请允许插件显示到眼镜' : '镜片同步失败，正在重试';
    setText(get('device-state'), message);
  });
}

function updateActivity() {
  hud.reset();
  if (lifecycle === 'running' && !document.hidden && !disposed) market.start();
  else {
    market.stop();
    verification?.abort();
  }
  render();
}

async function start() {
  updateActivity();
  if (interval === undefined) interval = setInterval(render, 1_000);
  if (bridgeStarting || bridgeReady) return;
  bridgeStarting = true;
  const revision = settingsRevision;
  try {
    await gm.ready();
    if (disposed) return;
    bridgeReady = true;
    render();
    void restoreSettings(revision);
    try {
      const result = await gm.device.subscribeEvents(['connection']);
      if (!disposed) subscriptionId = result?.subscriptionId;
    } catch {
      // The periodic display retry also works without connection events.
    }
  } catch {
    if (!disposed) setText(get('device-state'), '眼镜连接失败，请在 MemoMind 中重新打开');
  } finally {
    bridgeStarting = false;
  }
}

async function restoreSettings(revision) {
  try {
    const result = await gm.storage.get(STORAGE_KEY);
    if (!disposed && result?.value && settingsRevision === revision && revision === 0) {
      applySettings(normalizeWatchlist(result.value));
    }
  } catch {
    // Missing optional storage permission or invalid old data: use defaults.
  }
}

function lockForm(locked) {
  for (const control of form.elements) control.disabled = locked;
}

for (const quote of QUOTES) quoteInput.append(new Option(quote, quote));
showSettings(DEFAULT_WATCHLIST);
form.addEventListener('input', () => { settingsRevision += 1; });
get('defaults').addEventListener('click', () => {
  settingsRevision += 1;
  showSettings(DEFAULT_WATCHLIST);
  setText(get('settings-status'), '已填入默认币种，点击「应用设置」生效。');
});
form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (verification || disposed || lifecycle !== 'running' || document.hidden) return;
  let config;
  try {
    config = normalizeWatchlist({ symbols: symbolsInput.value, quote: quoteInput.value });
  } catch (error) {
    setText(get('settings-status'), error.message);
    return;
  }
  settingsRevision += 1;
  verification = new AbortController();
  const { signal } = verification;
  const timeout = setTimeout(() => verification.abort(), 8_000);
  lockForm(true);
  setText(get('settings-status'), '正在校验 Binance 现货交易对…');
  try {
    const verified = await verifyWatchlist(config, { signal });
    if (disposed || signal.aborted) return;
    applySettings(verified);
    try {
      if (!bridgeReady) throw new Error('Bridge unavailable');
      await gm.storage.set(STORAGE_KEY, verified);
      setText(get('settings-status'), '设置已应用，并保存在本机。');
    } catch {
      setText(get('settings-status'), '设置已应用，但本机保存不可用。重新打开后可能恢复旧设置。');
    }
  } catch (error) {
    if (!disposed) setText(get('settings-status'), signal.aborted ? '校验已中断，请重试。' :
      error instanceof TypeError ? '无法连接 Binance 行情，请检查网络后重试。' : error.message);
  } finally {
    clearTimeout(timeout);
    verification = undefined;
    if (!disposed) lockForm(false);
  }
});

gm.on('runtime.lifecycleChanged', ({ state }) => {
  lifecycle = state;
  updateActivity();
});
gm.device.onConnection(({ connected: value }) => {
  connected = value;
  retryDisplayAt = 0;
  setText(get('device-state'), connected ? '正在同步到眼镜' : '眼镜未连接，等待恢复');
  hud.reset();
  render();
});
document.addEventListener('visibilitychange', updateActivity);
get('reconnect').addEventListener('click', () => {
  connected = true;
  retryDisplayAt = 0;
  market.stop();
  setText(get('device-state'), '正在同步到眼镜');
  void start();
});
window.addEventListener('pagehide', () => {
  disposed = true;
  clearInterval(interval);
  market.stop();
  verification?.abort();
  hud.reset();
  const cleanup = [gm.display.closePage()];
  if (subscriptionId) cleanup.push(gm.device.unsubscribeEvents(subscriptionId));
  void Promise.allSettled(cleanup).finally(() => gm.close());
}, { once: true });
void start();
