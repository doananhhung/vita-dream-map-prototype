import React from 'react';
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/700.css';
import {
  AbsoluteFill,
  Easing,
  Img,
  interpolate,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';
import { ShotSpec } from '../specs/types';
import {
  BASEMAP_META,
  COMBINED_MAINLAND_PATH,
  HOANG_SA_ISLET_POINTS,
  MAINLAND_PATHS,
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
  const nx = -dy / len;
  const ny = dx / len;
  return [mx + nx * bend, my + ny * bend];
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

export const VnDataNetworkScene: React.FC<VnDataNetworkProps> = ({
  spec,
  basemapSrc,
  worldBasemapSrc,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const timeSec = frame / fps;

  // Derive starting zoom from intuitive startDistanceKm when present
  const effectiveFromZoom =
    typeof spec.camera.startDistanceKm === 'number'
      ? distanceKmToZoom(spec.camera.startDistanceKm)
      : spec.camera.fromZoom;

  // Ease tilt down gently when far from Earth so orbital views stay clean with zero horizon gap
  const tiltDistanceFactor = interpolate(effectiveFromZoom, [1.85, 4.4], [0.18, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const effectiveFromTiltDeg = spec.camera.fromTiltDeg * tiltDistanceFactor;

  // Balanced cinematic dive curve (0s -> 9.0s), plus subtle alive drift to endframe (9.0s -> 12s)
  const zoomProgress = interpolate(frame, [0, Math.round(fps * 9.0)], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.bezier(0.32, 0.08, 0.24, 1),
  });
  const driftProgress = interpolate(
    frame,
    [Math.round(fps * 9.0), durationInFrames - 1],
    [0, 1],
    { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' },
  );

  const zoom =
    interpolate(zoomProgress, [0, 1], [effectiveFromZoom, spec.camera.toZoom]) +
    driftProgress * 0.08;
  const tiltDeg =
    interpolate(
      zoomProgress,
      [0, 1],
      [effectiveFromTiltDeg, spec.camera.toTiltDeg],
    ) -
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

  // Present right from frame 0 so labels zoom and track with the map continuously
  const introOpacity = interpolate(frame, [0, 6], [0.85, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const meshReveal = 1;
  const arcReveal = 1;
  const islandReveal = 1;
  const hudReveal = 1;

  // Transform origin stays fixed at map center -> exact match with mapPxToScreen()
  const mapTransform = `translate(-50%, -50%) perspective(${PERSPECTIVE_PX}px) rotateX(${tiltDeg}deg) scale(${scale}) translate(${BASEMAP_META.width / 2 - camMx}px, ${BASEMAP_META.height / 2 - camMy}px)`;

  const activePins = spec.pins.filter((p) => p.enabled !== false);
  const pinById = new Map(activePins.map((p) => [p.id, p]));

  const projectedPins = activePins.map((pin) => {
    const [mx, my] = geoToMapPx(pin.coord[0], pin.coord[1], BASEMAP_META);
    const scr = mapPxToScreen(
      mx,
      my,
      camMx,
      camMy,
      scale,
      tiltDeg,
      width,
      height,
    );
    const reveal =
      pin.appearAtSec <= 0
        ? 1
        : interpolate(
            timeSec,
            [pin.appearAtSec, pin.appearAtSec + 0.55],
            [0, 1],
            {
              extrapolateLeft: 'clamp',
              extrapolateRight: 'clamp',
              easing: Easing.out(Easing.cubic),
            },
          );
    return { ...pin, mx, my, scr, reveal };
  });

  const hoangSaAnchorPx = geoToMapPx(
    VN_GEO.archipelagos.hoangSa.anchor[0],
    VN_GEO.archipelagos.hoangSa.anchor[1],
    BASEMAP_META,
  );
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

  const truongSaAnchorPx = geoToMapPx(
    VN_GEO.archipelagos.truongSa.anchor[0],
    VN_GEO.archipelagos.truongSa.anchor[1],
    BASEMAP_META,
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

  // Subtle sovereignty reference anchors (Da Nang -> Hoang Sa, Nha Trang -> Truong Sa)
  const daNangGeo = pinById.get('danang')?.coord ?? [108.21, 16.05];
  const nhaTrangGeo = pinById.get('nhatrang')?.coord ?? [109.19, 12.24];
  const daNangPx = geoToMapPx(daNangGeo[0], daNangGeo[1], BASEMAP_META);
  const nhaTrangPx = geoToMapPx(nhaTrangGeo[0], nhaTrangGeo[1], BASEMAP_META);

  const resolvedBasemapSrc = basemapSrc ?? staticFile('data/basemap-dark.jpg');
  const resolvedWorldSrc = worldBasemapSrc ?? staticFile('data/world-dark.jpg');

  // Exact placement of the global z=3 Web Mercator world image behind the regional z=6 Vietnam tile
  const { xMin, xMax, yMin, yMax } = BASEMAP_META.boundsMerc;
  const worldPxW = BASEMAP_META.width / (xMax - xMin);
  const worldPxH = BASEMAP_META.height / (yMax - yMin);
  const worldLeft = -xMin * worldPxW;
  const worldTop = -yMin * worldPxH;

  // Cross-fade regional high-res basemap smoothly onto the global layer
  const regionalOpacity = interpolate(zoom, [2.75, 3.85], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // When far away from Earth, show a single clean VIETNAM beacon that cross-fades into the 5 city labels
  const countryLabelOpacity = interpolate(zoom, [3.15, 3.9], [1, 0], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const detailLabelsOpacity = interpolate(zoom, [3.45, 4.15], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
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

  return (
    <AbsoluteFill
      style={{
        backgroundColor: '#050c17',
        overflow: 'hidden',
        fontFamily: FONT_STACK,
        opacity: introOpacity,
      }}
    >
      {/* 2.5D Tilted World Plane (Global Raster + Regional High-Res Raster + Vector GeoJSON clipped strictly to Vietnam) */}
      <div
        style={{
          position: 'absolute',
          left: '50%',
          top: '50%',
          width: BASEMAP_META.width,
          height: BASEMAP_META.height,
          transformOrigin: 'center center',
          transform: mapTransform,
          willChange: 'transform',
        }}
      >
        {/* Seamless horizontal world wrap so even 12,000 km zoom shows zero side edges */}
        {[-1, 0, 1].map((wrapIdx) => (
          <Img
            key={`world-${wrapIdx}`}
            src={resolvedWorldSrc}
            style={{
              position: 'absolute',
              left: worldLeft + wrapIdx * worldPxW,
              top: worldTop,
              width: worldPxW,
              height: worldPxH,
              maxWidth: 'none',
              display: 'block',
              filter: 'contrast(1.08) brightness(0.92)',
              pointerEvents: 'none',
            }}
          />
        ))}

        {/* Regional high-detail Southeast Asia / Vietnam raster with feathered edges */}
        <Img
          src={resolvedBasemapSrc}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: BASEMAP_META.width,
            height: BASEMAP_META.height,
            display: 'block',
            opacity: regionalOpacity,
            filter: 'contrast(1.08) brightness(0.92)',
            WebkitMaskImage:
              'radial-gradient(ellipse 92% 92% at 50% 50%, rgba(0,0,0,1) 62%, rgba(0,0,0,0) 100%)',
            maskImage:
              'radial-gradient(ellipse 92% 92% at 50% 50%, rgba(0,0,0,1) 62%, rgba(0,0,0,0) 100%)',
          }}
        />

        <svg
          width={BASEMAP_META.width}
          height={BASEMAP_META.height}
          viewBox={`0 0 ${BASEMAP_META.width} ${BASEMAP_META.height}`}
          style={{
            position: 'absolute',
            inset: 0,
            overflow: 'visible',
          }}
        >
          <defs>
            <clipPath id="vn-mainland-clip">
              <path d={COMBINED_MAINLAND_PATH} />
            </clipPath>
            {/* Masks out interior province seams so the outer national border stays clean when province borders are toggled off */}
            <mask
              id="vn-outer-only-mask"
              maskUnits="userSpaceOnUse"
              x="0"
              y="0"
              width={BASEMAP_META.width}
              height={BASEMAP_META.height}
            >
              <rect
                x="0"
                y="0"
                width={BASEMAP_META.width}
                height={BASEMAP_META.height}
                fill="white"
              />
              <path
                d={COMBINED_MAINLAND_PATH}
                fill="black"
                stroke="black"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            </mask>
            <filter id="glow-primary" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="glow-border" x="-20%" y="-20%" width="140%" height="140%">
              <feGaussianBlur stdDeviation="3.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <radialGradient id="island-halo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor={spec.theme.islandColor} stopOpacity="0.28" />
              <stop offset="100%" stopColor={spec.theme.islandColor} stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Subtle dark tint fill inside Vietnam mainland to make glowing mesh pop */}
          <path
            d={COMBINED_MAINLAND_PATH}
            fill={spec.theme.primaryGlow}
            fillOpacity={0.07 * meshReveal}
          />

          {/* Internal 63 province borders (clearly distinct when toggled on/off) */}
          {spec.showProvinceBorders && (
            <g opacity={0.95}>
              {MAINLAND_PATHS.map((d, i) => (
                <path
                  key={`prov-${i}`}
                  d={d}
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth={1.15}
                  strokeOpacity={0.62}
                  strokeDasharray="3.5 2.5"
                />
              ))}
            </g>
          )}

          {/* Data Network Mesh STRICTLY clipped inside Vietnam's official mainland polygon */}
          {spec.showNetworkMesh && (
            <g clipPath="url(#vn-mainland-clip)" opacity={meshReveal}>
              {MESH_EDGES.map((e, i) => (
                <line
                  key={`me-${i}`}
                  x1={e.x1}
                  y1={e.y1}
                  x2={e.x2}
                  y2={e.y2}
                  stroke={spec.theme.nodeColor}
                  strokeWidth={0.75}
                  strokeOpacity={0.42}
                />
              ))}
              {MESH_NODES.map((n, i) => {
                const pulse = 0.6 + 0.4 * Math.sin(timeSec * 3.1 + n.phase);
                return (
                  <circle
                    key={`mn-${i}`}
                    cx={n.x}
                    cy={n.y}
                    r={n.r * (0.85 + 0.25 * pulse)}
                    fill="#ffffff"
                    fillOpacity={0.5 + 0.45 * pulse}
                  />
                );
              })}
            </g>
          )}

          {/* Pure outer Vietnam national border ONLY (interior province seams masked out) */}
          <g mask="url(#vn-outer-only-mask)" filter="url(#glow-border)">
            <path
              d={COMBINED_MAINLAND_PATH}
              fill="none"
              stroke={spec.theme.borderColor}
              strokeWidth={4.2}
              strokeOpacity={0.92}
              strokeLinejoin="round"
            />
          </g>

          {/* Hoang Sa & Truong Sa sovereignty islets (from official GeoJSON) */}
          <g opacity={islandReveal}>
            {/* Subtle halos around both archipelagos */}
            <ellipse
              cx={hoangSaAnchorPx[0]}
              cy={hoangSaAnchorPx[1]}
              rx={50}
              ry={38}
              fill="url(#island-halo)"
              stroke={spec.theme.islandColor}
              strokeWidth={1.1}
              strokeDasharray="4 4"
              strokeOpacity={0.62}
            />
            <ellipse
              cx={truongSaAnchorPx[0]}
              cy={truongSaAnchorPx[1]}
              rx={98}
              ry={68}
              fill="url(#island-halo)"
              stroke={spec.theme.islandColor}
              strokeWidth={1.1}
              strokeDasharray="5 5"
              strokeOpacity={0.55}
            />

            {/* Dashed sovereignty connection lines */}
            <line
              x1={daNangPx[0]}
              y1={daNangPx[1]}
              x2={hoangSaAnchorPx[0]}
              y2={hoangSaAnchorPx[1]}
              stroke={spec.theme.islandColor}
              strokeWidth={1.0}
              strokeDasharray="4 5"
              strokeOpacity={0.45}
            />
            <line
              x1={nhaTrangPx[0]}
              y1={nhaTrangPx[1]}
              x2={truongSaAnchorPx[0]}
              y2={truongSaAnchorPx[1]}
              stroke={spec.theme.islandColor}
              strokeWidth={1.0}
              strokeDasharray="4 5"
              strokeOpacity={0.4}
            />

            {/* Actual GeoJSON islet dots & rings */}
            {HOANG_SA_ISLET_POINTS.map((it, idx) => (
              <g key={`hs-${idx}`}>
                {it.path && (
                  <path
                    d={it.path}
                    fill={spec.theme.islandColor}
                    fillOpacity={0.85}
                    stroke="#ffffff"
                    strokeWidth={0.6}
                  />
                )}
                <circle
                  cx={it.px[0]}
                  cy={it.px[1]}
                  r={2.2}
                  fill="#ffffff"
                  fillOpacity={0.9}
                />
              </g>
            ))}

            {TRUONG_SA_ISLET_POINTS.map((it, idx) => (
              <circle
                key={`ts-${idx}`}
                cx={it.px[0]}
                cy={it.px[1]}
                r={idx % 5 === 0 ? 2.1 : 1.3}
                fill={idx % 5 === 0 ? '#ffffff' : spec.theme.islandColor}
                fillOpacity={idx % 5 === 0 ? 0.92 : 0.72}
              />
            ))}
          </g>

          {/* Animated primary backbone network arcs between enabled hubs */}
          <g filter="url(#glow-primary)" opacity={arcReveal}>
            {spec.edges.map((edge, idx) => {
              const a = pinById.get(edge.from);
              const b = pinById.get(edge.to);
              if (!a || !b) return null;
              const [x1, y1] = geoToMapPx(a.coord[0], a.coord[1], BASEMAP_META);
              const [x2, y2] = geoToMapPx(b.coord[0], b.coord[1], BASEMAP_META);
              const bend = edge.primary ? (edge.from === 'hanoi' ? 28 : edge.from === 'danang' ? 14 : 10) : -22;
              const [cx, cy] = curveControlPoint(x1, y1, x2, y2, bend);
              const d = `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
              const packetT = ((timeSec * 0.42 + idx * 0.27) % 1 + 1) % 1;
              const [px, py] = quadBezierPoint(packetT, x1, y1, cx, cy, x2, y2);
              return (
                <g key={`edge-${idx}`}>
                  <path
                    d={d}
                    fill="none"
                    stroke={
                      edge.primary
                        ? spec.theme.primaryGlow
                        : spec.theme.secondaryGlow
                    }
                    strokeWidth={edge.primary ? 2.8 : 1.6}
                    strokeOpacity={edge.primary ? 0.92 : 0.65}
                    strokeLinecap="round"
                  />
                  <path
                    d={d}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={edge.primary ? 1.1 : 0.7}
                    strokeOpacity={0.68}
                    strokeDasharray="10 18"
                    strokeDashoffset={-timeSec * 36}
                  />
                  <circle
                    cx={px}
                    cy={py}
                    r={edge.primary ? 3.5 : 2.3}
                    fill="#ffffff"
                  />
                </g>
              );
            })}
          </g>
        </svg>
      </div>

      {/* Atmospheric vignette + edge darkening (stays in screen space) */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background:
            'radial-gradient(ellipse at 54% 48%, rgba(5,12,23,0) 42%, rgba(4,9,18,0.62) 86%, rgba(3,7,14,0.88) 100%)',
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          pointerEvents: 'none',
          background:
            'linear-gradient(180deg, rgba(4,10,20,0.48) 0%, rgba(4,10,20,0) 18%, rgba(4,10,20,0) 76%, rgba(4,10,20,0.72) 100%)',
        }}
      />

      {/* Razor-sharp 2D Screen-Space Projected Pins, Leader Lines & Vietnamese Labels */}
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
      >
        {/* Orbital / continental radar beacon for Vietnam when zoomed far out */}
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

        {/* City pin anchors & leader lines (fade in cleanly once Vietnam has room) */}
        <g opacity={detailLabelsOpacity}>
          {projectedPins.map((p) => {
          const pinFactor = labelZoomFactor * Math.max(0.84, Math.min(1.16, p.scr.k));
          const ox = p.labelOffset[0] * pinFactor;
          const oy = p.labelOffset[1] * pinFactor;
          const lx = p.scr.x + ox;
          const ly = p.scr.y + oy;
          const elbowX = p.scr.x + ox * 0.55;
          const pulse = ((timeSec * 0.9 + p.appearAtSec) % 1 + 1) % 1;
          const hubRadius = (p.isHub ? 5.5 : 4.0) * pinFactor;
          const ringColor = p.isHub
            ? spec.theme.primaryGlow
            : spec.theme.secondaryGlow;
          return (
            <g key={`pin-${p.id}`} opacity={p.reveal}>
              {/* Outer glow halo */}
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

              {/* Crisp leader line */}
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

        {/* Archipelago leader lines (scale together with map zoom) */}
        {spec.archipelagos.enabled && (
          <g opacity={islandReveal * detailLabelsOpacity}>
            {[
              {
                scr: hoangSaScr,
                off: spec.archipelagos.hoangSaOffset,
                key: 'hs',
              },
              {
                scr: truongSaScr,
                off: spec.archipelagos.truongSaOffset,
                key: 'ts',
              },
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
            backgroundColor: 'rgba(8, 16, 30, 0.78)',
            border: `1px solid ${spec.theme.primaryGlow}`,
            color: '#ffffff',
            fontSize: 13,
            fontWeight: 700,
            letterSpacing: '0.14em',
            whiteSpace: 'nowrap',
            boxShadow: `0 0 18px rgba(0,0,0,0.65)`,
          }}
        >
          {spec.language === 'en' ? 'VIETNAM' : 'VIỆT NAM'}
        </div>
      )}

      {/* HTML Text Labels in 2D Screen Space (scale cleanly with camera zoom) */}
      {detailLabelsOpacity > 0.01 &&
        projectedPins.map((p) => {
          const pinFactor = labelZoomFactor * Math.max(0.84, Math.min(1.16, p.scr.k));
          const textScale = labelZoomFactor * Math.pow(Math.max(0.86, Math.min(1.14, p.scr.k)), 0.55);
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
                transform: `translateY(-50%)`,
                opacity: p.reveal * detailLabelsOpacity,
                color: spec.theme.labelColor,
                fontSize: (p.isHub ? 20 : 17) * textScale,
                fontWeight: 700,
                letterSpacing: '0.06em',
                whiteSpace: 'nowrap',
                textShadow:
                  '0 2px 10px rgba(0,0,0,0.92), 0 0 18px rgba(0,0,0,0.65)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <span>{p.label}</span>
            </div>
          );
        })}

      {/* Archipelago sovereignty labels (scale cleanly with camera zoom) */}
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
            const tf = labelZoomFactor * Math.pow(Math.max(0.86, Math.min(1.14, item.scr.k)), 0.55);
            return (
              <div
                key={item.key}
                style={{
                  position: 'absolute',
                  left: item.scr.x + item.off[0] * f + 6 * f,
                  top: item.scr.y + item.off[1] * f,
                  transform: 'translateY(-50%)',
                  opacity: islandReveal * detailLabelsOpacity,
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
          opacity: hudReveal,
          transform: `translateY(${(1 - hudReveal) * -8}px)`,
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
          opacity: hudReveal * 0.94,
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

      {/* Bottom-Left Subtle Source Line */}
      <div
        style={{
          position: 'absolute',
          left: 36,
          bottom: 22,
          opacity: hudReveal * 0.78,
          color: '#94a3b8',
          fontSize: 10.5,
          fontFamily: MONO_STACK,
          letterSpacing: '0.02em',
        }}
      >
        Basemap: NASA Blue Marble • Boundary: GeoJSON (63 provinces, Hoàng Sa &amp; Trường Sa)
      </div>

      {/* Bottom-Right AI / Code Disclosure Label (Law 134/2025/QH15) */}
      {spec.aiLabel.enabled && (
        <div
          style={{
            position: 'absolute',
            right: 32,
            bottom: 20,
            opacity: hudReveal * 0.92,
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

      {/* Subtle Bottom Progress Hairline */}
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
