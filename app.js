const $ = id => document.getElementById(id);

const names = [
  'Binance', 'OKX', 'Bybit', 'Bitget'
];

const tradeUrls = {
  Binance: {
    'USDT/BRL': 'https://www.binance.com/pt-BR/trade/USDT_BRL?type=spot',
    'USDC/BRL': 'https://www.binance.com/pt-BR/trade/USDC_BRL?type=spot'
  },
  OKX: {
    'USDT/BRL': 'https://www.okx.com/trade-spot/usdt-brl',
    'USDC/BRL': 'https://www.okx.com/trade-spot/usdc-brl'
  },
  Bybit: {
    'USDT/BRL': 'https://www.bybit.com/trade/spot/USDT/BRL',
    'USDC/BRL': 'https://www.bybit.com/trade/spot/USDC/BRL'
  },
  Bitget: {
    'USDT/BRL': 'https://www.bitget.com/spot/USDTBRL',
    'USDC/BRL': 'https://www.bitget.com/spot/USDCBRL'
  }
};

const SUPPORTED_PAIRS = ['USDT/BRL', 'USDC/BRL'];

function ensurePairOptions() {
  const select = $('pair');
  if (!select) return;

  const current = SUPPORTED_PAIRS.includes(select.value)
    ? select.value
    : 'USDT/BRL';

  select.replaceChildren();

  SUPPORTED_PAIRS.forEach(pair => {
    const option = document.createElement('option');
    option.value = pair;
    option.textContent = pair;
    select.appendChild(option);
  });

  select.value = current;
}

function assetFromPair(pair) {
  return String(pair || 'USDT/BRL').split('/')[0] || 'USDT';
}

let latestOpportunities = [];
let latestStatuses = {};
let audioContext = null;
let soundUnlocked = false;

let activePositiveAlertKeys = new Set();

const POSITIVE_ALERT_DEFAULT = 0.48;
const ALERT_STORAGE_KEY = 'usdtRadarProAlertSettings';

const TELEGRAM_WORKER_URL =
  'https://usdt-radar-telegram.juniortraderob.workers.dev';

// =====================================================
// TELEGRAM
// =====================================================

async function sendTelegramAlert(message) {
  try {
    console.log('[TELEGRAM] Iniciando envio...');

    const response = await fetch(TELEGRAM_WORKER_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ message })
    });

    const responseText = await response.text();

    let result;

    try {
      result = JSON.parse(responseText);
    } catch {
      throw new Error(
        'Resposta inválida do Worker: ' + responseText
      );
    }

    console.log('[TELEGRAM] Resposta:', {
      status: response.status,
      result
    });

    if (!response.ok || !result.ok) {
      throw new Error(
        result.error || 'Falha no envio ao Telegram'
      );
    }

    console.log('[TELEGRAM] Mensagem enviada com sucesso.');

    return true;

  } catch (error) {
    console.error('[TELEGRAM] Erro no envio:', error);

    return false;
  }
}

// Disponibiliza a função globalmente para o dex-ui.js.
window.sendTelegramAlert = sendTelegramAlert;

// =====================================================
// TESTE MANUAL DO TELEGRAM
// =====================================================

window.testDexTelegram = async function() {
  console.log('[DEX TESTE] Iniciando teste do Telegram...');

  const message = [
    '🧪 TESTE DE ALERTA DEX',
    '━━━━━━━━━━━━━━━━━━',
    '',
    'O envio de mensagens do USDT Radar Pro está funcionando.',
    '',
    'Este é um teste de comunicação.',
    'Gatilho configurado: -0,450%',
    '',
    '🤖 USDT RADAR PRO'
  ].join('\n');

  const result = await window.sendTelegramAlert(message);

  if (result) {
    console.log(
      '[DEX TESTE] SUCESSO: mensagem enviada ao Telegram.'
    );
  } else {
    console.error(
      '[DEX TESTE] FALHA: confira o Worker e os logs.'
    );
  }

  return result;
};

// =====================================================
// FORMATAÇÃO
// =====================================================

function money(value) {
  return Number(value).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function priceBRL(value) {
  return Number(value).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 4,
    maximumFractionDigits: 4
  });
}

function formatAssetQuantity(value, pair) {
  return Number(value).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 4
  }) + ' ' + assetFromPair(pair);
}

function safe(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[c]);
}

// Negrito Unicode para Telegram.

function telegramBold(value) {
  const normal = Array.from(
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
  );

  const bold = Array.from(
    '𝐀𝐁𝐂𝐃𝐄𝐅𝐆𝐇𝐈𝐉𝐊𝐋𝐌𝐍𝐎𝐏𝐐𝐑𝐒𝐓𝐔𝐕𝐖𝐗𝐘𝐙' +
    '𝐚𝐛𝐜𝐝𝐞𝐟𝐠𝐡𝐢𝐣𝐤𝐥𝐦𝐧𝐨𝐩𝐪𝐫𝐬𝐭𝐮𝐯𝐰𝐱𝐲𝐳' +
    '𝟎𝟏𝟐𝟑𝟒𝟓𝟔𝟕𝟖𝟗'
  );

  const boldMap = new Map(
    normal.map((char, index) => [char, bold[index]])
  );

  return Array.from(String(value))
    .map(char => boldMap.get(char) || char)
    .join('');
}

// =====================================================
// FILTROS
// =====================================================

function setupFilters() {
  ['buyFilter', 'sellFilter'].forEach(id => {
    names.forEach(name => {
      const option = document.createElement('option');

      option.value = name;
      option.textContent = name;

      $(id).appendChild(option);
    });
  });

  if ($('resultFilter')) {
    $('resultFilter').style.display = 'none';
  }
}

// =====================================================
// EXIBIÇÃO DAS CORRETORAS
// =====================================================

function renderExchanges(statuses) {
  const container = $('exchanges');

  if (!container) return;

  container.replaceChildren();

  names.forEach(name => {
    const card = document.createElement('div');
    card.className = 'source';

    const title = document.createElement('strong');
    title.textContent = name;

    const status = document.createElement('span');
    status.textContent = statuses[name] || 'Integração pendente';

    status.className =
      status.textContent === 'Online'
        ? 'positive'
        : 'neutral';

    card.append(title, status);

    container.appendChild(card);
  });
}

// =====================================================
// CÁLCULO DAS OPORTUNIDADES
// =====================================================

function calculateOpportunities(quotes) {
  const results = [];

  const validQuotes = quotes.filter(q =>
    q &&
    q.exchange &&
    q.pair &&
    Number.isFinite(Number(q.ask)) &&
    Number(q.ask) > 0 &&
    Number.isFinite(Number(q.bid)) &&
    Number(q.bid) > 0
  );

  for (const buy of validQuotes) {
    for (const sell of validQuotes) {
      if (buy.exchange === sell.exchange) continue;
      if (buy.pair !== sell.pair) continue;

      const ask = Number(buy.ask);
      const bid = Number(sell.bid);

      const spread = ((bid - ask) / ask) * 100;

      if (!Number.isFinite(spread)) continue;

      results.push({
        buyExchange: buy.exchange,
        sellExchange: sell.exchange,
        pair: buy.pair,
        ask,
        bid,
        spread
      });
    }
  }

  return results.sort((a, b) => b.spread - a.spread);
}

// =====================================================
// BOTÕES DAS CORRETORAS
// =====================================================

function exchangeButton(name, pair) {
  const url = tradeUrls[name]?.[pair];

  if (!url) return '';

  return `
    <a class="exchange-link"
       href="${url}"
       target="_blank"
       rel="noopener noreferrer">
       Abrir ${safe(name)} ↗
    </a>
  `;
}

// =====================================================
// CARD PRINCIPAL
// =====================================================

function createMainCard(item, capital) {
  const gross = capital * item.spread / 100;
  const quantity = capital > 0 ? capital / item.ask : 0;

  const isPositive = item.spread > 0;
  const resultClass = isPositive ? 'positive' : 'negative';
  const sign = isPositive ? '+' : '';

  return `
    <article class="opportunity-card">
      <div class="exchange-comparison">

        <div class="exchange-side buy-side">
          <small>COMPRAR ${safe(assetFromPair(item.pair))}</small>
          <strong>${safe(item.buyExchange)}</strong>
          <span>ASK: ${priceBRL(item.ask)}</span>
        </div>

        <div class="exchange-arrow">→</div>

        <div class="exchange-side sell-side">
          <small>VENDER ${safe(assetFromPair(item.pair))}</small>
          <strong>${safe(item.sellExchange)}</strong>
          <span>BID: ${priceBRL(item.bid)}</span>
        </div>

      </div>

      <div class="opportunity-details">

        <span>Par: <b>${safe(item.pair)}</b></span>

        <span>
          Quantidade estimada:
          <b>${formatAssetQuantity(quantity, item.pair)}</b>
        </span>

        <span>
          Spread:
          <b class="${resultClass}">
            ${sign}${item.spread.toFixed(3)}%
          </b>
        </span>

        <span>
          Resultado bruto estimado:
          <b class="${resultClass}">
            ${money(gross)}
          </b>
        </span>

      </div>

      <div class="exchange-buttons">
        ${exchangeButton(item.buyExchange, item.pair)}
        ${exchangeButton(item.sellExchange, item.pair)}
      </div>
    </article>
  `;
}

// =====================================================
// OUTRAS OPORTUNIDADES
// =====================================================

function renderOtherOpportunities(items, capital) {
  const list = $('otherOpportunityList');

  if (!list) return;

  if (!items.length) {
    list.innerHTML =
      '<p class="empty-results">Nenhuma outra combinação encontrada.</p>';

    return;
  }

  list.innerHTML = items.map(item => {
    const gross = capital * item.spread / 100;

    const isPositive = item.spread > 0;
    const resultClass = isPositive ? 'positive' : 'negative';
    const sign = isPositive ? '+' : '';

    return `
      <div style="
        display:flex;
        justify-content:space-between;
        align-items:center;
        flex-wrap:wrap;
        gap:10px;
        padding:12px 4px;
        border-top:1px solid #273646;
        font-size:12px;
        color:#aebdcb;
      ">

        <span>
          <b style="color:#edf4f8">
            ${safe(item.buyExchange)}
          </b>
          →
          <b style="color:#edf4f8">
            ${safe(item.sellExchange)}
          </b>
        </span>

        <span>${safe(item.pair)}</span>

        <span class="${resultClass}" style="font-weight:700">
          ${sign}${item.spread.toFixed(3)}%
        </span>

        <span class="${resultClass}">
          ${money(gross)}
        </span>

        <span style="display:flex;gap:7px;flex-wrap:wrap">
          ${exchangeButton(item.buyExchange, item.pair)}
          ${exchangeButton(item.sellExchange, item.pair)}
        </span>

      </div>
    `;
  }).join('');

  list.querySelectorAll('.exchange-link').forEach(link => {
    link.style.padding = '6px 9px';
    link.style.fontSize = '11px';
  });
}

// =====================================================
// CONFIGURAÇÃO DOS ALERTAS
// =====================================================

function loadAlertSettings() {
  const defaults = {
    positiveEnabled: false,
    positiveThreshold: POSITIVE_ALERT_DEFAULT
  };

  try {
    const saved = JSON.parse(
      localStorage.getItem(ALERT_STORAGE_KEY) || '{}'
    );

    const migrated = saved.positiveThresholdVersion === 3;
    const savedThreshold = Number(saved.positiveThreshold);

    const threshold = migrated &&
      Number.isFinite(savedThreshold) &&
      savedThreshold >= 0
        ? savedThreshold
        : POSITIVE_ALERT_DEFAULT;

    if (!migrated) {
      localStorage.setItem(
        ALERT_STORAGE_KEY,
        JSON.stringify({
          ...saved,
          positiveThreshold: POSITIVE_ALERT_DEFAULT,
          positiveThresholdVersion: 3
        })
      );
    }

    return {
      ...defaults,
      positiveEnabled: !!saved.positiveEnabled,
      positiveThreshold: threshold
    };

  } catch {
    return defaults;
  }
}

function saveAlertSettings() {
  const settings = {
    positiveEnabled: $('positiveAlertEnabled').checked,

    positiveThreshold: Math.max(
      0,
      Number($('positiveAlertThreshold').value) || 0
    ),

    positiveThresholdVersion: 3
  };

  localStorage.setItem(
    ALERT_STORAGE_KEY,
    JSON.stringify(settings)
  );

  return settings;
}

// =====================================================
// PAINEL DE ALERTAS
// =====================================================

function ensureAlertPanel() {
  if ($('soundAlertsPanel')) return;

  const panel = document.createElement('section');

  panel.id = 'soundAlertsPanel';
  panel.className = 'panel';

  panel.innerHTML = `
    <h2>Alertas sonoros de oportunidades</h2>

    <p>
      Configure o aviso sonoro e o envio de oportunidades positivas.
    </p>

    <div class="alert-settings-grid">

      <div class="alert-setting">

        <label class="check">
          <input id="positiveAlertEnabled" type="checkbox">
          Ativar alerta de spread positivo
        </label>

        <label for="positiveAlertThreshold">
          Avisar quando atingir ou superar (%)
        </label>

        <input
          id="positiveAlertThreshold"
          type="number"
          min="0"
          step="0.001"
          value="0.480"
        >

        <small>
          Configuração inicial: +0,480%. O alerta não se repete
          enquanto a mesma rota permanecer acima do limite.
        </small>

      </div>

    </div>

    <div class="alert-actions">

      <button type="button" id="enableSoundButton">
        Ativar som neste navegador
      </button>

      <span id="soundStatus" class="neutral">
        Som ainda não autorizado
      </span>

    </div>

    <small>
      O navegador exige um clique para liberar o áudio.
      Os alertas funcionam enquanto esta página estiver aberta.
    </small>
  `;

  const settings = $('settings');

  if (settings) {
    settings.parentNode.insertBefore(panel, settings);
  } else {
    document.querySelector('main').appendChild(panel);
  }

  const style = document.createElement('style');

  style.textContent = `
    .alert-settings-grid {
      display:grid;
      grid-template-columns:repeat(2,minmax(0,1fr));
      gap:14px;
      margin:18px 0;
    }

    .alert-setting {
      background:#0d1721;
      border:1px solid #304253;
      border-radius:9px;
      padding:15px;
      display:flex;
      flex-direction:column;
      gap:10px;
    }

    .alert-setting input[type="number"] {
      width:100%;
      max-width:220px;
    }

    .alert-setting .check {
      margin-bottom:4px;
    }

    .alert-actions {
      display:flex;
      align-items:center;
      gap:14px;
      flex-wrap:wrap;
      margin:12px 0;
    }

    #enableSoundButton {
      background:#173b32;
      color:#39e39a;
      border-color:#28634e;
      font-weight:700;
    }

    @media(max-width:800px) {
      .alert-settings-grid {
        grid-template-columns:1fr;
      }
    }
  `;

  document.head.appendChild(style);

  const saved = loadAlertSettings();

  $('positiveAlertEnabled').checked = saved.positiveEnabled;

  $('positiveAlertThreshold').value =
    saved.positiveThreshold.toFixed(3);

  [
    'positiveAlertEnabled',
    'positiveAlertThreshold'
  ].forEach(id => {

    $(id).addEventListener('change', () => {
      saveAlertSettings();
      activePositiveAlertKeys = new Set();
    });

    $(id).addEventListener('input', () => {
      saveAlertSettings();
      activePositiveAlertKeys = new Set();
    });

  });

  $('enableSoundButton').addEventListener(
    'click',
    unlockSound
  );
}

// =====================================================
// ÁUDIO
// =====================================================

async function unlockSound() {
  try {
    const AudioContextClass =
      window.AudioContext || window.webkitAudioContext;

    if (!AudioContextClass) {
      throw new Error('Áudio não suportado neste navegador');
    }

    if (!audioContext) {
      audioContext = new AudioContextClass();
    }

    if (audioContext.state === 'suspended') {
      await audioContext.resume();
    }

    soundUnlocked = audioContext.state === 'running';

    if (!soundUnlocked) {
      throw new Error('Não foi possível liberar o áudio');
    }

    $('soundStatus').textContent =
      'Som ativado neste navegador';

    $('soundStatus').className = 'positive';

    playTone();

  } catch (error) {
    $('soundStatus').textContent =
      error.message || 'Falha ao ativar o som';

    $('soundStatus').className = 'negative';
  }
}

function playTone() {
  if (
    !soundUnlocked ||
    !audioContext ||
    audioContext.state !== 'running'
  ) return;

  const now = audioContext.currentTime;

  const frequencies = [880, 1174];

  frequencies.forEach((frequency, index) => {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();

    oscillator.type = 'sine';
    oscillator.frequency.value = frequency;

    gain.gain.setValueAtTime(
      0.0001,
      now + index * 0.18
    );

    gain.gain.exponentialRampToValueAtTime(
      0.16,
      now + index * 0.18 + 0.025
    );

    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      now + index * 0.18 + 0.16
    );

    oscillator.connect(gain);
    gain.connect(audioContext.destination);

    oscillator.start(now + index * 0.18);

    oscillator.stop(
      now + index * 0.18 + 0.18
    );
  });
}

// =====================================================
// MENSAGEM POSITIVA DO TELEGRAM
// =====================================================

function buildPositiveTelegramMessage(items, capital, threshold) {
  const sections = items.map(item => {

    return [
      '━━━━━━━━━━━━━━━━━━',
      '',
      `📊 ${telegramBold('OPERAÇÃO:')} ${telegramBold(
        item.buyExchange.toUpperCase() + ' → ' +
        item.sellExchange.toUpperCase()
      )}`,
      '',
      `💱 ${telegramBold('Par:')} ${item.pair}`,
      '',
      `📈 ${telegramBold('SPREAD POSITIVO:')} ${telegramBold(
        '+' + item.spread.toFixed(3) + '%'
      )}`,
      '',
      '━━━━━━━━━━━━━━━━━━',
      '',
      `🛒 ${telegramBold('COMPRAR ' + assetFromPair(item.pair))}`,
      `${telegramBold('Corretora:')} ${item.buyExchange}`,
      `${telegramBold('Preço ASK:')} ${priceBRL(item.ask)}`,
      '',
      `💰 ${telegramBold('VENDER ' + assetFromPair(item.pair))}`,
      `${telegramBold('Corretora:')} ${item.sellExchange}`,
      `${telegramBold('Preço BID:')} ${priceBRL(item.bid)}`
    ].join('\n');

  });

  return [
    `🟢 ${telegramBold('OPORTUNIDADE DE ARBITRAGEM — ' + (items[0]?.pair || 'USDT/BRL') + ' — USDT RADAR PRO')}`,
    '',
    sections.join('\n\n'),
    '',
    '━━━━━━━━━━━━━━━━━━',
    '',
    `⚠️ ${telegramBold('Confira a profundidade do livro de ofertas, taxas, liquidez e limites de saque antes de operar.')}`,
    '',
    `🤖 ${telegramBold('USDT RADAR PRO')}`
  ].join('\n');
}

// =====================================================
// ALERTAS POSITIVOS
// =====================================================

function checkSoundAlerts(opportunities) {
  if (!$('positiveAlertEnabled')) return;

  const settings = {
    positiveEnabled: $('positiveAlertEnabled').checked,

    positiveThreshold: Math.max(
      0,
      Number($('positiveAlertThreshold').value) || 0
    )
  };

  if (!settings.positiveEnabled) {
    activePositiveAlertKeys.clear();
    return;
  }

  const qualifying = opportunities
    .filter(item =>
      item.spread > 0 &&
      item.spread >= settings.positiveThreshold
    )
    .sort((a, b) => b.spread - a.spread);

  const currentKeys = new Set(
    qualifying.map(item =>
      [
        item.buyExchange,
        item.sellExchange,
        item.pair
      ].join(':')
    )
  );

  const newlyQualified = qualifying.filter(item => {
    const key = [
      item.buyExchange,
      item.sellExchange,
      item.pair
    ].join(':');

    return !activePositiveAlertKeys.has(key);
  });

  activePositiveAlertKeys = currentKeys;

  if (!newlyQualified.length) return;

  playTone();

  const capital = Math.max(
    0,
    Number($('capital')?.value) || 0
  );

  const message = buildPositiveTelegramMessage(
    newlyQualified,
    capital,
    settings.positiveThreshold
  );

  sendTelegramAlert(message);
}

// =====================================================
// MENSAGEM QUANDO NÃO HÁ COTAÇÃO
// =====================================================

function getNoQuoteMessage(buy, sell) {
  const selectedExchanges = [];

  if (buy !== 'all') {
    selectedExchanges.push(buy);
  }

  if (sell !== 'all') {
    selectedExchanges.push(sell);
  }

  const unavailable = selectedExchanges.filter(name =>
    latestStatuses[name] &&
    latestStatuses[name] !== 'Online'
  );

  if (unavailable.length) {
    const details = unavailable.map(name =>
      `${name}: ${latestStatuses[name]}`
    );

    return 'Sem cotação para a seleção. ' + details.join(' | ');
  }

  return 'Nenhuma cotação válida encontrada para essa combinação de corretoras.';
}

// =====================================================
// RENDERIZAÇÃO DAS OPORTUNIDADES
// =====================================================

function renderOpportunities() {
  const capital = Math.max(
    0,
    Number($('capital').value) || 0
  );

  const buy = $('buyFilter').value;
  const sell = $('sellFilter').value;

  const hasManualFilter =
    buy !== 'all' || sell !== 'all';

  const selected = latestOpportunities.filter(item => {
    if (buy !== 'all' && item.buyExchange !== buy) {
      return false;
    }

    if (sell !== 'all' && item.sellExchange !== sell) {
      return false;
    }

    return true;
  });

  const filtered = hasManualFilter
    ? selected
    : selected.filter(item => item.spread > 0);

  $('count').textContent =
    filtered.filter(item => item.spread > 0).length;

  if (!filtered.length) {
    $('rows').innerHTML = `
      <p class="empty-results">
        ${safe(
          hasManualFilter
            ? getNoQuoteMessage(buy, sell)
            : 'Nenhuma oportunidade positiva disponível neste momento.'
        )}
      </p>
    `;

    renderOtherOpportunities([], capital);

    $('best').textContent = '—';
    $('best').className = 'neutral';

    $('profit').textContent = hasManualFilter
      ? 'Aguardando cotações das corretoras selecionadas'
      : 'Aguardando oportunidade positiva';

    $('route').textContent = hasManualFilter
      ? 'Nenhuma combinação disponível'
      : 'Nenhuma combinação positiva disponível';

    $('net').textContent =
      $('includeCosts').checked ? '—' : 'Desativado';

    return;
  }

  const best = filtered[0];
  const others = filtered.slice(1);

  $('rows').innerHTML =
    createMainCard(best, capital);

  renderOtherOpportunities(others, capital);

  const gross = capital * best.spread / 100;

  const isPositive = best.spread > 0;
  const resultClass = isPositive ? 'positive' : 'negative';
  const sign = isPositive ? '+' : '';

  $('best').textContent =
    sign + best.spread.toFixed(3) + '%';

  $('best').className = resultClass;

  $('profit').textContent =
    'Resultado bruto estimado: ' + money(gross);

  $('route').textContent =
    best.buyExchange + ' → ' + best.sellExchange;

  const cost = Math.max(
    0,
    Number($('cost').value) || 0
  );

  $('net').textContent = $('includeCosts').checked
    ? money(gross - cost)
    : 'Desativado';

  $('history').textContent =
    new Date().toLocaleTimeString('pt-BR') +
    ' · ' + best.buyExchange +
    ' → ' + best.sellExchange +
    ' · ' + sign + best.spread.toFixed(3) + '%';
}

// =====================================================
// CONSULTA DA API
// =====================================================

let refreshRequestId = 0;

async function refresh() {
  const requestId = ++refreshRequestId;
  const requestedPair = $('pair').value;

  $('updated').textContent = 'Consultando ' + requestedPair + '...';

  try {
    const response = await fetch(
      '/api/markets?pair=' + encodeURIComponent(requestedPair),
      { cache: 'no-store' }
    );

    if (!response.ok) {
      throw new Error('API HTTP ' + response.status);
    }

    const data = await response.json();

    // Ignora respostas antigas se o usuário trocou o par durante a consulta.
    if (requestId !== refreshRequestId || $('pair').value !== requestedPair) {
      return;
    }

    latestStatuses = data.statuses || {};

    // Proteção essencial: nunca exibe USDT quando USDC está selecionado,
    // nem USDC quando USDT está selecionado.
    const receivedQuotes = Array.isArray(data.quotes)
      ? data.quotes
      : [];

    const quotes = receivedQuotes.filter(quote =>
      quote &&
      String(quote.pair || '').toUpperCase() === requestedPair
    );

    renderExchanges(latestStatuses);

    const onlineCount = Object.values(latestStatuses)
      .filter(status => status === 'Online').length;

    $('online').textContent =
      onlineCount + ' / ' + names.length;

    latestOpportunities =
      calculateOpportunities(quotes);

    checkSoundAlerts(latestOpportunities);

    renderOpportunities();

    $('updated').textContent =
      new Date().toLocaleTimeString('pt-BR') +
      (receivedQuotes.length > 0 && quotes.length === 0
        ? ' · API retornou par diferente de ' + requestedPair
        : '');

  } catch (error) {
    if (requestId !== refreshRequestId) return;

    console.error(error);

    latestOpportunities = [];
    renderOpportunities();

    $('updated').textContent = 'Erro na consulta';

    $('rows').textContent =
      'Não foi possível consultar a API. Tente novamente.';
  }
}

// =====================================================
// INICIALIZAÇÃO
// =====================================================

ensurePairOptions();
setupFilters();

ensureAlertPanel();

$('refresh').addEventListener('click', refresh);

$('pair').addEventListener('change', () => {
  activePositiveAlertKeys.clear();
  latestOpportunities = [];
  renderOpportunities();
  refresh();
});

$('buyFilter').addEventListener(
  'change',
  renderOpportunities
);

$('sellFilter').addEventListener(
  'change',
  renderOpportunities
);

$('capital').addEventListener(
  'input',
  renderOpportunities
);

$('cost').addEventListener(
  'input',
  renderOpportunities
);

$('includeCosts').addEventListener('change', () => {
  $('cost').disabled = !$('includeCosts').checked;
  renderOpportunities();
});

// =====================================================
// MENU MOBILE
// =====================================================

const sidebar = $('sidebar');

const backdrop = document.createElement('div');

backdrop.className = 'menu-backdrop';
backdrop.hidden = true;

document.body.appendChild(backdrop);

function closeMenu() {
  sidebar.classList.remove('open');
  backdrop.hidden = true;
}

$('menu').addEventListener('click', () => {
  const opening =
    !sidebar.classList.contains('open');

  sidebar.classList.toggle('open', opening);

  backdrop.hidden = !opening;
});

backdrop.addEventListener('click', closeMenu);

sidebar.querySelectorAll('a').forEach(link => {
  link.addEventListener('click', closeMenu);
});

// =====================================================
// INÍCIO DO RADAR
// =====================================================

renderExchanges({});

refresh();

// Atualização automática a cada 20 segundos.
setInterval(refresh, 20000);
