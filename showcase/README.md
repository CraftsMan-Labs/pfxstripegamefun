# Static showcase

This directory is a **static introduction**, not a playable build of the game. `index.html` and `assets/site.css` present four screenshots from one real local round (`screenshots/landing.png`, `lobby.png`, `player.png`, `page.png`), an additional illustrated-page capture from a separate local demo, an explicitly labeled product concept (`media/miracle.png`, `belief.png`), and standalone manga/webtoon experiments (`media/manga-page.png`, `webtoon-episode.webp`). The concept artwork and experimental pages are **not** captures from a live room. There is no sign-in, game API, Stripe integration, build process, or environment variable in this site. The actual game runs separately as a Cloudflare Worker. No public game link is configured in the showcase.

The small player details at `media/character-sheet.webp` and `media/miracle-offer.webp`, plus `screenshots/illustrated-page.webp`, come from the local demonstration images in [`docs/screenshots/`](../docs/screenshots/). The illustrated page shows a Miracle-tagged suggestion but is **not evidence of a completed payment**. The offer shows one account's test-mode price selector; it does **not** prove a completed purchase, verified webhook, or India-wide availability. The header logo is an optimized derivative of [`logo_assets/8.png`](../logo_assets/8.png).

## Deploy on Vercel

1. Import this repository as a **new Vercel project** (do not replace the Worker deployment).
2. Set **Root Directory** to `showcase`.
3. Select **Framework Preset: Other**.
4. Enable **Override** for **Build Command** and leave the command **empty** to skip the build. No install command is needed.
5. Leave **Output Directory** at its default. With no `public/` directory inside `showcase/`, the Other preset serves the root (`.`). If the dashboard requires an explicit output directory, set it to `.`. Do not point it at the repository's top-level `public/`, which belongs to the Worker.
6. Deploy. `index.html` is the entry point; its relative `assets/site.css`, `screenshots/`, and `media/` paths resolve within the same static root. Include the entire `showcase/` folder in any deployment so the images and full-size image links work.

If Vercel reports **“Cloning failed”** before its build starts, this is a Git-source access problem, not a site build failure. A direct deployment of this folder bypasses Git cloning:

```sh
npx --yes vercel@latest link --yes --project pfxstripegamefun --scope craftsmanlabs2025 --cwd showcase
npx --yes vercel@latest deploy --prod --yes --cwd showcase
```

Use a recent CLI (47.2.2 or later); the machine's older `vercel` binary cannot deploy to the current API. This publishes the static site but does not repair automatic Git deployments. For subsequent pushes, check the connected Git repository in Vercel project settings and grant the **Vercel GitHub App** access to `CraftsMan-Labs/pfxstripegamefun` in the organization's GitHub app installation, then retry the failed Git deployment. Do not move the project root to the Worker app to work around a clone error.

No Stripe keys, Worker bindings, account credentials, or other secrets should be configured for this project. If this folder is copied elsewhere, keep `index.html`, `assets/`, `screenshots/`, and `media/` together. These are selected local showcase assets, not a public game or payment demo. Do not replace the documentary captures with mock payment states or portray the artwork experiments as published live-room pages.

The project name **ToBeHeroX** is a working title with name-rights concerns; clear it or choose a new name before public release. The Worker contains Stripe **test-mode** Miracle checkout/webhook code, but real end-to-end Checkout/webhook behavior and cross-border prices have not been rehearsed. Belief is not implemented or sold. Do not present this showcase as a live game or a payment-ready deployment.

“Built with open models” on the page refers to the artwork workflow: Qwen4 for storyboarding/dialogue and ComfyUI for image generation. It is not a claim that the entire application is open-source. The project owner reports local runs under 20 seconds per panel and under one minute per assembled four-panel page; these are observations, not a service guarantee. Art runs asynchronously, and queueing, hardware, or failure can make other runs slower without blocking published text. The shown manga and webtoon samples are independent experiments, not guaranteed live-room output.

Vercel setup follows its [no-build static project guidance](https://vercel.com/docs/builds/configure-a-build#skip-build-step) and [Other preset output behavior](https://vercel.com/docs/builds/configure-a-build#output-directory).
