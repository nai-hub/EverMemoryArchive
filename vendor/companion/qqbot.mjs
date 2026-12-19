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

// src/world.ts
import crypto5 from "node:crypto";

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
var splitPath = (path7) => {
  const paths = path7.split("/");
  if (paths[0] === "") paths.shift();
  return paths;
};
var splitRoutingPath = (routePath) => {
  const { groups, path: path7 } = extractGroupsFromPath(routePath);
  const paths = splitPath(path7);
  return replaceGroupMarks(paths, groups);
};
var extractGroupsFromPath = (path7) => {
  const groups = [];
  path7 = path7.replace(/\{[^}]+\}/g, (match2, index) => {
    const mark = `@${index}`;
    groups.push([mark, match2]);
    return mark;
  });
  return {
    groups,
    path: path7
  };
};
var replaceGroupMarks = (paths, groups) => {
  for (let i = groups.length - 1; i >= 0; i--) {
    const [mark] = groups[i];
    for (let j = paths.length - 1; j >= 0; j--) if (paths[j].includes(mark)) {
      paths[j] = paths[j].replace(mark, groups[i][1]);
      break;
    }
  }
  return paths;
};
var patternCache = {};
var getPattern = (label, next) => {
  if (label === "*") return "*";
  const match2 = label.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
  if (match2) {
    const cacheKey = `${label}#${next}`;
    if (!patternCache[cacheKey]) {
      if (match2[2]) patternCache[cacheKey] = next && next[0] !== ":" && next[0] !== "*" ? [
        cacheKey,
        match2[1],
        new RegExp(`^${match2[2]}(?=/${next})`)
      ] : [
        label,
        match2[1],
        new RegExp(`^${match2[2]}$`)
      ];
      else patternCache[cacheKey] = [
        label,
        match2[1],
        true
      ];
    }
    return patternCache[cacheKey];
  }
  return null;
};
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
var tryDecodeURI = (str) => tryDecode(str, decodeURI);
var getPath = (request) => {
  const url = request.url;
  const start = url.indexOf("/", url.indexOf(":") + 4);
  let i = start;
  for (; i < url.length; i++) {
    const charCode = url.charCodeAt(i);
    if (charCode === 37) {
      const queryIndex = url.indexOf("?", i);
      const hashIndex = url.indexOf("#", i);
      const end = queryIndex === -1 ? hashIndex === -1 ? void 0 : hashIndex : hashIndex === -1 ? queryIndex : Math.min(queryIndex, hashIndex);
      const path7 = url.slice(start, end);
      return tryDecodeURI(path7.includes("%25") ? path7.replace(/%25/g, "%2525") : path7);
    } else if (charCode === 63 || charCode === 35) break;
  }
  return url.slice(start, i);
};
var getPathNoStrict = (request) => {
  const result = getPath(request);
  return result.length > 1 && result.at(-1) === "/" ? result.slice(0, -1) : result;
};
var stripPathPrefix = (rawPath, decodedPath, prefixLength) => {
  if (rawPath.at(-1) === "/" && decodedPath.at(-1) !== "/") rawPath = rawPath.slice(0, -1);
  let index = 0;
  for (let i = decodedPath.indexOf("/"); i !== -1 && i < prefixLength; i = decodedPath.indexOf("/", i + 1)) {
    index = rawPath.indexOf("/", index + 1);
    if (index === -1) return "/";
  }
  return rawPath.slice(index) || "/";
};
var mergePath = (base, sub, ...rest) => {
  if (rest.length) sub = mergePath(sub, ...rest);
  return `${base?.[0] === "/" ? "" : "/"}${base}${sub === "/" ? "" : `${base?.at(-1) === "/" ? "" : "/"}${sub?.[0] === "/" ? sub.slice(1) : sub}`}`;
};
var checkOptionalParameter = (path7) => {
  if (path7.charCodeAt(path7.length - 1) !== 63 || !path7.includes(":")) return null;
  const segments = path7.split("/");
  const results = [];
  let basePath = "";
  segments.forEach((segment) => {
    if (segment !== "" && !/\:/.test(segment)) basePath += "/" + segment;
    else if (/\:/.test(segment)) {
      if (segment.charCodeAt(segment.length - 1) === 63) {
        if (results.length === 0 && basePath === "") results.push("/");
        else results.push(basePath);
        const optionalSegment = segment.slice(0, -1);
        basePath += "/" + optionalSegment;
        results.push(basePath);
      } else basePath += "/" + segment;
    }
  });
  return results.filter((v, i, a) => a.indexOf(v) === i);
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
  constructor(request, path7 = "/", matchResult = [[]]) {
    this.raw = request;
    this.path = path7;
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
    const { bodyCache, raw: raw2 } = this;
    const cachedBody = bodyCache[key];
    if (cachedBody) return cachedBody;
    for (const anyCachedKey in bodyCache) return bodyCache[anyCachedKey].then((body) => {
      if (anyCachedKey === "json") body = JSON.stringify(body);
      const contentType = anyCachedKey === "formData" ? void 0 : raw2.headers.get("content-type");
      return new Response(body, { headers: contentType ? { "Content-Type": contentType } : void 0 })[key]();
    });
    return bodyCache[key] = raw2[key]();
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

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/utils/html.js
var HtmlEscapedCallbackPhase = {
  Stringify: 1,
  BeforeStream: 2,
  Stream: 3
};
var raw = (value, callbacks) => {
  const escapedString = new String(value);
  escapedString.isEscaped = true;
  escapedString.callbacks = callbacks;
  return escapedString;
};
var resolveCallback = async (str, phase, preserveCallbacks, context, buffer) => {
  if (typeof str === "object" && !(str instanceof String)) {
    if (!(str instanceof Promise)) str = str.toString();
    if (str instanceof Promise) str = await str;
  }
  const callbacks = str.callbacks;
  if (!callbacks?.length) return Promise.resolve(str);
  if (buffer) buffer[0] += str;
  else buffer = [str];
  const resStr = Promise.all(callbacks.map((c) => c({
    phase,
    buffer,
    context
  }))).then((res) => Promise.all(res.filter(Boolean).map((str2) => resolveCallback(str2, phase, false, context, buffer))).then(() => buffer[0]));
  if (preserveCallbacks) return raw(await resStr, callbacks);
  else return resStr;
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/context.js
var TEXT_PLAIN = "text/plain; charset=UTF-8";
var setDefaultContentType = (contentType, headers) => {
  return {
    "Content-Type": contentType,
    ...headers
  };
};
var createResponseInstance = (body, init) => new Response(body, init);
var Context = class {
  #rawRequest;
  #req;
  /**
  * `.env` can get bindings (environment variables, secrets, KV namespaces, D1 database, R2 bucket etc.) in Cloudflare Workers.
  *
  * @see {@link https://hono.dev/docs/api/context#env}
  *
  * @example
  * ```ts
  * // Environment object for Cloudflare Workers
  * app.get('*', async c => {
  *   const counter = c.env.COUNTER
  * })
  * ```
  */
  env = {};
  #var;
  finalized = false;
  /**
  * `.error` can get the error object from the middleware if the Handler throws an error.
  *
  * @see {@link https://hono.dev/docs/api/context#error}
  *
  * @example
  * ```ts
  * app.use('*', async (c, next) => {
  *   await next()
  *   if (c.error) {
  *     // do something...
  *   }
  * })
  * ```
  */
  error;
  #status;
  #executionCtx;
  #res;
  #layout;
  #renderer;
  #notFoundHandler;
  #preparedHeaders;
  #matchResult;
  #path;
  /**
  * Creates an instance of the Context class.
  *
  * @param req - The Request object.
  * @param options - Optional configuration options for the context.
  */
  constructor(req, options) {
    this.#rawRequest = req;
    if (options) {
      this.#executionCtx = options.executionCtx;
      this.env = options.env;
      this.#notFoundHandler = options.notFoundHandler;
      this.#path = options.path;
      this.#matchResult = options.matchResult;
    }
  }
  /**
  * `.req` is the instance of {@link HonoRequest}.
  */
  get req() {
    this.#req ??= new HonoRequest(this.#rawRequest, this.#path, this.#matchResult);
    return this.#req;
  }
  /**
  * @see {@link https://hono.dev/docs/api/context#event}
  * The FetchEvent associated with the current request.
  *
  * @throws Will throw an error if the context does not have a FetchEvent.
  */
  get event() {
    if (this.#executionCtx && "respondWith" in this.#executionCtx) return this.#executionCtx;
    else throw Error("This context has no FetchEvent");
  }
  /**
  * @see {@link https://hono.dev/docs/api/context#executionctx}
  * The ExecutionContext associated with the current request.
  *
  * @throws Will throw an error if the context does not have an ExecutionContext.
  */
  get executionCtx() {
    if (this.#executionCtx) return this.#executionCtx;
    else throw Error("This context has no ExecutionContext");
  }
  /**
  * @see {@link https://hono.dev/docs/api/context#res}
  * The Response object for the current request.
  */
  get res() {
    return this.#res ||= createResponseInstance(null, { headers: this.#preparedHeaders ??= new Headers() });
  }
  /**
  * Sets the Response object for the current request.
  *
  * @param _res - The Response object to set.
  */
  set res(_res) {
    if (this.#res && _res) {
      _res = createResponseInstance(_res.body, _res);
      for (const [k, v] of this.#res.headers.entries()) {
        if (k === "content-type") continue;
        if (k === "set-cookie") {
          const cookies = this.#res.headers.getSetCookie();
          _res.headers.delete("set-cookie");
          for (const cookie of cookies) _res.headers.append("set-cookie", cookie);
        } else _res.headers.set(k, v);
      }
    }
    this.#res = _res;
    this.finalized = true;
  }
  /**
  * `.render()` can create a response within a layout.
  *
  * @see {@link https://hono.dev/docs/api/context#render-setrenderer}
  *
  * @example
  * ```ts
  * app.get('/', (c) => {
  *   return c.render('Hello!')
  * })
  * ```
  */
  render = (...args) => {
    this.#renderer ??= (content) => this.html(content);
    return this.#renderer(...args);
  };
  /**
  * Sets the layout for the response.
  *
  * @param layout - The layout to set.
  * @returns The layout function.
  */
  setLayout = (layout) => this.#layout = layout;
  /**
  * Gets the current layout for the response.
  *
  * @returns The current layout function.
  */
  getLayout = () => this.#layout;
  /**
  * `.setRenderer()` can set the layout in the custom middleware.
  *
  * @see {@link https://hono.dev/docs/api/context#render-setrenderer}
  *
  * @example
  * ```tsx
  * app.use('*', async (c, next) => {
  *   c.setRenderer((content) => {
  *     return c.html(
  *       <html>
  *         <body>
  *           <p>{content}</p>
  *         </body>
  *       </html>
  *     )
  *   })
  *   await next()
  * })
  * ```
  */
  setRenderer = (renderer) => {
    this.#renderer = renderer;
  };
  /**
  * `.header()` can set headers.
  *
  * @see {@link https://hono.dev/docs/api/context#header}
  *
  * @example
  * ```ts
  * app.get('/welcome', (c) => {
  *   // Set headers
  *   c.header('X-Message', 'Hello!')
  *   c.header('Content-Type', 'text/plain')
  *
  *   // Append multiple headers using the append option (e.g. Vary)
  *   c.header('Vary', 'Accept-Encoding', { append: true })
  *   c.header('Vary', 'User-Agent', { append: true })
  *
  *   return c.body('Thank you for coming')
  * })
  * ```
  */
  header = (name, value, options) => {
    if (this.finalized && !this.#res.bodyUsed) this.#res = createResponseInstance(this.#res.body, this.#res);
    const headers = this.#res ? this.#res.headers : this.#preparedHeaders ??= new Headers();
    if (value === void 0) headers.delete(name);
    else if (options?.append) headers.append(name, value);
    else headers.set(name, value);
  };
  status = (status) => {
    this.#status = status;
  };
  /**
  * `.set()` can set the value specified by the key.
  *
  * @see {@link https://hono.dev/docs/api/context#set-get}
  *
  * @example
  * ```ts
  * app.use('*', async (c, next) => {
  *   c.set('message', 'Hono is hot!!')
  *   await next()
  * })
  * ```
  */
  set = (key, value) => {
    this.#var ??= /* @__PURE__ */ new Map();
    this.#var.set(key, value);
  };
  /**
  * `.get()` can use the value specified by the key.
  *
  * @see {@link https://hono.dev/docs/api/context#set-get}
  *
  * @example
  * ```ts
  * app.get('/', (c) => {
  *   const message = c.get('message')
  *   return c.text(`The message is "${message}"`)
  * })
  * ```
  */
  get = (key) => {
    return this.#var ? this.#var.get(key) : void 0;
  };
  /**
  * `.var` can access the value of a variable.
  *
  * @see {@link https://hono.dev/docs/api/context#var}
  *
  * @example
  * ```ts
  * const result = c.var.client.oneMethod()
  * ```
  */
  get var() {
    if (!this.#var) return {};
    return Object.fromEntries(this.#var);
  }
  #newResponse(data, arg, headers) {
    let responseHeaders = this.#res ? new Headers(this.#res.headers) : this.#preparedHeaders;
    if (typeof arg === "object" && arg.headers) {
      responseHeaders ??= new Headers();
      for (const [key, value] of new Headers(arg.headers)) if (key === "set-cookie") responseHeaders.append(key, value);
      else responseHeaders.set(key, value);
    }
    if (headers) {
      if (!responseHeaders) {
        let count = 0;
        for (const k in headers) if (++count > 1 || typeof headers[k] !== "string") {
          responseHeaders = new Headers();
          break;
        }
      }
      if (responseHeaders) for (const k in headers) {
        const v = headers[k];
        if (typeof v === "string") responseHeaders.set(k, v);
        else {
          responseHeaders.delete(k);
          for (const v2 of v) responseHeaders.append(k, v2);
        }
      }
    }
    const status = typeof arg === "number" ? arg : arg?.status ?? this.#status;
    return createResponseInstance(data, {
      status,
      headers: responseHeaders ?? headers
    });
  }
  newResponse = (...args) => this.#newResponse(...args);
  /**
  * `.body()` can return the HTTP response.
  * You can set headers with `.header()` and set HTTP status code with `.status`.
  * This can also be set in `.text()`, `.json()` and so on.
  *
  * @see {@link https://hono.dev/docs/api/context#body}
  *
  * @example
  * ```ts
  * app.get('/welcome', (c) => {
  *   // Set headers
  *   c.header('X-Message', 'Hello!')
  *   c.header('Content-Type', 'text/plain')
  *   // Set HTTP status code
  *   c.status(201)
  *
  *   // Return the response body
  *   return c.body('Thank you for coming')
  * })
  * ```
  */
  body = (data, arg, headers) => this.#newResponse(data, arg, headers);
  /**
  * `.text()` can render text as `Content-Type:text/plain`.
  *
  * @see {@link https://hono.dev/docs/api/context#text}
  *
  * @example
  * ```ts
  * app.get('/say', (c) => {
  *   return c.text('Hello!')
  * })
  * ```
  */
  text = (text, arg, headers) => {
    return !this.#preparedHeaders && !this.#status && !arg && !headers && !this.finalized ? new Response(text) : this.#newResponse(text, arg, setDefaultContentType(TEXT_PLAIN, headers));
  };
  /**
  * `.json()` can render JSON as `Content-Type:application/json`.
  *
  * @see {@link https://hono.dev/docs/api/context#json}
  *
  * @example
  * ```ts
  * app.get('/api', (c) => {
  *   return c.json({ message: 'Hello!' })
  * })
  * ```
  */
  json = (object, arg, headers) => {
    return this.#newResponse(JSON.stringify(object), arg, setDefaultContentType("application/json", headers));
  };
  html = (html, arg, headers) => {
    const res = (html2) => this.#newResponse(html2, arg, setDefaultContentType("text/html; charset=UTF-8", headers));
    return typeof html === "object" ? resolveCallback(html, HtmlEscapedCallbackPhase.Stringify, false, {}).then(res) : res(html);
  };
  /**
  * `.redirect()` can Redirect, default status code is 302.
  *
  * @see {@link https://hono.dev/docs/api/context#redirect}
  *
  * @example
  * ```ts
  * app.get('/redirect', (c) => {
  *   return c.redirect('/')
  * })
  * app.get('/redirect-permanently', (c) => {
  *   return c.redirect('/', 301)
  * })
  * ```
  */
  redirect = (location, status) => {
    const locationString = String(location);
    this.header("Location", !/[^\x00-\xFF]/.test(locationString) ? locationString : encodeURI(locationString));
    return this.newResponse(null, status ?? 302);
  };
  /**
  * `.notFound()` can return the Not Found Response.
  *
  * @see {@link https://hono.dev/docs/api/context#notfound}
  *
  * @example
  * ```ts
  * app.get('/notfound', (c) => {
  *   return c.notFound()
  * })
  * ```
  */
  notFound = () => {
    this.#notFoundHandler ??= () => createResponseInstance();
    return this.#notFoundHandler(this);
  };
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/compose.js
var compose = (middleware, onError, onNotFound) => {
  return (context, next) => {
    let index = -1;
    return dispatch(0);
    async function dispatch(i) {
      if (i <= index) throw new Error("next() called multiple times");
      index = i;
      let res;
      let isError = false;
      let handler;
      if (middleware[i]) {
        handler = middleware[i][0][0];
        context.req.routeIndex = i;
      } else handler = i === middleware.length && next || void 0;
      if (handler) try {
        res = await handler(context, () => dispatch(i + 1));
      } catch (err) {
        if (err instanceof Error && onError) {
          context.error = err;
          res = await onError(err, context);
          isError = true;
        } else throw err;
      }
      else if (context.finalized === false && onNotFound) res = await onNotFound(context);
      if (res && (context.finalized === false || isError)) context.res = res;
      return context;
    }
  };
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router.js
var METHODS = [
  "get",
  "post",
  "put",
  "delete",
  "options",
  "patch",
  "query"
];
var MESSAGE_MATCHER_IS_ALREADY_BUILT = "Can not add a route since the matcher is already built.";
var UnsupportedPathError = class extends Error {
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/utils/constants.js
var COMPOSED_HANDLER = "__COMPOSED_HANDLER";

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/utils/mount.js
var getPathPrefixLength = (c, pathPrefix, routePath) => {
  if (!/[:*]/.test(pathPrefix)) return pathPrefix.length;
  const path7 = c.req.path;
  const matchResult = c.req[GET_MATCH_RESULT];
  const paramNames = /* @__PURE__ */ new Set();
  let length = 0;
  for (const part of splitRoutingPath(pathPrefix)) {
    const pattern = getPattern(part);
    if (pattern && pattern !== "*") {
      const name = pattern[1];
      if (paramNames.has(name)) throw new Error(`mount(): Duplicate path parameter "${name}" in "${routePath}".`);
      paramNames.add(name);
    }
    if (pattern && pattern !== "*" && pattern[2] !== true) {
      const value = matchResult.length === 2 ? matchResult[1][matchResult[0][c.req.routeIndex][1][pattern[1]]] : matchResult[0][c.req.routeIndex][1][pattern[1]];
      length += value.length + 1;
    } else if (pattern || part.endsWith("*")) {
      const end = path7.indexOf("/", length + 1);
      length = end === -1 ? path7.length : end;
    } else length += part.length + 1;
  }
  return length;
};
var createMountedRequest = (c, pathPrefix, routePath) => {
  if (/[^/]\*$/.test(routePath)) throw new Error(`mount(): Wildcard must follow "/" in "${routePath}".`);
  const url = new URL(c.req.raw.url);
  url.pathname = stripPathPrefix(url.pathname, c.req.path, getPathPrefixLength(c, pathPrefix, routePath));
  return new Request(url, c.req.raw);
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/hono-base.js
var notFoundHandler = (c) => {
  return c.text("404 Not Found", 404);
};
var errorHandler = (err, c) => {
  if ("getResponse" in err) {
    const res = err.getResponse();
    return c.newResponse(res.body, res);
  }
  console.error(err);
  return c.text("Internal Server Error", 500);
};
var Hono = class Hono2 {
  get;
  post;
  put;
  delete;
  options;
  patch;
  query;
  all;
  on;
  use;
  router;
  getPath;
  _basePath = "/";
  #path = "/";
  routes = [];
  constructor(options = {}) {
    [...METHODS, "all"].forEach((method) => {
      this[method] = (args1, ...args) => {
        const methodName = method.toUpperCase();
        if (typeof args1 === "string") this.#path = args1;
        else this.#addRoute(methodName, this.#path, args1);
        args.forEach((handler) => {
          this.#addRoute(methodName, this.#path, handler);
        });
        return this;
      };
    });
    this.on = (method, path7, ...handlers) => {
      for (const p of [path7].flat()) {
        this.#path = p;
        for (const m of [method].flat()) {
          const methodName = m.toUpperCase();
          for (const handler of handlers) this.#addRoute(methodName, this.#path, handler);
        }
      }
      return this;
    };
    this.use = (arg1, ...handlers) => {
      if (typeof arg1 === "string") this.#path = arg1;
      else {
        this.#path = "*";
        handlers.unshift(arg1);
      }
      handlers.forEach((handler) => {
        this.#addRoute("ALL", this.#path, handler);
      });
      return this;
    };
    const { strict, ...optionsWithoutStrict } = options;
    Object.assign(this, optionsWithoutStrict);
    this.getPath = strict ?? true ? options.getPath ?? getPath : getPathNoStrict;
  }
  #clone() {
    const clone = new Hono2({
      router: this.router,
      getPath: this.getPath
    });
    clone.errorHandler = this.errorHandler;
    clone.#notFoundHandler = this.#notFoundHandler;
    clone.routes = this.routes;
    return clone;
  }
  #notFoundHandler = notFoundHandler;
  errorHandler = errorHandler;
  /**
  * `.route()` allows grouping other Hono instance in routes.
  *
  * @see {@link https://hono.dev/docs/api/routing#grouping}
  *
  * @param {string} path - base Path
  * @param {Hono} app - other Hono instance
  * @returns {Hono} routed Hono instance
  *
  * @example
  * ```ts
  * const app = new Hono()
  * const app2 = new Hono()
  *
  * app2.get("/user", (c) => c.text("user"))
  * app.route("/api", app2) // GET /api/user
  * ```
  */
  route(path7, app) {
    const subApp = this.basePath(path7);
    app.routes.map((r) => {
      let handler;
      if (app.errorHandler === errorHandler) handler = r.handler;
      else {
        handler = async (c, next) => (await compose([], app.errorHandler)(c, () => r.handler(c, next))).res;
        handler[COMPOSED_HANDLER] = r.handler;
      }
      subApp.#addRoute(r.method, r.path, handler, r.basePath);
    });
    return this;
  }
  /**
  * `.basePath()` allows base paths to be specified.
  *
  * @see {@link https://hono.dev/docs/api/routing#base-path}
  *
  * @param {string} path - base Path
  * @returns {Hono} changed Hono instance
  *
  * @example
  * ```ts
  * const api = new Hono().basePath('/api')
  * ```
  */
  basePath(path7) {
    const subApp = this.#clone();
    subApp._basePath = mergePath(this._basePath, path7);
    return subApp;
  }
  /**
  * `.onError()` handles an error and returns a customized Response.
  *
  * @see {@link https://hono.dev/docs/api/hono#error-handling}
  *
  * @param {ErrorHandler} handler - request Handler for error
  * @returns {Hono} changed Hono instance
  *
  * @example
  * ```ts
  * app.onError((err, c) => {
  *   console.error(`${err}`)
  *   return c.text('Custom Error Message', 500)
  * })
  * ```
  */
  onError = (handler) => {
    this.errorHandler = handler;
    return this;
  };
  /**
  * `.notFound()` allows you to customize a Not Found Response.
  *
  * @see {@link https://hono.dev/docs/api/hono#not-found}
  *
  * @param {NotFoundHandler} handler - request handler for not-found
  * @returns {Hono} changed Hono instance
  *
  * @example
  * ```ts
  * app.notFound((c) => {
  *   return c.text('Custom 404 Message', 404)
  * })
  * ```
  */
  notFound = (handler) => {
    this.#notFoundHandler = handler;
    return this;
  };
  /**
  * `.mount()` allows you to mount applications built with other frameworks into your Hono application.
  *
  * @deprecated Use `mount()` from `hono/mount` instead. `.mount()` will be removed in v5.
  *
  * @see {@link https://hono.dev/docs/api/hono#mount}
  *
  * @param {string} path - base Path
  * @param {Function} applicationHandler - other Request Handler
  * @param {MountOptions} [options] - options of `.mount()`
  * @returns {Hono} mounted Hono instance
  *
  * @example
  * ```ts
  * import { Router as IttyRouter } from 'itty-router'
  * import { Hono } from 'hono'
  * // Create itty-router application
  * const ittyRouter = IttyRouter()
  * // GET /itty-router/hello
  * ittyRouter.get('/hello', () => new Response('Hello from itty-router'))
  *
  * const app = new Hono()
  * app.mount('/itty-router', ittyRouter.handle)
  * ```
  *
  * @example
  * ```ts
  * const app = new Hono()
  * // Send the request to another application without modification.
  * app.mount('/app', anotherApp, {
  *   replaceRequest: (req) => req,
  * })
  * ```
  */
  mount(path7, applicationHandler, options) {
    let replaceRequest;
    let optionHandler;
    if (options) {
      if (typeof options === "function") optionHandler = options;
      else {
        optionHandler = options.optionHandler;
        if (options.replaceRequest === false) replaceRequest = (request) => request;
        else replaceRequest = options.replaceRequest;
      }
    }
    const getOptions = optionHandler ? (c) => {
      const options2 = optionHandler(c);
      return Array.isArray(options2) ? options2 : [options2];
    } : (c) => {
      let executionContext = void 0;
      try {
        executionContext = c.executionCtx;
      } catch {
      }
      return [c.env, executionContext];
    };
    const mergedPath = mergePath(this._basePath, path7);
    const defaultReplaceRequest = (c) => createMountedRequest(c, mergedPath.replace(/\/$/, ""), mergePath(mergedPath, "*"));
    const handler = async (c, next) => {
      const res = await applicationHandler(replaceRequest ? replaceRequest(c.req.raw) : defaultReplaceRequest(c), ...getOptions(c));
      if (res) return res;
      await next();
    };
    this.#addRoute("ALL", mergePath(path7, "*"), handler);
    return this;
  }
  #addRoute(method, path7, handler, baseRoutePath) {
    path7 = mergePath(this._basePath, path7);
    const r = {
      basePath: baseRoutePath !== void 0 ? mergePath(this._basePath, baseRoutePath) : this._basePath,
      path: path7,
      method,
      handler
    };
    this.router.add(method, path7, [handler, r]);
    this.routes.push(r);
  }
  #handleError(err, c) {
    if (err instanceof Error) return this.errorHandler(err, c);
    throw err;
  }
  #dispatch(request, executionCtx, env, method) {
    if (method === "HEAD") return (async () => new Response(null, await this.#dispatch(request, executionCtx, env, "GET")))();
    const path7 = this.getPath(request, { env });
    const matchResult = this.router.match(method, path7);
    const c = new Context(request, {
      path: path7,
      matchResult,
      env,
      executionCtx,
      notFoundHandler: this.#notFoundHandler
    });
    if (matchResult[0].length === 1) {
      let res;
      try {
        res = matchResult[0][0][0][0](c, async () => {
          c.res = await this.#notFoundHandler(c);
        });
      } catch (err) {
        return this.#handleError(err, c);
      }
      return res instanceof Promise ? res.then((resolved) => resolved || (c.finalized ? c.res : this.#notFoundHandler(c))).catch((err) => this.#handleError(err, c)) : res ?? this.#notFoundHandler(c);
    }
    const composed = compose(matchResult[0], this.errorHandler, this.#notFoundHandler);
    return (async () => {
      try {
        const context = await composed(c);
        if (!context.finalized) throw new Error("Context is not finalized. Did you forget to return a Response object or `await next()`?");
        return context.res;
      } catch (err) {
        return this.#handleError(err, c);
      }
    })();
  }
  /**
  * `.fetch()` will be entry point of your app.
  *
  * @see {@link https://hono.dev/docs/api/hono#fetch}
  *
  * @param {Request} request - request Object of request
  * @param {Env} env - env Object
  * @param {ExecutionContext} executionCtx - context of execution
  * @returns {Response | Promise<Response>} response of request
  *
  */
  fetch = (request, ...rest) => {
    return this.#dispatch(request, rest[1], rest[0], request.method);
  };
  /**
  * `.request()` is a useful method for testing.
  * You can pass a URL or pathname to send a GET request.
  * app will return a Response object.
  * ```ts
  * test('GET /hello is ok', async () => {
  *   const res = await app.request('/hello')
  *   expect(res.status).toBe(200)
  * })
  * ```
  * @see https://hono.dev/docs/api/hono#request
  */
  request = (input, requestInit, Env, executionCtx) => {
    if (input instanceof Request) return this.fetch(requestInit ? new Request(input, requestInit) : input, Env, executionCtx);
    input = input.toString();
    return this.fetch(new Request(/^https?:\/\//.test(input) ? input : `http://localhost${mergePath("/", input)}`, requestInit), Env, executionCtx);
  };
  /**
  * `.fire()` automatically adds a global fetch event listener.
  * This can be useful for environments that adhere to the Service Worker API, such as non-ES module Cloudflare Workers.
  * @deprecated
  * Use `fire` from `hono/service-worker` instead.
  * ```ts
  * import { Hono } from 'hono'
  * import { fire } from 'hono/service-worker'
  *
  * const app = new Hono()
  * // ...
  * fire(app)
  * ```
  * @see https://hono.dev/docs/api/hono#fire
  * @see https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API
  * @see https://developers.cloudflare.com/workers/reference/migrate-to-module-workers/
  */
  fire = () => {
    addEventListener("fetch", (event) => {
      event.respondWith(this.#dispatch(event.request, event, void 0, event.request.method));
    });
  };
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/utils.js
var createNullObject = () => /* @__PURE__ */ Object.create(null);

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/reg-exp-router/matcher.js
var emptyParam = [];
function match(method, path7) {
  const matchers = this.buildAllMatchers();
  const match2 = ((method2, path8) => {
    const matcher = matchers[method2] || matchers["ALL"];
    const staticMatch = matcher[2][path8];
    if (staticMatch) return staticMatch;
    const match3 = path8.match(matcher[0]);
    if (!match3) return [[], emptyParam];
    const index = match3.indexOf("", 1);
    return [matcher[1][index], match3];
  });
  this.match = match2;
  return match2(method, path7);
}

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/reg-exp-router/node.js
var LABEL_REG_EXP_STR = "[^/]+";
var ONLY_WILDCARD_REG_EXP_STR = "[^]*";
var TAIL_WILDCARD_REG_EXP_STR = "(?:|/[^]*)";
var PATH_ERROR = /* @__PURE__ */ Symbol();
var regExpMetaChars = /* @__PURE__ */ new Set(".\\+*[^]$()");
function compareKey(a, b) {
  if (a.length === 1) return b.length === 1 ? a < b ? -1 : 1 : -1;
  if (b.length === 1) return 1;
  if (a === "[^]*" || a === "(?:|/[^]*)") return b === "[^]*" ? -1 : 1;
  else if (b === "[^]*" || b === "(?:|/[^]*)") return -1;
  if (a === "[^/]+") return 1;
  else if (b === "[^/]+") return -1;
  return a.length === b.length ? a < b ? -1 : 1 : b.length - a.length;
}
var Node = class Node2 {
  #index;
  #varIndex;
  #children = createNullObject();
  insert(tokens, index, paramMap, context, keys) {
    let node = this;
    for (let i = 0, len = tokens.length; i < len; i++) {
      const token = tokens[i];
      const pattern = token.length === 1 ? token === "*" ? i === len - 1 ? [
        "",
        "",
        ONLY_WILDCARD_REG_EXP_STR
      ] : [
        "",
        "",
        LABEL_REG_EXP_STR
      ] : null : token === "/*" ? [
        "",
        "",
        TAIL_WILDCARD_REG_EXP_STR
      ] : token.match(/^\:([^\{\}]+)(?:\{(.+)\})?$/);
      let nextNode;
      if (pattern) {
        const name = pattern[1];
        let regexpStr = pattern[2] || "[^/]+";
        if (name && pattern[2]) {
          if (new RegExp(regexpStr).test("")) throw PATH_ERROR;
          regexpStr = regexpStr.replace(/^\((?!\?:)(?=[^)]+\)$)/, "(?:");
          if (/\((?!\?:)/.test(regexpStr)) throw PATH_ERROR;
          if (regexpStr.length === 1 && regExpMetaChars.has(regexpStr)) throw PATH_ERROR;
        }
        keys.push(regexpStr);
        nextNode = node.#children[regexpStr];
        if (!nextNode) {
          if (regexpStr !== "[^]*" && regexpStr !== "(?:|/[^]*)") {
            for (const k in node.#children) if ((regexpStr.length > 1 || k.length > 1) && k !== "[^]*" && k !== "(?:|/[^]*)") throw PATH_ERROR;
          }
          nextNode = node.#children[regexpStr] = new Node2();
        }
        if (name !== "") {
          nextNode.#varIndex ??= context.varIndex++;
          paramMap.push([name, nextNode.#varIndex]);
        }
      } else {
        keys.push(token);
        nextNode = node.#children[token];
        if (!nextNode) {
          for (const k in node.#children) if (k.length > 1 && k !== "[^]*" && k !== "(?:|/[^]*)") throw PATH_ERROR;
          nextNode = node.#children[token] = new Node2();
        }
      }
      node = nextNode;
    }
    if (node.#index !== void 0) throw PATH_ERROR;
    node.#index = index;
  }
  buildRegExpStr() {
    const strList = Object.keys(this.#children).sort(compareKey).map((k) => {
      const c = this.#children[k];
      const childStr = c.buildRegExpStr();
      return childStr === "" ? "" : (typeof c.#varIndex === "number" ? `(${k})@${c.#varIndex}` : regExpMetaChars.has(k) ? `\\${k}` : k) + childStr;
    }).filter(Boolean);
    if (typeof this.#index === "number" && this.#index !== -1) strList.unshift(`#${this.#index}`);
    if (strList.length === 0) return "";
    if (strList.length === 1) return strList[0];
    return "(?:" + strList.join("|") + ")";
  }
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/reg-exp-router/trie.js
var Trie = class {
  #context = { varIndex: 0 };
  #root = new Node();
  #index = 0;
  paths = createNullObject();
  insert(path7, isStatic) {
    const keys = [];
    if (isStatic) {
      this.#root.insert(path7.split(""), -1, [], this.#context, keys);
      this.paths[path7] = [
        -1,
        [],
        keys
      ];
      return;
    }
    const paramAssoc = [];
    const groups = [];
    let markedPath = path7;
    for (let i = 0; ; ) {
      let replaced = false;
      markedPath = markedPath.replace(/\{(?:\{[\d,]+\}|[^}])+\}/g, (m) => {
        const mark = `@\\${i}`;
        groups[i] = [mark, m];
        i++;
        replaced = true;
        return mark;
      });
      if (!replaced) break;
    }
    const tokens = markedPath.match(/(?::[^\/]+)|(?:\/\*$)|./gs) || [];
    for (let i = groups.length - 1; i >= 0; i--) {
      const [mark] = groups[i];
      for (let j = tokens.length - 1; j >= 0; j--) if (tokens[j].indexOf(mark) !== -1) {
        tokens[j] = tokens[j].replace(mark, groups[i][1]);
        break;
      }
    }
    this.#root.insert(tokens, this.#index, paramAssoc, this.#context, keys);
    this.paths[path7] = [
      this.#index++,
      paramAssoc,
      keys
    ];
  }
  buildRegExp() {
    let regexp = this.#root.buildRegExpStr();
    if (regexp === "") return [
      /^$/,
      [],
      []
    ];
    let captureIndex = 0;
    const indexReplacementMap = [];
    const paramReplacementMap = [];
    regexp = regexp.replace(/#(\d+)|@(\d+)|\.\*\$/g, (_, handlerIndex, paramIndex) => {
      if (handlerIndex !== void 0) {
        indexReplacementMap[++captureIndex] = Number(handlerIndex);
        return "$()";
      }
      if (paramIndex !== void 0) {
        paramReplacementMap[Number(paramIndex)] = ++captureIndex;
        return "";
      }
      return "";
    });
    return [
      new RegExp(`^${regexp}`),
      indexReplacementMap,
      paramReplacementMap
    ];
  }
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/reg-exp-router/router.js
function endsWithWildcard(keys) {
  const tail = keys[keys.length - 1];
  return tail === "[^]*" || tail === "(?:|/[^]*)";
}
function covers(wildcard, target) {
  const last = wildcard.length - 1;
  for (let i = 0; i < last; i++) if (wildcard[i] !== target[i]) return false;
  return wildcard[last] === "[^]*" || target.length === last || target[last] === "/";
}
var RegExpRouter = class {
  name = "RegExpRouter";
  #handlers;
  #tries;
  constructor() {
    this.#handlers = { ["ALL"]: [] };
    this.#tries = { ["ALL"]: new Trie() };
  }
  #insertPath(method, path7) {
    try {
      this.#tries[method].insert(path7, !/\*|\/:/.test(path7));
    } catch (e) {
      throw e === PATH_ERROR ? new UnsupportedPathError(path7) : e;
    }
  }
  add(method, path7, handler) {
    const handlers = this.#handlers;
    if (!handlers) throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
    const tries = this.#tries;
    if (!handlers[method]) {
      tries[method] = new Trie();
      handlers[method] = [...handlers["ALL"]];
      for (const p in tries["ALL"].paths) this.#insertPath(method, p);
    }
    if (path7 === "/*") path7 = "*";
    const methods = method === "ALL" ? Object.keys(handlers) : [method];
    const paths = checkOptionalParameter(path7) || [path7];
    for (const path8 of paths) for (const m of methods) {
      if (!tries[m].paths[path8]) this.#insertPath(m, path8);
      handlers[m].push([handler, path8]);
    }
  }
  match = match;
  buildAllMatchers() {
    const matchers = createNullObject();
    for (const method of Object.keys(this.#handlers)) matchers[method] = this.#buildMatcher(method);
    this.#handlers = this.#tries = void 0;
    return matchers;
  }
  #buildMatcher(method) {
    const handlers = this.#handlers[method];
    const trie = this.#tries[method];
    const staticMap = createNullObject();
    const handlerData = [];
    const [regexp, indexReplacementMap, paramReplacementMap] = trie.buildRegExp();
    const own = createNullObject();
    const entries = handlers.map(([h, p], i) => {
      (own[p] ??= []).push(i);
      return [h, trie.paths[p][1].reduceRight((map, [key, varIndex]) => {
        map[key] = paramReplacementMap[varIndex];
        return map;
      }, createNullObject())];
    });
    const wildcards = Object.keys(own).filter((p) => endsWithWildcard(trie.paths[p][2]));
    for (const path7 in trie.paths) {
      const [index, , keys] = trie.paths[path7];
      const indexes = [...own[path7]];
      for (const p of wildcards) if (p !== path7 && covers(trie.paths[p][2], keys)) indexes.push(...own[p]);
      const data = indexes.sort((a, b) => a - b).map((i) => entries[i]);
      if (index === -1) {
        const last = Math.max(-1, ...data.flatMap(([, map]) => Object.values(map)));
        staticMap[path7] = [data, last === -1 ? emptyParam : path7.match(regexp).slice(0, last + 1)];
      } else handlerData[index] = data;
    }
    return [
      regexp,
      indexReplacementMap.map((i) => handlerData[i]),
      staticMap
    ];
  }
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/smart-router/router.js
var SmartRouter = class {
  name = "SmartRouter";
  #routers = [];
  #routes = [];
  constructor(init) {
    this.#routers = init.routers;
  }
  add(method, path7, handler) {
    if (!this.#routes) throw new Error(MESSAGE_MATCHER_IS_ALREADY_BUILT);
    this.#routes.push([
      method,
      path7,
      handler
    ]);
  }
  match(method, path7) {
    if (!this.#routes) throw new Error("Fatal error");
    const routers = this.#routers;
    const routes = this.#routes;
    const len = routers.length;
    let i = 0;
    let res;
    for (; i < len; i++) {
      const router = routers[i];
      try {
        for (let i2 = 0, len2 = routes.length; i2 < len2; i2++) router.add(...routes[i2]);
        res = router.match(method, path7);
      } catch (e) {
        if (e instanceof UnsupportedPathError) continue;
        throw e;
      }
      this.match = router.match.bind(router);
      this.#routers = [router];
      this.#routes = void 0;
      break;
    }
    if (i === len) throw new Error("Fatal error");
    this.name = `SmartRouter + ${this.activeRouter.name}`;
    return res;
  }
  get activeRouter() {
    if (this.#routes || this.#routers.length !== 1) throw new Error("No active router has been determined yet.");
    return this.#routers[0];
  }
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/trie-router/node.js
var emptyParams = createNullObject();
var order = 0;
var Node3 = class Node4 {
  #methods = [];
  #children = createNullObject();
  #patterns = [];
  #pattern;
  #params = emptyParams;
  insert(method, path7, handler) {
    let curNode = this;
    const parts = splitRoutingPath(path7);
    const possibleKeys = /* @__PURE__ */ new Set();
    let i = 0;
    for (const p of parts) {
      const nextP = parts[++i];
      const pattern = getPattern(p, nextP) || (nextP === void 0 && p && p.indexOf("*") === p.length - 1 ? p : null);
      const isParam = Array.isArray(pattern);
      const key = isParam ? pattern[0] : pattern || p;
      const child = curNode.#children[key] ||= new Node4();
      if (pattern && !child.#pattern) {
        child.#pattern = pattern;
        curNode.#patterns.push(child);
      }
      curNode = child;
      if (isParam) possibleKeys.add(pattern[1]);
    }
    curNode.#methods.push({ [method]: {
      handler,
      possibleKeys: [...possibleKeys],
      score: ++order
    } });
  }
  #pushHandlerSets(handlerSets, node, method, nodeParams, params) {
    for (let i = 0, len = node.#methods.length; i < len; i++) {
      const m = node.#methods[i];
      const handlerSet = m[method] || m["ALL"];
      if (handlerSet) {
        handlerSet.params = createNullObject();
        handlerSets.push(handlerSet);
        for (let i2 = 0, len2 = handlerSet.possibleKeys.length; i2 < len2; i2++) {
          const key = handlerSet.possibleKeys[i2];
          handlerSet.params[key] = params?.[key] && !i2 ? params[key] : nodeParams[key] ?? params?.[key];
        }
      }
    }
  }
  search(method, path7) {
    const handlerSets = [];
    this.#params = emptyParams;
    let curNodes = [this];
    const parts = splitPath(path7);
    const curNodesQueue = [];
    const len = parts.length;
    let partOffsets = null;
    for (let i = 0; i < len; i++) {
      const part = parts[i];
      const isLast = i === len - 1;
      const tempNodes = [];
      for (let j = 0, len2 = curNodes.length; j < len2; j++) {
        const node = curNodes[j];
        const nextNode = node.#children[part];
        if (nextNode) {
          nextNode.#params = node.#params;
          if (isLast) {
            if (nextNode.#children["*"]) this.#pushHandlerSets(handlerSets, nextNode.#children["*"], method, node.#params);
            this.#pushHandlerSets(handlerSets, nextNode, method, node.#params);
          } else tempNodes.push(nextNode);
        }
        for (const child of node.#patterns) {
          const pattern = child.#pattern;
          const params = node.#params === emptyParams ? {} : { ...node.#params };
          if (typeof pattern === "string") {
            if (pattern === "*" || part.startsWith(pattern.slice(0, -1))) {
              this.#pushHandlerSets(handlerSets, child, method, node.#params);
              if (pattern === "*") {
                child.#params = params;
                tempNodes.push(child);
              }
            }
            continue;
          }
          const [, name, matcher] = pattern;
          if (!part && matcher === true) continue;
          if (matcher !== true) {
            if (!partOffsets) {
              partOffsets = [];
              let offset = path7[0] === "/" ? 1 : 0;
              for (let p = 0; p < len; p++) {
                partOffsets[p] = offset;
                offset += parts[p].length + 1;
              }
            }
            const restPathString = path7.slice(partOffsets[i]);
            const m = matcher.exec(restPathString);
            if (m) {
              if (!Object.hasOwn(params, name)) params[name] = m[0];
              this.#pushHandlerSets(handlerSets, child, method, node.#params, params);
              if (m[0].length === restPathString.length && child.#children["*"]) this.#pushHandlerSets(handlerSets, child.#children["*"], method, node.#params, params);
              for (const _ in child.#children) {
                child.#params = params;
                const componentCount = m[0].match(/\//g)?.length ?? 0;
                (curNodesQueue[componentCount] ||= []).push(child);
                break;
              }
              continue;
            }
          }
          if (matcher === true || matcher.test(part)) {
            if (!Object.hasOwn(params, name)) params[name] = part;
            if (isLast) {
              this.#pushHandlerSets(handlerSets, child, method, params, node.#params);
              if (child.#children["*"]) this.#pushHandlerSets(handlerSets, child.#children["*"], method, params, node.#params);
            } else {
              child.#params = params;
              tempNodes.push(child);
            }
          }
        }
      }
      const shifted = curNodesQueue.shift();
      curNodes = shifted ? tempNodes.concat(shifted) : tempNodes;
    }
    if (handlerSets[1]) handlerSets.sort((a, b) => {
      return a.score - b.score;
    });
    return [handlerSets.map(({ handler, params }) => [handler, params])];
  }
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/router/trie-router/router.js
var TrieRouter = class {
  name = "TrieRouter";
  #node = new Node3();
  add(method, path7, handler) {
    for (const result of checkOptionalParameter(path7) || [path7]) this.#node.insert(method, result, handler);
  }
  match(method, path7) {
    return this.#node.search(method, path7);
  }
};

// ../../node_modules/.pnpm/hono@4.13.16/node_modules/hono/dist/hono.js
var Hono3 = class extends Hono {
  /**
  * Creates an instance of the Hono class.
  *
  * @param options - Optional configuration options for the Hono instance.
  */
  constructor(options = {}) {
    super(options);
    this.router = options.router ?? new SmartRouter({ routers: [new RegExpRouter(), new TrieRouter()] });
  }
};

// ../ema/dist/router.js
var EMA_ROUTER_MAX_BODY_BYTES = 8 * 1024 * 1024;
var PayloadTooLargeError = class extends Error {
  constructor(maxBytes) {
    super(`Request body exceeds ${maxBytes} byte limit.`);
    this.name = "PayloadTooLargeError";
  }
};
async function readRequestBytesBounded(req, maxBytes = EMA_ROUTER_MAX_BODY_BYTES) {
  const cl = req.headers.get("content-length");
  if (cl) {
    const parsedLen = Number(cl);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      await req.body?.cancel().catch(() => {
      });
      throw new PayloadTooLargeError(maxBytes);
    }
  }
  if (!req.body) {
    return new Uint8Array(0);
  }
  const reader = req.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done)
        break;
      if (!value)
        continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {
        });
        throw new PayloadTooLargeError(maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = Buffer.concat(chunks, total);
  return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
}
var SimpleEmaRouter = class {
  routes = [];
  honoApp = null;
  /**
   * The underlying Hono instance, supporting Web Standard Fetch and Penguin plugin route binding.
   * Built lazily from mounted routes on demand.
   */
  get app() {
    return this.getApp();
  }
  /**
   * Mounts a handler under a standard Hono route path (e.g. `/world/channel/*` or `/world/channel/messages/:id`).
   * Preserves exact registration order.
   */
  serve(path7, handler, description) {
    const entry = {
      path: path7,
      handler,
      description,
      disposed: false
    };
    this.routes.push(entry);
    this.honoApp = null;
    return {
      dispose: () => {
        if (!entry.disposed) {
          entry.disposed = true;
          this.honoApp = null;
        }
      }
    };
  }
  getApp() {
    if (!this.honoApp) {
      this.routes = this.routes.filter((r) => !r.disposed);
      const app = new Hono3();
      app.onError((err, c) => {
        return c.text(err.message || "Internal Server Error", 500);
      });
      for (const entry of this.routes) {
        app.all(entry.path, async (c) => {
          const url = new URL(c.req.url);
          let body;
          let rawBody;
          let rawBodyBytes;
          if (c.req.method === "POST" || c.req.method === "PUT" || c.req.method === "PATCH") {
            const contentType = c.req.header("content-type") || "";
            try {
              rawBodyBytes = await readRequestBytesBounded(c.req.raw, EMA_ROUTER_MAX_BODY_BYTES);
            } catch (err) {
              if (err instanceof PayloadTooLargeError) {
                return c.json({ error: "Payload too large." }, 413);
              }
              throw err;
            }
            if (rawBodyBytes.byteLength > 0) {
              rawBody = Buffer.from(rawBodyBytes.buffer, rawBodyBytes.byteOffset, rawBodyBytes.byteLength).toString("utf8");
              if (contentType.includes("application/json")) {
                try {
                  body = JSON.parse(rawBody);
                } catch {
                  body = void 0;
                }
              } else {
                body = rawBody;
              }
            }
          }
          const ctx = {
            path: c.req.path,
            params: c.req.param() || {},
            query: url.searchParams,
            body,
            rawBody,
            rawBodyBytes,
            method: c.req.method,
            headers: c.req.raw.headers,
            req: c.req.raw,
            raw: c
          };
          const result = await entry.handler(ctx);
          if (result instanceof Response) {
            return result;
          }
          if (result === void 0) {
            return c.body(null, 204);
          }
          if (typeof result === "string") {
            return c.text(result);
          }
          return c.json(result);
        });
      }
      this.honoApp = app;
    }
    return this.honoApp;
  }
  /**
   * Reads a resource by URI path using Web Standard request dispatch.
   *
   * @throws {Error} if route is not found or handler throws.
   */
  async read(uri, init) {
    const url = new URL(uri, "http://localhost");
    const res = await this.getApp().request(url.toString(), init);
    if (res.status === 404) {
      throw new Error(`Route not found: ${url.pathname}`);
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Route error (${res.status}): ${errText || url.pathname}`);
    }
    if (res.status === 204 || res.headers.get("content-length") === "0") {
      return void 0;
    }
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      return await res.json();
    }
    return await res.text();
  }
  /**
   * Lists all mounted route prefixes in their exact registration order.
   */
  listRoutes() {
    return this.routes.filter((r) => !r.disposed).map((r) => ({
      prefix: r.path,
      description: r.description
    }));
  }
};

// ../ema/dist/input-batcher.js
import fs from "node:fs";
import path from "node:path";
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
    const path7 = this._matcher.path;
    return path7.length > 0 ? path7[path7.length - 1].tag : void 0;
  }
  /**
   * Get current namespace.
   * @returns {string|undefined}
   */
  getCurrentNamespace() {
    const path7 = this._matcher.path;
    return path7.length > 0 ? path7[path7.length - 1].namespace : void 0;
  }
  /**
   * Get current node's attribute value.
   * @param {string} attrName
   * @returns {*}
   */
  getAttrValue(attrName) {
    const path7 = this._matcher.path;
    if (path7.length === 0) return void 0;
    return path7[path7.length - 1].values?.[attrName];
  }
  /**
   * Check if current node has an attribute.
   * @param {string} attrName
   * @returns {boolean}
   */
  hasAttr(attrName) {
    const path7 = this._matcher.path;
    if (path7.length === 0) return false;
    const current = path7[path7.length - 1];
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
    const path7 = this._matcher.path;
    if (path7.length === 0) return -1;
    return path7[path7.length - 1].position ?? 0;
  }
  /**
   * Get current node's repeat counter (occurrence count of this tag name).
   * @returns {number}
   */
  getCounter() {
    const path7 = this._matcher.path;
    if (path7.length === 0) return -1;
    return path7[path7.length - 1].counter ?? 0;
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
function formatLocalHms(timestampMs) {
  const d = new Date(timestampMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}
var MAX_OBSERVER_CONTEXT_MESSAGES = 15;
var SimpleEmaInputBatcher = class {
  debounceMs;
  maxWaitMs;
  maxBatchSize;
  deferredAck;
  dbPath;
  db;
  ownsDb = false;
  insertStmt;
  selectPendingStmt;
  updateBatchedStmt;
  updateCompletedStmt;
  updatePendingStmt;
  pruneCompletedStmt;
  peekPendingByChannelStmt;
  peekPendingAllStmt;
  selectPendingAttachmentsStmt;
  updatePendingAttachmentsStmt;
  listeners = /* @__PURE__ */ new Set();
  debounceTimer = null;
  maxWaitTimer = null;
  flushing = false;
  pendingFlushAfterDrain = false;
  constructor(options = {}) {
    this.debounceMs = options.debounceMs ?? 400;
    this.maxWaitMs = options.maxWaitMs ?? 1500;
    this.maxBatchSize = options.maxBatchSize ?? 50;
    this.deferredAck = options.deferredAck === true;
    if (options.db) {
      this.db = options.db;
      this.dbPath = ":memory:";
      this.ownsDb = false;
    } else {
      this.dbPath = options.dbPath ?? "/tmp/ema-minimal-workspace/ema-state.sqlite";
      if (this.dbPath !== ":memory:") {
        const dir = path.dirname(this.dbPath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
      }
      this.db = new DatabaseSync(this.dbPath);
      this.ownsDb = true;
    }
    this.initSchema();
  }
  initSchema() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS input_queue (
        id TEXT PRIMARY KEY,
        world TEXT NOT NULL,
        part_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        is_owner INTEGER DEFAULT 0,
        content TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        reply_to TEXT,
        attachments TEXT,
        metadata TEXT,
        status TEXT DEFAULT 'pending',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_input_queue_status ON input_queue (status, timestamp);
    `);
    const columns = this.db.prepare("PRAGMA table_info(input_queue)").all();
    if (!columns.some((col) => col.name === "attachments")) {
      this.db.exec("ALTER TABLE input_queue ADD COLUMN attachments TEXT");
    }
    this.insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO input_queue (
        id, world, part_id, sender_id, sender_name, is_owner,
        content, timestamp, reply_to, attachments, metadata, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `);
    this.selectPendingStmt = this.db.prepare(`
      SELECT * FROM input_queue
      WHERE status = 'pending'
      ORDER BY timestamp ASC
      LIMIT ?
    `);
    this.updateBatchedStmt = this.db.prepare(`
      UPDATE input_queue SET status = 'batched' WHERE id = ?
    `);
    this.updateCompletedStmt = this.db.prepare(`
      UPDATE input_queue SET status = 'completed' WHERE id = ?
    `);
    this.updatePendingStmt = this.db.prepare(`
      UPDATE input_queue SET status = 'pending' WHERE id = ?
    `);
    this.pruneCompletedStmt = this.db.prepare(`
      DELETE FROM input_queue WHERE status = 'completed' AND created_at < ?
    `);
    this.peekPendingByChannelStmt = this.db.prepare(`
      SELECT id, world, part_id, sender_id, sender_name, content, timestamp, attachments
      FROM input_queue
      WHERE status = 'pending' AND part_id = ?
      ORDER BY timestamp ASC
      LIMIT ?
    `);
    this.peekPendingAllStmt = this.db.prepare(`
      SELECT id, world, part_id, sender_id, sender_name, content, timestamp, attachments
      FROM input_queue
      WHERE status = 'pending'
      ORDER BY timestamp ASC
      LIMIT ?
    `);
    this.selectPendingAttachmentsStmt = this.db.prepare(`
      SELECT attachments FROM input_queue WHERE id = ? AND status = 'pending' LIMIT 1
    `);
    this.updatePendingAttachmentsStmt = this.db.prepare(`
      UPDATE input_queue SET attachments = ? WHERE id = ? AND status = 'pending'
    `);
    this.db.exec("UPDATE input_queue SET status = 'pending' WHERE status = 'batched'");
  }
  /**
   * Pushes an input event into the transactional SQLite outbox queue.
   */
  push(input) {
    try {
      this.insertStmt.run(input.id, input.world, input.partId, input.sender.id, input.sender.name || input.sender.id, input.sender.isOwner ? 1 : 0, input.content, input.timestamp, input.replyTo ?? null, input.attachments && input.attachments.length > 0 ? JSON.stringify(input.attachments) : null, input.metadata ? JSON.stringify(input.metadata) : null, Date.now());
    } catch (err) {
      console.error("[SimpleEmaInputBatcher] Failed to enqueue input in SQLite:", err);
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(() => {
        this.flush().catch((err) => {
          console.error("[SimpleEmaInputBatcher] Error in maxWait flush:", err);
        });
      }, this.maxWaitMs);
    }
    this.debounceTimer = setTimeout(() => {
      this.flush().catch((err) => {
        console.error("[SimpleEmaInputBatcher] Error in debounce flush:", err);
      });
    }, this.debounceMs);
  }
  /**
   * Flushes pending inputs out of SQLite partitioned by (world, part_id)
   * in instantaneous atomic drain transactions until the queue is fully drained.
   */
  async flush() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }
    if (this.deferredAck && this.flushing) {
      this.pendingFlushAfterDrain = true;
      return [];
    }
    const allEmitted = [];
    this.flushing = true;
    try {
      while (true) {
        this.pendingFlushAfterDrain = false;
        let rows = [];
        try {
          this.db.exec("BEGIN IMMEDIATE");
          rows = this.selectPendingStmt.all(this.maxBatchSize);
          if (!rows || rows.length === 0) {
            this.db.exec("COMMIT");
            break;
          }
          for (const row of rows) {
            if (this.deferredAck) {
              this.updateBatchedStmt.run(row.id);
            } else {
              this.updateCompletedStmt.run(row.id);
            }
          }
          if (!this.deferredAck) {
            this.pruneCompletedStmt.run(Date.now() - 36e5);
          }
          this.db.exec("COMMIT");
        } catch (err) {
          try {
            this.db.exec("ROLLBACK");
          } catch {
          }
          console.error("[SimpleEmaInputBatcher] Failed to atomically drain batch in SQLite:", err);
          break;
        }
        const partitions = /* @__PURE__ */ new Map();
        for (const row of rows) {
          const key = `${row.world}:::${row.part_id}`;
          let list = partitions.get(key);
          if (!list) {
            list = [];
            partitions.set(key, list);
          }
          list.push(row);
        }
        let anyDeferredFailure = false;
        for (const [, partitionRows] of partitions) {
          const batch = partitionRows.map((r) => ({
            id: r.id,
            world: r.world,
            partId: r.part_id,
            sender: {
              id: r.sender_id,
              name: r.sender_name,
              isOwner: Boolean(r.is_owner)
            },
            content: r.content,
            timestamp: r.timestamp,
            replyTo: r.reply_to ?? void 0,
            attachments: r.attachments ? JSON.parse(r.attachments) : void 0,
            metadata: r.metadata ? JSON.parse(r.metadata) : void 0
          }));
          const ids = batch.map((b) => b.id);
          if (this.deferredAck) {
            let failed = false;
            for (const listener of this.listeners) {
              try {
                await listener(batch);
              } catch (err) {
                failed = true;
                anyDeferredFailure = true;
                console.error("[SimpleEmaInputBatcher] Error in deferred-ack batch listener:", err);
              }
            }
            if (failed) {
              this.requeue(ids);
            } else {
              this.markCompleted(ids);
            }
          } else {
            for (const listener of this.listeners) {
              try {
                const res = listener(batch);
                if (res && typeof res.catch === "function") {
                  res.catch((err) => {
                    console.error("[SimpleEmaInputBatcher] Error in async batch listener:", err);
                  });
                }
              } catch (err) {
                console.error("[SimpleEmaInputBatcher] Error in batch listener:", err);
              }
            }
          }
          allEmitted.push(...batch);
        }
        if (anyDeferredFailure) {
          break;
        }
        if (rows.length < this.maxBatchSize && !this.pendingFlushAfterDrain) {
          break;
        }
      }
    } finally {
      this.flushing = false;
    }
    return allEmitted;
  }
  /**
   * Requeues failed batch IDs back to `'pending'` in SQLite so they are retried safely.
   */
  requeue(ids) {
    if (ids.length === 0)
      return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const id of ids) {
        this.updatePendingStmt.run(id);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      console.error("[SimpleEmaInputBatcher] Failed to requeue in SQLite:", err);
    }
  }
  /**
   * Marks processed batch IDs as completed in SQLite and prunes expired records.
   */
  markCompleted(ids) {
    if (ids.length === 0)
      return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const id of ids) {
        this.updateCompletedStmt.run(id);
      }
      this.pruneCompletedStmt.run(Date.now() - 36e5);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      console.error("[SimpleEmaInputBatcher] Failed to mark completed in SQLite:", err);
    }
  }
  /**
   * Non-destructively inspects currently queued (`'pending'`) inbound messages,
   * optionally filtered by `partId` (channelId) and/or `world`.
   * Used by `ema world post` / `ema world defer` for factual pre-send/pre-defer inbox awareness.
   */
  peekPending(options) {
    const limit = Math.max(1, Math.min(options?.limit ?? 20, 100));
    const rawRows = options?.partId ? this.peekPendingByChannelStmt.all(options.partId, limit) : this.peekPendingAllStmt.all(limit);
    const filtered = options?.world ? rawRows.filter((r) => r.world === options.world) : rawRows;
    return filtered.map((r) => {
      let attachmentsCount = 0;
      if (r.attachments) {
        try {
          const parsed = JSON.parse(r.attachments);
          if (Array.isArray(parsed))
            attachmentsCount = parsed.length;
        } catch {
        }
      }
      return {
        id: r.id,
        world: r.world,
        partId: r.part_id,
        senderId: r.sender_id,
        senderName: r.sender_name,
        content: r.content,
        timestamp: r.timestamp,
        time: formatLocalHms(r.timestamp),
        attachmentsCount
      };
    });
  }
  /**
   * Atomically appends attachments (deduplicated by `url`) onto an existing `'pending'` row
   * in SQLite before it is flushed to the Agent. Returns `true` if updated in-place, or `false`
   * if the message was already flushed/completed (so the caller can push a follow-up item).
   */
  attachToPending(id, newAttachments) {
    if (!id || newAttachments.length === 0)
      return false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const row = this.selectPendingAttachmentsStmt.get(id);
      if (!row) {
        this.db.exec("COMMIT");
        return false;
      }
      let existing = [];
      if (row.attachments) {
        try {
          const parsed = JSON.parse(row.attachments);
          if (Array.isArray(parsed))
            existing = parsed;
        } catch {
          existing = [];
        }
      }
      const seenUrls = new Set(existing.map((a) => a.url).filter((u) => Boolean(u)));
      const merged = [...existing];
      for (const att of newAttachments) {
        if (att.url && seenUrls.has(att.url))
          continue;
        if (att.url)
          seenUrls.add(att.url);
        merged.push(att);
      }
      const info = this.updatePendingAttachmentsStmt.run(JSON.stringify(merged), id);
      this.db.exec("COMMIT");
      return Number(info.changes) > 0;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
      }
      console.error("[SimpleEmaInputBatcher] Failed to attach media to pending row:", err);
      return false;
    }
  }
  onBatch(listener) {
    this.listeners.add(listener);
    return {
      dispose: () => {
        this.listeners.delete(listener);
      }
    };
  }
  dispose() {
    if (this.debounceTimer)
      clearTimeout(this.debounceTimer);
    if (this.maxWaitTimer)
      clearTimeout(this.maxWaitTimer);
    this.listeners.clear();
    if (this.ownsDb) {
      try {
        this.db.close();
      } catch {
      }
    }
  }
};

// ../ema/dist/media-scratchpad.js
import { execFile } from "node:child_process";
import { DatabaseSync as DatabaseSync2 } from "node:sqlite";
import { promisify } from "node:util";

// ../ema/dist/activities/net-guard.js
import net from "node:net";
var MAX_FEED_RESPONSE_BYTES = 512 * 1024;
function parseIpv4ToUint32(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4)
    return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part))
      return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255)
      return null;
    value = (value << 8 | n) >>> 0;
  }
  return value;
}
function isPublicIpv4Uint32(v) {
  const a = v >>> 24 & 255;
  const b = v >>> 16 & 255;
  const c = v >>> 8 & 255;
  if (a === 0)
    return false;
  if (a === 10)
    return false;
  if (a === 100 && b >= 64 && b <= 127)
    return false;
  if (a === 127)
    return false;
  if (a === 169 && b === 254)
    return false;
  if (a === 172 && b >= 16 && b <= 31)
    return false;
  if (a === 192 && b === 0 && c === 0)
    return false;
  if (a === 192 && b === 0 && c === 2)
    return false;
  if (a === 192 && b === 168)
    return false;
  if (a === 198 && (b === 18 || b === 19))
    return false;
  if (a === 198 && b === 51 && c === 100)
    return false;
  if (a === 203 && b === 0 && c === 113)
    return false;
  if (a >= 224)
    return false;
  return true;
}
function parseIpv6ToHextets(rawIp) {
  const withoutZone = rawIp.split("%")[0].toLowerCase();
  if (!withoutZone)
    return null;
  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4ToUint32(normalized.slice(lastColon + 1));
    if (v4 === null)
      return null;
    const hi = (v4 >>> 16 & 65535).toString(16);
    const lo = (v4 & 65535).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const doubleColonParts = normalized.split("::");
  if (doubleColonParts.length > 2)
    return null;
  const left = doubleColonParts[0] ? doubleColonParts[0].split(":") : [];
  const right = doubleColonParts.length === 2 && doubleColonParts[1] ? doubleColonParts[1].split(":") : [];
  const totalExplicit = left.length + right.length;
  if (doubleColonParts.length === 1 && totalExplicit !== 8)
    return null;
  if (doubleColonParts.length === 2 && totalExplicit >= 8)
    return null;
  const missing = doubleColonParts.length === 2 ? 8 - totalExplicit : 0;
  const full = [...left, ...Array(missing).fill("0"), ...right];
  if (full.length !== 8)
    return null;
  const hextets = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part))
      return null;
    hextets.push(parseInt(part, 16));
  }
  return hextets;
}
function isPublicIpAddress(rawIp) {
  const cleaned = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const version = net.isIP(cleaned);
  if (version === 4) {
    const v4 = parseIpv4ToUint32(cleaned);
    return v4 !== null && isPublicIpv4Uint32(v4);
  }
  if (version === 6) {
    const h = parseIpv6ToHextets(cleaned);
    if (!h)
      return false;
    const firstSevenZero = h.slice(0, 7).every((x) => x === 0);
    if (firstSevenZero && (h[7] === 0 || h[7] === 1))
      return false;
    if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 65535) {
      const mappedV4 = (h[6] << 16 | h[7]) >>> 0;
      return isPublicIpv4Uint32(mappedV4);
    }
    if (h[0] === 100 && h[1] === 65435 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      const mappedV4 = (h[6] << 16 | h[7]) >>> 0;
      return isPublicIpv4Uint32(mappedV4);
    }
    if ((h[0] & 65024) === 64512)
      return false;
    if ((h[0] & 65472) === 65152)
      return false;
    if ((h[0] & 65472) === 65216)
      return false;
    if ((h[0] & 65280) === 65280)
      return false;
    if (h[0] === 8193 && h[1] === 3512)
      return false;
    if (h[0] === 256 && h[1] === 0 && h[2] === 0 && h[3] === 0)
      return false;
    return (h[0] & 57344) === 8192;
  }
  return false;
}
function isForbiddenFeedHostname(hostname) {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!h)
    return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".home.arpa")) {
    return true;
  }
  if (net.isIP(h) !== 0) {
    return !isPublicIpAddress(h);
  }
  return false;
}
function validatePublicHttpsFeedUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("[EMA SocialBrowse] Invalid feed URL.");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("[EMA SocialBrowse] Feed URL must use clean https:// without embedded credentials.");
  }
  if (parsed.port !== "" && parsed.port !== "443") {
    throw new Error("[EMA SocialBrowse] Feed URL must use standard HTTPS port 443.");
  }
  if (isForbiddenFeedHostname(parsed.hostname)) {
    throw new Error("[EMA SocialBrowse] Refusing private or local feed host.");
  }
  return parsed.toString();
}

// ../ema/dist/senses/silk.js
var QQ_VOICE_MAX_BYTES = 5 * 1024 * 1024;
var MAX_SILK_DURATION_SEC = 60;
var MAX_SILK_DURATION_MS = MAX_SILK_DURATION_SEC * 1e3;

// ../ema/dist/senses/minimax-tts.js
var DEFAULT_MINIMAX_TTS_MODEL = "speech-2.8-hd";
var DEFAULT_MINIMAX_TTS_MAX_CHARS = 500;
var MAX_RAW_SANITIZE_BYTES = 16 * 1024;
var MAX_API_KEY_FILE_BYTES = 16 * 1024;
var MAX_MINIMAX_RESPONSE_BYTES = 12 * 1024 * 1024;
var MAX_PCM_24K_HEX_CHARS = 24e3 * 2 * MAX_SILK_DURATION_SEC * 2;
var MAX_MP3_HEX_CHARS = QQ_VOICE_MAX_BYTES * 2;
var MINIMAX_VALID_EMOTIONS = /* @__PURE__ */ new Set([
  "auto",
  "happy",
  "calm",
  "sad",
  "surprised",
  "angry"
]);
var MINIMAX_OFFICIAL_SOUND_TAGS = /* @__PURE__ */ new Set([
  "laughs",
  "chuckle",
  "coughs",
  "clear-throat",
  "groans",
  "breath",
  "pant",
  "inhale",
  "exhale",
  "gasps",
  "sniffs",
  "sighs",
  "snorts",
  "burps",
  "lip-smacking",
  "humming",
  "hissing",
  "emm",
  "sneezes"
]);
var PRIVATE_BLOCK_TAGS = /* @__PURE__ */ new Set(["os", "thought", "thinking"]);
function stripPrivateBlocksFailClosed(input) {
  const tagRe = /<\s*(\/?)\s*(OS|Thought|Thinking)\b([^>]*)>/gi;
  const stack = [];
  let out = "";
  let cursor = 0;
  let match2;
  while ((match2 = tagRe.exec(input)) !== null) {
    const isClosing = match2[1] === "/";
    const tagName = match2[2].toLowerCase();
    const attrs = match2[3] || "";
    const isSelfClosing = !isClosing && /\/\s*$/.test(attrs);
    if (!PRIVATE_BLOCK_TAGS.has(tagName))
      continue;
    if (stack.length === 0) {
      out += input.slice(cursor, match2.index);
    }
    cursor = tagRe.lastIndex;
    if (isSelfClosing) {
      continue;
    }
    if (!isClosing) {
      stack.push(tagName);
    } else {
      const top = stack.pop();
      if (top !== tagName) {
        throw new Error("[EMA MiniMax TTS] Mismatched or stray private thought block tag; refusing synthesis (private_block_malformed).");
      }
      if (stack.length === 0) {
        out += " ";
      }
    }
  }
  if (stack.length > 0) {
    throw new Error("[EMA MiniMax TTS] Unclosed private thought block; refusing synthesis (private_block_unclosed).");
  }
  out += input.slice(cursor);
  if (/<\s*\/?\s*(?:OS|Thought|Thinking)\b/i.test(out)) {
    throw new Error("[EMA MiniMax TTS] Malformed private thought block delimiter; refusing synthesis (private_block_malformed).");
  }
  return out;
}
function truncateTokenSafe(text, maxChars, allowOfficialTags) {
  if (Array.from(text).length <= maxChars)
    return text;
  if (!allowOfficialTags) {
    return Array.from(text).slice(0, maxChars).join("").trim();
  }
  const tokenRe = /\([a-z-]+\)|[\s\S]/g;
  const out = [];
  let count = 0;
  let match2;
  while ((match2 = tokenRe.exec(text)) !== null) {
    const tok = match2[0];
    const tokLen = Array.from(tok).length;
    if (count + tokLen > maxChars) {
      break;
    }
    out.push(tok);
    count += tokLen;
  }
  return out.join("").trim();
}
function sanitizeTextForMiniMaxTts(rawText, options = {}) {
  if (typeof rawText !== "string") {
    throw new Error("[EMA MiniMax TTS] Input text must be a string.");
  }
  if (Buffer.byteLength(rawText, "utf8") > MAX_RAW_SANITIZE_BYTES) {
    throw new Error("[EMA MiniMax TTS] Raw text exceeds 16 KiB sanitization limit.");
  }
  const allowOfficialTags = options.allowOfficialTags !== false;
  const maxChars = typeof options.maxChars === "number" && Number.isInteger(options.maxChars) && options.maxChars > 0 ? Math.min(options.maxChars, 2e3) : DEFAULT_MINIMAX_TTS_MAX_CHARS;
  let text = stripPrivateBlocksFailClosed(rawText);
  text = text.replace(/<\/?[a-zA-Z][^>]*>/g, " ");
  for (let pass = 0; pass < 3; pass++) {
    const next = text.replace(/（[^（）]*）/g, " ").replace(/【[^【】]*】/g, " ").replace(/\[[^\[\]]*\]/g, " ");
    if (next === text)
      break;
    text = next;
  }
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    const next = text.replace(/\(([^()]*)\)/g, (_full, inner) => {
      const normalized = inner.trim().toLowerCase();
      if (allowOfficialTags && MINIMAX_OFFICIAL_SOUND_TAGS.has(normalized)) {
        return `(${normalized})`;
      }
      changed = true;
      return " ";
    });
    text = next;
    if (!changed)
      break;
  }
  text = text.replace(/```[\s\S]*?```/g, " ").replace(/`([^`]*)`/g, "$1").replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/(?<!\*)\*[^*\n]{1,60}\*(?!\*)/g, " ").replace(/[#*_~|>]+/g, " ");
  text = text.replace(/\s+/g, " ").trim();
  return truncateTokenSafe(text, maxChars, allowOfficialTags);
}

// ../ema/dist/senses/stt.js
var DEFAULT_STT_MODEL = "whisper-1";
var MAX_STT_RESPONSE_BYTES = 256 * 1024;
function validateSttEndpointUrl(rawBaseUrl) {
  const safeBase = validatePublicHttpsFeedUrl(rawBaseUrl.trim().replace(/\/+$/, ""));
  const parsed = new URL(safeBase);
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  if (cleanPath.endsWith("/audio/transcriptions")) {
    return `${parsed.origin}${cleanPath}`;
  }
  if (cleanPath.endsWith("/v1")) {
    return `${parsed.origin}${cleanPath}/audio/transcriptions`;
  }
  return `${parsed.origin}${cleanPath}/v1/audio/transcriptions`;
}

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
import fs2 from "node:fs";
import path2 from "node:path";
import { DatabaseSync as DatabaseSync3 } from "node:sqlite";
var SqliteWorldStore = class _SqliteWorldStore {
  db;
  dbPath;
  worldId;
  constructor(dbPath, worldId) {
    this.dbPath = dbPath === ":memory:" ? ":memory:" : path2.resolve(dbPath);
    this.worldId = worldId;
    if (this.dbPath !== ":memory:") {
      fs2.mkdirSync(path2.dirname(this.dbPath), { recursive: true });
    }
    this.db = new DatabaseSync3(this.dbPath);
    try {
      this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
      this.initSchema();
    } catch (err) {
      try {
        this.db.close();
      } catch {
      }
      throw err;
    }
  }
  static open(dbPath, worldId) {
    return new _SqliteWorldStore(dbPath, worldId);
  }
  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS channels (
        channel_id TEXT PRIMARY KEY,
        world_id   TEXT NOT NULL,
        kind       TEXT NOT NULL,
        title      TEXT,
        meta_json  TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        item_id          TEXT PRIMARY KEY,
        channel_id       TEXT NOT NULL,
        sender_id        TEXT NOT NULL,
        sender_name      TEXT NOT NULL,
        content          TEXT NOT NULL,
        attachments_json TEXT,
        reply_to         TEXT,
        raw_meta_json    TEXT,
        created_at       INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_channel_time
        ON messages(channel_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS cursors (
        channel_id TEXT PRIMARY KEY,
        cursor     TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS reply_windows (
        channel_id TEXT NOT NULL,
        msg_id     TEXT NOT NULL,
        next_seq   INTEGER NOT NULL,
        max_seq    INTEGER NOT NULL DEFAULT 5,
        created_at INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER NOT NULL,
        PRIMARY KEY (channel_id, msg_id)
      );

      CREATE TABLE IF NOT EXISTS observer_faces (
        seq            INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id     TEXT,
        group_id       TEXT,
        user_id        TEXT,
        kind           TEXT NOT NULL,
        summary        TEXT NOT NULL,
        url            TEXT NOT NULL,
        package_id     TEXT,
        emoji_id       TEXT,
        source_msg_id  TEXT,
        matched_msg_id TEXT,
        event_time     INTEGER NOT NULL,
        created_at     INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_observer_faces_time
        ON observer_faces(event_time DESC);

      CREATE INDEX IF NOT EXISTS idx_observer_faces_summary_time
        ON observer_faces(summary, event_time DESC);
    `);
    const obsCols = this.db.prepare("PRAGMA table_info(observer_faces)").all();
    if (!obsCols.some((c) => c.name === "matched_msg_id")) {
      this.db.exec("ALTER TABLE observer_faces ADD COLUMN matched_msg_id TEXT");
    }
    this.db.exec(`

      CREATE INDEX IF NOT EXISTS idx_reply_windows_channel_created
        ON reply_windows(channel_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS quota_counters (
        scope     TEXT NOT NULL,
        quota_day TEXT NOT NULL,
        used      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (scope, quota_day)
      );
    `);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const cols = this.db.prepare(`PRAGMA table_info(reply_windows)`).all();
      const pkCols = cols.filter((c) => Number(c.pk) > 0).map((c) => c.name);
      const colNames = new Set(cols.map((c) => c.name));
      if (pkCols.length === 1 && pkCols[0] === "channel_id") {
        const maxSeqExpr = colNames.has("max_seq") ? "max_seq" : "5";
        const createdAtExpr = colNames.has("created_at") ? "created_at" : "0";
        this.db.exec(`
          CREATE TABLE reply_windows_v2 (
            channel_id TEXT NOT NULL,
            msg_id     TEXT NOT NULL,
            next_seq   INTEGER NOT NULL,
            max_seq    INTEGER NOT NULL DEFAULT 5,
            created_at INTEGER NOT NULL DEFAULT 0,
            expires_at INTEGER NOT NULL,
            PRIMARY KEY (channel_id, msg_id)
          );
          INSERT OR IGNORE INTO reply_windows_v2 (channel_id, msg_id, next_seq, max_seq, created_at, expires_at)
            SELECT channel_id, msg_id, next_seq, ${maxSeqExpr}, ${createdAtExpr}, expires_at FROM reply_windows;
          DROP TABLE reply_windows;
          ALTER TABLE reply_windows_v2 RENAME TO reply_windows;
          CREATE INDEX IF NOT EXISTS idx_reply_windows_channel_created
            ON reply_windows(channel_id, created_at DESC);
        `);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
      }
      throw err;
    }
  }
  upsertChannel(channel) {
    const now = channel.updatedAt ?? Date.now();
    this.db.prepare(`INSERT INTO channels (channel_id, world_id, kind, title, meta_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET
           kind = excluded.kind,
           title = COALESCE(excluded.title, channels.title),
           meta_json = COALESCE(excluded.meta_json, channels.meta_json),
           updated_at = MAX(channels.updated_at, excluded.updated_at)`).run(channel.channelId, this.worldId, channel.kind, channel.title ?? null, channel.meta ? JSON.stringify(channel.meta) : null, now);
  }
  listChannels() {
    const rows = this.db.prepare(`SELECT channel_id, world_id, kind, title, meta_json, updated_at
         FROM channels WHERE world_id = ? ORDER BY updated_at DESC`).all(this.worldId);
    return rows.map((row) => ({
      channelId: String(row.channel_id),
      worldId: String(row.world_id),
      kind: String(row.kind),
      title: typeof row.title === "string" ? row.title : void 0,
      meta: typeof row.meta_json === "string" ? safeJsonParse(row.meta_json) : void 0,
      updatedAt: Number(row.updated_at)
    }));
  }
  appendMessage(partId, input) {
    const info = this.db.prepare(`INSERT OR IGNORE INTO messages
           (item_id, channel_id, sender_id, sender_name, content, attachments_json, reply_to, raw_meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(input.id, partId, input.sender.id, input.sender.name, input.content, input.attachments && input.attachments.length > 0 ? JSON.stringify(input.attachments) : null, input.replyTo ?? null, input.metadata ? JSON.stringify(input.metadata) : null, input.timestamp);
    return Number(info.changes) > 0;
  }
  readRecent(partId, limit = 30, options) {
    const safeLimit = Math.max(1, Math.min(limit, 500));
    const rows = this.db.prepare(`SELECT item_id, channel_id, sender_id, sender_name, content, attachments_json, reply_to, raw_meta_json, created_at
         FROM messages WHERE channel_id = ? ORDER BY created_at DESC LIMIT ?`).all(partId, safeLimit);
    const mapped = rows.reverse().map((row) => ({
      id: String(row.item_id),
      world: this.worldId,
      partId: String(row.channel_id),
      sender: {
        id: String(row.sender_id),
        name: String(row.sender_name)
      },
      content: String(row.content),
      timestamp: Number(row.created_at),
      replyTo: typeof row.reply_to === "string" ? row.reply_to : void 0,
      attachments: typeof row.attachments_json === "string" ? safeJsonParse(row.attachments_json) : void 0,
      metadata: typeof row.raw_meta_json === "string" ? safeJsonParse(row.raw_meta_json) : void 0
    }));
    if (options?.includeRecalled) {
      return mapped;
    }
    return mapped.filter((m) => m.metadata?.recalled !== true);
  }
  getChannelMessageById(partId, itemId) {
    const row = this.db.prepare(`SELECT item_id, channel_id, sender_id, sender_name, content, attachments_json, reply_to, raw_meta_json, created_at
         FROM messages WHERE channel_id = ? AND item_id = ?`).get(partId, itemId);
    if (!row)
      return null;
    return {
      id: String(row.item_id),
      world: this.worldId,
      partId: String(row.channel_id),
      sender: {
        id: String(row.sender_id),
        name: String(row.sender_name)
      },
      content: String(row.content),
      timestamp: Number(row.created_at),
      replyTo: typeof row.reply_to === "string" ? row.reply_to : void 0,
      attachments: typeof row.attachments_json === "string" ? safeJsonParse(row.attachments_json) : void 0,
      metadata: typeof row.raw_meta_json === "string" ? safeJsonParse(row.raw_meta_json) : void 0
    };
  }
  markMessageRecalled(partId, itemId, recalledAt = Date.now()) {
    const existing = this.getChannelMessageById(partId, itemId);
    if (!existing)
      return false;
    const nextMeta = {
      ...existing.metadata ?? {},
      recalled: true,
      recalledAt
    };
    const info = this.db.prepare(`UPDATE messages SET raw_meta_json = ? WHERE channel_id = ? AND item_id = ?`).run(JSON.stringify(nextMeta), partId, itemId);
    return Number(info.changes) > 0;
  }
  getCursor(partId) {
    const row = this.db.prepare(`SELECT cursor FROM cursors WHERE channel_id = ?`).get(partId);
    return typeof row?.cursor === "string" ? row.cursor : null;
  }
  advanceCursor(partId, cursor, updatedAt = Date.now()) {
    this.db.prepare(`INSERT INTO cursors (channel_id, cursor, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(channel_id) DO UPDATE SET
           cursor = excluded.cursor,
           updated_at = excluded.updated_at`).run(partId, cursor, updatedAt);
  }
  /**
   * Atomically ingests an inbound message along with its channel upsert, cursor advance,
   * and passive reply window update inside a single `BEGIN IMMEDIATE` transaction.
   *
   * - Duplicate `item_id`s return `{ inserted: false, windowUpdated: false }` without
   *   rewinding cursors or reopening passive reply windows.
   * - Out-of-order older deliveries (`input.timestamp < existing.created_at`) persist
   *   to history without rewinding the current newer passive reply window.
   * - Passive expiry is anchored to the message timestamp (clamped to `nowMs` against
   *   future clock skew) and enforces `maxReplies` per message.
   */
  ingestInboundMessage(channel, input, replyWindow) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const inserted = this.appendMessage(channel.channelId, input);
      if (!inserted) {
        this.db.exec("COMMIT");
        return { inserted: false, windowUpdated: false };
      }
      this.upsertChannel({
        ...channel,
        updatedAt: channel.updatedAt ?? input.timestamp
      });
      let windowUpdated = false;
      if (replyWindow) {
        const nowMs = replyWindow.nowMs ?? Date.now();
        const anchorMs = Math.min(nowMs, input.timestamp);
        const expiresAt = anchorMs + Math.max(1e3, replyWindow.ttlMs);
        const maxReplies = Math.max(1, Math.floor(replyWindow.maxReplies ?? 5));
        windowUpdated = this.recordReplyWindow(channel.channelId, input.id, replyWindow.ttlMs, anchorMs, { maxReplies, eventTimestamp: input.timestamp, expiresAtOverride: expiresAt });
        if (windowUpdated) {
          this.advanceCursor(channel.channelId, input.id, input.timestamp);
        }
      } else {
        this.advanceCursor(channel.channelId, input.id, input.timestamp);
      }
      this.db.exec("COMMIT");
      return { inserted: true, windowUpdated };
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
      }
      throw err;
    }
  }
  /**
   * Records a passive reply window keyed by `(channel_id, msg_id)` so concurrent
   * messages in the same channel each retain their own independent 5-reply allowance.
   * Ignores duplicate `msg_id` entries so redeliveries never reset `next_seq` or reopen expiry.
   */
  recordReplyWindow(partId, msgId, ttlMs = 60 * 60 * 1e3, now = Date.now(), options = {}) {
    const eventTs = options.eventTimestamp ?? now;
    const expiresAt = options.expiresAtOverride ?? now + Math.max(1e3, ttlMs);
    const maxSeq = Math.max(1, Math.floor(options.maxReplies ?? 5));
    this.db.prepare(`DELETE FROM reply_windows WHERE channel_id = ? AND expires_at <= ?`).run(partId, now);
    const info = this.db.prepare(`INSERT OR IGNORE INTO reply_windows (channel_id, msg_id, next_seq, max_seq, created_at, expires_at)
         VALUES (?, ?, 1, ?, ?, ?)`).run(partId, msgId, maxSeq, eventTs, expiresAt);
    return Number(info.changes) > 0;
  }
  getActiveReplyWindow(partId, now = Date.now(), targetMsgId) {
    const row = targetMsgId ? this.db.prepare(`SELECT channel_id, msg_id, next_seq, max_seq, expires_at
               FROM reply_windows
               WHERE channel_id = ? AND msg_id = ? AND expires_at > ? AND next_seq <= max_seq`).get(partId, targetMsgId, now) : this.db.prepare(`SELECT channel_id, msg_id, next_seq, max_seq, expires_at
               FROM reply_windows
               WHERE channel_id = ? AND expires_at > ? AND next_seq <= max_seq
               ORDER BY created_at DESC LIMIT 1`).get(partId, now);
    if (!row)
      return null;
    return {
      channelId: String(row.channel_id),
      msgId: String(row.msg_id),
      msgSeq: Number(row.next_seq),
      maxSeq: Number(row.max_seq),
      expiresAt: Number(row.expires_at)
    };
  }
  /**
   * Atomically claims the next `msg_seq` from an active passive reply window, enforcing
   * both expiry and per-message reply capacity (`max_seq`).
   * When `targetMsgId` is provided, claims strictly from that triggering message's window
   * so concurrent auto-replies never steal another message's allowance.
   */
  consumeReplyWindow(partId, now = Date.now(), targetMsgId) {
    const row = targetMsgId ? this.db.prepare(`UPDATE reply_windows
               SET next_seq = next_seq + 1
               WHERE channel_id = ? AND msg_id = ? AND expires_at > ? AND next_seq <= max_seq
               RETURNING channel_id, msg_id, next_seq - 1 AS claimed_seq, max_seq, expires_at`).get(partId, targetMsgId, now) : this.db.prepare(`UPDATE reply_windows
               SET next_seq = next_seq + 1
               WHERE rowid = (
                 SELECT rowid FROM reply_windows
                 WHERE channel_id = ? AND expires_at > ? AND next_seq <= max_seq
                 ORDER BY created_at DESC LIMIT 1
               )
               RETURNING channel_id, msg_id, next_seq - 1 AS claimed_seq, max_seq, expires_at`).get(partId, now);
    if (!row)
      return null;
    return {
      channelId: String(row.channel_id),
      msgId: String(row.msg_id),
      msgSeq: Number(row.claimed_seq),
      maxSeq: Number(row.max_seq),
      expiresAt: Number(row.expires_at)
    };
  }
  /**
   * Atomically reserves 1 unit of a persistent daily quota counter (e.g. proactive QQ Bot sends),
   * shared across hosted plugin and one-shot CLI invocations.
   */
  reserveDailyQuota(scope, quotaDay, limit) {
    if (limit <= 0)
      return false;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db.prepare(`INSERT OR IGNORE INTO quota_counters (scope, quota_day, used) VALUES (?, ?, 0)`).run(scope, quotaDay);
      const info = this.db.prepare(`UPDATE quota_counters
           SET used = used + 1
           WHERE scope = ? AND quota_day = ? AND used < ?`).run(scope, quotaDay, limit);
      this.db.exec("COMMIT");
      return Number(info.changes) > 0;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
      }
      throw err;
    }
  }
  /**
   * Looks up a persisted message row by its `item_id` (used as cursor/time anchor for observer face queries).
   */
  getMessageById(itemId) {
    const row = this.db.prepare(`SELECT item_id, channel_id, sender_id, sender_name, content, created_at
         FROM messages WHERE item_id = ? LIMIT 1`).get(itemId);
    if (!row)
      return null;
    return {
      itemId: String(row.item_id),
      channelId: String(row.channel_id),
      senderId: String(row.sender_id),
      senderName: String(row.sender_name),
      content: String(row.content),
      createdAt: Number(row.created_at)
    };
  }
  /**
   * Persists a pushed observer face/sticker event (e.g. SnowLuma / OneBot 11 `mface` push)
   * and prunes rows older than `retentionMs` (default 24h) to keep SQLite bounded.
   */
  recordObserverFace(entry, options = {}) {
    const nowMs = options.nowMs ?? Date.now();
    const retentionMs = options.retentionMs ?? 24 * 60 * 60 * 1e3;
    const info = this.db.prepare(`INSERT INTO observer_faces (
          channel_id, group_id, user_id, kind, summary, url,
          package_id, emoji_id, source_msg_id, event_time, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(entry.channelId ?? null, entry.groupId ?? null, entry.userId ?? null, entry.kind, entry.summary, entry.url, entry.packageId ?? null, entry.emojiId ?? null, entry.sourceMsgId ?? null, entry.eventTime, nowMs);
    this.db.prepare(`DELETE FROM observer_faces WHERE created_at < ?`).run(nowMs - retentionMs);
    return {
      ...entry,
      seq: Number(info.lastInsertRowid),
      createdAt: nowMs
    };
  }
  mapObserverFaceRow(row) {
    return {
      seq: Number(row.seq),
      channelId: typeof row.channel_id === "string" ? row.channel_id : void 0,
      groupId: typeof row.group_id === "string" ? row.group_id : void 0,
      userId: typeof row.user_id === "string" ? row.user_id : void 0,
      kind: String(row.kind),
      summary: String(row.summary),
      url: String(row.url),
      packageId: typeof row.package_id === "string" ? row.package_id : void 0,
      emojiId: typeof row.emoji_id === "string" ? row.emoji_id : void 0,
      sourceMsgId: typeof row.source_msg_id === "string" ? row.source_msg_id : void 0,
      matchedMsgId: typeof row.matched_msg_id === "string" ? row.matched_msg_id : void 0,
      eventTime: Number(row.event_time),
      createdAt: Number(row.created_at)
    };
  }
  markObserverFaceMatched(seq, msgId) {
    this.db.prepare(`UPDATE observer_faces SET matched_msg_id = ? WHERE seq = ?`).run(msgId, seq);
  }
  /**
   * Finds a recent inbound official message that contained the given `<faceType=4>` summary
   * label (e.g. `[呆]`) within `aroundTimestamp ± windowMs` and has not yet received that
   * attachment URL (for zero-timeout, push-driven late enrichment).
   */
  findRecentUnmatchedFaceMessage(options) {
    const windowMs = options.windowMs ?? 2e4;
    const minT = options.aroundTimestamp - windowMs;
    const maxT = options.aroundTimestamp + windowMs;
    const rows = this.db.prepare(`SELECT item_id, channel_id, sender_id, sender_name, content, attachments_json, raw_meta_json, created_at
         FROM messages
         WHERE created_at BETWEEN ? AND ?
           AND sender_id != 'ema-bot'
         ORDER BY ABS(created_at - ?) ASC
         LIMIT 20`).all(minT, maxT, options.aroundTimestamp);
    for (const row of rows) {
      const content = String(row.content ?? "");
      const meta = typeof row.raw_meta_json === "string" ? safeJsonParse(row.raw_meta_json) : void 0;
      const rawLabels = Array.isArray(meta?.rawMarketFaceLabels) ? meta.rawMarketFaceLabels.map(String) : [];
      const matchesLabel = rawLabels.includes(options.summary) || content.includes(options.summary);
      if (!matchesLabel)
        continue;
      if (options.url && typeof row.attachments_json === "string") {
        if (row.attachments_json.includes(options.url))
          continue;
      }
      return {
        itemId: String(row.item_id),
        channelId: String(row.channel_id),
        senderId: String(row.sender_id),
        senderName: String(row.sender_name),
        content,
        createdAt: Number(row.created_at),
        targetPersona: typeof meta?.targetPersona === "string" ? meta.targetPersona : void 0
      };
    }
    return null;
  }
  /**
   * Appends attachments (deduplicated by `url`) to an existing persisted `messages` row.
   */
  appendMessageAttachments(itemId, newAttachments) {
    if (!itemId || newAttachments.length === 0)
      return false;
    const row = this.db.prepare(`SELECT attachments_json FROM messages WHERE item_id = ? LIMIT 1`).get(itemId);
    if (!row)
      return false;
    let existing = [];
    if (typeof row.attachments_json === "string") {
      try {
        const parsed = JSON.parse(row.attachments_json);
        if (Array.isArray(parsed))
          existing = parsed;
      } catch {
        existing = [];
      }
    }
    const seen = new Set(existing.map((a) => a.url).filter((u) => Boolean(u)));
    const merged = [...existing];
    for (const att of newAttachments) {
      if (att.url && seen.has(att.url))
        continue;
      if (att.url)
        seen.add(att.url);
      merged.push(att);
    }
    const info = this.db.prepare(`UPDATE messages SET attachments_json = ? WHERE item_id = ?`).run(JSON.stringify(merged), itemId);
    return Number(info.changes) > 0;
  }
  /**
   * Queries pushed observer faces arriving at or after an anchor message ID (or timestamp).
   */
  queryObserverFacesAfter(options) {
    const limit = Math.max(1, Math.min(options.limit ?? 30, 200));
    let anchorTimestamp = Number.isFinite(options.afterTimestamp) ? Number(options.afterTimestamp) : 0;
    let foundAnchor = true;
    if (options.afterMessageId) {
      const msg = this.getMessageById(options.afterMessageId);
      if (!msg) {
        return {
          foundAnchor: false,
          anchorMessageId: options.afterMessageId,
          anchorTimestamp: 0,
          faces: []
        };
      }
      anchorTimestamp = msg.createdAt;
    }
    const clauses = ["event_time >= ?"];
    const params = [anchorTimestamp];
    if (options.channelId) {
      clauses.push("(channel_id = ? OR channel_id IS NULL)");
      params.push(options.channelId);
    }
    if (options.summary) {
      clauses.push("summary = ?");
      params.push(options.summary);
    }
    params.push(limit);
    const rows = this.db.prepare(`SELECT seq, channel_id, group_id, user_id, kind, summary, url,
                package_id, emoji_id, source_msg_id, matched_msg_id, event_time, created_at
         FROM observer_faces
         WHERE ${clauses.join(" AND ")}
         ORDER BY event_time ASC, seq ASC
         LIMIT ?`).all(...params);
    return {
      foundAnchor,
      ...options.afterMessageId ? { anchorMessageId: options.afterMessageId } : {},
      anchorTimestamp,
      faces: rows.map((r) => this.mapObserverFaceRow(r))
    };
  }
  /**
   * Finds the closest pushed observer face matching `summary` around `aroundTimestamp` (±windowMs).
   */
  findRecentObserverFace(options) {
    const windowMs = options.windowMs ?? 15e3;
    const minT = options.aroundTimestamp - windowMs;
    const maxT = options.aroundTimestamp + windowMs;
    const rows = this.db.prepare(`SELECT seq, channel_id, group_id, user_id, kind, summary, url,
                package_id, emoji_id, source_msg_id, matched_msg_id, event_time, created_at
         FROM observer_faces
         WHERE summary = ? AND event_time BETWEEN ? AND ?
         ORDER BY (matched_msg_id IS NOT NULL) ASC, ABS(event_time - ?) ASC, seq DESC
         LIMIT 10`).all(options.summary, minT, maxT, options.aroundTimestamp);
    if (rows.length === 0)
      return null;
    const mapped = rows.map((r) => this.mapObserverFaceRow(r));
    if (options.channelId) {
      const exactChannel = mapped.find((f) => f.channelId === options.channelId);
      if (exactChannel)
        return exactChannel;
    }
    return mapped[0];
  }
  getObserverStats() {
    const row = this.db.prepare(`SELECT COUNT(*) AS cnt, MAX(created_at) AS last_at FROM observer_faces`).get();
    return {
      cachedFacesCount: Number(row?.cnt ?? 0),
      lastPushAt: typeof row?.last_at === "number" ? row.last_at : null
    };
  }
  close() {
    this.db.close();
  }
};
function safeJsonParse(raw2) {
  try {
    return JSON.parse(raw2);
  } catch {
    return void 0;
  }
}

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
var BARE_KEY = /^[a-z0-9-_]+$/i;
var HAS_WELLFORMED = !!"".isWellFormed;
function extendedTypeOf(obj) {
  let type = typeof obj;
  if (type === "object") {
    if (Array.isArray(obj))
      return "array";
    if (typeof obj.getUTCDate === "function" && obj instanceof Date)
      return "date";
    if (globalThis.Temporal) {
      if (obj.until) {
        if (obj instanceof Temporal.ZonedDateTime)
          return "temporal/tz+uc";
        if (obj instanceof Temporal.PlainDateTime || obj instanceof Temporal.PlainDate)
          return "temporal/uc";
        if (obj instanceof Temporal.PlainTime || obj instanceof Temporal.Instant)
          return "temporal";
        if (obj instanceof Temporal.PlainYearMonth)
          return "temporal/x";
      } else if (obj.toPlainDate && obj instanceof Temporal.PlainMonthDay || obj.negated && obj instanceof Temporal.Duration) {
        return "temporal/x";
      }
    }
  }
  return type;
}
function isArrayOfTables(obj) {
  for (let i = 0; i < obj.length; i++) {
    if (extendedTypeOf(obj[i]) !== "object")
      return false;
  }
  return obj.length != 0;
}
function formatWellFormedStringUnchecked(s) {
  return JSON.stringify(s).replaceAll("\x7F", "\\u007f");
}
function formatString(s) {
  return formatWellFormedStringUnchecked(HAS_WELLFORMED ? s.toWellFormed() : s);
}
function formatKey(s) {
  if (BARE_KEY.test(s))
    return s;
  if (HAS_WELLFORMED && !s.isWellFormed())
    throw new RangeError("key contains illegal lone surrogates");
  return formatWellFormedStringUnchecked(s);
}
function stringifyValue(val, type, depth, numberAsFloat, strictTemporal) {
  if (depth === 0) {
    throw new Error("Could not stringify the object: maximum object depth exceeded");
  }
  switch (type) {
    // @ts-expect-error -- intentional fallthrough case
    case "number":
      if (isNaN(val))
        return "nan";
      if (val === Infinity)
        return "inf";
      if (val === -Infinity)
        return "-inf";
      if (Number.isInteger(val) && (numberAsFloat || !Number.isSafeInteger(val)))
        return val.toFixed(1);
    case "bigint":
    case "boolean":
    case "temporal":
      return val.toString();
    case "string":
      return formatString(val);
    case "date":
      if (isNaN(val.getTime()))
        throw new TypeError("cannot serialize invalid date");
      return val.toISOString();
    case "object":
      return stringifyInlineTable(val, depth, numberAsFloat, strictTemporal);
    case "array":
      return stringifyArray(val, depth, numberAsFloat, strictTemporal);
    // @ts-expect-error -- intentional fallthrough case
    case "temporal/tz+uc":
      if (strictTemporal) {
        let tz = val.timeZoneId;
        let tzc = tz.charCodeAt(0);
        if (
          // Classic offset
          tzc !== 43 && tzc !== 45 && // Fast pre-check pass; see below for the actually accepted values
          (tzc !== 85 && tzc !== 71 && tzc !== 90 && tzc !== 69 || // UTC and its aliases; Temporal implementations don't all canonicalise unfortunately
          tz !== "UTC" && tz !== "UCT" && tz !== "Universal" && tz !== "Zulu" && // GMT is a TZ but it's for all intents and purposes equivalent to UTC. Safe to downgrade.
          !tz.startsWith("GMT") && tz !== "Greenwich" && // Etc/* are all safe to downgrade to offset (either UTC, GMT, or offset)
          !tz.startsWith("Etc/"))
        ) {
          throw new TypeError("Temporal objects with an IANA timezone are not allowed in Temporal strict mode");
        }
      }
    case "temporal/uc":
      if (strictTemporal && val.calendarId !== "iso8601")
        throw new TypeError("Temporal objects with a non-default calendar are not allowed in Temporal strict mode");
      return val.toString({
        calendarName: "never",
        timeZoneName: "never"
      });
    case "temporal/x":
      throw new TypeError("Unsupported " + val[Symbol.toStringTag]);
  }
}
function stringifyInlineTable(obj, depth, numberAsFloat, strictTemporal) {
  let keys = Object.keys(obj);
  if (keys.length === 0)
    return "{}";
  let res = "{ ";
  for (let i = 0; i < keys.length; i++) {
    let k = keys[i];
    if (i)
      res += ", ";
    res += formatKey(k) + " = " + stringifyValue(obj[k], extendedTypeOf(obj[k]), depth - 1, numberAsFloat, strictTemporal);
  }
  return res + " }";
}
function stringifyArray(array, depth, numberAsFloat, strictTemporal) {
  if (array.length === 0)
    return "[]";
  let res = "[ ";
  for (let i = 0; i < array.length; i++) {
    if (i)
      res += ", ";
    if (array[i] === null || array[i] === void 0) {
      throw new TypeError("arrays cannot contain null or undefined values");
    }
    res += stringifyValue(array[i], extendedTypeOf(array[i]), depth - 1, numberAsFloat, strictTemporal);
  }
  return res + " ]";
}
function stringifyArrayTable(array, key, depth, numberAsFloat, strictTemporal) {
  if (depth === 0) {
    throw new Error("Could not stringify the object: maximum object depth exceeded");
  }
  let res = "";
  for (let i = 0; i < array.length; i++) {
    res += `${res && "\n"}[[${key}]]
`;
    res += stringifyTable(0, array[i], key, depth, numberAsFloat, strictTemporal);
  }
  return res;
}
function stringifyTable(tableKey, obj, prefix, depth, numberAsFloat, strictTemporal) {
  if (depth === 0) {
    throw new Error("Could not stringify the object: maximum object depth exceeded");
  }
  let preamble = "";
  let tables = "";
  let keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    let k = keys[i];
    if (obj[k] !== null && obj[k] !== void 0) {
      let type = extendedTypeOf(obj[k]);
      if (type === "symbol" || type === "function") {
        throw new TypeError(`cannot serialize values of type '${type}'`);
      }
      let key = formatKey(k);
      if (type === "array" && isArrayOfTables(obj[k])) {
        tables += (tables && "\n") + stringifyArrayTable(obj[k], prefix ? `${prefix}.${key}` : key, depth - 1, numberAsFloat, strictTemporal);
      } else if (type === "object") {
        let tblKey = prefix ? `${prefix}.${key}` : key;
        tables += (tables && "\n") + stringifyTable(tblKey, obj[k], tblKey, depth - 1, numberAsFloat, strictTemporal);
      } else {
        preamble += key;
        preamble += " = ";
        preamble += stringifyValue(obj[k], type, depth, numberAsFloat, strictTemporal);
        preamble += "\n";
      }
    }
  }
  if (tableKey && (preamble || !tables))
    preamble = preamble ? `[${tableKey}]
${preamble}` : `[${tableKey}]`;
  return preamble && tables ? `${preamble}
${tables}` : preamble || tables;
}
function stringify(obj, { maxDepth = 1e3, numbersAsFloat = false, strictTemporal = false } = {}) {
  if (extendedTypeOf(obj) !== "object") {
    throw new TypeError("stringify can only be called with an object");
  }
  let str = stringifyTable(0, obj, "", maxDepth, numbersAsFloat, strictTemporal);
  if (str[str.length - 1] !== "\n")
    return str + "\n";
  return str;
}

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

// ../ema/dist/worlds/bilibili/world.js
import { DatabaseSync as DatabaseSync6 } from "node:sqlite";

// ../ema/dist/worlds/web/world.js
import fs3 from "node:fs";
import path3 from "node:path";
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
          const dir = path3.dirname(this.dbPath);
          if (!fs3.existsSync(dir)) {
            fs3.mkdirSync(dir, { recursive: true });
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
      const serve = (path7, handler, desc) => {
        routeHandles.push(ctx.router.serve(path7, handler, desc));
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
import crypto2 from "node:crypto";
import fs4 from "node:fs";
import os from "node:os";
import path4 from "node:path";
var DEFAULT_PENGUIN_PROJECT_ID = "default_project";
var PENGUIN_SYSTEM_AGENT_ID = "system_agent";
var EMA_APP_ID = "ema";
function resolveEmaPluginDataDir(dataRoot = path4.join(os.homedir(), ".penguin", "data"), projectId = DEFAULT_PENGUIN_PROJECT_ID) {
  return path4.join(path4.resolve(dataRoot), "projects", projectId, "agents", PENGUIN_SYSTEM_AGENT_ID, "app", "data", EMA_APP_ID);
}
var DEFAULT_GLOBAL_CONFIG_PATH = path4.join(resolveEmaPluginDataDir(), "config.toml");
function resolveQQBotAppSecret(cfg) {
  if (cfg.appSecretFile) {
    const resolved = path4.resolve(cfg.appSecretFile);
    if (!fs4.existsSync(resolved)) {
      throw new Error(`[EMA Config Panic] qqbot.app_secret_file not found: ${resolved}`);
    }
    return fs4.readFileSync(resolved, "utf8").trim();
  }
  return (cfg.appSecret || "").trim();
}
function resolveConfigRelativePath(rawPath, configPath) {
  const trimmed = rawPath.trim();
  if (trimmed === ":memory:" || path4.isAbsolute(trimmed))
    return trimmed;
  return path4.resolve(path4.dirname(path4.resolve(configPath)), trimmed);
}
function tomlContainsSecrets(rawToml) {
  const hasSecretStr = (v) => typeof v === "string" && v.trim().length > 0;
  return Boolean(hasSecretStr(rawToml?.world?.qqbot?.app_secret) || hasSecretStr(rawToml?.world?.qqbot?.observer_token) || hasSecretStr(rawToml?.senses?.tts?.api_key) || hasSecretStr(rawToml?.senses?.stt?.api_key));
}
function withConfigFileLock(resolvedPath, fn) {
  const lockPath = `${resolvedPath}.lock`;
  const maxWaitMs = 5e3;
  const staleMs = 3e4;
  const deadline = Date.now() + maxWaitMs;
  let lockFd = null;
  while (lockFd === null) {
    try {
      lockFd = fs4.openSync(lockPath, fs4.constants.O_CREAT | fs4.constants.O_EXCL | fs4.constants.O_WRONLY, 384);
      fs4.writeFileSync(lockFd, `${process.pid}
${Date.now()}
`, "utf8");
    } catch (err) {
      if (err?.code !== "EEXIST")
        throw err;
      try {
        const st = fs4.statSync(lockPath);
        if (Date.now() - st.mtimeMs > staleMs) {
          fs4.unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error(`[EMA Config Panic] Timed out acquiring lock on ${resolvedPath}`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    }
  }
  try {
    return fn();
  } finally {
    try {
      if (lockFd !== null)
        fs4.closeSync(lockFd);
    } catch {
    }
    try {
      fs4.unlinkSync(lockPath);
    } catch {
    }
  }
}
function writeTomlDocumentAtomic(resolvedPath, rawToml, options = {}) {
  const serialized = stringify(rawToml);
  const dir = path4.dirname(resolvedPath);
  const tmpPath = path4.join(dir, `.config.toml.${process.pid}.${crypto2.randomBytes(6).toString("hex")}.tmp`);
  const mustBe0600 = Boolean(options.chmod0600) || tomlContainsSecrets(rawToml);
  let targetMode = 420;
  if (mustBe0600) {
    targetMode = 384;
  } else if (process.platform !== "win32") {
    try {
      targetMode = fs4.statSync(resolvedPath).mode & 511;
    } catch {
      targetMode = 420;
    }
  }
  try {
    const fd = fs4.openSync(tmpPath, fs4.constants.O_WRONLY | fs4.constants.O_CREAT | fs4.constants.O_EXCL, targetMode);
    try {
      fs4.writeFileSync(fd, serialized, "utf8");
      if (process.platform !== "win32") {
        try {
          fs4.fchmodSync(fd, targetMode);
        } catch {
        }
      }
      try {
        fs4.fsyncSync(fd);
      } catch {
      }
    } finally {
      fs4.closeSync(fd);
    }
    fs4.renameSync(tmpPath, resolvedPath);
  } catch (err) {
    try {
      if (fs4.existsSync(tmpPath))
        fs4.unlinkSync(tmpPath);
    } catch {
    }
    throw err;
  }
}
function updateEmaWorldConfig(configPath, updater, options = {}) {
  const initialPath = path4.resolve(configPath);
  const resolvedPath = fs4.existsSync(initialPath) ? fs4.realpathSync(initialPath) : initialPath;
  return withConfigFileLock(resolvedPath, () => {
    const rawToml = parse(fs4.readFileSync(resolvedPath, "utf8"));
    if (!rawToml.world || typeof rawToml.world !== "object") {
      rawToml.world = {};
    }
    updater(rawToml.world);
    writeTomlDocumentAtomic(resolvedPath, rawToml, options);
    return rawToml.world;
  });
}
function updateEmaWorldSection(configPath, worldKey, updater, options = {}) {
  let result = {};
  updateEmaWorldConfig(configPath, (world) => {
    const prev = world[worldKey] && typeof world[worldKey] === "object" ? { ...world[worldKey] } : {};
    result = updater(prev);
    world[worldKey] = result;
  }, options);
  return result;
}
function parseBudgetConfig(raw2) {
  if (!raw2 || typeof raw2 !== "object" || Array.isArray(raw2))
    return void 0;
  const r = raw2;
  const out = {};
  if (typeof r.mode === "string")
    out.mode = r.mode;
  if (typeof r.time_zone === "string")
    out.timeZone = r.time_zone;
  if (typeof r.essential_daily_warn_usd === "number")
    out.essentialDailyWarnUsd = r.essential_daily_warn_usd;
  if (typeof r.essential_monthly_warn_usd === "number")
    out.essentialMonthlyWarnUsd = r.essential_monthly_warn_usd;
  if (typeof r.leisure_daily_cap_usd === "number")
    out.leisureDailyCapUsd = r.leisure_daily_cap_usd;
  if (typeof r.leisure_monthly_cap_usd === "number")
    out.leisureMonthlyCapUsd = r.leisure_monthly_cap_usd;
  if (typeof r.max_watch_frames_per_day === "number")
    out.maxWatchFramesPerDay = r.max_watch_frames_per_day;
  if (typeof r.max_frames_per_watch === "number")
    out.maxFramesPerWatch = r.max_frames_per_watch;
  if (typeof r.max_listen_clips_per_day === "number")
    out.maxListenClipsPerDay = r.max_listen_clips_per_day;
  if (typeof r.max_listen_clip_seconds === "number")
    out.maxListenClipSeconds = r.max_listen_clip_seconds;
  if (typeof r.confirm_threshold_usd === "number")
    out.confirmThresholdUsd = r.confirm_threshold_usd;
  if (typeof r.audio_provider === "string")
    out.audioProvider = r.audio_provider;
  if (typeof r.audio_model === "string")
    out.audioModel = r.audio_model;
  if (typeof r.vision_provider === "string")
    out.visionProvider = r.vision_provider;
  if (typeof r.vision_model === "string")
    out.visionModel = r.vision_model;
  return validateBudgetPolicyConfig(out);
}
function requireNonEmptyString(val, fieldName, sourcePath) {
  if (typeof val !== "string" || !val.trim()) {
    throw new Error(`[EMA Config Panic] Missing or invalid required string field '${fieldName}' in ${sourcePath}`);
  }
  return val.trim();
}
function requirePositiveInt(val, fieldName, sourcePath) {
  if (typeof val !== "number" || !Number.isInteger(val) || val <= 0) {
    throw new Error(`[EMA Config Panic] Missing or invalid positive integer field '${fieldName}' in ${sourcePath}`);
  }
  return val;
}
function requireStringArray(val, fieldName, sourcePath) {
  if (!Array.isArray(val) || val.some((item) => typeof item !== "string")) {
    throw new Error(`[EMA Config Panic] Missing or invalid string array field '${fieldName}' in ${sourcePath}`);
  }
  return val.map((item) => item.trim());
}
function parseStringRecord(val) {
  if (!val || typeof val !== "object" || Array.isArray(val))
    return void 0;
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (typeof v === "string" && v.trim()) {
      out[k] = v.trim();
    }
  }
  return Object.keys(out).length > 0 ? out : void 0;
}
function parseQQBotConfig(raw2, worldsDir, sourcePath) {
  if (!raw2 || typeof raw2 !== "object") {
    return void 0;
  }
  const obj = raw2;
  const rawTransport = typeof obj.transport === "string" ? obj.transport.trim() : "websocket";
  if (rawTransport !== "websocket" && rawTransport !== "webhook" && rawTransport !== "passive") {
    throw new Error(`[EMA Config Panic] Invalid world.qqbot.transport '${rawTransport}' in ${sourcePath} (expected websocket | webhook | passive)`);
  }
  const dbPath = typeof obj.db_path === "string" && obj.db_path.trim() ? resolveConfigRelativePath(obj.db_path, sourcePath) : path4.join(worldsDir, "qqbot-world.sqlite");
  return {
    dbPath,
    appId: typeof obj.app_id === "string" ? obj.app_id.trim() : "",
    appSecret: typeof obj.app_secret === "string" && obj.app_secret.trim() ? obj.app_secret.trim() : void 0,
    appSecretFile: typeof obj.app_secret_file === "string" && obj.app_secret_file.trim() ? resolveConfigRelativePath(obj.app_secret_file, sourcePath) : void 0,
    transport: rawTransport,
    sandbox: Boolean(obj.sandbox),
    defaultPersona: typeof obj.default_persona === "string" && obj.default_persona.trim() ? obj.default_persona.trim() : void 0,
    personaByOpenId: parseStringRecord(obj.persona_by_openid),
    aliases: parseStringRecord(obj.aliases),
    proactiveDailyLimit: typeof obj.proactive_daily_limit === "number" && Number.isInteger(obj.proactive_daily_limit) && obj.proactive_daily_limit >= 0 ? obj.proactive_daily_limit : void 0,
    observerToken: typeof obj.observer_token === "string" && obj.observer_token.trim() ? obj.observer_token.trim() : void 0,
    observerWsUrl: typeof obj.observer_ws_url === "string" && obj.observer_ws_url.trim() ? obj.observer_ws_url.trim() : void 0,
    observerGroups: Array.isArray(obj.observer_groups) ? obj.observer_groups.map((g) => String(g ?? "").trim()).filter(Boolean) : void 0,
    observerGroupMap: parseStringRecord(obj.observer_group_map),
    observerContextMessages: obj.observer_context_messages === void 0 ? void 0 : typeof obj.observer_context_messages === "number" && Number.isInteger(obj.observer_context_messages) && obj.observer_context_messages >= 0 && obj.observer_context_messages <= MAX_OBSERVER_CONTEXT_MESSAGES ? obj.observer_context_messages : (() => {
      throw new Error(`[EMA Config Panic] Invalid world.qqbot.observer_context_messages in ${sourcePath} (expected integer 0..${MAX_OBSERVER_CONTEXT_MESSAGES})`);
    })()
  };
}
function parseSensesConfig(raw2, sourcePath) {
  if (raw2 === void 0)
    return void 0;
  if (!raw2 || typeof raw2 !== "object" || Array.isArray(raw2)) {
    throw new Error(`[EMA Config Panic] Invalid [senses] section in ${sourcePath}`);
  }
  const obj = raw2;
  let tts;
  if (obj.tts !== void 0) {
    if (!obj.tts || typeof obj.tts !== "object" || Array.isArray(obj.tts)) {
      throw new Error(`[EMA Config Panic] Invalid [senses.tts] section in ${sourcePath}`);
    }
    const rawTts = obj.tts;
    if (rawTts.base_url !== void 0) {
      throw new Error(`[EMA Config Panic] senses.tts.base_url is not permitted in ${sourcePath}; official MiniMax endpoints are pinned.`);
    }
    if (rawTts.provider !== void 0 && typeof rawTts.provider !== "string") {
      throw new Error(`[EMA Config Panic] Invalid senses.tts.provider in ${sourcePath}`);
    }
    const provider = typeof rawTts.provider === "string" && rawTts.provider.trim() ? rawTts.provider.trim().toLowerCase() : "minimax";
    if (provider !== "minimax") {
      throw new Error(`[EMA Config Panic] Unsupported senses.tts.provider '${provider}' in ${sourcePath} (expected minimax)`);
    }
    if (rawTts.speed !== void 0 && typeof rawTts.speed !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.speed must be a number in ${sourcePath}`);
    }
    const speed = rawTts.speed !== void 0 ? rawTts.speed : 1.02;
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) {
      throw new Error(`[EMA Config Panic] Invalid senses.tts.speed in ${sourcePath} (expected 0.5..2.0)`);
    }
    if (rawTts.pitch !== void 0 && typeof rawTts.pitch !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.pitch must be an integer in ${sourcePath}`);
    }
    const pitch = rawTts.pitch !== void 0 ? rawTts.pitch : 0;
    if (!Number.isInteger(pitch) || pitch < -12 || pitch > 12) {
      throw new Error(`[EMA Config Panic] Invalid senses.tts.pitch in ${sourcePath} (expected integer -12..12)`);
    }
    if (rawTts.volume !== void 0 && typeof rawTts.volume !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.volume must be a number in ${sourcePath}`);
    }
    const volume = rawTts.volume !== void 0 ? rawTts.volume : 1;
    if (!Number.isFinite(volume) || volume <= 0 || volume > 10) {
      throw new Error(`[EMA Config Panic] Invalid senses.tts.volume in ${sourcePath} (expected (0, 10])`);
    }
    if (rawTts.max_chars !== void 0 && typeof rawTts.max_chars !== "number") {
      throw new Error(`[EMA Config Panic] senses.tts.max_chars must be an integer in ${sourcePath}`);
    }
    const maxChars = rawTts.max_chars !== void 0 ? rawTts.max_chars : DEFAULT_MINIMAX_TTS_MAX_CHARS;
    if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > 2e3) {
      throw new Error(`[EMA Config Panic] Invalid senses.tts.max_chars in ${sourcePath} (expected integer 1..2000)`);
    }
    if (rawTts.allow_official_tags !== void 0 && typeof rawTts.allow_official_tags !== "boolean") {
      throw new Error(`[EMA Config Panic] senses.tts.allow_official_tags must be a boolean in ${sourcePath}`);
    }
    const allowOfficialTags = rawTts.allow_official_tags !== void 0 ? rawTts.allow_official_tags : true;
    if (rawTts.voice_id !== void 0 && typeof rawTts.voice_id !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.voice_id must be a string in ${sourcePath}`);
    }
    const voiceId = typeof rawTts.voice_id === "string" ? rawTts.voice_id.trim() : "";
    if (voiceId.length > 128) {
      throw new Error(`[EMA Config Panic] senses.tts.voice_id exceeds 128 character limit in ${sourcePath}`);
    }
    let timberWeights;
    if (rawTts.timber_weights !== void 0) {
      if (!Array.isArray(rawTts.timber_weights) || rawTts.timber_weights.length > 4) {
        throw new Error(`[EMA Config Panic] Invalid senses.tts.timber_weights in ${sourcePath} (expected array of 1..4 entries)`);
      }
      timberWeights = rawTts.timber_weights.map((item, idx) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          throw new Error(`[EMA Config Panic] Invalid senses.tts.timber_weights[${idx}] in ${sourcePath}`);
        }
        const entry = item;
        const entryVoiceId = requireNonEmptyString(entry.voice_id, `senses.tts.timber_weights[${idx}].voice_id`, sourcePath);
        if (entryVoiceId.length > 128) {
          throw new Error(`[EMA Config Panic] senses.tts.timber_weights[${idx}].voice_id exceeds 128 chars in ${sourcePath}`);
        }
        if (typeof entry.weight !== "number" || !Number.isInteger(entry.weight) || entry.weight < 1 || entry.weight > 100) {
          throw new Error(`[EMA Config Panic] Invalid senses.tts.timber_weights[${idx}].weight in ${sourcePath} (expected integer 1..100)`);
        }
        return { voiceId: entryVoiceId, weight: entry.weight };
      });
    }
    if (rawTts.api_key !== void 0 && typeof rawTts.api_key !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.api_key must be a string in ${sourcePath}`);
    }
    if (rawTts.api_key_file !== void 0 && typeof rawTts.api_key_file !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.api_key_file must be a string in ${sourcePath}`);
    }
    if (rawTts.model !== void 0 && typeof rawTts.model !== "string") {
      throw new Error(`[EMA Config Panic] senses.tts.model must be a string in ${sourcePath}`);
    }
    tts = {
      provider: "minimax",
      apiKey: typeof rawTts.api_key === "string" && rawTts.api_key.trim() ? rawTts.api_key.trim() : void 0,
      apiKeyFile: typeof rawTts.api_key_file === "string" && rawTts.api_key_file.trim() ? resolveConfigRelativePath(rawTts.api_key_file, sourcePath) : void 0,
      model: typeof rawTts.model === "string" && rawTts.model.trim() ? rawTts.model.trim() : DEFAULT_MINIMAX_TTS_MODEL,
      voiceId,
      ...timberWeights && timberWeights.length > 0 ? { timberWeights } : {},
      speed,
      pitch,
      volume,
      allowOfficialTags,
      maxChars
    };
  }
  let stt;
  if (obj.stt !== void 0) {
    if (!obj.stt || typeof obj.stt !== "object" || Array.isArray(obj.stt)) {
      throw new Error(`[EMA Config Panic] Invalid [senses.stt] section in ${sourcePath}`);
    }
    const rawStt = obj.stt;
    const provider = requireNonEmptyString(rawStt.provider, "senses.stt.provider", sourcePath);
    if (provider !== "openai-compatible") {
      throw new Error(`[EMA Config Panic] Unsupported senses.stt.provider '${provider}' in ${sourcePath} (expected 'openai-compatible')`);
    }
    const rawBaseUrl = requireNonEmptyString(rawStt.base_url, "senses.stt.base_url", sourcePath);
    validateSttEndpointUrl(rawBaseUrl);
    if (rawStt.api_key !== void 0 && typeof rawStt.api_key !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.api_key must be a string in ${sourcePath}`);
    }
    if (rawStt.api_key_file !== void 0 && typeof rawStt.api_key_file !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.api_key_file must be a string in ${sourcePath}`);
    }
    if (rawStt.model !== void 0 && typeof rawStt.model !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.model must be a string in ${sourcePath}`);
    }
    if (rawStt.language !== void 0 && typeof rawStt.language !== "string") {
      throw new Error(`[EMA Config Panic] senses.stt.language must be a string in ${sourcePath}`);
    }
    if (rawStt.timeout_ms !== void 0 && (typeof rawStt.timeout_ms !== "number" || !Number.isInteger(rawStt.timeout_ms) || rawStt.timeout_ms < 2e3 || rawStt.timeout_ms > 6e4)) {
      throw new Error(`[EMA Config Panic] Invalid senses.stt.timeout_ms in ${sourcePath} (expected integer 2000..60000)`);
    }
    if (rawStt.max_duration_sec !== void 0 && (typeof rawStt.max_duration_sec !== "number" || !Number.isInteger(rawStt.max_duration_sec) || rawStt.max_duration_sec < 5 || rawStt.max_duration_sec > 120)) {
      throw new Error(`[EMA Config Panic] Invalid senses.stt.max_duration_sec in ${sourcePath} (expected integer 5..120)`);
    }
    stt = {
      provider: "openai-compatible",
      apiKey: typeof rawStt.api_key === "string" && rawStt.api_key.trim() ? rawStt.api_key.trim() : void 0,
      apiKeyFile: typeof rawStt.api_key_file === "string" && rawStt.api_key_file.trim() ? resolveConfigRelativePath(rawStt.api_key_file, sourcePath) : void 0,
      baseUrl: rawBaseUrl.trim(),
      model: typeof rawStt.model === "string" && rawStt.model.trim() ? rawStt.model.trim() : DEFAULT_STT_MODEL,
      ...typeof rawStt.language === "string" && rawStt.language.trim() ? { language: rawStt.language.trim() } : {},
      ...typeof rawStt.timeout_ms === "number" ? { timeoutMs: rawStt.timeout_ms } : {},
      ...typeof rawStt.max_duration_sec === "number" ? { maxDurationSec: rawStt.max_duration_sec } : {}
    };
  }
  return tts || stt ? { ...tts ? { tts } : {}, ...stt ? { stt } : {} } : void 0;
}
function parseActivitiesConfig(raw2, sourcePath) {
  if (raw2 === void 0)
    return void 0;
  if (!raw2 || typeof raw2 !== "object" || Array.isArray(raw2)) {
    throw new Error(`[EMA Config Panic] Invalid [activities] section in ${sourcePath}`);
  }
  const obj = raw2;
  if (obj.personas === void 0)
    return void 0;
  if (!obj.personas || typeof obj.personas !== "object" || Array.isArray(obj.personas)) {
    throw new Error(`[EMA Config Panic] Invalid [activities.personas] section in ${sourcePath}`);
  }
  const personas = /* @__PURE__ */ Object.create(null);
  for (const [personaId, entryRaw] of Object.entries(obj.personas)) {
    if (!entryRaw || typeof entryRaw !== "object" || Array.isArray(entryRaw)) {
      throw new Error(`[EMA Config Panic] Invalid [activities.personas.${personaId}] in ${sourcePath}`);
    }
    const entry = entryRaw;
    const world = requireNonEmptyString(entry.world, `activities.personas.${personaId}.world`, sourcePath);
    const channelId = requireNonEmptyString(entry.channel_id, `activities.personas.${personaId}.channel_id`, sourcePath);
    if (world === "qqbot" && !channelId.startsWith("qqbot:c2c:") && !channelId.startsWith("qqbot:group:")) {
      throw new Error(`[EMA Config Panic] activities.personas.${personaId}.channel_id for world='qqbot' must start with 'qqbot:c2c:' or 'qqbot:group:' (got '${channelId}') in ${sourcePath}`);
    }
    if (entry.scope !== void 0 && typeof entry.scope !== "string") {
      throw new Error(`[EMA Config Panic] activities.personas.${personaId}.scope must be a string in ${sourcePath}`);
    }
    const scope = typeof entry.scope === "string" && entry.scope.trim() ? entry.scope.trim() : channelId;
    if (entry.label !== void 0 && typeof entry.label !== "string") {
      throw new Error(`[EMA Config Panic] activities.personas.${personaId}.label must be a string in ${sourcePath}`);
    }
    if (entry.min_wake_minutes !== void 0 && (typeof entry.min_wake_minutes !== "number" || !Number.isInteger(entry.min_wake_minutes) || entry.min_wake_minutes < 15 || entry.min_wake_minutes > 1440)) {
      throw new Error(`[EMA Config Panic] Invalid activities.personas.${personaId}.min_wake_minutes in ${sourcePath} (expected integer 15..1440)`);
    }
    if (entry.max_wake_minutes !== void 0 && (typeof entry.max_wake_minutes !== "number" || !Number.isInteger(entry.max_wake_minutes) || entry.max_wake_minutes < 15 || entry.max_wake_minutes > 1440)) {
      throw new Error(`[EMA Config Panic] Invalid activities.personas.${personaId}.max_wake_minutes in ${sourcePath} (expected integer 15..1440)`);
    }
    if (typeof entry.min_wake_minutes === "number" && typeof entry.max_wake_minutes === "number" && entry.max_wake_minutes < entry.min_wake_minutes) {
      throw new Error(`[EMA Config Panic] activities.personas.${personaId}.max_wake_minutes must be >= min_wake_minutes in ${sourcePath}`);
    }
    if (entry.heartbeat_interval_minutes !== void 0 && (typeof entry.heartbeat_interval_minutes !== "number" || !Number.isInteger(entry.heartbeat_interval_minutes) || entry.heartbeat_interval_minutes < 1 || entry.heartbeat_interval_minutes > 1440)) {
      throw new Error(`[EMA Config Panic] Invalid activities.personas.${personaId}.heartbeat_interval_minutes in ${sourcePath} (expected integer 1..1440)`);
    }
    if (entry.allow_route_drift !== void 0 && typeof entry.allow_route_drift !== "boolean") {
      throw new Error(`[EMA Config Panic] activities.personas.${personaId}.allow_route_drift must be a boolean in ${sourcePath}`);
    }
    if (entry.allow_route_drift === true) {
      throw new Error(`[EMA Config Panic] activities.personas.${personaId}.allow_route_drift=true conflicts with pinned route (world/channel_id/scope) in ${sourcePath}`);
    }
    let quietPolicy;
    if (entry.quiet_policy !== void 0) {
      if (!entry.quiet_policy || typeof entry.quiet_policy !== "object" || Array.isArray(entry.quiet_policy)) {
        throw new Error(`[EMA Config Panic] Invalid activities.personas.${personaId}.quiet_policy in ${sourcePath}`);
      }
      const qp = entry.quiet_policy;
      const parsedQp = {};
      if (qp.time_zone !== void 0) {
        parsedQp.timeZone = requireNonEmptyString(qp.time_zone, `activities.personas.${personaId}.quiet_policy.time_zone`, sourcePath);
      }
      if (qp.quiet_hours_start_minute !== void 0) {
        if (typeof qp.quiet_hours_start_minute !== "number" || !Number.isInteger(qp.quiet_hours_start_minute)) {
          throw new Error(`[EMA Config Panic] Invalid quiet_hours_start_minute in ${sourcePath}`);
        }
        parsedQp.quietHoursStartMinute = qp.quiet_hours_start_minute;
      }
      if (qp.quiet_hours_end_minute !== void 0) {
        if (typeof qp.quiet_hours_end_minute !== "number" || !Number.isInteger(qp.quiet_hours_end_minute)) {
          throw new Error(`[EMA Config Panic] Invalid quiet_hours_end_minute in ${sourcePath}`);
        }
        parsedQp.quietHoursEndMinute = qp.quiet_hours_end_minute;
      }
      if (qp.daily_proactive_cap !== void 0) {
        if (typeof qp.daily_proactive_cap !== "number" || !Number.isInteger(qp.daily_proactive_cap)) {
          throw new Error(`[EMA Config Panic] Invalid daily_proactive_cap in ${sourcePath}`);
        }
        parsedQp.dailyProactiveCap = qp.daily_proactive_cap;
      }
      if (qp.min_cooldown_minutes !== void 0) {
        if (typeof qp.min_cooldown_minutes !== "number" || !Number.isInteger(qp.min_cooldown_minutes)) {
          throw new Error(`[EMA Config Panic] Invalid min_cooldown_minutes in ${sourcePath}`);
        }
        parsedQp.minCooldownMinutes = qp.min_cooldown_minutes;
      }
      if (qp.max_consecutive_unanswered !== void 0) {
        if (typeof qp.max_consecutive_unanswered !== "number" || !Number.isInteger(qp.max_consecutive_unanswered)) {
          throw new Error(`[EMA Config Panic] Invalid max_consecutive_unanswered in ${sourcePath}`);
        }
        parsedQp.maxConsecutiveUnanswered = qp.max_consecutive_unanswered;
      }
      if (qp.recent_user_grace_minutes !== void 0) {
        if (typeof qp.recent_user_grace_minutes !== "number" || !Number.isInteger(qp.recent_user_grace_minutes)) {
          throw new Error(`[EMA Config Panic] Invalid recent_user_grace_minutes in ${sourcePath}`);
        }
        parsedQp.recentUserGraceMinutes = qp.recent_user_grace_minutes;
      }
      quietPolicy = parsedQp;
    }
    let interests;
    if (entry.interests !== void 0) {
      if (!entry.interests || typeof entry.interests !== "object" || Array.isArray(entry.interests)) {
        throw new Error(`[EMA Config Panic] Invalid activities.personas.${personaId}.interests in ${sourcePath}`);
      }
      const rawInt = entry.interests;
      const topics = rawInt.topics !== void 0 ? requireStringArray(rawInt.topics, `activities.personas.${personaId}.interests.topics`, sourcePath).filter(Boolean) : [];
      const bilibiliKeywords = rawInt.bilibili_keywords !== void 0 ? requireStringArray(rawInt.bilibili_keywords, `activities.personas.${personaId}.interests.bilibili_keywords`, sourcePath).filter(Boolean) : void 0;
      if (rawInt.bilibili_enabled !== void 0 && typeof rawInt.bilibili_enabled !== "boolean") {
        throw new Error(`[EMA Config Panic] activities.personas.${personaId}.interests.bilibili_enabled must be boolean in ${sourcePath}`);
      }
      if (rawInt.hn_enabled !== void 0 && typeof rawInt.hn_enabled !== "boolean") {
        throw new Error(`[EMA Config Panic] activities.personas.${personaId}.interests.hn_enabled must be boolean in ${sourcePath}`);
      }
      if (rawInt.max_items_per_browse !== void 0 && (typeof rawInt.max_items_per_browse !== "number" || !Number.isInteger(rawInt.max_items_per_browse) || rawInt.max_items_per_browse < 1 || rawInt.max_items_per_browse > 10)) {
        throw new Error(`[EMA Config Panic] Invalid max_items_per_browse in ${sourcePath} (expected integer 1..10)`);
      }
      let rssFeeds;
      if (rawInt.rss_feeds !== void 0) {
        const rawFeeds = requireStringArray(rawInt.rss_feeds, `activities.personas.${personaId}.interests.rss_feeds`, sourcePath).filter(Boolean);
        rssFeeds = rawFeeds.map((u) => validatePublicHttpsFeedUrl(u));
      }
      interests = {
        topics,
        ...rawInt.bilibili_enabled !== void 0 ? { bilibiliEnabled: rawInt.bilibili_enabled } : {},
        ...bilibiliKeywords ? { bilibiliKeywords } : {},
        ...rawInt.hn_enabled !== void 0 ? { hnEnabled: rawInt.hn_enabled } : {},
        ...rssFeeds ? { rssFeeds } : {},
        ...typeof rawInt.max_items_per_browse === "number" ? { maxItemsPerBrowse: rawInt.max_items_per_browse } : {}
      };
    }
    personas[personaId] = {
      world,
      channelId,
      scope,
      ...typeof entry.label === "string" && entry.label.trim() ? { label: entry.label.trim() } : {},
      ...typeof entry.min_wake_minutes === "number" ? { minWakeMinutes: entry.min_wake_minutes } : {},
      ...typeof entry.max_wake_minutes === "number" ? { maxWakeMinutes: entry.max_wake_minutes } : {},
      ...typeof entry.heartbeat_interval_minutes === "number" ? { heartbeatIntervalMinutes: entry.heartbeat_interval_minutes } : {},
      allowRouteDrift: false,
      ...quietPolicy ? { quietPolicy } : {},
      ...interests ? { interests } : {}
    };
  }
  return Object.keys(personas).length > 0 ? { personas } : void 0;
}
function ensureEmaGlobalConfig(options = {}) {
  const dataRoot = path4.resolve(options.dataRoot ?? path4.join(os.homedir(), ".penguin", "data"));
  const projectId = options.projectId?.trim() || DEFAULT_PENGUIN_PROJECT_ID;
  const emaRoot = path4.resolve(options.emaDataDir ?? resolveEmaPluginDataDir(dataRoot, projectId));
  const configPath = path4.resolve(options.configPath ?? path4.join(emaRoot, "config.toml"));
  if (!fs4.existsSync(configPath)) {
    const appDataDir = path4.resolve(options.appDataDir ?? path4.join(dataRoot, "projects", projectId));
    const personasDir = path4.resolve(options.personasDir ?? path4.join(emaRoot, "personas"));
    const worldsDir = path4.join(emaRoot, "worlds");
    const port = options.worldPort ?? 17480;
    fs4.mkdirSync(path4.dirname(configPath), { recursive: true, mode: 448 });
    fs4.mkdirSync(personasDir, { recursive: true, mode: 448 });
    fs4.mkdirSync(worldsDir, { recursive: true, mode: 448 });
    const initialDoc = {
      app_data_dir: appDataDir,
      personas_dir: personasDir,
      world: {
        host: "127.0.0.1",
        port,
        url: `http://127.0.0.1:${port}`,
        data_dir: worldsDir,
        installed_by_persona: {},
        web: {
          db_path: path4.join(worldsDir, "web-world.sqlite"),
          initial_sessions: ["default"]
        },
        qqbot: {
          db_path: path4.join(worldsDir, "qqbot-world.sqlite"),
          app_id: "",
          transport: "websocket",
          sandbox: false
        },
        bilibili: {
          db_path: path4.join(worldsDir, "bilibili-world.sqlite"),
          rooms: [],
          video_targets: [],
          dm_targets: []
        },
        channel: {
          db_path: path4.join(worldsDir, "channel-world.sqlite"),
          channels: []
        }
      }
    };
    fs4.writeFileSync(configPath, stringify(initialDoc), "utf8");
  }
  const loaded = loadEmaGlobalConfig(configPath);
  fs4.mkdirSync(loaded.personasDir, { recursive: true });
  fs4.mkdirSync(loaded.world.dataDir, { recursive: true });
  return loaded;
}
function loadEmaGlobalConfig(configPath = DEFAULT_GLOBAL_CONFIG_PATH) {
  const resolvedPath = path4.resolve(configPath);
  if (!fs4.existsSync(resolvedPath)) {
    throw new Error(`[EMA Config Panic] Global config.toml not found at: ${resolvedPath}`);
  }
  const rawText = fs4.readFileSync(resolvedPath, "utf8");
  return loadEmaGlobalConfigFromText(rawText, resolvedPath);
}
function loadEmaGlobalConfigFromText(rawText, configPath = DEFAULT_GLOBAL_CONFIG_PATH) {
  const resolvedPath = path4.resolve(configPath);
  const parsed = parse(rawText);
  const appDataDir = requireNonEmptyString(parsed.app_data_dir, "app_data_dir", resolvedPath);
  const personasDir = requireNonEmptyString(parsed.personas_dir, "personas_dir", resolvedPath);
  const world = parsed.world;
  if (!world || typeof world !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world] section in ${resolvedPath}`);
  }
  const host = requireNonEmptyString(world.host, "world.host", resolvedPath);
  const port = requirePositiveInt(world.port, "world.port", resolvedPath);
  const url = requireNonEmptyString(world.url, "world.url", resolvedPath).replace(/\/$/, "");
  const dataDir = requireNonEmptyString(world.data_dir, "world.data_dir", resolvedPath);
  if (!world.web || typeof world.web !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world.web] section in ${resolvedPath}`);
  }
  if (!world.bilibili || typeof world.bilibili !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world.bilibili] section in ${resolvedPath}`);
  }
  if (!world.channel || typeof world.channel !== "object") {
    throw new Error(`[EMA Config Panic] Missing [world.channel] section in ${resolvedPath}`);
  }
  const customDbPaths = /* @__PURE__ */ Object.create(null);
  for (const [key, section] of Object.entries(world)) {
    if (section && typeof section === "object" && !Array.isArray(section) && typeof section.db_path === "string" && section.db_path.trim()) {
      customDbPaths[key] = resolveConfigRelativePath(section.db_path, resolvedPath);
    }
  }
  const senses = parseSensesConfig(parsed.senses, resolvedPath);
  const activities = parseActivitiesConfig(parsed.activities, resolvedPath);
  const budget = parseBudgetConfig(parsed.budget);
  const bindings = parseStringRecord(world.bindings);
  return {
    configPath: resolvedPath,
    appDataDir,
    personasDir,
    world: {
      host,
      port,
      url,
      dataDir,
      web: {
        dbPath: resolveConfigRelativePath(requireNonEmptyString(world.web.db_path, "world.web.db_path", resolvedPath), resolvedPath),
        initialSessions: requireStringArray(world.web.initial_sessions, "world.web.initial_sessions", resolvedPath)
      },
      qqbot: parseQQBotConfig(world.qqbot, dataDir, resolvedPath),
      bilibili: {
        dbPath: resolveConfigRelativePath(requireNonEmptyString(world.bilibili.db_path, "world.bilibili.db_path", resolvedPath), resolvedPath),
        rooms: requireStringArray(world.bilibili.rooms, "world.bilibili.rooms", resolvedPath),
        videoTargets: requireStringArray(world.bilibili.video_targets, "world.bilibili.video_targets", resolvedPath),
        dmTargets: requireStringArray(world.bilibili.dm_targets, "world.bilibili.dm_targets", resolvedPath)
      },
      channel: {
        dbPath: resolveConfigRelativePath(requireNonEmptyString(world.channel.db_path, "world.channel.db_path", resolvedPath), resolvedPath),
        channels: requireStringArray(world.channel.channels, "world.channel.channels", resolvedPath)
      },
      customDbPaths,
      ...bindings ? { bindings } : {}
    },
    ...senses ? { senses } : {},
    ...activities ? { activities } : {},
    ...budget ? { budget } : {},
    ...parsed.sandbox && typeof parsed.sandbox === "object" ? {
      sandbox: {
        owner: requireNonEmptyString(parsed.sandbox.owner, "sandbox.owner", resolvedPath),
        allowedBins: requireStringArray(parsed.sandbox.allowed_bins, "sandbox.allowed_bins", resolvedPath),
        ...Array.isArray(parsed.sandbox.ro_paths) ? {
          roPaths: requireStringArray(parsed.sandbox.ro_paths, "sandbox.ro_paths", resolvedPath)
        } : {},
        ...Array.isArray(parsed.sandbox.ema_agents) ? {
          emaAgents: requireStringArray(parsed.sandbox.ema_agents, "sandbox.ema_agents", resolvedPath)
        } : {}
      }
    } : {}
  };
}

// ../ema/dist/world-server.js
import path5 from "node:path";
function resolveEffectiveWorldConfigPath(options = {}) {
  if (options.configPath) {
    return path5.resolve(options.configPath);
  }
  const explicitRoot = options.dataRoot || process.env.PENGUIN_HOME;
  if (explicitRoot) {
    return path5.join(resolveEmaPluginDataDir(explicitRoot, options.projectId), "config.toml");
  }
  return void 0;
}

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

// src/observer.ts
var QQBOT_OFFICIAL_FACE_LIMIT_WARNING = "\u672A\u68C0\u6D4B\u5230 SnowLuma / OneBot \u8868\u60C5\u89C2\u5BDF\u8005 Push \u76D1\u542C\u5668\uFF1A\u53D7\u817E\u8BAF QQ \u5B98\u65B9 Bot \u534F\u8BAE\u9650\u5236\uFF0C\u5546\u57CE\u5927\u8868\u60C5\uFF08faceType=4\uFF09\u4EC5\u4E0B\u53D1\u6587\u5B57\u6807\u7B7E\uFF08\u5982 [\u5446]\uFF09\u800C\u4E0D\u542B\u56FE\u7247\u94FE\u63A5\uFF0C\u65E0\u6CD5\u76F4\u63A5\u770B\u5230\u8868\u60C5\u753B\u9762\u3002\u8BF7\u5C06 SnowLuma / OneBot HTTP \u4E0A\u62A5\u6307\u5411 POST /world/qqbot/observer/push\u3002";
var QQBOT_OBSERVER_WAITING_NOTE = "\u5DF2\u914D\u7F6E\u8868\u60C5\u89C2\u5BDF\u8005 Token\uFF0C\u7B49\u5F85 SnowLuma / OneBot \u63A8\u9001\u9996\u6761\u4E8B\u4EF6\u81F3 POST /world/qqbot/observer/push\u3002";
function extractOfficialMarketFaceLabels(rawContent) {
  if (!rawContent || !rawContent.includes("<faceType=4")) return [];
  const labels = [];
  const re = /<faceType=4\b[^>]*>/g;
  for (const match2 of rawContent.matchAll(re)) {
    const tag = match2[0];
    const extMatch = /ext=["']([^"']+)["']/.exec(tag);
    if (!extMatch?.[1]) continue;
    try {
      const decoded = Buffer.from(extMatch[1], "base64").toString("utf-8");
      const parsed = JSON.parse(decoded);
      if (typeof parsed?.text === "string" && parsed.text.trim()) {
        labels.push(normalizeFaceSummary(parsed.text));
      }
    } catch {
    }
  }
  return labels;
}
function normalizeFaceSummary(raw2) {
  const trimmed = raw2.trim();
  if (!trimmed) return "[\u8868\u60C5]";
  return trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed : `[${trimmed}]`;
}
function buildMarketFaceCdnUrl(emojiId) {
  const clean = emojiId.trim().toLowerCase();
  if (!/^[a-f0-9]{16,64}$/.test(clean)) return null;
  return `https://gxh.vip.qq.com/club/item/parcel/item/${clean.slice(0, 2)}/${clean}/200x200.png`;
}
function normalizeUrl(raw2) {
  if (typeof raw2 !== "string") return void 0;
  const trimmed = raw2.trim();
  if (!trimmed) return void 0;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  return void 0;
}
function unescapeCqParam(v) {
  return v.replace(/&#44;/g, ",").replace(/&#91;/g, "[").replace(/&#93;/g, "]").replace(/&amp;/g, "&");
}
function parseCqParams(paramStr) {
  const out = {};
  for (const part of paramStr.split(",")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = unescapeCqParam(part.slice(eq + 1).trim());
    if (k) out[k] = v;
  }
  return out;
}
function extractFromCqString(rawMessage, meta) {
  const out = [];
  const cqRe = /\[CQ:(mface|image|face),([^\]]+)\]/g;
  for (const match2 of rawMessage.matchAll(cqRe)) {
    const cqType = match2[1];
    const params = parseCqParams(match2[2]);
    if (cqType === "mface") {
      const emojiId = params.emoji_id || params.id;
      const url = normalizeUrl(params.url) || (emojiId ? buildMarketFaceCdnUrl(emojiId) ?? void 0 : void 0);
      if (!url) continue;
      out.push({
        ...meta,
        kind: "mface",
        summary: normalizeFaceSummary(params.summary || params.text || "[\u8868\u60C5]"),
        url,
        packageId: params.emoji_package_id || params.package_id || void 0,
        emojiId: emojiId || void 0
      });
    } else if (cqType === "image") {
      const url = normalizeUrl(params.url);
      if (!url) continue;
      const summary = params.summary || params.file || "[\u56FE\u7247]";
      out.push({
        ...meta,
        kind: params.sub_type === "1" || params.subType === "1" ? "sticker" : "image",
        summary: normalizeFaceSummary(summary),
        url
      });
    } else if (cqType === "face") {
      const url = normalizeUrl(params.url);
      if (!url) continue;
      out.push({
        ...meta,
        kind: "face",
        summary: normalizeFaceSummary(params.summary || params.text || `QQ\u8868\u60C5#${params.id || ""}`),
        url,
        emojiId: params.id || void 0
      });
    }
  }
  return out;
}
function extractFromOneBotSegments(segments, meta) {
  const out = [];
  for (const seg of segments) {
    if (!seg || typeof seg !== "object") continue;
    const obj = seg;
    const segType = typeof obj.type === "string" ? obj.type : "";
    const data = obj.data && typeof obj.data === "object" ? obj.data : {};
    if (segType === "mface") {
      const emojiId = typeof data.emoji_id === "string" ? data.emoji_id : typeof data.id === "string" ? data.id : void 0;
      const url = normalizeUrl(data.url) || (emojiId ? buildMarketFaceCdnUrl(emojiId) ?? void 0 : void 0);
      if (!url) continue;
      const summaryRaw = typeof data.summary === "string" ? data.summary : typeof data.text === "string" ? data.text : "[\u8868\u60C5]";
      const pkgId = data.emoji_package_id !== void 0 ? String(data.emoji_package_id) : data.package_id !== void 0 ? String(data.package_id) : void 0;
      out.push({
        ...meta,
        kind: "mface",
        summary: normalizeFaceSummary(summaryRaw),
        url,
        packageId: pkgId,
        emojiId
      });
    } else if (segType === "image") {
      const url = normalizeUrl(data.url);
      if (!url) continue;
      const summaryRaw = typeof data.summary === "string" && data.summary.trim() ? data.summary : typeof data.file === "string" && data.file.trim() ? data.file : "[\u56FE\u7247]";
      const isSticker = String(data.sub_type ?? data.subType ?? "") === "1" || summaryRaw.includes("\u52A8\u753B\u8868\u60C5");
      out.push({
        ...meta,
        kind: isSticker ? "sticker" : "image",
        summary: normalizeFaceSummary(summaryRaw),
        url
      });
    } else if (segType === "face") {
      const url = normalizeUrl(data.url);
      if (!url) continue;
      const faceId = data.id !== void 0 ? String(data.id) : void 0;
      const summaryRaw = typeof data.summary === "string" ? data.summary : typeof data.text === "string" ? data.text : faceId ? `QQ\u8868\u60C5#${faceId}` : "[\u8868\u60C5]";
      out.push({
        ...meta,
        kind: "face",
        summary: normalizeFaceSummary(summaryRaw),
        url,
        emojiId: faceId
      });
    }
  }
  return out;
}
function extractObserverFacesFromPushPayload(body, nowMs = Date.now()) {
  if (!body || typeof body !== "object") return [];
  const obj = body;
  if (obj.post_type === "message" || obj.post_type === "message_sent") {
    const rawTime = typeof obj.time === "number" && Number.isFinite(obj.time) ? obj.time : void 0;
    const eventTime = rawTime !== void 0 ? rawTime < 1e12 ? Math.round(rawTime * 1e3) : Math.round(rawTime) : nowMs;
    const groupId = obj.group_id !== void 0 && obj.group_id !== null ? String(obj.group_id) : void 0;
    const userId = obj.user_id !== void 0 && obj.user_id !== null ? String(obj.user_id) : void 0;
    const sourceMsgId = obj.message_id !== void 0 && obj.message_id !== null ? String(obj.message_id) : void 0;
    const channelId = typeof obj.channelId === "string" && obj.channelId.trim() ? obj.channelId.trim() : void 0;
    const meta = { channelId, groupId, userId, sourceMsgId, eventTime };
    if (Array.isArray(obj.message)) {
      return extractFromOneBotSegments(obj.message, meta);
    }
    if (typeof obj.message === "string") {
      return extractFromCqString(obj.message, meta);
    }
    if (typeof obj.raw_message === "string") {
      return extractFromCqString(obj.raw_message, meta);
    }
    return [];
  }
  const items = Array.isArray(obj.faces) ? obj.faces : [obj];
  const out = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const rec = item;
    const emojiId = typeof rec.emojiId === "string" ? rec.emojiId : typeof rec.emoji_id === "string" ? rec.emoji_id : void 0;
    const url = normalizeUrl(rec.url) || (emojiId ? buildMarketFaceCdnUrl(emojiId) ?? void 0 : void 0);
    if (!url) continue;
    const rawKind = typeof rec.kind === "string" ? rec.kind : "mface";
    const kind = rawKind === "mface" || rawKind === "face" || rawKind === "image" || rawKind === "sticker" ? rawKind : "mface";
    const rawTs = typeof rec.timestamp === "number" && Number.isFinite(rec.timestamp) ? rec.timestamp : typeof rec.eventTime === "number" && Number.isFinite(rec.eventTime) ? rec.eventTime : nowMs;
    const eventTime = rawTs < 1e12 ? Math.round(rawTs * 1e3) : Math.round(rawTs);
    out.push({
      channelId: typeof rec.channelId === "string" && rec.channelId.trim() ? rec.channelId.trim() : void 0,
      groupId: rec.groupId !== void 0 ? String(rec.groupId) : rec.group_id !== void 0 ? String(rec.group_id) : void 0,
      userId: rec.userId !== void 0 ? String(rec.userId) : rec.user_id !== void 0 ? String(rec.user_id) : void 0,
      kind,
      summary: normalizeFaceSummary(
        typeof rec.summary === "string" ? rec.summary : typeof rec.text === "string" ? rec.text : "[\u8868\u60C5]"
      ),
      url,
      packageId: rec.packageId !== void 0 ? String(rec.packageId) : rec.package_id !== void 0 ? String(rec.package_id) : void 0,
      emojiId,
      sourceMsgId: rec.sourceMsgId !== void 0 ? String(rec.sourceMsgId) : rec.message_id !== void 0 ? String(rec.message_id) : void 0,
      eventTime
    });
  }
  return out;
}
var OBSERVER_CONTEXT_MAX_GROUPS = 64;
var OBSERVER_CONTEXT_MAX_MESSAGES_PER_GROUP = 25;
var OBSERVER_CONTEXT_TTL_MS = 60 * 60 * 1e3;
var OBSERVER_CONTEXT_MAX_TEXT_CHARS = 240;
var OBSERVER_CONTEXT_MAX_ID_CHARS = 64;
var OBSERVER_CONTEXT_MAX_SEGMENTS = 32;
var OBSERVER_CONTEXT_MAX_FUTURE_SKEW_MS = 6e4;
function coerceBoundedScalarId(raw2, maxChars = OBSERVER_CONTEXT_MAX_ID_CHARS) {
  if (typeof raw2 !== "string" && typeof raw2 !== "number") return null;
  if (typeof raw2 === "number" && !Number.isFinite(raw2)) return null;
  const trimmed = String(raw2).trim();
  if (!trimmed || trimmed.length > maxChars || /[\x00-\x1f\s]/.test(trimmed)) return null;
  return trimmed;
}
function sanitizeObserverText(raw2, maxChars) {
  const cleaned = raw2.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uFFFE\uFFFF]/g, " ").replace(/\s+/g, " ").trim();
  const chars = Array.from(cleaned);
  return chars.length > maxChars ? `${chars.slice(0, maxChars).join("")}...` : cleaned;
}
function summarizeOneBotSegmentsToText(segments) {
  const parts = [];
  let charBudget = OBSERVER_CONTEXT_MAX_TEXT_CHARS + 32;
  const maxSegs = Math.min(segments.length, OBSERVER_CONTEXT_MAX_SEGMENTS);
  for (let i = 0; i < maxSegs && charBudget > 0; i++) {
    const seg = segments[i];
    if (!seg || typeof seg !== "object") continue;
    const obj = seg;
    const type = typeof obj.type === "string" ? obj.type : "";
    const data = obj.data && typeof obj.data === "object" ? obj.data : {};
    let piece = "";
    if (type === "text") {
      if (typeof data.text === "string" && data.text.trim()) {
        piece = data.text.slice(0, charBudget).trim();
      }
    } else if (type === "at") {
      const target = typeof data.name === "string" && data.name.trim() ? data.name.slice(0, 40).trim() : coerceBoundedScalarId(data.qq, 32) ?? "";
      if (target) piece = `@${target}`;
    } else if (type === "mface" || type === "face") {
      const summary = typeof data.summary === "string" ? data.summary.slice(0, 40) : typeof data.text === "string" ? data.text.slice(0, 40) : "[\u8868\u60C5]";
      piece = normalizeFaceSummary(summary);
    } else if (type === "image") {
      piece = typeof data.summary === "string" && data.summary.trim() ? normalizeFaceSummary(data.summary.slice(0, 40)) : "[\u56FE\u7247]";
    } else if (type === "record") {
      piece = "[\u8BED\u97F3]";
    } else if (type === "video") {
      piece = "[\u89C6\u9891]";
    } else if (type === "reply") {
      piece = "[\u56DE\u590D]";
    }
    if (piece) {
      parts.push(piece);
      charBudget -= piece.length + 1;
    }
  }
  return parts.join(" ").trim();
}
function summarizeCqStringToText(raw2) {
  const bounded = raw2.slice(0, OBSERVER_CONTEXT_MAX_TEXT_CHARS * 6);
  const replaced = bounded.replace(/\[CQ:([a-zA-Z0-9_-]+)(?:,([^\]]*))?\]/g, (_m, type, paramStr) => {
    const params = paramStr ? parseCqParams(paramStr.slice(0, 512)) : {};
    if (type === "at") {
      return params.name ? `@${params.name.slice(0, 40)}` : params.qq ? `@${params.qq.slice(0, 32)}` : "@\u67D0\u4EBA";
    }
    if (type === "mface" || type === "face") {
      return normalizeFaceSummary((params.summary || params.text || "[\u8868\u60C5]").slice(0, 40));
    }
    if (type === "image") {
      return params.summary ? normalizeFaceSummary(params.summary.slice(0, 40)) : "[\u56FE\u7247]";
    }
    if (type === "record") return "[\u8BED\u97F3]";
    if (type === "video") return "[\u89C6\u9891]";
    if (type === "reply") return "[\u56DE\u590D]";
    return "";
  });
  return unescapeCqParam(replaced).trim();
}
function extractObserverGroupMessageFromPushPayload(body, nowMs = Date.now()) {
  if (!body || typeof body !== "object") return null;
  const obj = body;
  if (obj.post_type !== "message") return null;
  const groupId = coerceBoundedScalarId(obj.group_id);
  if (!groupId) return null;
  if (obj.message_type !== void 0 && obj.message_type !== "group") return null;
  const userId = coerceBoundedScalarId(obj.user_id);
  const selfId = coerceBoundedScalarId(obj.self_id);
  if (!userId || selfId && userId === selfId) return null;
  const rawTime = typeof obj.time === "number" && Number.isFinite(obj.time) ? obj.time : void 0;
  const parsedEventTime = rawTime !== void 0 ? rawTime < 1e12 ? Math.round(rawTime * 1e3) : Math.round(rawTime) : nowMs;
  const eventTime = Math.min(
    nowMs + OBSERVER_CONTEXT_MAX_FUTURE_SKEW_MS,
    Math.max(nowMs - OBSERVER_CONTEXT_TTL_MS, parsedEventTime)
  );
  const messageId = coerceBoundedScalarId(obj.message_id) ?? `obs_${groupId.slice(0, 16)}_${eventTime}_${userId.slice(0, 16)}`;
  const senderObj = obj.sender && typeof obj.sender === "object" ? obj.sender : {};
  const rawSenderName = typeof senderObj.card === "string" && senderObj.card.trim() || typeof senderObj.nickname === "string" && senderObj.nickname.trim() || userId;
  const senderName = sanitizeObserverText(rawSenderName, 40) || userId;
  let text = "";
  if (Array.isArray(obj.message)) {
    text = summarizeOneBotSegmentsToText(obj.message);
  } else if (typeof obj.message === "string") {
    text = summarizeCqStringToText(obj.message);
  } else if (typeof obj.raw_message === "string") {
    text = summarizeCqStringToText(obj.raw_message);
  }
  const safeText = sanitizeObserverText(text, OBSERVER_CONTEXT_MAX_TEXT_CHARS);
  if (!safeText) return null;
  return {
    groupId,
    messageId,
    userId,
    senderName,
    text: safeText,
    eventTime,
    receivedAt: nowMs
  };
}
var ObserverGroupContextBuffer = class {
  groups = /* @__PURE__ */ new Map();
  maxGroups;
  maxPerGroup;
  ttlMs;
  constructor(options) {
    this.maxGroups = options?.maxGroups ?? OBSERVER_CONTEXT_MAX_GROUPS;
    this.maxPerGroup = options?.maxPerGroup ?? OBSERVER_CONTEXT_MAX_MESSAGES_PER_GROUP;
    this.ttlMs = options?.ttlMs ?? OBSERVER_CONTEXT_TTL_MS;
  }
  pruneGroup(groupId, nowMs) {
    const list = this.groups.get(groupId);
    if (!list) return [];
    const cutoff = nowMs - this.ttlMs;
    const kept = list.filter((m) => m.receivedAt >= cutoff && m.eventTime >= cutoff);
    if (kept.length === 0) {
      this.groups.delete(groupId);
      return [];
    }
    this.groups.set(groupId, kept);
    return kept;
  }
  clear() {
    this.groups.clear();
  }
  record(msg, nowMs = Date.now()) {
    if (!msg.groupId || !msg.text) return false;
    if (msg.groupId.length > OBSERVER_CONTEXT_MAX_ID_CHARS || msg.messageId.length > OBSERVER_CONTEXT_MAX_ID_CHARS) {
      return false;
    }
    const receivedAt = Number.isFinite(msg.receivedAt) ? Math.min(msg.receivedAt, nowMs) : nowMs;
    if (receivedAt < nowMs - this.ttlMs) return false;
    const clampedEventTime = Math.min(
      nowMs + OBSERVER_CONTEXT_MAX_FUTURE_SKEW_MS,
      Math.max(nowMs - this.ttlMs, msg.eventTime)
    );
    const normalized = {
      ...msg,
      eventTime: clampedEventTime,
      receivedAt
    };
    let list = this.pruneGroup(normalized.groupId, nowMs);
    if (!this.groups.has(normalized.groupId)) {
      if (this.groups.size >= this.maxGroups) {
        const oldestKey = this.groups.keys().next().value;
        if (oldestKey !== void 0) this.groups.delete(oldestKey);
      }
      list = [];
      this.groups.set(normalized.groupId, list);
    }
    if (list.some((existing) => existing.messageId === normalized.messageId)) {
      return false;
    }
    list.push(normalized);
    list.sort((a, b) => a.eventTime - b.eventTime);
    if (list.length > this.maxPerGroup) {
      list.splice(0, list.length - this.maxPerGroup);
    }
    this.groups.delete(normalized.groupId);
    this.groups.set(normalized.groupId, list);
    return true;
  }
  listGroupIds(nowMs = Date.now()) {
    const active = [];
    for (const gid of [...this.groups.keys()]) {
      if (this.pruneGroup(gid, nowMs).length > 0) {
        active.push(gid);
      }
    }
    return active;
  }
  getRecent(options) {
    const nowMs = options.nowMs ?? Date.now();
    const limit = Math.max(0, Math.min(this.maxPerGroup, options.limit ?? 6));
    if (limit === 0) return [];
    let list = this.pruneGroup(options.groupId, nowMs);
    if (typeof options.beforeMs === "number") {
      list = list.filter((m) => m.eventTime <= options.beforeMs);
    }
    const excludeNorm = options.excludeText?.trim();
    if (excludeNorm) {
      list = list.filter((m, idx) => {
        if (idx !== list.length - 1) return true;
        const mNorm = m.text.replace(/@\S+\s*/g, "").trim();
        const curNorm = excludeNorm.replace(/@\S+\s*/g, "").trim();
        return !(curNorm && mNorm === curNorm && Math.abs((options.beforeMs ?? nowMs) - m.eventTime) <= 15e3);
      });
    }
    return list.slice(-limit);
  }
  getStats(nowMs = Date.now()) {
    const groups = this.listGroupIds(nowMs);
    let messageCount = 0;
    for (const gid of groups) {
      messageCount += this.groups.get(gid)?.length ?? 0;
    }
    return { groupCount: groups.length, messageCount, groups };
  }
};

// src/observer-ws.ts
import crypto3 from "node:crypto";
var WS_MAGIC_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
function encodeServerFrame(opcode, payload) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 128 | opcode & 15;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 128 | opcode & 15;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 128 | opcode & 15;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}
var MAX_WS_MESSAGE_BYTES = 16 * 1024 * 1024;
var MAX_WS_FRAGMENTS = 256;
var MAX_WS_ASSEMBLY_MS = 1e4;
var Rfc6455ServerSocket = class {
  constructor(socket, initialHead, handlers) {
    this.socket = socket;
    this.handlers = handlers;
    if (initialHead && initialHead.length > 0) {
      this.onData(initialHead);
    }
    this.socket.on("data", (chunk) => this.onData(chunk));
    this.socket.on("close", () => this.handleClose());
    this.socket.on("end", () => this.handleClose());
    this.socket.on("error", () => this.handleClose());
  }
  socket;
  handlers;
  buffer = Buffer.alloc(0);
  fragChunks = [];
  fragBytes = 0;
  fragStartedAtMs = null;
  closed = false;
  send(text) {
    if (this.closed || this.socket.destroyed) return;
    const frame = encodeServerFrame(1, Buffer.from(text, "utf8"));
    this.socket.write(frame);
  }
  close(code = 1e3, reason = "") {
    if (this.closed) return;
    this.closed = true;
    try {
      const reasonBuf = Buffer.from(reason, "utf8");
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      if (!this.socket.destroyed) {
        this.socket.write(encodeServerFrame(8, payload));
        this.socket.end();
      }
    } catch {
    }
    this.handlers.onClose();
  }
  handleClose() {
    if (this.closed) return;
    this.closed = true;
    this.buffer = Buffer.alloc(0);
    this.fragChunks = [];
    this.fragBytes = 0;
    this.fragStartedAtMs = null;
    this.handlers.onClose();
  }
  onData(chunk) {
    if (this.closed) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > 16 * 1024 * 1024) {
      this.close(1009, "Frame too large");
      return;
    }
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 128) !== 0;
      const opcode = b0 & 15;
      const masked = (b1 & 128) !== 0;
      let payloadLen = b1 & 127;
      let offset = 2;
      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(16 * 1024 * 1024)) {
          this.close(1009, "Frame too large");
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      const frameLen = offset + maskLen + payloadLen;
      if (this.buffer.length < frameLen) return;
      let payload = Buffer.allocUnsafe(payloadLen);
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const raw2 = this.buffer.subarray(offset + 4, frameLen);
        for (let i = 0; i < payloadLen; i++) {
          payload[i] = raw2[i] ^ mask[i & 3];
        }
      } else {
        this.buffer.copy(payload, 0, offset, frameLen);
      }
      this.buffer = this.buffer.subarray(frameLen);
      if (opcode === 8) {
        this.close(1e3);
        return;
      }
      if (opcode === 9) {
        if (!this.socket.destroyed) {
          this.socket.write(encodeServerFrame(10, payload));
        }
        continue;
      }
      if (opcode === 10) {
        continue;
      }
      if (opcode === 1 || opcode === 0) {
        if (opcode === 0 && this.fragChunks.length === 0) {
          this.close(1002, "Unexpected continuation frame");
          return;
        }
        if (opcode === 1 && this.fragChunks.length > 0) {
          this.close(1002, "Interleaved text frame during fragmentation");
          return;
        }
        const now = Date.now();
        if (this.fragChunks.length === 0) {
          this.fragStartedAtMs = now;
        } else if (this.fragStartedAtMs !== null && now - this.fragStartedAtMs > MAX_WS_ASSEMBLY_MS) {
          this.close(1008, "Fragment assembly timeout");
          return;
        }
        if (this.fragChunks.length + 1 > MAX_WS_FRAGMENTS) {
          this.close(1009, "Too many fragments");
          return;
        }
        this.fragBytes += payload.length;
        if (this.fragBytes > MAX_WS_MESSAGE_BYTES) {
          this.fragChunks = [];
          this.fragBytes = 0;
          this.fragStartedAtMs = null;
          this.close(1009, "Message too large");
          return;
        }
        this.fragChunks.push(payload);
        if (fin) {
          const full = this.fragChunks.length === 1 ? this.fragChunks[0] : Buffer.concat(this.fragChunks, this.fragBytes);
          this.fragChunks = [];
          this.fragBytes = 0;
          this.fragStartedAtMs = null;
          this.handlers.onMessage(full.toString("utf8"));
        }
      }
    }
  }
};
var OneBotWsObserver = class {
  wsUrl;
  accessToken;
  onEvent;
  onError;
  webSocketFactory;
  activeSocket = null;
  mode = "disconnected";
  forwardReconnectTimer = null;
  forwardConnectTimer = null;
  hadReverseConnection = false;
  reconnectAttempt = 0;
  disposed = false;
  rpcSeq = 0;
  pendingRpcs = /* @__PURE__ */ new Map();
  observedGroups = /* @__PURE__ */ new Set();
  eventsReceived = 0;
  rpcCalls = 0;
  lastConnectedAt = null;
  disconnectedSinceMs = null;
  consecutiveFailures = 0;
  lastEventAt = null;
  lastError = null;
  constructor(options) {
    this.wsUrl = options.wsUrl?.trim() || void 0;
    this.accessToken = options.accessToken?.trim() || void 0;
    this.onEvent = options.onEvent;
    this.onError = options.onError;
    this.webSocketFactory = options.webSocketFactory;
    for (const gid of options.knownGroups ?? []) {
      const clean = gid.trim();
      if (clean) this.observedGroups.add(clean);
    }
  }
  get isConnected() {
    return this.activeSocket !== null;
  }
  getStatus(nowMs = Date.now()) {
    const connected = this.activeSocket !== null;
    const disconnectedDurationMs = !connected && this.disconnectedSinceMs !== null ? Math.max(0, nowMs - this.disconnectedSinceMs) : 0;
    let health = "ok";
    const expectsConnection = Boolean(this.wsUrl) || this.hadReverseConnection;
    if (expectsConnection && !connected) {
      if (disconnectedDurationMs >= 12e4 || this.consecutiveFailures >= 5) {
        health = "critical";
      } else if (disconnectedDurationMs >= 3e4 || this.consecutiveFailures >= 2) {
        health = "warning";
      }
    }
    return {
      connected,
      mode: this.mode,
      wsUrl: this.wsUrl ? this.wsUrl.replace(/access_token=[^&]+/gi, "access_token=***") : null,
      observedGroups: [...this.observedGroups],
      eventsReceived: this.eventsReceived,
      rpcCalls: this.rpcCalls,
      lastConnectedAt: this.lastConnectedAt,
      disconnectedSinceMs: this.disconnectedSinceMs,
      disconnectedDurationMs,
      consecutiveFailures: this.consecutiveFailures,
      health,
      lastEventAt: this.lastEventAt,
      lastError: this.lastError
    };
  }
  start() {
    if (this.disposed) return;
    if (this.wsUrl) {
      this.connectForward();
    }
  }
  verifyUpgradeToken(req) {
    if (!this.accessToken) return true;
    const authHeader = String(req.headers.authorization || "");
    const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    let queryToken = "";
    try {
      const url = new URL(req.url || "/", "http://localhost");
      queryToken = url.searchParams.get("access_token")?.trim() || url.searchParams.get("token")?.trim() || "";
    } catch {
      queryToken = "";
    }
    const provided = bearer || queryToken;
    if (!provided) return false;
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(this.accessToken, "utf8");
    if (a.length !== b.length) return false;
    return crypto3.timingSafeEqual(a, b);
  }
  /**
   * Handles an HTTP `Upgrade: websocket` request (Reverse OneBot 11 Universal WebSocket)
   * from SnowLuma / NapCat `wsClients` pointing at `/world/qqbot/observer/ws`.
   */
  handleHttpUpgrade(req, socket, head) {
    if (this.disposed) {
      socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return false;
    }
    if (!this.verifyUpgradeToken(req)) {
      socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return false;
    }
    const wsKey = req.headers["sec-websocket-key"];
    if (typeof wsKey !== "string" || !wsKey.trim()) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return false;
    }
    const accept = crypto3.createHash("sha1").update(wsKey.trim() + WS_MAGIC_GUID).digest("base64");
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        "",
        ""
      ].join("\r\n")
    );
    if (this.activeSocket && this.mode === "reverse-ws") {
      try {
        this.activeSocket.close(1e3, "Replaced by newer connection");
      } catch {
      }
    }
    let serverSock = null;
    serverSock = new Rfc6455ServerSocket(socket, head, {
      onMessage: (text) => this.handleIncomingText(text),
      onClose: () => {
        if (this.activeSocket === serverSock) {
          this.activeSocket = null;
          this.mode = "disconnected";
          this.disconnectedSinceMs = Date.now();
          this.rejectAllPendingRpcs("Reverse WebSocket closed");
        }
      }
    });
    this.activeSocket = serverSock;
    this.mode = "reverse-ws";
    this.hadReverseConnection = true;
    this.lastConnectedAt = Date.now();
    this.disconnectedSinceMs = null;
    this.consecutiveFailures = 0;
    this.lastError = null;
    return true;
  }
  connectForward() {
    if (this.disposed || !this.wsUrl) return;
    if (this.forwardReconnectTimer) {
      clearTimeout(this.forwardReconnectTimer);
      this.forwardReconnectTimer = null;
    }
    if (this.forwardConnectTimer) {
      clearTimeout(this.forwardConnectTimer);
      this.forwardConnectTimer = null;
    }
    if (this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = Date.now();
    }
    let targetUrl = this.wsUrl;
    if (this.accessToken && !targetUrl.includes("access_token=")) {
      const sep = targetUrl.includes("?") ? "&" : "?";
      targetUrl = `${targetUrl}${sep}access_token=${encodeURIComponent(this.accessToken)}`;
    }
    let ws;
    try {
      ws = this.webSocketFactory ? this.webSocketFactory(targetUrl) : new WebSocket(targetUrl);
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.scheduleForwardReconnect();
      return;
    }
    const adapter = {
      send: (data) => ws.send(data),
      close: (code, reason) => ws.close(code, reason)
    };
    let opened = false;
    this.forwardConnectTimer = setTimeout(() => {
      this.forwardConnectTimer = null;
      if (opened || this.disposed) return;
      this.lastError = "Forward WebSocket connect timeout";
      try {
        ws.close(4e3, "connect timeout");
      } catch {
      }
      this.scheduleForwardReconnect();
    }, 15e3);
    ws.addEventListener("open", () => {
      opened = true;
      if (this.forwardConnectTimer) {
        clearTimeout(this.forwardConnectTimer);
        this.forwardConnectTimer = null;
      }
      if (this.disposed) {
        ws.close(1e3);
        return;
      }
      this.activeSocket = adapter;
      this.mode = "forward-ws";
      this.reconnectAttempt = 0;
      this.consecutiveFailures = 0;
      this.disconnectedSinceMs = null;
      this.lastConnectedAt = Date.now();
      this.lastError = null;
    });
    ws.addEventListener("message", (evt) => {
      const raw2 = typeof evt.data === "string" ? evt.data : String(evt.data);
      if (Buffer.byteLength(raw2, "utf8") > MAX_WS_MESSAGE_BYTES) {
        this.lastError = "Forward WebSocket message exceeded size cap";
        return;
      }
      this.handleIncomingText(raw2);
    });
    ws.addEventListener("error", () => {
      this.lastError = "Forward WebSocket error";
    });
    ws.addEventListener("close", () => {
      if (this.forwardConnectTimer) {
        clearTimeout(this.forwardConnectTimer);
        this.forwardConnectTimer = null;
      }
      if (this.activeSocket === adapter) {
        this.activeSocket = null;
        this.mode = "disconnected";
        if (this.disconnectedSinceMs === null) {
          this.disconnectedSinceMs = Date.now();
        }
        this.rejectAllPendingRpcs("Forward WebSocket closed");
      }
      if (!this.disposed) {
        this.scheduleForwardReconnect();
      }
    });
  }
  scheduleForwardReconnect() {
    if (this.disposed || !this.wsUrl) return;
    if (this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = Date.now();
    }
    this.consecutiveFailures += 1;
    const baseDelay = Math.min(3e4, 1e3 * Math.pow(2, Math.min(this.reconnectAttempt, 5)));
    const delayMs = Math.max(500, Math.round(baseDelay * (0.8 + Math.random() * 0.4)));
    this.reconnectAttempt += 1;
    this.forwardReconnectTimer = setTimeout(() => {
      this.forwardReconnectTimer = null;
      this.connectForward();
    }, delayMs);
  }
  handleIncomingText(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;
    if (typeof parsed.echo === "string" && this.pendingRpcs.has(parsed.echo)) {
      const pending = this.pendingRpcs.get(parsed.echo);
      this.pendingRpcs.delete(parsed.echo);
      clearTimeout(pending.timer);
      if (parsed.status === "failed" || typeof parsed.retcode === "number" && parsed.retcode !== 0) {
        pending.reject(
          new Error(
            `OneBot WS RPC failed (retcode=${String(parsed.retcode ?? "")}): ${String(parsed.message ?? parsed.wording ?? "unknown")}`
          )
        );
      } else {
        pending.resolve(parsed.data);
      }
      return;
    }
    this.eventsReceived += 1;
    this.lastEventAt = Date.now();
    if (parsed.group_id !== void 0 && parsed.group_id !== null) {
      const gid = String(parsed.group_id).trim();
      if (gid) this.observedGroups.add(gid);
    }
    try {
      this.onEvent(parsed);
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }
  /**
   * Actively sends an OneBot 11 RPC action (`action` + `params` + `echo`) over the open
   * Universal WebSocket and awaits its response frame.
   */
  callAction(action, params = {}, timeoutMs = 4e3) {
    if (!this.activeSocket) {
      return Promise.reject(new Error("OneBot WebSocket observer is not connected."));
    }
    const echo = `ema_ws_${++this.rpcSeq}_${Date.now().toString(36)}`;
    this.rpcCalls += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpcs.delete(echo);
        reject(new Error(`OneBot WS RPC '${action}' timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.pendingRpcs.set(echo, {
        resolve: (data) => resolve(data),
        reject,
        timer
      });
      try {
        this.activeSocket.send(JSON.stringify({ action, params, echo }));
      } catch (err) {
        this.pendingRpcs.delete(echo);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }
  /**
   * Actively queries `get_group_msg_history` over the live OneBot 11 Universal WebSocket
   * to fetch recent messages (including `mface` / `image` segments) for a group.
   */
  async fetchGroupHistory(groupId, options = {}) {
    const numericGid = /^\d+$/.test(groupId) ? Number(groupId) : groupId;
    const params = {
      group_id: numericGid,
      count: options.count ?? 15
    };
    if (options.messageSeq !== void 0) {
      params.message_seq = typeof options.messageSeq === "string" && /^\d+$/.test(options.messageSeq) ? Number(options.messageSeq) : options.messageSeq;
    }
    const data = await this.callAction(
      "get_group_msg_history",
      params,
      options.timeoutMs ?? 4e3
    );
    if (!data || !Array.isArray(data.messages)) return [];
    return data.messages.filter(
      (m) => Boolean(m && typeof m === "object")
    );
  }
  rejectAllPendingRpcs(reason) {
    for (const [echo, pending] of this.pendingRpcs.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      this.pendingRpcs.delete(echo);
    }
  }
  dispose() {
    this.disposed = true;
    if (this.forwardReconnectTimer) {
      clearTimeout(this.forwardReconnectTimer);
      this.forwardReconnectTimer = null;
    }
    if (this.forwardConnectTimer) {
      clearTimeout(this.forwardConnectTimer);
      this.forwardConnectTimer = null;
    }
    this.rejectAllPendingRpcs("OneBotWsObserver disposed");
    if (this.activeSocket) {
      try {
        this.activeSocket.close(1e3, "Disposed");
      } catch {
      }
      this.activeSocket = null;
    }
    this.mode = "disconnected";
  }
};

// src/auth.ts
import crypto4 from "node:crypto";
var QQBOT_TOKEN_ENDPOINT = "https://bots.qq.com/app/getAppAccessToken";
var QQBOT_PROD_API_BASE = "https://api.sgroup.qq.com";
var QQBOT_SANDBOX_API_BASE = "https://sandbox.api.sgroup.qq.com";
var ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
var QQBotTokenManager = class {
  appId;
  appSecret;
  tokenEndpoint;
  refreshSkewMs;
  timeoutMs;
  fetchImpl;
  now;
  cached = null;
  inflight = null;
  constructor(options) {
    this.appId = options.appId.trim();
    this.appSecret = options.appSecret.trim();
    this.tokenEndpoint = options.tokenEndpoint || QQBOT_TOKEN_ENDPOINT;
    this.refreshSkewMs = (options.refreshSkewSec ?? 60) * 1e3;
    this.timeoutMs = options.timeoutMs ?? 1e4;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? (() => Date.now());
  }
  async getAccessToken() {
    if (!this.appId || !this.appSecret) {
      throw new Error("[EMA QQBot Auth] Missing appId or appSecret.");
    }
    const currentNow = this.now();
    if (this.cached && this.cached.expiresAt - this.refreshSkewMs > currentNow) {
      return this.cached;
    }
    if (this.inflight) {
      return await this.inflight;
    }
    const promise = this.fetchToken();
    this.inflight = promise;
    try {
      const token = await promise;
      this.cached = token;
      return token;
    } finally {
      if (this.inflight === promise) {
        this.inflight = null;
      }
    }
  }
  invalidate(expectedToken) {
    if (!expectedToken || this.cached?.accessToken === expectedToken) {
      this.cached = null;
    }
  }
  async fetchToken() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(this.tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appId: this.appId,
          clientSecret: this.appSecret
        }),
        signal: controller.signal
      });
      if (!res.ok) {
        res.body?.cancel().catch(() => {
        });
        throw new Error(`[EMA QQBot Auth] Failed to fetch access_token (HTTP ${res.status}).`);
      }
      const data = await res.json();
      const accessToken = typeof data.access_token === "string" ? data.access_token.trim() : "";
      const expiresInSec = Number(data.expires_in);
      if (!accessToken || !Number.isFinite(expiresInSec) || expiresInSec <= 0) {
        throw new Error(
          `[EMA QQBot Auth] Invalid token payload from QQ Open Platform: ${data.message || "missing access_token"}`
        );
      }
      return {
        accessToken,
        expiresAt: this.now() + expiresInSec * 1e3
      };
    } finally {
      clearTimeout(timer);
    }
  }
};
function createQQBotTokenManager(options) {
  return new QQBotTokenManager(options);
}
function deriveQQBotEd25519KeyPair(appSecret) {
  const trimmed = appSecret.trim();
  if (!trimmed) {
    throw new Error("[EMA QQBot Webhook] Missing appSecret for Ed25519 key derivation.");
  }
  const secretBytes = Buffer.from(trimmed, "utf8");
  const seed = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) {
    seed[i] = secretBytes[i % secretBytes.length];
  }
  const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
  const privateKey = crypto4.createPrivateKey({
    key: pkcs8Der,
    format: "der",
    type: "pkcs8"
  });
  const publicKey = crypto4.createPublicKey(privateKey);
  return { privateKey, publicKey };
}
function signQQBotWebhookChallenge(appSecret, eventTs, plainToken) {
  if (!/^\d{1,20}$/.test(eventTs) || !/^[A-Za-z0-9._-]{1,256}$/.test(plainToken)) {
    throw new Error("[EMA QQBot Webhook] Invalid event_ts or plain_token format.");
  }
  const { privateKey } = deriveQQBotEd25519KeyPair(appSecret);
  const msg = Buffer.from(`${eventTs}${plainToken}`, "utf8");
  const signature = crypto4.sign(null, msg, privateKey).toString("hex");
  return { plain_token: plainToken, signature };
}
function verifyQQBotWebhookSignature(appSecret, timestamp, rawBody, signatureHex) {
  if (!appSecret.trim() || !timestamp || !signatureHex) {
    return false;
  }
  const trimmedSig = signatureHex.trim();
  if (trimmedSig.length !== 128 || !/^[0-9a-fA-F]{128}$/.test(trimmedSig)) {
    return false;
  }
  try {
    const { publicKey } = deriveQQBotEd25519KeyPair(appSecret);
    const bodyBuf = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength);
    const msg = Buffer.concat([Buffer.from(timestamp, "utf8"), bodyBuf]);
    const sigBuf = Buffer.from(trimmedSig, "hex");
    return crypto4.verify(null, msg, publicKey, sigBuf);
  } catch {
    return false;
  }
}

// src/gateway.ts
var QQBOT_INTENT_GROUP_AND_C2C = 1 << 25;
var QQBotGatewayClient = class {
  auth;
  rest;
  intents;
  webSocketFactory;
  onEvent;
  onError;
  onStateChange;
  now;
  handshakeTimeoutMs;
  ws = null;
  heartbeatTimer = null;
  reconnectTimer = null;
  handshakeTimer = null;
  closed = false;
  sessionId = null;
  /** Latest sequence number received from gateway (used for `op: 1` heartbeats). */
  lastReceivedSeq = null;
  /** Latest contiguous sequence number durably processed by `onEvent` (used for `op: 6` Resume). */
  lastAckedSeq = null;
  /** Whether a sent `op: 1` heartbeat is still awaiting `op: 11` ACK on the current socket. */
  awaitingHeartbeatAck = false;
  /** Serializes inbound event processing so `lastAckedSeq` stays strictly contiguous. */
  dispatchChain = Promise.resolve();
  /** Monotonic socket generation counter scoping async callbacks to the active connection. */
  socketGeneration = 0;
  /** Halts further `lastAckedSeq` advancement on the current socket after a handler failure. */
  dispatchFailed = false;
  reconnectAttempt = 0;
  consecutiveFailures = 0;
  totalReconnects = 0;
  lastReadyAt = null;
  lastHeartbeatAckAt = null;
  disconnectedSinceMs = null;
  lastCloseCode = null;
  _state = "closed";
  constructor(options) {
    this.auth = options.auth;
    this.rest = options.rest;
    this.intents = options.intents ?? QQBOT_INTENT_GROUP_AND_C2C;
    this.webSocketFactory = options.webSocketFactory ?? ((url) => new WebSocket(url));
    this.onEvent = options.onEvent;
    this.onError = options.onError;
    this.onStateChange = options.onStateChange;
    this.now = options.now ?? (() => Date.now());
    this.handshakeTimeoutMs = Math.max(1e3, options.handshakeTimeoutMs ?? 15e3);
  }
  get state() {
    return this._state;
  }
  getHealth(nowMs = this.now()) {
    const disconnectedDurationMs = this._state !== "ready" && this.disconnectedSinceMs !== null ? Math.max(0, nowMs - this.disconnectedSinceMs) : 0;
    let severity = "ok";
    let alert = null;
    if (this._state === "closed" && this.lastCloseCode !== null && this.lastCloseCode !== 1e3) {
      severity = "critical";
      alert = `QQ \u7F51\u5173\u56E0\u7EC8\u6B62\u7801 ${this.lastCloseCode} \u505C\u6B62\u91CD\u8FDE\uFF0C\u8BF7\u68C0\u67E5 AppID/AppSecret \u6216\u6743\u9650\u914D\u7F6E\u3002`;
    } else if (this._state !== "ready" && (disconnectedDurationMs >= 12e4 || this.consecutiveFailures >= 5)) {
      severity = "critical";
      alert = `QQ \u7F51\u5173\u5DF2\u6301\u7EED\u65AD\u8FDE ${Math.round(disconnectedDurationMs / 1e3)}s\uFF08\u8FDE\u7EED\u91CD\u8FDE\u5931\u8D25 ${this.consecutiveFailures} \u6B21\uFF09\uFF0C\u6B63\u5728\u81EA\u52A8\u9000\u907F\u91CD\u8FDE\u3002`;
    } else if (this._state === "reconnecting" && (disconnectedDurationMs >= 3e4 || this.consecutiveFailures >= 2)) {
      severity = "warning";
      alert = `QQ \u7F51\u5173\u8FDE\u63A5\u6CE2\u52A8\uFF0C\u6B63\u5728\u7B2C ${this.reconnectAttempt} \u6B21\u81EA\u52A8\u91CD\u8FDE\u3002`;
    }
    return {
      state: this._state,
      severity,
      alert,
      reconnectAttempt: this.reconnectAttempt,
      consecutiveFailures: this.consecutiveFailures,
      totalReconnects: this.totalReconnects,
      lastReadyAt: this.lastReadyAt,
      lastHeartbeatAckAt: this.lastHeartbeatAckAt,
      disconnectedSinceMs: this.disconnectedSinceMs,
      disconnectedDurationMs,
      lastCloseCode: this.lastCloseCode
    };
  }
  async connect() {
    this.closed = false;
    if (this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = this.now();
    }
    try {
      await this.openSocket();
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
      if (!this.closed) {
        this.scheduleReconnect();
      }
    }
  }
  close() {
    this.closed = true;
    this.socketGeneration += 1;
    this.clearTimers();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try {
        ws.close(1e3, "client shutdown");
      } catch {
      }
    }
    this.setState("closed");
  }
  /**
   * Immediately detaches a dead/retired socket and schedules reconnect without waiting
   * indefinitely for a peer close frame (e.g. Node 24 undici WebSocket on half-open TCP).
   */
  retireSocket(ws, gen, reason, options = {}) {
    if (this.ws !== ws || gen !== this.socketGeneration) return;
    this.socketGeneration += 1;
    this.ws = null;
    this.awaitingHeartbeatAck = false;
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (options.resetSession) {
      this.sessionId = null;
      this.lastReceivedSeq = null;
      this.lastAckedSeq = null;
    }
    try {
      ws.close(options.closeCode ?? 4e3, reason);
    } catch {
    }
    if (!this.closed) {
      this.scheduleReconnect();
    }
  }
  setState(next) {
    const prev = this._state;
    this._state = next;
    if (next === "ready") {
      this.lastReadyAt = this.now();
      this.disconnectedSinceMs = null;
      this.consecutiveFailures = 0;
    } else if (prev === "ready" && this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = this.now();
    } else if ((next === "reconnecting" || next === "closed") && this.disconnectedSinceMs === null) {
      this.disconnectedSinceMs = this.now();
    }
    this.onStateChange?.(next);
  }
  clearTimers() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }
  armHandshakeTimeout(ws, gen) {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
    }
    this.handshakeTimer = setTimeout(() => {
      this.handshakeTimer = null;
      if (this.closed || this.ws !== ws || gen !== this.socketGeneration || this._state === "ready") {
        return;
      }
      this.onError?.(new Error("[EMA QQBot Gateway] Handshake timed out before READY; reconnecting."));
      this.retireSocket(ws, gen, "handshake timeout");
    }, this.handshakeTimeoutMs);
  }
  clearHandshakeTimeout() {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }
  async openSocket() {
    if (this.closed) return;
    this.setState(this.reconnectAttempt > 0 ? "reconnecting" : "connecting");
    const gatewayUrl = await this.rest.getGatewayUrl();
    if (this.closed) return;
    const ws = this.webSocketFactory(gatewayUrl);
    const gen = ++this.socketGeneration;
    this.ws = ws;
    this.awaitingHeartbeatAck = false;
    this.dispatchFailed = false;
    this.dispatchChain = Promise.resolve();
    this.armHandshakeTimeout(ws, gen);
    ws.addEventListener("message", (event) => {
      void this.handleMessage(ws, gen, String(event.data ?? ""));
    });
    ws.addEventListener("error", () => {
      if (this.ws !== ws || gen !== this.socketGeneration) return;
      this.onError?.(new Error("[EMA QQBot Gateway] WebSocket transport error."));
    });
    ws.addEventListener("close", (event) => {
      if (this.ws !== ws || gen !== this.socketGeneration) {
        return;
      }
      this.socketGeneration += 1;
      this.ws = null;
      this.awaitingHeartbeatAck = false;
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (this.closed) return;
      const closeCode = typeof event?.code === "number" ? event.code : 0;
      this.lastCloseCode = closeCode;
      const TERMINAL_CODES = /* @__PURE__ */ new Set([4001, 4002, 4004, 4010, 4011, 4012, 4013, 4014, 4914, 4915]);
      if (TERMINAL_CODES.has(closeCode)) {
        this.closed = true;
        this.sessionId = null;
        this.lastReceivedSeq = null;
        this.lastAckedSeq = null;
        this.setState("closed");
        this.onError?.(
          new Error(`[EMA QQBot Gateway] Terminal WebSocket close code ${closeCode}; stopped reconnecting.`)
        );
        return;
      }
      const RESET_SESSION_CODES = /* @__PURE__ */ new Set([4006, 4007]);
      if (RESET_SESSION_CODES.has(closeCode) || closeCode >= 4900 && closeCode <= 4913) {
        this.sessionId = null;
        this.lastReceivedSeq = null;
        this.lastAckedSeq = null;
      }
      if (closeCode !== 1e3) {
        const reason = typeof event?.reason === "string" && event.reason.trim() ? ` (${event.reason.trim()})` : "";
        this.onError?.(
          new Error(`[EMA QQBot Gateway] WebSocket closed with code ${closeCode}${reason}; reconnecting.`)
        );
      }
      this.scheduleReconnect();
    });
  }
  async handleMessage(ws, gen, raw2) {
    if (this.ws !== ws || gen !== this.socketGeneration) return;
    let payload;
    try {
      payload = JSON.parse(raw2);
    } catch {
      return;
    }
    if (typeof payload.s === "number") {
      this.lastReceivedSeq = payload.s;
    }
    switch (payload.op) {
      case 10: {
        const intervalMs = Number(payload.d?.heartbeat_interval) || 3e4;
        this.startHeartbeat(ws, gen, intervalMs);
        await this.sendIdentifyOrResume(ws, gen);
        break;
      }
      case 0: {
        const eventType = typeof payload.t === "string" ? payload.t : "";
        const seq = typeof payload.s === "number" ? payload.s : null;
        if (eventType === "READY") {
          if (typeof payload.d?.session_id === "string") {
            this.sessionId = payload.d.session_id;
          }
          if (seq !== null) {
            this.lastAckedSeq = seq;
          }
          this.reconnectAttempt = 0;
          this.clearHandshakeTimeout();
          this.setState("ready");
          break;
        }
        if (eventType === "RESUMED") {
          this.dispatchChain = this.dispatchChain.then(() => {
            if (this.ws !== ws || gen !== this.socketGeneration || this.dispatchFailed) return;
            if (seq !== null && (this.lastAckedSeq === null || seq > this.lastAckedSeq)) {
              this.lastAckedSeq = seq;
            }
            this.reconnectAttempt = 0;
            this.clearHandshakeTimeout();
            this.setState("ready");
          });
          break;
        }
        if (eventType && payload.d && typeof payload.d === "object") {
          const eventData = payload.d;
          this.dispatchChain = this.dispatchChain.then(async () => {
            if (this.ws !== ws || gen !== this.socketGeneration || this.dispatchFailed) return;
            try {
              await this.onEvent({
                eventType,
                seq,
                data: eventData
              });
              if (this.ws !== ws || gen !== this.socketGeneration || this.dispatchFailed) return;
              if (seq !== null) {
                this.lastAckedSeq = seq;
              }
            } catch (err) {
              if (this.ws !== ws || gen !== this.socketGeneration) return;
              this.dispatchFailed = true;
              this.onError?.(err instanceof Error ? err : new Error(String(err)));
              this.retireSocket(ws, gen, "event handler failed");
            }
          });
        }
        break;
      }
      case 7: {
        this.dispatchChain = this.dispatchChain.then(() => {
          this.retireSocket(ws, gen, "server reconnect");
        });
        break;
      }
      case 9: {
        this.auth.invalidate();
        this.retireSocket(ws, gen, "invalid session", { resetSession: true });
        break;
      }
      case 11:
        this.awaitingHeartbeatAck = false;
        this.lastHeartbeatAckAt = this.now();
        break;
      default:
        break;
    }
  }
  startHeartbeat(ws, gen, intervalMs) {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }
    this.awaitingHeartbeatAck = false;
    this.heartbeatTimer = setInterval(() => {
      if (this.ws !== ws || gen !== this.socketGeneration) return;
      if (this.awaitingHeartbeatAck) {
        this.onError?.(new Error("[EMA QQBot Gateway] Missed Heartbeat ACK; reconnecting."));
        this.retireSocket(ws, gen, "heartbeat timeout");
        return;
      }
      this.awaitingHeartbeatAck = true;
      this.sendJson({ op: 1, d: this.lastReceivedSeq });
    }, Math.max(5e3, intervalMs));
  }
  async sendIdentifyOrResume(ws, gen) {
    try {
      const { accessToken } = await this.auth.getAccessToken();
      if (this.closed || this.ws !== ws || gen !== this.socketGeneration) return;
      if (this.sessionId && this.lastAckedSeq !== null) {
        this.sendJson({
          op: 6,
          d: {
            token: `QQBot ${accessToken}`,
            session_id: this.sessionId,
            seq: this.lastAckedSeq
          }
        });
      } else {
        this.sendJson({
          op: 2,
          d: {
            token: `QQBot ${accessToken}`,
            intents: this.intents,
            shard: [0, 1]
          }
        });
      }
    } catch (err) {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
      this.retireSocket(ws, gen, "auth fetch failed");
    }
  }
  sendJson(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }
  scheduleReconnect() {
    if (this.closed || this.reconnectTimer) return;
    this.reconnectAttempt += 1;
    this.consecutiveFailures += 1;
    this.totalReconnects += 1;
    const baseDelay = Math.min(3e4, 1e3 * Math.pow(2, Math.min(this.reconnectAttempt - 1, 5)));
    const jitterFactor = 0.8 + Math.random() * 0.4;
    const delayMs = Math.max(500, Math.round(baseDelay * jitterFactor));
    this.setState("reconnecting");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.openSocket().catch((err) => {
        this.onError?.(err instanceof Error ? err : new Error(String(err)));
        this.scheduleReconnect();
      });
    }, delayMs);
  }
};

// src/rest.ts
var QQBOT_MAX_MEDIA_BYTES = 5 * 1024 * 1024;
var QQBOT_MAX_BASE64_CHARS = Math.ceil(QQBOT_MAX_MEDIA_BYTES / 3) * 4;
var BASE64_STRICT_RE = /^[A-Za-z0-9+/]+={0,2}$/;
var QQ_ID_SEGMENT_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
function assertValidQQPathSegment(value, label) {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "." || trimmed === ".." || !QQ_ID_SEGMENT_RE.test(trimmed)) {
    throw new Error(`[EMA QQBot REST] Invalid ${label} path segment.`);
  }
  return trimmed;
}
function validateAttachmentFileName(raw2) {
  if (raw2 === void 0) return void 0;
  if (typeof raw2 !== "string") {
    throw new Error("[EMA QQBot REST] attachment.fileName must be a string.");
  }
  const trimmed = raw2.trim();
  if (!trimmed) return void 0;
  if (trimmed.length > 255 || /[\\/\x00-\x1f\x7f]/.test(trimmed) || trimmed === "." || trimmed === "..") {
    throw new Error("[EMA QQBot REST] Invalid attachment.fileName.");
  }
  return trimmed;
}
function validateBase64MediaStrict(raw2) {
  if (typeof raw2 !== "string" || raw2.length === 0) {
    throw new Error("[EMA QQBot REST] attachment.fileDataBase64 must be a non-empty Base64 string.");
  }
  if (raw2.length > QQBOT_MAX_BASE64_CHARS) {
    throw new Error("[EMA QQBot REST] Attachment payload exceeds QQ Bot 5 MiB limit.");
  }
  if (raw2.length % 4 !== 0 || !BASE64_STRICT_RE.test(raw2)) {
    throw new Error("[EMA QQBot REST] attachment.fileDataBase64 is not valid strict Base64.");
  }
  const padding = raw2.endsWith("==") ? 2 : raw2.endsWith("=") ? 1 : 0;
  const byteLength = raw2.length / 4 * 3 - padding;
  if (byteLength <= 0) {
    throw new Error("[EMA QQBot REST] attachment.fileDataBase64 decoded to empty payload.");
  }
  if (byteLength > QQBOT_MAX_MEDIA_BYTES) {
    throw new Error("[EMA QQBot REST] Attachment payload exceeds QQ Bot 5 MiB limit.");
  }
  return { base64: raw2, byteLength };
}
var VALID_ATTACHMENT_KINDS = /* @__PURE__ */ new Set(["image", "audio", "video", "file", "sticker"]);
function validateQQBotAttachmentUpload(attachment) {
  if (!attachment || typeof attachment !== "object" || Array.isArray(attachment)) {
    throw new Error("[EMA QQBot REST] Attachment must be an object.");
  }
  if (!VALID_ATTACHMENT_KINDS.has(attachment.kind)) {
    throw new Error("[EMA QQBot REST] Invalid attachment.kind.");
  }
  const hasB64 = attachment.fileDataBase64 !== void 0 && attachment.fileDataBase64 !== "";
  const hasUrl = typeof attachment.url === "string" && attachment.url.trim().length > 0;
  if (hasB64 && hasUrl) {
    throw new Error(
      "[EMA QQBot REST] Attachment must specify exactly one of fileDataBase64 or url (not both)."
    );
  }
  if (!hasB64 && !hasUrl) {
    throw new Error(
      "[EMA QQBot REST] Attachment upload requires attachment.fileDataBase64 (<= 5 MiB) or a reachable attachment.url."
    );
  }
  const fileName = validateAttachmentFileName(attachment.fileName);
  const mimeType = typeof attachment.mimeType === "string" && attachment.mimeType.trim().length > 0 && attachment.mimeType.trim().length <= 128 ? attachment.mimeType.trim() : void 0;
  if (hasB64) {
    const { base64, byteLength } = validateBase64MediaStrict(attachment.fileDataBase64);
    return {
      kind: attachment.kind,
      fileType: mapAttachmentToFileType(attachment.kind),
      source: "file_data",
      fileDataBase64: base64,
      ...fileName ? { fileName } : {},
      ...mimeType ? { mimeType } : {},
      verifiedByteLength: byteLength
    };
  }
  let parsedUrl;
  try {
    parsedUrl = new URL(attachment.url.trim());
  } catch {
    throw new Error("[EMA QQBot REST] attachment.url must be a valid URL.");
  }
  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    throw new Error("[EMA QQBot REST] attachment.url must use http:// or https://.");
  }
  return {
    kind: attachment.kind,
    fileType: mapAttachmentToFileType(attachment.kind),
    source: "url",
    url: parsedUrl.toString(),
    ...fileName ? { fileName } : {},
    ...mimeType ? { mimeType } : {}
  };
}
function mapAttachmentToFileType(kind) {
  if (kind === "image" || kind === "sticker") return 1;
  if (kind === "video") return 2;
  if (kind === "audio") return 3;
  return 4;
}
var QQBotRestClient = class {
  auth;
  apiBaseUrl;
  timeoutMs;
  fetchImpl;
  constructor(options) {
    this.auth = options.auth;
    this.apiBaseUrl = (options.apiBaseUrl || (options.sandbox ? QQBOT_SANDBOX_API_BASE : QQBOT_PROD_API_BASE)).replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 15e3;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }
  async getGatewayUrl() {
    const res = await this.requestJson("GET", "/gateway");
    if (!res.url || typeof res.url !== "string") {
      throw new Error("[EMA QQBot REST] /gateway did not return a WebSocket url.");
    }
    return res.url;
  }
  async uploadMedia(scope, targetOpenId, attachment) {
    const safeTarget = assertValidQQPathSegment(targetOpenId, "targetOpenId");
    const validated = validateQQBotAttachmentUpload(attachment);
    const encodedId = encodeURIComponent(safeTarget);
    const payload = {
      file_type: validated.fileType,
      srv_send_msg: false
    };
    if (validated.source === "file_data") {
      payload.file_data = validated.fileDataBase64;
    } else {
      payload.url = validated.url;
    }
    if (validated.fileName) {
      payload.file_name = validated.fileName;
    }
    const data = await this.requestJson(
      "POST",
      `/v2/${scope}/${encodedId}/files`,
      payload
    );
    if (!data || typeof data.file_info !== "string" || !data.file_info.trim()) {
      throw new Error("[EMA QQBot REST] /files upload succeeded without file_info.");
    }
    return data;
  }
  async recallC2CMessage(openid, messageId) {
    const encodedId = encodeURIComponent(assertValidQQPathSegment(openid, "openid"));
    const encodedMsgId = encodeURIComponent(assertValidQQPathSegment(messageId, "messageId"));
    await this.requestJson(
      "DELETE",
      `/v2/users/${encodedId}/messages/${encodedMsgId}`,
      void 0,
      false,
      { allowEmptyBody: true }
    );
  }
  async recallGroupMessage(groupOpenid, messageId) {
    const encodedId = encodeURIComponent(assertValidQQPathSegment(groupOpenid, "groupOpenid"));
    const encodedMsgId = encodeURIComponent(assertValidQQPathSegment(messageId, "messageId"));
    await this.requestJson(
      "DELETE",
      `/v2/groups/${encodedId}/messages/${encodedMsgId}`,
      void 0,
      false,
      { allowEmptyBody: true }
    );
  }
  async sendC2CMessage(openid, content, replyWindow, attachment) {
    return await this.sendScopedMessage("users", openid, content, replyWindow, attachment);
  }
  async sendGroupMessage(groupOpenid, content, replyWindow, attachment) {
    return await this.sendScopedMessage("groups", groupOpenid, content, replyWindow, attachment);
  }
  async sendScopedMessage(scope, targetOpenId, content, replyWindow, attachment) {
    const safeTarget = assertValidQQPathSegment(targetOpenId, "targetOpenId");
    const encodedId = encodeURIComponent(safeTarget);
    const body = {
      content,
      msg_type: 0
    };
    if (attachment) {
      const uploaded = await this.uploadMedia(scope, safeTarget, attachment);
      body.msg_type = 7;
      body.media = { file_info: uploaded.file_info };
      if (attachment.kind === "audio") {
        body.content = "";
      }
    }
    if (replyWindow) {
      body.msg_id = replyWindow.msgId;
      body.msg_seq = replyWindow.msgSeq;
    }
    const raw2 = await this.requestJson(
      "POST",
      `/v2/${scope}/${encodedId}/messages`,
      body
    );
    const platformId = typeof raw2?.id === "string" ? raw2.id.trim() : "";
    if (!platformId) {
      throw new Error("[EMA QQBot REST] /messages response missing positive platform message id.");
    }
    return {
      id: platformId,
      timestamp: typeof raw2.timestamp === "string" || typeof raw2.timestamp === "number" ? raw2.timestamp : void 0,
      raw: raw2
    };
  }
  async requestJson(method, routePath, body, retriedAuth = false, options = {}) {
    const { accessToken } = await this.auth.getAccessToken();
    const url = `${this.apiBaseUrl}${routePath}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers = {
        Authorization: `QQBot ${accessToken}`
      };
      if (body !== void 0) {
        headers["Content-Type"] = "application/json";
      }
      const res = await this.fetchImpl(url, {
        method,
        headers,
        body: body !== void 0 ? JSON.stringify(body) : void 0,
        signal: controller.signal
      });
      if (res.status === 401 && !retriedAuth) {
        res.body?.cancel().catch(() => {
        });
        this.auth.invalidate(accessToken);
        return await this.requestJson(method, routePath, body, true, options);
      }
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(
          `[EMA QQBot REST] ${method} ${routePath} failed (HTTP ${res.status}): ${errText || res.statusText}`
        );
      }
      if (res.status === 204) {
        if (options.allowEmptyBody) {
          return {};
        }
        throw new Error(`[EMA QQBot REST] ${method} ${routePath} returned unexpected HTTP 204.`);
      }
      const rawText = await res.text();
      if (!rawText.trim()) {
        if (options.allowEmptyBody) {
          return {};
        }
        throw new Error(`[EMA QQBot REST] ${method} ${routePath} returned empty response body.`);
      }
      return JSON.parse(rawText);
    } finally {
      clearTimeout(timer);
    }
  }
};
function createQQBotRestClient(options) {
  return new QQBotRestClient(options);
}

// src/world.ts
var PASSIVE_WINDOW_TTL_MS = 60 * 60 * 1e3;
var PASSIVE_MAX_REPLIES_PER_MSG = 5;
function resolveQQBotTargetPersona(config, channelId, importedPersonas) {
  const openId = parseQQBotChannelId(channelId)?.openId;
  if (config.personaByOpenId) {
    if (config.personaByOpenId[channelId]) {
      return config.personaByOpenId[channelId];
    }
    if (openId && config.personaByOpenId[openId]) {
      return config.personaByOpenId[openId];
    }
  }
  if (config.defaultPersona && config.defaultPersona.trim()) {
    return config.defaultPersona.trim();
  }
  if (importedPersonas.length === 1) {
    return importedPersonas[0];
  }
  if (importedPersonas.length === 0) {
    throw new Error(
      "[EMA QQBot Routing] No imported persona found. Import or create a persona before routing QQ Bot messages."
    );
  }
  throw new Error(
    `[EMA QQBot Routing] Multiple personas exist (${importedPersonas.join(", ")}) and no default_persona or persona_by_openid mapping is configured for '${channelId}'.`
  );
}
function parseQQBotChannelId(channelId) {
  if (channelId.startsWith("qqbot:c2c:")) {
    const openId = channelId.slice("qqbot:c2c:".length).trim();
    return openId ? { scope: "c2c", openId } : null;
  }
  if (channelId.startsWith("qqbot:group:")) {
    const openId = channelId.slice("qqbot:group:".length).trim();
    return openId ? { scope: "group", openId } : null;
  }
  return null;
}
function decodeQQFaceTags(raw2) {
  if (!raw2 || !raw2.includes("<faceType=")) return raw2;
  return raw2.replace(/<faceType=\d+[^>]*>/g, (tag) => {
    const extMatch = /ext=["']([^"']+)["']/.exec(tag);
    if (extMatch?.[1]) {
      try {
        const decoded = Buffer.from(extMatch[1], "base64").toString("utf-8");
        const parsed = JSON.parse(decoded);
        if (typeof parsed?.text === "string" && parsed.text.trim()) {
          const label = parsed.text.trim();
          return label.startsWith("[") && label.endsWith("]") ? label : `[${label}]`;
        }
      } catch {
      }
    }
    const idMatch = /faceId=["']([^"']+)["']/.exec(tag);
    if (idMatch?.[1]?.trim()) {
      return `[QQ\u8868\u60C5#${idMatch[1].trim()}]`;
    }
    return "[\u8868\u60C5]";
  });
}
function normalizeAttachmentUrl(rawUrl) {
  if (typeof rawUrl !== "string") return void 0;
  const trimmed = rawUrl.trim();
  if (!trimmed) return void 0;
  if (trimmed.startsWith("//")) return `https:${trimmed}`;
  return trimmed;
}
function normalizeAttachments(raw2) {
  if (!Array.isArray(raw2) || raw2.length === 0) return void 0;
  const out = [];
  for (const item of raw2) {
    if (!item || typeof item !== "object") continue;
    const obj = item;
    const mime = typeof obj.content_type === "string" ? obj.content_type : void 0;
    let kind = "file";
    if (mime?.startsWith("image/")) kind = "image";
    else if (mime?.startsWith("audio/") || mime?.includes("silk")) kind = "audio";
    else if (mime?.startsWith("video/")) kind = "video";
    const width = typeof obj.width === "number" && obj.width > 0 ? obj.width : void 0;
    const height = typeof obj.height === "number" && obj.height > 0 ? obj.height : void 0;
    out.push({
      kind,
      url: normalizeAttachmentUrl(obj.url),
      mimeType: mime,
      fileName: typeof obj.filename === "string" ? obj.filename : void 0,
      size: typeof obj.size === "number" ? obj.size : void 0,
      ...width ? { width } : {},
      ...height ? { height } : {}
    });
  }
  return out.length > 0 ? out : void 0;
}
var QQBotWorld = class extends EmaWorld {
  config;
  store;
  auth;
  rest;
  webSocketFactory;
  importedPersonas;
  exposeRouterWebhook;
  onInbound;
  onObserverFaceLateMatch;
  onError;
  now;
  ttsSynthesizer;
  getTtsSynthesizerFn;
  wsObserver;
  gateway = null;
  ctx = null;
  lastError = null;
  lastDispatchError = null;
  proactiveGroupPermissions = /* @__PURE__ */ new Map();
  liveFlowByChannel = /* @__PURE__ */ new Map();
  seenObserverFlowIds = /* @__PURE__ */ new Set();
  observerLiveFlowForwardedCount = 0;
  inboundCount = 0;
  replyCount = 0;
  lastInboundSummary = null;
  lastInboundAt = null;
  lastUnhandledEventType = null;
  readyWaiters = [];
  observerPushCount = 0;
  warnedNoObserverAtStartup = false;
  warnedNoObserverOnFace = false;
  observerContext = new ObserverGroupContextBuffer();
  constructor(options) {
    super();
    this.config = options.config;
    this.store = options.store;
    this.webSocketFactory = options.webSocketFactory;
    this.importedPersonas = options.importedPersonas ?? [];
    this.exposeRouterWebhook = options.exposeRouterWebhook === true;
    this.onInbound = options.onInbound;
    this.onObserverFaceLateMatch = options.onObserverFaceLateMatch;
    this.onError = options.onError;
    this.now = options.now ?? (() => Date.now());
    this.ttsSynthesizer = options.ttsSynthesizer ?? null;
    this.getTtsSynthesizerFn = options.getTtsSynthesizer;
    const secret = this.tryResolveSecret();
    this.auth = options.auth ?? (this.config.appId && secret ? createQQBotTokenManager({ appId: this.config.appId, appSecret: secret }) : null);
    this.rest = options.rest ?? (this.auth ? createQQBotRestClient({ auth: this.auth, sandbox: this.config.sandbox }) : null);
    this.wsObserver = new OneBotWsObserver({
      wsUrl: this.config.observerWsUrl,
      accessToken: this.config.observerToken,
      knownGroups: this.config.observerGroups,
      onEvent: (ev) => {
        this.ingestObserverPush(ev);
      },
      onError: (err) => this.onError?.(err),
      webSocketFactory: options.observerWebSocketFactory
    });
  }
  tryResolveSecret() {
    try {
      return resolveQQBotAppSecret(this.config);
    } catch {
      return "";
    }
  }
  resolveTtsSynthesizer() {
    return this.getTtsSynthesizerFn ? this.getTtsSynthesizerFn() : this.ttsSynthesizer ?? null;
  }
  get isConfigured() {
    return Boolean(this.config.appId && (this.auth || this.rest));
  }
  get gatewayState() {
    return this.gateway ? this.gateway.state : "idle";
  }
  start(ctx) {
    this.ctx = ctx;
    const handles = [];
    handles.push(
      ctx.router.serve(
        "/world/qqbot",
        () => this.getStatus(),
        "Official QQ Bot world overview and status"
      )
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/status",
        () => this.getStatus(),
        "Official QQ Bot connection & configuration status"
      )
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/channels",
        () => {
          const now = this.now();
          const channels = this.store.listChannels().map((ch) => {
            const win = this.store.getActiveReplyWindow(ch.channelId, now);
            return {
              ...ch,
              passiveReplyActive: Boolean(win),
              passiveReplyExpiresAt: win?.expiresAt ?? null
            };
          });
          return { world: "qqbot", channels };
        },
        "List persisted QQ Bot C2C and Group channels"
      )
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/channels/:channelId/items",
        (routeCtx) => {
          const channelId = decodeURIComponent(routeCtx.params.channelId || "");
          const limit = Number(routeCtx.query.get("limit") || 30);
          const items = this.store.readRecent(channelId, Number.isFinite(limit) ? limit : 30);
          return { world: "qqbot", channelId, items };
        },
        "Read recent messages for a QQ Bot channel"
      )
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/actions/message.post",
        async (routeCtx) => {
          if (routeCtx.method !== "POST") {
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" }
            });
          }
          const body = routeCtx.body || {};
          const channelId = String(body.channelId || "").trim();
          const text = String(body.message ?? body.content ?? "").trim();
          const voiceText = typeof body.voiceText === "string" ? body.voiceText.trim() : "";
          const rawEmotion = typeof body.voiceEmotion === "string" ? body.voiceEmotion.trim() : typeof body.emotion === "string" ? body.emotion.trim() : "";
          if (!channelId || !text && !body.attachment && !voiceText) {
            return new Response(
              JSON.stringify({
                error: "channelId and message (or attachment / voiceText) are required."
              }),
              { status: 400, headers: { "content-type": "application/json" } }
            );
          }
          if (voiceText && body.attachment) {
            return new Response(
              JSON.stringify({
                error: "Cannot pass both voiceText and attachment in the same message.post call."
              }),
              { status: 400, headers: { "content-type": "application/json" } }
            );
          }
          if (body.attachment !== void 0) {
            const validKinds = /* @__PURE__ */ new Set(["image", "audio", "video", "file", "sticker"]);
            if (!body.attachment || typeof body.attachment !== "object" || Array.isArray(body.attachment) || !validKinds.has(body.attachment.kind)) {
              return new Response(
                JSON.stringify({
                  error: "attachment must be an object with kind in image | audio | video | file | sticker."
                }),
                { status: 400, headers: { "content-type": "application/json" } }
              );
            }
          }
          let voiceEmotion;
          if (rawEmotion) {
            if (!MINIMAX_VALID_EMOTIONS.has(rawEmotion)) {
              return new Response(
                JSON.stringify({
                  error: `Invalid voiceEmotion '${rawEmotion}'. Expected one of: auto, happy, calm, sad, surprised, angry.`
                }),
                { status: 400, headers: { "content-type": "application/json" } }
              );
            }
            voiceEmotion = rawEmotion;
          }
          const result = await this.replyToChannel(channelId, text, {
            attachment: body.attachment,
            voiceText: voiceText || void 0,
            voiceEmotion,
            replyToMsgId: typeof body.replyToMsgId === "string" ? body.replyToMsgId.trim() || void 0 : void 0,
            proactive: body.proactive === true
          });
          return { ok: true, channelId, ...result };
        },
        "Send a text, media (image/audio/video/file), or TTS SILK voice message via official QQ Bot API"
      )
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/actions/message.recall",
        async (routeCtx) => {
          if (routeCtx.method !== "POST") {
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" }
            });
          }
          if (routeCtx.body !== void 0 && (typeof routeCtx.body !== "object" || routeCtx.body === null || Array.isArray(routeCtx.body))) {
            return new Response(
              JSON.stringify({ error: "JSON object body required." }),
              { status: 400, headers: { "content-type": "application/json" } }
            );
          }
          const body = routeCtx.body || {};
          if (typeof body.channelId !== "string" || typeof body.messageId !== "string") {
            return new Response(
              JSON.stringify({ error: "channelId and messageId must be non-empty strings." }),
              { status: 400, headers: { "content-type": "application/json" } }
            );
          }
          const channelId = body.channelId.trim();
          const messageId = body.messageId.trim();
          if (!channelId || !messageId) {
            return new Response(
              JSON.stringify({ error: "channelId and messageId are required." }),
              { status: 400, headers: { "content-type": "application/json" } }
            );
          }
          await this.recallMessage(channelId, messageId);
          return { ok: true, channelId, messageId, recalled: true };
        },
        "Recall a previously sent C2C or Group QQ Bot message"
      )
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/actions/probe",
        async (routeCtx) => {
          if (routeCtx.method !== "POST") {
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" }
            });
          }
          const body = routeCtx.body || {};
          return await this.probeConnection(body);
        },
        "Live-verify QQ Bot OAuth2 token exchange and official /gateway reachability"
      )
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/actions/reconfigure",
        async (routeCtx) => {
          if (routeCtx.method !== "POST") {
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" }
            });
          }
          const body = routeCtx.body || {};
          const waitReadyMs = typeof body.waitReadyMs === "number" && body.waitReadyMs >= 0 ? Math.min(body.waitReadyMs, 15e3) : 6e3;
          const result = await this.reconfigureAndWait(body, waitReadyMs);
          return {
            ok: result.ok,
            error: result.error,
            status: this.getStatus()
          };
        },
        "Hot-reconfigure QQ Bot credentials/transport and wait briefly for WebSocket READY"
      )
    );
    if (this.config.transport === "webhook" && this.exposeRouterWebhook) {
      handles.push(
        ctx.router.serve(
          "/world/qqbot/webhook",
          async (routeCtx) => {
            if (routeCtx.method !== "POST") {
              return new Response(JSON.stringify({ error: "Method not allowed" }), {
                status: 405,
                headers: { "content-type": "application/json" }
              });
            }
            if (!routeCtx.rawBodyBytes) {
              return new Response(
                JSON.stringify({ error: "Router adapter did not supply raw request body bytes." }),
                { status: 500, headers: { "content-type": "application/json" } }
              );
            }
            return await this.handleWebhookRequest(routeCtx.headers, routeCtx.rawBodyBytes);
          },
          "Official QQ Bot HTTPS Webhook endpoint (Ed25519 verified)"
        )
      );
    }
    handles.push(
      ctx.router.serve(
        "/world/qqbot/observer/push",
        async (routeCtx) => {
          if (routeCtx.method !== "POST") {
            return new Response(JSON.stringify({ error: "Method not allowed" }), {
              status: 405,
              headers: { "content-type": "application/json" }
            });
          }
          if (!this.verifyObserverToken(routeCtx.headers, routeCtx.query, routeCtx.rawBody)) {
            return new Response(JSON.stringify({ error: "Unauthorized observer push token" }), {
              status: 401,
              headers: { "content-type": "application/json" }
            });
          }
          const faces = this.ingestObserverPush(routeCtx.body);
          return {
            ok: true,
            accepted: faces.length,
            faces,
            observer: this.getObserverStatus()
          };
        },
        "Push-only SnowLuma / OneBot 11 observer event intake for QQ marketface enrichment"
      )
    );
    handles.push(
      ctx.router.serve(
        "/world/qqbot/observer/faces",
        async (routeCtx) => {
          const afterMessageId = routeCtx.query.get("afterMessageId")?.trim() || routeCtx.query.get("after_message_id")?.trim() || void 0;
          const afterTsRaw = routeCtx.query.get("afterTimestamp") || routeCtx.query.get("after_timestamp");
          const afterTimestamp = afterTsRaw && Number.isFinite(Number(afterTsRaw)) ? Number(afterTsRaw) : void 0;
          const channelId = routeCtx.query.get("channel")?.trim() || routeCtx.query.get("channelId")?.trim() || void 0;
          const groupId = routeCtx.query.get("groupId")?.trim() || routeCtx.query.get("group_id")?.trim() || void 0;
          const summaryRaw = routeCtx.query.get("summary")?.trim();
          const summary = summaryRaw ? normalizeFaceSummary(summaryRaw) : void 0;
          const limitRaw = Number(routeCtx.query.get("limit") || 30);
          const refresh = routeCtx.query.get("refresh") === "1" || routeCtx.query.get("refresh") === "true";
          if (refresh && this.wsObserver.isConnected) {
            await this.refreshObserverFacesFromWs({ groupId }).catch(() => {
            });
          }
          let result = this.store.queryObserverFacesAfter({
            afterMessageId,
            afterTimestamp,
            channelId,
            summary,
            limit: Number.isFinite(limitRaw) ? limitRaw : 30
          });
          if (afterMessageId && !result.foundAnchor) {
            return new Response(
              JSON.stringify({
                error: `Message ID '${afterMessageId}' not found in qqbot world store.`,
                afterMessageId,
                observer: this.getObserverStatus()
              }),
              { status: 404, headers: { "content-type": "application/json" } }
            );
          }
          if (!refresh && result.faces.length === 0 && this.wsObserver.isConnected) {
            const added = await this.refreshObserverFacesFromWs({ groupId }).catch(() => 0);
            if (added > 0) {
              result = this.store.queryObserverFacesAfter({
                afterMessageId,
                afterTimestamp,
                channelId,
                summary,
                limit: Number.isFinite(limitRaw) ? limitRaw : 30
              });
            }
          }
          return {
            world: "qqbot",
            anchorMessageId: result.anchorMessageId ?? null,
            anchorTimestamp: result.anchorTimestamp,
            faces: result.faces,
            observer: this.getObserverStatus()
          };
        },
        "Query pushed/WS-fetched QQ marketface/sticker events after a given message ID or timestamp"
      )
    );
    this.wsObserver.start();
    if (!this.getObserverStatus().configured && !this.getObserverStatus().active && !this.warnedNoObserverAtStartup) {
      this.warnedNoObserverAtStartup = true;
      console.warn(`[EMA QQBot Warning] ${QQBOT_OFFICIAL_FACE_LIMIT_WARNING}`);
    }
    if (this.config.transport === "websocket" && this.auth && this.rest) {
      this.startGateway();
    }
    return {
      dispose: () => {
        this.wsObserver.dispose();
        if (this.gateway) {
          this.gateway.close();
          this.gateway = null;
        }
        for (const h of handles) {
          h.dispose();
        }
        this.ctx = null;
      }
    };
  }
  interact(ctx, _actor, id, ...args) {
    const content = typeof args[0] === "string" ? args[0] : "";
    if (content) {
      void this.replyToChannel(id, content).catch(() => {
      });
    }
    this.ctx = ctx;
    return { dispose: () => {
    } };
  }
  /**
   * Accepts an inbound Reverse OneBot 11 Universal WebSocket upgrade from SnowLuma / NapCat
   * (`wsClients` pointing at `/world/qqbot/observer/ws`).
   */
  handleObserverWsUpgrade(req, socket, head) {
    return this.wsObserver.handleHttpUpgrade(req, socket, head);
  }
  /**
   * Actively queries `get_group_msg_history` over the live OneBot 11 Universal WebSocket
   * to pull recent group messages (with real `mface` / `image` CDN URLs) into `observer_faces`.
   */
  async refreshObserverFacesFromWs(options = {}) {
    if (!this.wsObserver.isConnected) return 0;
    const wsStatus = this.wsObserver.getStatus();
    const targetGroups = /* @__PURE__ */ new Set();
    if (options.groupId?.trim()) {
      targetGroups.add(options.groupId.trim());
    } else {
      for (const g of wsStatus.observedGroups) targetGroups.add(g);
      for (const g of this.config.observerGroups ?? []) {
        if (g.trim()) targetGroups.add(g.trim());
      }
      const recent = this.store.queryObserverFacesAfter({ afterTimestamp: 0, limit: 50 });
      for (const f of recent.faces) {
        if (f.groupId) targetGroups.add(f.groupId);
      }
    }
    if (targetGroups.size === 0) return 0;
    let added = 0;
    const nowMs = this.now();
    for (const gid of targetGroups) {
      let messages;
      try {
        messages = await this.wsObserver.fetchGroupHistory(gid, { count: options.count ?? 15 });
      } catch {
        continue;
      }
      for (const msg of messages) {
        const normalizedPayload = {
          ...msg,
          post_type: typeof msg.post_type === "string" ? msg.post_type : "message",
          message_type: typeof msg.message_type === "string" ? msg.message_type : "group",
          group_id: msg.group_id ?? gid
        };
        this.maybeRecordObserverGroupContext(normalizedPayload, nowMs, true);
        const extracted = extractObserverFacesFromPushPayload(normalizedPayload, nowMs);
        for (const face of extracted) {
          const existing = this.store.findRecentObserverFace({
            summary: face.summary,
            aroundTimestamp: face.eventTime,
            windowMs: 5e3
          });
          if (existing && existing.url === face.url && existing.sourceMsgId === face.sourceMsgId) {
            continue;
          }
          this.store.recordObserverFace(face, { nowMs });
          added += 1;
        }
      }
    }
    return added;
  }
  /**
   * Called right before an `InputBatcher` batch is dispatched to Gemini:
   *  1. If any message has unenriched `<faceType=4>` labels, enriches them via local observer/WS.
   *  2. If observer group context is explicitly opted in (`observerContextMessages > 0` + explicit
   *     `observerGroupMap`), attaches ephemeral recent chatter from the expiring ring buffer onto
   *     the in-memory dispatch copy ONLY (never persisted to SQLite `messages` or history APIs!).
   */
  async ensureBatchFacesEnriched(batch) {
    const nowMs = this.now();
    const contextLimit = this.getEffectiveObserverContextLimit();
    let anyNeedsFaceEnrich = false;
    for (const item of batch) {
      const labels = Array.isArray(item.metadata?.rawMarketFaceLabels) ? item.metadata.rawMarketFaceLabels.map(String) : [];
      if (labels.length > 0 && (!item.attachments || item.attachments.length === 0)) {
        anyNeedsFaceEnrich = true;
        break;
      }
    }
    let wsRefreshed = false;
    const enriched = [];
    for (let idx = 0; idx < batch.length; idx++) {
      const item = batch[idx];
      let nextItem = item;
      if (anyNeedsFaceEnrich) {
        const labels = Array.isArray(item.metadata?.rawMarketFaceLabels) ? item.metadata.rawMarketFaceLabels.map(String) : [];
        if (labels.length > 0 && (!item.attachments || item.attachments.length === 0)) {
          const nextAttachments = [];
          const seenUrls = /* @__PURE__ */ new Set();
          for (const label of labels) {
            let matched = this.store.findRecentObserverFace({
              summary: label,
              aroundTimestamp: item.timestamp,
              windowMs: 25e3,
              channelId: item.partId
            });
            if (!matched && !wsRefreshed && this.wsObserver.isConnected) {
              wsRefreshed = true;
              await this.refreshObserverFacesFromWs().catch(() => {
              });
              matched = this.store.findRecentObserverFace({
                summary: label,
                aroundTimestamp: item.timestamp,
                windowMs: 25e3,
                channelId: item.partId
              });
            }
            if (matched && !seenUrls.has(matched.url)) {
              seenUrls.add(matched.url);
              this.store.markObserverFaceMatched(matched.seq, item.id);
              const att = {
                kind: "sticker",
                url: matched.url,
                mimeType: matched.url.endsWith(".gif") ? "image/gif" : "image/png",
                fileName: `${label}.png`,
                platformRef: matched.packageId ? `mface:${matched.packageId}:${matched.emojiId ?? ""}` : "observer_mface"
              };
              nextAttachments.push(att);
              this.store.appendMessageAttachments(item.id, [att]);
            }
          }
          if (nextAttachments.length > 0) {
            nextItem = { ...nextItem, attachments: nextAttachments };
          }
        }
      }
      if (idx === 0 && contextLimit > 0) {
        const parsedCh = parseQQBotChannelId(nextItem.partId);
        if (parsedCh?.scope === "group") {
          const obsGroupId = this.resolveObserverGroupIdForOfficialGroup(
            nextItem.partId,
            parsedCh.openId
          );
          if (obsGroupId) {
            const recent = this.observerContext.getRecent({
              groupId: obsGroupId,
              limit: contextLimit,
              beforeMs: nextItem.timestamp + 2e3,
              nowMs,
              excludeText: nextItem.content
            });
            if (recent.length > 0) {
              nextItem = {
                ...nextItem,
                metadata: {
                  ...nextItem.metadata ?? {},
                  recentGroupContext: recent.map((m) => ({
                    sender: m.senderName,
                    text: m.text,
                    eventTime: m.eventTime
                  }))
                }
              };
            }
          }
        }
      }
      enriched.push(nextItem);
    }
    return enriched;
  }
  getObserverStatus() {
    const stats = this.store.getObserverStats();
    const ctxEnabled = this.getEffectiveObserverContextLimit() > 0;
    const ctxStats = ctxEnabled ? this.observerContext.getStats(this.now()) : { messageCount: 0 };
    const ws = this.wsObserver.getStatus();
    const configured = Boolean(this.config.observerToken?.trim() || this.config.observerWsUrl?.trim());
    const active = ws.connected || this.observerPushCount > 0 || stats.lastPushAt !== null;
    const warning = active ? null : configured ? QQBOT_OBSERVER_WAITING_NOTE : QQBOT_OFFICIAL_FACE_LIMIT_WARNING;
    return {
      configured,
      active,
      pushEndpoint: "/world/qqbot/observer/push",
      wsEndpoint: "/world/qqbot/observer/ws",
      queryEndpoint: "/world/qqbot/observer/faces",
      pushCount: this.observerPushCount,
      cachedFacesCount: stats.cachedFacesCount,
      contextEnabled: ctxEnabled,
      contextBufferedMessagesCount: ctxStats.messageCount,
      liveFlowForwardedCount: this.observerLiveFlowForwardedCount,
      lastPushAt: stats.lastPushAt,
      ws,
      warning
    };
  }
  /**
   * Observer group chatter capture is strictly opt-in: requires `observerContextMessages > 0`,
   * an explicit `observerGroupMap` allowlist, and an authenticated observer source (`observerToken`
   * or authenticated WS). Setting `observerContextMessages = 0` disables and clears the buffer.
   */
  getEffectiveObserverContextLimit() {
    const raw2 = this.config.observerContextMessages ?? 0;
    if (!Number.isInteger(raw2) || raw2 <= 0) {
      this.observerContext.clear();
      return 0;
    }
    const allowed = this.getAllowedObserverGroupIds();
    if (allowed.size === 0) {
      this.observerContext.clear();
      return 0;
    }
    return Math.min(raw2, 15);
  }
  getAllowedObserverGroupIds() {
    const allowed = /* @__PURE__ */ new Set();
    const map = this.config.observerGroupMap;
    if (map && typeof map === "object") {
      for (const target of Object.values(map)) {
        const clean = typeof target === "string" ? target.trim() : "";
        if (clean) allowed.add(clean);
      }
    }
    return allowed;
  }
  maybeRecordObserverGroupContext(body, nowMs, authenticatedSource) {
    const limit = this.getEffectiveObserverContextLimit();
    if (limit <= 0) return;
    if (!authenticatedSource) return;
    const allowedGroups = this.getAllowedObserverGroupIds();
    if (allowedGroups.size === 0) return;
    const ctxMsg = extractObserverGroupMessageFromPushPayload(body, nowMs);
    if (!ctxMsg || !allowedGroups.has(ctxMsg.groupId)) return;
    this.observerContext.record(ctxMsg, nowMs);
    this.maybeForwardObserverLiveFlow(ctxMsg, body, nowMs);
  }
  resolveOfficialChannelForObserverGroup(observerGroupId) {
    const map = this.config.observerGroupMap;
    if (!map || typeof map !== "object") return null;
    for (const [k, v] of Object.entries(map)) {
      if (typeof v === "string" && v.trim() === observerGroupId) {
        const cleanKey = k.trim();
        if (cleanKey.startsWith("qqbot:group:")) {
          return { channelId: cleanKey, groupOpenId: cleanKey.slice("qqbot:group:".length) };
        }
        return { channelId: `qqbot:group:${cleanKey}`, groupOpenId: cleanKey };
      }
    }
    return null;
  }
  /**
   * QQ Group `@`-free Live-Flow Follow-Up:
   * When a user recently `@`-mentioned the companion in a mapped group (within 8 minutes) and an
   * active passive reply window still has quota, forwards subsequent non-`@` observer messages into
   * `inputBatcher` tagged with `observerFollowUp: true` so the companion can sustain a natural
   * back-and-forth conversation without forcing the user to `@` on every single bubble.
   */
  maybeForwardObserverLiveFlow(ctxMsg, rawBody, nowMs) {
    const LIVE_FLOW_WINDOW_MS = 8 * 6e4;
    const mapped = this.resolveOfficialChannelForObserverGroup(ctxMsg.groupId);
    if (!mapped) return;
    const flow = this.liveFlowByChannel.get(mapped.channelId);
    if (!flow || flow.closingCueSeen) return;
    const anchorMs = Math.max(flow.lastAtMs, flow.lastBotReplyMs || 0);
    if (nowMs - anchorMs > LIVE_FLOW_WINDOW_MS) return;
    const raw2 = rawBody && typeof rawBody === "object" ? rawBody : {};
    if (raw2.user_id !== void 0 && raw2.self_id !== void 0 && String(raw2.user_id) === String(raw2.self_id)) {
      return;
    }
    const content = (ctxMsg.text || "").trim();
    if (!content) return;
    const hasExplicitAtSegment = Array.isArray(raw2.message) && raw2.message.some((seg) => seg && typeof seg === "object" && seg.type === "at");
    const rawMsgStr = typeof raw2.raw_message === "string" ? raw2.raw_message : "";
    if (hasExplicitAtSegment || /\[CQ:at,/i.test(rawMsgStr)) {
      return;
    }
    if (flow.lastBotReplyText && nowMs - flow.lastBotReplyMs <= 2e4 && content === flow.lastBotReplyText) {
      return;
    }
    if (flow.lastOfficialText && nowMs - flow.lastAtMs <= 8e3 && content === flow.lastOfficialText) {
      return;
    }
    const activeWindow = this.store.getActiveReplyWindow(mapped.channelId, nowMs);
    if (!activeWindow) return;
    const dedupeKey = ctxMsg.messageId ? `msg:${ctxMsg.groupId}:${ctxMsg.messageId}` : `txt:${ctxMsg.groupId}:${ctxMsg.userId}:${Math.floor(nowMs / 2e3)}:${content.slice(0, 40)}`;
    if (this.seenObserverFlowIds.has(dedupeKey)) return;
    this.seenObserverFlowIds.add(dedupeKey);
    if (this.seenObserverFlowIds.size > 300) {
      const oldest = this.seenObserverFlowIds.values().next().value;
      if (oldest) this.seenObserverFlowIds.delete(oldest);
    }
    if (/(晚安|去睡了|睡啦|先去忙|去忙了|忙去了|回头聊|下次聊|拜拜|先撤了|先下了)/i.test(content)) {
      flow.closingCueSeen = true;
    } else {
      flow.lastAtMs = nowMs;
    }
    const obsInput = {
      id: `obs_flow_${ctxMsg.messageId || nowMs}_${crypto5.randomBytes(2).toString("hex")}`,
      world: "qqbot",
      partId: mapped.channelId,
      sender: {
        id: `obs:${ctxMsg.userId || "member"}`,
        name: ctxMsg.senderName || "\u7FA4\u53CB"
      },
      content,
      timestamp: nowMs,
      metadata: {
        eventType: "OBSERVER_LIVE_FLOW",
        observerFollowUp: true,
        observerGroupId: ctxMsg.groupId,
        groupOpenId: mapped.groupOpenId,
        ...flow.targetPersona ? { targetPersona: flow.targetPersona } : {}
      }
    };
    this.observerLiveFlowForwardedCount += 1;
    this.inboundCount += 1;
    this.lastInboundAt = nowMs;
    this.lastInboundSummary = `[\u70ED\u804A] ${obsInput.sender.name}: ${obsInput.content.slice(0, 44)}`;
    this.ctx?.inputBatcher.push(obsInput);
    if (this.onInbound) {
      const hook = this.onInbound;
      setImmediate(() => {
        void Promise.resolve().then(async () => {
          await hook(obsInput, {
            eventType: "OBSERVER_LIVE_FLOW",
            data: { group_openid: mapped.groupOpenId, content, observer: true }
          });
          this.lastDispatchError = null;
        }).catch((err) => {
          this.lastDispatchError = formatFriendlyQQBotError(err);
          this.onError?.(err instanceof Error ? err : new Error(String(err)));
        });
      });
    }
  }
  /**
   * Strictly maps an official QQ Bot `group_openid` (or `qqbot:group:<openid>`) to a OneBot
   * numeric `group_id` via the explicit `observerGroupMap` allowlist ONLY.
   * Always fails closed (`null`) if no explicit mapping exists — never guesses group equivalence.
   */
  resolveObserverGroupIdForOfficialGroup(channelId, groupOpenId) {
    const map = this.config.observerGroupMap;
    if (!map) return null;
    if (Object.hasOwn(map, channelId) && map[channelId].trim()) {
      return map[channelId].trim();
    }
    if (groupOpenId && Object.hasOwn(map, groupOpenId) && map[groupOpenId].trim()) {
      return map[groupOpenId].trim();
    }
    return null;
  }
  verifyObserverToken(headers, query, rawBody) {
    const expected = this.config.observerToken?.trim();
    if (!expected) return true;
    const sigHeader = headers?.get("x-signature")?.trim() || "";
    if (sigHeader.toLowerCase().startsWith("sha1=") && typeof rawBody === "string") {
      const providedHex = sigHeader.slice(5).trim().toLowerCase();
      const expectedHex = crypto5.createHmac("sha1", expected).update(rawBody, "utf8").digest("hex");
      const a2 = Buffer.from(providedHex, "utf8");
      const b2 = Buffer.from(expectedHex, "utf8");
      if (a2.length === b2.length && crypto5.timingSafeEqual(a2, b2)) {
        return true;
      }
      return false;
    }
    const authHeader = headers?.get("authorization") || "";
    const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    const provided = bearer || headers?.get("x-observer-token")?.trim() || query?.get("access_token")?.trim() || query?.get("token")?.trim() || "";
    if (!provided) return false;
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) return false;
    return crypto5.timingSafeEqual(a, b);
  }
  /**
   * Ingests a pushed SnowLuma / OneBot 11 / custom observer face payload (zero pull, zero timeout),
   * persists extracted faces into `observer_faces`, and immediately enriches any recently arrived
   * official `<faceType=4>` message whose SnowLuma push landed slightly later.
   */
  ingestObserverPush(body) {
    const nowMs = this.now();
    this.observerPushCount += 1;
    const authenticatedSource = Boolean(this.config.observerToken?.trim() || this.wsObserver.isConnected);
    this.maybeRecordObserverGroupContext(body, nowMs, authenticatedSource);
    const extracted = extractObserverFacesFromPushPayload(body, nowMs);
    const saved = [];
    for (const face of extracted) {
      const record = this.store.recordObserverFace(face, { nowMs });
      saved.push(record);
      const pendingMsg = this.store.findRecentUnmatchedFaceMessage({
        summary: record.summary,
        aroundTimestamp: record.eventTime,
        windowMs: 2e4,
        url: record.url
      });
      if (pendingMsg) {
        const attachment = {
          kind: "sticker",
          url: record.url,
          mimeType: record.url.endsWith(".gif") ? "image/gif" : "image/png",
          fileName: `${record.summary}.png`,
          platformRef: record.packageId ? `mface:${record.packageId}:${record.emojiId ?? ""}` : "observer_mface"
        };
        this.store.appendMessageAttachments(pendingMsg.itemId, [attachment]);
        this.store.markObserverFaceMatched(record.seq, pendingMsg.itemId);
        record.matchedMsgId = pendingMsg.itemId;
        if (this.onObserverFaceLateMatch) {
          Promise.resolve(
            this.onObserverFaceLateMatch({
              messageId: pendingMsg.itemId,
              channelId: pendingMsg.channelId,
              senderId: pendingMsg.senderId,
              senderName: pendingMsg.senderName,
              summary: record.summary,
              attachment,
              timestamp: record.eventTime,
              targetPersona: pendingMsg.targetPersona
            })
          ).catch((err) => {
            console.error("[EMA QQBot] Error in onObserverFaceLateMatch:", err);
          });
        }
      }
    }
    return saved;
  }
  getStatus() {
    const nowMs = this.now();
    const observer = this.getObserverStatus();
    const gatewayHealth = this.gateway ? this.gateway.getHealth(nowMs) : null;
    const alerts = [];
    if (gatewayHealth?.alert && gatewayHealth.severity !== "ok") {
      alerts.push({
        source: "gateway",
        severity: gatewayHealth.severity,
        message: gatewayHealth.alert
      });
    }
    if (observer.ws.health !== "ok") {
      alerts.push({
        source: "observer",
        severity: observer.ws.health,
        message: `OneBot WS \u89C2\u5BDF\u8005\u5DF2\u65AD\u8FDE ${Math.round(observer.ws.disconnectedDurationMs / 1e3)}s\uFF08\u91CD\u8FDE\u5931\u8D25 ${observer.ws.consecutiveFailures} \u6B21\uFF09\u3002`
      });
    }
    for (const perm of this.proactiveGroupPermissions.values()) {
      if (perm.status === "denied") {
        alerts.push({
          source: "permission",
          severity: "warning",
          code: perm.code,
          channelId: perm.channelId,
          message: `\u7FA4\u4E3B\u52A8\u53D1\u8A00\u6743\u9650\u672A\u5F00\u542F\uFF08${perm.code}\uFF09\uFF1A${perm.guidance}`
        });
      }
    }
    const warnings = [
      ...observer.warning ? [observer.warning] : [],
      ...alerts.map((a) => a.message)
    ];
    return {
      world: "qqbot",
      configured: this.isConfigured,
      appId: this.config.appId || "",
      transport: this.config.transport,
      sandbox: this.config.sandbox,
      gatewayState: this.gatewayState,
      gatewayHealth,
      dispatchMode: this.onInbound ? "active-hook" : "storage-and-routes",
      defaultPersona: this.config.defaultPersona || null,
      channelsCount: this.store.listChannels().length,
      inboundCount: this.inboundCount,
      replyCount: this.replyCount,
      lastInboundSummary: this.lastInboundSummary,
      lastInboundAt: this.lastInboundAt,
      lastUnhandledEventType: this.lastUnhandledEventType,
      lastError: this.lastError,
      lastDispatchError: this.lastDispatchError,
      voiceCapable: Boolean(this.resolveTtsSynthesizer()?.isConfigured),
      proactiveGroupPermissions: [...this.proactiveGroupPermissions.values()].map((p) => ({
        channelId: p.channelId,
        status: p.status,
        code: p.code,
        detectedAt: p.detectedAt,
        guidance: p.guidance
      })),
      observer,
      alerts,
      warnings
    };
  }
  settleReadyWaiters(result) {
    const waiters = this.readyWaiters.splice(0, this.readyWaiters.length);
    for (const resolve of waiters) {
      resolve(result);
    }
  }
  startGateway() {
    if (!this.auth || !this.rest) return;
    if (this.gateway) {
      this.gateway.close();
      this.gateway = null;
    }
    this.gateway = new QQBotGatewayClient({
      auth: this.auth,
      rest: this.rest,
      webSocketFactory: this.webSocketFactory,
      now: this.now,
      onStateChange: (state) => {
        if (state === "ready") {
          this.lastError = null;
          this.settleReadyWaiters({ ready: true });
        } else if (state === "closed") {
          this.settleReadyWaiters({ ready: false, error: this.lastError || "WebSocket \u8FDE\u63A5\u5DF2\u5173\u95ED" });
        }
      },
      onError: (err) => {
        this.lastError = formatFriendlyQQBotError(err);
        this.onError?.(err);
        if (this.gateway?.state === "closed") {
          this.settleReadyWaiters({ ready: false, error: this.lastError });
        }
      },
      onEvent: async (env) => {
        await this.handleInboundEvent(env);
      }
    });
    void this.gateway.connect();
  }
  /**
   * Live-probes Tencent OAuth2 token exchange and official `/gateway` reachability
   * without mutating the running gateway or exposing `appSecret`.
   */
  async probeConnection(override = {}) {
    const candidate = {
      ...this.config,
      ...override,
      appId: typeof override.appId === "string" ? override.appId.trim() : this.config.appId,
      sandbox: override.sandbox !== void 0 ? Boolean(override.sandbox) : this.config.sandbox
    };
    let secret = "";
    try {
      secret = resolveQQBotAppSecret(candidate);
    } catch (err) {
      return { ok: false, error: formatFriendlyQQBotError(err) };
    }
    if (!candidate.appId || !secret) {
      return { ok: false, error: "\u8BF7\u586B\u5199\u5B8C\u6574\u7684 AppID \u548C AppSecret\u3002" };
    }
    try {
      const auth = !override.appId && !override.appSecret && !override.appSecretFile && this.auth ? this.auth : createQQBotTokenManager({ appId: candidate.appId, appSecret: secret });
      const rest = !override.appId && !override.appSecret && !override.appSecretFile && override.sandbox === void 0 && this.rest ? this.rest : createQQBotRestClient({ auth, sandbox: candidate.sandbox });
      await auth.getAccessToken();
      const gatewayUrl = await rest.getGatewayUrl();
      return { ok: true, gatewayUrl };
    } catch (err) {
      return { ok: false, error: formatFriendlyQQBotError(err) };
    }
  }
  /**
   * Hot-reconfigures credentials, transport, and persona routing at runtime and
   * reconnects the WebSocket Gateway immediately with zero host restart.
   */
  reconfigure(next) {
    const prevSecret = this.tryResolveSecret();
    const nextConfig = {
      ...this.config,
      ...next,
      appId: typeof next.appId === "string" ? next.appId.trim() : this.config.appId,
      transport: next.transport ?? this.config.transport,
      sandbox: next.sandbox !== void 0 ? Boolean(next.sandbox) : this.config.sandbox,
      defaultPersona: next.defaultPersona !== void 0 ? next.defaultPersona : this.config.defaultPersona
    };
    let nextSecret = "";
    try {
      nextSecret = resolveQQBotAppSecret(nextConfig);
    } catch {
      nextSecret = "";
    }
    const transportChanged = nextConfig.appId !== this.config.appId || nextSecret !== prevSecret || nextConfig.transport !== this.config.transport || nextConfig.sandbox !== this.config.sandbox;
    this.config = nextConfig;
    this.lastDispatchError = null;
    if (!transportChanged && this.gateway && this.gateway.state === "ready") {
      return;
    }
    this.settleReadyWaiters({ ready: false, error: "reconfigured" });
    if (this.gateway) {
      this.gateway.close();
      this.gateway = null;
    }
    this.lastError = null;
    this.auth = this.config.appId && nextSecret ? createQQBotTokenManager({ appId: this.config.appId, appSecret: nextSecret }) : null;
    this.rest = this.auth ? createQQBotRestClient({ auth: this.auth, sandbox: this.config.sandbox }) : null;
    if (this.ctx && this.config.transport === "websocket" && this.auth && this.rest) {
      this.startGateway();
    }
  }
  /**
   * Reconfigures and (in WebSocket mode) waits up to `timeoutMs` for Tencent's `READY` event
   * or an immediate terminal close error so Studio UI displays real online status right away.
   */
  async reconfigureAndWait(next, timeoutMs = 6e3) {
    this.reconfigure(next);
    if (this.config.transport !== "websocket" || !this.gateway) {
      return { ok: true, ready: false };
    }
    if (this.gateway.state === "ready") {
      return { ok: true, ready: true };
    }
    if (timeoutMs <= 0) {
      return { ok: true, ready: false };
    }
    return await new Promise((resolve) => {
      const timer = setTimeout(() => {
        const idx = this.readyWaiters.indexOf(onSettled);
        if (idx >= 0) this.readyWaiters.splice(idx, 1);
        resolve({
          ok: !this.lastError,
          ready: this.gateway?.state === "ready",
          error: this.lastError ?? void 0
        });
      }, timeoutMs);
      const onSettled = (res) => {
        clearTimeout(timer);
        resolve({
          ok: res.ready,
          ready: res.ready,
          error: res.error
        });
      };
      this.readyWaiters.push(onSettled);
    });
  }
  /**
   * Handles an inbound official QQ Bot HTTP Webhook payload:
   * - `op: 13`: strictly validates `event_ts` (digits) + `plain_token` (`[A-Za-z0-9._-]`) so the
   *   signed domain is mathematically disjoint from `op: 0` JSON objects, and returns `{ plain_token, signature }`.
   * - `op: 0`: verifies `X-Signature-Ed25519` + `X-Signature-Timestamp` against exact wire bytes
   *   fail-closed (`401` on failure), persists durably in SQLite, returns `{ op: 12, d: 0 }` immediately,
   *   and runs async `onInbound` hook outside the webhook ACK path.
   */
  async handleWebhookRequest(headers, rawBody) {
    const secret = this.tryResolveSecret();
    if (!secret) {
      return new Response(JSON.stringify({ error: "QQ Bot appSecret is not configured." }), {
        status: 503,
        headers: { "content-type": "application/json" }
      });
    }
    const rawBytes = typeof rawBody === "string" ? Buffer.from(rawBody, "utf8") : rawBody;
    const bodyText = typeof rawBody === "string" ? rawBody : Buffer.from(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength).toString("utf8");
    let parsed;
    try {
      parsed = JSON.parse(bodyText);
    } catch {
      return new Response(JSON.stringify({ error: "Invalid JSON webhook payload." }), {
        status: 400,
        headers: { "content-type": "application/json" }
      });
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return new Response(JSON.stringify({ error: "Webhook payload must be a JSON object." }), {
        status: 400,
        headers: { "content-type": "application/json" }
      });
    }
    const payload = parsed;
    if (payload.op === 13) {
      const plainToken = typeof payload.d?.plain_token === "string" ? payload.d.plain_token : "";
      const eventTs = typeof payload.d?.event_ts === "string" ? payload.d.event_ts : "";
      if (!/^\d{1,20}$/.test(eventTs) || !/^[A-Za-z0-9._-]{1,256}$/.test(plainToken)) {
        return new Response(JSON.stringify({ error: "Invalid plain_token or event_ts." }), {
          status: 400,
          headers: { "content-type": "application/json" }
        });
      }
      const signed = signQQBotWebhookChallenge(secret, eventTs, plainToken);
      return new Response(JSON.stringify(signed), {
        status: 200,
        headers: { "content-type": "application/json" }
      });
    }
    const sig = headers?.get("x-signature-ed25519") ?? headers?.get("X-Signature-Ed25519");
    const ts = headers?.get("x-signature-timestamp") ?? headers?.get("X-Signature-Timestamp");
    if (!verifyQQBotWebhookSignature(secret, ts, rawBytes, sig)) {
      return new Response(JSON.stringify({ error: "Invalid Ed25519 webhook signature." }), {
        status: 401,
        headers: { "content-type": "application/json" }
      });
    }
    if (payload.op === 0 && typeof payload.t === "string" && payload.d) {
      await this.handleInboundEvent({
        eventType: payload.t,
        eventId: typeof payload.id === "string" ? payload.id : void 0,
        seq: typeof payload.s === "number" ? payload.s : null,
        data: payload.d
      });
    }
    return new Response(JSON.stringify({ op: 12, d: 0 }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  }
  /**
   * Normalizes an official `C2C_MESSAGE_CREATE`, `GROUP_AT_MESSAGE_CREATE`, or
   * `GROUP_MESSAGE_CREATE` (full group messages when enabled in QQ Open Platform) event
   * into `EmaInput`, atomically persists channel/message/cursor/reply-window in
   * `SqliteWorldStore`, and pushes newly accepted messages into `ctx.inputBatcher`.
   */
  async handleInboundEvent(envelope) {
    const { eventType, data } = envelope;
    if (eventType === "GROUP_MSG_REJECT" || eventType === "GROUP_MSG_RECEIVE") {
      const gId = typeof data.group_openid === "string" ? data.group_openid.trim() : "";
      if (gId) {
        const chId = `qqbot:group:${gId}`;
        if (eventType === "GROUP_MSG_REJECT") {
          const prev = this.proactiveGroupPermissions.get(chId);
          this.proactiveGroupPermissions.set(chId, {
            channelId: chId,
            status: "denied",
            code: "GROUP_MSG_REJECT",
            detectedAt: this.now(),
            guidance: "\u7FA4\u4E3B\u5DF2\u5173\u95ED\u4E3B\u52A8\u53D1\u8A00\u63A8\u9001\uFF0C\u8BF7\u5728\u624B\u673A QQ \u7FA4\u6210\u5458\u5217\u8868\u4E2D\u70B9\u5F00\u673A\u5668\u4EBA\u8D44\u6599\u5361 -> \u53F3\u4E0A\u89D2\u8BBE\u7F6E -> \u5F00\u542F\u300C\u673A\u5668\u4EBA\u4E3B\u52A8\u5728\u7FA4\u804A\u5185\u53D1\u8A00\u300D\u5F00\u5173",
            passiveHintSent: prev?.passiveHintSent ?? false
          });
        } else {
          this.proactiveGroupPermissions.set(chId, {
            channelId: chId,
            status: "allowed",
            code: "GROUP_MSG_RECEIVE",
            detectedAt: this.now(),
            guidance: "\u7FA4\u4E3B\u5DF2\u5F00\u542F\u673A\u5668\u4EBA\u4E3B\u52A8\u53D1\u8A00\u6743\u9650",
            passiveHintSent: false
          });
        }
      }
      return null;
    }
    const isGroup = eventType === "GROUP_AT_MESSAGE_CREATE" || eventType === "GROUP_MESSAGE_CREATE";
    if (eventType !== "C2C_MESSAGE_CREATE" && !isGroup) {
      if (eventType && eventType !== "READY" && eventType !== "RESUMED") {
        this.lastUnhandledEventType = eventType;
      }
      return null;
    }
    const msgId = typeof data.id === "string" ? data.id : "";
    const rawContent = typeof data.content === "string" ? data.content.trim() : "";
    const content = decodeQQFaceTags(rawContent);
    const author = data.author && typeof data.author === "object" ? data.author : {};
    const userOpenId = String(
      author.member_openid ?? author.user_openid ?? author.id ?? ""
    ).trim();
    const groupOpenId = isGroup ? String(data.group_openid ?? data.group_id ?? "").trim() : "";
    if (!msgId || !userOpenId || isGroup && !groupOpenId) {
      return null;
    }
    const channelId = isGroup ? `qqbot:group:${groupOpenId}` : `qqbot:c2c:${userOpenId}`;
    const senderName = this.config.aliases?.[userOpenId] || userOpenId;
    const channelTitle = isGroup ? this.config.aliases?.[groupOpenId] || `QQ Group ${groupOpenId.slice(0, 8)}` : senderName;
    const nowMs = this.now();
    const timestamp = typeof data.timestamp === "string" && !Number.isNaN(Date.parse(data.timestamp)) ? Date.parse(data.timestamp) : nowMs;
    let targetPersona;
    if (this.config.defaultPersona || this.config.personaByOpenId || this.importedPersonas.length > 0) {
      try {
        targetPersona = resolveQQBotTargetPersona(this.config, channelId, this.importedPersonas);
      } catch {
        targetPersona = void 0;
      }
    }
    const baseAttachments = normalizeAttachments(data.attachments) ?? [];
    const marketFaceLabels = extractOfficialMarketFaceLabels(rawContent);
    let faceEnrichmentWarning;
    if (marketFaceLabels.length > 0) {
      const obsStatus = this.getObserverStatus();
      const matchedUrls = new Set(
        baseAttachments.map((a) => a.url).filter((u) => Boolean(u))
      );
      for (const label of marketFaceLabels) {
        const matched = this.store.findRecentObserverFace({
          summary: label,
          aroundTimestamp: timestamp,
          windowMs: 2e4,
          channelId
        });
        if (matched && !matchedUrls.has(matched.url)) {
          matchedUrls.add(matched.url);
          this.store.markObserverFaceMatched(matched.seq, msgId);
          baseAttachments.push({
            kind: "sticker",
            url: matched.url,
            mimeType: matched.url.endsWith(".gif") ? "image/gif" : "image/png",
            fileName: `${label}.png`,
            platformRef: matched.packageId ? `mface:${matched.packageId}:${matched.emojiId ?? ""}` : "observer_mface"
          });
        } else if (!matched && !obsStatus.active && !obsStatus.configured) {
          faceEnrichmentWarning = QQBOT_OFFICIAL_FACE_LIMIT_WARNING;
          if (!this.warnedNoObserverOnFace) {
            this.warnedNoObserverOnFace = true;
            console.warn(
              `[EMA QQBot Warning] \u6536\u5230\u5B98\u65B9\u534F\u8BAE\u8131\u654F\u8868\u60C5 ${label}\uFF0C\u4F46\u672A\u68C0\u6D4B\u5230 SnowLuma/OneBot Push \u76D1\u542C\u5668\uFF1A${QQBOT_OFFICIAL_FACE_LIMIT_WARNING}`
            );
          }
        }
      }
    }
    let permissionHint;
    if (isGroup) {
      const perm = this.proactiveGroupPermissions.get(channelId);
      if (perm && perm.status === "denied" && !perm.passiveHintSent) {
        perm.passiveHintSent = true;
        permissionHint = `\uFF08\u7CFB\u7EDF\u4E00\u6B21\u6027\u63D0\u9192\uFF1A\u4E4B\u524D\u5728\u672C\u7FA4\u4E3B\u52A8\u5192\u6CE1\u65F6\u56E0\u817E\u8BAF\u6743\u9650\u9650\u5236 ${perm.code} \u88AB\u62E6\u4E0B\uFF0C\u4F60\u53EF\u4EE5\u5728\u672C\u8F6E\u56DE\u590D\u91CC\u987A\u53E3\u81EA\u7136\u63D0\u4E00\u53E5\uFF0C\u8BF7\u7FA4\u4E3B\u5728\u624B\u673A QQ \u70B9\u5F00\u4F60\u7684\u673A\u5668\u4EBA\u8D44\u6599\u5361 -> \u53F3\u4E0A\u89D2\u8BBE\u7F6E -> \u6253\u5F00\u300C\u673A\u5668\u4EBA\u4E3B\u52A8\u5728\u7FA4\u804A\u5185\u53D1\u8A00\u300D\u5F00\u5173\uFF0C\u4E4B\u540E\u4E0D\u5FC5\u91CD\u590D\u63D0\u9192\u3002\uFF09`;
      }
    }
    const input = {
      id: msgId,
      world: "qqbot",
      partId: channelId,
      sender: {
        id: userOpenId,
        name: senderName
      },
      content,
      timestamp,
      attachments: baseAttachments.length > 0 ? baseAttachments : void 0,
      metadata: {
        eventType,
        groupOpenId: isGroup ? groupOpenId : void 0,
        userOpenId,
        ...marketFaceLabels.length > 0 ? { rawMarketFaceLabels: marketFaceLabels } : {},
        ...targetPersona ? { targetPersona } : {},
        ...faceEnrichmentWarning ? { faceEnrichmentWarning } : {},
        ...permissionHint ? { permissionHint } : {}
      }
    };
    const { inserted } = this.store.ingestInboundMessage(
      {
        channelId,
        kind: isGroup ? "group" : "c2c",
        title: channelTitle,
        updatedAt: timestamp
      },
      input,
      {
        ttlMs: PASSIVE_WINDOW_TTL_MS,
        maxReplies: PASSIVE_MAX_REPLIES_PER_MSG,
        nowMs
      }
    );
    if (inserted) {
      this.inboundCount += 1;
      this.lastInboundAt = nowMs;
      this.lastInboundSummary = `${input.sender.name}: ${input.content.slice(0, 48)}`;
      if (isGroup && groupOpenId) {
        const prevFlow = this.liveFlowByChannel.get(channelId);
        this.liveFlowByChannel.set(channelId, {
          channelId,
          groupOpenId,
          lastAtMs: nowMs,
          lastBotReplyMs: prevFlow?.lastBotReplyMs ?? 0,
          lastOfficialText: content.trim(),
          lastBotReplyText: prevFlow?.lastBotReplyText ?? "",
          targetPersona,
          closingCueSeen: false
        });
      }
      this.ctx?.inputBatcher.push(input);
      if (this.onInbound) {
        const hook = this.onInbound;
        setImmediate(() => {
          void Promise.resolve().then(async () => {
            await hook(input, envelope);
            this.lastDispatchError = null;
          }).catch((err) => {
            this.lastDispatchError = formatFriendlyQQBotError(err);
            this.onError?.(err instanceof Error ? err : new Error(String(err)));
          });
        });
      }
    }
    return input;
  }
  async recallMessage(channelId, messageId) {
    if (!this.rest) {
      throw new Error("[EMA QQBot] Cannot recall message: appId/appSecret is not configured.");
    }
    const parsed = parseQQBotChannelId(channelId);
    if (!parsed) {
      throw new Error(
        `[EMA QQBot] Invalid channelId '${channelId}'. Expected 'qqbot:c2c:<openid>' or 'qqbot:group:<group_openid>'.`
      );
    }
    const safeOpenId = assertValidQQPathSegment(parsed.openId, "channel openId");
    const safeMsgId = assertValidQQPathSegment(messageId, "messageId");
    const existing = this.store.getChannelMessageById(channelId, safeMsgId);
    const expectedBotSender = `bot:${this.config.appId || "qqbot"}`;
    if (!existing || existing.metadata?.direction !== "outbound" || existing.sender.id !== expectedBotSender) {
      throw new Error(
        "[EMA QQBot] Refusing recall: messageId is not an outbound message sent by this bot in the target channel."
      );
    }
    if (existing.metadata?.recalled === true) {
      throw new Error("[EMA QQBot] Message has already been recalled.");
    }
    if (parsed.scope === "group") {
      await this.rest.recallGroupMessage(safeOpenId, safeMsgId);
    } else {
      await this.rest.recallC2CMessage(safeOpenId, safeMsgId);
    }
    this.store.markMessageRecalled(channelId, safeMsgId, this.now());
  }
  /**
   * Sends a message to a `qqbot:c2c:<openid>` or `qqbot:group:<group_openid>` channel.
   *
   * Strict ordering (sol-reviewed):
   * 1. Pure local validation (channel, attachment Base64/URL XOR & <= 5 MiB, TTS config & fail-closed
   *    private-block sanitization, audio-no-text, audio passive-only gate).
   * 2. Atomic SQLite reservation (`consumeReplyWindow` or `reserveDailyQuota`) BEFORE paying for TTS
   *    or uploading media — prevents concurrent races on the last passive slot from double-calling TTS.
   * 3. TTS synthesis (if `voiceText`) -> QQ REST upload & send -> verify positive platform `result.id`.
   * 4. Persist strictly projected outbound record (no Base64, no unverified client paths/hashes) in an
   *    isolated try/catch so a logging failure never masks a platform-sent message.
   */
  async replyToChannel(channelId, content, options = {}) {
    if (!this.rest) {
      throw new Error("[EMA QQBot] Cannot send message: appId/appSecret is not configured.");
    }
    const parsed = parseQQBotChannelId(channelId);
    if (!parsed) {
      throw new Error(
        `[EMA QQBot] Invalid channelId '${channelId}'. Expected 'qqbot:c2c:<openid>' or 'qqbot:group:<group_openid>'.`
      );
    }
    const safeOpenId = assertValidQQPathSegment(parsed.openId, "channel openId");
    const trimmedContent = content.trim();
    const trimmedVoiceText = typeof options.voiceText === "string" ? options.voiceText.trim() : "";
    if (!trimmedContent && !options.attachment && !trimmedVoiceText) {
      throw new Error("[EMA QQBot] Message content, attachment, or voiceText is required.");
    }
    if (trimmedVoiceText && options.attachment) {
      throw new Error("[EMA QQBot] Cannot combine voiceText and attachment in the same send.");
    }
    let validatedAttachment = null;
    if (options.attachment) {
      validatedAttachment = validateQQBotAttachmentUpload(options.attachment);
    }
    const isAudioSend = Boolean(trimmedVoiceText) || validatedAttachment?.kind === "audio";
    if (isAudioSend && trimmedContent.length > 0) {
      throw new Error(
        "[EMA QQBot] QQ audio/voice bubbles do not carry simultaneous text content; send text separately."
      );
    }
    let tts = null;
    if (trimmedVoiceText) {
      tts = this.resolveTtsSynthesizer();
      if (!tts || !tts.isConfigured) {
        throw new Error(
          "[EMA QQBot] Voice message requested, but no TTS synthesizer is configured in [senses.tts]."
        );
      }
      if (options.voiceEmotion && !MINIMAX_VALID_EMOTIONS.has(options.voiceEmotion)) {
        throw new Error("[EMA QQBot] Invalid voiceEmotion.");
      }
      const pub = tts.getPublicStatus();
      const previewSanitized = sanitizeTextForMiniMaxTts(trimmedVoiceText, {
        allowOfficialTags: pub.allowOfficialTags,
        maxChars: pub.maxChars
      });
      if (!previewSanitized) {
        throw new Error("[EMA QQBot] voiceText is empty after sanitization.");
      }
    }
    const reserveNow = this.now();
    const replyWindow = this.store.consumeReplyWindow(channelId, reserveNow, options.replyToMsgId);
    if (!replyWindow) {
      if (isAudioSend) {
        throw new Error(
          `[EMA QQBot] Audio/voice messages require an active 60-minute passive reply window for '${channelId}'; proactive audio push is disabled until scope contract is verified.`
        );
      }
      if (options.proactive !== true) {
        throw new Error(
          `[EMA QQBot] No active 60-minute passive reply window for '${channelId}'. Pass proactive=true to send an active message.`
        );
      }
      const limit = this.config.proactiveDailyLimit ?? 4;
      const today = new Date(reserveNow).toISOString().slice(0, 10);
      const scope = `qqbot:${this.config.appId || "default"}`;
      if (!this.store.reserveDailyQuota(scope, today, limit)) {
        throw new Error(
          `[EMA QQBot] Proactive daily quota (${limit}) reached for ${today}. Refusing outbound active send.`
        );
      }
    }
    let outboundAttachment = options.attachment ?? null;
    let voiceMeta;
    if (trimmedVoiceText && tts) {
      const synthesized = await tts.synthesize({
        text: trimmedVoiceText,
        emotion: options.voiceEmotion,
        outputFormat: "silk"
      });
      outboundAttachment = {
        kind: "audio",
        mimeType: synthesized.mimeType,
        fileName: synthesized.fileName,
        size: synthesized.bytes.byteLength,
        fileDataBase64: Buffer.from(synthesized.bytes).toString("base64")
      };
      validatedAttachment = validateQQBotAttachmentUpload(outboundAttachment);
      voiceMeta = {
        durationMs: synthesized.durationMs,
        bytes: synthesized.bytes.byteLength,
        sanitizedText: synthesized.sanitizedText,
        provider: synthesized.provider
      };
    }
    const wireContent = isAudioSend ? "" : trimmedContent;
    let result;
    try {
      result = parsed.scope === "group" ? await this.rest.sendGroupMessage(safeOpenId, wireContent, replyWindow, outboundAttachment) : await this.rest.sendC2CMessage(safeOpenId, wireContent, replyWindow, outboundAttachment);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      if (parsed.scope === "group" && !replyWindow && (errMsg.includes("40034105") || errMsg.includes("\u673A\u5668\u4EBA\u4E3B\u52A8\u5728\u7FA4\u804A\u5185\u53D1\u8A00"))) {
        const prev = this.proactiveGroupPermissions.get(channelId);
        this.proactiveGroupPermissions.set(channelId, {
          channelId,
          status: "denied",
          code: "40034105",
          detectedAt: this.now(),
          guidance: "\u8BF7\u5728\u624B\u673A QQ \u7FA4\u6210\u5458\u5217\u8868\u4E2D\u70B9\u5F00\u673A\u5668\u4EBA\u8D44\u6599\u5361 -> \u53F3\u4E0A\u89D2\u8BBE\u7F6E -> \u5F00\u542F\u300C\u673A\u5668\u4EBA\u4E3B\u52A8\u5728\u7FA4\u804A\u5185\u53D1\u8A00\u300D\u5F00\u5173",
          passiveHintSent: prev?.passiveHintSent ?? false
        });
      }
      throw err;
    }
    if (parsed.scope === "group" && !replyWindow) {
      this.proactiveGroupPermissions.set(channelId, {
        channelId,
        status: "allowed",
        code: "OK",
        detectedAt: this.now(),
        guidance: "\u7FA4\u4E3B\u52A8\u53D1\u8A00\u6743\u9650\u6B63\u5E38",
        passiveHintSent: false
      });
    }
    if (!result.id || !result.id.trim()) {
      throw new Error("[EMA QQBot] Platform send did not return a positive message id.");
    }
    const persistedAttachment = validatedAttachment ? {
      kind: validatedAttachment.kind,
      ...validatedAttachment.source === "url" && validatedAttachment.url ? { url: validatedAttachment.url } : {},
      ...validatedAttachment.mimeType ? { mimeType: validatedAttachment.mimeType } : {},
      ...validatedAttachment.fileName ? { fileName: validatedAttachment.fileName } : {},
      ...validatedAttachment.verifiedByteLength !== void 0 ? { size: validatedAttachment.verifiedByteLength } : {}
    } : void 0;
    const sendNow = this.now();
    let logPersisted = true;
    try {
      this.store.appendMessage(channelId, {
        id: result.id,
        world: "qqbot",
        partId: channelId,
        sender: { id: `bot:${this.config.appId || "qqbot"}`, name: "EMA Bot" },
        content: voiceMeta ? `[\u8BED\u97F3] ${voiceMeta.sanitizedText}` : wireContent,
        timestamp: sendNow,
        replyTo: replyWindow?.msgId,
        attachments: persistedAttachment ? [persistedAttachment] : void 0,
        metadata: {
          direction: "outbound",
          mode: replyWindow ? "passive" : "proactive",
          msgSeq: replyWindow?.msgSeq,
          ...voiceMeta ? {
            voiceDurationMs: voiceMeta.durationMs,
            voiceProvider: voiceMeta.provider
          } : {}
        }
      });
    } catch (err) {
      logPersisted = false;
      this.onError?.(
        err instanceof Error ? err : new Error("[EMA QQBot] Failed to persist outbound message log after platform ACK.")
      );
    }
    this.replyCount += 1;
    if (channelId.startsWith("qqbot:group:")) {
      const flow = this.liveFlowByChannel.get(channelId);
      const sentText = (voiceMeta ? voiceMeta.sanitizedText : wireContent).trim();
      if (flow) {
        flow.lastBotReplyMs = sendNow;
        flow.lastBotReplyText = sentText;
      } else {
        this.liveFlowByChannel.set(channelId, {
          channelId,
          groupOpenId: channelId.slice("qqbot:group:".length),
          lastAtMs: sendNow,
          lastBotReplyMs: sendNow,
          lastOfficialText: "",
          lastBotReplyText: sentText,
          targetPersona: this.config.defaultPersona,
          closingCueSeen: false
        });
      }
    }
    return {
      mode: replyWindow ? "passive" : "proactive",
      result,
      logPersisted,
      ...voiceMeta ? { voice: voiceMeta } : {}
    };
  }
};
function createQQBotWorld(options) {
  return new QQBotWorld(options);
}
function formatFriendlyQQBotError(err) {
  const raw2 = err instanceof Error ? err.message : String(err);
  if (/\b4014\b/.test(raw2)) {
    return "QQ \u5F00\u653E\u5E73\u53F0\u62D2\u7EDD\u4E8B\u4EF6\u8BA2\u9605\uFF084014\uFF09\uFF1A\u8BF7\u5230 q.qq.com -> \u56DE\u8C03/\u4E8B\u4EF6\u914D\u7F6E\u5F00\u542F\u7FA4\u804A @ \u4E0E\u5355\u804A\u4E8B\u4EF6\u6743\u9650\uFF0C\u6216\u68C0\u67E5\u6C99\u7BB1\u6D4B\u8BD5\u7FA4\u914D\u7F6E\u3002";
  }
  if (/\b4004\b/.test(raw2)) {
    return "QQ \u7F51\u5173\u9274\u6743\u5931\u8D25\uFF084004\uFF09\uFF1A\u8BF7\u6838\u5BF9 AppID \u4E0E AppSecret\u3002";
  }
  if (/\b4914\b|\b4915\b/.test(raw2)) {
    return "\u8BE5 QQ \u673A\u5668\u4EBA\u5DF2\u4E0B\u67B6\u6216\u88AB\u5C01\u7981\uFF084914/4915\uFF09\uFF0C\u65E0\u6CD5\u5EFA\u7ACB\u8FDE\u63A5\u3002";
  }
  if (/\b1006\b/.test(raw2)) {
    return "\u4E0E\u817E\u8BAF WebSocket \u7F51\u5173\u8FDE\u63A5\u4E2D\u65AD\uFF081006\uFF09\uFF0C\u6B63\u5728\u81EA\u52A8\u91CD\u8FDE\u2026";
  }
  if (/11298|whitelist|白名单|ip.*not.*allow/i.test(raw2)) {
    const ipMatch = raw2.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    const ipHint = ipMatch ? `\uFF08\u5F53\u524D\u51FA\u53E3 IP: ${ipMatch[0]}\uFF09` : "";
    return `\u5F53\u524D\u670D\u52A1\u5668 IP \u672A\u5728 QQ \u5F00\u653E\u5E73\u53F0\u767D\u540D\u5355\u4E2D${ipHint}\uFF0C\u8BF7\u5230 q.qq.com -> \u5F00\u53D1\u8BBE\u7F6E -> IP \u767D\u540D\u5355\u6DFB\u52A0\u540E\u91CD\u8BD5\u3002`;
  }
  const tokenPayloadMatch = raw2.match(/Invalid token payload from QQ Open Platform:\s*(.+)$/i);
  if (tokenPayloadMatch) {
    return `QQ \u5F00\u653E\u5E73\u53F0\u6821\u9A8C\u5931\u8D25\uFF1A${tokenPayloadMatch[1].trim()}\uFF0C\u8BF7\u6838\u5BF9 AppID \u4E0E AppSecret \u540E\u91CD\u8BD5\u3002`;
  }
  if (/HTTP 401|HTTP 403|invalid.*secret|invalid.*app|1129\d|appId.*invalid/i.test(raw2)) {
    return "AppID \u6216 AppSecret \u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u6838\u5BF9\u540E\u91CD\u8BD5\u3002";
  }
  if (/abort|timeout|fetch failed|ENOTFOUND|ECONNREFUSED/i.test(raw2)) {
    return `\u65E0\u6CD5\u8FDE\u63A5\u817E\u8BAF QQ \u5F00\u653E\u5E73\u53F0\u63A5\u53E3\uFF0C\u8BF7\u68C0\u67E5\u670D\u52A1\u5668\u7F51\u7EDC\u540E\u91CD\u8BD5\u3002`;
  }
  return raw2.replace(/^\[EMA QQBot [^\]]+\]\s*/i, "");
}

// src/cli.ts
import fs5 from "node:fs";
import http from "node:http";
import path6 from "node:path";
import { execFile as execFile2 } from "node:child_process";
import { promisify as promisify2 } from "node:util";
var execFileAsync2 = promisify2(execFile2);
var MAX_WEBHOOK_BODY_BYTES = 1024 * 1024;
function printQQBotCliUsage() {
  console.log(`EMA Official QQ Bot CLI (Headless / Remote-Server Friendly)

Commands:
  ema qqbot setup --app-id <id> (--app-secret <secret> | --app-secret-file <path>)
                  [--transport websocket|webhook|passive] [--sandbox] [--persona <id>] [--config <path>]
    Configure [world.qqbot] in EMA config.toml (bootstraps config.toml if absent).

  ema qqbot status [--config <path>] [--no-probe]
    Verify OAuth2 token exchange and official /gateway connectivity (appSecret is never printed).

  ema qqbot run [--config <path>] [--persona <id>] [--session <penguinSessionId>]
                [--webhook-host 127.0.0.1] [--webhook-port 18080]
    Run the official QQ Bot bridge in foreground (WebSocket Gateway by default; HTTP server if transport=webhook).

  ema qqbot send (--user <openid> | --group <group_openid>) --message <text>
                 [--proactive] [--config <path>]
    Send a message reusing the active 60-minute passive reply window (pass --proactive outside window).
`);
}
function loadConfigForQQBot(configPath, bootstrap = false) {
  const effectivePath = resolveEffectiveWorldConfigPath({ configPath });
  return bootstrap ? ensureEmaGlobalConfig({ configPath: effectivePath }) : loadEmaGlobalConfig(effectivePath);
}
function getQQBotConfigOrThrow(configPath) {
  const cfg = loadConfigForQQBot(configPath, false);
  const qqbot = cfg.world.qqbot ?? {
    dbPath: path6.join(cfg.world.dataDir, "qqbot-world.sqlite"),
    appId: "",
    transport: "websocket",
    sandbox: false
  };
  return { configPath: cfg.configPath, qqbot };
}
async function runQQBotCli(subcommand, args = []) {
  if (!subcommand || subcommand === "--help" || subcommand === "-h" || subcommand === "help") {
    printQQBotCliUsage();
    return;
  }
  let configPath;
  let appId = "";
  let appSecret = "";
  let appSecretFile = "";
  let transport;
  let sandbox;
  let defaultPersona = "";
  let noProbe = false;
  let userOpenId = "";
  let groupOpenId = "";
  let message = "";
  let proactive = false;
  let sessionId = "";
  let webhookHost = "127.0.0.1";
  let webhookPort = 18080;
  let observerToken = "";
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if ((a === "--config" || a === "-c") && i + 1 < args.length) configPath = args[++i];
    else if (a === "--app-id" && i + 1 < args.length) appId = args[++i].trim();
    else if (a === "--app-secret" && i + 1 < args.length) appSecret = args[++i].trim();
    else if (a === "--app-secret-file" && i + 1 < args.length) appSecretFile = path6.resolve(args[++i]);
    else if (a === "--observer-token" && i + 1 < args.length) observerToken = args[++i].trim();
    else if (a === "--transport" && i + 1 < args.length) {
      const v = args[++i].trim();
      if (v !== "websocket" && v !== "webhook" && v !== "passive") {
        throw new Error(`Invalid --transport '${v}'. Expected websocket, webhook, or passive.`);
      }
      transport = v;
    } else if (a === "--sandbox") sandbox = true;
    else if (a === "--prod") sandbox = false;
    else if ((a === "--persona" || a === "--default-persona") && i + 1 < args.length)
      defaultPersona = args[++i].trim();
    else if (a === "--no-probe") noProbe = true;
    else if (a === "--user" && i + 1 < args.length) userOpenId = args[++i].trim();
    else if (a === "--group" && i + 1 < args.length) groupOpenId = args[++i].trim();
    else if ((a === "--message" || a === "-m") && i + 1 < args.length) message = args[++i];
    else if (a === "--proactive") proactive = true;
    else if (a === "--session" && i + 1 < args.length) sessionId = args[++i].trim();
    else if (a === "--webhook-host" && i + 1 < args.length) webhookHost = args[++i].trim();
    else if (a === "--webhook-port" && i + 1 < args.length) {
      const parsedPort = Number(args[++i]);
      if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
        throw new Error(`Invalid --webhook-port '${args[i]}'. Expected integer in 1..65535.`);
      }
      webhookPort = parsedPort;
    }
  }
  if (subcommand === "setup") {
    if (!appId) {
      throw new Error("Missing --app-id <id>. Example: ema qqbot setup --app-id 102000000 --app-secret-file ~/.config/qqbot.secret");
    }
    if (!appSecret && !appSecretFile) {
      throw new Error("Missing --app-secret <secret> or --app-secret-file <path>.");
    }
    if (appSecretFile && !fs5.existsSync(appSecretFile)) {
      throw new Error(`Secret file not found: ${appSecretFile}`);
    }
    const cfg = loadConfigForQQBot(configPath, true);
    const next = updateEmaWorldSection(
      cfg.configPath,
      "qqbot",
      (prev) => {
        const updated = {
          ...prev,
          db_path: prev.db_path || path6.join(cfg.world.dataDir, "qqbot-world.sqlite"),
          app_id: appId,
          transport: transport ?? prev.transport ?? "websocket",
          sandbox: sandbox ?? Boolean(prev.sandbox)
        };
        if (appSecretFile) {
          updated.app_secret_file = appSecretFile;
          delete updated.app_secret;
        } else if (appSecret) {
          updated.app_secret = appSecret;
          delete updated.app_secret_file;
        }
        if (defaultPersona) {
          updated.default_persona = defaultPersona;
        }
        if (observerToken) {
          updated.observer_token = observerToken;
        }
        return updated;
      },
      { chmod0600: Boolean(appSecret || observerToken) }
    );
    console.log(
      JSON.stringify(
        {
          ok: true,
          configPath: cfg.configPath,
          appId,
          secretMode: appSecretFile ? "file" : "inline",
          transport: next.transport,
          sandbox: next.sandbox,
          defaultPersona: next.default_persona || null
        },
        null,
        2
      )
    );
    return;
  }
  if (subcommand === "status") {
    const { configPath: resolvedCfg, qqbot } = getQQBotConfigOrThrow(configPath);
    let secret = "";
    let secretError;
    try {
      secret = resolveQQBotAppSecret(qqbot);
    } catch (err) {
      secretError = err instanceof Error ? err.message : String(err);
    }
    let tokenOk = false;
    let gatewayUrl = null;
    let probeError;
    if (!noProbe && qqbot.appId && secret) {
      try {
        const auth = createQQBotTokenManager({ appId: qqbot.appId, appSecret: secret });
        const rest = createQQBotRestClient({ auth, sandbox: qqbot.sandbox });
        await auth.getAccessToken();
        tokenOk = true;
        gatewayUrl = await rest.getGatewayUrl();
      } catch (err) {
        probeError = err instanceof Error ? err.message : String(err);
      }
    }
    const store = SqliteWorldStore.open(qqbot.dbPath, "qqbot");
    let channelsCount = 0;
    let observerStats = { cachedFacesCount: 0, lastPushAt: null };
    try {
      channelsCount = store.listChannels().length;
      observerStats = store.getObserverStats();
    } finally {
      store.close();
    }
    const observerConfigured = Boolean(qqbot.observerToken);
    const observerActive = observerStats.lastPushAt !== null;
    const observerWarning = observerActive ? null : observerConfigured ? QQBOT_OBSERVER_WAITING_NOTE : QQBOT_OFFICIAL_FACE_LIMIT_WARNING;
    console.log(
      JSON.stringify(
        {
          configPath: resolvedCfg,
          configured: Boolean(qqbot.appId && secret),
          appId: qqbot.appId || null,
          hasSecret: Boolean(secret),
          secretSource: qqbot.appSecretFile ? "file" : qqbot.appSecret ? "inline" : "none",
          transport: qqbot.transport,
          sandbox: qqbot.sandbox,
          defaultPersona: qqbot.defaultPersona || null,
          dbPath: qqbot.dbPath,
          channelsCount,
          probed: !noProbe,
          tokenOk,
          gatewayUrl,
          observer: {
            configured: observerConfigured,
            active: observerActive,
            pushEndpoint: "/world/qqbot/observer/push",
            queryEndpoint: "/world/qqbot/observer/faces",
            cachedFacesCount: observerStats.cachedFacesCount,
            lastPushAt: observerStats.lastPushAt,
            warning: observerWarning
          },
          warnings: observerWarning ? [observerWarning] : [],
          error: secretError || probeError || null
        },
        null,
        2
      )
    );
    if (secretError || probeError) {
      process.exitCode = 1;
    }
    return;
  }
  if (subcommand === "send") {
    const { qqbot } = getQQBotConfigOrThrow(configPath);
    const secret = resolveQQBotAppSecret(qqbot);
    if (!qqbot.appId || !secret) {
      throw new Error("QQ Bot is not configured. Run `ema qqbot setup --app-id ... --app-secret-file ...` first.");
    }
    if (!userOpenId && !groupOpenId || userOpenId && groupOpenId) {
      throw new Error("Provide exactly one of --user <openid> or --group <group_openid>.");
    }
    if (!message.trim()) {
      throw new Error("Missing --message <text>.");
    }
    const channelId = groupOpenId ? `qqbot:group:${groupOpenId}` : `qqbot:c2c:${userOpenId}`;
    const store = SqliteWorldStore.open(qqbot.dbPath, "qqbot");
    try {
      const auth = createQQBotTokenManager({ appId: qqbot.appId, appSecret: secret });
      const rest = createQQBotRestClient({ auth, sandbox: qqbot.sandbox });
      const world = createQQBotWorld({
        config: { ...qqbot, transport: "passive" },
        store,
        auth,
        rest
      });
      const res = await world.replyToChannel(channelId, message, { proactive });
      console.log(JSON.stringify({ ok: true, channelId, ...res }, null, 2));
    } finally {
      store.close();
    }
    return;
  }
  if (subcommand === "run") {
    const { configPath: resolvedCfg, qqbot } = getQQBotConfigOrThrow(configPath);
    const effectiveCfg = {
      ...qqbot,
      transport: transport ?? qqbot.transport,
      sandbox: sandbox ?? qqbot.sandbox,
      defaultPersona: defaultPersona || qqbot.defaultPersona
    };
    const secret = resolveQQBotAppSecret(effectiveCfg);
    if (!effectiveCfg.appId || !secret) {
      throw new Error("QQ Bot is not configured. Run `ema qqbot setup --app-id ... --app-secret-file ...` first.");
    }
    const store = SqliteWorldStore.open(effectiveCfg.dbPath, "qqbot");
    const auth = createQQBotTokenManager({ appId: effectiveCfg.appId, appSecret: secret });
    const rest = createQQBotRestClient({ auth, sandbox: effectiveCfg.sandbox });
    const router = new SimpleEmaRouter();
    const batcher = new SimpleEmaInputBatcher({ debounceMs: 300, maxWaitMs: 1200 });
    const world = createQQBotWorld({
      config: effectiveCfg,
      store,
      auth,
      rest,
      onInbound: async (input) => {
        console.log(
          JSON.stringify({
            event: "inbound",
            channelId: input.partId,
            sender: input.sender.name,
            content: input.content,
            attachments: input.attachments?.length ?? 0,
            timestamp: input.timestamp
          })
        );
        if (sessionId) {
          try {
            const { stdout } = await execFileAsync2(
              "penguin",
              [
                "run",
                "--session",
                sessionId,
                "-m",
                `[QQBot ${input.partId}] ${input.sender.name}: ${input.content}`,
                "--approve",
                "deny-all"
              ],
              {
                encoding: "utf8",
                env: process.env,
                maxBuffer: 4 * 1024 * 1024,
                timeout: 12e4
              }
            );
            const reply = stdout.trim();
            if (reply) {
              await world.replyToChannel(input.partId, reply, { replyToMsgId: input.id });
            }
          } catch (err) {
            console.error(
              "[EMA QQBot] Session dispatch failed:",
              err instanceof Error ? err.message : String(err)
            );
          }
        }
      }
    });
    const ctx = {
      router,
      inputBatcher: batcher,
      registry: { register: () => ({ dispose: () => {
      } }), get: () => void 0, list: () => [] }
    };
    const handle = world.start(ctx);
    let webhookServer = null;
    if (effectiveCfg.transport === "webhook") {
      webhookServer = http.createServer(async (req, res) => {
        try {
          const rawTarget = req.url || "/";
          const qIdx = rawTarget.indexOf("?");
          const rawPath = qIdx >= 0 ? rawTarget.slice(0, qIdx) : rawTarget;
          if (rawPath !== "/world/qqbot/webhook") {
            res.statusCode = 404;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error: "Not found" }));
            return;
          }
          if (req.method !== "POST") {
            res.statusCode = 405;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error: "Method not allowed" }));
            return;
          }
          const chunks = [];
          let totalBytes = 0;
          for await (const chunk of req) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            totalBytes += buf.length;
            if (totalBytes > MAX_WEBHOOK_BODY_BYTES) {
              res.statusCode = 413;
              res.end("Payload Too Large");
              return;
            }
            chunks.push(buf);
          }
          const rawBytes = Buffer.concat(chunks);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === "string") headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(", "));
          }
          const response = await world.handleWebhookRequest(headers, rawBytes);
          res.statusCode = response.status;
          response.headers.forEach((v, k) => res.setHeader(k, v));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          res.statusCode = 500;
          res.end(err instanceof Error ? err.message : String(err));
        }
      });
      await new Promise((resolve, reject) => {
        webhookServer.once("error", reject);
        webhookServer.listen(webhookPort, webhookHost, resolve);
      });
    }
    const formattedHost = webhookHost.includes(":") && !webhookHost.startsWith("[") ? `[${webhookHost}]` : webhookHost;
    console.log(
      JSON.stringify({
        event: "started",
        configPath: resolvedCfg,
        appId: effectiveCfg.appId,
        transport: effectiveCfg.transport,
        sandbox: effectiveCfg.sandbox,
        webhookUrl: webhookServer ? `http://${formattedHost}:${webhookPort}/world/qqbot/webhook` : null,
        session: sessionId || null
      })
    );
    const shutdown = () => {
      handle.dispose();
      webhookServer?.close();
      store.close();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    return;
  }
  printQQBotCliUsage();
  process.exitCode = 1;
}

// src/index.ts
var PACKAGE_NAME = "@penguinharness/ema-world-qqbot";
var WORLD_ID = "qqbot";
var _world_dec, _EmaWorldQQBotPlugin_decorators, _init;
_EmaWorldQQBotPlugin_decorators = [Module({
  contributes: {
    "PluginLibraryModule.cards": [
      {
        id: "ema-world-qqbot.card",
        title: "EMA World \xB7 Official QQ Bot",
        titleZh: "EMA \u4E16\u754C \xB7 \u5B98\u65B9 QQ \u673A\u5668\u4EBA",
        descriptionZh: "\u57FA\u4E8E\u817E\u8BAF QQ \u5F00\u653E\u5E73\u53F0\u5B98\u65B9 Bot API\uFF08WebSocket \u96F6\u57DF\u540D\u76F4\u8FDE + HTTPS Ed25519 Webhook\uFF09\u7684\u6C34\u5E73\u4E16\u754C\u63D2\u4EF6\uFF0C\u652F\u6301\u5355\u804A\u3001\u7FA4\u804A @ \u4E0E\u5BCC\u5A92\u4F53\u6536\u53D1\u3002",
        shortDescription: "Official Tencent QQ Bot World plugin for EMA (WebSocket + Ed25519 Webhook).",
        shortDescriptionZh: "\u5B98\u65B9 QQ \u673A\u5668\u4EBA\u4E16\u754C\u63D2\u4EF6\uFF08WebSocket / Webhook\uFF09\u3002",
        category: "learning-life",
        preinstall: false
      }
    ],
    "UseEmaPlugin.worlds": [
      {
        id: "ema-world-qqbot.world",
        worldId: "qqbot",
        displayName: "\u5B98\u65B9 QQ \u673A\u5668\u4EBA",
        description: "\u817E\u8BAF QQ \u5F00\u653E\u5E73\u53F0\u5B98\u65B9\u673A\u5668\u4EBA\u901A\u9053\uFF08C2C \u5355\u804A + \u7FA4\u804A @ + \u5BCC\u5A92\u4F53\uFF0C\u652F\u6301\u65E0 UI \u8FDC\u7A0B\u670D\u52A1\u5668 WebSocket \u76F4\u8FDE\u4E0E Webhook \u56DE\u8C03\uFF09\u3002",
        packageName: "@penguinharness/ema-world-qqbot",
        capabilities: {
          c2c: true,
          groupMention: true,
          media: true,
          voice: true,
          recall: true,
          websocket: true,
          webhook: true
        },
        configFields: [
          { key: "appId", label: "AppID", type: "text", placeholder: "102000000", required: true },
          { key: "appSecret", label: "AppSecret", type: "secret", required: true },
          {
            key: "transport",
            label: "\u8FDE\u63A5\u6A21\u5F0F",
            type: "select",
            options: ["websocket", "webhook", "passive"]
          },
          { key: "sandbox", label: "\u6C99\u7BB1\u73AF\u5883", type: "boolean" }
        ]
      }
    ]
  }
})], _world_dec = [Bind("ema-world-qqbot.world")];
var EmaWorldQQBotPlugin = class {
  constructor() {
    __publicField(this, "world", __runInitializers(_init, 8, this, (deps) => {
      const qqbotCfg = deps.config.world.qqbot ?? {
        dbPath: deps.dbPath,
        appId: "",
        transport: "websocket",
        sandbox: false
      };
      const world = createQQBotWorld({
        config: qqbotCfg,
        store: deps.store,
        getTtsSynthesizer: deps.getTtsSynthesizer,
        onInbound: deps.dispatchToCompanion ? async (input) => {
          if (!input.content.trim() && (!input.attachments || input.attachments.length === 0)) {
            return;
          }
          const preferredPersonaId = typeof input.metadata?.targetPersona === "string" ? input.metadata.targetPersona : void 0;
          const res = await deps.dispatchToCompanion({
            worldId: WORLD_ID,
            channelId: input.partId,
            senderId: input.sender.id,
            senderName: input.sender.name,
            messageId: input.id,
            timestamp: input.timestamp,
            content: input.content,
            attachments: input.attachments,
            metadata: input.metadata,
            preferredPersonaId
          });
          if (!res) {
            throw new Error("\u5C1A\u672A\u7ED1\u5B9A\u56DE\u590D\u4F34\u4FA3\uFF1A\u8BF7\u5728 Studio \u5916\u90E8\u4E16\u754C\u5361\u7247\u4E2D\u9009\u62E9\u4E00\u4F4D\u7ED1\u5B9A\u4F34\u4FA3\u3002");
          }
          if (!res.handledByAgent && res.replyText?.trim()) {
            await world.replyToChannel(input.partId, res.replyText.trim(), {
              replyToMsgId: input.id
            });
          }
        } : void 0,
        onObserverFaceLateMatch: deps.enrichPendingMessage ? async (match2) => {
          await deps.enrichPendingMessage({
            worldId: WORLD_ID,
            channelId: match2.channelId,
            messageId: match2.messageId,
            summary: match2.summary,
            attachment: match2.attachment,
            senderId: match2.senderId,
            senderName: match2.senderName,
            timestamp: match2.timestamp,
            preferredPersonaId: match2.targetPersona
          });
        } : void 0
      });
      return world;
    })), __runInitializers(_init, 11, this);
  }
};
_init = __decoratorStart(null);
__decorateElement(_init, 5, "world", _world_dec, EmaWorldQQBotPlugin);
EmaWorldQQBotPlugin = __decorateElement(_init, 0, "EmaWorldQQBotPlugin", _EmaWorldQQBotPlugin_decorators, EmaWorldQQBotPlugin);
__runInitializers(_init, 1, EmaWorldQQBotPlugin);
var plugin = { modules: [EmaWorldQQBotPlugin] };
var src_default = plugin;
export {
  EmaWorldQQBotPlugin,
  OBSERVER_CONTEXT_MAX_FUTURE_SKEW_MS,
  OBSERVER_CONTEXT_MAX_GROUPS,
  OBSERVER_CONTEXT_MAX_ID_CHARS,
  OBSERVER_CONTEXT_MAX_MESSAGES_PER_GROUP,
  OBSERVER_CONTEXT_MAX_SEGMENTS,
  OBSERVER_CONTEXT_MAX_TEXT_CHARS,
  OBSERVER_CONTEXT_TTL_MS,
  ObserverGroupContextBuffer,
  OneBotWsObserver,
  PACKAGE_NAME,
  QQBOT_INTENT_GROUP_AND_C2C,
  QQBOT_MAX_MEDIA_BYTES,
  QQBOT_OBSERVER_WAITING_NOTE,
  QQBOT_OFFICIAL_FACE_LIMIT_WARNING,
  QQBOT_PROD_API_BASE,
  QQBOT_SANDBOX_API_BASE,
  QQBOT_TOKEN_ENDPOINT,
  QQBotGatewayClient,
  QQBotRestClient,
  QQBotTokenManager,
  QQBotWorld,
  QQ_ID_SEGMENT_RE,
  WORLD_ID,
  assertValidQQPathSegment,
  buildMarketFaceCdnUrl,
  createQQBotRestClient,
  createQQBotTokenManager,
  createQQBotWorld,
  decodeQQFaceTags,
  src_default as default,
  deriveQQBotEd25519KeyPair,
  extractObserverFacesFromPushPayload,
  extractObserverGroupMessageFromPushPayload,
  extractOfficialMarketFaceLabels,
  normalizeFaceSummary,
  parseQQBotChannelId,
  printQQBotCliUsage,
  resolveQQBotTargetPersona,
  runQQBotCli,
  signQQBotWebhookChallenge,
  validateAttachmentFileName,
  validateBase64MediaStrict,
  validateQQBotAttachmentUpload,
  verifyQQBotWebhookSignature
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
