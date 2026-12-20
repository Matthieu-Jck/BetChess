import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, describe, it } from "node:test";
import { io as connect } from "socket.io-client";

process.env.RECONNECT_GRACE_SECONDS = "0.3";
process.env.BOT_DELAY_MS = "10";
const { default: socketServer } = await import("../src/socketServer.js");

let httpServer;
let ioServer;
let url;
const clients = [];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const nextEvent = (socket, event, predicate = () => true, timeoutMs = 2000) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`timed out waiting for ${event}`));
    }, timeoutMs);
    const handler = (payload) => {
      if (!predicate(payload)) {
        return;
      }

      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    };
    socket.on(event, handler);
  });

const join = async (userName, sessionToken = `token-${userName}-0123456789`) => {
  const socket = connect(url, { forceNew: true, reconnection: false, transports: ["websocket"] });
  clients.push(socket);
  socket.states = [];
  socket.on("gameState", (state) => socket.states.push(state));
  await nextEvent(socket, "connect");
  const ready = nextEvent(socket, "sessionReady");
  socket.emit("userConnected", { sessionToken, userName });
  await ready;
  return socket;
};

const startMatch = async (white, black) => {
  const whiteSocket = await join(white);
  const blackSocket = await join(black);
  const invite = nextEvent(blackSocket, "challengeReceived");
  whiteSocket.emit("challenge", { to: black });
  const { invitationId } = await invite;
  const started = Promise.all([nextEvent(whiteSocket, "gameState"), nextEvent(blackSocket, "gameState")]);
  blackSocket.emit("challengeResponse", { accept: true, invitationId });
  const [state] = await started;
  return { black: blackSocket, gameId: state.gameId, white: whiteSocket };
};

const latest = (socket) => socket.states.at(-1);

before(async () => {
  httpServer = createServer();
  ioServer = socketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${httpServer.address().port}`;
});

after(async () => {
  clients.forEach((socket) => socket.disconnect());
  await new Promise((resolve) => ioServer.close(resolve));
});

describe("socket server", () => {
  it("ignores a forged sender on challenges", async () => {
    const mallory = await join("mallory");
    const alice = await join("alice1");
    const bob = await join("bob1");
    const received = nextEvent(bob, "challengeReceived");
    mallory.emit("challenge", { from: "alice1", to: "bob1" });
    assert.equal((await received).from, "mallory", "the invite is from whoever actually sent it");
    alice.disconnect();
  });

  it("rejects a second player taking a name that is in use", async () => {
    await join("carol");
    const impostor = connect(url, { forceNew: true, reconnection: false, transports: ["websocket"] });
    clients.push(impostor);
    await nextEvent(impostor, "connect");
    const rejected = nextEvent(impostor, "usernameRejected");
    impostor.emit("userConnected", { sessionToken: "someone-else-0123456789", userName: "carol" });
    assert.equal((await rejected).message, "That username is already in use.");
  });

  it("decides results itself and ignores claimed positions or wins", async () => {
    const { black, gameId, white } = await startMatch("dave", "erin");
    assert.equal(latest(white).you, "white");
    assert.equal(latest(black).you, "black");

    const rejection = nextEvent(white, "actionRejected");
    white.emit("move", { fen: "8/8/8/8/8/8/8/k6K w - - 0 1", from: "e2", gameId, result: "dave wins by checkmate.", to: "e5" });
    assert.equal((await rejection).reason, "illegalMove");
    assert.equal(latest(white).status, "active");

    const outOfTurn = nextEvent(black, "actionRejected");
    black.emit("move", { from: "e7", gameId, to: "e5" });
    assert.equal((await outOfTurn).reason, "notYourTurn");

    const moved = nextEvent(black, "gameState", (state) => state.turn === "black");
    white.emit("move", { from: "e2", gameId, to: "e4" });
    const state = await moved;
    assert.equal(state.moves.length, 1);
    assert.equal(state.result, null);
  });

  it("never sends a player the opponent's pending bet", async () => {
    const { black, gameId, white } = await startMatch("fred", "gina");
    white.emit("move", { from: "e2", gameId, to: "e4" });
    await nextEvent(black, "gameState", (state) => state.turn === "black");
    black.emit("move", { from: "e7", gameId, to: "e5" });
    await nextEvent(black, "gameState", (state) => state.stage === "bet");
    const whiteSees = nextEvent(white, "gameState", (state) => state.turn === "white");
    const blackSees = nextEvent(black, "gameState", (state) => state.turn === "white");
    black.emit("bet", { from: "g1", gameId, to: "f3" });

    const [whiteState, blackState] = await Promise.all([whiteSees, blackSees]);
    assert.equal(whiteState.myBet, null);
    assert.equal(JSON.stringify(whiteState).includes('"f3"'), false);
    assert.deepEqual(blackState.myBet, { from: "g1", to: "f3" });
  });

  it("lets a player reload mid-game and keep playing", async () => {
    const { black, gameId, white } = await startMatch("hank", "iris");
    white.emit("move", { from: "e2", gameId, to: "e4" });
    await nextEvent(black, "gameState", (state) => state.turn === "black");

    const opponentSees = nextEvent(white, "gameState", (state) => state.opponentConnected === false);
    black.disconnect();
    assert.ok((await opponentSees).opponentGraceMs > 0);

    const back = await join("iris");
    await wait(50);
    assert.equal(latest(back).gameId, gameId);
    assert.equal(latest(back).moves.length, 1);
    assert.equal(latest(white).opponentConnected, true);

    await wait(400); // longer than the grace period: the game must still be on
    const moved = nextEvent(white, "gameState", (state) => state.turn === "black" && state.stage === "bet");
    back.emit("move", { from: "e7", gameId, to: "e5" });
    await moved;
  });

  it("awards the game when a player does not come back in time", async () => {
    const { black, white } = await startMatch("jack", "kate");
    const ended = nextEvent(white, "gameState", (state) => state.status === "finished");
    black.disconnect();
    const state = await ended;
    assert.equal(state.result.text, "jack wins because kate disconnected.");
    assert.equal(state.result.winner, "white");
  });
});

describe("play anyone", () => {
  it("queues the first player and pairs them with the next one", async () => {
    const first = await join("quick1");
    const second = await join("quick2");

    const queued = nextEvent(second, "players", (list) => list.find((player) => player.username === "quick1")?.waiting);
    first.emit("quickPair");
    await queued;

    const started = Promise.all([nextEvent(first, "gameState"), nextEvent(second, "gameState")]);
    second.emit("quickPair");
    const [firstState, secondState] = await started;
    assert.equal(firstState.gameId, secondState.gameId);
    assert.deepEqual([firstState.you, secondState.you].sort(), ["black", "white"]);
  });

  it("lets a waiting player cancel", async () => {
    const solo = await join("quick3");
    const waiting = nextEvent(solo, "players", (list) => list.find((player) => player.username === "quick3")?.waiting);
    solo.emit("quickPair");
    await waiting;

    const cancelled = nextEvent(solo, "players", (list) => list.find((player) => player.username === "quick3")?.waiting === false);
    solo.emit("quickPairCancel");
    await cancelled;
  });
});

describe("bot opponent", () => {
  it("starts a game against the bot, which moves and bets on its own", async () => {
    const human = await join("solo1");
    const first = nextEvent(human, "gameState");
    human.emit("playBot");
    const state = await first;
    const botColor = state.you === "white" ? "black" : "white";
    assert.equal(state[botColor], "Chester Bot");
    assert.equal(state.opponentConnected, true);

    if (state.you === "white") {
      human.emit("move", { from: "e2", gameId: state.gameId, to: "e4" });
    }

    const myTurn = await nextEvent(human, "gameState", (next) => next.turn === next.you && next.moves.some((move) => move.color === botColor));
    assert.equal(myTurn.stage, "move");
    assert.equal(myTurn.status, "active");
  });
});
