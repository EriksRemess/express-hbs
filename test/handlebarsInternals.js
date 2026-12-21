import { HandlebarsEnvironment } from '#handlebars/base';
import handlebars from '#handlebars';
import runtime from '#handlebars/handlebars.runtime';
import Exception from '#handlebars/exception';
import { moveHelperToHooks } from '#handlebars/helpers';
import {
  createProtoAccessControl,
  resetLoggedProperties,
  resultIsAllowed
} from '#handlebars/internal/proto-access';
import {
  lookupPropertyOption,
  wrapHelper
} from '#handlebars/internal/wrapHelper';
import logger from '#handlebars/logger';
import { template } from '#handlebars/runtime';
import { createFrame, escapeExpression } from '#handlebars/utils';
import { createNewLookupObject } from '#handlebars/internal/create-new-lookup-object'
import { afterEach, describe, it } from '#test/testkit';
import { runInNewContext } from 'node:vm'
import assert from 'node:assert';

describe('handlebars unit internals', () => {
  it('applies the registered if helper to unless with the branches reversed', () => {
    const hb = handlebars.create()
    hb.registerHelper('if', function(value, options) {
      return value === options.hash.match ? options.fn(this) : options.inverse(this)
    })
    const render = hb.compile('{{#unless status match="ready"}}wait{{else}}go{{/unless}}')
    assert.equal(render({ status: 'pending' }), 'wait')
    assert.equal(render({ status: 'ready' }), 'go')
  })

  it('includes the resolved name when a dynamic partial has an invalid registration', () => {
    const hb = handlebars.create()
    const render = hb.compile('{{> (lookup . "name")}}')
    assert.throws(() => render({ name: 'card' }, { partials: { card: 42 } }), /partial card\b/i)
  })

  it('preserves the compiled partial environment for dynamic partial names', () => {
    const caller = handlebars.create()
    const owner = handlebars.create()
    for (const [hb, label] of [[caller, 'caller'], [owner, 'owner']]) {
      hb.registerHelper('label', () => label)
      hb.registerPartial('detail', label)
    }
    caller.registerPartial('card', owner.compile('{{label}}/{{> detail}}'))
    const render = caller.compile('{{> card}}|{{> (lookup . "name")}}')
    assert.equal(render({ name: 'card' }), 'owner/owner|owner/owner')
  })

  it('reports a function partial that returns no output for direct and dynamic calls', () => {
    const hb = handlebars.create()
    for (const value of [undefined, null, '']) {
      hb.registerPartial('card', () => value)
      for (const source of ['{{> card}}', '{{> (lookup . "name")}}']) {
        const render = hb.compile(source)
        if (value === '') {
          assert.equal(render({ name: 'card' }), '')
        } else {
          assert.throws(() => render({ name: 'card' }), /partial card returned no output/i)
        }
      }
    }
  })

  it('renders a function partial from another realm with and without hash arguments', () => {
    const hb = handlebars.create()
    hb.registerPartial('card', runInNewContext('(context => context.label)'))
    const render = hb.compile('{{> card}}|{{> card label="second"}}')
    assert.equal(render({ label: 'first' }), 'first|second')
  })

  it('creates isolated instances from full and runtime-only instances', () => {
    for (const root of [handlebars, runtime]) {
      const parent = root.create();
      parent.registerHelper('parentOnly', () => 'parent');
      const child = parent.create();
      assert.notEqual(child, parent);
      assert.equal(child.helpers.parentOnly, undefined);
      assert.equal(typeof child.create, 'function');
      assert.equal(typeof child.compile, typeof root.compile);
    }
  });

  it('keeps reserved prototype names denied when defaults allow access', () => {
    const hb = handlebars.create();
    hb.registerHelper('typeOf', value => typeof value);
    const render = hb.compile('{{typeOf (lookup value "constructor")}}/{{typeOf (lookup value "__proto__")}}');
    for (const overrides of [{}, {
      allowedProtoMethods: { constructor: false },
      allowedProtoProperties: JSON.parse('{"__proto__":false}')
    }]) {
      assert.equal(render({ value: {} }, {
        allowProtoMethodsByDefault: true,
        allowProtoPropertiesByDefault: true,
        ...overrides
      }), 'undefined/undefined');
    }
  });

  const originalLoggerLevel = logger.level;
  const originalLoggerLog = logger.log;
  const originalConsoleWarn = console.warn;
  const originalConsoleLog = console.log;

  afterEach(() => {
    logger.level = originalLoggerLevel;
    logger.log = originalLoggerLog;
    console.warn = originalConsoleWarn;
    console.log = originalConsoleLog;
    resetLoggedProperties();
  });

  it('covers logger level parsing and console fallback', () => {
    const calls = [];

    logger.level = 'info';
    console.warn = (...args) => calls.push(['warn', ...args]);
    console.log = (...args) => calls.push(['log', ...args]);

    assert.equal(logger.lookupLevel('warn'), 2);
    assert.equal(logger.lookupLevel('3'), 3);

    logger.log('warn', 'warning');
    logger.log(99, 'fallback');

    assert.deepEqual(calls, [
      ['warn', 'warning'],
      ['log', 'fallback']
    ]);
  });

  it('covers proto access allowlists, defaults, and warning reset', () => {
    const messages = [];
    logger.log = (level, message) => {
      messages.push([level, message]);
    };

    const defaults = createProtoAccessControl({});
    assert.equal(resultIsAllowed('value', defaults, 'ghost'), false);
    assert.equal(resultIsAllowed('value', defaults, 'ghost'), false);
    assert.equal(messages.length, 1);

    resetLoggedProperties();
    assert.equal(resultIsAllowed(() => {}, defaults, 'missingMethod'), false);
    assert.equal(messages.length, 2);

    const custom = createProtoAccessControl({
      allowedProtoProperties: { allowedProp: true },
      allowProtoMethodsByDefault: true
    });

    assert.equal(resultIsAllowed('value', custom, 'allowedProp'), true);
    assert.equal(resultIsAllowed(() => {}, custom, 'anyMethod'), true);
    assert.equal(resultIsAllowed(() => {}, custom, '__lookupSetter__'), false);

    const env = new HandlebarsEnvironment();
    env.resetLoggedPropertyAccesses();
    assert.equal(resultIsAllowed('value', defaults, 'ghost'), false);
    assert.equal(messages.length, 3);
  });

  it('covers registry registration, unregistering, and validation', () => {
    const helper = () => 'helper';
    const decorator = fn => fn;
    const env = new HandlebarsEnvironment(
      { seed: helper },
      { base: 'partial' },
      { deco: decorator }
    );

    const helperRevision = env.helperRevision;
    const partialRevision = env.partialRevision;
    const decoratorRevision = env.decoratorRevision;

    env.registerHelper('extra', helper);
    env.unregisterHelper('extra');
    env.registerPartial({ one: '1', two: '2' });
    env.unregisterPartial('two');
    env.registerDecorator('extra', decorator);
    env.unregisterDecorator('extra');

    assert.equal(env.helperRevision, helperRevision + 2);
    assert.equal(env.partialRevision, partialRevision + 2);
    assert.equal(env.decoratorRevision, decoratorRevision + 2);

    assert.throws(
      () => env.registerHelper({ bad: helper }, helper),
      /Arg not supported with multiple helpers/
    );
    assert.throws(
      () => env.registerPartial('', 'x'),
      /partial name must be a non-empty string/
    );
    assert.throws(
      () => env.registerPartial('missing'),
      /as undefined/
    );
    assert.throws(
      () => env.registerDecorator({ bad: decorator }, decorator),
      /Arg not supported with multiple decorators/
    );
  });

  it('covers exception formatting with and without location metadata', () => {
    const plain = new Exception('plain');
    assert.equal(plain.message, 'plain');
    assert.equal(plain.lineNumber, undefined);
    assert.equal(plain.column, undefined);

    const located = new Exception('located', {
      loc: {
        start: { line: 2, column: 3 },
        end: { line: 4, column: 5 }
      }
    });

    assert.equal(located.message, 'located - 2:3');
    assert.equal(located.lineNumber, 2);
    assert.equal(located.endLineNumber, 4);
    assert.equal(located.column, 3);
    assert.equal(located.endColumn, 5);
  });

  for (const name of ['if', 'unless', 'with']) {
    it(`rejects extra positional arguments to #${name}`, () => {
      const render = handlebars.compile(`{{#${name} true false}}yes{{else}}no{{/${name}}}`)
      assert.throws(() => render({}), { message: `#${name} requires exactly one argument` })
    })
  }

  it('renders each yielded value when an iterator reuses its result object', () => {
    const items = {
      [Symbol.iterator]() {
        const result = { value: 0, done: false }
        return {
          next() {
            result.value += 1
            result.done = result.value > 2
            return result
          }
        }
      }
    }
    const render = handlebars.compile('{{#each items}}{{@index}}={{this}}:{{@last}};{{/each}}')
    assert.equal(render({ items }), '0=1:false;1=2:true;')
  })

  it('closes an unfinished iterator when an each block throws', () => {
    const hb = handlebars.create()
    const failure = new Error('block failed')
    hb.registerHelper('fail', () => {
      throw failure
    })
    const render = hb.compile('{{#each items}}{{fail}}{{/each}}')
    let closed = false
    function* items() {
      try {
        yield 1
        yield 2
      } finally {
        closed = true
        throw new Error('cleanup failed')
      }
    }
    assert.throws(() => render({ items: items() }), err => err === failure)
    assert.equal(closed, true)
  })

  it('covers helperMissing, if/unless, lookup, and log helpers', () => {
    const hb = handlebars.create();
    const logCalls = [];

    hb.log = (level, ...args) => {
      logCalls.push([level, args]);
    };

    assert.equal(hb.helpers.helperMissing.call({}, { name: 'field' }), undefined);
    assert.throws(
      () => hb.helpers.helperMissing.call({}, 'value', { name: 'missingHelper' }),
      /Missing helper: "missingHelper"/
    );

    assert.throws(() => hb.helpers.if.call({}, true), /#if requires exactly one argument/);
    assert.equal(
      hb.helpers.if.call({}, () => 0, {
        hash: { includeZero: true },
        fn: () => 'truthy',
        inverse: () => 'falsey'
      }),
      'truthy'
    );
    assert.equal(
      hb.helpers.unless.call({}, false, {
        hash: {},
        fn: () => 'unless',
        inverse: () => 'if'
      }),
      'unless'
    );
    assert.throws(() => hb.helpers.unless.call({}, true), /#unless requires exactly one argument/);

    assert.equal(
      hb.helpers.lookup.call({}, null, 'x', {
        lookupProperty() {
          throw new Error('should not be called');
        }
      }),
      null
    );
    assert.equal(
      hb.helpers.lookup.call({}, { value: 'ok' }, 'value', {
        lookupProperty(obj, field) {
          return obj[field];
        }
      }),
      'ok'
    );

    hb.helpers.log.call({}, 'hash-level', { hash: { level: 'warn' } });
    hb.helpers.log.call({}, 'data-level', { hash: {}, data: { level: 3 } });
    assert.equal(hb.helpers.log.call({}), undefined);

    assert.deepEqual(logCalls, [
      ['warn', ['hash-level']],
      [3, ['data-level']]
    ]);
  });

  it('covers helper hook mirroring and frame creation edge cases', () => {
    const instance = {
      helpers: {
        keep: () => 'keep',
        drop: () => 'drop'
      },
      hooks: {}
    };

    moveHelperToHooks(instance, 'keep', true);
    moveHelperToHooks(instance, 'drop', false);

    assert.equal(typeof instance.hooks.keep, 'function');
    assert.equal(typeof instance.hooks.drop, 'function');
    assert.equal(typeof instance.helpers.keep, 'function');
    assert.equal(instance.helpers.drop, undefined);

    const source = Object.create({ inherited: true });
    source.own = 'value';
    const frame = createFrame(source);
    const emptyFrame = createFrame(null);
    let parentReads = 0;
    const sourceWithParent = { own: 'parent' };
    Object.defineProperty(sourceWithParent, '_parent', {
      enumerable: true,
      get() {
        parentReads += 1;
        return 'ignored';
      }
    });
    const frameWithParent = createFrame(sourceWithParent);

    assert.equal(frame.own, 'value');
    assert.equal(frame.inherited, undefined);
    assert.equal(frame._parent, source);
    assert.equal(emptyFrame._parent, null);
    assert.equal(frameWithParent.own, 'parent');
    assert.equal(frameWithParent._parent, sourceWithParent);
    assert.equal(parentReads, 0);
  });

  it('copies safe own data without reading unsafe or inherited properties', () => {
    const source = Object.create({ inherited: 'hidden' })
    const value = { name: 'Ada' }
    source.value = value
    source.toString = 'own value'
    source[Symbol('hidden')] = 'hidden'
    Object.defineProperty(source, 'hidden', { value: 'hidden' })
    for (const key of ['__proto__', 'constructor', 'prototype']) {
      Object.defineProperty(source, key, {
        enumerable: true,
        get() {
          throw new Error(`Must not read ${key}`)
        }
      })
    }

    for (const copy of [createFrame(source), createNewLookupObject(source)]) {
      assert.equal(Object.getPrototypeOf(copy), null)
      assert.equal(copy.value, value)
      assert.equal(copy.toString, 'own value')
      assert.equal(copy.inherited, undefined)
      assert.equal(copy.hidden, undefined)
      assert.deepEqual(Object.getOwnPropertySymbols(copy), [])
      for (const key of ['__proto__', 'constructor', 'prototype']) {
        assert.equal(Object.hasOwn(copy, key), false)
      }
    }
  })

  it('restores block scope after reentrant renders and setup changes', () => {
    const hb = handlebars.create()
    for (const data of [true, false]) {
      const render = hb.compile('{{#each rows}}{{#if ok}}{{inner}}{{/if}}{{who}}{{/each}}', { data })
      const context = { rows: [{ ok: true }, { ok: false }] }
      const nested = { helpers: { who: () => 'B', inner: () => 'x' } }
      const outer = {
        who: () => 'A',
        inner() {
          const result = render(context, nested)
          render._setup(nested)
          return result
        }
      }
      assert.equal(render(context, { helpers: outer }), 'xBBAA')
    }
  })

  it('retains the helper scope of a child captured while setup is in progress', () => {
    const render = handlebars.create().compile('{{#if ok}}{{who}}{{/if}}')
    render._setup({ helpers: { who: () => 'first' } })
    let child
    render._setup({
      helpers: {
        get who() {
          child = render._child(0, {})
          return () => 'second'
        }
      }
    })
    assert.equal(child({}), 'first')
    assert.equal(render._child(0, {})({}), 'second')
  })

  it('preserves decorated block metadata and execution across renders', () => {
    const hb = handlebars.create()
    hb.registerDecorator('tag', (fn, props, _container, options) => {
      props.tag = options.args[0]
      return (context, execOptions) => `[${fn(context, execOptions)}]`
    })
    hb.registerHelper('inspect', function(options) {
      return `${options.fn.tag}:${options.fn(this)}`
    })
    for (const data of [true, false]) {
      const render = hb.compile('{{#inspect}}{{*tag "label"}}{{name}}{{/inspect}}', { data })
      assert.equal(render({ name: 'Ada' }), 'label:[Ada]')
      assert.equal(render({ name: 'Grace' }), 'label:[Grace]')
    }
  })

  it('honors child decorators supplied by an external template spec', () => {
    const hb = handlebars.create()
    const render = hb.template({
      main: (container, context) => container.program(1)(context),
      1: () => 'child',
      '1_d': fn => context => '[' + fn(context) + ']'
    })
    assert.equal(render({}), '[child]')
  })

  it('does not trust prototype-inherited toHTML when escaping', () => {
    const payload = '<img src=x onerror=alert(1)>';

    Object.defineProperty(Object.prototype, 'toHTML', {
      configurable: true,
      writable: true,
      value() {
        return payload;
      }
    });

    try {
      assert.equal(escapeExpression({}), '[object Object]');
      assert.equal(handlebars.compile('{{value}}')({ value: {} }), '[object Object]');
      assert.equal(escapeExpression(new handlebars.SafeString(payload)), payload);
    } finally {
      delete Object.prototype.toHTML;
    }
  });

  it('creates render data roots despite polluted object prototypes', () => {
    Object.defineProperty(Object.prototype, 'root', {
      configurable: true,
      value: { name: 'polluted' }
    });
    Object.defineProperty(Object.prototype, '_parent', {
      configurable: true,
      value: { name: 'polluted-parent' }
    });

    try {
      assert.equal(handlebars.compile('{{@root.name}}')({ name: 'safe' }), 'safe');

      const source = { own: 'value' };
      const frame = createFrame(source);
      assert.equal(Object.getPrototypeOf(frame), null);
      assert.equal(frame.own, 'value');
      assert.equal(frame._parent, source);
    } finally {
      delete Object.prototype.root;
      delete Object.prototype._parent;
    }
  });

  it('ignores prototype-polluted runtime option defaults', () => {
    Object.defineProperty(Object.prototype, 'allowProtoPropertiesByDefault', {
      configurable: true,
      value: true
    });

    try {
      logger.log = () => {};
      const context = {
        child: Object.create({ secret: 'polluted' })
      };
      assert.equal(handlebars.compile('{{child.secret}}')(context, {}), '');
    } finally {
      delete Object.prototype.allowProtoPropertiesByDefault;
    }
  });

  it('rejects prototype-polluted partial template injection', () => {
    const payload = '<img src=x onerror="alert(document.domain)">';

    Object.defineProperty(Object.prototype, 'widget', {
      configurable: true,
      value: payload
    });

    try {
      const hb = handlebars.create();
      const templateWithPartial = hb.compile('<div>Welcome! {{> widget}}</div>');
      assert.throws(
        () => templateWithPartial({}),
        /The partial widget could not be found/
      );
    } finally {
      delete Object.prototype.widget;
    }
  });

  it('does not compile crafted ASTs from partial resolution exploits', () => {
    const hb = handlebars.create();
    const compile = hb.compile.bind(hb);
    const dynamicTemplate = compile('{{> (lookup . "partialName")}}');
    const dynamicPartialAst = {
      type: 'Program',
      body: [{
        type: 'ContentStatement',
        original: '<img src=x onerror=alert(1)>',
        value: '<img src=x onerror=alert(1)>'
      }],
      blockParams: [],
      call: true
    };
    let attemptedAstCompile = false;

    hb.compile = function(input, ...args) {
      if (input === dynamicPartialAst) {
        attemptedAstCompile = true;
      }

      return compile(input, ...args);
    };

    assert.throws(
      () => dynamicTemplate({ partialName: dynamicPartialAst }),
      /The partial undefined could not be found/
    );

    const tamperedPartialBlockTemplate = template({
      main(container, context, helpers, partials, data) {
        data['partial-block'] = dynamicPartialAst;
        return container.invokePartial(undefined, context, {
          name: '@partial-block',
          data,
          partials
        });
      },
      usePartial: true,
      useData: true
    }, hb);
    assert.throws(
      () => tamperedPartialBlockTemplate({}),
      /The partial @partial-block could not be found/
    );
    assert.equal(attemptedAstCompile, false);
  });

  it('keeps __lookupSetter__ blocked when proto methods are otherwise allowed', () => {
    const hb = handlebars.create();
    hb.registerHelper('typeOf', value => typeof value);

    assert.equal(
      hb.compile('{{typeOf (lookup value "__lookupSetter__")}}')(
        { value: {} },
        { allowProtoMethodsByDefault: true }
      ),
      'undefined'
    );
  });

  it('does not iterate prototype-polluted array holes', () => {
    const template = handlebars.compile('{{#each items}}{{{this}}}{{else}}empty{{/each}}');
    const payload = '<img src=x onerror=alert(1)>';

    Object.defineProperty(Array.prototype, '0', {
      configurable: true,
      writable: true,
      value: payload
    });

    try {
      assert.equal(template({ items: new Array(1) }), '');
    } finally {
      delete Array.prototype[0];
    }
  });

  it('does not iterate polluted Object prototype iterators', () => {
    const template = handlebars.compile('{{#each item}}{{{this}}}{{else}}empty{{/each}}');
    const payload = '<img src=x onerror=alert(1)>';
    class Item {}

    Object.defineProperty(Object.prototype, Symbol.iterator, {
      configurable: true,
      writable: true,
      value: function* pollutedIterator() {
        yield payload;
      }
    });

    try {
      assert.equal(template({ item: {} }), 'empty');
      assert.equal(template({ item: new Item() }), 'empty');
    } finally {
      delete Object.prototype[Symbol.iterator];
    }
  });

  it('wraps helpers without changing non-functions or call semantics', () => {
    const passthrough = { helper: true };
    assert.equal(wrapHelper(passthrough, () => undefined), passthrough);

    const lookupProperty = (parent, key) => parent[key];
    const helperWithoutLookup = () => 'helper';
    helperWithoutLookup[lookupPropertyOption] = false;
    assert.equal(wrapHelper(helperWithoutLookup, lookupProperty), helperWithoutLookup);

    let lookedUp;
    const wrapped = wrapHelper(function(value, options) {
      lookedUp = options.lookupProperty(value, 'name');
      return `${this.label}:${value.name}`;
    }, lookupProperty);

    const options = { hash: {} };
    const result = wrapped.call({ label: 'ctx' }, { name: 'Ada' }, options);
    assert.equal(result, 'ctx:Ada');
    assert.equal(lookedUp, 'Ada');
    assert.equal(options.lookupProperty, lookupProperty);
  });

  it('covers with, each, and blockHelperMissing helper branches', () => {
    const hb = handlebars.create();

    assert.throws(() => hb.helpers.with.call({}, 'value'), /#with requires exactly one argument/);
    assert.equal(
      hb.helpers.with.call({}, '', {
        fn: () => 'bad',
        inverse: () => 'inverse'
      }),
      'inverse'
    );

    const withResult = hb.helpers.with.call({}, () => ({ name: 'Ada' }), {
      data: { contextPath: 'root' },
      ids: ['person'],
      fn(context, options) {
        assert.equal(context.name, 'Ada');
        assert.equal(options.data.contextPath, 'root.person');
        assert.equal(options.blockParams[0].name, 'Ada');
        assert.equal(options.blockParams.path[0], 'root.person');
        return 'with';
      },
      inverse: () => 'bad'
    });
    assert.equal(withResult, 'with');

    assert.throws(() => hb.helpers.each.call({}, [1, 2]), /Must pass iterator to #each/);
    assert.equal(
      hb.helpers.each.call({ marker: 'ctx' }, () => [], {
        fn() {
          return 'bad';
        },
        inverse(context) {
          assert.equal(context.marker, 'ctx');
          return 'empty';
        }
      }),
      'empty'
    );

    const sparseResult = hb.helpers.each.call({}, [,'x'], {
      data: { contextPath: 'root' },
      ids: ['items'],
      fn(value, options) {
        return `[${options.data.index}:${options.data.contextPath}:${value}]`;
      },
      inverse: () => 'empty'
    });
    assert.equal(sparseResult, '[1:root.items.1:x]');

    const iterableResult = hb.helpers.each.call({}, new Set(['a', 'b']), {
      fn(value, options) {
        return `${options.data.index}:${value}:${options.data.last};`;
      },
      inverse: () => 'empty',
      data: {}
    });
    assert.equal(iterableResult, '0:a:false;1:b:true;');

    const objectContext = Object.create({ skipped: 'nope' });
    objectContext.first = 'A';
    objectContext.second = 'B';
    const objectResult = hb.helpers.each.call({}, objectContext, {
      data: {},
      fn(value, options) {
        return `${options.data.key}:${options.data.first}:${options.data.last}:${value};`;
      },
      inverse: () => 'empty'
    });
    assert.equal(objectResult, 'first:true:false:A;second:false:true:B;');

    assert.equal(
      hb.helpers.blockHelperMissing.call('ctx', true, {
        fn(value) {
          return value;
        },
        inverse: () => 'bad'
      }),
      'ctx'
    );
    assert.equal(
      hb.helpers.blockHelperMissing.call('ctx', null, {
        fn: () => 'bad',
        inverse(value) {
          return value;
        }
      }),
      'ctx'
    );
    assert.equal(
      hb.helpers.blockHelperMissing.call({}, [], {
        fn: () => 'bad',
        inverse: () => 'empty'
      }),
      'empty'
    );

    const arrayResult = hb.helpers.blockHelperMissing.call({}, [{ name: 'Ada' }], {
      name: 'people',
      ids: ['ignored'],
      data: { contextPath: 'root' },
      fn(value, options) {
        return `${options.data.contextPath}:${value.name}`;
      },
      inverse: () => 'empty'
    });
    assert.equal(arrayResult, 'root.people.0:Ada');

    const objectResultFromBlock = hb.helpers.blockHelperMissing.call({}, { name: 'Lin' }, {
      name: 'person',
      ids: ['person'],
      data: { contextPath: 'root' },
      fn(value, options) {
        assert.equal(options.data.contextPath, 'root.person');
        return value.name;
      },
      inverse: () => 'bad'
    });
    assert.equal(objectResultFromBlock, 'Lin');
  });

  it('covers runtime template validation and runtime partial compilation', () => {
    assert.throws(
      () => template({
        main() {
          return '';
        }
      }),
      /No environment passed to template/
    );
    assert.throws(
      () => template({}, new HandlebarsEnvironment()),
      /Unknown template object/
    );

    const hb = handlebars.create();
    hb.registerPartial('greeting', 'Hello\n{{name}}');
    hb.registerPartial('dynamic', 'Dynamic');
    hb.registerPartial('multiline', 'A\nB\n');
    hb.registerHelper('peek', function(target, options) {
      return options.lookupProperty(target, 'inherited') ?? 'blocked';
    });
    logger.log = () => {};

    const compiled = hb.compile('{{> greeting}}');
    assert.equal(compiled({ name: 'Ada' }), 'Hello\nAda');
    assert.equal(hb.compile('{{> (lookup . "partialName")}}')({ partialName: 'dynamic' }), 'Dynamic');
    const dynamicPartialAst = {
      type: 'Program',
      body: [{
        type: 'ContentStatement',
        original: '<img src=x onerror=alert(1)>',
        value: '<img src=x onerror=alert(1)>'
      }],
      blockParams: [],
      call: true
    };
    assert.throws(
      () => hb.compile('{{> (lookup . "partialName")}}')({ partialName: dynamicPartialAst }),
      /The partial undefined could not be found/
    );
    assert.equal(hb.compile('{{#> missing foo="BAR"}}{{foo}}:{{name}}{{/missing}}')({ name: 'Ada' }), 'BAR:Ada');
    assert.equal(hb.compile('  {{> multiline}}')({}), '  A\n  B\n');
    assert.equal(hb.compile('{{peek target}}')({
      target: Object.create({ inherited: 'secret' })
    }), 'blocked');
    assert.equal(hb.compile('{{peek target}}')({
      target: Object.create({ inherited: 'secret' })
    }, {
      allowedProtoProperties: { inherited: true }
    }), 'secret');

    const inheritedPartials = Object.create({
      ghost() {
        return 'bad';
      }
    });
    const inheritedPartialTemplate = template({
      main(container, context, helpers, partials, data) {
        return container.invokePartial(undefined, context, {
          name: 'ghost',
          data,
          partials: inheritedPartials
        });
      },
      usePartial: true,
      useData: true
    }, hb);
    assert.throws(
      () => inheritedPartialTemplate({}),
      /The partial ghost could not be found/
    );

    const inheritedPartialBlockData = Object.create({
      'partial-block'() {
        return 'bad';
      }
    });
    const inheritedPartialBlockTemplate = template({
      main(container, context, helpers, partials) {
        return container.invokePartial(undefined, context, {
          name: '@partial-block',
          data: inheritedPartialBlockData,
          partials
        });
      },
      usePartial: true
    }, hb);
    assert.throws(
      () => inheritedPartialBlockTemplate({}),
      /The partial @partial-block could not be found/
    );

    const tamperedPartialBlockTemplate = template({
      main(container, context, helpers, partials, data) {
        data['partial-block'] = dynamicPartialAst;
        return container.invokePartial(undefined, context, {
          name: '@partial-block',
          data,
          partials
        });
      },
      usePartial: true,
      useData: true
    }, hb);
    assert.throws(
      () => tamperedPartialBlockTemplate({}),
      /The partial @partial-block could not be found/
    );

    const ast = hb.parse('{{value}}');
    assert.equal(ast.type, 'Program');
    assert.match(hb.precompile('{{value}}'), /main/);

    const helperState = hb.compile('plain')._getIsolatedPartialState({});
    assert.equal(helperState.helpers.helperMissing, undefined);
    assert.equal(typeof helperState.hooks.helperMissing, 'function');
    const permissiveHelperState = hb.compile('plain')._getIsolatedPartialState({
      allowCallsToHelperMissing: true
    });
    assert.equal(typeof permissiveHelperState.helpers.helperMissing, 'function');
    assert.equal(typeof permissiveHelperState.helpers.blockHelperMissing, 'function');

    const runtimeOnly = handlebars.create();
    runtimeOnly.compile = undefined;
    runtimeOnly.registerPartial('raw', 'Hello {{name}}');
    const runtimeOnlyTemplate = template({
      main(container, context, helpers, partials, data) {
        return container.invokePartial(partials.raw, context, {
          name: 'raw',
          data,
          partials
        });
      },
      usePartial: true,
      useData: true
    }, runtimeOnly);
    assert.throws(
      () => runtimeOnlyTemplate({ name: 'Ada' }),
      /could not be compiled when running in runtime-only mode/
    );

    const childTemplate = template({
      main() {
        return '';
      },
      1() {
        return '';
      },
      useBlockParams: true,
      useDepths: true
    }, new HandlebarsEnvironment());

    assert.throws(() => childTemplate._child(1, {}, undefined, []), /must pass block params/);
    assert.throws(() => childTemplate._child(1, {}, [], undefined), /must pass parent depths/);
  });

  it('covers runtime container helper, program, data, and partial branches', () => {
    const env = new HandlebarsEnvironment();

    const helperBundleTemplate = template({
      main(container) {
        return container.helpers.literal;
      }
    }, env);
    assert.equal(helperBundleTemplate({}, { helpers: { literal: 'ok' } }), 'ok');

    const containerTemplate = template({
      main(container, depth0, helpers, partials, data) {
        return [
          container.strict(depth0, 'name'),
          container.lookup([{ name: null }, { name: 0 }, { name: 'Ada' }], 'name'),
          container.program(1) === container.program(1),
          container.data(data, 2)?.value,
          container.mergeIfNeeded(null, { x: 1 }).x
        ].join('|');
      },
      1() {
        return 'child';
      },
      useData: true
    }, env);
    assert.equal(
      containerTemplate(
        { name: 'OK' },
        {
          data: {
            value: 'leaf',
            _parent: {
              value: 'mid',
              _parent: { value: 'top' }
            }
          }
        }
      ),
      'OK|0|true|mid|1'
    );

    const hb = handlebars.create();
    hb.registerPartial(
      'p',
      (_ctx, options) => `${options.data.contextPath ?? 'none'}|${options.data.partialName ?? 'none'}|${typeof options.data['partial-block']}`
    );

    const partialTemplate = hb.compile(
      '{{#with person}}{{#> p .}}{{name}}{{/p}}{{/with}}',
      { trackIds: true }
    );
    assert.equal(
      partialTemplate({ person: { name: 'Ada' } }),
      'person|p|function'
    );

    const fallbackContextPathTemplate = template({
      main(container, depth0, helpers, partials, data) {
        return container.invokePartial(partials.p, depth0, {
          name: 'p',
          data,
          partials,
          ids: ['']
        });
      },
      useData: true,
      usePartial: true
    }, env);
    env.registerPartial('p', (_ctx, options) => options.data.contextPath ?? 'root');
    assert.equal(
      fallbackContextPathTemplate({}, { data: { contextPath: 'root' } }),
      'root'
    );
  });
});
