const escape = {
  __proto__: null,
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#x27;',
  '`': '&#x60;',
  '=': '&#x3D;'
};

const badChars = /[&<>"'`=\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g
const possible = /[&<>"'`=\u0000-\u0008\u000B\u000C\u000E-\u001F\uD800-\uDFFF\uFFFE-\uFFFF]/;
const internalOptions = Symbol('handlebarsInternalOptions');

/**
 * @param {string} chr
 * @returns {string}
 */
function escapeChar(chr) {
  return escape[chr] ?? '\uFFFD'
}

/**
 * Escapes a value for safe HTML output.
 *
 * @param {unknown} string
 * @returns {string}
 */
export function escapeExpression(string) {
  if (typeof string !== 'string') {
    if (
      string != null &&
      Object.hasOwn(Object(string), 'toHTML') &&
      typeof string.toHTML === 'function'
    ) {
      return string.toHTML();
    }
    if (string == null) {
      return '';
    }
    if (!string) {
      return String(string);
    }

    string = String(string);
  }

  if (!possible.test(string)) {
    return string;
  }

  return string.toWellFormed().replace(badChars, escapeChar)
}

/**
 * Implements Handlebars emptiness semantics used by built-in helpers.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isEmpty(value) {
  if (!value && value !== 0) {
    return true;
  }

  return Array.isArray(value) && value.length === 0;
}

/**
 * Creates a child data frame linked to a parent frame.
 *
 * @param {Record<string, unknown>} object
 * @returns {Record<string, unknown> & { _parent: Record<string, unknown> }}
 */
export function createFrame(object) {
  // Retain V8's fast property storage without inheriting Object.prototype.
  const frame = Object.setPrototypeOf({}, null)

  if (object != null) {
    const keys = Object.keys(object);
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index];
      if (key === '_parent' || key === '__proto__' || key === 'constructor' || key === 'prototype') {
        continue;
      }

      frame[key] = object[key];
    }
  }

  frame._parent = object;
  return frame;
}

/**
 * Marks internally-created runtime options so the program wrapper can trust their shape.
 *
 * @param {Record<PropertyKey, unknown>} options
 * @returns {Record<PropertyKey, unknown>}
 */
export function markInternalOptions(options) {
  options[internalOptions] = true;
  return options;
}

/**
 * Checks whether an options object was created by the runtime/helpers.
 *
 * @param {unknown} options
 * @returns {boolean}
 */
export function isInternalOptions(options) {
  return options != null && options[internalOptions] === true;
}

/**
 * Attaches block-param path metadata to the params array.
 *
 * @param {unknown[] & { path?: unknown }} params
 * @param {unknown} ids
 * @returns {unknown[] & { path: unknown }}
 */
export function blockParams(params, ids) {
  params.path = ids;
  return params;
}

/**
 * Appends a child path segment to a Handlebars context path.
 *
 * @param {string | undefined} contextPath
 * @param {string} id
 * @returns {string}
 */
export function appendContextPath(contextPath, id) {
  return `${contextPath ? `${contextPath}.` : ''}${id}`;
}
