export interface PinSpec {
  id: string;
  label: string;
  coord: [number, number]; // [lon, lat]
  appearAtSec: number;
  isHub?: boolean;
  enabled?: boolean;
  /** Offset in final screen pixels relative to the pin anchor so labels never collide */
  labelOffset: [number, number];
  align: 'left' | 'right';
}

export interface NetworkEdgeSpec {
  from: string;
  to: string;
  primary?: boolean;
}

export interface ArchipelagoLabelSpec {
  enabled: boolean;
  hoangSaLabel: string;
  hoangSaSub: string;
  hoangSaOffset: [number, number];
  truongSaLabel: string;
  truongSaSub: string;
  truongSaOffset: [number, number];
}

export interface CameraSpec {
  /** Initial camera altitude/distance in km (500..12000). Overrides fromZoom when set. */
  startDistanceKm?: number;
  fromZoom: number;
  toZoom: number;
  fromCenter: [number, number]; // [lon, lat]
  toCenter: [number, number]; // [lon, lat]
  fromTiltDeg: number;
  toTiltDeg: number;
}

export interface ThemeSpec {
  brandName: string;
  headline: string;
  subtitle: string;
  primaryGlow: string;
  secondaryGlow: string;
  borderColor: string;
  labelColor: string;
  nodeColor: string;
  islandColor: string;
}

export interface AiLabelSpec {
  enabled: boolean;
  text: string;
}

export interface ShotSpec {
  shotId: string;
  mode: 'programmatic';
  templateId: 'geo-zoom-network-v1';
  language: 'vi' | 'en';
  durationSec: number;
  fps: number;
  width: number;
  height: number;
  brandTokensRef: string;
  theme: ThemeSpec;
  camera: CameraSpec;
  pins: PinSpec[];
  edges: NetworkEdgeSpec[];
  archipelagos: ArchipelagoLabelSpec;
  aiLabel: AiLabelSpec;
  /** Optional flags */
  showProvinceBorders: boolean;
  showNetworkMesh: boolean;
}
