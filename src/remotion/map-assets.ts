import basemapMetaRaw from '../../public/data/basemap-meta.json';
import vnGeoRaw from '../../public/data/vn-official-hs-ts.json';
import { BasemapMeta, geoToMapPx, ringToSvgPath } from './projection';

export interface GeoProvince {
  name: string;
  rings: Array<Array<[number, number]>>;
}

export interface GeoIslet {
  c: [number, number];
  r: Array<[number, number]> | null;
}

export interface GeoArchipelago {
  nameVi: string;
  nameEn: string;
  subVi: string;
  subEn: string;
  anchor: [number, number];
  isletCount: number;
  islets: GeoIslet[];
}

export interface VnGeoDataset {
  source: string;
  crs: string;
  provinceCount: number;
  provinces: GeoProvince[];
  archipelagos: {
    hoangSa: GeoArchipelago;
    truongSa: GeoArchipelago;
  };
}

export const BASEMAP_META = basemapMetaRaw as BasemapMeta;
export const VN_GEO = vnGeoRaw as unknown as VnGeoDataset;

/** Pre-computed SVG path strings for ultra-fast rendering on every frame */
export const MAINLAND_PATHS: string[] = [];
for (const p of VN_GEO.provinces) {
  for (const ring of p.rings) {
    const path = ringToSvgPath(ring, BASEMAP_META);
    if (path) MAINLAND_PATHS.push(path);
  }
}

export const COMBINED_MAINLAND_PATH = MAINLAND_PATHS.join(' ');

export const HOANG_SA_ISLET_POINTS = VN_GEO.archipelagos.hoangSa.islets.map((i) => ({
  coord: i.c,
  px: geoToMapPx(i.c[0], i.c[1], BASEMAP_META),
  path: i.r ? ringToSvgPath(i.r, BASEMAP_META) : '',
}));

export const TRUONG_SA_ISLET_POINTS = VN_GEO.archipelagos.truongSa.islets.map((i) => ({
  coord: i.c,
  px: geoToMapPx(i.c[0], i.c[1], BASEMAP_META),
  path: i.r ? ringToSvgPath(i.r, BASEMAP_META) : '',
}));

/**
 * Deterministic pseudo-random network mesh inside Vietnam's mainland territory.
 * Uses seed-based offsets around province ring centroids so every render is 100% reproducible
 * and every point is guaranteed inside Vietnam's real shape via SVG clipPath.
 */
function seeded(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export interface MeshNode {
  x: number;
  y: number;
  r: number;
  phase: number;
}

export interface MeshEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function ringCentroid(ring: Array<[number, number]>): [number, number] {
  let sx = 0;
  let sy = 0;
  for (const [x, y] of ring) {
    sx += x;
    sy += y;
  }
  return [sx / ring.length, sy / ring.length];
}

export const MESH_NODES: MeshNode[] = [];
VN_GEO.provinces.forEach((p, idx) => {
  if (p.rings.length === 0) return;
  // Pick the largest ring per province for its primary centroid
  let mainRing = p.rings[0];
  for (const r of p.rings) {
    if (r.length > mainRing.length) mainRing = r;
  }
  const [lon, lat] = ringCentroid(mainRing);
  const [mx, my] = geoToMapPx(lon, lat, BASEMAP_META);
  MESH_NODES.push({
    x: mx,
    y: my,
    r: 1.8 + seeded(idx) * 2.1,
    phase: seeded(idx + 99) * Math.PI * 2,
  });

  // Add 1-2 secondary sub-nodes inside larger provinces for rich mesh density
  if (mainRing.length > 18) {
    for (let k = 0; k < 2; k++) {
      const jitterLon = (seeded(idx * 17 + k * 5) - 0.5) * 0.52;
      const jitterLat = (seeded(idx * 23 + k * 9) - 0.5) * 0.45;
      const [sx, sy] = geoToMapPx(lon + jitterLon, lat + jitterLat, BASEMAP_META);
      MESH_NODES.push({
        x: sx,
        y: sy,
        r: 1.1 + seeded(idx * 31 + k) * 1.4,
        phase: seeded(idx * 41 + k) * Math.PI * 2,
      });
    }
  }
});

export const MESH_EDGES: MeshEdge[] = [];
for (let i = 0; i < MESH_NODES.length; i++) {
  const a = MESH_NODES[i];
  const dists: Array<{ j: number; d: number }> = [];
  for (let j = i + 1; j < MESH_NODES.length; j++) {
    const b = MESH_NODES[j];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d > 8 && d < 62) dists.push({ j, d });
  }
  dists.sort((u, v) => u.d - v.d);
  for (const item of dists.slice(0, 3)) {
    const b = MESH_NODES[item.j];
    MESH_EDGES.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
}
