/**
 * RoU-Cartas — Brisca (js/brisca.js)
 * 40-card Spanish deck | 2P (Vos vs IA) or 4P Parejas (Vos+Norte vs Oeste+Este)
 * Card Points: As=11, Tres=10, Rey=4, Caballo=3, Sota=2, 7..2=0 (Total 120 pts).
 * No obligation to follow suit. 61+ points wins the hand!
 */
(function () {
  const NAMES_4P = ['Vos', 'IA Oeste', 'IA Norte', 'IA Este'];
  const STRENGTH_ORDER = { 1: 10, 3: 9, 12: 8, 11: 7, 10: 6, 7: 5, 6: 4, 5: 3, 4: 2, 2: 1 };
  const CARD_POINTS = { 1: 11, 3: 10, 12: 4, 11: 3, 10: 2 };

  const s = {
    stageEl: null,
    playerCount: 2, // 2 or 4 (parejas)
    handsWon: [0, 0], // Team 0 (Vos / Vos+Norte) vs Team 1 (IA / Oeste+Este)
    roundNumber: 0,
    manoIndex: 0,
    deck: [],
    pinta: null,
    pintaTaken: false,
    hands: [[], []],
    teamPoints: [0, 0],
    trick: [], // [{ playerIdx, card }]
    turnIndex: 0,
    phase: 'PLAY', // 'PLAY' | 'TRICK_PAUSE' | 'ROUND_OVER'
    lastTrickWinner: null,
    aiBusy: false,
    aiTimer: null
  };

  function cardPts(c) {
    return CARD_POINTS[c.value] || 0;
  }

  function teamOf(idx) {
    return s.playerCount === 4 ? (idx % 2) : idx;
  }

  function pName(idx) {
    if (s.playerCount === 2) return idx === 0 ? 'Vos' : 'IA';
    return NAMES_4P[idx];
  }

  function clearTimers() {
    clearTimeout(s.aiTimer);
    s.aiBusy = false;
  }

  function beats(candidate, currentBest, leadSuit, trumpSuit) {
    const cTrump = candidate.suit === trumpSuit;
    const bTrump = currentBest.suit === trumpSuit;
    if (cTrump && !bTrump) return true;
    if (!cTrump && bTrump) return false;
    if (cTrump && bTrump) return STRENGTH_ORDER[candidate.value] > STRENGTH_ORDER[currentBest.value];
    if (candidate.suit === leadSuit && currentBest.suit === leadSuit) {
      return STRENGTH_ORDER[candidate.value] > STRENGTH_ORDER[currentBest.value];
    }
    return false;
  }

  function evaluateTrickWinner(trickEntries) {
    const leadSuit = trickEntries[0].card.suit;
    const trumpSuit = s.pinta.suit;
    let best = trickEntries[0];
    for (let i = 1; i < trickEntries.length; i++) {
      if (beats(trickEntries[i].card, best.card, leadSuit, trumpSuit)) {
        best = trickEntries[i];
      }
    }
    return best.playerIdx;
  }

  function startNewMatch() {
    clearTimers();
    s.handsWon = [0, 0];
    s.roundNumber = 0;
    s.manoIndex = 0;
    RoU.clearLog();
    RoU.hideMatchOver();
    RoU.addLog(`Nueva partida de <strong>Brisca (${s.playerCount === 4 ? '4P Parejas' : '2P'})</strong> — gana quien sume 61+ puntos.`, 'system');
    startNewRound(false);
  }

  function startNewRound(rotateMano = true) {
    clearTimers();
    if (rotateMano) s.manoIndex = (s.manoIndex + 1) % s.playerCount;
    s.roundNumber += 1;

    s.deck = RoU.createDeck40();
    s.hands = Array.from({ length: s.playerCount }, () => []);
    for (let c = 0; c < 3; c++) {
      for (let p = 0; p < s.playerCount; p++) {
        s.hands[p].push(s.deck.pop());
      }
    }
    s.pinta = s.deck.pop(); // Placed face-up under deck (drawn last)
    s.pintaTaken = false;
    s.teamPoints = [0, 0];
    s.trick = [];
    s.turnIndex = s.manoIndex;
    s.lastTrickWinner = null;
    s.phase = 'PLAY';

    RoU.addLog(`<strong>Mano #${s.roundNumber}</strong> — Triunfo (Pinta): <strong>${RoU.cardLabel(s.pinta)}</strong>.`, 'system');
    render();
    checkTurn();
  }

  function drawOneCard() {
    if (s.deck.length > 0) return s.deck.pop();
    if (!s.pintaTaken) {
      s.pintaTaken = true;
      return s.pinta;
    }
    return null;
  }

  function playCard(playerIdx, cardIdx) {
    if (s.phase !== 'PLAY' || s.turnIndex !== playerIdx) return;
    const hand = s.hands[playerIdx];
    if (cardIdx < 0 || cardIdx >= hand.length) return;

    const [card] = hand.splice(cardIdx, 1);
    s.trick.push({ playerIdx, card });
    RoU.addLog(`${pName(playerIdx)} jugó <strong>${RoU.cardLabel(card)}</strong>${cardPts(card) ? ` (${cardPts(card)} pts)` : ''}.`, teamOf(playerIdx) === 0 ? 'info' : 'ai');

    if (s.trick.length === s.playerCount) {
      s.phase = 'TRICK_PAUSE';
      const winner = evaluateTrickWinner(s.trick);
      const pts = s.trick.reduce((acc, e) => acc + cardPts(e.card), 0);
      const winTeam = teamOf(winner);
      s.teamPoints[winTeam] += pts;
      s.lastTrickWinner = winner;

      RoU.addLog(`Baza para <strong>${pName(winner)}</strong> (+${pts} pts).`, winTeam === 0 ? 'win' : 'ai');
      render();

      s.aiTimer = setTimeout(() => {
        // Draw cards starting from trick winner
        for (let step = 0; step < s.playerCount; step++) {
          const p = (winner + step) % s.playerCount;
          const drawn = drawOneCard();
          if (drawn) s.hands[p].push(drawn);
        }
        s.trick = [];

        if (s.hands.every(h => h.length === 0)) {
          finishRound();
        } else {
          s.turnIndex = winner;
          s.phase = 'PLAY';
          render();
          checkTurn();
        }
      }, 950);
    } else {
      s.turnIndex = (playerIdx + 1) % s.playerCount;
      render();
      checkTurn();
    }
  }

  function finishRound() {
    s.phase = 'ROUND_OVER';
    const t0 = s.teamPoints[0];
    const t1 = s.teamPoints[1];
    let msg = `Empate exacto 60 - 60.`;

    if (t0 > t1) {
      s.handsWon[0] += 1;
      msg = `${s.playerCount === 4 ? '¡Ganamos la mano!' : '¡Ganaste la mano!'} (${t0} - ${t1})`;
      RoU.addLog(`<strong>${msg}</strong>`, 'win');
    } else if (t1 > t0) {
      s.handsWon[1] += 1;
      msg = `${s.playerCount === 4 ? 'Ganaron Ellos' : 'Ganó la IA'} (${t1} - ${t0})`;
      RoU.addLog(`<strong>${msg}</strong>`, 'ai');
    } else {
      RoU.addLog(msg, 'call');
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
    const trump = s.pinta.suit;

    if (s.trick.length === 0) {
      // Leading: play lowest non-trump card (avoid giving away As/3 blindly)
      let bestIdx = 0;
      let bestScore = Infinity;
      hand.forEach((c, idx) => {
        const sc = (c.suit === trump ? 50 : 0) + cardPts(c) * 3 + STRENGTH_ORDER[c.value];
        if (sc < bestScore) { bestScore = sc; bestIdx = idx; }
      });
      playCard(p, bestIdx);
      return;
    }

    const currentWinner = evaluateTrickWinner(s.trick);
    const partnerWinning = teamOf(currentWinner) === teamOf(p);
    const trickPts = s.trick.reduce((acc, e) => acc + cardPts(e.card), 0);

    if (partnerWinning) {
      // Load points (non-trump) onto partner's winning trick!
      let loadIdx = -1;
      let maxPts = 0;
      hand.forEach((c, idx) => {
        if (c.suit !== trump && cardPts(c) > maxPts) {
          maxPts = cardPts(c);
          loadIdx = idx;
        }
      });
      if (loadIdx >= 0) return playCard(p, loadIdx);
    }

    // Try to win the trick if there are points or last player
    const winningOptions = [];
    hand.forEach((c, idx) => {
      const simulated = [...s.trick, { playerIdx: p, card: c }];
      if (evaluateTrickWinner(simulated) === p) {
        winningOptions.push({ idx, card: c, cost: (c.suit === trump ? 30 : 0) + STRENGTH_ORDER[c.value] });
      }
    });

    if (winningOptions.length > 0 && (trickPts >= 3 || s.trick.length === s.playerCount - 1)) {
      winningOptions.sort((a, b) => a.cost - b.cost);
      return playCard(p, winningOptions[0].idx);
    }

    // Otherwise dump lowest-value non-trump
    let dumpIdx = 0;
    let lowestCost = Infinity;
    hand.forEach((c, idx) => {
      const cost = (c.suit === trump ? 60 : 0) + cardPts(c) * 5 + STRENGTH_ORDER[c.value];
      if (cost < lowestCost) { lowestCost = cost; dumpIdx = idx; }
    });
    playCard(p, dumpIdx);
  }

  function renderScoreboard() {
    RoU.setHeaderMeta({
      manoText: `Triunfo: ${RoU.SUIT_LABELS[s.pinta.suit]}`,
      roundText: `Mano #${s.roundNumber}`
    });

    const cardsLeft = s.deck.length + (s.pintaTaken ? 0 : 1);
    RoU.renderScoreboard2P({
      p0Name: s.playerCount === 4 ? 'NOSOTROS (Vos+N)' : 'VOS',
      p0Score: s.teamPoints[0],
      p0Target: '/120',
      p0Sub: `Manos ganadas: ${s.handsWon[0]}`,
      p1Name: s.playerCount === 4 ? 'ELLOS (O+E)' : 'IA',
      p1Score: s.teamPoints[1],
      p1Target: '/120',
      p1Sub: `Manos ganadas: ${s.handsWon[1]}`,
      extra1: `Meta: <strong>61+ pts</strong>`,
      extra2: `Mazo: ${cardsLeft} cartas`
    });
  }

  function renderAISeat(idx, mini = false) {
    const isTurn = s.turnIndex === idx && s.phase === 'PLAY';
    const isPartner = s.playerCount === 4 && idx === 2;
    const cardsHTML = s.hands[idx].map(c =>
      RoU.debugMode
        ? RoU.renderCardFaceHTML(c, { small: !mini, mini, debugBadge: cardPts(c) ? `+${cardPts(c)}` : '0' })
        : RoU.renderCardBackHTML(!mini, mini)
    ).join('');

    return `
      <div class="flex flex-col items-center">
        <span class="text-[10px] font-bold uppercase tracking-wider ${isPartner ? 'text-emerald-300' : 'text-rose-200'} bg-black/40 px-2 py-0.5 rounded-full border ${isTurn ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10'} mb-1">
          ${pName(idx)}${isPartner ? ' (Comp.)' : ''}
        </span>
        <div class="flex items-center justify-center ${mini ? '-space-x-2' : 'gap-1.5'} min-h-[60px]">${cardsHTML}</div>
      </div>
    `;
  }

  function render() {
    if (!s.stageEl) return;
    renderScoreboard();

    const isMyTurn = s.phase === 'PLAY' && s.turnIndex === 0;
    const cardsLeft = s.deck.length + (s.pintaTaken ? 0 : 1);

    let statusHTML = `Turno de <strong>${pName(s.turnIndex)}</strong>...`;
    if (s.phase === 'TRICK_PAUSE') {
      statusHTML = `¡Baza para <strong>${pName(s.lastTrickWinner)}</strong>!`;
    } else if (s.phase === 'ROUND_OVER') {
      statusHTML = `Mano terminada — ${s.teamPoints[0]} vs ${s.teamPoints[1]} pts.`;
    } else if (isMyTurn) {
      statusHTML = 'Tu turno — juega cualquier carta (no es obligatorio asistir).';
    }

    const trickHTML = s.trick.length > 0
      ? s.trick.map(entry => `
          <div class="flex flex-col items-center gap-1 card-enter">
            ${RoU.renderCardFaceHTML(entry.card, {
              small: false,
              isPieza: entry.card.suit === s.pinta.suit,
              debugBadge: cardPts(entry.card) ? `+${cardPts(entry.card)}` : null
            })}
            <span class="text-[10px] font-bold text-stone-200 bg-black/50 px-2 py-0.5 rounded-full">${pName(entry.playerIdx)}</span>
          </div>
        `).join('')
      : `<div class="text-xs text-emerald-200/70 italic py-6">Esperando primera carta de la baza...</div>`;

    const humanHandHTML = s.hands[0].map((c, idx) => {
      const isTrump = c.suit === s.pinta.suit;
      return RoU.renderCardFaceHTML(c, {
        small: false,
        playable: isMyTurn,
        isPieza: isTrump,
        debugBadge: cardPts(c) ? `+${cardPts(c)}` : '0',
        onClickAttr: isMyTurn ? `onclick="window._briscaPlay(${idx})"` : ''
      });
    }).join('');

    const pintaHTML = s.pintaTaken
      ? `<div class="text-[10px] text-amber-300 font-bold text-center px-2 py-4 border border-dashed border-amber-400/40 rounded-lg">Triunfo:<br/>${RoU.SUIT_LABELS[s.pinta.suit]}</div>`
      : RoU.renderCardFaceHTML(s.pinta, { small: true, isPieza: true });

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        <!-- TOP AI -->
        <div class="flex justify-center">
          ${renderAISeat(s.playerCount === 4 ? 2 : 1, false)}
        </div>

        <!-- MIDDLE: Pinta/Deck + Trick Area + Side AIs -->
        <div class="flex flex-col md:flex-row items-center justify-between gap-2.5 w-full">
          ${s.playerCount === 4 ? `<div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(1, true)}</div>` : ''}

          <div class="flex-1 flex flex-col sm:flex-row items-center justify-center gap-4 w-full">
            <!-- Pinta & Deck -->
            <div class="flex flex-col items-center bg-black/30 border border-white/15 rounded-2xl p-2.5 min-w-[110px]">
              <span class="text-[10px] uppercase tracking-widest text-amber-300 font-bold mb-1">Triunfo</span>
              ${pintaHTML}
              <span class="text-[10px] text-emerald-200 font-semibold mt-1">Mazo: ${cardsLeft}</span>
            </div>

            <!-- Active Trick -->
            <div class="flex-1 flex flex-col items-center gap-2 w-full max-w-md">
              <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1 rounded-full text-center shadow">
                ${statusHTML}
              </div>
              <div class="w-full bg-black/20 border border-white/15 rounded-2xl p-3 flex items-center justify-center gap-3 min-h-[145px]">
                ${trickHTML}
              </div>
            </div>
          </div>

          ${s.playerCount === 4 ? `<div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(3, true)}</div>` : ''}
        </div>

        <!-- BOTTOM: Human Hand & Next Round -->
        <div class="flex flex-col items-center">
          <div class="flex items-center justify-center gap-2 sm:gap-3 min-h-[108px] md:min-h-[126px] mb-2">
            ${humanHandHTML}
          </div>
          <div class="w-full max-w-xl bg-black/40 border border-white/15 rounded-2xl p-2 flex items-center justify-center gap-2">
            ${s.phase === 'ROUND_OVER'
              ? `<button onclick="window._briscaNextRound()" class="btn-game px-4 py-2 rounded-xl text-xs font-bold bg-amber-400 hover:bg-amber-300 text-stone-950">Siguiente Mano →</button>`
              : `<span class="text-xs text-stone-300">As=11 • Tres=10 • Rey=4 • Caballo=3 • Sota=2</span>`
            }
          </div>
        </div>
      </div>
    `;
  }

  window._briscaPlay = (idx) => playCard(0, idx);
  window._briscaNextRound = () => startNewRound(true);

  RoU.registerGame({
    id: 'brisca',
    name: 'Brisca',
    playerModes: [2, 4],
    getPlayerCount: () => s.playerCount,
    setPlayerCount: (n) => {
      if (n !== 2 && n !== 4) return;
      s.playerCount = n;
      startNewMatch();
    },
    rulesHTML: `
      <div>
        <h3 class="text-amber-300 font-bold mb-1">1. Valor de las Cartas (120 pts en total)</h3>
        <p><strong>As = 11</strong> • <strong>Tres = 10</strong> • <strong>Rey (12) = 4</strong> • <strong>Caballo (11) = 3</strong> • <strong>Sota (10) = 2</strong> • Del 7 al 2 = 0 pts.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. Desarrollo</h3>
        <p>Se reparten 3 cartas y la siguiente queda boca arriba como <strong>Triunfo (Pinta)</strong>. No hay obligación de asistir ni matar. Gana la baza el triunfo más alto o, sin triunfos, la carta más alta del palo de salida. Tras cada baza todos roban 1 carta (empezando por el ganador).</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">3. Ganador</h3>
        <p>En 2P juegas mano a mano; en 4P juegas en parejas (<strong>Vos + IA Norte</strong> vs <strong>IA Oeste + IA Este</strong>). Quien sume <strong>61 puntos o más</strong> gana la mano.</p>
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