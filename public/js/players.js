import { onLanguageChange, t, translateServerMessage } from "./i18n.js";

const lobbyState = {
  currentUser: null,
  incomingInvitations: new Map(),
  noticeTimeoutId: null,
  onChallenge: null,
  onChallengeResponse: null,
  outgoingInvitations: new Map(),
  players: [],
  systemNotice: null
};

const sendRequest = (event) => window.dispatchEvent(new CustomEvent("betchess:request", { detail: { event } }));

const getMe = () => lobbyState.players.find((player) => player.username === lobbyState.currentUser);
const getInviteStack = () => document.getElementById("invite-stack");
const hasOutgoingInviteTo = (username) => Array.from(lobbyState.outgoingInvitations.values()).some((invite) => invite.to === username);
const findIncomingInviteFrom = (username) =>
  Array.from(lobbyState.incomingInvitations.values()).find((invite) => invite.from === username);

const respondToInvite = (invite, accept) => {
  lobbyState.incomingInvitations.delete(invite.invitationId);
  renderPlayers();
  renderInviteStack();
  lobbyState.onChallengeResponse?.({ accept, invitationId: invite.invitationId });
};

const createButton = (labelKey, className, onClick) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = t(labelKey);
  button.addEventListener("click", onClick);
  return button;
};

const createInviteButton = (player, meIsBusy) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "invite-button";

  // The status badge already says "In game" (or "Away"); a second, disabled button adds nothing.
  if (player.inGame) {
    return null;
  }

  if (meIsBusy) {
    button.textContent = t("players.playing");
    button.disabled = true;
    return button;
  }

  if (hasOutgoingInviteTo(player.username)) {
    button.textContent = t("players.sent");
    button.disabled = true;
    return button;
  }

  // Answer right here: on phones the lobby panel covers the invite cards on the board.
  const incoming = findIncomingInviteFrom(player.username);
  if (incoming) {
    const actions = document.createElement("div");
    actions.className = "player-item__actions";
    actions.append(
      createButton("players.accept", "invite-button", () => respondToInvite(incoming, true)),
      createButton("players.decline", "invite-button invite-button--ghost", () => respondToInvite(incoming, false))
    );
    return actions;
  }

  button.textContent = t("players.challenge");
  button.addEventListener("click", () => {
    lobbyState.onChallenge?.({ from: lobbyState.currentUser, to: player.username });
  });
  return button;
};

const renderInviteStack = () => {
  const inviteStack = getInviteStack();
  if (!inviteStack) {
    return;
  }

  inviteStack.replaceChildren();

  if (lobbyState.systemNotice) {
    const notice = document.createElement("div");
    notice.className = `invite-card invite-card--${lobbyState.systemNotice.tone}`;
    notice.textContent = translateServerMessage(lobbyState.systemNotice.message);
    inviteStack.appendChild(notice);
  }

  lobbyState.incomingInvitations.forEach((invite) => {
    const card = document.createElement("div");
    card.className = "invite-card invite-card--incoming";

    const title = document.createElement("strong");
    title.textContent = t("players.challengedYou", { name: invite.from });

    const actions = document.createElement("div");
    actions.className = "invite-card__actions";

    const acceptButton = createButton("players.accept", "invite-card__button invite-card__button--accept", () =>
      respondToInvite(invite, true)
    );
    const declineButton = createButton("players.decline", "invite-card__button invite-card__button--decline", () =>
      respondToInvite(invite, false)
    );

    actions.append(acceptButton, declineButton);
    card.append(title, actions);
    inviteStack.appendChild(card);
  });

  lobbyState.outgoingInvitations.forEach((invite) => {
    const card = document.createElement("div");
    card.className = "invite-card invite-card--outgoing";
    card.textContent = t("players.invitationSent", { name: invite.to });
    inviteStack.appendChild(card);
  });
};

const renderQuickPair = (mePlayer, meIsBusy) => {
  const container = document.getElementById("quick-pair");
  if (!container) {
    return;
  }

  container.replaceChildren();
  container.hidden = !mePlayer || meIsBusy;
  if (container.hidden) {
    return;
  }

  if (mePlayer.waiting) {
    const waiting = document.createElement("p");
    waiting.className = "quick-pair__waiting";
    waiting.textContent = t("players.quickWaiting");
    container.append(waiting, createButton("players.quickCancel", "invite-button invite-button--ghost", () => sendRequest("quickPairCancel")));
    return;
  }

  const hint = document.createElement("p");
  hint.className = "quick-pair__hint";
  hint.textContent = t("players.quickHint");
  container.append(createButton("players.quickPair", "quick-pair__button", () => sendRequest("quickPair")), hint);
};

const renderPlayers = () => {
  const me = lobbyState.currentUser;
  const players = lobbyState.players;
  const otherPlayers = players.filter((player) => player.username !== me);
  const listContainer = document.getElementById("players-list-container");
  const title = document.getElementById("players-title");
  const count = document.getElementById("players-count");
  const currentPlayer = document.getElementById("current-player");
  const mePlayer = getMe();
  const meIsBusy = Boolean(mePlayer?.inGame);

  if (!listContainer || !title || !count || !currentPlayer) {
    return;
  }

  renderQuickPair(mePlayer, meIsBusy);
  title.textContent = t("players.title");
  count.textContent = t("players.count", { count: players.length });
  listContainer.replaceChildren();

  if (otherPlayers.length === 0) {
    const emptyState = document.createElement("p");
    emptyState.className = "players-empty";
    emptyState.textContent = t("players.empty");
    listContainer.appendChild(emptyState);
  } else {
    const playerList = document.createElement("ul");
    playerList.id = "players-ul";

    otherPlayers.forEach((player) => {
      const item = document.createElement("li");
      item.className = findIncomingInviteFrom(player.username) ? "player-item player-item--incoming" : "player-item";

      const identity = document.createElement("div");
      identity.className = "player-item__identity";

      const playerName = document.createElement("div");
      playerName.className = "player-item__name";
      playerName.textContent = player.username;

      const playerStatus = document.createElement("span");
      const away = player.connected === false;
      playerStatus.className = `player-item__status ${away || player.inGame ? "player-item__status--busy" : "player-item__status--available"}`;
      playerStatus.textContent = away
        ? t("players.away")
        : player.inGame
          ? t("players.inGame")
          : player.waiting
            ? t("players.lookingForGame")
            : t("players.available");

      identity.append(playerName, playerStatus);
      const action = createInviteButton(player, meIsBusy);
      item.append(identity);
      if (action) item.append(action);
      playerList.appendChild(item);
    });

    listContainer.appendChild(playerList);
  }

  currentPlayer.textContent = t("players.signedIn", {
    name: me,
    status: meIsBusy ? t("players.playing") : t("players.available")
  });
};

const setTransientNotice = (message, tone = "neutral") => {
  lobbyState.systemNotice = { message, tone };
  renderInviteStack();

  if (lobbyState.noticeTimeoutId) {
    window.clearTimeout(lobbyState.noticeTimeoutId);
  }

  lobbyState.noticeTimeoutId = window.setTimeout(() => {
    lobbyState.systemNotice = null;
    renderInviteStack();
  }, 4000);
};

export const displayPlayers = (me, players, onChallenge, onChallengeResponse) => {
  lobbyState.currentUser = me;
  lobbyState.players = players;
  lobbyState.onChallenge = onChallenge;
  lobbyState.onChallengeResponse = onChallengeResponse;
  renderPlayers();
  renderInviteStack();
  window.dispatchEvent(
    new CustomEvent("betchess:players", { detail: { others: players.filter((player) => player.username !== me).length } })
  );
};

export const trackIncomingChallenge = (invite) => {
  lobbyState.incomingInvitations.set(invite.invitationId, invite);
  renderPlayers();
  renderInviteStack();
};

export const trackOutgoingChallenge = (invite) => {
  lobbyState.outgoingInvitations.set(invite.invitationId, invite);
  renderPlayers();
  renderInviteStack();
};

export const clearChallenge = (invitationId) => {
  lobbyState.incomingInvitations.delete(invitationId);
  lobbyState.outgoingInvitations.delete(invitationId);
  renderPlayers();
  renderInviteStack();
};

export const clearAllChallenges = () => {
  lobbyState.incomingInvitations.clear();
  lobbyState.outgoingInvitations.clear();
  lobbyState.systemNotice = null;

  if (lobbyState.noticeTimeoutId) {
    window.clearTimeout(lobbyState.noticeTimeoutId);
    lobbyState.noticeTimeoutId = null;
  }

  renderPlayers();
  renderInviteStack();
};

export const showLobbyNotice = (message, tone = "neutral") => {
  setTransientNotice(message, tone);
};

onLanguageChange(() => {
  renderPlayers();
  renderInviteStack();
});

export default displayPlayers;
