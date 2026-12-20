import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_DATA = path.join(ROOT, 'public', 'data');

// Global Web Mercator world mosaic at zoom 3 (8x8 = 64 tiles, 2048x2048)
// Matches the exact same dark color grading as basemap-dark.jpg (z=6)
const Z = 3;
const GRID = 2 ** Z; // 8
const TILE_SIZE = 256;
const SIZE = GRID * TILE_SIZE; // 2048

async function fetchTile(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'VitaDreamPrototype/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function main() {
  await fs.mkdir(PUBLIC_DATA, { recursive: true });
  console.log(`Fetching ${GRID * GRID} global NASA Blue Marble tiles (z=${Z})...`);

  const tasks = [];
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8/${Z}/${y}/${x}.jpeg`;
      tasks.push(
        fetchTile(url).then((input) => ({
          input,
          left: x * TILE_SIZE,
          top: y * TILE_SIZE,
        })),
      );
    }
  }

  const composites = [];
  for (let i = 0; i < tasks.length; i += 16) {
    const batch = await Promise.all(tasks.slice(i, i + 16));
    composites.push(...batch);
  }

  const rawMosaic = await sharp({
    create: { width: SIZE, height: SIZE, channels: 3, background: { r: 6, g: 16, b: 30 } },
  })
    .composite(composites)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Exact same grading formula as scripts/prepare-assets.mjs so seams disappear
  const graded = Buffer.alloc(rawMosaic.data.length);
  const { data, info } = rawMosaic;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    const blueDiff = b - Math.max(r * 1.08, g * 1.0);
    const oceanMask = Math.max(0, Math.min(1, (blueDiff + 1) / 22));
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;

    const landLift = Math.pow(luma / 255, 0.85);
    const landR = landLift * 112 + 12;
    const landG = landLift * 120 + 14;
    const landB = landLift * 108 + 16;

    const seaFactor = Math.max(0, Math.min(1, luma / 110));
    const seaR = 6 + seaFactor * 16;
    const seaG = 16 + seaFactor * 36;
    const seaB = 30 + seaFactor * 60;

    graded[i] = Math.round(Math.min(255, landR * (1 - oceanMask) + seaR * oceanMask));
    graded[i + 1] = Math.round(Math.min(255, landG * (1 - oceanMask) + seaG * oceanMask));
    graded[i + 2] = Math.round(Math.min(255, landB * (1 - oceanMask) + seaB * oceanMask));
  }

  const outPath = path.join(PUBLIC_DATA, 'world-dark.jpg');
  await sharp(graded, {
    raw: { width: info.width, height: info.height, channels: 3 },
  })
    .sharpen({ sigma: 0.5 })
    .jpeg({ quality: 82, mozjpeg: true })
    .toFile(outPath);

  const meta = {
    source: 'NASA GIBS BlueMarble_NextGeneration (Public Domain)',
    projection: 'EPSG:3857',
    zoom: Z,
    width: SIZE,
    height: SIZE,
    boundsMerc: { xMin: 0, xMax: 1, yMin: 0, yMax: 1 },
  };
  await fs.writeFile(
    path.join(PUBLIC_DATA, 'world-meta.json'),
    JSON.stringify(meta, null, 2),
  );

  const stat = await fs.stat(outPath);
  console.log(`Saved world-dark.jpg (${SIZE}x${SIZE}, ${(stat.size / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
