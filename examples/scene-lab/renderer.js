// Official Canvas 2D view. The adapter supplies one complete projection and its clock sample.
(() => {
  'use strict';
  const positive = n => Number.isFinite(n) && n > 0;
  const count = n => Number.isSafeInteger(n) && n > 0;

  function validMotion(m, places) {
    return m && typeof m.ref === 'string' && m.ref && count(m.version) &&
      places.has(m.from) && places.has(m.to) && (m.state === 'moving' || m.state === 'paused') &&
      Number.isFinite(m.progress) && m.progress >= 0 && m.progress <= 1 &&
      Number.isFinite(m.remaining) && m.remaining >= 0;
  }

  function position({x, y, route}, motion) {
    if (!motion || !Array.isArray(route) || route.length < 2 ||
        !route.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) return [x, y];
    const lengths = route.slice(1).map(([u, v], i) => Math.hypot(u - route[i][0], v - route[i][1]));
    // An exhausted leg still awaits confirmation; only a new projection places the actor there.
    let distance = Math.min(.99, motion.progress) * lengths.reduce((sum, n) => sum + n, 0);
    for (const [i, length] of lengths.entries()) {
      if (length && distance <= length) {
        const [a, b] = route[i], [u, v] = route[i + 1];
        return [a + (u - a) * distance / length, b + (v - b) * distance / length];
      }
      distance -= length;
    }
    return [x, y];
  }

  function drawActor(ctx, image, sprite, x, y, frame) {
    const {height, size, columns, pivotX, pivotY} = sprite;
    ctx.fillStyle = 'rgba(28, 22, 36, .26)';
    ctx.beginPath();
    ctx.ellipse(x, y, height * .16, height * .04, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(image, frame % columns * size, Math.floor(frame / columns) * size, size, size,
      x - pivotX * height / size, y - pivotY * height / size, height, height);
  }

  globalThis.emaPixelRenderer = function (canvas) {
    let ctx = canvas.getContext('2d');

    function clear() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    function render(scene, assets, layout, view = {}) {
      const feet = [], missing = new Set(), queue = [];
      if (!ctx) return {feet, missing: []};
      clear();
      if (scene?.schema !== 'ema.scene/v1' || scene.watermark?.complete !== true ||
          ![scene.places, scene.actors, scene.objects].every(Array.isArray) ||
          !positive(layout?.width) || !positive(layout.height)) return {feet, missing: []};

      const places = new Set(scene.places.map(p => p.id).filter(Boolean));
      const objects = new Map(scene.objects.filter(o => places.has(o.place)).map(o => [o.id, o]));
      const focus = scene.actors.find(a => a.id === view.focus);
      const origin = focus?.motion ? validMotion(focus.motion, places) && focus.motion.from : focus?.place;
      const {mode = 'auto', fade = 1, x = 0, y = 0, zoom = 1, frame = 0} = view;
      const room = mode === 'auto' ? origin : mode === 'inside' ? view.room : null;
      const scale = Math.max(canvas.width / layout.width, canvas.height / layout.height) * zoom;
      const dx = (canvas.width - layout.width * scale) / 2 + x;
      const dy = (canvas.height - layout.height * scale) / 2 + y;

      function asset(item, minWidth = 1, minHeight = 1) {
        const image = item.assetRef && assets.get(item.assetRef);
        if (image && image.complete !== false && (image.naturalWidth ?? image.width) >= minWidth &&
            (image.naturalHeight ?? image.height) >= minHeight) return image;
        missing.add(item.id);
      }

      // Resolve the interior before fading any roof, regardless of layer order. No cross-frame cache.
      let reveal = 0;
      for (const layer of layout.layers) {
        const object = objects.get(layer.id);
        if (!object || !Number.isFinite(layer.x) || !Number.isFinite(layer.y) ||
            !positive(layer.width) || !positive(layer.height)) continue;
        if (layer.kind === 'interior' && (layer.room !== room || object.place !== room || !(fade > 0))) continue;
        const image = asset(object);
        if (!image) continue;
        if (layer.kind === 'interior') reveal = Math.min(1, fade);
        const depth = layer.depth ?? (layer.kind === 'roof' ? Infinity : -Infinity);
        queue.push({depth, draw() {
          const alpha = layer.kind === 'roof' && layer.room === room ? 1 - reveal : 1;
          if (!alpha) return;
          ctx.globalAlpha = alpha;
          ctx.drawImage(image, layer.x, layer.y, layer.width, layer.height);
          ctx.globalAlpha = 1;
        }});
      }

      for (const actor of scene.actors) {
        const sprite = layout.sprites[actor.id];
        if (!sprite || (actor.place != null && !places.has(actor.place))) continue;
        const {size, columns, frames, height} = sprite;
        if (!count(size) || !count(columns) || !count(frames) || !positive(height)) continue;
        const index = Number.isSafeInteger(frame) && frame >= 0 ? frame % frames : 0;
        const image = asset(actor, (index % columns + 1) * size, (Math.floor(index / columns) + 1) * size);
        if (!image) continue;
        const motion = validMotion(actor.motion, places) && actor.motion;
        const [u, v] = position(sprite, motion);
        queue.push({depth: v, draw() {
          drawActor(ctx, image, sprite, u, v, index);
          feet.push({id: actor.id, x: dx + u * scale, y: dy + v * scale, frame: index});
        }});
      }

      ctx.setTransform(scale, 0, 0, scale, dx, dy);
      ctx.imageSmoothingEnabled = false;
      ctx.globalAlpha = 1;
      for (const entry of queue.sort((a, b) => a.depth - b.depth)) entry.draw();
      return {feet, missing: [...missing]};
    }

    function destroy() {
      if (ctx) clear();
      canvas = ctx = null;
    }
    return {render, destroy};
  };
})();
