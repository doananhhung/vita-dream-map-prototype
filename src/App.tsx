import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Player } from '@remotion/player';
import {
  CheckCircle2,
  ChevronDown,
  Code2,
  Columns2,
  Copy,
  Download,
  Film,
  Home,
  Layers,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import specV1ViRaw from './specs/spec-v1-vi.json';
import specV2EnRaw from './specs/spec-v2-en.json';
import { ShotSpec } from './specs/types';
import { VnDataNetworkScene } from './remotion/VnDataNetworkScene';
import {
  MAX_DISTANCE_KM,
  MIN_DISTANCE_KM,
  distanceKmToZoom,
  zoomToDistanceKm,
} from './remotion/projection';
import { CompareSlider } from './components/CompareSlider';

interface BenchmarkRecord {
  measuredAt: string;
  machine: {
    cpuModel: string;
    cpuCores: number;
    ramGb: number;
    nodeVersion: string;
    os: string;
  };
  bundleAssets: {
    basemapKb: number;
    worldBasemapKb?: number;
    geojsonKb: number;
    totalMapKb: number;
  };
  renders: Array<{
    id: string;
    label: string;
    outputFile: string;
    frames: number;
    durationSec: number;
    fps: number;
    resolution: string;
    renderSeconds: number;
    effectiveFps: number;
    fileSizeMb: number;
  }>;
}

const PRESET_V1 = specV1ViRaw as unknown as ShotSpec;
const PRESET_V2 = specV2EnRaw as unknown as ShotSpec;

const COLOR_SWATCHES = [
  { label: 'Đỏ Vin', value: '#ff3b30', sec: '#ff7a6e' },
  { label: 'Cyan', value: '#00d4ff', sec: '#38bdf8' },
  { label: 'Xanh lục', value: '#22c55e', sec: '#4ade80' },
  { label: 'Vàng cam', value: '#f59e0b', sec: '#fbbf24' },
];

type ViewTab = 'player' | 'compare1' | 'compare2' | 'outputs';
type InspectorTab = 'controls' | 'json';

function cloneSpec(s: ShotSpec): ShotSpec {
  return JSON.parse(JSON.stringify(s)) as ShotSpec;
}

export const App: React.FC = () => {
  const [spec, setSpec] = useState<ShotSpec>(() => cloneSpec(PRESET_V1));
  const [activePreset, setActivePreset] = useState<'v1' | 'v2' | 'custom'>('v1');
  const [jsonText, setJsonText] = useState<string>(() =>
    JSON.stringify(PRESET_V1, null, 2),
  );
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<ViewTab>('player');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('controls');
  const [copied, setCopied] = useState(false);
  const [benchmark, setBenchmark] = useState<BenchmarkRecord | null>(null);
  const [syncPlaying, setSyncPlaying] = useState(false);
  const compareVidRefs = useRef<Array<HTMLVideoElement | null>>([]);

  const handleToggleSyncPlay = () => {
    const vids = compareVidRefs.current.filter((v): v is HTMLVideoElement => v !== null);
    if (vids.length === 0) return;
    if (syncPlaying) {
      vids.forEach((v) => v.pause());
      setSyncPlaying(false);
    } else {
      vids.forEach((v) => {
        if (v.currentTime >= 11.8) v.currentTime = 0;
        v.muted = true;
        void v.play().catch(() => undefined);
      });
      setSyncPlaying(true);
    }
  };

  const handleResetSyncVideos = () => {
    const vids = compareVidRefs.current.filter((v): v is HTMLVideoElement => v !== null);
    vids.forEach((v) => {
      v.pause();
      v.currentTime = 0;
    });
    setSyncPlaying(false);
  };

  useEffect(() => {
    fetch('./data/benchmark.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: BenchmarkRecord | null) => setBenchmark(data))
      .catch(() => setBenchmark(null));
  }, []);

  const syncSpec = (
    next: ShotSpec,
    presetTag: 'v1' | 'v2' | 'custom' = 'custom',
  ) => {
    setSpec(next);
    setActivePreset(presetTag);
    setJsonText(JSON.stringify(next, null, 2));
    setJsonError(null);
  };

  const handleLoadPreset = (which: 'v1' | 'v2') => {
    const target = which === 'v1' ? PRESET_V1 : PRESET_V2;
    syncSpec(cloneSpec(target), which);
    setViewTab('player');
  };

  const handleJsonChange = (text: string) => {
    setJsonText(text);
    try {
      const parsed = JSON.parse(text) as ShotSpec;
      if (!parsed.theme || !parsed.camera || !Array.isArray(parsed.pins)) {
        setJsonError('Thiếu trường bắt buộc: theme, camera hoặc pins.');
        return;
      }
      setJsonError(null);
      setSpec(parsed);
      setActivePreset('custom');
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : 'JSON không hợp lệ');
    }
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(spec, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable in some contexts
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify(spec, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${spec.shotId || 'shot-spec'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const durationInFrames = useMemo(
    () => Math.max(30, Math.round((spec.durationSec || 12) * (spec.fps || 30))),
    [spec.durationSec, spec.fps],
  );

  const navItems: Array<{ id: ViewTab; label: string; icon: React.ReactNode }> = [
    { id: 'player', label: 'Live Player', icon: <Home size={18} strokeWidth={1.9} /> },
    { id: 'compare1', label: 'So với Hình 1', icon: <Columns2 size={18} strokeWidth={1.9} /> },
    { id: 'compare2', label: 'So với Hình 2', icon: <Layers size={18} strokeWidth={1.9} /> },
    { id: 'outputs', label: 'MP4 & Số đo', icon: <Film size={18} strokeWidth={1.9} /> },
  ];

  return (
    <div className="vd-shell">
      {/* Slim Left Icon Rail (modeled after Vita Dream workspace rail) */}
      <nav className="vd-rail" aria-label="Điều hướng prototype">
        <button
          className="vd-logo-btn"
          onClick={() => setViewTab('player')}
          title="Prototype dựng video bằng code"
        >
          <Sparkles size={19} strokeWidth={2.2} />
        </button>

        <div className="vd-rail-group">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={`vd-rail-btn ${viewTab === item.id ? 'is-active' : ''}`}
              onClick={() => setViewTab(item.id)}
              title={item.label}
              aria-label={item.label}
            >
              {item.icon}
            </button>
          ))}
        </div>

        <div className="vd-rail-bottom">
          <button
            className="vd-rail-btn"
            onClick={() => setInspectorTab('json')}
            title="Mở JSON đặc tả"
            aria-label="Mở JSON đặc tả"
          >
            <Code2 size={17} strokeWidth={1.9} />
          </button>
        </div>
      </nav>

      {/* Main Column: Light Topbar + Rounded White Studio Sheet */}
      <div className="vd-main-col">
        <header className="vd-topbar">
          <div className="vd-topbar-left">
            <button
              className="vd-brand-pill"
              onClick={() => handleLoadPreset(activePreset === 'v1' ? 'v2' : 'v1')}
              title="Đổi nhanh giữa preset v1 (Đỏ) và v2 (Cyan)"
            >
              <span
                className="vd-brand-dot"
                style={{ backgroundColor: spec.theme.primaryGlow }}
              />
              <span className="vd-brand-name">Vinsmart Future</span>
              <ChevronDown size={13} className="vd-brand-chev" />
            </button>
            <span className="vd-crumb">Prototype • Dựng bản đồ bằng code</span>
          </div>

          <div className="vd-topbar-right">
            <div className="vd-segmented">
              <button
                className={`vd-seg-btn ${activePreset === 'v1' ? 'is-active' : ''}`}
                onClick={() => handleLoadPreset('v1')}
              >
                v1 Tiếng Việt
              </button>
              <button
                className={`vd-seg-btn ${activePreset === 'v2' ? 'is-active' : ''}`}
                onClick={() => handleLoadPreset('v2')}
              >
                v2 English
              </button>
            </div>
            <button
              className="vd-ghost-icon"
              onClick={() => handleLoadPreset(activePreset === 'v2' ? 'v2' : 'v1')}
              title="Khôi phục cấu hình gốc"
              aria-label="Khôi phục cấu hình gốc"
            >
              <RotateCcw size={15} />
            </button>
            <button className="vd-primary-pill" onClick={handleDownloadJson}>
              <Download size={14} />
              <span>Tải JSON</span>
            </button>
          </div>
        </header>

        {/* Rounded Pure-White Studio Sheet */}
        <main className="vd-sheet">
          <div className="vd-sheet-header">
            <div className="vd-shot-meta">
              <h1 className="vd-shot-title">{spec.shotId}</h1>
              <span className="vd-shot-spec">
                Video • {spec.width} × {spec.height} • {spec.fps}fps • {spec.durationSec}s • Remotion
              </span>
              <span className="vd-success-badge">
                <CheckCircle2 size={12} /> 0 credit model video
              </span>
            </div>

            <div className="vd-mode-tabs" role="tablist" aria-label="Chế độ xem">
              <button
                role="tab"
                aria-selected={viewTab === 'player'}
                className={`vd-mode-tab ${viewTab === 'player' ? 'is-active' : ''}`}
                onClick={() => setViewTab('player')}
              >
                <Play size={13} /> Live Player
              </button>
              <button
                role="tab"
                aria-selected={viewTab === 'compare1'}
                className={`vd-mode-tab ${viewTab === 'compare1' ? 'is-active' : ''}`}
                onClick={() => setViewTab('compare1')}
              >
                So với Hình 1
              </button>
              <button
                role="tab"
                aria-selected={viewTab === 'compare2'}
                className={`vd-mode-tab ${viewTab === 'compare2' ? 'is-active' : ''}`}
                onClick={() => setViewTab('compare2')}
              >
                So với Hình 2
              </button>
              <button
                role="tab"
                aria-selected={viewTab === 'outputs'}
                className={`vd-mode-tab ${viewTab === 'outputs' ? 'is-active' : ''}`}
                onClick={() => setViewTab('outputs')}
              >
                MP4 &amp; Số đo thật
              </button>
            </div>
          </div>

          <div className="vd-workspace">
            {/* Left Stage */}
            <section className="vd-stage-col">
              {viewTab === 'player' && (
                <div className="vd-media-shell">
                  <div className="vd-player-frame">
                    <Player
                      component={VnDataNetworkScene}
                      inputProps={{
                        spec,
                        basemapSrc: './data/basemap-dark.jpg',
                        worldBasemapSrc: './data/world-dark.jpg',
                      }}
                      durationInFrames={durationInFrames}
                      compositionWidth={spec.width || 1280}
                      compositionHeight={spec.height || 720}
                      fps={spec.fps || 30}
                      style={{ width: '100%', height: '100%' }}
                      controls
                      loop
                      autoPlay
                      initiallyShowControls
                    />
                  </div>
                  <div className="vd-media-footer">
                    <span>
                      Nền vệ tinh <code>NASA Blue Marble</code> • Ranh giới 63 tỉnh, QĐ. Hoàng Sa &amp; Trường Sa
                    </span>
                    <span className="vd-mono-chip">EPSG:3857</span>
                  </div>
                </div>
              )}

              {viewTab === 'compare1' && (
                <div className="vd-media-shell vd-media-pad">
                  <CompareSlider
                    leftSrc="./compare/case-01-diffusion-error.jpg"
                    rightSrc="./compare/code-v1-final.jpg"
                    leftLabel="Trước: Wan 3.0 (6,000 cr)"
                    rightLabel="Sau: Code Remotion (0 cr video)"
                    caption="Bên trái là lượt 1 tạo bằng Wan 3.0 (sai chữ HAOI, Grango, Can Tho lệch sang Thái Lan/Campuchia). Bên phải là khung hình trích từ MP4 render bằng Remotion + GeoJSON Việt Nam (đủ Hoàng Sa và Trường Sa)."
                  />
                </div>
              )}

              {viewTab === 'compare2' && (
                <div className="vd-media-shell vd-media-pad">
                  <CompareSlider
                    leftSrc="./compare/case-02-static-endframe.jpg"
                    rightSrc="./compare/code-v1-mid.jpg"
                    leftLabel="Trước: Chữ tĩnh ở giây 12"
                    rightLabel="Sau: Chữ bám zoom ngay từ đầu"
                    caption="Bên trái chỉ hiện chữ đứng yên tại giây cuối 0:12.00. Bên phải là khung hình giữa cú zoom 2.5D: chữ tiếng Việt chiếu lên lớp 2D phẳng nên luôn sắc nét và bám đúng điểm ghim."
                  />
                </div>
              )}

              {viewTab === 'outputs' && (
                <div className="vd-outputs-pane">
                  <div className="vd-sync-bar">
                    <div>
                      <strong>Đối chiếu 4 video thật (12s • 1280×720 • 30fps)</strong>
                      <p className="vd-sync-sub">
                        2 video xuất trực tiếp từ Vita Dream (trên) và 2 video dựng bằng code Remotion (dưới).
                      </p>
                    </div>
                    <div className="vd-sync-actions">
                      <button className="vd-primary-pill" onClick={handleToggleSyncPlay}>
                        {syncPlaying ? <Pause size={13} /> : <Play size={13} />}
                        <span>{syncPlaying ? 'Tạm dừng cả 4' : 'Phát đồng bộ cả 4'}</span>
                      </button>
                      <button
                        className="vd-ghost-icon"
                        onClick={handleResetSyncVideos}
                        title="Đưa cả 4 video về 0:00"
                        aria-label="Đưa cả 4 video về 0:00"
                      >
                        <RotateCcw size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="vd-group-label">Video thực tế từ Vita Dream (mô hình AI)</div>
                  <div className="vd-video-grid">
                    <div className="vd-video-card">
                      <div className="vd-video-card-head">
                        <span className="vd-head-left">
                          <strong>Lượt 1 • Wan 3.0</strong>
                          <span className="vd-tag-danger">Sai chữ / địa lý</span>
                        </span>
                        <a
                          href="./videos/vita-case1-diffusion.mp4"
                          download
                          className="vd-dl-link"
                        >
                          <Download size={13} /> Tải
                        </a>
                      </div>
                      <video
                        ref={(el) => {
                          compareVidRefs.current[0] = el;
                        }}
                        src="./videos/vita-case1-diffusion.mp4"
                        poster="./compare/vita-case1-thumb.jpg"
                        controls
                        playsInline
                        preload="metadata"
                        onEnded={() => setSyncPlaying(false)}
                        className="vd-video-el"
                      />
                    </div>
                    <div className="vd-video-card">
                      <div className="vd-video-card-head">
                        <span className="vd-head-left">
                          <strong>Bản cuối • Vita Dream</strong>
                          <span className="vd-tag-muted">Chữ tĩnh giây 12</span>
                        </span>
                        <a
                          href="./videos/vita-case2-endframe.mp4"
                          download
                          className="vd-dl-link"
                        >
                          <Download size={13} /> Tải
                        </a>
                      </div>
                      <video
                        ref={(el) => {
                          compareVidRefs.current[1] = el;
                        }}
                        src="./videos/vita-case2-endframe.mp4"
                        poster="./compare/vita-case2-thumb.jpg"
                        controls
                        playsInline
                        preload="metadata"
                        onEnded={() => setSyncPlaying(false)}
                        className="vd-video-el"
                      />
                    </div>
                  </div>

                  <div className="vd-group-label">Video prototype dựng bằng code (Remotion • 0 credit video)</div>
                  <div className="vd-video-grid">
                    <div className="vd-video-card">
                      <div className="vd-video-card-head">
                        <span className="vd-head-left">
                          <strong>v1 • Tiếng Việt (Đỏ)</strong>
                          <span className="vd-tag-ok">0 cr video</span>
                        </span>
                        <a
                          href="./videos/vn-network-v1-vi.mp4"
                          download
                          className="vd-dl-link"
                        >
                          <Download size={13} /> Tải
                        </a>
                      </div>
                      <video
                        ref={(el) => {
                          compareVidRefs.current[2] = el;
                        }}
                        src="./videos/vn-network-v1-vi.mp4"
                        poster="./compare/code-v1-final.jpg"
                        controls
                        playsInline
                        preload="metadata"
                        onEnded={() => setSyncPlaying(false)}
                        className="vd-video-el"
                      />
                    </div>
                    <div className="vd-video-card">
                      <div className="vd-video-card-head">
                        <span className="vd-head-left">
                          <strong>v2 • English (Cyan)</strong>
                          <span className="vd-tag-ok">0 cr video</span>
                        </span>
                        <a
                          href="./videos/vn-network-v2-en.mp4"
                          download
                          className="vd-dl-link"
                        >
                          <Download size={13} /> Tải
                        </a>
                      </div>
                      <video
                        ref={(el) => {
                          compareVidRefs.current[3] = el;
                        }}
                        src="./videos/vn-network-v2-en.mp4"
                        poster="./compare/code-v2-final.jpg"
                        controls
                        playsInline
                        preload="metadata"
                        onEnded={() => setSyncPlaying(false)}
                        className="vd-video-el"
                      />
                    </div>
                  </div>

                  {benchmark ? (
                    <div className="vd-bench-card">
                      <h3>
                        Số liệu đo thực tế từ CLI render (<code>@remotion/renderer</code>)
                      </h3>
                      <div className="vd-bench-grid">
                        <div className="vd-bench-stat">
                          <span className="vd-bench-label">Cấu hình máy đo</span>
                          <strong className="vd-bench-val">
                            {benchmark.machine.cpuModel.replace(' with Radeon Graphics', '')}
                          </strong>
                          <span className="vd-bench-sub">
                            {benchmark.machine.cpuCores} luồng • {benchmark.machine.ramGb} GB RAM
                          </span>
                        </div>
                        <div className="vd-bench-stat">
                          <span className="vd-bench-label">Gói bản đồ offline</span>
                          <strong className="vd-bench-val">
                            {benchmark.bundleAssets.totalMapKb.toFixed(1)} KB
                          </strong>
                          <span className="vd-bench-sub">
                            Vùng VN {benchmark.bundleAssets.basemapKb.toFixed(1)} KB
                            {benchmark.bundleAssets.worldBasemapKb
                              ? ` • Thế giới ${benchmark.bundleAssets.worldBasemapKb.toFixed(1)} KB`
                              : ''}{' '}
                            • GeoJSON {benchmark.bundleAssets.geojsonKb.toFixed(1)} KB
                          </span>
                        </div>
                        {benchmark.renders.map((r) => (
                          <div className="vd-bench-stat" key={r.id}>
                            <span className="vd-bench-label">{r.label}</span>
                            <strong className="vd-bench-val">
                              {r.renderSeconds.toFixed(1)} giây
                            </strong>
                            <span className="vd-bench-sub">
                              {r.frames} frame • {r.effectiveFps.toFixed(1)} fps •{' '}
                              {r.fileSizeMb.toFixed(2)} MB
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="vd-empty-note">
                      Chưa tìm thấy <code>public/data/benchmark.json</code>. Chạy{' '}
                      <code>npm run render:all</code> để render MP4 và ghi số đo thật.
                    </p>
                  )}
                </div>
              )}

              {/* Subtle quick-chip row inspired by Vita Dream home prompt pills */}
              <div className="vd-hint-chips">
                <button className="vd-chip" onClick={() => handleLoadPreset('v1')}>
                  Bản tiếng Việt (Đỏ)
                </button>
                <button className="vd-chip" onClick={() => handleLoadPreset('v2')}>
                  Bản English (Cyan)
                </button>
                <button
                  className="vd-chip"
                  onClick={() =>
                    syncSpec({
                      ...spec,
                      showProvinceBorders: !spec.showProvinceBorders,
                    })
                  }
                >
                  {spec.showProvinceBorders ? 'Ẩn 63 tỉnh' : 'Hiện 63 tỉnh'}
                </button>
                <button
                  className="vd-chip"
                  onClick={() =>
                    syncSpec({
                      ...spec,
                      archipelagos: {
                        ...spec.archipelagos,
                        enabled: !spec.archipelagos.enabled,
                      },
                    })
                  }
                >
                  Hoàng Sa &amp; Trường Sa
                </button>
              </div>
            </section>

            {/* Right Stacked Inspector Cards (mirroring Vita Dream Bình luận / Phê duyệt cards) */}
            <aside className="vd-sidebar-col">
              <div className="vd-panel-card vd-panel-main">
                <div className="vd-panel-head">
                  <div className="vd-segmented vd-segmented-full">
                    <button
                      className={`vd-seg-btn ${inspectorTab === 'controls' ? 'is-active' : ''}`}
                      onClick={() => setInspectorTab('controls')}
                    >
                      <SlidersHorizontal size={13} /> Điều khiển
                    </button>
                    <button
                      className={`vd-seg-btn ${inspectorTab === 'json' ? 'is-active' : ''}`}
                      onClick={() => setInspectorTab('json')}
                    >
                      <Code2 size={13} /> JSON đặc tả
                    </button>
                  </div>
                </div>

                {inspectorTab === 'controls' ? (
                  <div className="vd-controls-scroll">
                    <div className="vd-field-group">
                      <label className="vd-field-label">Màu thương hiệu</label>
                      <div className="vd-swatch-grid">
                        {COLOR_SWATCHES.map((sw) => (
                          <button
                            key={sw.value}
                            className={`vd-swatch-btn ${
                              spec.theme.primaryGlow === sw.value ? 'is-active' : ''
                            }`}
                            onClick={() =>
                              syncSpec({
                                ...spec,
                                theme: {
                                  ...spec.theme,
                                  primaryGlow: sw.value,
                                  secondaryGlow: sw.sec,
                                },
                              })
                            }
                          >
                            <span
                              className="vd-swatch-dot"
                              style={{ backgroundColor: sw.value }}
                            />
                            {sw.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="vd-field-group">
                      <label className="vd-field-label">Tiêu đề</label>
                      <input
                        className="vd-input"
                        value={spec.theme.headline}
                        onChange={(e) =>
                          syncSpec({
                            ...spec,
                            theme: { ...spec.theme, headline: e.target.value },
                          })
                        }
                      />
                      <label className="vd-field-label" style={{ marginTop: 10 }}>
                        Phụ đề
                      </label>
                      <input
                        className="vd-input"
                        value={spec.theme.subtitle}
                        onChange={(e) =>
                          syncSpec({
                            ...spec,
                            theme: { ...spec.theme, subtitle: e.target.value },
                          })
                        }
                      />
                    </div>

                    <div className="vd-field-group">
                      <label className="vd-field-label">Camera 2.5D &amp; độ xa ban đầu</label>
                      {(() => {
                        const curDist =
                          typeof spec.camera.startDistanceKm === 'number'
                            ? spec.camera.startDistanceKm
                            : zoomToDistanceKm(spec.camera.fromZoom);
                        const setDistance = (km: number) => {
                          syncSpec({
                            ...spec,
                            camera: {
                              ...spec.camera,
                              startDistanceKm: km,
                              fromZoom: Number(distanceKmToZoom(km).toFixed(2)),
                            },
                          });
                        };
                        return (
                          <>
                            <div className="vd-slider-row vd-slider-dist">
                              <span>Độ xa</span>
                              <input
                                type="range"
                                min={MIN_DISTANCE_KM}
                                max={MAX_DISTANCE_KM}
                                step={100}
                                value={curDist}
                                onChange={(e) => setDistance(Number(e.target.value))}
                              />
                              <span className="vd-mono-val">
                                {curDist.toLocaleString('en-US')} km
                              </span>
                            </div>
                            <div className="vd-dist-presets">
                              {[
                                { label: 'Gần', km: 600 },
                                { label: 'Khu vực', km: 2400 },
                                { label: 'Châu lục', km: 5000 },
                                { label: 'Rất xa', km: 10000 },
                              ].map((preset) => (
                                <button
                                  key={preset.km}
                                  className={`vd-mini-pill ${Math.abs(curDist - preset.km) < 150 ? 'is-active' : ''}`}
                                  onClick={() => setDistance(preset.km)}
                                >
                                  {preset.label}
                                </button>
                              ))}
                            </div>
                          </>
                        );
                      })()}
                      <div className="vd-slider-row">
                        <span>Zoom cuối</span>
                        <input
                          type="range"
                          min={5.55}
                          max={6.2}
                          step={0.02}
                          value={spec.camera.toZoom}
                          onChange={(e) =>
                            syncSpec({
                              ...spec,
                              camera: { ...spec.camera, toZoom: Number(e.target.value) },
                            })
                          }
                        />
                        <span className="vd-mono-val">{spec.camera.toZoom.toFixed(2)}</span>
                      </div>
                      <div className="vd-slider-row">
                        <span>Nghiêng đầu</span>
                        <input
                          type="range"
                          min={0}
                          max={28}
                          step={1}
                          value={spec.camera.fromTiltDeg}
                          onChange={(e) =>
                            syncSpec({
                              ...spec,
                              camera: { ...spec.camera, fromTiltDeg: Number(e.target.value) },
                            })
                          }
                        />
                        <span className="vd-mono-val">{spec.camera.fromTiltDeg}°</span>
                      </div>
                    </div>

                    <div className="vd-field-group">
                      <label className="vd-field-label">Lớp bản đồ &amp; nhãn</label>
                      <label className="vd-toggle-row">
                        <input
                          type="checkbox"
                          checked={spec.showProvinceBorders}
                          onChange={(e) =>
                            syncSpec({ ...spec, showProvinceBorders: e.target.checked })
                          }
                        />
                        <span>Ranh giới 63 tỉnh thành</span>
                      </label>
                      <label className="vd-toggle-row">
                        <input
                          type="checkbox"
                          checked={spec.showNetworkMesh}
                          onChange={(e) =>
                            syncSpec({ ...spec, showNetworkMesh: e.target.checked })
                          }
                        />
                        <span>Mạng lưới nút trong lãnh thổ</span>
                      </label>
                      <label className="vd-toggle-row">
                        <input
                          type="checkbox"
                          checked={spec.archipelagos.enabled}
                          onChange={(e) =>
                            syncSpec({
                              ...spec,
                              archipelagos: {
                                ...spec.archipelagos,
                                enabled: e.target.checked,
                              },
                            })
                          }
                        />
                        <span>QĐ. Hoàng Sa &amp; Trường Sa</span>
                      </label>
                      <label className="vd-toggle-row">
                        <input
                          type="checkbox"
                          checked={spec.aiLabel.enabled}
                          onChange={(e) =>
                            syncSpec({
                              ...spec,
                              aiLabel: { ...spec.aiLabel, enabled: e.target.checked },
                            })
                          }
                        />
                        <span>Nhãn AI (Luật 134/2025/QH15)</span>
                      </label>
                    </div>

                    <div className="vd-field-group">
                      <label className="vd-field-label">Điểm ghim địa danh</label>
                      <div className="vd-pins-list">
                        {spec.pins.map((pin, idx) => (
                          <div className="vd-pin-row" key={pin.id}>
                            <input
                              type="checkbox"
                              checked={pin.enabled !== false}
                              onChange={(e) => {
                                const pins = [...spec.pins];
                                pins[idx] = { ...pin, enabled: e.target.checked };
                                syncSpec({ ...spec, pins });
                              }}
                            />
                            <input
                              className="vd-input vd-input-sm"
                              value={pin.label}
                              onChange={(e) => {
                                const pins = [...spec.pins];
                                pins[idx] = { ...pin, label: e.target.value };
                                syncSpec({ ...spec, pins });
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="vd-json-pane">
                    <div className="vd-json-toolbar">
                      <span>Sửa trực tiếp để đổi video</span>
                      <div className="vd-json-actions">
                        <button className="vd-btn-xs" onClick={handleCopyJson}>
                          <Copy size={12} /> {copied ? 'Đã chép' : 'Chép'}
                        </button>
                        <button className="vd-btn-xs" onClick={handleDownloadJson}>
                          <Download size={12} /> Tải
                        </button>
                      </div>
                    </div>
                    {jsonError && <div className="vd-json-error">{jsonError}</div>}
                    <textarea
                      className="vd-json-editor"
                      value={jsonText}
                      onChange={(e) => handleJsonChange(e.target.value)}
                      spellCheck={false}
                    />
                  </div>
                )}
              </div>

              {/* Second stacked card modeled after Vita Dream's Phê duyệt card */}
              <div className="vd-panel-card vd-summary-card">
                <div className="vd-summary-row">
                  <span className="vd-summary-title">Bản dựng cục bộ</span>
                  <span className="vd-mono-chip">
                    {benchmark ? `${benchmark.bundleAssets.totalMapKb.toFixed(1)} KB` : 'Offline'}
                  </span>
                </div>
                <p className="vd-summary-note">
                  {benchmark
                    ? `Đã đo CLI: v1 ${benchmark.renders[0]?.renderSeconds.toFixed(1)}s • v2 ${benchmark.renders[1]?.renderSeconds.toFixed(1)}s (360 frame, 0 credit video).`
                    : 'Sửa màu, chữ và điểm ghim trực tiếp mà không gọi model tạo video.'}
                </p>
                <button
                  className="vd-primary-block"
                  onClick={() => setViewTab('outputs')}
                >
                  Xem MP4 &amp; số đo thực tế
                </button>
              </div>
            </aside>
          </div>
        </main>
      </div>
    </div>
  );
};
