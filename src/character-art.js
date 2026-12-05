import template from '../workflows/pfxstripe-character-design-api.json' with { type: 'json' };

const DEFAULT_COMFY = 'http://127.0.0.1:8190';
export function comfyUrl(env, path) { return new URL(path, env.COMFY_URL ?? DEFAULT_COMFY); }
export function comfyFetch(env, url, options) { return (env.__comfyFetch ?? fetch)(url, options); }

export function characterGraph({ name, description }) {
  const graph = structuredClone(template);
  graph.input_identity.inputs.value = `${name}. ${description}. Keep the same face, silhouette and distinguishing marks in every view; depict one character only.`;
  graph.input_costume.inputs.value = 'Use the outfit and accessories in the character description if specified. Otherwise choose one distinctive outfit; keep its colors, details and placement identical in every view.';
  graph.input_style.inputs.value = 'Hand-inked graphic-novel character concept art, clean contour lines and restrained crosshatching, muted charcoal and brass with a single accent color, warm ivory studio background, consistent anatomy and proportions, no labels, logos, other people or scene panels.';
  graph.input_action1.inputs.value = 'ACTION 1: the same character in a full-body walking pose, looking over one shoulder; entire figure visible, exactly one person and one view, studio backdrop.';
  graph.input_action2.inputs.value = 'ACTION 2: the same character in a full-body crouched pose, inspecting an object; entire figure visible, exactly one person and one view, studio backdrop.';
  graph.input_signature.inputs.value = 'SIGNATURE: the same character in a recognizable full-body standing pose, facing the viewer; entire figure visible, exactly one person and one view, studio backdrop.';
  for (const node of Object.values(graph)) {
    if (typeof node.inputs?.seed === 'number') node.inputs.seed = crypto.getRandomValues(new Uint32Array(1))[0];
    if (typeof node.inputs?.noise_seed === 'number') node.inputs.noise_seed = crypto.getRandomValues(new Uint32Array(1))[0];
  }
  return graph;
}

export function sheetImage(history, promptId) {
  const entry = history?.[promptId];
  if (!entry?.status?.completed) return null;
  if (entry.status.status_str !== 'success') throw new Error('Character design generation failed');
  const image = entry.outputs?.save_sheet?.images?.[0];
  if (!image || !/^[^/\\]+\.png$/i.test(image.filename) || image.type !== 'output' ||
      typeof image.subfolder !== 'string' || image.subfolder.split('/').includes('..') || image.subfolder.includes('\\')) {
    throw new Error('Character design returned no usable sheet');
  }
  return { filename: image.filename, subfolder: image.subfolder, type: image.type };
}
