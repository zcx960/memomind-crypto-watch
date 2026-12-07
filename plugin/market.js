import { DEFAULT_WATCHLIST, makePairs, normalizeWatchlist } from './watchlist.js';

const STREAM_ENDPOINT = 'wss://data-stream.binance.vision/stream?streams=';
const REST_ENDPOINT = 'https://data-api.binance.vision/api/v3/';
const PUBLIC_REQUEST = { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' };
export const STALE_MS = 12_000;

function restUrl(route, pairs) {
  return REST_ENDPOINT + route + '?symbols=' + encodeURIComponent(JSON.stringify([...pairs.keys()]));
}

export async function verifyWatchlist(config, { signal, fetcher = globalThis.fetch } = {}) {
  const normalized = normalizeWatchlist(config);
  const pairs = makePairs(normalized);
  const response = await fetcher(restUrl('exchangeInfo', pairs), { ...PUBLIC_REQUEST, signal });
  if (response.status === 429 || response.status === 418) throw new Error('行情接口限流，请稍后再保存。');
  if (!response.ok && response.status !== 400) throw new Error('无法校验交易对，请检查行情网络后重试。');
  const payload = await response.json();
  if (payload?.code === -1121) throw new Error(`部分交易对不存在，请检查：${[...pairs.keys()].join('、')}。`);
  if (!response.ok || !Array.isArray(payload?.symbols)) throw new Error('无法校验交易对，请稍后重试。');
  const unavailable = [...pairs].filter(([pair, base]) => !payload.symbols.some((entry) =>
    entry?.symbol === pair && entry.baseAsset === base && entry.quoteAsset === normalized.quote &&
    entry.status === 'TRADING' && entry.isSpotTradingAllowed === true));
  if (unavailable.length) throw new Error(`当前不支持现货交易对：${unavailable.map(([pair]) => pair).join('、')}。`);
  return normalized;
}

function parseQuote(pairs, pair, price, change, at, now) {
  const symbol = pairs.get(pair);
  if (!symbol || typeof price !== 'string' || !/^\d+(?:\.\d+)?$/.test(price) ||
      typeof change !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(change) ||
      !Number.isSafeInteger(at) || at <= 0 || at > now + STALE_MS) return null;
  const last = Number(price);
  const percent = Number(change);
  if (!Number.isFinite(last) || last <= 0 || !Number.isFinite(percent)) return null;
  return { symbol, last, percent, at };
}

export function parseStream(payload, now, pairs) {
  const data = payload?.data;
  if (data?.e !== '24hrTicker') return null;
  return parseQuote(pairs, data.s, data.c, data.P, data.E, now);
}

export function parseSnapshot(payload, now, pairs) {
  if (!Array.isArray(payload)) return [];
  return payload.flatMap((item) => {
    const quote = parseQuote(pairs, item?.symbol, item?.lastPrice, item?.priceChangePercent, item?.closeTime, now);
    return quote ? [quote] : [];
  });
}

export function formatPrice(price) {
  const digits = price >= 1 ? 2 : price >= 0.01 ? 4 : price >= 0.000001 ? 8 : null;
  return digits === null ? price.toExponential(2) : price.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatPercent(value) {
  const rounded = Math.round(Math.abs(value) * 100) / 100;
  const sign = rounded === 0 ? '' : value > 0 ? '+' : '-';
  return sign + rounded.toFixed(2) + '%';
}

export function createMarketFeed({
  fetcher = globalThis.fetch,
  makeSocket = (url) => new WebSocket(url),
  clock = Date.now,
} = {}) {
  const quotes = new Map();
  let config = DEFAULT_WATCHLIST;
  let pairs = makePairs(config);
  let active = false;
  let startedAt = 0;
  let socket;
  let request;
  let lastSocketData = 0;
  let socketStartedAt = 0;
  let nextConnect = 0;
  let reconnectDelay = 1_000;
  let nextSnapshot = 0;
  let terminalPollDelay = 0;

  function apply(quote) {
    if (quote && (quotes.get(quote.symbol)?.at ?? 0) <= quote.at) quotes.set(quote.symbol, quote);
  }

  function closeSocket() {
    const previous = socket;
    socket = undefined;
    if (previous) previous.close();
  }

  function scheduleConnect(now) {
    closeSocket();
    nextConnect = now + reconnectDelay;
    reconnectDelay = Math.min(reconnectDelay * 2, 30_000);
  }

  function connect(now) {
    socketStartedAt = now;
    try {
      const current = makeSocket(STREAM_ENDPOINT + [...pairs.keys()].map((pair) => pair.toLowerCase() + '@ticker').join('/'));
      socket = current;
      current.onmessage = (event) => {
        if (socket !== current || !active) return;
        try {
          const receivedAt = clock();
          const quote = parseStream(JSON.parse(event.data), receivedAt, pairs);
          if (!quote || receivedAt - quote.at > STALE_MS) return;
          lastSocketData = receivedAt;
          reconnectDelay = 1_000;
          apply(quote);
        } catch {
          // Ignore malformed exchange messages.
        }
      };
      current.onclose = current.onerror = () => {
        if (socket === current) scheduleConnect(clock());
      };
    } catch {
      scheduleConnect(now);
    }
  }

  async function snapshot(now) {
    nextSnapshot = now + 5_000;
    const controller = new AbortController();
    request = controller;
    const timeout = setTimeout(() => controller.abort(), 5_000);
    try {
      const response = await fetcher(restUrl('ticker/24hr', pairs), { ...PUBLIC_REQUEST, signal: controller.signal });
      if (request !== controller || !active || controller.signal.aborted) return;
      if (!response.ok) {
        if (response.status === 429 || response.status === 418) {
          const seconds = Number(response.headers.get('Retry-After')) || 60;
          terminalPollDelay = clock() + Math.max(seconds * 1_000, 60_000);
        }
        return;
      }
      const payload = await response.json();
      if (request !== controller || !active || controller.signal.aborted) return;
      for (const quote of parseSnapshot(payload, clock(), pairs)) apply(quote);
    } catch {
      // Keep the last verified quote and let its age determine the status.
    } finally {
      clearTimeout(timeout);
      if (request === controller) request = undefined;
    }
  }

  function tick(now) {
    if (!active) return;
    if (socket && now - Math.max(lastSocketData, socketStartedAt) > STALE_MS) scheduleConnect(now);
    if (!socket && now >= nextConnect) connect(now);
    const needsSnapshot = now - lastSocketData > 5_000 ||
      config.symbols.some((symbol) => now - (quotes.get(symbol)?.at ?? 0) > STALE_MS);
    if (needsSnapshot && !request && now >= Math.max(nextSnapshot, terminalPollDelay)) void snapshot(now);
  }

  function start() {
    if (active) return;
    active = true;
    startedAt = clock();
    nextConnect = nextSnapshot = lastSocketData = 0;
    reconnectDelay = 1_000;
    tick(startedAt);
  }

  function stop() {
    active = false;
    closeSocket();
    request?.abort();
    request = undefined;
  }

  return {
    start,
    stop,
    setWatchlist(input) {
      const next = normalizeWatchlist(input);
      if (config.quote === next.quote && config.symbols.join(' ') === next.symbols.join(' ')) return;
      const resume = active;
      stop();
      quotes.clear();
      config = next;
      pairs = makePairs(config);
      if (resume) start();
    },
    tick,
    view(now) {
      const rows = config.symbols.map((symbol) => {
        const quote = quotes.get(symbol);
        return {
          symbol,
          price: quote ? formatPrice(quote.last) : '—',
          change: quote ? formatPercent(quote.percent) : '—',
          fresh: Boolean(quote && now - quote.at <= STALE_MS),
          at: quote?.at ?? 0,
        };
      });
      const allFresh = rows.every((row) => row.fresh);
      const latest = Math.max(...rows.map((row) => row.at));
      const streaming = socket?.readyState === 1 && now - lastSocketData <= 5_000;
      const state = !active ? 'paused' : allFresh ? (streaming ? 'live' : 'polling') :
        latest ? 'stale' : now - startedAt > STALE_MS ? 'offline' : 'waiting';
      return { rows, state, latest, quote: config.quote };
    },
  };
}
