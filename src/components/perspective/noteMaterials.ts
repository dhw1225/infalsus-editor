/** Scene-independent material strengths. All geometry is shared by Canvas/WebGL. */
export const NOTE_MATERIAL = Object.freeze({
  shell: 0x15343e,
  inset: 0x285563,
  headOpacity: 0.94,
  headSheen: Object.freeze([0.5, 0.27, 0.14, 0.07, 0.03]),
  capOpacity: 0.96,
  bodyOpacity: 0.48,
  edgeOpacity: 0.85,
  glowOpacity: 0.07,
  flickBodyOpacity: 0.72,
  flickCapSheen: Object.freeze([0.16, 0.08, 0.02, 0.10, 0.18]),
  textureOpacity: 0.12,
  textureMinWidth: 24,
  holdRibSpacing: 0.035,
  holdRibDepth: 0.00035,
  holdRibLimit: 28,
});
