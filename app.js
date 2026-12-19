"use strict";

const { Game, normalizeSeed } = globalThis.Minesweeper;
const board = document.querySelector("#board");
const playfield = document.querySelector(".playfield");
const shell = document.querySelector(".shell");
const difficulty = document.querySelector("#difficulty");
const hints = document.querySelector("#hints");
const flagMode = document.querySelector("#flag-mode");
const autoExpand = document.querySelector("#auto-expand");
const statusPanel = document.querySelector("#status-panel");
const statusTitle = document.querySelector("#status-title");
const statusBody = document.querySelector("#status-body");
const openStat = document.querySelector("#open-stat");
const openTotal = document.querySelector("#open-total");
const mineStat = document.querySelector("#mines-stat");
const ruleSafeCount = document.querySelector("#rule-safe-count");
const boardSize = document.querySelector("#board-size");
const flagStat = document.querySelector("#flag-stat");
const fateStat = document.querySelector(".fate-stat");
const fateCount = document.querySelector("#fate-count");
const mineTemplate = document.querySelector("#fate-mine");
const fateQueue = [];
const hintsHelp = document.querySelector("#hints-help");
const currentSeed = document.querySelector("#current-seed");
const seedInput = document.querySelector("#seed-input");
const seedStatus = document.querySelector("#seed-status");
const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const tiles = [];
let game;
let focusCell;
let touch;
let lastTouchTile;
const touchHoldMs = 500;
const touchSlop = 10;

const rejection = {
  protected: "这个红格是显然地雷，可以插旗。",
  flagged: "请先撤掉这格的旗。",
  flagOutside: "只能在相邻未开格上插旗。",
  flaggedNow: "旗已插上。",
  unflagged: "旗已撤掉。",
  chordUnavailable: "周围的有效旗数要等于数字，而且至少还有一格可处理。",
  chorded: "已处理这个数字周围的未开格。"
};

function coordinate(cell) {
  const { size } = game.config;
  return letters[cell % size] + (Math.floor(cell / size) + 1);
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

const definitions = {
  必然地雷: "在所有符合已开数字和全盘雷数的布局里，这一格都有地雷。",
  显然地雷: "一个数字就能证明有雷。只要该数字等于它周围的未开格数，这些未开格就全是地雷。"
};
let tooltipNumber = 0;
let activeTooltip;

function hideTooltip() {
  if (activeTooltip) activeTooltip.hidden = true;
  activeTooltip = undefined;
}

function term(name) {
  const wrapper = element("span", "term-wrap");
  const trigger = element("span", "term", name);
  const tooltip = element("span", "term-tooltip", definitions[name]);
  tooltip.id = "mine-definition-" + ++tooltipNumber;
  tooltip.hidden = true;
  tooltip.setAttribute("role", "tooltip");
  trigger.tabIndex = 0;
  trigger.setAttribute("aria-describedby", tooltip.id);

  function showTooltip() {
    hideTooltip();
    activeTooltip = tooltip;
    const anchor = trigger.getBoundingClientRect();
    tooltip.hidden = false;
    const maxLeft = document.documentElement.clientWidth - tooltip.offsetWidth - 12;
    const below = anchor.bottom + 6;
    const above = below + tooltip.offsetHeight > window.innerHeight &&
      anchor.top > tooltip.offsetHeight + 6;
    tooltip.classList.toggle("above", above);
    tooltip.style.left = Math.max(12, Math.min(anchor.left, maxLeft)) + "px";
    tooltip.style.top = (above ? anchor.top - tooltip.offsetHeight - 6 : below) + "px";
  }

  trigger.addEventListener("pointerenter", showTooltip);
  trigger.addEventListener("focus", showTooltip);
  wrapper.addEventListener("pointerleave", () => {
    if (activeTooltip === tooltip && document.activeElement !== trigger) hideTooltip();
  });
  trigger.addEventListener("blur", () => {
    if (activeTooltip === tooltip) hideTooltip();
  });
  wrapper.addEventListener("click", (event) => {
    event.preventDefault();
    trigger.focus();
    showTooltip();
  });
  trigger.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      showTooltip();
    }
  });
  wrapper.append(trigger, tooltip);
  return wrapper;
}

function annotateTerms(root) {
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const sources = [];
  while (texts.nextNode()) {
    if (/必然地雷|显然地雷/.test(texts.currentNode.data)) sources.push(texts.currentNode);
  }
  for (const source of sources) {
    const parts = source.data.split(/(必然地雷|显然地雷)/);
    source.replaceWith(...parts.map((part) => Object.hasOwn(definitions, part) ? term(part) : part));
  }
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") hideTooltip();
});
window.addEventListener("scroll", hideTooltip, { capture: true, passive: true });
window.addEventListener("resize", hideTooltip);

function paragraphs(...lines) {
  if (statusBody.contains(activeTooltip ?? null)) hideTooltip();
  statusBody.replaceChildren(...lines.map((line) => element("p", "", line)));
  annotateTerms(statusBody);
}

function formatCounts(counts) {
  const ranges = [];
  for (const count of counts) {
    const last = ranges.at(-1);
    if (last && last[1] + 1 === count) last[1] = count;
    else ranges.push([count, count]);
  }
  return ranges.map(([min, max]) => min === max ? String(min) : min + "–" + max).join("、");
}

function showLoss(loss) {
  statusTitle.textContent = coordinate(loss.cell) + " 踩雷";
  if (loss.kind === "obvious") {
    const [clue] = loss.clues;
    paragraphs("显然地雷", coordinate(clue.cell) + " 显示 " + clue.count +
      "，周围恰好还有 " + clue.unknown.length + " 个未开格，所以这些格子全是雷。");
  } else if (loss.kind === "local") {
    paragraphs("相邻数字足以证明",
      "假设 " + coordinate(loss.cell) + " 安全，其余高亮数字只允许 " + coordinate(loss.pivot.cell) +
      " 周围有 " + formatCounts(loss.implied) + " 颗雷，但它实际显示 " + loss.pivot.count +
      "。因此 " + coordinate(loss.cell) + " 是必然地雷。");
  } else {
    const { mineCount } = game.config;
    const min = Math.max(0, mineCount - loss.capacity);
    const outside = loss.capacity === loss.outside
      ? "相邻区域之外有 " + loss.outside + " 个未开格。"
      : "相邻区域之外有 " + loss.outside + " 个未开格。假设落点安全，只剩 " + loss.capacity + " 格可放雷。";
    paragraphs("需要全盘雷数",
      "假设 " + coordinate(loss.cell) + " 安全，高亮数字允许相邻区域有 " + formatCounts(loss.counts) + " 颗雷。",
      outside + " 全盘有 " + mineCount + " 颗雷，因此相邻区域需要有 " +
      (min === mineCount ? mineCount : min + "–" + mineCount) + " 颗雷。两组数量没有交集，所以 " +
      coordinate(loss.cell) + " 是必然地雷。");
  }
  statusBody.firstElementChild.className = "explanation-lead";

  const details = element("details");
  details.append(element("summary", "", "查看高亮线索"));
  const list = element("ul");
  for (const clue of loss.clues) {
    list.append(element("li", "", coordinate(clue.cell) + " 显示 " + clue.count +
      "，它的未开邻居是 " + clue.unknown.map(coordinate).join("、") + "。"));
  }
  if (loss.clues.length) {
    details.append(list);
    statusBody.append(details);
  }
}

function updateTiles(state) {
  openStat.textContent = state.opened.size;
  flagStat.textContent = "已标记 " + state.flags.size + " 处";
  const evidence = new Set(state.loss?.clues.map((clue) => clue.cell));

  for (const [cell, tile] of tiles.entries()) {
    const opened = state.opened.get(cell);
    const flagged = state.flags.has(cell);
    const obvious = hints.checked && state.obvious.has(cell);
    const exploded = state.loss?.cell === cell;
    const available = state.status === "playing" && opened === undefined;
    tile.classList.toggle("available", available);
    tile.classList.toggle("opened", opened !== undefined);
    tile.classList.toggle("flagged", flagged);
    tile.classList.toggle("obvious", obvious);
    tile.classList.toggle("evidence", evidence.has(cell));
    tile.classList.toggle("detonated", exploded);
    tile.dataset.value = opened ?? "";
    tile.textContent = exploded ? "✹" : flagged ? "⚑" : obvious ? "•" : opened || "";
    const description = [
      coordinate(cell),
      opened === undefined ? "未开" : "相邻 " + opened + " 颗雷"
    ];
    if (flagged) description.push("已标记");
    if (obvious && !exploded) description.push("显然地雷");
    if (exploded) description.push("踩雷");
    if (evidence.has(cell)) description.push("推理线索");
    tile.setAttribute("aria-label", description.join("，"));
  }
}

function updateFate(count) {
  const changed = count > 0;
  if (fateCount.textContent !== String(count)) fateCount.textContent = count;
  fateStat.hidden = !changed;
  playfield.classList.toggle("fate-changed", changed);
}

function update(result) {
  updateTiles(game);
  updateFate(game.fateChanges);
  statusPanel.dataset.state = game.status;
  if (game.status === "lost") {
    showLoss(game.loss);
  } else if (game.status === "won") {
    statusTitle.textContent = "扫雷完成";
    paragraphs(game.config.safeCount + " 个安全格已全部打开。", "本局改变命运 " + game.fateChanges + " 次。");
    statusBody.lastElementChild.className = "fate-text";
  } else if (!game.opened.size) {
    statusTitle.textContent = "选择第一格";
    paragraphs(rejection[result] ?? "开局可以点任意格，第一下总是安全。");
  } else {
    statusTitle.textContent = "继续扫雷";
    paragraphs(rejection[result] ?? "可以在全盘选择下一格。");
  }
}

function moveFocus(cell, focus = false) {
  tiles[focusCell].tabIndex = -1;
  focusCell = cell;
  tiles[cell].tabIndex = 0;
  if (focus) tiles[cell].focus();
}

// A single chord can relocate several mines. Keep the visible board just before each reveal.
function queueFateChange(cell) {
  fateQueue.push({
    cell, count: game.fateChanges, status: "playing",
    opened: new Map(game.opened), flags: new Set(game.flags), obvious: game.obvious
  });
}

function setGlitch(active) {
  board.classList.toggle("glitch", active);
  fateStat.classList.toggle("changed", active);
}

function setAnimating(active) {
  board.setAttribute("aria-busy", String(active));
  hints.disabled = autoExpand.disabled = active;
  if (!active) setGlitch(false);
}

async function play(result) {
  if (autoExpand.checked) result = game.autoChord() ?? result;
  if (fateQueue.length) {
    const currentGame = game;
    cancelTouch();
    setAnimating(true);
    for (const frame of fateQueue.splice(0)) {
      updateTiles(frame);
      const tile = tiles[frame.cell];
      const mine = mineTemplate.content.firstElementChild.cloneNode(true);
      tile.classList.add("fate-target");
      tile.append(mine);
      // Follow CSS timing, including reduced motion. Restarting cancels the animation.
      const waitForMine = () => mine.getAnimations?.()[0]?.finished.catch(() => {});
      await waitForMine();
      if (game !== currentGame) return;
      updateFate(frame.count);
      setGlitch(true);
      await waitForMine();
      if (game !== currentGame) return;
      tile.classList.remove("fate-target");
      mine.remove();
      setGlitch(false);
    }
    setAnimating(false);
  }
  update(result);
}

function cancelTouch() {
  if (!touch) return;
  clearTimeout(touch.timer);
  touch = undefined;
}

function touchMoved(event) {
  return Math.hypot(event.clientX - touch.x, event.clientY - touch.y) > touchSlop;
}

// Keep focus and scrolling available, but don't act on a board mid-replay.
for (const eventName of ["pointerdown", "mousedown", "click", "dblclick", "contextmenu", "keydown"]) {
  board.addEventListener(eventName, (event) => {
    if (board.getAttribute("aria-busy") !== "true") return;
    if (eventName === "keydown" && !["f", "enter", " "].includes(event.key.toLowerCase())) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}

board.addEventListener("pointerdown", (event) => {
  cancelTouch();
  lastTouchTile = undefined;
  if (event.pointerType !== "touch") return;
  const tile = event.target.closest(".tile");
  if (!tile) return;
  lastTouchTile = tile;
  if (!event.isPrimary) return;

  const cell = Number(tile.dataset.cell);
  touch = {
    id: event.pointerId,
    cell,
    x: event.clientX,
    y: event.clientY,
    held: false,
    timer: setTimeout(() => {
      touch.held = true;
      if (!game.opened.has(cell)) play(game.flag(cell));
    }, touchHoldMs)
  };
});

board.addEventListener("pointermove", (event) => {
  if (touch?.id === event.pointerId && touchMoved(event)) cancelTouch();
});

board.addEventListener("pointerup", (event) => {
  if (touch?.id !== event.pointerId) return;
  const { cell, held } = touch;
  const moved = touchMoved(event);
  cancelTouch();
  if (held || moved) return;
  if (game.opened.has(cell)) play(game.chord(cell));
  else play(flagMode.checked ? game.flag(cell) : game.open(cell));
});

for (const eventName of ["pointercancel", "lostpointercapture"]) {
  board.addEventListener(eventName, (event) => {
    if (touch?.id === event.pointerId) cancelTouch();
  });
}

// Touch is handled above. Ignore the mouse-style events that some browsers emit afterward.
for (const eventName of ["click", "dblclick", "contextmenu"]) {
  board.addEventListener(eventName, (event) => {
    const touchCompatibilityEvent = event.detail !== 0 && lastTouchTile?.contains(event.target);
    const touchContextMenu = eventName === "contextmenu" && lastTouchTile?.contains(event.target);
    if (event.pointerType === "touch" || touchCompatibilityEvent || touchContextMenu) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
}

function renderBoard() {
  const { size } = game.config;
  focusCell = Math.floor(size / 2) * (size + 1);
  tiles.length = 0;
  board.replaceChildren();
  board.parentElement.scrollLeft = 0;

  const header = element("div", "board-row");
  header.setAttribute("role", "row");
  const corner = element("span", "axis");
  corner.setAttribute("role", "columnheader");
  header.append(corner);
  for (const letter of letters.slice(0, size)) {
    const label = element("span", "axis", letter);
    label.setAttribute("role", "columnheader");
    header.append(label);
  }
  board.append(header);

  for (let row = 0; row < size; row++) {
    const rowElement = element("div", "board-row");
    rowElement.setAttribute("role", "row");
    const rowLabel = element("span", "axis", String(row + 1));
    rowLabel.setAttribute("role", "rowheader");
    rowElement.append(rowLabel);
    for (let column = 0; column < size; column++) {
      const cell = row * size + column;
      const tile = element("button", "tile");
      tile.type = "button";
      tile.dataset.cell = cell;
      tile.tabIndex = cell === focusCell ? 0 : -1;
      const gridCell = element("div");
      gridCell.setAttribute("role", "gridcell");
      gridCell.append(tile);
      rowElement.append(gridCell);
      tiles.push(tile);
      tile.addEventListener("focus", () => moveFocus(cell));
      let bothButtons = false;
      tile.addEventListener("mousedown", (event) => {
        if (event.button !== 0 && event.button !== 2) return;
        bothButtons = (event.buttons & 3) === 3;
        if (!bothButtons) return;
        event.preventDefault();
        play(game.chord(cell));
      });
      tile.addEventListener("click", (event) => {
        if (bothButtons && event.detail !== 0) return;
        if (game.opened.has(cell)) {
          if (event.detail === 0) play(game.chord(cell));
          return;
        }
        play(flagMode.checked ? game.flag(cell) : game.open(cell));
      });
      tile.addEventListener("dblclick", () => {
        if (!bothButtons) play(game.chord(cell));
      });
      tile.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        if (!bothButtons && !game.opened.has(cell)) play(game.flag(cell));
      });
      tile.addEventListener("keydown", (event) => {
        if (event.key.toLowerCase() === "f") {
          event.preventDefault();
          play(game.flag(cell));
          return;
        }
        const movement = {
          ArrowLeft: [row, column - 1], ArrowRight: [row, column + 1],
          ArrowUp: [row - 1, column], ArrowDown: [row + 1, column]
        }[event.key];
        if (!movement) return;
        event.preventDefault();
        const [nextRow, nextColumn] = movement;
        if (nextRow >= 0 && nextRow < size && nextColumn >= 0 && nextColumn < size) {
          moveFocus(nextRow * size + nextColumn, true);
        }
      });
    }
    board.append(rowElement);
  }
}

hints.addEventListener("change", () => {
  game.hints = hints.checked;
  if (hintsHelp.contains(activeTooltip ?? null)) hideTooltip();
  hintsHelp.textContent = hints.checked
    ? "替你找出显然地雷并标红，红格只能插旗。"
    : "开启后会替你找出显然地雷并标红。";
  annotateTerms(hintsHelp);
  play();
});

autoExpand.addEventListener("change", () => play());

function startGame(seed) {
  cancelTouch();
  lastTouchTile = undefined;
  fateQueue.length = 0;
  setAnimating(false);
  game = new Game({ difficulty: difficulty.value, hints: hints.checked, seed, onRelocate: queueFateChange });
  currentSeed.value = game.seed;
  seedInput.value = "";
  seedInput.removeAttribute("aria-invalid");
  seedStatus.textContent = "";
  flagMode.checked = false;
  shell.dataset.difficulty = game.difficulty;
  const { size, mineCount, safeCount, label } = game.config;
  mineStat.textContent = mineCount;
  openTotal.textContent = safeCount;
  ruleSafeCount.textContent = safeCount;
  boardSize.textContent = label + " · " + size + " × " + size;
  board.setAttribute("aria-label", size + " 行 " + size + " 列的扫雷棋盘");
  board.style.setProperty("--board-columns", size);
  renderBoard();
  update();
}

document.querySelector("#restart").addEventListener("click", () => startGame());
difficulty.addEventListener("change", () => startGame());

document.querySelector("#seed-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const seed = normalizeSeed(seedInput.value);
  if (seed === null) {
    seedInput.setAttribute("aria-invalid", "true");
    seedStatus.textContent = "请输入 8 位种子，可使用数字 0–9 和字母 A–F。";
    seedInput.focus();
    return;
  }
  startGame(seed);
  seedStatus.textContent = "已按种子 " + seed + " 开局。";
});

seedInput.addEventListener("input", () => {
  if (seedInput.hasAttribute("aria-invalid")) {
    seedInput.removeAttribute("aria-invalid");
    seedStatus.textContent = "";
  }
});

document.querySelector("#copy-seed").addEventListener("click", async () => {
  const seed = currentSeed.value;
  try {
    await navigator.clipboard.writeText(seed);
    if (currentSeed.value === seed) seedStatus.textContent = "已复制种子 " + seed + "。";
  } catch {
    if (currentSeed.value !== seed) return;
    currentSeed.focus();
    currentSeed.select();
    seedStatus.textContent = document.execCommand?.("copy")
      ? "已复制种子 " + seed + "。"
      : "已选中种子，可手动复制。";
  }
});

for (const section of document.querySelectorAll(".controls, .rules")) annotateTerms(section);
startGame();
