import { create as createExampleApp } from '#example/app';
import hbs from '#hbs';
import { request } from '#test/http';
import { describe, it } from '#test/testkit';
import { callsForPath, createTempDir } from '#test/helpers'
import assert from 'node:assert';
import fs from 'node:fs/promises';
import path from 'node:path';

function createApp(t, env) {
  t.mock.property(process, 'env', { ...process.env })
  return createExampleApp(hbs.create(), env)
}

async function waitForPause(entered, pending) {
  const paused = await Promise.race([
    entered.promise.then(() => true),
    pending.then(() => false)
  ])
  assert.ok(paused, 'Operation completed before reaching the expected pause')
}

describe('express-hbs', () => {
  describe('cache', () => {
    for (const refresh of [false, true]) {
      it(`keeps the last successful partials and retries rejected registrations with refresh=${refresh}`, async () => {
        await using temp = await createTempDir('hbs-register-retry-')
        const dir = temp.path
        const hb = hbs.create()
        const external = hb.handlebars.create()
        const register = external.registerPartial.bind(external)
        let fail = false
        external.registerPartial = (name, partial) => {
          if (fail && name === 'second') throw new Error('registration failed')
          register(name, partial)
        }
        hb.express({ handlebars: external, partialsDir: dir, refreshPartialsManifest: refresh })
        const first = path.join(dir, 'first.hbs')
        const second = path.join(dir, 'second.hbs')
        await fs.writeFile(first, 'old first')
        await fs.writeFile(second, 'old second')
        await hb.cachePartials()
        const render = external.compile('{{> first}}/{{> second}}')
        assert.equal(render({}), 'old first/old second')
        await fs.writeFile(first, 'new first value')
        await fs.writeFile(second, 'new second value')
        fail = true
        await assert.rejects(hb.cachePartials(), /registration failed/)
        assert.equal(render({}), 'old first/old second')
        fail = false
        await hb.cachePartials()
        assert.equal(render({}), 'new first value/new second value')
      })
    }

    it('unregisters discovered partials through an adapter with a private registry', async () => {
      await using temp = await createTempDir('hbs-private-registry-')
      const dir = temp.path
      const hb = hbs.create()
      const external = hb.handlebars.create()
      const adapter = { Utils: external.Utils, SafeString: external.SafeString }
      for (const method of ['compile', 'registerHelper', 'registerPartial', 'unregisterHelper', 'unregisterPartial']) {
        adapter[method] = external[method].bind(external)
      }
      hb.express({ handlebars: adapter, partialsDir: dir })
      await fs.writeFile(path.join(dir, 'piece.hbs'), 'piece')
      await hb.cachePartials()
      const render = external.compile('{{> piece}}')
      assert.equal(render({}), 'piece')
      hb.invalidatePartialsManifest()
      assert.throws(() => render({}), /partial piece could not be found/)
    })

    it('can invalidate a lazy partial after registration of its compiled template fails', async () => {
      await using temp = await createTempDir('hbs-lazy-registration-')
      const dir = temp.path
      const hb = hbs.create()
      hb.express({ partialsDir: dir })
      await fs.writeFile(path.join(dir, 'piece.hbs'), 'piece')
      await hb.cachePartials()
      hb.handlebars.registerPartial = () => {
        throw new Error('registration failed')
      }
      const render = hb.handlebars.compile('{{> piece}}')
      assert.throws(() => render({}), /registration failed/)
      hb.invalidatePartialsManifest()
      assert.throws(() => render({}), /partial piece could not be found/)
    })

    it('retries an obsolete failing file read after manifest invalidation', async t => {
      await using temp = await createTempDir('hbs-obsolete-read-')
      const dir = temp.path
      const oldFile = path.join(dir, 'old.hbs')
      const readFile = fs.readFile
      const entered = Promise.withResolvers()
      const release = Promise.withResolvers()
      let pending
      try {
        const hb = hbs.create()
        hb.express({ partialsDir: dir })
        await fs.writeFile(oldFile, 'old')
        t.mock.method(fs, 'readFile', async (...args) => {
          if (args[0] === oldFile) {
            entered.resolve()
            await release.promise
          }
          return readFile(...args)
        })
        pending = hb.cachePartials()
        await waitForPause(entered, pending)
        hb.invalidatePartialsManifest()
        await fs.rename(oldFile, path.join(dir, 'current.hbs'))
        release.resolve()
        assert.equal(await pending, true)
        assert.equal(hb.handlebars.compile('{{> current}}')({}), 'old')
      } finally {
        release.resolve()
        await pending?.catch(() => {})
      }
    })

    it('does not retain an old restriction root when reconfiguration changes a symlink', async t => {
      await using temp = await createTempDir('hbs-reconfigured-root-')
      const dir = temp.path
      const originalRealpath = fs.realpath;
      const entered = Promise.withResolvers();
      const release = Promise.withResolvers();
      let pending;
      try {
        const first = path.join(dir, 'first');
        const second = path.join(dir, 'second');
        const root = path.join(dir, 'root');
        await fs.mkdir(first);
        await fs.mkdir(second);
        await fs.writeFile(path.join(first, 'layout.hbs'), 'FIRST');
        await fs.writeFile(path.join(second, 'layout.hbs'), 'SECOND');
        await fs.symlink(first, root);
        const hb = hbs.create();
        hb.express({ restrictLayoutsTo: root });
        t.mock.method(fs, 'realpath', async (...args) => {
          const result = await originalRealpath(...args);
          if (args[0] === root) {
            entered.resolve();
            await release.promise;
          }
          return result;
        })
        pending = hb._ensureInRestrictLayoutsTo(path.join(root, 'layout.hbs'));
        await waitForPause(entered, pending)
        await fs.unlink(root);
        await fs.symlink(second, root);
        hb.express({ restrictLayoutsTo: root });
        release.resolve();
        await assert.rejects(pending, /does not reside in/)
        assert.equal(await hb._ensureInRestrictLayoutsTo(path.join(root, 'layout.hbs')), path.join(second, 'layout.hbs'));
      } finally {
        release.resolve();
        await pending?.catch(() => {});
      }
    });

    it('does not let a deferred lazy partial overwrite a refreshed partial or a user override', async () => {
      await using temp = await createTempDir('hbs-deferred-partial-')
      const dir = temp.path
      const release = Promise.withResolvers();
      let pending;
      try {
        const file = path.join(dir, 'p.hbs');
        await fs.writeFile(file, 'OLD');
        const hb = hbs.create();
        hb.express({ partialsDir: dir });
        const entered = Promise.withResolvers();
        hb.registerAsyncHelper('later', async function(options) {
          entered.resolve();
          await release.promise;
          return options.fn(this);
        });
        pending = hb._renderFile(path.join(dir, 'deferred.hbs'), '{{#later}}{{> p}}{{/later}}!', {
          cache: true,
          _templateOptions: { partials: { unrelated: 'local' } }
        });
        await waitForPause(entered, pending)
        await fs.writeFile(file, 'NEW');
        hb.invalidatePartialsManifest();
        await hb.cachePartials();
        const replacement = hb.handlebars.partials.p;
        release.resolve();
        assert.equal(await pending, 'OLD!');
        assert.equal(hb.handlebars.partials.p, replacement);
        assert.equal(await hb._renderFile(path.join(dir, 'next.hbs'), '{{> p}}!', { cache: true }), 'NEW!');

        hb.invalidatePartialsManifest();
        await hb.cachePartials();
        const retained = hb.handlebars.partials.p;
        hb.registerPartial('p', 'USER');
        assert.equal(retained({}), 'NEW');
        assert.equal(await hb._renderFile(path.join(dir, 'next.hbs'), '{{> p}}!', { cache: true }), 'USER!');
      } finally {
        release.resolve();
        await pending?.catch(() => {});
      }
    });

    for (const kind of ['template', 'layout', 'default layout']) {
      it(`does not publish pending ${kind} reads into reconfigured caches`, async t => {
        await using temp = await createTempDir('hbs-reconfigured-cache-')
        const dir = temp.path
        const originalReadFile = fs.readFile;
        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();
        let pending;
        try {
          const file = path.join(dir, 'pending.hbs');
          const isTemplate = kind === 'template';
          await fs.writeFile(file, isTemplate ? 'OLD' : 'OLD[{{{body}}}]');
          const hb = hbs.create();
          const config = {
            viewsDir: dir,
            defaultLayout: kind === 'default layout' ? file : undefined
          };
          hb.express(config);
          t.mock.method(fs, 'readFile', async (...args) => {
            const source = await originalReadFile(...args);
            if (args[0] === file) {
              entered.resolve();
              await release.promise;
            }
            return source;
          })
          const render = () => hb._renderFile(isTemplate ? file : path.join(dir, 'page.hbs'), isTemplate ? null : 'PAGE', {
            cache: true,
            ...kind === 'layout' ? { layout: file } : {}
          });
          pending = render();
          await waitForPause(entered, pending)
          await fs.writeFile(file, isTemplate ? 'NEW' : 'NEW[{{{body}}}]');
          hb.express(config);
          release.resolve();
          await pending;
          assert.equal(await render(), isTemplate ? 'NEW' : 'NEW[PAGE]');
        } finally {
          release.resolve();
          await pending?.catch(() => {});
        }
      });
    }

    for (const [reconfigure, reload] of [[false, false], [false, true], [true, true]]) {
      it(`discards partial reads superseded by ${reconfigure ? 'reconfiguration' : 'invalidation'}${reload ? ' and reload' : ''}`, async t => {
        await using temp = await createTempDir('hbs-invalidated-partials-')
        const dir = temp.path
        const originalReadFile = fs.readFile;
        const entered = Promise.withResolvers();
        const release = Promise.withResolvers();
        let pending;

        try {
          const oldFile = path.join(dir, 'old.hbs');
          await fs.writeFile(oldFile, 'obsolete');
          const hb = hbs.create();
          hb.express({ partialsDir: dir });
          t.mock.method(fs, 'readFile', async (...args) => {
            const source = await originalReadFile(...args);
            if (args[0] === oldFile) {
              entered.resolve();
              await release.promise;
            }
            return source;
          })

          pending = hb.cachePartials();
          await waitForPause(entered, pending)
          if (reconfigure) {
            hb.express({ partialsDir: dir });
          } else {
            hb.invalidatePartialsManifest();
          }
          await fs.unlink(oldFile);
          await fs.writeFile(path.join(dir, 'new.hbs'), 'replacement');
          if (reload) {
            await hb.cachePartials();
          }
          const currentManifest = hb.partialsManifest;
          const currentSourceCache = hb.partialsSourceCache;
          const currentMetadataCache = hb.partialsMetadataCache;
          const currentPartial = hb.handlebars.partials.new;

          release.resolve();
          await pending;
          if (reload) {
            assert.equal(hb.partialsManifest, currentManifest);
            assert.equal(hb.partialsSourceCache, currentSourceCache);
            assert.equal(hb.partialsMetadataCache, currentMetadataCache);
            assert.equal(hb.handlebars.partials.new, currentPartial);
          }
          assert.equal(hb.isPartialCachingComplete, true);
          assert.deepEqual(hb.partialsManifest.map(entry => entry.name), ['new']);
          assert.equal(hb.handlebars.partials.old, undefined);
          for (const cache of [false, true]) {
            assert.equal(await hb._renderFile(path.join(dir, 'view.hbs'), '{{> new}}!', { cache }), 'replacement!');
          }
        } finally {
          release.resolve();
          await pending?.catch(() => {});
        }
      });
    }

    it('removes a discovered partial after a failed manual replacement', async () => {
      await using temp = await createTempDir('hbs-partial-replacement-')
      const dir = temp.path
      const hb = hbs.create()
      const file = path.join(dir, 'p.hbs')
      await fs.writeFile(file, 'discovered')
      hb.express({ partialsDir: dir })
      await hb.cachePartials()
      assert.throws(() => hb.registerPartial('p', null), /Template source must be a string/)
      await fs.unlink(file)
      hb.invalidatePartialsManifest()
      await assert.rejects(hb._renderFile(path.join(dir, 'view.hbs'), '{{> p}}', {}), /partial p could not be found/)
    })

    it('keeps a newer partial refresh when an earlier read completes last', async t => {
      await using temp = await createTempDir('hbs-overlapping-refresh-')
      const dir = temp.path
      const file = path.join(dir, 'p.hbs')
      const hb = hbs.create()
      const entered = Promise.withResolvers()
      const release = Promise.withResolvers()
      const readFile = fs.readFile
      let pending
      try {
        await fs.writeFile(file, 'old')
        hb.express({ partialsDir: dir })
        t.mock.method(fs, 'readFile', async (...args) => {
          const value = await readFile(...args)
          if (args[0] === file && value === 'old') {
            entered.resolve()
            await release.promise
          }
          return value
        })
        pending = hb.cachePartials()
        await waitForPause(entered, pending)
        await fs.writeFile(file, 'replacement')
        await hb.cachePartials()
        release.resolve()
        await pending
        assert.equal(await hb._renderFile(path.join(dir, 'page.hbs'), '{{> p}}', { cache: true }), 'replacement')
      } finally {
        release.resolve()
        await pending?.catch(() => {})
      }
    })

    it('renders concurrent requests during initial and refreshed partial discovery', async () => {
      await using temp = await createTempDir('hbs-concurrent-partials-')
      const dir = temp.path
      await fs.writeFile(path.join(dir, 'p.hbs'), 'partial');
      const hb = hbs.create();
      hb.express({ partialsDir: dir });
      for (const refresh of [false, true]) {
        hb._options.refreshPartialsManifest = refresh;
        const results = await Promise.all(Array.from({ length: 8 }, () =>
          hb._renderFile(path.join(dir, 'view.hbs'), '{{> p}}!', { cache: true })
        ));
        assert.deepEqual(results, Array(8).fill('partial!'));
      }
    });

    it('retries failed discovery without retaining an incomplete manifest', async () => {
      await using temp = await createTempDir('hbs-retry-partials-')
      const dir = temp.path
      const missing = path.join(dir, 'missing');
      const hb = hbs.create();
      hb.express({ partialsDir: missing });
      await assert.rejects(hb.cachePartials(), { code: 'ENOENT' });
      await fs.mkdir(missing);
      await fs.writeFile(path.join(missing, 'p.hbs'), 'recovered');
      assert.equal(await hb._renderFile(path.join(dir, 'view.hbs'), '{{> p}}!', { cache: true }), 'recovered!');
    });

    it('preserves working partials when a manifest refresh fails', async () => {
      await using temp = await createTempDir('hbs-refresh-partials-')
      const dir = temp.path
      await fs.writeFile(path.join(dir, 'p.hbs'), 'original');
      const hb = hbs.create();
      hb.express({ partialsDir: dir, refreshPartialsManifest: true });
      await hb.cachePartials();
      const missing = path.join(dir, 'missing');
      hb.partialsDir = [dir, missing];
      await assert.rejects(hb.cachePartials(), { code: 'ENOENT' });
      assert.equal(hb.handlebars.compile('{{> p}}!')({}), 'original!');
      await fs.mkdir(missing);
      await fs.writeFile(path.join(missing, 'p.hbs'), 'replacement');
      await hb.cachePartials();
      assert.equal(hb.handlebars.compile('{{> p}}!')({}), 'replacement!');
    });

    for (const env of ['development', 'production']) {
      it(`reads an unchanged layout once in ${env}`, async t => {
        const app = createApp(t, env)
        const readFile = t.mock.method(fs, 'readFile')

        await request(app, '/')
        const res = await request(app, '/')
        assert.match(res.text, /DEFAULT LAYOUT/)

        const filename = path.resolve(import.meta.dirname, '../example/views/layout/default.hbs')
        assert.equal(callsForPath(readFile, filename).length, 1)
      })

      it(`reads an unchanged partial once in ${env}`, async t => {
        const app = createApp(t, env)
        const readFile = t.mock.method(fs, 'readFile')

        const res1 = await request(app, '/veggies')
        assert.match(res1.text, /just a comment/)
        const res2 = await request(app, '/veggies')
        assert.match(res2.text, /just a comment/)

        const filename = path.resolve(import.meta.dirname, '../example/views/partials/sub/comment.hbs')
        assert.equal(callsForPath(readFile, filename).length, 1)
      })
    }
  });
});
