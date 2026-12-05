# Offline character-art studies

Iona, Dev and Saffron are example visual references, not preselected room characters. Players now create their own characters when joining a room; the room's base plot and all actions are player-authored. None of the images here is attached to a live room, and no plot, culprit, clue, or fixed cast is loaded from these examples. These older Regent Hotel samples remain only for visual continuity evaluation.

## Example scene: Nine Seconds at the Regent

The following concept prompts and renders illustrate a standalone ComfyUI study, not a playable episode or game state. Their quality issues are documented below so the samples cannot be mistaken for approved page art.

## Shared style input

`Hand-inked noir graphic-novel character concept art; bold clean contour lines, restrained crosshatching, warm ivory studio background, muted charcoal and brass palette with one distinct accent per character. Consistent face, outfit, accessories, anatomy and proportions across every view; single adult person, full figure where requested; soft neutral light; no text, captions, logos, scenery or extra people.`

## 1. Iona Bell — clock restorer / guest

- **Identity:** `Iona Bell, adult woman in her late 50s; deep brown skin; long narrow face; silver-white hair braided into a tight crown; dark hazel eyes; small crescent-shaped mole beneath her right eye; composed, skeptical expression. Exactly the same person in every view.`
- **Costume:** `Ochre wool waistcoat over an ivory high-collared shirt, dark charcoal ankle-length skirt, sturdy brown lace-up boots, brass pocket watch on a short chain tucked into the left waistcoat pocket, round reading glasses on a cord. Exactly this costume and accessory placement in every view.`
- **Action 1:** `ACTION 1: full-body brisk stride through the studio, one hand steadying her pocket watch, alert sideways glance; whole figure and boots visible, one person.`
- **Action 2:** `ACTION 2: full-body kneeling pose examining a dropped watch gear without picking it up, glasses lowered, careful expression; whole figure and boots visible, one person.`
- **Signature:** `SIGNATURE: full-body upright stance, one hand on watch chain and the other at her side, eyebrow raised, weight on back foot; whole figure and boots visible, one person.`

## 2. Dev Arora — former stagehand / investigator

- **Identity:** `Dev Arora, adult man in his early 30s; medium brown skin; broad square face; close-cropped black hair with one white streak at the right temple; dark eyes; small notch in his left eyebrow; warm, amused expression. Exactly the same person in every view.`
- **Costume:** `Deep teal work coat with rolled sleeves over a charcoal waistcoat and cream shirt, dark straight trousers, worn black boots, single brass carabiner attached at the right hip, no hat. Exactly this costume and accessory placement in every view.`
- **Action 1:** `ACTION 1: full-body swift sidestep as if avoiding a closing curtain, hand raised for balance, amused alert expression; whole figure and boots visible, one person.`
- **Action 2:** `ACTION 2: full-body crouch examining an imaginary stage hinge without touching it, one hand on his knee, focused face; whole figure and boots visible, one person.`
- **Signature:** `SIGNATURE: full-body relaxed stance with both hands in coat pockets, shoulders slightly angled and half-smile, weight on one leg; whole figure and boots visible, one person.`

## 3. Saffron Pike — night florist / guest

- **Identity:** `Saffron Pike, adult nonbinary person in their late 20s; light olive skin; soft round face; short auburn curls with one shaved side; green eyes; tiny dark freckle at the bridge of the nose; curious, wry expression. Exactly the same person in every view.`
- **Costume:** `Plum rain cape with a copper clasp over a slate-blue shirt and olive utility trousers, dark waterproof boots, fingerless brown gloves, small pressed-flower pin on the left lapel. Exactly this costume and accessory placement in every view.`
- **Action 1:** `ACTION 1: full-body quick run with rain cape trailing, looking over shoulder, one hand gripping the clasp; whole figure and boots visible, one person.`
- **Action 2:** `ACTION 2: full-body crouch observing a petal on the floor without touching it, intent expression, gloved hand hovering nearby; whole figure and boots visible, one person.`
- **Signature:** `SIGNATURE: full-body relaxed stance, gloved arms folded loosely, plum cape draped over one shoulder, direct mischievous look; whole figure and boots visible, one person.`

The workflow's nine individual views and composite sheet are **reference art**, not published comic panels. Record each accepted asset's model/workflow revision and keep a stable character ID before using it in the app. Current room character sheets are per-room only and do not yet bind image assets.

## Generated draft sheets

Submitted the complete `workflows/pfxstripe-character-design-api.json` graph to local ComfyUI at `127.0.0.1:8190`; all three prompts completed successfully with nine saved views plus one composite sheet each. Copied and byte-verified all 30 PNGs into `art/characters/` (22,046,573 bytes total). The originals remain in `/home/rishub/ComfyUI-Shared/output/`; these repository copies are **draft references**, not published app assets. The three sheets have a coherent inked style and recognizable silhouettes. **Not approved as canonical yet:** the first action view does not clearly perform the requested movement in each sheet; Iona's eyebrow mole/watch placement and the others' minor accessories also need a frame-by-frame continuity check.

| Character | Prompt ID | Draft sheet in repo | Generation time |
| --- | --- | --- | ---: |
| Iona Bell | `eb35e84b-d2c4-4539-be39-c6891d6c0a31` | [sheet](../art/characters/iona-bell/sheet.png) | 109.282 s |
| Dev Arora | `12825a57-d47c-4106-8109-8564df4c72e2` | [sheet](../art/characters/dev-arora/sheet.png) | 108.206 s |
| Saffron Pike | `5e2b5400-175b-4318-983b-d5794048b89c` | [sheet](../art/characters/saffron-pike/sheet.png) | 108.627 s |

Each character directory also contains `view-01.png` through `view-09.png` matching ComfyUI `save_01` through `save_09`. From the first execution start to the last success, the three queued jobs took **326.835 seconds (~5 min 27 s)**, including the short gaps between jobs. These timings are from ComfyUI history timestamps, not a benchmark of future runs. No app binding or story change was made.

## Three-page normal-model sample

The scene test uses Iona as A, Dev as B, and Saffron as C in [`pfxstrip-page-normal-api.json`](../workflows/pfxstrip-page-normal-api.json). For each character, uploaded `view-01.png`, `view-04.png`, and `view-09.png` to ComfyUI as face/front/signature references. These three static pages depict the old Regent blackout study; they are not generated from a live room's plot or published actions. The graph was submitted without previous-page image inputs. These runs used an editor-based revision of that file which no longer matches the checked-in graph; the current normal API graph is caption-driven and has no image-edit pass ([API notes](characters-and-comfyui.md)).

The initial three renders using the graph's **three-image contact sheets** pasted entire reference grids into panels, so those were rejected. The retained samples instead connect each editor's character image slot directly to that character's uploaded `view-01.png` portrait and ask for one full-bleed scene per panel. This removed the obvious sheet collage but did **not** solve multi-character composition or exact identity.

| Page | Prompt ID | Draft output | Execution time |
| --- | --- | --- | ---: |
| 1 · Blackout | `23c05acd-9425-473b-90de-64170caa7d69` | [normal-regent-01.png](../outputs/comic-samples/normal-regent-01.png) | 75.192 s |
| 2 · Showcase | `dae92d09-eb45-4b2e-8a20-a6ddc2763fb0` | [normal-regent-02.png](../outputs/comic-samples/normal-regent-02.png) | 76.836 s |
| 3 · Accusation | `0d7c7368-8d26-4f4b-b46e-8a293018852b` | [normal-regent-03.png](../outputs/comic-samples/normal-regent-03.png) | 77.720 s |

The final three queued renders took **230.343 seconds (~3 min 50 s)** from first execution start to last success, including queue transitions. Experimental rejected renders took additional GPU time. Review found extra/duplicated Dev figures on pages 1–3, Iona's clothing and headwear drift, Saffron's hair/costume drift, and an unwanted speech bubble on page 2. Do **not** publish these as canonical comic panels. Treat them as workflow diagnostics until the per-panel cast and identity are reliable. Originals remain in ComfyUI output; the three repo copies were byte-compared with the originals.
