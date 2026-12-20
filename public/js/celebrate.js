import { t } from "./i18n.js";

const CHIP_COUNT = 26;
const DURATION_MS = 1900;
let active = null;

const stopCelebration = () => {
  if (!active) {
    return;
  }

  window.clearTimeout(active.timer);
  active.element.remove();
  active = null;
};

const celebrateWin = (onDone) => {
  stopCelebration();
  const display = document.getElementById("chess-display");
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (!display) {
    onDone();
    return;
  }

  const element = document.createElement("div");
  element.className = "win-burst";
  element.setAttribute("aria-hidden", "true");

  if (!reduceMotion) {
    for (let index = 0; index < CHIP_COUNT; index += 1) {
      const chip = document.createElement("span");
      const angle = (index / CHIP_COUNT) * Math.PI * 2 + Math.random() * 0.4;
      const distance = 90 + Math.random() * 60;
      chip.className = "win-burst__chip";
      chip.style.setProperty("--dx", `${Math.cos(angle) * distance}%`);
      chip.style.setProperty("--dy", `${Math.sin(angle) * distance}%`);
      chip.style.setProperty("--spin", `${Math.round(Math.random() * 720 - 360)}deg`);
      chip.style.setProperty("--delay", `${Math.round(Math.random() * 180)}ms`);
      chip.style.setProperty("--size", `${7 + Math.random() * 5}%`);
      element.append(chip);
    }
  }

  const word = document.createElement("strong");
  word.className = "win-burst__word";
  word.textContent = t("celebrate.win");
  element.append(word);
  display.append(element);

  active = {
    element,
    timer: window.setTimeout(() => {
      stopCelebration();
      onDone();
    }, reduceMotion ? 700 : DURATION_MS)
  };
};

export { celebrateWin, stopCelebration };
