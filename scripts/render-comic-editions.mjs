import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { pageGraph } from '../src/page-art.js';

const root = 'outputs/comic-samples/lighthouse-journal';
const spec = JSON.parse(await readFile(join(root, 'spec.json'), 'utf8'));
const draft = JSON.parse(await readFile(join(root, 'run.json'), 'utf8'));
const book = JSON.parse(await readFile(join(root, 'editions/manuscript.json'), 'utf8'));
if (book.panels.length !== 8 || book.panels.some((p, i) => p.actor !== draft.storyboard.panels[i].actor || !p.line || !p.webtoonScene)) throw new Error('Manuscript must match the eight story beats');
const env = Object.fromEntries((await readFile('.dev.vars', 'utf8')).split('\n').filter(line => /^[A-Z_]+=/.test(line)).map(line => {
  const at = line.indexOf('='); return [line.slice(0, at), line.slice(at + 1)];
}));
const comfy = env.COMFY_URL || 'http://127.0.0.1:8190';
const sourceUrl = image => {
  const u = new URL('/view', comfy);
  u.search = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type }).toString();
  return u;
};
const xml = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const png = (width, height, color, overlays) => sharp({ create: { width, height, channels: 4, background: color } }).composite(overlays).png().toBuffer();
const save = (path, bytes) => writeFile(path, bytes);
const selected = process.argv[2];
if (selected && !['manga', 'webtoon'].includes(selected)) throw new Error('Usage: node scripts/render-comic-editions.mjs [manga|webtoon]');
const styles = selected ? [selected] : ['manga', 'webtoon'];

async function fetchImage(image) {
  const response = await fetch(sourceUrl(image), { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`ComfyUI image ${image.filename}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}
async function cachedImages(dir, metadata) {
  const file = join(dir, 'source-manifest.json');
  const manifest = await readFile(file, 'utf8').then(JSON.parse, () => ({ filenames: [] }));
  const filenames = metadata.map(image => `${image.subfolder}/${image.filename}`);
  const images = await Promise.all(metadata.map(async (image, i) => {
    const path = join(dir, `panel-${String(i + 1).padStart(2, '0')}.png`);
    let bytes = manifest.filenames[i] === filenames[i] ? await readFile(path).catch(() => null) : null;
    if (!bytes) { bytes = await fetchImage(image); await save(path, bytes); }
    return bytes;
  }));
  await save(file, JSON.stringify({ filenames }, null, 2) + '\n');
  return images;
}
async function sources(style) {
  const dir = join(root, 'editions', style);
  await mkdir(dir, { recursive: true });
  if (style === 'manga') {
    const metadata = [...draft.pages['1'].sourceImages, ...draft.pages['2'].sourceImages];
    return cachedImages(dir, metadata);
  }
  const stateFile = join(dir, 'run.json');
  const state = await readFile(stateFile, 'utf8').then(JSON.parse, () => ({ jobs: {} }));
  const refs = Object.values(draft.characters).flatMap(p => p.uploads);
  for (let page = 0; page < 2; page++) {
    const key = String(page + 1);
    const scenes = book.panels.slice(page * 4, page * 4 + 4).map(p => p.webtoonScene);
    if (state.jobs[key]?.scenes && JSON.stringify(state.jobs[key].scenes) !== JSON.stringify(scenes)) state.jobs[key] = { scenes };
    const job = state.jobs[key] ??= { scenes };
    if (!job.scenes) { job.scenes = scenes; await save(stateFile, JSON.stringify(state, null, 2) + '\n'); }
    if (!job.promptId) {
      const graph = pageGraph({ artStyle: 'manhwa', scenes, references: refs });
      graph.input_style.inputs.value = 'Polished full-color cel-shaded illustration. Crisp expressive contours, cinematic teal shadows and warm amber light. One uninterrupted scene.';
      for (let i = 1; i <= 4; i++) {
        graph[`scene_${i}`].inputs.string_b = '';
        graph[`scene_${i}`].inputs.delimiter = '';
        graph[`57_13_p${i}`].inputs.width = 640;
        graph[`57_13_p${i}`].inputs.height = 800;
        graph[`panel_${i}`] = { class_type: 'SaveImage', inputs: { filename_prefix: `lighthouse-webtoon-${key}-${i}`, images: [`57_8_p${i}`, 0] } };
      }
      for (const id of ['9', 'page', 'row-top', 'row-bottom']) delete graph[id];
      const response = await fetch(new URL('/prompt', comfy), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ client_id: 'lighthouse-webtoon-edition', prompt: graph }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw new Error(`ComfyUI prompt: HTTP ${response.status} ${await response.text()}`);
      const result = await response.json();
      if (!result.prompt_id) throw new Error(`ComfyUI rejected webtoon page ${key}`);
      job.promptId = result.prompt_id;
      await save(stateFile, JSON.stringify(state, null, 2) + '\n');
      console.log('Webtoon art submitted:', key, job.promptId);
    }
    if (!job.images) {
      for (let until = Date.now() + 20 * 60_000; Date.now() < until;) {
        const response = await fetch(new URL(`/history/${job.promptId}`, comfy), { signal: AbortSignal.timeout(60_000) });
        if (!response.ok) throw new Error(`ComfyUI history: HTTP ${response.status}`);
        const entry = (await response.json())[job.promptId];
        if (entry?.status?.completed) {
          if (entry.status.status_str !== 'success') throw new Error(`ComfyUI job failed: ${JSON.stringify(entry.status)}`);
          job.images = Array.from({ length: 4 }, (_, i) => {
            const image = entry.outputs[`panel_${i + 1}`]?.images?.[0];
            if (!image?.filename) throw new Error(`Missing webtoon panel ${page * 4 + i + 1}`);
            return image;
          });
          await save(stateFile, JSON.stringify(state, null, 2) + '\n');
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 4000));
      }
      if (!job.images) throw new Error(`Timed out on webtoon page ${key}; rerun to resume`);
    }
  }
  const metadata = [...state.jobs['1'].images, ...state.jobs['2'].images];
  return cachedImages(dir, metadata);
}

function wrap(line, max) {
  const rows = [];
  for (const word of line.split(/\s+/)) {
    const last = rows.length - 1;
    if (last >= 0 && `${rows[last]} ${word}`.length <= max) rows[last] += ` ${word}`;
    else rows.push(word);
  }
  return rows;
}
function speech(line, x, y, width, height, tone = 'manga', tail = 'right') {
  const font = tone === 'manga' ? 25 : 32;
  const rows = wrap(line, Math.floor((width - 42) / (font * .56)));
  if (rows.length > 3) throw new Error(`Dialogue exceeds balloon: ${line}`);
  const leading = tone === 'manga' ? 30 : 39;
  const start = y + (height - (rows.length - 1) * leading) / 2 + font * 0.34;
  const text = rows.map((row, i) => `<text x="${x + width / 2}" y="${start + i * leading}" text-anchor="middle" fill="#172126" font-family="Arial Narrow, Helvetica Neue, sans-serif" font-size="${font}" font-weight="700">${xml(row)}</text>`).join('');
  const anchor = tail === 'right' ? x + width * .72 : x + width * .28;
  const stroke = tone === 'manga' ? '#151515' : '#253a42';
  return `<path d="M${anchor - 12} ${y + height - 12} L${anchor + (tail === 'right' ? 22 : -22)} ${y + height + 26} L${anchor + 14} ${y + height - 13}" fill="white" stroke="${stroke}" stroke-width="2.4" stroke-linejoin="round"/><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${Math.round(height / 2)}" fill="white" stroke="${stroke}" stroke-width="2.4"/>${text}`;
}

async function renderManga(images) {
  const dir = join(root, 'editions/manga');
  const W = 1136, H = 1530;
  const plans = [
    [
      { i: 1, x: 40, y: 44, w: 495, h: 652, balloon: [22, 18, 350, 105, 'right'] },
      { i: 0, x: 553, y: 44, w: 543, h: 652, balloon: [20, 22, 254, 88, 'right'] },
      { i: 3, x: 40, y: 714, w: 550, h: 722, balloon: [290, 18, 245, 109, 'left'] },
      { i: 2, x: 608, y: 714, w: 488, h: 722, balloon: [15, 18, 310, 100, 'right'] },
    ],
    [
      { i: 5, x: 40, y: 44, w: 497, h: 652, balloon: [230, 18, 248, 109, 'left'] },
      { i: 4, x: 555, y: 44, w: 541, h: 652, balloon: [18, 18, 325, 98, 'right'] },
      { i: 7, x: 40, y: 714, w: 556, h: 722, balloon: [18, 18, 320, 100, 'right'] },
      { i: 6, x: 614, y: 714, w: 482, h: 722, balloon: [245, 20, 222, 103, 'left'] },
    ],
  ];
  for (const [page, plan] of plans.entries()) {
    const parts = [];
    for (const slot of plan) {
      const crop = await sharp(images[slot.i]).resize(slot.w, slot.h, { fit: 'cover', position: sharp.strategy.attention }).png().toBuffer();
      parts.push({ input: crop, left: slot.x, top: slot.y });
      const [x, y, w, h, tail] = slot.balloon;
      const bubble = `<svg xmlns="http://www.w3.org/2000/svg" width="${slot.w}" height="${slot.h}">${speech(book.panels[slot.i].line, x, y, w, h, 'manga', tail)}</svg>`;
      parts.push({ input: Buffer.from(bubble), left: slot.x, top: slot.y });
    }
    const frame = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${plan.map(s => `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="none" stroke="#171717" stroke-width="3"/>`).join('')}<text x="${W / 2}" y="1503" text-anchor="middle" fill="#292929" font-family="Georgia, serif" font-size="18">${page + 1}</text></svg>`;
    parts.push({ input: Buffer.from(frame), left: 0, top: 0 });
    const pageBytes = await png(W, H, '#f8f5ed', parts);
    await save(join(dir, `page-${page + 1}.png`), pageBytes);
    for (const slot of plan) {
      const crop = await sharp(pageBytes).extract({ left: slot.x, top: slot.y, width: slot.w, height: slot.h }).png().toBuffer();
      await save(join(dir, `read-${String(slot.i + 1).padStart(2, '0')}.png`), crop);
    }
    console.log('Manga page ready:', page + 1);
  }
  const coverLeft = await sharp(images[0]).resize(480, 670, { fit: 'cover', position: sharp.strategy.attention }).png().toBuffer();
  const coverRight = await sharp(images[1]).resize(480, 670, { fit: 'cover', position: sharp.strategy.attention }).png().toBuffer();
  const cover = `<svg xmlns="http://www.w3.org/2000/svg" width="1136" height="1530"><rect x="42" y="42" width="1052" height="1446" fill="none" stroke="#171717" stroke-width="4"/><rect x="78" y="700" width="980" height="670" fill="none" stroke="#171717" stroke-width="3"/><path d="M568 700 V1370" stroke="#171717" stroke-width="15"/><text x="90" y="153" fill="#171717" font-family="Georgia,serif" font-style="italic" font-size="37">KESTREL HEAD  /  A SHORT MYSTERY</text><text x="88" y="284" fill="#171717" font-family="Georgia,serif" font-weight="700" font-size="106">THE WAKING</text><text x="88" y="450" fill="#171717" font-family="Georgia,serif" font-weight="700" font-size="152">LIGHT</text><path d="M90 493 H1040" stroke="#171717" stroke-width="4"/><text x="94" y="565" fill="#171717" font-family="Arial Narrow,sans-serif" font-size="30" letter-spacing="6">CHAPTER 01   ·   THE CODED JOURNAL</text><text x="1040" y="1446" text-anchor="end" fill="#171717" font-family="Georgia,serif" font-size="23">READ RIGHT TO LEFT  ←</text></svg>`;
  await save(join(dir, 'cover.png'), await png(W, H, '#f8f5ed', [
    { input: coverLeft, left: 78, top: 700 },
    { input: coverRight, left: 578, top: 700 },
    { input: Buffer.from(cover), left: 0, top: 0 },
  ]));
}

async function renderWebtoon(images) {
  const dir = join(root, 'editions/webtoon');
  const W = 760, artW = 720, artH = 900;
  const gaps = [150, 195, 120, 245, 145, 190, 145, 240];
  const tops = []; let y = 560;
  for (let i = 0; i < 8; i++) { tops.push(y); y += artH + gaps[i]; }
  const H = y + 250;
  const parts = [];
  for (let i = 0; i < 8; i++) {
    const crop = await sharp(images[i]).resize(artW, artH, { fit: 'cover', position: sharp.strategy.attention }).png().toBuffer();
    parts.push({ input: crop, left: 20, top: tops[i] });
    const left = i % 3 === 1 ? 205 : 36;
    const h = book.panels[i].line.length > 34 ? 136 : 116;
    const bubble = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="180">${speech(book.panels[i].line, left, 12, 510, h, 'webtoon', i % 3 === 1 ? 'left' : 'right')}</svg>`;
    parts.push({ input: Buffer.from(bubble), left: 0, top: tops[i] - 105 });
  }
  const intro = `<svg xmlns="http://www.w3.org/2000/svg" width="760" height="${H}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#0b1b27"/><stop offset="1" stop-color="#204e5b"/></linearGradient></defs><rect width="760" height="430" fill="url(#g)"/><path d="M560 80 L760 10 L760 360 Z" fill="#d8a978" opacity=".58"/><text x="44" y="90" fill="#d8ae80" font-family="Georgia,serif" font-size="25" letter-spacing="5">KESTREL HEAD  /  EPISODE 01</text><text x="42" y="220" fill="#fff9ed" font-family="Georgia,serif" font-size="70" font-weight="700">THE WAKING</text><text x="42" y="306" fill="#fff9ed" font-family="Georgia,serif" font-size="103" font-weight="700">LIGHT</text><text x="42" y="372" fill="#b6d1d0" font-family="Arial Narrow,sans-serif" font-size="26" letter-spacing="3">A LIGHTHOUSE MYSTERY</text><path d="M85 ${H - 200} H675" stroke="#cda675" stroke-width="2"/><text x="380" y="${H - 120}" text-anchor="middle" fill="#f4e9d4" font-family="Georgia,serif" font-size="32">END OF EPISODE 01</text></svg>`;
  parts.unshift({ input: Buffer.from(intro), left: 0, top: 0 });
  const episode = await png(W, H, '#102634', parts);
  await save(join(dir, 'episode.png'), episode);
  await save(join(dir, 'episode.webp'), await sharp(episode).webp({ quality: 90, effort: 5 }).toBuffer());
  console.log('Webtoon episode ready:', W, H);
}

for (const style of styles) {
  const images = await sources(style);
  if (style === 'manga') await renderManga(images);
  else await renderWebtoon(images);
}
const summary = book.panels.map((p, i) => `${i + 1}. ${p.actor}: ${p.line}`).join(' ');
const mobilePanels = book.panels.map((p, i) => `<img src="manga/read-${String(i + 1).padStart(2, '0')}.png" alt="${xml(`Panel ${i + 1}. ${draft.storyboard.panels[i].caption} ${p.actor} says: ${p.line}`)}" loading="lazy">`).join('');
const manga = `<section id="manga"><div class="edition-head"><span>01 / PRINT EDITION</span><h2>Japanese manga</h2><p>Black ink and screentones. Read each page from right to left; the English lettering inside each balloon reads left to right.</p></div><div class="pages"><img src="manga/cover.png" alt="Cover of The Waking Light" loading="lazy"><img src="manga/page-1.png" alt="Manga page one. ${xml(book.panels.slice(0, 4).map((p, i) => `${i + 1}. ${p.actor}: ${p.line}`).join(' '))}" loading="lazy"><img src="manga/page-2.png" alt="Manga page two. ${xml(book.panels.slice(4).map((p, i) => `${i + 5}. ${p.actor}: ${p.line}`).join(' '))}" loading="lazy"></div><div class="manga-mobile" aria-label="Manga panels in reading order">${mobilePanels}</div></section>`;
const webtoon = `<section id="webtoon"><div class="edition-head"><span>02 / VERTICAL EDITION</span><h2>Korean webtoon</h2><p>Full-color manhwa, paced as a continuous downward scroll.</p></div><img class="strip" src="webtoon/episode.webp" alt="Vertical webtoon, eight scenes. ${xml(summary)}" loading="lazy"></section>`;
await save(join(root, 'editions/read.html'), `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>The Waking Light · Manga & Webtoon</title>
<style>
  :root{font-family:Georgia,serif;color:#e8e3d8;background:#14212a}
  *{box-sizing:border-box}body{margin:0}
  header{padding:3rem clamp(1rem,5vw,5rem) 4rem;background:#f8f5ed;color:#14212a}
  header>span,.edition-head>span{font:700 .75rem/1.4 Arial,sans-serif;letter-spacing:.26em}
  h1{font-size:clamp(3rem,9vw,7.5rem);letter-spacing:-.07em;line-height:.9;margin:1.5rem 0}
  header p{font-size:clamp(1rem,1.7vw,1.3rem);max-width:35rem;line-height:1.55}
  nav{display:flex;gap:1rem;flex-wrap:wrap;margin-top:2.5rem}
  nav a{display:inline-flex;align-items:center;min-height:48px;padding:.7rem 1.2rem;background:#14212a;color:#fff;text-decoration:none;font:700 .85rem Arial,sans-serif;letter-spacing:.08em}
  nav a:hover,nav a:focus-visible{background:#305c67;outline:2px solid #b37344}
  section{padding:4rem clamp(.5rem,4vw,3rem) 5rem;scroll-margin-top:1rem}
  .edition-head{text-align:center;max-width:45rem;margin:0 auto 2.5rem}
  .edition-head>span{color:#d3a471}
  .edition-head h2{font-size:clamp(2.5rem,6vw,5rem);line-height:1;margin:1rem 0}
  .edition-head p{font-size:1.1rem;line-height:1.5}
  .pages{display:flex;flex-direction:column;align-items:center;gap:2rem}
  .pages img{display:block;width:min(100%,740px);height:auto;box-shadow:0 18px 55px #07101677}
  .manga-mobile{display:none}
  .strip{display:block;width:min(100%,760px);height:auto;margin:auto}
  #webtoon{background:#102634}
  footer{text-align:center;padding:3rem 1rem;color:#b5bdba;font:1rem/1.5 Arial,sans-serif}
  @media(max-width:650px){
    section{padding-inline:0}.edition-head{padding-inline:1rem}
    .pages{gap:.5rem}.pages img{width:100%;box-shadow:none}
    .pages img:nth-child(n+2){display:none}
    .manga-mobile{display:flex;flex-direction:column;gap:16px;align-items:center;padding:1rem .5rem}
    .manga-mobile img{display:block;max-width:100%;height:auto}
  }
</style>
<header><span>A SHORT LIGHTHOUSE MYSTERY · TWO WAYS TO READ</span><h1>THE<br>WAKING LIGHT</h1><p>A beacon returns after years of silence. Inside, a coded journal points toward a passage no chart remembers.</p><nav aria-label="Choose edition"><a href="#manga">Read manga →</a><a href="#webtoon">Read webtoon ↓</a></nav></header>
${manga}${webtoon}
<footer>Original experimental comic · AI-generated art requires continuity review before publication.</footer>
</html>
`);
console.log('Reader ready:', join(root, 'editions/read.html'));
