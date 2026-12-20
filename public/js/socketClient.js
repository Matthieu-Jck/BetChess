import initBoard from "./board.js";
import game from "./game.js";
import {
  clearAllChallenges,
  clearChallenge,
  displayPlayers,
  showLobbyNotice,
  trackIncomingChallenge,
  trackOutgoingChallenge
} from "./players.js";
import { playChallengeReceived, playChallengeSent, playNotice } from "./sound.js";
import { hideConnectionLost, showConnectionLost } from "./connection.js";

const TOKEN_KEY = "betchess-session-token";
const LOBBY_REQUESTS = new Set(["playBot", "quickPair", "quickPairCancel"]);
let memoryToken = null;

// A random secret per browser. Presenting it again lets the server hand back
// the same seat after a reload or a dropped connection.
const getSessionToken = () => {
  try {
    const stored = window.localStorage.getItem(TOKEN_KEY);
    if (stored) {
      return stored;
    }
  } catch (_error) {
    // Storage can be blocked; fall back to a token for this page only.
  }

  if (!memoryToken) {
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    memoryToken = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  try {
    window.localStorage.setItem(TOKEN_KEY, memoryToken);
  } catch (_error) {
    // See above.
  }

  return memoryToken;
};

export const socketClient = (userName) => {
  let callbacks = {};
  let currentGameId = null;
  const socket = io(window.location.origin);
  const emitEvent = (event, data) => socket.emit(event, data);
  const onRequest = (event) => {
    if (LOBBY_REQUESTS.has(event.detail?.event)) {
      emitEvent(event.detail.event);
    }
  };
  window.addEventListener("betchess:request", onRequest);

  socket.on("connect", () => {
    hideConnectionLost();
    emitEvent("userConnected", { sessionToken: getSessionToken(), userName });
  });

  socket.on("sessionReady", (session) => {
    callbacks.onSession?.(session);
  });

  socket.on("players", (players) => {
    displayPlayers(
      userName,
      players,
      (challenge) => emitEvent("challenge", challenge),
      (response) => emitEvent("challengeResponse", response)
    );
  });

  socket.on("usernameRejected", ({ message }) => {
    socket.disconnect();
    window.dispatchEvent(new CustomEvent("usernameRejected", { detail: { message } }));
  });

  socket.on("sessionReplaced", () => {
    socket.disconnect();
    window.dispatchEvent(new CustomEvent("usernameRejected", { detail: { message: "BetChess was opened in another tab." } }));
  });

  socket.on("challengeFailed", ({ message }) => {
    showLobbyNotice(message, "danger");
    playNotice("danger");
  });

  socket.on("challengeSent", (invite) => {
    trackOutgoingChallenge(invite);
    playChallengeSent();
  });

  socket.on("challengeReceived", (invite) => {
    trackIncomingChallenge(invite);
    playChallengeReceived();
  });

  socket.on("challengeDeclined", ({ invitationId, message }) => {
    clearChallenge(invitationId);
    showLobbyNotice(message, "danger");
    playNotice("danger");
  });

  socket.on("challengeCancelled", ({ invitationId, message }) => {
    clearChallenge(invitationId);
    showLobbyNotice(message, "neutral");
    playNotice("neutral");
  });

  socket.on("gameState", (state) => {
    if (state.gameId !== currentGameId) {
      currentGameId = state.gameId;
      clearAllChallenges();
    }

    callbacks.onGameState?.(state);
  });

  socket.on("actionRejected", (rejection) => {
    callbacks.onActionRejected?.(rejection);
  });

  socket.on("connect_error", () => {
    if (socket.active) {
      showConnectionLost();
    }
  });

  socket.on("disconnect", () => {
    // socket.io reconnects on its own; the server keeps our seat meanwhile.
    clearAllChallenges();
    if (socket.active) {
      showConnectionLost();
    }
    callbacks.onConnectionLost?.();
  });

  return {
    disconnect: () => {
      hideConnectionLost();
      window.removeEventListener("betchess:request", onRequest);
      socket.disconnect();
    },
    initiate: (handlers) => {
      callbacks = handlers;
    },
    send: emitEvent
  };
};

const initializeGame = () => {
  let currentSession = null;

  document.addEventListener("usernameSet", (event) => {
    const submittedUsername = event.detail.username;
    if (!submittedUsername) {
      return;
    }

    currentSession?.disconnect();
    clearAllChallenges();

    const ws = socketClient(submittedUsername);
    const board = initBoard(submittedUsername);
    game(ws, board);
    currentSession = ws;
  });
};

if (typeof window !== "undefined") {
  window.addEventListener("load", initializeGame);
}

export default socketClient;
