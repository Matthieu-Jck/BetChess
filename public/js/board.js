import {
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
} from "./chester.js";
import {
  playBetPlaced,
  playCorrectBet,
  playDraw,
  playGameStart,
  playIncorrectBet,
  playLose,
  playMove,
  playMoveSequence,
  playWin
} from "./sound.js";
import { resetTimers, setClock, setOpponentStatus, setPlayerStatus, setupTimers } from "./timer.js";
import { getGameResultContent, onLanguageChange, t } from "./i18n.js";
import { celebrateWin, stopCelebration } from "./celebrate.js";

// The server owns the game. This module renders the latest `gameState` it sent,
// checks drags locally only to give instant feedback, and sends the player's
// intent (a move or a bet) back. Nothing here decides an outcome.

const SNAPBACK = "snapback";
const EMPTY_POSITION = {};
const HIGHLIGHT_CLASS = "betchess-highlight";
const LAST_MOVE_CLASS = "betchess-last-move";
const TARGET_CLASS = "betchess-target";
const SVG_NS = "http://www.w3.org/2000/svg";
const FILES = "abcdefgh".split("");
const PROMOTION_PIECES = ["q", "r", "b", "n"];

const formatMove = (move) => t("move.format", { from: move.from, to: move.to });
const placementOf = (fen) => fen.split(" ")[0];

const initBoard = (username) => {
  const state = {
    actions: {},
    board: null,
    connected: true,
    engine: new Chess(),
    game: null,
    graceTimer: null,
    pending: false,
    promotion: null,
    resultDismissHandler: null,
    resultGameId: null,
    resultMessage: null
  };

  const isActive = () => state.game?.status === "active";
  const isMyTurn = () => isActive() && state.game.turn === state.game.you;
  const canAct = () => isMyTurn() && state.connected && !state.pending;
  const pieceColor = (piece) => (piece.charAt(0) === "w" ? "white" : "black");

  // --- rendering ----------------------------------------------------------

  const renderBoard = ({ draggable, orientation, position }) => {
    if (state.board) {
      state.board.destroy();
    }

    state.board = Chessboard("chess-board", {
      draggable,
      onDragStart,
      onDrop,
      onSnapEnd,
      orientation,
      pieceTheme: "/public/images/pieces/{piece}.svg",
      position
    });
    removeArrows();
    updateHighlights();
  };

  const squareElement = (square) => document.querySelector(`#chess-board [data-square="${square}"]`);

  const clearClass = (className) => {
    document.querySelectorAll(`#chess-board .${className}`).forEach((element) => element.classList.remove(className));
  };

  const movableSquares = () => {
    if (!canAct()) {
      return [];
    }

    const game = state.game;
    const targetColor = game.stage === "move" ? game.you : game.you === "white" ? "black" : "white";
    const squares = [];

    for (const file of FILES) {
      for (let rank = 1; rank <= 8; rank += 1) {
        const square = `${file}${rank}`;
        const piece = state.engine.get(square);
        if (!piece || (piece.color === "w" ? "white" : "black") !== targetColor) {
          continue;
        }

        if (game.stage === "move" && game.blockedSquares.includes(square)) {
          continue;
        }

        squares.push(square);
      }
    }

    return squares;
  };

  // The most recent turn's moves: two of them after a bonus turn.
  const lastMoveSquares = () => {
    const game = state.game;
    if (!game) {
      return [];
    }

    const moves = game.turnMoves.length > 0 ? game.turnMoves : game.lastTurn?.moves ?? [];
    return moves.flatMap((move) => [move.from, move.to]);
  };

  const updateHighlights = () => {
    clearClass(HIGHLIGHT_CLASS);
    clearClass(LAST_MOVE_CLASS);
    movableSquares().forEach((square) => squareElement(square)?.classList.add(HIGHLIGHT_CLASS));
    lastMoveSquares().forEach((square) => squareElement(square)?.classList.add(LAST_MOVE_CLASS));
    updateBetHint();
  };

  const updateBetHint = () => {
    const hint = document.getElementById("board-bet-hint");
    if (!hint) {
      return;
    }

    const show = canAct() && state.game.stage === "bet";
    hint.hidden = !show;
    if (!show) {
      return;
    }

    const color = state.game.you === "white" ? "black" : "white";
    const icon = hint.querySelector("img");
    const text = hint.querySelector("span");
    if (icon) {
      icon.src = `/public/images/pieces/${color.charAt(0)}N.svg`;
    }
    if (text) {
      text.textContent = t(`board.betHint.${color}`);
    }
  };

  const showTargets = (source) => {
    clearClass(TARGET_CLASS);
    state.engine.moves({ square: source, verbose: true }).forEach((move) => squareElement(move.to)?.classList.add(TARGET_CLASS));
  };

  const renderMoveList = () => {
    const panel = document.getElementById("move-list");
    const rows = document.getElementById("move-list-rows");
    if (!panel || !rows) {
      return;
    }

    const game = state.game;
    panel.hidden = !game;
    rows.replaceChildren();
    if (!game) {
      return;
    }

    if (game.moves.length === 0) {
      const empty = document.createElement("li");
      empty.className = "move-list__empty";
      empty.textContent = t("moves.empty");
      rows.append(empty);
      return;
    }

    const turns = new Map();
    game.moves.forEach((move) => {
      turns.set(move.turnIndex, [...(turns.get(move.turnIndex) ?? []), move]);
    });

    const lastTurn = Math.max(...turns.keys());
    for (let row = 0; row * 2 <= lastTurn; row += 1) {
      const item = document.createElement("li");
      item.className = "move-list__row";

      const number = document.createElement("span");
      number.className = "move-list__number";
      number.textContent = `${row + 1}.`;
      item.append(number);

      [row * 2, row * 2 + 1].forEach((turnIndex) => {
        const moves = turns.get(turnIndex) ?? [];
        const cell = document.createElement("span");
        cell.className = "move-list__cell";
        cell.textContent = moves.map((move) => move.san).join(" ");

        if (moves.length > 1) {
          cell.classList.add("move-list__cell--bonus");
          cell.title = t("moves.bonus");
          const badge = document.createElement("span");
          badge.className = "move-list__bonus";
          badge.textContent = "×2";
          badge.setAttribute("aria-label", t("moves.bonus"));
          cell.append(" ", badge);
        }

        item.append(cell);
      });

      rows.append(item);
    }

    rows.scrollTop = rows.scrollHeight;
    rows.scrollLeft = rows.scrollWidth;
  };

  const setSurrenderVisible = (isVisible) => {
    const button = document.getElementById("surrender-button");
    if (button) {
      button.hidden = !isVisible;
      button.disabled = !isVisible;
    }
  };

  // --- result popup -------------------------------------------------------

  const hideResultPopup = ({ immediate = false } = {}) => {
    const popup = document.getElementById("game-result-popup");
    if (!popup) {
      return;
    }

    if (state.resultDismissHandler) {
      popup.removeEventListener("pointerdown", state.resultDismissHandler);
      state.resultDismissHandler = null;
    }

    popup.classList.remove("is-visible");

    if (immediate) {
      popup.hidden = true;
      return;
    }

    window.setTimeout(() => {
      if (!popup.classList.contains("is-visible")) {
        popup.hidden = true;
      }
    }, 200);
  };

  const showResultPopup = (result) => {
    const popup = document.getElementById("game-result-popup");
    const title = document.getElementById("game-result-title");
    const detail = document.getElementById("game-result-detail");
    if (!popup || !title || !detail) {
      return;
    }

    const content = getGameResultContent(result);
    title.textContent = content.title;
    detail.textContent = content.detail;
    popup.hidden = false;

    if (state.resultDismissHandler) {
      popup.removeEventListener("pointerdown", state.resultDismissHandler);
    }

    window.requestAnimationFrame(() => popup.classList.add("is-visible"));

    const dismissResult = () => {
      const finishedGameId = state.resultGameId;
      hideResultPopup();
      renderIdleBoard();
      sayWaitingForMatch();

      if (finishedGameId) {
        state.actions.acknowledge?.({ gameId: finishedGameId });
      }
    };

    state.resultDismissHandler = dismissResult;
    popup.addEventListener("pointerdown", dismissResult, { once: true });
  };

  const renderIdleBoard = () => {
    closePromotionPicker();
    stopCelebration();
    hideResultPopup({ immediate: true });
    stopGraceCountdown();
    state.engine.reset();
    state.game = null;
    state.pending = false;
    state.resultGameId = null;
    state.resultMessage = null;
    resetTimers();
    setSurrenderVisible(false);
    renderMoveList();
    renderBoard({ draggable: false, orientation: "white", position: EMPTY_POSITION });
    window.dispatchEvent(new CustomEvent("betchess:idle"));
  };

  const showFinishedGame = (game) => {
    if (state.resultMessage) {
      return;
    }

    const result = game.result.text;
    state.resultGameId = game.gameId;
    state.resultMessage = result;
    setSurrenderVisible(false);
    stopGraceCountdown();
    removeArrows();

    const line = getGameResultContent(result).line;
    if (!game.result.winner) {
      sayGameDraw(line);
      playDraw();
    } else if (game.result.winner === game.you) {
      sayYouWin(line);
      playWin();
      celebrateWin(() => showResultPopup(result));
      return;
    } else {
      sayYouLose(line);
      playLose();
    }

    showResultPopup(result);
  };

  // --- status lines in the timer cards -----------------------------------

  const stopGraceCountdown = () => {
    window.clearInterval(state.graceTimer);
    state.graceTimer = null;
  };

  const startGraceCountdown = (graceMs) => {
    stopGraceCountdown();
    const deadline = performance.now() + graceMs;
    const render = () => {
      const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      setOpponentStatus(t("status.opponentAway", { seconds }), "warn");
    };

    render();
    state.graceTimer = window.setInterval(render, 500);
  };

  const updateStatuses = () => {
    const game = state.game;
    const opponentColor = game.you === "white" ? "black" : "white";

    stopGraceCountdown();
    if (game.status === "active" && !game.opponentConnected && game.opponentGraceMs !== null) {
      startGraceCountdown(game.opponentGraceMs);
    } else if (game.status === "active" && game.turn === opponentColor && game.stage === "bet") {
      setOpponentStatus(t("status.opponentBetting"), "neutral");
    } else {
      // Their bet on my turn: revealed once my moves are done, kept through their turn.
      const reveal = [game.betReveal, game.lastTurn?.betReveal].find((item) => item?.by === opponentColor);
      if (reveal) {
        setOpponentStatus(
          reveal.hit ? t("status.opponentCalled", { move: formatMove(reveal) }) : t("status.opponentMissed", { move: formatMove(reveal) }),
          reveal.hit ? "bad" : "good"
        );
      } else {
        setOpponentStatus("", "neutral");
      }
    }

    if (!state.connected) {
      setPlayerStatus(t("status.reconnecting"), "warn");
      return;
    }

    if (game.status !== "active") {
      setPlayerStatus("", "neutral");
      return;
    }

    const myTurn = game.turn === game.you;
    if (myTurn && game.bonusLost) {
      setPlayerStatus(t(game.bonusLost === "check" ? "status.bonusLostCheck" : "status.bonusLostNoMove"), "warn");
      return;
    }

    // My bet on their turn: revealed once their moves are done, kept through my turn.
    const myReveal = [game.betReveal, myTurn ? game.lastTurn?.betReveal : null].find((item) => item?.by === game.you);
    if (myReveal) {
      setPlayerStatus(
        myReveal.hit ? t("status.myBetHit") : t("status.myBetMissed", { move: formatMove(myReveal) }),
        myReveal.hit ? "good" : "neutral"
      );
      return;
    }

    setPlayerStatus("", "neutral");
  };

  // --- turn phases --------------------------------------------------------

  const beginMyTurn = (game, { quiet }) => {
    removeArrows();
    const myReveal = game.lastTurn?.betReveal?.by === game.you ? game.lastTurn.betReveal : null;

    if (game.allowance === 2) {
      sayCorrectBet();
      if (!quiet) {
        playCorrectBet();
      }
      return;
    }

    if (myReveal && !myReveal.hit) {
      sayIncorrectBet();
      if (!quiet) {
        playIncorrectBet();
      }
      return;
    }

    sayYourTurn({ skipBet: !game.betRequired });
  };

  const updatePhase = (game, previous) => {
    if (game.status !== "active") {
      return;
    }

    const newTurn = !previous || previous.turnIndex !== game.turnIndex;

    if (game.turn !== game.you) {
      if (newTurn || !previous.myBet) {
        if (game.myBet) {
          sayPredictionPlaced(game.myBet);
          drawArrow(game.myBet.from, game.myBet.to, game.you);
        } else {
          sayOpponentTurn();
        }
      }
      return;
    }

    if (game.stage === "bet") {
      sayBet();
      return;
    }

    if (game.turnMoves.length > 0) {
      sayExtraMove();
      return;
    }

    if (newTurn) {
      beginMyTurn(game, { quiet: !previous });
    }
  };

  // --- incoming state -----------------------------------------------------

  const enterGame = (game) => {
    hideResultPopup({ immediate: true });
    setCoachOpponent(game.you === "white" ? game.black : game.white);
    state.resultGameId = null;
    state.resultMessage = null;
    setupTimers(game.you, {
      opponentName: game.you === "white" ? game.black : game.white,
      playerName: username
    });
    renderBoard({ draggable: true, orientation: game.you, position: placementOf(game.fen) });
    setSurrenderVisible(game.status === "active");
    window.dispatchEvent(new CustomEvent("betchess:gamestart"));

    if (game.moves.length === 0) {
      playGameStart();
    }
  };

  const onGameState = (game) => {
    const previous = state.game?.gameId === game.gameId ? state.game : null;
    if (!previous) {
      enterGame(game);
    }

    closePromotionPicker();
    state.game = game;
    state.pending = false;
    state.engine.load(game.fen);

    if (placementOf(Chessboard.objToFen(state.board.position())) !== placementOf(game.fen)) {
      state.board.position(placementOf(game.fen), Boolean(previous));
    }

    if (previous) {
      const opponentMoves = game.moves.slice(previous.moves.length).filter((move) => move.color !== game.you);
      if (opponentMoves.length > 0) {
        removeArrows();
        playMoveSequence(opponentMoves);
      }
    }

    updatePhase(game, previous);
    setClock(game.clock, game.you);
    updateStatuses();
    updateHighlights();
    renderMoveList();

    if (game.status === "finished") {
      showFinishedGame(game);
    }
  };

  // --- player input -------------------------------------------------------

  function onDragStart(source, piece) {
    if (!canAct() || state.promotion) {
      return false;
    }

    const allowed =
      state.game.stage === "move"
        ? pieceColor(piece) === state.game.you && !state.game.blockedSquares.includes(source)
        : pieceColor(piece) !== state.game.you;

    if (allowed) {
      showTargets(source);
    }
    return allowed;
  }

  function onDrop(source, target) {
    clearClass(TARGET_CLASS);
    if (source === target || !canAct()) {
      return SNAPBACK;
    }

    return state.game.stage === "move" ? sendMove(source, target) : sendBet(source, target);
  }

  // Castling, en passant and promotion change more than the dragged piece.
  function onSnapEnd() {
    state.board.position(placementOf(state.engine.fen()), false);
  }

  const sendMove = (from, to) => {
    const candidates = state.engine.moves({ square: from, verbose: true }).filter((move) => move.to === to);
    if (candidates.length === 0) {
      return SNAPBACK;
    }

    if (candidates.some((move) => move.promotion)) {
      openPromotionPicker(from, to);
      return SNAPBACK;
    }

    commitMove(from, to, null);
    return undefined;
  };

  const commitMove = (from, to, promotion) => {
    const move = state.engine.move(promotion ? { from, promotion, to } : { from, to });
    if (!move) {
      return;
    }

    state.pending = true;
    removeArrows();
    playMove(Boolean(move.captured));
    if (promotion) {
      state.board.position(placementOf(state.engine.fen()), false);
    }

    updateHighlights();
    state.actions.move?.({ from, gameId: state.game.gameId, promotion: promotion ?? undefined, to });
  };

  function closePromotionPicker() {
    if (!state.promotion) {
      return;
    }

    document.removeEventListener("keydown", state.promotion.onKey);
    state.promotion.element.remove();
    state.promotion = null;
  }

  const openPromotionPicker = (from, to) => {
    closePromotionPicker();
    const display = document.getElementById("chess-display");
    if (!display) {
      return;
    }

    const prefix = state.game.you === "white" ? "w" : "b";
    const element = document.createElement("div");
    element.className = "promotion-picker";
    element.setAttribute("role", "dialog");
    element.setAttribute("aria-modal", "true");

    const card = document.createElement("div");
    card.className = "promotion-picker__card";

    const title = document.createElement("p");
    title.className = "promotion-picker__title";
    title.id = "promotion-picker-title";
    title.textContent = t("promotion.title");
    element.setAttribute("aria-labelledby", title.id);

    const choices = document.createElement("div");
    choices.className = "promotion-picker__choices";
    PROMOTION_PIECES.forEach((piece) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "promotion-picker__choice";
      button.setAttribute("aria-label", t(`promotion.${piece}`));
      button.title = t(`promotion.${piece}`);
      const image = document.createElement("img");
      image.src = `/public/images/pieces/${prefix}${piece.toUpperCase()}.svg`;
      image.alt = "";
      button.append(image);
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        closePromotionPicker();
        if (canAct() && state.game.stage === "move") {
          commitMove(from, to, piece);
        }
      });
      choices.append(button);
    });

    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "promotion-picker__cancel";
    cancel.textContent = t("promotion.cancel");

    const dismiss = () => {
      closePromotionPicker();
      updateHighlights();
    };
    cancel.addEventListener("click", dismiss);
    element.addEventListener("click", (event) => {
      if (event.target === element) {
        dismiss();
      }
    });

    const onKey = (event) => {
      if (event.key === "Escape") {
        dismiss();
      }
    };
    document.addEventListener("keydown", onKey);

    card.append(title, choices, cancel);
    element.append(card);
    display.append(element);
    state.promotion = { element, onKey };
    choices.querySelector("button")?.focus();
  };

  const sendBet = (from, to) => {
    // During the bet stage the position has the opponent to move.
    const preview = new Chess(state.engine.fen());
    if (!preview.move({ from, promotion: "q", to })) {
      return SNAPBACK;
    }

    state.pending = true;
    drawArrow(from, to, state.game.you);
    sayPredictionPlaced({ from, to });
    playBetPlaced();
    updateHighlights();
    state.actions.bet?.({ from, gameId: state.game.gameId, to });
    return SNAPBACK;
  };

  const surrenderGame = () => {
    if (!isActive()) {
      return;
    }

    setSurrenderVisible(false);
    state.actions.surrender?.({ gameId: state.game.gameId });
  };

  // --- connection ---------------------------------------------------------

  const onActionRejected = () => {
    // The server follows a rejection with the true state, which re-renders the board.
    state.pending = false;
  };

  const onConnectionLost = () => {
    state.connected = false;
    if (state.game) {
      updateStatuses();
      updateHighlights();
    }
  };

  const onSession = ({ gameId }) => {
    state.connected = true;
    // The server no longer has our game (it restarted, or we were away too long).
    if (state.game && state.game.gameId !== gameId) {
      renderIdleBoard();
      sayWaitingForMatch();
    }
  };

  const initiate = (actions) => {
    state.actions = actions;
    const surrenderButton = document.getElementById("surrender-button");
    if (surrenderButton) {
      surrenderButton.onclick = surrenderGame;
    }

    renderIdleBoard();
    sayWaitingForMatch();
  };

  onLanguageChange(() => {
    closePromotionPicker();
    updateBetHint();
    if (state.resultMessage) {
      showResultPopup(state.resultMessage);
    }

    if (state.game) {
      updateStatuses();
      renderMoveList();
    }
  });

  // --- bet arrow ----------------------------------------------------------

  function drawArrow(from, to, perspectiveColor) {
    const svg = document.querySelector(".chessboard-svg-overlay");
    if (!svg) {
      return;
    }

    removeArrows();

    const square = 12.5;
    const fromPos = notationToPosition(from, perspectiveColor);
    const toPos = notationToPosition(to, perspectiveColor);
    const piece = state.engine.get(from);
    const dx = toPos.x - fromPos.x;
    const dy = toPos.y - fromPos.y;
    const isKnight = piece?.type === "n" && Math.abs(dx) !== Math.abs(dy);
    const corner = Math.abs(dx) > Math.abs(dy) ? { x: toPos.x, y: fromPos.y } : { x: fromPos.x, y: toPos.y };
    const lastFrom = isKnight ? corner : fromPos;
    const legX = toPos.x - lastFrom.x;
    const legY = toPos.y - lastFrom.y;
    const legLength = Math.hypot(legX, legY) || 1;
    const unitX = legX / legLength;
    const unitY = legY / legLength;
    const headLength = 3.6;
    const headWidth = 4.4;
    const tip = { x: toPos.x - unitX * 2.4, y: toPos.y - unitY * 2.4 };
    const base = { x: tip.x - unitX * headLength, y: tip.y - unitY * headLength };
    const firstLeg = isKnight ? corner : toPos;
    const firstLength = Math.hypot(firstLeg.x - fromPos.x, firstLeg.y - fromPos.y) || 1;
    const start = {
      x: fromPos.x + ((firstLeg.x - fromPos.x) / firstLength) * 3.2,
      y: fromPos.y + ((firstLeg.y - fromPos.y) / firstLength) * 3.2
    };
    const shaft = isKnight ? [start, corner, base] : [start, base];
    const shaftPath = shaft.map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`).join(" ");
    const headPoints = [
      `${tip.x},${tip.y}`,
      `${base.x - unitY * (headWidth / 2)},${base.y + unitX * (headWidth / 2)}`,
      `${base.x + unitY * (headWidth / 2)},${base.y - unitX * (headWidth / 2)}`
    ].join(" ");

    const element = (name, attributes) => {
      const node = document.createElementNS(SVG_NS, name);
      Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
      return node;
    };
    const squareRect = (pos, attributes) =>
      element("rect", { height: square - 1.2, rx: 1.4, width: square - 1.2, x: pos.x - square / 2 + 0.6, y: pos.y - square / 2 + 0.6, ...attributes });

    const group = element("g", { class: "bet-arrow" });
    group.append(
      squareRect(fromPos, { fill: "rgba(201, 164, 76, 0.16)", stroke: "#c9a44c", "stroke-dasharray": "1.6 1.2", "stroke-width": 0.55 }),
      squareRect(toPos, { fill: "rgba(201, 164, 76, 0.3)", stroke: "#c9a44c", "stroke-width": 0.7 })
    );

    if (piece) {
      group.append(
        element("image", {
          height: square * 0.86,
          href: `/public/images/pieces/${piece.color}${piece.type.toUpperCase()}.svg`,
          opacity: 0.55,
          width: square * 0.86,
          x: toPos.x - square * 0.43,
          y: toPos.y - square * 0.43
        })
      );
    }

    const outline = "rgba(10, 33, 25, 0.55)";
    group.append(
      element("path", { d: shaftPath, fill: "none", stroke: outline, "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-width": 2.9 }),
      element("polygon", { fill: outline, points: headPoints, stroke: outline, "stroke-linejoin": "round", "stroke-width": 1.1 }),
      element("path", { d: shaftPath, fill: "none", stroke: "#c9a44c", "stroke-linecap": "round", "stroke-linejoin": "round", "stroke-width": 1.8 }),
      element("polygon", { fill: "#c9a44c", points: headPoints, stroke: "#c9a44c", "stroke-linejoin": "round", "stroke-width": 0.5 })
    );

    const chipOffset = square / 2 - 2.6;
    const chip = {
      x: toPos.x + (unitX < 0 ? -chipOffset : chipOffset),
      y: toPos.y + (unitY > 0 ? chipOffset : -chipOffset)
    };
    group.append(
      element("circle", { cx: chip.x, cy: chip.y, fill: "#c9a44c", r: 2, stroke: "rgba(10, 33, 25, 0.6)", "stroke-width": 0.35 }),
      element("circle", { cx: chip.x, cy: chip.y, fill: "none", r: 1.55, stroke: "#f3ecd9", "stroke-dasharray": "0.7 0.6", "stroke-width": 0.5 }),
      element("circle", { cx: chip.x, cy: chip.y, fill: "#0e2b22", r: 0.9 })
    );

    svg.append(group);
  }

  function notationToPosition(notation, color) {
    let file = notation.charCodeAt(0) - "a".charCodeAt(0);
    let rank = Number.parseInt(notation[1], 10);

    if (color === "white") {
      rank = 8 - rank;
    } else {
      file = 7 - file;
      rank -= 1;
    }

    return { x: file * 12.5 + 6.25, y: rank * 12.5 + 6.25 };
  }

  function removeArrows() {
    document.querySelector(".chessboard-svg-overlay")?.replaceChildren();
  }

  return {
    initiate,
    onActionRejected,
    onConnectionLost,
    onGameState,
    onSession
  };
};

export default initBoard;
