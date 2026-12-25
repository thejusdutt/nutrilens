/**
 * What has to be on the device before the network goes away, and what may
 * replace it: the service worker, the model files, the barcode table. Each is
 * run against a stand-in for Cache Storage and a network that can be cut.
 * The same rules are checked in real Chrome by eval/offline-failures.mjs.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { packProducts } from '@nutrilens/off-food';

const ORIGIN = 'https://app.test';
const pathOf = (request) => new URL(request.url ?? request, ORIGIN).pathname;

class FakeCache {
  files = new Map();

  async match(request) { return this.files.get(pathOf(request))?.clone(); }

  async put(request, response) { this.files.set(pathOf(request), response.clone()); }

  async delete(request) { return this.files.delete(pathOf(request)); }

  async keys() { return [...this.files.keys()].map((path) => ({ url: ORIGIN + path })); }
}

/** Cache Storage, with `paths(name)` to look inside. */
function fakeCaches() {
  const all = new Map();
  return {
    open: async (name) => all.get(name) ?? all.set(name, new FakeCache()).get(name),
    keys: async () => [...all.keys()],
    delete: async (name) => all.delete(name),
    paths: (name) => [...(all.get(name)?.files.keys() ?? [])],
  };
}

const offline = async () => { throw new TypeError('Failed to fetch'); };

describe('service worker', () => {
  const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  let caches;
  beforeEach(() => { caches = fakeCaches(); });

  /** A response, reduced to what decides whether a browser accepts it. */
  const reply = (body, { status = 200, redirected = false, headers = {} } = {}) => ({
    body, status, redirected, headers, ok: status < 400, clone() { return this; }, blob: async () => body,
    arrayBuffer: async () => new TextEncoder().encode(body),
  });
  /** Cloudflare Pages: every file is there, and "/index.html" redirects to "/". */
  const pages = async (request) => {
    const path = pathOf(request);
    return path === '/index.html' ? reply('/', { redirected: true }) : reply(path);
  };

  function start(version, network, fingerprints = {}) {
    const on = {};
    const self = { addEventListener: (type, fn) => { on[type] = fn; }, skipWaiting: vi.fn(), clients: { claim: vi.fn() } };
    const fetch = vi.fn(network);
    class Request {
      constructor(url, init) { Object.assign(this, { method: 'GET', url: new URL(url, ORIGIN).href }, init); }
    }
    class Response {
      constructor(body, init) { Object.assign(this, reply(typeof body === 'string' ? body : new TextDecoder().decode(body), init)); }
    }
    vm.runInNewContext(
      source.replace('__NUTRILENS_SHELL_VERSION__', version).replace('__NUTRILENS_MODEL_CACHE__', 'nutrilens-models-v1')
        .replace('const FINGERPRINTS = {};', `const FINGERPRINTS = ${JSON.stringify(fingerprints)};`),
      { self, caches, fetch, Request, Response, URL, location: { origin: ORIGIN }, Headers, TextDecoder, TextEncoder, crypto, Uint8Array },
    );
    const run = (type) => { let work; on[type]({ waitUntil: (p) => { work = p; } }); return work; };
    return {
      self,
      fetched: () => fetch.mock.calls.map(([request]) => pathOf(request)),
      install: () => run('install'),
      activate: () => run('activate'),
      /** What the worker answers, or undefined when it leaves the request to the browser. */
      visit: (url, mode = 'cors') => {
        let answer;
        on.fetch({ request: new Request(url, { mode }), respondWith: (p) => { answer = p; } });
        return answer;
      },
    };
  }

  it('answers every visit with a page the browser will open, redirect or not', async () => {
    const worker = start('v1', pages);
    await worker.install();
    await worker.activate();
    for (const url of ['/', '/?source=homescreen', '/index.html', '/anything']) {
      const page = await worker.visit(url, 'navigate');
      expect([url, page.body, page.redirected]).toEqual([url, '/', false]);
    }
  });

  it('serves everything it installed without the network', async () => {
    const network = vi.fn(pages);
    const worker = start('v1', (request) => network(request));
    await worker.install();
    const saved = caches.paths('nutrilens-shell-v1');
    expect(saved.length).toBeGreaterThan(15);
    network.mockImplementation(offline);
    for (const path of saved) expect((await worker.visit(path)).body).toBe(path);
  });

  it.each([
    ['fails to load', offline],
    ['is missing', async () => reply('', { status: 404 })],
    ['is answered by a redirect', async () => reply('/', { redirected: true })],
  ])('keeps the running version when one file of a new one %s', async (_, broken) => {
    const v1 = start('v1', pages);
    await v1.install();
    await v1.activate();
    const before = caches.paths('nutrilens-shell-v1');

    const v2 = start('v2', (request) => (pathOf(request) === '/assets/index.js' ? broken() : pages(request)));
    await expect(v2.install()).rejects.toThrow();
    expect(v2.self.skipWaiting).not.toHaveBeenCalled();
    expect(caches.paths('nutrilens-shell-v1')).toEqual(before);

    // The next attempt fetches only what the first one could not.
    const retry = start('v2', pages);
    await retry.install();
    expect(retry.fetched()).toEqual(['/assets/index.js']);
    expect(retry.self.skipWaiting).toHaveBeenCalled();
  });

  it('does not mix files of two versions', async () => {
    const hash = (body) => createHash('sha256').update(body).digest('hex').slice(0, 16);
    const wants = { '/data/dishes.bin': hash('/data/dishes.bin') };
    const v2 = start('v2', (request) => (pathOf(request) === '/data/dishes.bin' ? reply('of the version before') : pages(request)), wants);
    await expect(v2.install()).rejects.toThrow('/data/dishes.bin is from another version');
    const retry = start('v2', pages, wants);
    await retry.install();
    expect(retry.fetched()).toEqual(['/data/dishes.bin']);
    expect(retry.self.skipWaiting).toHaveBeenCalled();
  });

  it('removes older versions once it takes over, but never the models', async () => {
    await (await caches.open('nutrilens-models-v1')).put('/models/a.onnx', reply('model'));
    await start('v1', pages).install();
    const v2 = start('v2', pages);
    await v2.install();
    await v2.activate();
    expect(await caches.keys()).toEqual(['nutrilens-models-v1', 'nutrilens-shell-v2']);
  });

  describe('on a device the old versions locked out', () => {
    // They saved the page under '/index.html', as the redirect Pages answers it
    // with, and a browser opens no page from that.
    let old;
    beforeEach(async () => {
      old = await caches.open('nutrilens-shell-v0');
      await old.put('/index.html', reply('old page', { redirected: true, headers: { 'Cross-Origin-Opener-Policy': 'same-origin' } }));
      await old.put('/assets/index.js', reply('old app'));
    });

    it('makes the old version open again before downloading anything', async () => {
      await expect(start('v1', offline).install()).rejects.toThrow('Failed to fetch');
      const page = await old.match('/index.html');
      expect([page.body, page.redirected]).toEqual(['old page', false]);
      expect(page.headers).toEqual({ 'Cross-Origin-Opener-Policy': 'same-origin' });
      expect((await old.match('/assets/index.js')).body).toBe('old app');
    });

    it('takes over even if the old page cannot be mended', async () => {
      old.put = async () => { throw new Error('Quota exceeded.'); };
      const worker = start('v1', pages);
      await worker.install();
      await worker.activate();
      expect((await worker.visit('/', 'navigate')).body).toBe('/');
      expect(await caches.keys()).toEqual(['nutrilens-shell-v1']);
    });
  });

  it('leaves model files and the barcode table to the page', async () => {
    const worker = start('v1', pages);
    expect(worker.visit('/models/mobileclip-s2/onnx/vision_model_slim.onnx')).toBeUndefined();
    expect(worker.visit('/data/barcodes-729b741325.bin.gz')).toBeUndefined();
  });
});

describe('model files', () => {
  const URL_A = '/models/a/onnx/model.onnx';
  let caches;
  let lib;
  /** Serve `files` (path → bytes or Response); anything else is a 404. */
  const serve = (files) => vi.stubGlobal('fetch', vi.fn(async (url) => {
    const file = files[url];
    return file instanceof Response ? file.clone() : new Response(file ?? 'not found', { status: file ? 200 : 404 });
  }));
  beforeEach(async () => {
    vi.unstubAllGlobals();
    vi.resetModules();
    caches = fakeCaches();
    vi.stubGlobal('caches', caches);
    lib = await import('../src/model-cache.js');
  });
  const saved = () => caches.paths(lib.MODEL_CACHE);

  it('are read from the device once saved', async () => {
    serve({ [URL_A]: new Uint8Array([1, 2, 3]) });
    await lib.loadModelBytes(URL_A);
    vi.stubGlobal('fetch', offline);
    expect([...await lib.loadModelBytes(URL_A)]).toEqual([1, 2, 3]);
    expect(await lib.modelsSaved([URL_A])).toBe(true);
    expect(await lib.modelsSaved([URL_A, '/models/b.onnx'])).toBe(false);
  });

  it('say so when they are neither saved nor reachable', async () => {
    vi.stubGlobal('fetch', offline);
    await expect(lib.loadModelBytes(URL_A)).rejects.toThrow(lib.ModelUnavailableError);
    await expect(lib.saveModel(URL_A)).rejects.toThrow('model.onnx is not on this device');
  });

  it('do not blame the connection for a server error', async () => {
    serve({});
    await expect(lib.loadModelBytes(URL_A)).rejects.toThrow('HTTP 404');
    await expect(lib.loadModelBytes(URL_A)).rejects.not.toThrow(lib.ModelUnavailableError);
  });

  it('are not mistaken for the web page some hosts send instead', async () => {
    serve({ [URL_A]: new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }) });
    await expect(lib.loadModelBytes(URL_A)).rejects.toThrow('missing on the server');
    expect(saved()).toEqual([]);
  });

  it('can still be used, but do not count as saved, when the disk is full', async () => {
    serve({ [URL_A]: new Uint8Array([7]) });
    vi.spyOn(FakeCache.prototype, 'put').mockRejectedValue(new Error('Quota exceeded.'));
    expect([...await lib.loadModelBytes(URL_A)]).toEqual([7]);
    await expect(lib.saveModel(URL_A)).rejects.toThrow('Quota exceeded');
    vi.restoreAllMocks();
  });

  it('replaces the models of an earlier version, and only once the new one is saved', async () => {
    const cache = await caches.open(lib.MODEL_CACHE);
    for (const url of lib.RETIRED_MODELS) await cache.put(url, new Response('old'));
    vi.stubGlobal('fetch', vi.fn(offline));
    await expect(lib.replaceRetiredModels()).rejects.toThrow();
    expect(caches.paths(lib.MODEL_CACHE)).toEqual(expect.arrayContaining(lib.RETIRED_MODELS));

    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([9]))));
    await lib.replaceRetiredModels();
    expect(caches.paths(lib.MODEL_CACHE)).toEqual([lib.MODELS.recognizer]);
  });

  it('downloads nothing on a device that never had them', async () => {
    const fetch = vi.fn(offline);
    vi.stubGlobal('fetch', fetch);
    await lib.replaceRetiredModels();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('barcode table', () => {
  const CODE = '5449000000996';
  const table = (name) => packProducts([{ barcode: CODE, name, brand: null, per100g: { kcal: 42 }, portions: [['100 g', 100]] }]);
  let caches;
  let db;
  let site;
  const OLD = '/data/barcodes-old.bin.gz';
  const NEW = '/data/barcodes-new.bin.gz';
  const publish = (file, bytes) => { site = { '/data/barcodes.json': JSON.stringify({ file }), [`/data/${file}`]: bytes }; };
  /** barcodes.json ships with the app, so it is there even when the network is not. */
  let connected;
  const tableFetches = () => fetch.mock.calls.filter(([url]) => url.startsWith('/data/barcodes-')).length;

  beforeEach(async () => {
    vi.unstubAllGlobals();
    vi.resetModules();
    caches = fakeCaches();
    connected = true;
    vi.stubGlobal('caches', caches);
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (!connected && url !== '/data/barcodes.json') return offline();
      return new Response(site[url] ?? 'not found', { status: site[url] ? 200 : 404 });
    }));
    db = await import('../src/barcode-db.js');
    publish('barcodes-old.bin.gz', table('Cola, old table'));
    await db.warmBarcodeDb();
  });
  const saved = () => caches.paths('nutrilens-models-v1');

  it('answers offline once saved', async () => {
    connected = false;
    expect((await db.bundledProduct(CODE)).name).toBe('Cola, old table');
  });

  it('keeps answering from the previous table until the new one is here', async () => {
    publish('barcodes-new.bin.gz', table('Cola, new table'));
    connected = false;
    await expect(db.warmBarcodeDb()).rejects.toThrow('not on this device');
    expect(saved()).toEqual([OLD]);
    const before = tableFetches();
    expect((await db.bundledProduct(CODE)).name).toBe('Cola, old table');
    expect(tableFetches()).toBe(before); // a saved table never waits for the network

    connected = true;
    await db.warmBarcodeDb();
    expect(saved()).toEqual([NEW]);
  });

  it('prefers the table that belongs to this build', async () => {
    publish('barcodes-new.bin.gz', table('Cola, new table'));
    await (await caches.open('nutrilens-models-v1')).put(NEW, new Response(table('Cola, new table')));
    expect((await db.bundledProduct(CODE)).name).toBe('Cola, new table');
  });

  it('replaces a saved table that cannot be read', async () => {
    await (await caches.open('nutrilens-models-v1')).put(OLD, new Response('<!doctype html>'));
    expect((await db.bundledProduct(CODE)).name).toBe('Cola, old table');
  });

  it('is downloaded once however many callers want it', async () => {
    publish('barcodes-new.bin.gz', table('Cola, new table'));
    const before = tableFetches();
    await Promise.all([db.warmBarcodeDb(), db.warmBarcodeDb(), db.warmBarcodeDb()]);
    expect(tableFetches() - before).toBe(1);
  });

  it('can be asked for again after failing', async () => {
    await caches.delete('nutrilens-models-v1');
    connected = false;
    await expect(db.bundledProduct(CODE)).rejects.toThrow('not on this device');
    connected = true;
    expect((await db.bundledProduct(CODE)).name).toBe('Cola, old table');
  });
});
