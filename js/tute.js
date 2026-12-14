/**
 * RoU-Cartas — Tute Cabrero (js/tute.js)
 * Based on Wikipedia Tute Cabrero rules:
 *  - 40-card Spanish deck (4P: all 40 dealt, dealer's last card is the Pinta;
 *    3P: 13 cards dealt each, 40th card stays face-up on the table as the Pinta and can be swapped with 7/4/2).
 *  - Strict following rules: Asistir, Montar, Fallar, and Pisar.
 *  - Cantes: Las 40 (Rey+Caballo of Trump), Las 20 (other suit), and ¡Tute! (4 Reyes or 4 Caballos).
 *  - "A Más y a Menos": middle players get +1 poroto; Capote gives +1 to all others (unless Capote maker sang 20/40).
 *  - Match ends when any player reaches 5 porotos (fewest porotos wins).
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
    pintaSwapped: false,
    hands: [],
    roundPts: [],
    tricksWon: [],
    sungSuits: [], // per player Set of suits already sung
    pendingCantes: [], // suits the trick winner can sing right now
    canDeclareTute: false,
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
   * Strict Tute Cabrero legal card indices (Asistir, Montar, Fallar, Pisar).
   */
  function getLegalCardIndices(hand) {
    if (s.trick.length === 0) return hand.map((_, i) => i);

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

    // 1. Must follow lead suit and montar if possible
    if (sameSuitIndices.length > 0) {
      if (leadSuit === trumpSuit || !trumpOnTable) {
        const beating = sameSuitIndices.filter(idx => STRENGTH[hand[idx].value] > STRENGTH[bestCard.value]);
        if (beating.length > 0) return beating;
      }
      return sameSuitIndices;
    }

    // 2. Void in lead suit -> must play trump and pisar if possible
    if (trumpIndices.length > 0) {
      if (trumpOnTable) {
        const overtrumps = trumpIndices.filter(idx => STRENGTH[hand[idx].value] > STRENGTH[bestCard.value]);
        if (overtrumps.length > 0) return overtrumps;
        return hand.map((_, i) => i);
      }
      return trumpIndices;
    }

    return hand.map((_, i) => i);
  }

  /* ---- 3P Pinta Swap (Wikipedia Rule: 7 -> 4 -> 2) ---- */
  function getPintaSwapIndex(playerIdx) {
    if (s.playerCount !== 3 || s.pintaSwapped) return -1;
    const trump = s.pinta.suit;
    const pVal = s.pinta.value;
    // Higher than 7 (As=1, 3, 12, 11, 10) -> swap with 7 of trump
    if ([1, 3, 12, 11, 10].includes(pVal)) {
      return s.hands[playerIdx].findIndex(c => c.suit === trump && c.value === 7);
    }
    // 7, 6, or 5 -> swap with 4 of trump
    if ([7, 6, 5].includes(pVal)) {
      return s.hands[playerIdx].findIndex(c => c.suit === trump && c.value === 4);
    }
    // 4 -> swap with 2 of trump
    if (pVal === 4) {
      return s.hands[playerIdx].findIndex(c => c.suit === trump && c.value === 2);
    }
    return -1;
  }

  function swapPinta(playerIdx) {
    if (s.phase !== 'PLAY' || s.turnIndex !== playerIdx) return;
    const idx = getPintaSwapIndex(playerIdx);
    if (idx < 0) return;

    const hand = s.hands[playerIdx];
    const oldPinta = s.pinta;
    const swappedCard = { ...hand[idx] };
    hand[idx] = oldPinta;
    s.pinta = swappedCard;
    s.pintaSwapped = true;
    sortHandBySuit(hand);

    RoU.addLog(`🔄 ${pName(playerIdx)} cambió el <strong>${RoU.cardLabel(swappedCard)}</strong> por la pinta (<strong>${RoU.cardLabel(oldPinta)}</strong>).`, playerIdx === 0 ? 'win' : 'call');
    render();
  }

  /* ---- Cantes (Las 40, Las 20, ¡Tute!) ---- */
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

  function checkCanTute(playerIdx) {
    // Per Wikipedia: cannot sing Tute if player already sang las 20 or las 40
    if (s.sungSuits[playerIdx].size > 0) return false;
    const hand = s.hands[playerIdx];
    const reyes = hand.filter(c => c.value === 12).length;
    const caballos = hand.filter(c => c.value === 11).length;
    return reyes === 4 || caballos === 4;
  }

  function singCante(playerIdx, suit) {
    if (!s.pendingCantes.includes(suit)) return;
    s.sungSuits[playerIdx].add(suit);
    s.pendingCantes = s.pendingCantes.filter(st => st !== suit);
    s.canDeclareTute = false;
    const pts = suit === s.pinta.suit ? 40 : 20;
    s.roundPts[playerIdx] += pts;
    RoU.addLog(`🎺 <strong>${pName(playerIdx)} cantó las ${pts}</strong> en ${RoU.SUIT_LABELS[suit]} (+${pts} pts)!`, playerIdx === 0 ? 'win' : 'call');
    render();
  }

  function declareTute(playerIdx) {
    if (!s.canDeclareTute || s.turnIndex !== playerIdx) return;
    const losers = [];
    for (let i = 0; i < s.playerCount; i++) {
      if (i !== playerIdx) {
        s.porotos[i] += 1;
        losers.push(i);
      }
    }
    const ruleNote = `👑 ¡TUTE de ${pName(playerIdx)}! Todos los rivales suman 1 poroto.`;
    s.lastSummary = {
      ruleNote,
      rows: Array.from({ length: s.playerCount }, (_, i) => ({
        idx: i,
        pts: s.roundPts[i],
        tricks: s.tricksWon[i],
        lost: losers.includes(i),
        porotos: s.porotos[i]
      }))
    };
    s.phase = 'ROUND_OVER';
    RoU.addLog(ruleNote, playerIdx === 0 ? 'win' : 'ai');
    checkMatchEnd();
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

    const deck = RoU.createDeck40();
    s.hands = Array.from({ length: s.playerCount }, () => []);
    s.pintaSwapped = false;

    if (s.playerCount === 3) {
      // Deal 13 cards each; 40th card remains face-up on table as the Pinta
      for (let c = 0; c < 13; c++) {
        for (let p = 0; p < 3; p++) {
          s.hands[p].push(deck.pop());
        }
      }
      s.pinta = deck.pop();
    } else {
      // 4P: Deal all 40 cards (10 each); dealer's last card is the Pinta
      for (let c = 0; c < 10; c++) {
        for (let p = 0; p < 4; p++) {
          s.hands[p].push(deck.pop());
        }
      }
      const dealerIdx = (s.manoIndex + 3) % 4;
      s.pinta = s.hands[dealerIdx][s.hands[dealerIdx].length - 1];
    }

    for (let p = 0; p < s.playerCount; p++) sortHandBySuit(s.hands[p]);

    s.roundPts = Array(s.playerCount).fill(0);
    s.tricksWon = Array(s.playerCount).fill(0);
    s.sungSuits = Array.from({ length: s.playerCount }, () => new Set());
    s.pendingCantes = [];
    s.canDeclareTute = false;
    s.trick = [];
    s.turnIndex = s.manoIndex;
    s.lastTrickWinner = null;
    s.lastSummary = null;
    s.phase = 'PLAY';

    RoU.addLog(`<strong>Mano #${s.roundNumber}</strong> — Pinta: <strong>${RoU.cardLabel(s.pinta)}</strong> (Triunfo: <strong>${RoU.SUIT_LABELS[s.pinta.suit]}</strong>).`, 'system');
    render();
    checkTurn();
  }

  function playCard(playerIdx, cardIdx) {
    if (s.phase !== 'PLAY' || s.turnIndex !== playerIdx) return;
    const hand = s.hands[playerIdx];
    const legal = getLegalCardIndices(hand);
    if (!legal.includes(cardIdx)) return;

    s.pendingCantes = [];
    s.canDeclareTute = false;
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
          s.canDeclareTute = checkCanTute(winner);

          if (winner !== 0) {
            if (getPintaSwapIndex(winner) >= 0) {
              swapPinta(winner);
              s.pendingCantes = getAvailableCantes(winner);
              s.canDeclareTute = checkCanTute(winner);
            }
            if (s.canDeclareTute) {
              return declareTute(winner);
            }
            if (s.pendingCantes.length > 0 && s.roundPts[winner] >= 20) {
              singCante(winner, s.pendingCantes[0]);
              s.pendingCantes = [];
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
  }

  /**
   * Tute Cabrero Loser Calculation (Wikipedia):
   * - Capote (1 player wins all tricks): all rivals get +1 poroto, EXCEPT if the Capote maker
   *   previously sang las 20 or las 40—in that case the Capote maker loses and gets +1 poroto!
   * - Otherwise, among players with >= 1 trick, highest ("a más") and lowest ("a menos") are safe;
   *   players in the middle get +1 poroto.
   */
  function finishRound() {
    const active = [];
    for (let i = 0; i < s.playerCount; i++) {
      if (s.tricksWon[i] > 0) active.push({ idx: i, pts: s.roundPts[i] });
    }

    const losers = new Set();
    let ruleNote = '';

    if (active.length === 1) {
      const capoteMaker = active[0].idx;
      if (s.sungSuits[capoteMaker].size > 0) {
        losers.add(capoteMaker);
        ruleNote = `¡${pName(capoteMaker)} hizo Capote habiendo cantado! Pierde la mano (+1 poroto).`;
      } else {
        for (let i = 0; i < s.playerCount; i++) {
          if (i !== capoteMaker) losers.add(i);
        }
        ruleNote = `¡CAPOTE de ${pName(capoteMaker)}! Todos los demás suman 1 poroto.`;
      }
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
    checkMatchEnd();
    render();
  }

  function checkMatchEnd() {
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
      const gridCols = s.playerCount === 3 ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-4';
      summaryHTML = `
        <div class="w-full max-w-2xl bg-stone-950/85 border border-amber-500/40 rounded-2xl p-2.5 text-xs text-stone-200 shadow-xl">
          <div class="font-bold text-amber-300 border-b border-stone-800 pb-1 mb-1.5">${s.lastSummary.ruleNote}</div>
          <div class="grid ${gridCols} gap-1.5">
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

    const actionBtns = [];
    if (isMyTurn) {
      if (getPintaSwapIndex(0) >= 0) {
        actionBtns.push(`<button onclick="window._tuteSwapPinta()" class="btn-game px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-400 hover:bg-emerald-300 text-stone-950">🔄 Cambiar Pinta</button>`);
      }
      if (s.canDeclareTute) {
        actionBtns.push(`<button onclick="window._tuteDeclareTute()" class="btn-game px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-400 hover:bg-amber-300 text-stone-950 animate-pulse">👑 ¡Cantar TUTE!</button>`);
      }
      for (const suit of s.pendingCantes) {
        const pts = suit === s.pinta.suit ? 40 : 20;
        actionBtns.push(`<button onclick="window._tuteCante('${suit}')" class="btn-game px-3 py-1.5 rounded-xl text-xs font-bold bg-fuchsia-500 hover:bg-fuchsia-400 text-white">🎺 Cantar las ${pts} (${RoU.SUIT_LABELS[suit]})</button>`);
      }
    }

    const pintaBoxHTML = `
      <div class="flex flex-col items-center bg-black/30 border border-white/15 rounded-2xl p-2 min-w-[98px]">
        <span class="text-[10px] uppercase tracking-widest text-amber-300 font-bold mb-1">Pinta</span>
        ${RoU.renderCardFaceHTML(s.pinta, { small: true, isPieza: true })}
        <span class="text-[10px] text-emerald-200 font-semibold mt-1">${RoU.SUIT_LABELS[s.pinta.suit]}</span>
        <span class="text-[9px] text-stone-400">${s.playerCount === 3 ? 'Carta 40 (Mesa)' : 'Última dador'}</span>
      </div>
    `;

    const topSeat = s.playerCount === 4 ? renderAISeat(2, false) : '';
    const westSeat = renderAISeat(1, true);
    const eastSeat = renderAISeat(s.playerCount === 4 ? 3 : 2, true);

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        ${s.playerCount === 4 ? `<div class="flex justify-center">${topSeat}</div>` : '<div></div>'}

        <div class="flex flex-col md:flex-row items-center justify-between gap-2 w-full">
          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${westSeat}</div>

          <div class="flex-1 flex flex-col sm:flex-row items-center justify-center gap-3 w-full">
            ${pintaBoxHTML}

            <div class="flex-1 flex flex-col items-center gap-2 w-full max-w-md">
              <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1 rounded-full text-center shadow">
                ${statusHTML}
              </div>

              <div class="w-full bg-black/20 border border-white/15 rounded-2xl p-3 flex items-center justify-center gap-3 min-h-[125px]">
                ${trickHTML}
              </div>
              ${summaryHTML}
            </div>
          </div>

          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${eastSeat}</div>
        </div>

        <div class="flex flex-col items-center">
          <div class="flex items-center justify-center -space-x-2 sm:space-x-0 sm:gap-1 flex-wrap min-h-[104px] md:min-h-[124px] mb-2">
            ${humanHandHTML}
          </div>
          <div class="w-full max-w-2xl bg-black/40 border border-white/15 rounded-2xl p-2 flex flex-wrap items-center justify-center gap-2">
            ${actionBtns.join('')}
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
  window._tuteDeclareTute = () => declareTute(0);
  window._tuteSwapPinta = () => swapPinta(0);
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
        <h3 class="text-amber-300 font-bold mb-1">1. Pinta y Objetivo ("A Más y a Menos")</h3>
        <p>En 3P se reparten 13 cartas y la 40ª queda como <strong>Pinta</strong> en mesa (cambiable por el 7, 4 o 2 de triunfo); en 4P se reparten las 40 y la última del dador pinta triunfo. Quienes quedan <strong>en el medio</strong> suman <strong>1 poroto</strong>; al llegar a ${MAX_POROTOS} porotos pierde quien más tenga.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. Obligaciones y Cantes</h3>
        <p>Debes <strong>asistir</strong> al palo de salida y <strong>montar</strong> si puedes; si no tienes ese palo, debes <strong>fallar</strong> con triunfo (y <strong>pisar</strong> si ya hay triunfo). Al ganar una baza puedes cantar <strong>40</strong> (Rey+Caballo de triunfo), <strong>20</strong> (otro palo) o <strong>¡Tute!</strong> (4 Reyes o 4 Caballos).</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">3. Capote</h3>
        <p>Quien gane todas las bazas hace <strong>Capote</strong> y todos los rivales suman 1 poroto (salvo que hubiera cantado 20 o 40, en cuyo caso pierde el que hizo Capote).</p>
      </div>
    `,
    mount: (stageEl) => {
      try {
        s.stageEl = stageEl;
        startNewMatch();
      } catch (err) {
        console.error('Error mounting Tute Cabrero:', err);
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