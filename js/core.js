/**
 * RoU-Cartas — Shared Core Engine (js/core.js)
 * Provides:
 *  - Spanish deck generators (40-card & 50-card with Comodines)
 *  - Wikimedia Baraja Española sprite renderer + custom Comodín SVG
 *  - Modular Game Registry (RoU.registerGame)
 *  - Shared Scoreboard, Log, Rules Modal, and Match-Over Modal helpers
 */
window.RoU = (function () {
  const SUITS = ['oros', 'copas', 'espadas', 'bastos'];
  const SUIT_LABELS = {
    oros: 'Oros',
    copas: 'Copas',
    espadas: 'Espadas',
    bastos: 'Bastos'
  };
  const VALUES_40 = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12];
  const SPRITE_URL = 'https://upload.wikimedia.org/wikipedia/commons/e/e0/Baraja_espa%C3%B1ola_completa.png';
  const SPRITE_ROW_MAP = { oros: 0, copas: 1, espadas: 2, bastos: 3, comodin: 4 };

  let spriteLoaded = true;
  let cardIdSeq = 1;
  const registry = new Map();
  let activeGameId = null;
  let debugMode = false;

  const preloader = new Image();
  preloader.onerror = () => {
    spriteLoaded = false;
    const g = getActiveGame();
    if (g && g.render) g.render();
  };
  preloader.src = SPRITE_URL;

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function createDeck40() {
    const deck = [];
    for (const suit of SUITS) {
      for (const value of VALUES_40) {
        deck.push({ id: cardIdSeq++, suit, value });
      }
    }
    return shuffle(deck);
  }

  function createDeck50() {
    const deck = [];
    for (const suit of SUITS) {
      for (let value = 1; value <= 12; value++) {
        deck.push({ id: cardIdSeq++, suit, value });
      }
    }
    deck.push({ id: cardIdSeq++, suit: 'comodin', value: 1 });
    deck.push({ id: cardIdSeq++, suit: 'comodin', value: 2 });
    return shuffle(deck);
  }

  function cardLabel(card) {
    if (!card) return '';
    if (card.suit === 'comodin') return `Comodín #${card.value || 1}`;
    const names = { 1: 'As', 10: 'Sota (10)', 11: 'Caballo (11)', 12: 'Rey (12)' };
    const vName = names[card.value] || String(card.value);
    return `${vName} de ${SUIT_LABELS[card.suit] || card.suit}`;
  }

  function getCardSpritePosition(card) {
    const row = SPRITE_ROW_MAP[card.suit] ?? 0;
    const col = card.suit === 'comodin'
      ? Math.max(0, Math.min(1, (card.value || 1) - 1))
      : Math.max(0, Math.min(11, card.value - 1));
    const posX = (col / 11) * 100;
    const posY = (row / 4) * 100;
    return `${posX.toFixed(4)}% ${posY.toFixed(4)}%`;
  }

  function renderCardBackHTML(small = false, mini = false, extraClass = '', onClickAttr = '') {
    const sizeClass = mini ? 'mini-card' : (small ? 'small-card' : '');
    return `
      <div ${onClickAttr} class="playing-card ${sizeClass} p-0.5 bg-white ${extraClass}">
        <svg viewBox="0 0 104 160" class="w-full h-full block rounded-[5px]">
          <rect x="3" y="3" width="98" height="154" rx="5" fill="#1e3a8a" stroke="#172554" stroke-width="2"/>
          <rect x="8" y="8" width="88" height="144" rx="3" fill="none" stroke="#93c5fd" stroke-width="1.2" stroke-dasharray="3 2"/>
          <circle cx="52" cy="80" r="22" fill="#172554" stroke="#facc15" stroke-width="1.8"/>
          <circle cx="52" cy="80" r="16" fill="none" stroke="#93c5fd" stroke-width="1" stroke-dasharray="2 2"/>
          <text x="52" y="84" text-anchor="middle" font-family="Cinzel, serif" font-weight="700" font-size="13" fill="#facc15">UY</text>
        </svg>
      </div>
    `;
  }

  function renderComodinSVG(variant = 1) {
    const primary = variant === 1 ? '#dc2626' : '#1d4ed8';
    const secondary = variant === 1 ? '#1d4ed8' : '#15803d';
    const accent = '#eab308';
    return `
      <svg viewBox="0 0 104 160" class="w-full h-full block bg-white" role="img" aria-label="Comodín">
        <rect x="6" y="6" width="92" height="148" rx="4" fill="#ffffff" stroke="#1f2937" stroke-width="1.3"/>
        <text x="11" y="21" font-family="Georgia, serif" font-weight="700" font-size="12" fill="${primary}">★</text>
        <text x="12" y="32" font-family="Cinzel, serif" font-weight="700" font-size="9" fill="#111827">C</text>
        <g transform="rotate(180 52 80)">
          <text x="11" y="21" font-family="Georgia, serif" font-weight="700" font-size="12" fill="${primary}">★</text>
          <text x="12" y="32" font-family="Cinzel, serif" font-weight="700" font-size="9" fill="#111827">C</text>
        </g>
        <circle cx="52" cy="74" r="30" fill="#fefce8" stroke="${accent}" stroke-width="1.4" stroke-dasharray="3 2"/>
        <path d="M52 44 C42 36, 26 42, 26 56 C33 52, 40 53, 44 60 Z" fill="${primary}" stroke="#111827" stroke-width="1.2"/>
        <path d="M52 44 C62 36, 78 42, 78 56 C71 52, 64 53, 60 60 Z" fill="${secondary}" stroke="#111827" stroke-width="1.2"/>
        <path d="M44 58 C47 36, 57 36, 60 58 Z" fill="${accent}" stroke="#111827" stroke-width="1.2"/>
        <circle cx="25" cy="56" r="3.4" fill="${accent}" stroke="#111827" stroke-width="1"/>
        <circle cx="79" cy="56" r="3.4" fill="${accent}" stroke="#111827" stroke-width="1"/>
        <circle cx="52" cy="37" r="3.4" fill="${primary}" stroke="#111827" stroke-width="1"/>
        <circle cx="52" cy="70" r="12.5" fill="#fde68a" stroke="#111827" stroke-width="1.2"/>
        <circle cx="47.5" cy="68" r="1.5" fill="#111827"/>
        <circle cx="56.5" cy="68" r="1.5" fill="#111827"/>
        <path d="M46.5 74 Q52 79 57.5 74" fill="none" stroke="${primary}" stroke-width="1.6" stroke-linecap="round"/>
        <path d="M35 84 L43 92 L52 85 L61 92 L69 84 L64 108 L40 108 Z" fill="${primary}" stroke="#111827" stroke-width="1.2"/>
        <path d="M52 85 L61 92 L69 84 L64 108 L52 108 Z" fill="${secondary}" stroke="#111827" stroke-width="1.1"/>
        <path d="M37 83 L44 90 L52 84 L60 90 L67 83" fill="none" stroke="${accent}" stroke-width="2.2" stroke-linejoin="round"/>
        <rect x="16" y="116" width="72" height="17" rx="3" fill="${primary}" stroke="#111827" stroke-width="1.1"/>
        <text x="52" y="128" text-anchor="middle" font-family="Cinzel, serif" font-weight="700" font-size="9.5" letter-spacing="0.8" fill="#fef08a">COMODÍN</text>
      </svg>
    `;
  }

  function renderCardFaceHTML(card, {
    small = false,
    mini = false,
    playable = false,
    isPieza = false,
    debugBadge = null,
    onClickAttr = '',
    extraClass = '',
    topBadge = ''
  } = {}) {
    let faceInner;
    if (card.suit === 'comodin') {
      faceInner = `<div class="w-full h-full" title="${cardLabel(card)}">${renderComodinSVG(card.value || 1)}</div>`;
    } else if (spriteLoaded) {
      const spritePos = getCardSpritePosition(card);
      faceInner = `<div class="card-sprite-face" style="background-position: ${spritePos};" title="${cardLabel(card)}"></div>`;
    } else {
      faceInner = `
        <div class="w-full h-full flex flex-col items-center justify-center bg-amber-50 text-stone-900 font-bold text-xs p-1 text-center">
          <span class="text-base">${card.value}</span>
          <span class="text-[10px] uppercase">${SUIT_LABELS[card.suit] || card.suit}</span>
        </div>`;
    }

    const sizeClass = mini ? 'mini-card' : (small ? 'small-card' : '');
    return `
      <div ${onClickAttr} class="playing-card ${sizeClass} ${playable ? 'playable' : ''} ${isPieza ? 'pieza-glow' : ''} ${extraClass}">
        ${faceInner}
        ${isPieza ? `<span class="absolute top-0.5 right-0.5 bg-amber-400/95 text-stone-950 text-[7px] font-extrabold px-1 py-0.5 rounded shadow border border-amber-700/50 leading-none">PIEZA</span>` : ''}
        ${topBadge}
        ${debugBadge !== null ? `<span class="absolute bottom-0.5 left-0.5 bg-stone-950/90 text-amber-300 font-mono text-[8px] font-bold px-1 py-0.5 rounded border border-amber-500/40 leading-none">${debugBadge}</span>` : ''}
      </div>
    `;
  }

  /* ---- UI Helpers ---- */
  function addLog(message, type = 'info') {
    const logEl = document.getElementById('action-log');
    if (!logEl) return;
    const div = document.createElement('div');
    const colors = {
      info: 'text-stone-300 border-stone-700/60',
      call: 'text-amber-300 border-amber-500/40 bg-amber-950/30',
      win: 'text-emerald-300 border-emerald-500/40 bg-emerald-950/30',
      ai: 'text-rose-300 border-rose-500/40 bg-rose-950/25',
      system: 'text-sky-300 border-sky-500/40 bg-sky-950/30 font-semibold'
    };
    div.className = `px-2.5 py-1.5 rounded-lg border ${colors[type] || colors.info}`;
    div.innerHTML = message;
    logEl.prepend(div);
  }

  function clearLog() {
    const logEl = document.getElementById('action-log');
    if (logEl) logEl.innerHTML = '';
  }

  function setHeaderMeta({ manoText, roundText }) {
    const m = document.getElementById('header-mano-badge');
    const r = document.getElementById('header-round-badge');
    if (m && manoText !== undefined) m.textContent = manoText;
    if (r && roundText !== undefined) r.textContent = roundText;
  }

  function renderScoreboard2P({
    p0Name = 'VOS',
    p0Score = 0,
    p0Target = '',
    p0Sub = '',
    p1Name = 'IA',
    p1Score = 0,
    p1Target = '',
    p1Sub = '',
    extra1 = '',
    extra2 = ''
  }) {
    const sb2p = document.getElementById('scoreboard-2p');
    const multi = document.getElementById('scoreboard-multi');
    if (sb2p) sb2p.classList.remove('hidden');
    if (multi) {
      multi.classList.add('hidden');
      multi.classList.remove('flex');
    }

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    const setHTML = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = val;
    };

    setText('score-p0-name', p0Name);
    setText('score-p0-num', p0Score);
    setText('score-p0-target', p0Target);
    setText('score-p0-sub', p0Sub);

    setText('score-p1-name', p1Name);
    setText('score-p1-num', p1Score);
    setText('score-p1-target', p1Target);
    setText('score-p1-sub', p1Sub);

    setHTML('score-extra-1', extra1);
    setHTML('score-extra-2', extra2);
  }

  function renderScoreboardMulti(items) {
    const sb2p = document.getElementById('scoreboard-2p');
    const multi = document.getElementById('scoreboard-multi');
    if (sb2p) sb2p.classList.add('hidden');
    if (!multi) return;
    multi.classList.remove('hidden');
    multi.classList.add('flex');

    const defaultColors = [
      'text-emerald-400 border-emerald-500/40',
      'text-sky-400 border-sky-500/40',
      'text-amber-300 border-amber-500/40',
      'text-violet-400 border-violet-500/40'
    ];

    multi.innerHTML = items.map((it, idx) => {
      const [textCls, borderCls] = (it.colorClass || defaultColors[idx % defaultColors.length]).split(' ');
      return `
        <div class="flex items-center gap-1.5 bg-stone-950 border ${it.active ? 'border-amber-400 ring-1 ring-amber-400/70' : borderCls} rounded-lg px-2 py-1 ${it.eliminated ? 'opacity-45 line-through' : ''}">
          <span class="text-[11px] font-bold ${textCls}">${it.name}</span>
          <span class="text-sm sm:text-base font-extrabold text-white tabular-nums">${it.score}</span>
          ${it.target ? `<span class="text-[10px] text-stone-500 font-semibold">${it.target}</span>` : ''}
          ${it.sub ? `<span class="text-[10px] text-amber-200/80 ml-0.5">${it.sub}</span>` : ''}
        </div>
      `;
    }).join('');
  }

  function showMatchOver({ icon = '🏆', title = '¡Fin de la Partida!', subtitle = '' }) {
    const modal = document.getElementById('match-over-modal');
    if (!modal) return;
    const iconEl = document.getElementById('match-winner-icon');
    const titleEl = document.getElementById('match-winner-title');
    const subEl = document.getElementById('match-winner-sub');
    if (iconEl) iconEl.textContent = icon;
    if (titleEl) titleEl.textContent = title;
    if (subEl) subEl.textContent = subtitle;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  function hideMatchOver() {
    const modal = document.getElementById('match-over-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.classList.remove('flex');
  }

  /* ---- Game Registry & Lifecycle ---- */
  function registerGame(gameDef) {
    registry.set(gameDef.id, gameDef);
  }

  function getActiveGame() {
    return activeGameId ? registry.get(activeGameId) : null;
  }

  function renderPlayerModeToggle(game) {
    const el = document.getElementById('player-mode-toggle');
    if (!el) return;
    if (!game || !game.playerModes || game.playerModes.length === 0) {
      el.innerHTML = '';
      return;
    }
    const current = game.getPlayerCount ? game.getPlayerCount() : game.playerModes[0];
    el.innerHTML = game.playerModes.map(n => `
      <button onclick="RoU.setPlayerCount(${n})" class="px-2 py-0.5 rounded text-[10px] font-bold transition ${current === n ? 'bg-emerald-500 text-stone-950 shadow' : 'text-stone-300 hover:text-white'}">
        ${n}P
      </button>
    `).join('');
  }

  function setPlayerCount(n) {
    const game = getActiveGame();
    if (!game || !game.setPlayerCount) return;
    game.setPlayerCount(n);
    renderPlayerModeToggle(game);
  }

  function switchGame(gameId) {
    const prev = getActiveGame();
    if (prev && prev.unmount) {
      try {
        prev.unmount();
      } catch (err) {
        console.error('Error unmounting previous game:', err);
      }
    }

    hideMatchOver();
    activeGameId = gameId;

    const sel = document.getElementById('game-selector');
    if (sel && sel.value !== gameId) sel.value = gameId;

    const stage = document.getElementById('game-stage');
    if (!stage) return;

    const game = registry.get(gameId);
    const rulesTitle = document.getElementById('rules-modal-title');
    const rulesBody = document.getElementById('rules-modal-body');

    if (!game) {
      renderPlayerModeToggle(null);
      if (rulesTitle) rulesTitle.textContent = 'Reglas';
      if (rulesBody) rulesBody.innerHTML = '<p>Este módulo todavía no fue agregado al servidor.</p>';
      stage.innerHTML = `
        <div class="flex-1 flex flex-col items-center justify-center text-center p-6">
          <div class="text-4xl mb-2">🃏</div>
          <h2 class="font-display text-xl font-bold text-amber-300 mb-1">Módulo pendiente: js/${gameId}.js</h2>
          <p class="text-sm text-emerald-100/80 max-w-md">Agrega el archivo <code class="bg-black/40 px-1.5 py-0.5 rounded text-amber-200">js/${gameId}.js</code> en tu carpeta del proyecto para activar este juego.</p>
        </div>
      `;
      return;
    }

    if (rulesTitle) rulesTitle.textContent = `Reglas — ${game.name}`;
    if (rulesBody) rulesBody.innerHTML = game.rulesHTML || '';
    renderPlayerModeToggle(game);

    try {
      game.mount(stage);
    } catch (err) {
      console.error(`Error mounting game "${gameId}":`, err);
      stage.innerHTML = `
        <div class="flex-1 flex flex-col items-center justify-center text-center p-6 text-rose-200">
          <div class="text-3xl mb-2">⚠️</div>
          <h2 class="font-display text-lg font-bold text-rose-300 mb-1">Error al iniciar ${game.name}</h2>
          <p class="text-xs font-mono bg-black/40 px-3 py-2 rounded-lg max-w-lg">${err.message || err}</p>
        </div>
      `;
    }
  }

  function init() {
    const debugToggle = document.getElementById('debug-toggle');
    if (debugToggle) {
      debugToggle.addEventListener('change', (e) => {
        debugMode = e.target.checked;
        const g = getActiveGame();
        if (g && g.onDebugChange) g.onDebugChange(debugMode);
        else if (g && g.render) g.render();
      });
    }

    const rulesModal = document.getElementById('rules-modal');
    const btnRules = document.getElementById('btn-rules');
    const btnCloseRules = document.getElementById('btn-close-rules');

    if (btnRules && rulesModal) {
      btnRules.addEventListener('click', () => {
        rulesModal.classList.remove('hidden');
        rulesModal.classList.add('flex');
      });
    }

    if (btnCloseRules && rulesModal) {
      btnCloseRules.addEventListener('click', () => {
        rulesModal.classList.add('hidden');
        rulesModal.classList.remove('flex');
      });
    }

    if (rulesModal) {
      rulesModal.addEventListener('click', (e) => {
        if (e.target.id === 'rules-modal') {
          rulesModal.classList.add('hidden');
          rulesModal.classList.remove('flex');
        }
      });
    }

    const restartActive = () => {
      hideMatchOver();
      const g = getActiveGame();
      if (g && g.startNewMatch) g.startNewMatch();
    };

    const btnNewGame = document.getElementById('btn-new-game');
    if (btnNewGame) btnNewGame.addEventListener('click', restartActive);

    const btnPlayAgain = document.getElementById('btn-play-again');
    if (btnPlayAgain) btnPlayAgain.addEventListener('click', restartActive);

    const toggleLogPanel = () => {
      const sidebar = document.getElementById('log-sidebar');
      const headerBtn = document.getElementById('btn-toggle-log-panel');
      if (!sidebar) return;
      const isHidden = sidebar.classList.toggle('hidden');
      sidebar.classList.toggle('flex', !isHidden);
      if (headerBtn) {
        headerBtn.classList.toggle('bg-amber-500/25', !isHidden);
        headerBtn.classList.toggle('border-amber-400', !isHidden);
        headerBtn.classList.toggle('text-amber-200', !isHidden);
      }
    };

    const btnToggleLogPanel = document.getElementById('btn-toggle-log-panel');
    if (btnToggleLogPanel) btnToggleLogPanel.addEventListener('click', toggleLogPanel);

    const btnToggleLog = document.getElementById('btn-toggle-log');
    if (btnToggleLog) btnToggleLog.addEventListener('click', toggleLogPanel);

    // Mobile ⚙️ options drawer toggle
    const mobileMenuBtn = document.getElementById('btn-mobile-menu');
    const headerControls = document.getElementById('header-controls');
    if (mobileMenuBtn && headerControls) {
      mobileMenuBtn.addEventListener('click', () => {
        const isHidden = headerControls.classList.toggle('hidden');
        headerControls.classList.toggle('flex', !isHidden);
        mobileMenuBtn.classList.toggle('bg-amber-500/25', !isHidden);
      });
    }

    // Fullscreen button (desktop + mobile, with graceful focus-mode fallback for iOS Safari)
    const fsBtn = document.getElementById('btn-fullscreen');
    const fsMobileBtn = document.getElementById('btn-fullscreen-mobile');
    const updateFsLabel = () => {
      const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement || document.body.classList.contains('focus-mode'));
      if (fsBtn) fsBtn.textContent = isFs ? '✕ Salir' : '⛶ Full';
      if (fsMobileBtn) fsMobileBtn.textContent = isFs ? '✕' : '⛶';
    };

    const toggleFullscreen = () => {
      try {
        const docEl = document.documentElement;
        const inNativeFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
        const supportsNativeFs = !!(docEl.requestFullscreen || docEl.webkitRequestFullscreen);

        if (supportsNativeFs) {
          if (!inNativeFs) {
            const req = docEl.requestFullscreen ? docEl.requestFullscreen() : docEl.webkitRequestFullscreen();
            if (req && req.catch) {
              req.catch(() => {
                document.body.classList.toggle('focus-mode');
                updateFsLabel();
              });
            }
          } else {
            if (document.exitFullscreen) document.exitFullscreen();
            else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
          }
        } else {
          document.body.classList.toggle('focus-mode');
          updateFsLabel();
        }
      } catch (err) {
        console.warn('Fullscreen toggle fallback:', err);
        document.body.classList.toggle('focus-mode');
        updateFsLabel();
      }
    };

    if (fsBtn) fsBtn.addEventListener('click', toggleFullscreen);
    if (fsMobileBtn) fsMobileBtn.addEventListener('click', toggleFullscreen);

    document.addEventListener('fullscreenchange', updateFsLabel);
    document.addEventListener('webkitfullscreenchange', updateFsLabel);

    // Start first available registered game
    const firstId = registry.keys().next().value || 'escoba';
    switchGame(firstId);
  }

  return {
    SUITS,
    SUIT_LABELS,
    shuffle,
    createDeck40,
    createDeck50,
    cardLabel,
    renderCardFaceHTML,
    renderCardBackHTML,
    renderComodinSVG,
    addLog,
    clearLog,
    setHeaderMeta,
    renderScoreboard2P,
    renderScoreboardMulti,
    showMatchOver,
    hideMatchOver,
    registerGame,
    switchGame,
    setPlayerCount,
    get debugMode() { return debugMode; },
    init
  };
})();