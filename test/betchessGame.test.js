import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BetChessGame, RuleError } from "../src/betchessGame.js";

const newGame = (options = {}) => new BetChessGame({ black: "bob", id: "game-1", now: 0, white: "alice", ...options });

const sq = (text) => {
  const [from, to] = text.split("-");
  return { from, to };
};

// Plays one whole turn: one or two moves, then the bet if one is due.
const playTurn = (game, color, moves, bet) => {
  for (const move of [].concat(moves)) {
    game.move(color, sq(move), 0);
  }

  if (bet && game.status === "active") {
    game.placeBet(color, sq(bet), 0);
  }
};

const rejects = (fn, code) => assert.throws(fn, (error) => error instanceof RuleError && error.code === code);

describe("turn flow", () => {
  it("skips the bet on White's first turn only", () => {
    const game = newGame();
    playTurn(game, "w", "e2-e4");
    assert.equal(game.turn, "b");
    assert.equal(game.stage, "move");

    game.move("b", sq("e7-e5"), 0);
    assert.equal(game.stage, "bet");
    assert.equal(game.turn, "b");
  });

  it("rejects moves out of turn, in the wrong stage, or illegal", () => {
    const game = newGame();
    rejects(() => game.move("b", sq("e7-e5"), 0), "notYourTurn");
    rejects(() => game.move("w", sq("e2-e5"), 0), "illegalMove");
    rejects(() => game.move("w", { from: "zz", to: "e4" }, 0), "illegalMove");
    rejects(() => game.placeBet("w", sq("e7-e5"), 0), "moveExpected");

    playTurn(game, "w", "e2-e4");
    game.move("b", sq("e7-e5"), 0);
    rejects(() => game.move("b", sq("d7-d5"), 0), "betExpected");
    rejects(() => game.placeBet("b", sq("e4-e6"), 0), "illegalBet");
    rejects(() => game.placeBet("b", sq("e7-e5"), 0), "illegalBet");
  });

  it("keeps a player's pending bet hidden from the opponent", () => {
    const game = newGame();
    playTurn(game, "w", "e2-e4");
    playTurn(game, "b", "e7-e5", "g1-f3");

    assert.deepEqual(game.toState("b").myBet, sq("g1-f3"));
    assert.equal(game.toState("w").myBet, null);
    assert.equal(JSON.stringify(game.toState("w")).includes("g1"), false);
  });
});

describe("bets and bonus turns", () => {
  it("grants a bonus turn after a correct bet and reveals it", () => {
    const game = newGame();
    playTurn(game, "w", "e2-e4");
    playTurn(game, "b", "e7-e5", "g1-f3");
    game.move("w", sq("g1-f3"), 0);

    assert.deepEqual(game.betReveal, { by: "black", from: "g1", hit: true, to: "f3" });
    game.placeBet("w", sq("a7-a6"), 0);
    assert.equal(game.allowance, 2);
    assert.deepEqual(game.toState("w").lastTurn.betReveal, { by: "black", from: "g1", hit: true, to: "f3" });

    game.move("b", sq("b8-c6"), 0);
    assert.equal(game.stage, "move", "black still has the bonus move");
    rejects(() => game.move("b", sq("c6-d4"), 0), "samePiece");
    game.move("b", sq("g8-f6"), 0);
    assert.equal(game.stage, "bet");
  });

  it("gives no bonus after a missed bet", () => {
    const game = newGame();
    playTurn(game, "w", "e2-e4");
    playTurn(game, "b", "e7-e5", "g1-f3");
    playTurn(game, "w", "d2-d4", "a7-a6");

    assert.equal(game.turns.at(-1).betReveal.hit, false);
    assert.equal(game.allowance, 1);
  });

  it("counts a bet that matches the second move of a bonus turn", () => {
    const game = newGame();
    playTurn(game, "w", "e2-e4");
    playTurn(game, "b", "e7-e5", "g1-f3");
    playTurn(game, "w", "g1-f3", "g8-f6"); // black's bet hits; white bets on black
    playTurn(game, "b", ["b8-c6", "g8-f6"], "f1-c4");

    assert.equal(game.turns.at(-1).betReveal.hit, true, "white's bet matched black's second move");
    assert.equal(game.allowance, 2);
  });

  it("ends a bonus turn when the first move gives check, so the king cannot be taken", () => {
    const game = newGame({ fen: "4k3/8/8/8/8/8/8/R3K3 w - - 0 1" });
    game.allowance = 2;
    game.move("w", sq("a1-a8"), 0);

    assert.equal(game.turn, "b", "turn passed to black");
    assert.equal(game.turns.at(-1).bonusLost, "check");
    assert.equal(game.turns.at(-1).moves.length, 1);
    rejects(() => game.move("w", sq("a8-e8"), 0), "notYourTurn");
  });

  it("ends the game when the first bonus move is checkmate", () => {
    const game = newGame();
    playTurn(game, "w", "f2-f3");
    playTurn(game, "b", "e7-e5", "g2-g4");
    playTurn(game, "w", "g2-g4", "a7-a6");
    assert.equal(game.allowance, 2);

    game.move("b", sq("d8-h4"), 0);
    assert.equal(game.status, "finished");
    assert.deepEqual(game.result, { reason: "checkmate", text: "bob wins by checkmate.", winner: "black" });
  });

  it("forfeits the bonus when only the piece that just moved could move again", () => {
    const game = newGame({ fen: "7k/8/p7/P7/8/8/8/4K3 w - - 0 1" });
    game.allowance = 2;
    game.move("w", sq("e1-d1"), 0);

    assert.equal(game.turn, "b");
    assert.equal(game.turns.at(-1).bonusLost, "noMove");
  });

  it("treats the castling rook as moved during a bonus turn", () => {
    const game = newGame({ fen: "r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1" });
    game.allowance = 2;
    game.move("w", sq("e1-g1"), 0);

    assert.deepEqual(game.blockedSquares(), ["g1", "f1"]);
    rejects(() => game.move("w", sq("f1-f2"), 0), "samePiece");
    game.move("w", sq("a1-b1"), 0);
    assert.equal(game.turn, "b");
  });
});

describe("game endings", () => {
  it("ends the game on checkmate in an ordinary turn, with no bet to place", () => {
    const game = newGame();
    playTurn(game, "w", "f2-f3");
    playTurn(game, "b", "e7-e5", "a2-a3"); // a missed bet: no bonus for black
    playTurn(game, "w", "g2-g4", "a7-a6");
    assert.equal(game.allowance, 1);

    game.move("b", sq("d8-h4"), 0);
    assert.equal(game.status, "finished");
    assert.equal(game.result.text, "bob wins by checkmate.");
    assert.equal(game.stage, "move", "never entered the bet stage");
    rejects(() => game.placeBet("b", sq("a7-a6"), 0), "gameOver");
    assert.deepEqual(game.toState("w").lastTurn.moves.map((move) => move.san), ["Qh4#"]);
  });

  it("ends the game on stalemate before the bet stage", () => {
    const game = newGame({ fen: "k7/8/8/2Q5/8/8/8/7K w - - 0 1" });
    game.betRequired = true; // as on any turn after White's first
    game.move("w", sq("c5-b6"), 0);

    assert.equal(game.status, "finished");
    assert.deepEqual(game.result, { reason: "stalemate", text: "Draw by stalemate.", winner: null });
  });

  it("never gets stuck or loses a king across many fast playouts", () => {
    // Seeded playouts that favour mates and captures, so games actually end and
    // bonus turns, lost bonuses and every kind of ending all come up.
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const choose = (options) => {
      const mate = options.find((move) => move.san.endsWith("#"));
      const captures = options.filter((move) => move.captured);
      if (mate) {
        return mate;
      }

      const pool = captures.length > 0 && random() < 0.7 ? captures : options;
      return pool[Math.floor(random() * pool.length)];
    };
    const seen = { bonusLost: new Set(), endings: new Set() };

    for (let gameNumber = 0; gameNumber < 12; gameNumber += 1) {
      const game = newGame();
      for (let step = 0; step < 300 && game.status === "active"; step += 1) {
        const blocked = game.stage === "move" ? game.blockedSquares() : [];
        const options = game.chess.moves({ verbose: true }).filter((move) => !blocked.includes(move.from));
        assert.ok(options.length > 0, `${game.stage} stage with nothing legal to play`);

        const pick = choose(options);
        if (game.stage === "move") {
          game.move(game.turn, { from: pick.from, promotion: pick.promotion, to: pick.to }, 0);
        } else {
          game.placeBet(game.turn, { from: pick.from, to: pick.to }, 0);
        }

        assert.equal(game.chess.findPiece({ color: "w", type: "k" }).length, 1);
        assert.equal(game.chess.findPiece({ color: "b", type: "k" }).length, 1);
        game.turns.forEach((turn) => turn.bonusLost && seen.bonusLost.add(turn.bonusLost));
      }

      if (game.result) {
        seen.endings.add(game.result.reason);
      }
    }

    assert.ok(seen.endings.has("checkmate"), `endings seen: ${[...seen.endings]}`);
    assert.deepEqual([...seen.bonusLost].sort(), ["check", "noMove"]);
  });

  it("detects threefold repetition across turns", () => {
    const game = newGame();
    const cycle = () => {
      playTurn(game, "w", "g1-f3", game.turnIndex === 0 ? undefined : "h7-h6");
      playTurn(game, "b", "g8-f6", "h2-h3");
      playTurn(game, "w", "f3-g1", "h7-h6");
      playTurn(game, "b", "f6-g8", "h2-h3");
    };

    cycle();
    cycle();
    assert.equal(game.status, "finished");
    assert.equal(game.result.reason, "repetition");
    assert.equal(game.result.text, "Draw by repetition.");
  });

  it("flags the side whose clock runs out", () => {
    const game = newGame({ initialMs: 1000 });
    game.move("w", sq("e2-e4"), 400);
    assert.equal(game.remainingMs("w", 400), 600);
    assert.equal(game.clock.running, "b");

    assert.equal(game.checkTimeout(1300), false);
    assert.equal(game.checkTimeout(1400), true);
    assert.equal(game.result.text, "alice wins on time against bob.");
    rejects(() => game.move("b", sq("e7-e5"), 1500), "gameOver");
  });

  it("rejects a move made after the clock has run out", () => {
    const game = newGame({ initialMs: 1000 });
    rejects(() => game.move("w", sq("e2-e4"), 1001), "gameOver");
    assert.equal(game.result.reason, "timeout");
    assert.equal(game.result.winner, "black");
  });

  it("keeps the clock running through the bet stage and adds increments", () => {
    const game = newGame({ incrementMs: 2000, initialMs: 10000 });
    game.move("w", sq("e2-e4"), 1000);
    game.move("b", sq("e7-e5"), 3000);
    assert.equal(game.clock.running, "b", "black still betting");
    game.placeBet("b", sq("g1-f3"), 4000);
    assert.equal(game.clock.remaining.b, 10000 - 3000 + 2000);
    assert.equal(game.clock.remaining.w, 10000 - 1000 + 2000);
  });

  it("handles surrender", () => {
    const game = newGame();
    game.resign("w", 0);
    assert.equal(game.result.text, "bob wins because alice surrendered.");
    rejects(() => game.resign("b", 0), "gameOver");
  });
});

describe("promotion", () => {
  it("promotes to the piece the player picks", () => {
    for (const piece of ["q", "r", "b", "n"]) {
      const game = newGame({ fen: "7k/P7/8/8/8/8/8/K7 w - - 0 1" });
      game.move("w", { from: "a7", promotion: piece, to: "a8" }, 0);
      assert.equal(game.chess.get("a8").type, piece);
      assert.equal(game.moves.at(-1).promotion, piece);
    }
  });
});
