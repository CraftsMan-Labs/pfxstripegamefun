export const DEFAULT_ART_STYLE = 'graphic-novel';

export const ART_STYLES = Object.freeze({
  'graphic-novel': 'Hand-inked graphic-novel character concept art, clean contour lines and restrained crosshatching, muted charcoal and brass with a single accent color, warm ivory studio background, consistent anatomy and proportions, no labels, logos, other people or scene panels.',
  manga: 'Japanese manga character concept art, black ink on white paper, expressive clean linework, controlled screentone shading and strong black shadows; monochrome throughout, consistent anatomy and proportions, plain white studio background, no color, labels, logos, other people or scene panels.',
  manhwa: 'Korean manhwa webtoon character concept art, clean expressive contours, polished cel shading, restrained luminous color palette and crisp light; consistent anatomy, face and proportions, plain light studio background, no labels, logos, other people or scene panels.',
});
export const PAGE_ART_STYLES = Object.freeze({
  'graphic-novel': 'Hand-inked graphic-novel illustration, restrained watercolor, muted charcoal and brass palette, consistent linework and color across all panels.',
  manga: 'Japanese manga panel illustration, black ink on white paper, expressive line weight, crisp high-contrast shadows and controlled screentone shading; strictly monochrome across all panels, no watercolor or photorealism.',
  manhwa: 'Korean manhwa webtoon panel illustration, clean expressive linework, polished cel shading and a restrained luminous color palette; consistent character coloring and lighting across all panels, no watercolor or photorealism.',
});

export function validArtStyle(value) {
  return typeof value === 'string' && Object.hasOwn(ART_STYLES, value);
}
