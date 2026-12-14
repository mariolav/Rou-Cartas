/**
 * RoU-Cartas — Culo Sucio (js/culosucio.js)
 * 37-card Spanish deck (40-card deck minus 3 Aces, leaving only the As de Oros as the Culo Sucio!)
 * 3P or 4P:
 *  - Pairs of the same number are discarded automatically.
 *  - On your turn, pick 1 hidden card from the next active player's hand.
 *  - Players who run out of cards are safe; the last player left holding the As de Oros is the ¡Culo Sucio!
 */
(function () {
  const NAMES_4P = ['Vos', 'IA Oeste', 'IA Norte', 'IA Este'];
  const NAMES_3P = ['Vos', 'IA Oeste', 'IA Este'];

  const s = {
    stageEl: null,
    playerCount: 4, // 3 or 4
    culoCount: [0, 0, 0, 0], // times each player was Culo Sucio
    roundNumber: 0,
    hands: [],
    discardedPairs: [], // last discarded pair for visual feedback
    turnIndex: 0,
    phase: 'PLAY', // 'PLAY' | 'ROUND_OVER'
    loserIdx: null,
    lastEventText: '',
    aiBusy: false,
    aiTimer: null
  };

  function pName(idx) {
    return s.playerCount === 3 ? NAMES_3P[idx] : NAMES_4P[idx];
  }

  function clearTimers() {
    clearTimeout(s.aiTimer);
    s.aiBusy = false;
  }

  function getActivePlayers() {
    const list = [];
    for (let i = 0; i < s.playerCount; i++) {
      if (s.hands[i].length > 0) list.push(i);
    }
    return list;
  }

  function getNextActive(fromIdx) {
    for (let step = 1; step <= s.playerCount; step++) {
      const idx = (fromIdx + step) % s.playerCount;
      if (s.hands[idx].length > 0) return idx;
    }
    return fromIdx;
  }

  /**
   * Remove all pairs of equal value from a hand; return array of removed pairs.
   */
  function stripPairs(playerIdx) {
    const hand = s.hands[playerIdx];
    const byVal = new Map();
    for (const c of hand) {
      if (!byVal.has(c.value)) byVal.set(c.value, []);
      byVal.get(c.value).push(c);
    }
    const kept = [];
    const removed = [];
    for (const [, cards] of byVal.entries()) {
      while (cards.length >= 2) {
        removed.push([cards.pop(), cards.pop()]);
      }
      if (cards.length === 1) kept.push(cards[0]);
    }
    s.hands[playerIdx] = RoU.shuffle(kept);
    return removed;
  }

  function startNewMatch() {
    clearTimers();
    s.culoCount = Array(s.playerCount).fill(0);
    s.roundNumber = 0;
    RoU.clearLog();
    RoU.hideMatchOver();
    RoU.addLog(`Nueva partida de <strong>Culo Sucio (${s.playerCount}P)</strong> — ¡evita quedarte con el As de Oros!`, 'system');
    startNewRound();
  }

  function startNewRound() {
    clearTimers();
    s.roundNumber += 1;

    // 40-card deck minus 3 Aces -> only As de Oros remains unmatched (37 cards)
    const deck = RoU.createDeck40().filter(c => !(c.value === 1 && c.suit !== 'oros'));
    s.hands = Array.from({ length: s.playerCount }, () => []);
    let p = 0;
    while (deck.length > 0) {
      s.hands[p].push(deck.pop());
      p = (p + 1) % s.playerCount;
    }

    // Auto-discard initial pairs
    let totalPairs = 0;
    for (let i = 0; i < s.playerCount; i++) {
      const pairs = stripPairs(i);
      totalPairs += pairs.length;
    }

    s.discardedPairs = [];
    s.loserIdx = null;
    s.phase = 'PLAY';
    s.turnIndex = getActivePlayers()[0] ?? 0;
    s.lastEventText = `Se descartaron ${totalPairs} pares iniciales. ¡Empieza ${pName(s.turnIndex)}!`;

    RoU.addLog(`<strong>Ronda #${s.roundNumber}</strong> — Se limpiaron ${totalPairs} pares iniciales.`, 'system');
    checkEndOrAdvance();
  }

  function pickCardFromTarget(pickerIdx, targetCardIdx) {
    if (s.phase !== 'PLAY' || s.turnIndex !== pickerIdx) return;
    const targetIdx = getNextActive(pickerIdx);
    if (targetIdx === pickerIdx) return;

    const targetHand = s.hands[targetIdx];
    if (targetCardIdx < 0 || targetCardIdx >= targetHand.length) return;

    const [taken] = targetHand.splice(targetCardIdx, 1);
    s.hands[pickerIdx].push(taken);

    const formed = stripPairs(pickerIdx);
    if (formed.length > 0) {
      s.discardedPairs = formed[0];
      s.lastEventText = `${pName(pickerIdx)} robó a ${pName(targetIdx)} y formó par de ${formed[0][0].value}s.`;
      RoU.addLog(`${pName(pickerIdx)} robó una carta a ${pName(targetIdx)} y bajó par de <strong>${formed[0][0].value}</strong>.`, pickerIdx === 0 ? 'win' : 'ai');
    } else {
      s.discardedPairs = [];
      s.lastEventText = `${pName(pickerIdx)} robó una carta a ${pName(targetIdx)} (sin par).`;
      RoU.addLog(`${pName(pickerIdx)} robó una carta a ${pName(targetIdx)}.`, pickerIdx === 0 ? 'info' : 'ai');
    }

    if (s.hands[targetIdx].length === 0) {
      RoU.addLog(`✅ <strong>${pName(targetIdx)}</strong> se salvó (sin cartas).`, 'win');
    }
    if (s.hands[pickerIdx].length === 0) {
      RoU.addLog(`✅ <strong>${pName(pickerIdx)}</strong> se salvó (sin cartas).`, 'win');
    }

    s.turnIndex = getNextActive(pickerIdx);
    checkEndOrAdvance();
  }

  function checkEndOrAdvance() {
    const active = getActivePlayers();
    if (active.length <= 1) {
      s.phase = 'ROUND_OVER';
      s.loserIdx = active.length === 1 ? active[0] : 0;
      s.culoCount[s.loserIdx] += 1;
      s.lastEventText = `🍑 ¡${pName(s.loserIdx)} quedó con el As de Oros (Culo Sucio)!`;
      RoU.addLog(`🍑 <strong>${pName(s.loserIdx)} es el Culo Sucio</strong> de la Ronda #${s.roundNumber}!`, s.loserIdx === 0 ? 'ai' : 'win');
      render();
      return;
    }
    render();
    checkTurn();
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
    const targetIdx = getNextActive(p);
    const targetHand = s.hands[targetIdx];
    if (targetHand.length === 0) return checkEndOrAdvance();
    const randIdx = Math.floor(Math.random() * targetHand.length);
    pickCardFromTarget(p, randIdx);
  }

  function renderScoreboard() {
    RoU.setHeaderMeta({
      manoText: s.phase === 'PLAY' ? `Turno: ${pName(s.turnIndex)}` : 'Ronda terminada',
      roundText: `Ronda #${s.roundNumber}`
    });

    RoU.renderScoreboardMulti(
      Array.from({ length: s.playerCount }, (_, i) => ({
        name: pName(i),
        score: s.hands[i].length,
        target: 'c',
        active: s.turnIndex === i && s.phase === 'PLAY',
        sub: `${s.culoCount[i]}🍑`
      }))
    );
  }

  function renderAISeat(idx, mini = false) {
    const isTurn = s.turnIndex === idx && s.phase === 'PLAY';
    const isMyTarget = s.phase === 'PLAY' && s.turnIndex === 0 && getNextActive(0) === idx;
    const hand = s.hands[idx];

    let cardsHTML = '';
    if (hand.length === 0) {
      cardsHTML = `<span class="text-[11px] font-bold text-emerald-300 bg-emerald-950/70 px-2.5 py-1 rounded-full border border-emerald-500/40">¡A salvo!</span>`;
    } else {
      cardsHTML = hand.map((c, cIdx) => {
        const clickAttr = isMyTarget ? `onclick="window._csPick(${cIdx})"` : '';
        const highlight = isMyTarget ? 'playable ring-2 ring-amber-400/90' : '';
        if (RoU.debugMode || s.phase === 'ROUND_OVER') {
          return RoU.renderCardFaceHTML(c, {
            small: !mini,
            mini,
            playable: isMyTarget,
            isPieza: c.value === 1 && c.suit === 'oros',
            extraClass: highlight,
            onClickAttr: clickAttr
          });
        }
        return RoU.renderCardBackHTML(!mini, mini, highlight, clickAttr);
      }).join('');
    }

    return `
      <div class="flex flex-col items-center">
        <span class="text-[10px] font-bold uppercase tracking-wider text-emerald-100 bg-black/40 px-2 py-0.5 rounded-full border ${isMyTarget ? 'border-amber-400 bg-amber-950/70 text-amber-200 animate-pulse' : (isTurn ? 'border-amber-400 ring-1 ring-amber-400' : 'border-white/10')} mb-1">
          ${pName(idx)} • ${hand.length}c ${isMyTarget ? '← ¡ROBA AQUÍ!' : ''}
        </span>
        <div class="flex items-center justify-center ${mini && !isMyTarget ? '-space-x-3' : 'gap-1'} flex-wrap min-h-[60px]">${cardsHTML}</div>
      </div>
    `;
  }

  function render() {
    if (!s.stageEl) return;
    renderScoreboard();

    const isMyTurn = s.phase === 'PLAY' && s.turnIndex === 0;
    const myTarget = isMyTurn ? getNextActive(0) : null;

    let statusHTML = s.lastEventText;
    if (isMyTurn && myTarget !== null) {
      statusHTML = `Tu turno — haz clic en una carta boca abajo de <strong>${pName(myTarget)}</strong> para robar.`;
    }

    const centerVisual = s.phase === 'ROUND_OVER' && s.loserIdx !== null
      ? `
        <div class="flex flex-col items-center gap-1.5">
          <div class="text-2xl">🍑</div>
          <div class="text-sm font-bold text-amber-300">¡${pName(s.loserIdx)} es el Culo Sucio!</div>
          <div class="text-[11px] text-stone-300">Se quedó con el As de Oros</div>
        </div>
      `
      : (s.discardedPairs.length === 2
          ? `
            <div class="flex flex-col items-center gap-1">
              <span class="text-[10px] uppercase tracking-wider text-emerald-300 font-bold">Último par descartado</span>
              <div class="flex items-center gap-2">
                ${s.discardedPairs.map(c => RoU.renderCardFaceHTML(c, { small: true })).join('')}
              </div>
            </div>
          `
          : `<div class="text-xs text-emerald-200/80 italic py-4">${s.lastEventText}</div>`);

    const humanHandHTML = s.hands[0].length > 0
      ? s.hands[0].map(c =>
          RoU.renderCardFaceHTML(c, {
            small: false,
            isPieza: c.value === 1 && c.suit === 'oros'
          })
        ).join('')
      : `<div class="text-sm font-bold text-emerald-300 bg-emerald-950/70 border border-emerald-500/40 px-4 py-2 rounded-xl">✅ ¡Te quedaste sin cartas! Estás a salvo.</div>`;

    s.stageEl.innerHTML = `
      <div class="flex-1 min-h-0 flex flex-col justify-between gap-2">
        ${s.playerCount === 4 ? `<div class="flex justify-center">${renderAISeat(2, false)}</div>` : '<div></div>'}

        <div class="flex flex-col md:flex-row items-center justify-between gap-2 w-full">
          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(1, true)}</div>

          <div class="flex-1 flex flex-col items-center gap-2 w-full">
            <div class="bg-black/50 border border-white/20 text-emerald-100 text-xs sm:text-sm font-medium px-3.5 py-1 rounded-full text-center shadow">
              ${statusHTML}
            </div>
            <div class="w-full max-w-md bg-black/25 border border-white/15 rounded-2xl p-3 flex items-center justify-center min-h-[125px]">
              ${centerVisual}
            </div>
          </div>

          <div class="bg-black/20 border border-white/10 rounded-2xl p-2">${renderAISeat(s.playerCount === 4 ? 3 : 2, true)}</div>
        </div>

        <div class="flex flex-col items-center">
          <div class="flex items-center gap-2 mb-1.5">
            <span class="text-[11px] font-semibold bg-black/35 text-emerald-100 px-2.5 py-0.5 rounded-full border border-white/10">Tu Mano (${s.hands[0].length})</span>
            ${s.hands[0].some(c => c.value === 1 && c.suit === 'oros')
              ? `<span class="text-[11px] font-bold bg-rose-950/90 text-rose-300 border border-rose-500/50 px-2.5 py-0.5 rounded-full">⚠️ Tienes el As de Oros</span>`
              : ''}
          </div>
          <div class="flex items-center justify-center gap-1.5 sm:gap-2 flex-wrap min-h-[108px] md:min-h-[126px] mb-2">
            ${humanHandHTML}
          </div>
          <div class="w-full max-w-xl bg-black/40 border border-white/15 rounded-2xl p-2 flex items-center justify-center gap-2">
            ${s.phase === 'ROUND_OVER'
              ? `<button onclick="window._csNextRound()" class="btn-game px-4 py-1.5 rounded-xl text-xs font-bold bg-amber-400 hover:bg-amber-300 text-stone-950">Siguiente Ronda →</button>`
              : `<span class="text-xs text-stone-300">Los pares del mismo número se descartan automáticamente.</span>`
            }
          </div>
        </div>
      </div>
    `;
  }

  window._csPick = (idx) => pickCardFromTarget(0, idx);
  window._csNextRound = () => startNewRound();

  RoU.registerGame({
    id: 'culosucio',
    name: 'Culo Sucio',
    playerModes: [3, 4],
    getPlayerCount: () => s.playerCount,
    setPlayerCount: (n) => {
      if (n !== 3 && n !== 4) return;
      s.playerCount = n;
      startNewMatch();
    },
    rulesHTML: `
      <div>
        <h3 class="text-amber-300 font-bold mb-1">1. La Carta Maldita</h3>
        <p>Se quitan tres Ases de la baraja de 40 cartas, dejando únicamente el <strong>As de Oros</strong> sin pareja (37 cartas en total).</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">2. Cómo se juega</h3>
        <p>Todos los pares del mismo número se descartan automáticamente. En tu turno eliges una carta boca abajo de la mano del siguiente jugador activo. Si formas par, se descarta al instante.</p>
      </div>
      <div>
        <h3 class="text-amber-300 font-bold mb-1">3. El Culo Sucio</h3>
        <p>Quien se queda sin cartas sale a salvo. El último jugador que queda con el <strong>As de Oros</strong> en la mano es el <strong>¡Culo Sucio!</strong></p>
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