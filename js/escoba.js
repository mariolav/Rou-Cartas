/**
 * RoU-Cartas — Escoba de 15 (js/escoba.js)
 * 40-card Spanish deck | 2P or 4P (Vos vs AI)
 * Values: 1-7 = face, Sota (10) = 8, Caballo (11) = 9, Rey (12) = 10.
 * Goal: First to 15 points (Escobas, Most Cards, Most Oros, Most 7s, 7 de Oros).
 */
(function () {
  const TARGET_SCORE = 15;
  const NAMES_4P = ['Vos', 'IA Oeste', 'IA Norte', 'IA Este'];

  const s = {
    stageEl: null,
    playerCount: 2, // 2 or 4
    scores: [0, 0],
    roundNumber: 0,
    manoIndex: 0,
    deck: [],
    table: [],
    hands: [[], []],
    captured: [[], []],
    escobas: [0, 0],
    lastCapturer: null,
    turnIndex: 0,
    phase: 'PLAY', // 'PLAY' | 'ROUND_OVER' | 'MATCH_OVER'
    selectedHandIdx: null,
    selectedTableIds: new Set(),
    lastSummary: null,
    aiBusy: false,
    aiTimer: null,
    speechTimers: {}
  };

  function cardVal(card) {
    if (card.value === 10) return 8;
    if (card.value === 11) return 9;
    if (card.value === 12) return 10;
    return card.value;
  }

  function pName(idx) {
    if (s.playerCount === 2) return idx === 0 ? 'Vos' : 'IA';
    return NAMES_4P[idx];
  }

  /**
   * Find all subsets of `tableCards` that sum to `target`.
   */
  function findSubsetsSummingTo(tableCards, target) {
    const results = [];
    const n = tableCards.length;
    function dfs(start, current, sum) {
      if (sum === target && current.length > 0) {
        results.push([...current]);
        return;
      }
      if (sum >= target) return;
      for (let i = start; i < n; i++) {
        current.push(tableCards[i]);
        dfs(i + 1, current, sum + cardVal(tableCards[i]));
        current.pop();
      }
    }
    dfs(0, [], 0);
    return results;
  }

  function scoreCaptureOption(handCard, tableSubset) {
    const all = [handCard, ...tableSubset];
    let score = all.length * 2;
    if (tableSubset.length === s.table.length) score += 100; // Escoba!
    for (const c of all) {
      if (c.suit === 'oros' && c.value === 7) score += 60; // Velo / Guindis
      else if (c.value === 7) score += 18;
      if (c.suit === 'oros') score += 8;
    }
    return score;
  }

  function clearTimers() {
    clearTimeout(s.aiTimer);
    s.aiBusy = false;
    Object.values(s.speechTimers).forEach(clearTimeout);
    s.speechTimers = {};
  }

  function showSpeech(playerIdx, text) {
    let elId = 'escoba-speech-top';
    if (s.playerCount === 4) {
      if (playerIdx === 1) elId = 'escoba-speech-west';
      else if (playerIdx === 2) elId = 'escoba-speech-top';
      else if (playerIdx === 3) elId = 'escoba-speech-east';
    }
    const el = document.getElementById(elId);
    if (!el) return;
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(s.speechTimers[elId]);
    s.speechTimers[elId] = setTimeout(() => el.classList.add('hidden'), 1800);
  }

  function startNewMatch() {
    clearTimers();
    s.scores = Array(s.playerCount).fill(0);
    s.roundNumber = 0;
    s.manoIndex = 0;
    RoU.clearLog();
    RoU.hideMatchOver();
    RoU.addLog(`Nueva partida de <strong>Escoba de 15 (${s.playerCount}P)</strong> a ${TARGET_SCORE} puntos.`, 'system');
    startNewRound(false);
  }

  function startNewRound(rotateMano = true) {
    clearTimers();
    if (rotateMano) s.manoIndex = (s.manoIndex + 1) % s.playerCount;
    s.roundNumber += 1;

    s.deck = RoU.createDeck40();
    s.hands = Array.from({ length: s.playerCount }, () => []);
    s.captured = Array.from({ length: s.playerCount }, () => []);
    s.escobas = Array(s.playerCount).fill(0);
    s.lastCapturer = null;
    s.selectedHandIdx = null;
    s.selectedTableIds = new Set();
    s.lastSummary = null;
    s.phase = 'PLAY';

    // Deal 3 cards to each player & 4 to the table
    for (let c = 0; c < 3; c++) {
      for (let p = 0; p < s.playerCount; p++) {
        s.hands[p].push(s.deck.pop());
      }
    }
    s.table = [s.deck.pop(), s.deck.pop(), s.deck.pop(), s.deck.pop()];
    s.turnIndex = s.manoIndex;

    // Check rare initial Escoba on deal (4 table cards sum to 15)
    const initSum = s.table.reduce((sum, c) => sum + cardVal(c), 0);
    if (initSum === 15) {
      const dealer = (s.manoIndex + s.playerCount - 1) % s.playerCount;
      s.captured[dealer].push(...s.table);
      s.table = [];
      s.escobas[dealer] += 1;
      s.scores[dealer] += 1;
      s.lastCapturer = dealer;
      RoU.addLog(`¡<strong>Escoba de Mano</strong>! Las 4 cartas de la mesa suman 15 (+1 pt para ${pName(dealer)}).`, 'win');
    }

    RoU.addLog(`<strong>Ronda #${s.roundNumber}</strong> — Empieza <strong>${pName(s.manoIndex)}</strong>.`, 'system');
    render();
    checkTurn();
  }

  function dealNextWaveIfNeeded() {
    const allEmpty = s.hands.every(h => h.length === 0);
    if (!allEmpty) return false;

    if (s.deck.length >= s.playerCount * 3) {
      for (let c = 0; c < 3; c++) {
        for (let p = 0; p < s.playerCount; p++) {
          s.hands[p].push(s.deck.pop());
        }
      }
      RoU.addLog(`Se reparten 3 cartas más a cada jugador (quedan ${s.deck.length} en el mazo).`, 'system');
      return false;
    }

    // End of deck -> finish round
    finishRound();
    return true;
  }

  function executeMove(playerIdx, handIdx, tableCardsToTake) {
    if (s.phase !== 'PLAY' || s.turnIndex !== playerIdx) return;
    const hand = s.hands[playerIdx];
    if (handIdx < 0 || handIdx >= hand.length) return;

    const [playedCard] = hand.splice(handIdx, 1);

    if (tableCardsToTake && tableCardsToTake.length > 0) {
      const takeIds = new Set(tableCardsToTake.map(c => c.id));
      const sum = cardVal(playedCard) + tableCardsToTake.reduce((acc, c) => acc + cardVal(c), 0);
      if (sum !== 15) {
        hand.splice(handIdx, 0, playedCard);
        return;
      }

      s.table = s.table.filter(c => !takeIds.has(c.id));
      s.captured[playerIdx].push(playedCard, ...tableCardsToTake);
      s.lastCapturer = playerIdx;

      const isEscoba = s.table.length === 0;
      if (isEscoba) {
        s.escobas[playerIdx] += 1;
        s.scores[playerIdx] += 1;
        if (playerIdx !== 0) showSpeech(playerIdx, '¡ESCOBA!');
        RoU.addLog(`<strong>¡ESCOBA!</strong> ${pName(playerIdx)} limpió la mesa con ${RoU.cardLabel(playedCard)} (+1 pt).`, playerIdx === 0 ? 'win' : 'ai');
      } else {
        if (playerIdx !== 0) showSpeech(playerIdx, `Levanto ${tableCardsToTake.length + 1}`);
        RoU.addLog(`${pName(playerIdx)} jugó <strong>${RoU.cardLabel(playedCard)}</strong> y levantó ${tableCardsToTake.length} carta(s).`, playerIdx === 0 ? 'info' : 'ai');
      }
    } else {
      s.table.push(playedCard);
      if (playerIdx !== 0) showSpeech(playerIdx, 'Tiro a la mesa');
      RoU.addLog(`${pName(playerIdx)} dejó <strong>${RoU.cardLabel(playedCard)}</strong> en la mesa.`, playerIdx === 0 ? 'info' : 'ai');
    }

    s.selectedHandIdx = null;
    s.selectedTableIds.clear();
    s.turnIndex = (playerIdx + 1) % s.playerCount;

    if (!dealNextWaveIfNeeded()) {
      render();
      checkTurn();
    }
  }

  function finishRound() {
    // Remaining table cards go to whoever made the last capture
    if (s.table.length > 0 && s.lastCapturer !== null) {
      s.captured[s.lastCapturer].push(...s.table);
      RoU.addLog(`${pName(s.lastCapturer)} se lleva las últimas ${s.table.length} carta(s) de la mesa.`, 'system');
      s.table = [];
    }

    // Tally categories: Cards, Oros, Sietes, 7 de Oros
    const stats = Array.from({ length: s.playerCount }, (_, i) => {
      const pile = s.captured[i];
      return {
        idx: i,
        cards: pile.length,
        oros: pile.filter(c => c.suit === 'oros').length,
        sietes: pile.filter(c => c.value === 7).length,
        hasVelo: pile.some(c => c.suit === 'oros' && c.value === 7),
        escobas: s.escobas[i],
        roundPts: s.escobas[i],
        badges: []
      };
    });

    const awardUniqueMax = (key, label) => {
      const maxVal = Math.max(...stats.map(st => st[key]));
      if (maxVal <= 0) return;
      const winners = stats.filter(st => st[key] === maxVal);
      if (winners.length === 1) {
        winners[0].roundPts += 1;
        s.scores[winners[0].idx] += 1;
        winners[0].badges.push(`${label} (+1)`);
      }
    };

    awardUniqueMax('cards', 'Cartas');
    awardUniqueMax('oros', 'Oros');
    awardUniqueMax('sietes', 'Sietes');

    for (const st of stats) {
      if (st.hasVelo) {
        st.roundPts += 1;
        s.scores[st.idx] += 1;
        st.badges.push('7 de Oros (+1)');
      }
      if (st.escobas > 0) {
        st.badges.unshift(`Escobas (${st.escobas})`);
      }
    }

    s.lastSummary = stats;
    s.phase = 'ROUND_OVER';

    const logLine = stats.map(st => `${pName(st.idx)}: <strong>+${st.roundPts}</strong>`).join(' | ');
    RoU.addLog(`Fin de Ronda #${s.roundNumber} — ${logLine}`, 'win');

    // Check match winner (>= TARGET_SCORE, highest wins)
    const maxScore = Math.max(...s.scores);
    if (maxScore >= TARGET_SCORE) {
      const topPlayers = s.scores.map((sc, i) => ({ i, sc })).filter(x => x.sc === maxScore);
      if (topPlayers.length === 1) {
        s.phase = 'MATCH_OVER';
        const w = topPlayers[0].i;
        const scoreSummary = s.scores.map((sc, i) => `${pName(i)}: ${sc}`).join(' • ');
        RoU.showMatchOver({
          icon: w === 0 ? '🏆' : '🤖',
          title: w === 0 ? '¡Ganaste la Escoba!' : `Ganó ${pName(w)}`,
          subtitle: `Marcador final — ${scoreSummary}`
        });
      }
    }

    render();
  }

  function checkTurn() {
    if (s.phase !== 'PLAY') return;
    if (s.turnIndex !== 0 && !s.aiBusy) {
      s.aiBusy = true;
      s.aiTimer = setTimeout(() => {
        s.aiBusy = false;
        runAI();
      }, 650);
    }
  }

  function runAI() {
    if (s.phase !== 'PLAY' || s.turnIndex === 0) return;
    const p = s.turnIndex;
    const hand = s.hands[p];

    let bestMove = null;
    let bestScore = -1;

    for (let i = 0; i < hand.length; i++) {
      const card = hand[i];
      const need = 15 - cardVal(card);
      const subsets = findSubsetsSummingTo(s.table, need);
      for (const sub of subsets) {
        const sc = scoreCaptureOption(card, sub);
        if (sc > bestScore) {
          bestScore = sc;
          bestMove = { handIdx: i, subset: sub };
        }
      }
    }

    if (bestMove) {
      executeMove(p, bestMove.handIdx, bestMove.subset);
      return;
    }

    // No capture possible: discard safest card (avoid discarding 7 de Oros or other 7s/Oros)
    let dropIdx = 0;
    let lowestRisk = Infinity;
    for (let i = 0; i < hand.length; i++) {
      const c = hand[i];
      let risk = 0;
      if (c.suit === 'oros' && c.value === 7) risk += 100;
      else if (c.value === 7) risk += 30;
      if (c.suit === 'oros') risk += 12;
      // Avoid leaving table sum under 15 that's easy to sweep
      const newTableSum = s.table.reduce((acc, tc) => acc + cardVal(tc), 0) + cardVal(c);
      if (newTableSum < 15 && newTableSum >= 5) risk += 20;
      if (risk < lowestRisk) {
        lowestRisk = risk;
        dropIdx = i;
      }
    }
    executeMove(p, dropIdx, []);
  }

  /* ---- Human Interaction Handlers ---- */
  function selectHandCard(idx) {
    if (s.phase !== 'PLAY' || s.turnIndex !== 0) return;
    if (s.selectedHandIdx === idx) {
      s.selectedHandIdx = null;
      s.selectedTableIds.clear();
    } else {
      s.selectedHandIdx = idx;
      s.selectedTableIds.clear();
    }
    render();
  }

  function toggleTableCard(cardId) {
    if (s.phase !== 'PLAY' || s.turnIndex !== 0 || s.selectedHandIdx === null) return;
    if (s.selectedTableIds.has(cardId)) s.selectedTableIds.delete(cardId);
    else s.selectedTableIds.add(cardId);
    render();
  }

  function humanCaptureSelected() {
    if (s.selectedHandIdx === null) return;
    const chosenTable = s.table.filter(c => s.selectedTableIds.has(c.id));
    executeMove(0, s.selectedHandIdx, chosenTable);
  }

  function humanAutoCapture() {
    if (s.selectedHandIdx === null) return;
    const card = s.hands[0][s.selectedHandIdx];
    const subsets = findSubsetsSummingTo(s.table, 15 - cardVal(card));
    if (subsets.length === 0) return;
    subsets.sort((a, b) => scoreCaptureOption(card, b) - scoreCaptureOption(card, a));
    executeMove(0, s.selectedHandIdx, subsets[0]);
  }

  function humanDropSelected() {
    if (s.selectedHandIdx === null) return;
    executeMove(0, s.selectedHandIdx, []);
  }

  /* ---- Rendering ---- */
  function renderScoreboard() {
    RoU.setHeaderMeta({
      manoText: `Mano: ${pName(s.manoIndex)}`,
      roundText: `Ronda #${s.roundNumber}`
    });

    if (s.playerCount === 2) {
      RoU.renderScoreboard2P({
        p0Name: 'VOS',
        p0Score: s.scores[0],
        p0Target: `/${TARGET_SCORE}`,
        p0Sub: `${s.captured[0].length} cartas • ${s.escobas[0]} esc.`,
        p1Name: 'IA',
        p1Score: s.scores[1],
        p1Target: `/${TARGET_SCORE}`,
        p1Sub: `${s.captured[1].length} cartas • ${s.escobas[1]} esc.`,
        extra1: `Mazo: <strong>${s.deck.length}</strong>`,
        extra2: `Mesa: ${s.table.length} cartas`
      });
    } else {
      RoU.renderScoreboardMulti(
        Array.from({ length: 4 }, (_, i) => ({
          name: pName(i),
          score: s.scores[i],
          target: `/${TARGET_SCORE}`,
          active: s.turnIndex === i && s.phase === 'PLAY',
          sub: `${s.escobas[i]}🧹`
        }))
      );
    }
  }

  function renderAISeatHTML(idx, speechId, mini = false) {
    const isTurn = s.turnIndex === idx && s.phase === 'PLAY';
    const cardsHTML = s.hands[idx].map(c =>
      RoU.debugMode
        ? RoU.renderCardFaceHTML(c, { small: !mini, mini, debugBadge: `v${cardVal(c)}` })
        : RoU.renderCardBackHTML(!mini, mini)
    ).join('');

    return `
      <div class="flex flex-col items-center">
        <div class="flex items-center gap-1.5 mb-1">
          <span class="text-[10px] font-bold uppercase tracking-wider text-emerald-100 bg-black/40 px-2 py-0.5 rounded-full border ${isTurn ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10'}">
            ${pName(idx)} • ${s.captured[idx].length}c
          </span>
          <div id="${speechId}" class="hidden speech-bubble bg-yellow-200 text-stone-950 font-bold text-[10px] px-2 py-0.5 rounded-full shadow border border-yellow-400"></div>
        </div>
        <div class="flex items-center justify-center ${mini ? '-space-x-2' : 'gap-1.5'} min-h-[60px]">${cardsHTML}</div>
      </div>
    `;
  }

  function render() {
    if (!s.stageEl) return;
    renderScoreboard();

    const isMyTurn = s.phase === 'PLAY' && s.turnIndex === 0;
    const selCard = s.selectedHandIdx !== null ? s.hands[0][s.selectedHandIdx] : null;
    const selectedTableCards = s.table.filter(c => s.selectedTableIds.has(c.id));
    const currentSum = selCard
      ? cardVal(selCard) + selectedTableCards.reduce((acc, c) => acc + cardVal(c), 0)
      : 0;
    const validSubsetsForSel = selCard ? findSubsetsSummingTo(s.table, 15 - cardVal(selCard)) : [];

    // Status message
    let statusHTML = `Turno de <strong>${pName(s.turnIndex)}</strong>...`;
    if (s.phase === 'ROUND_OVER' || s.phase === 'MATCH_OVER') {
      statusHTML = `Ronda #${s.roundNumber} finalizada.`;
    } else if (isMyTurn) {
      if (!selCard) {
        statusHTML = 'Tu turno — elige una carta de tu mano para sumar <strong>15</strong> o dejar en mesa.';
      } else if (currentSum === 15 && selectedTableCards.length > 0) {
        const isEscoba = selectedTableCards.length === s.table.length;
        statusHTML = isEscoba
          ? '<span class="text-amber-300 font-bold">¡Suma 15 y ESCOBA! Pulsa Levantar.</span>'
          : '<span class="text-emerald-300 font-bold">¡Suma exacta 15! Pulsa Levantar.</span>';
      } else {
        statusHTML = `Carta elegida: <strong>${RoU.cardLabel(selCard)} (val. ${cardVal(selCard)})</strong> — Suma actual: <strong>${currentSum} / 15</strong>`;
      }
    }

    // Table cards HTML
    const tableHTML = s.table.length > 0
      ? s.table.map(c => {
          const isSel = s.selectedTableIds.has(c.id);
          return RoU.renderCardFaceHTML(c, {
            small: false,
            playable: isMyTurn && selCard !== null,
            extraClass: isSel ? 'table-selected' : '',
            debugBadge: `=${cardVal(c)}`,
            onClickAttr: (isMyTurn && selCard !== null) ? `onclick="window._escobaToggleTable(${c.id})"` : ''
          });
        }).join('')
      : `<div class="text-xs text-emerald-200/70 italic py-6">Mesa vacía</div>`;

    // Summary HTML on Round Over
    let summaryHTML = '';
    if ((s.phase === 'ROUND_OVER' || s.phase === 'MATCH_OVER') && s.lastSummary) {
      const cols = s.playerCount === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2';
      summaryHTML = `
        <div class="w-full max-w-2xl bg-stone-950/85 border border-amber-500/40 rounded-2xl p-2.5 text-xs text-stone-200 shadow-xl">
          <div class="font-bold text-amber-300 border-b border-stone-800 pb-1 mb-1.5">Resumen Ronda #${s.roundNumber}</div>
          <div class="grid ${cols} gap-1.5">
            ${s.lastSummary.map(st => `
              <div class="bg-stone-900/90 rounded-xl p-2 border border-stone-800">
                <div class="font-bold text-emerald-300">${pName(st.idx)}: +${st.roundPts} pt(s)</div>
                <div class="text-[10px] text-stone-400">${st.cards} cartas • ${st.oros} oros • ${st.sietes} sietes</div>
                <div class="text-[10px] text-amber-200 mt-0.5">${st.badges.length ? st.badges.join(' • ') : 'Sin puntos'}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    // Human Hand HTML
    const humanHandHTML = s.hands[0].map((c, idx) => {
      const isSel = s.selectedHandIdx === idx;
      const has15 = isMyTurn && findSubsetsSummingTo(s.table, 15 - cardVal(c)).length > 0;
      const badge = has15
        ? `<span class="absolute top-0.5 right-0.5 bg-emerald-400 text-stone-950 text-[7px] font-extrabold px-1 py-0.5 rounded leading-none">15!</span>`
        : '';
      return RoU.renderCardFaceHTML(c, {
        small: false,
        playable: isMyTurn,
        extraClass: isSel ? 'card-selected' : '',
        topBadge: badge,
        debugBadge: `=${cardVal(c)}`,
        onClickAttr: isMyTurn ? `onclick="window._escobaSelectHand(${idx})"` : ''
      });
    }).join('');

    // Action Bar
    const btns = [];
    const mkBtn = (label, onClick, cls, disabled = false) =>
      `<button onclick="${onClick}" ${disabled ? 'disabled' : ''} class="btn-game px-3.5 py-2 rounded-xl text-xs font-bold ${cls}">${label}</button>`;

    if (s.phase === 'PLAY' && isMyTurn) {
      const canCaptureSel = selCard !== null && selectedTableCards.length > 0 && currentSum === 15;
      const isEscobaSel = canCaptureSel && selectedTableCards.length === s.table.length;
      btns.push(mkBtn(
        isEscobaSel ? '🧹 ¡ESCOBA! (+1)' : '¡Levantar 15!',
        'window._escobaCapture()',
        'bg-emerald-400 hover:bg-emerald-300 text-stone-950',
        !canCaptureSel
      ));
      btns.push(mkBtn(
        'Auto-15',
        'window._escobaAutoCapture()',
        'bg-amber-400 hover:bg-amber-300 text-stone-950',
        validSubsetsForSel.length === 0
      ));
      btns.push(mkBtn(
        'Dejar en Mesa',
        'window._escobaDrop()',
        'bg-sky-500 hover:bg-sky-400 text-stone-950',
        selCard === null
      ));
    } else if (s.phase === 'ROUND_OVER') {
      btns.push(mkBtn('Siguiente Ronda →', 'window._escobaNextRound()', 'bg-amber-400 hover:bg-amber-300 text-stone-950'));
    } else {
      btns.push(`<span class="text-xs text-stone-300">Esperando turno...</span>`);
    }

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        <!-- TOP AI -->
        <div class="flex justify-center">
          ${renderAISeatHTML(s.playerCount === 4 ? 2 : 1, 'escoba-speech-top', false)}
        </div>

        <!-- MIDDLE: West AI (4P) + Table Cards + East AI (4P) -->
        <div class="flex flex-col md:flex-row items-center justify-between gap-2 w-full">
          ${s.playerCount === 4 ? `<div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeatHTML(1, 'escoba-speech-west', true)}</div>` : ''}

          <div class="flex-1 flex flex-col items-center gap-2 w-full">
            <div class="flex flex-wrap items-center justify-center gap-2">
              <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1 rounded-full text-center shadow">
                ${statusHTML}
              </div>
              <span class="text-[11px] font-bold bg-black/40 border border-white/15 text-amber-300 px-2.5 py-1 rounded-full">
                Mazo: ${s.deck.length}
              </span>
            </div>

            <div class="w-full max-w-2xl bg-black/20 border border-white/15 rounded-2xl p-3 flex flex-wrap items-center justify-center gap-2 min-h-[120px]">
              ${tableHTML}
            </div>
            ${summaryHTML}
          </div>

          ${s.playerCount === 4 ? `<div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeatHTML(3, 'escoba-speech-east', true)}</div>` : ''}
        </div>

        <!-- BOTTOM: Human Hand & Actions -->
        <div class="flex flex-col items-center">
          <div class="flex items-center justify-center gap-2 sm:gap-3 min-h-[108px] md:min-h-[126px] mb-2">
            ${humanHandHTML}
          </div>
          <div class="w-full max-w-2xl bg-black/40 border border-white/15 rounded-2xl p-2 flex flex-wrap items-center justify-center gap-2">
            ${btns.join('')}
          </div>
        </div>
      </div>
    `;
  }

  // Expose inline click handlers cleanly
  window._escobaSelectHand = selectHandCard;
  window._escobaToggleTable = toggleTableCard;
  window._escobaCapture = humanCaptureSelected;
  window._escobaAutoCapture = humanAutoCapture;
  window._escobaDrop = humanDropSelected;
  window._escobaNextRound = () => startNewRound(true);

  RoU.registerGame({
    id: 'escoba',
    name: 'Escoba de 15',
    playerModes: [2, 4],
    getPlayerCount: () => s.playerCount,
    setPlayerCount: (n) => {
      if (n !== 2 && n !== 4) return;
      s.playerCount = n;
      startNewMatch();
    },
    rulesHTML: `
      <div>
        <h3 class="text-amber-300 font-bold mb-1">1. Valor de las Cartas</h3>
        <p>Se juega con baraja española de 40 cartas. Del <strong>As al 7</strong> valen su número (1–7); <strong>Sota (10) = 8</strong>, <strong>Caballo (11) = 9</strong> y <strong>Rey (12) = 10</strong>.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. Desarrollo</h3>
        <p>Se reparten 3 cartas a cada jugador y 4 boca arriba en la mesa. En tu turno juegas 1 carta para levantar cartas de la mesa que sumen exactamente <strong>15</strong> junto con la tuya. Si no puedes sumar 15, dejas una carta en la mesa.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">3. Puntuación (a ${TARGET_SCORE} puntos)</h3>
        <p>• <strong>Escoba:</strong> Limpiar toda la mesa al sumar 15 = <strong>+1 punto</strong>.<br/>
        • Al terminar el mazo (el último en levantar se lleva las cartas sobrantes): <strong>+1</strong> por mayoría de cartas, <strong>+1</strong> por mayoría de Oros, <strong>+1</strong> por mayoría de Sietes, y <strong>+1</strong> por el <strong>7 de Oros (Velo)</strong>.</p>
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