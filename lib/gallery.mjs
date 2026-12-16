// Builds library/index.html from lib/gallery.html: a sidebar of products, each product's
// assets on a canvas / grid / list, every version (Time Machine) with its note, and the
// product's guidelines.md as "Memory". Static, opens from disk.
import fs from 'node:fs';
import path from 'node:path';
import { LIBRARY, ROOT, readJson } from './util.mjs';

function collect() {
  if (!fs.existsSync(LIBRARY)) return [];
  return fs
    .readdirSync(LIBRARY)
    .filter((p) => fs.statSync(path.join(LIBRARY, p)).isDirectory())
    .map((product) => {
      const pdir = path.join(LIBRARY, product);
      const style = fs.existsSync(path.join(pdir, 'style.json')) ? readJson(path.join(pdir, 'style.json')) : {};
      const assets = fs
        .readdirSync(pdir)
        .filter((a) => fs.statSync(path.join(pdir, a)).isDirectory())
        .map((asset) => {
          const versions = fs
            .readdirSync(path.join(pdir, asset))
            .filter((f) => /^v\d+\.json$/.test(f))
            .sort()
            .map((f) => readJson(path.join(pdir, asset, f)))
            .reverse();
          return { id: asset, versions };
        })
        .filter((a) => a.versions.length)
        .sort((a, b) => (b.versions[0].createdAt > a.versions[0].createdAt ? 1 : -1));
      const guide = path.join(pdir, 'guidelines.md');
      return { id: product, title: style.product ?? product, style, guidelines: fs.existsSync(guide) ? fs.readFileSync(guide, 'utf8') : '', assets };
    })
    .filter((p) => p.assets.length);
}

// Inter is embedded so the page looks the same on every OS and still opens from disk.
function fonts() {
  const dir = path.join(ROOT, 'node_modules', '@fontsource-variable', 'inter', 'files');
  const ranges = { latin: 'U+0000-00FF, U+2000-206F, U+20AC, U+2122, U+2190-2193', cyrillic: 'U+0301, U+0400-045F, U+0490-0491, U+2116' };
  return Object.entries(ranges)
    .map(([subset, range]) => {
      const file = path.join(dir, `inter-${subset}-wght-normal.woff2`);
      if (!fs.existsSync(file)) return '';
      const data = fs.readFileSync(file).toString('base64');
      return `@font-face { font-family: 'Inter Variable'; font-weight: 100 900; font-display: block; src: url(data:font/woff2;base64,${data}) format('woff2-variations'); unicode-range: ${range}; }`;
    })
    .join('\n');
}

export function buildGallery() {
  const data = JSON.stringify({ products: collect() }).replaceAll('<', `${String.fromCharCode(92)}u003c`); // never a literal </script> in the page
  const html = fs
    .readFileSync(new URL('./gallery.html', import.meta.url), 'utf8')
    .replace('/*__FONTS__*/', () => fonts())
    .replace('/*__DATA__*/{ products: [] }', () => data);
  fs.mkdirSync(LIBRARY, { recursive: true });
  const file = path.join(LIBRARY, 'index.html');
  fs.writeFileSync(file, html);
  return file;
}
