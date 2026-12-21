import React, { useEffect, useMemo, useRef, useState } from 'react';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import {
  AbsoluteFill,
  Easing,
  continueRender,
  delayRender,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { ShotSpec } from '../specs/types';
import {
  BASEMAP_META,
  HOANG_SA_ISLET_POINTS,
  MESH_EDGES,
  MESH_NODES,
  TRUONG_SA_ISLET_POINTS,
  VN_GEO,
} from './map-assets';
import {
  PERSPECTIVE_PX,
  distanceKmToZoom,
  geoToMapPx,
  mapPxToScreen,
  zoomToScale,
} from './projection';

export type VnDataNetworkProps = {
  spec: ShotSpec;
  /** Allows Vite web preview to pass a relative public URL (`./data/basemap-dark.jpg`) */
  basemapSrc?: string;
  /** Global low-zoom satellite raster (`./data/world-dark.jpg`) */
  worldBasemapSrc?: string;
};

const FONT_STACK =
  '"Be Vietnam Pro", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const MONO_STACK =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

// Constant small tilted canvas size (1.53 MP) covers the full 1280x720 viewport even at 24deg tilt.
// Eliminates Chrome 16,384px texture cache limits, blank tiles, and SVG blur stalls completely.
const PLANE_W = 1600;
const PLANE_H = 960;

// Pre-compute numeric province ring arrays once in BASEMAP_META pixel space for ultra-fast Canvas rendering
const PROVINCE_RINGS_PX: Array<Array<[number, number]>> = [];
for (const p of VN_GEO.provinces) {
  for (const ring of p.rings) {
    if (ring.length < 3) continue;
    PROVINCE_RINGS_PX.push(
      ring.map(([lon, lat]) => geoToMapPx(lon, lat, BASEMAP_META)),
    );
  }
}

const WORLD_PX_W =
  BASEMAP_META.width / (BASEMAP_META.boundsMerc.xMax - BASEMAP_META.boundsMerc.xMin);
const WORLD_PX_H =
  BASEMAP_META.height / (BASEMAP_META.boundsMerc.yMax - BASEMAP_META.boundsMerc.yMin);
const WORLD_LEFT = -BASEMAP_META.boundsMerc.xMin * WORLD_PX_W;
const WORLD_TOP = -BASEMAP_META.boundsMerc.yMin * WORLD_PX_H;

function buildPath2D(rings: Array<Array<[number, number]>>): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  const path = new Path2D();
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i++) {
      if (i === 0) path.moveTo(ring[i][0], ring[i][1]);
      else path.lineTo(ring[i][0], ring[i][1]);
    }
    path.closePath();
  }
  return path;
}

function curveControlPoint(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  bend: number,
): [number, number] {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  return [mx + (-dy / len) * bend, my + (dx / len) * bend];
}

function quadBezierPoint(
  t: number,
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
): [number, number] {
  const u = 1 - t;
  return [
    u * u * x1 + 2 * u * t * cx + t * t * x2,
    u * u * y1 + 2 * u * t * cy + t * t * y2,
  ];
}

function createFeatheredImage(img: HTMLImageElement): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth || BASEMAP_META.width;
  c.height = img.naturalHeight || BASEMAP_META.height;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  ctx.drawImage(img, 0, 0, c.width, c.height);

  // Soft edge feather baked once into offscreen canvas so blending over the world map has 0 seam & 0 per-frame cost
  ctx.globalCompositeOperation = 'destination-in';
  const gx = ctx.createLinearGradient(0, 0, c.width, 0);
  gx.addColorStop(0, 'rgba(0,0,0,0)');
  gx.addColorStop(0.07, 'rgba(0,0,0,1)');
  gx.addColorStop(0.93, 'rgba(0,0,0,1)');
  gx.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gx;
  ctx.fillRect(0, 0, c.width, c.height);

  const gy = ctx.createLinearGradient(0, 0, 0, c.height);
  gy.addColorStop(0, 'rgba(0,0,0,0)');
  gy.addColorStop(0.07, 'rgba(0,0,0,1)');
  gy.addColorStop(0.93, 'rgba(0,0,0,1)');
  gy.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gy;
  ctx.fillRect(0, 0, c.width, c.height);

  ctx.globalCompositeOperation = 'source-over';
  return c;
}

interface LoadedRasters {
  world: HTMLImageElement | null;
  regional: HTMLCanvasElement | HTMLImageElement | null;
}

export const VnDataNetworkScene: React.FC<VnDataNetworkProps> = ({
  spec,
  basemapSrc,
  worldBasemapSrc,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const timeSec = frame / fps;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const resolvedBasemapSrc = basemapSrc ?? staticFile('data/basemap-dark.jpg');
  const resolvedWorldSrc = worldBasemapSrc ?? staticFile('data/world-dark.jpg');

  const [rasters, setRasters] = useState<LoadedRasters>({
    world: null,
    regional: null,
  });

  // Load both satellite rasters once and block Remotion CLI frames until ready
  useEffect(() => {
    let active = true;
    const handle = delayRender('Loading satellite basemaps');

    const loadImg = (src: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = (e) => reject(e);
        img.src = src;
      });

    Promise.allSettled([loadImg(resolvedWorldSrc), loadImg(resolvedBasemapSrc)])
      .then(([wRes, rRes]) => {
        if (!active) return;
        const world = wRes.status === 'fulfilled' ? wRes.value : null;
        const regionalRaw = rRes.status === 'fulfilled' ? rRes.value : null;
        const regional = regionalRaw ? createFeatheredImage(regionalRaw) : null;
        setRasters({ world, regional });
      })
      .finally(() => {
        continueRender(handle);
      });

    return () => {
      active = false;
    };
  }, [resolvedWorldSrc, resolvedBasemapSrc]);

  const combinedPath2D = useMemo(() => buildPath2D(PROVINCE_RINGS_PX), []);
  const hoangSaAnchorPx = useMemo(
    () =>
      geoToMapPx(
        VN_GEO.archipelagos.hoangSa.anchor[0],
        VN_GEO.archipelagos.hoangSa.anchor[1],
        BASEMAP_META,
      ),
    [],
  );
  const truongSaAnchorPx = useMemo(
    () =>
      geoToMapPx(
        VN_GEO.archipelagos.truongSa.anchor[0],
        VN_GEO.archipelagos.truongSa.anchor[1],
        BASEMAP_META,
      ),
    [],
  );

  // Camera math
  const effectiveFromZoom =
    typeof spec.camera.startDistanceKm === 'number'
      ? distanceKmToZoom(spec.camera.startDistanceKm)
      : spec.camera.fromZoom;

  const tiltDistanceFactor = interpolate(effectiveFromZoom, [1.85, 4.4], [0.18, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const effectiveFromTiltDeg = spec.camera.fromTiltDeg * tiltDistanceFactor;

  const zoomProgress = interpolate(frame, [0, Math.round(fps * 8.5)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.inOut(Easing.cubic),
  });
  const driftProgress = interpolate(
    frame,
    [Math.round(fps * 8.5), durationInFrames - 1],
    [0, 1],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  const zoom =
    interpolate(zoomProgress, [0, 1], [effectiveFromZoom, spec.camera.toZoom]) +
    driftProgress * 0.08;
  const tiltDeg =
    interpolate(zoomProgress, [0, 1], [effectiveFromTiltDeg, spec.camera.toTiltDeg]) -
    driftProgress * 1.4;

  const camLon = interpolate(
    zoomProgress,
    [0, 1],
    [spec.camera.fromCenter[0], spec.camera.toCenter[0]],
  );
  const camLat = interpolate(
    zoomProgress,
    [0, 1],
    [spec.camera.fromCenter[1], spec.camera.toCenter[1]],
  );

  const scale = zoomToScale(zoom, BASEMAP_META.zoom);
  const toScale = zoomToScale(spec.camera.toZoom, BASEMAP_META.zoom);
  const labelZoomFactor = Math.max(0.68, Math.min(1.16, scale / toScale));
  const [camMx, camMy] = geoToMapPx(camLon, camLat, BASEMAP_META);

  // Cross-fade regional high-res raster smoothly while keeping world layer drawn underneath
  // until the regional tile fully covers the 1600x960 canvas (zoom >= 5.55).
  const regionalOpacity = interpolate(zoom, [3.2, 4.4], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  // Strict non-overlapping windows: VIỆT NAM beacon disappears cleanly before city labels fade in
  const countryLabelOpacity = interpolate(zoom, [3.1, 3.55], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const detailLabelsOpacity = interpolate(zoom, [3.7, 4.3], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  const activePins = spec.pins.filter((p) => p.enabled !== false);
  const pinById = new Map(activePins.map((p) => [p.id, p]));

  // Draw the entire 2.5D map plane (world wrap + feathered regional + borders + clipped mesh + islands + arcs)
  // onto ONE fixed 1600x960 Canvas 2D surface -> zero GPU tile thrashing, silky 30-60fps live playback.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#050c17';
    ctx.fillRect(0, 0, PLANE_W, PLANE_H);

    // Map pixel space -> centered 1600x960 plane coordinates
    ctx.save();
    ctx.translate(PLANE_W / 2, PLANE_H / 2);
    ctx.scale(scale, scale);
    ctx.translate(-camMx, -camMy);

    // 1. Global world basemap (always kept behind regional tile so feathered edges never expose black void)
    const showWorldLayer = Boolean(rasters.world);
    if (rasters.world && showWorldLayer) {
      const worldLeftOnScreen = (WORLD_LEFT - camMx) * scale + PLANE_W / 2;
      const worldDrawW = WORLD_PX_W * scale;
      // Draw only wrap copies that actually intersect [0..PLANE_W]
      const minWrap = Math.floor(-worldLeftOnScreen / worldDrawW);
      const maxWrap = Math.floor((PLANE_W - worldLeftOnScreen) / worldDrawW);
      for (let w = minWrap; w <= maxWrap; w++) {
        ctx.drawImage(
          rasters.world,
          WORLD_LEFT + w * WORLD_PX_W,
          WORLD_TOP,
          WORLD_PX_W + 1.5 / Math.max(0.05, scale),
          WORLD_PX_H,
        );
      }
    }

    // 2. High-detail Vietnam / Southeast Asia regional basemap (softly feathered edges)
    if (rasters.regional && regionalOpacity > 0.005) {
      ctx.globalAlpha = regionalOpacity;
      ctx.drawImage(rasters.regional, 0, 0, BASEMAP_META.width, BASEMAP_META.height);
      ctx.globalAlpha = 1;
    }

    // 3. Soft outer Vietnam national glow (multi-pass crisp vector strokes, NO slow Gaussian blur filter)
    if (combinedPath2D) {
      const invS = 1 / Math.max(0.15, scale);
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // Faint brand tint inside Vietnam territory
      ctx.fillStyle = spec.theme.primaryGlow;
      ctx.globalAlpha = 0.09;
      ctx.fill(combinedPath2D);
      ctx.globalAlpha = 1;

      // Exterior soft glow stroke (drawn thick first, then interior gets overlaid below)
      ctx.strokeStyle = spec.theme.borderColor;
      ctx.lineWidth = Math.min(18, 6.5 * invS);
      ctx.globalAlpha = 0.14;
      ctx.stroke(combinedPath2D);

      ctx.lineWidth = Math.min(9, 3.0 * invS);
      ctx.globalAlpha = 0.34;
      ctx.stroke(combinedPath2D);

      ctx.lineWidth = Math.min(4.5, 1.55 * invS);
      ctx.globalAlpha = 0.92;
      ctx.stroke(combinedPath2D);
      ctx.globalAlpha = 1;

      // Repaint clean satellite inside mainland so internal province strokes disappear when toggled off
      ctx.save();
      ctx.clip(combinedPath2D);
      if (rasters.world && showWorldLayer) {
        ctx.drawImage(rasters.world, WORLD_LEFT, WORLD_TOP, WORLD_PX_W, WORLD_PX_H);
      }
      if (rasters.regional && regionalOpacity > 0.005) {
        ctx.globalAlpha = regionalOpacity;
        ctx.drawImage(rasters.regional, 0, 0, BASEMAP_META.width, BASEMAP_META.height);
        ctx.globalAlpha = 1;
      }
      ctx.fillStyle = spec.theme.primaryGlow;
      ctx.globalAlpha = 0.08;
      ctx.fill(combinedPath2D);
      ctx.restore();

      // 4. Optional 63 internal province borders (crisp amber dashed lines)
      if (spec.showProvinceBorders && zoom >= 2.8) {
        ctx.save();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = Math.min(3.0, 1.05 * invS);
        ctx.globalAlpha = Math.min(0.68, interpolate(zoom, [2.8, 4.0], [0.2, 0.68]));
        ctx.setLineDash([4 * invS, 3 * invS]);
        ctx.stroke(combinedPath2D);
        ctx.restore();
      }

      // 5. Data network mesh strictly clipped inside Vietnam mainland
      if (spec.showNetworkMesh) {
        ctx.save();
        ctx.clip(combinedPath2D);

        ctx.strokeStyle = spec.theme.nodeColor;
        ctx.lineWidth = Math.min(2.2, 0.72 * invS);
        ctx.globalAlpha = 0.42;
        ctx.beginPath();
        for (const e of MESH_EDGES) {
          ctx.moveTo(e.x1, e.y1);
          ctx.lineTo(e.x2, e.y2);
        }
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        for (const n of MESH_NODES) {
          const pulse = 0.6 + 0.4 * Math.sin(timeSec * 3.1 + n.phase);
          ctx.globalAlpha = 0.5 + 0.45 * pulse;
          ctx.beginPath();
          ctx.arc(n.x, n.y, n.r * (0.85 + 0.25 * pulse), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // 6. Hoang Sa & Truong Sa sovereignty islets + halos + dashed links
    const invS = 1 / Math.max(0.2, scale);
    const daNangGeo = pinById.get('danang')?.coord ?? [108.21, 16.05];
    const nhaTrangGeo = pinById.get('nhatrang')?.coord ?? [109.19, 12.24];
    const daNangPx = geoToMapPx(daNangGeo[0], daNangGeo[1], BASEMAP_META);
    const nhaTrangPx = geoToMapPx(nhaTrangGeo[0], nhaTrangGeo[1], BASEMAP_META);

    // Subtle soft halos
    const drawHalo = (cx: number, cy: number, rx: number, ry: number) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(rx, ry);
      const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      grad.addColorStop(0, spec.theme.islandColor);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = spec.theme.islandColor;
      ctx.lineWidth = 1.05 * invS;
      ctx.globalAlpha = 0.58;
      ctx.setLineDash([4.5 * invS, 4.5 * invS]);
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    };
    drawHalo(hoangSaAnchorPx[0], hoangSaAnchorPx[1], 50, 38);
    drawHalo(truongSaAnchorPx[0], truongSaAnchorPx[1], 98, 68);

    // Dashed sovereignty connectors
    ctx.save();
    ctx.strokeStyle = spec.theme.islandColor;
    ctx.lineWidth = 0.95 * invS;
    ctx.globalAlpha = 0.42;
    ctx.setLineDash([4 * invS, 5 * invS]);
    ctx.beginPath();
    ctx.moveTo(daNangPx[0], daNangPx[1]);
    ctx.lineTo(hoangSaAnchorPx[0], hoangSaAnchorPx[1]);
    ctx.moveTo(nhaTrangPx[0], nhaTrangPx[1]);
    ctx.lineTo(truongSaAnchorPx[0], truongSaAnchorPx[1]);
    ctx.stroke();
    ctx.restore();

    // Islet dots (softly scale alpha when zoomed far out so Vietnam beacon stays clean)
    const isletFade = Math.max(0.32, regionalOpacity);
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = 0.9 * isletFade;
    for (const it of HOANG_SA_ISLET_POINTS) {
      ctx.beginPath();
      ctx.arc(it.px[0], it.px[1], Math.min(8, Math.max(2.0, 2.2 * invS)), 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < TRUONG_SA_ISLET_POINTS.length; i++) {
      const it = TRUONG_SA_ISLET_POINTS[i];
      ctx.fillStyle = i % 5 === 0 ? '#ffffff' : spec.theme.islandColor;
      ctx.globalAlpha = (i % 5 === 0 ? 0.92 : 0.72) * isletFade;
      ctx.beginPath();
      ctx.arc(
        it.px[0],
        it.px[1],
        Math.min(7, i % 5 === 0 ? 2.1 * invS : 1.3 * invS),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // 7. Animated primary backbone arcs + traveling data packets (multi-pass glow, zero SVG blur!)
    for (let idx = 0; idx < spec.edges.length; idx++) {
      const edge = spec.edges[idx];
      const a = pinById.get(edge.from);
      const b = pinById.get(edge.to);
      if (!a || !b) continue;
      const [x1, y1] = geoToMapPx(a.coord[0], a.coord[1], BASEMAP_META);
      const [x2, y2] = geoToMapPx(b.coord[0], b.coord[1], BASEMAP_META);
      const bend = edge.primary
        ? edge.from === 'hanoi'
          ? 28
          : edge.from === 'danang'
            ? 14
            : 10
        : -22;
      const [cx, cy] = curveControlPoint(x1, y1, x2, y2, bend);

      // Soft outer glow stroke
      ctx.strokeStyle = edge.primary
        ? spec.theme.primaryGlow
        : spec.theme.secondaryGlow;
      ctx.lineCap = 'round';
      ctx.lineWidth = (edge.primary ? 9 : 5) * invS;
      ctx.globalAlpha = edge.primary ? 0.22 : 0.14;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(cx, cy, x2, y2);
      ctx.stroke();

      // Core colored arc
      ctx.lineWidth = (edge.primary ? 2.8 : 1.6) * invS;
      ctx.globalAlpha = edge.primary ? 0.94 : 0.68;
      ctx.stroke();

      // Animated dashed pulse overlay
      ctx.save();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = (edge.primary ? 1.05 : 0.65) * invS;
      ctx.globalAlpha = 0.68;
      ctx.setLineDash([10 * invS, 18 * invS]);
      ctx.lineDashOffset = -timeSec * 36 * invS;
      ctx.stroke();
      ctx.restore();

      // Moving white packet dot
      const packetT = (((timeSec * 0.42 + idx * 0.27) % 1) + 1) % 1;
      const [px, py] = quadBezierPoint(packetT, x1, y1, cx, cy, x2, y2);
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.95;
      ctx.beginPath();
      ctx.arc(px, py, (edge.primary ? 3.5 : 2.3) * invS, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }, [
    rasters,
    combinedPath2D,
    hoangSaAnchorPx,
    truongSaAnchorPx,
    scale,
    camMx,
    camMy,
    zoom,
    regionalOpacity,
    spec,
    timeSec,
    pinById,
  ]);

  // Project pins & archipelago labels cleanly into 2D screen space (matching CSS perspective rotateX on the 1600x960 canvas)
  const projectedPins = activePins.map((pin) => {
    const [mx, my] = geoToMapPx(pin.coord[0], pin.coord[1], BASEMAP_META);
    const scr = mapPxToScreen(mx, my, camMx, camMy, scale, tiltDeg, width, height);
    const reveal =
      pin.appearAtSec <= 0
        ? 1
        : interpolate(timeSec, [pin.appearAtSec, pin.appearAtSec + 0.55], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: Easing.out(Easing.cubic),
          });
    return { ...pin, scr, reveal };
  });

  const hoangSaScr = mapPxToScreen(
    hoangSaAnchorPx[0],
    hoangSaAnchorPx[1],
    camMx,
    camMy,
    scale,
    tiltDeg,
    width,
    height,
  );
  const truongSaScr = mapPxToScreen(
    truongSaAnchorPx[0],
    truongSaAnchorPx[1],
    camMx,
    camMy,
    scale,
    tiltDeg,
    width,
    height,
  );
  const vnBeaconPx = geoToMapPx(107.6, 15.8, BASEMAP_META);
  const vnBeaconScr = mapPxToScreen(
    vnBeaconPx[0],
    vnBeaconPx[1],
    camMx,
    camMy,
    scale,
    tiltDeg,
    width,
    height,
  );

  const introOpacity = interpolate(frame, [0, 6], [0.85, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#050c17',
        overflow: 'hidden',
        fontFamily: FONT_STACK,
        opacity: introOpacity,
      }}
    >
      {/* Single constant-size 1600x960 Canvas 2D plane tilted in 2.5D perspective */}
      <canvas
        ref={canvasRef}
        width={PLANE_W}
        height={PLANE_H}
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: PLANE_W,
          height: PLANE_H,
          transformOrigin: 'center center',
          transform: `translate(-50%, -50%) perspective(${PERSPECTIVE_PX}px) rotateX(${tiltDeg}deg)`,
          willChange: 'transform',
          display: 'block',
        }}
      />

      {/* Atmospheric vignette + edge darkening (screen space) */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background:
            'radial-gradient(ellipse at 54% 48%, rgba(5,12,23,0) 42%, rgba(4,9,18,0.58) 86%, rgba(3,7,14,0.86) 100%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background:
            'linear-gradient(180deg, rgba(4,10,20,0.46) 0%, rgba(4,10,20,0) 18%, rgba(4,10,20,0) 76%, rgba(4,10,20,0.7) 100%)',
        }}
      />

      {/* Razor-sharp 2D Screen-Space Pin Anchors & Leader Lines */}
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
      >
        {countryLabelOpacity > 0.01 && (
          <g opacity={countryLabelOpacity}>
            <circle
              cx={vnBeaconScr.x}
              cy={vnBeaconScr.y}
              r={18 + ((timeSec * 0.75) % 1) * 44}
              fill="none"
              stroke={spec.theme.primaryGlow}
              strokeWidth={1.6}
              strokeOpacity={0.7 * (1 - ((timeSec * 0.75) % 1))}
            />
            <circle
              cx={vnBeaconScr.x}
              cy={vnBeaconScr.y}
              r={8}
              fill={spec.theme.primaryGlow}
              fillOpacity={0.4}
            />
            <circle cx={vnBeaconScr.x} cy={vnBeaconScr.y} r={3.5} fill="#ffffff" />
          </g>
        )}

        <g opacity={detailLabelsOpacity}>
          {projectedPins.map((p) => {
            const pinFactor = labelZoomFactor * Math.max(0.84, Math.min(1.16, p.scr.k));
            const ox = p.labelOffset[0] * pinFactor;
            const oy = p.labelOffset[1] * pinFactor;
            const lx = p.scr.x + ox;
            const ly = p.scr.y + oy;
            const elbowX = p.scr.x + ox * 0.55;
            const pulse = (((timeSec * 0.9 + p.appearAtSec) % 1) + 1) % 1;
            const hubRadius = (p.isHub ? 5.5 : 4.0) * pinFactor;
            const ringColor = p.isHub
              ? spec.theme.primaryGlow
              : spec.theme.secondaryGlow;
            return (
              <g key={`pin-${p.id}`} opacity={p.reveal}>
                {p.isHub && (
                  <circle
                    cx={p.scr.x}
                    cy={p.scr.y}
                    r={(18 + pulse * 14) * pinFactor}
                    fill={ringColor}
                    fillOpacity={0.22 * (1 - pulse)}
                  />
                )}
                {p.isHub && (
                  <circle
                    cx={p.scr.x}
                    cy={p.scr.y}
                    r={12 * pinFactor}
                    fill={ringColor}
                    fillOpacity={0.34}
                  />
                )}
                <circle
                  cx={p.scr.x}
                  cy={p.scr.y}
                  r={hubRadius + 2.5 * pinFactor}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth={1.6}
                  strokeOpacity={0.95}
                />
                <circle cx={p.scr.x} cy={p.scr.y} r={hubRadius * 0.72} fill="#ffffff" />
                <polyline
                  points={`${p.scr.x.toFixed(1)},${p.scr.y.toFixed(1)} ${elbowX.toFixed(1)},${ly.toFixed(1)} ${lx.toFixed(1)},${ly.toFixed(1)}`}
                  fill="none"
                  stroke="#f8fafc"
                  strokeWidth={1.25}
                  strokeOpacity={0.82}
                />
                <circle cx={lx} cy={ly} r={2.2 * pinFactor} fill="#f8fafc" />
              </g>
            );
          })}
        </g>

        {spec.archipelagos.enabled && (
          <g opacity={detailLabelsOpacity}>
            {[
              { scr: hoangSaScr, off: spec.archipelagos.hoangSaOffset, key: 'hs' },
              { scr: truongSaScr, off: spec.archipelagos.truongSaOffset, key: 'ts' },
            ].map((item) => {
              const f = labelZoomFactor * Math.max(0.84, Math.min(1.16, item.scr.k));
              const lx = item.scr.x + item.off[0] * f;
              const ly = item.scr.y + item.off[1] * f;
              return (
                <g key={item.key}>
                  <line
                    x1={item.scr.x}
                    y1={item.scr.y}
                    x2={lx}
                    y2={ly}
                    stroke={spec.theme.islandColor}
                    strokeWidth={1.1}
                    strokeOpacity={0.78}
                  />
                  <circle
                    cx={item.scr.x}
                    cy={item.scr.y}
                    r={3.2 * f}
                    fill={spec.theme.islandColor}
                  />
                </g>
              );
            })}
          </g>
        )}
      </svg>

      {/* Single country beacon label when zoomed far out */}
      {countryLabelOpacity > 0.01 && (
        <div
          style={{
            position: 'absolute',
            left: vnBeaconScr.x,
            top: vnBeaconScr.y - 28,
            transform: 'translate(-50%, -100%)',
            opacity: countryLabelOpacity,
            pointerEvents: 'none',
            padding: '4px 10px',
            borderRadius: 999,
            backgroundColor: 'rgba(8, 16, 30, 0.82)',
            border: `1px solid ${spec.theme.primaryGlow}`,
            color: '#ffffff',
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: '0.14em',
            whiteSpace: 'nowrap',
            boxShadow: '0 0 18px rgba(0,0,0,0.65)',
          }}
        >
          {spec.language === 'en' ? 'VIETNAM' : 'VIỆT NAM'}
        </div>
      )}

      {/* 2D HTML City Labels */}
      {detailLabelsOpacity > 0.01 &&
        projectedPins.map((p) => {
          const pinFactor = labelZoomFactor * Math.max(0.84, Math.min(1.16, p.scr.k));
          const textScale =
            labelZoomFactor * Math.pow(Math.max(0.86, Math.min(1.14, p.scr.k)), 0.55);
          const lx = p.scr.x + p.labelOffset[0] * pinFactor;
          const ly = p.scr.y + p.labelOffset[1] * pinFactor;
          const isRightAlign = p.align === 'right';
          return (
            <div
              key={`lbl-${p.id}`}
              style={{
                position: 'absolute',
                left: isRightAlign ? undefined : lx + 8 * pinFactor,
                right: isRightAlign ? width - lx + 8 * pinFactor : undefined,
                top: ly,
                transform: 'translateY(-50%)',
                opacity: p.reveal * detailLabelsOpacity,
                color: spec.theme.labelColor,
                fontSize: (p.isHub ? 20 : 17) * textScale,
                fontWeight: 700,
                letterSpacing: '0.06em',
                whiteSpace: 'nowrap',
                textShadow:
                  '0 2px 10px rgba(0,0,0,0.92), 0 0 18px rgba(0,0,0,0.65)',
              }}
            >
              {p.label}
            </div>
          );
        })}

      {/* Archipelago sovereignty labels */}
      {spec.archipelagos.enabled && detailLabelsOpacity > 0.01 && (
        <>
          {[
            {
              key: 'hs-lbl',
              scr: hoangSaScr,
              off: spec.archipelagos.hoangSaOffset,
              title: spec.archipelagos.hoangSaLabel,
              sub: spec.archipelagos.hoangSaSub,
            },
            {
              key: 'ts-lbl',
              scr: truongSaScr,
              off: spec.archipelagos.truongSaOffset,
              title: spec.archipelagos.truongSaLabel,
              sub: spec.archipelagos.truongSaSub,
            },
          ].map((item) => {
            const f = labelZoomFactor * Math.max(0.84, Math.min(1.16, item.scr.k));
            const tf =
              labelZoomFactor * Math.pow(Math.max(0.86, Math.min(1.14, item.scr.k)), 0.55);
            return (
              <div
                key={item.key}
                style={{
                  position: 'absolute',
                  left: item.scr.x + item.off[0] * f + 6 * f,
                  top: item.scr.y + item.off[1] * f,
                  transform: 'translateY(-50%)',
                  opacity: detailLabelsOpacity,
                  pointerEvents: 'none',
                  whiteSpace: 'nowrap',
                }}
              >
                <div
                  style={{
                    color: spec.theme.islandColor,
                    fontSize: 13.5 * tf,
                    fontWeight: 700,
                    letterSpacing: '0.08em',
                    textShadow: '0 1px 8px rgba(0,0,0,0.95)',
                  }}
                >
                  {item.title}
                </div>
                <div
                  style={{
                    color: '#cbd5e1',
                    fontSize: 11 * tf,
                    fontWeight: 500,
                    letterSpacing: '0.04em',
                    textShadow: '0 1px 6px rgba(0,0,0,0.95)',
                  }}
                >
                  {item.sub}
                </div>
              </div>
            );
          })}
        </>
      )}

      {/* Top-Left Brand + Headline HUD */}
      <div
        style={{
          position: 'absolute',
          left: 34,
          top: 28,
          maxWidth: 385,
        }}
      >
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            marginBottom: 7,
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: '50%',
              backgroundColor: spec.theme.primaryGlow,
              boxShadow: `0 0 12px ${spec.theme.primaryGlow}`,
            }}
          />
          <span
            style={{
              color: '#e2e8f0',
              fontSize: 11.5,
              fontWeight: 700,
              letterSpacing: '0.18em',
              fontFamily: MONO_STACK,
            }}
          >
            {spec.theme.brandName}
          </span>
        </div>
        <div
          style={{
            color: '#ffffff',
            fontSize: 19.5,
            fontWeight: 700,
            lineHeight: 1.28,
            textShadow: '0 2px 12px rgba(0,0,0,0.85)',
          }}
        >
          {spec.theme.headline}
        </div>
        <div
          style={{
            marginTop: 5,
            color: '#94a3b8',
            fontSize: 11.5,
            fontWeight: 500,
            textShadow: '0 1px 8px rgba(0,0,0,0.85)',
          }}
        >
          {spec.theme.subtitle}
        </div>
      </div>

      {/* Top-Right Compact Technical Chip */}
      <div
        style={{
          position: 'absolute',
          right: 32,
          top: 28,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 12px',
          borderRadius: 6,
          backgroundColor: 'rgba(10, 18, 32, 0.72)',
          border: '1px solid rgba(148, 163, 184, 0.28)',
          color: '#e2e8f0',
          fontSize: 11,
          fontFamily: MONO_STACK,
          letterSpacing: '0.04em',
        }}
      >
        <span
          style={{
            width: 6,
            height: 6,
            borderRadius: '50%',
            backgroundColor: '#22c55e',
          }}
        />
        <span>REMOTION • EPSG:3857 • 0 CR VIDEO</span>
      </div>

      {/* Bottom-Left Source Line */}
      <div
        style={{
          position: 'absolute',
          left: 36,
          bottom: 22,
          color: '#94a3b8',
          fontSize: 10.5,
          fontFamily: MONO_STACK,
          letterSpacing: '0.02em',
        }}
      >
        Basemap: NASA Blue Marble • Boundary: GeoJSON (63 provinces, Hoàng Sa &amp; Trường Sa)
      </div>

      {/* Bottom-Right AI / Code Disclosure Label */}
      {spec.aiLabel.enabled && (
        <div
          style={{
            position: 'absolute',
            right: 32,
            bottom: 20,
            padding: '4px 10px',
            borderRadius: 4,
            backgroundColor: 'rgba(8, 15, 28, 0.78)',
            border: '1px solid rgba(148, 163, 184, 0.28)',
            color: '#cbd5e1',
            fontSize: 10.5,
            fontWeight: 500,
          }}
        >
          {spec.aiLabel.text}
        </div>
      )}

      {/* Bottom Progress Hairline */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: 3,
          backgroundColor: 'rgba(255,255,255,0.1)',
        }}
      >
        <div
          style={{
            height: '100%',
            width: `${((frame + 1) / durationInFrames) * 100}%`,
            backgroundColor: spec.theme.primaryGlow,
            boxShadow: `0 0 8px ${spec.theme.primaryGlow}`,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};
