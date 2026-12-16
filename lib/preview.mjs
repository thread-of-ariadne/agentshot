// `agentshot preview <recipe.json>`: serves the preview page (src/preview.tsx) for one recipe.
// The page polls /api/state: a changed recipe or style.json is re-read, a changed src/
// is re-bundled and the page reloads.
import fs from 'node:fs';
import path from 'node:path';
import { mixAudio } from './audio.mjs';
import { sounds } from './sounds.mjs';
import { parseTake, wave } from './soundbank.mjs';
import { resolveBackground } from './backgrounds.mjs';
import { getBundle } from './bundle.mjs';
import { extractFrames, framesKey, probeVideo } from './video-frames.mjs';
import { resolveRecipe, serveAll } from './render.mjs';
import { CAPTURES, LIBRARY, readJson } from './util.mjs';

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

const mtime = (f) => (fs.existsSync(f) ? fs.statSync(f).mtimeMs : 0);

function soundtrack(recipe) {
  const mix = recipe.audio && mixAudio(recipe, readJson(path.join(CAPTURES, recipe.capture, 'capture.json')));
  return mix ? `/frames/audio/${path.basename(mix)}` : null;
}

export async function preview(recipeFile, { port } = {}) {
  const file = path.resolve(recipeFile);
  if (!fs.existsSync(file)) throw new Error(`recipe not found: ${file}`);
  resolveRecipe(readJson(file)); // fail now on a broken recipe rather than in the page
  let bundling = getBundle();
  const bundleDir = await bundling;

  const video = (recipe) => {
    const cap = readJson(path.join(CAPTURES, recipe.capture, 'capture.json'));
    if (recipe.shot || !cap.video) return null;
    const src = path.join(CAPTURES, recipe.capture, cap.video);
    return { src, key: framesKey(recipe.capture, src), ...probeVideo(src) };
  };

  const server = await serveAll(bundleDir, {
    '/': (req, res) => res.writeHead(302, { Location: '/preview.html' }).end(),
    '/api/state': async (req, res) => {
      // getBundle() only rebuilds when src/ changed; one build at a time
      bundling = bundling.then(() => getBundle()).catch(() => getBundle());
      const stamp = await bundling.then(() => fs.readFileSync(path.join(bundleDir, '..', 'bundle.stamp'), 'utf8')).catch(() => '');
      let recipe = mtime(file);
      try {
        const r = readJson(file);
        recipe += mtime(path.join(LIBRARY, r.product ?? 'default', 'style.json'));
      } catch {}
      json(res, 200, { recipe, bundle: stamp, file });
    },
    '/api/recipe': async (req, res) => {
      try {
        const source = readJson(file);
        const recipe = resolveRecipe(source);
        const { background } = await resolveBackground(recipe.background, { log: (m) => process.stderr.write(`${m}\n`) });
        const v = video(recipe);
        json(res, 200, {
          source, recipe: { ...recipe, background, assetBase: '/public/' },
          video: v && { key: v.key, times: v.times },
          audio: soundtrack(recipe), sounds,
        });
      } catch (e) {
        json(res, 400, { error: e.message });
      }
    },
    '/api/sound': (req, res, url) => {
      try {
        const opt = Object.fromEntries(url.searchParams);
        const spec = parseTake(opt.id, opt);
        const bytes = wave(spec);
        res.writeHead(200, {
          'Content-Type': 'audio/wav', 'Content-Length': bytes.length,
          'Cache-Control': 'private, max-age=3600',
          'Content-Disposition': `inline; filename="${spec.preset}-${spec.seed}.wav"`,
        });
        res.end(bytes);
      } catch (e) {
        json(res, 400, { error: e.message });
      }
    },
    '/api/mix': async (req, res) => {
      try {
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') {
          return json(res, 400, { error: 'Use a JSON POST to preview an audio mix' });
        }
        let body = '';
        req.setEncoding('utf8');
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 1024 * 1024) return json(res, 413, { error: 'Mix request exceeds 1 MiB' });
        }
        const { cuts, tail, audio } = JSON.parse(body);
        // Only remix the open capture. The editor can reuse existing local assets or add synths.
        const base = resolveRecipe(readJson(file));
        const sources = (a) => [a?.music, ...(a?.effects ?? [])].filter(Boolean).map((t) => t.src);
        const allowed = new Set(sources(base.audio));
        for (const src of sources(audio)) {
          if (!allowed.has(src) && !src?.startsWith('synth:')) throw new Error('Add local audio files to the open recipe first');
        }
        json(res, 200, { audio: soundtrack({ ...base, cuts, tail, audio }) });
      } catch (e) {
        json(res, 400, { error: e.message });
      }
    },
    '/api/extract': (req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        try {
          const v = video(resolveRecipe(readJson(file)));
          if (v) {
            const indices = JSON.parse(body).indices;
            if (!Array.isArray(indices) || indices.some((n) => !Number.isInteger(n) || n < 0 || n >= v.times.length)) {
              throw new Error(`Choose video frames between 0 and ${v.times.length - 1}`);
            }
            extractFrames(v.src, v.key, [...new Set(indices)].sort((a, b) => a - b));
          }
          json(res, 200, { ok: true });
        } catch (e) {
          json(res, 400, { error: e.message });
        }
      });
    },
  }, port ? Number(port) : 0);
  return { url: `${server.base}preview.html`, close: server.close };
}
