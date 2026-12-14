/**
 * RoU-Cartas — Conga (js/conga.js)
 * 50-card Spanish deck (1..12 in 4 suits + 2 Comodines) | 2P or 4P
 * Features:
 *  - Exact bitmask meld solver (Tríos & Escaleras, max 1 Comodín per meld)
 *  - Cutting at <= 5 deadwood pts, -10 bonus for 0 pts, instant win for Conga Real
 *  - Automatic lay-offs (Acomodar) onto cutter's melds
 *  - Elimination over 100 points, Auto-Ligar / Value / Suit sorting, Debug Mode
 */
(function () {
  const CONGA_LIMIT = 100;
  const CONGA_CUT_MAX = 5;

  const s = {
    stageEl: null,
    playerCount: 4, // 2 or 4
    names: ['Vos', 'IA Oeste', 'IA Norte', 'IA Este'],
    scores: [0, 0, 0, 0],
    eliminated: [false, false, false, false],
    roundNumber: 0,
    manoIndex: 0,
    deck: [],
    pozo: [],
    hands: [[], [], [], []],
    turnIndex: 0,
    phase: 'DRAW', // 'DRAW' | 'DISCARD' | 'ROUND_OVER' | 'MATCH_OVER'
    selectedIndex: null,
    lastShowdown: null,
    aiBusy: false,
    aiTimer: null,
    speeches: {},
    speechTimers: {}
  };

  function pName(idx) {
    if (s.playerCount === 2) return idx === 0 ? 'Vos' : 'IA';
    return s.names[idx] || `IA ${idx}`;
  }

  function cardPoints(card) {
    return card.suit === 'comodin' ? 25 : card.value;
  }

  function getActivePlayers() {
    const active = [];
    for (let i = 0; i < s.playerCount; i++) {
      if (!s.eliminated[i]) active.push(i);
    }
    return active;
  }

  function getNextActivePlayer(fromIdx) {
    for (let step = 1; step <= s.playerCount; step++) {
      const idx = (fromIdx + step) % s.playerCount;
      if (!s.eliminated[idx]) return idx;
    }
    return fromIdx;
  }

  function clearTimers() {
    clearTimeout(s.aiTimer);
    s.aiBusy = false;
    Object.values(s.speechTimers).forEach(clearTimeout);
    s.speechTimers = {};
    s.speeches = {};
  }

  function showSpeech(playerIdx, text) {
    s.speeches[playerIdx] = text;
    clearTimeout(s.speechTimers[playerIdx]);
    s.speechTimers[playerIdx] = setTimeout(() => {
      delete s.speeches[playerIdx];
      const el = document.getElementById(`conga-speech-${playerIdx}`);
      if (el) el.classList.add('hidden');
    }, 2000);
  }

  /* ---- Meld Solver ---- */
  function orderMeldCards(meld) {
    const normals = meld.cards.filter(c => c.suit !== 'comodin').sort((a, b) => a.value - b.value);
    const comodines = meld.cards.filter(c => c.suit === 'comodin');
    if (meld.type !== 'escalera' || comodines.length === 0) {
      return [...normals, ...comodines];
    }
    const result = [];
    let placed = false;
    for (let i = 0; i < normals.length; i++) {
      if (i > 0 && !placed && normals[i].value - normals[i - 1].value === 2) {
        result.push(comodines[0]);
        placed = true;
      }
      result.push(normals[i]);
    }
    if (!placed) result.push(comodines[0]);
    return result;
  }

  function formatMeldLabel(meld) {
    const ordered = orderMeldCards(meld);
    const vals = ordered.map(c => (c.suit === 'comodin' ? '★' : c.value)).join('-');
    if (meld.type === 'escalera') {
      const normal = ordered.find(c => c.suit !== 'comodin');
      const suitName = normal ? RoU.SUIT_LABELS[normal.suit] : '';
      return `Escalera ${vals} ${suitName}`;
    }
    return `Trío ${vals}`;
  }

  function getMeldType(cards) {
    const n = cards.length;
    if (n < 3 || n > 7) return null;

    const comodines = cards.filter(c => c.suit === 'comodin');
    if (comodines.length > 1) return null;

    const normals = cards.filter(c => c.suit !== 'comodin');
    if (normals.length < 2) return null;

    // 1. Trío / Pierna (3 or 4 cards, same value, distinct suits)
    if (n <= 4) {
      const val = normals[0].value;
      const sameVal = normals.every(c => c.value === val);
      const suits = new Set(normals.map(c => c.suit));
      if (sameVal && suits.size === normals.length) return 'trio';
    }

    // 2. Escalera (3..7 cards, same suit, consecutive with at most 1 comodín gap)
    const suit = normals[0].suit;
    if (normals.every(c => c.suit === suit)) {
      const vals = normals.map(c => c.value).sort((a, b) => a - b);
      let distinct = true;
      for (let i = 1; i < vals.length; i++) {
        if (vals[i] === vals[i - 1]) { distinct = false; break; }
      }
      if (distinct) {
        const span = vals[vals.length - 1] - vals[0];
        if (comodines.length === 0 && span === n - 1) return 'escalera';
        if (comodines.length === 1 && span <= n - 1) return 'escalera';
      }
    }
    return null;
  }

  function solveHand(cards) {
    const n = cards.length;
    const validMelds = [];
    const totalMasks = 1 << n;

    for (let mask = 1; mask < totalMasks; mask++) {
      let count = 0;
      for (let b = 0; b < n; b++) if (mask & (1 << b)) count++;
      if (count < 3) continue;

      const subset = [];
      for (let b = 0; b < n; b++) if (mask & (1 << b)) subset.push(cards[b]);
      const type = getMeldType(subset);
      if (type) {
        const isCongaReal = (count === 7 && type === 'escalera' && subset.every(c => c.suit !== 'comodin'));
        validMelds.push({ mask, cards: subset, type, isCongaReal });
      }
    }

    let best = {
      melds: [],
      deadwood: [...cards],
      deadwoodPts: cards.reduce((sum, c) => sum + cardPoints(c), 0),
      isCongaReal: false
    };

    const evaluateChoice = (chosenMelds, combinedMask) => {
      const deadwood = [];
      let pts = 0;
      for (let b = 0; b < n; b++) {
        if (!(combinedMask & (1 << b))) {
          deadwood.push(cards[b]);
          pts += cardPoints(cards[b]);
        }
      }
      const isCongaReal = chosenMelds.length === 1 && chosenMelds[0].isCongaReal;
      if (
        (isCongaReal && !best.isCongaReal) ||
        (isCongaReal === best.isCongaReal && (
          pts < best.deadwoodPts ||
          (pts === best.deadwoodPts && deadwood.length < best.deadwood.length)
        ))
      ) {
        best = { melds: chosenMelds, deadwood, deadwoodPts: pts, isCongaReal };
      }
    };

    for (let i = 0; i < validMelds.length; i++) {
      evaluateChoice([validMelds[i]], validMelds[i].mask);
      for (let j = i + 1; j < validMelds.length; j++) {
        if ((validMelds[i].mask & validMelds[j].mask) === 0) {
          evaluateChoice([validMelds[i], validMelds[j]], validMelds[i].mask | validMelds[j].mask);
        }
      }
    }
    return best;
  }

  function evaluateBestDiscard(hand8) {
    let bestDiscardIdx = 0;
    let bestSol = null;
    for (let i = 0; i < hand8.length; i++) {
      const rem = hand8.filter((_, idx) => idx !== i);
      const sol = solveHand(rem);
      if (
        !bestSol ||
        (sol.isCongaReal && !bestSol.isCongaReal) ||
        (sol.isCongaReal === bestSol.isCongaReal && (
          sol.deadwoodPts < bestSol.deadwoodPts ||
          (sol.deadwoodPts === bestSol.deadwoodPts && cardPoints(hand8[i]) > cardPoints(hand8[bestDiscardIdx]))
        ))
      ) {
        bestSol = sol;
        bestDiscardIdx = i;
      }
    }
    return { discardIdx: bestDiscardIdx, sol: bestSol };
  }

  /* ---- Match & Round Lifecycle ---- */
  function startNewMatch() {
    clearTimers();
    s.names = s.playerCount === 2 ? ['Vos', 'IA'] : ['Vos', 'IA Oeste', 'IA Norte', 'IA Este'];
    s.scores = Array(s.playerCount).fill(0);
    s.eliminated = Array(s.playerCount).fill(false);
    s.hands = Array.from({ length: s.playerCount }, () => []);
    s.roundNumber = 0;
    s.manoIndex = 0;

    RoU.clearLog();
    RoU.hideMatchOver();
    RoU.addLog(`Nueva partida de <strong>Conga (${s.playerCount}P)</strong> — baraja de 50 cartas, límite ${CONGA_LIMIT} pts.`, 'system');
    dealRound(false);
  }

  function dealRound(rotateMano = true) {
    clearTimers();
    if (rotateMano) {
      s.manoIndex = getNextActivePlayer(s.manoIndex);
    } else if (s.eliminated[s.manoIndex]) {
      s.manoIndex = getNextActivePlayer(s.manoIndex);
    }
    s.roundNumber += 1;

    s.deck = RoU.createDeck50();
    s.hands = Array.from({ length: s.playerCount }, () => []);
    for (let c = 0; c < 7; c++) {
      for (let p = 0; p < s.playerCount; p++) {
        if (!s.eliminated[p]) s.hands[p].push(s.deck.pop());
      }
    }
    s.pozo = [s.deck.pop()];
    s.turnIndex = s.manoIndex;
    s.phase = 'DRAW';
    s.selectedIndex = null;
    s.lastShowdown = null;

    if (!s.eliminated[0]) sortHand(0, 'meld', false);

    RoU.addLog(`<strong>Ronda #${s.roundNumber}</strong> — Empieza <strong>${pName(s.manoIndex)}</strong>. Pozo inicial: <strong>${RoU.cardLabel(s.pozo[0])}</strong>.`, 'system');
    render();
    checkTurn();
  }

  function ensureDeck() {
    if (s.deck.length > 0 || s.pozo.length <= 1) return;
    const top = s.pozo.pop();
    s.deck = RoU.shuffle([...s.pozo]);
    s.pozo = [top];
    RoU.addLog('Se acabó el Mazo — se mezcló el Pozo nuevamente.', 'system');
  }

  function drawFromDeck(playerIdx) {
    if (s.phase !== 'DRAW' || s.turnIndex !== playerIdx) return;
    ensureDeck();
    const card = s.deck.pop();
    if (!card) return;
    s.hands[playerIdx].push(card);
    s.phase = 'DISCARD';
    s.selectedIndex = playerIdx === 0 ? s.hands[0].length - 1 : null;

    RoU.addLog(`${playerIdx === 0 ? 'Vos robaste' : `${pName(playerIdx)} robó`} una carta del Mazo.`, playerIdx === 0 ? 'info' : 'ai');
    if (playerIdx !== 0) showSpeech(playerIdx, 'Robo del Mazo');
    render();
    checkTurn();
  }

  function drawFromPozo(playerIdx) {
    if (s.phase !== 'DRAW' || s.turnIndex !== playerIdx || s.pozo.length === 0) return;
    const card = s.pozo.pop();
    s.hands[playerIdx].push(card);
    s.phase = 'DISCARD';
    s.selectedIndex = playerIdx === 0 ? s.hands[0].length - 1 : null;

    RoU.addLog(`${playerIdx === 0 ? 'Vos levantaste' : `${pName(playerIdx)} levantó`} <strong>${RoU.cardLabel(card)}</strong> del Pozo.`, playerIdx === 0 ? 'call' : 'ai');
    if (playerIdx !== 0) showSpeech(playerIdx, `Tomo ${RoU.cardLabel(card)}`);
    render();
    checkTurn();
  }

  function selectCard(idx) {
    if (s.turnIndex !== 0 || s.phase !== 'DISCARD') return;
    s.selectedIndex = (s.selectedIndex === idx) ? null : idx;
    render();
  }

  function discardCard(playerIdx, cardIdx) {
    if (s.phase !== 'DISCARD' || s.turnIndex !== playerIdx) return;
    if (cardIdx === null || cardIdx < 0 || cardIdx >= s.hands[playerIdx].length) return;

    const [card] = s.hands[playerIdx].splice(cardIdx, 1);
    s.pozo.push(card);
    s.selectedIndex = null;
    s.turnIndex = getNextActivePlayer(playerIdx);
    s.phase = 'DRAW';

    RoU.addLog(`${playerIdx === 0 ? 'Vos descartaste' : `${pName(playerIdx)} descartó`} <strong>${RoU.cardLabel(card)}</strong>.`, playerIdx === 0 ? 'info' : 'ai');
    render();
    checkTurn();
  }

  function cutHand(playerIdx, discardIdx) {
    if (s.phase !== 'DISCARD' || s.turnIndex !== playerIdx) return;
    if (discardIdx === null || discardIdx < 0 || discardIdx >= s.hands[playerIdx].length) return;

    const remaining = s.hands[playerIdx].filter((_, i) => i !== discardIdx);
    const cutterSol = solveHand(remaining);
    if (cutterSol.deadwoodPts > CONGA_CUT_MAX) return;

    const [cutCard] = s.hands[playerIdx].splice(discardIdx, 1);
    s.pozo.push(cutCard);
    s.selectedIndex = null;

    let cutterDelta = cutterSol.deadwoodPts;
    let cutLabel = `Cortó con ${cutterSol.deadwoodPts} pts`;
    if (cutterSol.isCongaReal) {
      cutLabel = '¡CONGA REAL! (Escalera de 7 pura)';
      cutterDelta = 0;
    } else if (cutterSol.deadwoodPts === 0) {
      cutLabel = '¡Cerró con -10!';
      cutterDelta = -10;
    }

    if (playerIdx !== 0) {
      showSpeech(playerIdx, cutterSol.isCongaReal ? '¡CONGA REAL!' : (cutterDelta === -10 ? '¡Corto con -10!' : `¡Corto con ${cutterDelta}!`));
    }

    s.scores[playerIdx] += cutterDelta;

    const cutterMeldsCopy = cutterSol.melds.map(m => ({ ...m, cards: [...m.cards] }));
    const results = [{
      idx: playerIdx,
      isCutter: true,
      delta: cutterDelta,
      meldsCount: cutterSol.melds.length,
      laidOffCount: 0,
      deadwoodCount: cutterSol.deadwood.length,
      newlyEliminated: false
    }];

    const activeOrder = [];
    let cur = getNextActivePlayer(playerIdx);
    while (cur !== playerIdx) {
      activeOrder.push(cur);
      cur = getNextActivePlayer(cur);
    }

    const logSummaries = [];
    for (const oppIdx of activeOrder) {
      const oppSol = solveHand(s.hands[oppIdx]);
      const laidOff = [];
      const oppRemaining = [...oppSol.deadwood];

      if (cutterSol.deadwoodPts > 0 && !cutterSol.isCongaReal) {
        let changed = true;
        while (changed) {
          changed = false;
          for (let i = 0; i < oppRemaining.length; i++) {
            const c = oppRemaining[i];
            let placed = false;
            for (const meld of cutterMeldsCopy) {
              if (getMeldType([...meld.cards, c])) {
                meld.cards.push(c);
                laidOff.push(c);
                oppRemaining.splice(i, 1);
                placed = true;
                changed = true;
                break;
              }
            }
            if (placed) break;
          }
        }
      }

      const oppPts = cutterSol.isCongaReal ? 0 : oppRemaining.reduce((sum, c) => sum + cardPoints(c), 0);
      if (!cutterSol.isCongaReal) s.scores[oppIdx] += oppPts;

      let newlyEliminated = false;
      if (!cutterSol.isCongaReal && s.scores[oppIdx] > CONGA_LIMIT) {
        s.eliminated[oppIdx] = true;
        newlyEliminated = true;
      }

      results.push({
        idx: oppIdx,
        isCutter: false,
        delta: oppPts,
        meldsCount: oppSol.melds.length,
        laidOffCount: laidOff.length,
        deadwoodCount: oppRemaining.length,
        newlyEliminated
      });

      logSummaries.push(
        `${pName(oppIdx)} <strong>+${oppPts}</strong>${laidOff.length ? ` (acom. ${laidOff.length})` : ''}${newlyEliminated ? ' [ELIM]' : ''}`
      );
    }

    if (!cutterSol.isCongaReal && s.scores[playerIdx] > CONGA_LIMIT) {
      s.eliminated[playerIdx] = true;
      results[0].newlyEliminated = true;
    }

    for (let i = 0; i < s.playerCount; i++) {
      if (s.hands[i] && s.hands[i].length > 0) sortHand(i, 'meld', false);
    }

    s.phase = 'ROUND_OVER';
    s.lastShowdown = {
      cutter: playerIdx,
      cutLabel,
      cutterMelds: cutterSol.melds,
      cutterDeadwood: [...cutterSol.deadwood].sort((a, b) => cardPoints(a) - cardPoints(b)),
      cutterDeadwoodPts: cutterSol.deadwoodPts,
      results
    };

    RoU.addLog(`<strong>${pName(playerIdx)} ${cutLabel}</strong> (${cutterDelta >= 0 ? '+' : ''}${cutterDelta} pts). ${logSummaries.join(' | ')}`, playerIdx === 0 ? 'win' : 'ai');

    if (cutterSol.isCongaReal) {
      s.phase = 'MATCH_OVER';
      RoU.showMatchOver({
        icon: playerIdx === 0 ? '🏆' : '🤖',
        title: playerIdx === 0 ? '¡Ganaste la Conga!' : `Ganó ${pName(playerIdx)}`,
        subtitle: '¡CONGA REAL! Escalera de 7 cartas sin comodín.'
      });
      render();
      return;
    }

    const activePlayers = getActivePlayers();
    if (activePlayers.length <= 1) {
      s.phase = 'MATCH_OVER';
      let winnerIdx = activePlayers.length === 1 ? activePlayers[0] : 0;
      if (activePlayers.length === 0) {
        let bestScore = Infinity;
        for (let i = 0; i < s.playerCount; i++) {
          if (s.scores[i] < bestScore) { bestScore = s.scores[i]; winnerIdx = i; }
        }
      }
      const summaryScores = Array.from({ length: s.playerCount }, (_, i) => `${pName(i)}: ${s.scores[i]}`).join(' • ');
      RoU.showMatchOver({
        icon: winnerIdx === 0 ? '🏆' : '🤖',
        title: winnerIdx === 0 ? '¡Ganaste la Conga!' : `Ganó ${pName(winnerIdx)}`,
        subtitle: `Puntaje final — ${summaryScores}`
      });
    }

    render();
  }

  function sortHand(playerIdx, mode = 'meld', shouldRender = true) {
    const hand = s.hands[playerIdx];
    if (!hand || hand.length === 0) return;

    const selectedId = (playerIdx === 0 && s.selectedIndex !== null && hand[s.selectedIndex])
      ? hand[s.selectedIndex].id
      : null;

    if (mode === 'meld') {
      const sol = solveHand(hand);
      const ordered = [];
      for (const m of sol.melds) ordered.push(...orderMeldCards(m));
      const loose = [...sol.deadwood].sort((a, b) => {
        const pa = cardPoints(a);
        const pb = cardPoints(b);
        if (pa !== pb) return pa - pb;
        return RoU.SUITS.indexOf(a.suit) - RoU.SUITS.indexOf(b.suit);
      });
      s.hands[playerIdx] = [...ordered, ...loose];
    } else if (mode === 'value') {
      hand.sort((a, b) => {
        if (a.suit === 'comodin' && b.suit !== 'comodin') return 1;
        if (b.suit === 'comodin' && a.suit !== 'comodin') return -1;
        if (a.value !== b.value) return a.value - b.value;
        return RoU.SUITS.indexOf(a.suit) - RoU.SUITS.indexOf(b.suit);
      });
    } else if (mode === 'suit') {
      hand.sort((a, b) => {
        if (a.suit === 'comodin' && b.suit !== 'comodin') return 1;
        if (b.suit === 'comodin' && a.suit !== 'comodin') return -1;
        const sa = RoU.SUITS.indexOf(a.suit);
        const sb = RoU.SUITS.indexOf(b.suit);
        if (sa !== sb) return sa - sb;
        return a.value - b.value;
      });
    }

    if (selectedId !== null) {
      const newIdx = s.hands[0].findIndex(c => c.id === selectedId);
      s.selectedIndex = newIdx >= 0 ? newIdx : null;
    }
    if (shouldRender) render();
  }

  /* ---- AI Engine ---- */
  function checkTurn() {
    if (s.phase === 'ROUND_OVER' || s.phase === 'MATCH_OVER') return;
    if (s.turnIndex !== 0 && !s.aiBusy) {
      s.aiBusy = true;
      s.aiTimer = setTimeout(() => {
        s.aiBusy = false;
        runAI();
      }, 650);
    }
  }

  function runAI() {
    if (s.phase === 'ROUND_OVER' || s.phase === 'MATCH_OVER') return;
    const p = s.turnIndex;
    if (p === 0 || s.eliminated[p]) return;

    if (s.phase === 'DRAW') {
      const hand = s.hands[p];
      const topPozo = s.pozo.length ? s.pozo[s.pozo.length - 1] : null;
      if (topPozo) {
        const curSol = solveHand(hand);
        const withPozo = evaluateBestDiscard([...hand, topPozo]);
        const improves = withPozo.sol.deadwoodPts <= curSol.deadwoodPts - 3;
        const canCutWithPozo = withPozo.sol.deadwoodPts <= CONGA_CUT_MAX || withPozo.sol.isCongaReal;
        if (topPozo.suit === 'comodin' || canCutWithPozo || improves) {
          drawFromPozo(p);
          return;
        }
      }
      drawFromDeck(p);
    } else if (s.phase === 'DISCARD') {
      const { discardIdx, sol } = evaluateBestDiscard(s.hands[p]);
      if (sol.isCongaReal || sol.deadwoodPts <= CONGA_CUT_MAX) {
        cutHand(p, discardIdx);
      } else {
        discardCard(p, discardIdx);
      }
    }
  }

  /* ---- Rendering ---- */
  function renderScoreboard() {
    RoU.setHeaderMeta({
      manoText: `Empieza: ${pName(s.manoIndex)}`,
      roundText: `Ronda #${s.roundNumber}`
    });

    if (s.playerCount === 2) {
      RoU.renderScoreboard2P({
        p0Name: 'VOS',
        p0Score: s.scores[0],
        p0Target: `/${CONGA_LIMIT}`,
        p0Sub: s.eliminated[0] ? 'Eliminado' : (s.turnIndex === 0 ? 'Tu turno' : 'Activo'),
        p1Name: 'IA',
        p1Score: s.scores[1],
        p1Target: `/${CONGA_LIMIT}`,
        p1Sub: s.eliminated[1] ? 'Eliminado' : (s.turnIndex === 1 ? 'Turno IA' : 'Activo'),
        extra1: `Límite: <strong>${CONGA_LIMIT} pts</strong>`,
        extra2: `Corte: ≤ ${CONGA_CUT_MAX} pts`
      });
    } else {
      RoU.renderScoreboardMulti(
        Array.from({ length: 4 }, (_, i) => ({
          name: pName(i),
          score: s.scores[i],
          target: `/${CONGA_LIMIT}`,
          active: s.turnIndex === i && s.phase !== 'ROUND_OVER' && s.phase !== 'MATCH_OVER',
          eliminated: s.eliminated[i]
        }))
      );
    }
  }

  function renderAISeatHTML(playerIdx, mini = false) {
    const isTurn = s.turnIndex === playerIdx && s.phase !== 'ROUND_OVER' && s.phase !== 'MATCH_OVER';
    const isElim = s.eliminated[playerIdx];
    const hand = s.hands[playerIdx] || [];
    const revealAI = RoU.debugMode || s.phase === 'ROUND_OVER' || s.phase === 'MATCH_OVER';
    const speech = s.speeches[playerIdx] || '';

    let cardsHTML = '';
    let debugText = '';
    if (isElim && hand.length === 0) {
      cardsHTML = `<span class="text-[10px] text-stone-400 italic">Eliminado</span>`;
    } else if (revealAI) {
      const sol = solveHand(hand);
      const meldMap = new Map();
      const orderedCards = [];
      sol.melds.forEach((m, mIdx) => {
        orderMeldCards(m).forEach(c => {
          meldMap.set(c.id, mIdx + 1);
          orderedCards.push(c);
        });
      });
      orderedCards.push(...[...sol.deadwood].sort((a, b) => cardPoints(a) - cardPoints(b)));

      let prevGroup = null;
      cardsHTML = orderedCards.map(card => {
        const mNum = meldMap.get(card.id) || 0;
        const gapClass = (prevGroup !== null && prevGroup !== mNum) ? (mini ? 'ml-1.5' : 'ml-3') : '';
        prevGroup = mNum;
        const dimClass = mNum === 0 ? 'opacity-80 ring-1 ring-rose-400/70' : '';
        const badge = mNum
          ? `<span class="absolute top-0.5 right-0.5 ${mNum === 1 ? 'bg-emerald-400' : 'bg-sky-400'} text-stone-950 text-[7px] font-extrabold px-1 py-0.5 rounded shadow leading-none">J${mNum}</span>`
          : '';
        return RoU.renderCardFaceHTML(card, {
          small: !mini,
          mini,
          extraClass: `${gapClass} ${dimClass}`.trim(),
          topBadge: badge
        });
      }).join('');
      if (RoU.debugMode) debugText = `Sueltas: ${sol.deadwoodPts} pts`;
    } else {
      cardsHTML = hand.map(() => RoU.renderCardBackHTML(!mini, mini)).join('');
    }

    return `
      <div class="flex flex-col items-center">
        <div class="flex items-center gap-1.5 mb-1 flex-wrap justify-center">
          <span class="text-[10px] font-bold uppercase tracking-wider text-emerald-100 bg-black/40 px-2 py-0.5 rounded-full border ${isTurn ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10'} ${isElim ? 'opacity-50' : ''}">
            ${isElim ? `${pName(playerIdx)} (Elim.)` : `${pName(playerIdx)} • ${s.scores[playerIdx]} pts`}
          </span>
          ${debugText ? `<span class="text-[10px] font-mono bg-amber-950/90 text-amber-300 border border-amber-500/50 px-1.5 py-0.5 rounded">${debugText}</span>` : ''}
          <div id="conga-speech-${playerIdx}" class="${speech ? '' : 'hidden'} speech-bubble bg-yellow-200 text-stone-950 font-bold text-[10px] px-2.5 py-0.5 rounded-full shadow border border-yellow-400">${speech}</div>
        </div>
        <div class="flex items-center justify-center ${mini && !revealAI ? '-space-x-3' : 'gap-1'} flex-wrap min-h-[58px]">${cardsHTML}</div>
      </div>
    `;
  }

  function render() {
    if (!s.stageEl) return;
    renderScoreboard();

    const canDraw = s.phase === 'DRAW' && s.turnIndex === 0 && !s.eliminated[0];
    const mazoHTML = RoU.renderCardBackHTML(false, false, canDraw ? 'playable ring-2 ring-emerald-400/80' : '', canDraw ? 'onclick="window._congaDrawDeck()"' : '');
    const pozoHTML = s.pozo.length > 0
      ? RoU.renderCardFaceHTML(s.pozo[s.pozo.length - 1], {
          small: false,
          playable: canDraw,
          extraClass: canDraw ? 'ring-2 ring-amber-400/80' : '',
          onClickAttr: canDraw ? 'onclick="window._congaDrawPozo()"' : ''
        })
      : `<div class="playing-card border-2 border-dashed border-white/25 bg-black/20 flex items-center justify-center text-[10px] text-stone-400">Vacío</div>`;

    const humanHand = s.hands[0] || [];
    let evalSol;
    if (s.phase === 'DISCARD' && s.turnIndex === 0 && humanHand.length === 8) {
      if (s.selectedIndex !== null && humanHand[s.selectedIndex]) {
        evalSol = solveHand(humanHand.filter((_, i) => i !== s.selectedIndex));
      } else {
        evalSol = evaluateBestDiscard(humanHand).sol;
      }
    } else {
      evalSol = solveHand(humanHand);
    }

    const humanMeldMap = new Map();
    evalSol.melds.forEach((m, idx) => m.cards.forEach(c => humanMeldMap.set(c.id, idx + 1)));

    const canSelect = s.phase === 'DISCARD' && s.turnIndex === 0 && !s.eliminated[0];
    const isRoundEnd = s.phase === 'ROUND_OVER' || s.phase === 'MATCH_OVER';
    let humanHandHTML = '';
    if (s.eliminated[0]) {
      humanHandHTML = `<div class="text-xs text-rose-200/90 bg-rose-950/60 border border-rose-500/40 px-4 py-2 rounded-xl">Quedaste eliminado (&gt;100 pts). Observando el resto de la partida...</div>`;
    } else {
      let prevGroup = null;
      humanHandHTML = humanHand.map((card, idx) => {
        const isSel = canSelect && s.selectedIndex === idx;
        const mNum = humanMeldMap.get(card.id) || 0;
        const gapClass = (isRoundEnd && prevGroup !== null && prevGroup !== mNum) ? 'ml-3' : '';
        prevGroup = mNum;
        const dimClass = (isRoundEnd && mNum === 0) ? 'opacity-75 ring-1 ring-rose-400/70' : '';
        const badge = mNum
          ? `<span class="absolute top-0.5 right-0.5 ${mNum === 1 ? 'bg-emerald-400' : 'bg-sky-400'} text-stone-950 text-[8px] font-extrabold px-1 py-0.5 rounded shadow leading-none">J${mNum}</span>`
          : '';
        return RoU.renderCardFaceHTML(card, {
          small: false,
          playable: canSelect,
          extraClass: `${isSel ? 'card-selected' : ''} ${gapClass} ${dimClass}`.trim(),
          topBadge: badge,
          onClickAttr: canSelect ? `onclick="window._congaSelect(${idx})"` : ''
        });
      }).join('');
    }

    // Status & Showdown
    let statusHTML = `Turno de <strong>${pName(s.turnIndex)}</strong>...`;
    let showdownHTML = '';
    if (isRoundEnd && s.lastShowdown) {
      const sd = s.lastShowdown;
      const cutterName = pName(sd.cutter);
      statusHTML = `<strong>${cutterName}</strong> ${sd.cutLabel}.`;
      const gridCols = sd.results.length > 2 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2';
      const winningGroups = [
        ...(sd.cutterMelds || []).map((m, idx) => {
          const ordered = orderMeldCards(m);
          const tone = idx === 0 ? 'bg-emerald-950/55 border-emerald-500/45 text-emerald-300' : 'bg-sky-950/55 border-sky-500/45 text-sky-300';
          const badgeBg = idx === 0 ? 'bg-emerald-400' : 'bg-sky-400';
          return `
            <div class="flex flex-col items-center gap-1 px-2 py-1.5 rounded-xl border ${tone}">
              <span class="text-[10px] font-bold tracking-wide">J${idx + 1}: ${formatMeldLabel(m)}</span>
              <div class="flex items-center gap-1">
                ${ordered.map(c => RoU.renderCardFaceHTML(c, {
                  small: true,
                  topBadge: `<span class="absolute top-0.5 right-0.5 ${badgeBg} text-stone-950 text-[7px] font-extrabold px-1 py-0.5 rounded leading-none">J${idx + 1}</span>`
                })).join('')}
              </div>
            </div>
          `;
        }),
        ...(sd.cutterDeadwood && sd.cutterDeadwood.length > 0 ? [`
          <div class="flex flex-col items-center gap-1 px-2 py-1.5 rounded-xl border bg-rose-950/40 border-rose-500/40 text-rose-300">
            <span class="text-[10px] font-bold tracking-wide">Suelta (${sd.cutterDeadwoodPts} pt${sd.cutterDeadwoodPts === 1 ? '' : 's'})</span>
            <div class="flex items-center gap-1">
              ${sd.cutterDeadwood.map(c => RoU.renderCardFaceHTML(c, { small: true, extraClass: 'opacity-85 ring-1 ring-rose-400/70' })).join('')}
            </div>
          </div>
        `] : [])
      ].join('');

      showdownHTML = `
        <div class="w-full max-w-2xl bg-stone-950/85 border border-amber-500/40 rounded-2xl p-2.5 text-xs text-stone-200 space-y-2 shadow-xl">
          <div class="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800 pb-1">
            <span class="font-bold text-amber-300">Mano Ganadora (${cutterName}) — Ronda #${s.roundNumber}</span>
            <span class="text-stone-400">${Array.from({ length: s.playerCount }, (_, i) => `${pName(i)}: ${s.scores[i]}`).join(' • ')}</span>
          </div>
          <div class="flex flex-wrap items-center justify-center gap-2 py-1">${winningGroups}</div>
          <div class="grid ${gridCols} gap-1.5">
            ${sd.results.map(r => `
              <div class="bg-stone-900/90 rounded-xl p-2 border ${r.isCutter ? 'border-emerald-500/40' : 'border-stone-800'}">
                <div class="font-bold ${r.isCutter ? 'text-emerald-300' : 'text-rose-300'}">
                  ${pName(r.idx)}: ${r.delta >= 0 ? '+' : ''}${r.delta}
                  ${r.newlyEliminated ? '<span class="text-[10px] text-rose-400 ml-1">(ELIM)</span>' : ''}
                </div>
                <div class="text-[10px] text-stone-400">${r.meldsCount} juego(s)${r.laidOffCount ? ` • acom. ${r.laidOffCount}` : ''} • ${r.deadwoodCount} suelta(s)</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    } else if (s.turnIndex === 0) {
      statusHTML = s.phase === 'DRAW'
        ? 'Tu turno — roba una carta del <strong>Mazo</strong> o del <strong>Pozo</strong>.'
        : 'Selecciona una carta para <strong>Descartar</strong> (o <strong>Cortar</strong> si tienes ≤ 5 pts).';
    }

    // Action Bar
    const btns = [];
    const mkBtn = (label, onClick, styleClass, disabled = false) =>
      `<button onclick="${onClick}" ${disabled ? 'disabled' : ''} class="btn-game px-3 py-1.5 rounded-xl text-xs font-bold ${styleClass}">${label}</button>`;

    if (!s.eliminated[0]) {
      btns.push(mkBtn('Auto-Ligar', `window._congaSort('meld')`, 'bg-stone-700 hover:bg-stone-600 text-stone-100'));
      btns.push(mkBtn('Por Valor', `window._congaSort('value')`, 'bg-stone-800 hover:bg-stone-700 text-stone-200 border border-stone-600'));
      btns.push(mkBtn('Por Palo', `window._congaSort('suit')`, 'bg-stone-800 hover:bg-stone-700 text-stone-200 border border-stone-600'));
    }

    if (s.phase === 'DISCARD' && s.turnIndex === 0 && !s.eliminated[0]) {
      const selIdx = s.selectedIndex;
      const canDiscard = selIdx !== null && selIdx >= 0 && selIdx < humanHand.length;
      btns.push(mkBtn('Descartar', `window._congaDiscard(${selIdx})`, 'bg-sky-500 hover:bg-sky-400 text-stone-950', !canDiscard));

      let cutIdx = selIdx;
      let cutSol = null;
      if (canDiscard) {
        cutSol = solveHand(humanHand.filter((_, i) => i !== selIdx));
      } else {
        const best = evaluateBestDiscard(humanHand);
        if (best.sol.deadwoodPts <= CONGA_CUT_MAX || best.sol.isCongaReal) {
          cutIdx = best.discardIdx;
          cutSol = best.sol;
        }
      }
      const canCut = cutSol && (cutSol.isCongaReal || cutSol.deadwoodPts <= CONGA_CUT_MAX);
      const cutLabel = cutSol?.isCongaReal
        ? '¡CONGA REAL!'
        : (cutSol && cutSol.deadwoodPts === 0 ? '¡Cerrar con -10!' : `¡Cortar! (${cutSol ? cutSol.deadwoodPts : '≤5'} pts)`);
      btns.push(mkBtn(cutLabel, `window._congaCut(${cutIdx})`, 'bg-amber-400 hover:bg-amber-300 text-stone-950', !canCut));
    }

    if (s.phase === 'ROUND_OVER') {
      btns.push(mkBtn('Siguiente Ronda →', 'window._congaNextRound()', 'bg-amber-400 hover:bg-amber-300 text-stone-950'));
    }

    const dwClass = evalSol.deadwoodPts <= CONGA_CUT_MAX
      ? 'text-[11px] font-bold bg-amber-400 text-stone-950 border border-amber-300 px-2.5 py-0.5 rounded-full shadow'
      : 'text-[11px] font-bold bg-emerald-950/90 text-emerald-200 border border-emerald-500/40 px-2.5 py-0.5 rounded-full';

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        <!-- TOP AI -->
        <div class="flex justify-center">
          ${renderAISeatHTML(s.playerCount === 4 ? 2 : 1, false)}
        </div>

        <!-- MIDDLE: West AI (4P) + Mazo/Pozo + East AI (4P) -->
        <div class="flex flex-col md:flex-row items-center justify-between gap-2.5 my-1 w-full">
          ${s.playerCount === 4 ? `<div class="bg-black/20 border border-white/10 rounded-2xl p-2 min-w-[140px] max-w-[205px]">${renderAISeatHTML(1, true)}</div>` : ''}

          <div class="flex-1 flex flex-col items-center justify-center gap-2 w-full">
            <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1 rounded-full text-center shadow">
              ${statusHTML}
            </div>

            <div class="flex items-center justify-center gap-6 sm:gap-10 bg-black/25 border border-white/15 rounded-2xl px-6 py-2.5">
              <div class="flex flex-col items-center gap-1">
                <span class="text-[10px] uppercase tracking-widest text-emerald-200/90 font-bold">Mazo (${s.deck.length})</span>
                ${mazoHTML}
              </div>
              <div class="flex flex-col items-center gap-1">
                <span class="text-[10px] uppercase tracking-widest text-amber-300 font-bold">Pozo (${s.pozo.length})</span>
                ${pozoHTML}
              </div>
            </div>

            ${showdownHTML}
          </div>

          ${s.playerCount === 4 ? `<div class="bg-black/20 border border-white/10 rounded-2xl p-2 min-w-[140px] max-w-[205px]">${renderAISeatHTML(3, true)}</div>` : ''}
        </div>

        <!-- BOTTOM: Human Hand & Actions -->
        <div class="flex flex-col items-center">
          <div class="flex flex-wrap items-center justify-center gap-2 mb-1.5">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-emerald-100/90 bg-black/35 px-2.5 py-0.5 rounded-full border border-white/10">Tu Mano</span>
            <span class="${dwClass}">${evalSol.isCongaReal ? '¡CONGA REAL! (0 pts)' : `Sueltas: ${evalSol.deadwoodPts} pts`}</span>
            ${RoU.debugMode ? `<button onclick="window._congaDebugDeal()" class="btn-game bg-amber-500 hover:bg-amber-400 text-stone-950 text-[11px] font-bold px-2.5 py-0.5 rounded-md">↻ Nueva Ronda</button>` : ''}
          </div>
          <div class="flex items-center justify-center gap-1 sm:gap-2 flex-wrap min-h-[108px] md:min-h-[126px] mb-2">${humanHandHTML}</div>
          <div class="w-full max-w-2xl bg-black/40 border border-white/15 rounded-2xl p-2 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            ${btns.join('')}
          </div>
        </div>
      </div>
    `;
  }

  /* ---- Window Bindings ---- */
  window._congaDrawDeck = () => drawFromDeck(0);
  window._congaDrawPozo = () => drawFromPozo(0);
  window._congaSelect = (idx) => selectCard(idx);
  window._congaDiscard = (idx) => discardCard(0, idx);
  window._congaCut = (idx) => cutHand(0, idx);
  window._congaSort = (mode) => sortHand(0, mode, true);
  window._congaNextRound = () => dealRound(true);
  window._congaDebugDeal = () => dealRound(false);

  RoU.registerGame({
    id: 'conga',
    name: 'Conga',
    playerModes: [2, 4],
    getPlayerCount: () => s.playerCount,
    setPlayerCount: (n) => {
      if (n !== 2 && n !== 4) return;
      s.playerCount = n;
      startNewMatch();
    },
    rulesHTML: `
      <div>
        <h3 class="text-amber-300 font-bold mb-1">1. Baraja y Objetivo (2P o 4P)</h3>
        <p>Se juega con la baraja española de <strong>50 cartas</strong> (1–12 en los 4 palos + <strong>2 Comodines</strong>). Cada jugador recibe 7 cartas. Quien supere los <strong>100 puntos</strong> queda eliminado; gana el último en pie.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. Combinaciones</h3>
        <p><strong>Trío / Pierna:</strong> 3 o 4 cartas del mismo número (palos distintos).<br/>
        <strong>Escalera:</strong> 3 o más cartas consecutivas del mismo palo.<br/>
        <strong>Comodín:</strong> Reemplaza cualquier carta (máx. 1 por juego). Sin ligar vale <strong>25 puntos</strong>.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">3. Cortar, -10 y Conga Real</h3>
        <p>Al descartar, puedes <strong>Cortar</strong> con <strong>5 puntos o menos</strong> sueltos. Cerrar con 0 puntos resta <strong>-10 puntos</strong> y bloquea acomodar. Una escalera de 7 cartas sin comodín (<strong>Conga Real</strong>) gana la partida al instante.</p>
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