// Text on screen: the operating system's own OCR (Windows.Media.Ocr; nothing to install), used by
// `describe` to name what is on screen and by storyboards to find "text=..." targets.
// Results are cached next to the image as <image>.ocr.json.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readJson, writeJson } from './util.mjs';

const SCRIPT = path.join(ROOT, 'recorder', 'ocr.ps1');

export const ocrAvailable = () => process.platform === 'win32';

// [{ file, lines: [{ text, box: [x, y, w, h] }] }] in image pixels. Every installed recognizer
// language runs (a Russian engine reads Latin words as look-alike Cyrillic, so both are kept).
export function ocrImages(files) {
  if (!ocrAvailable()) throw new Error('OCR needs Windows (Windows.Media.Ocr); on macOS describe runs without text');
  const todo = files.filter((f) => !fs.existsSync(f + '.ocr.json'));
  if (todo.length) {
    const list = path.join(path.dirname(todo[0]), `ocr-list-${process.pid}.txt`);
    fs.writeFileSync(list, todo.map((f) => path.resolve(f)).join('\n'), 'utf8');
    try {
      // Windows PowerShell 5.1 still projects WinRT types (pwsh 7 does not). The script goes in
      // as -EncodedCommand, so no execution policy applies to it.
      const encoded = Buffer.from(fs.readFileSync(SCRIPT, 'utf8'), 'utf16le').toString('base64');
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        env: { ...process.env, OCR_LIST: list },
        encoding: 'utf8',
        maxBuffer: 1 << 28,
      });
      if (r.status !== 0 && !r.stdout) throw new Error(`OCR failed: ${r.stderr.slice(0, 500)}`);
      for (const line of r.stdout.split(/\r?\n/)) {
        if (!line.startsWith('{')) continue;
        const j = JSON.parse(line);
        writeJson(j.file + '.ocr.json', { lines: j.lines });
      }
    } finally {
      fs.rmSync(list, { force: true });
    }
  }
  return files.map((file) => ({ file, lines: fs.existsSync(file + '.ocr.json') ? readJson(file + '.ocr.json').lines : [] }));
}

// Look-alike Latin letters as Cyrillic, lower case, no punctuation: OCR in one language reads
// the other's letters as look-alikes, so text is compared in this folded form.
const FOLD = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у', '6': 'б', '0': 'о', '3': 'з' };
export const fold = (s) =>
  String(s)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[a-z0-9]/g, (ch) => FOLD[ch] ?? ch)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

function distance(a, b) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return d[b.length];
}

// The run of words in an OCR line that reads most like `query`: { score (1 = exactly), box }.
// Windows of the query's word count +-1 are compared, so "Разрешить доступ" is found inside a
// longer line and its box covers just those words.
export function matchLine(query, line) {
  const q = fold(query);
  const n = q.split(' ').length;
  const words = line.words.map((w) => ({ t: fold(w[4]), b: w })).filter((w) => w.t);
  let best = { score: 0, box: null };
  for (let len = Math.max(1, n - 1); len <= n + 1; len++) {
    for (let i = 0; i + len <= words.length; i++) {
      const part = words.slice(i, i + len);
      const w = part.map((p) => p.t).join(' ');
      const score = 1 - distance(q, w) / Math.max(q.length, w.length);
      if (score > best.score) best = { score, box: unionBox(part.map((p) => p.b)) };
    }
  }
  return best;
}

const unionBox = (bs) => {
  const x0 = Math.min(...bs.map((b) => b[0]));
  const y0 = Math.min(...bs.map((b) => b[1]));
  const x1 = Math.max(...bs.map((b) => b[0] + b[2]));
  const y1 = Math.max(...bs.map((b) => b[1] + b[3]));
  return [x0, y0, x1 - x0, y1 - y0];
};

export const lineBox = (line) => unionBox(line.words);

const iou = (a, b) => {
  const x = Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]));
  const y = Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
  const i = x * y;
  return i / (a[2] * a[3] + b[2] * b[3] - i || 1);
};

// One reading per line for display: where several languages read the same line, a mostly
// Cyrillic reading wins (the Latin engine turns Russian into junk), otherwise the Latin one
// (the Cyrillic engine turns English into look-alikes such as "Clau6e Собе").
export function bestLines(lines) {
  const cyr = (s) => {
    const letters = s.match(/\p{L}/gu) ?? [];
    return letters.length ? letters.filter((c) => /[Ѐ-ӿ]/.test(c)).length / letters.length : 0;
  };
  const used = new Set();
  const out = [];
  lines.forEach((l, i) => {
    if (used.has(i)) return;
    const box = lineBox(l);
    const group = [l];
    lines.forEach((o, j) => {
      if (j !== i && !used.has(j) && o.lang !== l.lang && iou(box, lineBox(o)) > 0.4) {
        group.push(o);
        used.add(j);
      }
    });
    used.add(i);
    const ru = group.find((g) => g.lang?.startsWith('ru'));
    const other = group.find((g) => !g.lang?.startsWith('ru'));
    out.push(ru && (!other || cyr(ru.text) >= 0.6) ? ru : (other ?? l));
  });
  return out;
}

// The best match for a query among OCR lines, or null under `min` similarity.
export function findText(lines, query, min = 0.78) {
  let best = null;
  for (const l of lines) {
    const m = matchLine(query, l);
    if (m.score >= min && (!best || m.score > best.score)) best = { text: l.text, box: m.box, score: +m.score.toFixed(3) };
  }
  return best;
}
