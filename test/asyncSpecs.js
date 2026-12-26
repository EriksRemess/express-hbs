import hbs from '#hbs';
import { hasResolvers } from '#lib/resolver';
import { create as createAsyncApp } from '#test/apps/async/index';
import { request } from '#test/http';
import { describe, it } from '#test/testkit';
import assert from 'node:assert';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises'
import upstreamHandlebars from 'handlebars'

async function makeUserRequest(app, user) {
  const res = await request(app, '/', {
    headers: {
      Cookie: 'user=' + user
    }
  });
  if (res.text.search('Hello, ' + user) <= 0) {
    throw new Error('Wrong template send for user ' + user + ': ' + res.text);
  }
  return res.text;
}

async function requestAll(app, users) {
  const status = {};
  for (let i = 0; i < users.length; i++) {
    status[users[i]] = 'Pending';
  }

  await Promise.all(users.map(async (user) => {
    try {
      await makeUserRequest(app, user);
      status[user] = 'Completed';
    } catch (err) {
      status[user] = 'Error: ' + err.message;
    }
  }));

  return status;
}

describe('async', () => {
  it('keeps both representations of a shared value in the same template', async () => {
    const hb = hbs.create()
    hb.express()
    hb.registerAsyncHelper('item', async () => ({ toString: () => '<raw>', toHTML: () => '<html>' }))
    const source = '{{#with (item)}}{{{this}}}|{{this}}{{/with}}'
    assert.equal(await hb._renderFile('shared.hbs', source, {}), '<raw>|<html>')
  })

  it('resolves repeated escapes inside async helper results', async () => {
    const hb = hbs.create()
    hb.express()
    const escape = hb.Utils.escapeExpression
    hb.registerAsyncHelper('leaf', async () => '<&')
    hb.registerAsyncHelper('twice', async value => escape(escape(value)))
    assert.equal(await hb._renderFile('nested.hbs', '{{{twice (leaf)}}}|{{twice (leaf)}}', {}),
      '&amp;lt;&amp;amp;|&amp;amp;lt;&amp;amp;amp;')
  })

  it('escapes the rendered body inside a deferred layout block', async () => {
    const hb = hbs.create()
    hb.express()
    hb.registerAsyncHelper('item', async () => ({ toString: () => '<raw>', toHTML: () => '<html>' }))
    hb.registerAsyncHelper('later', async function(options) {
      await Promise.resolve()
      return options.fn(this)
    })
    const layout = hb.compile('{{#later}}{{body}}|{{{body}}}{{/later}}')
    const locals = { resolverCache: new Map(), blockCache: Object.create(null) }
    const page = hb.compile('{{{item}}}/{{item}}')
    const output = hb._renderWithLayouts(page, locals, [layout])
    assert.equal(await hb._resolveAsyncHtml(locals.resolverCache, output), '&lt;raw&gt;/&lt;html&gt;|<raw>/<html>')
  })

  it('escapes block contents once even for async raw SafeStrings', async () => {
    const hb = hbs.create()
    hb.express()
    hb.registerAsyncHelper('item', async () => new hb.SafeString('<b>'))
    const source = '{{#contentFor "header"}}{{{item}}}{{/contentFor}}{{block "header"}}'
    assert.equal(await hb._renderFile('block.hbs', source, {}), '&lt;b&gt;')
  })

  it('preserves each layout body until deferred blocks finish', async () => {
    const hb = hbs.create();
    hb.express();
    hb.registerAsyncHelper('later', async function(options) {
      await Promise.resolve();
      return options.fn(this);
    });
    const page = hb.compile('{{title}}');
    const layouts = [
      hb.compile('{{#later}}OUTER[{{{body}}}]{{/later}}'),
      hb.compile('{{#later}}INNER[{{{body}}}]{{/later}}')
    ];
    const results = await Promise.all(['ALICE', 'BOB'].map(async title => {
      const locals = { title, body: 'original', resolverCache: new Map(), blockCache: Object.create(null) };
      const output = hb._renderWithLayouts(page, locals, layouts);
      assert.equal(locals.body, 'original');
      return hb._resolveAsyncHtml(locals.resolverCache, output);
    }));
    assert.deepEqual(results, ['OUTER[INNER[ALICE]]', 'OUTER[INNER[BOB]]']);
  });

  it('keeps template options hidden from deferred blocks in precompiled templates', async () => {
    for (const precompiled of [false, true]) {
      const hb = hbs.create();
      hb.express(precompiled ? {
        onCompile(engine, source) {
          return engine.handlebars.template(Function(`return (${engine.handlebars.precompile(source)})`)());
        }
      } : {});
      hb.registerAsyncHelper('later', async function(options) {
        await Promise.resolve();
        return options.fn(this);
      });
      const locals = { _templateOptions: { data: { hidden: 'runtime-data' } } };
      const source = '{{#later}}[{{_templateOptions.data.hidden}}|{{@root._templateOptions.data.hidden}}|{{@hidden}}]{{/later}}';
      assert.equal(await hb._renderFile('/tmp/async-private-options.hbs', source, locals), '[||runtime-data]');
      assert.deepEqual(locals, { _templateOptions: { data: { hidden: 'runtime-data' } } });
    }
  });

  it('resolves both string and HTML representations of custom async wrappers', async () => {
    const hb = hbs.create();
    hb.express();
    hb.registerAsyncHelper('inner', async () => '<i>value</i>');
    const inner = hb.handlebars.compile('{{inner}}|{{{inner}}}');
    hb.registerAsyncHelper('wrapped', async function(options) {
      await Promise.resolve();
      const body = options.fn ? options.fn(this) : inner(this, { data: options.data });
      return {
        toString: () => `<raw>${body}</raw>`,
        toHTML: () => `<html>${body}</html>`
      };
    });
    const body = '&lt;i&gt;value&lt;/i&gt;|<i>value</i>';
    assert.equal(await hb._renderFile('/tmp/async-html-wrapper.hbs', '{{wrapped}}|{{{wrapped}}}', {}),
      `<html>${body}</html>|<raw>${body}</raw>`);
    assert.equal(await hb._renderFile('/tmp/async-block-wrapper.hbs', '{{#wrapped}}{{inner}}|{{{inner}}}{{/wrapped}}', {}),
      `<raw>${body}</raw>`);
    hb.registerAsyncHelper('untrusted', async () => Object.create({
      toString: () => '<untrusted>',
      toHTML: () => '<trusted>'
    }));
    assert.equal(await hb._renderFile('/tmp/async-inherited-html.hbs', '{{untrusted}}|{{{untrusted}}}', {}),
      '&lt;untrusted&gt;|<untrusted>');

    hb.registerAsyncHelper('htmlOnly', async function(options) {
      const body = inner(this, { data: options.data });
      return Object.assign(Object.create(null), { toHTML: () => `<html>${body}</html>` });
    });
    assert.equal(await hb._renderFile('/tmp/async-html-only.hbs', '{{htmlOnly}}', {}), `<html>${body}</html>`);
    await assert.rejects(hb._renderFile('/tmp/async-html-only-raw.hbs', '{{{htmlOnly}}}', {}), TypeError);

    const id = '__aSyNcId__<_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa__';
    const escapedId = id.replace('<', '&lt;');
    assert.equal(await hb._resolveAsyncHtml({
      [id]: Promise.resolve({ toString: () => 'raw', toHTML: () => 'prefix' + id })
    }, id + '|' + escapedId), 'raw|prefixraw');
    assert.equal(await hb._resolveAsyncHtml({
      [id]: Promise.resolve({ toString: () => 'prefix' + escapedId, toHTML: () => 'html' })
    }, id + '|' + escapedId), 'prefixhtml|html');
    await assert.rejects(hb._resolveAsyncHtml({
      [id]: Promise.resolve({ toString: () => 'raw', toHTML: () => 'prefix' + escapedId })
    }, escapedId), /unresolved async placeholder/i);
    await assert.rejects(hb._resolveAsyncHtml({
      [id]: Promise.resolve({ toString: () => escapedId, toHTML: () => 'prefix' + id })
    }, escapedId), /unresolved async placeholder/i);
  });

  it('escapes the completed value at each level of a shared async subexpression', async () => {
    const hb = hbs.create()
    hb.express({})
    hb.registerAsyncHelper('leaf', async () => '<&')
    hb.registerAsyncHelper('wrap', async value => '[' + hb.Utils.escapeExpression(value) + ']')
    hb.registerAsyncHelper('both', async value => value + '|' + hb.Utils.escapeExpression(value))

    assert.equal(await hb._renderFile('nested.hbs', '{{{both (wrap (wrap (leaf)))}}}', {}),
      '[[&amp;lt;&amp;amp;]]|[[&amp;amp;lt;&amp;amp;amp;]]')
  })

  it('keeps raw and escaped string substitutions separate across shared dependencies', async () => {
    const hb = hbs.create()
    hb.express()
    hb.registerAsyncHelper('leaf', async () => '<$&>')
    hb.registerAsyncHelper('pair', async value => value + '/' + hb.Utils.escapeExpression(value))
    const source = '{{{pair (leaf)}}}|{{pair (leaf)}}'
    assert.equal(await hb._renderFile('pair.hbs', source, {}),
      '<$&>/&lt;$&amp;&gt;|&lt;$&amp;&gt;/&amp;lt;$&amp;amp;&amp;gt;')
  })

  it('resolves a proxied Map that forwards its methods', async () => {
    const hb = hbs.create()
    const id = '__aSyNcId__<_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa__'
    const cache = new Proxy(new Map([[id, Promise.resolve('<value>')]]), {
      get(target, key, receiver) {
        const value = target[key]
        return typeof value === 'function' ? value.bind(target) : Reflect.get(target, key, receiver)
      }
    })
    assert.equal(await hb._resolveAsyncHtml(cache, hb.Utils.escapeExpression(id)), '&lt;value&gt;')
  })

  it('uses the supplied escape function for async HTML wrappers on the first read', async () => {
    const hb = hbs.create()
    const external = hb.handlebars.create()
    const escape = external.Utils.escapeExpression
    external.Utils = {
      get escapeExpression() {
        Object.defineProperty(this, 'escapeExpression', { value: escape })
        return value => 'custom:' + escape(value)
      }
    }
    hb.express({ handlebars: external })
    hb.registerAsyncHelper('item', async () => new external.SafeString('<b>item</b>'))
    assert.equal(await hb._renderFile('item.hbs', '{{item}}', {}), 'custom:<b>item</b>')
  })

  it('resolves an ID assembled from fragments when its helper arrives in a later batch', async () => {
    const hb = hbs.create()
    const outer = '__aSyNcId__<_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa__'
    const fragment = '__aSyNcId__<_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb__'
    const late = '__aSyNcId__<_cccccccccccccccccccccccccccccccc__'
    const cache = new Map()
    cache.set(outer, Promise.resolve(late.slice(0, -3) + fragment))
    cache.set(fragment, Promise.resolve().then(() => {
      cache.set(late, Promise.resolve('<value>'))
      return late.slice(-3)
    }))
    assert.equal(await hb._resolveAsyncHtml(cache, outer + '|' + hb.Utils.escapeExpression(outer)),
      '<value>|&lt;value&gt;')
  })

  it('resumes a nested substitution when converting a value invokes another helper', async () => {
    const hb = hbs.create()
    hb.express({})
    hb.registerAsyncHelper('late', async () => '<late>')
    const late = hb.compile('{{{late}}}')
    let conversions = 0
    hb.registerAsyncHelper('value', function(options, cb) {
      cb({
        toString() {
          conversions += 1
          if (conversions === 1) return 'escaped form'
          assert.equal(conversions, 2)
          return late({}, { data: options.data })
        }
      })
    })
    hb.registerAsyncHelper('wrap', async value => '[' + value + ']')
    assert.equal(await hb._renderFile('late.hbs', '{{wrap (value)}}', {}), '[&lt;late&gt;]')
    assert.equal(conversions, 2)
  })

  it('resolves array elements before escaping the complete helper result', async () => {
    for (const options of [{}, { handlebars: upstreamHandlebars.create() }]) {
      const hb = hbs.create()
      hb.express(options)
      hb.registerAsyncHelper('leaf', async () => '<&')
      hb.registerAsyncHelper('list', async value => ['<', value, hb.Utils.escapeExpression(value)])
      const source = '{{{list (leaf)}}}|{{list (leaf)}}'
      assert.equal(await hb._renderFile('list.hbs', source, {}),
        '<,<&,&lt;&amp;|&lt;,&lt;&amp;,&amp;lt;&amp;amp;')
    }
  })

  it('passes the original object to a custom escape function shared by both aliases', async () => {
    const hb = hbs.create()
    const external = hb.handlebars.create()
    const escape = external.Utils.escapeExpression
    external.escapeExpression = value => escape(value?.formatted ?? value)
    external.Utils = { escapeExpression: external.escapeExpression }
    hb.express({ handlebars: external })
    hb.registerAsyncHelper('item', async () => ({ formatted: '<item>' }))
    assert.equal(await hb._renderFile('item.hbs', '{{item}}', {}), '&lt;item&gt;')
  })

  it('ignores inherited flags when resolving nested async values', async () => {
    const hb = hbs.create()
    const outer = '__aSyNcId__<_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa__'
    const inner = '__aSyNcId__<_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb__'
    const cache = {
      [outer]: Promise.resolve('[' + inner + ']'),
      [inner]: Promise.resolve('<v>')
    }
    for (const key of ['escapeHtml', 'escapeAfter', 'exit']) {
      Object.defineProperty(Object.prototype, key, { configurable: true, value: true })
      try {
        assert.equal(await hb._resolveAsyncHtml(cache, outer + '|' + hb.Utils.escapeExpression(outer)),
          '[<v>]|[&lt;v&gt;]')
      } finally {
        delete Object.prototype[key]
      }
    }
  })

  it('drains helpers started while converting a top-level raw value', async () => {
    const hb = hbs.create()
    hb.express()
    hb.registerAsyncHelper('late', async () => '<late>')
    hb.registerAsyncHelper('fail', async () => {
      throw new Error('late failure')
    })
    const late = hb.compile('{{{late}}}')
    const fail = hb.compile('{{fail}}')
    hb.registerAsyncHelper('value', function(reject, options, cb) {
      let conversions = 0
      cb({
        toString() {
          if (++conversions === 1) return 'escaped form'
          assert.equal(conversions, 2)
          const result = (reject ? fail : late)({}, { data: options.data })
          return reject ? '' : '[' + result + ']'
        }
      })
    })
    assert.equal(await hb._renderFile('raw.hbs', '{{{value false}}}', {}), '[<late>]')
    await assert.rejects(hb._renderFile('fail.hbs', '{{{value true}}}', {}), /late failure/)
  })

  it('renders a helper registered while template loading is pending', async () => {
    const hb = hbs.create()
    hb.express()
    const pending = hb._renderFile('pending.hbs', '{{later "value"}}', {})
    hb.registerAsyncHelper('later', async value => value.toUpperCase())
    assert.equal(await pending, 'VALUE')
  })

  it('preserves iteration data and parent data across deferred helpers', async () => {
    const hb = hbs.create();
    hb.express();
    hb.registerAsyncHelper('later', async function(options) {
      await Promise.resolve();
      return options.fn(this);
    });
    hb.registerAsyncHelper('index', async function(options) {
      await Promise.resolve();
      return options.data.index;
    });
    const locals = { rows: [['a', 'b'], ['c', 'd']] };
    assert.equal(await hb._renderFile('/tmp/async-iteration.hbs',
      '{{#each rows}}{{#each this}}{{#later}}{{@../index}}/{{@index}}:{{this}}:{{index}}:{{@first}}/{{@last}};{{/later}}{{/each}}{{/each}}',
      locals), '0/0:a:0:true/false;0/1:b:1:false/true;1/0:c:0:true/false;1/1:d:1:false/true;');
    assert.equal(await hb._renderFile('/tmp/async-index.hbs',
      '{{#each rows}}{{index}};{{/each}}', locals), '0;1;');
  });

  it('honors explicitly supplied data and inverse branches in deferred blocks', async () => {
    const hb = hbs.create();
    hb.express();
    hb.registerAsyncHelper('later', async function(options) {
      await Promise.resolve();
      const data = hb.handlebars.createFrame(options.data);
      data.index = 99;
      return options.inverse(this, { data });
    });
    assert.equal(await hb._renderFile('/tmp/async-inverse.hbs',
      '{{#each rows}}{{#later}}unused{{else}}{{@index}}/{{@root.title}};{{/later}}{{/each}}',
      { rows: ['a', 'b'], title: 'root' }), '99/root;99/root;');
  });

  for (const data of [true, false]) {
    it(`isolates deferred blocks between cached renders with data=${data}`, async () => {
      const hb = hbs.create();
      hb.express({ onCompile: (engine, source) => engine.handlebars.compile(source, { data }) });
      const ready = Promise.withResolvers();
      const pending = [];
      hb.registerAsyncHelper('later', function(options, cb) {
        pending.push(() => cb(options.fn(this)));
        if (pending.length === 2) ready.resolve();
      });
      const source = '{{#later}}{{who}}/{{> person}}{{/later}}!';
      const render = (name) => hb._renderFile('/tmp/async-isolation.hbs', source, {
        cache: true,
        _templateOptions: {
          helpers: { who: () => name },
          partials: { person: name }
        }
      });
      const first = render('ALICE');
      const second = render('BOB');
      await ready.promise;
      pending.reverse().forEach(run => run());
      assert.deepEqual(await Promise.all([first, second]), ['ALICE/ALICE!', 'BOB/BOB!']);
    });
  }

  it('preserves inline partial scope in deferred blocks', async () => {
    const hb = hbs.create();
    hb.express();
    hb.registerAsyncHelper('later', async function(options) {
      await Promise.resolve();
      return options.fn(this);
    });
    assert.equal(await hb._renderFile('/tmp/async-inline.hbs',
      '{{#*inline "p"}}OUTER{{/inline}}{{#later}}{{> p}}/{{#*inline "q"}}INNER{{/inline}}{{#later}}{{> q}}/{{> p}}{{/later}}{{/later}}!',
      {}), 'OUTER/INNER/OUTER!');
  });

  it('keeps the declaring template scope when a partial calls back after a delay', async () => {
    const hb = hbs.create()
    hb.express()
    hb.registerPartial('inner', '{{#*inline "label"}}inner{{/inline}}{{#later}}{{> label}}/{{> row}}{{/later}}')
    hb.registerAsyncHelper('later', async function(options) {
      await Promise.resolve()
      return options.fn(this)
    })
    const source = '{{#*inline "label"}}{{name}}{{/inline}}{{#*inline "row"}}{{> label}}{{/inline}}{{> inner}}'
    const render = name => hb._renderFile('outer.hbs', source, { cache: true, name })
    assert.deepEqual(await Promise.all([render('A'), render('B')]), ['inner/A', 'inner/B'])
  })

  it('preserves prototype policies in deferred blocks and retained lookup functions', () => {
    const hb = hbs.create().handlebars;
    const pending = [];
    hb.registerHelper('later', function(options) {
      pending.push(() => options.fn(this));
      return '';
    });
    hb.registerHelper('peek', function(options) {
      pending.push(() => options.lookupProperty(this.item, 'secret'));
      return '';
    });
    const render = hb.compile('{{#later}}{{item.secret}}{{/later}}{{peek}}');
    const context = { item: Object.create({ secret: 'secret' }) };
    render(context, { allowedProtoProperties: { secret: true } });
    render(context, { allowedProtoProperties: { secret: false } });
    assert.deepEqual(pending.map(run => run()), ['secret', 'secret', '', undefined]);
  });

  it('passes options to promise helpers while preserving legacy callbacks', async () => {
    const hb = hbs.create();
    hb.express();
    hb.registerAsyncHelper('native', async (value, options) => options.hash.prefix + value);
    hb.registerAsyncHelper('promise', (value, options) => Promise.resolve(options.hash.prefix + value));
    hb.registerAsyncHelper('legacy', (value, cb) => cb(value));
    hb.registerAsyncHelper('explicit', (value, options, cb) => cb(options.hash.prefix + value));
    hb.registerAsyncHelper('block', async options => options.fn({ value: 'body' }));
    assert.equal(await hb._renderFile('/tmp/async-options.hbs',
      '{{native "a" prefix="p"}}|{{promise "b" prefix="q"}}|{{legacy "c"}}|{{explicit "d" prefix="r"}}|{{#block}}{{value}}{{/block}}!',
      {}), 'pa|qb|c|rd|body!');
  });

  it('resolves nested SafeString results without losing escaping', async () => {
    const hb = hbs.create();
    hb.express();
    hb.registerAsyncHelper('outer', async function(options) {
      await Promise.resolve();
      return new hb.SafeString(`<b>${options.fn(this)}</b>`);
    });
    hb.registerAsyncHelper('inner', async () => '<i>value</i>');
    assert.equal(await hb._renderFile('/tmp/async-safe.hbs',
      '{{#outer}}{{inner}}|{{{inner}}}{{/outer}}!', {}),
    '<b>&lt;i&gt;value&lt;/i&gt;|<i>value</i></b>!');
  });

  it('observes helper rejections after a synchronous render failure', async () => {
    const hb = hbs.create();
    hb.express();
    const pending = Promise.withResolvers();
    hb.registerAsyncHelper('later', () => pending.promise);
    hb.registerHelper('fail', () => {
      throw new Error('render failure');
    });
    await assert.rejects(hb._renderFile('/tmp/failed-render.hbs', '{{later}}{{fail}}!', {}), /render failure/);
    pending.reject(new Error('late helper failure'));
    // Give Node's unhandled-rejection tracking a turn before the test finishes.
    await yieldToEventLoop()
  });

  it('should render all async helpers', async () => {
    const app = createAsyncApp(hbs.create(), 'production');
    const results = await requestAll(app, ['jt', 'anna', 'joe', 'jeff', 'jane']);
    assert.equal(results.jt, 'Completed');
    assert.equal(results.anna, 'Completed');
    assert.equal(results.joe, 'Completed');
    assert.equal(results.jeff, 'Completed');
    assert.equal(results.jane, 'Completed');
  });

  it('should render nested async helpers', async () => {
    const app = createAsyncApp(hbs.create(), 'production');
    const results = await makeUserRequest(app, 'jt');
    assert.equal(false, hasResolvers(results));
    assert.equal(-1, results.search('This should not show!'));
  });
});
