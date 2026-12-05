import test from 'node:test';
import assert from 'node:assert/strict';
import { pageGraph } from './page-art.js';

const scenes = ['A checks the clock.', 'B opens the door.', 'C spots a clue.', 'A, B and C meet.'];
const references = Array.from({ length: 9 }, (_, i) => `uploaded-${i + 1}.png`);

test('all four panels receive the selected page style and supplied scenes', () => {
  for (const [artStyle, expected] of [
    ['graphic-novel', /graphic-novel.*watercolor/i],
    ['manga', /Japanese manga.*monochrome/i],
    ['manhwa', /Korean manhwa.*color palette/i],
  ]) {
    const graph = pageGraph({ artStyle, scenes, references });
    assert.match(graph.input_style.inputs.value, expected);
    for (let i = 1; i <= 4; i++) {
      assert.deepEqual(graph[`57_27_p${i}`].inputs.text, [`scene_${i}`, 0]);
      assert.deepEqual(graph[`scene_${i}`].inputs.string_a, [`scene_style_${i}`, 0]);
      assert.deepEqual(graph[`scene_style_${i}`].inputs.string_a, ['input_style', 0]);
      assert.equal(graph[`scene_style_${i}`].inputs.string_b, scenes[i - 1]);
      assert.ok(!graph[`scene_style_${i}`].inputs.string_b.includes('harbor'));
    }
    assert.deepEqual(graph['600'].inputs.image, references[0]);
    assert.deepEqual(graph['608'].inputs.image, references[8]);
    assert.deepEqual(graph['9'].inputs.images, artStyle === 'manga' ? ['manga_monochrome', 0] : ['page', 0]);
    if (artStyle === 'manga') {
      assert.deepEqual(graph.manga_channel.inputs.image, ['page', 0]);
      assert.deepEqual(graph.manga_monochrome.inputs.mask, ['manga_channel', 0]);
      assert.match(graph.caption_A.inputs.prompt, /Ignore reference colors/);
    }
  }
});
