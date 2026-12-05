# ToBeHeroX

ToBeHeroX is the current in-app working name. It closely matches an existing anime title; clear naming rights or choose a distinct name before public release. The underlying Worker name and existing local persistence path remain unchanged to avoid moving room data.

A private, collaborative RPG story room. The host sets a **base plot**, an art style (graphic novel, Japanese manga, or Korean manhwa), and the number of characters (2–14); each joining player creates one character. As soon as the final seat fills, one player is privately told they are the secret imposter, and every other player sees their own regular role; the host cannot see who was chosen. The host then starts the story. On each page, every character submits one free action, then the host publishes the anonymous set of actions and opens the next page. The base plot and published pages form the shared story track. Each player alone can see their own character's diary of submitted actions.

When the last character seat fills, the room queues one ComfyUI character-design sheet per player in the chosen style. Each player sees their own generation status and sheet in their seat view; this visual reference art remains private. When the host publishes a page, the room also queues a four-panel comic illustration: Qwen4 storyboards from the published actions, plot, cast and selected style, and ComfyUI renders the art. Host and players see queued, generating, ready or error status beside the unchanged published actions; the image appears when ready. Art runs in the background and can take several minutes; a failure does not remove the published text or block the next page. The ready PNG loads from the authenticated app-origin `GET /api/rooms/:code/comic?page=N` endpoint, not a ComfyUI URL. Existing rooms retain the graphic-novel style. Set `COMFY_URL` in `.dev.vars` if ComfyUI runs on another machine; keep its API available only to trusted machines.

Comic generation requires `UNSLOTH_BASE_URL`, `UNSLOTH_API_KEY`, and `UNSLOTH_MODEL` in git-ignored `.dev.vars` alongside `COMFY_URL`. Previously published pages are queued on room access; a host can retry failed art without republishing the text.

An imposter may add one free, anonymous disruptive suggestion per ten pages. A player may spend one purchased Miracle token to submit one optional, labeled suggestion, at most two per character per ten-page block and one per page. A suggestion is not a vote or guaranteed story outcome; normal actions remain free and equally visible. No player identity or imposter flag is included in a public page. Actions can contain self-identifying prose, so anonymity is best-effort at the content level.

Belief is a separate, unimplemented idea and is not sold in the app. Test-mode Checkout can sell **one Miracle token** from the Miracle product; the Room records the buyer/room and expected Price, amount and currency. A signature-verified paid event is compared with the Stripe Session and credits one token once. A return URL never grants tokens. Existing stored credits are not Miracle tokens. Purchases remain unavailable until test-mode Stripe credentials and a webhook are configured; do not accept live money.

## Local setup

```sh
npm install
test -f .dev.vars || cp .dev.vars.example .dev.vars
npm run dev -- --ip 127.0.0.1 --port 8787 --persist-to ~/.local/share/plot-tax-page-demo
```

Open `http://127.0.0.1:8787` and register an account (username and password of at least 12 characters); registration signs you in. Any signed-in account can create a room and automatically becomes its host. Other accounts join using the room code and a character; no shared host or room password exists. Sign into the same account from another browser/device to recover its host or character seat. Each account can hold at most one seat per room.

Entry now offers **Host a story** and **Join a story** before showing the selected form. Existing sign-up/sign-in appears when needed; a room link opens the join path with its code filled in. There is no password-reset flow. During play, the free action leads the player screen, optional suggestions sit below it, and private role, reference art and diary stay in the player's own view. The host console foregrounds invitations in the lobby and submission progress once play begins.

For laptop access, a tailnet admin must first enable Tailscale Serve if it is disabled; then run `tailscale serve --bg 8787` and use the HTTPS URL from `tailscale serve status` **before creating a room**, so QR links work on the laptop. This exposes only the app to your tailnet, not ComfyUI; `tailscale serve reset` stops sharing. Keep the same `--persist-to` directory on restarts. Existing password-era rooms lack account owners: their data remains stored, but they cannot be claimed and no longer consume active room slots. Recreate needed rooms under accounts; do not delete persisted data.

For test-only Miracle purchases, configure `STRIPE_SECRET_KEY=sk_test_...` and `STRIPE_WEBHOOK_SECRET=whsec_...` in git-ignored `.dev.vars`. The configured Miracle product is `prod_Vkj2wAcl2Ep796` by default (`STRIPE_MIRACLE_PRODUCT_ID` overrides it). The product needs exactly one active one-time Price; if it has multiple, set `STRIPE_MIRACLE_PRICE_ID=price_...`. Localized currency options on that Price are displayed before Checkout, and the buyer's selected currency is passed to Stripe. Webhooks reach `POST /api/stripe/webhook`; use a Stripe CLI local forwarder or a public HTTPS endpoint (Tailscale-only Serve cannot receive Stripe callbacks). The CLI and endpoint have different signing secrets. **No real Stripe checkout/webhook rehearsal has been completed.** Room closure with a pending paid Checkout flags manual refund, not automatic reimbursement; partial refunds and disputes need manual review. Do not enable live payments until those policies and paths are implemented and rehearsed.

```sh
npm test
npm run deploy -- --dry-run
```

Architecture and invariants: [docs/architecture.md](docs/architecture.md). Delivery checklist: [docs/task.md](docs/task.md). Manual character/page art workflows remain separate from live gameplay: [docs/characters-and-comfyui.md](docs/characters-and-comfyui.md). No Cloudflare deployment is required for local play.

## Static Vercel showcase

The deployable, non-interactive introduction lives in [`showcase/`](showcase/). Import this repository into Vercel as a separate project with Root Directory `showcase` and Framework Preset **Other**; see [the showcase deployment steps](showcase/README.md). It contains no game API, Stripe payments, screenshots, or generated images yet. The playable game remains the Cloudflare Worker.

## Standalone comic coherence test

An [eight-panel lighthouse manga draft](outputs/comic-samples/lighthouse-journal/comic.html) tests the saved lighthouse premise without publishing to a room. It contains **two separate page PNGs, four panels per page**, with spoken dialogue in speech bubbles inside each page image. [Quality observations](outputs/comic-samples/lighthouse-journal/QUALITY.md) distinguish the coherent plot/dialogue from remaining costume drift. The [code runner](scripts/generate-comic.mjs) uses Qwen4 for the storyboard and dialogue, the local ComfyUI character/page API graphs for independent panel art, and `sharp` to assemble pages with legible balloons:

```sh
node scripts/generate-comic.mjs outputs/comic-samples/lighthouse-journal/spec.json
```

The runner resumes completed jobs from `run.json`; use `--rerender` for new artwork from the same scenes. To use `--replan` for a new Qwen4 storyboard and dialogue, first remove the current story-specific `artScenes` from `spec.json`. The output is a visual test draft, not canonical game content.

### Two illustrated reading editions

Open [The Waking Light reader](outputs/comic-samples/lighthouse-journal/editions/read.html) for both versions of the same plot:

- [Japanese manga](outputs/comic-samples/lighthouse-journal/editions/manga/cover.png): black-ink/screentone cover and two [right-to-left](outputs/comic-samples/lighthouse-journal/editions/manga/page-1.png) [story pages](outputs/comic-samples/lighthouse-journal/editions/manga/page-2.png), with a legible panel-by-panel mobile view.
- [Korean webtoon](outputs/comic-samples/lighthouse-journal/editions/webtoon/episode.webp): new full-color cel-shaded ComfyUI renders, assembled into one vertically paced episode. The lossless [PNG export](outputs/comic-samples/lighthouse-journal/editions/webtoon/episode.png) is also available.

The [edition renderer](scripts/render-comic-editions.mjs) uses the reviewed [manuscript](outputs/comic-samples/lighthouse-journal/editions/manuscript.json), reuses the frozen manga renders, and submits new manhwa scenes to the ComfyUI page graph:

```sh
node scripts/render-comic-editions.mjs
```

These are short experimental editions, not a complete retail-length chapter or published room art. Identity/costume continuity and the hidden-clue transition still need editorial review.
