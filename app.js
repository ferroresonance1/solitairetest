'use strict';

/* ---------- Constants ---------- */
const SUITS = ['♠', '♥', '♦', '♣']; // spades, hearts, diamonds, clubs
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const STORAGE_KEY = 'solitaire-pwa-v1';
const RED_SUITS = new Set([1, 2]); // hearts, diamonds

/* ---------- State ---------- */
let stock = [];            // face-down cards
let waste = [];            // face-up cards; top = last element
let foundations = [[], [], [], []]; // by slot; suit determined by first card
let tableau = Array.from({ length: 7 }, () => []);
let drawMode = 1;          // 1 or 3
let history = [];          // snapshots (piles + moves + score)
let initialSnapshot = null; // snapshot of the current deal, for Reset
let selected = null;       // {type:'waste'} | {type:'tableau', pile, index}
let moves = 0;
let score = 0;
let bestScore = 0;
try { bestScore = Number(localStorage.getItem('solitaire-best-score')) || 0; } catch { /* default 0 */ }
let won = false;
let autoCompleting = false;
let elapsed = 0;           // seconds
let timerId = null;
let timerRunning = false;

/* ---------- Helpers ---------- */
const $ = (id) => document.getElementById(id);
const clone = (v) => JSON.parse(JSON.stringify(v));
const isRed = (card) => RED_SUITS.has(card.suit);
const rankLabel = (card) => RANKS[card.rank - 1];
const cardName = (card) => `${rankLabel(card)} of ${['Spades', 'Hearts', 'Diamonds', 'Clubs'][card.suit]}`;

function makeDeck() {
  const deck = [];
  for (let suit = 0; suit < 4; suit++) {
    for (let rank = 1; rank <= 13; rank++) {
      deck.push({ id: `${suit}-${rank}`, suit, rank, faceUp: false });
    }
  }
  return deck;
}

function shuffle(deck) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function snapshot() {
  return {
    stock: clone(stock),
    waste: clone(waste),
    foundations: clone(foundations),
    tableau: clone(tableau),
    moves,
    score,
  };
}

function restoreSnapshot(snap) {
  stock = clone(snap.stock);
  waste = clone(snap.waste);
  foundations = clone(snap.foundations);
  tableau = clone(snap.tableau);
  moves = snap.moves;
  score = snap.score;
  selected = null;
  won = foundations.flat().length === 52;
}

function pushHistory() {
  history.push(snapshot());
  if (history.length > 200) history.shift();
}

/** Reveal the top card of a tableau pile after a card leaves it. Returns true if revealed. */
function flipTopIfNeeded(pileIndex) {
  const pile = tableau[pileIndex];
  if (pile.length && !pile[pile.length - 1].faceUp) {
    pile[pile.length - 1].faceUp = true;
    score += 5;
    return true;
  }
  return false;
}

/* ---------- Rules ---------- */
function foundationIndexFor(card) {
  for (let i = 0; i < 4; i++) {
    const pile = foundations[i];
    if (!pile.length) {
      if (card.rank === 1) return i;
    } else {
      const top = pile[pile.length - 1];
      if (top.suit === card.suit && card.rank === top.rank + 1) return i;
    }
  }
  return -1;
}

function canPlaceOnFoundation(card, foundationIndex) {
  const pile = foundations[foundationIndex];
  if (!pile.length) return card.rank === 1;
  const top = pile[pile.length - 1];
  return top.suit === card.suit && card.rank === top.rank + 1;
}

function canPlaceOnTableau(card, pileIndex) {
  const pile = tableau[pileIndex];
  if (!pile.length) return card.rank === 13; // Kings only
  const top = pile[pile.length - 1];
  return top.faceUp && card.rank === top.rank - 1 && isRed(card) !== isRed(top);
}

/** A run from `index` to the end of a pile must be face-up and descending, alternating colours. */
function isValidSequence(pile, index) {
  for (let i = index; i < pile.length; i++) {
    if (!pile[i].faceUp) return false;
    if (i > index) {
      const above = pile[i - 1];
      if (pile[i].rank !== above.rank - 1 || isRed(pile[i]) === isRed(above)) return false;
    }
  }
  return true;
}

/* ---------- Sound effects (Web Audio, no audio files needed) ---------- */
let soundOn = true;
try { soundOn = localStorage.getItem('solitaire-sound') !== 'off'; } catch { /* default on */ }
let audioCtx = null;

function ensureAudio() {
  if (!soundOn) return false;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return !!audioCtx;
  } catch { return false; }
}

function tone(freq, duration, { type = 'sine', gain = 0.12, delay = 0, freqEnd = null } = {}) {
  if (!ensureAudio()) return;
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, t0 + duration);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(g).connect(audioCtx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.05);
}

function noiseBurst(duration, { delay = 0, filterFreq = 2500, gain = 0.08 } = {}) {
  if (!ensureAudio()) return;
  const t0 = audioCtx.currentTime + delay;
  const len = Math.max(1, Math.floor(audioCtx.sampleRate * duration));
  const buffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = audioCtx.createBufferSource();
  src.buffer = buffer;
  const filter = audioCtx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(filterFreq, t0);
  filter.frequency.exponentialRampToValueAtTime(Math.max(200, filterFreq / 3), t0 + duration);
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  src.connect(filter).connect(g).connect(audioCtx.destination);
  src.start(t0);
}

const sounds = {
  click() { tone(700, 0.06, { type: 'triangle', gain: 0.08, freqEnd: 500 }); },
  select() { tone(620, 0.07, { type: 'triangle', gain: 0.09, freqEnd: 840 }); },
  flip() { noiseBurst(0.09, { filterFreq: 2800, gain: 0.1 }); },
  place() { tone(260, 0.09, { type: 'sine', gain: 0.14, freqEnd: 170 }); noiseBurst(0.04, { filterFreq: 1800, gain: 0.05 }); },
  foundation() {
    tone(880, 0.12, { gain: 0.12 });
    tone(1318, 0.16, { gain: 0.11, delay: 0.07 });
  },
  invalid() { tone(150, 0.14, { type: 'square', gain: 0.06, freqEnd: 110 }); },
  draw() { noiseBurst(0.08, { filterFreq: 2400, gain: 0.1 }); tone(300, 0.07, { type: 'triangle', gain: 0.05, freqEnd: 420 }); },
  redeal() { for (let i = 0; i < 4; i++) noiseBurst(0.06, { delay: i * 0.07, filterFreq: 2600, gain: 0.08 }); },
  deal() { for (let i = 0; i < 6; i++) noiseBurst(0.06, { delay: i * 0.05, filterFreq: 2600, gain: 0.07 }); },
  undo() { tone(420, 0.1, { type: 'triangle', gain: 0.09, freqEnd: 640 }); },
  win() {
    [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, { gain: 0.12, delay: i * 0.1 }));
    tone(1319, 0.4, { gain: 0.1, delay: 0.45 });
  },
};

function updateSoundButton() {
  const btn = $('soundBtn');
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(soundOn));
  btn.textContent = soundOn ? '🔊 Sound' : '🔇 Sound';
}

function toggleSound() {
  soundOn = !soundOn;
  try { localStorage.setItem('solitaire-sound', soundOn ? 'on' : 'off'); } catch { /* ignore */ }
  updateSoundButton();
  if (soundOn) sounds.click(); // confirm the sound is back on
}

/* ---------- Moves (all go through here so undo/score/timer stay consistent) ---------- */
function moveWasteToFoundation(fIndex) {
  const card = waste[waste.length - 1];
  if (!card || !canPlaceOnFoundation(card, fIndex)) return false;
  pushHistory();
  waste.pop();
  foundations[fIndex].push(card);
  moves++; score += 15;
  afterMove('foundation');
  return true;
}

function moveWasteToTableau(pileIndex) {
  const card = waste[waste.length - 1];
  if (!card || !canPlaceOnTableau(card, pileIndex)) return false;
  pushHistory();
  waste.pop();
  card.faceUp = true;
  tableau[pileIndex].push(card);
  moves++; score += 5;
  afterMove('tableau');
  return true;
}

function moveTableauToFoundation(pileIndex, fIndex) {
  const pile = tableau[pileIndex];
  const card = pile[pile.length - 1];
  if (!card || !card.faceUp || !canPlaceOnFoundation(card, fIndex)) return false;
  pushHistory();
  pile.pop();
  foundations[fIndex].push(card);
  moves++; score += 15;
  const flipped = flipTopIfNeeded(pileIndex);
  afterMove('foundation', flipped);
  return true;
}

function moveTableauToTableau(fromPile, index, toPile) {
  if (fromPile === toPile) return false;
  const pile = tableau[fromPile];
  if (index < 0 || index >= pile.length || !isValidSequence(pile, index)) return false;
  const moving = pile.slice(index);
  if (!canPlaceOnTableau(moving[0], toPile)) return false;
  pushHistory();
  pile.splice(index);
  moving.forEach((c) => { c.faceUp = true; });
  tableau[toPile].push(...moving);
  moves++; score += 5;
  const flipped = flipTopIfNeeded(fromPile);
  afterMove('tableau', flipped);
  return true;
}

function moveFoundationToTableau(fIndex, pileIndex) {
  const pile = foundations[fIndex];
  const card = pile[pile.length - 1];
  if (!card || !canPlaceOnTableau(card, pileIndex)) return false;
  pushHistory();
  pile.pop();
  card.faceUp = true;
  tableau[pileIndex].push(card);
  moves++; score += 5;
  afterMove('tableau');
  return true;
}

function afterMove(kind = 'tableau', flipped = false) {
  selected = null;
  startTimer();
  if (foundations.flat().length === 52) {
    won = true;
    stopTimer();
    sounds.win();
    render();
    save();
    showWin();
    return;
  }
  if (kind === 'foundation') sounds.foundation();
  else sounds.place();
  if (flipped) sounds.flip();
  render();
  save();
}

/* ---------- Tap behaviour: foundation first, then tableau ---------- */
function tryAutoMoveWaste() {
  const card = waste[waste.length - 1];
  if (!card) return;
  const fIndex = foundationIndexFor(card);
  if (fIndex >= 0 && moveWasteToFoundation(fIndex)) return;
  for (let i = 0; i < 7; i++) {
    if (moveWasteToTableau(i)) return;
  }
  selected = { type: 'waste' };
  sounds.select();
  render();
  showToast('No foundation or tableau move — tap a destination pile.');
}

function tryAutoMoveTableau(pileIndex, index) {
  const pile = tableau[pileIndex];
  const card = pile[index];
  if (!card || !card.faceUp) return;
  if (index === pile.length - 1) {
    // Top card: foundation first, then tableau.
    const fIndex = foundationIndexFor(card);
    if (fIndex >= 0 && moveTableauToFoundation(pileIndex, fIndex)) return;
    for (let i = 0; i < 7; i++) {
      if (i !== pileIndex && moveTableauToTableau(pileIndex, index, i)) return;
    }
  } else {
    // Non-top card: only a whole run can move, and only to the tableau.
    for (let i = 0; i < 7; i++) {
      if (i !== pileIndex && moveTableauToTableau(pileIndex, index, i)) return;
    }
  }
  selected = { type: 'tableau', pile: pileIndex, index };
  sounds.select();
  render();
  showToast('Selected — tap a destination pile, or tap it again to deselect.');
}

function tryMoveSelectedToFoundation(fIndex) {
  if (!selected) return;
  if (selected.type === 'waste' && moveWasteToFoundation(fIndex)) return;
  if (selected.type === 'tableau' && selected.index === tableau[selected.pile].length - 1
      && moveTableauToFoundation(selected.pile, fIndex)) return;
  sounds.invalid();
  showToast('That card cannot go on this foundation.');
}

function tryMoveSelectedToTableau(toPile) {
  if (!selected) return;
  if (selected.type === 'waste') {
    if (moveWasteToTableau(toPile)) return;
  } else if (selected.type === 'tableau') {
    if (moveTableauToTableau(selected.pile, selected.index, toPile)) return;
  }
  sounds.invalid();
  showToast('That card cannot go on this pile.');
}

/* ---------- Stock ---------- */
function drawFromStock() {
  selected = null;
  if (stock.length) {
    pushHistory();
    const count = Math.min(drawMode, stock.length);
    for (let i = 0; i < count; i++) {
      const card = stock.pop();
      card.faceUp = true;
      waste.push(card);
    }
    moves++;
    sounds.draw();
  } else if (waste.length) {
    // Redeal: flip the waste back into the stock.
    pushHistory();
    stock = waste.reverse().map((c) => { c.faceUp = false; return c; });
    waste = [];
    moves++;
    sounds.redeal();
  } else {
    sounds.invalid();
    showToast('The stock and waste are empty.');
    return;
  }
  startTimer();
  render();
  save();
}

/* ---------- Game lifecycle ---------- */
function deal() {
  const deck = shuffle(makeDeck());
  tableau = Array.from({ length: 7 }, () => []);
  for (let pile = 0; pile < 7; pile++) {
    for (let n = 0; n <= pile; n++) {
      const card = deck.pop();
      card.faceUp = n === pile; // only the top card is face up
      tableau[pile].push(card);
    }
  }
  stock = deck; // remaining 24 cards
  waste = [];
  foundations = [[], [], [], []];
  history = [];
  selected = null;
  moves = 0;
  score = 0;
  won = false;
  autoCompleting = false;
  stopTimer();
  elapsed = 0;
  initialSnapshot = snapshot();
  sounds.deal();
  render();
  save();
}

function undo() {
  if (!history.length) {
    sounds.invalid();
    showToast('Nothing to undo.');
    return;
  }
  sounds.undo();
  restoreSnapshot(history.pop());
  render();
  save();
}

function resetGame() {
  if (!initialSnapshot) return;
  sounds.deal();
  restoreSnapshot(initialSnapshot);
  history = [];
  stopTimer();
  elapsed = 0;
  render();
  save();
  showToast('Game reset to the original deal.');
}

function setDrawMode(mode) {
  if (drawMode === mode) return;
  drawMode = mode;
  localStorage.setItem('solitaire-draw-mode', String(mode));
  sounds.click();
  renderControls();
  showToast(`Draw ${mode} — applies to the next stock tap.`);
}

function autoComplete() {
  if (won || autoCompleting) return;
  sounds.click();
  // No waiting for the stock to empty: immediately try the current waste
  // (stock) card and every tableau top card, whether or not face-down
  // cards remain underneath. The step loop below repeats until no
  // tableau/waste top card can go on a foundation.
  // One undo step restores the position before auto-complete.
  pushHistory();
  autoCompleting = true;
  let movedAny = false;

  const step = () => {
    let moved = false;
    const wasteTop = waste[waste.length - 1];
    if (wasteTop) {
      const fIndex = foundationIndexFor(wasteTop);
      if (fIndex >= 0) { moved = moveWasteToFoundation(fIndex); }
    }
    if (!moved) {
      for (let i = 0; i < 7 && !moved; i++) {
        const pile = tableau[i];
        const top = pile[pile.length - 1];
        if (top && top.faceUp) {
          const fIndex = foundationIndexFor(top);
          if (fIndex >= 0) moved = moveTableauToFoundation(i, fIndex);
        }
      }
    }
    if (moved) {
      movedAny = true;
      if (!won) setTimeout(step, 90);
      // if won, afterMove already rendered and showed the win dialog
    } else {
      autoCompleting = false;
      if (!movedAny) {
        history.pop(); // nothing moved: don't leave a phantom undo step
        showToast('No cards can move to the foundations yet.');
      }
      render();
      save();
    }
  };
  setTimeout(step, 90);
}

/* ---------- Timer ---------- */
function startTimer() {
  if (timerRunning || won) return;
  timerRunning = true;
  timerId = setInterval(() => {
    elapsed++;
    updateTimer();
  }, 1000);
}
function stopTimer() {
  timerRunning = false;
  if (timerId) { clearInterval(timerId); timerId = null; }
}
function formatTime(totalSeconds) {
  const m = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const s = String(totalSeconds % 60).padStart(2, '0');
  return `${m}:${s}`;
}
function updateTimer() { $('timer').textContent = formatTime(elapsed); }

/* ---------- Persistence ---------- */
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      stock, waste, foundations, tableau, drawMode, history,
      initialSnapshot, moves, score, elapsed, won,
    }));
  } catch { /* storage unavailable (private mode) — game still works */ }
}

function loadSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const s = JSON.parse(raw);
    if (!Array.isArray(s.tableau) || s.tableau.length !== 7) return false;
    stock = s.stock || [];
    waste = s.waste || [];
    foundations = s.foundations || [[], [], [], []];
    tableau = s.tableau;
    drawMode = s.drawMode === 3 ? 3 : 1;
    history = s.history || [];
    initialSnapshot = s.initialSnapshot || null;
    moves = s.moves || 0;
    score = s.score || 0;
    elapsed = s.elapsed || 0;
    won = !!s.won;
    if (!initialSnapshot) initialSnapshot = snapshot();
    return true;
  } catch {
    return false;
  }
}

/* ---------- Rendering ---------- */
function centreArt(card) {
  // Every card: one large centred suit pip, like the aces.
  // The rank appears in the corners, never in the middle.
  return `<span class="centre"><span class="ace-pip">${SUITS[card.suit]}</span></span>`;
}

function cardEl(card, attrs) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'card' + (card.faceUp ? '' : ' face-down') + (card.faceUp && isRed(card) ? ' red' : '');
  el.dataset.cardId = card.id;
  Object.assign(el.dataset, attrs);
  el.setAttribute('aria-label', card.faceUp ? cardName(card) : 'Face-down card');
  if (card.faceUp) {
    el.innerHTML =
      `<span class="corner">${rankLabel(card)}<span class="suit">${SUITS[card.suit]}</span></span>` +
      centreArt(card) +
      `<span class="corner corner-br">${rankLabel(card)}<span class="suit">${SUITS[card.suit]}</span></span>`;
  } else {
    el.innerHTML = '';
  }
  return el;
}

function placeholderEl(text, attrs, ariaLabel) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'placeholder';
  el.textContent = text;
  Object.assign(el.dataset, attrs);
  el.setAttribute('aria-label', ariaLabel);
  return el;
}

function render() {
  const board = $('board');
  board.innerHTML = '';

  // Top row: stock, waste, spacer, 4 foundations (7 grid columns).
  const stockSlot = document.createElement('div');
  stockSlot.className = 'slot';
  if (stock.length) {
    const back = { id: 'stock', suit: 0, rank: 1, faceUp: false };
    const el = cardEl(back, { action: 'stock' });
    el.setAttribute('aria-label', `Stock: ${stock.length} cards. Tap to draw ${drawMode}.`);
    const count = document.createElement('span');
    count.className = 'stock-count';
    count.textContent = String(stock.length);
    el.appendChild(count);
    stockSlot.appendChild(el);
  } else if (waste.length) {
    stockSlot.appendChild(placeholderEl('↺', { action: 'stock' }, 'Stock empty. Tap to redeal the waste.'));
  } else {
    stockSlot.appendChild(placeholderEl('', { action: 'stock' }, 'Stock empty.'));
  }
  board.appendChild(stockSlot);

  const wasteSlot = document.createElement('div');
  wasteSlot.className = 'slot';
  if (waste.length) {
    const top = waste[waste.length - 1];
    const el = cardEl(top, { source: 'waste' });
    if (selected && selected.type === 'waste') el.classList.add('selected');
    wasteSlot.appendChild(el);
  } else {
    wasteSlot.appendChild(placeholderEl('', { source: 'waste' }, 'Waste empty.'));
  }
  board.appendChild(wasteSlot);

  const spacer = document.createElement('div');
  spacer.className = 'slot';
  board.appendChild(spacer);

  for (let i = 0; i < 4; i++) {
    const slot = document.createElement('div');
    slot.className = 'slot';
    const pile = foundations[i];
    if (pile.length) {
      slot.appendChild(cardEl(pile[pile.length - 1], { foundation: String(i) }));
    } else {
      slot.appendChild(placeholderEl('A', { foundation: String(i) }, `Foundation ${i + 1}: empty, aces only.`));
    }
    board.appendChild(slot);
  }

  // Tableau: 7 piles.
  for (let pileIndex = 0; pileIndex < 7; pileIndex++) {
    const pileEl = document.createElement('div');
    pileEl.className = 'pile';
    pileEl.dataset.pile = String(pileIndex);
    const pile = tableau[pileIndex];
    if (!pile.length) {
      pileEl.appendChild(placeholderEl('K', { pile: String(pileIndex), empty: '1' }, `Tableau pile ${pileIndex + 1}: empty, kings only.`));
    } else {
      pile.forEach((card, index) => {
        const el = cardEl(card, { pile: String(pileIndex), index: String(index) });
        // Later cards must paint above earlier ones in the stack.
        el.style.zIndex = String(index + 1);
        if (selected && selected.type === 'tableau' && selected.pile === pileIndex && selected.index === index) {
          el.classList.add('selected');
        }
        pileEl.appendChild(el);
      });
    }
    board.appendChild(pileEl);
  }

  renderControls();
  if (score > bestScore) {
    bestScore = score;
    try { localStorage.setItem('solitaire-best-score', String(bestScore)); } catch { /* ignore */ }
  }
  $('score').textContent = String(score);
  $('bestScore').textContent = String(bestScore);
  $('moves').textContent = String(moves);
  updateTimer();
  $('undoBtn').disabled = !history.length;
}

function renderControls() {
  $('draw1Btn').setAttribute('aria-pressed', String(drawMode === 1));
  $('draw3Btn').setAttribute('aria-pressed', String(drawMode === 3));
  $('draw1Btn').classList.toggle('active', drawMode === 1);
  $('draw3Btn').classList.toggle('active', drawMode === 3);
}

/* ---------- Drag & drop (pointer events: touch + mouse) ---------- */
let dragState = null;
let suppressNextClick = false;

function dragSourceFromElement(el) {
  const wasteEl = el.closest('[data-source="waste"]');
  if (wasteEl && waste.length) return { type: 'waste' };
  const cardEl = el.closest('[data-pile][data-index]');
  if (cardEl) {
    const pile = Number(cardEl.dataset.pile);
    const index = Number(cardEl.dataset.index);
    const card = tableau[pile][index];
    if (card && card.faceUp) return { type: 'tableau', pile, index };
    return null;
  }
  const fEl = el.closest('[data-foundation]');
  if (fEl && foundations[Number(fEl.dataset.foundation)].length) {
    return { type: 'foundation', index: Number(fEl.dataset.foundation) };
  }
  return null;
}

function dropTargetFromPoint(x, y) {
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const fEl = el.closest('[data-foundation]');
  if (fEl) return { type: 'foundation', index: Number(fEl.dataset.foundation), el: fEl.closest('.slot') || fEl };
  const pEl = el.closest('[data-pile]');
  if (pEl) return { type: 'tableau', pile: Number(pEl.dataset.pile), el: pEl.closest('.pile') || pEl };
  return null;
}

function isValidDrop(source, target) {
  if (source.type === 'waste') {
    const card = waste[waste.length - 1];
    if (!card) return false;
    return target.type === 'foundation'
      ? canPlaceOnFoundation(card, target.index)
      : canPlaceOnTableau(card, target.pile);
  }
  if (source.type === 'tableau') {
    const pile = tableau[source.pile];
    if (target.type === 'foundation') {
      return source.index === pile.length - 1
        && !!pile[source.index].faceUp
        && canPlaceOnFoundation(pile[source.index], target.index);
    }
    if (source.pile === target.pile || !isValidSequence(pile, source.index)) return false;
    return canPlaceOnTableau(pile[source.index], target.pile);
  }
  // foundation -> tableau only
  if (target.type !== 'tableau') return false;
  const card = foundations[source.index][foundations[source.index].length - 1];
  return !!card && canPlaceOnTableau(card, target.pile);
}

function onDragPointerDown(event) {
  if (autoCompleting || (event.button !== undefined && event.button > 0)) return;
  const source = dragSourceFromElement(event.target);
  if (!source) return;
  dragState = {
    source,
    startX: event.clientX,
    startY: event.clientY,
    dragging: false,
    sourceEl: event.target.closest('.card'),
    ghost: null,
    highlightEl: null,
  };
  window.addEventListener('pointermove', onDragPointerMove);
  window.addEventListener('pointerup', onDragPointerUp);
  window.addEventListener('pointercancel', onDragPointerCancel);
}

function onDragPointerMove(event) {
  if (!dragState) return;
  if (!dragState.dragging) {
    if (Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY) < 8) return;
    dragState.dragging = true;
    const rect = dragState.sourceEl.getBoundingClientRect();
    const ghost = dragState.sourceEl.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.classList.remove('selected');
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    document.body.appendChild(ghost);
    dragState.ghost = ghost;
    dragState.sourceEl.classList.add('drag-source');
  }
  dragState.ghost.style.transform = `translate(${event.clientX}px, ${event.clientY}px) translate(-50%, -35%)`;
  const target = dropTargetFromPoint(event.clientX, event.clientY);
  if (dragState.highlightEl) dragState.highlightEl.classList.remove('drop-target');
  dragState.highlightEl = null;
  if (target && isValidDrop(dragState.source, target)) {
    target.el.classList.add('drop-target');
    dragState.highlightEl = target.el;
  }
}

function endDrag() {
  window.removeEventListener('pointermove', onDragPointerMove);
  window.removeEventListener('pointerup', onDragPointerUp);
  window.removeEventListener('pointercancel', onDragPointerCancel);
  if (dragState && dragState.ghost) dragState.ghost.remove();
  if (dragState && dragState.highlightEl) dragState.highlightEl.classList.remove('drop-target');
  if (dragState && dragState.sourceEl) dragState.sourceEl.classList.remove('drag-source');
  dragState = null;
}

function onDragPointerUp(event) {
  if (!dragState) return;
  const wasDragging = dragState.dragging;
  const source = dragState.source;
  const target = wasDragging ? dropTargetFromPoint(event.clientX, event.clientY) : null;
  endDrag();
  if (!wasDragging) return; // plain tap: let the click handler do the auto-move
  suppressNextClick = true; // click fires after pointerup — don't also auto-move
  if (!target) return;
  let moved = false;
  if (target.type === 'foundation') {
    if (source.type === 'waste') moved = moveWasteToFoundation(target.index);
    else if (source.type === 'tableau' && source.index === tableau[source.pile].length - 1) {
      moved = moveTableauToFoundation(source.pile, target.index);
    }
  } else if (target.type === 'tableau') {
    if (source.type === 'waste') moved = moveWasteToTableau(target.pile);
    else if (source.type === 'tableau') moved = moveTableauToTableau(source.pile, source.index, target.pile);
    else if (source.type === 'foundation') moved = moveFoundationToTableau(source.index, target.pile);
  }
  if (!moved) { sounds.invalid(); showToast('That card cannot go there.'); }
}

function onDragPointerCancel() {
  endDrag();
}

/* ---------- Board tap handling ---------- */
function onBoardTap(event) {
  if (suppressNextClick) { suppressNextClick = false; return; }
  if (autoCompleting) return;
  const stockEl = event.target.closest('[data-action="stock"]');
  if (stockEl) { drawFromStock(); return; }

  const wasteEl = event.target.closest('[data-source="waste"]');
  if (wasteEl) {
    if (selected && selected.type === 'waste') { selected = null; render(); }
    else tryAutoMoveWaste();
    return;
  }

  const foundationEl = event.target.closest('[data-foundation]');
  if (foundationEl) {
    if (selected) tryMoveSelectedToFoundation(Number(foundationEl.dataset.foundation));
    return;
  }

  const cardEl2 = event.target.closest('[data-pile][data-index]');
  if (cardEl2) {
    const pile = Number(cardEl2.dataset.pile);
    const index = Number(cardEl2.dataset.index);
    if (selected && selected.type === 'tableau' && selected.pile === pile && selected.index === index) {
      selected = null;
      render();
    } else if (selected) {
      tryMoveSelectedToTableau(pile);
    } else {
      tryAutoMoveTableau(pile, index);
    }
    return;
  }

  const emptyPileEl = event.target.closest('[data-pile][data-empty]');
  if (emptyPileEl && selected) tryMoveSelectedToTableau(Number(emptyPileEl.dataset.pile));
}

/* ---------- Dialogs & toast ---------- */
function showDialog(dialog) {
  if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
  else dialog.setAttribute('open', '');
}
function closeDialog(dialog) {
  if (typeof dialog.close === 'function' && dialog.open) dialog.close();
  else dialog.removeAttribute('open');
}

let toastTimer = null;
function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2400);
}

function showWin() {
  $('winStats').textContent = `You finished in ${formatTime(elapsed)} with ${moves} moves and a score of ${score} (best: ${bestScore}).`;
  showDialog($('winDialog'));
}

/* ---------- Wire up controls ---------- */
function init() {
  const savedDrawMode = localStorage.getItem('solitaire-draw-mode');
  if (savedDrawMode === '3') drawMode = 3;

  if (!loadSaved()) deal();
  render();

  $('board').addEventListener('click', onBoardTap);
  $('board').addEventListener('pointerdown', onDragPointerDown);

  $('newGameBtn').addEventListener('click', () => {
    // Game over: deal straight away, no confirmation needed.
    if (won) {
      closeDialog($('winDialog'));
      deal();
      showToast('New game dealt.');
      return;
    }
    showDialog($('newGameDialog'));
  });
  $('cancelNewGameBtn').addEventListener('click', () => closeDialog($('newGameDialog')));
  $('confirmNewGameBtn').addEventListener('click', () => {
    closeDialog($('newGameDialog'));
    deal();
    showToast('New game dealt.');
  });

  $('resetBtn').addEventListener('click', () => showDialog($('resetDialog')));
  $('cancelResetBtn').addEventListener('click', () => closeDialog($('resetDialog')));
  $('confirmResetBtn').addEventListener('click', () => {
    closeDialog($('resetDialog'));
    resetGame();
  });

  $('undoBtn').addEventListener('click', undo);
  $('autoCompleteBtn').addEventListener('click', autoComplete);
  $('soundBtn').addEventListener('click', toggleSound);
  updateSoundButton();
  $('draw1Btn').addEventListener('click', () => setDrawMode(1));
  $('draw3Btn').addEventListener('click', () => setDrawMode(3));
  $('winNewGameBtn').addEventListener('click', () => {
    closeDialog($('winDialog'));
    deal();
  });

  // Close dialogs with Escape / backdrop click via native <dialog> behaviour;
  // also dismiss when clicking the backdrop itself.
  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) closeDialog(dialog);
    });
  });

  // PWA install prompt
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    $('installBtn').hidden = false;
  });
  $('installBtn').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $('installBtn').hidden = true;
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => { /* offline caching is a bonus */ });
    });
  }
}

init();
