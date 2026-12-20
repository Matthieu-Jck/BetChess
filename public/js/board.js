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

// The server owns the game. This module renders the latest `gameState` it sent,
// checks drags locally only to give instant feedback, and sends the player's
// intent (a move or a bet) back. Nothing here decides an outcome.

const SNAPBACK = "snapback";
const EMPTY_POSITION = {};
const HIGHLIGHT_CLASS = "betchess-highlight";
const LAST_MOVE_CLASS = "betchess-last-move";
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

    if (state.game.stage === "move") {
      return pieceColor(piece) === state.game.you && !state.game.blockedSquares.includes(source);
    }

    return pieceColor(piece) !== state.game.you;
  }

  function onDrop(source, target) {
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
    const fromPos = notationToPosition(from, perspectiveColor);
    const toPos = notationToPosition(to, perspectiveColor);
    const svg = document.querySelector(".chessboard-svg-overlay");

    if (!svg) {
      return;
    }

    removeArrows();

    const dx = toPos.x - fromPos.x;
    const dy = toPos.y - fromPos.y;
    const length = Math.hypot(dx, dy) || 1;
    const unitX = dx / length;
    const unitY = dy / length;
    const perpX = -unitY;
    const perpY = unitX;
    const startInset = Math.min(2.2, Math.max(1.4, length * 0.12));
    const ringRadius = 2.35;
    const headLength = Math.min(4.9, Math.max(3.5, length * 0.24));
    const headWidth = headLength * 0.72;
    const shaftEndInset = ringRadius + headLength * 0.74;
    const startX = fromPos.x + unitX * startInset;
    const startY = fromPos.y + unitY * startInset;
    const endX = toPos.x - unitX * shaftEndInset;
    const endY = toPos.y - unitY * shaftEndInset;
    const tipX = toPos.x - unitX * (ringRadius + 0.5);
    const tipY = toPos.y - unitY * (ringRadius + 0.5);
    const baseX = tipX - unitX * headLength;
    const baseY = tipY - unitY * headLength;
    const leftX = baseX + perpX * (headWidth / 2);
    const leftY = baseY + perpY * (headWidth / 2);
    const rightX = baseX - perpX * (headWidth / 2);
    const rightY = baseY - perpY * (headWidth / 2);

    const element = (name, attributes) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", name);
      Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
      return node;
    };

    const line = (stroke, width) =>
      element("line", { stroke, "stroke-linecap": "round", "stroke-width": width, x1: startX, x2: endX, y1: startY, y2: endY });
    const head = (fill) => element("polygon", { fill, points: `${tipX},${tipY} ${leftX},${leftY} ${rightX},${rightY}` });

    svg.append(
      line("rgba(11, 14, 20, 0.46)", "3.6"),
      element("circle", { cx: toPos.x, cy: toPos.y, fill: "none", r: ringRadius + 0.35, stroke: "rgba(11, 14, 20, 0.42)", "stroke-width": "2.6" }),
      line("#f1cb74", "2.15"),
      head("rgba(11, 14, 20, 0.46)"),
      head("#f1cb74"),
      element("circle", { cx: fromPos.x, cy: fromPos.y, fill: "#f4f0e6", r: "1.45", stroke: "#f1cb74", "stroke-width": "0.5" }),
      element("circle", { cx: toPos.x, cy: toPos.y, fill: "rgba(241, 203, 116, 0.16)", r: ringRadius, stroke: "#f1cb74", "stroke-width": "0.85" })
    );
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
