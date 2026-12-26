import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import upstream from 'handlebars'
import hbs from '#hbs'
import { createTempDir } from '#test/helpers'
import { test } from '#test/testkit'

test('a string partial respects the current escaping mode', () => {
  const hb = hbs.create().handlebars
  hb.registerPartial('item', '{{value}}')
  const raw = hb.compile('{{> item}}', { noEscape: true })
  const escaped = hb.compile('{{> item}}')
  const context = { value: '<&' }
  assert.equal(raw(context), '<&')
  assert.equal(escaped(context), '&lt;&amp;')
})

test('a recursive string partial compiles once per caller and observes replacements', t => {
  const hb = hbs.create().handlebars
  const source = '{{name}}{{#if child}}{{> node child}}{{/if}}'
  hb.registerPartial('node', source)
  const render = hb.compile('{{> node}}')
  const compile = t.mock.method(hb, 'compile')
  const tree = { name: 'a', child: { name: 'b', child: { name: 'c' } } }
  assert.equal(render(tree), 'abc')
  assert.equal(render(tree), 'abc')
  assert.equal(compile.mock.callCount(), 1)
  hb.registerPartial('node', 'new')
  assert.equal(render(tree), 'new')
})

test('a local partial does not evict the compiled global partial', t => {
  const hb = hbs.create().handlebars
  const render = hb.compile('{{> item}}/{{> item}}')
  hb.registerPartial('item', 'global')
  const compile = t.mock.method(hb, 'compile')
  assert.equal(render({}), 'global/global')
  assert.equal(render({}, { partials: { item: 'local' } }), 'local/local')
  assert.equal(render({}), 'global/global')
  assert.equal(compile.mock.callCount(), 2)
})

for (const options of [{}, { trackIds: true }, { stringParams: true }, { trackIds: true, stringParams: true }]) {
  test(`explicitPartialContext supports dynamic names and metadata ${JSON.stringify(options)}`, () => {
    const hb = hbs.create().handlebars
    hb.registerHelper('choose', () => 'item')
    hb.registerPartial('item', context => context?.name ?? 'empty')
    const source = '{{> item}}/{{> (choose)}}/{{> (choose) name="selected"}}'
    const settings = { explicitPartialContext: true, ...options }
    const context = { name: 'outer' }
    assert.equal(hb.compile(source, settings)(context), 'empty/empty/selected')
    const spec = Function(`return (${hb.precompile(source, settings)})`)()
    assert.equal(hb.template(spec)(context), 'empty/empty/selected')
  })
}

test('reusing a parsed template preserves explicitPartialContext', () => {
  const hb = hbs.create().handlebars
  hb.registerPartial('item', '{{value}}')
  const ast = hb.parse('{{> item}}')
  const context = { value: 'outer' }
  assert.equal(hb.compile(ast)(context), 'outer')
  assert.equal(hb.compile(ast, { explicitPartialContext: true })(context), '')
})

for (const [description, source, expected] of [
  ['sibling inline partials shadow global partials',
    '{{#*inline "label"}}local{{/inline}}{{#*inline "row"}}{{> label}}{{/inline}}{{> row}}', 'local'],
  ['a separate template cannot shadow a sibling of an inline partial',
    '{{#*inline "label"}}outer{{/inline}}{{#*inline "row"}}{{> label}}{{/inline}}{{> inner}}', 'inner/outer'],
  ['nested inline declarations shadow siblings in the same template',
    '{{#*inline "row"}}{{> label}}{{/inline}}{{#if true}}{{#*inline "label"}}inner{{/inline}}{{> row}}{{/if}}', 'inner'],
  ['quoted partial block names match their closing tags',
    '{{#> "frame"}}content{{/"frame"}}', '[content]'],
  ['quoted partial block names match bare closing tags',
    '{{#> "frame"}}content{{/frame}}', '[content]'],
  ['bare block names match quoted closing tags', '{{#if true}}yes{{/"if"}}', 'yes'],
  ['literal block names match their closing tags', '{{#true}}yes{{/true}}', 'yes']
]) {
  for (const mode of ['compile', 'precompile']) {
    test(`${description} (${mode})`, () => {
      for (const base of [upstream, hbs.create().handlebars]) {
        const hb = base.create()
        hb.registerPartial({
          label: 'global',
          frame: '[{{> @partial-block}}]',
          inner: '{{#*inline "label"}}inner{{/inline}}{{> label}}/{{> row}}'
        })
        const render = mode === 'compile'
          ? hb.compile(source)
          : hb.template(Function(`return (${hb.precompile(source)})`)())
        assert.equal(render({ true: true }), expected)
      }
    })
  }
}

test('a partial refresh keeps an in-flight page consistent across an async block', async () => {
  await using temp = await createTempDir('hbs-refresh-')
  const file = path.join(temp.path, 'piece.hbs')
  await fs.writeFile(file, 'old')
  const engine = hbs.create()
  const render = promisify(engine.express({ partialsDir: temp.path }))
  engine.registerAsyncHelper('later', async function(options) {
    await fs.writeFile(file, 'updated')
    await engine.cachePartials()
    return options.fn(this)
  })
  const first = await render('page.hbs', '{{> piece}}/{{#later}}{{> piece}}{{/later}}', { cache: true })
  assert.equal(await render('next.hbs', '{{> piece}}', { cache: true }), 'updated')
  assert.equal(first, 'old/old')
})

for (const mode of ['page', 'default layout', 'programmatic layout', 'declared layout']) {
  test(`a delayed cache miss cannot replace a newer cached ${mode}`, async t => {
    await checkConcurrentRead(t, mode)
  })
}

async function checkConcurrentRead(t, mode) {
  await using temp = await createTempDir('hbs-cache-')
  const file = path.join(temp.path, 'target.hbs')
  await fs.writeFile(file, 'old')
  const engine = hbs.create()
  const renderFile = promisify(engine.express({
    viewsDir: temp.path,
    defaultLayout: mode === 'default layout' ? file : false
  }))
  const source = mode === 'declared layout' ? '{{!< target}}body' : 'body'
  const options = { cache: true }
  if (mode === 'programmatic layout') options.layout = 'target'
  const render = () => mode === 'page'
    ? renderFile(file, options)
    : renderFile(path.join(temp.path, 'page.hbs'), source, options)
  const read = fs.readFile
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  t.mock.method(fs, 'readFile', async (...args) => {
    const source = await read(...args)
    if (args[0] === file && source === 'old') {
      entered.resolve()
      await release.promise
    }
    return source
  })
  const pending = render()
  try {
    assert.equal(await Promise.race([entered.promise, pending]), undefined)
    await fs.writeFile(file, 'new')
    assert.equal(await render(), 'new')
  } finally {
    release.resolve()
    await pending
  }
  assert.equal(await render(), 'new')
}

test('updating the same inline view replaces its cached source', async () => {
  const engine = hbs.create()
  const render = promisify(engine.express())
  for (const source of ['first', 'second', 'third']) {
    assert.equal(await render('page.hbs', source, { cache: true }), source)
  }
  assert.equal(engine.cache.size, 1)
})

test('inline source and disk reads with the same filename have independent caches', async () => {
  await using temp = await createTempDir('hbs-inline-')
  const file = path.join(temp.path, 'page.hbs')
  await fs.writeFile(file, 'disk')
  const render = promisify(hbs.create().express())
  assert.equal(await render(file, 'inline', { cache: true }), 'inline')
  assert.equal(await render(file, { cache: true }), 'disk')
})

test('a relative child layout resolves its bare parent in layoutsDir', async () => {
  await using temp = await createTempDir('hbs-layout-')
  const layoutsDir = path.join(temp.path, 'layouts')
  await fs.mkdir(layoutsDir)
  await fs.writeFile(path.join(layoutsDir, 'parent.hbs'), 'parent[{{{body}}}]')
  await fs.writeFile(path.join(temp.path, 'child.hbs'), '{{!< parent}}child[{{{body}}}]')
  const render = promisify(hbs.create().express({ layoutsDir, restrictLayoutsTo: temp.path }))
  const page = path.join(temp.path, 'page.hbs')
  assert.equal(await render(page, '{{!< ./child}}page', {}), 'parent[child[page]]')
})

test('a relative layout can load a sibling parent with an empty layoutsDir list', async () => {
  await using temp = await createTempDir('hbs-empty-layouts-')
  await fs.writeFile(path.join(temp.path, 'parent.hbs'), '[{{{body}}}]')
  await fs.writeFile(path.join(temp.path, 'child.hbs'), '{{!< parent}}child')
  const render = promisify(hbs.create().express({ layoutsDir: [] }))
  for (const cache of [false, true]) {
    assert.equal(await render(path.join(temp.path, 'page.hbs'), '{{!< ./child}}page', { cache }), '[child]')
  }
})

test('escaping the layout body preserves escaped async output', async () => {
  await using temp = await createTempDir('hbs-body-')
  const defaultLayout = path.join(temp.path, 'layout.hbs')
  await fs.writeFile(defaultLayout, '[{{body}}]')
  const engine = hbs.create()
  const render = promisify(engine.express({ defaultLayout }))
  engine.registerAsyncHelper('later', async () => '<&')
  const expected = '[&amp;lt;&amp;amp;]'
  assert.equal(await render('sync.hbs', '{{value}}', { value: '<&' }), expected)
  assert.equal(await render('async.hbs', '{{later}}', {}), expected)
})

test('nested escaped layouts resolve async output at every HTML escape level', async () => {
  await using temp = await createTempDir('hbs-nested-body-')
  const outer = path.join(temp.path, 'outer.hbs')
  const inner = path.join(temp.path, 'inner.hbs')
  await fs.writeFile(outer, '[{{body}}]')
  await fs.writeFile(inner, '{{!< outer}}[{{body}}]')
  const engine = hbs.create()
  const render = promisify(engine.express({ defaultLayout: inner, restrictLayoutsTo: temp.path }))
  engine.registerAsyncHelper('later', async () => '<&')
  const expected = await render('sync.hbs', '{{value}}', { value: '<&' })
  assert.equal(await render('page.hbs', '{{later}}', {}), expected)
})

test('nested escaped layouts preserve a deferred SafeString block', async () => {
  await using temp = await createTempDir('hbs-safe-body-')
  const outer = path.join(temp.path, 'outer.hbs')
  const inner = path.join(temp.path, 'inner.hbs')
  await fs.writeFile(outer, '[{{body}}]')
  await fs.writeFile(inner, '{{!< outer}}[{{body}}]')
  const engine = hbs.create()
  const render = promisify(engine.express({ defaultLayout: inner, restrictLayoutsTo: temp.path }))
  engine.registerAsyncHelper('leaf', async () => '<&')
  engine.registerAsyncHelper('safe', async function(options) {
    return new engine.SafeString(options.fn(this))
  })
  engine.registerHelper('safeSync', function(options) {
    return new engine.SafeString(options.fn(this))
  })
  const expected = await render('sync.hbs', '{{#safeSync}}{{value}}{{/safeSync}}', { value: '<&' })
  assert.equal(await render('async.hbs', '{{#safe}}{{leaf}}{{/safe}}', {}), expected)
})

test('page and layout async helpers start before either settles', async () => {
  await using temp = await createTempDir('hbs-concurrent-layout-')
  const layout = path.join(temp.path, 'layout.hbs')
  await fs.writeFile(layout, '{{{body}}}{{layoutValue}}')
  const engine = hbs.create()
  const render = promisify(engine.express({ defaultLayout: layout }))
  let layoutStarted = false
  engine.registerAsyncHelper('pageValue', async () => {
    await Promise.resolve()
    assert.equal(layoutStarted, true)
    return 'page'
  })
  engine.registerAsyncHelper('layoutValue', async () => {
    layoutStarted = true
    return 'layout'
  })
  assert.equal(await render('page.hbs', '{{pageValue}}', {}), 'pagelayout')
})

test('a custom data.root keeps nested async helpers connected to the render', async () => {
  const engine = hbs.create()
  const render = promisify(engine.express({ templateOptions: { data: { root: { title: 'T' } } } }))
  engine.registerAsyncHelper('later', async () => 'ok')
  assert.equal(await render('page.hbs', '{{#each rows}}{{@root.title}}:{{later}}{{/each}}', { rows: [1] }), 'T:ok')
})

test('a custom data.root keeps block storage available', async () => {
  const render = promisify(hbs.create().express({ templateOptions: { data: { root: { title: 'T' } } } }))
  const source = '{{#contentFor "header"}}{{@root.title}}{{/contentFor}}{{block "header"}}'
  assert.equal(await render('page.hbs', source, {}), 'T')
})

test('a falsy async rejection is reported as an error to Express', async () => {
  const engine = hbs.create()
  const render = promisify(engine.express())
  engine.registerAsyncHelper('fail', () => Promise.reject(null))
  await assert.rejects(render('page.hbs', '{{fail}}', {}), Error)
})

test('a frozen helper error keeps its diagnostic', async () => {
  const engine = hbs.create()
  const render = promisify(engine.express())
  const failure = Object.freeze(new Error('lookup failed'))
  engine.registerHelper('fail', () => {
    throw failure
  })
  await assert.rejects(render('page.hbs', '{{fail}}', {}), { message: /lookup failed$/ })
})

test('a missing strict field names the field in the render error', async () => {
  const render = promisify(hbs.create().express({
    onCompile: (engine, source) => engine.handlebars.compile(source, { strict: true })
  }))
  await assert.rejects(render('page.hbs', '{{missing}}', {}), /"missing" not defined/)
})

test('strict mode reads string properties and reports missing ones', () => {
  const hb = hbs.create().handlebars
  const length = hb.compile('{{name.length}}', { strict: true })
  assert.equal(length({ name: 'Ada' }), '3')
  assert.equal(length({ name: '' }), '0')
  assert.throws(() => hb.compile('{{name.missing}}', { strict: true })({ name: 'Ada' }), /"missing" not defined/)
})

test('closing tags reject extra expressions and mismatched literal types', () => {
  for (const source of [
    '{{#foo}}ok{{/foo bar}}',
    '{{#foo}}ok{{/foo=bar}}',
    '{{#> frame}}ok{{/frame (bar)}}',
    '{{#undefined}}ok{{/(foo)}}',
    '{{#true}}ok{{/"true"}}'
  ]) {
    assert.throws(() => upstream.compile(source)({ foo: true, true: true }))
    assert.throws(() => hbs.create().handlebars.compile(source)({ foo: true, true: true }), source)
  }
})
