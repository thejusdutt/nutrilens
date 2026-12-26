/**
 * Post-build: remove bundler-emitted ORT wasm duplicates, stamp deterministic
 * service-worker cache names, and refuse a build that would not work offline:
 *  - every file in it is precached, or known not to be needed offline;
 *  - the ONNX Runtime files the bundle names are the ones precached;
 *  - models that changed have a new cache name, or devices keep the old ones.
 */
import {
  readdirSync, rmSync, existsSync, readFileSync, statSync, writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL_CACHE, MODELS } from '../app/src/model-cache.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'app/dist');
const problems = [];

for (const f of readdirSync(join(dist, 'assets'))) {
  if (f.endsWith('.wasm')) {
    rmSync(join(dist, 'assets', f));
    console.log('removed stray', f);
  }
}

// --- the precache list ------------------------------------------------------
const swPath = join(dist, 'sw.js');
let sw = readFileSync(swPath, 'utf8');
const list = sw.match(/const SHELL_ASSETS = \[([\s\S]*?)\n\];/)?.[1];
if (!list) throw new Error('Could not read SHELL_ASSETS from sw.js');
const assets = [...list.replace(/^\s*\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
const fileOf = (url) => join(dist, url === '/' ? 'index.html' : url);
for (const url of assets) {
  if (!existsSync(fileOf(url))) problems.push(`${url} is in SHELL_ASSETS but not in the build`);
}

/** Files nobody misses offline. Anything else in the build has to be precached. */
const NOT_PRECACHED = [
  /^\/(sw\.js|_headers|404\.html)$/, // the worker itself, and files for the host
  /^\/share\.png$/, // the picture other sites show for a link to the app
  /^\/(models\/|data\/barcodes-)/, // the app saves these into the model cache
];
for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  if (statSync(join(entry.parentPath, entry.name)).size > 25 * 1024 * 1024) problems.push(`${entry.name} is over the 25 MiB Cloudflare Pages takes`);
  const path = `/${relative(dist, join(entry.parentPath, entry.name)).replaceAll('\\', '/')}`;
  const url = path === '/index.html' ? '/' : path;
  if (!assets.includes(url) && !NOT_PRECACHED.some((re) => re.test(url))) {
    problems.push(`${url} would be missing offline: add it to SHELL_ASSETS in app/public/sw.js`);
  }
}

const bundle = readdirSync(join(dist, 'assets')).filter((f) => f.endsWith('.js'))
  .map((f) => readFileSync(join(dist, 'assets', f), 'utf8')).join('\n');
const named = new Set(bundle.match(/ort-wasm[\w.-]*\.(?:wasm|mjs)/g));
for (const f of named) {
  if (/asyncify|jsep|jspi/.test(f)) problems.push(`the bundle loads ${f}, which crashes Safari on iOS 26.2: import 'onnxruntime-web/wasm' instead`);
}
const runtime = new Set([...named].filter((f) => existsSync(join(dist, 'ort', f))));
if (!runtime.size) problems.push('the bundle names no file in /ort: check how ONNX Runtime finds its wasm now');
for (const f of runtime) {
  if (!assets.includes(`/ort/${f}`)) problems.push(`the app loads /ort/${f}: add it to SHELL_ASSETS in app/public/sw.js`);
}

// --- models against the name they are saved under ---------------------------
const recordPath = join(root, 'tools/model-fingerprints.json');
const record = existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : {};
const files = {};
for (const url of Object.values(MODELS)) {
  if (existsSync(fileOf(url))) files[url] = createHash('sha256').update(readFileSync(fileOf(url))).digest('hex');
  else console.warn(`${url} is not in the build: photo analysis will not work`);
}
if (record.cache === MODEL_CACHE) {
  for (const [url, sha] of Object.entries(files)) {
    if (record.files[url] && record.files[url] !== sha) {
      problems.push(`${url} changed, but devices that saved it under "${MODEL_CACHE}" would keep the old one: rename MODEL_CACHE in app/src/model-cache.js`);
    }
  }
}
if (Object.keys(files).some((url) => !record.files?.[url]) && !problems.length) {
  writeFileSync(recordPath, `${JSON.stringify({ cache: MODEL_CACHE, files }, null, 2)}\n`);
  console.log(`recorded the models saved as ${MODEL_CACHE}; commit tools/model-fingerprints.json`);
}

if (problems.length) {
  for (const p of problems) console.error(`postbuild: ${p}`);
  process.exit(1);
}

// --- cache names ------------------------------------------------------------
// The worker's own source counts too, so two versions of it never share a cache.
// So do the headers: the worker saves the page together with them.
const hash = createHash('sha256').update(sw).update(readFileSync(join(dist, '_headers')));
for (const url of [...assets].sort()) {
  hash.update(url);
  hash.update(readFileSync(fileOf(url)));
}
const shellVersion = hash.digest('hex').slice(0, 16);

const shellPlaceholder = '__NUTRILENS_SHELL_VERSION__';
const modelPlaceholder = '__NUTRILENS_MODEL_CACHE__';
if (!sw.includes(shellPlaceholder) || !sw.includes(modelPlaceholder)) {
  throw new Error('Service-worker cache placeholders are missing');
}
// What the worker checks its downloads against.
const short = (body) => createHash('sha256').update(body).digest('hex').slice(0, 16);
const pagePath = fileOf('/');
const build = short(readFileSync(pagePath));
writeFileSync(pagePath, readFileSync(pagePath, 'utf8').replace('<html', `<html data-build="${build}"`));
const noFingerprints = 'const FINGERPRINTS = {};';
if (!sw.includes(noFingerprints)) throw new Error('sw.js has no place for the fingerprints');
sw = sw.replace(noFingerprints, `const FINGERPRINTS = ${JSON.stringify(Object.fromEntries(assets.map((url) => [url, url === '/' ? build : short(readFileSync(fileOf(url)))])))};`);
sw = sw.replace(shellPlaceholder, shellVersion).replace(modelPlaceholder, MODEL_CACHE);
writeFileSync(swPath, sw);

if (sw.includes('__NUTRILENS_')) throw new Error('Service-worker placeholders were not fully stamped');
console.log(`postbuild OK — ${assets.length} precache assets verified; shell ${shellVersion}; models ${MODEL_CACHE}`);
