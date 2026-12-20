import { onLanguageChange, t } from "./i18n.js";

// Clocks are kept by the server. Each gameState carries the remaining time for
// both sides; between updates the running side counts down locally.

const DEFAULT_DISPLAY_MS = 20 * 60 * 1000;
let timerLabelState = null;
let clockState = null;
let tickHandle = null;

const formatClock = (ms) => {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds < 10 ? "0" : ""}${seconds}`;
};

const setText = (elementId, ms) => {
  const element = document.getElementById(elementId);
  if (element) {
    element.textContent = formatClock(ms);
  }
};

const renderClock = () => {
  if (!clockState) {
    return;
  }

  const { receivedAt, running, you } = clockState;
  const opponent = you === "white" ? "black" : "white";
  const elapsed = performance.now() - receivedAt;
  const remaining = (color) => clockState[color] - (running === color ? elapsed : 0);

  setText("bottom_timer", remaining(you));
  setText("top_timer", remaining(opponent));
  document.querySelector(".timer-card--bottom")?.classList.toggle("is-running", running === you);
  document.querySelector(".timer-card--top")?.classList.toggle("is-running", running === opponent);
};

const stopTicking = () => {
  window.clearInterval(tickHandle);
  tickHandle = null;
};

const setClock = (clock, you) => {
  clockState = { ...clock, receivedAt: performance.now(), you };
  renderClock();
  stopTicking();
  if (clock.running) {
    tickHandle = window.setInterval(renderClock, 200);
  }
};

const setStatus = (selector, text, tone = "neutral") => {
  const element = document.querySelector(selector);
  if (!element) {
    return;
  }

  element.textContent = text;
  element.dataset.tone = tone;
  element.title = text;
};

const setOpponentStatus = (text, tone) => setStatus(".timer-card--top .timer-status", text, tone);
const setPlayerStatus = (text, tone) => setStatus(".timer-card--bottom .timer-status", text, tone);

const setTimerLabels = () => {
  const topLabel = document.querySelector(".timer-card--top .timer-label");
  const bottomLabel = document.querySelector(".timer-card--bottom .timer-label");

  if (!topLabel || !bottomLabel) {
    return;
  }

  if (!timerLabelState) {
    topLabel.textContent = t("timer.opponent");
    bottomLabel.textContent = t("timer.you");
    return;
  }

  topLabel.textContent = timerLabelState.opponentName;
  bottomLabel.textContent = t("timer.youName", { name: timerLabelState.playerName });
};

const setupTimers = (color, { opponentName, playerName } = {}) => {
  const topCard = document.querySelector(".timer-card--top");
  const bottomCard = document.querySelector(".timer-card--bottom");
  timerLabelState = playerName && opponentName ? { opponentName, playerName } : null;

  if (topCard && bottomCard) {
    bottomCard.dataset.color = color;
    topCard.dataset.color = color === "white" ? "black" : "white";
  }

  setOpponentStatus("");
  setPlayerStatus("");
  setTimerLabels();
};

const resetTimers = () => {
  stopTicking();
  clockState = null;
  setText("top_timer", DEFAULT_DISPLAY_MS);
  setText("bottom_timer", DEFAULT_DISPLAY_MS);

  document.querySelectorAll(".timer-card").forEach((card) => {
    card.removeAttribute("data-color");
    card.classList.remove("is-running");
  });

  setOpponentStatus("");
  setPlayerStatus("");
  timerLabelState = null;
  setTimerLabels();
};

onLanguageChange(setTimerLabels);

export { resetTimers, setClock, setOpponentStatus, setPlayerStatus, setupTimers };
