const EXCHANGES = [
  'Binance', 'OKX', 'Bybit', 'Bitget'
];

const PENDING = 'Integração pendente';
const TIMEOUT_MS = 10000;

const PAIR_CONFIG = {
  'USDT/BRL': {
    binance: 'USDTBRL',
    okx: 'USDT-BRL',
    bybit: 'USDTBRL',
    bitget: 'USDTBRL'
  },
  'USDC/BRL': {
    binance: 'USDCBRL',
    okx: 'USDC-BRL',
    bybit: 'USDCBRL',
    bitget: 'USDCBRL'
  }
};

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      cf: { cacheTtl: 0, cacheEverything: false }
    });

    if (!response.ok) {
      throw new Error('HTTP ' + response.status);
    }

    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function validLevel(level) {
  return Array.isArray(level) &&
    level.length >= 2 &&
    Number.isFinite(Number(level[0])) &&
    Number(level[0]) > 0 &&
    Number.isFinite(Number(level[1])) &&
    Number(level[1]) > 0;
}

function makeQuote(exchange, bids, asks, pair) {
  if (!validLevel(bids?.[0]) || !validLevel(asks?.[0])) {
    throw new Error('Livro sem ofertas válidas');
  }

  return {
    exchange,
    pair,
    bid: Number(bids[0][0]),
    bidQuantity: Number(bids[0][1]),
    ask: Number(asks[0][0]),
    askQuantity: Number(asks[0][1])
  };
}

async function getBinanceQuote(pair) {
  const symbol = PAIR_CONFIG[pair]?.binance;
  if (!symbol) throw new Error('Par não configurado na Binance');

  // Endpoints oficiais alternativos da Binance para dados públicos.
  const hosts = [
    'https://data-api.binance.vision',
    'https://api-gcp.binance.com',
    'https://api1.binance.com',
    'https://api2.binance.com'
  ];

  let lastError;

  for (const host of hosts) {
    try {
      const book = await fetchJson(
        `${host}/api/v3/depth?symbol=${symbol}&limit=5`
      );
      return makeQuote('Binance', book.bids, book.asks, pair);
    } catch (error) {
      lastError = error;
    }
  }

  // Alternativa oficial: melhor compra e venda, sem profundidade do livro.
  for (const host of [
    'https://data-api.binance.vision',
    'https://api-gcp.binance.com'
  ]) {
    try {
      const ticker = await fetchJson(
        `${host}/api/v3/ticker/bookTicker?symbol=${symbol}`
      );

      return makeQuote(
        'Binance',
        [[ticker.bidPrice, ticker.bidQty]],
        [[ticker.askPrice, ticker.askQty]],
        pair
      );
    } catch (error) {
      lastError = error;
    }
  }

  const message = String(lastError?.message || 'Binance indisponível');

  if (message.includes('HTTP 403')) {
    throw new Error(
      'HTTP 403: Binance bloqueou o acesso do servidor Cloudflare (WAF/região)'
    );
  }

  throw lastError || new Error('Binance indisponível');
}

async function getOkxQuote(pair) {
  const instId = PAIR_CONFIG[pair]?.okx;
  if (!instId) throw new Error('Par não configurado na OKX');

  const data = await fetchJson(
    `https://www.okx.com/api/v5/market/books?instId=${instId}&sz=5`
  );

  if (data.code !== '0' || !data.data?.[0]) {
    throw new Error(data.msg || `Par ${instId} indisponível na OKX`);
  }

  return makeQuote('OKX', data.data[0].bids, data.data[0].asks, pair);
}

async function getBybitQuote(pair) {
  const symbol = PAIR_CONFIG[pair]?.bybit;
  if (!symbol) throw new Error('Par não configurado na Bybit');

  const data = await fetchJson(
    `https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${symbol}&limit=5`
  );

  if (data.retCode !== 0 || !data.result) {
    const detail = data.retMsg || 'Resposta inválida da Bybit';
    throw new Error(`${detail} (símbolo consultado: ${symbol})`);
  }

  return makeQuote('Bybit', data.result.b, data.result.a, pair);
}

async function getBitgetQuote(pair) {
  const symbol = PAIR_CONFIG[pair]?.bitget;
  if (!symbol) throw new Error('Par não configurado na Bitget');

  const data = await fetchJson(
    `https://api.bitget.com/api/v3/market/orderbook?category=SPOT&symbol=${symbol}&limit=5`
  );

  if (data.code !== '00000' || !data.data) {
    throw new Error(data.msg || `Par ${symbol} indisponível na Bitget`);
  }

  return makeQuote('Bitget', data.data.b, data.data.a, pair);
}

function errorMessage(error) {
  return 'Erro: ' +
    String(error?.message || 'Falha na consulta')
      .replace(/[\r\n]/g, ' ')
      .slice(0, 100);
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const requestedPair = url.searchParams.get('pair') || 'USDT/BRL';

  const allowedPairs = [
    'USDT/BRL',
    'USDC/BRL',
    'USDT/BRLA',
    'USDT/BRL1',
    'USDT/BRZ'
  ];

  const pair = allowedPairs.includes(requestedPair)
    ? requestedPair
    : 'USDT/BRL';

  const statuses = Object.fromEntries(
    EXCHANGES.map(name => [name, PENDING])
  );

  const quotes = [];

  if (PAIR_CONFIG[pair]) {
    const integrations = [
      ['Binance', () => getBinanceQuote(pair)],
      ['OKX', () => getOkxQuote(pair)],
      ['Bybit', () => getBybitQuote(pair)],
      ['Bitget', () => getBitgetQuote(pair)]
    ];

    const results = await Promise.allSettled(
      integrations.map(([, fn]) => fn())
    );

    results.forEach((result, index) => {
      const name = integrations[index][0];

      if (result.status === 'fulfilled') {
        quotes.push(result.value);
        statuses[name] = 'Online';
      } else {
        statuses[name] = errorMessage(result.reason);
      }
    });
  } else {
    for (const name of EXCHANGES) {
      statuses[name] = 'Par ainda não integrado';
    }
  }

  const onlineCount = Object.values(statuses)
    .filter(status => status === 'Online').length;

  return Response.json({
    updatedAt: new Date().toISOString(),
    pair,
    requestedPair,
    onlineCount,
    statuses,
    quotes,
    message: 'Cotações públicas do livro de ofertas. Confira profundidade, taxas e limites antes de operar.'
  }, {
    headers: {
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Pragma': 'no-cache'
    }
  });
}
