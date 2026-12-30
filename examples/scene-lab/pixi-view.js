// Shared pixel compositor. Only decoded art enters Pixi. No ticker, input, network or world clock.
(() => {
  'use strict';
  window.emaPixiView = async function (canvas) {
    const {WebGLRenderer, Container, Sprite, Texture, Rectangle, ImageSource} = window.PIXI;
    const renderer = new WebGLRenderer();
    try {
      await renderer.init({
        canvas, width: canvas.width || 1, height: canvas.height || 1, resolution: 1,
        backgroundAlpha: 0, antialias: false, skipExtensionImports: true, roundPixels: true
      });
    } catch (error) {
      // WebGL may be unavailable before all renderer systems have initialized.
      try { renderer.destroy(); } catch { /* preserve the initialization error */ }
      canvas.width = canvas.height = 0;
      throw error;
    }
    const stage = new Container(), images = new Map();
    let destroyed = false;

    function texture({image, sx = 0, sy = 0, sw = image.width, sh = image.height}) {
      const w = image.naturalWidth ?? image.width, h = image.naturalHeight ?? image.height;
      if (![sx, sy, sw, sh].every(Number.isSafeInteger) || sx < 0 || sy < 0 ||
          sw <= 0 || sh <= 0 || sx + sw > w || sy + sh > h) throw Error('Invalid sprite frame');
      let entry = images.get(image);
      if (!entry) {
        const source = new ImageSource({resource: image, width: w, height: h, scaleMode: 'nearest'});
        images.set(image, entry = {source, frames: new Map(), bytes: w * h * 4});
      }
      entry.used = true;
      const key = [sx, sy, sw, sh].join('/');
      if (!entry.frames.has(key)) {
        entry.frames.set(key, new Texture({source: entry.source, frame: new Rectangle(sx, sy, sw, sh)}));
      }
      return entry.frames.get(key);
    }

    function free(image, entry) {
      for (const frame of entry.frames.values()) frame.destroy(false);
      entry.source.destroy();
      images.delete(image);
    }

    function paint({width, height, x, y, scale}, layers) {
      if (destroyed) return;
      if (canvas.width !== width || canvas.height !== height) renderer.resize(width, height);
      // One physical-pixel camera origin keeps neighboring ground patches registered.
      stage.position.set(Math.round(x), Math.round(y));
      stage.scale.set(scale);
      for (const entry of images.values()) entry.used = false;
      let index = 0;
      for (const layer of layers) {
        // Cull in screen space after the authorization and layer checks. Do not
        // create textures for distant props, and release them once out of view.
        if (x + layer.x*scale > width+1 || y + layer.y*scale > height+1 ||
            x + (layer.x+layer.width)*scale < -1 || y + (layer.y+layer.height)*scale < -1) continue;
        const frame = texture(layer);
        const sprite = stage.children[index++] ?? stage.addChild(new Sprite());
        sprite.texture = frame;
        sprite.position.set(layer.x, layer.y);
        sprite.width = layer.width ?? frame.width;
        sprite.height = layer.height ?? frame.height;
        sprite.alpha = layer.alpha ?? 1;
      }
      while (stage.children.length > index) stage.removeChildAt(index).destroy();
      for (const [image, entry] of images) if (!entry.used) {
        // A batch can still reference an evicted source even if the number of
        // sprites stayed constant. Rebuild its texture slots before drawing.
        if (stage.renderGroup) stage.renderGroup.structureDidChange = true;
        free(image, entry);
      }
      renderer.render(stage);
    }

    function stats() {
      let frames = 0, textureBytes = 0;
      for (const entry of images.values()) {
        frames += entry.frames.size;
        textureBytes += entry.bytes;
      }
      return {textures: images.size, frames, sprites: destroyed ? 0 : stage.children.length, textureBytes, destroyed};
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      stage.destroy({children: true});
      for (const [image, entry] of images) free(image, entry);
      renderer.destroy();
      canvas.width = canvas.height = 0;
    }
    return {paint, stats, destroy};
  };
})();
