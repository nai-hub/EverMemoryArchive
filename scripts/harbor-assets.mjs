// Static workbench resources only. Keep preview, assembly and release checks
// on the same explicit list. Never copy the local art or development trees.
export const harborAssets=Object.freeze([
  'ui/town-harbor.js','ui/town-harbor.css','ui/town-pier.js','ui/town-tales.js','ui/town-breeze.js','ui/town-pixi.js','ui/town-pixi.LICENSE.txt',
  'ui/town-chart.webp','ui/town-lane.webp','ui/town-day.webp','ui/town-kitchen.webp','ui/town-attic.webp','ui/town-hill.webp','ui/town-quay.webp','ui/town-room.webp','ui/town-cast.webp','ui/town-props.webp','ui/town-tide.webp'
]);
export const harborEngines=Object.freeze([
  'town-scene','player','player-world','player-social','player-coast','player-exchange','coast-path',
  'harbor-path','harbor-access','harbor-garden','harbor-host','harbor-world','harbor-life','harbor-slot'
]);
