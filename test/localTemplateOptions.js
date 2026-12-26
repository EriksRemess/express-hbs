import hbs from '#hbs';
import { createLocals, renderTemplate, stripWs } from '#test/helpers';
import { describe, it } from '#test/testkit';
import assert from 'node:assert';
import path from 'node:path';

describe('local template options', () => {
  const dirname = path.join(import.meta.dirname, 'localTemplateOptions');

  describe('express', () => {
    for (const [label, root, expected] of [
      ['array', ['one', 'two'], '2'],
      ['string', 'text', '4'],
      ['null', null, '']
    ]) {
      it(`keeps an explicit ${label} root through deferred blocks and partials`, async () => {
        const hb = hbs.create()
        hb.express()
        hb.registerPartial('item', '{{@root.length}}:{{leaf}}')
        hb.registerAsyncHelper('leaf', async () => 'ok')
        hb.registerAsyncHelper('later', async function(options) {
          await Promise.resolve()
          return options.fn(this)
        })
        const source = '{{#each rows}}{{#later}}{{#contentFor "header"}}{{> item}}{{/contentFor}}{{block "header"}}{{/later}}{{/each}}'
        const locals = { rows: [1], _templateOptions: { data: { root } } }
        assert.equal(await hb._renderFile('page.hbs', source, locals), expected + ':ok')
      })
    }

    it('keeps application fields on @root separate from engine caches', async () => {
      const hb = hbs.create()
      const root = { blockCache: 'blocks', resolverCache: 'values' }
      hb.express({ templateOptions: { data: { root } } })
      hb.registerAsyncHelper('leaf', async () => 'ok')
      const source = '{{#contentFor "name"}}{{@root.blockCache}}/{{@root.resolverCache}}/{{leaf}}{{/contentFor}}{{block "name"}}'
      assert.equal(await hb._renderFile('page.hbs', source, {}), 'blocks/values/ok')
    })

    it('renders data added to initially empty global template options', async () => {
      const hb = hbs.create()
      hb.express()
      const options = hb.getTemplateOptions()
      options.data = { greeting: 'Hello' }
      assert.equal(await hb._renderFile('inline.hbs', '{{@greeting}}', {}), 'Hello')
    })

    it('merges res.locals._templateOptions with the self._templateOptions', async () => {
      const instance = hbs.create();
      const render = instance.express({
        restrictLayoutsTo: dirname
      });
      instance.updateTemplateOptions({
          data: {
            greeting: 'Hello,',
            firstName: 'Freddy',
            lastName: 'Krueger'
          } 
      });

      const locals = createLocals('express', dirname, {
        _templateOptions: {
          data: {
            lastName: 'Mercury'
          } 
        } 
      });
      const html = await renderTemplate(render, path.join(dirname, 'template.hbs'), locals);
      assert.strictEqual(stripWs(html), stripWs('Hello, Freddy Mercury'));
      assert.deepEqual(locals._templateOptions, {
        data: {
          lastName: 'Mercury'
        }
      });
    });

    it('removes _templateOptions from the locals data', async () => {
      const instance = hbs.create();
      const render = instance.express({
        restrictLayoutsTo: dirname
      });
      instance.updateTemplateOptions({
          data: {
            greeting: 'Hello,',
            firstName: 'Freddy',
            lastName: 'Krueger'
          } 
      });

      const locals = createLocals('express', dirname, {
        _templateOptions: {
          data: {
            lastName: 'Mercury'
          } 
        } 
      });
      const html = await renderTemplate(render, path.join(dirname, 'data-access-template.hbs'), locals);
      assert.strictEqual(stripWs(html), stripWs(''));
      assert.deepEqual(locals._templateOptions, {
        data: {
          lastName: 'Mercury'
        }
      });
    });
  });
});
