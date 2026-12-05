# Plot Tax

A private, collaborative RPG story room. The host sets a **base plot**, an art style (graphic novel, Japanese manga, or Korean manhwa), and the number of characters (2–14); each joining player creates one character. As soon as the final seat fills, one player is privately told they are the secret imposter, and every other player sees their own regular role; the host cannot see who was chosen. The host then starts the story. Nothing generates the tale yet: on each page, every character submits one free action, then the host publishes the anonymous set of actions and opens the next page. The base plot and published pages form the shared story track. Each player alone can see their own character's diary of submitted actions.

When the last character seat fills, the room queues one ComfyUI character-design sheet per player in the chosen style. Each player sees their own generation status and sheet in their seat view; this is visual reference art, not an automatically illustrated story page. Generation runs in the background and may take several minutes per character. Existing rooms retain the graphic-novel style. The local ComfyUI server must be running on `127.0.0.1:8190`; its port is never exposed to players.

An imposter may add one free, anonymous disruptive suggestion per ten pages. Players may request a miracle for **2 credits**, at most **4 credits spent per character per ten-page block**. Miracles are labeled suggestions, not votes or guaranteed outcomes; normal actions remain free and equally visible. No player identity or imposter flag is included in a public page. Actions can contain self-identifying prose, so anonymity is best-effort at the content level.

Credits are **not** granted for free. Real purchases use a configured Stripe Checkout price for a fixed 10-credit pack; credit is granted only after a signature-verified `checkout.session.completed` event with `payment_status=paid`, once per session. Without Stripe configuration, Checkout returns 503 and miracles remain unavailable. There are no fake/test credits in the room.

## Local setup

```sh
npm install
test -f .dev.vars || cp .dev.vars.example .dev.vars
# Set different HOST_PASSWORD and DEMO_PASSWORD in .dev.vars.
npm run dev -- --ip 127.0.0.1 --port 8787 --persist-to ~/.local/share/plot-tax-page-demo
```

Open `http://127.0.0.1:8787`. For laptop access, a tailnet admin must first enable Tailscale Serve if it is disabled; then run `tailscale serve --bg 8787` and use the HTTPS URL from `tailscale serve status` **before creating a room**, so QR links work on the laptop. This exposes only the app to your tailnet, not ComfyUI; `tailscale serve reset` stops sharing. Keep the same `--persist-to` directory on restarts; an empty directory is required when initializing an incompatible SQLite schema.

If you open an existing host URL from another browser profile, enter the host password on that page to recover its host session. This reuses the room and its players; the entry-page host form creates a **new** room instead. Do not recover the host session in a browser profile already holding a player's character.

To enable real purchases, configure `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID` (a one-time payment Price for 10 credits), and `STRIPE_WEBHOOK_SECRET` in git-ignored `.dev.vars`. Forward Stripe webhooks over a signature-verified HTTPS route to `POST /api/stripe/webhook`. **A loopback-only server cannot receive Stripe webhooks**; until a reachable webhook is configured, do not use real Checkout. The host/demo passwords and Stripe keys never belong in browser code. Do not expose the local ComfyUI API; it has no authentication.

```sh
npm test
npm run deploy -- --dry-run
```

Architecture and invariants: [docs/architecture.md](docs/architecture.md). Delivery checklist: [docs/task.md](docs/task.md). Character art workflows remain separate from live gameplay: [docs/characters-and-comfyui.md](docs/characters-and-comfyui.md). No Cloudflare deployment is required for local play.
