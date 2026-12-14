/**
 * RoU-Cartas — Tute Clásico (js/tuteclasico.js)
 * Based on Wikipedia Tute rules:
 *  - 2P (Tute Habanero): 8 cards dealt each, pinte placed under draw pile; free play while deck has cards,
 *    strict follow-suit/montar/fallar/pisar once deck is depleted, pinte exchange (7 or 2).
 *  - 4P (Tute por Parejas: Vos+IA Norte vs IA Oeste+IA Este): 10 cards each (all 40 dealt), last card sets trump,
 *    strict follow-suit/montar/fallar/pisar throughout.
 *  - Cantes: Las 40 (Rey+Caballo of trump), Las 20 (Rey+Caballo of another suit), and ¡Tute! (4 Reyes or 4 Caballos = instant win).
 *  - Scoring: As=11, Tres=10, Rey=4, Caballo=3, Sota=2 (120 pts) + 10 de últimas + cantes. First to 3 games (juegos) wins!
 */
(function () {
  if (typeof window.RoU === 'undefined') {
    console.warn('RoU core engine not loaded yet — skipping js/tuteclasico.js.');
    return;
  }

  const TARGET_GAMES = 3;
  const STRENGTH = { 1: 10, 3: 9, 12: 8, 11: 7, 10: 6, 7: 5, 6: 4, 5: 3, 4: 2, 2: 1 };
  const CARD_PTS = { 1: 11, 3: 10, 12: 4, 11: 3, 10: 2 };
  const NAMES_2P = ['Vos', 'IA'];
  const NAMES_4P = ['Vos', 'IA Oeste', 'IA Norte', 'IA Este'];

  const s = {
    stageEl: null,
    playerCount: 4, // 2 (Habanero) or 4 (Parejas)
    gamesWon: [0, 0], // Team 0 (Vos / Vos+Norte) vs Team 1 (IA / Oeste+Este)
    roundNumber: 0,
    manoIndex: 0,
    deck: [],
    pinta: null,
    pintaTaken: false,
    hands: [],
    teamPts: [0, 0],
    sungSuits: [], // per player Set of suits already sung
    pendingCantes: [], // suits trick winner can sing now
    canDeclareTute: false,
    trick: [], // [{ playerIdx, card }]
    turnIndex: 0,
    phase: 'PLAY', // 'PLAY' | 'TRICK_PAUSE' | 'ROUND_OVER' | 'MATCH_OVER'
    lastTrickWinner: null,
    roundSummaryText: '',
    aiBusy: false,
    aiTimer: null
  };

  function pName(idx) {
    return s.playerCount === 2 ? NAMES_2P[idx] : NAMES_4P[idx];
  }

  function teamOf(idx) {
    return s.playerCount === 4 ? (idx % 2) : idx;
  }

  function teamLabel(teamIdx) {
    if (s.playerCount === 4) return teamIdx === 0 ? 'Nosotros (Vos+N)' : 'Ellos (O+E)';
    return teamIdx === 0 ? 'Vos' : 'IA';
  }

  function cardPts(c) {
    return CARD_PTS[c.value] || 0;
  }

  function clearTimers() {
    clearTimeout(s.aiTimer);
    s.aiBusy = false;
  }

  function sortHandBySuit(hand) {
    if (!s.pinta || !Array.isArray(hand)) return;
    hand.sort((a, b) => {
      const aT = a.suit === s.pinta.suit ? -1 : RoU.SUITS.indexOf(a.suit);
      const bT = b.suit === s.pinta.suit ? -1 : RoU.SUITS.indexOf(b.suit);
      if (aT !== bT) return aT - bT;
      return STRENGTH[b.value] - STRENGTH[a.value];
    });
  }

  function beats(candidate, currentBest, leadSuit, trumpSuit) {
    const cT = candidate.suit === trumpSuit;
    const bT = currentBest.suit === trumpSuit;
    if (cT && !bT) return true;
    if (!cT && bT) return false;
    if (cT && bT) return STRENGTH[candidate.value] > STRENGTH[currentBest.value];
    if (candidate.suit === leadSuit && currentBest.suit === leadSuit) {
      return STRENGTH[candidate.value] > STRENGTH[currentBest.value];
    }
    return false;
  }

  function evaluateTrickWinner(entries) {
    const leadSuit = entries[0].card.suit;
    const trumpSuit = s.pinta.suit;
    let best = entries[0];
    for (let i = 1; i < entries.length; i++) {
      if (beats(entries[i].card, best.card, leadSuit, trumpSuit)) {
        best = entries[i];
      }
    }
    return best.playerIdx;
  }

  /**
   * In 2P Tute Habanero, play is free while the draw pile still has cards;
   * once the pinte is picked up (or in 4P from trick 1), strict follow/montar/fallar/pisar applies.
   */
  function isStrictPhase() {
    if (s.playerCount === 4) return true;
    return s.deck.length === 0 && s.pintaTaken;
  }

  function getLegalCardIndices(hand) {
    if (s.trick.length === 0 || !isStrictPhase()) {
      return hand.map((_, i) => i);
    }

    const leadSuit = s.trick[0].card.suit;
    const trumpSuit = s.pinta.suit;

    let bestCard = s.trick[0].card;
    let trumpOnTable = bestCard.suit === trumpSuit;
    for (let i = 1; i < s.trick.length; i++) {
      const c = s.trick[i].card;
      if (c.suit === trumpSuit) trumpOnTable = true;
      if (beats(c, bestCard, leadSuit, trumpSuit)) bestCard = c;
    }

    const sameSuitIndices = [];
    const trumpIndices = [];
    hand.forEach((c, idx) => {
      if (c.suit === leadSuit) sameSuitIndices.push(idx);
      if (c.suit === trumpSuit) trumpIndices.push(idx);
    });

    // 1. Must assist (follow suit) and montar if able
    if (sameSuitIndices.length > 0) {
      if (leadSuit === trumpSuit || !trumpOnTable) {
        const beating = sameSuitIndices.filter(idx => STRENGTH[hand[idx].value] > STRENGTH[bestCard.value]);
        if (beating.length > 0) return beating;
      }
      return sameSuitIndices;
    }

    // 2. Void in lead suit -> must fallar (play trump) and pisar if able
    if (trumpIndices.length > 0) {
      if (trumpOnTable) {
        const overtrumps = trumpIndices.filter(idx => STRENGTH[hand[idx].value] > STRENGTH[bestCard.value]);
        if (overtrumps.length > 0) return overtrumps;
        // Official Wikipedia rule: if unable to pisar an existing trump, free to play any card
        return hand.map((_, i) => i);
      }
      return trumpIndices;
    }

    return hand.map((_, i) => i);
  }

  /* ---- Cantes (Las 40, Las 20, Tute) & 2P Pinte Exchange ---- */
  function getAvailableCantes(playerIdx) {
    const hand = s.hands[playerIdx];
    const available = [];
    for (const suit of RoU.SUITS) {
      if (s.sungSuits[playerIdx].has(suit)) continue;
      const hasRey = hand.some(c => c.suit === suit && c.value === 12);
      const hasCab = hand.some(c => c.suit === suit && c.value === 11);
      if (hasRey && hasCab) available.push(suit);
    }
    available.sort((a, b) => (a === s.pinta.suit ? -1 : (b === s.pinta.suit ? 1 : 0)));
    return available;
  }

  function checkHasTute(playerIdx) {
    const hand = s.hands[playerIdx];
    const reyes = hand.filter(c => c.value === 12).length;
    const caballos = hand.filter(c => c.value === 11).length;
    return reyes === 4 || caballos === 4;
  }

  function singCante(playerIdx, suit) {
    if (!s.pendingCantes.includes(suit)) return;
    s.sungSuits[playerIdx].add(suit);
    s.pendingCantes = s.pendingCantes.filter(st => st !== suit);
    const pts = suit === s.pinta.suit ? 40 : 20;
    const t = teamOf(playerIdx);
    s.teamPts[t] += pts;
    RoU.addLog(`🎺 <strong>${pName(playerIdx)} cantó las ${pts}</strong> en ${RoU.SUIT_LABELS[suit]} (+${pts} pts para ${teamLabel(t)})!`, t === 0 ? 'win' : 'call');
    render();
  }

  function declareTute(playerIdx) {
    if (!s.canDeclareTute || s.turnIndex !== playerIdx) return;
    const winTeam = teamOf(playerIdx);
    s.gamesWon[winTeam] += 1;
    s.phase = 'ROUND_OVER';
    s.roundSummaryText = `¡TUTE! ${pName(playerIdx)} reunió los 4 Reyes/Caballos y gana el juego automáticamente.`;
    RoU.addLog(`👑 <strong>¡TUTE de ${pName(playerIdx)}!</strong> Gana el juego al instante.`, winTeam === 0 ? 'win' : 'ai');
    checkMatchEnd(winTeam);
    render();
  }

  function getPinteExchangeIndex(playerIdx) {
    if (s.playerCount !== 2 || s.pintaTaken || s.deck.length === 0) return -1;
    const trump = s.pinta.suit;
    const pVal = s.pinta.value;
    // Higher than 7 (As=1, 3, 12, 11, 10) can be swapped with the 7 of trump
    if ([1, 3, 12, 11, 10].includes(pVal)) {
      return s.hands[playerIdx].findIndex(c => c.suit === trump && c.value === 7);
    }
    // 7, 6, 5 of trump can be swapped with the 2 of trump
    if ([7, 6, 5].includes(pVal)) {
      return s.hands[playerIdx].findIndex(c => c.suit === trump && c.value === 2);
    }
    return -1;
  }

  function exchangePinte(playerIdx) {
    if (s.phase !== 'PLAY' || s.turnIndex !== playerIdx) return;
    const idx = getPinteExchangeIndex(playerIdx);
    if (idx < 0) return;

    const hand = s.hands[playerIdx];
    const oldPinte = s.pinta;
    const swappedCard = { ...hand[idx] };
    hand[idx] = oldPinte;
    s.pinta = swappedCard;
    sortHandBySuit(hand);

    RoU.addLog(`🔄 ${pName(playerIdx)} cambió el <strong>${RoU.cardLabel(swappedCard)}</strong> por el pinte (<strong>${RoU.cardLabel(oldPinte)}</strong>).`, playerIdx === 0 ? 'win' : 'call');
    render();
  }

  /* ---- Match & Game Lifecycle ---- */
  function startNewMatch() {
    clearTimers();
    s.gamesWon = [0, 0];
    s.roundNumber = 0;
    s.manoIndex = 0;
    RoU.clearLog();
    RoU.hideMatchOver();
    RoU.addLog(`Nueva partida de <strong>Tute (${s.playerCount === 4 ? '4P Parejas' : '2P Habanero'})</strong> — al mejor de ${TARGET_GAMES} juegos.`, 'system');
    startNewRound(false);
  }

  function startNewRound(rotateMano = true) {
    clearTimers();
    if (rotateMano) s.manoIndex = (s.manoIndex + 1) % s.playerCount;
    s.roundNumber += 1;

    s.deck = RoU.createDeck40();
    s.hands = Array.from({ length: s.playerCount }, () => []);

    if (s.playerCount === 2) {
      for (let c = 0; c < 8; c++) {
        s.hands[0].push(s.deck.pop());
        s.hands[1].push(s.deck.pop());
      }
      s.pinta = s.deck.pop();
      s.pintaTaken = false;
    } else {
      for (let c = 0; c < 10; c++) {
        for (let p = 0; p < 4; p++) {
          s.hands[p].push(s.deck.pop());
        }
      }
      const dealerIdx = (s.manoIndex + 3) % 4;
      s.pinta = s.hands[dealerIdx][s.hands[dealerIdx].length - 1];
      s.pintaTaken = true;
    }

    s.hands.forEach(sortHandBySuit);
    s.teamPts = [0, 0];
    s.sungSuits = Array.from({ length: s.playerCount }, () => new Set());
    s.pendingCantes = [];
    s.canDeclareTute = false;
    s.trick = [];
    s.turnIndex = s.manoIndex;
    s.lastTrickWinner = null;
    s.roundSummaryText = '';
    s.phase = 'PLAY';

    RoU.addLog(`<strong>Juego #${s.roundNumber}</strong> — Triunfo: <strong>${RoU.SUIT_LABELS[s.pinta.suit]}</strong> (Pinte: ${RoU.cardLabel(s.pinta)}).`, 'system');
    render();
    checkTurn();
  }

  function draw2PCard() {
    if (s.deck.length > 0) return s.deck.pop();
    if (!s.pintaTaken) {
      s.pintaTaken = true;
      return s.pinta;
    }
    return null;
  }

  function playCard(playerIdx, cardIdx) {
    try {
      if (s.phase !== 'PLAY' || s.turnIndex !== playerIdx) return;
      const hand = s.hands[playerIdx];
      if (!hand) return;
      const legal = getLegalCardIndices(hand);
      if (!legal.includes(cardIdx)) return;

      s.pendingCantes = [];
      s.canDeclareTute = false;

      const [card] = hand.splice(cardIdx, 1);
      s.trick.push({ playerIdx, card });
      RoU.addLog(`${pName(playerIdx)} jugó <strong>${RoU.cardLabel(card)}</strong>.`, teamOf(playerIdx) === 0 ? 'info' : 'ai');

      if (s.trick.length === s.playerCount) {
        s.phase = 'TRICK_PAUSE';
        const winner = evaluateTrickWinner(s.trick);
        const winTeam = teamOf(winner);
        const pts = s.trick.reduce((acc, e) => acc + cardPts(e.card), 0);
        const isLastTrick = s.hands.every(h => h.length === 0) && (s.playerCount === 4 || (s.deck.length === 0 && s.pintaTaken));
        const bonus = isLastTrick ? 10 : 0;

        s.teamPts[winTeam] += pts + bonus;
        s.lastTrickWinner = winner;

        RoU.addLog(`Baza para <strong>${pName(winner)}</strong> (+${pts}${bonus ? ' + 10 últimas' : ''} pts).`, winTeam === 0 ? 'win' : 'ai');
        render();

        s.aiTimer = setTimeout(() => {
          if (s.playerCount === 2 && !s.pintaTaken) {
            const loser = 1 - winner;
            const c1 = draw2PCard();
            const c2 = draw2PCard();
            if (c1) s.hands[winner].push(c1);
            if (c2) s.hands[loser].push(c2);
            s.hands.forEach(sortHandBySuit);
            if (s.pintaTaken) {
              RoU.addLog('Se terminó el mazo — ahora es obligatorio asistir, montar, fallar y pisar.', 'system');
            }
          }

          s.trick = [];
          if (isLastTrick) {
            finishRound();
          } else {
            s.turnIndex = winner;
            s.phase = 'PLAY';
            s.pendingCantes = getAvailableCantes(winner);
            s.canDeclareTute = checkHasTute(winner);

            // AI swaps pinte or sings cantes automatically on its turn
            if (winner !== 0) {
              if (getPinteExchangeIndex(winner) >= 0) {
                exchangePinte(winner);
                s.pendingCantes = getAvailableCantes(winner);
                s.canDeclareTute = checkHasTute(winner);
              }
              if (s.canDeclareTute) {
                return declareTute(winner);
              }
              while (s.pendingCantes.length > 0) {
                singCante(winner, s.pendingCantes[0]);
              }
            }

            render();
            checkTurn();
          }
        }, 900);
      } else {
        s.turnIndex = (playerIdx + 1) % s.playerCount;
        render();
        checkTurn();
      }
    } catch (err) {
      console.error('Error in Tute Clásico playCard:', err);
    }
  }

  function finishRound() {
    s.phase = 'ROUND_OVER';
    const t0 = s.teamPts[0];
    const t1 = s.teamPts[1];

    if (t0 > t1) {
      s.gamesWon[0] += 1;
      s.roundSummaryText = `${teamLabel(0)} gana el juego (${t0} a ${t1} pts).`;
      RoU.addLog(`<strong>¡${s.roundSummaryText}</strong>`, 'win');
      checkMatchEnd(0);
    } else if (t1 > t0) {
      s.gamesWon[1] += 1;
      s.roundSummaryText = `${teamLabel(1)} gana el juego (${t1} a ${t0} pts).`;
      RoU.addLog(`<strong>${s.roundSummaryText}</strong>`, 'ai');
      checkMatchEnd(1);
    } else {
      s.roundSummaryText = `Empate a ${t0} puntos — nadie suma juego.`;
      RoU.addLog(s.roundSummaryText, 'call');
    }

    render();
  }

  function checkMatchEnd(teamIdx) {
    if (s.gamesWon[teamIdx] >= TARGET_GAMES) {
      s.phase = 'MATCH_OVER';
      RoU.showMatchOver({
        icon: teamIdx === 0 ? '🏆' : '🤖',
        title: teamIdx === 0 ? '¡Ganaste la Partida de Tute!' : `Ganó ${teamLabel(teamIdx)}`,
        subtitle: `Juegos ganados: ${teamLabel(0)} ${s.gamesWon[0]} — ${teamLabel(1)} ${s.gamesWon[1]}`
      });
    }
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
    const legal = getLegalCardIndices(hand);
    const trump = s.pinta.suit;

    if (s.trick.length === 0) {
      // Lead: protect Rey/Caballo if missing partner for cante, else lead low non-trump or strong As/3
      let bestIdx = legal[0];
      let bestScore = Infinity;
      for (const idx of legal) {
        const c = hand[idx];
        const sc = (c.suit === trump ? 40 : 0) + (c.value === 12 || c.value === 11 ? 25 : 0) + STRENGTH[c.value];
        if (sc < bestScore) { bestScore = sc; bestIdx = idx; }
      }
      return playCard(p, bestIdx);
    }

    const curWinner = evaluateTrickWinner(s.trick);
    const partnerWinning = teamOf(curWinner) === teamOf(p);
    const trickPts = s.trick.reduce((acc, e) => acc + cardPts(e.card), 0);

    if (partnerWinning) {
      // Load points onto partner's winning trick
      let loadIdx = -1;
      let maxPts = 0;
      for (const idx of legal) {
        const c = hand[idx];
        if (c.suit !== trump && cardPts(c) > maxPts) {
          maxPts = cardPts(c);
          loadIdx = idx;
        }
      }
      if (loadIdx >= 0) return playCard(p, loadIdx);
    }

    // Try winning with cheapest winning card if there are points or last seat
    const winners = legal.filter(idx => evaluateTrickWinner([...s.trick, { playerIdx: p, card: hand[idx] }]) === p);
    if (winners.length > 0 && (trickPts >= 3 || s.trick.length === s.playerCount - 1)) {
      winners.sort((a, b) => {
        const ca = hand[a];
        const cb = hand[b];
        return ((ca.suit === trump ? 30 : 0) + STRENGTH[ca.value]) - ((cb.suit === trump ? 30 : 0) + STRENGTH[cb.value]);
      });
      return playCard(p, winners[0]);
    }

    // Dump lowest value legal card
    legal.sort((a, b) => {
      const ca = hand[a];
      const cb = hand[b];
      return ((ca.suit === trump ? 50 : 0) + cardPts(ca) * 5 + STRENGTH[ca.value]) -
             ((cb.suit === trump ? 50 : 0) + cardPts(cb) * 5 + STRENGTH[cb.value]);
    });
    playCard(p, legal[0]);
  }

  function renderScoreboard() {
    RoU.setHeaderMeta({
      manoText: `Triunfo: ${RoU.SUIT_LABELS[s.pinta.suit]}`,
      roundText: `Juego #${s.roundNumber}`
    });

    const extraInfo = s.playerCount === 2
      ? (isStrictPhase() ? 'Fase: Arrastre (Obligado)' : `Mazo: ${s.deck.length + (s.pintaTaken ? 0 : 1)} (Libre)`)
      : 'Fase: Arrastre (Obligado)';

    RoU.renderScoreboard2P({
      p0Name: s.playerCount === 4 ? 'NOSOTROS (Vos+N)' : 'VOS',
      p0Score: s.teamPts[0],
      p0Target: ' pts',
      p0Sub: `Juegos: ${s.gamesWon[0]}/${TARGET_GAMES}`,
      p1Name: s.playerCount === 4 ? 'ELLOS (O+E)' : 'IA',
      p1Score: s.teamPts[1],
      p1Target: ' pts',
      p1Sub: `Juegos: ${s.gamesWon[1]}/${TARGET_GAMES}`,
      extra1: `Meta: <strong>${TARGET_GAMES} juegos</strong>`,
      extra2: extraInfo
    });
  }

  function renderAISeat(idx, mini = false) {
    const isTurn = s.turnIndex === idx && s.phase === 'PLAY';
    const isPartner = s.playerCount === 4 && idx === 2;
    const cardsHTML = s.hands[idx].map(c =>
      RoU.debugMode
        ? RoU.renderCardFaceHTML(c, { small: !mini, mini, isPieza: c.suit === s.pinta.suit })
        : RoU.renderCardBackHTML(!mini, mini)
    ).join('');

    return `
      <div class="flex flex-col items-center">
        <span class="text-[10px] font-bold uppercase tracking-wider ${isPartner ? 'text-emerald-300' : 'text-rose-200'} bg-black/40 px-2 py-0.5 rounded-full border ${isTurn ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10'} mb-1">
          ${pName(idx)}${isPartner ? ' (Comp.)' : ''} • ${s.hands[idx].length}c
        </span>
        <div class="flex items-center justify-center ${mini ? '-space-x-4' : '-space-x-2'} min-h-[56px]">${cardsHTML}</div>
      </div>
    `;
  }

  function render() {
    if (!s.stageEl || !s.pinta) return;
    renderScoreboard();

    const isMyTurn = s.phase === 'PLAY' && s.turnIndex === 0;
    const legalSet = isMyTurn ? new Set(getLegalCardIndices(s.hands[0])) : new Set();

    let statusHTML = `Turno de <strong>${pName(s.turnIndex)}</strong>...`;
    if (s.phase === 'TRICK_PAUSE') {
      statusHTML = `¡Baza para <strong>${pName(s.lastTrickWinner)}</strong>!`;
    } else if (s.phase === 'ROUND_OVER' || s.phase === 'MATCH_OVER') {
      statusHTML = s.roundSummaryText;
    } else if (isMyTurn) {
      statusHTML = isStrictPhase()
        ? 'Tu turno — debes <strong>asistir, montar, fallar o pisar</strong>.'
        : 'Tu turno — juego libre mientras queden cartas en el mazo.';
    }

    const trickHTML = s.trick.length > 0
      ? s.trick.map(entry => `
          <div class="flex flex-col items-center gap-1 card-enter">
            ${RoU.renderCardFaceHTML(entry.card, {
              small: true,
              isPieza: entry.card.suit === s.pinta.suit,
              debugBadge: cardPts(entry.card) ? `+${cardPts(entry.card)}` : null
            })}
            <span class="text-[10px] font-bold text-stone-200 bg-black/50 px-2 py-0.5 rounded-full">${pName(entry.playerIdx)}</span>
          </div>
        `).join('')
      : `<div class="text-xs text-emerald-200/70 italic py-5">Esperando salida de ${pName(s.turnIndex)}...</div>`;

    const humanHandHTML = s.hands[0].map((c, idx) => {
      const canClick = isMyTurn && legalSet.has(idx);
      const dimmed = isMyTurn && !canClick ? 'opacity-45' : '';
      return RoU.renderCardFaceHTML(c, {
        small: false,
        playable: canClick,
        isPieza: c.suit === s.pinta.suit,
        extraClass: dimmed,
        debugBadge: cardPts(c) ? `+${cardPts(c)}` : null,
        onClickAttr: canClick ? `onclick="window._tcPlay(${idx})"` : ''
      });
    }).join('');

    const btns = [];
    if (isMyTurn) {
      if (getPinteExchangeIndex(0) >= 0) {
        btns.push(`<button onclick="window._tcSwapPinte()" class="btn-game px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-400 hover:bg-emerald-300 text-stone-950">🔄 Cambiar Pinte</button>`);
      }
      if (s.canDeclareTute) {
        btns.push(`<button onclick="window._tcDeclareTute()" class="btn-game px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-400 hover:bg-amber-300 text-stone-950 animate-pulse">👑 ¡Cantar TUTE!</button>`);
      }
      for (const suit of s.pendingCantes) {
        const pts = suit === s.pinta.suit ? 40 : 20;
        btns.push(`<button onclick="window._tcCante('${suit}')" class="btn-game px-3 py-1.5 rounded-xl text-xs font-bold bg-fuchsia-500 hover:bg-fuchsia-400 text-white">🎺 Cantar las ${pts} (${RoU.SUIT_LABELS[suit]})</button>`);
      }
    }

    if (s.phase === 'ROUND_OVER') {
      btns.push(`<button onclick="window._tcNextRound()" class="btn-game px-4 py-1.5 rounded-xl text-xs font-bold bg-amber-400 hover:bg-amber-300 text-stone-950">Siguiente Juego →</button>`);
    } else if (btns.length === 0) {
      btns.push(`<span class="text-xs text-stone-300">As=11 • Tres=10 • Rey=4 • Caballo=3 • Sota=2 (+10 últimas)</span>`);
    }

    const pinteBoxHTML = s.playerCount === 2
      ? `
        <div class="flex flex-col items-center bg-black/30 border border-white/15 rounded-2xl p-2 min-w-[104px]">
          <span class="text-[10px] uppercase tracking-widest text-amber-300 font-bold mb-1">Pinte</span>
          ${s.pintaTaken
            ? `<div class="text-[10px] text-amber-300 font-bold text-center px-2 py-3 border border-dashed border-amber-400/40 rounded-lg">Triunfo:<br/>${RoU.SUIT_LABELS[s.pinta.suit]}</div>`
            : RoU.renderCardFaceHTML(s.pinta, { small: true, isPieza: true })}
          <span class="text-[10px] text-emerald-200 font-semibold mt-1">Mazo: ${s.deck.length + (s.pintaTaken ? 0 : 1)}</span>
        </div>
      `
      : `
        <div class="flex flex-col items-center bg-black/30 border border-white/15 rounded-2xl p-2 min-w-[104px]">
          <span class="text-[10px] uppercase tracking-widest text-amber-300 font-bold mb-1">Triunfo</span>
          ${RoU.renderCardFaceHTML(s.pinta, { small: true, isPieza: true })}
          <span class="text-[10px] text-emerald-200 font-semibold mt-1">${RoU.SUIT_LABELS[s.pinta.suit]}</span>
        </div>
      `;

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        <div class="flex justify-center">${renderAISeat(s.playerCount === 4 ? 2 : 1, false)}</div>

        <div class="flex flex-col md:flex-row items-center justify-between gap-2 w-full">
          ${s.playerCount === 4 ? `<div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(1, true)}</div>` : ''}

          <div class="flex-1 flex flex-col sm:flex-row items-center justify-center gap-3 w-full">
            ${pinteBoxHTML}

            <div class="flex-1 flex flex-col items-center gap-2 w-full max-w-md">
              <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1 rounded-full text-center shadow">
                ${statusHTML}
              </div>
              <div class="w-full bg-black/20 border border-white/15 rounded-2xl p-3 flex items-center justify-center gap-3 min-h-[125px]">
                ${trickHTML}
              </div>
            </div>
          </div>

          ${s.playerCount === 4 ? `<div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(3, true)}</div>` : ''}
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

  window._tcPlay = (idx) => playCard(0, idx);
  window._tcCante = (suit) => singCante(0, suit);
  window._tcDeclareTute = () => declareTute(0);
  window._tcSwapPinte = () => exchangePinte(0);
  window._tcNextRound = () => startNewRound(true);

  RoU.registerGame({
    id: 'tuteclasico',
    name: 'Tute',
    playerModes: [2, 4],
    getPlayerCount: () => s.playerCount,
    setPlayerCount: (n) => {
      if (n !== 2 && n !== 4) return;
      s.playerCount = n;
      startNewMatch();
    },
    rulesHTML: `
      <div>
        <h3 class="text-amber-300 font-bold mb-1">1. Objetivo y Puntuación (120 pts)</h3>
        <p>En <strong>Tute</strong> (2P Habanero o 4P por Parejas) gana el juego quien sume más puntos entre bazas y cantes: <strong>As = 11</strong>, <strong>Tres = 10</strong>, <strong>Rey = 4</strong>, <strong>Caballo = 3</strong>, <strong>Sota = 2</strong> + <strong>10 de últimas</strong>. El primero en ganar <strong>${TARGET_GAMES} juegos</strong> gana la partida.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. Obligaciones (Asistir, Montar, Fallar, Pisar)</h3>
        <p>En 4P (y en 2P una vez agotado el mazo) es obligatorio <strong>asistir</strong> al palo de salida y <strong>montar</strong> si se puede; si no tienes ese palo, debes <strong>fallar</strong> con triunfo (y <strong>pisar</strong> si ya hay triunfo en mesa).</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">3. Cantes y Cambio de Pinte</h3>
        <p>Tras ganar una baza puedes cantar <strong>las 40</strong> (Rey+Caballo de triunfo), <strong>las 20</strong> (Rey+Caballo de otro palo) o <strong>¡Tute!</strong> (4 Reyes o 4 Caballos, victoria directa). En 2P puedes cambiar el pinte por el <strong>7</strong> (o el <strong>2</strong> si el pinte es 7, 6 o 5).</p>
      </div>
    `,
    mount: (stageEl) => {
      try {
        s.stageEl = stageEl;
        startNewMatch();
      } catch (err) {
        console.error('Error mounting Tute Clásico:', err);
      }
    },
    unmount: () => {
      clearTimers();
      s.stageEl = null;
    },
    startNewMatch,
    render
  });
})();