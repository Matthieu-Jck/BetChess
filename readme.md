# BetChess

BetChess is a multiplayer chess variant where every turn ends with a prediction. After your move, you bet on your
opponent's next one. Guess right and your next turn has two moves.

## Rules

- Each turn has two phases:
  1. **Move**: play a normal legal chess move.
  2. **Bet**: predict your opponent's next move by dragging one of their pieces to a square.
- White does not bet on the very first turn.
- A correct bet gives you a **bonus turn**: two moves in a row, then your next bet.
  - You can't move the same piece twice in a bonus turn (after castling, that includes the rook).
  - If your first move gives check, your turn ends there. A king can never be captured.
  - If no other piece can make a legal second move, the bonus is lost.
- When your opponent has a bonus turn, your bet counts if it matches either of their two moves.
- Bets stay secret until the moves they predict have been played, then both players see them.
- Checkmate, stalemate, threefold repetition, the fifty-move rule and insufficient material end the game as usual.
- Each side has 20 minutes. If you lose connection, you have 60 seconds to come back before the game is lost.

## How it works

The server is the referee. `src/betchessGame.js` holds the rules: whose turn it is, bonus moves, bets, clocks and
game endings. Players only send the move or bet they want to make; the server checks it, applies it and sends each
player the state they are allowed to see. A player's pending bet is never sent to their opponent.

| Path | What it does |
| --- | --- |
| `src/app.js` | Express server: static files and `/healthz` |
| `src/socketServer.js` | Lobby, invitations, games, clocks and reconnection over Socket.IO |
| `src/betchessGame.js` | The rules engine, built on [chess.js](https://github.com/jhlywa/chess.js) |
| `public/` | The browser client |
| `test/` | Rules engine and server tests |

## Development

Requires Node.js 20 or newer.

```bash
npm install
npm run dev      # http://localhost:10000, restarts on changes
npm test
```

Settings, all optional, read from the environment:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `10000` | Port to listen on |
| `HOST` | `0.0.0.0` | Address to listen on |
| `CLOCK_MINUTES` | `20` | Time per player |
| `CLOCK_INCREMENT_SECONDS` | `0` | Time added after each turn |
| `RECONNECT_GRACE_SECONDS` | `60` | How long a disconnected player's game is held |

## Hosting

BetChess is self-hosted on a Mac mini and published through a free tunnel. See
[deploy/macmini/README.md](deploy/macmini/README.md).
