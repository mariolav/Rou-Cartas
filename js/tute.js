/**
 * RoU-Cartas — Tute Cabrero (js/tute.js)
 * 40-card Spanish deck (4P: 10 cards each; 3P: 39 cards without 2 de Bastos -> 13 each)
 * Features:
 *  - Strict Tute following rules (Montar, Asistir, Fallar, Pisar, Contrafallar)
 *  - Cantes: Las 40 (Rey+Caballo de Triunfo) and Las 20 (Rey+Caballo de otro palo)
 *  - 10 de últimas bonus for the last trick
 *  - Authentic Tute Cabrero scoring ("A Más y a Menos": middle players get +1 poroto; Capote gives +1 to all others)
 *  - Match ends when any player reaches 5 porotos (fewest porotos wins)
 */
(function () {
  const MAX_POROTOS = 5;
  const STRENGTH = { 1: 10, 3: 9, 12: 8, 11: 7, 10: 6, 7: 5, 6: 4, 5: 3, 4: 2, 2: 1 };
  const CARD_PTS = { 1: 11, 3: 10, 12: 4, 11: 3, 10: 2 };
  const NAMES_4P = ['Vos', 'IA Oeste', 'IA Norte', 'IA Este'];
  const NAMES_3P = ['Vos', 'IA Oeste', 'IA Este'];

  const s = {
    stageEl: null,
    playerCount: 4, // 3 or 4
    porotos: [0, 0, 0, 0],
    roundNumber: 0,
    manoIndex: 0,
    pinta: null,
    hands: [],
    roundPts: [],
    tricksWon: [],
    sungSuits: [], // per player Set of suits already sung
    pendingCantes: [], // suits the trick winner can sing right now
    trick: [], // [{ playerIdx, card }]
    turnIndex: 0,
    phase: 'PLAY', // 'PLAY' | 'TRICK_PAUSE' | 'ROUND_OVER' | 'MATCH_OVER'
    lastTrickWinner: null,
    lastSummary: null,
    aiBusy: false,
    aiTimer: null
  };

  function pName(idx) {
    return s.playerCount === 3 ? NAMES_3P[idx] : NAMES_4P[idx];
  }

  function cardPts(c) {
    return CARD_PTS[c.value] || 0;
  }

  function clearTimers() {
    clearTimeout(s.aiTimer);
    s.aiBusy = false;
  }

  function sortHandBySuit(hand) {
    hand.sort((a, b) => {
      const aTrump = a.suit === s.pinta.suit ? -1 : RoU.SUITS.indexOf(a.suit);
      const bTrump = b.suit === s.pinta.suit ? -1 : RoU.SUITS.indexOf(b.suit);
      if (aTrump !== bTrump) return aTrump - bTrump;
      return STRENGTH[b.value] - STRENGTH[a.value];
    });
  }

  /**
   * Determine if candidate beats currentBest given leadSuit and trumpSuit.
   */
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
   * Strict Tute Cabrero legal card indices for a hand given current trick.
   */
  function getLegalCardIndices(hand) {
    if (s.trick.length === 0) return hand.map((_, i) => i);

    const leadSuit = s.trick[0].card.suit;
    const trumpSuit = s.pinta.suit;

    // Find current winning card on table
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

    // 1. Must follow lead suit
    if (sameSuitIndices.length > 0) {
      // If lead suit is trump, OR no trump has cut in yet, must beat bestCard if possible
      if (leadSuit === trumpSuit || !trumpOnTable) {
        const beating = sameSuitIndices.filter(idx => STRENGTH[hand[idx].value] > STRENGTH[bestCard.value]);
        if (beating.length > 0) return beating;
      }
      return sameSuitIndices;
    }

    // 2. Void in lead suit -> must play trump (and overtrump if able)
    if (trumpIndices.length > 0) {
      if (trumpOnTable) {
        const overtrumps = trumpIndices.filter(idx => STRENGTH[hand[idx].value] > STRENGTH[bestCard.value]);
        if (overtrumps.length > 0) return overtrumps;
        // Official Tute: if you can't beat the trump already played, you may discard any card
        return hand.map((_, i) => i);
      }
      return trumpIndices;
    }

    // 3. Void in both -> any card
    return hand.map((_, i) => i);
  }

  /**
   * Return suits for which playerIdx holds Rey (12) + Caballo (11) and hasn't sung yet.
   */
  function getAvailableCantes(playerIdx) {
    const hand = s.hands[playerIdx];
    const available = [];
    for (const suit of RoU.SUITS) {
      if (s.sungSuits[playerIdx].has(suit)) continue;
      const hasRey = hand.some(c => c.suit === suit && c.value === 12);
      const hasCab = hand.some(c => c.suit === suit && c.value === 11);
      if (hasRey && hasCab) available.push(suit);
    }
    // Prioritize trump (40) first
    available.sort((a, b) => (a === s.pinta.suit ? -1 : (b === s.pinta.suit ? 1 : 0)));
    return available;
  }

  function singCante(playerIdx, suit) {
    if (!s.pendingCantes.includes(suit)) return;
    s.sungSuits[playerIdx].add(suit);
    s.pendingCantes = s.pendingCantes.filter(st => st !== suit);
    const pts = suit === s.pinta.suit ? 40 : 20;
    s.roundPts[playerIdx] += pts;
    RoU.addLog(`🎺 <strong>${pName(playerIdx)} cantó las ${pts}</strong> en ${RoU.SUIT_LABELS[suit]} (+${pts} pts)!`, playerIdx === 0 ? 'win' : 'call');
    render();
  }

  function startNewMatch() {
    clearTimers();
    s.porotos = Array(s.playerCount).fill(0);
    s.roundNumber = 0;
    s.manoIndex = 0;
    RoU.clearLog();
    RoU.hideMatchOver();
    RoU.addLog(`Nueva partida de <strong>Tute Cabrero (${s.playerCount}P)</strong> — a ${MAX_POROTOS} porotos (los del medio pierden).`, 'system');
    startNewRound(false);
  }

  function startNewRound(rotateMano = true) {
    clearTimers();
    if (rotateMano) s.manoIndex = (s.manoIndex + 1) % s.playerCount;
    s.roundNumber += 1;

    let deck = RoU.createDeck40();
    if (s.playerCount === 3) {
      // Remove 2 de Bastos so 39 cards deal evenly (13 each)
      deck = deck.filter(c => !(c.suit === 'bastos' && c.value === 2));
    }

    const cardsEach = deck.length / s.playerCount;
    s.hands = Array.from({ length: s.playerCount }, () => []);
    for (let c = 0; c < cardsEach; c++) {
      for (let p = 0; p < s.playerCount; p++) {
        s.hands[p].push(deck.pop());
      }
    }

    // Dealer's last card determines the Pinta (Triunfo)
    const dealerIdx = (s.manoIndex + s.playerCount - 1) % s.playerCount;
    s.pinta = s.hands[dealerIdx][s.hands[dealerIdx].length - 1];

    for (let p = 0; p < s.playerCount; p++) sortHandBySuit(s.hands[p]);

    s.roundPts = Array(s.playerCount).fill(0);
    s.tricksWon = Array(s.playerCount).fill(0);
    s.sungSuits = Array.from({ length: s.playerCount }, () => new Set());
    s.pendingCantes = [];
    s.trick = [];
    s.turnIndex = s.manoIndex;
    s.lastTrickWinner = null;
    s.lastSummary = null;
    s.phase = 'PLAY';

    RoU.addLog(`<strong>Mano #${s.roundNumber}</strong> — Triunfo: <strong>${RoU.SUIT_LABELS[s.pinta.suit]}</strong> (Pinta: ${RoU.cardLabel(s.pinta)}).`, 'system');
    render();
    checkTurn();
  }

  function playCard(playerIdx, cardIdx) {
    if (s.phase !== 'PLAY' || s.turnIndex !== playerIdx) return;
    const hand = s.hands[playerIdx];
    const legal = getLegalCardIndices(hand);
    if (!legal.includes(cardIdx)) return;

    s.pendingCantes = []; // Once leading, cante window closes
    const [card] = hand.splice(cardIdx, 1);
    s.trick.push({ playerIdx, card });
    RoU.addLog(`${pName(playerIdx)} jugó <strong>${RoU.cardLabel(card)}</strong>.`, playerIdx === 0 ? 'info' : 'ai');

    if (s.trick.length === s.playerCount) {
      s.phase = 'TRICK_PAUSE';
      const winner = evaluateTrickWinner(s.trick);
      const pts = s.trick.reduce((acc, e) => acc + cardPts(e.card), 0);
      const isLastTrick = s.hands.every(h => h.length === 0);
      const bonus = isLastTrick ? 10 : 0;

      s.roundPts[winner] += pts + bonus;
      s.tricksWon[winner] += 1;
      s.lastTrickWinner = winner;

      RoU.addLog(`Baza para <strong>${pName(winner)}</strong> (+${pts}${bonus ? ' + 10 últimas' : ''} pts).`, winner === 0 ? 'win' : 'ai');
      render();

      s.aiTimer = setTimeout(() => {
        s.trick = [];
        if (isLastTrick) {
          finishRound();
        } else {
          s.turnIndex = winner;
          s.phase = 'PLAY';
          s.pendingCantes = getAvailableCantes(winner);
          // AI decides whether to sing (sings if trying to go high / already has >= 25 pts)
          if (winner !== 0 && s.pendingCantes.length > 0 && s.roundPts[winner] >= 20) {
            singCante(winner, s.pendingCantes[0]);
            s.pendingCantes = [];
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
  }

  /**
   * Authentic Tute Cabrero Loser Calculation:
   * - Capote (1 player wins all tricks): all other players get +1 poroto.
   * - Among players who won >= 1 trick:
   *   - If 2 players won tricks: the lower scorer loses (+1 poroto; tie -> both lose).
   *   - If 3+ players won tricks: highest and lowest are safe; everyone strictly in the middle loses.
   *     (If top or bottom tie leaves no middle, tied players lose.)
   */
  function finishRound() {
    const active = [];
    for (let i = 0; i < s.playerCount; i++) {
      if (s.tricksWon[i] > 0) active.push({ idx: i, pts: s.roundPts[i] });
    }

    const losers = new Set();
    let ruleNote = '';

    if (active.length === 1) {
      // Capote!
      for (let i = 0; i < s.playerCount; i++) {
        if (i !== active[0].idx) losers.add(i);
      }
      ruleNote = `¡CAPOTE de ${pName(active[0].idx)}! Todos los demás suman 1 poroto.`;
    } else if (active.length === 2) {
      if (active[0].pts === active[1].pts) {
        losers.add(active[0].idx);
        losers.add(active[1].idx);
        ruleNote = 'Empate entre los únicos 2 con bazas — pierden ambos.';
      } else {
        const loser = active[0].pts < active[1].pts ? active[0].idx : active[1].idx;
        losers.add(loser);
        ruleNote = `${pName(loser)} quedó segundo con bazas (+1 poroto).`;
      }
    } else {
      const maxPts = Math.max(...active.map(a => a.pts));
      const minPts = Math.min(...active.map(a => a.pts));
      for (const a of active) {
        if (a.pts > minPts && a.pts < maxPts) losers.add(a.idx);
      }
      // Tie edge case: if everyone tied at max or min so losers is empty, tied players lose
      if (losers.size === 0) {
        const maxTies = active.filter(a => a.pts === maxPts);
        const minTies = active.filter(a => a.pts === minPts);
        if (maxTies.length > 1) maxTies.forEach(a => losers.add(a.idx));
        else if (minTies.length > 1) minTies.forEach(a => losers.add(a.idx));
      }
      const names = [...losers].map(i => pName(i)).join(', ');
      ruleNote = `Pierde(n) en el medio: ${names} (+1 poroto).`;
    }

    losers.forEach(i => { s.porotos[i] += 1; });

    s.lastSummary = {
      ruleNote,
      rows: Array.from({ length: s.playerCount }, (_, i) => ({
        idx: i,
        pts: s.roundPts[i],
        tricks: s.tricksWon[i],
        lost: losers.has(i),
        porotos: s.porotos[i]
      }))
    };

    s.phase = 'ROUND_OVER';
    RoU.addLog(`Fin Mano #${s.roundNumber}: ${ruleNote}`, losers.has(0) ? 'ai' : 'win');

    if (Math.max(...s.porotos) >= MAX_POROTOS) {
      s.phase = 'MATCH_OVER';
      const minPorotos = Math.min(...s.porotos);
      const winners = s.porotos.map((p, i) => ({ i, p })).filter(x => x.p === minPorotos);
      const humanWon = winners.some(w => w.i === 0);
      const summary = s.porotos.map((p, i) => `${pName(i)}: ${p}`).join(' • ');
      RoU.showMatchOver({
        icon: humanWon ? '🏆' : '🤖',
        title: humanWon ? '¡Ganaste el Tute Cabrero!' : `Ganó ${winners.map(w => pName(w.i)).join(' & ')}`,
        subtitle: `Porotos finales (menos es mejor): ${summary}`
      });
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
      }, 600);
    }
  }

  function runAI() {
    if (s.phase !== 'PLAY' || s.turnIndex === 0) return;
    const p = s.turnIndex;
    const hand = s.hands[p];
    const legal = getLegalCardIndices(hand);

    // Simple Cabrero strategy: if already >= 35 pts go high, otherwise try to stay low
    const goingHigh = s.roundPts[p] >= 35;
    legal.sort((a, b) => {
      const ca = hand[a];
      const cb = hand[b];
      const sa = (ca.suit === s.pinta.suit ? 20 : 0) + STRENGTH[ca.value];
      const sb = (cb.suit === s.pinta.suit ? 20 : 0) + STRENGTH[cb.value];
      return goingHigh ? (sb - sa) : (sa - sb);
    });
    playCard(p, legal[0]);
  }

  function renderScoreboard() {
    RoU.setHeaderMeta({
      manoText: `Triunfo: ${RoU.SUIT_LABELS[s.pinta.suit]}`,
      roundText: `Mano #${s.roundNumber}`
    });

    RoU.renderScoreboardMulti(
      Array.from({ length: s.playerCount }, (_, i) => ({
        name: pName(i),
        score: s.porotos[i],
        target: `/${MAX_POROTOS}p`,
        active: s.turnIndex === i && s.phase === 'PLAY',
        sub: `${s.roundPts[i]}pts`
      }))
    );
  }

  function renderAISeat(idx, mini = false) {
    const isTurn = s.turnIndex === idx && s.phase === 'PLAY';
    const cardsHTML = s.hands[idx].map(c =>
      RoU.debugMode
        ? RoU.renderCardFaceHTML(c, { small: !mini, mini, isPieza: c.suit === s.pinta.suit })
        : RoU.renderCardBackHTML(!mini, mini)
    ).join('');
    return `
      <div class="flex flex-col items-center">
        <span class="text-[10px] font-bold uppercase tracking-wider text-emerald-100 bg-black/40 px-2 py-0.5 rounded-full border ${isTurn ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10'} mb-1">
          ${pName(idx)} • ${s.roundPts[idx]} pts (${s.tricksWon[idx]}b)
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
    if (s.phase === 'TRICK_PAUSE') statusHTML = `Baza para <strong>${pName(s.lastTrickWinner)}</strong>.`;
    else if (s.phase === 'ROUND_OVER' || s.phase === 'MATCH_OVER') statusHTML = s.lastSummary ? s.lastSummary.ruleNote : 'Mano terminada.';
    else if (isMyTurn) statusHTML = 'Tu turno — las cartas iluminadas cumplen asistencia/triunfo obligatorio.';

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

    let summaryHTML = '';
    if ((s.phase === 'ROUND_OVER' || s.phase === 'MATCH_OVER') && s.lastSummary) {
      summaryHTML = `
        <div class="w-full max-w-2xl bg-stone-950/85 border border-amber-500/40 rounded-2xl p-2.5 text-xs text-stone-200 shadow-xl">
          <div class="font-bold text-amber-300 border-b border-stone-800 pb-1 mb-1.5">${s.lastSummary.ruleNote}</div>
          <div class="grid grid-cols-2 sm:grid-cols-${s.playerCount} gap-1.5">
            ${s.lastSummary.rows.map(r => `
              <div class="bg-stone-900/90 rounded-xl p-2 border ${r.lost ? 'border-rose-500/60' : 'border-emerald-500/40'}">
                <div class="font-bold ${r.lost ? 'text-rose-300' : 'text-emerald-300'}">${pName(r.idx)} ${r.lost ? '(+1 poroto)' : '(Salvo)'}</div>
                <div class="text-[10px] text-stone-400">${r.pts} pts • ${r.tricks} baza(s) • Total: ${r.porotos}/${MAX_POROTOS}</div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    const humanHandHTML = s.hands[0].map((c, idx) => {
      const canClick = isMyTurn && legalSet.has(idx);
      const dimmed = isMyTurn && !canClick ? 'opacity-45' : '';
      return RoU.renderCardFaceHTML(c, {
        small: false,
        playable: canClick,
        isPieza: c.suit === s.pinta.suit,
        extraClass: dimmed,
        debugBadge: cardPts(c) ? `+${cardPts(c)}` : null,
        onClickAttr: canClick ? `onclick="window._tutePlay(${idx})"` : ''
      });
    }).join('');

    const canteBtns = (isMyTurn && s.pendingCantes.length > 0)
      ? s.pendingCantes.map(suit => {
          const pts = suit === s.pinta.suit ? 40 : 20;
          return `<button onclick="window._tuteCante('${suit}')" class="btn-game px-3 py-1.5 rounded-xl text-xs font-bold bg-fuchsia-500 hover:bg-fuchsia-400 text-white">🎺 Cantar las ${pts} (${RoU.SUIT_LABELS[suit]})</button>`;
        }).join('')
      : '';

    const topSeat = s.playerCount === 4 ? renderAISeat(2, false) : '';
    const westSeat = renderAISeat(1, true);
    const eastSeat = renderAISeat(s.playerCount === 4 ? 3 : 2, true);

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        ${s.playerCount === 4 ? `<div class="flex justify-center">${topSeat}</div>` : '<div></div>'}

        <div class="flex flex-col md:flex-row items-center justify-between gap-2 w-full">
          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${westSeat}</div>

          <div class="flex-1 flex flex-col items-center gap-2 w-full">
            <div class="flex flex-wrap items-center justify-center gap-2">
              <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1 rounded-full text-center shadow">
                ${statusHTML}
              </div>
              <span class="text-[11px] font-bold bg-amber-950/90 border border-amber-400/50 text-amber-300 px-2.5 py-1 rounded-full">
                Triunfo: ${RoU.SUIT_LABELS[s.pinta.suit]}
              </span>
            </div>

            <div class="w-full max-w-lg bg-black/20 border border-white/15 rounded-2xl p-3 flex items-center justify-center gap-3 min-h-[125px]">
              ${trickHTML}
            </div>
            ${summaryHTML}
          </div>

          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${eastSeat}</div>
        </div>

        <div class="flex flex-col items-center">
          <div class="flex items-center justify-center -space-x-2 sm:space-x-0 sm:gap-1 flex-wrap min-h-[104px] md:min-h-[124px] mb-2">
            ${humanHandHTML}
          </div>
          <div class="w-full max-w-2xl bg-black/40 border border-white/15 rounded-2xl p-2 flex flex-wrap items-center justify-center gap-2">
            ${canteBtns}
            ${s.phase === 'ROUND_OVER'
              ? `<button onclick="window._tuteNextRound()" class="btn-game px-4 py-1.5 rounded-xl text-xs font-bold bg-amber-400 hover:bg-amber-300 text-stone-950">Siguiente Mano →</button>`
              : `<span class="text-xs text-stone-300">Tus puntos: <strong>${s.roundPts[0]}</strong> • Bazas: <strong>${s.tricksWon[0]}</strong> • Porotos: <strong>${s.porotos[0]}/${MAX_POROTOS}</strong></span>`
            }
          </div>
        </div>
      </div>
    `;
  }

  window._tutePlay = (idx) => playCard(0, idx);
  window._tuteCante = (suit) => singCante(0, suit);
  window._tuteNextRound = () => startNewRound(true);

  RoU.registerGame({
    id: 'tute',
    name: 'Tute Cabrero',
    playerModes: [3, 4],
    getPlayerCount: () => s.playerCount,
    setPlayerCount: (n) => {
      if (n !== 3 && n !== 4) return;
      s.playerCount = n;
      startNewMatch();
    },
    rulesHTML: `
      <div>
        <h3 class="text-amber-300 font-bold mb-1">1. Objetivo ("A Más y a Menos")</h3>
        <p>En Tute Cabrero (3P o 4P) debes terminar con <strong>más puntos</strong> o con <strong>menos puntos</strong> que los demás. Quienes quedan <strong>en el medio</strong> pierden la mano y suman <strong>1 poroto</strong>. Al llegar a ${MAX_POROTOS} porotos termina la partida (gana quien tenga menos).</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. Obligaciones y Cantes</h3>
        <p>Debes <strong>asistir</strong> al palo de salida y <strong>montar</strong> si puedes; si no tienes ese palo, debes <strong>fallar</strong> con triunfo. Al ganar una baza puedes cantar <strong>40</strong> (Rey+Caballo de triunfo) o <strong>20</strong> (otro palo). La última baza suma <strong>10 de últimas</strong>.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">3. Capote</h3>
        <p>Si un jugador gana todas las bazas (<strong>Capote</strong>), todos los demás suman 1 poroto.</p>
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