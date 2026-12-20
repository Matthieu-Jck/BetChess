import { onLanguageChange, t } from "./i18n.js";

let detachBonusToastDismiss = null;

const hideBonusToast = () => {
  const toast = document.getElementById("bonus-toast");
  if (!toast) {
    return;
  }

  if (detachBonusToastDismiss) {
    detachBonusToastDismiss();
    detachBonusToastDismiss = null;
  }

  toast.classList.remove("is-visible");
  window.setTimeout(() => {
    if (!toast.classList.contains("is-visible")) {
      toast.hidden = true;
    }
  }, 220);
};

const showBonusToast = () => {
  const toast = document.getElementById("bonus-toast");
  if (!toast) {
    return;
  }

  hideBonusToast();

  toast.hidden = false;
  toast.classList.remove("is-visible");

  window.requestAnimationFrame(() => {
    toast.classList.add("is-visible");
  });

  const dismissToast = () => {
    hideBonusToast();
  };

  const onPointerDown = () => {
    dismissToast();
  };

  window.addEventListener("pointerdown", onPointerDown, { once: true });
  detachBonusToastDismiss = () => {
    window.removeEventListener("pointerdown", onPointerDown);
  };
};

const coach = {
  bonus: false,
  current: null,
  opponentName: null
};

const STEPS = {
  bet: "coach.step.bet",
  bonus: "coach.step.bonus",
  move: "coach.step.move",
  wait: "coach.step.wait"
};

const opponentLabel = () => coach.opponentName || t("timer.opponent");

const renderCoach = () => {
  const panel = document.getElementById("coach");
  const steps = document.getElementById("coach-steps");
  const title = document.getElementById("coach-title");
  const body = document.getElementById("coach-body");
  if (!panel || !steps || !title || !body) {
    return;
  }

  const view = coach.current;
  document.body.dataset.coach = view ? view.mode : "idle";
  panel.hidden = !view;
  if (!view) {
    return;
  }

  const params = { name: opponentLabel(), ...view.params };
  panel.dataset.mode = view.mode;
  title.textContent = view.titleText ?? t(view.title, params);
  body.textContent = t(view.body, params);

  steps.replaceChildren(
    ...view.steps.map((step, index) => {
      const item = document.createElement("li");
      item.className = "coach__step";
      item.textContent = t(STEPS[step]);
      if (index === view.current) {
        item.classList.add("is-current");
        item.setAttribute("aria-current", "step");
      } else if (index < view.current) {
        item.classList.add("is-done");
      }
      return item;
    })
  );
  steps.hidden = view.steps.length === 0;

  const key = `${title.textContent}|${body.textContent}`;
  if (panel.dataset.key !== key) {
    panel.dataset.key = key;
    panel.classList.remove("is-changing");
    void panel.offsetWidth;
    panel.classList.add("is-changing");
  }
};

const showCoach = (view) => {
  coach.current = view;
  renderCoach();
};

const turnSteps = () => [coach.bonus ? "bonus" : "move", "bet", "wait"];

const setCoachOpponent = (name) => {
  coach.opponentName = name || null;
  renderCoach();
};

const sayWaitingForMatch = () => {
  hideBonusToast();
  coach.bonus = false;
  coach.opponentName = null;
  showCoach(null);
};

const sayYourTurn = ({ skipBet = false } = {}) => {
  hideBonusToast();
  coach.bonus = false;
  showCoach({
    body: skipBet ? "coach.first.body" : "coach.move.body",
    current: 0,
    mode: "move",
    steps: skipBet ? [] : turnSteps(),
    title: "coach.move.title"
  });
};

const sayIncorrectBet = () => {
  hideBonusToast();
  coach.bonus = false;
  showCoach({ body: "coach.missed.body", current: 0, mode: "move", steps: turnSteps(), title: "coach.move.title" });
};

const sayCorrectBet = () => {
  coach.bonus = true;
  showCoach({ body: "coach.bonus1.body", current: 0, mode: "move", steps: turnSteps(), title: "coach.bonus1.title" });
  showBonusToast();
};

const sayExtraMove = () => {
  hideBonusToast();
  coach.bonus = true;
  showCoach({ body: "coach.bonus2.body", current: 0, mode: "move", steps: turnSteps(), title: "coach.bonus2.title" });
};

const sayBet = () => {
  hideBonusToast();
  showCoach({ body: "coach.bet.body", current: 1, mode: "bet", steps: turnSteps(), title: "coach.bet.title" });
};

const sayPredictionPlaced = (bet) => {
  hideBonusToast();
  const steps = turnSteps();
  coach.bonus = false;
  showCoach({
    body: bet ? "coach.placed.body" : "coach.opponent.body",
    current: 2,
    mode: "wait",
    params: bet ? { move: t("move.format", { from: bet.from, to: bet.to }) } : {},
    steps,
    title: "coach.wait.title"
  });
};

const sayOpponentTurn = () => {
  hideBonusToast();
  coach.bonus = false;
  showCoach({ body: "coach.opponent.body", current: 2, mode: "wait", steps: turnSteps(), title: "coach.wait.title" });
};

const sayGameOver = (line) => {
  hideBonusToast();
  coach.bonus = false;
  showCoach({ body: "coach.result.body", current: -1, mode: "done", steps: [], titleText: line });
};

const sayYouWin = sayGameOver;
const sayYouLose = sayGameOver;
const sayGameDraw = sayGameOver;

onLanguageChange(renderCoach);

export {
  sayBet,
  sayCorrectBet,
  sayExtraMove,
  sayGameDraw,
  sayIncorrectBet,
  sayOpponentTurn,
  sayPredictionPlaced,
  sayWaitingForMatch,
  sayYourTurn,
  sayYouLose,
  sayYouWin,
  setCoachOpponent
};
