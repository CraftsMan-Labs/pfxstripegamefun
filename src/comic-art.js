import { characterGraph, comfyFetch, comfyUrl } from './character-art.js';
import { pageGraph } from './page-art.js';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const REF_OUTPUTS = ['save_01', 'save_04', 'save_09'];

export class ComicGenerationError extends Error {}

function imageFrom(outputs, id) {
  const image = outputs?.[id]?.images?.[0];
  if (!image || !/^[^/\\]+\.png$/i.test(image.filename) || image.type !== 'output' ||
      typeof image.subfolder !== 'string' || image.subfolder.split('/').includes('..') || image.subfolder.includes('\\')) {
    throw new ComicGenerationError('The art workflow returned an incomplete image.');
  }
  return { filename: image.filename, subfolder: image.subfolder, type: image.type };
}

async function comfyJson(env, path, init = {}) {
  const response = await comfyFetch(env, comfyUrl(env, path), { ...init, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500 && response.status !== 429) throw new ComicGenerationError('The art workflow was rejected by ComfyUI.');
    throw new Error('ComfyUI is unavailable');
  }
  return response.json();
}

async function submit(env, graph, clientId) {
  const result = await comfyJson(env, '/prompt', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: clientId, prompt: graph }),
  });
  if (typeof result.prompt_id !== 'string' || !/^[\w-]{8,80}$/.test(result.prompt_id)) {
    throw new ComicGenerationError('ComfyUI returned no usable prompt ID.');
  }
  return result.prompt_id;
}

async function output(env, promptId, startedAt) {
  const history = await comfyJson(env, `/history/${encodeURIComponent(promptId)}`);
  const entry = history?.[promptId];
  if (entry?.status?.completed) {
    if (entry.status.status_str !== 'success') throw new ComicGenerationError('The art workflow failed.');
    return entry.outputs;
  }
  if (Date.now() - startedAt > 30 * 60_000) throw new ComicGenerationError('The art workflow timed out.');
  return null;
}

async function view(env, image) {
  const url = comfyUrl(env, '/view');
  url.search = new URLSearchParams(image).toString();
  const response = await comfyFetch(env, url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) throw new Error('ComfyUI image unavailable');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)) throw new ComicGenerationError('The art workflow returned an invalid PNG.');
  return bytes;
}

async function upload(env, image, filename) {
  const form = new FormData();
  form.set('image', new Blob([await view(env, image)], { type: 'image/png' }), filename);
  form.set('overwrite', 'true');
  const result = await comfyJson(env, '/upload/image', { method: 'POST', body: form });
  if (typeof result.name !== 'string' || !/^[^/\\]+\.png$/i.test(result.name)) {
    throw new ComicGenerationError('ComfyUI returned no uploaded reference filename.');
  }
  return result.name;
}

async function storyboard(env, { plot, artStyle, characters, actions, priorPages, page }) {
  if (!env.UNSLOTH_MODEL || !env.UNSLOTH_BASE_URL || !env.UNSLOTH_API_KEY) {
    throw new ComicGenerationError('Qwen4 storyboarding is not configured.');
  }
  const response = await (env.__qwenFetch ?? fetch)(new URL('/v1/chat/completions', env.UNSLOTH_BASE_URL), {
    method: 'POST', signal: AbortSignal.timeout(180_000),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.UNSLOTH_API_KEY}` },
    body: JSON.stringify({
      model: env.UNSLOTH_MODEL, temperature: 0.3, max_tokens: 5000,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Storyboard ONE four-panel comic page. Return JSON only: {"panels":[{"actor":string,"caption":string,"scene":string}, ... exactly four]}. Use the supplied plot and every published action on THIS page as the causal basis, preserving their meaning and chronological continuity with prior published pages. A Miracle or sabotage is an event, not a character identity. Published actions are anonymous: do not attribute their authorship to any player. Select at most THREE distinct actors from the complete supplied cast for this page, with each panel featuring exactly one selected actor. Each panel has one concrete action, setting and visual detail. No lettering, text, dialogue balloons, inset frames, or reference sheets inside the art. Do not reveal hidden roles, private diaries or invent actions. Characters not featured can still influence the story through the supplied actions.' },
        { role: 'user', content: JSON.stringify({ plot, artStyle, page, characters, actions, priorPages }) },
      ],
    }),
  });
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500 && response.status !== 429) throw new ComicGenerationError('Qwen4 rejected the storyboard request.');
    throw new Error('Qwen4 is unavailable');
  }
  const result = await response.json();
  let panels;
  try { panels = JSON.parse(result.choices?.[0]?.message?.content)?.panels; }
  catch { throw new ComicGenerationError('Qwen4 returned an invalid storyboard.'); }
  if (!Array.isArray(panels) || panels.length !== 4 || panels.some(panel =>
    !panel || !characters.some(c => c.name === panel.actor) ||
    typeof panel.caption !== 'string' || !panel.caption.trim() ||
    typeof panel.scene !== 'string' || !panel.scene.trim()) ||
    new Set(panels.map(panel => panel.actor)).size > 3) {
    throw new ComicGenerationError('Qwen4 returned an incomplete storyboard or too many featured characters.');
  }
  return panels.map(({ actor, caption, scene }) => ({ actor, caption, scene }));
}

function cachedReferences(job, featured) {
  return Array.from({ length: 3 }, (_, slot) => {
    const character = featured[slot % featured.length];
    return [JSON.stringify([character.name, character.description]), job.references.slice(slot * 3, slot * 3 + 3)];
  });
}

// One durable checkpoint per alarm invocation: no job state is held in memory across restarts.
// The graph accepts exactly nine filenames. Two-actor pages reuse their first actor
// in the third reference slot. Room-level completed references can be reused on later pages.
export async function advanceComic(env, code, spec, job, referenceCache = {}) {
  job ??= { references: [] };
  if (!job.panels) {
    job.panels = await storyboard(env, spec);
    return { job, delay: 1000 };
  }
  const featured = [...new Set(job.panels.map(panel => panel.actor))]
    .map(name => spec.characters.find(character => character.name === name));
  if (job.references.length < 9) {
    const slot = Math.floor(job.references.length / 3);
    const character = featured[slot % featured.length];
    const cacheKey = JSON.stringify([character.name, character.description]);
    if (!job.referencePrompt && job.references.length % 3 === 0 && referenceCache[cacheKey]?.length === 3) {
      job.references.push(...referenceCache[cacheKey]);
      return { job, delay: 1000, ...(job.references.length === 9 ? { referenceEntries: cachedReferences(job, featured) } : {}) };
    }
    if (!job.referencePrompt) {
      const graph = characterGraph({ ...character, artStyle: spec.artStyle });
      for (const id of REF_OUTPUTS) if (graph[id]) graph[id].inputs.filename_prefix = `comic-${code}-${spec.page}-character-${slot + 1}`;
      job.referencePrompt = await submit(env, graph, `comic-${code}-${spec.page}-character-${slot + 1}`);
      job.referenceStarted = Date.now();
      return { job, delay: 10000 };
    }
    if (!job.referenceImages) {
      const outputs = await output(env, job.referencePrompt, job.referenceStarted);
      if (!outputs) return { job, delay: 10000 };
      job.referenceImages = REF_OUTPUTS.map(id => imageFrom(outputs, id));
      return { job, delay: 1000 };
    }
    const index = job.references.length % 3;
    job.references.push(await upload(env, job.referenceImages[index], `comic-${code}-${spec.page}-reference-${slot + 1}-${index + 1}.png`));
    if (index === 2) {
      delete job.referenceImages;
      delete job.referencePrompt;
      delete job.referenceStarted;
    }
    return { job, delay: 1000, ...(job.references.length === 9 ? { referenceEntries: cachedReferences(job, featured) } : {}) };
  }
  if (!job.pagePrompt) {
    const graph = pageGraph({ artStyle: spec.artStyle, scenes: job.panels.map(p => p.scene), references: job.references });
    graph['9'].inputs.filename_prefix = `comic-${code}-${spec.page}-page`;
    job.pagePrompt = await submit(env, graph, `comic-${code}-${spec.page}-page`);
    job.pageStarted = Date.now();
    return { job, delay: 10000 };
  }
  const outputs = await output(env, job.pagePrompt, job.pageStarted);
  if (!outputs) return { job, delay: 10000 };
  return { image: await view(env, imageFrom(outputs, '9')), referenceEntries: cachedReferences(job, featured) };
}
