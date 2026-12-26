import * as Utils from '#handlebars/utils';
import Exception from '#handlebars/exception';
import {
  createFrame,
} from '#handlebars/base';
import { wrapHelper } from '#handlebars/internal/wrapHelper';
import {
  createProtoAccessControl,
  resultIsAllowed
} from '#handlebars/internal/proto-access';
import {
  assignLookupObject,
  createNewLookupObject
} from '#handlebars/internal/create-new-lookup-object';

const emptyObject = Object.freeze(Object.create(null));
const internalPartialOptions = Symbol('handlebarsInternalPartialOptions');
const stringPartialCache = Symbol('stringPartialCache')

function captureContainerState(container) {
  return {
    helpers: container.helpers,
    hooks: container.hooks,
    partials: container.partials,
    stringPartials: container.stringPartials,
    decorators: container.decorators,
    protoAccessControl: container.protoAccessControl,
    programs: container.programs
  };
}

function restoreContainerState(container, state) {
  container.helpers = state.helpers;
  container.hooks = state.hooks;
  container.partials = state.partials;
  container.stringPartials = state.stringPartials
  container.decorators = state.decorators;
  container.protoAccessControl = state.protoAccessControl;
  container.programs = state.programs;
}

function lookupProperty(parent, propertyName, protoAccessControl) {
  const result = parent[propertyName];
  if (result == null || Object.hasOwn(parent, propertyName)) {
    return result;
  }
  return resultIsAllowed(result, protoAccessControl, propertyName) ? result : undefined;
}

/**
 * Converts a compiled template spec into an executable render function.
 *
 * @param {{ main?: Function, main_d?: Function, compilerOptions?: unknown, useData?: boolean, useDepths?: boolean, useBlockParams?: boolean, [key: string]: unknown }} templateSpec
 * @param {Record<string, unknown>} env
 * @param {boolean} [undecoratedChildren] Set by the local compiler for decorator-free templates.
 * @returns {Function}
 */
export function template(templateSpec, env, undecoratedChildren = false) {
  if (!env) {
    throw new Exception('No environment passed to template');
  }
  if (!templateSpec || !templateSpec.main) {
    throw new Exception('Unknown template object: ' + typeof templateSpec);
  }

  templateSpec.main.decorator = templateSpec.main_d;
  const defaultProtoAccessControl = createProtoAccessControl({});
  const defaultHelperBundles = {
    keep: undefined,
    strip: undefined
  };
  const helperWrapperCache = new WeakMap();
  let compiledStringPartials

  function wrapHelperWithLookup(helper, protoAccessControl) {
    if (typeof helper !== 'function') {
      return helper;
    }

    const wrappers = helperWrapperCache.getOrInsertComputed(helper, () => new WeakMap());
    return wrappers.getOrInsertComputed(protoAccessControl, () => wrapHelper(
      helper,
      (parent, name) => lookupProperty(parent, name, protoAccessControl)
    ));
  }

  function copyWrappedHelpers(target, source, protoAccessControl) {
    for (const helperName in source) {
      if (Object.hasOwn(source, helperName)) {
        target[helperName] = wrapHelperWithLookup(source[helperName], protoAccessControl);
      }
    }
  }

  function finalizeHelperBundle(mergedHelpers, keepHelperInHelpers) {
    const helperMissing = mergedHelpers.helperMissing;
    const blockHelperMissing = mergedHelpers.blockHelperMissing;
    const hooks = createNewLookupObject();

    if (helperMissing) {
      hooks.helperMissing = helperMissing;
    }
    if (blockHelperMissing) {
      hooks.blockHelperMissing = blockHelperMissing;
    }

    const keepsDefaultHelpers = keepHelperInHelpers || !helperMissing && !blockHelperMissing;
    if (keepsDefaultHelpers) {
      return {
        helpers: mergedHelpers,
        hooks
      };
    }

    const helpers = createNewLookupObject();
    for (const helperName in mergedHelpers) {
      if (
        Object.hasOwn(mergedHelpers, helperName) &&
        helperName !== 'helperMissing' &&
        helperName !== 'blockHelperMissing'
      ) {
        helpers[helperName] = mergedHelpers[helperName];
      }
    }

    return {
      helpers,
      hooks
    };
  }

  function getDefaultHelperBundle(keepHelperInHelpers, protoAccessControl) {
    const cacheKey = keepHelperInHelpers ? 'keep' : 'strip';
    const cached = defaultHelperBundles[cacheKey];

    if (cached && cached.revision === env.helperRevision && cached.protoAccessControl === protoAccessControl) {
      return cached.bundle;
    }

    const mergedHelpers = createNewLookupObject();
    copyWrappedHelpers(mergedHelpers, env.helpers, protoAccessControl);

    const bundle = finalizeHelperBundle(mergedHelpers, keepHelperInHelpers);
    defaultHelperBundles[cacheKey] = {
      revision: env.helperRevision,
      protoAccessControl,
      bundle
    };

    return bundle;
  }

  function getHelperBundle(localHelpers, keepHelperInHelpers, protoAccessControl) {
    if (!localHelpers) {
      return getDefaultHelperBundle(keepHelperInHelpers, protoAccessControl);
    }

    const mergedHelpers = createNewLookupObject();
    copyWrappedHelpers(mergedHelpers, env.helpers, protoAccessControl);
    copyWrappedHelpers(mergedHelpers, localHelpers, protoAccessControl);

    return finalizeHelperBundle(mergedHelpers, keepHelperInHelpers);
  }

  function getIsolatedPartialState(options) {
    const keepHelperInHelpers = options.allowCallsToHelperMissing === true;
    const helperBundle = getDefaultHelperBundle(
      keepHelperInHelpers,
      options.protoAccessControl ?? getProtoAccessControl(options)
    );

    return {
      helpers: helperBundle.helpers,
      hooks: helperBundle.hooks,
      partials: env.partials,
      decorators: env.decorators
    };
  }

  function getProtoAccessControl(options) {
    if (
      options.allowedProtoProperties === undefined &&
      options.allowProtoPropertiesByDefault === undefined &&
      options.allowedProtoMethods === undefined &&
      options.allowProtoMethodsByDefault === undefined
    ) {
      return defaultProtoAccessControl;
    }

    return createProtoAccessControl(options);
  }

  function invokePartialWrapper(partial, context, options) {
    if (options.hash) {
      context = createNewLookupObject(context, options.hash);
      if (options.ids) {
        options.ids[0] = true;
      }
    }

    const direct = !options.hash && !options.fn && typeof partial === 'function'
    const partialOptions = direct ? options : createNewLookupObject(options)
    partialOptions.hooks = this.hooks
    partialOptions.protoAccessControl = this.protoAccessControl
    partialOptions.data = options.data ? createFrame(options.data) : createNewLookupObject()
    partialOptions[internalPartialOptions] = invokePartialWrapper
    partialOptions.partial = true

    if (!direct) {
      partial = resolvePartial(partial, context, partialOptions)
    }
    if (partialOptions.ids) {
      partialOptions.data.contextPath = partialOptions.ids[0] || partialOptions.data.contextPath
    }
    if (partialOptions.name) {
      partialOptions.data.partialName = partialOptions.name
    }
    if (
      typeof partial === 'function' &&
      partial._handlebarsEnv &&
      partial._handlebarsEnv !== env &&
      typeof partial._getIsolatedPartialState === 'function'
    ) {
      assignLookupObject(partialOptions, partial._getIsolatedPartialState(partialOptions))
    }

    let result = direct
      ? partial(context, partialOptions)
      : invokePartial(partial, context, partialOptions)

    if (result == null && typeof partial === 'function') {
      throw new Exception('The partial ' + partialOptions.name + ' returned no output: partials must return a string')
    }
    if (result == null && env.compile) {
      if (typeof partial !== 'string') {
        throw new Exception('The partial ' + partialOptions.name + ' could not be found');
      }

      // Share compilations only within this compiler's chain of string partials.
      // A render-local registry and its compiled strings can be collected together.
      const caches = this.stringPartials ?? (compiledStringPartials ??= new WeakMap())
      const cache = caches.getOrInsertComputed(partialOptions.partials ?? env.partials, () => new Map())
      let cached = cache.get(partialOptions.name)
      if (cached?.source !== partial) {
        cached = { source: partial, template: env.compile(partial, templateSpec.compilerOptions, env) }
        cache.set(partialOptions.name, cached)
      }
      partialOptions[stringPartialCache] = caches
      result = cached.template(context, partialOptions)
    }
    if (result != null) {
      if (partialOptions.indent) {
        result = indentPartialResult(result, partialOptions.indent);
      }
      return result;
    }
    throw new Exception(
      'The partial ' + partialOptions.name + ' could not be compiled when running in runtime-only mode'
    )
  }

  // Just add water
  const container = {
    strict(obj, name, loc) {
      if (obj == null || !(name in Object(obj))) {
        let context;
        try {
          context = String(obj);
        } catch {
          context = '[object Object]';
        }
        throw new Exception('"' + name + '" not defined in ' + context, {
          loc
        });
      }
      return container.lookupProperty(obj, name);
    },
    lookupProperty(parent, propertyName) {
      return lookupProperty(parent, propertyName, container.protoAccessControl);
    },
    lookup(depths, name) {
      const len = depths.length;
      for (let i = 0; i < len; i++) {
        const result = depths[i] && container.lookupProperty(depths[i], name);
        if (result != null) {
          return result;
        }
      }
    },
    lambda(current, context) {
      return typeof current === 'function' ? current.call(context) : current;
    },

    escapeExpression: Utils.escapeExpression,
    invokePartial: invokePartialWrapper,

    undecoratedChildren,
    fn: undecoratedChildren ? i => templateSpec[i] : function(i) {
      const ret = templateSpec[i];
      ret.decorator = templateSpec[i + '_d'];
      return ret;
    },

    programs: [],
    program(i, data, declaredBlockParams, blockParams, depths) {
      let programWrapper = this.programs[i],
        fn = this.fn(i);
      if (data || depths || blockParams || declaredBlockParams) {
        programWrapper = wrapProgram(
          this,
          i,
          fn,
          data,
          declaredBlockParams,
          blockParams,
          depths
        );
      } else if (!programWrapper) {
        programWrapper = this.programs[i] = wrapProgram(this, i, fn);
      }
      return programWrapper;
    },

    data(value, depth) {
      while (value && depth--) {
        value = value._parent;
      }
      return value;
    },
    mergeIfNeeded(param, common) {
      let obj = common;

      if (param) {
        obj = param === common ? param : createNewLookupObject(common, param);
      }

      return obj;
    },
    // An empty object to use as replacement for null-contexts
    nullContext: Object.seal({}),

    noop,
  };

  function ret(context, options) {
    const previous = captureContainerState(container);
    try {
      return render(context, options);
    } finally {
      restoreContainerState(container, previous);
    }
  }

  function render(context, options) {
    if (options == null) {
      options = emptyObject;
    } else if (typeof options[internalPartialOptions] !== 'function') {
      options = createNewLookupObject(options);
    }
    let data = options.data;

    ret._setup(options);
    if (!options.partial && templateSpec.useData) {
      data = initData(context, data);
    }
    let depths,
      blockParams = templateSpec.useBlockParams ? [] : undefined;
    if (templateSpec.useDepths) {
      if (options.depths) {
        depths =
          context !== options.depths[0]
            ? [context].concat(options.depths)
            : options.depths;
      } else {
        depths = [context];
      }
    }

    function main(context /*, options*/) {
      return (
        '' +
        templateSpec.main(
          container,
          context,
          container.helpers,
          container.partials,
          data,
          blockParams,
          depths
        )
      );
    }

    main = executeDecorators(
      templateSpec.main,
      main,
      container,
      options.depths || [],
      data,
      blockParams
    );
    return main(context, options);
  }

  ret.isTop = true;
  ret._handlebarsEnv = env;
  ret._getIsolatedPartialState = getIsolatedPartialState;

  ret._setup = function(options) {
    container.programs = [];
    container.stringPartials = options[stringPartialCache]
    if (!options.partial) {
      const keepHelperInHelpers = options.allowCallsToHelperMissing === true;
      container.protoAccessControl = getProtoAccessControl(options);
      const helperBundle = getHelperBundle(options.helpers, keepHelperInHelpers, container.protoAccessControl);
      container.helpers = helperBundle.helpers;
      container.hooks = helperBundle.hooks;

      if (templateSpec.usePartial) {
        container.partials = options.partials
          ? container.mergeIfNeeded(options.partials, env.partials)
          : env.partials;
      }
      if (templateSpec.usePartial || templateSpec.useDecorators) {
        container.decorators = options.decorators
          ? createNewLookupObject(env.decorators, options.decorators)
          : env.decorators;
      }
    } else {
      container.protoAccessControl = options.protoAccessControl; // internal option
      container.helpers = options.helpers;
      container.partials = options.partials;
      container.decorators = options.decorators;
      container.hooks = options.hooks;
    }
  };

  ret._child = function(i, data, blockParams, depths) {
    if (templateSpec.useBlockParams && !blockParams) {
      throw new Exception('must pass block params');
    }
    if (templateSpec.useDepths && !depths) {
      throw new Exception('must pass parent depths');
    }

    return wrapProgram(
      container,
      i,
      templateSpec[i],
      data,
      0,
      blockParams,
      depths
    );
  };
  return ret;
}

// Fixed arity avoids rest-parameter array allocation in the render loop.
// eslint-disable-next-line max-params
function wrapProgram(container, i, fn, data, declaredBlockParams, blockParams, depths) {
  function prog(context, options) {
    options = options == null || Utils.isInternalOptions(options)
      ? options || emptyObject
      : createNewLookupObject(options);
    let currentDepths = depths;
    if (
      depths &&
      context !== depths[0] &&
      !(context === container.nullContext && depths[0] === null)
    ) {
      currentDepths = [context].concat(depths);
    }

    return fn(
      container,
      context,
      container.helpers,
      container.partials,
      options.data || data,
      blockParams && [options.blockParams].concat(blockParams),
      currentDepths
    );
  }

  const hasDecorator = !container.undecoratedChildren && !!fn.decorator
  if (hasDecorator) {
    prog = executeDecorators(fn, prog, container, depths, data, blockParams)
  }

  // Block functions can outlive the synchronous render that created them.
  // Restore their lexical runtime scope even after another render or decorator.
  const state = captureContainerState(container);
  function scopedProgram(context, options) {
    // A getter can capture a child before setup has finished installing its scope.
    if (
      container.undecoratedChildren &&
      container.programs === state.programs &&
      container.helpers === state.helpers &&
      container.hooks === state.hooks &&
      container.partials === state.partials &&
      container.stringPartials === state.stringPartials &&
      container.decorators === state.decorators &&
      container.protoAccessControl === state.protoAccessControl
    ) {
      try {
        return prog(context, options)
      } finally {
        if (container.programs !== state.programs) restoreContainerState(container, state)
      }
    }

    const previous = captureContainerState(container);
    restoreContainerState(container, state);
    try {
      // Only a call within this template can see its nested inline overrides.
      // A separate template can call back after the declaring render has ended.
      const caller = options?.[internalPartialOptions]
      if (caller) {
        container.partials = caller === container.invokePartial
          ? options.partials
          : container.inlineScopes?.get(scopedProgram) ?? state.partials
      }
      return prog(context, options);
    } finally {
      restoreContainerState(container, previous);
    }
  }
  if (hasDecorator) {
    assignLookupObject(scopedProgram, prog)
  }
  scopedProgram.program = i;
  scopedProgram.depth = depths ? depths.length : 0;
  scopedProgram.blockParams = declaredBlockParams || 0;
  return scopedProgram;
}

/**
 * This is currently part of the official API, therefore implementation details should not be changed.
 *
 * @param {unknown} partial
 * @param {unknown} context
 * @param {{ name?: string, data?: Record<string, unknown>, partials: Record<string, unknown> }} options
 * @returns {unknown}
 */
function resolvePartial(partial, context, options) {
  if (!partial) {
    if (options.name === '@partial-block') {
      partial = lookupOwnProperty(options.data, 'partial-block');
    } else {
      partial = lookupOwnProperty(options.partials, options.name);
    }
  } else if (typeof partial !== 'function' && !options.name) {
    // This is a dynamic partial that returned a string
    if (typeof partial !== 'string') {
      return undefined;
    }

    options.name = partial;
    partial = lookupOwnProperty(options.partials, partial);
  }
  return partial;
}

function indentPartialResult(result, indent) {
  if (result === '') {
    return result;
  }

  let output = indent;
  let start = 0;

  while (true) {
    const index = result.indexOf('\n', start);
    if (index === -1) {
      return output + result.slice(start);
    }

    output += result.slice(start, index + 1);
    start = index + 1;
    if (start < result.length) {
      output += indent;
    }
  }
}

/**
 * Resolves and invokes a partial, including partial blocks.
 *
 * @param {unknown} partial
 * @param {unknown} context
 * @param {{ data?: Record<string, unknown>, ids?: string[], fn?: Function, partials: Record<string, unknown>, name?: string }} options
 * @returns {unknown}
 */
function invokePartial(partial, context, options) {
  // Use the current closure context to save the partial-block if this partial
  const currentPartialBlock = lookupOwnProperty(options.data, 'partial-block');

  let partialBlock;
  if (options.fn && options.fn !== noop) {
    options.data = createFrame(options.data);
    // Wrapper function to get access to currentPartialBlock from the closure
    let fn = options.fn;
    partialBlock = options.data['partial-block'] = function partialBlockWrapper(
      context,
      options
    ) {
      options = createNewLookupObject(options);
      // Restore the partial-block from the closure for the execution of the block
      // i.e. the part inside the block of the partial call.
      options.data = createFrame(options.data);
      options.data['partial-block'] = currentPartialBlock;
      return fn(context, options);
    };
    if (fn.partials) {
      options.partials = createNewLookupObject(options.partials, fn.partials);
    }
  }

  if (partial === undefined && partialBlock) {
    partial = partialBlock;
  }

  if (partial === undefined) {
    throw new Exception('The partial ' + options.name + ' could not be found');
  } else if (typeof partial === 'function') {
    return partial(context, options);
  }
}

/**
 * Default no-op template function used for absent partial blocks.
 *
 * @returns {string}
 */
function noop() {
  return '';
}

/**
 * Reads an own property without traversing polluted prototypes.
 *
 * @param {unknown} obj
 * @param {PropertyKey} name
 * @returns {unknown}
 */
function lookupOwnProperty(obj, name) {
  if (obj != null && Object.hasOwn(obj, name)) {
    return obj[name];
  }
}

/**
 * Ensures render data has a root context.
 *
 * @param {unknown} context
 * @param {Record<string, unknown> | undefined} data
 * @returns {Record<string, unknown>}
 */
function initData(context, data) {
  if (!data || !Object.hasOwn(Object(data), 'root')) {
    data = data ? createFrame(data) : createNewLookupObject();
    Object.defineProperty(data, 'root', {
      configurable: true,
      enumerable: true,
      writable: true,
      value: context
    });
  }
  return data;
}

/**
 * Applies decorator functions to a compiled program.
 *
 * @param {Function} fn
 * @param {Function} prog
 * @param {Record<string, unknown>} container
 * @param {unknown[] | undefined} depths
 * @param {Record<string, unknown> | undefined} data
 * @param {unknown[] | undefined} blockParams
 * @returns {Function}
 */
// eslint-disable-next-line max-params
function executeDecorators(fn, prog, container, depths, data, blockParams) {
  if (fn.decorator) {
    const props = createNewLookupObject();
    prog = fn.decorator(
      prog,
      props,
      container,
      depths && depths[0],
      data,
      blockParams,
      depths
    );
    assignLookupObject(prog, props);
  }
  return prog;
}
