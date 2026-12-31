// Static workbench resources only. Keep preview, assembly and release checks
// on the same explicit list. Never copy the local art or development trees.
export const harborGameAssets=Object.freeze([
  'ui/town-harbor.js','ui/town-harbor.css','ui/town-pier.js','ui/town-tales.js','ui/town-breeze.js','ui/town-pixi.js','ui/town-pixi.LICENSE.txt',
  'ui/town-chart.webp','ui/town-lane.webp','ui/town-day.webp','ui/town-kitchen.webp','ui/town-attic.webp','ui/town-hill.webp','ui/town-quay.webp','ui/town-room.webp','ui/town-cast.webp','ui/town-props.webp','ui/town-tide.webp'
]);
export const isleAssets=Object.freeze([
  'ui/town-isle.js','ui/town-isle.css','ui/town-isle.LICENSE.txt','ui/town-cast.webp','ui/town-props.webp'
]);
// Assembly and the managed package verifier share this complete inventory.
export const harborAssets=Object.freeze([...new Set([...harborGameAssets,...isleAssets])]);
export const harborEngines=Object.freeze([
  'isle-map','isle-world',
  'town-scene','player','player-world','player-social','player-coast','player-exchange','coast-path',
  'harbor-path','harbor-access','harbor-garden','harbor-host','harbor-world','harbor-life','harbor-slot'
]);
