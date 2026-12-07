import assert from 'node:assert/strict';
import test from 'node:test';
import { createMarketFeed, formatPrice, parseSnapshot, parseStream, STALE_MS, verifyWatchlist } from '../plugin/market.js';
import { DEFAULT_WATCHLIST, makePairs, normalizeWatchlist } from '../plugin/watchlist.js';

const NOW = 1_800_000_000_000;
const ticker = (s, at = NOW, c = '123.45') => ({ data: { e: '24hrTicker', s, c, P: '-2.75', E: at } });
const response = (data, status = 200) => ({
  ok: status < 300,
  status,
  headers: new Headers({ 'Retry-After': '75' }),
  json: async () => data,
});

test('ordered watchlists accept common separators, and reject duplicate or invalid assets', () => {
  assert.deepEqual(normalizeWatchlist({ symbols: ' 1inch、eth，sol; wif ', quote: 'USDC' }), {
    symbols: ['1INCH', 'ETH', 'SOL', 'WIF'], quote: 'USDC',
  });
  for (const symbols of ['', 'BTC BTC', 'eth,ETH', 'BTC/USDT', 'BTC,<i>', 'USDT', 'BTC ETH SOL WIF DOGE']) {
    assert.throws(() => normalizeWatchlist({ symbols, quote: 'USDT' }));
  }
  assert.throws(() => normalizeWatchlist({ symbols: 'BTC', quote: 'USD' }));
});

test('verifyWatchlist checks base/quote and trading status and handles exchange errors', async () => {
  const config = { symbols: ['ETH'], quote: 'BTC' };
  const entry = { symbol: 'ETHBTC', baseAsset: 'ETH', quoteAsset: 'BTC', status: 'TRADING', isSpotTradingAllowed: true };
  const result = await verifyWatchlist(config, { fetcher: async (url, options) => {
    const request = new URL(url);
    assert.equal(request.origin + request.pathname, 'https://data-api.binance.vision/api/v3/exchangeInfo');
    assert.deepEqual(JSON.parse(request.searchParams.get('symbols')), ['ETHBTC']);
    assert.equal(options.credentials, 'omit');
    return response({ symbols: [entry] });
  } });
  assert.deepEqual(result, config);
  await assert.rejects(verifyWatchlist(config, { fetcher: async () => response({ symbols: [{ ...entry, status: 'BREAK' }] }) }), /ETHBTC/);
  await assert.rejects(verifyWatchlist(config, { fetcher: async () => response({ code: -1121 }, 400) }), /不存在/);
  await assert.rejects(verifyWatchlist(config, { fetcher: async () => response({}, 429) }), /限流/);
});

test('ticker input rejects off-list symbols, corrupt numbers and future timestamps', () => {
  const pairs = makePairs(DEFAULT_WATCHLIST);
  assert.equal(parseStream(ticker('BTCUSDT'), NOW, pairs).symbol, 'BTC');
  assert.equal(parseStream(ticker('BTCUSDC'), NOW, pairs), null);
  assert.equal(parseStream(ticker('BTCUSDT', NOW + STALE_MS + 1), NOW, pairs), null);
  assert.equal(parseStream(ticker('BTCUSDT', NOW, '42x'), NOW, pairs), null);
  assert.deepEqual(parseSnapshot({ code: -1121 }, NOW, pairs), []);
  assert.equal(formatPrice(0.00000054), '5.40e-7');
});

test('changing quote abandons old requests/sockets; REST fallback and stale/pause remain visible', async () => {
  let now = NOW;
  const pending = [];
  const sockets = [];
  const feed = createMarketFeed({
    clock: () => now,
    fetcher: (url, { signal }) => new Promise((resolve) => pending.push({ url, signal, resolve })),
    makeSocket: (url) => {
      const socket = { url, readyState: 1, close() { this.closed = true; } };
      sockets.push(socket);
      return socket;
    },
  });
  feed.start();
  assert.match(sockets[0].url, /btcusdt@ticker/);
  sockets[0].onmessage({ data: JSON.stringify(ticker('BTCUSDT')) });
  assert.equal(feed.view(now).rows[0].price, '123.45');
  feed.setWatchlist({ symbols: ['BTC'], quote: 'USDC' });
  assert.equal(sockets[0].closed, true);
  assert.equal(pending[0].signal.aborted, true);
  assert.match(sockets[1].url, /btcusdc@ticker/);
  pending[0].resolve(response([{ symbol: 'BTCUSDC', lastPrice: '555', priceChangePercent: '1', closeTime: now }]));
  sockets[0].onmessage({ data: JSON.stringify(ticker('BTCUSDC')) });
  await Promise.resolve();
  assert.equal(feed.view(now).rows[0].price, '—');
  pending[1].resolve(response([{ symbol: 'BTCUSDC', lastPrice: '300', priceChangePercent: '1', closeTime: now }]));
  await new Promise(setImmediate);
  assert.equal(feed.view(now).rows[0].price, '300.00');
  assert.equal(feed.view(now).state, 'polling');
  now += 1_000;
  sockets[1].onmessage({ data: JSON.stringify(ticker('BTCUSDC', now, '320')) });
  assert.equal(feed.view(now).state, 'live');
  now += STALE_MS + 1;
  assert.equal(feed.view(now).state, 'stale');
  feed.stop();
  assert.equal(feed.view(now).state, 'paused');
});

test('REST rate-limit window survives a watchlist reconfiguration', async () => {
  let now = NOW;
  let requests = 0;
  const feed = createMarketFeed({
    clock: () => now,
    fetcher: async () => { requests += 1; return response({}, 429); },
    makeSocket: () => { throw new Error('offline'); },
  });
  feed.start();
  await new Promise(setImmediate);
  feed.setWatchlist({ symbols: ['ETH'], quote: 'BTC' });
  now += STALE_MS + 1;
  feed.tick(now);
  assert.equal(feed.view(now).state, 'offline');
  assert.equal(requests, 1);
  now = NOW + 75_000;
  feed.tick(now);
  await new Promise(setImmediate);
  assert.equal(requests, 2);
  feed.stop();
});
