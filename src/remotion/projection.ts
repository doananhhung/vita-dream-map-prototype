export interface MercatorBounds {
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

export interface BasemapMeta {
  source: string;
  projection: string;
  zoom: number;
  width: number;
  height: number;
  boundsDeg: {
    west: number;
    east: number;
    north: number;
    south: number;
  };
  boundsMerc: MercatorBounds;
}

export const PERSPECTIVE_PX = 1450;
export const MIN_DISTANCE_KM = 500;
export const MAX_DISTANCE_KM = 12000;

/**
 * Logarithmic mapping between intuitive camera distance (km above Earth)
 * and Web Mercator zoom level.
 *   500 km   -> z ~5.65 (close Vietnam frame)
 *   2,400 km -> z ~3.72 (Southeast Asia)
 *   5,000 km -> z ~2.83 (continental Asia & Pacific)
 *   10,000 km -> z ~1.98 (near-global hemisphere)
 */
export function distanceKmToZoom(distanceKm: number): number {
  const clamped = Math.max(MIN_DISTANCE_KM, Math.min(MAX_DISTANCE_KM, distanceKm));
  return Math.max(1.75, Math.min(5.7, 5.65 - Math.log2(clamped / MIN_DISTANCE_KM) * 0.85));
}

export function zoomToDistanceKm(zoom: number): number {
  const km = MIN_DISTANCE_KM * Math.pow(2, (5.65 - zoom) / 0.85);
  return Math.round(Math.max(MIN_DISTANCE_KM, Math.min(MAX_DISTANCE_KM, km)));
}

export function lonToMercX(lon: number): number {
  return (lon + 180) / 360;
}

export function latToMercY(lat: number): number {
  const clamped = Math.max(-85, Math.min(85, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

/** Projects [lon, lat] directly into pixel coordinates inside the basemap raster */
export function geoToMapPx(
  lon: number,
  lat: number,
  meta: BasemapMeta,
): [number, number] {
  const { xMin, xMax, yMin, yMax } = meta.boundsMerc;
  const mx = ((lonToMercX(lon) - xMin) / (xMax - xMin)) * meta.width;
  const my = ((latToMercY(lat) - yMin) / (yMax - yMin)) * meta.height;
  return [mx, my];
}

/** Zoom level relative to the basemap's native tile zoom (z=6 -> scale 1.0) */
export function zoomToScale(zoom: number, baseZoom: number): number {
  return Math.pow(2, zoom - baseZoom);
}

/**
 * Exact screen-space projection matching CSS:
 * perspective(PERSPECTIVE_PX) rotateX(tiltDeg) scale(scale) translate(W/2 - camMx, H/2 - camMy)
 * Keeps text labels razor sharp in 2D while locking tightly to tilted 3D map features.
 */
export function mapPxToScreen(
  mx: number,
  my: number,
  camMx: number,
  camMy: number,
  scale: number,
  tiltDeg: number,
  viewW: number,
  viewH: number,
  perspectivePx: number = PERSPECTIVE_PX,
): { x: number; y: number; k: number } {
  const dx = (mx - camMx) * scale;
  const dy = (my - camMy) * scale;
  const rad = (tiltDeg * Math.PI) / 180;
  const y1 = dy * Math.cos(rad);
  const z1 = dy * Math.sin(rad);
  const denom = Math.max(200, perspectivePx - z1);
  const k = perspectivePx / denom;
  return {
    x: viewW / 2 + dx * k,
    y: viewH / 2 + y1 * k,
    k,
  };
}

/** Converts an array of [lon, lat] ring points into an SVG path string in map pixels */
export function ringToSvgPath(
  ring: Array<[number, number]>,
  meta: BasemapMeta,
): string {
  if (ring.length === 0) return '';
  let d = '';
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = geoToMapPx(ring[i][0], ring[i][1], meta);
    d += i === 0 ? `M${x.toFixed(1)},${y.toFixed(1)}` : `L${x.toFixed(1)},${y.toFixed(1)}`;
  }
  return d + 'Z';
}
