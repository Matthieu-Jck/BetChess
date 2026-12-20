import { randomUUID } from "node:crypto";
import { Server } from "socket.io";
import { BetChessGame, RuleError } from "./betchessGame.js";
import { playBotAction } from "./bot.js";

export const BOT_NAME = "Chester Bot";
const USERNAME_PATTERN = /^[A-Za-z0-9_]{2,15}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9-]{16,100}$/;

const numberFromEnv = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

const settings = {
  incrementMs: numberFromEnv("CLOCK_INCREMENT_SECONDS", 0) * 1000,
  initialMs: numberFromEnv("CLOCK_MINUTES", 20) * 60 * 1000,
  botDelayMs: numberFromEnv("BOT_DELAY_MS", 900),
  reconnectGraceMs: numberFromEnv("RECONNECT_GRACE_SECONDS", 60) * 1000
};

let io = null;

// username -> { username, token, socketId, connected, graceTimer, graceDeadline }
const players = new Map();
// gameId -> { game, flagTimer, acknowledged: Set<username> }
const games = new Map();
const invitations = new Map();
const queue = [];

const log = (...args) => console.log(new Date().toISOString(), ...args);

const socketOf = (username) => {
  const player = players.get(username);
  return player?.socketId ? io.sockets.sockets.get(player.socketId) : null;
};

const notify = (username, event, payload) => socketOf(username)?.emit(event, payload);
const isBot = (username) => username === BOT_NAME;

const findEntry = (username, predicate) => {
  for (const entry of games.values()) {
    if (entry.game.colorOf(username) && predicate(entry)) {
      return entry;
    }
  }

  return null;
};

const activeEntryOf = (username) => findEntry(username, ({ game }) => game.status === "active");

// The game a player still has on screen: active, or finished and not yet dismissed.
const currentEntryOf = (username) =>
  findEntry(username, ({ acknowledged, game }) => game.status === "active" || !acknowledged.has(username));

const isBusy = (username) => Boolean(currentEntryOf(username));

const listPlayers = () =>
  Array.from(players.values()).map(({ connected, username }) => ({
    connected,
    inGame: isBusy(username),
    username,
    waiting: queue.includes(username)
  }));

const broadcastPlayers = () => io.emit("players", listPlayers());

// --- games ------------------------------------------------------------------

const sendState = (entry) => {
  const { game } = entry;
  const now = Date.now();

  for (const color of ["w", "b"]) {
    const username = game.players[color];
    if (isBot(username)) {
      continue;
    }

    const opponentName = game.opponentOf(username);
    const opponent = players.get(opponentName);
    notify(username, "gameState", {
      ...game.toState(color, now),
      opponentConnected: isBot(opponentName) || Boolean(opponent?.connected),
      opponentGraceMs: opponent && !opponent.connected && opponent.graceDeadline ? Math.max(0, opponent.graceDeadline - now) : null
    });
  }
};

const armFlagTimer = (entry) => {
  clearTimeout(entry.flagTimer);
  entry.flagTimer = null;

  const msLeft = entry.game.msUntilFlag();
  if (msLeft === null) {
    return;
  }

  entry.flagTimer = setTimeout(() => {
    if (entry.game.checkTimeout()) {
      afterGameChange(entry);
      return;
    }

    armFlagTimer(entry);
  }, msLeft + 25);
  entry.flagTimer.unref?.();
};

const removeGame = (entry) => {
  clearTimeout(entry.flagTimer);
  clearTimeout(entry.botTimer);
  games.delete(entry.game.id);
};

const removeGameIfDone = (entry) => {
  const { acknowledged, game } = entry;
  if (game.status !== "finished") {
    return;
  }

  const done = Object.values(game.players).every((username) => acknowledged.has(username) || !players.has(username));
  if (done) {
    removeGame(entry);
  }
};

const afterGameChange = (entry) => {
  const { game } = entry;

  if (game.status === "finished") {
    clearTimeout(entry.flagTimer);
    entry.flagTimer = null;
    if (!entry.loggedResult) {
      entry.loggedResult = true;
      log(`game ${game.id} finished: ${game.result.text}`);
      broadcastPlayers();
    }
  } else {
    armFlagTimer(entry);
  }

  sendState(entry);
  scheduleBot(entry);
};

function scheduleBot(entry) {
  clearTimeout(entry.botTimer);
  entry.botTimer = null;

  const { game } = entry;
  const color = game.turn;
  if (game.status !== "active" || !isBot(game.players[color])) {
    return;
  }

  entry.botTimer = setTimeout(() => {
    entry.botTimer = null;
    if (!games.has(game.id) || game.status !== "active" || game.turn !== color) {
      return;
    }

    try {
      playBotAction(game, color);
    } catch (error) {
      log(`bot failed in game ${game.id}:`, error);
      game.resign(color);
    }

    afterGameChange(entry);
  }, settings.botDelayMs);
  entry.botTimer.unref?.();
}

const leaveQueue = (username) => {
  const index = queue.indexOf(username);
  if (index === -1) {
    return false;
  }

  queue.splice(index, 1);
  return true;
};

const startGame = (white, black) => {
  leaveQueue(white);
  leaveQueue(black);
  const game = new BetChessGame({
    black,
    id: randomUUID(),
    incrementMs: settings.incrementMs,
    initialMs: settings.initialMs,
    white
  });
  const entry = { acknowledged: new Set(), botTimer: null, flagTimer: null, game };
  games.set(game.id, entry);
  log(`game ${game.id} started: ${white} (white) vs ${black} (black)`);
  afterGameChange(entry);
};

// --- invitations ----------------------------------------------------------------

const cancelInvitation = (invitationId, message) => {
  const invite = invitations.get(invitationId);
  if (!invite) {
    return;
  }

  invitations.delete(invitationId);
  notify(invite.from, "challengeCancelled", { invitationId, message });
  notify(invite.to, "challengeCancelled", { invitationId, message });
};

const cancelInvitationsFor = (username, message, exceptId = null) => {
  for (const invite of Array.from(invitations.values())) {
    if ((invite.from === username || invite.to === username) && invite.invitationId !== exceptId) {
      cancelInvitation(invite.invitationId, message);
    }
  }
};

// --- players ----------------------------------------------------------------

const removePlayer = (username) => {
  const player = players.get(username);
  if (!player) {
    return;
  }

  clearTimeout(player.graceTimer);
  cancelInvitationsFor(username, `${username} left the lobby.`);
  leaveQueue(username);
  players.delete(username);

  const entry = findEntry(username, ({ game }) => game.status === "finished");
  if (entry) {
    entry.acknowledged.add(username);
    removeGameIfDone(entry);
  }

  broadcastPlayers();
};

const onUserConnected = (socket) => ({ sessionToken, userName } = {}) => {
  const username = String(userName ?? "").trim();
  if (!USERNAME_PATTERN.test(username) || !TOKEN_PATTERN.test(String(sessionToken ?? ""))) {
    socket.emit("usernameRejected", { message: "Please choose a valid username." });
    return;
  }

  if (socket.data.username && socket.data.username !== username) {
    return;
  }

  const existing = players.get(username);
  if (existing && existing.token !== sessionToken) {
    socket.emit("usernameRejected", { message: "That username is already in use." });
    return;
  }

  if (existing) {
    // Same browser coming back (reload, network switch, second tab): take over the seat.
    clearTimeout(existing.graceTimer);
    existing.graceTimer = null;
    existing.graceDeadline = null;

    const previousSocket = existing.socketId && existing.socketId !== socket.id ? io.sockets.sockets.get(existing.socketId) : null;
    existing.socketId = socket.id;
    existing.connected = true;
    if (previousSocket) {
      previousSocket.data.username = null;
      previousSocket.emit("sessionReplaced");
      previousSocket.disconnect(true);
    }
  } else {
    players.set(username, { connected: true, graceDeadline: null, graceTimer: null, socketId: socket.id, token: sessionToken, username });
  }

  socket.data.username = username;
  const entry = currentEntryOf(username);
  socket.emit("sessionReady", { gameId: entry?.game.id ?? null, username });

  if (entry) {
    sendState(entry);
  }

  broadcastPlayers();
};

const onDisconnect = (socket) => () => {
  const username = socket.data.username;
  const player = username ? players.get(username) : null;
  if (!player || player.socketId !== socket.id) {
    return;
  }

  const entry = activeEntryOf(username);
  if (!entry || settings.reconnectGraceMs === 0) {
    if (entry) {
      entry.game.abandon(entry.game.colorOf(username));
      afterGameChange(entry);
    }

    removePlayer(username);
    return;
  }

  // Hold the seat: the clock keeps running, and the game is lost only if they do not return.
  player.connected = false;
  player.socketId = null;
  player.graceDeadline = Date.now() + settings.reconnectGraceMs;
  player.graceTimer = setTimeout(() => {
    const stillActive = activeEntryOf(username);
    if (stillActive) {
      stillActive.game.abandon(stillActive.game.colorOf(username));
      afterGameChange(stillActive);
    }

    removePlayer(username);
  }, settings.reconnectGraceMs);
  player.graceTimer.unref?.();

  cancelInvitationsFor(username, `${username} left the lobby.`);
  leaveQueue(username);
  sendState(entry);
  broadcastPlayers();
};

const onChallenge = (socket) => ({ to } = {}) => {
  const from = socket.data.username;
  if (!from || typeof to !== "string" || !players.get(to)?.connected) {
    return;
  }

  if (from === to) {
    socket.emit("challengeFailed", { message: "You cannot challenge yourself." });
    return;
  }

  if (isBusy(from) || isBusy(to)) {
    socket.emit("challengeFailed", { message: "One of those players is already in a game." });
    return;
  }

  const alreadyInvited = Array.from(invitations.values()).some((invite) => invite.from === from && invite.to === to);
  if (alreadyInvited) {
    socket.emit("challengeFailed", { message: `You already invited ${to}.` });
    return;
  }

  const invite = { from, invitationId: randomUUID(), to };
  invitations.set(invite.invitationId, invite);
  notify(to, "challengeReceived", invite);
  notify(from, "challengeSent", invite);
};

const onChallengeResponse = (socket) => ({ accept, invitationId } = {}) => {
  const invite = invitations.get(invitationId);
  if (!invite || socket.data.username !== invite.to) {
    return;
  }

  invitations.delete(invitationId);

  if (!accept) {
    notify(invite.from, "challengeDeclined", { invitationId, message: `${invite.to} declined your invitation.` });
    return;
  }

  if (isBusy(invite.from) || isBusy(invite.to) || !players.get(invite.from)?.connected) {
    const message = "That invitation expired because one player is already busy.";
    notify(invite.from, "challengeCancelled", { invitationId, message });
    notify(invite.to, "challengeCancelled", { invitationId, message });
    return;
  }

  cancelInvitationsFor(invite.from, `${invite.from} is now in a match.`, invitationId);
  cancelInvitationsFor(invite.to, `${invite.to} is now in a match.`, invitationId);
  startGame(invite.from, invite.to);
  broadcastPlayers();
};

const onQuickPair = (socket) => () => {
  const username = socket.data.username;
  if (!username || isBusy(username) || queue.includes(username)) {
    return;
  }

  const partner = queue.find((other) => players.get(other)?.connected && !isBusy(other));
  if (!partner) {
    queue.push(username);
    broadcastPlayers();
    return;
  }

  cancelInvitationsFor(partner, `${partner} is now in a match.`);
  cancelInvitationsFor(username, `${username} is now in a match.`);
  const partnerIsWhite = Math.random() < 0.5;
  startGame(partnerIsWhite ? partner : username, partnerIsWhite ? username : partner);
  broadcastPlayers();
};

const onPlayBot = (socket) => () => {
  const username = socket.data.username;
  if (!username || isBusy(username)) {
    return;
  }

  cancelInvitationsFor(username, `${username} is now in a match.`);
  const humanIsWhite = Math.random() < 0.5;
  startGame(humanIsWhite ? username : BOT_NAME, humanIsWhite ? BOT_NAME : username);
  broadcastPlayers();
};

const onQuickPairCancel = (socket) => () => {
  if (leaveQueue(socket.data.username)) {
    broadcastPlayers();
  }
};

// Runs one player action against their game, then sends both players the result.
const gameAction = (socket, action) => ({ gameId, ...payload } = {}) => {
  const username = socket.data.username;
  const entry = games.get(gameId);
  const color = entry?.game.colorOf(username);
  if (!color) {
    return;
  }

  try {
    action(entry.game, color, payload, Date.now());
  } catch (error) {
    if (!(error instanceof RuleError)) {
      throw error;
    }

    socket.emit("actionRejected", { gameId, reason: error.code });
  }

  afterGameChange(entry);
};

const onGameResultAcknowledged = (socket) => ({ gameId } = {}) => {
  const username = socket.data.username;
  const entry = games.get(gameId);
  if (!entry || entry.game.status !== "finished" || !entry.game.colorOf(username)) {
    return;
  }

  entry.acknowledged.add(username);
  removeGameIfDone(entry);
  broadcastPlayers();
};

// A bad payload must never take the whole server (and every game on it) down.
const guarded = (event, handler) => (...args) => {
  try {
    handler(...args);
  } catch (error) {
    log(`error handling "${event}":`, error);
  }
};

const onConnect = (socket) => {
  const handlers = {
    bet: gameAction(socket, (game, color, { from, to }, now) => game.placeBet(color, { from, to }, now)),
    challenge: onChallenge(socket),
    challengeResponse: onChallengeResponse(socket),
    disconnect: onDisconnect(socket),
    gameResultAcknowledged: onGameResultAcknowledged(socket),
    playBot: onPlayBot(socket),
    quickPair: onQuickPair(socket),
    quickPairCancel: onQuickPairCancel(socket),
    move: gameAction(socket, (game, color, { from, promotion, to }, now) => game.move(color, { from, promotion, to }, now)),
    surrender: gameAction(socket, (game, color, _payload, now) => game.resign(color, now)),
    userConnected: onUserConnected(socket)
  };

  for (const [event, handler] of Object.entries(handlers)) {
    socket.on(event, guarded(event, handler));
  }
};

const socketServer = (server) => {
  io = new Server(server);
  io.on("connection", onConnect);
  return io;
};

export { settings };
export default socketServer;
