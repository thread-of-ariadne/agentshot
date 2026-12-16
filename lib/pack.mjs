// Render a batch once. Export only the selected media and portable metadata, never
// the private capture, recipe, author's notes or project guidelines in the library.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { frames } from './frames.mjs';
import { buildGallery } from './gallery.mjs';
import { renderRecipes, resolveRecipe } from './render.mjs';
import { isObject, slug, writeJson } from './util.mjs';

function requireNew(dir) {
  if (fs.lstatSync(dir, { throwIfNoEntry: false })) {
    throw new Error(`--out "${dir}" already exists. Choose a new directory, even if this one is empty`);
  }
}

// Reject collisions before the first render, including differences in case or punctuation
// lost by the library's slug. Names must remain usable when the kit travels to Windows.
function validate(recipes) {
  const keys = new Set();
  for (const recipe of recipes) {
    if (!isObject(recipe)) throw new Error('pack expects a recipe object in each JSON file');
    for (const [field, value] of Object.entries({ product: recipe.product ?? 'default', name: recipe.name, capture: recipe.capture })) {
      if (typeof value !== 'string' || !value.trim() || /[/\\:\x00-\x1f]|[. ]$/.test(value) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(slug(value))) {
        throw new Error(`invalid ${field} ${JSON.stringify(value)}. Use a single non-empty, non-reserved name without a path`);
      }
    }
    const key = `${slug(recipe.product ?? 'default')}/${slug(recipe.name)}`;
    if (keys.has(key)) throw new Error(`duplicate asset "${key}". Choose distinct names after lowercasing and replacing punctuation with hyphens`);
    keys.add(key);
    resolveRecipe(recipe);
  }
}

// Probe the delivered bytes. A still may be twice the canvas size and an audio cue
// might have been cut out of the selected part of the recording.
function inspect(file) {
  const r = spawnSync('ffprobe', [
    '-v', 'error', '-show_entries', 'stream=codec_name,codec_type,width,height,avg_frame_rate,duration,nb_frames:format=duration',
    '-of', 'json', file,
  ], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffprobe failed for "${file}": ${r.error?.message ?? r.stderr}`);
  const { streams, format } = JSON.parse(r.stdout);
  const v = streams.find((s) => s.codec_type === 'video');
  const a = streams.find((s) => s.codec_type === 'audio');
  const video = file.endsWith('.mp4');
  if (!v?.width || !v.height || v.codec_name !== (video ? 'h264' : 'png')) {
    throw new Error(`expected ${video ? 'H.264' : 'PNG'} in "${file}", got ${v?.codec_name ?? 'no image'}`);
  }
  const info = { width: v.width, height: v.height, bytes: fs.statSync(file).size, codec: v.codec_name, hasAudio: !!a };
  if (!video) return info;
  const [n, d] = v.avg_frame_rate.split('/').map(Number);
  const duration = Number(v.duration ?? format.duration);
  if (!(duration > 0 && n > 0 && d > 0)) throw new Error(`expected a positive duration and frame rate for "${file}"`);
  return { ...info, duration, fps: +(n / d).toFixed(3), audioCodec: a?.codec_name, frames: Number(v.nb_frames) };
}

const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const size = (n) => n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.ceil(n / 1000)} KB`;

function indexPage(assets) {
  const products = new Set(assets.map((a) => a.product));
  const title = products.size === 1 ? esc(assets[0].product) : 'Release assets';
  const cards = assets.map((a) => {
    const name = esc(a.name);
    const format = a.sheet ? 'MP4' : 'PNG';
    const meta = [`${a.width} × ${a.height}`, size(a.bytes)];
    if (a.sheet) meta.push(`${a.duration.toFixed(2)} s`, `${a.fps} fps`, a.hasAudio ? `H.264 + ${esc(a.audioCodec.toUpperCase())}` : 'H.264 · Silent');
    const preview = a.sheet
      ? `<video controls playsinline preload="metadata" aria-label="${name}" src="${a.file}"></video>`
      : `<a href="${a.file}" target="_blank" rel="noopener"><img src="${a.file}" alt="${name}"></a>`;
    return `<article class="${a.sheet ? 'video' : 'image'}">
      <div class="preview">${preview}</div>
      <div class="details">
        <div class="tag">${products.size > 1 ? esc(a.product) + ' · ' : ''}${format} · v${a.version}</div>
        <h2>${name}</h2><p>${meta.join(' · ')}</p>
        ${a.credit ? `<p>${esc(a.credit)}</p>` : ''}
      </div>
      <footer>
        ${a.sheet ? `<a class="sheet" target="_blank" rel="noopener" href="${a.sheet}">Contact sheet ↗</a>` : ''}
        <a class="button" download target="_blank" rel="noopener" href="${a.file}">Download ${format} ↓</a>
      </footer>
    </article>`;
  });
  const videos = assets.filter((a) => a.sheet).length;
  const images = assets.length - videos;
  const total = size(assets.reduce((n, a) => n + a.bytes, 0));
  const count = assets.length === 1 ? '1 file' : `${assets.length} files`;
  const data = { title, total, videos, images, count, cards: cards.join('\n') };
  return fs.readFileSync(new URL('./pack.html', import.meta.url), 'utf8').replace(/{{(\w+)}}/g, (_, key) => data[key]);
}

export async function pack(recipes, options) {
  const { out, note, by } = options;
  for (const [key, value] of Object.entries(options)) {
    if (!['out', 'note', 'by'].includes(key) || typeof value !== 'string') throw new Error(`invalid --${key}. Use --out <new-directory> [--note "..."] [--by <agent>]`);
  }
  const directory = path.resolve(out);
  requireNew(directory);
  validate(recipes);
  let last = 0;
  const results = await renderRecipes(recipes, {
    note, by,
    onProgress(name, p) {
      if (p - last < 0.25 && p !== 1) return;
      process.stderr.write(`pack ${name} ${Math.round(p * 100)}%\n`);
      last = p === 1 ? 0 : p;
    },
  });
  buildGallery();

  // Publish only after every contact sheet and metadata check succeeds. Keep the
  // staging directory on the destination volume so publishing needs no second copy.
  const parent = path.dirname(directory);
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, '.agentshot-'));
  try {
    const assets = results.map(({ product, name, output, version, credit }) => {
      const key = `${slug(product)}/${slug(name)}`;
      const file = `assets/${key}${path.extname(output)}`;
      const target = path.join(stage, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(output, target, fs.constants.COPYFILE_EXCL);
      const asset = { product, name, version, file, credit, ...inspect(target) };
      if (file.endsWith('.mp4')) {
        asset.sheet = `sheets/${key}.png`;
        const out = path.join(stage, asset.sheet);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        const max = Math.min(12, asset.frames || 12);
        const portrait = asset.height > asset.width;
        frames(target, { out, max, cols: Math.min(max, portrait ? 6 : 4), width: portrait ? 200 : 320, every: Math.max(0.001, asset.duration / max) });
      }
      return asset;
    });
    writeJson(path.join(stage, 'manifest.json'), { version: 1, assets });
    fs.writeFileSync(path.join(stage, 'index.html'), indexPage(assets));
    requireNew(directory);
    fs.renameSync(stage, directory);
    return {
      directory, index: path.join(directory, 'index.html'), manifest: path.join(directory, 'manifest.json'),
      results: results.map((r, i) => ({ ...r, copiedTo: path.join(directory, assets[i].file), sheet: assets[i].sheet && path.join(directory, assets[i].sheet) })),
    };
  } catch (e) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw e;
  }
}
