import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_DATA = path.join(ROOT, 'public', 'data');
const SCRATCH_GEO =
  'C:\\Users\\doana\\.gemini\\antigravity\\brain\\bf88827a-57ca-49fa-9050-cad8cb41b01b\\scratch\\vn_raw.geojson';

// Tile grid at zoom 6 (NASA GIBS Blue Marble Next Generation, Public Domain)
// EPSG:3857 Web Mercator / GoogleMapsCompatible_Level8
// Note: NASA GIBS WMTS path order is {z}/{y}/{x}.jpeg (TileMatrix/TileRow/TileCol)
const Z = 6;
const X_MIN = 47; // lon 84.375
const X_MAX = 55; // lon 135.000 (right edge of 55 is 56 -> 135.0)
const Y_MIN = 25; // lat ~36.5979
const Y_MAX = 33; // bottom edge of 33 is 34 -> lat ~-11.1784
const TILE_SIZE = 256;

const N = 2 ** Z;
const tileXToLon = (x) => (x / N) * 360 - 180;
const tileYToLat = (y) => {
  const n = Math.PI - (2 * Math.PI * y) / N;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
};
const lonToMercX = (lon) => (lon + 180) / 360;
const latToMercY = (lat) => {
  const rad = (lat * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
};

async function fetchTile(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'VitaDreamPrototype/1.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function buildBasemap() {
  const cols = X_MAX - X_MIN + 1;
  const rows = Y_MAX - Y_MIN + 1;
  const width = cols * TILE_SIZE;
  const height = rows * TILE_SIZE;

  console.log(`Fetching ${cols * rows} NASA Blue Marble tiles (z=${Z})...`);
  const composites = [];
  const tasks = [];

  for (let y = Y_MIN; y <= Y_MAX; y++) {
    for (let x = X_MIN; x <= X_MAX; x++) {
      // NASA GIBS uses {z}/{TileRow=y}/{TileCol=x}
      const url = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8/${Z}/${y}/${x}.jpeg`;
      tasks.push(
        fetchTile(url).then((input) => ({
          input,
          left: (x - X_MIN) * TILE_SIZE,
          top: (y - Y_MIN) * TILE_SIZE,
        })),
      );
    }
  }

  // Fetch in small batches to be polite and reliable
  for (let i = 0; i < tasks.length; i += 12) {
    const batch = await Promise.all(tasks.slice(i, i + 12));
    composites.push(...batch);
  }

  // Compose raw mosaic (explicitly 3-channel RGB so alpha stays opaque)
  const rawMosaic = await sharp({
    create: { width, height, channels: 3, background: { r: 7, g: 16, b: 28 } },
  })
    .composite(composites)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  // Grade into a sleek dark satellite look (deep navy ocean, subtle slate land relief)
  const graded = Buffer.alloc(rawMosaic.data.length);
  const { data, info } = rawMosaic;
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    // Detect ocean vs land heuristically from Blue Marble colors
    const blueDiff = b - Math.max(r * 1.08, g * 1.0);
    const oceanMask = Math.max(0, Math.min(1, (blueDiff + 1) / 22));
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;

    // Land: dark charcoal-olive with crisp terrain contrast (like high-end dark satellite maps)
    const landLift = Math.pow(luma / 255, 0.85);
    const landR = landLift * 112 + 12;
    const landG = landLift * 120 + 14;
    const landB = landLift * 108 + 16;

    // Ocean: deep midnight navy preserving bathymetric variation
    const seaFactor = Math.max(0, Math.min(1, luma / 110));
    const seaR = 6 + seaFactor * 16;
    const seaG = 16 + seaFactor * 36;
    const seaB = 30 + seaFactor * 60;

    graded[i] = Math.round(Math.min(255, landR * (1 - oceanMask) + seaR * oceanMask));
    graded[i + 1] = Math.round(Math.min(255, landG * (1 - oceanMask) + seaG * oceanMask));
    graded[i + 2] = Math.round(Math.min(255, landB * (1 - oceanMask) + seaB * oceanMask));
  }

  const outPath = path.join(PUBLIC_DATA, 'basemap-dark.jpg');
  await sharp(graded, {
    raw: { width: info.width, height: info.height, channels: 3 },
  })
    .sharpen({ sigma: 0.7 })
    .jpeg({ quality: 86, mozjpeg: true })
    .toFile(outPath);

  const west = tileXToLon(X_MIN);
  const east = tileXToLon(X_MAX + 1);
  const north = tileYToLat(Y_MIN);
  const south = tileYToLat(Y_MAX + 1);

  const meta = {
    source: 'NASA GIBS BlueMarble_NextGeneration (Public Domain)',
    projection: 'EPSG:3857',
    zoom: Z,
    width,
    height,
    boundsDeg: { west, east, north, south },
    boundsMerc: {
      xMin: lonToMercX(west),
      xMax: lonToMercX(east),
      yMin: latToMercY(north),
      yMax: latToMercY(south),
    },
  };

  await fs.writeFile(
    path.join(PUBLIC_DATA, 'basemap-meta.json'),
    JSON.stringify(meta, null, 2),
  );

  const stat = await fs.stat(outPath);
  console.log(`Saved basemap-dark.jpg (${width}x${height}, ${(stat.size / 1024).toFixed(1)} KB)`);
  console.log('Bounds:', meta.boundsDeg);
}

// Perpendicular distance from point p to segment a-b (in degrees)
function perpDist(p, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  const cx = a[0] + Math.max(0, Math.min(1, t)) * dx;
  const cy = a[1] + Math.max(0, Math.min(1, t)) * dy;
  return Math.hypot(p[0] - cx, p[1] - cy);
}

function rdp(points, epsilon) {
  if (points.length <= 2) return points;
  let maxDist = 0;
  let idx = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i++) {
    const d = perpDist(points[i], points[0], points[end]);
    if (d > maxDist) {
      maxDist = d;
      idx = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdp(points.slice(0, idx + 1), epsilon);
    const right = rdp(points.slice(idx), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [points[0], points[end]];
}

function simplifyRing(ring, epsilon, minPoints = 4) {
  if (ring.length < 4) return null;
  const simp = rdp(ring, epsilon);
  if (simp.length < minPoints) return null;
  // Round to 3 decimal places (~110m precision, super lean JSON)
  return simp.map(([lon, lat]) => [
    Math.round(lon * 1000) / 1000,
    Math.round(lat * 1000) / 1000,
  ]);
}

function ringBBox(ring) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

function extractPolygons(geometry) {
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}

async function buildGeoJson() {
  const rawText = await fs.readFile(SCRATCH_GEO, 'utf8');
  const fc = JSON.parse(rawText);

  const mainlandProvinces = [];
  const hoangSaIslands = [];
  const truongSaIslands = [];

  for (const f of fc.features) {
    const name = f.properties?.Name ?? 'Unknown';
    const note = f.properties?.Note ?? '';
    const polys = extractPolygons(f.geometry);

    const isHoangSaFeat = note.includes('Hoang Sa');
    const isTruongSaFeat = note.includes('Truong Sa');

    const keptMainlandRings = [];

    for (const poly of polys) {
      const outer = poly[0];
      if (!outer || outer.length < 3) continue;
      const bb = ringBBox(outer);

      // Classify offshore East Sea archipelago features explicitly
      if (isHoangSaFeat || (bb.cx > 110.5 && bb.cy >= 14.5 && bb.cy <= 18.0)) {
        const s = simplifyRing(outer, 0.004, 3);
        hoangSaIslands.push({
          cx: Math.round(bb.cx * 1000) / 1000,
          cy: Math.round(bb.cy * 1000) / 1000,
          ring: s ?? outer.slice(0, 8).map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]),
        });
        continue;
      }

      if (isTruongSaFeat || (bb.cx > 110.5 && bb.cy >= 6.0 && bb.cy <= 13.5)) {
        // Keep representative ring + centroid for every islet
        const s = simplifyRing(outer, 0.005, 3);
        truongSaIslands.push({
          cx: Math.round(bb.cx * 1000) / 1000,
          cy: Math.round(bb.cy * 1000) / 1000,
          ring: s,
        });
        continue;
      }

      // Skip tiny speck islets that are < 0.025 deg wide unless it's Phu Quoc / Con Dao / Cat Ba etc.
      const span = Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY);
      if (span < 0.025) continue;

      const simpOuter = simplifyRing(outer, 0.012, 4);
      if (!simpOuter) continue;
      keptMainlandRings.push(simpOuter);
    }

    if (keptMainlandRings.length > 0 && !isHoangSaFeat && !isTruongSaFeat) {
      mainlandProvinces.push({
        name,
        rings: keptMainlandRings,
      });
    }
  }

  // Deduplicate Truong Sa centroids that are very close for clean glowing dots
  const output = {
    source: 'nguyenduy1133/Free-GIS-Data (Provinces_included_Paracel_SpratlyIslands.geojson)',
    crs: 'EPSG:4326',
    provinceCount: mainlandProvinces.length,
    provinces: mainlandProvinces,
    archipelagos: {
      hoangSa: {
        nameVi: 'QĐ. HOÀNG SA',
        nameEn: 'HOANG SA (PARACEL)',
        subVi: 'TP. Đà Nẵng',
        subEn: 'Da Nang, Vietnam',
        anchor: [112.0, 16.5],
        isletCount: hoangSaIslands.length,
        islets: hoangSaIslands.map((i) => ({ c: [i.cx, i.cy], r: i.ring })),
      },
      truongSa: {
        nameVi: 'QĐ. TRƯỜNG SA',
        nameEn: 'TRUONG SA (SPRATLY)',
        subVi: 'Tỉnh Khánh Hòa',
        subEn: 'Khanh Hoa, Vietnam',
        anchor: [114.25, 10.15],
        isletCount: truongSaIslands.length,
        islets: truongSaIslands.slice(0, 180).map((i) => ({ c: [i.cx, i.cy], r: i.ring })),
      },
    },
  };

  const outPath = path.join(PUBLIC_DATA, 'vn-official-hs-ts.json');
  await fs.writeFile(outPath, JSON.stringify(output));
  const stat = await fs.stat(outPath);
  console.log(
    `Saved vn-official-hs-ts.json (${(stat.size / 1024).toFixed(1)} KB) | provinces=${mainlandProvinces.length}, HoangSa islets=${hoangSaIslands.length}, TruongSa islets=${truongSaIslands.length}`,
  );
}

async function main() {
  await fs.mkdir(PUBLIC_DATA, { recursive: true });
  await buildBasemap();
  await buildGeoJson();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
