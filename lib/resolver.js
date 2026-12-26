import { randomBytes } from 'node:crypto';
import { isMap } from 'node:util/types'

/**
 * @typedef {Map<string, Promise<unknown>> | Record<string, Promise<unknown>>} ResolverCache
 */

const ID_LENGTH = 16;
const ID_PREFIX_LENGTH = 8;
const ID_COUNTER_HEX_LENGTH = 16;
const ID_PREFIX = '__aSyNcId__';

// NOTE: We must include a character which is escaped by Handlebars in the "async id"
// This is so that when using an async helper "inline", such as {{asyncHelper "foo"}}
// the content is correctly escaped depending on whether double or triple braces.
const ID_ESCAPED_STRING = '<_';

const ID_SUFFIX = '__';
const RESOLVER_ID_PATTERN = /__aSyNcId__(?:<|&(?:amp;)*lt;)_[a-f0-9]{32}__/;
const resolverIdPrefixKey = Symbol('resolverIdPrefix');
const resolverIdCounterKey = Symbol('resolverIdCounter');
export const resolverPendingEntriesKey = Symbol('resolverPendingEntries');
const resolverCacheError = 'Resolver cache must be a Map or an object.';

/**
 * @param {ResolverCache} cache
 * @returns {cache is Map<string, Promise<unknown>>}
 */
export function isResolverMap(cache) {
  // instanceof also accepts local Map proxies that forward their methods.
  return cache instanceof Map || isMap(cache)
}

/**
 * @param {unknown} cache
 * @returns {void}
 */
function assertResolverCache(cache) {
  if (cache === null || typeof cache !== 'object' || Array.isArray(cache)) {
    throw new TypeError(resolverCacheError);
  }
}

/**
 * @param {unknown} fn
 * @returns {void}
 */
function assertResolverFn(fn) {
  if (typeof fn !== 'function') {
    throw new TypeError('Resolver callback must be a function.');
  }
}

/**
 * @param {unknown} callback
 * @returns {void}
 */
function assertDoneCallback(callback) {
  if (callback !== undefined && typeof callback !== 'function') {
    throw new TypeError('Resolver completion callback must be a function.');
  }
}

function generateId(cache) {
  cache[resolverIdPrefixKey] ??= randomBytes(ID_PREFIX_LENGTH).toString('hex');
  cache[resolverIdCounterKey] ??= 0;

  const counter = cache[resolverIdCounterKey];
  cache[resolverIdCounterKey] = counter + 1;

  const counterHex = counter.toString(16);
  if (counterHex.length <= ID_COUNTER_HEX_LENGTH) {
    return cache[resolverIdPrefixKey] + counterHex.padStart(ID_COUNTER_HEX_LENGTH, '0');
  }

  return randomBytes(ID_LENGTH).toString('hex');
}

/**
 * Stores a pending promise in resolver cache regardless of cache shape.
 *
 * @param {ResolverCache} cache
 * @param {string} key
 * @param {Promise<unknown>} value
 * @returns {void}
 */
function setCacheValue(cache, key, value) {
  if (isResolverMap(cache)) {
    cache.set(key, value);
    const pendingEntries = cache[resolverPendingEntriesKey];
    if (Array.isArray(pendingEntries)) {
      pendingEntries.push(key, value);
    }
    return;
  }
  cache[key] = value;
}

/**
 * Creates and stores an async placeholder id.
 *
 * @param {ResolverCache} cache
 * @param {(context: unknown, cb: (value: unknown) => void) => void} fn
 * @param {unknown} context
 * @returns {string}
 */
export function resolve(cache, fn, context) {
  assertResolverCache(cache);
  assertResolverFn(fn);

  const id = `${ID_PREFIX}${ID_ESCAPED_STRING}${generateId(cache)}${ID_SUFFIX}`;
  const pending = new Promise((resolvePromise, rejectPromise) => {
    const result = fn(context, resolvePromise)
    const then = result && result.then
    if (typeof then === 'function') {
      Reflect.apply(then, result, [resolvePromise, rejectPromise])
    }
  });
  // Observe failures even if rendering throws before it can drain the cache.
  // Keep the original promise so done() still reports the helper's rejection.
  void pending.catch(() => {});
  setCacheValue(cache, id, pending);
  return id;
}

/**
 * Resolves all pending async helper placeholders in cache.
 *
 * @param {ResolverCache} cache
 * @param {(err: Error | null, resolvedCache?: Record<string, unknown>) => void} [callback]
 * @returns {Promise<Record<string, unknown>> | void}
 */
export function done(cache, callback) {
  assertResolverCache(cache);
  assertDoneCallback(callback);

  let keys;
  let pending;
  if (isResolverMap(cache)) {
    keys = [];
    pending = [];
    for (const [key, value] of cache) {
      keys.push(key);
      pending.push(value);
    }
  } else {
    keys = Object.keys(cache);
    pending = new Array(keys.length);
    for (let index = 0; index < keys.length; index += 1) {
      pending[index] = cache[keys[index]];
    }
  }
  const promise = Promise.all(pending)
    .then((values) => {
      const resolvedCache = Object.create(null);
      for (let index = 0; index < keys.length; index += 1) {
        resolvedCache[keys[index]] = values[index];
      }
      return resolvedCache;
    });

  if (typeof callback === 'function') {
    void promise.then(
      resolvedCache => callback(null, resolvedCache),
      error => callback(error || new Error('Resolver failed without an error value.'))
    )
    return;
  }

  return promise;
}

/**
 * Checks whether string still contains unresolved async placeholders.
 *
 * @param {unknown} text
 * @returns {boolean}
 */
export const hasResolvers = (text) => {
  // Layouts and nested helpers can escape the same placeholder repeatedly.
  return typeof text === 'string' && RESOLVER_ID_PATTERN.test(text);
};
