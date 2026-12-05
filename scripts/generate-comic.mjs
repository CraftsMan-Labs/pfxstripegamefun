import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { characterGraph } from '../src/character-art.js';
import { pageGraph } from '../src/page-art.js';

const specPath = process.argv[2];
if (!specPath) throw new Error('Usage: node scripts/generate-comic.mjs path/to/spec.json');
const dir = dirname(specPath);
const spec = JSON.parse(await readFile(specPath, 'utf8'));
if (spec.characters?.length !== 3 || spec.pages !== 2) throw new Error('This four-panel workflow requires three characters and two pages');
if (spec.artScenes && (spec.artScenes.length !== spec.pages * 4 || spec.artScenes.some(scene => typeof scene !== 'string' || !scene.trim()))) throw new Error('artScenes must provide one scene per panel');
if (spec.artScenes && process.argv.includes('--replan')) throw new Error('Remove fixed artScenes from the spec before --replan; they describe the current storyboard');
const vars = Object.fromEntries((await readFile('.dev.vars', 'utf8')).split('\n').filter(line => /^[A-Z_]+=/.test(line)).map(line => {
  const at = line.indexOf('=');
  return [line.slice(0, at), line.slice(at + 1)];
}));
const comfy = vars.COMFY_URL || 'http://127.0.0.1:8190';
const model = vars.UNSLOTH_MODEL;
if (!model || !vars.UNSLOTH_API_KEY || !vars.UNSLOTH_BASE_URL) throw new Error('Qwen4 endpoint is not configured');
const fetchJson = async (url, init = {}) => {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status} ${await response.text()}`);
  return response.json();
};
const url = path => new URL(path, comfy);
const statePath = join(dir, 'run.json');
let state = await readFile(statePath, 'utf8').then(JSON.parse, () => ({ model, characters: {}, pages: {} }));
const saveState = () => writeFile(statePath, JSON.stringify(state, null, 2) + '\n');
if (process.argv.includes('--replan')) delete state.storyboard;
if (process.argv.includes('--rerender') || process.argv.includes('--replan')) {
  state.pages = {};
  await saveState();
}

if (!state.storyboard) {
  const response = await fetchJson(new URL('/v1/chat/completions', vars.UNSLOTH_BASE_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${vars.UNSLOTH_API_KEY}` },
    body: JSON.stringify({
      model,
      temperature: 0.3,
      max_tokens: 9000,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'You are storyboarding a short ORIGINAL adventure comic for a visual coherence test. Keep the supplied base plot literally true and preserve its event order: the lighthouse WAKES AFTER YEARS OF SILENCE in panel 1 or 2, BEFORE travelers FIND A CODED JOURNAL INSIDE in panel 3 or 4. It must not be dark until the final panel. The code must be visually investigated and lead to a concrete consequence and resolution. Return JSON only: {"title":string,"panels":[{"actor":string,"caption":string,"scene":string} x 8]}. Exactly 8 chronological panels, four per page. Each actor must be exactly one supplied character name, and only that character appears in that panel. Every panel changes the situation causally; no pasted character portraits or reference sheets. Each caption is one short sentence printed OUTSIDE the art, with no invented quotes. Each scene is a single-camera instruction for ComfyUI showing that actor doing a concrete action; include location, object and costume cues. No lettering, legible writing, speech bubbles, inset frames or repeated figures inside art. Do not imitate any copyrighted franchise or characters.' },
        { role: 'user', content: JSON.stringify({ plot: spec.plot, characters: spec.characters, pages: spec.pages, artStyle: spec.artStyle }) },
      ],
    }),
  });
  const choice = response.choices?.[0];
  const raw = choice?.message?.content;
  if (!raw) throw new Error(`Qwen4 returned no storyboard (${choice?.finish_reason ?? 'no choice'}); increase max_tokens or check the endpoint`);
  const storyboard = JSON.parse(raw);
  if (typeof storyboard.title !== 'string' || storyboard.panels?.length !== 8 || storyboard.panels.some(p => !p.caption?.trim() || !p.scene?.trim() || !spec.characters.some(c => c.name === p.actor))) throw new Error('Qwen4 returned an incomplete storyboard');
  state.storyboard = storyboard;
  await saveState();
  console.log('Qwen4 storyboard:', storyboard.title);
}
if (state.storyboard.panels.some(panel => !panel.speech)) {
  const response = await fetchJson(new URL('/v1/chat/completions', vars.UNSLOTH_BASE_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${vars.UNSLOTH_API_KEY}` },
    body: JSON.stringify({
      model, temperature: 0.3, max_tokens: 6000, response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Write spoken dialogue for an original eight-panel adventure comic. Return only JSON: {"speech":["line 1",...,"line 8"]}. Each line is spoken aloud by that panel’s actor, not narration or a caption. Each line must be at most 62 characters and natural to say in one breath. Let the characters address and answer one another across adjacent panels; ground every line in what the speaker knows at that moment. The lighthouse wakes before the journal is found. No invented characters, text bubbles, stage directions or speaker prefixes.' },
        { role: 'user', content: JSON.stringify({ plot: spec.plot, panels: state.storyboard.panels.map(({ actor, caption }) => ({ actor, caption })) }) },
      ],
    }),
  });
  const speech = JSON.parse(response.choices?.[0]?.message?.content ?? 'null')?.speech;
  if (!Array.isArray(speech) || speech.length !== 8 || speech.some(line => typeof line !== 'string' || !line.trim() || line.length > 62)) throw new Error('Qwen4 returned invalid speech; no panels were submitted');
  state.storyboard.panels.forEach((panel, i) => { panel.speech = speech[i]; });
  await saveState();
  console.log('Qwen4 dialogue ready');
}

const escape = text => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const panelWidth = 512;
const artHeight = 640;
const bubbleHeight = 150;
const panelHeight = artHeight + bubbleHeight;
function balloon(panel) {
  const lines = [];
  for (const word of panel.speech.split(/\s+/)) {
    const last = lines.length - 1;
    if (last >= 0 && `${lines[last]} ${word}`.length <= 32) lines[last] += ` ${word}`;
    else lines.push(word);
  }
  if (lines.length > 2) throw new Error(`Speech does not fit a balloon: ${panel.speech}`);
  const text = lines.map((line, i) => `<text x="256" y="${75 + i * 31}" text-anchor="middle" font-size="24" font-weight="600" font-family="Arial, sans-serif">${escape(line)}</text>`).join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="150"><rect width="512" height="150" fill="white"/><path d="M356 128 L371 145 L393 128" fill="white" stroke="black" stroke-width="3" stroke-linejoin="round"/><rect x="12" y="6" width="488" height="122" rx="44" fill="white" stroke="black" stroke-width="3"/><text x="256" y="38" text-anchor="middle" font-size="17" font-weight="700" font-family="Arial, sans-serif">${escape(panel.actor.toUpperCase())}</text>${text}</svg>`);
}
async function comicPage(images, panels) {
  const cells = await Promise.all(images.map(async (image, i) => sharp({
    create: { width: panelWidth, height: panelHeight, channels: 4, background: 'white' },
  }).composite([
    { input: image, top: bubbleHeight, left: 0 },
    { input: balloon(panels[i]), top: 0, left: 0 },
  ]).png().toBuffer()));
  const gap = 16;
  return sharp({ create: {
    width: panelWidth * 2 + gap * 3, height: panelHeight * 2 + gap * 3,
    channels: 4, background: 'white',
  } }).composite(cells.map((input, i) => ({
    input, left: gap + (i % 2) * (panelWidth + gap), top: gap + Math.floor(i / 2) * (panelHeight + gap),
  }))).png().toBuffer();
}

async function submit(graph, prefix) {
  if (graph.save_sheet) graph.save_sheet.inputs.filename_prefix = prefix;
  for (let i = 1; i <= 4; i++) if (graph[`panel_${i}`]) graph[`panel_${i}`].inputs.filename_prefix = `${prefix}-panel-${i}`;
  const response = await fetchJson(url('/prompt'), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: 'lighthouse-coherence-test', prompt: graph }),
  });
  if (!response.prompt_id) throw new Error(`ComfyUI rejected prompt: ${JSON.stringify(response)}`);
  return response.prompt_id;
}
async function waitFor(id) {
  for (let until = Date.now() + 20 * 60_000; Date.now() < until;) {
    const entry = (await fetchJson(url(`/history/${id}`)))[id];
    if (entry?.status?.completed) {
      if (entry.status.status_str !== 'success') throw new Error(`ComfyUI job ${id}: ${JSON.stringify(entry.status)}`);
      return entry.outputs;
    }
    await new Promise(resolve => setTimeout(resolve, 4000));
  }
  throw new Error(`Timed out waiting for ${id}; rerun to resume`);
}
async function upload(image, filename) {
  const data = new FormData();
  data.set('image', new Blob([await readFile(image)], { type: 'image/png' }), filename);
  data.set('overwrite', 'true');
  const response = await fetchJson(url('/upload/image'), { method: 'POST', body: data });
  if (!response.name) throw new Error(`Missing uploaded filename: ${image}`);
  return response.name;
}

const references = [];
for (const [i, character] of spec.characters.entries()) {
  const key = String(i);
  const record = state.characters[key] ??= {};
  if (!record.promptId) {
    record.promptId = await submit(characterGraph({ ...character, artStyle: spec.artStyle }), `lighthouse-${character.name.toLowerCase()}`);
    await saveState();
    console.log('Character submitted:', character.name, record.promptId);
  }
  if (!record.images) {
    const output = await waitFor(record.promptId);
    record.images = ['save_01', 'save_04', 'save_09'].map(id => {
      const image = output[id]?.images?.[0];
      if (!image?.filename) throw new Error(`Missing ${id} for ${character.name}`);
      return image;
    });
    await saveState();
    console.log('Character ready:', character.name);
  }
  if (!record.uploads) {
    record.uploads = [];
    for (const [j, image] of record.images.entries()) {
      const source = new URL('/view', comfy);
      source.search = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type }).toString();
      const response = await fetch(source, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`Cannot download reference: ${response.status}`);
      const file = join(dir, `reference-${i + 1}-${j + 1}.png`);
      await writeFile(file, Buffer.from(await response.arrayBuffer()));
      record.uploads.push(await upload(file, `lighthouse-reference-${i + 1}-${j + 1}.png`));
    }
    await saveState();
  }
  references.push(...record.uploads);
}
for (let i = 0; i < spec.pages; i++) {
  const key = String(i + 1);
  const record = state.pages[key] ??= {};
  if (!record.promptId) {
    const panels = state.storyboard.panels.slice(i * 4, i * 4 + 4);
    const scenes = panels.map((panel, j) => spec.artScenes?.[i * 4 + j] ??
      panel.scene.replace(/;\s*no lettering.*$/i, '').replace(/,\s*no lettering.*$/i, ''));
    const graph = pageGraph({ artStyle: spec.artStyle, scenes, references });
    if (spec.artStyle === 'manga') graph.input_style.inputs.value =
      'Black-and-white ink drawing with crisp contours, high contrast and restrained screentones. One uninterrupted scene.';
    for (let j = 0; j < panels.length; j++) {
      graph[`scene_${j + 1}`].inputs.string_b = '';
      graph[`scene_${j + 1}`].inputs.delimiter = '';
    }
    // The UI export stitches four decoded scenes into a page. Save each scene
    // independently; Sharp assembles the final page with deterministic text.
    for (const id of ['9', 'page', 'row-top', 'row-bottom', 'manga_channel', 'manga_monochrome']) delete graph[id];
    for (let j = 1; j <= 4; j++) {
      let image = [`57_8_p${j}`, 0];
      if (spec.artStyle === 'manga') {
        graph[`panel_mask_${j}`] = { class_type: 'ImageToMask', inputs: { image, channel: 'green' } };
        graph[`panel_gray_${j}`] = { class_type: 'MaskToImage', inputs: { mask: [`panel_mask_${j}`, 0] } };
        image = [`panel_gray_${j}`, 0];
      }
      graph[`panel_${j}`] = { class_type: 'SaveImage', inputs: { filename_prefix: '', images: image } };
    }
    record.promptId = await submit(graph, `lighthouse-journal-page-${key}`);
    await saveState();
    console.log('Page submitted:', key, record.promptId);
  }
  if (!record.image) {
    const output = await waitFor(record.promptId);
    const sourceImages = Array.from({ length: 4 }, (_, j) => {
      const image = output[`panel_${j + 1}`]?.images?.[0];
      if (!image?.filename) throw new Error(`Missing generated panel ${j + 1} on page ${key}`);
      return image;
    });
    const images = await Promise.all(sourceImages.map(async image => {
      const source = new URL('/view', comfy);
      source.search = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type }).toString();
      const response = await fetch(source, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`Cannot download panel: ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    }));
    const file = `page-${key}.png`;
    await writeFile(join(dir, file), await comicPage(images, state.storyboard.panels.slice(i * 4, i * 4 + 4)));
    record.sourceImages = sourceImages;
    record.image = file;
    await saveState();
    console.log('Page ready:', key, record.image);
  }
}
const sections = Array.from({ length: spec.pages }, (_, i) => {
  const description = state.storyboard.panels.slice(i * 4, i * 4 + 4)
    .map((p, j) => `Panel ${i * 4 + j + 1}: ${p.caption} ${p.actor} says, “${p.speech}”`).join(' ');
  return `<figure><img src="page-${i + 1}.png" alt="${escape(description)}"><figcaption>Page ${i + 1}</figcaption></figure>`;
}).join('\n');
await writeFile(join(dir, 'comic.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(state.storyboard.title)}</title><style>body{max-width:1100px;margin:auto;padding:1.5rem;background:#f4f0e8;color:#252525;font:18px/1.5 system-ui}h1{font-family:Georgia,serif}img{display:block;max-width:100%;height:auto;margin:auto}figure{margin:2rem 0 4rem}figcaption{text-align:center;margin-top:.7rem}small{color:#555}</style><h1>${escape(state.storyboard.title)}</h1><p>${escape(spec.plot)}</p><small>Standalone experimental draft • Qwen4 story and dialogue + ComfyUI manga art • not a published room page</small>${sections}</html>\n`);
console.log('Comic ready:', join(dir, 'comic.html'));
