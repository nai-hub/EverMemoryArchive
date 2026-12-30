// Official scene renderer. The adapter supplies one complete projection and a sampled clock.
// The output surface is the WebGL compositor in pixi-view.js. No DOM or world I/O here.
(() => {
  'use strict';
  const positive = n => Number.isFinite(n) && n > 0;
  const count = n => Number.isSafeInteger(n) && n > 0;

  function origin(actor, places, edges) {
    const m = actor?.motion;
    if (!m) return places.has(actor?.place) ? actor.place : null;
    if (actor.place != null || typeof m.ref !== 'string' || !m.ref || !count(m.version) ||
        !places.has(m.from) || !places.has(m.to) || m.from === m.to ||
        !edges.some(e => e.from === m.from && e.to === m.to) ||
        !['moving','paused'].includes(m.state) || !Number.isFinite(m.progress) || m.progress < 0 ||
        m.progress > 1 || !Number.isFinite(m.remaining) || m.remaining < 0) return null;
    return m.from;
  }

  function position({x, y, route}, motion) {
    if (!motion) return [x, y];
    if (!Array.isArray(route) || route.length < 2 ||
        !route.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) return [];
    const lengths = route.slice(1).map(([u, v], i) => Math.hypot(u - route[i][0], v - route[i][1]));
    // An exhausted leg still awaits confirmation. Only a new projection can place the actor there.
    let distance = Math.min(.99, motion.progress) * lengths.reduce((sum, n) => sum + n, 0);
    for (const [i, length] of lengths.entries()) {
      if (length && distance <= length) {
        const [a, b] = route[i], [u, v] = route[i + 1];
        return [a + (u - a) * distance / length, b + (v - b) * distance / length];
      }
      distance -= length;
    }
    return [];
  }

  globalThis.emaPixelRenderer = function (surface) {
    function render(scene, assets, layout, view = {}) {
      const feet = [], missing = new Set(), queue = [];
      if (!surface) return {feet, missing: []};
      const {mode = 'auto', fade = 1, x = 0, y = 0, zoom = 1, frame = 0,
        width, height, resolution = 1} = view;
      const w = Math.round(width * resolution), h = Math.round(height * resolution);
      if (scene?.schema !== 'ema.scene/v1' || scene.watermark?.complete !== true ||
          ![scene.places, scene.actors, scene.edges, scene.objects, layout?.layers].every(Array.isArray) ||
          ![width, height, zoom, resolution, layout.width, layout.height].every(positive) ||
          ![x,y].every(Number.isFinite) || !count(w) || !count(h)) {
        surface.paint({width:count(w) ? w : 1, height:count(h) ? h : 1, x:0, y:0, scale:1}, []);
        return {feet, missing: []};
      }
      const places = new Set(scene.places.map(p => p.id).filter(Boolean));
      const objects = new Map(scene.objects.filter(o => places.has(o.place)).map(o => [o.id, o]));
      const focus = scene.actors.find(a => a.id === view.focus);
      const from = origin(focus, places, scene.edges);
      const room = mode === 'auto' ? (layout.rooms?.[from] ?? from) : mode === 'inside' ? view.room : null;
      const scale = Math.max(width / layout.width, height / layout.height) * zoom;
      const dx = (width - layout.width * scale) / 2 + x;
      const dy = (height - layout.height * scale) / 2 + y;

      function asset(item, minWidth = 1, minHeight = 1) {
        const image = item.assetRef && assets.get(item.assetRef);
        if (image && image.complete !== false && (image.naturalWidth ?? image.width) >= minWidth &&
            (image.naturalHeight ?? image.height) >= minHeight) return image;
        missing.add(item.id);
      }

      // Resolve the interior before fading any roof, regardless of layer order. No cross-frame cache.
      let reveal = 0;
      const seen = new Set();
      for (const layer of layout.layers) {
        const object = objects.get(layer.id);
        if (!object || !Number.isFinite(layer.x) || !Number.isFinite(layer.y) ||
            !positive(layer.width) || !positive(layer.height)) continue;
        if (layer.kind === 'interior' && (layer.room !== room || object.place !== room || !(fade > 0))) continue;
        const image = asset(object);
        if (!image) continue;
        if (layer.kind === 'interior') {
          seen.add(layer.id);
          reveal = Math.min(1, fade);
        }
        const depth = layer.depth ?? (layer.kind === 'roof' ? Infinity : -Infinity);
        queue.push({depth, layer, image});
      }

      // A lamp or a piece of furniture alone cannot open a cutaway.
      if (layout.floors?.[room] && !seen.has(layout.floors[room])) reveal=0;
      for (const actor of scene.actors) {
        const sprite = layout.sprites?.[actor.id];
        if (!sprite || !origin(actor, places, scene.edges)) continue;
        const interior = layout.rooms?.[actor.motion?.from ?? actor.place];
        if (interior && (!reveal || room !== interior)) continue;
        const {size, columns, frames, height: span, pivotX, pivotY} = sprite;
        if (![size, columns, frames].every(count) || !positive(span) ||
            ![pivotX,pivotY].every(v => Number.isFinite(v) && v >= 0 && v <= size)) continue;
        const [u, v] = position(sprite, actor.motion);
        if (![u,v].every(Number.isFinite)) continue;
        const tick = view.frames?.[actor.id] ?? frame;
        const index = Number.isSafeInteger(tick) && tick >= 0 ? tick % frames : 0;
        const sx = index % columns * size, sy = Math.floor(index / columns) * size;
        const image = asset(actor, sx + size, sy + size);
        if (!image) continue;
        const shade = objects.get(sprite.contact);
        if (shade && shade.place === (actor.motion?.from ?? actor.place)) {
          const shadow = asset(shade);
          if (shadow) queue.push({depth:v, image:shadow,
            layer:{x:u - span * .28, y:v - span * .097, width:span * .53, height:span * .15}});
        }
        const layer = {sx, sy, sw:size, sh:size, x:u - pivotX * span / size,
          y:v - pivotY * span / size, width:span, height:span};
        queue.push({depth:v, image, layer, foot:{id:actor.id, x:dx + u * scale, y:dy + v * scale, frame:index}});
      }

      const layers = [];
      for (const {foot, image, layer} of queue.sort((a,b) => a.depth - b.depth)) {
        if (foot) feet.push(foot);
        const alpha = (layer.kind === 'roof' && layer.room === room ? 1 - reveal :
          layer.kind === 'interior' ? reveal : 1) * (layer.opacity ?? 1);
        if (alpha) layers.push({...layer, image, alpha});
      }
      surface.paint({width:w, height:h, x:dx*resolution, y:dy*resolution, scale:scale*resolution}, layers);
      return {feet, missing:[...missing]};
    }

    function destroy() {
      surface?.destroy();
      surface = null;
    }
    return {render, destroy};
  };
})();
