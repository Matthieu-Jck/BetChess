// A simple BetChess opponent for when nobody else is online. It reads the
// game through BetChessGame and acts through the same rules as a person:
// legal moves only, preferring mates, good captures and checks, and a bet
// every turn on the reply it would pick itself.

const PIECE_VALUES = { b: 3, k: 0, n: 3, p: 1, q: 9, r: 5 };

const scoreMove = (move) => {
  let score = 0;
  if (move.san.includes("#")) {
    score += 1000;
  }

  if (move.captured) {
    score += 10 * PIECE_VALUES[move.captured] - PIECE_VALUES[move.piece];
  }

  if (move.san.includes("+")) {
    score += 4;
  }

  if (move.promotion) {
    score += 8 * PIECE_VALUES[move.promotion];
  }

  return score;
};

const pickBest = (moves, random) => {
  let best = null;
  let bestScore = -Infinity;
  for (const move of moves) {
    const score = scoreMove(move) + random() * 3;
    if (score > bestScore) {
      best = move;
      bestScore = score;
    }
  }

  return best;
};

export const chooseBotMove = (game, random = Math.random) => {
  const blocked = game.blockedSquares();
  const moves = game.chess.moves({ verbose: true }).filter((move) => !blocked.includes(move.from));
  return pickBest(moves, random);
};

export const chooseBotBet = (game, random = Math.random) => pickBest(game.chess.moves({ verbose: true }), random);

export const playBotAction = (game, color, now = Date.now(), random = Math.random) => {
  if (game.stage === "move") {
    const move = chooseBotMove(game, random);
    game.move(color, { from: move.from, promotion: move.promotion ?? "q", to: move.to }, now);
    return;
  }

  const bet = chooseBotBet(game, random);
  game.placeBet(color, { from: bet.from, to: bet.to }, now);
};
