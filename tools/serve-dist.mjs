/**
 * Local stand-in for the production host (Cloudflare Pages), for app/dist:
 *  - /index.html answers 308 → / and /x.html answers 308 → /x. The service
 *    worker once cached that redirect and the live app stopped opening, while
 *    every local test passed on a server that did not redirect,
 *  - a missing file gets 404.html with a real 404 — the chunked-model loader
 *    depends on missing files not being answered with index.html + 200,
 *  - correct Content-Length, no on-the-fly compression (large model files
 *    stream reliably through service workers),
 *  - the headers of app/public/_headers for every path: COOP/COEP →
 *    crossOriginIsolated → multi-threaded WASM, and the content security policy.
 *
 * Usage: node tools/serve-dist.mjs [port=5199] [dir=app/dist]
 */
import { createServer } from 'node:http';
import { createReadStream, readFileSync, statSync, existsSync } from 'node:fs';
import { join, extname, normalize, dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
  '.wasm': 'application/wasm', '.onnx': 'application/octet-stream', '.bin': 'application/octet-stream',
  '.woff2': 'font/woff2',
};

/** What app/public/_headers sets on every path, so that tests run under the live rules. */
export const siteHeaders = () => Object.fromEntries(readFileSync(join(root, 'app/public/_headers'), 'utf8')
  .split(/\r?\n\r?\n/).find((block) => block.startsWith('/*')).split(/\r?\n/).slice(1)
  .filter((line) => line.trim())
  .map((line) => [line.slice(0, line.indexOf(':')).trim(), line.slice(line.indexOf(':') + 1).trim()]));

/** The Cache-Control rules of app/public/_headers, plus the Pages default. */
function cacheControl(pathname) {
  if (/^\/(models|ort)\//.test(pathname)) return 'public, max-age=31536000, immutable';
  if (pathname.startsWith('/data/')) return 'public, max-age=86400';
  return 'public, max-age=0, must-revalidate';
}

const isFile = (path) => existsSync(path) && statSync(path).isFile();

/**
 * @param {string} dir the built app
 * @param {(pathname:string) => ({status?:number, type?:string, body?:string|Uint8Array, drop?:boolean}|null|undefined)} [override]
 *   Lets a test publish another version of a file, fail it, or drop the connection.
 * @returns {import('node:http').Server}
 */
export function createDistServer(dir, override = () => null) {
  const everywhere = siteHeaders();
  return createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const pathname = decodeURIComponent(url.pathname);
    const head = (status, headers) => res.writeHead(status, { ...everywhere, ...headers });

    const own = override(pathname);
    if (own?.drop) { req.socket.destroy(); return; }
    if (own) {
      const body = Buffer.from(own.body ?? '');
      head(own.status ?? 200, {
        'Content-Type': own.type ?? MIME[extname(pathname) || '.html'] ?? 'application/octet-stream',
        'Content-Length': body.length,
        'Cache-Control': 'no-store',
      }).end(body);
      return;
    }

    if (pathname.endsWith('.html')) {
      const location = pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '') + url.search;
      head(308, { Location: location }).end();
      return;
    }

    const path = normalize(join(dir, pathname));
    if (!path.startsWith(normalize(dir))) { head(403, {}).end(); return; }
    const found = [path.endsWith(sep) ? join(path, 'index.html') : path, `${path}.html`].find(isFile);
    if (!found) {
      const page = join(dir, '404.html');
      head(404, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' }).end(isFile(page) ? readFileSync(page) : 'not found');
      return;
    }
    head(200, {
      'Content-Type': MIME[extname(found)] ?? 'application/octet-stream',
      'Content-Length': statSync(found).size,
      'Cache-Control': cacheControl(pathname),
    });
    createReadStream(found).pipe(res);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 5199);
  const dir = join(root, process.argv[3] ?? 'app/dist');
  createDistServer(dir).listen(port, () => console.log(`serving ${dir} on http://localhost:${port}`));
}
