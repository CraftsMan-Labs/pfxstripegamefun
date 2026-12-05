# Character references and ComfyUI API

The room game **does not generate narration or comic pages**. When all character seats fill, it queues each player's character sheet using the workflow below and shows that sheet only in the player's authenticated seat view. These are generated visual references, not approved canonical comic-page art. `art/characters/` contains three older offline studies, not the live room's cast. Never paste reference sheets or unreviewed drafts into the story track. ComfyUI has no authentication: keep `127.0.0.1:8190` bound to loopback, never Tailscale-serve its port.

## Local API

`POST /prompt` accepts `{ "client_id": "...", "prompt": { ...entire API graph... } }` and returns `prompt_id`. `GET /history/PROMPT_ID` returns `{}` while pending; on success the object keyed by the ID contains `status.completed`, `status.status_str` and `outputs`. `GET /view?filename=...&subfolder=...&type=output` downloads an image whose fields come from a `SaveImage` result. `POST /upload/image` accepts multipart `image=@file.png` and returns the filename to put in `LoadImage.inputs.image`. `GET /queue` shows running/pending work; `GET /system_stats` checks server health. An accepted prompt is not a quality approval.

The app automatically fills all six character inputs from the player's name/description and the room's selected style, submits the complete graph when the room fills, and polls using Durable Object alarms. The host chooses graphic novel (existing inked color look), Japanese manga (monochrome ink and screentones), or Korean manhwa (colored webtoon look) when creating the room; `src/art-styles.js` defines the three character-sheet prompts. Existing rooms without a style retain graphic novel. `self.design.status` in each player's room snapshot moves through `pending → generating → ready` (or `error`); while ComfyUI is offline, pending jobs retry. A ready sheet is served only to its owner at `GET /api/rooms/:code/design`, using the saved Comfy output filename server-side; the client cannot choose another player's filename. `COMFY_URL` may override the default loopback server address for a local installation. Image bytes remain in ComfyUI's output directory, so keep that directory and server available. Generation can take minutes per character and does not block story play.

- Character designs: [`workflows/pfxstripe-character-design-api.json`](../workflows/pfxstripe-character-design-api.json). Edit the six `input_identity`, `input_costume`, `input_style`, `input_action1`, `input_action2`, `input_signature` nodes' `inputs.value`. The graph has no reference images; `save_01`–`save_09` and `save_sheet` contain individual views and the sheet. Its UI backup is [`workflows/pfxstripe-character-design-ui.json`](../workflows/pfxstripe-character-design-ui.json).
- Experimental page drafts: [`workflows/pfxstrip-page-normal-api.json`](../workflows/pfxstrip-page-normal-api.json) and [`workflows/pfxstrip-page-regent-hotel-api.json`](../workflows/pfxstrip-page-regent-hotel-api.json). Upload references first; nine `LoadImage` nodes `600`–`608` accept three references for each of A/B/C. Edit `scene_1`–`scene_4.inputs.string_a`, preserving their linked caption inputs. `SaveImage` node `9` contains the stitched page. The Regent graph contains a **fixed old sample** and is not called by the room game.
- [`workflows/pfxstrip-page-atomicchat-api.json`](../workflows/pfxstrip-page-atomicchat-api.json) is a rejected experimental edit pass using Qwen-Image-2.1; sample pages repeated people and pasted references. It is not approved for publication.

The experimental page-draft graph is **not run by the room app**, so the room style does not automatically restyle comic pages. For a manual draft, edit **all four** `scene_1`–`scene_4.inputs.string_a` prompts to request the same selected look, replacing the checked-in harbor/graphic-novel example descriptions while preserving each node's `string_b` caption link. Use monochrome ink/screentone for manga, color/cel shading for manhwa, or the existing hand-inked muted-color style. Use character references generated in the matching style; do not assume a style prompt alone guarantees identity or page consistency.

Example using the **whole** character graph, with your six edited descriptions supplied in its file first:

```sh
jq -n --slurpfile graph workflows/pfxstripe-character-design-api.json '{client_id:"character-study",prompt:$graph[0]}' > /tmp/character-request.json
curl -fsS -H 'Content-Type: application/json' --data-binary @/tmp/character-request.json http://127.0.0.1:8190/prompt
# Then inspect /history/PROMPT_ID and fetch each image using its actual filename/subfolder/type via /view.
```

The images and historical output timings are documented in [offline character-art studies](character-concepts.md). These are not narrative content for current rooms. Model weights remain in the local ComfyUI installation, not in this repo.
