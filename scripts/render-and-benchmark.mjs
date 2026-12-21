import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { bundle } from '@remotion/bundler';
import { renderMedia, selectComposition } from '@remotion/renderer';

function findBrowserExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fsSync.existsSync(c)) return c;
  }
  return undefined;
}

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT_DIR = path.join(ROOT, 'out');
const PUBLIC_VIDEOS = path.join(ROOT, 'public', 'videos');
const PUBLIC_COMPARE = path.join(ROOT, 'public', 'compare');
const PUBLIC_DATA = path.join(ROOT, 'public', 'data');
const PROPOSAL_ASSETS = path.resolve(ROOT, '..', 'assets');

async function getKb(filePath) {
  const s = await fs.stat(filePath);
  return Math.round((s.size / 1024) * 10) / 10;
}

async function getMb(filePath) {
  const s = await fs.stat(filePath);
  return Math.round((s.size / (1024 * 1024)) * 100) / 100;
}

function extractFrame(videoPath, timeSec, outPath) {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-ss',
      String(timeSec),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-q:v',
      '2',
      outPath,
    ],
    { stdio: 'pipe' },
  );
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.mkdir(PUBLIC_VIDEOS, { recursive: true });
  await fs.mkdir(PUBLIC_COMPARE, { recursive: true });
  await fs.mkdir(PROPOSAL_ASSETS, { recursive: true });

  const basemapKb = await getKb(path.join(PUBLIC_DATA, 'basemap-dark.jpg'));
  const worldBasemapKb = await getKb(path.join(PUBLIC_DATA, 'world-dark.jpg'));
  const geojsonKb = await getKb(path.join(PUBLIC_DATA, 'vn-official-hs-ts.json'));

  const specV1 = JSON.parse(
    await fs.readFile(path.join(ROOT, 'src', 'specs', 'spec-v1-vi.json'), 'utf8'),
  );
  const specV2 = JSON.parse(
    await fs.readFile(path.join(ROOT, 'src', 'specs', 'spec-v2-en.json'), 'utf8'),
  );

  console.log('Bundling Remotion composition...');
  const bundleStart = Date.now();
  const serveUrl = await bundle({
    entryPoint: path.join(ROOT, 'src', 'remotion', 'index.ts'),
    publicDir: path.join(ROOT, 'public'),
  });
  const bundleSeconds = Math.round(((Date.now() - bundleStart) / 1000) * 10) / 10;
  console.log(`Bundled in ${bundleSeconds}s`);

  const jobs = [
    {
      id: 'v1-vi',
      label: 'v1 Tiếng Việt (Đỏ)',
      spec: specV1,
      filename: 'vn-network-v1-vi.mp4',
    },
    {
      id: 'v2-en',
      label: 'v2 English (Cyan)',
      spec: specV2,
      filename: 'vn-network-v2-en.mp4',
    },
  ];

  const browserExecutable = findBrowserExecutable();
  if (browserExecutable) {
    console.log(`Using local browser: ${browserExecutable}`);
  }

  const renders = [];
  for (const job of jobs) {
    const outPath = path.join(OUT_DIR, job.filename);
    const inputProps = { spec: job.spec };

    const composition = await selectComposition({
      serveUrl,
      id: 'VnDataNetwork',
      inputProps,
      browserExecutable,
    });

    console.log(
      `Rendering ${job.filename} (${composition.durationInFrames} frames, ${composition.width}x${composition.height}, ${composition.fps}fps)...`,
    );
    const t0 = Date.now();
    const rawOutPath = path.join(OUT_DIR, `raw-${job.filename}`);
    let lastPct = -10;
    await renderMedia({
      composition,
      serveUrl,
      codec: 'h264',
      imageFormat: 'png',
      pixelFormat: 'yuv420p',
      muted: true,
      outputLocation: rawOutPath,
      inputProps,
      browserExecutable,
      crf: 20,
      onProgress: ({ progress }) => {
        const pct = Math.floor(progress * 100);
        if (pct >= lastPct + 20 || pct === 100) {
          lastPct = pct;
          console.log(`  ${job.id}: ${pct}%`);
        }
      },
    });
    // Normalize strictly to standard TV-range yuv420p, no stray audio track, faststart for web streaming
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-i',
        rawOutPath,
        '-map',
        '0:v:0',
        '-an',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-color_range',
        'tv',
        '-crf',
        '20',
        '-preset',
        'medium',
        '-movflags',
        '+faststart',
        outPath,
      ],
      { stdio: 'pipe' },
    );
    await fs.rm(rawOutPath, { force: true });
    const renderSeconds = Math.round(((Date.now() - t0) / 1000) * 10) / 10;
    process.stdout.write('\n');

    const fileSizeMb = await getMb(outPath);
    const effectiveFps =
      Math.round((composition.durationInFrames / renderSeconds) * 10) / 10;

    // Copy into public/videos for static web preview & direct download
    await fs.copyFile(outPath, path.join(PUBLIC_VIDEOS, job.filename));

    console.log(
      `  Done ${job.filename}: ${renderSeconds}s (${effectiveFps} fps), ${fileSizeMb} MB`,
    );

    renders.push({
      id: job.id,
      label: job.label,
      outputFile: job.filename,
      frames: composition.durationInFrames,
      durationSec: job.spec.durationSec,
      fps: composition.fps,
      resolution: `${composition.width}x${composition.height}`,
      renderSeconds,
      effectiveFps,
      fileSizeMb,
    });
  }

  // Extract verification & proposal comparison frames directly from the rendered MP4s
  const v1Mp4 = path.join(OUT_DIR, 'vn-network-v1-vi.mp4');
  const v2Mp4 = path.join(OUT_DIR, 'vn-network-v2-en.mp4');

  const frameExtracts = [
    [v1Mp4, 7.2, 'code-v1-mid.jpg'],
    [v1Mp4, 11.4, 'code-v1-final.jpg'],
    [v2Mp4, 11.4, 'code-v2-final.jpg'],
  ];
  for (const [vid, sec, name] of frameExtracts) {
    const compareDst = path.join(PUBLIC_COMPARE, name);
    const assetDst = path.join(PROPOSAL_ASSETS, name);
    extractFrame(vid, sec, compareDst);
    await fs.copyFile(compareDst, assetDst);
  }

  const cpus = os.cpus();
  const benchmark = {
    measuredAt: new Date().toISOString(),
    bundleSeconds,
    machine: {
      cpuModel: cpus[0]?.model?.trim() ?? 'Unknown CPU',
      cpuCores: cpus.length,
      ramGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
      nodeVersion: process.version,
      os: `${os.platform()} ${os.release()}`,
    },
    bundleAssets: {
      basemapKb,
      worldBasemapKb,
      geojsonKb,
      totalMapKb: Math.round((basemapKb + worldBasemapKb + geojsonKb) * 10) / 10,
    },
    renders,
  };

  const benchPath = path.join(PUBLIC_DATA, 'benchmark.json');
  await fs.writeFile(benchPath, JSON.stringify(benchmark, null, 2));
  console.log('\nSaved benchmark.json:', JSON.stringify(benchmark, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
