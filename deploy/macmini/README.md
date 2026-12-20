# Hosting BetChess on a Mac mini

BetChess runs as a background service on the Mac and is published through a free tunnel, so there is nothing to pay
and no router ports to open. Plan for about 20 minutes.

## 1. Prepare the Mac

1. Keep it awake. In **System Settings → Energy** turn on **Prevent automatic sleeping when the display is off** and
   **Start up automatically after a power failure**. The same from Terminal:

   ```bash
   sudo pmset -a sleep 0 autorestart 1
   ```

2. Install Homebrew from [brew.sh](https://brew.sh) if it isn't there yet, then Node.js and Git:

   ```bash
   brew install node git
   ```

> **FileVault:** if FileVault disk encryption is on, the Mac waits for a password after a power cut and BetChess
> stays down until someone logs in once. That is fine if you're usually nearby; otherwise consider turning FileVault
> off on this Mac.

## 2. Get the code

Put it in your home folder. macOS blocks background services from reading Desktop, Documents and Downloads, so not
there.

```bash
git clone https://github.com/Matthieu-Jck/BetChess.git ~/BetChess
```

## 3. Install the service

```bash
~/BetChess/deploy/macmini/install.sh
```

It installs the dependencies and registers BetChess with macOS (`launchd`), which starts it at boot, even before
anyone logs in, and restarts it if it crashes. It asks for your password once. When it finishes, BetChess answers on
`http://127.0.0.1:3000`, reachable only from the Mac itself.

To change the clock or the reconnect window, run the installer again with the settings in front:

```bash
CLOCK_MINUTES=10 CLOCK_INCREMENT_SECONDS=5 RECONNECT_GRACE_SECONDS=90 ~/BetChess/deploy/macmini/install.sh
```

## 4. Put it on the internet

Pick one.

### Option A: Tailscale Funnel (free, no domain needed)

You get a fixed address like `https://mac-mini.your-tailnet.ts.net`.

```bash
brew install tailscale
sudo brew services start tailscale
sudo tailscale up
```

`tailscale up` prints a link: open it and sign in (a free personal account is enough). Then publish BetChess:

```bash
sudo tailscale funnel --bg 3000
```

The first time, it prints another link to turn on Funnel for your account. Open it, approve, and run the command
again. `--bg` keeps the funnel on across restarts. Show the public address with:

```bash
tailscale funnel status
```

### Option B: Cloudflare Tunnel (free, needs a domain you own)

Use this if you want an address like `play.yourdomain.com` and the domain's DNS is on Cloudflare.

1. Install the connector: `brew install cloudflared`.
2. In the Cloudflare dashboard, open **Zero Trust → Networks → Tunnels**, create a tunnel named `betchess`, choose
   **macOS**, and run the `sudo cloudflared service install …` command it shows on the Mac.
3. In the tunnel's **Public Hostname** tab, add your hostname with service `http://localhost:3000`.

### Avoid: opening a port on your router

It exposes your home IP address, and you'd have to run HTTPS certificates yourself. Both tunnels above handle that.

## 5. Stop paying for Fly.io

Once the new address works and your players have it:

1. Delete the Fly app, from the Fly dashboard or with `fly apps destroy betchess`. Billing stops when the app is gone.
2. On GitHub, delete the `FLY_API_TOKEN` secret (**Settings → Secrets and variables → Actions**).

The Fly deploy workflow has been removed from this repository, so pushing to `main` no longer deploys anywhere.

## Day to day

Update to the latest version on GitHub. Games in progress end when the server restarts, so do it when nobody is
playing:

```bash
~/BetChess/deploy/macmini/update.sh
```

Read the log:

```bash
tail -f ~/Library/Logs/BetChess/server.log
```

Check the service:

```bash
sudo launchctl print system/com.betchess.server | grep -E "state|pid"
```

Remove the service:

```bash
~/BetChess/deploy/macmini/install.sh --uninstall
```

## How it is set up

- The service file is `/Library/LaunchDaemons/com.betchess.server.plist`. It runs `node src/app.js` as your user,
  not as root. Preview it with `install.sh --print-plist`.
- BetChess listens on `127.0.0.1` only, so nothing on your network reaches it directly, only the tunnel.
- Games live in memory. A restart (update, reboot, crash) ends the games in progress, and players land back in the
  lobby.
