/**
 * RoU-Cartas — Mus (js/mus.js)
 * 40-card Spanish deck (8 Reyes: 3 = Rey, 2 = As) | 4P Parejas (Vos+IA Norte vs IA Oeste+IA Este)
 * Match to 40 piedras.
 * Phases:
 *  1. MUS_VOTE & DISCARD (Mus / No hay Mus, discard 1..4 cards)
 *  2. LANCES: Grande -> Chica -> Pares -> Juego (o Punto)
 *     Supports Paso, Envido (2), Subir (+2), Órdago, Quiero, No Quiero
 *  3. SHOWDOWN: Resolves all accepted lances + Pares & Juego bonuses
 */
(function () {
  const TARGET_SCORE = 40;
  const NAMES = ['Vos', 'IA Oeste', 'IA Norte', 'IA Este'];
  const LANCE_NAMES = {
    grande: 'Grande',
    chica: 'Chica',
    pares: 'Pares',
    juego: 'Juego',
    punto: 'Punto'
  };

  const s = {
    stageEl: null,
    scores: [0, 0], // Team 0 (Vos+Norte) vs Team 1 (Oeste+Este)
    roundNumber: 0,
    manoIndex: 0,
    deck: [],
    discards: [],
    hands: [[], [], [], []],
    selectedDiscard: new Set(),
    phase: 'MUS_VOTE', // 'MUS_VOTE' | 'DISCARD' | 'LANCE_BET' | 'SHOWDOWN' | 'MATCH_OVER'
    turnIndex: 0,
    musVotes: 0,
    // Lances
    lanceOrder: ['grande', 'chica', 'pares', 'juego'],
    lanceIdx: 0,
    lanceResults: {}, // { grande: { status, stake, winnerTeam, isOrdago }, ... }
    bet: {
      active: false,
      stake: 0,
      prevStake: 1,
      callerTeam: null,
      responderIdx: null,
      isOrdago: false,
      passes: 0
    },
    speeches: {},
    speechTimers: {},
    aiBusy: false,
    aiTimer: null,
    lastShowdownRows: []
  };

  function teamOf(idx) {
    return idx % 2;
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
      const el = document.getElementById(`mus-speech-${playerIdx}`);
      if (el) el.classList.add('hidden');
    }, 2100);
  }

  /* ---- 8-Reyes Mus Card Evaluations ---- */
  // Effective rank for Grande/Chica/Pares: 3->12 (Rey), 2->1 (As)
  function musRank(card) {
    if (card.value === 3) return 12;
    if (card.value === 2) return 1;
    return card.value;
  }

  function musPointVal(card) {
    const r = musRank(card);
    if (r >= 10) return 10;
    return r;
  }

  function grandeVector(hand) {
    return hand.map(musRank).sort((a, b) => b - a);
  }

  function chicaVector(hand) {
    return hand.map(musRank).sort((a, b) => a - b);
  }

  function compareGrande(hA, hB) {
    const a = grandeVector(hA);
    const b = grandeVector(hB);
    for (let i = 0; i < 4; i++) {
      if (a[i] !== b[i]) return a[i] - b[i];
    }
    return 0;
  }

  function compareChica(hA, hB) {
    const a = chicaVector(hA);
    const b = chicaVector(hB);
    for (let i = 0; i < 4; i++) {
      if (a[i] !== b[i]) return b[i] - a[i]; // smaller is better
    }
    return 0;
  }

  function evalPares(hand) {
    const counts = new Map();
    hand.forEach(c => {
      const r = musRank(c);
      counts.set(r, (counts.get(r) || 0) + 1);
    });
    const entries = [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    if (entries[0][1] === 4) {
      return { type: 3, label: `Duples (${entries[0][0]})`, bonus: 3, key: [3, entries[0][0], entries[0][0]] };
    }
    if (entries[0][1] === 2 && entries.length === 2 && entries[1][1] === 2) {
      return { type: 3, label: `Duples (${entries[0][0]}/${entries[1][0]})`, bonus: 3, key: [3, entries[0][0], entries[1][0]] };
    }
    if (entries[0][1] === 3) {
      return { type: 2, label: `Medias (${entries[0][0]})`, bonus: 2, key: [2, entries[0][0], 0] };
    }
    if (entries[0][1] === 2) {
      return { type: 1, label: `Par (${entries[0][0]})`, bonus: 1, key: [1, entries[0][0], 0] };
    }
    return { type: 0, label: 'Sin Pares', bonus: 0, key: [0, 0, 0] };
  }

  function comparePares(hA, hB) {
    const pa = evalPares(hA).key;
    const pb = evalPares(hB).key;
    for (let i = 0; i < 3; i++) {
      if (pa[i] !== pb[i]) return pa[i] - pb[i];
    }
    return 0;
  }

  const JUEGO_ORDER = [31, 32, 40, 37, 36, 35, 34, 33];
  function evalJuego(hand) {
    const sum = hand.reduce((acc, c) => acc + musPointVal(c), 0);
    if (sum >= 31) {
      const rank = JUEGO_ORDER.length - JUEGO_ORDER.indexOf(sum);
      return { hasJuego: true, sum, rank, bonus: sum === 31 ? 3 : 2 };
    }
    return { hasJuego: false, sum, rank: 0, bonus: 1 };
  }

  function compareJuego(hA, hB, isPunto) {
    const ja = evalJuego(hA);
    const jb = evalJuego(hB);
    if (isPunto) return ja.sum - jb.sum;
    return ja.rank - jb.rank;
  }

  function manoDistance(idx) {
    return (idx - s.manoIndex + 4) % 4;
  }

  /**
   * Determine winning team for a lance (ties go to player closest to Mano).
   */
  function resolveLanceWinner(lance) {
    const order = [0, 1, 2, 3].sort((a, b) => manoDistance(a) - manoDistance(b));
    let bestP = order[0];
    for (let i = 1; i < order.length; i++) {
      const p = order[i];
      let cmp = 0;
      if (lance === 'grande') cmp = compareGrande(s.hands[p], s.hands[bestP]);
      else if (lance === 'chica') cmp = compareChica(s.hands[p], s.hands[bestP]);
      else if (lance === 'pares') cmp = comparePares(s.hands[p], s.hands[bestP]);
      else if (lance === 'juego') cmp = compareJuego(s.hands[p], s.hands[bestP], false);
      else if (lance === 'punto') cmp = compareJuego(s.hands[p], s.hands[bestP], true);
      if (cmp > 0) bestP = p;
    }
    return { winnerPlayer: bestP, winnerTeam: teamOf(bestP) };
  }

  function drawCard() {
    if (s.deck.length === 0 && s.discards.length > 0) {
      s.deck = RoU.shuffle([...s.discards]);
      s.discards = [];
      RoU.addLog('Se barajó el descarte para continuar el Mus.', 'system');
    }
    return s.deck.pop();
  }

  function awardPiedras(team, pts, reason) {
    s.scores[team] = Math.min(TARGET_SCORE, s.scores[team] + pts);
    const tName = team === 0 ? 'Nosotros' : 'Ellos';
    RoU.addLog(`<strong>+${pts} piedra${pts > 1 ? 's' : ''} para ${tName}</strong> (${reason}).`, team === 0 ? 'win' : 'ai');
    if (s.scores[team] >= TARGET_SCORE) {
      s.phase = 'MATCH_OVER';
      clearTimers();
      RoU.showMatchOver({
        icon: team === 0 ? '🏆' : '🤖',
        title: team === 0 ? '¡Ganamos el Mus!' : 'Ganaron Ellos',
        subtitle: `Marcador final: Nosotros ${s.scores[0]} — Ellos ${s.scores[1]}`
      });
      render();
      return true;
    }
    return false;
  }

  /* ---- Match & Round Lifecycle ---- */
  function startNewMatch() {
    clearTimers();
    s.scores = [0, 0];
    s.roundNumber = 0;
    s.manoIndex = 0;
    RoU.clearLog();
    RoU.hideMatchOver();
    RoU.addLog(`Nueva partida de <strong>Mus (4P Parejas)</strong> a ${TARGET_SCORE} piedras (8 Reyes).`, 'system');
    startNewRound(false);
  }

  function startNewRound(rotateMano = true) {
    clearTimers();
    if (rotateMano) s.manoIndex = (s.manoIndex + 1) % 4;
    s.roundNumber += 1;

    s.deck = RoU.createDeck40();
    s.discards = [];
    s.hands = [[], [], [], []];
    for (let c = 0; c < 4; c++) {
      for (let p = 0; p < 4; p++) s.hands[p].push(s.deck.pop());
    }
    s.selectedDiscard.clear();
    s.phase = 'MUS_VOTE';
    s.turnIndex = s.manoIndex;
    s.musVotes = 0;
    s.lanceResults = {};
    s.lastShowdownRows = [];

    RoU.addLog(`<strong>Mano #${s.roundNumber}</strong> — Mano: <strong>${NAMES[s.manoIndex]}</strong>. Habla de Mus.`, 'system');
    render();
    checkTurn();
  }

  /* ---- Phase 1: Mus Vote & Discard ---- */
  function voteMus(playerIdx, wantsMus) {
    if (s.phase !== 'MUS_VOTE' || s.turnIndex !== playerIdx) return;
    if (!wantsMus) {
      showSpeech(playerIdx, '¡No hay Mus!');
      RoU.addLog(`<strong>${NAMES[playerIdx]}</strong> corta el Mus (No hay Mus).`, 'call');
      startLancesPhase();
      return;
    }
    showSpeech(playerIdx, 'Mus');
    RoU.addLog(`${NAMES[playerIdx]} dice <strong>Mus</strong>.`, 'info');
    s.musVotes += 1;
    if (s.musVotes === 4) {
      s.phase = 'DISCARD';
      s.selectedDiscard.clear();
      // AI players discard immediately, human chooses cards
      for (let p = 1; p < 4; p++) aiDiscard(p);
      RoU.addLog('¡Hay Mus! Selecciona de 1 a 4 cartas para descartar.', 'system');
      render();
    } else {
      s.turnIndex = (playerIdx + 1) % 4;
      render();
      checkTurn();
    }
  }

  function aiDiscard(p) {
    const hand = s.hands[p];
    const pEval = evalPares(hand);
    const jEval = evalJuego(hand);
    const toDrop = [];
    if (jEval.hasJuego || pEval.type >= 2) {
      // Keep good cards, drop 1 weakest if forced
      let worstIdx = 0;
      hand.forEach((c, i) => {
        if (musRank(c) < musRank(hand[worstIdx])) worstIdx = i;
      });
      toDrop.push(worstIdx);
    } else {
      // Keep Kings(12/3) and Aces(1/2), discard mid cards
      hand.forEach((c, i) => {
        const r = musRank(c);
        if (r !== 12 && r !== 1) toDrop.push(i);
      });
      if (toDrop.length === 0) toDrop.push(0);
    }
    const dropSet = new Set(toDrop);
    const kept = [];
    hand.forEach((c, i) => {
      if (dropSet.has(i)) s.discards.push(c);
      else kept.push(c);
    });
    while (kept.length < 4) kept.push(drawCard());
    s.hands[p] = kept;
    showSpeech(p, `Descarto ${toDrop.length}`);
  }

  function toggleDiscardCard(idx) {
    if (s.phase !== 'DISCARD') return;
    if (s.selectedDiscard.has(idx)) s.selectedDiscard.delete(idx);
    else s.selectedDiscard.add(idx);
    render();
  }

  function confirmHumanDiscard() {
    if (s.phase !== 'DISCARD' || s.selectedDiscard.size === 0) return;
    const kept = [];
    s.hands[0].forEach((c, i) => {
      if (s.selectedDiscard.has(i)) s.discards.push(c);
      else kept.push(c);
    });
    const count = s.selectedDiscard.size;
    while (kept.length < 4) kept.push(drawCard());
    s.hands[0] = kept;
    s.selectedDiscard.clear();
    RoU.addLog(`Vos descartaste ${count} carta(s). Nueva ronda de Mus.`, 'info');

    s.phase = 'MUS_VOTE';
    s.musVotes = 0;
    s.turnIndex = s.manoIndex;
    render();
    checkTurn();
  }

  /* ---- Phase 2: Lances (Grande, Chica, Pares, Juego/Punto) ---- */
  function startLancesPhase() {
    const anyJuego = s.hands.some(h => evalJuego(h).hasJuego);
    s.lanceOrder = ['grande', 'chica', 'pares', anyJuego ? 'juego' : 'punto'];
    s.lanceIdx = 0;
    s.lanceResults = {};
    startCurrentLance();
  }

  function startCurrentLance() {
    if (s.lanceIdx >= s.lanceOrder.length) {
      runShowdown();
      return;
    }

    const lance = s.lanceOrder[s.lanceIdx];

    // Check Pares / Juego eligibility
    if (lance === 'pares') {
      const t0 = evalPares(s.hands[0]).type > 0 || evalPares(s.hands[2]).type > 0;
      const t1 = evalPares(s.hands[1]).type > 0 || evalPares(s.hands[3]).type > 0;
      if (!t0 && !t1) {
        RoU.addLog('<strong>Pares:</strong> Nadie tiene pares.', 'info');
        s.lanceResults.pares = { status: 'none' };
        s.lanceIdx += 1;
        return startCurrentLance();
      }
      if (t0 !== t1) {
        const w = t0 ? 0 : 1;
        RoU.addLog(`<strong>Pares:</strong> Solo ${w === 0 ? 'Nosotros' : 'Ellos'} tienen pares (se cobran al final).`, 'call');
        s.lanceResults.pares = { status: 'auto', winnerTeam: w, stake: 0 };
        s.lanceIdx += 1;
        return startCurrentLance();
      }
    }

    if (lance === 'juego') {
      const t0 = evalJuego(s.hands[0]).hasJuego || evalJuego(s.hands[2]).hasJuego;
      const t1 = evalJuego(s.hands[1]).hasJuego || evalJuego(s.hands[3]).hasJuego;
      if (t0 !== t1) {
        const w = t0 ? 0 : 1;
        RoU.addLog(`<strong>Juego:</strong> Solo ${w === 0 ? 'Nosotros' : 'Ellos'} tienen juego (se cobra al final).`, 'call');
        s.lanceResults.juego = { status: 'auto', winnerTeam: w, stake: 0 };
        s.lanceIdx += 1;
        return startCurrentLance();
      }
    }

    s.phase = 'LANCE_BET';
    s.turnIndex = s.manoIndex;
    s.bet = { active: false, stake: 0, prevStake: 1, callerTeam: null, responderIdx: null, isOrdago: false, passes: 0 };
    RoU.addLog(`--- Lance: <strong>${LANCE_NAMES[lance]}</strong> ---`, 'system');
    render();
    checkTurn();
  }

  function lanceAction(playerIdx, action) {
    if (s.phase !== 'LANCE_BET') return;
    const lance = s.lanceOrder[s.lanceIdx];
    const pTeam = teamOf(playerIdx);

    if (!s.bet.active) {
      if (s.turnIndex !== playerIdx) return;
      if (action === 'paso') {
        showSpeech(playerIdx, 'Paso');
        s.bet.passes += 1;
        if (s.bet.passes >= 4) {
          RoU.addLog(`${LANCE_NAMES[lance]}: Todos pasan (1 piedra en paso).`, 'info');
          s.lanceResults[lance] = { status: 'paso', stake: 1 };
          s.lanceIdx += 1;
          return startCurrentLance();
        }
        s.turnIndex = (playerIdx + 1) % 4;
        render();
        checkTurn();
      } else if (action === 'envido' || action === 'ordago') {
        const isOrd = action === 'ordago';
        s.bet.active = true;
        s.bet.prevStake = 1;
        s.bet.stake = isOrd ? TARGET_SCORE : 2;
        s.bet.callerTeam = pTeam;
        s.bet.isOrdago = isOrd;
        // Opponent team responds (prefer human if opponent team is Team 0)
        s.bet.responderIdx = pTeam === 1 ? 0 : 1;
        showSpeech(playerIdx, isOrd ? '¡ÓRDAGO!' : '¡Envido 2!');
        RoU.addLog(`<strong>${NAMES[playerIdx]}</strong> canta <strong>${isOrd ? '¡ÓRDAGO!' : 'Envido (2)'}</strong> en ${LANCE_NAMES[lance]}.`, 'call');
        render();
        checkTurn();
      }
    } else {
      if (s.bet.responderIdx !== playerIdx) return;
      if (action === 'quiero') {
        showSpeech(playerIdx, '¡Quiero!');
        RoU.addLog(`<strong>${NAMES[playerIdx]}</strong> acepta (${s.bet.isOrdago ? 'ÓRDAGO' : `${s.bet.stake} piedras`}).`, 'call');
        if (s.bet.isOrdago) {
          // Órdago resolves immediately!
          const { winnerPlayer, winnerTeam } = resolveLanceWinner(lance);
          RoU.addLog(`¡ÓRDAGO en ${LANCE_NAMES[lance]} ganado por <strong>${NAMES[winnerPlayer]}</strong>!`, winnerTeam === 0 ? 'win' : 'ai');
          awardPiedras(winnerTeam, TARGET_SCORE, `Órdago en ${LANCE_NAMES[lance]}`);
          return;
        }
        s.lanceResults[lance] = { status: 'accepted', stake: s.bet.stake };
        s.lanceIdx += 1;
        return startCurrentLance();
      } else if (action === 'no_quiero') {
        showSpeech(playerIdx, 'No quiero');
        RoU.addLog(`<strong>${NAMES[playerIdx]}</strong> dice No quiero.`, 'info');
        s.lanceResults[lance] = { status: 'declined', stake: s.bet.prevStake, winnerTeam: s.bet.callerTeam };
        const ended = awardPiedras(s.bet.callerTeam, s.bet.prevStake, `${LANCE_NAMES[lance]} no querido`);
        if (ended) return;
        s.lanceIdx += 1;
        return startCurrentLance();
      } else if (action === 'subir' || action === 'ordago') {
        const isOrd = action === 'ordago';
        s.bet.prevStake = s.bet.stake;
        s.bet.stake = isOrd ? TARGET_SCORE : s.bet.stake + 2;
        s.bet.isOrdago = isOrd;
        s.bet.callerTeam = pTeam;
        s.bet.responderIdx = pTeam === 1 ? 0 : 1;
        showSpeech(playerIdx, isOrd ? '¡ÓRDAGO!' : `¡Subo a ${s.bet.stake}!`);
        RoU.addLog(`<strong>${NAMES[playerIdx]}</strong> sube a <strong>${isOrd ? '¡ÓRDAGO!' : `${s.bet.stake} piedras`}</strong>.`, 'call');
        render();
        checkTurn();
      }
    }
  }

  /* ---- Phase 3: Showdown ---- */
  function runShowdown() {
    s.phase = 'SHOWDOWN';
    s.lastShowdownRows = [];

    for (const lance of s.lanceOrder) {
      const res = s.lanceResults[lance];
      if (!res || res.status === 'none' || res.status === 'declined') continue;

      const { winnerPlayer, winnerTeam } = resolveLanceWinner(lance);
      let pts = res.stake || 0;

      // Add Pares / Juego / Punto bonuses
      if (lance === 'pares') {
        const b1 = evalPares(s.hands[winnerTeam]).bonus;
        const b2 = evalPares(s.hands[winnerTeam + 2]).bonus;
        pts += b1 + b2;
      } else if (lance === 'juego') {
        const j1 = evalJuego(s.hands[winnerTeam]);
        const j2 = evalJuego(s.hands[winnerTeam + 2]);
        pts += (j1.hasJuego ? j1.bonus : 0) + (j2.hasJuego ? j2.bonus : 0);
      } else if (lance === 'punto' && res.status === 'paso') {
        pts = 1;
      }

      s.lastShowdownRows.push({
        lance: LANCE_NAMES[lance],
        winnerName: NAMES[winnerPlayer],
        winnerTeam,
        pts
      });

      if (pts > 0) {
        const ended = awardPiedras(winnerTeam, pts, `${LANCE_NAMES[lance]} (${NAMES[winnerPlayer]})`);
        if (ended) return;
      }
    }
    render();
  }

  /* ---- AI Decision Engine ---- */
  function checkTurn() {
    if (s.phase === 'DISCARD' || s.phase === 'SHOWDOWN' || s.phase === 'MATCH_OVER') return;
    let aiIdx = null;
    if (s.phase === 'MUS_VOTE' && s.turnIndex !== 0) aiIdx = s.turnIndex;
    if (s.phase === 'LANCE_BET') {
      if (!s.bet.active && s.turnIndex !== 0) aiIdx = s.turnIndex;
      if (s.bet.active && s.bet.responderIdx !== 0) aiIdx = s.bet.responderIdx;
    }
    if (aiIdx !== null && !s.aiBusy) {
      s.aiBusy = true;
      s.aiTimer = setTimeout(() => {
        s.aiBusy = false;
        runAI(aiIdx);
      }, 650);
    }
  }

  function aiLanceStrength(p, lance) {
    const h = s.hands[p];
    if (lance === 'grande') {
      const v = grandeVector(h);
      return (v[0] === 12 ? 4 : 0) + (v[1] === 12 ? 3 : 0) + (v[0] >= 11 ? 2 : 0);
    }
    if (lance === 'chica') {
      const v = chicaVector(h);
      return (v[0] === 1 ? 4 : 0) + (v[1] === 1 ? 3 : 0) + (v[0] <= 4 ? 2 : 0);
    }
    if (lance === 'pares') {
      return evalPares(h).type * 3;
    }
    const j = evalJuego(h);
    if (lance === 'juego') return j.hasJuego ? (j.sum === 31 ? 9 : 6) : 0;
    return j.sum >= 28 ? 7 : (j.sum >= 25 ? 4 : 1);
  }

  function runAI(p) {
    if (s.phase === 'MUS_VOTE') {
      const j = evalJuego(s.hands[p]);
      const pa = evalPares(s.hands[p]);
      const cutMus = j.sum === 31 || (j.hasJuego && pa.type >= 2);
      voteMus(p, !cutMus);
      return;
    }

    if (s.phase === 'LANCE_BET') {
      const lance = s.lanceOrder[s.lanceIdx];
      const str = aiLanceStrength(p, lance);
      if (!s.bet.active) {
        if (str >= 7 && Math.random() < 0.75) return lanceAction(p, 'envido');
        return lanceAction(p, 'paso');
      } else {
        // Responding to bet: evaluate stronger hand of the responding team
        const mate = (p + 2) % 4;
        const teamStr = Math.max(str, aiLanceStrength(mate, lance));
        if (s.bet.isOrdago) {
          return lanceAction(p, teamStr >= 8 ? 'quiero' : 'no_quiero');
        }
        if (teamStr >= 8 && s.bet.stake <= 4 && Math.random() < 0.45) return lanceAction(p, 'subir');
        if (teamStr >= 5) return lanceAction(p, 'quiero');
        return lanceAction(p, 'no_quiero');
      }
    }
  }

  /* ---- Rendering ---- */
  function renderScoreboard() {
    const lanceLabel = s.phase === 'LANCE_BET' ? LANCE_NAMES[s.lanceOrder[s.lanceIdx]] : (s.phase === 'MUS_VOTE' ? 'Mus' : (s.phase === 'DISCARD' ? 'Descarte' : 'Recuento'));
    RoU.setHeaderMeta({
      manoText: `Mano: ${NAMES[s.manoIndex]}`,
      roundText: `Mano #${s.roundNumber} • ${lanceLabel}`
    });

    RoU.renderScoreboard2P({
      p0Name: 'NOSOTROS (Vos+N)',
      p0Score: s.scores[0],
      p0Target: `/${TARGET_SCORE}`,
      p0Sub: `${Math.floor(s.scores[0] / 5)} amarracos`,
      p1Name: 'ELLOS (O+E)',
      p1Score: s.scores[1],
      p1Target: `/${TARGET_SCORE}`,
      p1Sub: `${Math.floor(s.scores[1] / 5)} amarracos`,
      extra1: `Fase: <strong>${lanceLabel}</strong>`,
      extra2: 'Regla: 8 Reyes (3=Rey, 2=As)'
    });
  }

  function renderAISeat(idx, mini = false) {
    const reveal = RoU.debugMode || s.phase === 'SHOWDOWN' || s.phase === 'MATCH_OVER';
    const isPartner = idx === 2;
    const isTurn = (s.phase === 'MUS_VOTE' && s.turnIndex === idx) ||
      (s.phase === 'LANCE_BET' && ((!s.bet.active && s.turnIndex === idx) || (s.bet.active && s.bet.responderIdx === idx)));
    const speech = s.speeches[idx] || '';

    const cardsHTML = s.hands[idx].map(c =>
      reveal
        ? RoU.renderCardFaceHTML(c, { small: !mini, mini })
        : RoU.renderCardBackHTML(!mini, mini)
    ).join('');

    return `
      <div class="flex flex-col items-center">
        <div class="flex items-center gap-1.5 mb-1">
          <span class="text-[10px] font-bold uppercase tracking-wider ${isPartner ? 'text-emerald-300' : 'text-rose-200'} bg-black/40 px-2 py-0.5 rounded-full border ${isTurn ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10'}">
            ${NAMES[idx]}${isPartner ? ' (Comp.)' : ''}
          </span>
          <div id="mus-speech-${idx}" class="${speech ? '' : 'hidden'} speech-bubble bg-yellow-200 text-stone-950 font-bold text-[10px] px-2 py-0.5 rounded-full shadow border border-yellow-400">${speech}</div>
        </div>
        <div class="flex items-center justify-center ${mini ? '-space-x-2' : 'gap-1'} min-h-[56px]">${cardsHTML}</div>
      </div>
    `;
  }

  function render() {
    if (!s.stageEl) return;
    renderScoreboard();

    const lance = s.lanceOrder[s.lanceIdx];
    const p0Pares = evalPares(s.hands[0]);
    const p0Juego = evalJuego(s.hands[0]);

    let statusHTML = 'Esperando jugada...';
    const btns = [];
    const mkBtn = (label, onClick, cls, disabled = false) =>
      `<button onclick="${onClick}" ${disabled ? 'disabled' : ''} class="btn-game px-3.5 py-1.5 rounded-xl text-xs font-bold ${cls}">${label}</button>`;

    if (s.phase === 'MUS_VOTE') {
      if (s.turnIndex === 0) {
        statusHTML = '¿Quieres <strong>Mus</strong> (descartar) o cortar (<strong>No hay Mus</strong>)?';
        btns.push(mkBtn('Mus (Descartar)', 'window._musVote(true)', 'bg-emerald-500 hover:bg-emerald-400 text-stone-950'));
        btns.push(mkBtn('No hay Mus', 'window._musVote(false)', 'bg-amber-400 hover:bg-amber-300 text-stone-950'));
      } else {
        statusHTML = `Habla de Mus: <strong>${NAMES[s.turnIndex]}</strong>...`;
      }
    } else if (s.phase === 'DISCARD') {
      statusHTML = `¡Hay Mus! Haz clic en 1 a 4 cartas para descartar (${s.selectedDiscard.size} elegidas).`;
      btns.push(mkBtn(`Descartar (${s.selectedDiscard.size})`, 'window._musDiscard()', 'bg-amber-400 hover:bg-amber-300 text-stone-950', s.selectedDiscard.size === 0));
    } else if (s.phase === 'LANCE_BET') {
      if (!s.bet.active && s.turnIndex === 0) {
        statusHTML = `Lance <strong>${LANCE_NAMES[lance]}</strong> — Tu turno:`;
        btns.push(mkBtn('Paso', `window._musLance('paso')`, 'bg-stone-600 hover:bg-stone-500 text-white'));
        btns.push(mkBtn('Envido (2)', `window._musLance('envido')`, 'bg-sky-500 hover:bg-sky-400 text-stone-950'));
        btns.push(mkBtn('¡Órdago!', `window._musLance('ordago')`, 'bg-rose-600 hover:bg-rose-500 text-white'));
      } else if (s.bet.active && s.bet.responderIdx === 0) {
        statusHTML = `Ellos apuestan <strong>${s.bet.isOrdago ? '¡ÓRDAGO!' : `${s.bet.stake} piedras`}</strong> en <strong>${LANCE_NAMES[lance]}</strong>. ¿Respondes?`;
        btns.push(mkBtn('¡Quiero!', `window._musLance('quiero')`, 'bg-emerald-500 hover:bg-emerald-400 text-stone-950'));
        btns.push(mkBtn('No Quiero', `window._musLance('no_quiero')`, 'bg-stone-600 hover:bg-stone-500 text-white'));
        if (!s.bet.isOrdago) {
          btns.push(mkBtn(`Subir (+2 -> ${s.bet.stake + 2})`, `window._musLance('subir')`, 'bg-amber-400 hover:bg-amber-300 text-stone-950'));
          btns.push(mkBtn('¡Órdago!', `window._musLance('ordago')`, 'bg-rose-600 hover:bg-rose-500 text-white'));
        }
      } else {
        const actor = s.bet.active ? s.bet.responderIdx : s.turnIndex;
        statusHTML = `Lance <strong>${LANCE_NAMES[lance]}</strong> — Turno de <strong>${NAMES[actor]}</strong>...`;
      }
    } else if (s.phase === 'SHOWDOWN') {
      statusHTML = `Recuento de Mano #${s.roundNumber} completado.`;
      btns.push(mkBtn('Siguiente Mano →', 'window._musNextRound()', 'bg-amber-400 hover:bg-amber-300 text-stone-950'));
    }

    const showdownHTML = (s.phase === 'SHOWDOWN' || s.phase === 'MATCH_OVER') && s.lastShowdownRows.length > 0
      ? `
        <div class="w-full max-w-lg bg-stone-950/85 border border-amber-500/40 rounded-2xl p-2.5 text-xs text-stone-200 shadow-xl space-y-1">
          <div class="font-bold text-amber-300 border-b border-stone-800 pb-1">Recuento de Lances</div>
          ${s.lastShowdownRows.map(r => `
            <div class="flex items-center justify-between">
              <span class="font-semibold">${r.lance}</span>
              <span class="${r.winnerTeam === 0 ? 'text-emerald-300' : 'text-rose-300'} font-bold">${r.winnerName} (+${r.pts} piedra${r.pts > 1 ? 's' : ''})</span>
            </div>
          `).join('')}
        </div>
      `
      : '';

    const canDiscardClick = s.phase === 'DISCARD';
    const humanHandHTML = s.hands[0].map((c, idx) =>
      RoU.renderCardFaceHTML(c, {
        small: false,
        playable: canDiscardClick,
        extraClass: s.selectedDiscard.has(idx) ? 'card-selected' : '',
        onClickAttr: canDiscardClick ? `onclick="window._musToggleDiscard(${idx})"` : ''
      })
    ).join('');

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        <div class="flex justify-center">${renderAISeat(2, false)}</div>

        <div class="flex flex-col md:flex-row items-center justify-between gap-2 w-full">
          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(1, true)}</div>

          <div class="flex-1 flex flex-col items-center justify-center gap-2.5 w-full">
            <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1.5 rounded-full text-center shadow">
              ${statusHTML}
            </div>
            <div class="flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
              ${s.lanceOrder.map((l, i) => `
                <span class="px-2.5 py-0.5 rounded-full border font-bold ${s.phase === 'LANCE_BET' && i === s.lanceIdx ? 'bg-amber-400 text-stone-950 border-amber-300' : 'bg-black/35 text-stone-300 border-white/15'}">
                  ${LANCE_NAMES[l]}
                </span>
              `).join('')}
            </div>
            ${showdownHTML}
          </div>

          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(3, true)}</div>
        </div>

        <div class="flex flex-col items-center">
          <div class="flex flex-wrap items-center justify-center gap-2 mb-1.5">
            <span class="text-[11px] font-semibold bg-black/35 text-emerald-100 px-2.5 py-0.5 rounded-full border border-white/10">Tu Mano</span>
            <span class="text-[11px] font-bold bg-emerald-950/90 text-emerald-200 border border-emerald-500/40 px-2.5 py-0.5 rounded-full">
              ${p0Pares.label} • ${p0Juego.hasJuego ? `Juego (${p0Juego.sum})` : `Punto (${p0Juego.sum})`}
            </span>
          </div>
          <div class="flex items-center justify-center gap-2 sm:gap-3 min-h-[108px] md:min-h-[126px] mb-2">${humanHandHTML}</div>
          <div class="w-full max-w-2xl bg-black/40 border border-white/15 rounded-2xl p-2 flex flex-wrap items-center justify-center gap-2">
            ${btns.length ? btns.join('') : '<span class="text-xs text-stone-300">Esperando acción...</span>'}
          </div>
        </div>
      </div>
    `;
  }

  window._musVote = (wants) => voteMus(0, wants);
  window._musToggleDiscard = (idx) => toggleDiscardCard(idx);
  window._musDiscard = () => confirmHumanDiscard();
  window._musLance = (act) => lanceAction(0, act);
  window._musNextRound = () => startNewRound(true);

  RoU.registerGame({
    id: 'mus',
    name: 'Mus',
    playerModes: [4],
    getPlayerCount: () => 4,
    setPlayerCount: () => {},
    rulesHTML: `
      <div>
        <h3 class="text-amber-300 font-bold mb-1">1. Parejas y 8 Reyes (40 piedras)</h3>
        <p>Se juega en parejas: <strong>Nosotros (Vos + IA Norte)</strong> vs <strong>Ellos (IA Oeste + IA Este)</strong> con baraja de 40 cartas (<strong>3 vale Rey</strong>, <strong>2 vale As</strong>). Cada jugador recibe 4 cartas.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. Mus y Descarte</h3>
        <p>Si los 4 dicen <strong>Mus</strong>, pueden descartar entre 1 y 4 cartas. En cuanto alguien dice <strong>No hay Mus</strong>, comienzan los 4 lances.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">3. Los 4 Lances</h3>
        <p>• <strong>Grande:</strong> Cartas más altas.<br/>
        • <strong>Chica:</strong> Cartas más bajas.<br/>
        • <strong>Pares:</strong> Par (1), Medias (2) o Duples (3).<br/>
        • <strong>Juego (31+):</strong> 31 (3 pts) &gt; 32 &gt; 40 &gt; 37..33 (2 pts). Si nadie tiene 31+, se juega al <strong>Punto</strong> (más cerca de 30). El <strong>Órdago</strong> apuesta la partida entera en ese lance.</p>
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