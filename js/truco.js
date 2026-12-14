/**
 * RoU-Cartas — Truco Uruguayo (js/truco.js)
 * 40-card Spanish deck | 2P (Vos vs IA) to 30 points (15 Malas + 15 Buenas)
 * Features:
 *  - Official Muestra & Piezas (2, 4, 5, 11, 10) with Rey (12) replacement
 *  - Flor (3 pts, Con Flor Envido 6 pts, Con Flor la Falta, Me achico)
 *  - Envido, Envido-Envido, Real Envido, Falta Envido & "Envido está primero"
 *  - Truco, Retruco, Vale 4, Pardas, Irse al Mazo, and Debug Mode
 */
(function () {
  const TARGET_SCORE = 30;
  const TRUCO_NAMES = ['', 'Truco', 'Retruco', 'Vale 4'];

  // Base Piezas hierarchy (when none of them is the Muestra)
  const BASE_PIEZAS = [
    { value: 2,  trucoRank: 1, envidoVal: 30, florVal: 10 },
    { value: 4,  trucoRank: 2, envidoVal: 29, florVal: 9 },
    { value: 5,  trucoRank: 3, envidoVal: 28, florVal: 8 },
    { value: 11, trucoRank: 4, envidoVal: 27, florVal: 7 },
    { value: 10, trucoRank: 5, envidoVal: 27, florVal: 7 }
  ];

  const s = {
    stageEl: null,
    players: [
      { id: 0, name: 'Vos', isAI: false, hand: [], initialHand: [], playedCards: [] },
      { id: 1, name: 'IA',  isAI: true,  hand: [], initialHand: [], playedCards: [] }
    ],
    scores: [0, 0],
    manoIndex: 0,
    handNumber: 0,
    muestra: null,
    piezasMap: new Map(),
    reyReplacedValue: null,
    tricks: [
      { cards: [null, null], winner: null },
      { cards: [null, null], winner: null },
      { cards: [null, null], winner: null }
    ],
    currentTrick: 0,
    turnIndex: 0,
    phase: 'PLAY', // 'PLAY' | 'ENVIDO_RESPONSE' | 'FLOR_RESPONSE' | 'TRUCO_RESPONSE' | 'HAND_OVER' | 'MATCH_OVER'
    flor: {
      resolved: false,
      active: false,
      caller: null,
      responder: null,
      stake: 3,
      prevStake: 3,
      isFalta: false,
      level: 0
    },
    envido: {
      resolved: false,
      active: false,
      caller: null,
      responder: null,
      stake: 0,
      prevStake: 1,
      level: 0,
      pendingTrucoCaller: null
    },
    truco: {
      level: 0,
      stake: 1,
      prevStake: 1,
      holderOfQuiero: null,
      caller: null,
      responder: null,
      pending: false
    },
    statusHTML: 'Tu turno — juega una carta o canta.',
    aiSpeech: '',
    speechTimer: null,
    aiBusy: false,
    aiTimer: null
  };

  /* ---- Rules Helpers ---- */
  function buildPiezasMap(muestra) {
    const map = new Map();
    let reyReplacedValue = null;
    for (const p of BASE_PIEZAS) {
      if (muestra.value === p.value) {
        reyReplacedValue = p.value;
        map.set(12, { trucoRank: p.trucoRank, envidoVal: p.envidoVal, florVal: p.florVal });
      } else {
        map.set(p.value, { trucoRank: p.trucoRank, envidoVal: p.envidoVal, florVal: p.florVal });
      }
    }
    return { map, reyReplacedValue };
  }

  function getPiezaInfo(card) {
    if (!card || !s.muestra || !s.piezasMap) return null;
    if (card.suit === s.muestra.suit && s.piezasMap.has(card.value)) {
      return s.piezasMap.get(card.value);
    }
    return null;
  }

  function getTrucoRank(card) {
    const pieza = getPiezaInfo(card);
    if (pieza) return pieza.trucoRank; // 1..5
    const { suit, value } = card;
    if (value === 1 && suit === 'espadas') return 6;
    if (value === 1 && suit === 'bastos')  return 7;
    if (value === 7 && suit === 'espadas') return 8;
    if (value === 7 && suit === 'oros')    return 9;
    if (value === 3)  return 10;
    if (value === 2)  return 11;
    if (value === 1)  return 12;
    if (value === 12) return 13;
    if (value === 11) return 14;
    if (value === 10) return 15;
    if (value === 7)  return 16;
    if (value === 6)  return 17;
    if (value === 5)  return 18;
    return 19;
  }

  function getEnvidoFaceValue(card) {
    return card.value >= 10 ? 0 : card.value;
  }

  function evaluateFlor(cards) {
    if (!cards || cards.length !== 3) return { hasFlor: false, points: 0 };
    const piezas = [];
    const nonPiezas = [];
    for (const c of cards) {
      const pInfo = getPiezaInfo(c);
      if (pInfo) piezas.push({ card: c, info: pInfo });
      else nonPiezas.push(c);
    }
    const hasFlor =
      piezas.length >= 2 ||
      (piezas.length === 1 && nonPiezas[0].suit === nonPiezas[1].suit) ||
      (piezas.length === 0 && cards[0].suit === cards[1].suit && cards[1].suit === cards[2].suit);

    if (!hasFlor) return { hasFlor: false, points: 0 };
    let points = 20;
    for (const p of piezas) points += p.info.florVal;
    for (const c of nonPiezas) points += getEnvidoFaceValue(c);
    return { hasFlor: true, points };
  }

  function evaluateEnvido(cards) {
    if (!cards || cards.length !== 3) return 0;
    const piezas = [];
    const nonPiezas = [];
    for (const c of cards) {
      const pInfo = getPiezaInfo(c);
      if (pInfo) piezas.push({ card: c, info: pInfo });
      else nonPiezas.push(c);
    }
    if (piezas.length >= 1) {
      piezas.sort((a, b) => b.info.envidoVal - a.info.envidoVal);
      const topPieza = piezas[0];
      const others = [
        ...piezas.slice(1).map(p => getEnvidoFaceValue(p.card)),
        ...nonPiezas.map(c => getEnvidoFaceValue(c))
      ];
      return topPieza.info.envidoVal + (others.length ? Math.max(...others) : 0);
    }
    let best = Math.max(...cards.map(getEnvidoFaceValue));
    for (let i = 0; i < 3; i++) {
      for (let j = i + 1; j < 3; j++) {
        if (cards[i].suit === cards[j].suit) {
          const pairScore = 20 + getEnvidoFaceValue(cards[i]) + getEnvidoFaceValue(cards[j]);
          if (pairScore > best) best = pairScore;
        }
      }
    }
    return best;
  }

  function clearTimers() {
    clearTimeout(s.aiTimer);
    clearTimeout(s.speechTimer);
    s.aiBusy = false;
  }

  function showAISpeech(text) {
    s.aiSpeech = text;
    const el = document.getElementById('truco-ai-speech');
    if (el) {
      el.textContent = text;
      el.classList.remove('hidden');
    }
    clearTimeout(s.speechTimer);
    s.speechTimer = setTimeout(() => {
      s.aiSpeech = '';
      const bubble = document.getElementById('truco-ai-speech');
      if (bubble) bubble.classList.add('hidden');
    }, 2400);
  }

  /* ---- Match & Hand Lifecycle ---- */
  function startNewMatch() {
    clearTimers();
    s.scores = [0, 0];
    s.manoIndex = 0;
    s.handNumber = 0;
    s.aiSpeech = '';
    RoU.clearLog();
    RoU.hideMatchOver();
    RoU.addLog('Nueva partida de <strong>Truco Uruguayo</strong> a 30 puntos.', 'system');
    dealNewHand(false);
  }

  function dealNewHand(alternateMano = true) {
    clearTimers();
    if (alternateMano) s.manoIndex = (s.manoIndex + 1) % 2;
    s.handNumber += 1;
    s.aiSpeech = '';

    const deck = RoU.createDeck40();
    for (const p of s.players) {
      p.hand = [deck.pop(), deck.pop(), deck.pop()];
      p.initialHand = [...p.hand];
      p.playedCards = [];
    }

    s.muestra = deck.pop();
    const { map, reyReplacedValue } = buildPiezasMap(s.muestra);
    s.piezasMap = map;
    s.reyReplacedValue = reyReplacedValue;

    s.tricks = [
      { cards: [null, null], winner: null },
      { cards: [null, null], winner: null },
      { cards: [null, null], winner: null }
    ];
    s.currentTrick = 0;
    s.turnIndex = s.manoIndex;
    s.phase = 'PLAY';

    s.flor = { resolved: false, active: false, caller: null, responder: null, stake: 3, prevStake: 3, isFalta: false, level: 0 };
    s.envido = { resolved: false, active: false, caller: null, responder: null, stake: 0, prevStake: 1, level: 0, pendingTrucoCaller: null };
    s.truco = { level: 0, stake: 1, prevStake: 1, holderOfQuiero: null, caller: null, responder: null, pending: false };

    RoU.addLog(`<strong>Mano #${s.handNumber}</strong> — Mano: ${s.players[s.manoIndex].name}. Muestra: <strong>${RoU.cardLabel(s.muestra)}</strong>.`, 'system');
    if (reyReplacedValue !== null) {
      RoU.addLog(`Regla del Rey: El <strong>12 de ${RoU.SUIT_LABELS[s.muestra.suit]}</strong> reemplaza al ${reyReplacedValue} como Pieza.`, 'call');
    }

    render();
    checkTurn();
  }

  function awardPoints(teamIndex, pts, reason) {
    s.scores[teamIndex] = Math.min(TARGET_SCORE, s.scores[teamIndex] + pts);
    const winnerName = teamIndex === 0 ? 'Tú' : 'IA';
    RoU.addLog(`<strong>+${pts} pt${pts > 1 ? 's' : ''} para ${winnerName}</strong> (${reason}). Marcador: ${s.scores[0]} - ${s.scores[1]}.`, teamIndex === 0 ? 'win' : 'ai');
    renderScoreboard();

    if (s.scores[teamIndex] >= TARGET_SCORE) {
      s.phase = 'MATCH_OVER';
      clearTimers();
      RoU.showMatchOver({
        icon: teamIndex === 0 ? '🏆' : '🤖',
        title: teamIndex === 0 ? '¡Ganaste la Partida!' : 'Ganó la IA',
        subtitle: `Marcador final: Tú ${s.scores[0]} — IA ${s.scores[1]}`
      });
      render();
      return true;
    }
    return false;
  }

  function endHand(winnerIndex, pts, reason) {
    if (s.phase === 'MATCH_OVER') return;
    s.phase = 'HAND_OVER';
    const matchEnded = awardPoints(winnerIndex, pts, reason);
    if (!matchEnded) {
      s.statusHTML = `Mano terminada: <strong>${s.players[winnerIndex].name}</strong> gana ${pts} pt${pts > 1 ? 's' : ''} (${reason}).`;
    }
    render();
  }

  /* ---- Legal Calls ---- */
  function isFirstTurnOfPlayer(playerIdx) {
    return s.currentTrick === 0 && s.players[playerIdx].playedCards.length === 0;
  }

  function playerHasFlor(playerIdx) {
    return evaluateFlor(s.players[playerIdx].initialHand).hasFlor;
  }

  function canCallFlor(playerIdx) {
    if (s.flor.resolved || s.flor.active) return false;
    if (!playerHasFlor(playerIdx)) return false;
    if (s.phase === 'PLAY' && s.turnIndex === playerIdx && isFirstTurnOfPlayer(playerIdx)) return true;
    if (s.phase === 'ENVIDO_RESPONSE' && s.envido.responder === playerIdx && isFirstTurnOfPlayer(playerIdx)) return true;
    if (s.phase === 'TRUCO_RESPONSE' && s.truco.responder === playerIdx && isFirstTurnOfPlayer(playerIdx)) return true;
    return false;
  }

  function canCallEnvido(playerIdx) {
    if (s.flor.resolved || s.flor.active) return false;
    if (s.envido.resolved || s.envido.active) return false;
    if (!isFirstTurnOfPlayer(playerIdx)) return false;
    if (s.phase === 'PLAY' && s.turnIndex === playerIdx) return true;
    if (s.phase === 'TRUCO_RESPONSE' && s.truco.responder === playerIdx && s.truco.level === 1) return true;
    return false;
  }

  function canCallTrucoRaise(playerIdx) {
    if (s.truco.level >= 3) return false;
    if (s.phase === 'PLAY' && s.turnIndex === playerIdx) {
      return s.truco.holderOfQuiero === null || s.truco.holderOfQuiero === playerIdx;
    }
    if (s.phase === 'TRUCO_RESPONSE' && s.truco.responder === playerIdx) return true;
    return false;
  }

  function getFaltaPoints() {
    const leaderScore = Math.max(s.scores[0], s.scores[1]);
    return Math.max(1, TARGET_SCORE - leaderScore);
  }

  /* ---- Gameplay Actions ---- */
  function playCard(playerIdx, cardIdx) {
    if (s.phase !== 'PLAY' || s.turnIndex !== playerIdx) return;
    const player = s.players[playerIdx];
    if (cardIdx < 0 || cardIdx >= player.hand.length) return;

    const [card] = player.hand.splice(cardIdx, 1);
    player.playedCards.push(card);
    const trick = s.tricks[s.currentTrick];
    trick.cards[playerIdx] = card;

    RoU.addLog(`${player.name} jugó <strong>${RoU.cardLabel(card)}</strong>.`, playerIdx === 0 ? 'info' : 'ai');

    if (s.currentTrick === 0 && trick.cards[0] && trick.cards[1]) {
      s.envido.resolved = true;
      s.flor.resolved = true;
    }

    if (trick.cards[0] && trick.cards[1]) {
      resolveTrick();
    } else {
      s.turnIndex = 1 - playerIdx;
      render();
      checkTurn();
    }
  }

  function resolveTrick() {
    const tIdx = s.currentTrick;
    const trick = s.tricks[tIdx];
    const r0 = getTrucoRank(trick.cards[0]);
    const r1 = getTrucoRank(trick.cards[1]);
    const ordinal = ['1ª', '2ª', '3ª'][tIdx];

    if (r0 < r1) {
      trick.winner = 0;
      RoU.addLog(`${ordinal} Baza: gana <strong>Vos</strong>.`, 'win');
    } else if (r1 < r0) {
      trick.winner = 1;
      RoU.addLog(`${ordinal} Baza: gana <strong>IA</strong>.`, 'ai');
    } else {
      trick.winner = 'parda';
      RoU.addLog(`${ordinal} Baza: <strong>Parda</strong> (empate).`, 'call');
    }

    const w0 = s.tricks[0].winner;
    const w1 = s.tricks[1].winner;
    const w2 = s.tricks[2].winner;
    let handWinner = null;

    if (tIdx === 1) {
      if (w0 === 0 && w1 === 0) handWinner = 0;
      else if (w0 === 1 && w1 === 1) handWinner = 1;
      else if (w0 === 'parda' && (w1 === 0 || w1 === 1)) handWinner = w1;
      else if ((w0 === 0 || w0 === 1) && w1 === 'parda') handWinner = w0;
    } else if (tIdx === 2) {
      if (w2 === 0 || w2 === 1) handWinner = w2;
      else if (w0 === 0 || w0 === 1) handWinner = w0;
      else handWinner = s.manoIndex;
    }

    if (handWinner !== null) {
      const label = s.truco.level > 0 ? TRUCO_NAMES[s.truco.level] : 'Truco';
      endHand(handWinner, s.truco.stake, label);
      return;
    }

    s.currentTrick += 1;
    s.turnIndex = trick.winner === 'parda' ? s.manoIndex : trick.winner;
    render();
    checkTurn();
  }

  function callFlor(playerIdx) {
    if (!canCallFlor(playerIdx)) return;
    const oppIdx = 1 - playerIdx;

    if (s.envido.active) {
      RoU.addLog('¡La Flor anula el Envido!', 'call');
      s.envido.active = false;
    }
    s.envido.resolved = true;

    if (s.phase === 'TRUCO_RESPONSE') {
      s.envido.pendingTrucoCaller = s.truco.caller;
    }

    if (playerIdx === 1) showAISpeech('¡FLOR!');
    RoU.addLog(`${s.players[playerIdx].name} canta <strong>¡FLOR!</strong>`, 'call');

    if (playerHasFlor(oppIdx)) {
      s.flor = {
        resolved: false,
        active: true,
        caller: playerIdx,
        responder: oppIdx,
        stake: 3,
        prevStake: 3,
        isFalta: false,
        level: 1
      };
      s.phase = 'FLOR_RESPONSE';
      render();
      checkTurn();
    } else {
      s.flor.resolved = true;
      s.flor.active = false;
      const ended = awardPoints(playerIdx, 3, 'Flor');
      if (!ended) resumeAfterEnvidoOrFlor();
    }
  }

  function respondFlor(playerIdx, action) {
    if (s.phase !== 'FLOR_RESPONSE' || s.flor.responder !== playerIdx) return;
    const oppIdx = 1 - playerIdx;

    if (action === 'flor_compare') {
      if (playerIdx === 1) showAISpeech('¡Flor!');
      RoU.addLog(`${s.players[playerIdx].name} responde <strong>¡Flor!</strong> (por 3 pts).`, 'call');
      resolveFlorShowdown(3);
    } else if (action === 'con_flor_envido') {
      if (playerIdx === 1) showAISpeech('¡Con Flor Envido!');
      RoU.addLog(`${s.players[playerIdx].name} sube a <strong>Con Flor Envido</strong> (6 pts).`, 'call');
      s.flor.prevStake = 4;
      s.flor.stake = 6;
      s.flor.level = 2;
      s.flor.caller = playerIdx;
      s.flor.responder = oppIdx;
      render();
      checkTurn();
    } else if (action === 'con_flor_falta') {
      const falta = getFaltaPoints();
      if (playerIdx === 1) showAISpeech('¡Con Flor la Falta!');
      RoU.addLog(`${s.players[playerIdx].name} sube a <strong>Con Flor la Falta</strong> (${falta} pts).`, 'call');
      s.flor.prevStake = s.flor.level === 2 ? 6 : 4;
      s.flor.stake = falta;
      s.flor.isFalta = true;
      s.flor.level = 3;
      s.flor.caller = playerIdx;
      s.flor.responder = oppIdx;
      render();
      checkTurn();
    } else if (action === 'con_flor_me_achico') {
      if (playerIdx === 1) showAISpeech('Con Flor me achico');
      RoU.addLog(`${s.players[playerIdx].name} dice <strong>Con Flor me achico</strong>.`, 'call');
      s.flor.active = false;
      s.flor.resolved = true;
      const ended = awardPoints(oppIdx, 3, 'Flor (rival se achicó)');
      if (!ended) resumeAfterEnvidoOrFlor();
    } else if (action === 'quiero') {
      if (playerIdx === 1) showAISpeech('¡Quiero!');
      RoU.addLog(`${s.players[playerIdx].name} dice <strong>¡Quiero!</strong>`, 'call');
      resolveFlorShowdown(s.flor.stake);
    } else if (action === 'no_quiero') {
      if (playerIdx === 1) showAISpeech('No quiero');
      RoU.addLog(`${s.players[playerIdx].name} dice <strong>No quiero</strong>.`, 'call');
      s.flor.active = false;
      s.flor.resolved = true;
      const ended = awardPoints(oppIdx, s.flor.prevStake, 'Flor no querida');
      if (!ended) resumeAfterEnvidoOrFlor();
    }
  }

  function resolveFlorShowdown(pts) {
    const f0 = evaluateFlor(s.players[0].initialHand).points;
    const f1 = evaluateFlor(s.players[1].initialHand).points;
    let winner = 0;
    if (f0 > f1) winner = 0;
    else if (f1 > f0) winner = 1;
    else winner = s.manoIndex;

    s.flor.active = false;
    s.flor.resolved = true;
    RoU.addLog(`Desempate de Flor: Vos <strong>${f0}</strong> vs IA <strong>${f1}</strong>.`, 'system');
    const ended = awardPoints(winner, pts, `Flor (${winner === 0 ? f0 : f1} pts)`);
    if (!ended) resumeAfterEnvidoOrFlor();
  }

  function callEnvido(playerIdx, mode = 'envido') {
    if (!canCallEnvido(playerIdx)) return;
    const oppIdx = 1 - playerIdx;
    const pendingTrucoCaller = s.phase === 'TRUCO_RESPONSE' ? s.truco.caller : null;
    if (pendingTrucoCaller !== null) {
      RoU.addLog(`${s.players[playerIdx].name}: <strong>¡El Envido está primero!</strong>`, 'call');
    }

    let stake = 2;
    let level = 1;
    let label = 'Envido';
    if (mode === 'real') {
      stake = 3;
      level = 3;
      label = 'Real Envido';
    } else if (mode === 'falta') {
      stake = getFaltaPoints();
      level = 4;
      label = 'Falta Envido';
    }

    if (playerIdx === 1) showAISpeech(`¡${label}!`);
    RoU.addLog(`${s.players[playerIdx].name} canta <strong>${label}</strong> (${stake} pts).`, 'call');

    s.envido = {
      resolved: false,
      active: true,
      caller: playerIdx,
      responder: oppIdx,
      stake,
      prevStake: 1,
      level,
      pendingTrucoCaller
    };
    s.phase = 'ENVIDO_RESPONSE';
    render();
    checkTurn();
  }

  function respondEnvido(playerIdx, action) {
    if (s.phase !== 'ENVIDO_RESPONSE' || s.envido.responder !== playerIdx) return;
    const oppIdx = 1 - playerIdx;

    if (action === 'quiero') {
      if (playerIdx === 1) showAISpeech('¡Quiero!');
      RoU.addLog(`${s.players[playerIdx].name} dice <strong>¡Quiero!</strong>`, 'call');
      resolveEnvidoShowdown();
    } else if (action === 'no_quiero') {
      if (playerIdx === 1) showAISpeech('No quiero');
      RoU.addLog(`${s.players[playerIdx].name} dice <strong>No quiero</strong>.`, 'call');
      s.envido.active = false;
      s.envido.resolved = true;
      const ended = awardPoints(oppIdx, s.envido.prevStake, 'Envido no querido');
      if (!ended) resumeAfterEnvidoOrFlor();
    } else if (action === 'envido_raise') {
      if (playerIdx === 1) showAISpeech('¡Envido!');
      s.envido.prevStake = s.envido.stake;
      s.envido.stake += 2;
      s.envido.level = 2;
      s.envido.caller = playerIdx;
      s.envido.responder = oppIdx;
      RoU.addLog(`${s.players[playerIdx].name} sube a <strong>Envido-Envido</strong> (${s.envido.stake} pts).`, 'call');
      render();
      checkTurn();
    } else if (action === 'real_envido') {
      if (playerIdx === 1) showAISpeech('¡Real Envido!');
      s.envido.prevStake = s.envido.stake;
      s.envido.stake += 3;
      s.envido.level = 3;
      s.envido.caller = playerIdx;
      s.envido.responder = oppIdx;
      RoU.addLog(`${s.players[playerIdx].name} sube a <strong>Real Envido</strong> (${s.envido.stake} pts).`, 'call');
      render();
      checkTurn();
    } else if (action === 'falta_envido') {
      const falta = getFaltaPoints();
      if (playerIdx === 1) showAISpeech('¡Falta Envido!');
      s.envido.prevStake = s.envido.stake;
      s.envido.stake = falta;
      s.envido.level = 4;
      s.envido.caller = playerIdx;
      s.envido.responder = oppIdx;
      RoU.addLog(`${s.players[playerIdx].name} sube a <strong>Falta Envido</strong> (${falta} pts).`, 'call');
      render();
      checkTurn();
    }
  }

  function resolveEnvidoShowdown() {
    const e0 = evaluateEnvido(s.players[0].initialHand);
    const e1 = evaluateEnvido(s.players[1].initialHand);
    let winner = 0;
    if (e0 > e1) winner = 0;
    else if (e1 > e0) winner = 1;
    else winner = s.manoIndex;

    const pts = s.envido.stake;
    s.envido.active = false;
    s.envido.resolved = true;
    RoU.addLog(`Envido: Vos <strong>${e0}</strong> vs IA <strong>${e1}</strong>.`, 'system');
    const ended = awardPoints(winner, pts, `Envido (${winner === 0 ? e0 : e1} pts)`);
    if (!ended) resumeAfterEnvidoOrFlor();
  }

  function resumeAfterEnvidoOrFlor() {
    if (s.phase === 'MATCH_OVER' || s.phase === 'HAND_OVER') return;
    if (s.envido.pendingTrucoCaller !== null) {
      s.envido.pendingTrucoCaller = null;
      s.phase = 'TRUCO_RESPONSE';
    } else {
      s.phase = 'PLAY';
    }
    render();
    checkTurn();
  }

  function callTrucoRaise(playerIdx) {
    if (!canCallTrucoRaise(playerIdx)) return;
    const oppIdx = 1 - playerIdx;
    const nextLevel = s.truco.level + 1;
    const callName = TRUCO_NAMES[nextLevel];

    if (playerIdx === 1) showAISpeech(`¡${callName}!`);
    RoU.addLog(`${s.players[playerIdx].name} canta <strong>¡${callName}!</strong> (${nextLevel + 1} pts).`, 'call');

    s.truco.prevStake = s.truco.stake;
    s.truco.level = nextLevel;
    s.truco.caller = playerIdx;
    s.truco.responder = oppIdx;
    s.truco.pending = true;
    s.phase = 'TRUCO_RESPONSE';
    render();
    checkTurn();
  }

  function respondTruco(playerIdx, action) {
    if (s.phase !== 'TRUCO_RESPONSE' || s.truco.responder !== playerIdx) return;
    const oppIdx = 1 - playerIdx;

    if (action === 'quiero') {
      if (playerIdx === 1) showAISpeech('¡Quiero!');
      RoU.addLog(`${s.players[playerIdx].name} acepta: <strong>¡Quiero!</strong>`, 'call');
      s.truco.stake = s.truco.level + 1;
      s.truco.holderOfQuiero = playerIdx;
      s.truco.pending = false;
      s.phase = 'PLAY';
      render();
      checkTurn();
    } else if (action === 'no_quiero') {
      if (playerIdx === 1) showAISpeech('No quiero');
      RoU.addLog(`${s.players[playerIdx].name} rechaza: <strong>No quiero</strong>.`, 'call');
      s.truco.pending = false;
      endHand(oppIdx, s.truco.prevStake, `${TRUCO_NAMES[s.truco.level]} no querido`);
    } else if (action === 'raise' && s.truco.level < 3) {
      s.truco.stake = s.truco.level + 1;
      s.truco.prevStake = s.truco.stake;
      s.truco.level += 1;
      const nextName = TRUCO_NAMES[s.truco.level];
      if (playerIdx === 1) showAISpeech(`¡Quiero ${nextName}!`);
      RoU.addLog(`${s.players[playerIdx].name} sube a <strong>¡${nextName}!</strong> (${s.truco.level + 1} pts).`, 'call');
      s.truco.caller = playerIdx;
      s.truco.responder = oppIdx;
      render();
      checkTurn();
    }
  }

  function foldHand(playerIdx) {
    if (s.phase === 'HAND_OVER' || s.phase === 'MATCH_OVER') return;
    const oppIdx = 1 - playerIdx;
    if (playerIdx === 1) showAISpeech('Me voy al mazo');
    RoU.addLog(`${s.players[playerIdx].name} se va al mazo.`, 'call');
    const pts = s.truco.pending ? s.truco.prevStake : s.truco.stake;
    endHand(oppIdx, pts, 'Se fue al mazo');
  }

  /* ---- AI Engine ---- */
  function checkTurn() {
    if (s.phase === 'HAND_OVER' || s.phase === 'MATCH_OVER') return;
    let aiShouldAct = false;
    if (s.phase === 'PLAY' && s.turnIndex === 1) aiShouldAct = true;
    if (s.phase === 'ENVIDO_RESPONSE' && s.envido.responder === 1) aiShouldAct = true;
    if (s.phase === 'FLOR_RESPONSE' && s.flor.responder === 1) aiShouldAct = true;
    if (s.phase === 'TRUCO_RESPONSE' && s.truco.responder === 1) aiShouldAct = true;

    if (aiShouldAct && !s.aiBusy) {
      s.aiBusy = true;
      s.aiTimer = setTimeout(() => {
        s.aiBusy = false;
        runAITurn();
      }, 650);
    }
  }

  function getAIHandStrength() {
    const cards = s.players[1].hand;
    if (cards.length === 0) return { best: 15, avg: 15 };
    const ranks = cards.map(c => getTrucoRank(c));
    return {
      best: Math.min(...ranks),
      avg: ranks.reduce((a, b) => a + b, 0) / ranks.length
    };
  }

  function runAITurn() {
    if (s.phase === 'HAND_OVER' || s.phase === 'MATCH_OVER') return;
    const ai = s.players[1];
    const florInfo = evaluateFlor(ai.initialHand);
    const envidoPts = evaluateEnvido(ai.initialHand);

    if (s.phase === 'FLOR_RESPONSE' && s.flor.responder === 1) {
      if (s.flor.level === 1) {
        if (florInfo.points >= 34) return respondFlor(1, 'con_flor_envido');
        return respondFlor(1, 'flor_compare');
      }
      return respondFlor(1, florInfo.points >= 31 ? 'quiero' : 'no_quiero');
    }

    if (s.phase === 'ENVIDO_RESPONSE' && s.envido.responder === 1) {
      if (canCallFlor(1)) return callFlor(1);
      if (s.envido.level === 1) {
        if (envidoPts >= 32 && Math.random() < 0.7) return respondEnvido(1, 'envido_raise');
        return respondEnvido(1, envidoPts >= 26 ? 'quiero' : 'no_quiero');
      }
      if (s.envido.level === 2) {
        return respondEnvido(1, envidoPts >= 29 ? 'quiero' : 'no_quiero');
      }
      return respondEnvido(1, envidoPts >= 31 ? 'quiero' : 'no_quiero');
    }

    if (s.phase === 'TRUCO_RESPONSE' && s.truco.responder === 1) {
      if (canCallFlor(1)) return callFlor(1);
      if (canCallEnvido(1) && envidoPts >= 28) return callEnvido(1, 'envido');
      const { best, avg } = getAIHandStrength();
      const wonFirst = s.tricks[0].winner === 1;
      const threshold = s.truco.level === 1 ? 10.5 : (s.truco.level === 2 ? 8 : 6);
      if ((best <= 5 && s.truco.level < 3) || (wonFirst && best <= 7 && s.truco.level < 3 && Math.random() < 0.5)) {
        return respondTruco(1, 'raise');
      }
      if (avg <= threshold || best <= 7 || (wonFirst && best <= 10)) {
        return respondTruco(1, 'quiero');
      }
      return respondTruco(1, 'no_quiero');
    }

    if (s.phase === 'PLAY' && s.turnIndex === 1) {
      if (canCallFlor(1)) return callFlor(1);
      if (canCallEnvido(1) && envidoPts >= 28 && Math.random() < 0.85) {
        return callEnvido(1, 'envido');
      }
      if (canCallTrucoRaise(1)) {
        const { best, avg } = getAIHandStrength();
        const wonFirst = s.tricks[0].winner === 1;
        if ((best <= 5 && avg <= 9) || (wonFirst && best <= 8) || (s.currentTrick === 2 && best <= 7)) {
          if (Math.random() < 0.65) return callTrucoRaise(1);
        }
      }

      const trick = s.tricks[s.currentTrick];
      const humanCard = trick.cards[0];
      const rankedHand = ai.hand.map((c, idx) => ({ idx, rank: getTrucoRank(c) }));
      let chosenIdx = 0;

      if (humanCard) {
        const humanRank = getTrucoRank(humanCard);
        const winners = rankedHand.filter(item => item.rank < humanRank).sort((a, b) => b.rank - a.rank);
        if (winners.length > 0) {
          chosenIdx = winners[0].idx;
        } else {
          rankedHand.sort((a, b) => b.rank - a.rank);
          chosenIdx = rankedHand[0].idx;
        }
      } else {
        rankedHand.sort((a, b) => a.rank - b.rank);
        chosenIdx = rankedHand[0].idx;
      }

      playCard(1, chosenIdx);
    }
  }

  /* ---- Rendering ---- */
  function renderScoreboard() {
    RoU.setHeaderMeta({
      manoText: `Mano: ${s.players[s.manoIndex].name}`,
      roundText: `Mano #${s.handNumber}`
    });

    const s0 = s.scores[0];
    const s1 = s.scores[1];
    let envText = 'Envido: Disponible';
    if (s.flor.active) envText = `Flor: ${s.flor.stake} pts`;
    else if (s.flor.resolved) envText = 'Flor: Resuelta';
    else if (s.envido.active) envText = `Envido: ${s.envido.stake} pts`;
    else if (s.envido.resolved) envText = 'Envido: Cerrado';

    RoU.renderScoreboard2P({
      p0Name: 'VOS (Tú)',
      p0Score: s0,
      p0Target: `/${TARGET_SCORE}`,
      p0Sub: s0 <= 15 ? `${s0} Malas` : `${s0 - 15} Buenas`,
      p1Name: 'IA (Rival)',
      p1Score: s1,
      p1Target: `/${TARGET_SCORE}`,
      p1Sub: s1 <= 15 ? `${s1} Malas` : `${s1 - 15} Buenas`,
      extra1: `Truco: <strong>${s.truco.stake} pt${s.truco.stake > 1 ? 's' : ''}</strong>`,
      extra2: envText
    });
  }

  function buildActionBarHTML() {
    const btns = [];
    const mkBtn = (label, onClick, styleClass, disabled = false) =>
      `<button onclick="${onClick}" ${disabled ? 'disabled' : ''} class="btn-game px-3 py-1.5 rounded-xl text-xs font-bold ${styleClass}">${label}</button>`;

    if (s.phase === 'HAND_OVER' || s.phase === 'MATCH_OVER') {
      return s.phase === 'HAND_OVER'
        ? mkBtn('Siguiente Mano →', 'window._trucoNextHand()', 'bg-amber-400 hover:bg-amber-300 text-stone-950')
        : `<span class="text-xs text-stone-300">Partida finalizada.</span>`;
    }

    if (s.phase === 'FLOR_RESPONSE' && s.flor.responder === 0) {
      s.statusHTML = 'IA cantó Flor. ¡Tú también tienes Flor! Elige tu respuesta.';
      if (s.flor.level === 1) {
        btns.push(mkBtn('¡Flor! (3 pts)', `window._trucoRespFlor('flor_compare')`, 'bg-amber-400 hover:bg-amber-300 text-stone-950'));
        btns.push(mkBtn('Con Flor Envido (6)', `window._trucoRespFlor('con_flor_envido')`, 'bg-orange-500 hover:bg-orange-400 text-white'));
        btns.push(mkBtn(`Con Flor la Falta (${getFaltaPoints()})`, `window._trucoRespFlor('con_flor_falta')`, 'bg-rose-600 hover:bg-rose-500 text-white'));
        btns.push(mkBtn('Con Flor me achico', `window._trucoRespFlor('con_flor_me_achico')`, 'bg-stone-600 hover:bg-stone-500 text-white'));
      } else {
        btns.push(mkBtn('¡Quiero!', `window._trucoRespFlor('quiero')`, 'bg-emerald-500 hover:bg-emerald-400 text-stone-950'));
        btns.push(mkBtn('No Quiero', `window._trucoRespFlor('no_quiero')`, 'bg-stone-600 hover:bg-stone-500 text-white'));
        if (s.flor.level === 2) {
          btns.push(mkBtn(`Con Flor la Falta (${getFaltaPoints()})`, `window._trucoRespFlor('con_flor_falta')`, 'bg-rose-600 hover:bg-rose-500 text-white'));
        }
      }
      return btns.join('');
    }

    if (s.phase === 'ENVIDO_RESPONSE' && s.envido.responder === 0) {
      s.statusHTML = `IA cantó Envido (${s.envido.stake} pts). ¿Qué respondes?`;
      if (canCallFlor(0)) {
        btns.push(mkBtn('¡FLOR! (Anula Envido)', `window._trucoCallFlor()`, 'bg-fuchsia-500 hover:bg-fuchsia-400 text-white'));
      }
      btns.push(mkBtn('¡Quiero!', `window._trucoRespEnvido('quiero')`, 'bg-emerald-500 hover:bg-emerald-400 text-stone-950'));
      btns.push(mkBtn('No Quiero', `window._trucoRespEnvido('no_quiero')`, 'bg-stone-600 hover:bg-stone-500 text-white'));
      if (s.envido.level === 1) {
        btns.push(mkBtn(`Envido (${s.envido.stake + 2})`, `window._trucoRespEnvido('envido_raise')`, 'bg-sky-500 hover:bg-sky-400 text-stone-950'));
      }
      if (s.envido.level < 3) {
        btns.push(mkBtn(`Real Envido (${s.envido.stake + 3})`, `window._trucoRespEnvido('real_envido')`, 'bg-cyan-500 hover:bg-cyan-400 text-stone-950'));
      }
      if (s.envido.level < 4) {
        btns.push(mkBtn(`Falta Envido (${getFaltaPoints()})`, `window._trucoRespEnvido('falta_envido')`, 'bg-indigo-500 hover:bg-indigo-400 text-white'));
      }
      return btns.join('');
    }

    if (s.phase === 'TRUCO_RESPONSE' && s.truco.responder === 0) {
      const callName = TRUCO_NAMES[s.truco.level];
      s.statusHTML = `IA cantó <strong>${callName}</strong> (${s.truco.level + 1} pts). ¿Aceptas?`;
      if (canCallFlor(0)) {
        btns.push(mkBtn('¡FLOR!', `window._trucoCallFlor()`, 'bg-fuchsia-500 hover:bg-fuchsia-400 text-white'));
      }
      if (canCallEnvido(0)) {
        btns.push(mkBtn('¡Envido está primero!', `window._trucoCallEnvido('envido')`, 'bg-sky-500 hover:bg-sky-400 text-stone-950'));
      }
      btns.push(mkBtn('¡Quiero!', `window._trucoRespTruco('quiero')`, 'bg-emerald-500 hover:bg-emerald-400 text-stone-950'));
      btns.push(mkBtn('No Quiero', `window._trucoRespTruco('no_quiero')`, 'bg-stone-600 hover:bg-stone-500 text-white'));
      if (s.truco.level < 3) {
        btns.push(mkBtn(TRUCO_NAMES[s.truco.level + 1], `window._trucoRespTruco('raise')`, 'bg-amber-500 hover:bg-amber-400 text-stone-950'));
      }
      return btns.join('');
    }

    const isMyTurn = s.phase === 'PLAY' && s.turnIndex === 0;
    s.statusHTML = isMyTurn
      ? 'Tu turno — haz clic en una carta o realiza un canto.'
      : 'Turno de la IA...';

    const nextTrucoLabel = s.truco.level === 0 ? 'Truco (2)' : (s.truco.level === 1 ? 'Retruco (3)' : 'Vale 4 (4)');
    btns.push(mkBtn('¡Flor!', `window._trucoCallFlor()`, 'bg-fuchsia-600 hover:bg-fuchsia-500 text-white', !canCallFlor(0)));
    btns.push(mkBtn('Envido (2)', `window._trucoCallEnvido('envido')`, 'bg-sky-500 hover:bg-sky-400 text-stone-950', !canCallEnvido(0)));
    btns.push(mkBtn('Real Envido (3)', `window._trucoCallEnvido('real')`, 'bg-cyan-500 hover:bg-cyan-400 text-stone-950', !canCallEnvido(0)));
    btns.push(mkBtn('Falta Envido', `window._trucoCallEnvido('falta')`, 'bg-indigo-500 hover:bg-indigo-400 text-white', !canCallEnvido(0)));
    btns.push(mkBtn(nextTrucoLabel, `window._trucoCallRaise()`, 'bg-amber-500 hover:bg-amber-400 text-stone-950', !canCallTrucoRaise(0)));
    btns.push(mkBtn('Irse al Mazo', `window._trucoFold()`, 'bg-rose-700 hover:bg-rose-600 text-white', !isMyTurn));
    return btns.join('');
  }

  function render() {
    if (!s.stageEl || !s.muestra) return;
    renderScoreboard();
    const actionBarHTML = buildActionBarHTML();
    const debug = RoU.debugMode;

    const aiHandHTML = s.players[1].hand.map(card => {
      if (debug) {
        return RoU.renderCardFaceHTML(card, {
          small: true,
          isPieza: !!getPiezaInfo(card),
          debugBadge: `#${getTrucoRank(card)}`
        });
      }
      return RoU.renderCardBackHTML(true);
    }).join('');

    const canPlay = s.phase === 'PLAY' && s.turnIndex === 0;
    const humanHandHTML = s.players[0].hand.map((card, idx) =>
      RoU.renderCardFaceHTML(card, {
        small: false,
        playable: canPlay,
        isPieza: !!getPiezaInfo(card),
        debugBadge: debug ? `#${getTrucoRank(card)}` : null,
        onClickAttr: canPlay ? `onclick="window._trucoPlay(${idx})"` : ''
      })
    ).join('');

    const activePiezaValues = BASE_PIEZAS.map(p =>
      s.reyReplacedValue === p.value ? '12(Rey)' : String(p.value)
    );

    const f0 = evaluateFlor(s.players[0].initialHand);
    const e0 = evaluateEnvido(s.players[0].initialHand);
    const f1 = evaluateFlor(s.players[1].initialHand);
    const e1 = evaluateEnvido(s.players[1].initialHand);

    const tricksHTML = [0, 1, 2].map(i => {
      const trick = s.tricks[i];
      let badgeHTML = '';
      if (trick.winner === 0) badgeHTML = `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/30 text-emerald-200">Tú</span>`;
      else if (trick.winner === 1) badgeHTML = `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-500/30 text-rose-200">IA</span>`;
      else if (trick.winner === 'parda') badgeHTML = `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/30 text-amber-200">Parda</span>`;

      const aiCard = trick.cards[1]
        ? `<div class="card-enter">${RoU.renderCardFaceHTML(trick.cards[1], { small: true, isPieza: !!getPiezaInfo(trick.cards[1]), debugBadge: debug ? `#${getTrucoRank(trick.cards[1])}` : null })}</div>`
        : '';
      const huCard = trick.cards[0]
        ? `<div class="card-enter">${RoU.renderCardFaceHTML(trick.cards[0], { small: true, isPieza: !!getPiezaInfo(trick.cards[0]), debugBadge: debug ? `#${getTrucoRank(trick.cards[0])}` : null })}</div>`
        : '';

      return `
        <div class="bg-black/20 border border-white/10 rounded-2xl p-1.5 flex flex-col items-center min-h-[132px] md:min-h-[152px]">
          <div class="flex items-center justify-between w-full mb-1 px-1">
            <span class="text-[10px] uppercase tracking-wider text-emerald-200/80 font-semibold">${i + 1}ª Baza</span>
            ${badgeHTML}
          </div>
          <div class="-mb-4 z-0 min-h-[50px] flex items-center justify-center">${aiCard}</div>
          <div class="mt-auto z-10 min-h-[50px] flex items-center justify-center">${huCard}</div>
        </div>
      `;
    }).join('');

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        <!-- TOP: AI -->
        <div class="flex flex-col items-center">
          <div class="flex items-center gap-2 mb-1">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-emerald-100/90 bg-black/35 px-2.5 py-0.5 rounded-full border border-white/10">
              Oponente IA
            </span>
            ${debug ? `<span class="text-[11px] font-mono bg-amber-950/90 text-amber-300 border border-amber-500/50 px-2 py-0.5 rounded-md">Envido: ${e1} | Flor: ${f1.hasFlor ? f1.points : 'No'}</span>` : ''}
            <div id="truco-ai-speech" class="${s.aiSpeech ? '' : 'hidden'} speech-bubble bg-yellow-200 text-stone-950 font-bold text-xs px-3 py-0.5 rounded-full shadow-lg border border-yellow-400">${s.aiSpeech}</div>
          </div>
          <div class="flex items-center justify-center gap-2 sm:gap-2.5 min-h-[86px] md:min-h-[102px]">${aiHandHTML}</div>
        </div>

        <!-- MIDDLE: Muestra + 3 Bazas -->
        <div class="flex flex-col md:flex-row items-center justify-between gap-3 my-1">
          <div class="flex md:flex-col items-center gap-2 bg-black/30 border border-white/15 rounded-2xl p-2 sm:p-2.5 min-w-[132px]">
            <div class="flex items-center gap-2">
              <div class="hidden sm:block opacity-90">${RoU.renderCardBackHTML(true)}</div>
              <div class="flex flex-col items-center">
                <span class="text-[10px] uppercase tracking-widest text-amber-300 font-bold mb-0.5">Muestra</span>
                ${RoU.renderCardFaceHTML(s.muestra, { small: true })}
              </div>
            </div>
            <div class="text-center md:w-full">
              <div class="text-xs font-bold text-white">Palo: ${RoU.SUIT_LABELS[s.muestra.suit]}</div>
              <div class="text-[10px] text-amber-200/95 leading-snug">Piezas: ${activePiezaValues.join(' · ')}</div>
              ${s.reyReplacedValue !== null ? `<div class="mt-0.5 text-[10px] font-semibold bg-amber-500/25 text-amber-200 border border-amber-400/40 rounded px-1.5 py-0.5">Rey (12) reemplaza al ${s.reyReplacedValue}</div>` : ''}
            </div>
          </div>

          <div class="flex-1 flex flex-col items-center w-full">
            <div class="mb-2 flex flex-wrap items-center justify-center gap-2">
              <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1 rounded-full text-center shadow">
                ${s.statusHTML}
              </div>
            </div>
            <div class="grid grid-cols-3 gap-2 sm:gap-3 w-full max-w-md">${tricksHTML}</div>
          </div>
        </div>

        <!-- BOTTOM: Human Hand & Action Bar -->
        <div class="flex flex-col items-center">
          <div class="flex items-center gap-2 mb-1">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-emerald-100/90 bg-black/35 px-2.5 py-0.5 rounded-full border border-white/10">
              Tu Mano
            </span>
            ${debug ? `<span class="text-[11px] font-mono bg-amber-950/90 text-amber-300 border border-amber-500/50 px-2 py-0.5 rounded-md">Envido: ${e0} | Flor: ${f0.hasFlor ? f0.points : 'No'}</span>` : ''}
            ${debug ? `<button onclick="window._trucoDebugDeal()" class="btn-game bg-amber-500 hover:bg-amber-400 text-stone-950 text-[11px] font-bold px-2.5 py-0.5 rounded-md">↻ Nueva Mano</button>` : ''}
          </div>
          <div class="flex items-center justify-center gap-2 sm:gap-3 min-h-[108px] md:min-h-[126px] mb-2">${humanHandHTML}</div>
          <div class="w-full max-w-2xl bg-black/40 border border-white/15 rounded-2xl p-2 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            ${actionBarHTML}
          </div>
        </div>
      </div>
    `;
  }

  /* ---- Window Bindings ---- */
  window._trucoPlay = (idx) => playCard(0, idx);
  window._trucoCallFlor = () => callFlor(0);
  window._trucoRespFlor = (act) => respondFlor(0, act);
  window._trucoCallEnvido = (mode) => callEnvido(0, mode);
  window._trucoRespEnvido = (act) => respondEnvido(0, act);
  window._trucoCallRaise = () => callTrucoRaise(0);
  window._trucoRespTruco = (act) => respondTruco(0, act);
  window._trucoFold = () => foldHand(0);
  window._trucoNextHand = () => dealNewHand(true);
  window._trucoDebugDeal = () => dealNewHand(false);

  RoU.registerGame({
    id: 'truco',
    name: 'Truco Uruguayo',
    playerModes: [2],
    getPlayerCount: () => 2,
    setPlayerCount: () => {},
    rulesHTML: `
      <div>
        <h3 class="text-amber-300 font-bold mb-1">1. Muestra y Piezas</h3>
        <p>Se reparten 3 cartas a cada jugador y se da vuelta 1 carta como <strong>Muestra</strong>. Las 5 <strong>Piezas</strong> del palo de la Muestra son (de mayor a menor): <strong>2, 4, 5, 11 (Caballo) y 10 (Sota)</strong>. Si la Muestra es una de esas 5 cartas, el <strong>12 (Rey)</strong> de ese palo ocupa su lugar y hereda su jerarquía y valor.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. Jerarquía del Truco (Mayor a Menor)</h3>
        <p class="text-xs text-stone-300">1) 2 de Muestra • 2) 4 de Muestra • 3) 5 de Muestra • 4) 11 de Muestra • 5) 10 de Muestra • 6) 1 de Espadas • 7) 1 de Bastos • 8) 7 de Espadas • 9) 7 de Oros • 10) Todos los 3 • 11) Otros 2 • 12) 1 de Oros/Copas • 13) Otros 12 • 14) Otros 11 • 15) Otros 10 • 16) 7 de Copas/Bastos • 17) Todos los 6 • 18) Otros 5 • 19) Otros 4.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">3. Flor y Envido</h3>
        <p>Tienes <strong>Flor</strong> con 2 o 3 Piezas, 1 Pieza + 2 del mismo palo, o 3 del mismo palo (anula el Envido). <strong>Envido</strong> con 1 Pieza: valor de Pieza (30/29/28/27/27) + mayor carta común (1–7, figuras=0). Sin Pieza y 2 del mismo palo: 20 + suma. Empate gana el Mano.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">4. Truco y Pardas</h3>
        <p>Mano base = 1 pt. Truco (2) → Retruco (3) → Vale 4 (4). Se juega a <strong>30 puntos</strong> (15 Malas + 15 Buenas).</p>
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