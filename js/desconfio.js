/**
 * RoU-Cartas — Desconfío (js/desconfio.js)
 * 40-card Spanish deck | 3P or 4P
 * Classic Uruguayan bluffing game:
 *  - Play 1..4 cards face-down declaring a number (1..7, 10, 11, 12).
 *  - Next player either adds 1..4 cards claiming the same number, or calls "¡Desconfío!".
 *  - Caught lying -> bluffer takes the entire pile; telling the truth -> challenger takes the pile!
 *  - First player to empty their hand (and survive any challenge) wins.
 */
(function () {
  const VALID_RANKS = [1, 2, 3, 4, 5, 6, 7, 10, 11, 12];
  const NAMES_4P = ['Vos', 'IA Oeste', 'IA Norte', 'IA Este'];
  const NAMES_3P = ['Vos', 'IA Oeste', 'IA Este'];

  const s = {
    stageEl: null,
    playerCount: 4, // 3 or 4
    wins: [0, 0, 0, 0],
    hands: [],
    pile: [], // all face-down cards in center
    declaredRank: null,
    lastPlay: null, // { playerIdx, cards: [], declaredRank }
    turnIndex: 0,
    selectedIds: new Set(),
    chosenRank: 1,
    phase: 'PLAY', // 'PLAY' | 'REVEAL' | 'MATCH_OVER'
    revealInfo: null, // { challengerIdx, accusedIdx, cards, declaredRank, wasLie }
    speeches: {},
    speechTimers: {},
    aiBusy: false,
    aiTimer: null
  };

  function pName(idx) {
    return s.playerCount === 3 ? NAMES_3P[idx] : NAMES_4P[idx];
  }

  function rankLabel(val) {
    if (val === 1) return 'As (1)';
    if (val === 10) return 'Sota (10)';
    if (val === 11) return 'Caballo (11)';
    if (val === 12) return 'Rey (12)';
    return String(val);
  }

  function clearTimers() {
    clearTimeout(s.aiTimer);
    s.aiBusy = false;
    Object.values(s.speechTimers).forEach(clearTimeout);
    s.speechTimers = {};
    s.speeches = {};
  }

  function showSpeech(idx, text) {
    s.speeches[idx] = text;
    clearTimeout(s.speechTimers[idx]);
    s.speechTimers[idx] = setTimeout(() => {
      delete s.speeches[idx];
      const el = document.getElementById(`desc-speech-${idx}`);
      if (el) el.classList.add('hidden');
    }, 2200);
  }

  function sortHand(hand) {
    hand.sort((a, b) => a.value - b.value || RoU.SUITS.indexOf(a.suit) - RoU.SUITS.indexOf(b.suit));
  }

  function startNewMatch() {
    clearTimers();
    if (s.wins.length !== s.playerCount) s.wins = Array(s.playerCount).fill(0);
    RoU.clearLog();
    RoU.hideMatchOver();

    const deck = RoU.createDeck40();
    s.hands = Array.from({ length: s.playerCount }, () => []);
    let p = 0;
    while (deck.length > 0) {
      s.hands[p].push(deck.pop());
      p = (p + 1) % s.playerCount;
    }
    s.hands.forEach(sortHand);

    s.pile = [];
    s.declaredRank = null;
    s.lastPlay = null;
    s.turnIndex = 0;
    s.selectedIds.clear();
    s.chosenRank = s.hands[0][0] ? s.hands[0][0].value : 1;
    s.phase = 'PLAY';
    s.revealInfo = null;

    RoU.addLog(`Nueva partida de <strong>Desconfío (${s.playerCount}P)</strong> — ¡miente bien o atrapa al mentiroso!`, 'system');
    render();
    checkTurn();
  }

  function toggleCard(cardId) {
    if (s.phase !== 'PLAY' || s.turnIndex !== 0) return;
    if (s.selectedIds.has(cardId)) {
      s.selectedIds.delete(cardId);
    } else if (s.selectedIds.size < 4) {
      s.selectedIds.add(cardId);
      // If starting a new round, auto-suggest the clicked card's rank for convenience
      if (s.declaredRank === null && s.selectedIds.size === 1) {
        const c = s.hands[0].find(x => x.id === cardId);
        if (c) s.chosenRank = c.value;
      }
    }
    render();
  }

  function setChosenRank(val) {
    s.chosenRank = Number(val);
    render();
  }

  function playCards(playerIdx, cardsToPlay, rank) {
    if (s.phase !== 'PLAY' || s.turnIndex !== playerIdx) return;
    if (!cardsToPlay || cardsToPlay.length === 0 || cardsToPlay.length > 4) return;

    // If previous player had 0 cards and current player didn't challenge, previous player wins!
    if (s.lastPlay && s.hands[s.lastPlay.playerIdx].length === 0) {
      declareWinner(s.lastPlay.playerIdx);
      return;
    }

    const playIds = new Set(cardsToPlay.map(c => c.id));
    s.hands[playerIdx] = s.hands[playerIdx].filter(c => !playIds.has(c.id));
    s.pile.push(...cardsToPlay);
    s.declaredRank = rank;
    s.lastPlay = { playerIdx, cards: cardsToPlay, declaredRank: rank };
    s.selectedIds.clear();

    const msg = `${cardsToPlay.length} × ${rankLabel(rank)}`;
    if (playerIdx !== 0) showSpeech(playerIdx, `Juego ${msg}`);
    RoU.addLog(`${pName(playerIdx)} baja <strong>${msg}</strong> (${s.hands[playerIdx].length} en mano).`, playerIdx === 0 ? 'info' : 'ai');

    s.turnIndex = (playerIdx + 1) % s.playerCount;
    render();
    checkTurn();
  }

  function callDesconfio(challengerIdx) {
    if (s.phase !== 'PLAY' || !s.lastPlay || s.lastPlay.playerIdx === challengerIdx) return;

    const { playerIdx: accusedIdx, cards, declaredRank } = s.lastPlay;
    const wasLie = cards.some(c => c.value !== declaredRank);

    if (challengerIdx !== 0) showSpeech(challengerIdx, '¡DESCONFÍO!');
    s.phase = 'REVEAL';
    s.revealInfo = { challengerIdx, accusedIdx, cards, declaredRank, wasLie };

    const takerIdx = wasLie ? accusedIdx : challengerIdx;
    const nextStarter = wasLie ? challengerIdx : accusedIdx;

    RoU.addLog(
      `<strong>¡DESCONFÍO!</strong> ${pName(challengerIdx)} acusa a ${pName(accusedIdx)}: ` +
      (wasLie
        ? `<span class="text-rose-300 font-bold">¡ERA MENTIRA!</span> ${pName(accusedIdx)} se lleva las ${s.pile.length} cartas.`
        : `<span class="text-emerald-300 font-bold">¡DECÍA LA VERDAD!</span> ${pName(challengerIdx)} se lleva las ${s.pile.length} cartas.`),
      wasLie ? 'win' : 'call'
    );

    render();

    s.aiTimer = setTimeout(() => {
      s.hands[takerIdx].push(...s.pile);
      sortHand(s.hands[takerIdx]);
      s.pile = [];
      s.declaredRank = null;
      s.lastPlay = null;
      s.revealInfo = null;

      // Check if the accused player had 0 cards and told the truth -> instant win!
      if (!wasLie && s.hands[accusedIdx].length === 0) {
        declareWinner(accusedIdx);
        return;
      }

      s.phase = 'PLAY';
      s.turnIndex = nextStarter;
      if (nextStarter === 0 && s.hands[0][0]) s.chosenRank = s.hands[0][0].value;
      render();
      checkTurn();
    }, 2000);
  }

  function declareWinner(winnerIdx) {
    s.phase = 'MATCH_OVER';
    s.wins[winnerIdx] = (s.wins[winnerIdx] || 0) + 1;
    clearTimers();
    RoU.addLog(`🏆 <strong>¡${pName(winnerIdx)} se quedó sin cartas y ganó el Desconfío!</strong>`, winnerIdx === 0 ? 'win' : 'ai');
    RoU.showMatchOver({
      icon: winnerIdx === 0 ? '🏆' : '🤖',
      title: winnerIdx === 0 ? '¡Ganaste el Desconfío!' : `Ganó ${pName(winnerIdx)}`,
      subtitle: `${pName(winnerIdx)} se quedó sin cartas primero.`
    });
    render();
  }

  function checkTurn() {
    if (s.phase !== 'PLAY') return;
    if (s.turnIndex !== 0 && !s.aiBusy) {
      s.aiBusy = true;
      s.aiTimer = setTimeout(() => {
        s.aiBusy = false;
        runAI();
      }, 750);
    }
  }

  function runAI() {
    if (s.phase !== 'PLAY' || s.turnIndex === 0) return;
    const p = s.turnIndex;
    const hand = s.hands[p];

    // If previous player just emptied their hand, ALWAYS challenge!
    if (s.lastPlay && s.hands[s.lastPlay.playerIdx].length === 0) {
      return callDesconfio(p);
    }

    // Decide whether to challenge previous play
    if (s.lastPlay) {
      const ownMatching = hand.filter(c => c.value === s.declaredRank).length;
      const impossible = (ownMatching + s.lastPlay.cards.length) > 4;
      const suspicious = s.lastPlay.cards.length >= 3 && Math.random() < 0.55;
      const randomCheck = s.pile.length >= 6 && Math.random() < 0.22;
      if (impossible || suspicious || randomCheck) {
        return callDesconfio(p);
      }
    }

    // Choose cards to play
    if (s.declaredRank === null) {
      // Pick the rank AI has the most of (honest opening)
      const counts = new Map();
      hand.forEach(c => counts.set(c.value, (counts.get(c.value) || 0) + 1));
      const bestRank = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const matching = hand.filter(c => c.value === bestRank).slice(0, 4);
      return playCards(p, matching, bestRank);
    }

    const matching = hand.filter(c => c.value === s.declaredRank);
    if (matching.length > 0) {
      return playCards(p, matching.slice(0, 3), s.declaredRank);
    }

    // No matching cards: either challenge (40%) or bluff with 1 card
    if (Math.random() < 0.4) {
      return callDesconfio(p);
    }
    return playCards(p, [hand[0]], s.declaredRank);
  }

  function renderScoreboard() {
    RoU.setHeaderMeta({
      manoText: s.declaredRank ? `Palo/Nº actual: ${rankLabel(s.declaredRank)}` : 'Mesa libre',
      roundText: `Pozo: ${s.pile.length} cartas`
    });

    RoU.renderScoreboardMulti(
      Array.from({ length: s.playerCount }, (_, i) => ({
        name: pName(i),
        score: s.hands[i].length,
        target: 'c',
        active: s.turnIndex === i && s.phase === 'PLAY',
        sub: `${s.wins[i] || 0}🏆`
      }))
    );
  }

  function renderAISeat(idx, mini = false) {
    const isTurn = s.turnIndex === idx && s.phase === 'PLAY';
    const speech = s.speeches[idx] || '';
    const visibleCount = Math.min(s.hands[idx].length, 8);
    const cardsHTML = RoU.debugMode
      ? s.hands[idx].slice(0, 8).map(c => RoU.renderCardFaceHTML(c, { small: !mini, mini })).join('')
      : Array.from({ length: visibleCount }, () => RoU.renderCardBackHTML(!mini, mini)).join('');

    return `
      <div class="flex flex-col items-center">
        <div class="flex items-center gap-1.5 mb-1">
          <span class="text-[10px] font-bold uppercase tracking-wider text-emerald-100 bg-black/40 px-2 py-0.5 rounded-full border ${isTurn ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10'}">
            ${pName(idx)} • ${s.hands[idx].length} cartas
          </span>
          <div id="desc-speech-${idx}" class="${speech ? '' : 'hidden'} speech-bubble bg-yellow-200 text-stone-950 font-bold text-[10px] px-2 py-0.5 rounded-full shadow border border-yellow-400">${speech}</div>
        </div>
        <div class="flex items-center justify-center ${mini ? '-space-x-5' : '-space-x-4'} min-h-[56px]">${cardsHTML}</div>
      </div>
    `;
  }

  function render() {
    if (!s.stageEl) return;
    renderScoreboard();

    const isMyTurn = s.phase === 'PLAY' && s.turnIndex === 0;
    const mustChallengeWin = isMyTurn && s.lastPlay && s.hands[s.lastPlay.playerIdx].length === 0;

    let statusHTML = `Turno de <strong>${pName(s.turnIndex)}</strong>...`;
    if (s.phase === 'REVEAL' && s.revealInfo) {
      statusHTML = s.revealInfo.wasLie
        ? `<span class="text-rose-300 font-bold">¡MENTIRA DESCUBIERTA! ${pName(s.revealInfo.accusedIdx)} levanta el pozo.</span>`
        : `<span class="text-emerald-300 font-bold">¡ERA VERDAD! ${pName(s.revealInfo.challengerIdx)} levanta el pozo.</span>`;
    } else if (mustChallengeWin) {
      statusHTML = `<strong>${pName(s.lastPlay.playerIdx)}</strong> se quedó sin cartas — ¡debes llamar <strong>¡Desconfío!</strong> o ganará!`;
    } else if (isMyTurn) {
      statusHTML = s.declaredRank === null
        ? 'Mesa libre — elige 1 a 4 cartas y declara qué número dices bajar.'
        : `Debes bajar <strong>${rankLabel(s.declaredRank)}</strong> (verdad o mentira) o cantar <strong>¡Desconfío!</strong>`;
    }

    const centerCardsHTML = s.phase === 'REVEAL' && s.revealInfo
      ? s.revealInfo.cards.map(c => RoU.renderCardFaceHTML(c, {
          small: false,
          extraClass: c.value === s.revealInfo.declaredRank ? 'ring-2 ring-emerald-400' : 'ring-2 ring-rose-500'
        })).join('')
      : (s.pile.length > 0
          ? `<div class="flex items-center -space-x-6">${Array.from({ length: Math.min(5, s.pile.length) }, () => RoU.renderCardBackHTML(false)).join('')}</div>`
          : `<div class="text-xs text-emerald-200/70 italic py-6">Pozo vacío</div>`);

    const humanHandHTML = s.hands[0].map(c =>
      RoU.renderCardFaceHTML(c, {
        small: false,
        playable: isMyTurn && !mustChallengeWin,
        extraClass: s.selectedIds.has(c.id) ? 'card-selected' : '',
        onClickAttr: (isMyTurn && !mustChallengeWin) ? `onclick="window._descToggle(${c.id})"` : ''
      })
    ).join('');

    const mkBtn = (label, onClick, cls, disabled = false) =>
      `<button onclick="${onClick}" ${disabled ? 'disabled' : ''} class="btn-game px-3.5 py-1.5 rounded-xl text-xs font-bold ${cls}">${label}</button>`;

    const rankSelectorHTML = (isMyTurn && s.declaredRank === null)
      ? `<select onchange="window._descRank(this.value)" class="bg-stone-900 text-amber-200 border border-amber-500/50 rounded-xl px-2.5 py-1.5 text-xs font-bold">
          ${VALID_RANKS.map(v => `<option value="${v}" ${s.chosenRank === v ? 'selected' : ''}>Declarar: ${rankLabel(v)}</option>`).join('')}
        </select>`
      : '';

    const activeRank = s.declaredRank !== null ? s.declaredRank : s.chosenRank;
    const canPlaySel = isMyTurn && !mustChallengeWin && s.selectedIds.size > 0;
    const canChallenge = isMyTurn && s.lastPlay !== null && s.lastPlay.playerIdx !== 0;

    const btns = [];
    if (rankSelectorHTML) btns.push(rankSelectorHTML);
    btns.push(mkBtn(
      `Bajar ${s.selectedIds.size || ''} como ${rankLabel(activeRank)}`,
      'window._descPlay()',
      'bg-emerald-500 hover:bg-emerald-400 text-stone-950',
      !canPlaySel
    ));
    btns.push(mkBtn(
      '🤥 ¡Desconfío!',
      'window._descChallenge()',
      'bg-rose-600 hover:bg-rose-500 text-white',
      !canChallenge
    ));
    if (mustChallengeWin) {
      btns.push(mkBtn('Aceptar derrota', 'window._descAcceptWin()', 'bg-stone-700 hover:bg-stone-600 text-white'));
    }

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        ${s.playerCount === 4 ? `<div class="flex justify-center">${renderAISeat(2, false)}</div>` : '<div></div>'}

        <div class="flex flex-col md:flex-row items-center justify-between gap-2 w-full">
          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(1, true)}</div>

          <div class="flex-1 flex flex-col items-center gap-2 w-full">
            <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1 rounded-full text-center shadow">
              ${statusHTML}
            </div>
            <div class="w-full max-w-md bg-black/25 border border-white/15 rounded-2xl p-3 flex flex-col items-center justify-center gap-2 min-h-[145px]">
              <div class="flex items-center justify-center gap-2">${centerCardsHTML}</div>
              ${s.lastPlay && s.phase === 'PLAY'
                ? `<span class="text-[11px] font-bold text-amber-300">Última jugada: ${pName(s.lastPlay.playerIdx)} dijo ${s.lastPlay.cards.length} × ${rankLabel(s.lastPlay.declaredRank)} (Pozo: ${s.pile.length})</span>`
                : ''}
            </div>
          </div>

          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(s.playerCount === 4 ? 3 : 2, true)}</div>
        </div>

        <div class="flex flex-col items-center">
          <div class="flex items-center justify-center -space-x-2 sm:space-x-0 sm:gap-1 flex-wrap min-h-[104px] md:min-h-[124px] mb-2">
            ${humanHandHTML}
          </div>
          <div class="w-full max-w-2xl bg-black/40 border border-white/15 rounded-2xl p-2 flex flex-wrap items-center justify-center gap-2">
            ${btns.join('')}
          </div>
        </div>
      </div>
    `;
  }

  window._descToggle = (id) => toggleCard(id);
  window._descRank = (val) => setChosenRank(val);
  window._descPlay = () => {
    const cards = s.hands[0].filter(c => s.selectedIds.has(c.id));
    const rank = s.declaredRank !== null ? s.declaredRank : s.chosenRank;
    playCards(0, cards, rank);
  };
  window._descChallenge = () => callDesconfio(0);
  window._descAcceptWin = () => {
    if (s.lastPlay) declareWinner(s.lastPlay.playerIdx);
  };

  RoU.registerGame({
    id: 'desconfio',
    name: 'Desconfío',
    playerModes: [3, 4],
    getPlayerCount: () => s.playerCount,
    setPlayerCount: (n) => {
      if (n !== 3 && n !== 4) return;
      s.playerCount = n;
      s.wins = Array(n).fill(0);
      startNewMatch();
    },
    rulesHTML: `
      <div>
        <h3 class="text-amber-300 font-bold mb-1">1. Objetivo</h3>
        <p>Sé el primero en quedarte sin cartas bajando grupos de 1 a 4 cartas boca abajo y declarando qué número son (puedes decir la verdad o mentir).</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. ¡Desconfío!</h3>
        <p>En tu turno puedes seguir bajando cartas del mismo número declarado o cantar <strong>¡Desconfío!</strong> sobre la última jugada. Si el jugador mentía, se lleva todo el pozo; si decía la verdad, el pozo te lo llevas tú.</p>
      </div>
    `,
    mount: (stageEl) => {
      s.stageEl = stageEl;
      startNewMatch();
    },
    unmount: () => {
      clearTimers();
      s.stageEl = null;
    },
    startNewMatch,
    render
  });
})();