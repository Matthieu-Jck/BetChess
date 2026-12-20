import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BetChessGame } from "../src/betchessGame.js";
import { chooseBotMove, playBotAction } from "../src/bot.js";

const seeded = (seed) => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

describe("bot", () => {
  it("plays whole games against itself using only legal actions", () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const random = seeded(seed);
      const game = new BetChessGame({ black: "botB", id: `g${seed}`, now: 0, white: "botW" });
      let actions = 0;
      while (game.status === "active" && actions < 2000) {
        playBotAction(game, game.turn, 0, random);
        actions += 1;
      }

      assert.ok(game.moves.length > 0);
      assert.ok(game.status === "finished" || actions === 2000);
    }
  });

  it("takes a free queen and mates when it can", () => {
    const capture = new BetChessGame({ black: "b", fen: "k7/8/8/3q4/4P3/8/8/K7 w - - 0 1", id: "c", white: "w" });
    assert.equal(chooseBotMove(capture, () => 0).san, "exd5");

    const mate = new BetChessGame({ black: "b", fen: "k7/8/1K6/8/8/8/8/7R w - - 0 1", id: "m", white: "w" });
    assert.equal(chooseBotMove(mate, () => 0).san, "Rh8#");
  });
});
