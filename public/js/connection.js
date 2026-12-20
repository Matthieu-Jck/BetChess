import { onLanguageChange, t } from "./i18n.js";

const SHOW_DELAY_MS = 800;
let pending = null;

const element = () => document.getElementById("connection-status");

const render = () => {
  const label = element()?.querySelector("span");
  if (label) {
    label.textContent = t("connection.lost");
  }
};

const showConnectionLost = () => {
  window.clearTimeout(pending);
  pending = window.setTimeout(() => {
    render();
    const status = element();
    if (status) {
      status.hidden = false;
    }
  }, SHOW_DELAY_MS);
};

const hideConnectionLost = () => {
  window.clearTimeout(pending);
  pending = null;
  const status = element();
  if (status) {
    status.hidden = true;
  }
};

onLanguageChange(render);

export { hideConnectionLost, showConnectionLost };
