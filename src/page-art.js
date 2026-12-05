import template from '../workflows/pfxstrip-page-normal-api.json' with { type: 'json' };
import { PAGE_ART_STYLES, validArtStyle } from './art-styles.js';

export function pageGraph({ artStyle, scenes, references }) {
  if (!validArtStyle(artStyle)) throw new Error('Choose a valid room art style');
  if (!Array.isArray(scenes) || scenes.length !== 4 || scenes.some(s => typeof s !== 'string' || !s.trim())) {
    throw new Error('Four panel scene descriptions are required');
  }
  if (!Array.isArray(references) || references.length !== 9 || references.some(r => typeof r !== 'string' || !r.trim())) {
    throw new Error('Nine uploaded character reference filenames are required');
  }
  const graph = structuredClone(template);
  graph.input_style.inputs.value = PAGE_ART_STYLES[artStyle];
  for (let i = 0; i < 4; i++) {
    graph[`scene_style_${i + 1}`].inputs.string_b = scenes[i];
    graph[`57_3_p${i + 1}`].inputs.seed = crypto.getRandomValues(new Uint32Array(1))[0];
  }
  for (let i = 0; i < 9; i++) graph[String(600 + i)].inputs.image = references[i];
  if (artStyle === 'manga') {
    for (const id of ['caption_A', 'caption_B', 'caption_C']) {
      graph[id].inputs.prompt = graph[id].inputs.prompt.replace('clothing and palette', 'clothing and silhouette') +
        ' Ignore reference colors; do not include color words.';
    }
    graph.manga_channel = { class_type: 'ImageToMask', inputs: { image: ['page', 0], channel: 'green' } };
    graph.manga_monochrome = { class_type: 'MaskToImage', inputs: { mask: ['manga_channel', 0] } };
    graph['9'].inputs.images = ['manga_monochrome', 0];
  }
  return graph;
}
