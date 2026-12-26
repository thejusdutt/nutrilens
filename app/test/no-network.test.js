/**
 * The app is offline by construction: no code that ships may name another
 * origin. Build-time tools may (they fetch datasets and models); the shipped
 * source may not, so a runtime network call cannot come back unnoticed.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteHeaders } from '../../tools/serve-dist.mjs';

const app = join(dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const shipped = [
  ...walk(join(app, 'src')).filter((p) => /\.(js|css)$/.test(p)),
  join(app, 'index.html'),
  join(app, 'public/sw.js'),
  join(app, 'public/manifest.webmanifest'),
];
// SVG and XHTML namespaces are identifiers, not requests.
const ALLOWED = /^https?:\/\/www\.w3\.org\//;
// Search engines and link previews need the page's own full address. These tags
// may name it and nothing else; the browser requests none of them.
const OWN_ADDRESS = /<(?:link rel="canonical" href|meta property="og:(?:url|image)" content)="https:\/\/nutrilens-e4o\.pages\.dev\/(?:share\.png)?" \/>/g;

describe('shipped app makes no network requests', () => {
  it('names no external origin', () => {
    const hits = [];
    for (const file of shipped) {
      for (const m of readFileSync(file, 'utf8').replace(OWN_ADDRESS, '').matchAll(/https?:\/\/[^\s'"`)<>]+/g)) {
        if (!ALLOWED.test(m[0])) hits.push(`${relative(app, file)}: ${m[0]}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('fetches only same-origin paths', () => {
    const hits = [];
    for (const file of shipped.filter((f) => f.endsWith('.js'))) {
      for (const m of readFileSync(file, 'utf8').matchAll(/fetch\(\s*([^,)]+)/g)) {
        const arg = m[1].trim();
        // A literal must be a root-relative path; anything computed must be
        // built from one (`${url}.p00`, a Request for '/index.html', ...).
        if (/^['"`]/.test(arg) && !/^['"`]\/|^`\$\{url\}/.test(arg)) hits.push(`${relative(app, file)}: fetch(${arg})`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('is held to its own origin by the browser', () => {
    const policy = Object.fromEntries(siteHeaders()['Content-Security-Policy'].split(';')
      .map((part) => part.trim().split(' ')).map(([name, ...sources]) => [name, sources]));
    expect(policy['default-src']).toEqual(["'none'"]);
    for (const sources of Object.values(policy)) {
      for (const source of sources) expect(["'none'", "'self'", "'wasm-unsafe-eval'", "'unsafe-inline'", 'blob:', 'data:']).toContain(source);
    }
    expect(policy['script-src']).toEqual(["'self'", "'wasm-unsafe-eval'"]);
    // What the policy forbids: scripts and handlers written into the page itself.
    const page = readFileSync(join(app, 'index.html'), 'utf8');
    expect(page).not.toMatch(/<script(?![^>]*\ssrc=)|\son[a-z]+=/);
  });
});
