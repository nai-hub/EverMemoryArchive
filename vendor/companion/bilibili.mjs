var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __knownSymbol = (name, symbol) => (symbol = Symbol[name]) ? symbol : /* @__PURE__ */ Symbol.for("Symbol." + name);
var __typeError = (msg) => {
  throw TypeError(msg);
};
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
var __decoratorStart = (base) => [, , , __create(base?.[__knownSymbol("metadata")] ?? null)];
var __decoratorStrings = ["class", "method", "getter", "setter", "accessor", "field", "value", "get", "set"];
var __expectFn = (fn) => fn !== void 0 && typeof fn !== "function" ? __typeError("Function expected") : fn;
var __decoratorContext = (kind, name, done, metadata, fns) => ({ kind: __decoratorStrings[kind], name, metadata, addInitializer: (fn) => done._ ? __typeError("Already initialized") : fns.push(__expectFn(fn || null)) });
var __decoratorMetadata = (array, target) => __defNormalProp(target, __knownSymbol("metadata"), array[3]);
var __runInitializers = (array, flags, self, value) => {
  for (var i = 0, fns = array[flags >> 1], n = fns && fns.length; i < n; i++) flags & 1 ? fns[i].call(self) : value = fns[i].call(self, value);
  return value;
};
var __decorateElement = (array, flags, name, decorators, target, extra) => {
  var fn, it, done, ctx, access, k = flags & 7, s = !!(flags & 8), p = !!(flags & 16);
  var j = k > 3 ? array.length + 1 : k ? s ? 1 : 2 : 0, key = __decoratorStrings[k + 5];
  var initializers = k > 3 && (array[j - 1] = []), extraInitializers = array[j] || (array[j] = []);
  var desc = k && (!p && !s && (target = target.prototype), k < 5 && (k > 3 || !p) && __getOwnPropDesc(k < 4 ? target : { get [name]() {
    return __privateGet(this, extra);
  }, set [name](x) {
    return __privateSet(this, extra, x);
  } }, name));
  k ? p && k < 4 && __name(extra, (k > 2 ? "set " : k > 1 ? "get " : "") + name) : __name(target, name);
  for (var i = decorators.length - 1; i >= 0; i--) {
    ctx = __decoratorContext(k, name, done = {}, array[3], extraInitializers);
    if (k) {
      ctx.static = s, ctx.private = p, access = ctx.access = { has: p ? (x) => __privateIn(target, x) : (x) => name in x };
      if (k ^ 3) access.get = p ? (x) => (k ^ 1 ? __privateGet : __privateMethod)(x, target, k ^ 4 ? extra : desc.get) : (x) => x[name];
      if (k > 2) access.set = p ? (x, y) => __privateSet(x, target, y, k ^ 4 ? extra : desc.set) : (x, y) => x[name] = y;
    }
    it = (0, decorators[i])(k ? k < 4 ? p ? extra : desc[key] : k > 4 ? void 0 : { get: desc.get, set: desc.set } : target, ctx), done._ = 1;
    if (k ^ 4 || it === void 0) __expectFn(it) && (k > 4 ? initializers.unshift(it) : k ? p ? extra = it : desc[key] = it : target = it);
    else if (typeof it !== "object" || it === null) __typeError("Object expected");
    else __expectFn(fn = it.get) && (desc.get = fn), __expectFn(fn = it.set) && (desc.set = fn), __expectFn(fn = it.init) && initializers.unshift(fn);
  }
  return k || __decoratorMetadata(array, target), desc && __defProp(target, name, desc), p ? k ^ 4 ? extra : desc : target;
};
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
var __accessCheck = (obj, member, msg) => member.has(obj) || __typeError("Cannot " + msg);
var __privateIn = (member, obj) => Object(obj) !== obj ? __typeError('Cannot use the "in" operator on this value') : member.has(obj);
var __privateGet = (obj, member, getter) => (__accessCheck(obj, member, "read from private field"), getter ? getter.call(obj) : member.get(obj));
var __privateSet = (obj, member, value, setter) => (__accessCheck(obj, member, "write to private field"), setter ? setter.call(obj, value) : member.set(obj, value), value);
var __privateMethod = (obj, member, method) => (__accessCheck(obj, member, "access private method"), method);

// src/index.ts
import path7 from "node:path";

// ../../node_modules/.pnpm/@prismshadow+penguin-core@0.2.21_@aws-sdk+credential-provider-node@3.972.93_@smithy+sig_27b5c684267f2a551668dc5eff68ae02/node_modules/@prismshadow/penguin-core/dist/chunk-5F6DSNCZ.js
var META = /* @__PURE__ */ Symbol.for("@prismshadow/penguin-core/kernel:meta");
var FIELDS = /* @__PURE__ */ Symbol.for("@prismshadow/penguin-core/kernel:fields");
function fieldsOf(cls) {
  const holder = cls;
  if (!Object.hasOwn(cls, FIELDS)) {
    const f = { use: /* @__PURE__ */ new Map(), provide: /* @__PURE__ */ new Set(), bind: /* @__PURE__ */ new Map() };
    Object.defineProperty(cls, FIELDS, { value: f, enumerable: false });
    return f;
  }
  return holder[FIELDS];
}
function setMeta(cls, meta) {
  Object.defineProperty(cls, META, { value: meta, enumerable: false, configurable: true });
}
function nodeName(context) {
  const name = context.name;
  if (typeof name !== "string" || name === "") {
    throw new Error("a @Module / @Component class must be a named class declaration");
  }
  return name;
}
function Module(meta = {}) {
  return (target, context) => {
    setMeta(target, { ...meta, name: meta.name ?? nodeName(context), kind: "module" });
  };
}
function Bind(id) {
  return (_value, context) => {
    const name = String(context.name);
    context.addInitializer(function() {
      fieldsOf(this.constructor).bind.set(name, id);
    });
  };
}
function Interface(key) {
  function handle(target, _context) {
    return target;
  }
  return handle;
}

// ../ema/dist/interfaces.js
var __esDecorate = function(ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
  function accept(f) {
    if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected");
    return f;
  }
  var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
  var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
  var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
  var _, done = false;
  for (var i = decorators.length - 1; i >= 0; i--) {
    var context = {};
    for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
    for (var p in contextIn.access) context.access[p] = contextIn.access[p];
    context.addInitializer = function(f) {
      if (done) throw new TypeError("Cannot add initializers after decoration has completed");
      extraInitializers.push(accept(f || null));
    };
    var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
    if (kind === "accessor") {
      if (result === void 0) continue;
      if (result === null || typeof result !== "object") throw new TypeError("Object expected");
      if (_ = accept(result.get)) descriptor.get = _;
      if (_ = accept(result.set)) descriptor.set = _;
      if (_ = accept(result.init)) initializers.unshift(_);
    } else if (_ = accept(result)) {
      if (kind === "field") initializers.unshift(_);
      else descriptor[key] = _;
    }
  }
  if (target) Object.defineProperty(target, contextIn.name, descriptor);
  done = true;
};
var __runInitializers2 = function(thisArg, initializers, value) {
  var useValue = arguments.length > 2;
  for (var i = 0; i < initializers.length; i++) {
    value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
  }
  return useValue ? value : void 0;
};
var EmaWorld = (() => {
  let _classDecorators = [Interface()];
  let _classDescriptor;
  let _classExtraInitializers = [];
  let _classThis;
  var EmaWorld2 = class {
    static {
      _classThis = this;
    }
    static {
      const _metadata = typeof Symbol === "function" && Symbol.metadata ? /* @__PURE__ */ Object.create(null) : void 0;
      __esDecorate(null, _classDescriptor = { value: _classThis }, _classDecorators, { kind: "class", name: _classThis.name, metadata: _metadata }, null, _classExtraInitializers);
      EmaWorld2 = _classThis = _classDescriptor.value;
      if (_metadata) Object.defineProperty(_classThis, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
      __runInitializers2(_classThis, _classExtraInitializers);
    }
  };
  return EmaWorld2 = _classThis;
})();

// ../ema/dist/channel.js
function formatAgentRelativeTime(targetMs, referenceMs = Date.now()) {
  const deltaSec = Math.max(0, Math.floor((referenceMs - targetMs) / 1e3));
  if (deltaSec < 60) {
    return `just now (${deltaSec} seconds ago)`;
  }
  const minutes = Math.floor(deltaSec / 60);
  if (minutes < 60) {
    return `${minutes} minute${minutes > 1 ? "s" : ""} ago (${deltaSec} seconds ago)`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} hour${hours > 1 ? "s" : ""} ago (${deltaSec} seconds ago)`;
  }
  const days = Math.floor(hours / 24);
  return `${days} day${days > 1 ? "s" : ""} ago (${deltaSec} seconds ago)`;
}
function createTemporalEnvelope(items, referenceMs = Date.now(), timezone) {
  return {
    context: {
      time: new Date(referenceMs).toISOString(),
      timestampMs: referenceMs,
      timezone
    },
    items
  };
}

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/request/constants.js
var GET_MATCH_RESULT = /* @__PURE__ */ Symbol();

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/utils/buffer.js
var bufferToFormData = (arrayBuffer, contentType) => {
  return new Response(arrayBuffer, { headers: { "Content-Type": contentType.replace(/^[^;]+/, (mediaType) => mediaType.toLowerCase()) } }).formData();
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/utils/body.js
var MAX_NESTED_OBJECTS = 1e4;
var isRawRequest = (request) => "headers" in request;
var parseBody = async (request, options = /* @__PURE__ */ Object.create(null)) => {
  const { all = false, dot = false } = options;
  const mediaType = (isRawRequest(request) ? request.headers : request.raw.headers).get("Content-Type")?.split(";")[0].trim().toLowerCase();
  if (mediaType === "multipart/form-data" || mediaType === "application/x-www-form-urlencoded") return parseFormData(request, {
    all,
    dot
  });
  return {};
};
async function parseFormData(request, options) {
  if (!isRawRequest(request) && request.bodyCache.formData) return convertFormDataToBodyData(await request.bodyCache.formData, options);
  const headers = isRawRequest(request) ? request.headers : request.raw.headers;
  const arrayBuffer = await request.arrayBuffer();
  const formDataPromise = bufferToFormData(arrayBuffer, headers.get("Content-Type") || "");
  if (!isRawRequest(request)) request.bodyCache.formData = formDataPromise;
  const formData = await formDataPromise;
  if (formData) return convertFormDataToBodyData(formData, options);
  return {};
}
function convertFormDataToBodyData(formData, options) {
  const form = /* @__PURE__ */ Object.create(null);
  const nestingState = { count: 0 };
  formData.forEach((value, key) => {
    if (!(options.all || key.endsWith("[]"))) form[key] = value;
    else handleParsingAllValues(form, key, value);
  });
  if (options.dot) Object.entries(form).forEach(([key, value]) => {
    if (key.includes(".")) {
      handleParsingNestedValues(form, key, value, nestingState);
      delete form[key];
    }
  });
  return form;
}
var handleParsingAllValues = (form, key, value) => {
  if (form[key] !== void 0) {
    if (Array.isArray(form[key])) form[key].push(value);
    else form[key] = [form[key], value];
  } else if (!key.endsWith("[]")) form[key] = value;
  else form[key] = [value];
};
var handleParsingNestedValues = (form, key, value, state) => {
  if (/(?:^|\.)__proto__\./.test(key)) return;
  let nestedForm = form;
  const keys = key.split(".", 34);
  if (keys.length > 33) throwNestingLimitExceeded();
  keys.forEach((key2, index) => {
    if (index === keys.length - 1) nestedForm[key2] = value;
    else {
      if (!nestedForm[key2] || typeof nestedForm[key2] !== "object" || Array.isArray(nestedForm[key2]) || nestedForm[key2] instanceof File) {
        if (state.count++ >= MAX_NESTED_OBJECTS) throwNestingLimitExceeded();
        nestedForm[key2] = /* @__PURE__ */ Object.create(null);
      }
      nestedForm = nestedForm[key2];
    }
  });
};
var throwNestingLimitExceeded = () => {
  throw new Error("Nesting limit exceeded");
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/utils/url.js
var tryDecode = (str, decoder) => {
  try {
    return decoder(str);
  } catch {
    return str.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match2) => {
      try {
        return decoder(match2);
      } catch {
        return match2;
      }
    });
  }
};
var tryDecodeURIComponent = (str) => str.indexOf("%") !== -1 ? tryDecode(str, decodeURIComponent_) : str;
var _decodeURI = (value) => {
  if (value.indexOf("+") !== -1) value = value.replace(/\+/g, " ");
  return tryDecodeURIComponent(value);
};
var _getQueryParam = (url, key, multiple) => {
  const hashIndex = url.indexOf("#", 8);
  if (hashIndex !== -1) url = url.slice(0, hashIndex);
  let encoded;
  if (!multiple && key && key.indexOf("%") === -1 && key.indexOf("+") === -1) {
    const queryIndex = url.indexOf("?", 8);
    let keyIndex2 = queryIndex;
    if (keyIndex2 === -1) return;
    if (!url.startsWith(key, keyIndex2 + 1)) keyIndex2 = url.indexOf(`&${key}`, keyIndex2 + 1);
    while (keyIndex2 !== -1) {
      const trailingKeyCode = url.charCodeAt(keyIndex2 + key.length + 1);
      if (trailingKeyCode === 61 || trailingKeyCode === 38 || isNaN(trailingKeyCode)) {
        if (keyIndex2 > queryIndex && /(?:^|&)[^=&]*[%+]/.test(url.slice(queryIndex + 1, keyIndex2))) break;
        if (trailingKeyCode === 61) {
          const valueIndex = keyIndex2 + key.length + 2;
          const endIndex = url.indexOf("&", valueIndex);
          return _decodeURI(url.slice(valueIndex, endIndex === -1 ? void 0 : endIndex));
        }
        return "";
      }
      keyIndex2 = url.indexOf(`&${key}`, keyIndex2 + 1);
    }
    encoded = /[%+]/.test(url);
    if (!encoded) return;
  }
  const results = /* @__PURE__ */ Object.create(null);
  encoded ??= /[%+]/.test(url);
  let keyIndex = url.indexOf("?", 8);
  while (keyIndex !== -1) {
    const nextKeyIndex = url.indexOf("&", keyIndex + 1);
    let valueIndex = url.indexOf("=", keyIndex);
    if (valueIndex > nextKeyIndex && nextKeyIndex !== -1) valueIndex = -1;
    let name = url.slice(keyIndex + 1, valueIndex === -1 ? nextKeyIndex === -1 ? void 0 : nextKeyIndex : valueIndex);
    if (encoded) name = _decodeURI(name);
    keyIndex = nextKeyIndex;
    if (name === "") continue;
    let value;
    if (valueIndex === -1) value = "";
    else {
      value = url.slice(valueIndex + 1, nextKeyIndex === -1 ? void 0 : nextKeyIndex);
      if (encoded) value = _decodeURI(value);
    }
    if (multiple) {
      if (!(results[name] && Array.isArray(results[name]))) results[name] = [];
      results[name].push(value);
    } else results[name] ??= value;
  }
  return key ? results[key] : results;
};
var getQueryParam = _getQueryParam;
var getQueryParams = (url, key) => {
  return _getQueryParam(url, key, true);
};
var decodeURIComponent_ = decodeURIComponent;

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/request.js
var HonoRequest = class {
  /**
  * `.raw` can get the raw Request object.
  *
  * @see {@link https://hono.dev/docs/api/request#raw}
  *
  * @example
  * ```ts
  * // For Cloudflare Workers
  * app.post('/', async (c) => {
  *   const metadata = c.req.raw.cf?.hostMetadata?
  *   ...
  * })
  * ```
  */
  raw;
  #validatedData;
  #matchResult;
  routeIndex = 0;
  /**
  * `.path` can get the pathname of the request.
  *
  * @see {@link https://hono.dev/docs/api/request#path}
  *
  * @example
  * ```ts
  * app.get('/about/me', (c) => {
  *   const pathname = c.req.path // `/about/me`
  * })
  * ```
  */
  path;
  bodyCache = {};
  constructor(request, path8 = "/", matchResult = [[]]) {
    this.raw = request;
    this.path = path8;
    this.#matchResult = matchResult;
  }
  param(key) {
    return key ? this.#getDecodedParam(key) : this.#getAllDecodedParams();
  }
  #getDecodedParam(key) {
    const paramKey = this.#matchResult[0][this.routeIndex]?.[1][key];
    const param = this.#getParamValue(paramKey);
    return param && tryDecodeURIComponent(param);
  }
  #getAllDecodedParams() {
    const decoded = {};
    const keys = Object.keys(this.#matchResult[0][this.routeIndex]?.[1] ?? {});
    for (const key of keys) {
      const value = this.#getParamValue(this.#matchResult[0][this.routeIndex][1][key]);
      if (value !== void 0) decoded[key] = tryDecodeURIComponent(value);
    }
    return decoded;
  }
  #getParamValue(paramKey) {
    return this.#matchResult[1] ? this.#matchResult[1][paramKey] : paramKey;
  }
  query(key) {
    return getQueryParam(this.url, key);
  }
  queries(key) {
    return getQueryParams(this.url, key);
  }
  header(name) {
    if (name) return this.raw.headers.get(name) ?? void 0;
    const headerData = /* @__PURE__ */ Object.create(null);
    this.raw.headers.forEach((value, key) => {
      headerData[key] = value;
    });
    return headerData;
  }
  async parseBody(options) {
    return parseBody(this, options);
  }
  #cachedBody = (key) => {
    const { bodyCache, raw } = this;
    const cachedBody = bodyCache[key];
    if (cachedBody) return cachedBody;
    for (const anyCachedKey in bodyCache) return bodyCache[anyCachedKey].then((body) => {
      if (anyCachedKey === "json") body = JSON.stringify(body);
      const contentType = anyCachedKey === "formData" ? void 0 : raw.headers.get("content-type");
      return new Response(body, { headers: contentType ? { "Content-Type": contentType } : void 0 })[key]();
    });
    return bodyCache[key] = raw[key]();
  };
  /**
  * `.json()` can parse Request body of type `application/json`
  *
  * @see {@link https://hono.dev/docs/api/request#json}
  *
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.json()
  * })
  * ```
  */
  json() {
    return this.#cachedBody("text").then((text) => JSON.parse(text));
  }
  /**
  * `.text()` can parse Request body of type `text/plain`
  *
  * @see {@link https://hono.dev/docs/api/request#text}
  *
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.text()
  * })
  * ```
  */
  text() {
    return this.#cachedBody("text");
  }
  /**
  * `.arrayBuffer()` parse Request body as an `ArrayBuffer`
  *
  * @see {@link https://hono.dev/docs/api/request#arraybuffer}
  *
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.arrayBuffer()
  * })
  * ```
  */
  arrayBuffer() {
    return this.#cachedBody("arrayBuffer");
  }
  /**
  * `.bytes()` parses the request body as a `Uint8Array`.
  *
  * @see {@link https://hono.dev/docs/api/request#bytes}
  *
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.bytes()
  * })
  * ```
  */
  bytes() {
    return this.#cachedBody("arrayBuffer").then((buffer) => new Uint8Array(buffer));
  }
  /**
  * Parses the request body as a `Blob`.
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.blob();
  * });
  * ```
  * @see https://hono.dev/docs/api/request#blob
  */
  blob() {
    return this.#cachedBody("blob");
  }
  /**
  * Parses the request body as `FormData`.
  * @example
  * ```ts
  * app.post('/entry', async (c) => {
  *   const body = await c.req.formData();
  * });
  * ```
  * @see https://hono.dev/docs/api/request#formdata
  */
  formData() {
    return this.#cachedBody("formData");
  }
  /**
  * Adds validated data to the request.
  *
  * @param target - The target of the validation.
  * @param data - The validated data to add.
  */
  addValidatedData(target, data) {
    (this.#validatedData ??= {})[target] = data;
  }
  valid(target) {
    return this.#validatedData?.[target];
  }
  /**
  * `.url` can get the request url strings.
  *
  * @see {@link https://hono.dev/docs/api/request#url}
  *
  * @example
  * ```ts
  * app.get('/about/me', (c) => {
  *   const url = c.req.url // `http://localhost:8787/about/me`
  *   ...
  * })
  * ```
  */
  get url() {
    return this.raw.url;
  }
  /**
  * `.method` can get the method name of the request.
  *
  * @see {@link https://hono.dev/docs/api/request#method}
  *
  * @example
  * ```ts
  * app.get('/about/me', (c) => {
  *   const method = c.req.method // `GET`
  * })
  * ```
  */
  get method() {
    return this.raw.method;
  }
  get [GET_MATCH_RESULT]() {
    return this.#matchResult;
  }
  /**
  * `.matchedRoutes` can return a matched route in the handler
  *
  * @deprecated
  *
  * Use matchedRoutes helper defined in "hono/route" instead.
  *
  * @see {@link https://hono.dev/docs/api/request#matchedroutes}
  *
  * @example
  * ```ts
  * app.use('*', async function logger(c, next) {
  *   await next()
  *   c.req.matchedRoutes.forEach(({ handler, method, path }, i) => {
  *     const name = handler.name || (handler.length < 2 ? '[handler]' : '[middleware]')
  *     console.log(
  *       method,
  *       ' ',
  *       path,
  *       ' '.repeat(Math.max(10 - path.length, 0)),
  *       name,
  *       i === c.req.routeIndex ? '<- respond from here' : ''
  *     )
  *   })
  * })
  * ```
  */
  get matchedRoutes() {
    return this.#matchResult[0].map(([[, route]]) => route);
  }
  /**
  * `.routePath` can retrieve the path registered within the handler
  *
  * @deprecated
  *
  * Use routePath helper defined in "hono/route" instead.
  *
  * @see {@link https://hono.dev/docs/api/request#routepath}
  *
  * @example
  * ```ts
  * app.get('/posts/:id', (c) => {
  *   return c.json({ path: c.req.routePath })
  * })
  * ```
  */
  get routePath() {
    return this.#matchResult[0].map(([[, route]]) => route)[this.routeIndex].path;
  }
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/utils.js
var createNullObject = () => /* @__PURE__ */ Object.create(null);

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/trie-router/node.js
var emptyParams = createNullObject();

// ../ema/dist/router.js
var EMA_ROUTER_MAX_BODY_BYTES = 8 * 1024 * 1024;

// ../ema/dist/input-batcher.js
import { DatabaseSync } from "node:sqlite";

// ../../node_modules/.pnpm/xml-naming@0.3.0/node_modules/xml-naming/src/index.js
var nameStartChar10 = ":A-Za-z_\xC0-\xD6\xD8-\xF6\xF8-\u02FF\u0370-\u037D\u037F-\u0486\u0488-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD";
var nameChar10 = nameStartChar10 + "\\-\\.\\d\xB7\u0300-\u036F\u203F-\u2040";
var nameStartChar11 = ":A-Za-z_\xC0-\u02FF\u0370-\u037D\u037F-\u0486\u0488-\u1FFF\u200C-\u200D\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}";
var nameChar11 = nameStartChar11 + "\\-\\.\\d\xB7\u0300-\u036F\u0487\u203F-\u2040";
var buildRegexes = (startChar, char, flags = "") => {
  const ncStart = startChar.replace(":", "");
  const ncChar = char.replace(":", "");
  const ncNamePat = `[${ncStart}][${ncChar}]*`;
  return {
    name: new RegExp(`^[${startChar}][${char}]*$`, flags),
    ncName: new RegExp(`^${ncNamePat}$`, flags),
    qName: new RegExp(`^${ncNamePat}(?::${ncNamePat})?$`, flags),
    nmToken: new RegExp(`^[${char}]+$`, flags),
    nmTokens: new RegExp(`^[${char}]+(?:\\s+[${char}]+)*$`, flags)
  };
};
var regexes10 = buildRegexes(nameStartChar10, nameChar10);
var regexes11 = buildRegexes(nameStartChar11, nameChar11, "u");
var nameStartCharAscii = ":A-Za-z_";
var nameCharAscii = nameStartCharAscii + "\\-\\.\\d";
var regexesAscii = buildRegexes(nameStartCharAscii, nameCharAscii);
var getRegexes = (xmlVersion = "1.0", asciiOnly = false) => {
  if (asciiOnly) return regexesAscii;
  return xmlVersion === "1.1" ? regexes11 : regexes10;
};
var PRODUCTIONS = ["name", "ncName", "qName", "nmToken", "nmTokens"];
var createValidator = (production, { xmlVersion = "1.0", asciiOnly = false, maxCacheSize = 2048 } = {}) => {
  if (!PRODUCTIONS.includes(production)) {
    throw new TypeError(
      `Unknown production "${production}". Must be one of: ${PRODUCTIONS.join(", ")}`
    );
  }
  const regex = getRegexes(xmlVersion, asciiOnly)[production];
  let cache = /* @__PURE__ */ new Map();
  const validator = (str) => {
    const cached = cache.get(str);
    if (cached !== void 0) return cached;
    const result = regex.test(str);
    if (cache.size < maxCacheSize) cache.set(str, result);
    return result;
  };
  validator.reset = () => {
    cache = /* @__PURE__ */ new Map();
  };
  return validator;
};

// ../../node_modules/.pnpm/path-expression-matcher@1.6.2/node_modules/path-expression-matcher/src/Expression.js
var Expression = class {
  /**
   * Create a new Expression
   * @param {string} pattern - Pattern string (e.g., "root.users.user", "..user[id]")
   * @param {Object} options - Configuration options
   * @param {string} options.separator - Path separator (default: '.')
   */
  constructor(pattern, options = {}, data) {
    this.pattern = pattern;
    this.separator = options.separator || ".";
    this.segments = this._parse(pattern);
    this.data = data;
    this._hasDeepWildcard = this.segments.some((seg) => seg.type === "deep-wildcard");
    this._hasAttributeCondition = this.segments.some((seg) => seg.attrName !== void 0);
    this._hasPositionSelector = this.segments.some((seg) => seg.position !== void 0);
  }
  /**
   * Parse pattern string into segments
   * @private
   * @param {string} pattern - Pattern to parse
   * @returns {Array} Array of segment objects
   */
  _parse(pattern) {
    const segments = [];
    let i = 0;
    let currentPart = "";
    while (i < pattern.length) {
      if (pattern[i] === this.separator) {
        if (i + 1 < pattern.length && pattern[i + 1] === this.separator) {
          if (currentPart.trim()) {
            segments.push(this._parseSegment(currentPart.trim()));
            currentPart = "";
          }
          segments.push({ type: "deep-wildcard" });
          i += 2;
        } else {
          if (currentPart.trim()) {
            segments.push(this._parseSegment(currentPart.trim()));
          }
          currentPart = "";
          i++;
        }
      } else {
        currentPart += pattern[i];
        i++;
      }
    }
    if (currentPart.trim()) {
      segments.push(this._parseSegment(currentPart.trim()));
    }
    return segments;
  }
  /**
   * Parse a single segment
   * @private
   * @param {string} part - Segment string (e.g., "user", "ns::user", "user[id]", "ns::user:first")
   * @returns {Object} Segment object
   */
  _parseSegment(part) {
    const segment = { type: "tag" };
    let bracketContent = null;
    let withoutBrackets = part;
    const bracketMatch = part.match(/^([^\[]+)(\[[^\]]*\])(.*)$/);
    if (bracketMatch) {
      withoutBrackets = bracketMatch[1] + bracketMatch[3];
      if (bracketMatch[2]) {
        const content = bracketMatch[2].slice(1, -1);
        if (content) {
          bracketContent = content;
        }
      }
    }
    let namespace = void 0;
    let tagAndPosition = withoutBrackets;
    if (withoutBrackets.includes("::")) {
      const nsIndex = withoutBrackets.indexOf("::");
      namespace = withoutBrackets.substring(0, nsIndex).trim();
      tagAndPosition = withoutBrackets.substring(nsIndex + 2).trim();
      if (!namespace) {
        throw new Error(`Invalid namespace in pattern: ${part}`);
      }
    }
    let tag = void 0;
    let positionMatch = null;
    if (tagAndPosition.includes(":")) {
      const colonIndex = tagAndPosition.lastIndexOf(":");
      const tagPart = tagAndPosition.substring(0, colonIndex).trim();
      const posPart = tagAndPosition.substring(colonIndex + 1).trim();
      const isPositionKeyword = ["first", "last", "odd", "even"].includes(posPart) || /^nth\(\d+\)$/.test(posPart);
      if (isPositionKeyword) {
        tag = tagPart;
        positionMatch = posPart;
      } else {
        tag = tagAndPosition;
      }
    } else {
      tag = tagAndPosition;
    }
    if (!tag) {
      throw new Error(`Invalid segment pattern: ${part}`);
    }
    segment.tag = tag;
    if (namespace) {
      segment.namespace = namespace;
    }
    if (bracketContent) {
      if (bracketContent.includes("=")) {
        const eqIndex = bracketContent.indexOf("=");
        segment.attrName = bracketContent.substring(0, eqIndex).trim();
        segment.attrValue = bracketContent.substring(eqIndex + 1).trim();
      } else {
        segment.attrName = bracketContent.trim();
      }
    }
    if (positionMatch) {
      const nthMatch = positionMatch.match(/^nth\((\d+)\)$/);
      if (nthMatch) {
        segment.position = "nth";
        segment.positionValue = parseInt(nthMatch[1], 10);
      } else {
        segment.position = positionMatch;
      }
    }
    return segment;
  }
  /**
   * Get the number of segments
   * @returns {number}
   */
  get length() {
    return this.segments.length;
  }
  /**
   * Check if expression contains deep wildcard
   * @returns {boolean}
   */
  hasDeepWildcard() {
    return this._hasDeepWildcard;
  }
  /**
   * Check if expression has attribute conditions
   * @returns {boolean}
   */
  hasAttributeCondition() {
    return this._hasAttributeCondition;
  }
  /**
   * Check if expression has position selectors
   * @returns {boolean}
   */
  hasPositionSelector() {
    return this._hasPositionSelector;
  }
  /**
   * Get string representation
   * @returns {string}
   */
  toString() {
    return this.pattern;
  }
};

// ../../node_modules/.pnpm/path-expression-matcher@1.6.2/node_modules/path-expression-matcher/src/Matcher.js
var MatcherView = class {
  /**
   * @param {Matcher} matcher - The parent Matcher instance to read from.
   */
  constructor(matcher) {
    this._matcher = matcher;
  }
  /**
   * Get the path separator used by the parent matcher.
   * @returns {string}
   */
  get separator() {
    return this._matcher.separator;
  }
  /**
   * Get current tag name.
   * @returns {string|undefined}
   */
  getCurrentTag() {
    const path8 = this._matcher.path;
    return path8.length > 0 ? path8[path8.length - 1].tag : void 0;
  }
  /**
   * Get current namespace.
   * @returns {string|undefined}
   */
  getCurrentNamespace() {
    const path8 = this._matcher.path;
    return path8.length > 0 ? path8[path8.length - 1].namespace : void 0;
  }
  /**
   * Get current node's attribute value.
   * @param {string} attrName
   * @returns {*}
   */
  getAttrValue(attrName) {
    const path8 = this._matcher.path;
    if (path8.length === 0) return void 0;
    return path8[path8.length - 1].values?.[attrName];
  }
  /**
   * Check if current node has an attribute.
   * @param {string} attrName
   * @returns {boolean}
   */
  hasAttr(attrName) {
    const path8 = this._matcher.path;
    if (path8.length === 0) return false;
    const current = path8[path8.length - 1];
    return current.values !== void 0 && attrName in current.values;
  }
  /**
   * Get the value of a "kept" attribute from the nearest ancestor (or
   * current node) that declared it via `push(tag, attrs, ns, { keep: [...] })`.
   * @param {string} attrName
   * @returns {*}
   */
  getAnyParentAttr(attrName) {
    return this._matcher.getAnyParentAttr(attrName);
  }
  /**
   * Check whether any ancestor (or the current node) kept the given
   * attribute via `push(tag, attrs, ns, { keep: [...] })`.
   * @param {string} attrName
   * @returns {boolean}
   */
  hasAnyParentAttr(attrName) {
    return this._matcher.hasAnyParentAttr(attrName);
  }
  /**
   * Get current node's sibling position (child index in parent).
   * @returns {number}
   */
  getPosition() {
    const path8 = this._matcher.path;
    if (path8.length === 0) return -1;
    return path8[path8.length - 1].position ?? 0;
  }
  /**
   * Get current node's repeat counter (occurrence count of this tag name).
   * @returns {number}
   */
  getCounter() {
    const path8 = this._matcher.path;
    if (path8.length === 0) return -1;
    return path8[path8.length - 1].counter ?? 0;
  }
  /**
   * Get current node's sibling index (alias for getPosition).
   * @returns {number}
   * @deprecated Use getPosition() or getCounter() instead
   */
  getIndex() {
    return this.getPosition();
  }
  /**
   * Get current path depth.
   * @returns {number}
   */
  getDepth() {
    return this._matcher.path.length;
  }
  /**
   * Get path as string.
   * @param {string} [separator] - Optional separator (uses default if not provided)
   * @param {boolean} [includeNamespace=true]
   * @returns {string}
   */
  toString(separator, includeNamespace = true) {
    return this._matcher.toString(separator, includeNamespace);
  }
  /**
   * Get path as array of tag names.
   * @returns {string[]}
   */
  toArray() {
    return this._matcher.path.map((n) => n.tag);
  }
  /**
   * Match current path against an Expression.
   * @param {Expression} expression
   * @returns {boolean}
   */
  matches(expression) {
    return this._matcher.matches(expression);
  }
  /**
   * Match any expression in the given set against the current path.
   * @param {ExpressionSet} exprSet
   * @returns {boolean}
   */
  matchesAny(exprSet) {
    return exprSet.matchesAny(this._matcher);
  }
};
var Matcher = class {
  /**
   * Create a new Matcher.
   * @param {Object} [options={}]
   * @param {string} [options.separator='.'] - Default path separator
   */
  constructor(options = {}) {
    this.separator = options.separator || ".";
    this.path = [];
    this.siblingStacks = [];
    this._pathStringCache = null;
    this._view = new MatcherView(this);
    this._keptAttrs = [];
  }
  /**
   * Push a new tag onto the path.
   * @param {string} tagName
   * @param {Object|null} [attrValues=null]
   * @param {string|null} [namespace=null]
   * @param {Object|null} [options=null]
   * @param {string[]} [options.keep] - Names of attributes (from attrValues)
   */
  push(tagName, attrValues = null, namespace = null, options = null) {
    this._pathStringCache = null;
    if (this.path.length > 0) {
      this.path[this.path.length - 1].values = void 0;
    }
    const currentLevel = this.path.length;
    let level = this.siblingStacks[currentLevel];
    if (!level) {
      level = { counts: /* @__PURE__ */ new Map(), total: 0 };
      this.siblingStacks[currentLevel] = level;
    }
    const siblingKey = namespace ? `${namespace}:${tagName}` : tagName;
    const counter = level.counts.get(siblingKey) || 0;
    const position = level.total;
    level.counts.set(siblingKey, counter + 1);
    level.total++;
    const node = {
      tag: tagName,
      position,
      counter
    };
    if (namespace !== null && namespace !== void 0) {
      node.namespace = namespace;
    }
    if (attrValues !== null && attrValues !== void 0) {
      node.values = attrValues;
    }
    this.path.push(node);
    const depth = this.path.length;
    const keep = options !== null ? options.keep : null;
    if (keep !== null && keep !== void 0 && keep.length > 0 && attrValues) {
      for (let i = 0; i < keep.length; i++) {
        const name = keep[i];
        if (attrValues[name] !== void 0) {
          this._keptAttrs.push({ depth, name, value: attrValues[name] });
        }
      }
    }
  }
  /**
   * Pop the last tag from the path.
   * @returns {Object|undefined} The popped node
   */
  pop() {
    if (this.path.length === 0) return void 0;
    this._pathStringCache = null;
    const node = this.path.pop();
    if (this.siblingStacks.length > this.path.length + 1) {
      this.siblingStacks.length = this.path.length + 1;
    }
    const poppedDepth = this.path.length + 1;
    while (this._keptAttrs.length > 0 && this._keptAttrs[this._keptAttrs.length - 1].depth >= poppedDepth) {
      this._keptAttrs.pop();
    }
    return node;
  }
  /**
   * Update current node's attribute values.
   * Useful when attributes are parsed after push.
   * @param {Object} attrValues
   */
  updateCurrent(attrValues) {
    if (this.path.length > 0) {
      const current = this.path[this.path.length - 1];
      if (attrValues !== null && attrValues !== void 0) {
        current.values = attrValues;
      }
    }
  }
  /**
   * Get current tag name.
   * @returns {string|undefined}
   */
  getCurrentTag() {
    return this.path.length > 0 ? this.path[this.path.length - 1].tag : void 0;
  }
  /**
   * Get current namespace.
   * @returns {string|undefined}
   */
  getCurrentNamespace() {
    return this.path.length > 0 ? this.path[this.path.length - 1].namespace : void 0;
  }
  /**
   * Get current node's attribute value.
   * @param {string} attrName
   * @returns {*}
   */
  getAttrValue(attrName) {
    if (this.path.length === 0) return void 0;
    return this.path[this.path.length - 1].values?.[attrName];
  }
  /**
   * Check if current node has an attribute.
   * @param {string} attrName
   * @returns {boolean}
   */
  hasAttr(attrName) {
    if (this.path.length === 0) return false;
    const current = this.path[this.path.length - 1];
    return current.values !== void 0 && attrName in current.values;
  }
  /**
   * Get the value of a "kept" attribute from the nearest ancestor (or
   * current node) that declared it via `push(tag, attrs, ns, { keep: [...] })`.
   * Unlike getAttrValue(), this works regardless of how deep the path has
   * gone since the attribute was pushed — but only for attribute names that
   * were explicitly marked with `keep` at push time. Cost is proportional to
   * the number of currently-kept attributes (typically 0-3), not path depth.
   * @param {string} attrName
   * @returns {*} the value, or undefined if no ancestor kept this attribute
   */
  getAnyParentAttr(attrName) {
    const kept = this._keptAttrs;
    for (let i = kept.length - 1; i >= 0; i--) {
      if (kept[i].name === attrName) return kept[i].value;
    }
    return void 0;
  }
  /**
   * Check whether any ancestor (or the current node) kept the given
   * attribute via `push(tag, attrs, ns, { keep: [...] })`.
   * @param {string} attrName
   * @returns {boolean}
   */
  hasAnyParentAttr(attrName) {
    const kept = this._keptAttrs;
    for (let i = kept.length - 1; i >= 0; i--) {
      if (kept[i].name === attrName) return true;
    }
    return false;
  }
  /**
   * Get current node's sibling position (child index in parent).
   * @returns {number}
   */
  getPosition() {
    if (this.path.length === 0) return -1;
    return this.path[this.path.length - 1].position ?? 0;
  }
  /**
   * Get current node's repeat counter (occurrence count of this tag name).
   * @returns {number}
   */
  getCounter() {
    if (this.path.length === 0) return -1;
    return this.path[this.path.length - 1].counter ?? 0;
  }
  /**
   * Get current node's sibling index (alias for getPosition).
   * @returns {number}
   * @deprecated Use getPosition() or getCounter() instead
   */
  getIndex() {
    return this.getPosition();
  }
  /**
   * Get current path depth.
   * @returns {number}
   */
  getDepth() {
    return this.path.length;
  }
  /**
   * Get path as string.
   * @param {string} [separator] - Optional separator (uses default if not provided)
   * @param {boolean} [includeNamespace=true]
   * @returns {string}
   */
  toString(separator, includeNamespace = true) {
    const sep = separator || this.separator;
    const isDefault = sep === this.separator && includeNamespace === true;
    if (isDefault) {
      if (this._pathStringCache !== null) {
        return this._pathStringCache;
      }
      const result = this.path.map(
        (n) => n.namespace ? `${n.namespace}:${n.tag}` : n.tag
      ).join(sep);
      this._pathStringCache = result;
      return result;
    }
    return this.path.map(
      (n) => includeNamespace && n.namespace ? `${n.namespace}:${n.tag}` : n.tag
    ).join(sep);
  }
  /**
   * Get path as array of tag names.
   * @returns {string[]}
   */
  toArray() {
    return this.path.map((n) => n.tag);
  }
  /**
   * Reset the path to empty.
   */
  reset() {
    this._pathStringCache = null;
    this.path = [];
    this.siblingStacks = [];
    this._keptAttrs = [];
  }
  /**
   * Match current path against an Expression.
   * @param {Expression} expression
   * @returns {boolean}
   */
  matches(expression) {
    const segments = expression.segments;
    if (segments.length === 0) {
      return false;
    }
    if (expression.hasDeepWildcard()) {
      return this._matchWithDeepWildcard(segments);
    }
    return this._matchSimple(segments);
  }
  /**
   * @private
   */
  _matchSimple(segments) {
    if (this.path.length !== segments.length) {
      return false;
    }
    for (let i = 0; i < segments.length; i++) {
      if (!this._matchSegment(segments[i], this.path[i], i === this.path.length - 1)) {
        return false;
      }
    }
    return true;
  }
  /**
   * @private
   */
  _matchWithDeepWildcard(segments) {
    let pathIdx = this.path.length - 1;
    let segIdx = segments.length - 1;
    while (segIdx >= 0 && pathIdx >= 0) {
      const segment = segments[segIdx];
      if (segment.type === "deep-wildcard") {
        segIdx--;
        if (segIdx < 0) {
          return true;
        }
        const nextSeg = segments[segIdx];
        let found = false;
        for (let i = pathIdx; i >= 0; i--) {
          if (this._matchSegment(nextSeg, this.path[i], i === this.path.length - 1)) {
            pathIdx = i - 1;
            segIdx--;
            found = true;
            break;
          }
        }
        if (!found) {
          return false;
        }
      } else {
        if (!this._matchSegment(segment, this.path[pathIdx], pathIdx === this.path.length - 1)) {
          return false;
        }
        pathIdx--;
        segIdx--;
      }
    }
    return segIdx < 0;
  }
  /**
   * @private
   */
  _matchSegment(segment, node, isCurrentNode) {
    if (segment.tag !== "*" && segment.tag !== node.tag) {
      return false;
    }
    if (segment.namespace !== void 0) {
      if (segment.namespace !== "*" && segment.namespace !== node.namespace) {
        return false;
      }
    }
    if (segment.attrName !== void 0) {
      if (!isCurrentNode) {
        return false;
      }
      if (!node.values || !(segment.attrName in node.values)) {
        return false;
      }
      if (segment.attrValue !== void 0) {
        if (String(node.values[segment.attrName]) !== String(segment.attrValue)) {
          return false;
        }
      }
    }
    if (segment.position !== void 0) {
      if (!isCurrentNode) {
        return false;
      }
      const counter = node.counter ?? 0;
      if (segment.position === "first" && counter !== 0) {
        return false;
      } else if (segment.position === "odd" && counter % 2 !== 1) {
        return false;
      } else if (segment.position === "even" && counter % 2 !== 0) {
        return false;
      } else if (segment.position === "nth" && counter !== segment.positionValue) {
        return false;
      }
    }
    return true;
  }
  /**
   * Match any expression in the given set against the current path.
   * @param {ExpressionSet} exprSet
   * @returns {boolean}
   */
  matchesAny(exprSet) {
    return exprSet.matchesAny(this);
  }
  /**
   * Create a snapshot of current state.
   * @returns {Object}
   */
  snapshot() {
    return {
      path: this.path.map((node) => ({ ...node })),
      siblingStacks: this.siblingStacks.map((level) => level ? { counts: new Map(level.counts), total: level.total } : level),
      keptAttrs: this._keptAttrs.map((entry) => ({ ...entry }))
    };
  }
  /**
   * Restore state from snapshot.
   * @param {Object} snapshot
   */
  restore(snapshot) {
    this._pathStringCache = null;
    this.path = snapshot.path.map((node) => ({ ...node }));
    this.siblingStacks = snapshot.siblingStacks.map((level) => level ? { counts: new Map(level.counts), total: level.total } : level);
    this._keptAttrs = (snapshot.keptAttrs || []).map((entry) => ({ ...entry }));
  }
  /**
   * Return the read-only {@link MatcherView} for this matcher.
   *
   * The same instance is returned on every call — no allocation occurs.
   * It always reflects the current parser state and is safe to pass to
   * user callbacks without risk of accidental mutation.
   *
   * @returns {MatcherView}
   *
   * @example
   * const view = matcher.readOnly();
   * // pass view to callbacks — it stays in sync automatically
   * view.matches(expr);       // ✓
   * view.getCurrentTag();     // ✓
   * // view.push(...)         // ✗ method does not exist — caught by TypeScript
   */
  readOnly() {
    return this._view;
  }
};

// ../../node_modules/.pnpm/fast-xml-builder@1.3.1/node_modules/fast-xml-builder/src/util.js
function valToStr(val) {
  return typeof val === "number" && Object.is(val, -0) ? "-0" : String(val);
}
function safeComment(val) {
  return valToStr(val).replace(/--/g, "- -").replace(/--/g, "- -").replace(/-$/, "- ");
}
function safeCdata(val) {
  return valToStr(val).replace(/\]\]>/g, "]]]]><![CDATA[>");
}
function escapeAttribute(val) {
  return valToStr(val).replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

// ../../node_modules/.pnpm/fast-xml-builder@1.3.1/node_modules/fast-xml-builder/src/orderedJs2Xml.js
var EOL = "\n";
function detectXmlVersionFromArray(jArray, options) {
  if (!Array.isArray(jArray) || jArray.length === 0) return "1.0";
  const first = jArray[0];
  const firstKey = propName(first);
  if (firstKey === "?xml") {
    const attrs = first[":@"];
    if (attrs) {
      const versionKey = options.attributeNamePrefix + "version";
      if (attrs[versionKey]) return attrs[versionKey];
    }
  }
  return "1.0";
}
function resolveTagName(name, isAttribute2, options, matcher, qNameValidator) {
  if (!options.sanitizeName) return name;
  if (qNameValidator(name)) return name;
  return options.sanitizeName(name, { isAttribute: isAttribute2, matcher: matcher.readOnly() });
}
function toXml(jArray, options) {
  let indentation = "";
  if (options.format) {
    indentation = EOL;
  }
  const stopNodeExpressions = [];
  if (options.stopNodes && Array.isArray(options.stopNodes)) {
    for (let i = 0; i < options.stopNodes.length; i++) {
      const node = options.stopNodes[i];
      if (typeof node === "string") {
        stopNodeExpressions.push(new Expression(node));
      } else if (node instanceof Expression) {
        stopNodeExpressions.push(node);
      }
    }
  }
  const xmlVersion = detectXmlVersionFromArray(jArray, options);
  const qNameValidator = createValidator("qName", { xmlVersion });
  const matcher = new Matcher();
  return arrToStr(jArray, options, indentation, matcher, stopNodeExpressions, qNameValidator);
}
function arrToStr(arr, options, indentation, matcher, stopNodeExpressions, qNameValidator) {
  let xmlStr = "";
  let isPreviousElementTag = false;
  if (options.maxNestedTags && matcher.getDepth() > options.maxNestedTags) {
    throw new Error("Maximum nested tags exceeded");
  }
  if (!Array.isArray(arr)) {
    if (arr !== void 0 && arr !== null) {
      let text = valToStr(arr);
      text = replaceEntitiesValue(text, options);
      return text;
    }
    return "";
  }
  for (let i = 0; i < arr.length; i++) {
    const tagObj = arr[i];
    const rawTagName = propName(tagObj);
    if (rawTagName === void 0) continue;
    const isSpecialName = rawTagName === options.textNodeName || rawTagName === options.cdataPropName || rawTagName === options.commentPropName || rawTagName[0] === "?";
    const tagName = isSpecialName ? rawTagName : resolveTagName(rawTagName, false, options, matcher, qNameValidator);
    const attrValues = extractAttributeValues(tagObj[":@"], options);
    matcher.push(tagName, attrValues);
    const isStopNode = checkStopNode(matcher, stopNodeExpressions);
    if (tagName === options.textNodeName) {
      let tagText = tagObj[rawTagName];
      if (!isStopNode) {
        tagText = options.tagValueProcessor(tagName, tagText);
        tagText = replaceEntitiesValue(tagText, options);
      }
      tagText = valToStr(tagText);
      if (isPreviousElementTag) {
        xmlStr += indentation;
      }
      xmlStr += tagText;
      isPreviousElementTag = false;
      matcher.pop();
      continue;
    } else if (tagName === options.cdataPropName) {
      if (isPreviousElementTag) {
        xmlStr += indentation;
      }
      const val = tagObj[rawTagName][0][options.textNodeName];
      const safeVal = safeCdata(val);
      xmlStr += `<![CDATA[${safeVal}]]>`;
      isPreviousElementTag = false;
      matcher.pop();
      continue;
    } else if (tagName === options.commentPropName) {
      const val = tagObj[rawTagName][0][options.textNodeName];
      const safeVal = safeComment(val);
      xmlStr += indentation + `<!--${safeVal}-->`;
      isPreviousElementTag = true;
      matcher.pop();
      continue;
    } else if (tagName[0] === "?") {
      const attStr2 = attr_to_str(tagObj[":@"], options, isStopNode, matcher, qNameValidator);
      const tempInd = tagName === "?xml" ? "" : indentation;
      xmlStr += tempInd + `<${tagName}${attStr2}?>`;
      isPreviousElementTag = true;
      matcher.pop();
      continue;
    }
    let newIdentation = indentation;
    if (newIdentation !== "") {
      newIdentation += options.indentBy;
    }
    const attStr = attr_to_str(tagObj[":@"], options, isStopNode, matcher, qNameValidator);
    const tagStart = indentation + `<${tagName}${attStr}`;
    let tagValue;
    if (isStopNode) {
      tagValue = getRawContent(tagObj[rawTagName], options);
    } else {
      tagValue = arrToStr(tagObj[rawTagName], options, newIdentation, matcher, stopNodeExpressions, qNameValidator);
    }
    if (options.unpairedTags.indexOf(tagName) !== -1) {
      if (options.suppressUnpairedNode) xmlStr += tagStart + ">";
      else xmlStr += tagStart + "/>";
    } else if ((!tagValue || tagValue.length === 0) && options.suppressEmptyNode) {
      xmlStr += tagStart + "/>";
    } else if (tagValue && tagValue.endsWith(">")) {
      xmlStr += tagStart + `>${tagValue}${indentation}</${tagName}>`;
    } else {
      xmlStr += tagStart + ">";
      if (tagValue && indentation !== "" && (tagValue.includes("/>") || tagValue.includes("</"))) {
        xmlStr += indentation + options.indentBy + tagValue + indentation;
      } else {
        xmlStr += tagValue;
      }
      xmlStr += `</${tagName}>`;
    }
    isPreviousElementTag = true;
    matcher.pop();
  }
  return xmlStr;
}
function extractAttributeValues(attrMap, options) {
  if (!attrMap || options.ignoreAttributes) return null;
  const attrValues = {};
  let hasAttrs = false;
  for (let attr in attrMap) {
    if (!Object.prototype.hasOwnProperty.call(attrMap, attr)) continue;
    const cleanAttrName = attr.startsWith(options.attributeNamePrefix) ? attr.substr(options.attributeNamePrefix.length) : attr;
    attrValues[cleanAttrName] = escapeAttribute(attrMap[attr]);
    hasAttrs = true;
  }
  return hasAttrs ? attrValues : null;
}
function getRawContent(arr, options) {
  if (!Array.isArray(arr)) {
    if (arr !== void 0 && arr !== null) {
      return valToStr(arr);
    }
    return "";
  }
  let content = "";
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i];
    const tagName = propName(item);
    if (tagName === options.textNodeName) {
      content += valToStr(item[tagName]);
    } else if (tagName === options.cdataPropName) {
      content += item[tagName][0][options.textNodeName];
    } else if (tagName === options.commentPropName) {
      content += item[tagName][0][options.textNodeName];
    } else if (tagName && tagName[0] === "?") {
      continue;
    } else if (tagName) {
      const attStr = attr_to_str_raw(item[":@"], options);
      const nestedContent = getRawContent(item[tagName], options);
      if (!nestedContent || nestedContent.length === 0) {
        content += `<${tagName}${attStr}/>`;
      } else {
        content += `<${tagName}${attStr}>${nestedContent}</${tagName}>`;
      }
    }
  }
  return content;
}
function attr_to_str_raw(attrMap, options) {
  let attrStr = "";
  if (attrMap && !options.ignoreAttributes) {
    for (let attr in attrMap) {
      if (!Object.prototype.hasOwnProperty.call(attrMap, attr)) continue;
      let attrVal = attrMap[attr];
      if (attrVal === true && options.suppressBooleanAttributes) {
        attrStr += ` ${attr.substr(options.attributeNamePrefix.length)}`;
      } else {
        attrStr += ` ${attr.substr(options.attributeNamePrefix.length)}="${escapeAttribute(attrVal)}"`;
      }
    }
  }
  return attrStr;
}
function propName(obj) {
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
    if (key !== ":@") return key;
  }
}
function attr_to_str(attrMap, options, isStopNode, matcher, qNameValidator) {
  let attrStr = "";
  if (attrMap && !options.ignoreAttributes) {
    for (let attr in attrMap) {
      if (!Object.prototype.hasOwnProperty.call(attrMap, attr)) continue;
      const cleanAttrName = attr.substr(options.attributeNamePrefix.length);
      const resolvedAttrName = isStopNode ? cleanAttrName : resolveTagName(cleanAttrName, true, options, matcher, qNameValidator);
      let attrVal;
      if (isStopNode) {
        attrVal = attrMap[attr];
      } else {
        attrVal = options.attributeValueProcessor(attr, attrMap[attr]);
        attrVal = replaceEntitiesValue(attrVal, options);
      }
      if (attrVal === true && options.suppressBooleanAttributes) {
        attrStr += ` ${resolvedAttrName}`;
      } else {
        attrStr += ` ${resolvedAttrName}="${escapeAttribute(attrVal)}"`;
      }
    }
  }
  return attrStr;
}
function checkStopNode(matcher, stopNodeExpressions) {
  if (!stopNodeExpressions || stopNodeExpressions.length === 0) return false;
  for (let i = 0; i < stopNodeExpressions.length; i++) {
    if (matcher.matches(stopNodeExpressions[i])) {
      return true;
    }
  }
  return false;
}
function replaceEntitiesValue(textValue, options) {
  if (textValue && textValue.length > 0 && options.processEntities) {
    for (let i = 0; i < options.entities.length; i++) {
      const entity = options.entities[i];
      textValue = textValue.replace(entity.regex, entity.val);
    }
  }
  return textValue;
}

// ../../node_modules/.pnpm/fast-xml-builder@1.3.1/node_modules/fast-xml-builder/src/ignoreAttributes.js
function getIgnoreAttributesFn(ignoreAttributes) {
  if (typeof ignoreAttributes === "function") {
    return ignoreAttributes;
  }
  if (Array.isArray(ignoreAttributes)) {
    return (attrName) => {
      for (const pattern of ignoreAttributes) {
        if (typeof pattern === "string" && attrName === pattern) {
          return true;
        }
        if (pattern instanceof RegExp && pattern.test(attrName)) {
          return true;
        }
      }
    };
  }
  return () => false;
}

// ../../node_modules/.pnpm/fast-xml-builder@1.3.1/node_modules/fast-xml-builder/src/fxb.js
var defaultOptions = {
  attributeNamePrefix: "@_",
  attributesGroupName: false,
  textNodeName: "#text",
  ignoreAttributes: true,
  cdataPropName: false,
  format: false,
  indentBy: "  ",
  suppressEmptyNode: false,
  suppressUnpairedNode: true,
  suppressBooleanAttributes: true,
  tagValueProcessor: function(key, a) {
    return a;
  },
  attributeValueProcessor: function(attrName, a) {
    return a;
  },
  preserveOrder: false,
  commentPropName: false,
  unpairedTags: [],
  entities: [
    { regex: new RegExp("&", "g"), val: "&amp;" },
    //it must be on top
    { regex: new RegExp(">", "g"), val: "&gt;" },
    { regex: new RegExp("<", "g"), val: "&lt;" },
    { regex: new RegExp("'", "g"), val: "&apos;" },
    { regex: new RegExp('"', "g"), val: "&quot;" }
  ],
  processEntities: true,
  stopNodes: [],
  // transformTagName: false,
  // transformAttributeName: false,
  oneListGroup: false,
  maxNestedTags: 100,
  jPath: true,
  // When true, callbacks receive string jPath; when false, receive Matcher instance
  sanitizeName: false
  // false = allow all names as-is (default, backward-compatible).
  // Set to a function (name, { isAttribute, matcher }) => string to
  // validate/sanitize tag and attribute names. Throw inside the function
  // to reject an invalid name.
};
function Builder(options) {
  this.options = Object.assign({}, defaultOptions, options);
  if (this.options.stopNodes && Array.isArray(this.options.stopNodes)) {
    this.options.stopNodes = this.options.stopNodes.map((node) => {
      if (typeof node === "string" && node.startsWith("*.")) {
        return ".." + node.substring(2);
      }
      return node;
    });
  }
  this.stopNodeExpressions = [];
  if (this.options.stopNodes && Array.isArray(this.options.stopNodes)) {
    for (let i = 0; i < this.options.stopNodes.length; i++) {
      const node = this.options.stopNodes[i];
      if (typeof node === "string") {
        this.stopNodeExpressions.push(new Expression(node));
      } else if (node instanceof Expression) {
        this.stopNodeExpressions.push(node);
      }
    }
  }
  if (this.options.ignoreAttributes === true || this.options.attributesGroupName) {
    this.isAttribute = function() {
      return false;
    };
  } else {
    this.ignoreAttributesFn = getIgnoreAttributesFn(this.options.ignoreAttributes);
    this.attrPrefixLen = this.options.attributeNamePrefix.length;
    this.isAttribute = isAttribute;
  }
  this.processTextOrObjNode = processTextOrObjNode;
  if (this.options.format) {
    this.indentate = indentate;
    this.tagEndChar = ">\n";
    this.newLine = "\n";
  } else {
    this.indentate = function() {
      return "";
    };
    this.tagEndChar = ">";
    this.newLine = "";
  }
}
function detectXmlVersionFromObj(jObj, options) {
  const decl = jObj["?xml"];
  if (decl && typeof decl === "object") {
    if (options.attributesGroupName && decl[options.attributesGroupName]) {
      const v2 = decl[options.attributesGroupName][options.attributeNamePrefix + "version"];
      if (v2) return v2;
    }
    const v = decl[options.attributeNamePrefix + "version"];
    if (v) return v;
  }
  return "1.0";
}
function resolveTagName2(name, isAttribute2, options, matcher, qNameValidator) {
  if (!options.sanitizeName) return name;
  if (qNameValidator(name)) return name;
  return options.sanitizeName(name, { isAttribute: isAttribute2, matcher: matcher.readOnly() });
}
Builder.prototype.build = function(jObj) {
  if (this.options.preserveOrder) {
    return toXml(jObj, this.options);
  } else {
    if (Array.isArray(jObj) && this.options.arrayNodeName && this.options.arrayNodeName.length > 1) {
      jObj = {
        [this.options.arrayNodeName]: jObj
      };
    }
    const matcher = new Matcher();
    const xmlVersion = detectXmlVersionFromObj(jObj, this.options);
    const qNameValidator = createValidator("qName", { xmlVersion });
    return this.j2x(jObj, 0, matcher, qNameValidator).val;
  }
};
Builder.prototype.j2x = function(jObj, level, matcher, qNameValidator) {
  let attrStr = "";
  let val = "";
  if (this.options.maxNestedTags && matcher.getDepth() >= this.options.maxNestedTags) {
    throw new Error("Maximum nested tags exceeded");
  }
  const jPath = this.options.jPath ? matcher.toString() : matcher;
  const isCurrentStopNode = this.checkStopNode(matcher);
  for (let key in jObj) {
    if (!Object.prototype.hasOwnProperty.call(jObj, key)) continue;
    const isSpecialKey = key === this.options.textNodeName || key === this.options.cdataPropName || key === this.options.commentPropName || this.options.attributesGroupName && key === this.options.attributesGroupName || this.isAttribute(key) || key[0] === "?";
    const resolvedKey = isSpecialKey ? key : resolveTagName2(key, false, this.options, matcher, qNameValidator);
    if (typeof jObj[key] === "undefined") {
      if (this.isAttribute(key)) {
        val += "";
      }
    } else if (jObj[key] === null) {
      if (this.isAttribute(key)) {
        val += "";
      } else if (resolvedKey === this.options.cdataPropName || resolvedKey === this.options.commentPropName) {
        val += "";
      } else if (resolvedKey[0] === "?") {
        val += this.indentate(level) + "<" + resolvedKey + "?" + this.tagEndChar;
      } else {
        val += this.indentate(level) + "<" + resolvedKey + "/" + this.tagEndChar;
      }
    } else if (jObj[key] instanceof Date) {
      val += this.buildTextValNode(jObj[key], resolvedKey, "", level, matcher);
    } else if (typeof jObj[key] !== "object") {
      const attr = this.isAttribute(key);
      if (attr && !this.ignoreAttributesFn(attr, jPath)) {
        const resolvedAttr = resolveTagName2(attr, true, this.options, matcher, qNameValidator);
        attrStr += this.buildAttrPairStr(resolvedAttr, valToStr(jObj[key]), isCurrentStopNode);
      } else if (!attr) {
        if (key === this.options.textNodeName) {
          let newval = this.options.tagValueProcessor(key, valToStr(jObj[key]));
          val += this.replaceEntitiesValue(newval);
        } else {
          matcher.push(resolvedKey);
          const isStopNode = this.checkStopNode(matcher);
          matcher.pop();
          if (isStopNode) {
            const textValue = valToStr(jObj[key]);
            if (textValue === "") {
              val += this.indentate(level) + "<" + resolvedKey + this.closeTag(resolvedKey) + this.tagEndChar;
            } else {
              val += this.indentate(level) + "<" + resolvedKey + ">" + textValue + "</" + resolvedKey + this.tagEndChar;
            }
          } else {
            val += this.buildTextValNode(jObj[key], resolvedKey, "", level, matcher);
          }
        }
      }
    } else if (Array.isArray(jObj[key])) {
      const arrLen = jObj[key].length;
      let listTagVal = "";
      let listTagAttr = "";
      for (let j = 0; j < arrLen; j++) {
        const item = jObj[key][j];
        if (typeof item === "undefined") {
        } else if (item === null) {
          if (resolvedKey[0] === "?") val += this.indentate(level) + "<" + resolvedKey + "?" + this.tagEndChar;
          else val += this.indentate(level) + "<" + resolvedKey + "/" + this.tagEndChar;
        } else if (typeof item === "object") {
          if (this.options.oneListGroup) {
            matcher.push(resolvedKey);
            const result = this.j2x(item, level + 1, matcher, qNameValidator);
            matcher.pop();
            listTagVal += result.val;
            if (this.options.attributesGroupName && item.hasOwnProperty(this.options.attributesGroupName)) {
              listTagAttr += result.attrStr;
            }
          } else {
            listTagVal += this.processTextOrObjNode(item, resolvedKey, level, matcher, qNameValidator);
          }
        } else {
          if (this.options.oneListGroup) {
            let textValue = this.options.tagValueProcessor(resolvedKey, item);
            textValue = this.replaceEntitiesValue(textValue);
            textValue = valToStr(textValue);
            listTagVal += textValue;
          } else {
            matcher.push(resolvedKey);
            const isStopNode = this.checkStopNode(matcher);
            matcher.pop();
            if (isStopNode) {
              const textValue = valToStr(item);
              if (textValue === "") {
                listTagVal += this.indentate(level) + "<" + resolvedKey + this.closeTag(resolvedKey) + this.tagEndChar;
              } else {
                listTagVal += this.indentate(level) + "<" + resolvedKey + ">" + textValue + "</" + resolvedKey + this.tagEndChar;
              }
            } else {
              listTagVal += this.buildTextValNode(item, resolvedKey, "", level, matcher);
            }
          }
        }
      }
      if (this.options.oneListGroup) {
        listTagVal = this.buildObjectNode(listTagVal, resolvedKey, listTagAttr, level);
      }
      val += listTagVal;
    } else {
      if (this.options.attributesGroupName && key === this.options.attributesGroupName) {
        const Ks = Object.keys(jObj[key]);
        const L = Ks.length;
        for (let j = 0; j < L; j++) {
          const resolvedAttr = resolveTagName2(Ks[j], true, this.options, matcher, qNameValidator);
          attrStr += this.buildAttrPairStr(resolvedAttr, valToStr(jObj[key][Ks[j]]), isCurrentStopNode);
        }
      } else {
        val += this.processTextOrObjNode(jObj[key], resolvedKey, level, matcher, qNameValidator);
      }
    }
  }
  return { attrStr, val };
};
Builder.prototype.buildAttrPairStr = function(attrName, val, isStopNode) {
  if (!isStopNode) {
    val = this.options.attributeValueProcessor(attrName, valToStr(val));
    val = this.replaceEntitiesValue(val);
  }
  if (this.options.suppressBooleanAttributes && val === "true") {
    return " " + attrName;
  } else return " " + attrName + '="' + escapeAttribute(val) + '"';
};
function processTextOrObjNode(object, key, level, matcher, qNameValidator) {
  const attrValues = this.extractAttributes(object);
  matcher.push(key, attrValues);
  const isStopNode = this.checkStopNode(matcher);
  if (isStopNode) {
    const rawContent = this.buildRawContent(object);
    const attrStr = this.buildAttributesForStopNode(object);
    matcher.pop();
    return this.buildObjectNode(rawContent, key, attrStr, level);
  }
  const result = this.j2x(object, level + 1, matcher, qNameValidator);
  matcher.pop();
  if (key[0] === "?") {
    return this.buildTextValNode("", key, result.attrStr, level, matcher);
  } else if (object[this.options.textNodeName] !== void 0 && Object.keys(object).length === 1) {
    return this.buildTextValNode(object[this.options.textNodeName], key, result.attrStr, level, matcher);
  } else {
    return this.buildObjectNode(result.val, key, result.attrStr, level);
  }
}
Builder.prototype.extractAttributes = function(obj) {
  if (!obj || typeof obj !== "object") return null;
  const attrValues = {};
  let hasAttrs = false;
  if (this.options.attributesGroupName && obj[this.options.attributesGroupName]) {
    const attrGroup = obj[this.options.attributesGroupName];
    for (let attrKey in attrGroup) {
      if (!Object.prototype.hasOwnProperty.call(attrGroup, attrKey)) continue;
      const cleanKey = attrKey.startsWith(this.options.attributeNamePrefix) ? attrKey.substring(this.options.attributeNamePrefix.length) : attrKey;
      attrValues[cleanKey] = escapeAttribute(attrGroup[attrKey]);
      hasAttrs = true;
    }
  } else {
    for (let key in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
      const attr = this.isAttribute(key);
      if (attr) {
        attrValues[attr] = escapeAttribute(obj[key]);
        hasAttrs = true;
      }
    }
  }
  return hasAttrs ? attrValues : null;
};
Builder.prototype.buildRawContent = function(obj) {
  if (typeof obj === "string") {
    return obj;
  }
  if (typeof obj !== "object" || obj === null) {
    return String(obj);
  }
  if (obj[this.options.textNodeName] !== void 0) {
    return obj[this.options.textNodeName];
  }
  let content = "";
  for (let key in obj) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
    if (this.isAttribute(key)) continue;
    if (this.options.attributesGroupName && key === this.options.attributesGroupName) continue;
    const value = obj[key];
    if (key === this.options.textNodeName) {
      content += value;
    } else if (Array.isArray(value)) {
      for (let item of value) {
        if (typeof item === "string" || typeof item === "number") {
          content += `<${key}>${item}</${key}>`;
        } else if (typeof item === "object" && item !== null) {
          const nestedContent = this.buildRawContent(item);
          const nestedAttrs = this.buildAttributesForStopNode(item);
          if (nestedContent === "") {
            content += `<${key}${nestedAttrs}/>`;
          } else {
            content += `<${key}${nestedAttrs}>${nestedContent}</${key}>`;
          }
        }
      }
    } else if (typeof value === "object" && value !== null) {
      const nestedContent = this.buildRawContent(value);
      const nestedAttrs = this.buildAttributesForStopNode(value);
      if (nestedContent === "") {
        content += `<${key}${nestedAttrs}/>`;
      } else {
        content += `<${key}${nestedAttrs}>${nestedContent}</${key}>`;
      }
    } else {
      content += `<${key}>${value}</${key}>`;
    }
  }
  return content;
};
Builder.prototype.buildAttributesForStopNode = function(obj) {
  if (!obj || typeof obj !== "object") return "";
  let attrStr = "";
  if (this.options.attributesGroupName && obj[this.options.attributesGroupName]) {
    const attrGroup = obj[this.options.attributesGroupName];
    for (let attrKey in attrGroup) {
      if (!Object.prototype.hasOwnProperty.call(attrGroup, attrKey)) continue;
      const cleanKey = attrKey.startsWith(this.options.attributeNamePrefix) ? attrKey.substring(this.options.attributeNamePrefix.length) : attrKey;
      const val = attrGroup[attrKey];
      if (val === true && this.options.suppressBooleanAttributes) {
        attrStr += " " + cleanKey;
      } else {
        attrStr += " " + cleanKey + '="' + escapeAttribute(val) + '"';
      }
    }
  } else {
    for (let key in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
      const attr = this.isAttribute(key);
      if (attr) {
        const val = obj[key];
        if (val === true && this.options.suppressBooleanAttributes) {
          attrStr += " " + attr;
        } else {
          attrStr += " " + attr + '="' + escapeAttribute(val) + '"';
        }
      }
    }
  }
  return attrStr;
};
Builder.prototype.buildObjectNode = function(val, key, attrStr, level) {
  if (val === "") {
    if (key[0] === "?") return this.indentate(level) + "<" + key + attrStr + "?" + this.tagEndChar;
    else {
      return this.indentate(level) + "<" + key + attrStr + this.closeTag(key) + this.tagEndChar;
    }
  } else if (key[0] === "?") {
    return this.indentate(level) + "<" + key + attrStr + "?" + this.tagEndChar;
  } else {
    let tagEndExp = "</" + key + this.tagEndChar;
    let piClosingChar = "";
    if (key[0] === "?") {
      piClosingChar = "?";
      tagEndExp = "";
    }
    if ((attrStr || attrStr === "") && val.indexOf("<") === -1) {
      return this.indentate(level) + "<" + key + attrStr + piClosingChar + ">" + val + tagEndExp;
    } else if (this.options.commentPropName !== false && key === this.options.commentPropName && piClosingChar.length === 0) {
      return this.indentate(level) + `<!--${safeComment(val)}-->` + this.newLine;
    } else {
      return this.indentate(level) + "<" + key + attrStr + piClosingChar + this.tagEndChar + val + this.indentate(level) + tagEndExp;
    }
  }
};
Builder.prototype.closeTag = function(key) {
  let closeTag = "";
  if (this.options.unpairedTags.indexOf(key) !== -1) {
    if (!this.options.suppressUnpairedNode) closeTag = "/";
  } else if (this.options.suppressEmptyNode) {
    closeTag = "/";
  } else {
    closeTag = `></${key}`;
  }
  return closeTag;
};
Builder.prototype.checkStopNode = function(matcher) {
  if (!this.stopNodeExpressions || this.stopNodeExpressions.length === 0) return false;
  for (let i = 0; i < this.stopNodeExpressions.length; i++) {
    if (matcher.matches(this.stopNodeExpressions[i])) {
      return true;
    }
  }
  return false;
};
Builder.prototype.buildTextValNode = function(val, key, attrStr, level, matcher) {
  if (this.options.cdataPropName !== false && key === this.options.cdataPropName) {
    const safeVal = safeCdata(val);
    return this.indentate(level) + `<![CDATA[${safeVal}]]>` + this.newLine;
  } else if (this.options.commentPropName !== false && key === this.options.commentPropName) {
    const safeVal = safeComment(val);
    return this.indentate(level) + `<!--${safeVal}-->` + this.newLine;
  } else if (key[0] === "?") {
    return this.indentate(level) + "<" + key + attrStr + "?" + this.tagEndChar;
  } else {
    let textValue = this.options.tagValueProcessor(key, val);
    textValue = this.replaceEntitiesValue(textValue);
    textValue = valToStr(textValue);
    if (textValue === "") {
      return this.indentate(level) + "<" + key + attrStr + this.closeTag(key) + this.tagEndChar;
    } else {
      return this.indentate(level) + "<" + key + attrStr + ">" + textValue + "</" + key + this.tagEndChar;
    }
  }
};
Builder.prototype.replaceEntitiesValue = function(textValue) {
  if (textValue && textValue.length > 0 && this.options.processEntities) {
    for (let i = 0; i < this.options.entities.length; i++) {
      const entity = this.options.entities[i];
      textValue = textValue.replace(entity.regex, entity.val);
    }
  }
  return textValue;
};
function indentate(level) {
  return this.options.indentBy.repeat(level);
}
function isAttribute(name) {
  if (name.startsWith(this.options.attributeNamePrefix) && name !== this.options.textNodeName) {
    return name.substr(this.attrPrefixLen);
  } else {
    return false;
  }
}

// ../../node_modules/.pnpm/fast-xml-parser@5.12.0/node_modules/fast-xml-parser/src/xmlbuilder/json2xml.js
var json2xml_default = Builder;

// ../ema/dist/input-batcher.js
var xmlBuilder = new json2xml_default({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  suppressBooleanAttributes: false,
  format: true,
  indentBy: "  ",
  suppressEmptyNode: false
});

// ../ema/dist/media-scratchpad.js
import { execFile } from "node:child_process";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
import { promisify } from "node:util";

// ../ema/dist/activities/net-guard.js
var MAX_FEED_RESPONSE_BYTES = 512 * 1024;

// ../ema/dist/senses/silk.js
var QQ_VOICE_MAX_BYTES = 5 * 1024 * 1024;
var MAX_SILK_DURATION_SEC = 60;
var MAX_SILK_DURATION_MS = MAX_SILK_DURATION_SEC * 1e3;

// ../ema/dist/senses/minimax-tts.js
var MAX_RAW_SANITIZE_BYTES = 16 * 1024;
var MAX_API_KEY_FILE_BYTES = 16 * 1024;
var MAX_MINIMAX_RESPONSE_BYTES = 12 * 1024 * 1024;
var MAX_PCM_24K_HEX_CHARS = 24e3 * 2 * MAX_SILK_DURATION_SEC * 2;
var MAX_MP3_HEX_CHARS = QQ_VOICE_MAX_BYTES * 2;

// ../ema/dist/senses/stt.js
var MAX_STT_RESPONSE_BYTES = 256 * 1024;

// ../ema/dist/media-scratchpad.js
var execFileAsync = promisify(execFile);
var PYTHON_PIL_COMPRESS_SCRIPT = `
import json, sys
from PIL import Image, ImageOps
src, dst, max_dim, quality = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
with Image.open(src) as im:
    try:
        im.seek(0)
    except Exception:
        pass
    im = ImageOps.exif_transpose(im)
    ow, oh = im.size
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
    im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
    try:
        im.save(dst, format="WEBP", quality=quality, method=4)
        mime = "image/webp"
    except Exception:
        rgb = im.convert("RGB")
        rgb.save(dst, format="JPEG", quality=quality, optimize=True)
        mime = "image/jpeg"
print(json.dumps({"width": ow, "height": oh, "mime": mime}))
`.trim();

// ../ema/dist/worlds/sqlite-store.js
import { DatabaseSync as DatabaseSync3 } from "node:sqlite";

// ../ema/dist/worlds/penguin-channel-world.js
import { DatabaseSync as DatabaseSync4 } from "node:sqlite";

// ../ema/dist/minimal.js
function assertAgentIdentity(env = process.env) {
  const agentId = env.PENGUIN_AGENT_ID?.trim();
  if (!agentId) {
    throw new Error("refusing to dispatch without an agent identity; channel send would run as the server owner");
  }
  return agentId;
}

// ../ema/dist/worlds/bilibili/types.js
var BilibiliRateLimitError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "BilibiliRateLimitError";
  }
};
var BilibiliContentFilterError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "BilibiliContentFilterError";
  }
};

// ../ema/dist/worlds/bilibili/filter.js
var BILIBILI_LOCAL_PATH_REGEX = /(?:(?:~|\/(?:home|Users|root|etc|var|tmp|usr))\/(?:[a-zA-Z0-9_.\-\/]+)|[A-Za-z]:\\[a-zA-Z0-9_.\-\\]+|(?<![a-zA-Z0-9_])\.(?:vault\.toml|project_config\.toml|env(?:\.[a-zA-Z0-9_-]+)*|ssh\/id_[a-z0-9_]+)\b)/i;
var BILIBILI_LOCALHOST_REGEX = /(?:https?:\/\/(?:127\.0\.0\.1|localhost|0\.0\.0\.0|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(?::\d+)?(?:\/[^\s"'<>]*)?|\b(?:127\.0\.0\.1|localhost|0\.0\.0\.0|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(?::\d+)?\b)/i;
var BILIBILI_SECRETS_REGEX = /(?:\b(?:sk[-_][A-Za-z0-9_*-]{12,}|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b|SESSDATA=[A-Za-z0-9%_-]{16,}|bili_jct=[a-f0-9]{32}|\bBearer\s+[A-Za-z0-9._~+/=-]{16,}|\b(?:password|passwd|secret_key|client_secret)\s*[:=]\s*[^\s,;"']+)/i;
var BILIBILI_SYSTEM_MARKERS_REGEX = /(?:\[(?:turn_aborted|turn_retried|context_summary|user_steering|use_skills|request_error|developer_instructions|org_trigger)\]|<(?:app_data_dir|session_id|agent_id)>|\bsession-\d{4}-\d{2}-\d{2}-[a-zA-Z0-9_\-]+|\bcall:default_api:\w+)/i;
function checkBilibiliContentFilter(text, filterConfig, bannedWords = [], bannedWordAction = "reject") {
  let result = text;
  if (bannedWords.length > 0) {
    for (const banned of bannedWords) {
      if (!banned)
        continue;
      if (result.includes(banned)) {
        if (bannedWordAction === "mask") {
          const mask = "*".repeat(banned.length);
          result = result.split(banned).join(mask);
        } else {
          throw new BilibiliContentFilterError(`Refusing to dispatch Bilibili message containing prohibited word: "${banned}"`);
        }
      }
    }
  }
  if (filterConfig.enabled) {
    const checks = [
      {
        enabled: filterConfig.filterLocalPaths,
        type: "local file path",
        regex: BILIBILI_LOCAL_PATH_REGEX
      },
      {
        enabled: filterConfig.filterLocalhost,
        type: "localhost or private network address",
        regex: BILIBILI_LOCALHOST_REGEX
      },
      {
        enabled: filterConfig.filterSecrets,
        type: "credential, token, or secret",
        regex: BILIBILI_SECRETS_REGEX
      },
      {
        enabled: filterConfig.filterSystemMarkers,
        type: "harness system marker",
        regex: BILIBILI_SYSTEM_MARKERS_REGEX
      }
    ];
    for (const { enabled, type, regex } of checks) {
      if (!enabled)
        continue;
      const testRegex = new RegExp(regex.source, regex.flags);
      if (testRegex.test(result)) {
        if (filterConfig.action === "mask") {
          const replaceRegex = new RegExp(regex.source, regex.flags.includes("g") ? regex.flags : regex.flags + "g");
          result = result.replace(replaceRegex, "[redacted]");
        } else {
          throw new BilibiliContentFilterError(`Refusing to dispatch Bilibili message containing sensitive ${type}`);
        }
      }
    }
  }
  return result;
}

// ../ema/dist/worlds/bilibili/login.js
import fs2 from "node:fs";
import os2 from "node:os";
import path2 from "node:path";

// ../ema/dist/worlds/bilibili/cdp-browser.js
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
function resolveSystemChromeExecutablePath(explicitPath) {
  const candidates = [];
  if (explicitPath)
    candidates.push(explicitPath);
  for (const envKey of [
    "EMA_BROWSER_EXECUTABLE",
    "EMA_CHROME_PATH",
    "CHROME_EXECUTABLE_PATH",
    "PUPPETEER_EXECUTABLE_PATH"
  ]) {
    const val = process.env[envKey]?.trim();
    if (val)
      candidates.push(val);
  }
  const home = os.homedir();
  if (process.platform === "darwin") {
    candidates.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser", path.join(home, "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"), path.join(home, "Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"));
  } else if (process.platform === "win32") {
    const roots = [
      process.env.PROGRAMFILES,
      process.env["PROGRAMFILES(X86)"],
      process.env.LOCALAPPDATA
    ].filter((r) => Boolean(r));
    const rels = [
      "Google\\Chrome\\Application\\chrome.exe",
      "Microsoft\\Edge\\Application\\msedge.exe",
      "Chromium\\Application\\chrome.exe",
      "BraveSoftware\\Brave-Browser\\Application\\brave.exe"
    ];
    for (const root of roots) {
      for (const rel of rels) {
        candidates.push(path.join(root, rel));
      }
    }
  } else {
    candidates.push("/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge", "/usr/bin/microsoft-edge-stable", "/usr/bin/brave-browser", "/snap/bin/chromium");
  }
  for (const c of candidates) {
    try {
      if (c && fs.existsSync(c))
        return c;
    } catch {
    }
  }
  const pwCacheDirs = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.platform === "darwin" ? path.join(home, "Library", "Caches", "ms-playwright") : process.platform === "win32" ? path.join(process.env.LOCALAPPDATA || home, "ms-playwright") : path.join(home, ".cache", "ms-playwright")
  ].filter((d) => Boolean(d));
  for (const cacheDir of pwCacheDirs) {
    try {
      if (!fs.existsSync(cacheDir))
        continue;
      const entries = fs.readdirSync(cacheDir).filter((e) => e.startsWith("chromium-")).sort().reverse();
      for (const entry of entries) {
        const subPaths = process.platform === "darwin" ? [
          path.join(cacheDir, entry, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
          path.join(cacheDir, entry, "chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium")
        ] : process.platform === "win32" ? [path.join(cacheDir, entry, "chrome-win", "chrome.exe")] : [
          path.join(cacheDir, entry, "chrome-linux", "chrome"),
          path.join(cacheDir, entry, "chrome-linux64", "chrome")
        ];
        for (const sp of subPaths) {
          if (fs.existsSync(sp))
            return sp;
        }
      }
    } catch {
    }
  }
  return void 0;
}
function resolvePenguinBrowserConnection() {
  let baseUrl = (process.env.PENGUIN_API_URL || "").trim();
  let token = (process.env.PENGUIN_API_TOKEN || "").trim();
  const candidateRoots = [
    process.env.EMA_PENGUIN_DATA_ROOT,
    process.env.PENGUIN_HOME,
    path.join(os.homedir(), ".penguin")
  ].filter((p) => Boolean(p && p.trim()));
  for (const root of candidateRoots) {
    if (!baseUrl) {
      const lockPath = path.join(root, "server.lock");
      if (fs.existsSync(lockPath)) {
        try {
          const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
          if (lock?.port)
            baseUrl = `http://localhost:${lock.port}`;
        } catch {
        }
      }
    }
    if (!token) {
      const tokenPath = path.join(root, "api-token");
      if (fs.existsSync(tokenPath)) {
        try {
          token = fs.readFileSync(tokenPath, "utf8").trim();
        } catch {
        }
      }
    }
    if (baseUrl && token)
      break;
  }
  if (!baseUrl)
    return null;
  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    token
  };
}
async function probePenguinBuiltinBrowser(conn, fetchImpl = fetch) {
  const resolved = conn ?? resolvePenguinBrowserConnection();
  if (!resolved)
    return { available: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetchImpl(`${resolved.baseUrl}/api/builtin-browser/status`, {
      method: "GET",
      headers: {
        ...resolved.token ? { Authorization: `Bearer ${resolved.token}` } : {}
      },
      signal: controller.signal
    });
    if (!res.ok)
      return { available: false };
    const data = await res.json().catch(() => null);
    if (data?.available === true) {
      return { available: true, backend: data.backend, connection: resolved };
    }
    return { available: false };
  } catch {
    return { available: false };
  } finally {
    clearTimeout(timer);
  }
}
async function callFunctionViaCdp(transport, fn, arg) {
  if (typeof fn !== "function") {
    throw new TypeError("Browser page.evaluate() requires a function (raw string evaluation is disabled).");
  }
  const globalEval = await transport.cdp("Runtime.evaluate", {
    expression: "globalThis",
    returnByValue: false
  });
  const objectId = globalEval?.result?.objectId;
  if (!objectId) {
    throw new Error("CDP Runtime.evaluate(globalThis) did not return an objectId.");
  }
  const fnSource = Function.prototype.toString.call(fn);
  const functionDeclaration = `async function(...__emaArgs) { return await (${fnSource})(...__emaArgs); }`;
  const callRes = await transport.cdp("Runtime.callFunctionOn", {
    objectId,
    functionDeclaration,
    arguments: arg === void 0 ? [] : [{ value: arg }],
    awaitPromise: true,
    returnByValue: true
  });
  if (callRes?.exceptionDetails) {
    const msg = callRes.exceptionDetails.exception?.description || callRes.exceptionDetails.text || "CDP Runtime.callFunctionOn exception";
    throw new Error(msg);
  }
  return callRes?.result?.value;
}
function parseSelectorSpecs(rawSelector) {
  return rawSelector.split(",").map((s) => s.trim()).filter(Boolean).map((part) => {
    const m = part.match(/^(.*?):has-text\(\s*(['"])(.*?)\2\s*\)\s*$/);
    if (m) {
      return { css: m[1].trim() || "*", hasText: m[3] };
    }
    return { css: part, hasText: null };
  });
}
var DomLocator = class _DomLocator {
  page;
  selector;
  firstOnly;
  specs;
  constructor(page, selector, firstOnly = false) {
    this.page = page;
    this.selector = selector;
    this.firstOnly = firstOnly;
    this.specs = parseSelectorSpecs(selector);
  }
  first() {
    return new _DomLocator(this.page, this.selector, true);
  }
  async count() {
    const n = await this.page.evaluate(({ specs, firstOnly }) => {
      const seen = /* @__PURE__ */ new Set();
      for (const spec of specs) {
        let nodes = [];
        try {
          nodes = Array.from(document.querySelectorAll(spec.css));
        } catch {
          continue;
        }
        for (const el of nodes) {
          if (spec.hasText !== null) {
            const txt = el.innerText || el.textContent || "";
            if (!txt.includes(spec.hasText))
              continue;
          }
          seen.add(el);
        }
      }
      return firstOnly ? seen.size > 0 ? 1 : 0 : seen.size;
    }, { specs: this.specs, firstOnly: this.firstOnly });
    return Number(n) || 0;
  }
  async queryFirstMetrics(mode) {
    return this.page.evaluate(({ specs, queryMode }) => {
      let el = null;
      outer: for (const spec of specs) {
        let nodes = [];
        try {
          nodes = Array.from(document.querySelectorAll(spec.css));
        } catch {
          continue;
        }
        for (const node of nodes) {
          if (spec.hasText !== null) {
            const txt = node.innerText || node.textContent || "";
            if (!txt.includes(spec.hasText))
              continue;
          }
          el = node;
          break outer;
        }
      }
      if (!el)
        return null;
      if (queryMode === "click" || queryMode === "clip") {
        el.scrollIntoView({ block: "center", inline: "center" });
      }
      const st = window.getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const visible = st.display !== "none" && st.visibility !== "hidden" && Number(st.opacity || "1") > 0 && r.width > 0 && r.height > 0;
      if (queryMode === "click") {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
      if (queryMode === "clip") {
        if (r.width <= 0 || r.height <= 0)
          return null;
        return {
          x: Math.max(0, r.left + window.scrollX),
          y: Math.max(0, r.top + window.scrollY),
          width: r.width,
          height: r.height
        };
      }
      return { visible, x: r.x, y: r.y, width: r.width, height: r.height };
    }, { specs: this.specs, queryMode: mode });
  }
  async isVisible(opts) {
    const deadline = Date.now() + Math.max(0, opts?.timeout ?? 0);
    for (; ; ) {
      const rect = await this.queryFirstMetrics("rect").catch(() => null);
      if (rect?.visible)
        return true;
      if (Date.now() >= deadline)
        return false;
      await this.page.waitForTimeout(150);
    }
  }
  async waitFor(opts) {
    const state = opts?.state ?? "visible";
    const deadline = Date.now() + (opts?.timeout ?? 15e3);
    while (Date.now() < deadline) {
      const rect = await this.queryFirstMetrics("rect").catch(() => null);
      if (rect && (state === "attached" || rect.visible))
        return;
      await this.page.waitForTimeout(150);
    }
    throw new Error(`Timed out waiting for selector "${this.selector}" (${state})`);
  }
  async click() {
    if (!this.selector.includes(":has-text(") && this.page.transport.clickSelector) {
      const handled = await this.page.transport.clickSelector(this.selector).catch(() => false);
      if (handled)
        return;
    }
    const pt = await this.queryFirstMetrics("click");
    if (!pt) {
      throw new Error(`Cannot click selector "${this.selector}": element not found`);
    }
    await this.page.transport.clickPoint(pt.x, pt.y);
  }
  async screenshot(opts) {
    const clip = await this.queryFirstMetrics("clip");
    if (!clip || typeof clip.width !== "number" || typeof clip.height !== "number") {
      throw new Error(`Cannot screenshot selector "${this.selector}": element not visible`);
    }
    return this.page.screenshot({
      type: opts?.type,
      quality: opts?.quality,
      clip: { x: clip.x, y: clip.y, width: clip.width, height: clip.height, scale: 1 }
    });
  }
};
var UnifiedBrowserPage = class {
  transport;
  keyboard = {
    type: async (text) => {
      await this.transport.typeText(text);
    },
    press: async (keySpec) => {
      const parts = keySpec.split("+");
      const mainKey = parts[parts.length - 1] || keySpec;
      let modifiers = 0;
      for (const mod of parts.slice(0, -1)) {
        const m = mod.toLowerCase();
        if (m === "alt")
          modifiers |= 1;
        else if (m === "control" || m === "ctrl")
          modifiers |= 2;
        else if (m === "meta" || m === "cmd")
          modifiers |= 4;
        else if (m === "shift")
          modifiers |= 8;
      }
      if (modifiers === 2 && mainKey.toLowerCase() === "a") {
        await this.evaluate(() => document.execCommand("selectAll")).catch(() => {
        });
        return;
      }
      const keyMap = {
        Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
        Tab: { key: "Tab", code: "Tab", vk: 9 },
        Enter: { key: "Enter", code: "Enter", vk: 13 },
        Escape: { key: "Escape", code: "Escape", vk: 27 },
        Delete: { key: "Delete", code: "Delete", vk: 46 }
      };
      const info = keyMap[mainKey] ?? {
        key: mainKey,
        code: mainKey.length === 1 ? `Key${mainKey.toUpperCase()}` : mainKey,
        vk: mainKey.length === 1 ? mainKey.toUpperCase().charCodeAt(0) : 0
      };
      await this.transport.cdp("Input.dispatchKeyEvent", {
        type: "keyDown",
        modifiers,
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk
      });
      await this.transport.cdp("Input.dispatchKeyEvent", {
        type: "keyUp",
        modifiers,
        key: info.key,
        code: info.code,
        windowsVirtualKeyCode: info.vk,
        nativeVirtualKeyCode: info.vk
      });
    }
  };
  constructor(transport) {
    this.transport = transport;
  }
  on(event, handler) {
    if (event === "response" && this.transport.onResponse) {
      this.transport.onResponse(handler);
    }
  }
  async setExtraHTTPHeaders(headers) {
    await this.transport.cdp("Network.setExtraHTTPHeaders", { headers }).catch(() => {
    });
  }
  async goto(url, opts) {
    await this.transport.navigate(url, opts);
  }
  async evaluate(fn, arg) {
    return callFunctionViaCdp(this.transport, fn, arg);
  }
  locator(selector) {
    return new DomLocator(this, selector, false);
  }
  async waitForSelector(selector, opts) {
    await this.locator(selector).waitFor(opts);
  }
  async screenshot(opts) {
    const wantsCdp = opts?.type === "jpeg" || Boolean(opts?.clip) || !this.transport.captureNativeScreenshot;
    if (wantsCdp) {
      try {
        const format = opts?.type === "jpeg" ? "jpeg" : "png";
        const params = { format };
        if (format === "jpeg" && typeof opts?.quality === "number") {
          params.quality = opts.quality;
        }
        if (opts?.clip) {
          params.clip = opts.clip;
        }
        const res = await this.transport.cdp("Page.captureScreenshot", params);
        if (res?.data)
          return Buffer.from(res.data, "base64");
      } catch (err) {
        if (!this.transport.captureNativeScreenshot)
          throw err;
      }
    }
    return this.transport.captureNativeScreenshot();
  }
  waitForTimeout(ms) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }
  close() {
    return this.transport.close();
  }
};
function normalizeCookies(cookies) {
  return cookies.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path || "/",
    ...c.url ? { url: c.url } : {},
    ...typeof c.expires === "number" ? { expires: c.expires } : {},
    ...typeof c.httpOnly === "boolean" ? { httpOnly: c.httpOnly } : {},
    ...typeof c.secure === "boolean" ? { secure: c.secure } : {},
    ...c.sameSite ? { sameSite: c.sameSite } : {}
  }));
}
var PenguinBrowserTransport = class {
  conn;
  tabId;
  fetchImpl;
  closed = false;
  constructor(conn, tabId, fetchImpl = fetch) {
    this.conn = conn;
    this.tabId = tabId;
    this.fetchImpl = fetchImpl;
  }
  async api(method, subPath, body) {
    const res = await this.fetchImpl(`${this.conn.baseUrl}/api/builtin-browser${subPath}`, {
      method,
      headers: {
        ...this.conn.token ? { Authorization: `Bearer ${this.conn.token}` } : {},
        ...body !== void 0 ? { "Content-Type": "application/json" } : {}
      },
      ...body !== void 0 ? { body: JSON.stringify(body) } : {}
    });
    if (res.status === 204)
      return void 0;
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!res.ok) {
      const msg = json?.error?.message || json?.message || text || `HTTP ${res.status}`;
      throw new Error(`[PenguinBrowser] ${method} ${subPath} failed (${res.status}): ${msg}`);
    }
    return json;
  }
  async cdp(method, params) {
    const res = await this.api("POST", `/tabs/${this.tabId}/cdp`, {
      method,
      ...params !== void 0 ? { params } : {}
    });
    return res?.result;
  }
  async navigate(url, opts) {
    await this.api("POST", `/tabs/${this.tabId}/navigate`, { url });
    if (opts?.waitUntil === "networkidle") {
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  async clickSelector(selector) {
    await this.api("POST", `/tabs/${this.tabId}/click`, { selector, index: 0 });
    return true;
  }
  async clickPoint(x, y) {
    await this.api("POST", `/tabs/${this.tabId}/click`, { x, y });
  }
  async typeText(text) {
    await this.api("POST", `/tabs/${this.tabId}/type`, { text });
  }
  async captureNativeScreenshot() {
    const shot = await this.api("POST", `/tabs/${this.tabId}/screenshot`, {});
    return Buffer.from(shot.data, "base64");
  }
  async close() {
    if (this.closed)
      return;
    this.closed = true;
    await this.api("DELETE", `/tabs/${this.tabId}`).catch(() => {
    });
  }
};
var PenguinBrowserContext = class {
  conn;
  launchOpts;
  fetchImpl;
  openPages = [];
  closed = false;
  constructor(conn, launchOpts, fetchImpl = fetch) {
    this.conn = conn;
    this.launchOpts = launchOpts;
    this.fetchImpl = fetchImpl;
  }
  pages() {
    return [...this.openPages];
  }
  async newPage() {
    const res = await this.fetchImpl(`${this.conn.baseUrl}/api/builtin-browser/tabs`, {
      method: "POST",
      headers: {
        ...this.conn.token ? { Authorization: `Bearer ${this.conn.token}` } : {},
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ url: "about:blank", activate: false })
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      throw new Error(`[PenguinBrowser] Failed to open tab (${res.status}): ${txt}`);
    }
    const data = await res.json();
    if (typeof data?.tab?.id !== "number") {
      throw new Error("[PenguinBrowser] POST /tabs returned no tab id");
    }
    const transport = new PenguinBrowserTransport(this.conn, data.tab.id, this.fetchImpl);
    if (this.launchOpts.viewport) {
      await transport.api("POST", `/tabs/${transport.tabId}/viewport`, {
        width: this.launchOpts.viewport.width,
        height: this.launchOpts.viewport.height
      }).catch(() => {
      });
    }
    const page = new UnifiedBrowserPage(transport);
    this.openPages.push(page);
    return page;
  }
  /**
   * Uses `Network.getAllCookies` (NOT `Storage.getCookies`, which PenguinHarness's
   * `builtin` backend explicitly refuses with HTTP 403 `cdp_refused`).
   * On `chrome` / `hub` backends where cookie CDP is refused by design, returns `[]` cleanly.
   */
  async cookies() {
    const page = this.openPages[0];
    if (!page)
      return [];
    const res = await page.transport.cdp("Network.getAllCookies").catch(() => ({ cookies: [] }));
    return Array.isArray(res?.cookies) ? res.cookies : [];
  }
  async addCookies(cookies) {
    const page = this.openPages[0];
    if (!page || !Array.isArray(cookies) || cookies.length === 0)
      return;
    await page.transport.cdp("Network.setCookies", { cookies: normalizeCookies(cookies) }).catch(() => {
    });
  }
  async storageState(opts) {
    const cookies = await this.cookies();
    const state = { cookies, origins: [] };
    if (opts?.path) {
      fs.mkdirSync(path.dirname(opts.path), { recursive: true });
      fs.writeFileSync(opts.path, JSON.stringify(state, null, 2), "utf8");
    }
    return state;
  }
  async close() {
    if (this.closed)
      return;
    this.closed = true;
    for (const p of this.openPages.splice(0)) {
      await p.close().catch(() => {
      });
    }
  }
};
function createPenguinBuiltinBrowserLauncher(conn, fetchImpl = fetch) {
  return {
    async launchPersistentContext(_userDataDir, options = {}) {
      const ctx = new PenguinBrowserContext(conn, options, fetchImpl);
      await ctx.newPage();
      return ctx;
    },
    async launch(options = {}) {
      let activeCtx = null;
      return {
        async newContext(ctxOpts = {}) {
          activeCtx = new PenguinBrowserContext(conn, { ...options, ...ctxOpts }, fetchImpl);
          await activeCtx.newPage();
          return activeCtx;
        },
        async close() {
          if (activeCtx) {
            await activeCtx.close();
            activeCtx = null;
          }
        }
      };
    }
  };
}
var CdpConnection = class _CdpConnection {
  ws;
  nextId = 1;
  pending = /* @__PURE__ */ new Map();
  eventListeners = /* @__PURE__ */ new Map();
  closed = false;
  constructor(ws) {
    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (typeof msg.id === "number") {
        const slot = this.pending.get(msg.id);
        if (slot) {
          this.pending.delete(msg.id);
          if (msg.error) {
            slot.reject(new Error(`CDP error (${msg.error.code ?? "?"}): ${msg.error.message ?? "unknown"}`));
          } else {
            slot.resolve(msg.result);
          }
        }
        return;
      }
      if (typeof msg.method === "string") {
        const set = this.eventListeners.get(msg.method);
        if (set) {
          for (const fn of [...set]) {
            try {
              fn(msg.params, msg.sessionId);
            } catch {
            }
          }
        }
      }
    });
    const onClose = () => {
      this.closed = true;
      for (const [, slot] of this.pending) {
        slot.reject(new Error("CDP WebSocket closed"));
      }
      this.pending.clear();
    };
    ws.addEventListener("close", onClose);
    ws.addEventListener("error", onClose);
  }
  static connect(wsUrl, timeoutMs = 1e4) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
        }
        reject(new Error(`Timed out connecting to Chrome DevTools WebSocket (${timeoutMs}ms)`));
      }, timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(new _CdpConnection(ws));
      }, { once: true });
      ws.addEventListener("error", (ev) => {
        clearTimeout(timer);
        reject(new Error(`Failed to connect to Chrome DevTools WebSocket: ${String(ev)}`));
      }, { once: true });
    });
  }
  send(method, params, sessionId) {
    if (this.closed)
      return Promise.reject(new Error("CDP connection is closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const payload = { id, method };
      if (params !== void 0)
        payload.params = params;
      if (sessionId)
        payload.sessionId = sessionId;
      try {
        this.ws.send(JSON.stringify(payload));
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }
  on(method, handler) {
    let set = this.eventListeners.get(method);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      this.eventListeners.set(method, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }
  close() {
    this.closed = true;
    try {
      this.ws.close();
    } catch {
    }
  }
};
var NativeCdpTransport = class {
  conn;
  targetId;
  sessionId;
  responseHandlers = /* @__PURE__ */ new Set();
  requestMeta = /* @__PURE__ */ new Map();
  unsubs = [];
  domLoadedWaiters = /* @__PURE__ */ new Set();
  loadWaiters = /* @__PURE__ */ new Set();
  constructor(conn, targetId, sessionId) {
    this.conn = conn;
    this.targetId = targetId;
    this.sessionId = sessionId;
    this.unsubs.push(conn.on("Page.domContentEventFired", (_params, sid) => {
      if (sid !== this.sessionId)
        return;
      for (const fn of [...this.domLoadedWaiters]) {
        this.domLoadedWaiters.delete(fn);
        fn();
      }
    }));
    this.unsubs.push(conn.on("Page.loadEventFired", (_params, sid) => {
      if (sid !== this.sessionId)
        return;
      for (const fn of [...this.loadWaiters]) {
        this.loadWaiters.delete(fn);
        fn();
      }
    }));
    this.unsubs.push(conn.on("Network.responseReceived", (params, sid) => {
      if (sid !== this.sessionId)
        return;
      const reqId = String(params?.requestId || "");
      const url = String(params?.response?.url || "");
      const status = Number(params?.response?.status ?? 200);
      if (reqId)
        this.requestMeta.set(reqId, { url, status });
    }));
    this.unsubs.push(conn.on("Network.loadingFailed", (params, sid) => {
      if (sid !== this.sessionId)
        return;
      const reqId = String(params?.requestId || "");
      if (reqId)
        this.requestMeta.delete(reqId);
    }));
    this.unsubs.push(conn.on("Network.loadingFinished", (params, sid) => {
      if (sid !== this.sessionId)
        return;
      const reqId = String(params?.requestId || "");
      const meta = this.requestMeta.get(reqId);
      if (!meta)
        return;
      this.requestMeta.delete(reqId);
      if (this.responseHandlers.size === 0)
        return;
      let cachedBodyPromise = null;
      const loadBody = () => {
        if (!cachedBodyPromise) {
          cachedBodyPromise = this.cdp("Network.getResponseBody", { requestId: reqId }).then((res) => {
            if (!res?.body)
              return "";
            return res.base64Encoded ? Buffer.from(res.body, "base64").toString("utf8") : res.body;
          }).catch(() => "");
        }
        return cachedBodyPromise;
      };
      const eventObj = {
        url: () => meta.url,
        status: () => meta.status,
        text: () => loadBody(),
        json: async () => JSON.parse(await loadBody())
      };
      for (const h of [...this.responseHandlers]) {
        try {
          h(eventObj);
        } catch {
        }
      }
    }));
  }
  async init(opts) {
    await this.cdp("Page.enable");
    await this.cdp("Runtime.enable");
    await this.cdp("Network.enable");
    if (opts?.viewport) {
      await this.cdp("Emulation.setDeviceMetricsOverride", {
        width: opts.viewport.width,
        height: opts.viewport.height,
        deviceScaleFactor: 1,
        mobile: false
      }).catch(() => {
      });
    }
    if (opts?.userAgent || opts?.locale) {
      await this.cdp("Emulation.setUserAgentOverride", {
        userAgent: opts.userAgent || "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        acceptLanguage: opts.locale || "zh-CN,zh;q=0.9,en;q=0.8"
      }).catch(() => {
      });
    }
  }
  cdp(method, params) {
    return this.conn.send(method, params, this.sessionId);
  }
  onResponse(handler) {
    this.responseHandlers.add(handler);
  }
  async navigate(url, opts) {
    const waitUntil = opts?.waitUntil ?? "load";
    const timeoutMs = opts?.timeout ?? 3e4;
    let resolveWait;
    const waitPromise = new Promise((resolve) => {
      resolveWait = resolve;
    });
    const waiterSet = waitUntil === "domcontentloaded" ? this.domLoadedWaiters : waitUntil !== "commit" ? this.loadWaiters : null;
    waiterSet?.add(resolveWait);
    try {
      const nav = await this.cdp("Page.navigate", { url });
      if (nav?.errorText) {
        throw new Error(`Navigation failed (${nav.errorText}): ${url}`);
      }
      if (waitUntil === "commit")
        return;
      await Promise.race([
        waitPromise,
        new Promise((_resolve, reject) => setTimeout(() => reject(new Error(`Navigation timeout (${timeoutMs}ms): ${url}`)), timeoutMs))
      ]);
      if (waitUntil === "networkidle") {
        await new Promise((r) => setTimeout(r, 800));
      }
    } finally {
      waiterSet?.delete(resolveWait);
    }
  }
  async clickPoint(x, y) {
    await this.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await this.cdp("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x,
      y,
      button: "left",
      clickCount: 1
    });
    await this.cdp("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x,
      y,
      button: "left",
      clickCount: 1
    });
  }
  async typeText(text) {
    await this.cdp("Input.insertText", { text });
  }
  async close() {
    for (const u of this.unsubs.splice(0))
      u();
    this.responseHandlers.clear();
    this.requestMeta.clear();
    this.domLoadedWaiters.clear();
    this.loadWaiters.clear();
    await this.conn.send("Target.closeTarget", { targetId: this.targetId }).catch(() => {
    });
  }
};
var CdpBrowserContext = class {
  proc;
  conn;
  launchOpts;
  tempProfileDir;
  openPages = [];
  closed = false;
  constructor(proc, conn, launchOpts, tempProfileDir) {
    this.proc = proc;
    this.conn = conn;
    this.launchOpts = launchOpts;
    this.tempProfileDir = tempProfileDir;
  }
  async initInitialPage() {
    const targets = await this.conn.send("Target.getTargets");
    const existing = (targets?.targetInfos || []).find((t) => t.type === "page");
    if (existing) {
      const attached = await this.conn.send("Target.attachToTarget", {
        targetId: existing.targetId,
        flatten: true
      });
      const transport = new NativeCdpTransport(this.conn, existing.targetId, attached.sessionId);
      await transport.init(this.launchOpts);
      this.openPages.push(new UnifiedBrowserPage(transport));
    }
    if (this.launchOpts.storageState && fs.existsSync(this.launchOpts.storageState)) {
      try {
        const state = JSON.parse(fs.readFileSync(this.launchOpts.storageState, "utf8"));
        if (Array.isArray(state.cookies) && state.cookies.length > 0) {
          await this.addCookies(state.cookies);
        }
      } catch {
      }
    }
  }
  pages() {
    return [...this.openPages];
  }
  async newPage() {
    const created = await this.conn.send("Target.createTarget", {
      url: "about:blank"
    });
    const attached = await this.conn.send("Target.attachToTarget", {
      targetId: created.targetId,
      flatten: true
    });
    const transport = new NativeCdpTransport(this.conn, created.targetId, attached.sessionId);
    await transport.init(this.launchOpts);
    const page = new UnifiedBrowserPage(transport);
    this.openPages.push(page);
    return page;
  }
  async cookies() {
    const res = await this.conn.send("Storage.getCookies").catch(async () => {
      const p = this.openPages[0];
      if (!p)
        return { cookies: [] };
      return p.transport.cdp("Network.getAllCookies");
    });
    return Array.isArray(res?.cookies) ? res.cookies : [];
  }
  async addCookies(cookies) {
    if (!Array.isArray(cookies) || cookies.length === 0)
      return;
    const normalized = normalizeCookies(cookies);
    await this.conn.send("Storage.setCookies", { cookies: normalized }).catch(async () => {
      const p = this.openPages[0];
      if (p)
        await p.transport.cdp("Network.setCookies", { cookies: normalized }).catch(() => {
        });
    });
  }
  async storageState(opts) {
    const cookies = await this.cookies();
    const state = { cookies, origins: [] };
    if (opts?.path) {
      fs.mkdirSync(path.dirname(opts.path), { recursive: true });
      fs.writeFileSync(opts.path, JSON.stringify(state, null, 2), "utf8");
    }
    return state;
  }
  async close() {
    if (this.closed)
      return;
    this.closed = true;
    await this.conn.send("Browser.close").catch(() => {
    });
    this.conn.close();
    try {
      if (this.proc.exitCode === null && !this.proc.killed) {
        this.proc.kill("SIGTERM");
        await new Promise((r) => setTimeout(r, 250));
        if (this.proc.exitCode === null && !this.proc.killed) {
          this.proc.kill("SIGKILL");
        }
      }
    } catch {
    }
    if (this.tempProfileDir) {
      try {
        fs.rmSync(this.tempProfileDir, { recursive: true, force: true });
      } catch {
      }
    }
  }
};
async function launchChromeWithCdp(userDataDir, options, tempProfileDir) {
  const executablePath = resolveSystemChromeExecutablePath(options.executablePath);
  if (!executablePath) {
    throw new Error("\u672A\u5728\u672C\u673A\u627E\u5230 Chrome / Chromium / Edge \u6D4F\u89C8\u5668\u3002\u8BF7\u5B89\u88C5 Google Chrome \u6216 Microsoft Edge\uFF08\u65E0\u9700 npm\uFF09\uFF0C\u6216\u8BBE\u7F6E\u73AF\u5883\u53D8\u91CF EMA_CHROME_PATH \u6307\u5411\u6D4F\u89C8\u5668\u53EF\u6267\u884C\u6587\u4EF6\u3002");
  }
  fs.mkdirSync(userDataDir, { recursive: true });
  const headless = options.headless ?? true;
  const extraArgs = Array.isArray(options.args) ? options.args : [];
  const args = [
    `--user-data-dir=${userDataDir}`,
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-default-apps",
    ...headless ? ["--headless=new"] : [],
    ...extraArgs,
    "about:blank"
  ];
  const proc = spawn(executablePath, args, {
    stdio: ["ignore", "ignore", "pipe"]
  });
  const wsUrl = await new Promise((resolve, reject) => {
    let stderrBuf = "";
    let settled = false;
    const done = (err, url) => {
      if (settled)
        return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        try {
          proc.kill("SIGKILL");
        } catch {
        }
        reject(err);
      } else {
        resolve(url);
      }
    };
    const timer = setTimeout(() => {
      done(new Error(`Chrome DevTools \u542F\u52A8\u8D85\u65F6 (15s)\u3002stderr: ${stderrBuf.slice(-400)}`));
    }, 15e3);
    proc.stderr?.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m)
        done(void 0, m[1]);
    });
    proc.on("error", (err) => done(err));
    proc.on("exit", (code) => {
      if (!settled) {
        done(new Error(`Chrome \u8FDB\u7A0B\u5F02\u5E38\u9000\u51FA (code=${code})\u3002stderr: ${stderrBuf.slice(-400)}`));
      }
    });
  });
  const conn = await CdpConnection.connect(wsUrl);
  const ctx = new CdpBrowserContext(proc, conn, options, tempProfileDir);
  await ctx.initInitialPage();
  return ctx;
}
function createNativeCdpChromiumLauncher() {
  return {
    async launchPersistentContext(userDataDir, options = {}) {
      return launchChromeWithCdp(userDataDir, options);
    },
    async launch(options = {}) {
      let activeCtx = null;
      return {
        async newContext(ctxOpts = {}) {
          const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ema-cdp-profile-"));
          activeCtx = await launchChromeWithCdp(tempDir, { ...options, ...ctxOpts }, tempDir);
          return activeCtx;
        },
        async close() {
          if (activeCtx) {
            await activeCtx.close();
            activeCtx = null;
          }
        }
      };
    }
  };
}
async function loadChromiumLauncher(explicitExecutablePath) {
  if (!explicitExecutablePath && process.env.EMA_DISABLE_PENGUIN_BROWSER !== "1") {
    const probe = await probePenguinBuiltinBrowser();
    if (probe.available && probe.connection) {
      return createPenguinBuiltinBrowserLauncher(probe.connection);
    }
  }
  const localChrome = resolveSystemChromeExecutablePath(explicitExecutablePath);
  if (localChrome) {
    return createNativeCdpChromiumLauncher();
  }
  try {
    const mod = await import("playwright");
    if (mod?.chromium)
      return mod.chromium;
  } catch {
  }
  throw new Error("\u672A\u68C0\u6D4B\u5230\u53EF\u7528\u7684 Penguin \u5185\u7F6E\u6D4F\u89C8\u5668 / \u5DF2\u914D\u5BF9 Chrome \u6269\u5C55\uFF0C\u4E5F\u672A\u5728\u672C\u673A\u627E\u5230 Chrome / Chromium / Edge\u3002\u8BF7\u5728 PenguinHarness \u4E2D\u5F00\u542F\u6D4F\u89C8\u5668\u63D2\u4EF6\u6216\u5B89\u88C5 Chrome / Edge \u540E\u91CD\u8BD5\u3002");
}

// ../ema/dist/worlds/bilibili/login.js
async function loadPlaywrightChromium(explicitExecutablePath) {
  return loadChromiumLauncher(explicitExecutablePath);
}
function normalizeBilibiliUid(val) {
  if (val === void 0 || val === null)
    return void 0;
  const s = String(val).trim();
  return /^[1-9]\d{0,19}$/.test(s) ? s : void 0;
}
async function extractSetCookiesFromResponse(res) {
  const setCookies = [];
  const pushVal = (v) => {
    if (Array.isArray(v)) {
      for (const item of v)
        pushVal(item);
    } else if (typeof v === "string" && v.trim()) {
      for (const line of v.split(/\r?\n/)) {
        if (line.trim())
          setCookies.push(line.trim());
      }
    }
  };
  try {
    if (typeof res?.headerValues === "function") {
      pushVal(await res.headerValues("set-cookie"));
    }
  } catch {
  }
  if (setCookies.length === 0) {
    try {
      if (typeof res?.headersArray === "function") {
        const arr = await res.headersArray();
        if (Array.isArray(arr)) {
          for (const h of arr) {
            if (typeof h?.name === "string" && h.name.toLowerCase() === "set-cookie") {
              pushVal(h.value);
            }
          }
        }
      }
    } catch {
    }
  }
  if (setCookies.length === 0) {
    try {
      if (typeof res?.allHeaders === "function") {
        const all = await res.allHeaders();
        if (all && typeof all === "object") {
          for (const [k, v] of Object.entries(all)) {
            if (k.toLowerCase() === "set-cookie")
              pushVal(v);
          }
        }
      }
    } catch {
    }
  }
  if (setCookies.length === 0) {
    try {
      const h = typeof res?.headers === "function" ? res.headers() : res?.headers;
      if (h) {
        if (typeof h.all === "function") {
          const all = await h.all();
          if (Array.isArray(all)) {
            for (const item of all) {
              if (typeof item?.name === "string" && item.name.toLowerCase() === "set-cookie")
                pushVal(item.value);
            }
          } else if (all && typeof all === "object") {
            for (const [k, v] of Object.entries(all)) {
              if (k.toLowerCase() === "set-cookie")
                pushVal(v);
            }
          }
        }
        if (setCookies.length === 0 && typeof h.getSetCookie === "function") {
          pushVal(h.getSetCookie());
        }
        if (setCookies.length === 0 && typeof h.get === "function") {
          pushVal(h.get("set-cookie"));
        }
        if (setCookies.length === 0 && typeof h === "object") {
          for (const [k, v] of Object.entries(h)) {
            if (k.toLowerCase() === "set-cookie")
              pushVal(v);
          }
        }
      }
    } catch {
    }
  }
  return setCookies;
}
async function checkInPageBilibiliNav(page) {
  if (!page || typeof page.evaluate !== "function") {
    return { authenticated: false };
  }
  const runEval = async () => {
    const res = await page.evaluate(async () => {
      try {
        const r = await fetch("https://api.bilibili.com/x/web-interface/nav", {
          credentials: "include"
        });
        if (!r.ok)
          return null;
        return await r.json();
      } catch {
        return null;
      }
    });
    if (res && res.code === 0 && res.data?.isLogin === true) {
      return {
        authenticated: true,
        uid: normalizeBilibiliUid(res.data.mid),
        uname: typeof res.data.uname === "string" && res.data.uname ? res.data.uname : void 0
      };
    }
    return { authenticated: false };
  };
  try {
    return await runEval();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || "");
    if (/Execution context was destroyed|Cannot find context|navigation/i.test(msg)) {
      try {
        if (typeof page.waitForLoadState === "function") {
          await page.waitForLoadState("domcontentloaded", { timeout: 1500 }).catch(() => {
          });
        } else {
          await new Promise((r) => setTimeout(r, 250));
        }
        return await runEval();
      } catch {
      }
    }
  }
  return { authenticated: false };
}
function ensurePlaywrightEnvironment() {
  const baseDir = process.env.PLAYWRIGHT_LIBS_DIR || path2.join(os2.homedir(), ".local", "share", "playwright-libs");
  const libDir = path2.join(baseDir, "usr", "lib", "x86_64-linux-gnu");
  const fontsConf = path2.join(baseDir, "etc", "fonts");
  const usrShare = path2.join(baseDir, "usr", "share");
  if (fs2.existsSync(libDir)) {
    const current = process.env.LD_LIBRARY_PATH || "";
    if (!current.includes(libDir)) {
      process.env.LD_LIBRARY_PATH = current ? `${libDir}:${current}` : libDir;
    }
  }
  if (fs2.existsSync(fontsConf) && !process.env.FONTCONFIG_PATH) {
    process.env.FONTCONFIG_PATH = fontsConf;
  }
  if (fs2.existsSync(path2.join(usrShare, "fonts")) && !process.env.XDG_DATA_HOME) {
    process.env.XDG_DATA_HOME = usrShare;
  }
}
var BilibiliLoginManager = class _BilibiliLoginManager {
  options;
  constructor(options = {}) {
    this.options = {
      headless: true,
      timeoutMs: 18e4,
      pollIntervalMs: 1500,
      outputQrPath: options.outputQrPath ?? path2.resolve(process.cwd(), ".bilibili-login-qrcode.png"),
      cookieSavePath: options.cookieSavePath ?? path2.resolve(process.cwd(), "bilibili-cookies.json"),
      storageStatePath: options.storageStatePath ?? path2.resolve(process.cwd(), "bilibili-storage-state.json"),
      userDataDir: options.userDataDir,
      ...options
    };
  }
  /**
   * Checks if an existing persistent browser profile or storageState is already authenticated.
   */
  async checkExistingSession() {
    if (this.options.storageStatePath && fs2.existsSync(this.options.storageStatePath)) {
      const state = JSON.parse(fs2.readFileSync(this.options.storageStatePath, "utf8"));
      if (Array.isArray(state.cookies)) {
        const cookieMap = {};
        for (const c of state.cookies) {
          cookieMap[c.name] = c.value;
        }
        if (cookieMap["SESSDATA"] && cookieMap["DedeUserID"]) {
          const check = await _BilibiliLoginManager.verifySession(cookieMap);
          if (check.valid) {
            const cookieString = Object.entries(cookieMap).map(([k, v]) => `${k}=${v}`).join("; ");
            return {
              success: true,
              uid: check.uid,
              uname: check.uname,
              sessData: cookieMap["SESSDATA"],
              biliJct: cookieMap["bili_jct"],
              cookies: cookieMap,
              cookieString,
              savedPath: this.options.storageStatePath,
              message: "Active authenticated session found in storageState."
            };
          }
        }
      }
    }
    if (this.options.cookieSavePath && fs2.existsSync(this.options.cookieSavePath)) {
      const saved = JSON.parse(fs2.readFileSync(this.options.cookieSavePath, "utf8"));
      if (saved.cookies?.SESSDATA && (saved.cookies?.DedeUserID || saved.uid)) {
        const check = await _BilibiliLoginManager.verifySession(saved.cookies);
        if (check.valid) {
          return {
            success: true,
            uid: check.uid,
            uname: check.uname,
            sessData: saved.cookies.SESSDATA,
            biliJct: saved.cookies.bili_jct,
            cookies: saved.cookies,
            cookieString: saved.cookieString,
            savedPath: this.options.cookieSavePath,
            message: "Active authenticated session found in saved cookies."
          };
        }
      }
    }
    return null;
  }
  /**
   * Initializes Playwright, loads the Bilibili login page, intercepts the QR code,
   * saves the QR code PNG to disk, formats a terminal ASCII QR code, and returns
   * a handle to monitor scan confirmation.
   */
  async createLoginSession() {
    ensurePlaywrightEnvironment();
    let capturedKey = "";
    let capturedUrl = "";
    let context;
    let browser = this.options.browser;
    if (this.options.context) {
      context = this.options.context;
    } else if (this.options.userDataDir) {
      const chromium = await loadPlaywrightChromium();
      const profileDir = path2.resolve(this.options.userDataDir);
      if (!fs2.existsSync(profileDir)) {
        fs2.mkdirSync(profileDir, { recursive: true });
      }
      const executablePath = resolveChromeExecutablePath();
      context = await chromium.launchPersistentContext(profileDir, {
        headless: this.options.headless ?? true,
        ...executablePath ? { executablePath } : {},
        viewport: { width: 1280, height: 800 },
        locale: "zh-CN",
        userAgent: this.options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu"
        ]
      });
    } else {
      if (!browser) {
        const chromium = await loadPlaywrightChromium();
        browser = await chromium.launch({
          headless: this.options.headless ?? true,
          args: [
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-dev-shm-usage",
            "--disable-gpu"
          ]
        });
      }
      context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        userAgent: this.options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
      });
    }
    let keyFromPageResponse = false;
    let pagePollState = null;
    let lastPagePollEventAt = 0;
    let pendingPagePollWork = Promise.resolve();
    const page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();
    page.on("response", (res) => {
      const url = typeof res?.url === "function" ? res.url() : "";
      if (!url)
        return;
      if (url.includes("qrcode/generate")) {
        const task = (async () => {
          try {
            const json = await res.json();
            if (json?.data) {
              const nextKey = json.data.qrcode_key || capturedKey;
              if (nextKey && nextKey !== capturedKey) {
                pagePollState = null;
                lastPagePollEventAt = 0;
              }
              capturedKey = nextKey;
              capturedUrl = json.data.url || capturedUrl;
              if (capturedKey)
                keyFromPageResponse = true;
            }
          } catch {
          }
        })();
        pendingPagePollWork = pendingPagePollWork.then(() => task, () => task);
        return;
      }
      if (url.includes("qrcode/poll")) {
        lastPagePollEventAt = Date.now();
        const task = (async () => {
          try {
            let pollKey;
            try {
              pollKey = new URL(url, "https://passport.bilibili.com").searchParams.get("qrcode_key") || void 0;
            } catch {
            }
            if (capturedKey && pollKey && pollKey !== capturedKey) {
              return;
            }
            const json = await res.json();
            const pollCode = json?.data?.code ?? json?.code;
            if (typeof pollCode !== "number")
              return;
            const pollMsg = json?.data?.message || json?.message || "";
            const redirectUrl = typeof json?.data?.url === "string" && json.data.url ? json.data.url : void 0;
            const setCookies = await extractSetCookiesFromResponse(res);
            if (pagePollState?.code === 0 && (!pollKey || !pagePollState.qrcodeKey || pollKey === pagePollState.qrcodeKey)) {
              if (!pagePollState.url && redirectUrl)
                pagePollState.url = redirectUrl;
              if (setCookies.length > 0)
                pagePollState.setCookies.push(...setCookies);
              return;
            }
            pagePollState = {
              code: pollCode,
              message: pollMsg,
              url: redirectUrl,
              setCookies,
              qrcodeKey: pollKey || capturedKey || void 0,
              at: Date.now()
            };
          } catch {
          }
        })();
        pendingPagePollWork = pendingPagePollWork.then(() => task, () => task);
      }
    });
    try {
      await page.goto("https://passport.bilibili.com/login", {
        waitUntil: "networkidle",
        timeout: 3e4
      });
    } catch {
      await page.goto("https://passport.bilibili.com/login", {
        waitUntil: "domcontentloaded",
        timeout: 15e3
      });
      await page.waitForTimeout(2e3);
    }
    await page.waitForSelector('img[alt="Scan me!"], .qrcode-login img, [class*="qrcode"] img, canvas', {
      timeout: 8e3
    }).catch(() => {
    });
    let qrData = await page.evaluate(() => {
      const img = document.querySelector('img[alt="Scan me!"], .qrcode-login img, [class*="qrcode"] img, [class*="login-scan"] img');
      if (img && img.src && img.src.startsWith("data:image")) {
        return { dataUrl: img.src };
      }
      const canvas = document.querySelector('[class*="qrcode"] canvas, [class*="login-scan"] canvas, canvas');
      if (canvas) {
        return { dataUrl: canvas.toDataURL("image/png") };
      }
      return null;
    });
    if (!qrData?.dataUrl) {
      try {
        const qrLocator = page.locator('[class*="qrcode-img"], .qrcode-login, [class*="login-scan-box"], canvas').first();
        if (await qrLocator.isVisible({ timeout: 2e3 }).catch(() => false)) {
          const buf = await qrLocator.screenshot({ type: "png" });
          qrData = { dataUrl: `data:image/png;base64,${buf.toString("base64")}` };
        }
      } catch {
      }
    }
    await pendingPagePollWork;
    if ((!capturedKey || !capturedUrl) && !qrData?.dataUrl) {
      try {
        const apiRes = await fetch("https://passport.bilibili.com/x/passport-login/web/qrcode/generate", {
          headers: {
            "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            Referer: "https://passport.bilibili.com/login"
          }
        });
        const apiJson = await apiRes.json();
        if (apiJson.code === 0 && apiJson.data) {
          capturedKey = apiJson.data.qrcode_key;
          capturedUrl = apiJson.data.url;
          keyFromPageResponse = true;
        }
      } catch (apiErr) {
        console.error("[BilibiliLoginManager] Failed to fetch qrcode generate API:", apiErr);
      }
    }
    const qrImagePath = this.options.outputQrPath ?? path2.resolve(process.cwd(), ".bilibili-login-qrcode.png");
    if (qrData?.dataUrl) {
      const base64Data = qrData.dataUrl.replace(/^data:image\/\w+;base64,/, "");
      const targetDir = path2.dirname(qrImagePath);
      if (!fs2.existsSync(targetDir)) {
        fs2.mkdirSync(targetDir, { recursive: true, mode: 448 });
      }
      fs2.writeFileSync(qrImagePath, Buffer.from(base64Data, "base64"), { mode: 384 });
    }
    let terminalQr = "";
    if (capturedUrl) {
      try {
        const mod = await import("qrcode-terminal");
        const q = mod.default || mod;
        q.generate(capturedUrl, { small: true }, (qrStr) => {
          terminalQr = qrStr;
        });
      } catch {
        terminalQr = capturedUrl;
      }
    }
    const info = {
      qrcodeKey: capturedKey,
      qrcodeUrl: capturedUrl,
      qrImagePath,
      qrDataUrl: qrData?.dataUrl,
      terminalQr,
      expiresAt: Date.now() + 18e4
    };
    if (this.options.onQrCode) {
      this.options.onQrCode(info);
    }
    let isClosed = false;
    const close = async () => {
      if (isClosed)
        return;
      isClosed = true;
      try {
        await page.close().catch(() => {
        });
        await context.close().catch(() => {
        });
        if (!this.options.browser && browser) {
          await browser.close().catch(() => {
          });
        }
      } catch {
      }
    };
    const waitForScan = async (timeoutMs) => {
      const maxWait = timeoutMs ?? this.options.timeoutMs ?? 18e4;
      const pollInterval = this.options.pollIntervalMs ?? 1500;
      const pagePollRecentMs = this.options.pagePollRecentMs ?? 4e3;
      const expireSettleMs = this.options.expireSettleMs ?? 2200;
      const expireSettleStepMs = 250;
      const startTime = Date.now();
      while (Date.now() - startTime < maxWait && !isClosed) {
        try {
          await pendingPagePollWork;
          let dataCode = 86101;
          let dataMessage = "Waiting for scan";
          let pollSetCookieHeaders = [];
          let pollRedirectUrl;
          let inPageNav = { authenticated: false };
          if (pagePollState?.code === 0) {
            dataCode = 0;
            dataMessage = pagePollState.message || "Login confirmed via page qrcode/poll";
            pollRedirectUrl = pagePollState.url;
            pollSetCookieHeaders = [...pagePollState.setCookies];
          } else {
            const browserCookies = await context.cookies().catch(() => []);
            const hasBrowserSession = browserCookies.some((c) => c.name === "SESSDATA" && Boolean(c.value)) && browserCookies.some((c) => c.name === "DedeUserID" && Boolean(c.value));
            inPageNav = hasBrowserSession ? { authenticated: true } : await checkInPageBilibiliNav(page);
            if (pagePollState?.code === 0) {
              dataCode = 0;
              dataMessage = pagePollState.message || "Login confirmed via page qrcode/poll";
              pollRedirectUrl = pagePollState.url;
              pollSetCookieHeaders = [...pagePollState.setCookies];
            } else if (hasBrowserSession || inPageNav.authenticated) {
              dataCode = 0;
              dataMessage = "Login confirmed in browser session";
            } else if (keyFromPageResponse && capturedKey) {
              const lastPagePollAt = Math.max(lastPagePollEventAt, pagePollState?.at || 0);
              const pagePolledRecently = lastPagePollAt > 0 && Date.now() - lastPagePollAt <= pagePollRecentMs;
              if (pagePolledRecently) {
                if (pagePollState) {
                  dataCode = pagePollState.code;
                  dataMessage = pagePollState.message || (dataCode === 86090 ? "Scanned, waiting for confirmation on phone" : dataCode === 86038 ? "QR code expired" : "Waiting for scan");
                  pollRedirectUrl = pagePollState.url;
                  pollSetCookieHeaders = [...pagePollState.setCookies];
                }
              } else {
                const pollUrl = `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(capturedKey)}`;
                const pollRes = await fetch(pollUrl, {
                  headers: {
                    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                    Referer: "https://passport.bilibili.com/login"
                  }
                });
                const pollJson = await pollRes.json();
                dataCode = pollJson?.data?.code ?? pollJson.code;
                dataMessage = pollJson?.data?.message || "Unknown";
                pollRedirectUrl = pollJson?.data?.url;
                pollSetCookieHeaders = typeof pollRes.headers?.getSetCookie === "function" ? pollRes.headers.getSetCookie() : [];
              }
            } else {
              const domState = await page.evaluate(() => {
                const txt = (document.body?.innerText || "").slice(0, 2e3);
                if (txt.includes("\u5DF2\u626B\u63CF") || txt.includes("\u8BF7\u5728\u624B\u673A") || txt.includes("\u786E\u8BA4\u767B\u5F55")) {
                  return "scanned";
                }
                if (txt.includes("\u4E8C\u7EF4\u7801\u5DF2\u5931\u6548") || txt.includes("\u5DF2\u8FC7\u671F")) {
                  return "expired";
                }
                return "waiting";
              }).catch(() => "waiting");
              if (domState === "scanned") {
                dataCode = 86090;
                dataMessage = "Scanned, waiting for confirmation on phone";
              } else if (domState === "expired") {
                dataCode = 86038;
                dataMessage = "QR code expired";
              }
            }
          }
          if (dataCode === 86038 && !isClosed) {
            const settleDeadline = Date.now() + expireSettleMs;
            while (Date.now() < settleDeadline && !isClosed) {
              await pendingPagePollWork;
              if (pagePollState?.code === 0) {
                dataCode = 0;
                dataMessage = pagePollState.message || "Login confirmed via page qrcode/poll";
                pollRedirectUrl = pagePollState.url;
                pollSetCookieHeaders = [...pagePollState.setCookies];
                break;
              }
              const settleCookies = await context.cookies().catch(() => []);
              const hasFullCookies = settleCookies.some((c) => c.name === "SESSDATA" && Boolean(c.value)) && settleCookies.some((c) => c.name === "DedeUserID" && Boolean(c.value));
              if (hasFullCookies) {
                inPageNav = { authenticated: true };
                dataCode = 0;
                dataMessage = "Login confirmed in browser session";
                break;
              }
              const settleNav = await checkInPageBilibiliNav(page);
              if (settleNav.authenticated) {
                inPageNav = settleNav;
                dataCode = 0;
                dataMessage = "Login confirmed in browser session";
                break;
              }
              const hasSessData = settleCookies.some((c) => c.name === "SESSDATA" && Boolean(c.value));
              if (hasSessData) {
                const cookieStr = settleCookies.map((c) => `${c.name}=${c.value}`).join("; ");
                const verified = await _BilibiliLoginManager.verifySession(cookieStr);
                if (verified.valid) {
                  inPageNav = { authenticated: true, uid: verified.uid, uname: verified.uname };
                  dataCode = 0;
                  dataMessage = "Login confirmed via session cookie";
                  break;
                }
              }
              const remaining = settleDeadline - Date.now();
              if (remaining <= 0)
                break;
              await new Promise((resolve) => setTimeout(resolve, Math.min(expireSettleStepMs, remaining)));
            }
          }
          if (isClosed)
            break;
          let statusType = "unknown";
          if (dataCode === 86101)
            statusType = "not_scanned";
          else if (dataCode === 86090)
            statusType = "scanned_waiting_confirm";
          else if (dataCode === 0)
            statusType = "success";
          else if (dataCode === 86038)
            statusType = "expired";
          if (this.options.onStatusChange) {
            this.options.onStatusChange({
              code: dataCode,
              status: statusType,
              message: dataMessage
            });
          }
          if (dataCode === 0) {
            const cookieMap = {};
            for (const sc of pollSetCookieHeaders) {
              const [nv] = sc.split(";");
              if (nv) {
                const [name, ...val] = nv.split("=");
                if (name && val.length > 0) {
                  cookieMap[name.trim()] = val.join("=").trim();
                }
              }
            }
            const authCookieEntries = Object.entries(cookieMap).filter(([name, val]) => Boolean(name && val));
            if (authCookieEntries.length > 0) {
              try {
                await context.addCookies(authCookieEntries.map(([name, value]) => ({
                  name,
                  value,
                  domain: ".bilibili.com",
                  path: "/",
                  secure: true,
                  httpOnly: name === "SESSDATA",
                  sameSite: "Lax"
                })));
              } catch {
              }
            }
            if (pollRedirectUrl) {
              try {
                await page.goto(pollRedirectUrl, { waitUntil: "domcontentloaded", timeout: 15e3 });
              } catch {
              }
            }
            if (typeof page.waitForTimeout === "function") {
              await page.waitForTimeout(1e3).catch(() => {
              });
            }
            try {
              const cookiesList = await context.cookies();
              for (const c of cookiesList) {
                cookieMap[c.name] = c.value;
              }
            } catch {
            }
            let cookieString = Object.entries(cookieMap).map(([k, v]) => `${k}=${v}`).join("; ");
            let uid = normalizeBilibiliUid(cookieMap["DedeUserID"]) || normalizeBilibiliUid(inPageNav?.uid);
            let uname = typeof inPageNav?.uname === "string" && inPageNav.uname ? inPageNav.uname : void 0;
            if ((!uid || !uname) && cookieString) {
              try {
                const userRes = await fetch("https://api.bilibili.com/x/web-interface/nav", {
                  headers: {
                    Cookie: cookieString,
                    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
                    Referer: "https://www.bilibili.com"
                  }
                });
                const userJson = await userRes.json();
                if (userJson?.code === 0 && userJson.data) {
                  if (!uid) {
                    uid = normalizeBilibiliUid(userJson.data.mid);
                  }
                  if (!uname && typeof userJson.data.uname === "string" && userJson.data.uname) {
                    uname = userJson.data.uname;
                  }
                }
              } catch {
              }
            }
            if (!uid) {
              let postNav = await checkInPageBilibiliNav(page);
              if (!postNav.authenticated || !postNav.uid) {
                const currentUrl = typeof page.url === "function" ? page.url() : "";
                if (!currentUrl.includes("www.bilibili.com")) {
                  try {
                    await page.goto("https://www.bilibili.com/", { waitUntil: "domcontentloaded", timeout: 15e3 });
                  } catch {
                  }
                }
                postNav = await checkInPageBilibiliNav(page);
              }
              if (postNav.uid) {
                uid = normalizeBilibiliUid(postNav.uid);
              }
              if (!uname && postNav.uname) {
                uname = postNav.uname;
              }
              try {
                const refreshedCookies = await context.cookies();
                for (const c of refreshedCookies) {
                  cookieMap[c.name] = c.value;
                }
                cookieString = Object.entries(cookieMap).map(([k, v]) => `${k}=${v}`).join("; ");
                if (!uid) {
                  uid = normalizeBilibiliUid(cookieMap["DedeUserID"]);
                }
              } catch {
              }
            }
            const sessData = cookieMap["SESSDATA"];
            const biliJct = cookieMap["bili_jct"];
            uname = uname || `User_${uid || "bilibili"}`;
            const result = {
              success: true,
              uid,
              uname,
              sessData,
              biliJct,
              cookies: cookieMap,
              cookieString,
              message: "Bilibili QR code login succeeded."
            };
            if (this.options.cookieSavePath) {
              const saveDir = path2.dirname(this.options.cookieSavePath);
              if (!fs2.existsSync(saveDir)) {
                fs2.mkdirSync(saveDir, { recursive: true, mode: 448 });
              }
              fs2.writeFileSync(this.options.cookieSavePath, JSON.stringify({
                uid,
                uname,
                authMode: sessData ? "cookies" : "browser_managed",
                savedAt: (/* @__PURE__ */ new Date()).toISOString(),
                cookies: cookieMap,
                cookieString
              }, null, 2), { mode: 384 });
              result.savedPath = this.options.cookieSavePath;
            }
            if (this.options.storageStatePath) {
              const stateDir = path2.dirname(this.options.storageStatePath);
              if (!fs2.existsSync(stateDir)) {
                fs2.mkdirSync(stateDir, { recursive: true });
              }
              try {
                const cookiesToAdd = [];
                for (const [name, value] of Object.entries(cookieMap)) {
                  cookiesToAdd.push({
                    name,
                    value,
                    domain: ".bilibili.com",
                    path: "/"
                  });
                }
                if (cookiesToAdd.length > 0 && typeof context.addCookies === "function") {
                  await context.addCookies(cookiesToAdd).catch(() => {
                  });
                }
                await context.storageState({ path: this.options.storageStatePath });
              } catch {
              }
            }
            await close();
            return result;
          }
          if (dataCode === 86038) {
            await close();
            return {
              success: false,
              cookies: {},
              cookieString: "",
              message: "QR code expired (86038). Please generate a new code."
            };
          }
        } catch (err) {
          console.error("[BilibiliLoginManager] Polling check error:", err);
        }
        await new Promise((resolve) => setTimeout(resolve, pollInterval));
      }
      await close();
      return {
        success: false,
        cookies: {},
        cookieString: "",
        message: `Login timed out after ${maxWait}ms.`
      };
    };
    return {
      browser,
      context,
      page,
      info,
      waitForScan,
      close
    };
  }
  /**
   * High-level one-step helper: checks for existing session or persistent profile,
   * generates QR code, prints to console, saves file, and waits for scan completion.
   */
  async login() {
    const existing = await this.checkExistingSession();
    if (existing) {
      console.log("\n==========================================");
      console.log("   Bilibili Login (RFC-0001 - Active)");
      console.log("==========================================");
      console.log("Active authenticated session found!");
      console.log(`Welcome back, ${existing.uname} (UID: ${existing.uid})`);
      return existing;
    }
    const session = await this.createLoginSession();
    console.log("\n==========================================");
    console.log("   Bilibili QR Code Login (RFC-0001)");
    console.log("==========================================");
    console.log(`Scan URL:   ${session.info.qrcodeUrl}`);
    console.log(`Image File: ${session.info.qrImagePath}`);
    console.log("\nScan the QR code below with the Bilibili mobile app:\n");
    console.log(session.info.terminalQr);
    console.log("Waiting for mobile app scan confirmation...");
    return session.waitForScan();
  }
  /**
   * Verifies whether an existing saved cookie file or string is valid and active.
   */
  static async verifySession(cookieInput) {
    const cookieString = typeof cookieInput === "string" ? cookieInput : Object.entries(cookieInput).map(([k, v]) => `${k}=${v}`).join("; ");
    try {
      const res = await fetch("https://api.bilibili.com/x/web-interface/nav", {
        headers: {
          Cookie: cookieString,
          "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          Referer: "https://www.bilibili.com"
        }
      });
      const data = await res.json();
      if (data.code === 0 && data.data?.isLogin) {
        return {
          valid: true,
          uid: String(data.data.mid),
          uname: data.data.uname
        };
      }
      return { valid: false };
    } catch {
      return { valid: false };
    }
  }
  /**
   * Publishes a feed dynamic post via Playwright browser automation
   * using the persistent browser profile or storageState.
   */
  async publishDynamic(text, options) {
    return publishBilibiliDynamic(text, {
      headless: this.options.headless,
      userDataDir: this.options.userDataDir,
      storageStatePath: this.options.storageStatePath,
      userAgent: this.options.userAgent,
      context: this.options.context,
      ...options
    });
  }
};
async function publishBilibiliDynamic(text, options = {}) {
  ensurePlaywrightEnvironment();
  if (!text || !text.trim()) {
    return {
      success: false,
      message: "Dynamic text content cannot be empty."
    };
  }
  const profileDir = path2.resolve(options.userDataDir ?? ".bilibili-profile");
  const storageStatePath = path2.resolve(options.storageStatePath ?? path2.resolve(process.cwd(), "bilibili-storage-state.json"));
  let browser = null;
  let context;
  let ownsContext = false;
  if (options.context) {
    context = options.context;
  } else if (storageStatePath && fs2.existsSync(storageStatePath)) {
    const chromium = await loadPlaywrightChromium();
    ownsContext = true;
    browser = await chromium.launch({
      headless: options.headless ?? true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu"
      ]
    });
    context = await browser.newContext({
      storageState: storageStatePath,
      viewport: { width: 1280, height: 800 },
      locale: "zh-CN",
      userAgent: options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    });
  } else {
    const chromium = await loadPlaywrightChromium();
    ownsContext = true;
    context = await chromium.launchPersistentContext(profileDir, {
      headless: options.headless ?? true,
      viewport: { width: 1280, height: 800 },
      locale: "zh-CN",
      userAgent: options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu"
      ]
    });
  }
  try {
    if (!browser && storageStatePath && fs2.existsSync(storageStatePath)) {
      try {
        const state = JSON.parse(fs2.readFileSync(storageStatePath, "utf8"));
        if (Array.isArray(state.cookies) && state.cookies.length > 0) {
          await context.addCookies(state.cookies);
        }
      } catch {
      }
    }
    const page = context.pages().length > 0 ? context.pages()[0] : await context.newPage();
    await page.setExtraHTTPHeaders({
      "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8"
    });
    let capturedDynId = "";
    let capturedCode = -1;
    let capturedMessage = "";
    page.on("response", async (res) => {
      const url = res.url();
      if (url.includes("/dynamic/feed/create/dyn")) {
        try {
          const json = await res.json();
          capturedCode = json.code;
          capturedMessage = json.message || "";
          if (json.code === 0 && (json.data?.dyn_id_str || json.data?.dyn_id)) {
            capturedDynId = String(json.data.dyn_id_str || json.data.dyn_id);
          }
        } catch {
        }
      }
    });
    await page.goto("https://t.bilibili.com", {
      waitUntil: "domcontentloaded",
      timeout: options.timeoutMs ?? 45e3
    });
    const editor = page.locator(".bili-rich-textarea__inner");
    await editor.waitFor({ state: "visible", timeout: 2e4 });
    await page.evaluate(() => {
      const w = window;
      if (w.__emaDynHookInstalled)
        return;
      w.__emaDynHookInstalled = true;
      w.__emaLastDynPublish = null;
      const origFetch = window.fetch.bind(window);
      window.fetch = async (...args) => {
        const res = await origFetch(...args);
        try {
          const reqUrl = typeof args[0] === "string" ? args[0] : args[0]?.url || "";
          if (reqUrl.includes("/dynamic/feed/create/dyn")) {
            const cloned = res.clone();
            cloned.json().then((json) => {
              w.__emaLastDynPublish = json;
            }).catch(() => {
            });
          }
        } catch {
        }
        return res;
      };
      const origOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function(method, url, ...rest) {
        this.__emaUrl = String(url || "");
        this.addEventListener("load", () => {
          try {
            if (String(this.__emaUrl || "").includes("/dynamic/feed/create/dyn")) {
              w.__emaLastDynPublish = JSON.parse(this.responseText || "{}");
            }
          } catch {
          }
        });
        return origOpen.apply(this, [method, url, ...rest]);
      };
    }).catch(() => {
    });
    await editor.click();
    await page.keyboard.press("Control+A");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(200);
    await page.keyboard.type(text.trim());
    await page.waitForTimeout(500);
    const publishBtn = page.locator(".bili-dyn-publishing__action.launcher");
    await publishBtn.click();
    await page.waitForTimeout(1e3);
    const confirmBtn = page.locator(".bili-dyn-specification-popup__btn.bili-button.primary:has-text('\u786E\u8BA4\u5E76\u53D1\u9001')");
    if (await confirmBtn.isVisible({ timeout: 2e3 }).catch(() => false)) {
      await confirmBtn.click();
    }
    const timeoutAt = Date.now() + (options.timeoutMs ?? 3e4);
    while (Date.now() < timeoutAt) {
      if (capturedDynId)
        break;
      const inPage = await page.evaluate(() => window.__emaLastDynPublish || null).catch(() => null);
      if (inPage && typeof inPage === "object") {
        capturedCode = typeof inPage.code === "number" ? inPage.code : capturedCode;
        capturedMessage = typeof inPage.message === "string" ? inPage.message : capturedMessage;
        if (inPage.code === 0 && (inPage.data?.dyn_id_str || inPage.data?.dyn_id)) {
          capturedDynId = String(inPage.data.dyn_id_str || inPage.data.dyn_id);
          break;
        }
        if (typeof inPage.code === "number" && inPage.code !== 0) {
          break;
        }
      }
      await page.waitForTimeout(800);
    }
    if (storageStatePath) {
      try {
        await context.storageState({ path: storageStatePath });
      } catch {
      }
    }
    if (capturedDynId) {
      return {
        success: true,
        dynamicId: capturedDynId,
        url: `https://t.bilibili.com/${capturedDynId}`,
        message: "Dynamic published successfully."
      };
    }
    if (capturedCode === 0) {
      return {
        success: true,
        message: "Dynamic published successfully."
      };
    }
    return {
      success: false,
      message: capturedMessage || "Failed to publish dynamic (no confirmation response)."
    };
  } finally {
    if (ownsContext) {
      await context.close().catch(() => {
      });
      if (browser) {
        await browser.close().catch(() => {
        });
      }
    }
  }
}
function resolveChromeExecutablePath(explicit) {
  return resolveSystemChromeExecutablePath(explicit);
}
async function browseBilibiliFeedViaBrowser(options = {}) {
  ensurePlaywrightEnvironment();
  const keyword = typeof options.keyword === "string" ? options.keyword.trim() : "";
  const source = keyword ? "search" : "home";
  const maxItems = Math.max(1, Math.min(options.maxItems ?? 10, 20));
  const timeoutMs = Math.max(5e3, Math.min(options.timeoutMs ?? 3e4, 9e4));
  const headless = options.headless ?? true;
  const userAgent = options.userAgent ?? "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  let context = options.context ?? null;
  let ownsContext = false;
  try {
    if (!context) {
      const chromium = await loadPlaywrightChromium();
      const profileDir = path2.resolve(options.userDataDir ?? ".bilibili-profile");
      fs2.mkdirSync(profileDir, { recursive: true });
      const executablePath = resolveChromeExecutablePath(options.executablePath);
      context = await chromium.launchPersistentContext(profileDir, {
        headless,
        ...executablePath ? { executablePath } : {},
        viewport: { width: 1280, height: 900 },
        userAgent,
        locale: "zh-CN",
        args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
      });
      ownsContext = true;
    }
    let cookies = await context.cookies("https://www.bilibili.com").catch(() => []);
    let authenticated = cookies.some((c) => c.name === "SESSDATA" && Boolean(c.value));
    if (!authenticated && options.userDataDir) {
      const siblingCookieFile = path2.join(path2.dirname(path2.resolve(options.userDataDir)), "bilibili-cookies.json");
      if (fs2.existsSync(siblingCookieFile)) {
        try {
          const saved = JSON.parse(fs2.readFileSync(siblingCookieFile, "utf8"));
          if (saved?.cookies?.SESSDATA) {
            const toInject = Object.entries(saved.cookies).filter(([name, value]) => Boolean(name && value)).map(([name, value]) => ({
              name,
              value,
              domain: ".bilibili.com",
              path: "/",
              secure: true,
              httpOnly: name === "SESSDATA",
              sameSite: "Lax"
            }));
            if (toInject.length > 0) {
              await context.addCookies(toInject);
              cookies = await context.cookies("https://www.bilibili.com").catch(() => []);
              authenticated = cookies.some((c) => c.name === "SESSDATA" && Boolean(c.value));
            }
          }
        } catch {
        }
      }
    }
    const existingPages = context.pages();
    const page = existingPages.length > 0 ? existingPages[0] : await context.newPage();
    const ownsPage = existingPages.length === 0;
    try {
      const targetUrl = keyword ? `https://search.bilibili.com/all?keyword=${encodeURIComponent(keyword)}` : "https://www.bilibili.com/";
      await page.goto(targetUrl, {
        waitUntil: "domcontentloaded",
        timeout: timeoutMs
      });
      if (!authenticated) {
        const nav = await checkInPageBilibiliNav(page);
        if (nav.authenticated)
          authenticated = true;
      }
      await page.waitForSelector('a[href*="/video/BV"]', { timeout: Math.min(12e3, timeoutMs) }).catch(() => {
      });
      await page.waitForTimeout(800);
      const gateDetected = await page.evaluate(() => {
        const text = (document.body?.innerText || "").slice(0, 1200);
        return /安全验证|请完成验证|验证码|geetest|人机验证/i.test(text) && document.querySelectorAll('a[href*="/video/BV"]').length === 0;
      }).catch(() => false);
      if (gateDetected) {
        return {
          success: false,
          authenticated,
          captchaRequired: true,
          source,
          ...keyword ? { keyword } : {},
          items: [],
          message: "Bilibili triggered a verification/login gate in the browser profile. Complete login once in a visible browser window using this profile."
        };
      }
      const rawCards = await page.evaluate((limit) => {
        const seen = /* @__PURE__ */ new Set();
        const results = [];
        const anchors = Array.from(document.querySelectorAll('a[href*="/video/BV"]'));
        for (const a of anchors) {
          if (results.length >= limit)
            break;
          const href = a.getAttribute("href") || "";
          const bvMatch = href.match(/\/video\/(BV[a-zA-Z0-9]+)/);
          if (!bvMatch)
            continue;
          const bvid = bvMatch[1];
          if (seen.has(bvid))
            continue;
          const card = a.closest(".bili-video-card, .feed-card, .video-list-item, .bili-video-card__wrap") || a.parentElement;
          const titleEl = card?.querySelector(".bili-video-card__info--tit, h3, .title") || a;
          const rawTitle = (titleEl?.getAttribute("title") || a.getAttribute("title") || titleEl?.textContent || a.textContent || "").replace(/\s+/g, " ").trim();
          if (!rawTitle || rawTitle.length < 2)
            continue;
          const authorEl = card?.querySelector(".bili-video-card__info--author, .up-name, [class*='author']");
          const author = (authorEl?.textContent || "").replace(/\s+/g, " ").trim();
          const statEls = card ? Array.from(card.querySelectorAll(".bili-video-card__stats--item, .bili-video-card__info--date, .bili-video-card__stats__left span")) : [];
          const stats = statEls.map((el) => (el.textContent || "").replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 3).join(" \xB7 ");
          const imgEl = card?.querySelector("img");
          const rawImg = imgEl?.getAttribute("src") || imgEl?.getAttribute("data-src") || "";
          const coverUrl = rawImg.startsWith("//") ? `https:${rawImg}` : rawImg.startsWith("http") ? rawImg : void 0;
          seen.add(bvid);
          results.push({
            bvid,
            title: rawTitle.slice(0, 120),
            url: `https://www.bilibili.com/video/${bvid}`,
            author: author.slice(0, 50),
            stats: stats.slice(0, 60),
            coverUrl
          });
        }
        return results;
      }, maxItems);
      const items = rawCards.map((c) => ({
        ...c,
        source,
        ...keyword ? { keyword } : {}
      }));
      return {
        success: items.length > 0,
        authenticated,
        source,
        ...keyword ? { keyword } : {},
        items,
        message: items.length > 0 ? `Extracted ${items.length} Bilibili videos via real browser (${source}).` : `Loaded ${targetUrl} via real browser, but no video cards were found.`
      };
    } finally {
      if (ownsPage || ownsContext) {
        await page.close().catch(() => {
        });
      }
    }
  } catch (err) {
    return {
      success: false,
      authenticated: false,
      source,
      ...keyword ? { keyword } : {},
      items: [],
      message: err instanceof Error ? err.message : String(err)
    };
  } finally {
    if (ownsContext && context) {
      await context.close().catch(() => {
      });
    }
  }
}

// ../ema/dist/worlds/bilibili/media-sense.js
import fs3 from "node:fs";
import path3 from "node:path";

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/error.js
function getLineColFromPtr(string, ptr) {
  let lines = string.slice(0, ptr).split(/\r?\n/);
  return [lines.length, lines.pop().length + 1];
}
function makeCodeBlock(string, line, column) {
  let lines = string.split(/\r?\n/);
  let codeblock = "";
  let numberLen = (Math.log10(line + 1) | 0) + 1;
  for (let i = line - 1; i <= line + 1; i++) {
    let l = lines[i - 1];
    if (!l)
      continue;
    codeblock += i.toString().padEnd(numberLen, " ");
    codeblock += ":  ";
    codeblock += l;
    codeblock += "\n";
    if (i === line) {
      codeblock += " ".repeat(numberLen + column + 2);
      codeblock += "^\n";
    }
  }
  return codeblock;
}
var TomlError = class _TomlError extends Error {
  line;
  column;
  codeblock;
  constructor(message, options) {
    const [line, column] = getLineColFromPtr(options.toml, options.ptr);
    const codeblock = makeCodeBlock(options.toml, line, column);
    super(`Invalid TOML document: ${message}

${codeblock}`, options);
    this.line = line;
    this.column = column;
    this.codeblock = codeblock;
  }
  /** @internal */
  static x(message, ctx, ptr) {
    throw new _TomlError(message, { toml: ctx.s, ptr: ptr ?? ctx.p });
  }
};

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/primitive.js
function parseString(ctx) {
  let startPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p++);
  let first = c;
  let isLiteral = c === 39;
  let isMultiline = c === ctx.s.charCodeAt(ctx.p) && c === ctx.s.charCodeAt(ctx.p + 1);
  if (isMultiline) {
    if ((c = ctx.s.charCodeAt(ctx.p += 2)) === 10)
      ctx.p++;
    else if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)
      ctx.p += 2;
  }
  let parsed = "";
  let sliceStart = ctx.p;
  let state = 0;
  for (; ctx.p < ctx.s.length; ctx.p++) {
    c = ctx.s.charCodeAt(ctx.p);
    if (isMultiline && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)) {
      state = state && 3;
    } else if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in strings", ctx);
    } else if ((!state || state === 3) && c === first && (!isMultiline || ctx.s.charCodeAt(ctx.p + 1) === first && ctx.s.charCodeAt(ctx.p + 2) === first)) {
      if (isMultiline) {
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
        if (ctx.s.charCodeAt(ctx.p + 3) === first)
          ctx.p++;
      }
      if (!state) {
        let s = ctx.s.slice(sliceStart, ctx.p);
        parsed = parsed ? parsed + s : s;
      }
      ctx.p += isMultiline ? 3 : 1;
      return parsed;
    } else if (!state) {
      if (!isLiteral && c === 92) {
        parsed += ctx.s.slice(sliceStart, sliceStart = ctx.p);
        state = 1;
      }
    } else if (state === 1) {
      if (c === 120 || c === 117 || c === 85) {
        let errPtr = ctx.p++ - 1;
        let value = 0;
        let len = c === 120 ? 2 : c === 117 ? 4 : 8;
        for (let j = 0; j < len; j++, ctx.p++) {
          let hex = ctx.s.charCodeAt(ctx.p);
          let digit = (
            /* 0-9 */
            hex >= 48 && hex <= 57 ? hex - 48 : (
              /* A-F */
              hex >= 65 && hex <= 70 ? hex - 65 + 10 : (
                /* a-f */
                hex >= 97 && hex <= 102 ? hex - 97 + 10 : -1
              )
            )
          );
          if (digit < 0)
            TomlError.x("invalid non-hex character in unicode escape", ctx);
          value = value << 4 | digit;
        }
        if (value < 0 || value > 1114111 || value >= 55296 && value <= 57343) {
          TomlError.x("invalid unicode escape", ctx, errPtr);
        }
        parsed += String.fromCodePoint(value);
        sliceStart = ctx.p--;
        state = 0;
      } else if (isMultiline && (c === 32 || c === 9)) {
        state = 2;
      } else {
        if (c === 98)
          parsed += "\b";
        else if (c === 116)
          parsed += "	";
        else if (c === 110)
          parsed += "\n";
        else if (c === 102)
          parsed += "\f";
        else if (c === 114)
          parsed += "\r";
        else if (c === 101)
          parsed += "\x1B";
        else if (c === 34)
          parsed += '"';
        else if (c === 92)
          parsed += "\\";
        else
          TomlError.x("unrecognised escape sequence", ctx);
        sliceStart = ctx.p + 1;
        state = 0;
      }
    } else if (c !== 32 && c !== 9) {
      if (state === 2)
        TomlError.x("invalid escape: only line-ending whitespace may be escaped", ctx, sliceStart);
      state = !isLiteral && c === 92 ? 1 : 0;
      sliceStart = ctx.p;
    }
  }
  TomlError.x("unfinished string", ctx, startPtr);
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/date.js
var DATE_TIME_RE = /^(\d{4}-\d{2}-\d{2})?[Tt ]?(?:(\d{2}):\d{2}(?::\d{2}(?:\.\d+)?)?)?(Z|z|[-+]\d{2}:\d{2})?$/i;
var TomlDate = class _TomlDate extends Date {
  #hasDate = false;
  #hasTime = false;
  #offset = null;
  constructor(date, fasttype, unsafeDelim) {
    let hasDate = true;
    let hasTime = true;
    let offset = "Z";
    let c;
    if (typeof date === "string") {
      if (fasttype)
        prep: {
          if (fasttype < 3) {
            if (+date.slice(11, 13) > 23) {
              date = "";
              break prep;
            }
            if (fasttype === 2) {
              offset = null;
              date += "Z";
            } else if ((c = date.charCodeAt(date.length - 1)) !== 90 && c !== 122) {
              offset = date.slice(date.length - 6);
            }
            if (unsafeDelim)
              date = date.slice(0, 10) + "T" + date.slice(11);
          } else if (fasttype === 4) {
            date = +date.slice(0, 2) > 23 ? "" : `0000-01-01T${date}Z`;
          }
          hasDate = fasttype !== 4;
          hasTime = fasttype !== 3;
        }
      else {
        let match2 = date.match(DATE_TIME_RE);
        if (match2) {
          if (!match2[1]) {
            hasDate = false;
            date = `0000-01-01T${date}`;
          }
          hasTime = !!match2[2];
          hasTime && date[10] === " " && (date = date.replace(" ", "T"));
          if (match2[2] && +match2[2] > 23) {
            date = "";
          } else {
            offset = match2[3] || null;
            if (!offset && hasTime)
              date += "Z";
          }
        } else {
          date = "";
        }
      }
    }
    super(date);
    if (!isNaN(this.getTime())) {
      this.#hasDate = hasDate;
      this.#hasTime = hasTime;
      this.#offset = offset;
    }
  }
  isDateTime() {
    return this.#hasDate && this.#hasTime;
  }
  isLocal() {
    return !this.#hasDate || !this.#hasTime || !this.#offset;
  }
  isDate() {
    return this.#hasDate && !this.#hasTime;
  }
  isTime() {
    return this.#hasTime && !this.#hasDate;
  }
  isValid() {
    return this.#hasDate || this.#hasTime;
  }
  toISOString() {
    let iso = super.toISOString();
    if (this.isDate())
      return iso.slice(0, 10);
    if (this.isTime())
      return iso.slice(11, 23);
    if (this.#offset === null)
      return iso.slice(0, -1);
    if (this.#offset === "Z" || this.#offset === "z")
      return iso;
    let offset = +this.#offset.slice(1, 3) * 60 + +this.#offset.slice(4, 6);
    offset = this.#offset[0] === "-" ? offset : -offset;
    let offsetDate = new Date(this.getTime() - offset * 6e4);
    return offsetDate.toISOString().slice(0, -1) + this.#offset;
  }
  static wrapAsOffsetDateTime(jsDate, offset = "Z") {
    let date = new _TomlDate(jsDate);
    date.#offset = offset;
    return date;
  }
  static wrapAsLocalDateTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#offset = null;
    return date;
  }
  static wrapAsLocalDate(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasTime = false;
    date.#offset = null;
    return date;
  }
  static wrapAsLocalTime(jsDate) {
    let date = new _TomlDate(jsDate);
    date.#hasDate = false;
    date.#offset = null;
    return date;
  }
};

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/extract.js
function isDigit(char, base = 10) {
  return base === 16 ? char > 47 && char < 58 || char > 64 && char < 71 || char > 96 && char < 103 : char > 47 && char < 48 + base;
}
function isEndOfValue(char, delim) {
  return char === 32 || char === 9 || char === 10 || char === 13 || // Structure end or next value delimiter
  delim && (char === delim || char === 44) || // Comment
  char === 35;
}
function extractValue(ctx, end) {
  let errPtr = ctx.p;
  let c = ctx.s.charCodeAt(ctx.p);
  if (c === 91 || c === 123) {
    ctx.d-- || TomlError.x("document contains excessively nested structures. aborting.", ctx);
    let value = c === 91 ? parseArray(ctx) : parseInlineTable(ctx);
    ctx.d++;
    return value;
  }
  if (c === 34 || c === 39) {
    return parseString(ctx);
  }
  if (c === 116) {
    if (ctx.s.charCodeAt(++ctx.p) !== 114 || ctx.s.charCodeAt(++ctx.p) !== 117 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, true;
  }
  if (c === 102) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 108 || ctx.s.charCodeAt(++ctx.p) !== 115 || ctx.s.charCodeAt(++ctx.p) !== 101)
      TomlError.x("invalid value", ctx, errPtr);
    return ctx.p++, false;
  }
  if (c === 43 || c === 45) {
    return parseNumber(ctx, ctx.p, ctx.s.charCodeAt(++ctx.p), 44 - c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 4) === 45 && ctx.s.charCodeAt(ctx.p + 7) === 45) {
    return parseDate(ctx, c, end);
  }
  if (ctx.s.charCodeAt(ctx.p + 2) === 58) {
    return parseTime(ctx, c, end);
  }
  return parseNumber(ctx, ctx.p, c, 0, end);
}
function parseNumber(ctx, startPtr, startChr, sign, endChr) {
  let c = startChr;
  let state = 0;
  let hasUnderscores = false;
  if (c === 105) {
    if (ctx.s.charCodeAt(++ctx.p) !== 110 || ctx.s.charCodeAt(++ctx.p) !== 102)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, (sign || 1) / 0;
  }
  if (c === 110) {
    if (ctx.s.charCodeAt(++ctx.p) !== 97 || ctx.s.charCodeAt(++ctx.p) !== 110)
      TomlError.x("invalid value", ctx, startPtr);
    return ctx.p++, NaN;
  }
  if (c === 48) {
    if (++ctx.p >= ctx.s.length || isEndOfValue(c = ctx.s.charCodeAt(ctx.p), endChr))
      return ctx.bi === true ? 0n : 0;
    if (!sign) {
      if (c === 120)
        return parseIntegerBaseN(ctx, startPtr, 16, endChr);
      else if (c === 98)
        return parseIntegerBaseN(ctx, startPtr, 2, endChr);
      else if (c === 111)
        return parseIntegerBaseN(ctx, startPtr, 8, endChr);
    }
    if (c === 46)
      state = 2;
    else if (c === 101 || c === 69)
      state = 4;
    else
      TomlError.x("illegal leading zero", ctx, startPtr);
  } else if (!isDigit(c))
    TomlError.x("invalid value", ctx, startPtr);
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (!state)
      state = 1;
    if (c === 95) {
      if (!(state & 1))
        TomlError.x("illegal underscore", ctx);
      state += 11;
      hasUnderscores = true;
    } else if (state === 1 && c === 46)
      state = 2;
    else if ((state === 1 || state === 3) && (c === 101 || c === 69))
      state = 4;
    else if (state === 4 && (c === 43 || c === 45)) {
      state = 6;
    } else if (!isDigit(c))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (state > 9)
      state -= 11;
    else if (!(state & 1))
      state++;
  }
  if (!state) {
    let val = (startChr - 48) * (sign || 1);
    return ctx.bi === true ? BigInt(val) : val;
  }
  if (!(state & 1))
    TomlError.x("unfinished numeric value", ctx, startPtr);
  let str = ctx.s.slice(startPtr, ctx.p);
  if (hasUnderscores)
    str = str.replaceAll("_", "");
  return state > 1 ? parseFloat(str) : parseInteger(ctx, str, 10, startPtr);
}
function parseIntegerBaseN(ctx, startPtr, base, endChr) {
  let c, underscore = 1;
  while (++ctx.p < ctx.s.length && (c = ctx.s.charCodeAt(ctx.p), !isEndOfValue(c, endChr))) {
    if (c === 95) {
      if (underscore & 1)
        TomlError.x("illegal underscore", ctx);
      underscore = 3;
    } else if (!isDigit(c, base))
      TomlError.x(`illegal character in numeric literal`, ctx);
    else if (underscore & 1)
      underscore--;
  }
  if (underscore & 1)
    TomlError.x("unfinished numeric value", ctx);
  let str = ctx.s.slice(startPtr + 2, ctx.p);
  if (underscore)
    str = str.replaceAll("_", "");
  return parseInteger(ctx, str, base, startPtr);
}
function parseInteger(ctx, str, base, startPtr) {
  if (ctx.bi !== true)
    int: {
      let val = parseInt(str, base);
      if (!Number.isSafeInteger(val)) {
        if (ctx.bi)
          break int;
        TomlError.x("integer value cannot be represented losslessly", ctx, startPtr);
      }
      return val;
    }
  return base === 10 ? BigInt(str) : BigInt((base === 2 ? "0b" : base === 8 ? "0o" : "0x") + str);
}
function parseDate(ctx, c, endChr) {
  let startPtr = ctx.p++, unsafeSeparator;
  if (!isDigit(c) || !isDigit(ctx.s.charCodeAt(ctx.p++)) || !isDigit(ctx.s.charCodeAt(ctx.p++)) || !isDigit(ctx.s.charCodeAt(ctx.p++))) {
    return parseNumber(ctx, ctx.p = startPtr, c, 0, endChr);
  }
  ctx.p += 5;
  if (!isDigit(ctx.s.charCodeAt(ctx.p++)))
    TomlError.x("invalid date-time: date part is malformed", ctx, startPtr);
  if (ctx.p >= ctx.s.length || ((c = ctx.s.charCodeAt(ctx.p)) !== 32 || (unsafeSeparator = true, !isDigit(ctx.s.charCodeAt(ctx.p + 1)))) && c !== 84 && c !== 116) {
    let t2 = ctx.s.slice(startPtr, ctx.p);
    return readDate(ctx, t2, 3, false, startPtr);
  }
  if (ctx.s.charCodeAt(ctx.p += 3) !== 58)
    TomlError.x("invalid date-time: time part is malformed", ctx, startPtr);
  if (ctx.s.charCodeAt(ctx.p += 3) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit(ctx.s.charCodeAt(++ctx.p)))
      ;
  if (c = ctx.s.charCodeAt(ctx.p)) {
    if (c === 90 || c === 122) {
      let t2 = ctx.s.slice(startPtr, ++ctx.p);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, "[+00:00]");
    }
    if (c === 43 || c === 45) {
      let t2 = ctx.s.slice(startPtr, ctx.p += 6);
      return readDate(ctx, t2, 1, unsafeSeparator, startPtr, !ctx.ld && "[" + ctx.s.slice(ctx.p - 6, ctx.p) + "]");
    }
  }
  let t = ctx.s.slice(startPtr, ctx.p);
  return readDate(ctx, t, 2, unsafeSeparator, startPtr);
}
function parseTime(ctx, c, endChr) {
  let start = ctx.p;
  if (!isDigit(c) || !isDigit(ctx.s.charCodeAt(++ctx.p))) {
    return parseNumber(ctx, --ctx.p, c, 0, endChr);
  }
  if (ctx.s.charCodeAt(ctx.p += 4) === 58)
    ctx.p += 3;
  if (ctx.s.charCodeAt(ctx.p) === 46)
    while (isDigit(ctx.s.charCodeAt(++ctx.p)))
      ;
  let t = ctx.s.slice(start, ctx.p);
  return readDate(ctx, t, 4, false, start);
}
function readDate(ctx, str, type, unsafeDelim, errPtr, temporalSuffix) {
  if (ctx.ld) {
    let date = new TomlDate(str, type, unsafeDelim);
    if (!date.isValid())
      TomlError.x("invalid date", ctx, errPtr);
    return date;
  }
  try {
    if (temporalSuffix)
      str += temporalSuffix;
    switch (type) {
      case 1:
        return Temporal.ZonedDateTime.from(str);
      case 2:
        return Temporal.PlainDateTime.from(str);
      case 3:
        return Temporal.PlainDate.from(str);
      case 4:
        return Temporal.PlainTime.from(str);
    }
  } catch (e) {
    TomlError.x(e instanceof Error ? e.message : "" + e, ctx, errPtr);
  }
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/util.js
function skipComment(ctx) {
  for (; ctx.p < ctx.s.length; ctx.p++) {
    let c = ctx.s.charCodeAt(ctx.p);
    if (c === 10)
      break;
    if (c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10) {
      ctx.p++;
      break;
    }
    if (c < 32 && c !== 9 || c === 127) {
      TomlError.x("control characters are not allowed in comments", ctx);
    }
  }
}
function skipVoid(ctx, banNewLines, banComments) {
  let c;
  while (ctx.p < ctx.s.length) {
    while (ctx.p < ctx.s.length && ((c = ctx.s.charCodeAt(ctx.p)) === 32 || c === 9 || !banNewLines && (c === 10 || c === 13 && ctx.s.charCodeAt(ctx.p + 1) === 10)))
      ctx.p++;
    if (banComments || c !== 35)
      break;
    skipComment(ctx);
  }
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/struct.js
function parseKey(ctx, end = 61) {
  let startPtr;
  let state = 0;
  let parsed = [];
  let sliceStart;
  let c = ctx.s.charCodeAt(startPtr = ctx.p);
  do {
    if (c === end) {
      if (!state)
        TomlError.x("unexpected end of key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      return ctx.p++, parsed;
    } else if (c === 46) {
      if (!state)
        TomlError.x("illegal empty bare key", ctx);
      if (state === 1)
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
      state = 0;
    } else if (!state && (c === 34 || c === 39)) {
      if (c === ctx.s.charCodeAt(ctx.p + 1) && c === ctx.s.charCodeAt(ctx.p + 2))
        TomlError.x("illegal quoted key: multiline strings are not allowed", ctx);
      parsed.push(parseString(ctx));
      state = 2;
      ctx.p--;
    } else if (c === 32 || c === 9) {
      if (state === 1) {
        parsed.push(ctx.s.slice(sliceStart, ctx.p));
        state = 2;
      }
    } else if (state === 2 || c < 48 && c !== 45 || c > 57 && c < 65 || c > 90 && c < 97 && c !== 95 || c > 122) {
      TomlError.x("illegal character in key", ctx);
    } else if (!state) {
      state = 1;
      sliceStart = ctx.p;
    }
  } while (c = ctx.s.charCodeAt(++ctx.p));
  TomlError.x("incomplete key-value: cannot find end of key", ctx, startPtr);
}
function parseInlineTable(ctx) {
  let startPtr = ctx.p++;
  let res = /* @__PURE__ */ Object.create(null);
  let seen = /* @__PURE__ */ new Set();
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 125) {
      ctx.p++;
      return res;
    }
    let k;
    let t = res;
    let hasOwn = false;
    let errPtr = ctx.p;
    let key = parseKey(ctx);
    for (let i = 0; i < key.length; i++) {
      if (i)
        t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      k = key[i];
      if ((hasOwn = Object.hasOwn(t, k)) && (typeof t[k] !== "object" || seen.has(t[k]))) {
        TomlError.x("trying to redefine an already defined value", ctx, errPtr);
      }
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor")) {
        t = ctx.uk !== 1 && TomlError.x("document contains an unsafe property", ctx, errPtr);
        break;
      }
      if (!hasOwn && unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
      }
    }
    if (hasOwn) {
      TomlError.x("trying to redefine an already defined value", ctx, errPtr);
    }
    skipVoid(ctx, true, true);
    let value = extractValue(
      ctx,
      125
      /* } */
    );
    if (t && typeof (t[k] = value) === "object")
      seen.add(value);
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 125) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished table", ctx, startPtr);
}
function parseArray(ctx) {
  let startPtr = ctx.p++;
  let res = [];
  let c;
  while (ctx.p < ctx.s.length) {
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p)) === 93) {
      ctx.p++;
      return res;
    }
    res.push(extractValue(
      ctx,
      93
      /* ] */
    ));
    skipVoid(ctx);
    if ((c = ctx.s.charCodeAt(ctx.p++)) === 93) {
      return res;
    }
    if (c !== 44)
      TomlError.x("expected comma or end of structure", ctx, ctx.p - 1);
  }
  TomlError.x("unfinished array", ctx, startPtr);
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/parse.js
function peekTable(ctx, key, table, meta, type) {
  let t = table;
  let m = meta;
  let k;
  let hasOwn = false;
  let state;
  for (let i = 0; i < key.length; i++) {
    if (i) {
      t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
      m = (state = m[k]).c;
      if (type === 0 && (state.t === 1 || state.t === 2)) {
        return null;
      }
      if (state.t === 2) {
        let l = t.length - 1;
        t = t[l];
        m = m[l].c;
      }
    }
    k = key[i];
    if ((hasOwn = Object.hasOwn(t, k)) && m[k]?.t === 0 && m[k]?.d) {
      return null;
    }
    if (!hasOwn) {
      let unsafe = k === "__proto__";
      if (ctx.uk && (unsafe || k === "constructor"))
        return false;
      if (unsafe) {
        Object.defineProperty(t, k, { enumerable: true, configurable: true, writable: true });
        Object.defineProperty(m, k, { enumerable: true, configurable: true, writable: true });
      }
      m[k] = {
        t: i < key.length - 1 && type === 2 ? 3 : type,
        d: false,
        i: 0,
        c: /* @__PURE__ */ Object.create(null)
      };
    }
  }
  state = m[k];
  if (state.t !== type && !(type === 1 && state.t === 3)) {
    return null;
  }
  if (type === 2) {
    if (!state.d) {
      state.d = true;
      t[k] = [];
    }
    t[k].push(t = /* @__PURE__ */ Object.create(null));
    state.c[state.i++] = state = { t: 1, d: false, i: 0, c: /* @__PURE__ */ Object.create(null) };
  }
  if (state.d) {
    return null;
  }
  state.d = true;
  if (type === 1) {
    t = hasOwn ? t[k] : t[k] = /* @__PURE__ */ Object.create(null);
  } else if (type === 0 && hasOwn) {
    return null;
  }
  return [k, t, state.c];
}
function validateTablePeek(ctx, peek, ptr) {
  if (peek === null || ctx.uk === 2)
    TomlError.x(peek === null ? "trying to redefine an already defined table or value" : "document contains an unsafe property", ctx, ptr);
}
function parse(toml, options = {}) {
  let ctx = {
    s: toml,
    p: 0,
    d: options.maxDepth ?? 1e3,
    bi: options.integersAsBigInt ?? false,
    ld: options.useLegacyDate ?? true,
    uk: options.unsafeKeyBehaviour === "throw" ? 2 : options.unsafeKeyBehaviour === "drop" ? 1 : 0
  };
  let res = /* @__PURE__ */ Object.create(null);
  let meta = /* @__PURE__ */ Object.create(null);
  let tmp;
  let skipping = false;
  let tbl = res;
  let m = meta;
  if (toml.charCodeAt(0) === 65279)
    ctx.p++;
  skipVoid(ctx);
  while (ctx.p < toml.length) {
    if (toml.charCodeAt(ctx.p) === 91) {
      let isTableArray = toml.charCodeAt(++ctx.p) === 91;
      tmp = ctx.p += +isTableArray;
      skipping = false;
      let k = parseKey(
        ctx,
        93
        /* ] */
      );
      if (isTableArray) {
        if (toml.charCodeAt(ctx.p) !== 93) {
          TomlError.x("expected end of table array declaration", ctx);
        }
        ctx.p++;
      }
      let p = peekTable(
        ctx,
        k,
        res,
        meta,
        isTableArray ? 2 : 1
        /* Type.EXPLICIT */
      );
      if (!p) {
        validateTablePeek(ctx, p, tmp);
        skipping = true;
      } else {
        m = p[2];
        tbl = p[1];
      }
    } else {
      tmp = ctx.p;
      let k = parseKey(ctx);
      let p = peekTable(
        ctx,
        k,
        tbl,
        m,
        0
        /* Type.DOTTED */
      );
      if (!p && !skipping)
        validateTablePeek(ctx, p, tmp);
      skipVoid(ctx, true, true);
      let v = extractValue(ctx, void 0);
      if (p && !skipping)
        p[1][p[0]] = v;
    }
    skipVoid(ctx, true);
    if (ctx.p < toml.length && (tmp = toml.charCodeAt(ctx.p)) !== 10 && (tmp !== 13 || toml.charCodeAt(ctx.p + 1) !== 10)) {
      TomlError.x("each key-value declaration must be followed by an end-of-line", ctx);
    }
    skipVoid(ctx);
  }
  return res;
}

// ../../node_modules/.pnpm/smol-toml@1.9.1/node_modules/smol-toml/dist/stringify.js
var HAS_WELLFORMED = !!"".isWellFormed;

// ../ema/dist/budget/index.js
import { DatabaseSync as DatabaseSync5 } from "node:sqlite";

// ../ema/dist/activities/quiet-policy.js
var DEFAULT_QUIET_POLICY = {
  quietHoursStartMinute: 23 * 60 + 30,
  // 23:30
  quietHoursEndMinute: 7 * 60 + 30,
  // 07:30 (morning wake window: 07:30..08:30, i.e. 08:00 ± 30m)
  recentUserGraceMinutes: 30,
  dailyProactiveCap: 4,
  minCooldownMinutes: 90,
  maxConsecutiveUnanswered: 2,
  unansweredDecayHours: 24,
  nightlightIntervalHours: 48
};

// ../ema/dist/budget/index.js
var DEFAULT_BUDGET_POLICY = {
  mode: "allowance",
  timeZone: "Asia/Shanghai",
  essentialDailyWarnUsd: 1,
  essentialMonthlyWarnUsd: 20,
  leisureDailyCapUsd: 0.05,
  leisureMonthlyCapUsd: 1,
  maxWatchFramesPerDay: 4,
  maxFramesPerWatch: 4,
  maxListenClipsPerDay: 3,
  maxListenClipSeconds: 60,
  confirmThresholdUsd: 0.01,
  audioProvider: "penguin-go",
  audioModel: "gemini-4-argon",
  visionProvider: "penguin-go",
  visionModel: "gemini-3.8-flash"
};
var KNOWN_SENSE_MODEL_PRICING = {
  "gemini-4-argon": {
    inputUsdPerMtok: 2,
    outputUsdPerMtok: 10,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300
  },
  "gemini-3.8-flash": {
    inputUsdPerMtok: 0.75,
    outputUsdPerMtok: 3.75,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300
  },
  "gemini-3.7-flash": {
    inputUsdPerMtok: 0.75,
    outputUsdPerMtok: 3.75,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300
  },
  "gemini-3.5-flash-lite": {
    inputUsdPerMtok: 0.3,
    outputUsdPerMtok: 2.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300
  },
  "gemini-3.1-flash-lite": {
    inputUsdPerMtok: 0.25,
    outputUsdPerMtok: 1.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300
  },
  "deepseek-flash": {
    inputUsdPerMtok: 0.3,
    outputUsdPerMtok: 1.2,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300
  }
};
function resolveSenseModelPricing(modelId) {
  const clean = (modelId || "").trim().toLowerCase().replace(/^google\//, "");
  return KNOWN_SENSE_MODEL_PRICING[clean] || {
    inputUsdPerMtok: 1.5,
    outputUsdPerMtok: 7.5,
    audioTokensPerSec: 32,
    imageTokensPerFrame: 300
  };
}
function estimateMediaSenseCostUsd(input) {
  if (input.modality === "metadata_only") {
    return 5e-4;
  }
  const pricing = resolveSenseModelPricing(input.modelId);
  const textIn = input.promptTextTokens ?? 200;
  const outTokens = input.expectedOutputTokens ?? (input.modality === "audio_full" ? 320 : 220);
  let mediaIn = 0;
  if (input.modality === "frames") {
    mediaIn = Math.max(1, input.frameCount ?? 4) * pricing.imageTokensPerFrame;
  } else if (input.modality === "audio_clip") {
    mediaIn = Math.max(10, Math.min(90, input.audioSeconds ?? 45)) * pricing.audioTokensPerSec;
  } else if (input.modality === "audio_full") {
    mediaIn = Math.max(60, Math.min(600, input.audioSeconds ?? 240)) * pricing.audioTokensPerSec;
  }
  const raw = (textIn + mediaIn) / 1e6 * pricing.inputUsdPerMtok + outTokens / 1e6 * pricing.outputUsdPerMtok;
  return Number(raw.toFixed(6));
}
function computeActualTokenCostUsd(input) {
  const pricing = resolveSenseModelPricing(input.modelId);
  const raw = Math.max(0, input.promptTokens) / 1e6 * pricing.inputUsdPerMtok + Math.max(0, input.responseTokens) / 1e6 * pricing.outputUsdPerMtok;
  return Number(raw.toFixed(6));
}
function validateBudgetPolicyConfig(input) {
  const merged = { ...DEFAULT_BUDGET_POLICY, ...input || {} };
  if (merged.mode !== "text_only" && merged.mode !== "allowance" && merged.mode !== "ask_before_heavy") {
    throw new Error(`Invalid budget policy mode: ${String(merged.mode)}`);
  }
  const clampUsd = (val, fallback, max = 1e4) => {
    const n = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(n) || n < 0)
      return fallback;
    return Number(Math.min(max, n).toFixed(4));
  };
  const clampInt = (val, fallback, min, max) => {
    const n = typeof val === "number" ? val : Number(val);
    if (!Number.isFinite(n))
      return fallback;
    return Math.max(min, Math.min(max, Math.round(n)));
  };
  if (merged.timeZone) {
    new Intl.DateTimeFormat("en-US", { timeZone: merged.timeZone }).format(0);
  }
  return {
    mode: merged.mode,
    timeZone: merged.timeZone || DEFAULT_BUDGET_POLICY.timeZone,
    essentialDailyWarnUsd: clampUsd(merged.essentialDailyWarnUsd, DEFAULT_BUDGET_POLICY.essentialDailyWarnUsd),
    essentialMonthlyWarnUsd: clampUsd(merged.essentialMonthlyWarnUsd, DEFAULT_BUDGET_POLICY.essentialMonthlyWarnUsd),
    leisureDailyCapUsd: clampUsd(merged.leisureDailyCapUsd, DEFAULT_BUDGET_POLICY.leisureDailyCapUsd),
    leisureMonthlyCapUsd: clampUsd(merged.leisureMonthlyCapUsd, DEFAULT_BUDGET_POLICY.leisureMonthlyCapUsd),
    maxWatchFramesPerDay: clampInt(merged.maxWatchFramesPerDay, DEFAULT_BUDGET_POLICY.maxWatchFramesPerDay, 0, 100),
    maxFramesPerWatch: clampInt(merged.maxFramesPerWatch, DEFAULT_BUDGET_POLICY.maxFramesPerWatch, 1, 8),
    maxListenClipsPerDay: clampInt(merged.maxListenClipsPerDay, DEFAULT_BUDGET_POLICY.maxListenClipsPerDay, 0, 100),
    maxListenClipSeconds: clampInt(merged.maxListenClipSeconds, DEFAULT_BUDGET_POLICY.maxListenClipSeconds, 15, 180),
    confirmThresholdUsd: clampUsd(merged.confirmThresholdUsd, DEFAULT_BUDGET_POLICY.confirmThresholdUsd, 100),
    audioProvider: String(merged.audioProvider || DEFAULT_BUDGET_POLICY.audioProvider).trim() || "penguin-go",
    audioModel: String(merged.audioModel || DEFAULT_BUDGET_POLICY.audioModel).trim() || "gemini-4-argon",
    visionProvider: String(merged.visionProvider || DEFAULT_BUDGET_POLICY.visionProvider).trim() || "penguin-go",
    visionModel: String(merged.visionModel || DEFAULT_BUDGET_POLICY.visionModel).trim() || "gemini-3.8-flash"
  };
}
function authorizeBudgetSpend(request, policyInput, ledger) {
  const nowMs = request.nowMs ?? ledger.now();
  const policy = validateBudgetPolicyConfig(policyInput);
  const modality = request.modality ?? "metadata_only";
  const estimatedUsd = Number(Math.max(0, request.estimatedUsd).toFixed(6));
  if (request.world && request.itemId && request.modality) {
    const cached = ledger.getCachedMediaSense(request.world, request.itemId, request.modality, void 0, nowMs);
    if (cached) {
      return {
        allow: true,
        cached: true,
        reason: "cache_hit",
        estimatedUsd: 0
      };
    }
  }
  const summary = ledger.getSummary(policy, nowMs);
  if (request.track === "essential") {
    let warning;
    if (policy.essentialDailyWarnUsd > 0 && summary.essential.todayUsd + estimatedUsd >= policy.essentialDailyWarnUsd) {
      warning = "essential_daily_warn";
    } else if (policy.essentialMonthlyWarnUsd > 0 && summary.essential.monthUsd + estimatedUsd >= policy.essentialMonthlyWarnUsd) {
      warning = "essential_monthly_warn";
    }
    return {
      allow: true,
      reason: "essential_allowed",
      ...warning ? { warning } : {},
      estimatedUsd
    };
  }
  if (request.world && request.itemId && request.modality) {
    const activeTicket = ledger.findActiveApproval(request.world, request.itemId, request.modality, nowMs);
    if (activeTicket) {
      return {
        allow: true,
        reason: "approved_ticket",
        usedApprovalId: activeTicket.id,
        estimatedUsd
      };
    }
  }
  if (policy.mode === "text_only" && modality !== "metadata_only") {
    return {
      allow: false,
      reason: "policy_text_only",
      fallbackModality: "metadata_only",
      canRequestApproval: true,
      estimatedUsd
    };
  }
  if (modality === "audio_full" && request.trigger !== "user_request") {
    return {
      allow: false,
      reason: "leisure_full_audio_requires_approval",
      requiresApproval: true,
      canRequestApproval: true,
      fallbackModality: "audio_clip",
      estimatedUsd
    };
  }
  if (modality === "frames" && summary.leisure.watchFramesToday >= policy.maxWatchFramesPerDay) {
    return {
      allow: false,
      reason: `leisure_watch_count_cap:${summary.leisure.watchFramesToday}/${policy.maxWatchFramesPerDay}`,
      fallbackModality: "metadata_only",
      canRequestApproval: true,
      estimatedUsd
    };
  }
  if ((modality === "audio_clip" || modality === "audio_full") && summary.leisure.listenClipsToday >= policy.maxListenClipsPerDay) {
    return {
      allow: false,
      reason: `leisure_listen_count_cap:${summary.leisure.listenClipsToday}/${policy.maxListenClipsPerDay}`,
      fallbackModality: "metadata_only",
      canRequestApproval: true,
      estimatedUsd
    };
  }
  if (summary.leisure.todayUsd + estimatedUsd > policy.leisureDailyCapUsd + 1e-9) {
    return {
      allow: false,
      reason: `leisure_daily_cap_reached:${summary.leisure.todayUsd.toFixed(4)}/${policy.leisureDailyCapUsd.toFixed(4)}`,
      fallbackModality: "metadata_only",
      requiresApproval: policy.mode === "ask_before_heavy",
      canRequestApproval: true,
      estimatedUsd
    };
  }
  if (summary.leisure.monthUsd + estimatedUsd > policy.leisureMonthlyCapUsd + 1e-9) {
    return {
      allow: false,
      reason: `leisure_monthly_cap_reached:${summary.leisure.monthUsd.toFixed(4)}/${policy.leisureMonthlyCapUsd.toFixed(4)}`,
      fallbackModality: "metadata_only",
      requiresApproval: policy.mode === "ask_before_heavy",
      canRequestApproval: true,
      estimatedUsd
    };
  }
  if (policy.mode === "ask_before_heavy" && modality !== "metadata_only" && estimatedUsd > policy.confirmThresholdUsd) {
    return {
      allow: false,
      reason: `confirm_threshold_exceeded:${estimatedUsd.toFixed(4)}>${policy.confirmThresholdUsd.toFixed(4)}`,
      requiresApproval: true,
      canRequestApproval: true,
      fallbackModality: "metadata_only",
      estimatedUsd
    };
  }
  return {
    allow: true,
    reason: "leisure_allowed",
    estimatedUsd
  };
}

// ../ema/dist/worlds/bilibili/media-sense.js
function extractBvidFromInput(raw) {
  const trimmed = (raw || "").trim();
  if (!trimmed)
    return null;
  const m = trimmed.match(/\b(BV[a-zA-Z0-9]{8,14})\b/);
  return m ? m[1] : null;
}
function resolveChromeExecutablePath2(explicitPath) {
  return resolveSystemChromeExecutablePath(explicitPath);
}
async function loadPlaywrightChromium2(explicitPath) {
  return loadChromiumLauncher(explicitPath);
}
function resolveProviderCredentials(provider, projectConfigPath) {
  const candidates = [
    projectConfigPath,
    path3.join(process.env.HOME || "", ".penguin", "data", "projects", "default_project", ".project_config.toml")
  ].filter((p) => Boolean(p && fs3.existsSync(p)));
  for (const cfgPath of candidates) {
    try {
      const parsed = parse(fs3.readFileSync(cfgPath, "utf8"));
      const entry = parsed?.providers?.[provider];
      if (entry && typeof entry === "object") {
        const baseUrl = typeof entry.base_url === "string" && entry.base_url.trim() ? entry.base_url.trim().replace(/\/+$/, "") : provider === "penguin-go" ? "https://go.penguin.ooo/api/v1" : "";
        const apiKey = typeof entry.api_key === "string" ? entry.api_key.trim() : typeof entry.token === "string" ? entry.token.trim() : "";
        if (baseUrl) {
          return { baseUrl, apiKey };
        }
      }
    } catch {
    }
  }
  if (provider === "penguin-go") {
    return { baseUrl: "https://go.penguin.ooo/api/v1", apiKey: "" };
  }
  throw new Error(`Unable to resolve provider '${provider}' base_url from Penguin .project_config.toml`);
}
async function callMmspMultimodalSense(input) {
  const { baseUrl, apiKey } = resolveProviderCredentials(input.provider, input.projectConfigPath);
  if (!apiKey && baseUrl.startsWith("https://")) {
    throw new Error(`Provider '${input.provider}' has no configured api_key/token in .project_config.toml`);
  }
  const contentItems = [
    ...input.inlineItems.map((item) => ({
      type: "inline_data.done",
      data: item.data.toString("base64"),
      mime_type: item.mimeType
    })),
    {
      type: "text.done",
      text: input.prompt
    }
  ];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), Math.max(1e4, input.timeoutMs ?? 6e4));
  try {
    const res = await fetch(`${baseUrl}/stream`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...apiKey ? { Authorization: `Bearer ${apiKey}` } : {}
      },
      body: JSON.stringify({
        model: input.model,
        messages: [
          {
            role: "user",
            content_items: contentItems,
            created_at: (/* @__PURE__ */ new Date()).toISOString()
          }
        ],
        config: {
          max_tokens: input.maxTokens ?? 1024
        }
      }),
      signal: controller.signal
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`MMSP HTTP ${res.status}: ${errText.slice(0, 200)}`);
    }
    if (!res.body) {
      throw new Error("MMSP stream response had no body");
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let dataLines = [];
    let text = "";
    let promptTokens = 0;
    let responseTokens = 0;
    const processBlock = (rawJson) => {
      if (!rawJson || rawJson === "[DONE]")
        return;
      const ev = JSON.parse(rawJson);
      if (ev.error) {
        throw new Error(ev.error.message || ev.error.type || "MMSP upstream error");
      }
      if (ev.event_type === "delta" && Array.isArray(ev.content_items)) {
        for (const item of ev.content_items) {
          if (item.type === "text.delta" && typeof item.text === "string") {
            text += item.text;
          } else if (item.type === "text.done" && typeof item.text === "string" && !text) {
            text += item.text;
          }
        }
      }
      if (ev.event_type === "stop" && ev.usage_metadata) {
        promptTokens = Number(ev.usage_metadata.prompt_tokens || 0);
        responseTokens = Number(ev.usage_metadata.response_tokens || 0);
      }
    };
    for (; ; ) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = done ? "" : lines.pop() ?? "";
      for (const rawLine of lines) {
        const line = rawLine.replace(/\r$/, "");
        if (line === "") {
          if (dataLines.length > 0) {
            processBlock(dataLines.join("\n"));
            dataLines = [];
          }
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).replace(/^ /, ""));
        }
      }
      if (done)
        break;
    }
    if (dataLines.length > 0) {
      processBlock(dataLines.join("\n"));
    }
    const costUsd = computeActualTokenCostUsd({
      modelId: input.model,
      promptTokens,
      responseTokens
    });
    return {
      text: text.trim(),
      promptTokens,
      responseTokens,
      costUsd,
      provider: input.provider,
      model: input.model
    };
  } finally {
    clearTimeout(timeout);
  }
}
async function openAuthenticatedBilibiliPage(options) {
  const chromium = await loadPlaywrightChromium2();
  const profileDir = path3.resolve(options.userDataDir ?? ".bilibili-profile");
  fs3.mkdirSync(profileDir, { recursive: true });
  const executablePath = resolveChromeExecutablePath2(options.executablePath);
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: options.headless ?? true,
    ...executablePath ? { executablePath } : {},
    viewport: { width: 1280, height: 900 },
    userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    locale: "zh-CN",
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"]
  });
  let cookies = await context.cookies("https://www.bilibili.com").catch(() => []);
  let authenticated = cookies.some((c) => c.name === "SESSDATA" && Boolean(c.value));
  if (!authenticated && options.userDataDir) {
    const siblingCookieFile = path3.join(path3.dirname(profileDir), "bilibili-cookies.json");
    if (fs3.existsSync(siblingCookieFile)) {
      try {
        const saved = JSON.parse(fs3.readFileSync(siblingCookieFile, "utf8"));
        if (saved?.cookies?.SESSDATA) {
          const toInject = Object.entries(saved.cookies).filter(([name, value]) => Boolean(name && value)).map(([name, value]) => ({
            name,
            value,
            domain: ".bilibili.com",
            path: "/",
            secure: true,
            httpOnly: name === "SESSDATA",
            sameSite: "Lax"
          }));
          if (toInject.length > 0) {
            await context.addCookies(toInject);
            cookies = await context.cookies("https://www.bilibili.com").catch(() => []);
            authenticated = cookies.some((c) => c.name === "SESSDATA" && Boolean(c.value));
          }
        }
      } catch {
      }
    }
  }
  const existingPages = context.pages();
  const page = existingPages.length > 0 ? existingPages[0] : await context.newPage();
  const url = `https://www.bilibili.com/video/${options.bvid}`;
  await page.goto(url, {
    waitUntil: "domcontentloaded",
    timeout: Math.max(1e4, options.timeoutMs ?? 3e4)
  });
  await page.waitForTimeout(1500);
  if (!authenticated) {
    const nav = await checkInPageBilibiliNav(page);
    if (nav.authenticated)
      authenticated = true;
  }
  return {
    context,
    page,
    authenticated,
    url,
    close: async () => {
      await page.close().catch(() => {
      });
      await context.close().catch(() => {
      });
    }
  };
}
async function extractVideoMetadataFromPage(page, bvid, url) {
  await page.evaluate(() => window.scrollBy(0, 650)).catch(() => {
  });
  await page.waitForTimeout(900);
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {
  });
  return page.evaluate(({ bv, pageUrl }) => {
    const bodyText = (document.body?.innerText || "").slice(0, 1200);
    const initState = window.__INITIAL_STATE__ || {};
    const videoData = initState.videoData || {};
    const playinfo = window.__playinfo__ || {};
    const captchaRequired = /安全验证|请完成验证|验证码|geetest|人机验证/i.test(bodyText) && !videoData.title;
    const title = String(videoData.title || document.querySelector("h1.video-title, h1")?.textContent || document.title || "").replace(/\s+/g, " ").trim().slice(0, 140);
    const author = String(videoData.owner?.name || document.querySelector(".up-name, .username")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60);
    const desc = String(videoData.desc || document.querySelector(".desc-info-text, .basic-desc-info")?.textContent || "").replace(/\s+/g, " ").trim().slice(0, 500);
    const tname = String(videoData.tname || "").trim();
    const durationSec = Number(videoData.duration || 0);
    const rawTags = Array.isArray(initState.tags) ? initState.tags : [];
    const tags = rawTags.map((t) => String(t?.tag_name || "").trim()).filter(Boolean).slice(0, 12);
    const stat = videoData.stat || {};
    const stats = {
      ...typeof stat.view === "number" ? { view: stat.view } : {},
      ...typeof stat.like === "number" ? { like: stat.like } : {},
      ...typeof stat.coin === "number" ? { coin: stat.coin } : {},
      ...typeof stat.favorite === "number" ? { favorite: stat.favorite } : {},
      ...typeof stat.danmaku === "number" ? { danmaku: stat.danmaku } : {},
      ...typeof stat.reply === "number" ? { reply: stat.reply } : {}
    };
    const rawPic = String(videoData.pic || "");
    const coverUrl = rawPic.startsWith("//") ? `https:${rawPic}` : rawPic.startsWith("http") ? rawPic : void 0;
    const topComments = [];
    const seenComments = /* @__PURE__ */ new Set();
    const pushComment = (cAuthor, cContent) => {
      const clean = cContent.replace(/\s+/g, " ").trim().slice(0, 180);
      if (!clean || clean.length < 2 || seenComments.has(clean))
        return;
      seenComments.add(clean);
      topComments.push({
        author: cAuthor.replace(/\s+/g, " ").trim().slice(0, 40) || "B\u7AD9\u7F51\u53CB",
        content: clean
      });
    };
    document.querySelectorAll(".reply-item, .list-item").forEach((el) => {
      if (topComments.length >= 8)
        return;
      const cAuthor = el.querySelector(".user-name, .name")?.textContent || "";
      const cText = el.querySelector(".reply-content, .text")?.textContent || "";
      if (cText)
        pushComment(cAuthor, cText);
    });
    const dashAudios = Array.isArray(playinfo?.data?.dash?.audio) ? playinfo.data.dash.audio : [];
    let audioUrl = null;
    if (dashAudios.length > 0) {
      const sorted = [...dashAudios].sort((a, b) => Number(a?.bandwidth || 999999) - Number(b?.bandwidth || 999999));
      audioUrl = sorted[0]?.baseUrl || sorted[0]?.base_url || (Array.isArray(sorted[0]?.backupUrl) ? sorted[0].backupUrl[0] : null) || null;
    }
    return {
      captchaRequired,
      audioUrl,
      metadata: {
        bvid: bv,
        url: pageUrl,
        title,
        author,
        desc,
        tname,
        durationSec,
        tags,
        stats,
        ...coverUrl ? { coverUrl } : {},
        topComments,
        hasAudioStream: Boolean(audioUrl)
      }
    };
  }, { bv: bvid, pageUrl: url });
}
async function inspectBilibiliVideoViaBrowser(options) {
  const bvid = extractBvidFromInput(options.bvid);
  if (!bvid) {
    return {
      success: false,
      authenticated: false,
      modality: "metadata_only",
      bvid: options.bvid,
      url: "",
      message: `Invalid Bilibili BV id or URL: ${options.bvid}`
    };
  }
  const session = await openAuthenticatedBilibiliPage({ ...options, bvid });
  try {
    const { metadata, captchaRequired } = await extractVideoMetadataFromPage(session.page, bvid, session.url);
    if (captchaRequired) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        captchaRequired: true,
        message: "Bilibili triggered a verification/CAPTCHA gate while opening this video."
      };
    }
    return {
      success: Boolean(metadata.title),
      authenticated: session.authenticated,
      modality: "metadata_only",
      bvid,
      url: session.url,
      metadata,
      message: metadata.title ? `Inspected Bilibili video ${bvid} (${metadata.title}).` : `Opened ${session.url} but could not read video metadata.`
    };
  } finally {
    await session.close();
  }
}
async function watchBilibiliVideoFramesViaBrowser(options) {
  const bvid = extractBvidFromInput(options.bvid);
  if (!bvid) {
    return {
      success: false,
      authenticated: false,
      modality: "metadata_only",
      bvid: options.bvid,
      url: "",
      honestyHint: "\u672A\u80FD\u6253\u5F00\u89C6\u9891\uFF0C\u4E25\u7981\u4F2A\u9020\u89C2\u611F\u3002",
      message: `Invalid Bilibili BV id or URL: ${options.bvid}`
    };
  }
  const maxFrames = Math.max(1, Math.min(options.maxFrames ?? 4, 6));
  const session = await openAuthenticatedBilibiliPage({ ...options, bvid });
  try {
    const { metadata, captchaRequired } = await extractVideoMetadataFromPage(session.page, bvid, session.url);
    if (captchaRequired) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        captchaRequired: true,
        honestyHint: "B\u7AD9\u89E6\u53D1\u9A8C\u8BC1\uFF0C\u672A\u770B\u5230\u753B\u9762\u3002",
        message: "Bilibili triggered a verification/CAPTCHA gate while watching this video."
      };
    }
    const frames = [];
    const playerLocator = session.page.locator("#bilibili-player video, .bpx-player-video-wrap, #bilibili-player").first();
    const hasPlayer = await playerLocator.count().catch(() => 0) > 0;
    if (hasPlayer) {
      const ratios = maxFrames === 1 ? [0.25] : maxFrames === 2 ? [0.2, 0.65] : [0.15, 0.45, 0.75, 0.9].slice(0, maxFrames);
      for (const ratio of ratios) {
        await session.page.evaluate((r) => {
          const v = document.querySelector("video");
          if (v && Number.isFinite(v.duration) && v.duration > 2) {
            v.muted = true;
            v.currentTime = Math.max(0.5, Math.min(v.duration - 0.5, v.duration * r));
          }
        }, ratio).catch(() => {
        });
        await session.page.waitForTimeout(550);
        const shot = await playerLocator.screenshot({ type: "jpeg", quality: 68 }).catch(() => null);
        if (shot && Buffer.isBuffer(shot) && shot.length > 0) {
          frames.push(shot);
        }
      }
    }
    if (frames.length === 0) {
      const shot = await session.page.screenshot({ type: "jpeg", quality: 68 }).catch(() => null);
      if (shot && Buffer.isBuffer(shot))
        frames.push(shot);
    }
    if (frames.length === 0) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        metadata,
        honestyHint: "\u672A\u80FD\u622A\u53D6\u5230\u89C6\u9891\u753B\u9762\uFF0C\u4EC5\u8BFB\u53D6\u5230\u9875\u9762\u6587\u672C\u5143\u6570\u636E\u3002",
        message: "Failed to capture video frames."
      };
    }
    const caller = options.senseCaller ?? callMmspMultimodalSense;
    const senseRes = await caller({
      provider: options.provider,
      model: options.model,
      inlineItems: frames.map((data) => ({ mimeType: "image/jpeg", data })),
      prompt: [
        `\u4F60\u662F\u4E00\u4E2A\u5BA2\u89C2\u7684\u89C6\u89C9\u611F\u77E5\u5668\uFF08\u4E0D\u8981\u626E\u6F14\u4EFB\u4F55\u89D2\u8272\uFF0C\u4E5F\u4E0D\u8981\u7528\u7B2C\u4E00\u4EBA\u79F0\u804A\u5929\uFF09\u3002`,
        `\u89C6\u9891\u6807\u9898\uFF1A${metadata.title}\uFF08UP\u4E3B\uFF1A${metadata.author || "\u672A\u77E5"}\uFF09\u3002`,
        `\u4E0A\u9762\u662F\u8BE5\u89C6\u9891\u7684 ${frames.length} \u5F20\u5173\u952E\u5E27\u622A\u56FE\u3002\u8BF7\u7528 2-4 \u53E5\u7B80\u660E\u4E2D\u6587\u5BA2\u89C2\u63CF\u8FF0\u753B\u9762\u98CE\u683C\u3001\u4E3B\u8981\u5185\u5BB9\u3001\u60C5\u7EEA\u6C1B\u56F4\u4EE5\u53CA\u753B\u9762\u91CC\u51FA\u73B0\u7684\u6587\u5B57/\u6B4C\u8BCD\uFF08\u5982\u6709\uFF09\u3002`
      ].join("\n"),
      maxTokens: 1024,
      projectConfigPath: options.projectConfigPath
    });
    return {
      success: true,
      authenticated: session.authenticated,
      modality: "frames",
      bvid,
      url: session.url,
      provider: senseRes.provider,
      model: senseRes.model,
      frameCount: frames.length,
      promptTokens: senseRes.promptTokens,
      responseTokens: senseRes.responseTokens,
      costUsd: senseRes.costUsd,
      metadata,
      observation: senseRes.text,
      honestyHint: `\u5DF2\u67E5\u770B ${frames.length} \u5F20\u771F\u5B9E\u89C6\u9891\u5173\u952E\u5E27\uFF08\u4F46\u672A\u542C\u97F3\u9891\uFF0C\u4E0D\u8981\u5047\u88C5\u542C\u8FC7\u65CB\u5F8B\u6216\u58F0\u7EBF\uFF09\u3002`,
      message: `Watched ${frames.length} keyframes of ${bvid} via ${senseRes.model}.`
    };
  } finally {
    await session.close();
  }
}
async function listenBilibiliVideoAudioViaBrowser(options) {
  const bvid = extractBvidFromInput(options.bvid);
  if (!bvid) {
    return {
      success: false,
      authenticated: false,
      modality: "metadata_only",
      bvid: options.bvid,
      url: "",
      honestyHint: "\u672A\u80FD\u6253\u5F00\u89C6\u9891\uFF0C\u4E25\u7981\u4F2A\u9020\u542C\u611F\u3002",
      message: `Invalid Bilibili BV id or URL: ${options.bvid}`
    };
  }
  const targetSeconds = options.modality === "audio_full" ? Math.max(60, Math.min(options.clipSeconds ?? 240, 300)) : Math.max(15, Math.min(options.clipSeconds ?? 45, 90));
  const session = await openAuthenticatedBilibiliPage({ ...options, bvid });
  try {
    const { metadata, audioUrl, captchaRequired } = await extractVideoMetadataFromPage(session.page, bvid, session.url);
    if (captchaRequired) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        captchaRequired: true,
        honestyHint: "B\u7AD9\u89E6\u53D1\u9A8C\u8BC1\uFF0C\u672A\u5B9E\u9645\u542C\u8FC7\u97F3\u9891\u3002",
        message: "Bilibili triggered a verification/CAPTCHA gate while opening this video."
      };
    }
    if (!audioUrl) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        metadata,
        honestyHint: "\u8BE5\u89C6\u9891\u672A\u66B4\u9732 DASH \u97F3\u9891\u8F68\uFF0C\u4EC5\u8BFB\u53D6\u4E86\u9875\u9762\u5143\u6570\u636E\uFF08\u672A\u5B9E\u9645\u542C\u8FC7\u97F3\u9891\uFF0C\u4E25\u7981\u5047\u88C5\u542C\u8FC7\uFF09\u3002",
        message: `No DASH audio stream found in __playinfo__ for ${bvid}.`
      };
    }
    const decoded = await session.page.evaluate(async ({ streamUrl, maxSec, explicitStart, isFull }) => {
      try {
        const resp = await fetch(streamUrl, {
          credentials: "omit",
          referrer: window.location.href
        });
        if (!resp.ok) {
          return { ok: false, error: `Audio stream HTTP ${resp.status}` };
        }
        const rawBuf = await resp.arrayBuffer();
        if (rawBuf.byteLength === 0) {
          return { ok: false, error: "Empty audio stream buffer" };
        }
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const actx = new AudioCtx();
        let audioBuffer;
        try {
          audioBuffer = await actx.decodeAudioData(rawBuf.slice(0));
        } finally {
          await actx.close().catch(() => {
          });
        }
        const totalDur = audioBuffer.duration;
        const startSec = explicitStart !== null ? Math.max(0, Math.min(totalDur - 5, explicitStart)) : isFull ? 0 : totalDur > maxSec + 20 ? Math.min(28, Math.floor(totalDur * 0.2)) : 0;
        const actualSec = Math.max(1, Math.min(maxSec, totalDur - startSec));
        const targetSr = 12e3;
        const targetLen = Math.max(1, Math.floor(actualSec * targetSr));
        const offline = new OfflineAudioContext(1, targetLen, targetSr);
        const src = offline.createBufferSource();
        src.buffer = audioBuffer;
        src.connect(offline.destination);
        src.start(0, startSec, actualSec);
        const rendered = await offline.startRendering();
        const samples = rendered.getChannelData(0);
        const dataSize = samples.length * 2;
        const wavBuf = new ArrayBuffer(44 + dataSize);
        const view = new DataView(wavBuf);
        const writeStr = (off2, s) => {
          for (let i = 0; i < s.length; i++)
            view.setUint8(off2 + i, s.charCodeAt(i));
        };
        writeStr(0, "RIFF");
        view.setUint32(4, 36 + dataSize, true);
        writeStr(8, "WAVE");
        writeStr(12, "fmt ");
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, targetSr, true);
        view.setUint32(28, targetSr * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeStr(36, "data");
        view.setUint32(40, dataSize, true);
        let off = 44;
        for (let i = 0; i < samples.length; i++) {
          const clamped = Math.max(-1, Math.min(1, samples[i]));
          view.setInt16(off, clamped < 0 ? clamped * 32768 : clamped * 32767, true);
          off += 2;
        }
        const bytes = new Uint8Array(wavBuf);
        const chunks = [];
        const chunkSize = 32768;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
        }
        return {
          ok: true,
          base64: btoa(chunks.join("")),
          startSec: Math.round(startSec),
          actualSec: Math.round(actualSec),
          totalDur: Math.round(totalDur)
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }, {
      streamUrl: audioUrl,
      maxSec: targetSeconds,
      explicitStart: typeof options.startSeconds === "number" ? options.startSeconds : null,
      isFull: options.modality === "audio_full"
    });
    if (!decoded?.ok || !decoded.base64) {
      return {
        success: false,
        authenticated: session.authenticated,
        modality: "metadata_only",
        bvid,
        url: session.url,
        metadata,
        honestyHint: "\u97F3\u9891\u6D41\u89E3\u7801\u5931\u8D25\uFF0C\u4EC5\u8BFB\u53D6\u4E86\u9875\u9762\u5143\u6570\u636E\uFF08\u672A\u5B9E\u9645\u542C\u8FC7\u97F3\u9891\uFF0C\u4E25\u7981\u5047\u88C5\u542C\u8FC7\uFF09\u3002",
        message: `Audio slice decode failed: ${decoded?.error || "unknown"}`
      };
    }
    const wavBuffer = Buffer.from(decoded.base64, "base64");
    const caller = options.senseCaller ?? callMmspMultimodalSense;
    const senseRes = await caller({
      provider: options.provider,
      model: options.model,
      inlineItems: [{ mimeType: "audio/wav", data: wavBuffer }],
      prompt: [
        `\u4F60\u662F\u4E00\u4E2A\u5BA2\u89C2\u7684\u542C\u89C9\u611F\u77E5\u5668\uFF08\u4E0D\u8981\u626E\u6F14\u4EFB\u4F55\u89D2\u8272\uFF0C\u4E5F\u4E0D\u8981\u7528\u7B2C\u4E00\u4EBA\u79F0\u548C\u7528\u6237\u804A\u5929\uFF09\u3002`,
        `\u8FD9\u662F B\u7AD9\u89C6\u9891\u300C${metadata.title}\u300D\uFF08UP\u4E3B\uFF1A${metadata.author || "\u672A\u77E5"}\uFF09\u4ECE\u7B2C ${decoded.startSec} \u79D2\u8D77\u7684 ${decoded.actualSec} \u79D2\u771F\u5B9E\u97F3\u9891\u7247\u6BB5\u3002`,
        `\u8BF7\u7528 3-4 \u53E5\u76F4\u767D\u3001\u63A5\u5730\u6C14\u7684\u65E5\u5E38\u4E2D\u6587\u5982\u5B9E\u63CF\u8FF0\u4F60\u542C\u5230\u7684\uFF08\u5C11\u7528\u751F\u786C\u7684\u4E50\u7406/\u4E50\u8BC4\u672F\u8BED\uFF09\uFF1A1) \u662F\u5531\u6B4C\u3001\u7FFB\u5531\u3001\u8BF4\u8BDD\u8FD8\u662F\u7EAF\u97F3\u4E50\uFF1B2) \u5927\u6982\u6709\u4EC0\u4E48\u4E50\u5668\u3001\u8282\u594F\u8F7B\u5FEB\u8FD8\u662F\u8212\u7F13\u3001\u54EA\u4E00\u5904\u7A81\u7136\u53D8\u597D\u542C\u6216\u6709\u8D77\u4F0F\uFF1B3) \u58F0\u97F3\u542C\u8D77\u6765\u4EC0\u4E48\u611F\u89C9\uFF08\u8F6F\u8F6F\u7684/\u6E05\u4EAE/\u6E29\u67D4/\u6709\u529B\u91CF\u7B49\uFF0C\u7EAF\u97F3\u4E50\u6CE8\u660E\u6CA1\u4EBA\u5531\uFF09\uFF1B4) \u8BA9\u4EBA\u5370\u8C61\u6700\u6DF1\u7684\u4E00\u4E2A\u5C0F\u77AC\u95F4\u3002`
      ].join("\n"),
      maxTokens: 1024,
      projectConfigPath: options.projectConfigPath
    });
    return {
      success: true,
      authenticated: session.authenticated,
      modality: options.modality,
      bvid,
      url: session.url,
      provider: senseRes.provider,
      model: senseRes.model,
      audioSeconds: decoded.actualSec,
      promptTokens: senseRes.promptTokens,
      responseTokens: senseRes.responseTokens,
      costUsd: senseRes.costUsd,
      metadata,
      observation: senseRes.text,
      honestyHint: `\u5DF2\u771F\u5B9E\u542C\u8FC7\u8BE5\u89C6\u9891 ${decoded.startSec}s\u2013${decoded.startSec + decoded.actualSec}s \u5171 ${decoded.actualSec} \u79D2\u97F3\u9891\uFF1B\u5206\u4EAB\u65F6\u8BF7\u6D88\u5316\u6210\u4F60\u81EA\u5DF1\u7684\u81EA\u7136\u53E3\u8BED\u611F\u53D7\uFF0C\u4E0D\u8981\u7167\u6284\u4E50\u8BC4\u8154\u672F\u8BED\u3002`,
      message: `Listened to ${decoded.actualSec}s audio of ${bvid} via ${senseRes.model}.`
    };
  } finally {
    await session.close();
  }
}

// ../ema/dist/worlds/bilibili/world.js
import fs4 from "node:fs";
import path4 from "node:path";
import { DatabaseSync as DatabaseSync6 } from "node:sqlite";
var BilibiliWorld = class extends EmaWorld {
  rooms;
  videoTargets;
  dmTargets;
  ownerUid;
  ownerName;
  cookies;
  commentPollInterval;
  dmPollInterval;
  dbPath;
  danmakuSender;
  commentSender;
  dmSender;
  dynamicSender;
  danmakuSubscriber;
  commentFetcher;
  dmFetcher;
  bannedWords;
  bannedWordAction;
  contentFilter;
  spamKeywords;
  filterEntryNotices;
  rateLimits;
  env;
  passive;
  seenIds = /* @__PURE__ */ new Set();
  messageHistory = /* @__PURE__ */ new Map();
  recentDanmaku = /* @__PURE__ */ new Map();
  recentComments = /* @__PURE__ */ new Map();
  recentDms = /* @__PURE__ */ new Map();
  dispatchesHistory = [];
  // Rate limiting timestamps tracking
  lastDanmakuTimestamps = /* @__PURE__ */ new Map();
  lastCommentTimestamps = /* @__PURE__ */ new Map();
  lastDmTimestamps = /* @__PURE__ */ new Map();
  lastDynamicTime = 0;
  storageStatePath;
  userDataDir;
  // Sliding duplicate barrage detector: key -> timestamp
  recentBarrageBursts = /* @__PURE__ */ new Map();
  active = false;
  commentTimer = null;
  dmTimer = null;
  streamDisposables = [];
  db = null;
  insertSeenStmt = null;
  selectAllSeenStmt = null;
  timezone;
  commentLikeSender;
  feedBrowser;
  loginSessionFactory;
  lastBrowseAt = null;
  lastBrowseCount = 0;
  lastBrowseError = null;
  lastBrowseAuthenticated = false;
  authUid = null;
  authUname = null;
  authCheckedOnDisk = false;
  activeQrSession = null;
  // Statements for social primitives (RFC-0002)
  insertSocialNodeStmt = null;
  selectSocialNodeStmt = null;
  selectSocialNodeByHandleStmt = null;
  insertSocialChannelStmt = null;
  selectSocialChannelStmt = null;
  selectAllSocialChannelsStmt = null;
  insertSocialItemStmt = null;
  selectSocialItemStmt = null;
  selectSocialItemsByChannelStmt = null;
  selectSocialRepliesStmt = null;
  runtimeCtx = null;
  budgetRuntime = null;
  videoInspector = inspectBilibiliVideoViaBrowser;
  videoWatcher = watchBilibiliVideoFramesViaBrowser;
  videoListener = listenBilibiliVideoAudioViaBrowser;
  attachBudgetRuntime(runtime) {
    this.budgetRuntime = {
      getLedger: runtime.getLedger,
      getPolicy: runtime.getPolicy,
      projectConfigPath: runtime.projectConfigPath,
      senseCaller: runtime.senseCaller
    };
    if (runtime.videoInspector)
      this.videoInspector = runtime.videoInspector;
    if (runtime.videoWatcher)
      this.videoWatcher = runtime.videoWatcher;
    if (runtime.videoListener)
      this.videoListener = runtime.videoListener;
  }
  constructor(options = {}) {
    super();
    this.rooms = (options.rooms ?? ["123456"]).map((r) => r.replace(/^room:/, "").trim());
    this.videoTargets = (options.videoTargets ?? []).map((v) => {
      const trimmed = v.trim();
      if (trimmed.startsWith("video:") || trimmed.startsWith("opus:"))
        return trimmed;
      return `video:${trimmed}`;
    });
    this.dmTargets = (options.dmTargets ?? []).map((d) => d.replace(/^dm:/, "").trim());
    if (options.ownerUid) {
      this.ownerUid = options.ownerUid.replace(/^user:/, "").trim();
    }
    if (options.ownerName) {
      this.ownerName = options.ownerName.trim() || void 0;
    }
    if (typeof options.cookies === "string") {
      const map = {};
      for (const pair of options.cookies.split(";")) {
        const [k, ...v] = pair.trim().split("=");
        if (k && v.length > 0)
          map[k.trim()] = v.join("=").trim();
      }
      this.cookies = map;
    } else if (options.cookies) {
      this.cookies = { ...options.cookies };
    }
    const defaultStatePath = path4.resolve(process.cwd(), "bilibili-storage-state.json");
    const statePath = options.storageStatePath ?? defaultStatePath;
    const defaultCookiePath = path4.resolve(process.cwd(), "bilibili-cookies.json");
    const cookiePath = options.cookiePath ?? defaultCookiePath;
    if (!this.cookies) {
      const mergedCookies = {};
      let detectedUid;
      if (fs4.existsSync(cookiePath)) {
        try {
          const saved = JSON.parse(fs4.readFileSync(cookiePath, "utf8"));
          if (saved.cookies)
            Object.assign(mergedCookies, saved.cookies);
          if (saved.uid)
            detectedUid = String(saved.uid);
        } catch {
        }
      }
      if (fs4.existsSync(statePath)) {
        try {
          const state = JSON.parse(fs4.readFileSync(statePath, "utf8"));
          if (Array.isArray(state.cookies)) {
            for (const c of state.cookies) {
              if (c.name && c.value)
                mergedCookies[c.name] = c.value;
            }
            if (mergedCookies["DedeUserID"] && !detectedUid) {
              detectedUid = mergedCookies["DedeUserID"];
            }
          }
        } catch {
        }
      }
      if (Object.keys(mergedCookies).length > 0) {
        this.cookies = mergedCookies;
        if (detectedUid && !this.ownerUid) {
          this.ownerUid = detectedUid;
        }
      }
    }
    this.storageStatePath = statePath;
    this.userDataDir = options.userDataDir;
    this.commentPollInterval = options.commentPollInterval ?? 1e4;
    this.dmPollInterval = options.dmPollInterval ?? 1e4;
    this.env = options.env ?? process.env;
    this.passive = options.passive ?? false;
    this.bannedWords = options.bannedWords ?? [];
    this.bannedWordAction = options.bannedWordAction ?? "reject";
    const filterOpt = typeof options.contentFilter === "object" ? options.contentFilter : {};
    const filterEnabled = options.contentFilter !== false;
    this.contentFilter = {
      enabled: filterOpt.enabled ?? filterEnabled,
      filterLocalPaths: filterOpt.filterLocalPaths ?? true,
      filterLocalhost: filterOpt.filterLocalhost ?? true,
      filterSecrets: filterOpt.filterSecrets ?? true,
      filterSystemMarkers: filterOpt.filterSystemMarkers ?? true,
      action: filterOpt.action ?? (options.bannedWordAction ?? "reject")
    };
    this.spamKeywords = options.spamKeywords ?? [];
    this.filterEntryNotices = options.filterEntryNotices ?? true;
    this.rateLimits = {
      danmakuMinIntervalMs: options.rateLimits?.danmakuMinIntervalMs ?? 1e3,
      danmakuMaxPerMinute: options.rateLimits?.danmakuMaxPerMinute ?? 30,
      commentMinIntervalMs: options.rateLimits?.commentMinIntervalMs ?? 3e3,
      dmMinIntervalMs: options.rateLimits?.dmMinIntervalMs ?? 2e3,
      dynamicMinIntervalMs: options.rateLimits?.dynamicMinIntervalMs ?? 15e3
    };
    this.danmakuSender = options.danmakuSender ?? ((roomId, message) => {
    });
    this.commentSender = options.commentSender ?? ((targetId, message) => {
    });
    this.dmSender = options.dmSender ?? ((mid, message) => {
    });
    this.dynamicSender = options.dynamicSender ?? ((text, opt) => {
      return publishBilibiliDynamic(text, {
        userDataDir: this.userDataDir,
        storageStatePath: this.storageStatePath,
        ...opt
      });
    });
    this.danmakuSubscriber = options.danmakuSubscriber;
    this.commentFetcher = options.commentFetcher;
    this.dmFetcher = options.dmFetcher;
    this.commentLikeSender = options.commentLikeSender;
    this.feedBrowser = options.feedBrowser ?? ((opt) => browseBilibiliFeedViaBrowser({
      userDataDir: this.userDataDir,
      ...opt
    }));
    this.loginSessionFactory = options.loginSessionFactory;
    this.timezone = options.timezone ?? "Asia/Shanghai";
    this.dbPath = options.dbPath ?? "/tmp/ema-minimal-workspace/bilibili-state.sqlite";
    this.initSqlite();
    this.loadState();
    this.initSocialPrimitives();
  }
  initSqlite() {
    if (!this.dbPath)
      return;
    try {
      if (this.dbPath !== ":memory:") {
        const dir = path4.dirname(this.dbPath);
        if (!fs4.existsSync(dir)) {
          fs4.mkdirSync(dir, { recursive: true });
        }
      }
      this.db = new DatabaseSync6(this.dbPath);
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS seen_bilibili_events (
          id TEXT PRIMARY KEY,
          type TEXT,
          part_id TEXT,
          timestamp INTEGER
        );
        CREATE TABLE IF NOT EXISTS bilibili_world_state (
          key TEXT PRIMARY KEY,
          value TEXT,
          updated_at INTEGER
        );
        CREATE TABLE IF NOT EXISTS seen_social_nodes (
          id TEXT PRIMARY KEY,
          world TEXT NOT NULL,
          node_kind TEXT NOT NULL,
          name TEXT NOT NULL,
          handle TEXT,
          avatar_url TEXT,
          metadata_json TEXT,
          fetched_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS seen_social_channels (
          id TEXT PRIMARY KEY,
          world TEXT NOT NULL,
          channel_kind TEXT NOT NULL,
          owner_node_id TEXT,
          name TEXT NOT NULL,
          description TEXT,
          linked_channels_json TEXT,
          metadata_json TEXT,
          fetched_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS seen_social_items (
          id TEXT PRIMARY KEY,
          channel_id TEXT NOT NULL,
          author_node_id TEXT NOT NULL,
          name TEXT,
          content TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          fetched_at_ms INTEGER NOT NULL,
          parent_item_id TEXT,
          url TEXT,
          metadata_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_social_items_channel ON seen_social_items(channel_id, created_at_ms DESC);
      `);
      this.insertSeenStmt = this.db.prepare("INSERT OR IGNORE INTO seen_bilibili_events (id, type, part_id, timestamp) VALUES (?, ?, ?, ?)");
      this.selectAllSeenStmt = this.db.prepare("SELECT id FROM seen_bilibili_events");
      this.insertSocialNodeStmt = this.db.prepare(`INSERT INTO seen_social_nodes (id, world, node_kind, name, handle, avatar_url, metadata_json, fetched_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           handle=COALESCE(excluded.handle, seen_social_nodes.handle),
           avatar_url=COALESCE(excluded.avatar_url, seen_social_nodes.avatar_url),
           metadata_json=COALESCE(excluded.metadata_json, seen_social_nodes.metadata_json),
           fetched_at_ms=excluded.fetched_at_ms`);
      this.selectSocialNodeStmt = this.db.prepare("SELECT * FROM seen_social_nodes WHERE id = ?");
      this.selectSocialNodeByHandleStmt = this.db.prepare("SELECT * FROM seen_social_nodes WHERE handle = ?");
      this.insertSocialChannelStmt = this.db.prepare(`INSERT INTO seen_social_channels (id, world, channel_kind, owner_node_id, name, description, linked_channels_json, metadata_json, fetched_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           description=COALESCE(excluded.description, seen_social_channels.description),
           linked_channels_json=COALESCE(excluded.linked_channels_json, seen_social_channels.linked_channels_json),
           metadata_json=COALESCE(excluded.metadata_json, seen_social_channels.metadata_json),
           fetched_at_ms=excluded.fetched_at_ms`);
      this.selectSocialChannelStmt = this.db.prepare("SELECT * FROM seen_social_channels WHERE id = ?");
      this.selectAllSocialChannelsStmt = this.db.prepare("SELECT * FROM seen_social_channels");
      this.insertSocialItemStmt = this.db.prepare(`INSERT INTO seen_social_items (id, channel_id, author_node_id, name, content, created_at_iso, created_at_ms, fetched_at_ms, parent_item_id, url, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           content=excluded.content,
           name=COALESCE(excluded.name, seen_social_items.name),
           parent_item_id=COALESCE(excluded.parent_item_id, seen_social_items.parent_item_id),
           url=COALESCE(excluded.url, seen_social_items.url),
           metadata_json=COALESCE(excluded.metadata_json, seen_social_items.metadata_json),
           fetched_at_ms=excluded.fetched_at_ms`);
      this.selectSocialItemStmt = this.db.prepare("SELECT * FROM seen_social_items WHERE id = ?");
      this.selectSocialItemsByChannelStmt = this.db.prepare("SELECT * FROM seen_social_items WHERE channel_id = ? ORDER BY created_at_ms DESC");
      this.selectSocialRepliesStmt = this.db.prepare("SELECT * FROM seen_social_items WHERE parent_item_id = ? ORDER BY created_at_ms ASC");
    } catch (err) {
      console.error("[BilibiliWorld] Failed to initialize SQLite database:", err);
    }
  }
  loadState() {
    if (!this.db || !this.selectAllSeenStmt)
      return;
    try {
      const rows = this.selectAllSeenStmt.all();
      for (const row of rows) {
        if (row && typeof row.id === "string") {
          this.seenIds.add(row.id);
        }
      }
    } catch (err) {
      console.error("[BilibiliWorld] Failed to load state from SQLite:", err);
    }
  }
  saveState(id, type, partId) {
    this.seenIds.add(id);
    if (!this.db || !this.insertSeenStmt)
      return;
    try {
      this.insertSeenStmt.run(id, type, partId, Date.now());
    } catch (err) {
      console.error("[BilibiliWorld] Failed to save seen event to SQLite:", err);
    }
  }
  initSocialPrimitives() {
    const ownerUid = this.ownerUid || "default";
    const ownerNodeId = this.ownerUid ? `bilibili:person:${this.ownerUid}` : "bilibili:person:default";
    const spaceChannelId = `bilibili:space:${ownerUid}`;
    const dynamicChannelId = `bilibili:dynamic:${ownerUid}`;
    const feedChannelId = `bilibili:feed:${ownerUid}`;
    const liveRoomChannelIds = this.rooms.map((r) => `bilibili:live_room:${r}`);
    const videoChannelIds = this.videoTargets.map((v) => `bilibili:video:${v.replace(/^(video|opus):/, "")}`);
    const allChannelIds = [
      spaceChannelId,
      dynamicChannelId,
      feedChannelId,
      ...liveRoomChannelIds,
      ...videoChannelIds
    ];
    const ownerName = this.ownerName ? this.ownerName : this.ownerUid ? `Bilibili Creator (${this.ownerUid})` : "Bilibili Companion";
    this.indexSocialNode({
      id: ownerNodeId,
      world: "bilibili",
      node_kind: "person",
      name: ownerName,
      handle: this.ownerUid || "default",
      channelIds: allChannelIds,
      metadata: {
        ownerUid: this.ownerUid
      }
    });
    this.indexSocialChannel({
      id: spaceChannelId,
      world: "bilibili",
      channel_kind: "space",
      ownerNodeId,
      name: `${ownerName}\u7684\u7A7A\u95F4`,
      description: "Bilibili \u4E2A\u4EBA\u4E3B\u9875\u4E0E\u7A7A\u95F4\u805A\u5408\u9891\u9053",
      linkedChannelIds: [dynamicChannelId, ...liveRoomChannelIds],
      metadata: { ownerUid: this.ownerUid }
    });
    this.indexSocialChannel({
      id: dynamicChannelId,
      world: "bilibili",
      channel_kind: "dynamic",
      ownerNodeId,
      name: `${ownerName}\u7684\u52A8\u6001`,
      description: "Bilibili \u52A8\u6001\u53D1\u5E03\u4E0E\u4EA4\u4E92\u6D41",
      linkedChannelIds: [spaceChannelId, feedChannelId, ...liveRoomChannelIds],
      metadata: { ownerUid: this.ownerUid }
    });
    this.indexSocialChannel({
      id: feedChannelId,
      world: "bilibili",
      channel_kind: "feed",
      ownerNodeId,
      name: `${ownerName}\u7684B\u7AD9\u63A8\u8350\u6D41`,
      description: "\u901A\u8FC7\u771F\u5B9E Playwright \u6D4F\u89C8\u5668\u6D4F\u89C8\u7684 B \u7AD9\u9996\u9875\u63A8\u8350\u4E0E\u5173\u952E\u8BCD\u641C\u7D22\u4FE1\u606F\u6D41",
      linkedChannelIds: [spaceChannelId, dynamicChannelId],
      metadata: { ownerUid: this.ownerUid, userDataDir: this.userDataDir || null }
    });
    for (const room of this.rooms) {
      this.indexSocialChannel({
        id: `bilibili:live_room:${room}`,
        world: "bilibili",
        channel_kind: "live_room",
        ownerNodeId,
        name: `\u76F4\u64AD\u95F4 ${room}`,
        description: `Bilibili \u76F4\u64AD\u95F4\u5F39\u5E55\u4E92\u52A8\u9891\u9053 (${room})`,
        linkedChannelIds: [spaceChannelId, dynamicChannelId],
        metadata: { roomId: room }
      });
    }
    for (const target of this.videoTargets) {
      const cleanBvid = target.replace(/^(video|opus):/, "");
      this.indexSocialChannel({
        id: `bilibili:video:${cleanBvid}`,
        world: "bilibili",
        channel_kind: "video",
        ownerNodeId,
        name: `\u89C6\u9891 ${cleanBvid}`,
        description: `Bilibili \u89C6\u9891\u8BC4\u8BBA\u4E0E\u4E92\u52A8\u9891\u9053 (${cleanBvid})`,
        linkedChannelIds: [spaceChannelId],
        metadata: { bvid: cleanBvid, targetId: target }
      });
    }
  }
  indexSocialNode(node) {
    const fetchedAtMs = Date.now();
    if (this.db && this.insertSocialNodeStmt) {
      this.insertSocialNodeStmt.run(node.id, node.world, node.node_kind, node.name, node.handle ?? null, node.avatarUrl ?? null, node.metadata ? JSON.stringify(node.metadata) : null, fetchedAtMs);
    }
    return node;
  }
  getSocialNode(id) {
    if (this.db && this.selectSocialNodeStmt) {
      let row = this.selectSocialNodeStmt.get(id);
      if (!row && !id.startsWith("bilibili:person:")) {
        row = this.selectSocialNodeStmt.get(`bilibili:person:${id}`);
      }
      if (!row && this.selectSocialNodeByHandleStmt) {
        row = this.selectSocialNodeByHandleStmt.get(id);
      }
      if (row) {
        const channelRows = this.selectAllSocialChannelsStmt?.all();
        const channelIds = (channelRows || []).filter((c) => c.owner_node_id === row.id).map((c) => String(c.id));
        return {
          id: String(row.id),
          world: String(row.world),
          node_kind: String(row.node_kind),
          name: String(row.name),
          handle: row.handle ? String(row.handle) : void 0,
          avatarUrl: row.avatar_url ? String(row.avatar_url) : void 0,
          channelIds: channelIds.length > 0 ? channelIds : void 0,
          metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : void 0
        };
      }
    }
    return null;
  }
  indexSocialChannel(channel) {
    const fetchedAtMs = Date.now();
    if (this.db && this.insertSocialChannelStmt) {
      this.insertSocialChannelStmt.run(channel.id, channel.world, channel.channel_kind, channel.ownerNodeId ?? null, channel.name, channel.description ?? null, channel.linkedChannelIds ? JSON.stringify(channel.linkedChannelIds) : null, channel.metadata ? JSON.stringify(channel.metadata) : null, fetchedAtMs);
    }
    return channel;
  }
  getSocialChannel(id) {
    const channels = this.listSocialChannels();
    let found = channels.find((c) => c.id === id);
    if (found)
      return found;
    const norm = id.toLowerCase();
    const cleanTarget = norm.replace(/^(bilibili:)?(live_room:|room:|video:|opus:)/, "");
    found = channels.find((c) => {
      const cIdLower = c.id.toLowerCase();
      if (cIdLower === norm)
        return true;
      if (norm === "dynamic" && c.channel_kind === "dynamic")
        return true;
      if (norm === "space" && c.channel_kind === "space")
        return true;
      if ((norm === "feed" || norm === "bilibili:feed" || norm === "bilibili:feed:default") && c.channel_kind === "feed")
        return true;
      if ((norm === "room" || norm.startsWith("room:") || norm.startsWith("live_room:") || norm.startsWith("bilibili:live_room:")) && c.channel_kind === "live_room" && cIdLower.includes(cleanTarget)) {
        return true;
      }
      if ((norm.startsWith("video:") || norm.startsWith("opus:") || norm.startsWith("bilibili:video:") || norm.startsWith("bv")) && c.channel_kind === "video" && cIdLower.includes(cleanTarget)) {
        return true;
      }
      return false;
    });
    return found || null;
  }
  listSocialChannels() {
    if (this.db && this.selectAllSocialChannelsStmt) {
      const rows = this.selectAllSocialChannelsStmt.all();
      if (rows && rows.length > 0) {
        return rows.map((row) => ({
          id: String(row.id),
          world: "bilibili",
          channel_kind: String(row.channel_kind),
          ownerNodeId: row.owner_node_id ? String(row.owner_node_id) : void 0,
          name: String(row.name),
          description: row.description ? String(row.description) : void 0,
          linkedChannelIds: row.linked_channels_json ? JSON.parse(String(row.linked_channels_json)) : void 0,
          metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : void 0
        }));
      }
    }
    return [];
  }
  indexSocialItem(item) {
    const createdAtMs = item.createdAtMs ?? (item.createdAtIso ? new Date(item.createdAtIso).getTime() : Date.now());
    const createdAtIso = item.createdAtIso ?? new Date(createdAtMs).toISOString();
    const fetchedAtMs = item.fetchedAtMs ?? Date.now();
    if (this.db && this.insertSocialItemStmt) {
      this.insertSocialItemStmt.run(item.id, item.channelId, item.authorNodeId, item.name ?? null, item.content, createdAtIso, createdAtMs, fetchedAtMs, item.parentItemId ?? null, item.url ?? null, item.metadata ? JSON.stringify(item.metadata) : null);
    }
    const resultItem = {
      id: item.id,
      channelId: item.channelId,
      authorNodeId: item.authorNodeId,
      name: item.name,
      content: item.content,
      createdAtIso,
      createdAt: formatAgentRelativeTime(createdAtMs, fetchedAtMs),
      fetchedAtMs,
      fetchedAt: formatAgentRelativeTime(fetchedAtMs, fetchedAtMs),
      parentItemId: item.parentItemId,
      url: item.url,
      metadata: item.metadata
    };
    return resultItem;
  }
  listSocialItems(channelId, referenceMs = Date.now()) {
    if (this.db && this.selectSocialItemsByChannelStmt) {
      const rows = this.selectSocialItemsByChannelStmt.all(channelId);
      if (rows) {
        return rows.map((row) => this.mapRowToChannelItem(row, referenceMs));
      }
    }
    return [];
  }
  getSocialItem(id, referenceMs = Date.now()) {
    if (this.db && this.selectSocialItemStmt) {
      const row = this.selectSocialItemStmt.get(id);
      if (row) {
        return this.mapRowToChannelItem(row, referenceMs);
      }
    }
    return null;
  }
  getSocialItemWithReplies(id, referenceMs = Date.now()) {
    const item = this.getSocialItem(id, referenceMs);
    if (!item)
      return null;
    let replies = [];
    if (this.db && this.selectSocialRepliesStmt) {
      try {
        const rows = this.selectSocialRepliesStmt.all(id);
        if (rows) {
          replies = rows.map((r) => this.mapRowToChannelItem(r, referenceMs));
        }
      } catch (err) {
        console.error("[BilibiliWorld] Failed to get replies for item:", err);
      }
    }
    const envelope = createTemporalEnvelope([item], referenceMs, this.timezone);
    return {
      ...item,
      context: envelope.context,
      item,
      replies
    };
  }
  mapRowToChannelItem(row, referenceMs) {
    const createdAtMs = Number(row.created_at_ms || Date.now());
    const fetchedAtMs = Number(row.fetched_at_ms || Date.now());
    const createdAtIso = String(row.created_at_iso || new Date(createdAtMs).toISOString());
    return {
      id: String(row.id),
      channelId: String(row.channel_id),
      authorNodeId: String(row.author_node_id),
      name: row.name ? String(row.name) : void 0,
      content: String(row.content),
      createdAtIso,
      createdAt: formatAgentRelativeTime(createdAtMs, referenceMs),
      fetchedAtMs,
      fetchedAt: formatAgentRelativeTime(fetchedAtMs, referenceMs),
      parentItemId: row.parent_item_id ? String(row.parent_item_id) : void 0,
      url: row.url ? String(row.url) : void 0,
      metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : void 0
    };
  }
  listActions() {
    return [
      {
        name: "post.publish",
        description: "Publishes a new dynamic post to Bilibili",
        parameters: {
          message: {
            type: "string",
            required: true,
            description: "Content of the dynamic post to publish"
          }
        },
        rateLimit: "1/15s",
        example: { message: "\u3010EverMemoryArchive\u3011Ema \u4F34\u4FA3\u7CFB\u7EDF\u8FD0\u884C\u6D4B\u8BD5\uFF1A\u8BB0\u5FC6\u5F52\u6863\u4E0E\u52A8\u6001\u611F\u77E5\u8FDE\u63A5\u6B63\u5E38 \u2728" }
      },
      {
        name: "comment.reply",
        description: "Replies to a video or dynamic comment thread",
        parameters: {
          targetId: {
            type: "string",
            required: true,
            description: "Target video (bvid/video:BV...) or opus target ID"
          },
          message: {
            type: "string",
            required: true,
            description: "Comment reply text"
          },
          rootId: {
            type: "string",
            required: false,
            description: "Optional root comment rpid for threaded replies"
          }
        },
        rateLimit: "20/minute",
        example: { targetId: "video:BV1xx411c7mD", message: "\u611F\u8C22\u60A8\u7684\u652F\u6301\u4E0E\u8BC4\u8BBA\uFF01" }
      },
      {
        name: "comment.like",
        description: "Likes a comment under a video or dynamic post",
        parameters: {
          postId: {
            type: "string",
            required: true,
            description: "Target post or video/dynamic ID"
          },
          commentId: {
            type: "string",
            required: true,
            description: "Target comment rpid to like"
          }
        },
        rateLimit: "30/minute",
        example: { postId: "video:BV1xx411c7mD", commentId: "9988776655" }
      },
      {
        name: "danmaku.send",
        description: "Sends a live danmaku (barrage) message to a Bilibili live room",
        parameters: {
          roomId: {
            type: "string",
            required: true,
            description: "Live room ID"
          },
          message: {
            type: "string",
            required: true,
            description: "Danmaku message text"
          },
          color: {
            type: "string",
            required: false,
            description: "Optional font color hex code"
          }
        },
        rateLimit: "30/minute",
        example: { roomId: "123456", message: "\u6B22\u8FCE\u6765\u5230\u76F4\u64AD\u95F4\uFF01" }
      },
      {
        name: "dm.send",
        description: "Sends a direct message to a fan or user",
        parameters: {
          mid: {
            type: "string",
            required: true,
            description: "Target fan MID"
          },
          message: {
            type: "string",
            required: true,
            description: "Direct message content"
          }
        },
        rateLimit: "30/minute",
        example: { mid: "1001", message: "\u79C1\u4FE1\u5DF2\u6536\u5230\uFF0C\u611F\u8C22\u60A8\u7684\u53CD\u9988\uFF01" }
      },
      {
        name: "danmaku.thank_gift",
        description: "Broadcasts a thank-you message for gift donation in a live room",
        parameters: {
          roomId: { type: "string", required: true, description: "Live room ID" },
          uname: { type: "string", required: true, description: "Gifter user name" },
          giftName: { type: "string", required: true, description: "Gift name" },
          num: { type: "number", required: false, description: "Number of gifts" }
        },
        rateLimit: "30/minute",
        example: { roomId: "123456", uname: "Sakana", giftName: "\u8FA3\u6761", num: 10 }
      },
      {
        name: "danmaku.thank_superchat",
        description: "Broadcasts a thank-you message for SuperChat in a live room",
        parameters: {
          roomId: { type: "string", required: true, description: "Live room ID" },
          uname: { type: "string", required: true, description: "SuperChat sender user name" },
          price: { type: "number", required: true, description: "SuperChat donation amount in RMB" }
        },
        rateLimit: "30/minute",
        example: { roomId: "123456", uname: "Sakana", price: 50 }
      },
      {
        name: "danmaku.thank_guard",
        description: "Broadcasts a thank-you message for Guard or Captain membership",
        parameters: {
          roomId: { type: "string", required: true, description: "Live room ID" },
          uname: { type: "string", required: true, description: "Buyer user name" },
          guardLevel: { type: "number", required: true, description: "Guard level (1: Governor, 2: Admiral, 3: Captain)" }
        },
        rateLimit: "30/minute",
        example: { roomId: "123456", uname: "Sakana", guardLevel: 3 }
      },
      {
        name: "browse",
        description: "Browses Bilibili home feed or keyword search via real Playwright browser profile and indexes items into RFC-0002 feed channel",
        parameters: {
          keyword: { type: "string", required: false, description: "Optional search keyword; omit for home recommendation feed" },
          maxItems: { type: "number", required: false, description: "Maximum number of video cards to extract (default: 10, max: 20)" }
        },
        rateLimit: "6/minute",
        example: { keyword: "\u732B\u732B", maxItems: 8 }
      },
      {
        name: "inspect",
        description: "L1 text-only inspection of a Bilibili video page (title, author, description, tags, stats, top comments; zero multimodal cost)",
        parameters: {
          bvid: { type: "string", required: true, description: "Bilibili BV ID or video URL" },
          trigger: { type: "string", required: false, description: "user_request | idle_wakeup | manual_test" }
        },
        rateLimit: "10/minute",
        example: { bvid: "BV1XL1AzZERs", trigger: "idle_wakeup" }
      },
      {
        name: "watch",
        description: "L2 visual keyframe inspection of a Bilibili video (gated by dual-track BudgetGate; degrades to L1 metadata if budget capped)",
        parameters: {
          bvid: { type: "string", required: true, description: "Bilibili BV ID or video URL" },
          maxFrames: { type: "number", required: false, description: "Keyframes to sample (1..4)" },
          trigger: { type: "string", required: false, description: "user_request | idle_wakeup | manual_test" }
        },
        rateLimit: "4/minute",
        example: { bvid: "BV1XL1AzZERs", maxFrames: 4, trigger: "user_request" }
      },
      {
        name: "listen",
        description: "L2/L3 native audio listening of a Bilibili video clip via MMSP multimodal model (gated by dual-track BudgetGate; degrades to L1 if capped)",
        parameters: {
          bvid: { type: "string", required: true, description: "Bilibili BV ID or video URL" },
          mode: { type: "string", required: false, description: "clip (default 45s) | full (up to 240s, requires user_request or approval)" },
          clipSeconds: { type: "number", required: false, description: "Audio clip duration in seconds (default: 45, max: policy.maxListenClipSeconds)" },
          trigger: { type: "string", required: false, description: "user_request | idle_wakeup | manual_test" }
        },
        rateLimit: "4/minute",
        example: { bvid: "BV1XL1AzZERs", mode: "clip", clipSeconds: 45, trigger: "user_request" }
      }
    ];
  }
  /**
   * Resolves secret storage paths anchored beside `userDataDir` (never leaking cookies over HTTP).
   */
  resolveAuthStoragePaths() {
    const profileDir = path4.resolve(this.userDataDir || ".bilibili-profile");
    const parentDir = path4.dirname(profileDir);
    return {
      profileDir,
      storageStatePath: this.storageStatePath || path4.join(parentDir, "bilibili-storage-state.json"),
      cookieSavePath: path4.join(parentDir, "bilibili-cookies.json"),
      qrImagePath: path4.join(parentDir, ".bilibili-login-qrcode.png")
    };
  }
  /**
   * Inspects persisted Bilibili storageState / cookies (without launching Chrome) to hydrate
   * authenticated uid/uname after daemon restarts.
   */
  hydrateAuthSummaryFromDisk() {
    if (this.authCheckedOnDisk)
      return;
    this.authCheckedOnDisk = true;
    try {
      const { cookieSavePath, storageStatePath } = this.resolveAuthStoragePaths();
      if (fs4.existsSync(cookieSavePath)) {
        const saved = JSON.parse(fs4.readFileSync(cookieSavePath, "utf8"));
        if ((saved?.cookies?.SESSDATA || saved?.authMode === "browser_managed") && (saved?.cookies?.DedeUserID || saved?.uid)) {
          this.lastBrowseAuthenticated = true;
          this.authUid = String(saved.uid || saved.cookies?.DedeUserID || "");
          this.authUname = typeof saved.uname === "string" && saved.uname ? saved.uname : null;
          return;
        }
      }
      if (fs4.existsSync(storageStatePath)) {
        const state = JSON.parse(fs4.readFileSync(storageStatePath, "utf8"));
        const sess = state?.cookies?.find((c) => c.name === "SESSDATA" && c.value);
        const dede = state?.cookies?.find((c) => c.name === "DedeUserID" && c.value);
        if (sess && dede) {
          this.lastBrowseAuthenticated = true;
          this.authUid = String(dede.value);
        }
      }
    } catch {
    }
  }
  /**
   * Returns secret-free auth & QR scan status for Studio Workbench.
   */
  getAuthStatus() {
    this.hydrateAuthSummaryFromDisk();
    const qr = this.activeQrSession;
    const isActive = Boolean(qr && (qr.state === "starting" || qr.state === "not_scanned" || qr.state === "scanned_waiting_confirm"));
    return {
      authenticated: this.lastBrowseAuthenticated,
      uid: this.authUid,
      uname: this.authUname,
      browserProfileDir: this.userDataDir || null,
      qr: qr ? {
        active: isActive,
        state: qr.state,
        qrDataUrl: isActive ? qr.qrDataUrl : null,
        expiresAt: qr.expiresAt,
        message: qr.message
      } : {
        active: false,
        state: "idle",
        qrDataUrl: null,
        expiresAt: null,
        message: this.lastBrowseAuthenticated ? "\u5DF2\u767B\u5F55 B \u7AD9\u6D4F\u89C8\u5668 Profile" : "\u5C1A\u672A\u767B\u5F55\uFF0C\u5F53\u524D\u4EE5\u6E38\u5BA2\u6001\u6D4F\u89C8"
      }
    };
  }
  /**
   * Starts a Workbench Bilibili QR code login session anchored to `bilibili-profile`,
   * returning the base64 PNG QR data URL immediately while polling scan confirmation in the background.
   */
  async startQrLoginForWorkbench() {
    await this.cancelQrLoginForWorkbench();
    const { profileDir, storageStatePath, cookieSavePath, qrImagePath } = this.resolveAuthStoragePaths();
    const qrRecord = {
      session: null,
      state: "starting",
      qrDataUrl: null,
      expiresAt: null,
      message: "\u6B63\u5728\u542F\u52A8\u771F\u6D4F\u89C8\u5668\u52A0\u8F7D B \u7AD9\u767B\u5F55\u4E8C\u7EF4\u7801\u2026",
      startedAt: Date.now()
    };
    this.activeQrSession = qrRecord;
    const loginOpts = {
      headless: true,
      userDataDir: profileDir,
      storageStatePath,
      cookieSavePath,
      outputQrPath: qrImagePath,
      timeoutMs: 18e4,
      pollIntervalMs: 1500,
      onStatusChange: (st) => {
        if (this.activeQrSession !== qrRecord)
          return;
        if (st.status === "not_scanned") {
          qrRecord.state = "not_scanned";
          qrRecord.message = "\u8BF7\u6253\u5F00\u624B\u673A B \u7AD9 App \u626B\u63CF\u4E8C\u7EF4\u7801";
        } else if (st.status === "scanned_waiting_confirm") {
          qrRecord.state = "scanned_waiting_confirm";
          qrRecord.message = "\u5DF2\u626B\u7801\uFF0C\u8BF7\u5728\u624B\u673A\u7AEF\u70B9\u51FB\u786E\u8BA4\u767B\u5F55";
        } else if (st.status === "expired") {
          qrRecord.state = "expired";
          qrRecord.message = "\u4E8C\u7EF4\u7801\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u751F\u6210";
        } else if (st.status === "success") {
          qrRecord.state = "success";
          qrRecord.message = "\u767B\u5F55\u6210\u529F\uFF0C\u6B63\u5728\u4FDD\u5B58\u6D4F\u89C8\u5668 Profile\u2026";
        }
      }
    };
    try {
      const session = this.loginSessionFactory ? await this.loginSessionFactory(loginOpts) : await new BilibiliLoginManager(loginOpts).createLoginSession();
      if (this.activeQrSession !== qrRecord) {
        await session.close().catch(() => {
        });
        return this.getAuthStatus();
      }
      qrRecord.session = session;
      qrRecord.qrDataUrl = session.info.qrDataUrl || null;
      qrRecord.expiresAt = session.info.expiresAt || Date.now() + 18e4;
      qrRecord.state = "not_scanned";
      qrRecord.message = qrRecord.qrDataUrl ? "\u8BF7\u6253\u5F00\u624B\u673A B \u7AD9 App \u626B\u63CF\u4E8C\u7EF4\u7801" : "\u4E8C\u7EF4\u7801\u9875\u9762\u5DF2\u5C31\u7EEA\uFF0C\u4F46\u672A\u80FD\u622A\u53D6\u4E8C\u7EF4\u7801\u56FE\u50CF\uFF0C\u8BF7\u91CD\u8BD5";
      void (async () => {
        try {
          const auth = await session.waitForScan(18e4);
          if (this.activeQrSession !== qrRecord)
            return;
          if (auth.success) {
            const normalizedUid = normalizeBilibiliUid(auth.uid) ?? (auth.uid !== void 0 && auth.uid !== null && String(auth.uid).trim() ? String(auth.uid).trim() : null);
            this.lastBrowseAuthenticated = true;
            this.authUid = normalizedUid || this.authUid;
            this.authUname = auth.uname || this.authUname;
            this.authCheckedOnDisk = true;
            if (auth.cookies) {
              this.cookies = { ...this.cookies, ...auth.cookies };
            }
            qrRecord.state = "success";
            qrRecord.qrDataUrl = null;
            qrRecord.message = `\u767B\u5F55\u6210\u529F\uFF1A${auth.uname || normalizedUid || "B\u7AD9\u7528\u6237"}`;
          } else {
            qrRecord.state = auth.message && auth.message.toLowerCase().includes("expired") ? "expired" : "error";
            qrRecord.qrDataUrl = null;
            qrRecord.message = auth.message || "\u626B\u7801\u672A\u5B8C\u6210\u6216\u5DF2\u8D85\u65F6";
          }
        } catch (err) {
          if (this.activeQrSession === qrRecord) {
            qrRecord.state = "error";
            qrRecord.qrDataUrl = null;
            qrRecord.message = err instanceof Error ? err.message : String(err);
          }
        } finally {
          await session.close().catch(() => {
          });
          if (qrRecord.session === session) {
            qrRecord.session = null;
          }
        }
      })();
      return this.getAuthStatus();
    } catch (err) {
      if (this.activeQrSession === qrRecord) {
        qrRecord.state = "error";
        qrRecord.qrDataUrl = null;
        qrRecord.message = err instanceof Error ? err.message : String(err);
      }
      return this.getAuthStatus();
    }
  }
  /**
   * Cancels any active Workbench QR login session and releases the Chrome profile lock immediately.
   */
  async cancelQrLoginForWorkbench() {
    const prev = this.activeQrSession;
    this.activeQrSession = null;
    if (prev?.session) {
      await prev.session.close().catch(() => {
      });
      prev.session = null;
    }
    return this.getAuthStatus();
  }
  /**
   * Logs out Bilibili Workbench browser auth state (removes saved cookies/storageState and clears profile).
   */
  async logoutWorkbenchAuth() {
    await this.cancelQrLoginForWorkbench();
    const { profileDir, storageStatePath, cookieSavePath, qrImagePath } = this.resolveAuthStoragePaths();
    for (const filePath of [storageStatePath, cookieSavePath, qrImagePath]) {
      try {
        if (fs4.existsSync(filePath))
          fs4.rmSync(filePath, { force: true });
      } catch {
      }
    }
    try {
      if (this.userDataDir && fs4.existsSync(profileDir)) {
        fs4.rmSync(profileDir, { recursive: true, force: true });
        fs4.mkdirSync(profileDir, { recursive: true });
      }
    } catch {
    }
    this.cookies = void 0;
    this.lastBrowseAuthenticated = false;
    this.authUid = null;
    this.authUname = null;
    this.authCheckedOnDisk = true;
    return this.getAuthStatus();
  }
  /**
   * Browses Bilibili via real Playwright browser profile and indexes the extracted
   * videos into this world's RFC-0002 `bilibili:feed:*` channel SQLite table.
   */
  async browseFeedViaBrowser(options = {}) {
    if (this.activeQrSession?.session) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        source: options.keyword?.trim() ? "search" : "home",
        ...options.keyword?.trim() ? { keyword: options.keyword.trim() } : {},
        items: [],
        message: "Bilibili QR login is currently in progress; skipping browser browse to avoid profile lock conflict."
      };
    }
    const result = await this.feedBrowser({
      userDataDir: this.userDataDir,
      ...options
    });
    const nowMs = Date.now();
    this.lastBrowseAt = nowMs;
    this.lastBrowseAuthenticated = result.authenticated;
    this.lastBrowseCount = result.items.length;
    this.lastBrowseError = result.success ? null : result.message || "browse_failed";
    if (result.items.length > 0) {
      const ownerUid = this.ownerUid || "default";
      const feedChannelId = `bilibili:feed:${ownerUid}`;
      for (const item of result.items) {
        const authorHandle = item.author || "bilibili_up";
        const authorNodeId = `bilibili:person:${authorHandle}`;
        this.indexSocialNode({
          id: authorNodeId,
          world: "bilibili",
          node_kind: "person",
          name: item.author || "B\u7AD9UP\u4E3B",
          handle: authorHandle,
          channelIds: [feedChannelId],
          metadata: {}
        });
        this.indexSocialItem({
          id: `bilibili:feed_video:${item.bvid}`,
          channelId: feedChannelId,
          authorNodeId,
          name: item.title,
          content: item.stats ? `${item.title} (${item.stats})` : item.title,
          createdAtMs: nowMs,
          url: item.url,
          metadata: {
            bvid: item.bvid,
            title: item.title,
            url: item.url,
            author: item.author,
            stats: item.stats,
            coverUrl: item.coverUrl,
            source: item.source,
            ...item.keyword ? { keyword: item.keyword } : {}
          }
        });
      }
    }
    if (result.items.length > 0 && this.budgetRuntime) {
      const ledger = this.budgetRuntime.getLedger();
      if (ledger) {
        ledger.recordSpend({
          track: "leisure",
          category: "world_browse",
          world: "bilibili",
          itemId: options.keyword?.trim() || "home",
          modality: "metadata_only",
          costUsd: 2e-4,
          summary: options.keyword?.trim() ? `B\u7AD9\u641C\u7D22\u300C${options.keyword.trim()}\u300D(${result.items.length} \u6761)` : `B\u7AD9\u9996\u9875\u63A8\u8350\u6D41 (${result.items.length} \u6761)`,
          trigger: "idle_wakeup"
        });
      }
    }
    return result;
  }
  /**
   * L1 text-only inspection of a Bilibili video page (cached, negligible cost).
   */
  async inspectVideo(options) {
    const bvid = extractBvidFromInput(options.bvid);
    if (!bvid) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid: options.bvid,
        url: "",
        message: `Invalid BV id or URL: ${options.bvid}`
      };
    }
    if (this.activeQrSession?.session) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid,
        url: `https://www.bilibili.com/video/${bvid}`,
        message: "Bilibili QR login is currently in progress; skipping browser inspect."
      };
    }
    const trigger = options.trigger || "idle_wakeup";
    const track = trigger === "user_request" ? "essential" : "leisure";
    const ledger = this.budgetRuntime?.getLedger() || null;
    if (ledger) {
      const cached = ledger.getCachedMediaSense("bilibili", bvid, "metadata_only");
      if (cached) {
        return {
          ...cached.payload,
          cached: true
        };
      }
    }
    const res = await this.videoInspector({
      bvid,
      userDataDir: this.userDataDir
    });
    if (res.success && ledger) {
      ledger.putCachedMediaSense({
        world: "bilibili",
        itemId: bvid,
        modality: "metadata_only",
        payload: res
      });
      ledger.recordSpend({
        track,
        category: track === "essential" ? "user_media_inspect" : "world_inspect",
        world: "bilibili",
        itemId: bvid,
        modality: "metadata_only",
        costUsd: 5e-4,
        summary: `\u67E5\u770BB\u7AD9\u8BE6\u60C5\uFF1A${res.metadata?.title || bvid}`,
        trigger
      });
    }
    return res;
  }
  /**
   * L2 keyframe visual inspection of a Bilibili video (gated by dual-track BudgetGate).
   */
  async watchVideoFrames(options) {
    const bvid = extractBvidFromInput(options.bvid);
    if (!bvid) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid: options.bvid,
        url: "",
        honestyHint: "\u672A\u80FD\u8BC6\u522B\u6709\u6548 BV \u53F7\u3002",
        message: `Invalid BV id or URL: ${options.bvid}`
      };
    }
    if (this.activeQrSession?.session) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid,
        url: `https://www.bilibili.com/video/${bvid}`,
        honestyHint: "B\u7AD9\u6B63\u5728\u626B\u7801\u767B\u5F55\uFF0C\u672A\u67E5\u770B\u753B\u9762\u3002",
        message: "Bilibili QR login is currently in progress; skipping watch."
      };
    }
    const trigger = options.trigger || "idle_wakeup";
    const track = trigger === "user_request" ? "essential" : "leisure";
    const policy = this.budgetRuntime?.getPolicy() || DEFAULT_BUDGET_POLICY;
    const ledger = this.budgetRuntime?.getLedger() || null;
    const frameCount = Math.max(1, Math.min(options.maxFrames ?? policy.maxFramesPerWatch, policy.maxFramesPerWatch));
    const estUsd = estimateMediaSenseCostUsd({
      modality: "frames",
      modelId: policy.visionModel,
      frameCount
    });
    if (ledger) {
      const cached = ledger.getCachedMediaSense("bilibili", bvid, "frames");
      if (cached) {
        return {
          ...cached.payload,
          cached: true
        };
      }
      const decision = authorizeBudgetSpend({
        track,
        category: track === "essential" ? "user_media_watch" : "world_watch_frames",
        world: "bilibili",
        itemId: bvid,
        modality: "frames",
        estimatedUsd: estUsd,
        frameCount,
        trigger
      }, policy, ledger);
      if (!decision.allow) {
        let approvalRequestId;
        if (decision.canRequestApproval || decision.requiresApproval) {
          const req = ledger.createApprovalRequest({
            track,
            category: "world_watch_frames",
            world: "bilibili",
            itemId: bvid,
            modality: "frames",
            estimatedUsd: estUsd,
            reason: decision.reason,
            title: `\u770B\u5173\u952E\u5E27\uFF1A${bvid}`
          });
          approvalRequestId = req.id;
        }
        const fallback = await this.inspectVideo({ bvid, trigger });
        return {
          success: fallback.success,
          authenticated: fallback.authenticated,
          modality: "metadata_only",
          bvid,
          url: fallback.url || `https://www.bilibili.com/video/${bvid}`,
          metadata: fallback.metadata,
          budgetDecision: decision,
          ...approvalRequestId ? { approvalRequestId } : {},
          honestyHint: `\u56E0\u9884\u7B97/\u6388\u6743\u7B56\u7565\uFF08${decision.reason}\uFF09\u964D\u7EA7\u4E3A\u4EC5\u6587\u672C\u8BE6\u60C5\uFF0C\u672A\u67E5\u770B\u753B\u9762\uFF0C\u4E25\u7981\u58F0\u79F0\u770B\u8FC7\u89C6\u9891\u753B\u9762\u3002`,
          message: `Watch frames blocked by budget policy (${decision.reason}); degraded to L1 inspect.`
        };
      }
    }
    const res = await this.videoWatcher({
      bvid,
      maxFrames: frameCount,
      userDataDir: this.userDataDir,
      provider: policy.visionProvider,
      model: policy.visionModel,
      projectConfigPath: this.budgetRuntime?.projectConfigPath,
      senseCaller: this.budgetRuntime?.senseCaller
    });
    if (res.success && ledger) {
      ledger.consumeActiveApproval("bilibili", bvid, "frames");
      ledger.putCachedMediaSense({
        world: "bilibili",
        itemId: bvid,
        modality: "frames",
        provider: res.provider,
        model: res.model,
        costUsd: res.costUsd,
        payload: res
      });
      ledger.recordSpend({
        track,
        category: track === "essential" ? "user_media_watch" : "world_watch_frames",
        world: "bilibili",
        itemId: bvid,
        modality: "frames",
        provider: res.provider,
        model: res.model,
        promptTokens: res.promptTokens,
        responseTokens: res.responseTokens,
        frameCount: res.frameCount,
        costUsd: res.costUsd ?? estUsd,
        summary: `\u770BB\u7AD9\u5173\u952E\u5E27(${res.frameCount}\u5E27)\uFF1A${res.metadata?.title || bvid}`,
        trigger
      });
    }
    return res;
  }
  /**
   * L2/L3 native audio listening of a Bilibili video clip (gated by dual-track BudgetGate).
   */
  async listenVideoAudio(options) {
    const bvid = extractBvidFromInput(options.bvid);
    if (!bvid) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid: options.bvid,
        url: "",
        honestyHint: "\u672A\u80FD\u8BC6\u522B\u6709\u6548 BV \u53F7\u3002",
        message: `Invalid BV id or URL: ${options.bvid}`
      };
    }
    if (this.activeQrSession?.session) {
      return {
        success: false,
        authenticated: this.lastBrowseAuthenticated,
        modality: "metadata_only",
        bvid,
        url: `https://www.bilibili.com/video/${bvid}`,
        honestyHint: "B\u7AD9\u6B63\u5728\u626B\u7801\u767B\u5F55\uFF0C\u672A\u542C\u8FC7\u97F3\u9891\u3002",
        message: "Bilibili QR login is currently in progress; skipping listen."
      };
    }
    const trigger = options.trigger || "idle_wakeup";
    const track = trigger === "user_request" ? "essential" : "leisure";
    const policy = this.budgetRuntime?.getPolicy() || DEFAULT_BUDGET_POLICY;
    const ledger = this.budgetRuntime?.getLedger() || null;
    const modality = options.mode === "full" ? "audio_full" : "audio_clip";
    const clipSeconds = modality === "audio_full" ? Math.max(60, Math.min(options.clipSeconds ?? 240, 300)) : Math.max(15, Math.min(options.clipSeconds ?? 45, policy.maxListenClipSeconds));
    const estUsd = estimateMediaSenseCostUsd({
      modality,
      modelId: policy.audioModel,
      audioSeconds: clipSeconds
    });
    if (ledger) {
      const cached = ledger.getCachedMediaSense("bilibili", bvid, modality);
      if (cached) {
        return {
          ...cached.payload,
          cached: true
        };
      }
      const decision = authorizeBudgetSpend({
        track,
        category: track === "essential" ? "user_media_listen" : modality === "audio_full" ? "world_listen_full" : "world_listen_clip",
        world: "bilibili",
        itemId: bvid,
        modality,
        estimatedUsd: estUsd,
        audioSeconds: clipSeconds,
        trigger
      }, policy, ledger);
      if (!decision.allow) {
        let approvalRequestId;
        if (decision.canRequestApproval || decision.requiresApproval) {
          const req = ledger.createApprovalRequest({
            track,
            category: modality === "audio_full" ? "world_listen_full" : "world_listen_clip",
            world: "bilibili",
            itemId: bvid,
            modality,
            estimatedUsd: estUsd,
            reason: decision.reason,
            title: modality === "audio_full" ? `\u5B8C\u6574\u542C\u6B4C\uFF1A${bvid}` : `\u542C\u6B4C\u5207\u7247(${clipSeconds}s)\uFF1A${bvid}`
          });
          approvalRequestId = req.id;
        }
        const fallback = await this.inspectVideo({ bvid, trigger });
        return {
          success: fallback.success,
          authenticated: fallback.authenticated,
          modality: "metadata_only",
          bvid,
          url: fallback.url || `https://www.bilibili.com/video/${bvid}`,
          metadata: fallback.metadata,
          budgetDecision: decision,
          ...approvalRequestId ? { approvalRequestId } : {},
          honestyHint: `\u56E0\u9884\u7B97/\u6388\u6743\u7B56\u7565\uFF08${decision.reason}\uFF09\u964D\u7EA7\u4E3A\u4EC5\u6587\u672C\u8BE6\u60C5\uFF0C\u672A\u5B9E\u9645\u542C\u8FC7\u97F3\u9891\uFF0C\u4E25\u7981\u58F0\u79F0\u542C\u8FC7\u65CB\u5F8B\u6216\u58F0\u7EBF\uFF01`,
          message: `Listen blocked by budget policy (${decision.reason}); degraded to L1 inspect.`
        };
      }
    }
    const res = await this.videoListener({
      bvid,
      modality,
      clipSeconds,
      startSeconds: options.startSeconds,
      userDataDir: this.userDataDir,
      provider: policy.audioProvider,
      model: policy.audioModel,
      projectConfigPath: this.budgetRuntime?.projectConfigPath,
      senseCaller: this.budgetRuntime?.senseCaller
    });
    if (res.success && ledger) {
      ledger.consumeActiveApproval("bilibili", bvid, modality);
      ledger.putCachedMediaSense({
        world: "bilibili",
        itemId: bvid,
        modality,
        provider: res.provider,
        model: res.model,
        costUsd: res.costUsd,
        payload: res
      });
      ledger.recordSpend({
        track,
        category: track === "essential" ? "user_media_listen" : modality === "audio_full" ? "world_listen_full" : "world_listen_clip",
        world: "bilibili",
        itemId: bvid,
        modality,
        provider: res.provider,
        model: res.model,
        promptTokens: res.promptTokens,
        responseTokens: res.responseTokens,
        audioSeconds: res.audioSeconds ?? clipSeconds,
        costUsd: res.costUsd ?? estUsd,
        summary: `\u542CB\u7AD9\u97F3\u9891(${res.audioSeconds ?? clipSeconds}s)\uFF1A${res.metadata?.title || bvid}`,
        trigger
      });
    }
    return res;
  }
  getAction(name) {
    const norm = name.toLowerCase();
    return this.listActions().find((a) => a.name.toLowerCase() === norm) || null;
  }
  async dispatchActionEndpoint(actionName, body, routeCtx) {
    const actionDoc = this.getAction(actionName);
    if (!actionDoc) {
      throw new Error(`Action not found: ${actionName}`);
    }
    if (actionName.toLowerCase() === "browse") {
      const keyword = typeof body.keyword === "string" ? body.keyword.trim() : void 0;
      const maxItems = typeof body.maxItems === "number" && Number.isFinite(body.maxItems) ? Math.max(1, Math.min(Math.round(body.maxItems), 20)) : 10;
      const browseResult = await this.browseFeedViaBrowser({
        ...keyword ? { keyword } : {},
        maxItems
      });
      return {
        success: browseResult.success,
        action: "browse",
        message: browseResult.message,
        result: browseResult
      };
    }
    if (actionName.toLowerCase() === "inspect") {
      const bvid = String(body.bvid || body.url || "").trim();
      if (!bvid)
        throw new Error("Missing required parameter 'bvid' for action 'inspect'");
      const trigger = body.trigger === "user_request" || body.trigger === "manual_test" ? body.trigger : "idle_wakeup";
      const inspectRes = await this.inspectVideo({ bvid, trigger });
      return {
        success: inspectRes.success,
        action: "inspect",
        target: inspectRes.bvid,
        message: inspectRes.message,
        result: inspectRes
      };
    }
    if (actionName.toLowerCase() === "watch") {
      const bvid = String(body.bvid || body.url || "").trim();
      if (!bvid)
        throw new Error("Missing required parameter 'bvid' for action 'watch'");
      const trigger = body.trigger === "user_request" || body.trigger === "manual_test" ? body.trigger : "idle_wakeup";
      const maxFrames = typeof body.maxFrames === "number" && Number.isFinite(body.maxFrames) ? Math.round(body.maxFrames) : void 0;
      const watchRes = await this.watchVideoFrames({ bvid, maxFrames, trigger });
      return {
        success: watchRes.success,
        action: "watch",
        target: watchRes.bvid,
        message: watchRes.message,
        result: watchRes
      };
    }
    if (actionName.toLowerCase() === "listen") {
      const bvid = String(body.bvid || body.url || "").trim();
      if (!bvid)
        throw new Error("Missing required parameter 'bvid' for action 'listen'");
      const trigger = body.trigger === "user_request" || body.trigger === "manual_test" ? body.trigger : "idle_wakeup";
      const mode = body.mode === "full" ? "full" : "clip";
      const clipSeconds = typeof body.clipSeconds === "number" && Number.isFinite(body.clipSeconds) ? Math.round(body.clipSeconds) : void 0;
      const listenRes = await this.listenVideoAudio({ bvid, mode, clipSeconds, trigger });
      return {
        success: listenRes.success,
        action: "listen",
        target: listenRes.bvid,
        message: listenRes.message,
        result: listenRes
      };
    }
    for (const [paramName, paramDoc] of Object.entries(actionDoc.parameters)) {
      if (paramDoc.required) {
        const val = body[paramName] ?? (paramName === "message" ? body.text || body.content : void 0);
        if (val === void 0 || val === null || val === "") {
          throw new Error(`Missing required parameter '${paramName}' for action '${actionName}'`);
        }
      }
    }
    const actor = body.actor || {
      id: body.actorId || "actor:bilibili-endpoint",
      agentId: this.env.PENGUIN_AGENT_ID || "emafanclub_ema_dev",
      session: body.session || "session-bilibili-endpoint"
    };
    const dummyCtx = this.runtimeCtx || {
      router: routeCtx,
      inputBatcher: null,
      registry: null
    };
    this.interact(dummyCtx, actor, actionName, body);
    const lastDispatch = this.dispatchesHistory[this.dispatchesHistory.length - 1];
    return {
      success: true,
      action: actionName,
      target: lastDispatch?.target,
      message: lastDispatch?.message,
      dispatchId: lastDispatch?.id
    };
  }
  /**
   * Starts the Bilibili world lifecycle:
   * 1. Mounts resource routes on ctx.router under `/world/bilibili/*` and `/world/bilibili`
   * 2. Registers BilibiliWorld with ctx.registry
   * 3. Connects live danmaku stream subscribers
   * 4. Launches video comment and direct message polling timers
   */
  start(ctx) {
    this.active = true;
    this.runtimeCtx = ctx;
    const registryHandle = ctx.registry.register("bilibili", this);
    const routeHandler = (routeCtx) => {
      const subpath = routeCtx.path.replace(/^\/world\/bilibili\/?/, "");
      if (subpath === "" || subpath === "parts") {
        return {
          world: "bilibili",
          parts: this.listParts()
        };
      }
      if (subpath.startsWith("parts/")) {
        const rawPartId = decodeURIComponent(subpath.replace(/^parts\//, ""));
        const part = this.listParts().find((p) => p.id === rawPartId || p.id === `room:${rawPartId}` || p.id === `video:${rawPartId}` || p.id === `dm:${rawPartId}`);
        if (!part) {
          throw new Error(`Part not found: ${rawPartId}`);
        }
        return part;
      }
      if (subpath.startsWith("messages/")) {
        const id = decodeURIComponent(subpath.replace(/^messages\//, ""));
        const msg = this.messageHistory.get(id);
        if (!msg) {
          throw new Error(`Message not found: ${id}`);
        }
        return msg;
      }
      if (subpath.startsWith("danmaku/")) {
        const roomId = decodeURIComponent(subpath.replace(/^danmaku\//, "")).replace(/^room:/, "");
        const danmakuList = this.recentDanmaku.get(roomId) ?? [];
        return {
          roomId,
          count: danmakuList.length,
          danmaku: danmakuList
        };
      }
      if (subpath.startsWith("comments/")) {
        const targetId = decodeURIComponent(subpath.replace(/^comments\//, ""));
        const normalizedTarget = targetId.startsWith("video:") || targetId.startsWith("opus:") ? targetId : `video:${targetId}`;
        const commentsList = this.recentComments.get(normalizedTarget) ?? [];
        return {
          targetId: normalizedTarget,
          count: commentsList.length,
          comments: commentsList
        };
      }
      if (subpath.startsWith("dms/")) {
        const mid = decodeURIComponent(subpath.replace(/^dms\//, "")).replace(/^dm:/, "");
        const dmsList = this.recentDms.get(mid) ?? [];
        return {
          mid,
          count: dmsList.length,
          dms: dmsList
        };
      }
      if (subpath === "dispatches") {
        return {
          count: this.dispatchesHistory.length,
          dispatches: this.dispatchesHistory
        };
      }
      if (subpath === "channels") {
        return {
          channels: this.listSocialChannels()
        };
      }
      if (subpath.startsWith("channels/")) {
        const channelSubpath = decodeURIComponent(subpath.replace(/^channels\//, ""));
        if (channelSubpath.endsWith("/items")) {
          const rawChannelId = channelSubpath.replace(/\/items$/, "");
          const channel = this.getSocialChannel(rawChannelId);
          if (!channel) {
            throw new Error(`Channel not found: ${rawChannelId}`);
          }
          const referenceMs = routeCtx.query?.get("time") ? new Date(routeCtx.query.get("time")).getTime() : Date.now();
          const items = this.listSocialItems(channel.id, referenceMs);
          const envelope = createTemporalEnvelope(items, referenceMs, this.timezone);
          return {
            context: envelope.context,
            channel,
            items: envelope.items
          };
        } else {
          const channel = this.getSocialChannel(channelSubpath);
          if (!channel) {
            throw new Error(`Channel not found: ${channelSubpath}`);
          }
          return channel;
        }
      }
      if (subpath.startsWith("nodes/")) {
        const rawNodeId = decodeURIComponent(subpath.replace(/^nodes\//, ""));
        const node = this.getSocialNode(rawNodeId);
        if (!node) {
          throw new Error(`Node not found: ${rawNodeId}`);
        }
        return node;
      }
      if (subpath.startsWith("items/")) {
        const rawItemId = decodeURIComponent(subpath.replace(/^items\//, ""));
        const referenceMs = routeCtx.query?.get("time") ? new Date(routeCtx.query.get("time")).getTime() : Date.now();
        const itemWithReplies = this.getSocialItemWithReplies(rawItemId, referenceMs);
        if (!itemWithReplies) {
          throw new Error(`Item not found: ${rawItemId}`);
        }
        return itemWithReplies;
      }
      if (subpath === "actions") {
        return {
          actions: this.listActions()
        };
      }
      if (subpath.startsWith("actions/")) {
        const actionName = decodeURIComponent(subpath.replace(/^actions\//, ""));
        if (routeCtx.method === "POST") {
          const body = routeCtx.body || {};
          return this.dispatchActionEndpoint(actionName, body, routeCtx);
        }
        const actionDoc = this.getAction(actionName);
        if (!actionDoc) {
          throw new Error(`Action not found: ${actionName}`);
        }
        return actionDoc;
      }
      if (subpath === "auth/status") {
        return { ok: true, ...this.getAuthStatus() };
      }
      if (subpath === "auth/qr/start") {
        if (routeCtx.method !== "POST") {
          throw new Error("POST required for /world/bilibili/auth/qr/start");
        }
        return this.startQrLoginForWorkbench().then((st) => ({ ok: true, ...st }));
      }
      if (subpath === "auth/qr/cancel") {
        if (routeCtx.method !== "POST") {
          throw new Error("POST required for /world/bilibili/auth/qr/cancel");
        }
        return this.cancelQrLoginForWorkbench().then((st) => ({ ok: true, ...st }));
      }
      if (subpath === "auth/logout") {
        if (routeCtx.method !== "POST") {
          throw new Error("POST required for /world/bilibili/auth/logout");
        }
        return this.logoutWorkbenchAuth().then((st) => ({ ok: true, ...st }));
      }
      if (subpath === "status") {
        const auth = this.getAuthStatus();
        return {
          world: "bilibili",
          active: this.active,
          passive: this.passive,
          browserCapable: true,
          browserProfileDir: auth.browserProfileDir,
          authenticated: auth.authenticated,
          uid: auth.uid,
          uname: auth.uname,
          qrState: auth.qr.state,
          lastBrowseAt: this.lastBrowseAt,
          lastBrowseCount: this.lastBrowseCount,
          lastBrowseError: this.lastBrowseError,
          rooms: this.rooms,
          videoTargets: this.videoTargets,
          dmTargets: this.dmTargets,
          seenEventsCount: this.seenIds.size,
          messageHistoryCount: this.messageHistory.size,
          rateLimits: this.rateLimits
        };
      }
      return {
        world: "bilibili",
        parts: this.listParts()
      };
    };
    const routeHandleWildcard = ctx.router.serve("/world/bilibili/*", routeHandler, "Bilibili World resource router (wildcard)");
    const routeHandleRoot = ctx.router.serve("/world/bilibili", routeHandler, "Bilibili World resource router (root)");
    if (!this.passive && this.danmakuSubscriber) {
      for (const room of this.rooms) {
        try {
          const sub = this.danmakuSubscriber(room, (event) => {
            this.emitLiveEvent(room, event);
          });
          if (sub) {
            this.streamDisposables.push(sub);
          }
        } catch (err) {
          console.error(`[BilibiliWorld] Failed to connect danmaku subscriber for room ${room}:`, err);
        }
      }
    }
    if (!this.passive && this.commentFetcher && this.videoTargets.length > 0) {
      this.pollComments().catch((err) => {
        console.error("[BilibiliWorld] Initial comment poll error:", err);
      });
      this.commentTimer = setInterval(() => {
        this.pollComments().catch((err) => {
          console.error("[BilibiliWorld] Periodic comment poll error:", err);
        });
      }, this.commentPollInterval);
    }
    if (!this.passive && this.dmFetcher && this.dmTargets.length > 0) {
      this.pollDms().catch((err) => {
        console.error("[BilibiliWorld] Initial DM poll error:", err);
      });
      this.dmTimer = setInterval(() => {
        this.pollDms().catch((err) => {
          console.error("[BilibiliWorld] Periodic DM poll error:", err);
        });
      }, this.dmPollInterval);
    }
    return {
      dispose: () => {
        this.active = false;
        if (this.commentTimer) {
          clearInterval(this.commentTimer);
          this.commentTimer = null;
        }
        if (this.dmTimer) {
          clearInterval(this.dmTimer);
          this.dmTimer = null;
        }
        for (const sub of this.streamDisposables) {
          try {
            sub.dispose();
          } catch {
          }
        }
        this.streamDisposables = [];
        routeHandleWildcard.dispose();
        routeHandleRoot.dispose();
        registryHandle.dispose();
        this.dispose();
      }
    };
  }
  /**
   * Disposes database handles, timers, and active connections.
   */
  dispose() {
    this.active = false;
    if (this.activeQrSession?.session) {
      void this.activeQrSession.session.close().catch(() => {
      });
      this.activeQrSession = null;
    }
    if (this.commentTimer) {
      clearInterval(this.commentTimer);
      this.commentTimer = null;
    }
    if (this.dmTimer) {
      clearInterval(this.dmTimer);
      this.dmTimer = null;
    }
    for (const sub of this.streamDisposables) {
      try {
        sub.dispose();
      } catch {
      }
    }
    this.streamDisposables = [];
    if (this.db) {
      try {
        this.insertSeenStmt = null;
        this.selectAllSeenStmt = null;
        this.db.close();
      } catch (err) {
        console.error("[BilibiliWorld] Error closing SQLite database:", err);
      }
      this.db = null;
    }
  }
  /**
   * Ingests and processes a raw live streaming event (Danmaku, Gift, SuperChat, Guard, etc.)
   * Normalizes into EmaInput and submits to ctx.inputBatcher.
   */
  emitLiveEvent(roomId, raw) {
    if (!this.active && !this.passive && !this.runtimeCtx)
      return;
    const normalizedRoom = roomId.replace(/^room:/, "");
    const partId = `room:${normalizedRoom}`;
    if (this.filterEntryNotices && (raw.cmd === "INTERACT_WORD" || raw.cmd === "ENTRY_EFFECT" || raw.cmd === "WELCOME")) {
      return;
    }
    let input = null;
    let eventType = "";
    switch (raw.cmd) {
      case "DANMU_MSG": {
        eventType = "danmaku";
        const d = raw.data;
        const text = (d.msg || d.text || "").trim();
        if (!text)
          return;
        if (this.isSpamContent(text))
          return;
        const senderUid = String(d.uid);
        const burstKey = `${partId}:${senderUid}:${text}`;
        const now = Date.now();
        const lastSeen = this.recentBarrageBursts.get(burstKey);
        if (lastSeen && now - lastSeen < 5e3) {
          return;
        }
        this.recentBarrageBursts.set(burstKey, now);
        const id = d.msgId || `bili-danmaku-${normalizedRoom}-${senderUid}-${d.timestamp || now}`;
        if (this.seenIds.has(id))
          return;
        this.saveState(id, "danmaku", partId);
        input = {
          id,
          world: "bilibili",
          partId,
          sender: {
            id: `user:${senderUid}`,
            name: d.uname || `user_${senderUid}`,
            isOwner: this.isUserOwner(senderUid)
          },
          content: text,
          timestamp: d.timestamp || now,
          metadata: {
            type: "danmaku",
            roomId: normalizedRoom,
            color: d.color,
            fontSize: d.fontSize,
            medal: d.medal,
            uid: senderUid,
            uname: d.uname
          }
        };
        break;
      }
      case "SEND_GIFT": {
        eventType = "gift";
        const d = raw.data;
        const senderUid = String(d.uid);
        const now = Date.now();
        const giftId = d.giftId ?? "gift";
        const id = `bili-gift-${normalizedRoom}-${giftId}-${senderUid}-${d.timestamp || now}`;
        if (this.seenIds.has(id))
          return;
        this.saveState(id, "gift", partId);
        const summary = `[GIFT] ${d.uname} \u8D60\u9001\u4E86 ${d.giftName} x${d.num}${d.price !== void 0 ? ` (\u4EF7\u503C: ${d.price})` : ""}`;
        input = {
          id,
          world: "bilibili",
          partId,
          sender: {
            id: `user:${senderUid}`,
            name: d.uname || `user_${senderUid}`,
            isOwner: this.isUserOwner(senderUid)
          },
          content: summary,
          timestamp: d.timestamp || now,
          metadata: {
            type: "gift",
            roomId: normalizedRoom,
            giftName: d.giftName,
            num: d.num,
            price: d.price,
            coinType: d.coinType,
            uid: senderUid,
            uname: d.uname
          }
        };
        break;
      }
      case "SUPER_CHAT_MESSAGE": {
        eventType = "superchat";
        const d = raw.data;
        const senderUid = String(d.uid);
        const now = Date.now();
        const scId = d.id ?? `sc-${now}`;
        const id = `bili-sc-${normalizedRoom}-${scId}`;
        if (this.seenIds.has(id))
          return;
        this.saveState(id, "superchat", partId);
        const summary = `[SUPERCHAT \xA5${d.price}] ${d.message}`;
        input = {
          id,
          world: "bilibili",
          partId,
          sender: {
            id: `user:${senderUid}`,
            name: d.uname || `user_${senderUid}`,
            isOwner: this.isUserOwner(senderUid)
          },
          content: summary,
          timestamp: d.timestamp || now,
          metadata: {
            type: "superchat",
            roomId: normalizedRoom,
            price: d.price,
            scId: String(scId),
            message: d.message,
            uid: senderUid,
            uname: d.uname
          }
        };
        break;
      }
      case "GUARD_BUY": {
        eventType = "guard";
        const d = raw.data;
        const senderUid = String(d.uid);
        const now = Date.now();
        const guardName = d.guardName || (d.guardLevel === 1 ? "\u603B\u7763" : d.guardLevel === 2 ? "\u63D0\u7763" : "\u8230\u957F");
        const id = `bili-guard-${normalizedRoom}-${senderUid}-${d.timestamp || now}`;
        if (this.seenIds.has(id))
          return;
        this.saveState(id, "guard", partId);
        const summary = `[GUARD] ${d.uname} \u5F00\u901A\u4E86 ${guardName} x${d.num}`;
        input = {
          id,
          world: "bilibili",
          partId,
          sender: {
            id: `user:${senderUid}`,
            name: d.uname || `user_${senderUid}`,
            isOwner: this.isUserOwner(senderUid)
          },
          content: summary,
          timestamp: d.timestamp || now,
          metadata: {
            type: "guard",
            roomId: normalizedRoom,
            guardLevel: d.guardLevel,
            guardName,
            num: d.num,
            uid: senderUid,
            uname: d.uname
          }
        };
        break;
      }
      default:
        break;
    }
    if (input) {
      this.recordMessage(input, eventType, normalizedRoom);
      if (this.runtimeCtx?.inputBatcher) {
        this.runtimeCtx.inputBatcher.push(input);
      }
      const senderUid = input.sender?.id ? input.sender.id.replace(/^user:/, "") : "anonymous";
      this.indexSocialItem({
        id: input.id,
        channelId: `bilibili:live_room:${normalizedRoom}`,
        authorNodeId: `bilibili:person:${senderUid}`,
        content: input.content,
        createdAtMs: input.timestamp,
        fetchedAtMs: Date.now(),
        metadata: input.metadata
      });
      if (senderUid && input.sender?.name) {
        this.indexSocialNode({
          id: `bilibili:person:${senderUid}`,
          world: "bilibili",
          node_kind: "person",
          name: input.sender.name,
          handle: senderUid
        });
      }
    }
  }
  /**
   * Polls video comments for registered video targets.
   */
  async pollComments() {
    if (!this.commentFetcher)
      return;
    for (const target of this.videoTargets) {
      try {
        const rawComments = await this.commentFetcher(target);
        if (!Array.isArray(rawComments))
          continue;
        for (const raw of rawComments) {
          const rpid = String(raw.rpid);
          const id = `bili-comment-${target}-${rpid}`;
          if (this.seenIds.has(id))
            continue;
          const text = (raw.message || "").trim();
          if (!text || this.isSpamContent(text))
            continue;
          this.saveState(id, "comment", target);
          const senderUid = String(raw.uid);
          const parentRpid = raw.parentRpid ? String(raw.parentRpid) : void 0;
          const input = {
            id,
            world: "bilibili",
            partId: target,
            sender: {
              id: `user:${senderUid}`,
              name: raw.uname || `user_${senderUid}`,
              isOwner: this.isUserOwner(senderUid)
            },
            content: text,
            timestamp: typeof raw.timestamp === "number" ? raw.timestamp : raw.timestamp ? new Date(raw.timestamp).getTime() : Date.now(),
            replyTo: parentRpid ? `bili-comment-${target}-${parentRpid}` : void 0,
            metadata: {
              type: "comment",
              targetId: target,
              rpid,
              parentRpid,
              uid: senderUid,
              uname: raw.uname
            }
          };
          this.recordMessage(input, "comment", target);
          if (this.runtimeCtx?.inputBatcher) {
            this.runtimeCtx.inputBatcher.push(input);
          }
          const cleanBvid = target.replace(/^(video|opus):/, "");
          this.indexSocialItem({
            id: rpid,
            channelId: `bilibili:video:${cleanBvid}`,
            authorNodeId: `bilibili:person:${senderUid}`,
            content: text,
            createdAtMs: input.timestamp,
            fetchedAtMs: Date.now(),
            parentItemId: parentRpid,
            metadata: input.metadata
          });
          if (senderUid && raw.uname) {
            this.indexSocialNode({
              id: `bilibili:person:${senderUid}`,
              world: "bilibili",
              node_kind: "person",
              name: raw.uname,
              handle: senderUid
            });
          }
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to poll comments for ${target}:`, err);
      }
    }
  }
  /**
   * Polls direct fan messages for registered DM targets.
   */
  async pollDms() {
    if (!this.dmFetcher)
      return;
    for (const mid of this.dmTargets) {
      const partId = `dm:${mid}`;
      try {
        const rawDms = await this.dmFetcher(mid);
        if (!Array.isArray(rawDms))
          continue;
        for (const raw of rawDms) {
          const msgId = String(raw.msgId);
          const id = `bili-dm-${mid}-${msgId}`;
          if (this.seenIds.has(id))
            continue;
          const text = (raw.content || "").trim();
          if (!text || this.isSpamContent(text))
            continue;
          this.saveState(id, "dm", partId);
          const input = {
            id,
            world: "bilibili",
            partId,
            sender: {
              id: `user:${mid}`,
              name: raw.uname || `user_${mid}`,
              isOwner: this.isUserOwner(mid)
            },
            content: text,
            timestamp: typeof raw.timestamp === "number" ? raw.timestamp : raw.timestamp ? new Date(raw.timestamp).getTime() : Date.now(),
            metadata: {
              type: "dm",
              mid,
              msgId
            }
          };
          this.recordMessage(input, "dm", mid);
          if (this.runtimeCtx?.inputBatcher) {
            this.runtimeCtx.inputBatcher.push(input);
          }
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to poll DMs for ${mid}:`, err);
      }
    }
  }
  /**
   * Interacts with a specific Bilibili part (room, video comment, fan DM)
   * on behalf of an EMA Actor.
   *
   * Enforces:
   * 1. Operating Agent Identity verification (`assertAgentIdentity`)
   * 2. Actor authentication (`authenticated-actor-interaction` RFC-0001)
   * 3. Sensitive / prohibited word guardrail filtering (`bannedWords`)
   * 4. Anti-flooding rate limiting
   */
  interact(_ctx, actor, id, ...args) {
    assertAgentIdentity(this.env);
    if (!actor || !actor.id || !actor.agentId || !actor.session) {
      throw new Error("Invalid or unauthenticated EmaActor credentials");
    }
    let normId = this.normalizePartTarget(id);
    let action = "reply";
    let messageText = "";
    let actionOptions = {};
    const isDirectHierarchicalAction = normId === "comment.like" || normId === "post.publish" || normId === "dynamic.publish" || normId === "comment.reply" || normId === "danmaku.send" || normId === "dm.send" || normId === "danmaku.thank_gift" || normId === "danmaku.thank_superchat" || normId === "danmaku.thank_guard";
    if (isDirectHierarchicalAction) {
      action = normId;
      if (typeof args[0] === "string") {
        messageText = args[0];
        if (typeof args[1] === "object" && args[1] !== null) {
          actionOptions = args[1];
        }
      } else if (typeof args[0] === "object" && args[0] !== null) {
        actionOptions = args[0];
        messageText = String(actionOptions.message || actionOptions.text || actionOptions.content || "");
      }
      if (action === "comment.like") {
        normId = String(actionOptions.postId || actionOptions.targetId || this.videoTargets[0] || "video:default");
      } else if (action === "post.publish" || action === "dynamic.publish") {
        normId = "dynamic";
      } else if (action === "danmaku.send" || action.startsWith("danmaku.thank_")) {
        const r = actionOptions.roomId ? String(actionOptions.roomId) : this.rooms[0] || "123456";
        normId = r.startsWith("room:") ? r : `room:${r}`;
      } else if (action === "comment.reply") {
        const t = actionOptions.targetId || actionOptions.postId ? String(actionOptions.targetId || actionOptions.postId) : this.videoTargets[0] || "default";
        normId = t.startsWith("video:") || t.startsWith("opus:") ? t : `video:${t}`;
      } else if (action === "dm.send") {
        const m = actionOptions.mid ? String(actionOptions.mid) : this.dmTargets[0] || "default";
        normId = m.startsWith("dm:") ? m : `dm:${m}`;
      }
    } else {
      if (args.length > 0) {
        const first = args[0];
        if (typeof first === "string") {
          const lower = first.toLowerCase();
          if (lower === "danmaku" || lower === "danmaku.send" || lower === "send_danmaku" || lower === "barrage" || lower === "thank_gift" || lower === "danmaku.thank_gift" || lower === "thank_superchat" || lower === "danmaku.thank_superchat" || lower === "thank_guard" || lower === "danmaku.thank_guard" || lower === "comment" || lower === "comment.reply" || lower === "reply_comment" || lower === "comment.like" || lower === "pin_comment" || lower === "dm" || lower === "dm.send" || lower === "send_dm" || lower === "reply" || lower === "post" || lower === "post.publish" || lower === "dynamic.publish" || lower === "dynamic" || lower === "post_dynamic" || lower === "publish" || lower === "publish_dynamic") {
            action = lower;
            if (typeof args[1] === "string") {
              messageText = args[1];
            } else if (typeof args[1] === "object" && args[1] !== null) {
              actionOptions = args[1];
              messageText = String(actionOptions.message || actionOptions.text || actionOptions.content || "");
            }
          } else {
            messageText = first;
            if (typeof args[1] === "object" && args[1] !== null) {
              actionOptions = args[1];
            }
          }
        } else if (typeof first === "object" && first !== null) {
          const obj = first;
          if (typeof obj.action === "string") {
            action = obj.action.toLowerCase();
          }
          actionOptions = obj;
          messageText = String(obj.message || obj.text || obj.content || "");
        }
      }
    }
    if (action === "thank_gift" || action === "danmaku.thank_gift") {
      messageText = this.formatThankGift(actionOptions);
    } else if (action === "thank_superchat" || action === "danmaku.thank_superchat") {
      messageText = this.formatThankSuperChat(actionOptions);
    } else if (action === "thank_guard" || action === "danmaku.thank_guard") {
      messageText = this.formatThankGuard(actionOptions);
    }
    if (!messageText && action !== "pin_comment" && action !== "comment.like") {
      throw new Error(`No message text provided for Bilibili interaction on ${id}`);
    }
    const sanitizedText = messageText ? this.checkContentFilter(messageText) : "";
    const now = Date.now();
    if (action === "comment.like") {
      const commentId = String(actionOptions.commentId || "");
      if (!commentId) {
        throw new Error("Missing required parameter 'commentId' for comment.like");
      }
      this.checkCommentRateLimit(normId, now);
      try {
        const res = this.commentLikeSender ? this.commentLikeSender(normId, commentId) : void 0;
        if (res && typeof res.catch === "function") {
          res.catch((err) => {
            console.error(`[BilibiliWorld] Failed to like comment ${commentId} on ${normId}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to like comment ${commentId} on ${normId}:`, err);
      }
    } else if (normId.startsWith("room:")) {
      const roomId = normId.replace(/^room:/, "");
      this.checkDanmakuRateLimit(roomId, now);
      try {
        const res = this.danmakuSender(roomId, sanitizedText, actionOptions);
        if (res && typeof res.catch === "function") {
          res.catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch danmaku to room ${roomId}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch danmaku to room ${roomId}:`, err);
      }
      this.indexSocialItem({
        id: `danmaku-out-${now}-${Math.random().toString(36).slice(2, 7)}`,
        channelId: `bilibili:live_room:${roomId}`,
        authorNodeId: this.ownerUid ? `bilibili:person:${this.ownerUid}` : "bilibili:person:default",
        content: sanitizedText,
        createdAtMs: now,
        fetchedAtMs: now,
        metadata: { type: "outbound_danmaku", roomId, actorId: actor.id }
      });
    } else if (normId.startsWith("video:") || normId.startsWith("opus:")) {
      this.checkCommentRateLimit(normId, now);
      try {
        const res = this.commentSender(normId, sanitizedText, actionOptions);
        if (res && typeof res.catch === "function") {
          res.catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch comment to ${normId}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch comment to ${normId}:`, err);
      }
      const cleanBvid = normId.replace(/^(video|opus):/, "");
      this.indexSocialItem({
        id: `comment-out-${now}-${Math.random().toString(36).slice(2, 7)}`,
        channelId: `bilibili:video:${cleanBvid}`,
        authorNodeId: this.ownerUid ? `bilibili:person:${this.ownerUid}` : "bilibili:person:default",
        content: sanitizedText,
        createdAtMs: now,
        fetchedAtMs: now,
        parentItemId: actionOptions.rootId ? String(actionOptions.rootId) : actionOptions.parentRpid ? String(actionOptions.parentRpid) : void 0,
        metadata: { type: "outbound_comment", targetId: normId, actorId: actor.id }
      });
    } else if (normId.startsWith("dm:")) {
      const mid = normId.replace(/^dm:/, "");
      this.checkDmRateLimit(mid, now);
      try {
        const res = this.dmSender(mid, sanitizedText, actionOptions);
        if (res && typeof res.catch === "function") {
          res.catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch DM to ${mid}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch DM to ${mid}:`, err);
      }
    } else if (normId === "dynamic" || normId === "feed" || normId.startsWith("dynamic:") || normId.startsWith("feed:") || action === "post_dynamic" || action === "dynamic" || action === "publish_dynamic" || action === "post.publish" || action === "dynamic.publish") {
      this.checkDynamicRateLimit(now);
      try {
        const res = this.dynamicSender(sanitizedText, actionOptions);
        if (res && typeof res.catch === "function") {
          res.catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch dynamic:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch dynamic:`, err);
      }
      const dynamicChannelId = `bilibili:dynamic:${this.ownerUid || "default"}`;
      const itemId = `dynamic-${now}-${Math.random().toString(36).slice(2, 7)}`;
      this.indexSocialItem({
        id: itemId,
        channelId: dynamicChannelId,
        authorNodeId: this.ownerUid ? `bilibili:person:${this.ownerUid}` : "bilibili:person:default",
        name: sanitizedText.slice(0, 30),
        content: sanitizedText,
        createdAtMs: now,
        fetchedAtMs: now,
        url: `https://t.bilibili.com/${itemId}`,
        metadata: {
          action,
          actorId: actor.id
        }
      });
    } else {
      this.checkDanmakuRateLimit(normId, now);
      try {
        const res = this.danmakuSender(normId, sanitizedText, actionOptions);
        if (res && typeof res.catch === "function") {
          res.catch((err) => {
            console.error(`[BilibiliWorld] Failed to dispatch danmaku to ${normId}:`, err);
          });
        }
      } catch (err) {
        console.error(`[BilibiliWorld] Failed to dispatch danmaku to ${normId}:`, err);
      }
    }
    const dispatchRecord = {
      id: `disp-${now}-${Math.random().toString(36).slice(2, 7)}`,
      target: normId,
      action,
      message: action === "comment.like" ? `like: comment ${actionOptions.commentId} on ${normId}` : sanitizedText,
      options: actionOptions,
      timestamp: now,
      actorId: actor.id
    };
    if (this.dispatchesHistory.length >= 200) {
      this.dispatchesHistory.shift();
    }
    this.dispatchesHistory.push(dispatchRecord);
    return {
      dispose: () => {
      }
    };
  }
  /**
   * Formats a thank-you greeting for live room gift donations.
   */
  formatThankGift(opts) {
    if (!opts)
      return "\u611F\u8C22\u60A8\u7684\u793C\u7269\u8D60\u9001\uFF01";
    if (opts.message)
      return opts.message;
    const uname = opts.uname || "\u89C2\u4F17";
    const giftName = opts.giftName || "\u793C\u7269";
    const countPart = opts.num && opts.num > 1 ? ` x${opts.num}` : "";
    return `\u611F\u8C22 ${uname} \u8D60\u9001\u7684 ${giftName}${countPart}\uFF01`;
  }
  /**
   * Formats a thank-you greeting for SuperChat donations.
   */
  formatThankSuperChat(opts) {
    if (!opts)
      return "\u611F\u8C22\u60A8\u7684\u9192\u76EE\u7559\u8A00\uFF01";
    if (opts.customMessage)
      return opts.customMessage;
    const uname = opts.uname || "\u89C2\u4F17";
    const price = opts.price ?? 0;
    const msgPart = opts.message ? `\uFF1A${opts.message}` : "\uFF01";
    return `\u611F\u8C22 ${uname} \u7684\u9192\u76EE\u7559\u8A00\uFF08\xA5${price}\uFF09${msgPart}`;
  }
  /**
   * Formats a thank-you greeting for Guard (Captain/Fleet) membership purchases.
   */
  formatThankGuard(opts) {
    if (!opts)
      return "\u70ED\u70C8\u6B22\u8FCE\u52A0\u5165\u5927\u822A\u6D77\uFF01";
    if (opts.message)
      return opts.message;
    const uname = opts.uname || "\u89C2\u4F17";
    const guardName = opts.guardName || (opts.guardLevel === 1 ? "\u603B\u7763" : opts.guardLevel === 2 ? "\u63D0\u7763" : "\u8230\u957F");
    return `\u70ED\u70C8\u6B22\u8FCE ${uname} \u52A0\u5165\u5927\u822A\u6D77\uFF08${guardName}\uFF09\uFF01`;
  }
  /**
   * Checks message content against banned word list and local machine privacy leaks.
   * Guards against leaking local file paths, localhost/private network addresses, credentials/tokens, and harness system markers.
   * Throws BilibiliContentFilterError on "reject", or masks prohibited keywords/patterns.
   */
  checkContentFilter(text) {
    return checkBilibiliContentFilter(text, this.contentFilter, this.bannedWords, this.bannedWordAction);
  }
  /**
   * Enforces minimum interval and maximum rate per minute for live room Danmaku.
   */
  checkDanmakuRateLimit(roomId, now) {
    let history = this.lastDanmakuTimestamps.get(roomId);
    if (!history) {
      history = [];
      this.lastDanmakuTimestamps.set(roomId, history);
    }
    const cutoff = now - 6e4;
    while (history.length > 0 && history[0] < cutoff) {
      history.shift();
    }
    if (history.length > 0) {
      const last = history[history.length - 1];
      if (now - last < this.rateLimits.danmakuMinIntervalMs) {
        throw new BilibiliRateLimitError(`Danmaku rate limit exceeded for room ${roomId}: minimum interval is ${this.rateLimits.danmakuMinIntervalMs}ms`);
      }
    }
    if (history.length >= this.rateLimits.danmakuMaxPerMinute) {
      throw new BilibiliRateLimitError(`Danmaku rate limit exceeded for room ${roomId}: maximum ${this.rateLimits.danmakuMaxPerMinute} per minute`);
    }
    history.push(now);
  }
  /**
   * Enforces minimum interval for video comments.
   */
  checkCommentRateLimit(targetId, now) {
    const last = this.lastCommentTimestamps.get(targetId);
    if (last && now - last < this.rateLimits.commentMinIntervalMs) {
      throw new BilibiliRateLimitError(`Comment rate limit exceeded for target ${targetId}: minimum interval is ${this.rateLimits.commentMinIntervalMs}ms`);
    }
    this.lastCommentTimestamps.set(targetId, now);
  }
  /**
   * Enforces minimum interval for direct messages.
   */
  checkDmRateLimit(mid, now) {
    const last = this.lastDmTimestamps.get(mid);
    if (last && now - last < this.rateLimits.dmMinIntervalMs) {
      throw new BilibiliRateLimitError(`DM rate limit exceeded for mid ${mid}: minimum interval is ${this.rateLimits.dmMinIntervalMs}ms`);
    }
    this.lastDmTimestamps.set(mid, now);
  }
  /**
   * Enforces minimum interval for feed dynamics.
   */
  checkDynamicRateLimit(now) {
    const minInterval = this.rateLimits.dynamicMinIntervalMs;
    const elapsed = now - this.lastDynamicTime;
    if (elapsed < minInterval) {
      const waitSec = Math.ceil((minInterval - elapsed) / 1e3);
      throw new BilibiliRateLimitError(`Bilibili dynamic rate limit exceeded: minimum interval is ${this.rateLimits.dynamicMinIntervalMs}ms (${waitSec}s remaining)`);
    }
    this.lastDynamicTime = now;
  }
  isSpamContent(text) {
    if (this.spamKeywords.length === 0)
      return false;
    return this.spamKeywords.some((keyword) => keyword && text.includes(keyword));
  }
  isUserOwner(uid) {
    if (!this.ownerUid)
      return false;
    return uid === this.ownerUid;
  }
  normalizePartTarget(raw) {
    const trimmed = raw.trim();
    if (trimmed === "comment.like" || trimmed === "post.publish" || trimmed === "dynamic.publish" || trimmed === "comment.reply" || trimmed === "danmaku.send" || trimmed === "dm.send" || trimmed === "danmaku.thank_gift" || trimmed === "danmaku.thank_superchat" || trimmed === "danmaku.thank_guard") {
      return trimmed;
    }
    if (trimmed.startsWith("bilibili:live_room:")) {
      return `room:${trimmed.replace("bilibili:live_room:", "")}`;
    }
    if (trimmed.startsWith("bilibili:video:") || trimmed.startsWith("bilibili:opus:")) {
      return trimmed.replace("bilibili:", "");
    }
    if (trimmed.startsWith("bilibili:dynamic")) {
      return "dynamic";
    }
    if (trimmed.startsWith("bilibili:space")) {
      return "space";
    }
    if (trimmed.startsWith("room:") || trimmed.startsWith("video:") || trimmed.startsWith("opus:") || trimmed.startsWith("dm:")) {
      return trimmed;
    }
    if (this.rooms.includes(trimmed)) {
      return `room:${trimmed}`;
    }
    if (this.dmTargets.includes(trimmed)) {
      return `dm:${trimmed}`;
    }
    if (this.videoTargets.includes(`video:${trimmed}`)) {
      return `video:${trimmed}`;
    }
    return trimmed;
  }
  recordMessage(input, type, subKey) {
    if (this.messageHistory.size >= 500) {
      const oldest = this.messageHistory.keys().next().value;
      if (oldest)
        this.messageHistory.delete(oldest);
    }
    this.messageHistory.set(input.id, input);
    if (type === "danmaku" || type === "gift" || type === "superchat" || type === "guard") {
      let list = this.recentDanmaku.get(subKey);
      if (!list) {
        list = [];
        this.recentDanmaku.set(subKey, list);
      }
      if (list.length >= 100)
        list.shift();
      list.push(input);
    } else if (type === "comment") {
      let list = this.recentComments.get(subKey);
      if (!list) {
        list = [];
        this.recentComments.set(subKey, list);
      }
      if (list.length >= 100)
        list.shift();
      list.push(input);
    } else if (type === "dm") {
      let list = this.recentDms.get(subKey);
      if (!list) {
        list = [];
        this.recentDms.set(subKey, list);
      }
      if (list.length >= 100)
        list.shift();
      list.push(input);
    }
  }
  /**
   * Helper method to launch Playwright QR code login flow and wait for completion.
   */
  static async login(options) {
    const mgr = new BilibiliLoginManager(options);
    return mgr.login();
  }
  /**
   * Generates a login QR code session with Playwright, returning the session handle.
   */
  static async createLoginSession(options) {
    const mgr = new BilibiliLoginManager(options);
    return mgr.createLoginSession();
  }
  /**
   * Lists all active World Parts (Live Rooms, Videos/Dynamics, Fan DMs).
   */
  listParts() {
    const parts = [];
    for (const room of this.rooms) {
      parts.push({
        id: `room:${room}`,
        type: "room",
        name: `Bilibili Live Room ${room}`,
        topic: `Live room danmaku, superchat, and gift stream for room ${room}`
      });
    }
    for (const v of this.videoTargets) {
      parts.push({
        id: v,
        type: "channel",
        name: `Bilibili ${v.startsWith("opus:") ? "Opus" : "Video"} ${v.replace(/^(video|opus):/, "")}`,
        topic: `Comments and discussions for ${v}`
      });
    }
    for (const dm of this.dmTargets) {
      parts.push({
        id: `dm:${dm}`,
        type: "dm",
        name: `Bilibili Fan DM ${dm}`,
        topic: `Private messages with fan ${dm}`
      });
    }
    parts.push({
      id: "dynamic",
      type: "channel",
      name: "Bilibili Dynamic Feed (Playwright)",
      topic: "Automated feed dynamic posts and updates via Playwright browser automation"
    });
    return parts;
  }
  /**
   * Returns active authenticated session cookies if loaded.
   */
  getCookies() {
    return this.cookies ? { ...this.cookies } : void 0;
  }
  /**
   * Returns authenticated owner UID if loaded.
   */
  getOwnerUid() {
    return this.ownerUid;
  }
};

// ../ema/dist/worlds/web/world.js
import fs5 from "node:fs";
import path5 from "node:path";
import { DatabaseSync as DatabaseSync7 } from "node:sqlite";
var __esDecorate2 = function(ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
  function accept(f) {
    if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected");
    return f;
  }
  var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
  var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
  var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
  var _, done = false;
  for (var i = decorators.length - 1; i >= 0; i--) {
    var context = {};
    for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
    for (var p in contextIn.access) context.access[p] = contextIn.access[p];
    context.addInitializer = function(f) {
      if (done) throw new TypeError("Cannot add initializers after decoration has completed");
      extraInitializers.push(accept(f || null));
    };
    var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
    if (kind === "accessor") {
      if (result === void 0) continue;
      if (result === null || typeof result !== "object") throw new TypeError("Object expected");
      if (_ = accept(result.get)) descriptor.get = _;
      if (_ = accept(result.set)) descriptor.set = _;
      if (_ = accept(result.init)) initializers.unshift(_);
    } else if (_ = accept(result)) {
      if (kind === "field") initializers.unshift(_);
      else descriptor[key] = _;
    }
  }
  if (target) Object.defineProperty(target, contextIn.name, descriptor);
  done = true;
};
var __runInitializers3 = function(thisArg, initializers, value) {
  var useValue = arguments.length > 2;
  for (var i = 0; i < initializers.length; i++) {
    value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
  }
  return useValue ? value : void 0;
};
var WebWorld = (() => {
  let _classDecorators = [Interface()];
  let _classDescriptor;
  let _classExtraInitializers = [];
  let _classThis;
  let _classSuper = EmaWorld;
  var WebWorld2 = class extends _classSuper {
    static {
      _classThis = this;
    }
    static {
      const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
      __esDecorate2(null, _classDescriptor = { value: _classThis }, _classDecorators, { kind: "class", name: _classThis.name, metadata: _metadata }, null, _classExtraInitializers);
      WebWorld2 = _classThis = _classDescriptor.value;
      if (_metadata) Object.defineProperty(_classThis, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
      __runInitializers3(_classThis, _classExtraInitializers);
    }
    routePrefix;
    bufferSize;
    heartbeatIntervalMs;
    env;
    requireAgentIdentity;
    dbPath;
    ownerId;
    ownerName;
    companionId;
    companionName;
    timezone;
    sessions = /* @__PURE__ */ new Map();
    eventBuffers = /* @__PURE__ */ new Map();
    sessionSeqMap = /* @__PURE__ */ new Map();
    listeners = /* @__PURE__ */ new Map();
    messageHistory = /* @__PURE__ */ new Map();
    active = false;
    ctx = null;
    heartbeatTimer = null;
    db = null;
    insertSessionStmt = null;
    updateSessionStmt = null;
    insertEventStmt = null;
    // RFC-0002 SQLite prepared statements
    insertSocialNodeStmt = null;
    selectSocialNodeStmt = null;
    selectSocialNodeByHandleStmt = null;
    insertSocialChannelStmt = null;
    selectSocialChannelStmt = null;
    selectAllSocialChannelsStmt = null;
    insertSocialItemStmt = null;
    selectSocialItemStmt = null;
    selectSocialItemsByChannelStmt = null;
    selectSocialRepliesStmt = null;
    constructor(options = {}) {
      super();
      this.routePrefix = (options.routePrefix ?? "/world/web").replace(/\/+$/, "");
      this.bufferSize = Math.max(10, options.bufferSize ?? 100);
      this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 3e4;
      this.env = options.env ?? process.env;
      this.requireAgentIdentity = options.requireAgentIdentity ?? Boolean(this.env.PENGUIN_AGENT_ID);
      this.dbPath = options.dbPath ?? this.env.EMA_WEB_DB_PATH ?? ":memory:";
      this.ownerId = options.ownerId ?? "owner";
      this.ownerName = options.ownerName ?? "Rei";
      this.companionId = options.companionId ?? "aoi_rei";
      this.companionName = options.companionName ?? "\u82CD\u661F\u601C";
      this.timezone = options.timezone ?? "UTC";
      this.initSqlite();
      this.hydrateIdentityFromDb(options);
      this.initSocialPrimitives(options.initialSessions ?? ["default"]);
      if (options.initialSessions) {
        for (const sess of options.initialSessions) {
          this.registerPart({ id: sess });
        }
      }
    }
    // ==========================================================================
    // Database & State Management (RFC-0001 + RFC-0002)
    // ==========================================================================
    initSqlite() {
      if (!this.dbPath)
        return;
      try {
        if (this.dbPath !== ":memory:") {
          const dir = path5.dirname(this.dbPath);
          if (!fs5.existsSync(dir)) {
            fs5.mkdirSync(dir, { recursive: true });
          }
        }
        this.db = new DatabaseSync7(this.dbPath);
        this.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;
        CREATE TABLE IF NOT EXISTS web_sessions (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          name TEXT NOT NULL,
          type TEXT NOT NULL,
          client_metadata TEXT,
          created_at INTEGER NOT NULL,
          last_active_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS web_events (
          id TEXT PRIMARY KEY,
          seq_id INTEGER NOT NULL,
          part_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          direction TEXT NOT NULL,
          modality TEXT NOT NULL,
          payload TEXT NOT NULL,
          timestamp INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_web_events_part ON web_events(part_id, seq_id);

        CREATE TABLE IF NOT EXISTS seen_social_nodes (
          id TEXT PRIMARY KEY,
          world TEXT NOT NULL,
          node_kind TEXT NOT NULL,
          name TEXT NOT NULL,
          handle TEXT,
          avatar_url TEXT,
          metadata_json TEXT,
          fetched_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS seen_social_channels (
          id TEXT PRIMARY KEY,
          world TEXT NOT NULL,
          channel_kind TEXT NOT NULL,
          owner_node_id TEXT,
          name TEXT NOT NULL,
          description TEXT,
          linked_channels_json TEXT,
          metadata_json TEXT,
          fetched_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS seen_social_items (
          id TEXT PRIMARY KEY,
          channel_id TEXT NOT NULL,
          author_node_id TEXT NOT NULL,
          name TEXT,
          content TEXT NOT NULL,
          created_at_iso TEXT NOT NULL,
          created_at_ms INTEGER NOT NULL,
          fetched_at_ms INTEGER NOT NULL,
          parent_item_id TEXT,
          url TEXT,
          metadata_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_social_items_channel ON seen_social_items(channel_id, created_at_ms DESC);
      `);
        this.insertSessionStmt = this.db.prepare(`
        INSERT OR REPLACE INTO web_sessions (
          id, session_id, name, type, client_metadata, created_at, last_active_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
        this.updateSessionStmt = this.db.prepare(`
        UPDATE web_sessions SET client_metadata = ?, last_active_at = ? WHERE id = ?
      `);
        this.insertEventStmt = this.db.prepare(`
        INSERT OR REPLACE INTO web_events (
          id, seq_id, part_id, session_id, direction, modality, payload, timestamp
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
        this.insertSocialNodeStmt = this.db.prepare(`INSERT INTO seen_social_nodes (id, world, node_kind, name, handle, avatar_url, metadata_json, fetched_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           handle=COALESCE(excluded.handle, seen_social_nodes.handle),
           avatar_url=COALESCE(excluded.avatar_url, seen_social_nodes.avatar_url),
           metadata_json=COALESCE(excluded.metadata_json, seen_social_nodes.metadata_json),
           fetched_at_ms=excluded.fetched_at_ms`);
        this.selectSocialNodeStmt = this.db.prepare("SELECT * FROM seen_social_nodes WHERE id = ?");
        this.selectSocialNodeByHandleStmt = this.db.prepare("SELECT * FROM seen_social_nodes WHERE handle = ?");
        this.insertSocialChannelStmt = this.db.prepare(`INSERT INTO seen_social_channels (id, world, channel_kind, owner_node_id, name, description, linked_channels_json, metadata_json, fetched_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           description=COALESCE(excluded.description, seen_social_channels.description),
           linked_channels_json=COALESCE(excluded.linked_channels_json, seen_social_channels.linked_channels_json),
           metadata_json=COALESCE(excluded.metadata_json, seen_social_channels.metadata_json),
           fetched_at_ms=excluded.fetched_at_ms`);
        this.selectSocialChannelStmt = this.db.prepare("SELECT * FROM seen_social_channels WHERE id = ?");
        this.selectAllSocialChannelsStmt = this.db.prepare("SELECT * FROM seen_social_channels");
        this.insertSocialItemStmt = this.db.prepare(`INSERT INTO seen_social_items (id, channel_id, author_node_id, name, content, created_at_iso, created_at_ms, fetched_at_ms, parent_item_id, url, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           content=excluded.content,
           name=COALESCE(excluded.name, seen_social_items.name),
           parent_item_id=COALESCE(excluded.parent_item_id, seen_social_items.parent_item_id),
           url=COALESCE(excluded.url, seen_social_items.url),
           metadata_json=COALESCE(excluded.metadata_json, seen_social_items.metadata_json),
           fetched_at_ms=excluded.fetched_at_ms`);
        this.selectSocialItemStmt = this.db.prepare("SELECT * FROM seen_social_items WHERE id = ?");
        this.selectSocialItemsByChannelStmt = this.db.prepare("SELECT * FROM seen_social_items WHERE channel_id = ? ORDER BY created_at_ms ASC");
        this.selectSocialRepliesStmt = this.db.prepare("SELECT * FROM seen_social_items WHERE parent_item_id = ? ORDER BY created_at_ms ASC");
        this.loadPersistedSessions();
      } catch (err) {
        console.error("[WebWorld] Failed to initialize SQLite database:", err);
      }
    }
    hydrateIdentityFromDb(options) {
      if (!this.db)
        return;
      try {
        if (options.companionId) {
          this.db.prepare("DELETE FROM seen_social_nodes WHERE world = 'web' AND node_kind = 'bot' AND id != ?").run(`web:bot:${options.companionId}`);
        }
        if (!options.companionId || !options.companionName) {
          const botRow = this.db.prepare("SELECT id, name, handle FROM seen_social_nodes WHERE world = 'web' AND node_kind = 'bot' ORDER BY CASE WHEN handle = 'aoi_rei' THEN 1 ELSE 0 END ASC, fetched_at_ms DESC LIMIT 1").get();
          if (botRow) {
            if (!options.companionId) {
              const derivedId = typeof botRow.id === "string" && botRow.id.startsWith("web:bot:") ? botRow.id.slice("web:bot:".length) : botRow.handle || "";
              if (derivedId)
                this.companionId = derivedId;
            }
            if (!options.companionName && botRow.name) {
              this.companionName = String(botRow.name);
            }
          }
        }
        if (!options.ownerName) {
          const ownerRow = this.db.prepare("SELECT name FROM seen_social_nodes WHERE world = 'web' AND node_kind = 'person' ORDER BY CASE WHEN name = 'Rei' THEN 1 ELSE 0 END ASC, fetched_at_ms DESC LIMIT 1").get();
          if (ownerRow?.name) {
            this.ownerName = String(ownerRow.name);
          }
        }
      } catch {
      }
    }
    initSocialPrimitives(initialSessions) {
      const ownerNodeId = `web:person:${this.ownerId}`;
      const companionNodeId = `web:bot:${this.companionId}`;
      const channelIds = (initialSessions.length > 0 ? initialSessions : ["default"]).map((s) => this.normalizeChannelId(s));
      this.indexSocialNode({
        id: ownerNodeId,
        world: "web",
        node_kind: "person",
        name: this.ownerName,
        handle: this.ownerId,
        channelIds,
        metadata: { isOwner: true }
      });
      this.indexSocialNode({
        id: companionNodeId,
        world: "web",
        node_kind: "bot",
        name: this.companionName,
        handle: this.companionId,
        channelIds,
        metadata: { isCompanion: true }
      });
      for (const chId of channelIds) {
        const shortId = this.extractSessionId(chId);
        this.indexSocialChannel({
          id: chId,
          world: "web",
          channel_kind: "chatroom",
          ownerNodeId,
          name: shortId === "default" ? `${this.companionName}\u7684\u804A\u5929\u5BA4` : `Web Chatroom (${shortId})`,
          description: `Web companion chatroom channel (${shortId})`,
          linkedChannelIds: channelIds.filter((id) => id !== chId),
          metadata: { sessionId: shortId }
        });
      }
    }
    loadPersistedSessions() {
      if (!this.db)
        return;
      try {
        const stmt = this.db.prepare("SELECT * FROM web_sessions");
        const rows = stmt.all();
        for (const row of rows) {
          let meta;
          if (row.client_metadata) {
            try {
              meta = JSON.parse(row.client_metadata);
            } catch {
            }
          }
          this.sessions.set(row.id, {
            id: row.id,
            sessionId: row.session_id,
            name: row.name,
            type: row.type || "session",
            clientMetadata: meta,
            createdAt: row.created_at,
            lastActiveAt: row.last_active_at,
            activeConnections: 0
          });
        }
      } catch (err) {
        console.error("[WebWorld] Failed to load sessions from SQLite:", err);
      }
    }
    persistSession(part) {
      if (!this.db || !this.insertSessionStmt)
        return;
      try {
        this.insertSessionStmt.run(part.id, part.sessionId, part.name, part.type, part.clientMetadata ? JSON.stringify(part.clientMetadata) : null, part.createdAt, part.lastActiveAt);
      } catch (err) {
        console.error("[WebWorld] Failed to persist session to SQLite:", err);
      }
    }
    persistEvent(direction, id, seqId, partId, sessionId, modality, payload, timestamp) {
      if (!this.db || !this.insertEventStmt)
        return;
      try {
        this.insertEventStmt.run(id, seqId, partId, sessionId, direction, modality, JSON.stringify(payload), timestamp);
      } catch (err) {
        console.error("[WebWorld] Failed to persist event to SQLite:", err);
      }
    }
    // ==========================================================================
    // Session, Part & Channel ID Normalization
    // ==========================================================================
    /**
     * Normalizes an ID into a canonical Part ID (`web:session:<id>`).
     */
    normalizePartId(id) {
      const clean = id.trim();
      if (clean.startsWith("web:session:")) {
        return clean;
      }
      if (clean.startsWith("web:chatroom:")) {
        return `web:session:${clean.replace(/^web:chatroom:/, "")}`;
      }
      if (clean.startsWith("chatroom:")) {
        return `web:session:${clean.replace(/^chatroom:/, "")}`;
      }
      if (clean.startsWith("web:")) {
        return `web:session:${clean.replace(/^web:/, "")}`;
      }
      return `web:session:${clean}`;
    }
    /**
     * Normalizes an ID into a canonical RFC-0002 Channel ID (`web:chatroom:<id>`).
     */
    normalizeChannelId(id) {
      const clean = id.trim();
      if (clean.startsWith("web:chatroom:")) {
        return clean;
      }
      if (clean.startsWith("web:session:")) {
        return `web:chatroom:${clean.replace(/^web:session:/, "")}`;
      }
      if (clean.startsWith("chatroom:")) {
        return `web:chatroom:${clean.replace(/^chatroom:/, "")}`;
      }
      if (clean.startsWith("web:")) {
        return `web:chatroom:${clean.replace(/^web:/, "")}`;
      }
      return `web:chatroom:${clean}`;
    }
    /**
     * Extracts the raw session ID from a Part ID or Channel ID.
     */
    extractSessionId(partOrChannelId) {
      return partOrChannelId.replace(/^web:session:/, "").replace(/^web:chatroom:/, "").replace(/^chatroom:/, "").replace(/^web:/, "");
    }
    // ==========================================================================
    // RFC-0002 Social Media Primitives (Nodes, Channels, Items, Actions)
    // ==========================================================================
    indexSocialNode(node) {
      const fetchedAtMs = Date.now();
      if (this.db && this.insertSocialNodeStmt) {
        this.insertSocialNodeStmt.run(node.id, node.world, node.node_kind, node.name, node.handle ?? null, node.avatarUrl ?? null, node.metadata ? JSON.stringify(node.metadata) : null, fetchedAtMs);
      }
      return node;
    }
    getSocialNode(id) {
      if (this.db && this.selectSocialNodeStmt) {
        let row = this.selectSocialNodeStmt.get(id);
        if (!row && !id.startsWith("web:")) {
          row = this.selectSocialNodeStmt.get(`web:person:${id}`) ?? this.selectSocialNodeStmt.get(`web:bot:${id}`);
        }
        if (!row && this.selectSocialNodeByHandleStmt) {
          row = this.selectSocialNodeByHandleStmt.get(id);
        }
        if (row) {
          const channelRows = this.selectAllSocialChannelsStmt?.all();
          const channelIds = (channelRows || []).filter((c) => c.owner_node_id === row.id).map((c) => String(c.id));
          return {
            id: String(row.id),
            world: String(row.world),
            node_kind: String(row.node_kind),
            name: String(row.name),
            handle: row.handle ? String(row.handle) : void 0,
            avatarUrl: row.avatar_url ? String(row.avatar_url) : void 0,
            channelIds: channelIds.length > 0 ? channelIds : void 0,
            metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : void 0
          };
        }
      }
      return null;
    }
    indexSocialChannel(channel) {
      const fetchedAtMs = Date.now();
      if (this.db && this.insertSocialChannelStmt) {
        this.insertSocialChannelStmt.run(channel.id, channel.world, channel.channel_kind, channel.ownerNodeId ?? null, channel.name, channel.description ?? null, channel.linkedChannelIds ? JSON.stringify(channel.linkedChannelIds) : null, channel.metadata ? JSON.stringify(channel.metadata) : null, fetchedAtMs);
      }
      return channel;
    }
    listSocialChannels() {
      if (this.db && this.selectAllSocialChannelsStmt) {
        const rows = this.selectAllSocialChannelsStmt.all();
        if (rows && rows.length > 0) {
          return rows.map((row) => ({
            id: String(row.id),
            world: "web",
            channel_kind: String(row.channel_kind),
            ownerNodeId: row.owner_node_id ? String(row.owner_node_id) : void 0,
            name: String(row.name),
            description: row.description ? String(row.description) : void 0,
            linkedChannelIds: row.linked_channels_json ? JSON.parse(String(row.linked_channels_json)) : void 0,
            metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : void 0
          }));
        }
      }
      return [];
    }
    getSocialChannel(id) {
      const channels = this.listSocialChannels();
      const canonical = this.normalizeChannelId(id);
      const shortId = this.extractSessionId(id);
      return channels.find((c) => c.id === id || c.id === canonical || this.extractSessionId(c.id) === shortId) || null;
    }
    indexSocialItem(item) {
      const canonicalChannelId = this.normalizeChannelId(item.channelId);
      const shortId = this.extractSessionId(canonicalChannelId);
      if (!this.getSocialChannel(canonicalChannelId)) {
        this.indexSocialChannel({
          id: canonicalChannelId,
          world: "web",
          channel_kind: "chatroom",
          ownerNodeId: `web:person:${this.ownerId}`,
          name: shortId === "default" ? `${this.companionName}\u7684\u804A\u5929\u5BA4` : `Web Chatroom (${shortId})`,
          description: `Web companion chatroom channel (${shortId})`,
          metadata: { sessionId: shortId }
        });
      }
      const createdAtMs = item.createdAtMs ?? (item.createdAtIso ? new Date(item.createdAtIso).getTime() : Date.now());
      const createdAtIso = item.createdAtIso ?? new Date(createdAtMs).toISOString();
      const fetchedAtMs = item.fetchedAtMs ?? Date.now();
      if (this.db && this.insertSocialItemStmt) {
        this.insertSocialItemStmt.run(item.id, canonicalChannelId, item.authorNodeId, item.name ?? null, item.content, createdAtIso, createdAtMs, fetchedAtMs, item.parentItemId ?? null, item.url ?? null, item.metadata ? JSON.stringify(item.metadata) : null);
      }
      const resultItem = {
        id: item.id,
        channelId: canonicalChannelId,
        authorNodeId: item.authorNodeId,
        name: item.name,
        content: item.content,
        createdAtIso,
        createdAt: formatAgentRelativeTime(createdAtMs, fetchedAtMs),
        fetchedAtMs,
        fetchedAt: formatAgentRelativeTime(fetchedAtMs, fetchedAtMs),
        parentItemId: item.parentItemId,
        url: item.url,
        metadata: item.metadata
      };
      return resultItem;
    }
    listSocialItems(channelId, referenceMs = Date.now()) {
      const canonicalChannelId = this.normalizeChannelId(channelId);
      if (this.db && this.selectSocialItemsByChannelStmt) {
        const rows = this.selectSocialItemsByChannelStmt.all(canonicalChannelId);
        if (rows) {
          return rows.map((row) => this.mapRowToChannelItem(row, referenceMs));
        }
      }
      return [];
    }
    getSocialItem(id, referenceMs = Date.now()) {
      if (this.db && this.selectSocialItemStmt) {
        const row = this.selectSocialItemStmt.get(id);
        if (row) {
          return this.mapRowToChannelItem(row, referenceMs);
        }
      }
      return null;
    }
    getSocialItemWithReplies(id, referenceMs = Date.now()) {
      const item = this.getSocialItem(id, referenceMs);
      if (!item)
        return null;
      let replies = [];
      if (this.db && this.selectSocialRepliesStmt) {
        try {
          const rows = this.selectSocialRepliesStmt.all(id);
          if (rows) {
            replies = rows.map((r) => this.mapRowToChannelItem(r, referenceMs));
          }
        } catch (err) {
          console.error("[WebWorld] Failed to get replies for item:", err);
        }
      }
      const envelope = createTemporalEnvelope([item], referenceMs, this.timezone);
      return {
        ...item,
        context: envelope.context,
        item,
        replies
      };
    }
    mapRowToChannelItem(row, referenceMs) {
      const createdAtMs = Number(row.created_at_ms || Date.now());
      const fetchedAtMs = Number(row.fetched_at_ms || Date.now());
      const createdAtIso = String(row.created_at_iso || new Date(createdAtMs).toISOString());
      return {
        id: String(row.id),
        channelId: String(row.channel_id),
        authorNodeId: String(row.author_node_id),
        name: row.name ? String(row.name) : void 0,
        content: String(row.content),
        createdAtIso,
        createdAt: formatAgentRelativeTime(createdAtMs, referenceMs),
        fetchedAtMs,
        fetchedAt: formatAgentRelativeTime(fetchedAtMs, referenceMs),
        parentItemId: row.parent_item_id ? String(row.parent_item_id) : void 0,
        url: row.url ? String(row.url) : void 0,
        metadata: row.metadata_json ? JSON.parse(String(row.metadata_json)) : void 0
      };
    }
    listActions() {
      return [
        {
          name: "message.post",
          description: "Posts a message to a Web chatroom channel",
          parameters: {
            channelId: {
              type: "string",
              required: false,
              description: "Target chatroom channel ID (default: 'web:chatroom:default')",
              default: "web:chatroom:default"
            },
            message: {
              type: "string",
              required: true,
              description: "Message text content to post to the chatroom channel"
            },
            parentItemId: {
              type: "string",
              required: false,
              description: "Optional message ID being replied to"
            }
          },
          rateLimit: "60/minute",
          example: {
            channelId: "web:chatroom:default",
            message: "\u4F60\u597D\u5440\uFF0C\u5F88\u9AD8\u5174\u5728\u8FD9\u4E2A\u65F6\u523B\u9047\u89C1\u4F60\uFF0C\u4ECA\u5929\u4E5F\u8BA9\u6211\u5B89\u9759\u5730\u966A\u5728\u4F60\u8EAB\u8FB9\u5427\u3002"
          }
        },
        {
          name: "message.reply",
          description: "Replies to a specific message item inside a Web chatroom channel",
          parameters: {
            channelId: {
              type: "string",
              required: false,
              description: "Target chatroom channel ID (default: 'web:chatroom:default')",
              default: "web:chatroom:default"
            },
            parentItemId: {
              type: "string",
              required: true,
              description: "Target message item ID to reply to"
            },
            message: {
              type: "string",
              required: true,
              description: "Reply message text content"
            }
          },
          rateLimit: "60/minute",
          example: {
            channelId: "web:chatroom:default",
            parentItemId: "msg_123",
            message: "\u6536\u5230\u4F60\u7684\u6D88\u606F\u5566\uFF0C\u6211\u4E00\u76F4\u5728\u8FD9\u91CC\u542C\u4F60\u8BF4\u3002"
          }
        }
      ];
    }
    getAction(name) {
      const norm = name.toLowerCase();
      return this.listActions().find((a) => a.name.toLowerCase() === norm) || null;
    }
    dispatchActionEndpoint(actionName, body, routeCtx) {
      const actionDoc = this.getAction(actionName);
      if (!actionDoc) {
        throw new Error(`Action not found: ${actionName}`);
      }
      const messageText = String(body.message ?? body.content ?? body.text ?? "").trim();
      for (const [paramName, paramDoc] of Object.entries(actionDoc.parameters)) {
        if (paramDoc.required) {
          const val = paramName === "message" ? messageText : body[paramName];
          if (val === void 0 || val === null || val === "") {
            throw new Error(`Missing required parameter '${paramName}' for action '${actionName}'`);
          }
        }
      }
      const rawChannelId = String(body.channelId ?? "web:chatroom:default");
      const canonicalChannelId = this.normalizeChannelId(rawChannelId);
      const shortSessionId = this.extractSessionId(canonicalChannelId);
      const parentItemId = typeof body.parentItemId === "string" && body.parentItemId ? body.parentItemId : void 0;
      const actor = body.actor || {
        id: body.actorId || `actor:${this.companionId}`,
        name: body.actorName || this.companionName,
        agentId: this.env.PENGUIN_AGENT_ID || this.companionId,
        session: body.session || `session-web-${shortSessionId}`
      };
      const dummyCtx = this.ctx || {
        router: routeCtx,
        inputBatcher: { push: () => {
        }, onBatch: () => ({ dispose: () => {
        } }) },
        registry: { register: () => ({ dispose: () => {
        } }), get: () => void 0, list: () => [] }
      };
      this.interact(dummyCtx, actor, actionName, {
        channelId: canonicalChannelId,
        message: messageText,
        parentItemId
      });
      const items = this.listSocialItems(canonicalChannelId);
      const latestItem = items[items.length - 1];
      return {
        success: true,
        action: actionName,
        channelId: canonicalChannelId,
        message: messageText,
        item: latestItem
      };
    }
    // ==========================================================================
    // Multi-Part Topology Management
    // ==========================================================================
    listParts() {
      return Array.from(this.sessions.values()).map((s) => ({
        id: s.id,
        type: s.type,
        name: s.name
      }));
    }
    getPart(id) {
      const canonical = this.normalizePartId(id);
      return this.sessions.get(canonical);
    }
    registerPart(part) {
      const canonicalId = this.normalizePartId(part.id);
      const shortSessionId = this.extractSessionId(canonicalId);
      const canonicalChannelId = this.normalizeChannelId(shortSessionId);
      const existing = this.sessions.get(canonicalId);
      const now = Date.now();
      this.indexSocialChannel({
        id: canonicalChannelId,
        world: "web",
        channel_kind: "chatroom",
        ownerNodeId: `web:person:${this.ownerId}`,
        name: part.name || (shortSessionId === "default" ? `${this.companionName}\u7684\u804A\u5929\u5BA4` : `Web Chatroom (${shortSessionId})`),
        description: `Web companion chatroom channel (${shortSessionId})`,
        metadata: { sessionId: shortSessionId, clientMetadata: part.clientMetadata }
      });
      if (existing) {
        if (part.clientMetadata) {
          existing.clientMetadata = {
            ...existing.clientMetadata,
            ...part.clientMetadata
          };
        }
        if (part.name) {
          existing.name = part.name;
        }
        existing.lastActiveAt = now;
        this.persistSession(existing);
        return existing;
      }
      const newPart = {
        id: canonicalId,
        sessionId: shortSessionId,
        name: part.name || `Web Session (${shortSessionId})`,
        type: part.type || "session",
        clientMetadata: part.clientMetadata,
        createdAt: now,
        lastActiveAt: now,
        activeConnections: 0
      };
      this.sessions.set(canonicalId, newPart);
      this.persistSession(newPart);
      return newPart;
    }
    unregisterPart(id) {
      const canonicalId = this.normalizePartId(id);
      const existed = this.sessions.delete(canonicalId);
      this.eventBuffers.delete(canonicalId);
      this.sessionSeqMap.delete(canonicalId);
      const set = this.listeners.get(canonicalId);
      if (set) {
        set.clear();
        this.listeners.delete(canonicalId);
      }
      if (this.db) {
        try {
          this.db.prepare("DELETE FROM web_sessions WHERE id = ?").run(canonicalId);
        } catch {
        }
      }
      return existed;
    }
    updateClientMetadata(id, metadata) {
      const canonicalId = this.normalizePartId(id);
      let part = this.sessions.get(canonicalId);
      if (!part) {
        part = this.registerPart({ id, clientMetadata: metadata });
      } else {
        part.clientMetadata = {
          ...part.clientMetadata,
          ...metadata
        };
        part.lastActiveAt = Date.now();
        this.persistSession(part);
      }
      return part;
    }
    // ==========================================================================
    // Inbound Ingestion & Modalities (node-mw7row3c-pdfz)
    // ==========================================================================
    /**
     * Primary ingestion gateway for inbound web events.
     * Enriches client telemetry, normalizes into EmaInput, indexes into RFC-0002
     * Read-Through channel storage, and pushes to EmaInputBatcher.
     */
    ingest(payload) {
      if (!payload.sessionId) {
        throw new Error("Missing sessionId in web inbound event payload");
      }
      if (!payload.modality) {
        throw new Error("Missing modality in web inbound event payload");
      }
      const canonicalPartId = this.normalizePartId(payload.sessionId);
      const shortSessionId = this.extractSessionId(canonicalPartId);
      const canonicalChannelId = this.normalizeChannelId(shortSessionId);
      let sessionPart = this.sessions.get(canonicalPartId);
      if (!sessionPart) {
        sessionPart = this.registerPart({
          id: canonicalPartId,
          clientMetadata: payload.clientMetadata
        });
      } else if (payload.clientMetadata) {
        this.updateClientMetadata(canonicalPartId, payload.clientMetadata);
      } else {
        sessionPart.lastActiveAt = Date.now();
        this.persistSession(sessionPart);
      }
      const eventId = payload.id || `web_in_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timestamp = payload.timestamp ?? Date.now();
      let content = "";
      const extraMetadata = {
        modality: payload.modality,
        ...payload.metadata || {}
      };
      switch (payload.modality) {
        case "chat": {
          content = (payload.text || "").trim();
          if (!content) {
            throw new Error("Empty text content for chat modality");
          }
          break;
        }
        case "touch": {
          const touch = payload.touch;
          if (!touch || !touch.part || !touch.gesture) {
            throw new Error("Touch modality requires touch.part and touch.gesture");
          }
          content = payload.text?.trim() || `[Touch: ${touch.gesture} on ${touch.part}]`;
          extraMetadata.touch = touch;
          break;
        }
        case "telemetry": {
          const tel = payload.telemetry;
          if (!tel) {
            throw new Error("Telemetry modality requires telemetry payload object");
          }
          extraMetadata.telemetry = tel;
          const parts = [];
          if (tel.visibility)
            parts.push(`visibility=${tel.visibility}`);
          if (tel.windowFocus)
            parts.push(`focus=${tel.windowFocus}`);
          if (tel.idleState)
            parts.push(`idle=${tel.idleState}${tel.idleDurationMs ? ` (${tel.idleDurationMs}ms)` : ""}`);
          if (tel.activeTab)
            parts.push(`tab=${tel.activeTab}`);
          content = payload.text?.trim() || `[Telemetry: ${parts.join(", ") || "heartbeat"}]`;
          break;
        }
        default:
          throw new Error(`Unsupported web inbound modality: ${String(payload.modality)}`);
      }
      const sender = {
        id: payload.sender?.id || `user:web_${shortSessionId}`,
        name: payload.sender?.name || `Web User (${shortSessionId})`,
        isOwner: payload.sender?.isOwner ?? false
      };
      if (payload.modality === "chat") {
        const cleanSenderHandle = sender.id.replace(/^(web:person:|user:)/, "");
        const authorNodeId = `web:person:${cleanSenderHandle}`;
        this.indexSocialNode({
          id: authorNodeId,
          world: "web",
          node_kind: "person",
          name: sender.name,
          handle: cleanSenderHandle,
          channelIds: [canonicalChannelId],
          metadata: { isOwner: sender.isOwner }
        });
        this.indexSocialItem({
          id: eventId,
          channelId: canonicalChannelId,
          authorNodeId,
          name: sender.name,
          content,
          createdAtMs: timestamp,
          fetchedAtMs: timestamp,
          parentItemId: payload.replyTo
        });
      }
      const input = {
        id: eventId,
        world: "web",
        partId: canonicalPartId,
        sender,
        content,
        timestamp,
        replyTo: payload.replyTo,
        metadata: {
          ...extraMetadata,
          channelId: canonicalChannelId,
          clientMetadata: sessionPart.clientMetadata
        }
      };
      if (this.messageHistory.size >= 200) {
        const oldest = this.messageHistory.keys().next().value;
        if (oldest)
          this.messageHistory.delete(oldest);
      }
      this.messageHistory.set(eventId, input);
      this.persistEvent("inbound", eventId, 0, canonicalPartId, shortSessionId, payload.modality, input, timestamp);
      if (this.ctx) {
        this.ctx.inputBatcher.push(input);
      }
      return input;
    }
    ingestMessage(sessionId, text, sender, clientMetadata) {
      return this.ingest({
        sessionId,
        modality: "chat",
        text,
        sender,
        clientMetadata
      });
    }
    ingestTouch(sessionId, touch, sender, clientMetadata) {
      return this.ingest({
        sessionId,
        modality: "touch",
        touch,
        sender,
        clientMetadata
      });
    }
    ingestTelemetry(sessionId, telemetry, sender, clientMetadata) {
      return this.ingest({
        sessionId,
        modality: "telemetry",
        telemetry,
        sender,
        clientMetadata
      });
    }
    // ==========================================================================
    // Outbound Streaming & Action Dispatcher (node-mw7rpkq4-jwez & RFC-0002)
    // ==========================================================================
    /**
     * Interacts with a specific web session part or executes an RFC-0002 hierarchical action
     * (`message.post`, `message.reply`) on behalf of an EMA Actor.
     */
    interact(_ctx, actor, id, ...args) {
      if (!actor || !actor.id || !actor.session) {
        throw new Error("[WebWorld] Missing actor credentials: actor id and session are required for interaction");
      }
      if (this.requireAgentIdentity) {
        assertAgentIdentity(this.env);
        if (!actor.agentId) {
          throw new Error("[WebWorld] Missing actor.agentId while agent identity enforcement is active");
        }
      }
      let targetSessionOrPart = id;
      let eventType = "reply";
      let token;
      let fullText;
      let expression;
      let card;
      let parentItemId;
      let data;
      const normAction = id.trim().toLowerCase();
      if (normAction === "message.post" || normAction === "message.reply") {
        const payload = args[0] && typeof args[0] === "object" ? args[0] : {};
        targetSessionOrPart = String(payload.channelId ?? payload.sessionId ?? "default");
        fullText = String(payload.message ?? payload.content ?? payload.text ?? "");
        if (typeof payload.parentItemId === "string") {
          parentItemId = payload.parentItemId;
        }
        eventType = "reply";
      } else if (args.length > 0) {
        const first = args[0];
        if (typeof first === "string") {
          switch (first) {
            case "stream_start":
              eventType = "stream_start";
              break;
            case "token":
            case "stream_token":
              eventType = "token";
              token = typeof args[1] === "string" ? args[1] : String(args[1] ?? "");
              break;
            case "stream_end":
              eventType = "stream_end";
              if (typeof args[1] === "string")
                fullText = args[1];
              break;
            case "reply":
            case "message.post":
            case "message.reply":
              eventType = "reply";
              if (typeof args[1] === "string") {
                fullText = args[1];
              } else if (typeof args[1] === "object" && args[1] !== null) {
                const p = args[1];
                fullText = String(p.message ?? p.content ?? p.text ?? "");
                if (typeof p.parentItemId === "string")
                  parentItemId = p.parentItemId;
              } else {
                fullText = String(args[1] ?? "");
              }
              break;
            case "expression":
              eventType = "expression";
              if (typeof args[1] === "object" && args[1] !== null) {
                expression = args[1];
              }
              break;
            case "card":
              eventType = "card";
              if (typeof args[1] === "object" && args[1] !== null) {
                card = args[1];
              }
              break;
            default:
              eventType = "reply";
              fullText = first;
              break;
          }
        } else if (typeof first === "object" && first !== null) {
          const obj = first;
          if (typeof obj.type === "string") {
            eventType = obj.type;
          }
          if (typeof obj.token === "string")
            token = obj.token;
          if (typeof obj.fullText === "string")
            fullText = obj.fullText;
          else if (typeof obj.text === "string")
            fullText = obj.text;
          else if (typeof obj.message === "string")
            fullText = obj.message;
          else if (typeof obj.content === "string")
            fullText = obj.content;
          if (typeof obj.parentItemId === "string")
            parentItemId = obj.parentItemId;
          if (obj.expression && typeof obj.expression === "object") {
            expression = obj.expression;
          }
          if (obj.card && typeof obj.card === "object") {
            card = obj.card;
          }
          data = obj.data;
        }
      }
      const canonicalPartId = this.normalizePartId(targetSessionOrPart);
      const shortSessionId = this.extractSessionId(canonicalPartId);
      const canonicalChannelId = this.normalizeChannelId(shortSessionId);
      let sessionPart = this.sessions.get(canonicalPartId);
      if (!sessionPart) {
        sessionPart = this.registerPart({ id: canonicalPartId });
      }
      const currentSeq = (this.sessionSeqMap.get(canonicalPartId) ?? 0) + 1;
      this.sessionSeqMap.set(canonicalPartId, currentSeq);
      const eventId = `web_out_${currentSeq}_${Date.now()}`;
      const timestamp = Date.now();
      if ((eventType === "reply" || eventType === "stream_end") && fullText && fullText.trim()) {
        const cleanActorHandle = actor.id.replace(/^(web:bot:|actor:)/, "");
        const authorNodeId = `web:bot:${cleanActorHandle}`;
        this.indexSocialNode({
          id: authorNodeId,
          world: "web",
          node_kind: "bot",
          name: actor.name || this.companionName,
          handle: cleanActorHandle,
          channelIds: [canonicalChannelId],
          metadata: { agentId: actor.agentId, session: actor.session }
        });
        this.indexSocialItem({
          id: eventId,
          channelId: canonicalChannelId,
          authorNodeId,
          name: actor.name || this.companionName,
          content: fullText.trim(),
          createdAtMs: timestamp,
          fetchedAtMs: timestamp,
          parentItemId
        });
      }
      const outboundEvent = {
        seqId: currentSeq,
        id: eventId,
        partId: canonicalPartId,
        sessionId: shortSessionId,
        type: eventType,
        actor: {
          id: actor.id,
          name: actor.name,
          agentId: actor.agentId,
          session: actor.session
        },
        timestamp,
        token,
        fullText,
        expression,
        card,
        data
      };
      let buffer = this.eventBuffers.get(canonicalPartId);
      if (!buffer) {
        buffer = [];
        this.eventBuffers.set(canonicalPartId, buffer);
      }
      buffer.push(outboundEvent);
      if (buffer.length > this.bufferSize) {
        buffer.shift();
      }
      if (this.messageHistory.size >= 200) {
        const oldest = this.messageHistory.keys().next().value;
        if (oldest)
          this.messageHistory.delete(oldest);
      }
      this.messageHistory.set(eventId, outboundEvent);
      this.persistEvent("outbound", eventId, currentSeq, canonicalPartId, shortSessionId, eventType, outboundEvent, timestamp);
      const sessionListeners = this.listeners.get(canonicalPartId);
      if (sessionListeners && sessionListeners.size > 0) {
        for (const listener of sessionListeners) {
          try {
            listener(outboundEvent);
          } catch (err) {
            console.error(`[WebWorld] Error dispatching to session listener on ${canonicalPartId}:`, err);
          }
        }
      }
      return {
        dispose: () => {
        }
      };
    }
    // ==========================================================================
    // Client Reconnection & Stream Buffering
    // ==========================================================================
    getEventBuffer(sessionId) {
      const canonicalPartId = this.normalizePartId(sessionId);
      return [...this.eventBuffers.get(canonicalPartId) || []];
    }
    subscribeSession(sessionId, listener, lastEventId) {
      const canonicalPartId = this.normalizePartId(sessionId);
      let part = this.sessions.get(canonicalPartId);
      if (!part) {
        part = this.registerPart({ id: canonicalPartId });
      }
      part.activeConnections++;
      let set = this.listeners.get(canonicalPartId);
      if (!set) {
        set = /* @__PURE__ */ new Set();
        this.listeners.set(canonicalPartId, set);
      }
      set.add(listener);
      if (lastEventId !== void 0 && lastEventId !== null && lastEventId !== "") {
        const targetSeq = typeof lastEventId === "number" ? lastEventId : parseInt(String(lastEventId), 10);
        const buffer = this.eventBuffers.get(canonicalPartId) || [];
        for (const ev of buffer) {
          if (!isNaN(targetSeq) && ev.seqId > targetSeq) {
            try {
              listener(ev);
            } catch (err) {
              console.error(`[WebWorld] Error during replay to session ${canonicalPartId}:`, err);
            }
          }
        }
      }
      return {
        dispose: () => {
          set?.delete(listener);
          if (part && part.activeConnections > 0) {
            part.activeConnections--;
          }
        }
      };
    }
    createSseStream(sessionId, lastEventId) {
      const encoder = new TextEncoder();
      let subscription = null;
      return new ReadableStream({
        start: (controller) => {
          controller.enqueue(encoder.encode(": connected to WebWorld SSE stream\n\n"));
          subscription = this.subscribeSession(sessionId, (event) => {
            try {
              const payload = `id: ${event.seqId}
event: ${event.type}
data: ${JSON.stringify(event)}

`;
              controller.enqueue(encoder.encode(payload));
            } catch (err) {
              console.error("[WebWorld] SSE enqueue error:", err);
            }
          }, lastEventId);
        },
        cancel: () => {
          if (subscription) {
            subscription.dispose();
            subscription = null;
          }
        }
      });
    }
    // ==========================================================================
    // Lifecycle & Router Mounting (RFC-0001 & RFC-0002)
    // ==========================================================================
    start(ctx) {
      this.active = true;
      this.ctx = ctx;
      const base = this.routePrefix;
      const routeHandles = [];
      const registryHandle = ctx.registry?.register ? ctx.registry.register("web", this) : null;
      const serve = (path8, handler, desc) => {
        routeHandles.push(ctx.router.serve(path8, handler, desc));
      };
      serve(`${base}`, () => ({
        world: "web",
        prefix: base,
        active: this.active,
        companionId: this.companionId,
        companionName: this.companionName,
        activeSessions: this.sessions.size,
        parts: this.listParts(),
        channels: this.listSocialChannels()
      }), "WebWorld overview and topology status");
      serve(`${base}/status`, () => ({
        world: "web",
        active: this.active,
        companionId: this.companionId,
        companionName: this.companionName,
        activeSessions: this.sessions.size,
        channelsCount: this.listSocialChannels().length,
        parts: this.listParts()
      }), "WebWorld health and status summary");
      serve(`${base}/parts`, () => ({
        world: "web",
        parts: this.listParts()
      }), "WebWorld list of parts/sessions");
      serve(`${base}/parts/:id`, (routeCtx) => {
        const id = decodeURIComponent(routeCtx.params.id);
        const part = this.getPart(id);
        if (!part) {
          throw new Error(`Part not found: ${id}`);
        }
        return part;
      }, "WebWorld part details");
      serve(`${base}/nodes/:id`, (routeCtx) => {
        const id = decodeURIComponent(routeCtx.params.id);
        const node = this.getSocialNode(id);
        if (!node) {
          throw new Error(`Node not found: ${id}`);
        }
        return node;
      }, "WebWorld RFC-0002 social node lookup");
      serve(`${base}/channels`, () => ({
        channels: this.listSocialChannels()
      }), "WebWorld RFC-0002 list of chatroom channels");
      serve(`${base}/channels/:id`, (routeCtx) => {
        const id = decodeURIComponent(routeCtx.params.id);
        const channel = this.getSocialChannel(id);
        if (!channel) {
          throw new Error(`Channel not found: ${id}`);
        }
        return channel;
      }, "WebWorld RFC-0002 channel details");
      serve(`${base}/channels/:id/items`, (routeCtx) => {
        const rawChannelId = decodeURIComponent(routeCtx.params.id);
        const channel = this.getSocialChannel(rawChannelId);
        if (!channel) {
          throw new Error(`Channel not found: ${rawChannelId}`);
        }
        if (routeCtx.method === "POST") {
          const body = routeCtx.body || {};
          const content = String(body.content ?? body.message ?? body.text ?? "").trim();
          if (!content) {
            throw new Error("Empty message content");
          }
          const role = body.role === "aoi" || body.role === "bot" || body.role === "actor" ? "bot" : "person";
          if (role === "bot") {
            return this.dispatchActionEndpoint("message.post", {
              ...body,
              channelId: channel.id,
              message: content
            }, routeCtx);
          }
          const senderId = String(body.senderId ?? this.ownerId);
          const senderName = String(body.senderName ?? body.name ?? this.ownerName);
          const input = this.ingest({
            sessionId: this.extractSessionId(channel.id),
            modality: "chat",
            text: content,
            replyTo: typeof body.parentItemId === "string" ? body.parentItemId : void 0,
            sender: {
              id: senderId,
              name: senderName,
              isOwner: true
            }
          });
          const item = this.getSocialItem(input.id);
          return {
            success: true,
            channel,
            item
          };
        }
        const referenceMs = routeCtx.query?.get("time") ? new Date(routeCtx.query.get("time")).getTime() : Date.now();
        const items = this.listSocialItems(channel.id, referenceMs);
        const envelope = createTemporalEnvelope(items, referenceMs, this.timezone);
        return {
          context: envelope.context,
          channel,
          items: envelope.items
        };
      }, "WebWorld RFC-0002 channel items read and post");
      serve(`${base}/items/:id`, (routeCtx) => {
        const id = decodeURIComponent(routeCtx.params.id);
        const referenceMs = routeCtx.query?.get("time") ? new Date(routeCtx.query.get("time")).getTime() : Date.now();
        const item = this.getSocialItemWithReplies(id, referenceMs);
        if (!item) {
          throw new Error(`Item not found: ${id}`);
        }
        return item;
      }, "WebWorld RFC-0002 item lookup with replies");
      serve(`${base}/actions`, () => ({
        actions: this.listActions()
      }), "WebWorld RFC-0002 action schema list");
      serve(`${base}/actions/:actionName`, (routeCtx) => {
        const actionName = decodeURIComponent(routeCtx.params.actionName);
        if (routeCtx.method === "POST") {
          const body = routeCtx.body || {};
          return this.dispatchActionEndpoint(actionName, body, routeCtx);
        }
        const doc = this.getAction(actionName);
        if (!doc) {
          throw new Error(`Action not found: ${actionName}`);
        }
        return doc;
      }, "WebWorld RFC-0002 action introspection and execution");
      serve(`${base}/sessions/:id`, (routeCtx) => {
        if (routeCtx.method === "DELETE") {
          const id2 = decodeURIComponent(routeCtx.params.id);
          const removed = this.unregisterPart(id2);
          return { success: removed, sessionId: id2 };
        }
        const id = decodeURIComponent(routeCtx.params.id);
        const part = this.getPart(id);
        if (!part) {
          throw new Error(`Session not found: ${id}`);
        }
        return part;
      }, "WebWorld session details or deletion");
      serve(`${base}/messages/:id`, (routeCtx) => {
        const id = decodeURIComponent(routeCtx.params.id);
        const item = this.messageHistory.get(id);
        if (!item) {
          throw new Error(`Message not found: ${id}`);
        }
        return item;
      }, "WebWorld message lookup");
      serve(`${base}/events/:id`, (routeCtx) => {
        const id = decodeURIComponent(routeCtx.params.id);
        const item = this.messageHistory.get(id);
        if (!item) {
          throw new Error(`Event not found: ${id}`);
        }
        return item;
      }, "WebWorld event lookup");
      const handleInputIngest = (routeCtx) => {
        const body = routeCtx.body || {};
        if (!body.sessionId || !body.modality) {
          throw new Error("Invalid payload: sessionId and modality are required");
        }
        const input = this.ingest(body);
        return {
          success: true,
          eventId: input.id,
          partId: input.partId,
          batched: true
        };
      };
      serve(`${base}/input`, handleInputIngest, "WebWorld inbound input ingestion");
      serve(`${base}/events`, handleInputIngest, "WebWorld inbound event ingestion");
      serve(`${base}/sessions/:id/messages`, (routeCtx) => {
        const sessionId = decodeURIComponent(routeCtx.params.id);
        const body = routeCtx.body || {};
        const input = this.ingestMessage(sessionId, body.text || "", body.sender, body.clientMetadata);
        return { success: true, eventId: input.id, partId: input.partId };
      }, "WebWorld post chat message to session");
      serve(`${base}/sessions/:id/touch`, (routeCtx) => {
        const sessionId = decodeURIComponent(routeCtx.params.id);
        const body = routeCtx.body || {};
        if (!body.touch) {
          throw new Error("Missing touch data payload");
        }
        const input = this.ingestTouch(sessionId, body.touch, body.sender, body.clientMetadata);
        return { success: true, eventId: input.id, partId: input.partId };
      }, "WebWorld post avatar touch gesture to session");
      serve(`${base}/sessions/:id/telemetry`, (routeCtx) => {
        const sessionId = decodeURIComponent(routeCtx.params.id);
        const body = routeCtx.body || {};
        if (!body.telemetry) {
          throw new Error("Missing telemetry data payload");
        }
        const input = this.ingestTelemetry(sessionId, body.telemetry, body.sender, body.clientMetadata);
        return { success: true, eventId: input.id, partId: input.partId };
      }, "WebWorld post telemetry update to session");
      serve(`${base}/sessions/:id/history`, (routeCtx) => {
        const sessionId = decodeURIComponent(routeCtx.params.id);
        const buffer = this.getEventBuffer(sessionId);
        return {
          sessionId,
          partId: this.normalizePartId(sessionId),
          count: buffer.length,
          events: buffer
        };
      }, "WebWorld session outbound event history");
      const handleSseStream = (sessionId, lastEventIdHeader) => {
        const stream = this.createSseStream(sessionId, lastEventIdHeader ?? void 0);
        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive"
          }
        });
      };
      serve(`${base}/stream`, (routeCtx) => {
        const sessionId = routeCtx.query.get("session") || "default";
        const lastEventId = routeCtx.headers?.get("last-event-id") || routeCtx.query.get("lastEventId");
        return handleSseStream(sessionId, lastEventId);
      }, "WebWorld SSE stream by query parameter");
      serve(`${base}/sessions/:id/stream`, (routeCtx) => {
        const sessionId = decodeURIComponent(routeCtx.params.id);
        const lastEventId = routeCtx.headers?.get("last-event-id") || routeCtx.query.get("lastEventId");
        return handleSseStream(sessionId, lastEventId);
      }, "WebWorld SSE stream by session ID");
      if (this.heartbeatIntervalMs > 0) {
        this.heartbeatTimer = setInterval(() => {
          if (!this.active)
            return;
          const now = Date.now();
          for (const [partId, set] of this.listeners) {
            if (set.size === 0)
              continue;
            const currentSeq = (this.sessionSeqMap.get(partId) ?? 0) + 1;
            this.sessionSeqMap.set(partId, currentSeq);
            const hb = {
              seqId: currentSeq,
              id: `web_hb_${currentSeq}_${now}`,
              partId,
              sessionId: this.extractSessionId(partId),
              type: "heartbeat",
              actor: { id: "system", name: "WebWorld System" },
              timestamp: now
            };
            for (const listener of set) {
              try {
                listener(hb);
              } catch {
              }
            }
          }
        }, this.heartbeatIntervalMs);
      }
      return {
        dispose: () => {
          this.active = false;
          this.ctx = null;
          if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
          }
          registryHandle?.dispose();
          for (const handle of routeHandles) {
            handle.dispose();
          }
          this.dispose();
        }
      };
    }
    /**
     * Mirrors a Studio Web Chat turn into WebWorld's RFC-0002 chatroom channel (`web:chatroom:<personaId>`)
     * so Studio Web Chat and WebWorld stay unified rather than diverging into isolated silos.
     */
    recordStudioTurn(params) {
      const pid = params.personaId.trim() || "default";
      const pName = params.personaName.trim() || pid;
      const nowMs = params.timestamp ?? Date.now();
      const channelId = `web:chatroom:${pid}`;
      const companionNodeId = `web:person:${pid}`;
      const ownerNodeId = `web:person:${this.ownerId}`;
      this.registerPart({ id: pid, name: `${pName} Studio Chat` });
      this.indexSocialNode({
        id: companionNodeId,
        world: "web",
        node_kind: "person",
        name: pName,
        handle: pid,
        channelIds: [channelId],
        metadata: { personaId: pid }
      });
      this.indexSocialChannel({
        id: channelId,
        world: "web",
        channel_kind: "chatroom",
        ownerNodeId,
        name: `${pName}\u7684\u804A\u5929\u5BA4`,
        description: `EMA Studio Web chatroom for ${pName}`,
        linkedChannelIds: [],
        metadata: { sessionId: pid, personaId: pid }
      });
      if (params.userText.trim()) {
        this.indexSocialItem({
          id: `web:studio_u_${pid}_${nowMs}`,
          channelId,
          authorNodeId: ownerNodeId,
          name: this.ownerName,
          content: params.userText.trim(),
          createdAtMs: nowMs,
          metadata: { role: "user", personaId: pid }
        });
      }
      if (params.companionText.trim()) {
        this.indexSocialItem({
          id: `web:studio_c_${pid}_${nowMs + 1}`,
          channelId,
          authorNodeId: companionNodeId,
          name: pName,
          content: params.companionText.trim(),
          createdAtMs: nowMs + 1,
          metadata: { role: "companion", personaId: pid }
        });
      }
    }
    dispose() {
      this.active = false;
      this.ctx = null;
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.listeners.clear();
      if (this.db) {
        try {
          this.insertSessionStmt = null;
          this.updateSessionStmt = null;
          this.insertEventStmt = null;
          this.insertSocialNodeStmt = null;
          this.selectSocialNodeStmt = null;
          this.selectSocialNodeByHandleStmt = null;
          this.insertSocialChannelStmt = null;
          this.selectSocialChannelStmt = null;
          this.selectAllSocialChannelsStmt = null;
          this.insertSocialItemStmt = null;
          this.selectSocialItemStmt = null;
          this.selectSocialItemsByChannelStmt = null;
          this.selectSocialRepliesStmt = null;
          this.db.close();
        } catch (err) {
          console.error("[WebWorld] Error closing SQLite database:", err);
        }
        this.db = null;
      }
    }
  };
  return WebWorld2 = _classThis;
})();

// ../ema/dist/config.js
import os3 from "node:os";
import path6 from "node:path";
var DEFAULT_PENGUIN_PROJECT_ID = "default_project";
var PENGUIN_SYSTEM_AGENT_ID = "system_agent";
var EMA_APP_ID = "ema";
function resolveEmaPluginDataDir(dataRoot = path6.join(os3.homedir(), ".penguin", "data"), projectId = DEFAULT_PENGUIN_PROJECT_ID) {
  return path6.join(path6.resolve(dataRoot), "projects", projectId, "agents", PENGUIN_SYSTEM_AGENT_ID, "app", "data", EMA_APP_ID);
}
var DEFAULT_GLOBAL_CONFIG_PATH = path6.join(resolveEmaPluginDataDir(), "config.toml");

// ../ema/dist/cognition/persona-mutator.js
var PERSONA_STYLE_ANCHOR_ID = "EMA_PERSONA_STYLE_ANCHOR";
var PERSONA_STYLE_ANCHOR_START = `<!-- ${PERSONA_STYLE_ANCHOR_ID}_START -->`;
var PERSONA_STYLE_ANCHOR_END = `<!-- ${PERSONA_STYLE_ANCHOR_ID}_END -->`;

// ../ema/dist/compaction/archive-store.js
import { DatabaseSync as DatabaseSync8 } from "node:sqlite";

// ../ema/dist/dreaming/micro-dream.js
var DEFAULT_D1_MAX_INDEX_BYTES = 32 * 1024;
var DEFAULT_D1_TARGET_INDEX_BYTES = 24 * 1024;

// ../ema/dist/activities/store.js
import { DatabaseSync as DatabaseSync9 } from "node:sqlite";

// ../ema/dist/personal/memo-store.js
import { DatabaseSync as DatabaseSync10 } from "node:sqlite";
var MIN_SAFE_EPOCH_MS = Date.UTC(2e3, 0, 1);
var MAX_SAFE_EPOCH_MS = Date.UTC(2100, 0, 1);

// src/index.ts
var PACKAGE_NAME = "@penguinharness/ema-world-bilibili";
var WORLD_ID = "bilibili";
var _world_dec, _EmaWorldBilibiliPlugin_decorators, _init;
_EmaWorldBilibiliPlugin_decorators = [Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-world-bilibili.card",
        title: "EMA World \xB7 Bilibili",
        titleZh: "EMA \u4E16\u754C \xB7 Bilibili \u54D4\u54E9\u54D4\u54E9",
        descriptionZh: "Bilibili \u6C34\u5E73\u4E16\u754C\u63D2\u4EF6\uFF1A\u652F\u6301\u626B\u7801\u767B\u5F55\u4E0E\u6301\u4E45\u6D4F\u89C8\u5668 Profile\u3001\u5237\u63A8\u8350\u6D41\u3001\u76F4\u64AD\u95F4\u5F39\u5E55\u3001\u8BC4\u8BBA\u4E0E\u79C1\u4FE1\u4E92\u52A8\uFF0C\u4EE5\u53CA\u53D7\u53CC\u8F68\u9884\u7B97\u7BA1\u7406\u7684\u770B\u89C6\u9891\u4E0E\u542C\u6B4C\u80FD\u529B\u3002",
        shortDescription: "Official Bilibili World plugin for EMA (QR login, feed, danmaku, multimodal video/audio).",
        shortDescriptionZh: "\u5B98\u65B9 Bilibili \u4E16\u754C\u63D2\u4EF6\uFF08\u626B\u7801\u767B\u5F55 / \u63A8\u8350\u6D41 / \u5F39\u5E55 / \u89C6\u542C\uFF09\u3002",
        category: "learning-life",
        preinstall: false
      }
    ],
    "UseEmaPlugin.worlds": [
      {
        id: "ema-world-bilibili.world",
        worldId: "bilibili",
        displayName: "Bilibili \u54D4\u54E9\u54D4\u54E9",
        description: "\u8FDE\u63A5 B \u7AD9\u63A8\u8350\u6D41\u3001\u76F4\u64AD\u95F4\u5F39\u5E55\u3001\u89C6\u9891\u8BC4\u8BBA\u4E0E\u79C1\u4FE1\uFF0C\u5E76\u652F\u6301\u626B\u7801\u767B\u5F55\u53CA\u770B\u89C6\u9891\u5173\u952E\u5E27 / \u542C\u6B4C\u5207\u7247\u3002",
        packageName: "@penguinharness/ema-world-bilibili",
        capabilities: {
          c2c: true,
          media: true,
          voice: true
        },
        configFields: [
          { key: "rooms", label: "\u76F4\u64AD\u95F4 ID \u5217\u8868", type: "text", placeholder: "123456, 789012" },
          { key: "videoTargets", label: "\u5173\u6CE8\u89C6\u9891 BV \u53F7", type: "text", placeholder: "BV1xx411c7mD" },
          { key: "dmTargets", label: "\u79C1\u4FE1\u4F1A\u8BDD UID", type: "text", placeholder: "10001" }
        ]
      }
    ]
  }
})], _world_dec = [Bind("ema-world-bilibili.world")];
var EmaWorldBilibiliPlugin = class {
  constructor() {
    __publicField(this, "world", __runInitializers(_init, 8, this, (deps) => {
      const bili = deps.config.world.bilibili;
      const hasPollTargets = (bili.rooms?.length ?? 0) > 0 || (bili.videoTargets?.length ?? 0) > 0 || (bili.dmTargets?.length ?? 0) > 0;
      return new BilibiliWorld({
        rooms: bili.rooms,
        videoTargets: bili.videoTargets,
        dmTargets: bili.dmTargets,
        userDataDir: path7.join(deps.config.world.dataDir, "bilibili-profile"),
        passive: !hasPollTargets,
        dbPath: bili.dbPath || deps.dbPath
      });
    })), __runInitializers(_init, 11, this);
  }
};
_init = __decoratorStart(null);
__decorateElement(_init, 5, "world", _world_dec, EmaWorldBilibiliPlugin);
EmaWorldBilibiliPlugin = __decorateElement(_init, 0, "EmaWorldBilibiliPlugin", _EmaWorldBilibiliPlugin_decorators, EmaWorldBilibiliPlugin);
__runInitializers(_init, 1, EmaWorldBilibiliPlugin);
var plugin = { modules: [EmaWorldBilibiliPlugin] };
var src_default = plugin;
export {
  BilibiliLoginManager,
  BilibiliWorld,
  EmaWorldBilibiliPlugin,
  PACKAGE_NAME,
  WORLD_ID,
  src_default as default,
  publishBilibiliDynamic
};
/*! Bundled license information:

smol-toml/dist/error.js:
smol-toml/dist/primitive.js:
smol-toml/dist/date.js:
smol-toml/dist/extract.js:
smol-toml/dist/util.js:
smol-toml/dist/struct.js:
smol-toml/dist/parse.js:
smol-toml/dist/stringify.js:
smol-toml/dist/index.js:
  (*!
   * Copyright (c) Squirrel Chat et al., All rights reserved.
   * SPDX-License-Identifier: BSD-3-Clause
   *
   * Redistribution and use in source and binary forms, with or without
   * modification, are permitted provided that the following conditions are met:
   *
   * 1. Redistributions of source code must retain the above copyright notice, this
   *    list of conditions and the following disclaimer.
   * 2. Redistributions in binary form must reproduce the above copyright notice,
   *    this list of conditions and the following disclaimer in the
   *    documentation and/or other materials provided with the distribution.
   * 3. Neither the name of the copyright holder nor the names of its contributors
   *    may be used to endorse or promote products derived from this software without
   *    specific prior written permission.
   *
   * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
   * ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
   * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
   * DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
   * FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
   * DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
   * SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
   * CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
   * OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
   * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
   *)
*/
