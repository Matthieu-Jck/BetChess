// Wires the socket connection to the board: server events in, player intents out.
export const game = (socketClient, board) => {
  socketClient.initiate({
    onActionRejected: board.onActionRejected,
    onConnectionLost: board.onConnectionLost,
    onGameState: board.onGameState,
    onSession: board.onSession
  });

  board.initiate({
    acknowledge: (data) => socketClient.send("gameResultAcknowledged", data),
    bet: (data) => socketClient.send("bet", data),
    move: (data) => socketClient.send("move", data),
    surrender: (data) => socketClient.send("surrender", data)
  });
};

export default game;
