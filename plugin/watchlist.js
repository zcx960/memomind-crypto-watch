export const MAX_SYMBOLS = 4;
export const QUOTES = Object.freeze(['USDT', 'USDC', 'BTC', 'EUR']);
export const DEFAULT_WATCHLIST = Object.freeze({
  symbols: Object.freeze(['BTC', 'ETH', 'SOL', 'WIF']),
  quote: 'USDT',
});

export function normalizeWatchlist({ symbols, quote }) {
  const raw = typeof symbols === 'string' ? symbols.split(/[\s,，、;；]+/u).filter(Boolean) : symbols;
  if (!Array.isArray(raw) || !raw.length || raw.length > MAX_SYMBOLS) {
    throw new Error('请输入 1 到 4 个币种代码。');
  }
  if (!QUOTES.includes(quote)) throw new Error('请选择支持的报价币。');
  const list = raw.map((value) => {
    if (typeof value !== 'string' || !/^[a-z0-9]{1,14}$/i.test(value.trim())) {
      throw new Error('币种代码只能包含英文字母和数字，例如 BTC 或 1INCH。');
    }
    return value.trim().toUpperCase();
  });
  if (new Set(list).size !== list.length) throw new Error('币种不能重复。');
  if (list.includes(quote)) throw new Error(`列表不能包含报价币 ${quote}。`);
  return { symbols: list, quote };
}

export function makePairs({ symbols, quote }) {
  return new Map(symbols.map((symbol) => [symbol + quote, symbol]));
}
