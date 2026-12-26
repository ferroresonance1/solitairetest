/* Klondike Solitaire */

const SUITS = ['♠', '♥', '♦', '♣']; // ♥♦ are red
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const isRed = s => s === '♥' || s === '♦';

// ---- State ----
let stock = [], waste = [], foundations = [[], [], [], []], tableau = [[], [], [], [], [], [], []];
let drawCount = 1; // 1 or 3
let moves = 0, score = 0, seconds = 0, timerId = null, timerStarted = false;
let history = [];
let gameActive = false;
let autoRunning = false;
let initialDeal = null;

// ---- DOM ----
const $ = sel => document.querySelector(sel);
const pileEl = id => document.querySelector(`[data-pile="${id}"]`);
const dragLayer = $('#dragLayer');
const timeEl = $('#time'), movesEl = $('#moves'), scoreEl = $('#score');

// ---- Deck ----
function newDeck() {
  const d = [];
  for (const s of SUITS) for (let r = 0; r < 13; r++) d.push({ suit: s, rank: r, up: false });
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

function deal() {
  const deck = newDeck();
  tableau = [[], [], [], [], [], [], []];
  for (let col = 0; col < 7; col++)
    for (let i = 0; i <= col; i++) {
      const c = deck.pop();
      c.up = i === col;
      tableau[col].push(c);
    }
  stock = deck;
  stock.forEach(c => (c.up = false));
  waste = [];
  foundations = [[], [], [], []];
}

// ---- Pile helpers ----
function pileCards(id) {
  if (id === 'stock') return stock;
  if (id === 'waste') return waste;
  if (id.startsWith('f')) return foundations[+id[1]];
  return tableau[+id[1]];
}

function canStackOnTableau(card, destArr) {
  if (destArr.length === 0) return card.rank === 12; // only kings on empty
  const top = destArr[destArr.length - 1];
  return top.up && top.rank === card.rank + 1 && isRed(card.suit) !== isRed(top.suit);
}

function canStackOnFoundation(card, fIdx) {
  const f = foundations[fIdx];
  if (f.length === 0) return card.rank === 0;
  const top = f[f.length - 1];
  return top.suit === card.suit && card.rank === top.rank + 1;
}

// ---- Undo ----
function snapshotState() {
  return JSON.stringify({
    stock, waste, foundations, tableau,
    moves, score, seconds, drawCount,
    initialDeal, timerStarted
  });
}
function restoreState(s) {
  stock = s.stock; waste = s.waste; foundations = s.foundations; tableau = s.tableau;
  moves = s.moves; score = s.score; seconds = s.seconds; drawCount = s.drawCount;
  initialDeal = s.initialDeal; timerStarted = s.timerStarted;
}
function pushHistory() {
  history.push(snapshotState());
  if (history.length > 300) history.shift();
}
function undo() {
  if (!history.length) return;
  restoreState(JSON.parse(history.pop()));
  timeEl.textContent = fmtTime(seconds);
  updateStats(); render(); saveGame();
}

// ---- Persistence: keep the game across sessions (PWA-friendly) ----
const SAVE_KEY = 'klondike-save-v1';

function saveGame() {
  try {
    localStorage.setItem(SAVE_KEY, snapshotState());
  } catch (e) { /* storage unavailable (private mode etc.) — play on without saving */ }
}

// Returns true if a saved game was restored.
function loadGame() {
  let s;
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    s = JSON.parse(raw);
  } catch (e) { return false; }
  // basic shape validation before trusting the save
  if (!s || !Array.isArray(s.tableau) || s.tableau.length !== 7 ||
      !Array.isArray(s.stock) || !Array.isArray(s.waste) ||
      !Array.isArray(s.foundations) || s.foundations.length !== 4) return false;
  restoreState(s);
  gameActive = true;
  timeEl.textContent = fmtTime(seconds);
  $('#drawBtn').textContent = 'Draw ' + drawCount;
  updateStats();
  render();
  // resume the clock if the game was already running
  if (timerStarted && gameActive) startTimerIfNeeded();
  return true;
}

function clearSave() {
  try { localStorage.removeItem(SAVE_KEY); } catch (e) {}
}

// ---- Timer ----
function startTimerIfNeeded() {
  if (timerStarted || !gameActive) return;
  timerStarted = true;
  timerId = setInterval(() => {
    seconds++;
    timeEl.textContent = fmtTime(seconds);
    if (seconds % 5 === 0) saveGame(); // periodic checkpoint while playing
  }, 1000);
}
function stopTimer() { clearInterval(timerId); }
function fmtTime(s) { return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }

function updateStats() {
  movesEl.textContent = moves;
  scoreEl.textContent = score;
}

// ---- Rendering ----
function cardHTML(c) {
  if (!c.up) return `<div class="card down"></div>`;
  const color = isRed(c.suit) ? 'red' : 'black';
  const r = RANKS[c.rank];
  return `<div class="card ${color}">
    <div class="corner tl">${r}<span>${c.suit}</span></div>
    <div class="pip">${c.suit}</div>
    <div class="corner br">${r}<span>${c.suit}</span></div>
  </div>`;
}

function cardEl(c) {
  const div = document.createElement('div');
  div.innerHTML = cardHTML(c);
  return div.firstChild;
}

function render() {
  // stock
  const st = pileEl('stock');
  st.innerHTML = stock.length ? '' : '<span class="ghost">↺</span>';
  if (stock.length) st.appendChild(cardEl({ up: false }));

  // waste (top up-to-3 fanned right when drawing 3)
  const w = pileEl('waste');
  w.innerHTML = '';
  if (!waste.length) w.innerHTML = '<span class="ghost"></span>';
  const shown = waste.length ? (drawCount === 3 ? Math.min(3, waste.length) : 1) : 0;
  const startIdx = waste.length - shown;
  for (let i = 0; i < shown; i++) {
    const el = cardEl(waste[startIdx + i]);
    el.dataset.idx = startIdx + i;
    el.style.position = 'absolute';
    el.style.top = '0';
    el.style.left = `calc(var(--cw) * ${i * 0.24})`;
    w.appendChild(el);
  }

  // foundations
  for (let f = 0; f < 4; f++) {
    const el = pileEl('f' + f);
    el.innerHTML = foundations[f].length ? '' : '<span class="ghost">A</span>';
    if (foundations[f].length) {
      const idx = foundations[f].length - 1;
      const card = cardEl(foundations[f][idx]);
      card.dataset.idx = idx;
      card.style.position = 'absolute';
      card.style.top = '0';
      card.style.left = '0';
      el.appendChild(card);
    }
  }

  // tableau
  for (let t = 0; t < 7; t++) {
    const el = pileEl('t' + t);
    el.innerHTML = '';
    tableau[t].forEach((c, i) => {
      const card = cardEl(c);
      card.dataset.idx = i;
      card.style.position = 'absolute';
      el.appendChild(card);
    });
  }
  fixTableauHeights();

  // Show Auto Complete whenever the game is in a winnable shape:
  // everything face-up, or stock+waste emptied of blockers is not required —
  // keep it simple: visible once at least one foundation has started OR
  // all tableau cards are face-up.
  const anyProgress = foundations.some(f => f.length > 0) || tableauAllFaceUp();
  $('#autoBtn').classList.toggle('hidden', !gameActive || !anyProgress || isWon());
}

function fixTableauHeights() {
  const cw = pileEl('t0').getBoundingClientRect().width || 60;
  const ch = cw * 1.4;
  const upOff = Math.round(ch * 0.28);
  const downOff = Math.round(ch * 0.12);
  for (let t = 0; t < 7; t++) {
    const el = pileEl('t' + t);
    let y = 0;
    [...el.children].forEach(card => {
      const down = card.classList.contains('down');
      card.style.top = y + 'px';
      y += down ? downOff : upOff;
    });
    el.style.height = Math.max(y, ch) + 'px';
  }
}

// ---- Moves ----
// Accepts either a pile id ("t3") or a numeric column index.
function flipTop(src) {
  const tIdx = typeof src === 'string' ? +src.slice(1) : src;
  const arr = tableau[tIdx];
  if (arr && arr.length && !arr[arr.length - 1].up) {
    arr[arr.length - 1].up = true;
    score += 5;
  }
}

// Single place where cards change piles: always auto-reveals the
// newly exposed card when the source is a tableau column.
function commitMove(from, idx, n, target) {
  pushHistory();
  const src = pileCards(from);
  const cards = src.splice(idx, n);
  if (target.startsWith('f')) foundations[+target[1]].push(cards[0]);
  else tableau[+target.slice(1)].push(...cards);
  if (from.startsWith('t')) flipTop(from);
  moves++;
  updateStats();
  render();
  saveGame();
  return cards;
}

function drawFromStock() {
  if (!stock.length && !waste.length) return;
  pushHistory();
  if (!stock.length) {
    // Recycle: move the whole waste back into the stock as face-down cards,
    // keeping the original draw order (top of waste becomes top of stock).
    const reversed = [];
    while (waste.length) reversed.push(waste.pop());
    stock = reversed.map(c => ((c.up = false), c));
    waste = [];
    score = Math.max(0, score - 20);
  } else {
    for (let i = 0; i < drawCount && stock.length; i++) {
      const c = stock.pop();
      c.up = true;
      waste.push(c);
    }
  }
  moves++;
  updateStats(); render(); saveGame();
}

function sendToFoundation(from, idx) {
  const arr = pileCards(from);
  if (idx !== arr.length - 1) return false;
  const card = arr[idx];
  for (let f = 0; f < 4; f++) {
    if (canStackOnFoundation(card, f)) {
      commitMove(from, idx, 1, 'f' + f);
      score += 10;
      updateStats();
      checkWin();
      return true;
    }
  }
  return false;
}

// Tap on a card: send to foundation, otherwise stack it on the best
// valid tableau pile (longest stack preferred, empty only for kings).
function tapAction(from, idx) {
  if (from.startsWith('f')) { render(); return; }
  if (sendToFoundation(from, idx)) return;

  const arr = pileCards(from);
  const first = arr[idx];
  let best = null, bestLen = -1;
  for (let t = 0; t < 7; t++) {
    const pid = 't' + t;
    if (pid === from || !canStackOnTableau(first, tableau[t])) continue;
    if (tableau[t].length > bestLen) { best = pid; bestLen = tableau[t].length; }
  }
  if (best) {
    commitMove(from, idx, arr.length - idx, best);
    score += from === 'waste' ? 5 : 3;
    updateStats();
    checkWin();
  } else {
    render();
  }
}

// ---- Auto complete ----
// Plays only: tableau column tops, the current top card of the waste, and a
// single pass through the stock (draw cards; never recycles). No endless loops.

function isWon() { return foundations.every(f => f.length === 13); }

function tableauAllFaceUp() {
  return tableau.every(col => col.every(c => c.up));
}

// One playable move: tableau top or waste top card -> foundation.
function playFoundations() {
  for (let t = 0; t < 7; t++) {
    const arr = tableau[t];
    if (!arr.length) continue;
    const c = arr[arr.length - 1];
    for (let f = 0; f < 4; f++) {
      if (canStackOnFoundation(c, f)) {
        arr.pop();
        foundations[f].push(c);
        flipTop(t);
        score += 10; moves++;
        return true;
      }
    }
  }
  if (waste.length) {
    const c = waste[waste.length - 1];
    for (let f = 0; f < 4; f++) {
      if (canStackOnFoundation(c, f)) {
        waste.pop();
        foundations[f].push(c);
        score += 10; moves++;
        return true;
      }
    }
  }
  return false;
}

function autoComplete() {
  if (!gameActive || autoRunning || isWon()) return;
  autoRunning = true;
  const btn = $('#autoBtn');
  btn.disabled = true;

  const step = () => {
    if (playFoundations()) {
      updateStats();
      render();
      if (isWon()) { finish(); checkWin(); return; }
      setTimeout(step, 60);
      return;
    }
    // Nothing playable on tableau/waste: draw the next stock card (single
    // pass — when the stock is empty we do NOT recycle, we stop).
    if (stock.length) {
      const c = stock.pop();
      c.up = true;
      waste.push(c);
      moves++;
      updateStats();
      render();
      setTimeout(step, 60);
      return;
    }
    finish();
  };

  const finish = () => {
    autoRunning = false;
    btn.disabled = false;
    render();
    saveGame();
  };

  step();
}

function checkWin() {
  if (!isWon()) return;
  gameActive = false;
  stopTimer();
  score += Math.max(0, 1000 - seconds * 2 - moves * 2);
  updateStats();
  $('#winStats').textContent = `Time ${fmtTime(seconds)} · ${moves} moves · Score ${score}`;
  $('#overlay').classList.remove('hidden');
  confetti();
  clearSave(); // nothing to resume: the game is over
}

function confetti() {
  const colors = ['#ffd54f', '#e57373', '#81c784', '#64b5f6', '#ba68c8'];
  for (let i = 0; i < 80; i++) {
    const p = document.createElement('div');
    p.className = 'confetti';
    p.style.left = Math.random() * 100 + 'vw';
    p.style.background = colors[Math.floor(Math.random() * colors.length)];
    p.style.animationDuration = 2 + Math.random() * 2 + 's';
    p.style.animationDelay = Math.random() * 0.8 + 's';
    document.body.appendChild(p);
    setTimeout(() => p.remove(), 6000);
  }
}

// ---- Drag & drop (pointer events) ----
let drag = null; // { pointerId, from, idx, cards, els, origs, offsetX, offsetY, ch, moved, startX, startY }

function onPointerDown(e) {
  if (!gameActive || drag || autoRunning) return;
  // Empty stock pile: clicking the ↺ ghost recycles the waste.
  const pile0 = e.target.closest('[data-pile]');
  if (pile0 && pile0.dataset.pile === 'stock' && !stock.length) {
    startTimerIfNeeded();
    drawFromStock();
    return;
  }
  const el = e.target.closest('.card');
  if (!el) return;
  const pile = el.closest('[data-pile]');
  const pid = pile.dataset.pile;

  if (pid === 'stock') {
    startTimerIfNeeded();
    drawFromStock();
    return;
  }

  if (el.classList.contains('down')) {
    if (pid.startsWith('t')) {
      const tIdx = +pid.slice(1);
      if (+el.dataset.idx === tableau[tIdx].length - 1) {
        startTimerIfNeeded();
        pushHistory();
        flipTop(tIdx);
        moves++;
        updateStats();
        render();
        saveGame();
      }
    }
    return;
  }

  const idx = +el.dataset.idx;
  if (pid === 'waste') {
    if (idx === waste.length - 1) startDrag(e, pid, idx, [waste[idx]], el);
  } else if (pid.startsWith('f')) {
    const arr = foundations[+pid[1]];
    if (idx === arr.length - 1) startDrag(e, pid, idx, [arr[idx]], el);
  } else if (pid.startsWith('t')) {
    const cards = tableau[+pid.slice(1)].slice(idx);
    if (cards.every(c => c.up)) startDrag(e, pid, idx, cards, el);
  }
}

function startDrag(e, from, idx, cards, srcElm) {
  e.preventDefault();
  startTimerIfNeeded();
  const r = srcElm.getBoundingClientRect();

  // originals to hide: the grabbed card and (for tableau) everything below it
  const origs = [srcElm];
  if (from.startsWith('t')) {
    let sib = srcElm.nextElementSibling;
    while (sib) {
      if (sib.classList && sib.classList.contains('card')) origs.push(sib);
      sib = sib.nextElementSibling;
    }
  }

  drag = {
    pointerId: e.pointerId,
    from, idx, cards,
    origs,
    els: origs.map(o => {
      const cl = o.cloneNode(true);
      cl.style.position = 'absolute';
      cl.style.marginTop = '0';
      dragLayer.appendChild(cl);
      return cl;
    }),
    offsetX: e.clientX - r.left,
    offsetY: e.clientY - r.top,
    ch: r.height,
    moved: false,
    startX: e.clientX,
    startY: e.clientY,
  };

  origs.forEach(o => (o.style.visibility = 'hidden'));
  positionDrag(e.clientX, e.clientY);
  highlightDrops(from, cards);
}

function positionDrag(x, y) {
  drag.els.forEach((el, i) => {
    el.style.left = x - drag.offsetX + 'px';
    el.style.top = y - drag.offsetY + i * drag.ch * 0.28 + 'px';
  });
}

function validTargets(from, cards) {
  const targets = [];
  const first = cards[0];
  if (cards.length === 1)
    for (let f = 0; f < 4; f++)
      if (canStackOnFoundation(first, f)) targets.push('f' + f);
  for (let t = 0; t < 7; t++) {
    const pid = 't' + t;
    if (pid !== from && canStackOnTableau(first, tableau[t])) targets.push(pid);
  }
  return targets;
}

function highlightDrops(from, cards) {
  validTargets(from, cards).forEach(id => pileEl(id).classList.add('dropok'));
}

function clearHighlights() {
  document.querySelectorAll('.dropok').forEach(el => el.classList.remove('dropok'));
}

// Geometric hit-test: reliable even when the pointer lands on a gap,
// an overlapping fanned card, or outside any card.
function pileAtPoint(x, y) {
  for (const p of document.querySelectorAll('[data-pile]')) {
    const r = p.getBoundingClientRect();
    if (x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3)
      return p.dataset.pile;
  }
  return null;
}

function onPointerMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  if (Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY) > 10)
    drag.moved = true;
  positionDrag(e.clientX, e.clientY);
}

function onPointerUp(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const d = drag;
  drag = null;
  clearHighlights();
  dragLayer.innerHTML = '';
  d.origs.forEach(o => (o.style.visibility = ''));

  // Near-stationary press = tap: auto-send to foundation, else stack it.
  if (!d.moved) {
    tapAction(d.from, d.idx);
    return;
  }

  const target = pileAtPoint(e.clientX, e.clientY);
  const first = d.cards[0];
  let moved = false;

  if (target && target !== d.from) {
    if (target.startsWith('f') && d.cards.length === 1 &&
        canStackOnFoundation(first, +target[1])) {
      commitMove(d.from, d.idx, 1, target);
      score += 10;
      moved = true;
    } else if (target.startsWith('t') &&
               canStackOnTableau(first, tableau[+target.slice(1)])) {
      commitMove(d.from, d.idx, d.cards.length, target);
      score += d.from === 'waste' ? 5 : 3;
      moved = true;
    }
  }

  if (moved) {
    updateStats();
    checkWin();
  } else {
    render(); // invalid drop or dropped on same pile: snap everything back
  }
}

// ---- New game ----
function newGame() {
  stopTimer();
  timerStarted = false;
  seconds = 0;
  timeEl.textContent = '0:00';
  moves = 0; score = 0; history = [];
  deal();
  // remember this deal so "Reset" can replay the exact same cards
  initialDeal = JSON.stringify({ stock, waste, foundations, tableau });
  gameActive = true;
  $('#overlay').classList.add('hidden');
  updateStats();
  render();
  saveGame();
}

// Replay the current deal from its original layout.
function resetDeal() {
  if (!initialDeal) { newGame(); return; }
  const s = JSON.parse(initialDeal);
  stopTimer();
  timerStarted = false;
  seconds = 0;
  timeEl.textContent = '0:00';
  moves = 0; score = 0; history = [];
  stock = s.stock; waste = s.waste; foundations = s.foundations; tableau = s.tableau;
  gameActive = true;
  $('#overlay').classList.add('hidden');
  updateStats();
  render();
  saveGame();
}

// ---- Wire up ----
document.addEventListener('pointerdown', onPointerDown);
document.addEventListener('pointermove', onPointerMove);
document.addEventListener('pointerup', onPointerUp);
document.addEventListener('pointercancel', onPointerUp);

$('#newGameBtn').addEventListener('click', () => confirmAction('Start a new game? The current deal will be lost.', newGame));
$('#resetBtn').addEventListener('click', () => confirmAction('Restart this deal? All progress will be lost.', resetDeal));
$('#playAgain').addEventListener('click', () => confirmAction('Start a new game?', newGame));
$('#undoBtn').addEventListener('click', undo);

// ---- Confirmation dialog ----
let confirmCallback = null;
function confirmAction(msg, cb) {
  confirmCallback = cb;
  $('#confirmMsg').textContent = msg;
  $('#confirmOverlay').classList.remove('hidden');
}
$('#confirmYes').addEventListener('click', () => {
  $('#confirmOverlay').classList.add('hidden');
  const cb = confirmCallback;
  confirmCallback = null;
  if (cb) cb();
});
$('#confirmNo').addEventListener('click', () => {
  $('#confirmOverlay').classList.add('hidden');
  confirmCallback = null;
});
$('#autoBtn').addEventListener('click', autoComplete);
$('#drawBtn').addEventListener('click', () => {
  drawCount = drawCount === 1 ? 3 : 1;
  $('#drawBtn').textContent = 'Draw ' + drawCount;
  render();
});

document.addEventListener('keydown', e => {
  if (e.repeat) return;
  // Enter/Escape work on the confirmation dialog
  if (!$('#confirmOverlay').classList.contains('hidden')) {
    if (e.key === 'Enter') $('#confirmYes').click();
    if (e.key === 'Escape') $('#confirmNo').click();
    return;
  }
  const k = e.key.toLowerCase();
  if (k === 'u') undo();
  if (k === 'n') $('#newGameBtn').click();
  if (k === 'r') $('#resetBtn').click();
  if (k === 'd') $('#drawBtn').click();
  if (k === 'a') autoComplete();
});

window.addEventListener('resize', fixTableauHeights);

// Save when the page is hidden/closed (mobile browsers may kill the tab
// without firing unload, so 'visibilitychange' is the reliable hook).
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && gameActive) saveGame();
});
window.addEventListener('pagehide', () => { if (gameActive) saveGame(); });

// Test hook: lets automated tests build cards and inspect state.
window.mkCard = (suit, rank, up) => ({ suit, rank, up: !!up });

// Boot: resume a saved game if there is one, otherwise deal a new one.
if (!loadGame()) newGame();