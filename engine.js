(function () {
  "use strict";

  function makeDifficulty(label, size, mineCount) {
    const cells = Array.from({ length: size * size }, (_, cell) => cell);
    const neighbors = cells.map((cell) => cells.filter((other) =>
      other !== cell &&
      Math.abs(Math.floor(other / size) - Math.floor(cell / size)) <= 1 &&
      Math.abs(other % size - cell % size) <= 1
    ));
    return { label, size, mineCount, safeCount: cells.length - mineCount, cells, neighbors };
  }

  const difficulties = {
    beginner: makeDifficulty("初级", 9, 10),
    intermediate: makeDifficulty("中级", 16, 40)
  };

  function normalizeSeed(value) {
    const seed = typeof value === "string" ? value.trim() : "";
    return /^[0-9a-f]{8}$/i.test(seed) ? seed.toUpperCase() : null;
  }

  function generateSeed() {
    const [value] = globalThis.crypto.getRandomValues(new Uint32Array(1));
    return value.toString(16).padStart(8, "0").toUpperCase();
  }

  // Mulberry32 uses a 32-bit state so a seed gives the same sequence in every browser.
  function seededRandom(seed) {
    let state = Number.parseInt(seed, 16);
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
    };
  }

  function sample(candidates, count, random) {
    const pool = [...candidates];
    for (let i = 0; i < count; i++) {
      const pick = i + Math.floor(random() * (pool.length - i));
      [pool[i], pool[pick]] = [pool[pick], pool[i]];
    }
    return pool.slice(0, count);
  }

  function readBoard(opened, { neighbors, cells, mineCount } = difficulties.beginner) {
    const clues = [];
    for (const [cell, count] of opened) {
      const unknown = neighbors[cell].filter((neighbor) => !opened.has(neighbor));
      if (unknown.length) clues.push({ cell, count, unknown });
    }
    const frontier = new Set(clues.flatMap((clue) => clue.unknown));
    const outside = cells.filter((cell) => !opened.has(cell) && !frontier.has(cell));
    return { clues, frontier, outside, mineCount };
  }

  function partition(variables, clues) {
    const touching = new Map([...variables].map((cell) => [cell, []]));
    for (const clue of clues) {
      for (const cell of clue.unknown) touching.get(cell).push(clue);
    }
    const seen = new Set();
    const components = [];
    for (const cell of variables) {
      if (seen.has(cell)) continue;
      const component = { cells: new Set([cell]), clues: new Set() };
      seen.add(cell);
      for (const next of component.cells) {
        for (const clue of touching.get(next)) {
          if (component.clues.has(clue)) continue;
          component.clues.add(clue);
          for (const neighbor of clue.unknown) {
            component.cells.add(neighbor);
            seen.add(neighbor);
          }
        }
      }
      components.push(component);
    }
    return components;
  }

  // Keep one witness per attainable mine count for each residual constraint state.
  function componentLayouts(component, safe, limit) {
    const clues = [...component.clues];
    const variables = [...component.cells].filter((cell) => cell !== safe);
    const touching = new Map(variables.map((cell) => [
      cell,
      clues.flatMap((clue, i) => clue.unknown.includes(cell) ? [i] : [])
    ]));
    const remaining = clues.map((clue) => clue.unknown.length - Number(clue.unknown.includes(safe)));
    const required = clues.map((clue) => clue.count);
    if (required.some((count, i) => count < 0 || count > remaining[i])) return new Map();

    // Visiting nearby variables together lets resolved constraints drop out of the memo state.
    const ordered = [];
    const visitedClues = new Set();
    while (variables.length) {
      variables.sort((left, right) => {
        const priority = (cell) => touching.get(cell).reduce(
          (sum, index) => sum + (visitedClues.has(index) ? 10 : 1), 0
        );
        return priority(right) - priority(left);
      });
      const cell = variables.shift();
      ordered.push(cell);
      for (const index of touching.get(cell)) visitedClues.add(index);
    }

    const memo = ordered.map(() => new Map());
    function search(index, budget) {
      if (index === ordered.length) return new Map([[0, []]]);
      const key = budget + "|" + required.join(",");
      if (memo[index].has(key)) return memo[index].get(key);
      const cell = ordered[index];
      const affected = touching.get(cell);
      for (const clue of affected) remaining[clue]--;
      const layouts = new Map();
      for (const value of [0, 1]) {
        if (value > budget) break;
        for (const clue of affected) required[clue] -= value;
        if (affected.every((clue) => required[clue] >= 0 && required[clue] <= remaining[clue])) {
          for (const [count, witness] of search(index + 1, budget - value)) {
            if (!layouts.has(count + value)) layouts.set(count + value, value ? [cell, ...witness] : witness);
          }
        }
        for (const clue of affected) required[clue] += value;
      }
      for (const clue of affected) remaining[clue]++;
      memo[index].set(key, layouts);
      return layouts;
    }
    return search(0, limit);
  }

  function frontierLayouts(frontier, clues, safe, limit) {
    let layouts = new Map([[0, []]]);
    for (const component of partition(frontier, clues)) {
      const next = new Map();
      for (const [count, witness] of componentLayouts(component, safe, limit)) {
        for (const [previous, earlier] of layouts) {
          const total = previous + count;
          if (total <= limit && !next.has(total)) next.set(total, [...earlier, ...witness]);
        }
      }
      layouts = next;
      if (!layouts.size) break;
    }
    return layouts;
  }

  function outsideCapacity(board, safe) {
    return board.outside.length - Number(board.outside.includes(safe));
  }

  function compatibleLayout(board, safe, { clues = board.clues, random } = {}) {
    const { mineCount } = board;
    const needAtLeast = Math.max(0, mineCount - outsideCapacity(board, safe));
    for (const [count, witness] of frontierLayouts(board.frontier, clues, safe, mineCount)) {
      if (count < needAtLeast) continue;
      const outside = board.outside.filter((cell) => cell !== safe);
      const extra = random ? sample(outside, mineCount - count, random) : outside.slice(0, mineCount - count);
      return new Set([...witness, ...extra]);
    }
    return null;
  }

  function withoutRedundantClues(clues, contradicts) {
    let needed = [...clues];
    for (const clue of clues) {
      const candidate = needed.filter((other) => other !== clue);
      if (contradicts(candidate)) needed = candidate;
    }
    return needed;
  }

  function explainMine(board, cell) {
    const direct = board.clues.find((clue) => clue.count === clue.unknown.length && clue.unknown.includes(cell));
    if (direct) return { kind: "obvious", clues: [direct], cell };

    const local = partition(board.frontier, board.clues).find((component) => component.cells.has(cell));
    if (local && !componentLayouts(local, cell, local.cells.size).size) {
      const canSatisfy = (clues) => frontierLayouts(local.cells, clues, cell, local.cells.size).size > 0;
      const clues = withoutRedundantClues(local.clues, (subset) => !canSatisfy(subset));
      const pivot = clues.at(-1);
      const implied = Array.from({ length: pivot.unknown.length + 1 }, (_, count) => count)
        .filter((count) => canSatisfy([...clues.slice(0, -1), { ...pivot, count }]));
      return { kind: "local", clues, cell, pivot, implied };
    }

    const clues = withoutRedundantClues(board.clues, (subset) => !compatibleLayout(board, cell, { clues: subset }));
    const counts = [...frontierLayouts(board.frontier, clues, cell, board.frontier.size).keys()]
      .sort((left, right) => left - right);
    return {
      kind: "total", clues, cell, counts,
      outside: board.outside.length,
      capacity: outsideCapacity(board, cell)
    };
  }

  class Game {
    constructor({ difficulty = "beginner", mines, opened, hints = true, seed, random, onRelocate } = {}) {
      if (!Object.hasOwn(difficulties, difficulty)) throw new RangeError("Unknown difficulty: " + difficulty);
      this.difficulty = difficulty;
      this.config = difficulties[difficulty];
      const { cells, mineCount, safeCount } = this.config;
      if (seed === undefined && random === undefined) seed = generateSeed();
      this.seed = seed === undefined ? undefined : normalizeSeed(seed);
      if (this.seed === null) throw new RangeError("Invalid seed: " + seed);
      this.random = this.seed === undefined ? random : seededRandom(this.seed);
      this.mines = new Set(mines ?? sample(cells, mineCount, this.random));
      this.opened = new Map(opened);
      this.flags = new Set();
      this.fateChanges = 0;
      this.onRelocate = onRelocate;
      this.hints = hints;
      this.status = this.opened.size === safeCount ? "won" : "playing";
      this.loss = null;
      this.refresh();
    }

    refresh() {
      this.board = readBoard(this.opened, this.config);
      this.obvious = new Set(this.board.clues
        .filter((clue) => clue.count === clue.unknown.length)
        .flatMap((clue) => clue.unknown));
    }

    open(cell) {
      const { cells, neighbors, safeCount } = this.config;
      if (!Number.isInteger(cell) || cell < 0 || cell >= cells.length ||
          this.status !== "playing" || this.opened.has(cell)) return "ignored";
      if (this.flags.has(cell)) return "flagged";
      if (this.hints && this.obvious.has(cell)) return "protected";
      if (this.mines.has(cell)) {
        const replacement = this.obvious.has(cell)
          ? null
          : compatibleLayout(this.board, cell, { random: this.random });
        if (!replacement) {
          this.loss = explainMine(this.board, cell);
          this.status = "lost";
          return "lost";
        }
        this.mines = replacement;
        this.fateChanges++;
        this.onRelocate?.(cell);
      }

      const reveal = new Set([cell]);
      for (const next of reveal) {
        if (this.opened.has(next) || this.flags.has(next)) continue;
        const count = neighbors[next].filter((neighbor) => this.mines.has(neighbor)).length;
        this.opened.set(next, count);
        if (count === 0) {
          for (const neighbor of neighbors[next]) reveal.add(neighbor);
        }
      }
      if (this.opened.size === safeCount) this.status = "won";
      this.refresh();
      return this.status === "won" ? "won" : "opened";
    }

    flag(cell) {
      if (this.status !== "playing" || !this.board.frontier.has(cell)) return "flagOutside";
      if (this.flags.delete(cell)) return "unflagged";
      this.flags.add(cell);
      return "flaggedNow";
    }

    chordPlan(cell) {
      const unknown = this.config.neighbors[cell].filter((neighbor) => !this.opened.has(neighbor));
      const unflagged = unknown.filter((neighbor) => !this.flags.has(neighbor));
      const mark = unflagged.filter((neighbor) => this.hints && this.obvious.has(neighbor));
      if (unknown.length - unflagged.length + mark.length !== this.opened.get(cell)) return null;
      if (!unflagged.length) return null;
      return { mark, targets: unflagged.filter((neighbor) => !mark.includes(neighbor)) };
    }

    chord(cell) {
      if (this.status !== "playing" || !this.opened.has(cell)) return "ignored";
      const plan = this.chordPlan(cell);
      if (!plan) return "chordUnavailable";
      for (const neighbor of plan.mark) this.flags.add(neighbor);
      for (const neighbor of plan.targets) {
        const result = this.open(neighbor);
        if (result === "protected") this.flags.add(neighbor);
        if (result === "won" || result === "lost") return result;
      }
      return "chorded";
    }

    autoChord() {
      let result;
      while (this.status === "playing") {
        const cell = [...this.opened.keys()].find((opened) => this.chordPlan(opened));
        if (cell === undefined) break;
        result = this.chord(cell);
      }
      return result;
    }
  }

  const { size, mineCount, neighbors } = difficulties.beginner;
  const api = { Game, difficulties, size, mineCount, neighbors, normalizeSeed, readBoard, frontierLayouts, compatibleLayout };
  if (typeof module === "object" && module.exports) module.exports = api;
  else globalThis.Minesweeper = api;
})();
