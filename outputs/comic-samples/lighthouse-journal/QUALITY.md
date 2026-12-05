# Lighthouse journal — standalone comic quality check

**Verdict: the plot and dialogue form a readable eight-panel adventure; visual identity remains experimental.** Open the finished [comic](comic.html), or each self-contained four-panel image: [page 1](page-1.png) and [page 2](page-2.png). Every finished PNG contains its own speech bubbles. This does not publish to the closed room whose plot and manga style informed the test.

The saved base plot says: “A lighthouse wakes after years of silence as travelers find a coded journal inside.” The final storyboard opens with Orin switching on the beacon, then Ren enters and finds the journal. Tala examines its marks; Ren adjusts shutters to match the pattern; Orin reveals a hidden reef relief; Tala charts a safe channel; the beacon illuminates a boat. This follows the premise and provides a beginning, investigation and consequence. Tala and Orin are **test-only supporting characters**, not participants in that room. Ren's outfit was also chosen for this study, not taken from a canonical approved sheet.

| Panel | Story beat | Final image observation |
| --- | --- | --- |
| 1 | Beacon wakes | Orin works the lamp; beam lights the glass. |
| 2 | Ren sees beam | Ren shields his eyes; active lighthouse appears behind him. |
| 3 | Journal found inside | Ren retrieves the book from a chest in a stone room. |
| 4 | Tala studies code | Tala examines a marked book, but her jacket is missing. |
| 5 | Shutters adjusted | Ren turns the wheel with the lens beside him; his face and coat differ slightly from page 1. |
| 6 | Hidden reef relief | Orin discovers carved channels in a stone opening; the loose stone/panel mechanism is not clear. |
| 7 | Channel charted | Tala draws on the map, but wears a short-sleeved top rather than her oilskin jacket. |
| 8 | Boat guided | Orin works the wheel and a boat approaches; a distinct flashing pattern is not visible. |

**Method:** `scripts/generate-comic.mjs` called the configured `unsloth/Qwen4-35B-A3B-GGUF` endpoint for the plot-grounded storyboard and eight spoken lines. It generated three ComfyUI character-reference sets, uploaded nine views, then used the exported ComfyUI page graph to render four independent 512×640 manga scenes per page. It removed the template's image-stitch and multi-character caption branches; `sharp` composed four scenes into **one 1072×1628 PNG per page**, adding deterministic speech balloons so the model cannot misspell dialogue. The compressed scene prompts in [spec.json](spec.json) avoided the inner grids produced by earlier, longer prompts. [run.json](run.json) records prompt IDs and all eight Comfy source-image filenames. The final pages have four intended panels each, with no internal inset grids; costumes and some actions still drift. These are **draft quality-test pages**, not approved canonical character art.

Reproduce from the project root: `node scripts/generate-comic.mjs outputs/comic-samples/lighthouse-journal/spec.json`. The runner reuses completed prompts; `--rerender` makes new art with the existing storyboard/dialogue. To use `--replan`, first remove the story-specific `artScenes` from the spec; then Qwen4 generates a new storyboard and dialogue. Requires reachable ComfyUI and the configured Qwen4 endpoint in `.dev.vars`. Rerendering is stochastic and will not reproduce these exact pixels.

## Japanese manga and Korean webtoon editions

The [two-edition reader](editions/read.html) uses a shorter, edited [manuscript](editions/manuscript.json) for natural dialogue rather than printing the first model draft verbatim. The manga edition reletters the existing black-ink ComfyUI scenes into an illustrated cover and two right-to-left story pages; a mobile-only view presents the same panels at readable size. The webtoon edition runs **eight new full-color manhwa scenes** through the ComfyUI page API graph and arranges them in a 760×9440 vertical strip with breathing room between reveals. The reader uses a compressed WebP; the PNG is the full-resolution export.

**Observed in the rendered editions:** the story sequence visibly moves from beacon to journal to code, chart and returning boat. Webtoon Ren retains spectacles, scarf and coat across his scenes; Tala retains braids and a yellow jacket. The manga still depicts Tala without her specified jacket, and Orin's facial proportions shift between scenes. The journal-to-hidden-relief mechanism is conveyed mostly by dialogue rather than a clear visual cause-and-effect transition. These short editions are stronger reading proofs, but **not retail-ready or canonical room illustrations**.

Rebuild both after the original draft run: `node scripts/render-comic-editions.mjs`; pass `manga` or `webtoon` for only one style. Webtoon Comfy prompt IDs and source image metadata are in [its run record](editions/webtoon/run.json). The manga edition uses the current original draft's saved panel outputs; if that draft is rerendered, the edition runner refreshes its source cache before relettering.
