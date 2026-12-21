import { mkdtempDisposable, realpath } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export async function createTempDir(prefix) {
  const root = await realpath(os.tmpdir())
  return mkdtempDisposable(path.join(root, prefix))
}

export function callsForPath(method, filename) {
  const resolved = path.resolve(filename)
  return method.mock.calls.filter(call => path.resolve(call.arguments[0]) === resolved)
}

export const stripWs = (s) => s.replace(/\s+/g, '');

export function createLocals(which, viewsDir, locals = {}) {
  const opts = {};
  if (which === 'express') {
    opts.settings = { views: viewsDir };
    opts.cache = process.env.NODE_ENV === 'production';
    for (const [key, value] of Object.entries(locals)) {
      opts[key] = value;
    }
  }
  return opts;
}

export function renderTemplate(render, filename, options) {
  return new Promise((resolve, reject) => {
    render(filename, options, (err, html) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(html);
    });
  });
}

export function renderTemplateResult(render, filename, options) {
  return new Promise((resolve) => {
    render(filename, options, (err, html) => {
      resolve({ err, html });
    });
  });
}
