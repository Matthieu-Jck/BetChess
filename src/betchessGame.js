import { Chess } from "chess.js";

// Authoritative BetChess rules. One instance per game, no I/O: the socket
// layer feeds it player intents and sends each player `toState(color)`.
//
// Turn flow for the side to move:
//   1. "move" stage: one move, or two if their last bet hit (a bonus turn).
//      - The second move may not use a piece that moved in the first move.
//      - A first move that gives check ends the turn (the bonus is lost),
//        so a king can never be captured.
//      - If no legal second move exists, the bonus is lost.
//   2. The opponent's secret bet on this turn is resolved and revealed.
//   3. "bet" stage: predict the opponent's next move (skipped on White's
//      very first turn). A bet hits if it matches any move of that turn.

export const DEFAULT_INITIAL_MS = 20 * 60 * 1000;

const COLOR_NAMES = { b: "black", w: "white" };
const PROMOTIONS = new Set(["q", "r", "b", "n"]);
const SQUARE = /^[a-h][1-8]$/;

const other = (color) => (color === "w" ? "b" : "w");

const toMovePayload = (move, turnIndex) => ({
  captured: move.captured ?? null,
  color: COLOR_NAMES[move.color],
  flags: move.flags,
  from: move.from,
  promotion: move.promotion ?? null,
  san: move.san,
  to: move.to,
  turnIndex
});

export class RuleError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export class BetChessGame {
  constructor({ id, white, black, fen, initialMs = DEFAULT_INITIAL_MS, incrementMs = 0, now = Date.now() }) {
    this.id = id;
    this.players = { b: black, w: white };
    this.chess = new Chess(fen);
    this.status = "active";
    this.result = null;

    this.turn = this.chess.turn();
    this.turnIndex = 0;
    this.stage = "move";
    this.allowance = 1;
    this.turnMoves = [];
    this.betRequired = false; // White's first turn has no bet: Black has not moved yet.
    this.bonusLost = null;
    this.betReveal = null;

    this.bonusPending = { b: false, w: false };
    this.bets = { b: null, w: null };
    this.moves = [];
    this.turns = [];

    this.clock = {
      incrementMs,
      remaining: { b: initialMs, w: initialMs },
      running: this.turn,
      since: now
    };
  }

  colorOf(username) {
    if (this.players.w === username) {
      return "w";
    }

    if (this.players.b === username) {
      return "b";
    }

    return null;
  }

  opponentOf(username) {
    const color = this.colorOf(username);
    return color ? this.players[other(color)] : null;
  }

  // --- clocks -------------------------------------------------------------

  remainingMs(color, now = Date.now()) {
    const base = this.clock.remaining[color];
    if (this.clock.running !== color) {
      return base;
    }

    return Math.max(0, base - (now - this.clock.since));
  }

  msUntilFlag(now = Date.now()) {
    if (this.status !== "active" || !this.clock.running) {
      return null;
    }

    return this.remainingMs(this.clock.running, now);
  }

  // Ends the game if the side to move has run out of time. Returns true if it did.
  checkTimeout(now = Date.now()) {
    if (this.status !== "active" || !this.clock.running) {
      return false;
    }

    const loser = this.clock.running;
    if (this.remainingMs(loser, now) > 0) {
      return false;
    }

    const winner = other(loser);
    this.finish(
      {
        reason: "timeout",
        text: `${this.players[winner]} wins on time against ${this.players[loser]}.`,
        winner
      },
      now
    );
    return true;
  }

  stopClock(now) {
    const running = this.clock.running;
    if (running) {
      this.clock.remaining[running] = this.remainingMs(running, now);
    }

    this.clock.running = null;
    this.clock.since = now;
  }

  passClock(now) {
    const mover = this.clock.running;
    this.clock.remaining[mover] = this.remainingMs(mover, now) + this.clock.incrementMs;
    this.clock.running = other(mover);
    this.clock.since = now;
  }

  // --- player actions -----------------------------------------------------

  assertCanAct(color, stage, now) {
    if (this.checkTimeout(now) || this.status !== "active") {
      throw new RuleError("gameOver");
    }

    if (color !== this.turn) {
      throw new RuleError("notYourTurn");
    }

    if (this.stage !== stage) {
      throw new RuleError(stage === "move" ? "betExpected" : "moveExpected");
    }
  }

  blockedSquares() {
    if (this.turnMoves.length === 0) {
      return [];
    }

    // Squares now holding the pieces moved this turn (king and rook after castling).
    const first = this.turnMoves[0];
    const squares = [first.to];
    const rank = first.to[1];
    if (first.flags.includes("k")) {
      squares.push(`f${rank}`);
    }

    if (first.flags.includes("q")) {
      squares.push(`d${rank}`);
    }

    return squares;
  }

  move(color, { from, to, promotion } = {}, now = Date.now()) {
    this.assertCanAct(color, "move", now);

    if (!SQUARE.test(from) || !SQUARE.test(to)) {
      throw new RuleError("illegalMove");
    }

    if (this.blockedSquares().includes(from)) {
      throw new RuleError("samePiece");
    }

    const piece = String(promotion ?? "q").toLowerCase();
    let move;
    try {
      move = this.chess.move({ from, to, promotion: PROMOTIONS.has(piece) ? piece : "q" });
    } catch (_error) {
      throw new RuleError("illegalMove");
    }

    const payload = toMovePayload(move, this.turnIndex);
    this.turnMoves.push(payload);
    this.moves.push(payload);

    const wantsAnotherMove = this.turnMoves.length < this.allowance;
    if (wantsAnotherMove && this.chess.inCheck()) {
      this.bonusLost = "check";
    } else if (wantsAnotherMove) {
      // Hand the move back to the same side without losing history.
      this.chess.setTurn(color);
      if (this.hasLegalSecondMove()) {
        return;
      }

      this.chess.setTurn(other(color));
      this.bonusLost = "noMove";
    }

    this.finishMovingPhase(now);
  }

  hasLegalSecondMove() {
    const blocked = this.blockedSquares();
    return this.chess.moves({ verbose: true }).some((move) => !blocked.includes(move.from));
  }

  placeBet(color, { from, to } = {}, now = Date.now()) {
    this.assertCanAct(color, "bet", now);

    // The engine has the opponent to move here, so a bet must be one of their legal moves.
    const legal = this.chess.moves({ verbose: true }).some((move) => move.from === from && move.to === to);
    if (!legal) {
      throw new RuleError("illegalBet");
    }

    this.bets[color] = { from, to };
    this.endTurn(now);
  }

  resign(color, now = Date.now()) {
    if (this.status !== "active") {
      throw new RuleError("gameOver");
    }

    const winner = other(color);
    this.finish(
      {
        reason: "surrender",
        text: `${this.players[winner]} wins because ${this.players[color]} surrendered.`,
        winner
      },
      now
    );
  }

  abandon(color, now = Date.now()) {
    if (this.status !== "active") {
      return;
    }

    const winner = other(color);
    this.finish(
      {
        reason: "disconnected",
        text: `${this.players[winner]} wins because ${this.players[color]} disconnected.`,
        winner
      },
      now
    );
  }

  // --- turn bookkeeping ---------------------------------------------------

  finishMovingPhase(now) {
    const mover = this.turn;
    const bettor = other(mover);
    const bet = this.bets[bettor];

    if (bet) {
      const hit = this.turnMoves.some((move) => move.from === bet.from && move.to === bet.to);
      this.betReveal = { by: COLOR_NAMES[bettor], from: bet.from, hit, to: bet.to };
      this.bonusPending[bettor] = hit;
      this.bets[bettor] = null;
    }

    const ending = this.detectGameEnd(mover);
    if (ending) {
      this.recordTurn();
      this.finish(ending, now);
      return;
    }

    if (this.betRequired) {
      this.stage = "bet";
      return;
    }

    this.endTurn(now);
  }

  detectGameEnd(mover) {
    const chess = this.chess;

    if (chess.isCheckmate()) {
      return { reason: "checkmate", text: `${this.players[mover]} wins by checkmate.`, winner: mover };
    }

    if (chess.isStalemate()) {
      return { reason: "stalemate", text: "Draw by stalemate.", winner: null };
    }

    if (chess.isInsufficientMaterial()) {
      return { reason: "insufficient", text: "Draw by insufficient material.", winner: null };
    }

    if (chess.isThreefoldRepetition()) {
      return { reason: "repetition", text: "Draw by repetition.", winner: null };
    }

    if (chess.isDrawByFiftyMoves()) {
      return { reason: "fiftyMoves", text: "Draw by fifty-move rule.", winner: null };
    }

    return null;
  }

  recordTurn() {
    this.turns.push({
      allowance: this.allowance,
      betReveal: this.betReveal,
      bonusLost: this.bonusLost,
      color: COLOR_NAMES[this.turn],
      index: this.turnIndex,
      moves: this.turnMoves
    });
  }

  endTurn(now) {
    this.recordTurn();
    this.passClock(now);

    const next = other(this.turn);
    this.turn = next;
    this.turnIndex += 1;
    this.stage = "move";
    this.allowance = this.bonusPending[next] ? 2 : 1;
    this.bonusPending[next] = false;
    this.turnMoves = [];
    this.betRequired = true;
    this.bonusLost = null;
    this.betReveal = null;
  }

  finish(result, now) {
    this.stopClock(now);
    this.status = "finished";
    this.result = { ...result, winner: result.winner ? COLOR_NAMES[result.winner] : null };
  }

  // --- views --------------------------------------------------------------

  // What one player is allowed to see. The opponent's pending bet stays secret.
  toState(color, now = Date.now()) {
    const lastTurn = this.turns.at(-1) ?? null;

    return {
      allowance: this.allowance,
      betRequired: this.betRequired,
      betReveal: this.betReveal,
      black: this.players.b,
      blockedSquares: this.blockedSquares(),
      bonusLost: this.bonusLost,
      clock: {
        black: this.remainingMs("b", now),
        running: this.clock.running ? COLOR_NAMES[this.clock.running] : null,
        white: this.remainingMs("w", now)
      },
      fen: this.chess.fen(),
      gameId: this.id,
      lastTurn,
      moves: this.moves,
      myBet: color ? this.bets[color] : null,
      result: this.result,
      stage: this.stage,
      status: this.status,
      turn: COLOR_NAMES[this.turn],
      turnIndex: this.turnIndex,
      turnMoves: this.turnMoves,
      white: this.players.w,
      you: color ? COLOR_NAMES[color] : null
    };
  }
}
