// Token Radar entry (Node 22, standard library only).
//
// Reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>), scores every
// rankable pre-token protocol with the fitted model in lib/model.ts, writes the ranked board
// to /output/board.json and the dashboard's data to /output/data.js, copies dashboard/ and
// screenshots/ to /output, and writes /output/dossier.json with the vendored make.fun
// library (vendor/makefun-board.ts). It then checks its own output the way the sealed
// scorer does — board shape, watchlist coverage, farm steps, screenshot pixels, dossier
// size — and refuses to finish quietly when a check fails, so a bad run is caught locally
// instead of at grading time.
//
// Local run (from this repository's root):
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
// In the grader's container /input and /output are mounted and no flags are needed:
//   node main.ts

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier, DossierError } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

// Caps copied from the bounty rules (the grader hands this program no reference/):
// dossier text 65,536 bytes; screenshots at most 4 files of 512 KiB, long side at most
// 1440 px, short side at least 800 px; dossier.json at most 1,572,864 bytes.
const TEXT_MAX_BYTES = 65_536;
const DOSSIER_GATE_MAX_BYTES = 1_572_864;
const SCREENSHOT_PIXELS = { max_long_side: 1440, min_short_side: 800 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
try {
  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: { max: 4, max_bytes: 524_288 },
      dashboard: { max_files: 400, max_bytes: 4_194_304 },
    }),
  );
} catch (err) {
  if (err instanceof DossierError) {
    process.stderr.write(`token radar: no dossier.json written: ${err.message}\n`);
    process.exit(1);
  }
  throw err;
}

// The scorer also refuses a dossier over its byte cap and a screenshot past its pixel
// limits: name each one here, where it can be read, and exit 1 as the scorer would.
const refusals = gateRefusals(out);
if (refusals.length > 0) {
  process.stderr.write(`token radar: ${refusals.join('\n')}\n`);
  process.exit(1);
}

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.set_aside_size} set aside, ${radar.live_size} live peers)\n` +
    `token radar: model ${radar.model_version}: median peer multiple ${radar.model.peer_median_multiple} (n=${radar.model.peer_n}), size curve ${radar.model.size_kept ? 'kept' : 'rejected'} (coef ${radar.model.size_coef_raw} winsorised to ${radar.model.size_coef}, centre log TVL ${radar.model.size_center_log_tvl}), growth ${radar.model.growth_kept ? 'kept' : 'rejected'} (coef ${radar.model.growth_coef_raw} winsorised to ${radar.model.growth_coef}), category ${radar.model.category_kept ? 'kept' : 'rejected'}, fitted age ${radar.model.age_fitted_kept ? 'kept' : 'rejected'}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);

/** Each scorer limit the written entry in `dir` is past, or none. */
function gateRefusals(dir: string): string[] {
  const n = (v: number): string => v.toLocaleString('en-US');
  const found: string[] = [];
  const dossierBytes = statSync(join(dir, 'dossier.json')).size;
  if (dossierBytes > DOSSIER_GATE_MAX_BYTES) {
    found.push(`gate cap: dossier.json is ${n(dossierBytes)} bytes (max ${n(DOSSIER_GATE_MAX_BYTES)}): smaller screenshots fit`);
  }
  const shotsDir = join(dir, 'screenshots');
  const names = readdirSync(shotsDir, { withFileTypes: true })
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort();
  for (const name of names) {
    const size = pictureSize(readFileSync(join(shotsDir, name)));
    if (size === null) {
      found.push(`gate: screenshots/${name} has no pixel size where the scorer reads one (a PNG's IHDR, or a JPEG's frame header)`);
      continue;
    }
    const long = Math.max(size.width, size.height);
    const short = Math.min(size.width, size.height);
    if (long > SCREENSHOT_PIXELS.max_long_side) {
      found.push(`gate cap: screenshots/${name} is ${size.width}x${size.height}: long side ${n(long)} is over ${n(SCREENSHOT_PIXELS.max_long_side)}`);
    }
    if (short < SCREENSHOT_PIXELS.min_short_side) {
      found.push(`gate cap: screenshots/${name} is ${size.width}x${size.height}: short side ${n(short)} is under ${n(SCREENSHOT_PIXELS.min_short_side)}`);
    }
  }
  return found;
}

/** A PNG's or a JPEG's width and height in pixels from its first bytes, or null. */
function pictureSize(b: Uint8Array): { width: number; height: number } | null {
  const u16 = (at: number): number => (b[at]! << 8) | b[at + 1]!;
  const u32 = (at: number): number => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0;
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length >= 24 && png.every((v, i) => b[i] === v) && String.fromCharCode(...b.subarray(12, 16)) === 'IHDR') {
    return { width: u32(16), height: u32(20) };
  }
  if (b.length < 3 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff) return null;
  let at = 2;
  while (at + 9 <= b.length && b[at] === 0xff) {
    const m = b[at + 1]!;
    if (m === 0xff) at += 1;
    else if (m === 0x01 || (m >= 0xd0 && m <= 0xd8)) at += 2;
    else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: u16(at + 7), height: u16(at + 5) };
    else if (m === 0xd9 || m === 0xda) return null;
    else at += 2 + u16(at + 2);
  }
  return null;
}
