import { onLanguageChange, t } from "./i18n.js";

// The panel over the empty board between games: how to play, and how to find
// someone to play with.

const state = { entered: false, inGame: false, others: 0 };

const render = () => {
  const panel = document.getElementById("board-idle");
  if (!panel) {
    return;
  }

  panel.hidden = !state.entered || state.inGame;

  const alone = state.others === 0;
  document.getElementById("board-idle-alone").hidden = !alone;
  document.getElementById("board-idle-find").hidden = alone;
  document.getElementById("board-idle-bot").classList.toggle("board-idle__button--primary", alone);
  document.getElementById("board-idle-find").classList.toggle("board-idle__button--primary", !alone);
};

const showLobby = (event) => {
  // Keep this click from reaching the header's "click outside closes menus" handler.
  event.stopPropagation();

  const toggle = document.getElementById("toggle-players");
  if (toggle && toggle.offsetParent !== null) {
    toggle.click();
    return;
  }

  const lobby = document.getElementById("players");
  lobby?.classList.remove("is-attention");
  window.requestAnimationFrame(() => lobby?.classList.add("is-attention"));
  lobby?.querySelector(".invite-button:not(:disabled)")?.focus();
};

const shareLink = async () => {
  const url = `${window.location.origin}/`;
  const button = document.getElementById("board-idle-share");

  if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ title: "BetChess", url });
      return;
    } catch (_error) {
      // Share sheet dismissed: nothing to do.
      return;
    }
  }

  try {
    await navigator.clipboard.writeText(url);
    button.textContent = t("idle.copied");
    window.setTimeout(() => {
      button.textContent = t("idle.share");
    }, 1800);
  } catch (_error) {
    window.prompt(t("idle.copyPrompt"), url);
  }
};

const playBot = () => {
  window.dispatchEvent(new CustomEvent("betchess:request", { detail: { event: "playBot" } }));
};

const initialize = () => {
  document.getElementById("board-idle-bot")?.addEventListener("click", playBot);
  document.getElementById("board-idle-find")?.addEventListener("click", showLobby);
  document.getElementById("board-idle-share")?.addEventListener("click", shareLink);
  render();
};

document.addEventListener("usernameSet", () => {
  state.entered = true;
  render();
});

window.addEventListener("betchess:players", (event) => {
  state.others = event.detail.others;
  render();
});

window.addEventListener("betchess:gamestart", () => {
  state.inGame = true;
  render();
});

window.addEventListener("betchess:idle", () => {
  state.inGame = false;
  render();
});

window.addEventListener("usernameRejected", () => {
  state.entered = false;
  render();
});

onLanguageChange(render);

if (typeof window !== "undefined") {
  window.addEventListener("load", initialize);
}
