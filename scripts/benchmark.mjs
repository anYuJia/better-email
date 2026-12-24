import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve,
} from 'node:path';
import { performance } from 'node:perf_hooks';
import { execFile } from 'node:child_process';
import { spawn } from 'node:child_process';
import { promisify } from 'node:util';

const root = resolve(new URL('..', import.meta.url).pathname);
const platformBinaryName = process.platform === 'win32' ? 'better-email.exe' : 'better-email';
const execFileAsync = promisify(execFile);
const sampleApp = process.argv.includes('--sample-app');
const sampleSync = process.argv.includes('--sample-sync');
const appSampleMs = Number(
  process.env.BETTER_EMAIL_BENCH_SAMPLE_MS
  ?? process.env.SWIFTMAIL_BENCH_SAMPLE_MS
  ?? 5000,
);

function bytes(value) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
}

function walkSize(path) {
  if (!existsSync(path)) return 0;
  const stat = statSync(path);
  if (stat.isFile()) return stat.size;
  return readdirSync(path).reduce((total, name) => total + walkSize(join(path, name)), 0);
}

function fileCount(path) {
  if (!existsSync(path)) return 0;
  const stat = statSync(path);
  if (stat.isFile()) return 1;
  return readdirSync(path).reduce((total, name) => total + fileCount(join(path, name)), 0);
}

function artifactSummary(path) {
  const exists = existsSync(path);
  return {
    path,
    exists,
    files: fileCount(path),
    size: bytes(walkSize(path)),
  };
}

function fileSummary(path) {
  const exists = existsSync(path);
  return {
    path,
    exists,
    size: bytes(walkSize(path)),
  };
}

function listFiles(path, predicate, limit = 20) {
  if (!existsSync(path)) return [];
  const stat = statSync(path);
  if (stat.isFile()) return predicate(path) ? [path] : [];
  if (predicate(path)) return [path];
  const matches = [];
  for (const name of readdirSync(path)) {
    if (matches.length >= limit) break;
    matches.push(...listFiles(join(path, name), predicate, limit - matches.length));
  }
  return matches;
}

function bundleArtifacts(path) {
  return listFiles(
    path,
    (candidate) => {
      const extension = extname(candidate).toLowerCase();
      return ['.app', '.dmg', '.msi', '.deb', '.appimage'].includes(extension);
    },
    20,
  ).map((candidate) => ({
    name: basename(candidate),
    ...artifactSummary(candidate),
  }));
}

function frontendAssets(path) {
  return listFiles(path, (candidate) => statSync(candidate).isFile(), 50)
    .map((candidate) => ({
      name: candidate.replace(`${path}/`, ''),
      size_bytes: statSync(candidate).size,
      size: bytes(statSync(candidate).size),
    }))
    .sort((a, b) => b.size_bytes - a.size_bytes)
    .slice(0, 8)
    .map(({ size_bytes: _sizeBytes, ...asset }) => asset);
}

function frontendAssetInventory(path) {
  return listFiles(
    path,
    (candidate) => statSync(candidate).isFile() && ['.js', '.css'].includes(extname(candidate).toLowerCase()),
    500,
  ).map((candidate) => ({
    path: candidate,
    name: relative(path, candidate).replaceAll('\\', '/'),
    size_bytes: statSync(candidate).size,
  }));
}

function assetGroupSummary(assets, limit = 12) {
  const sorted = [...assets].sort((a, b) => b.size_bytes - a.size_bytes);
  const sizeBytes = sorted.reduce((total, asset) => total + asset.size_bytes, 0);
  return {
    files: sorted.length,
    size_bytes: sizeBytes,
    size: bytes(sizeBytes),
    largest: sorted.slice(0, limit).map((asset) => ({
      name: asset.name,
      size: bytes(asset.size_bytes),
    })),
  };
}

function frontendLoadGroups(path) {
  const inventory = frontendAssetInventory(path);
  const inventoryByPath = new Map(inventory.map((asset) => [asset.path, asset]));
  const indexPath = join(path, 'index.html');
  if (!existsSync(indexPath)) {
    return {
      initial: assetGroupSummary([]),
      deferred: assetGroupSummary(inventory),
    };
  }

  const html = readFileSync(indexPath, 'utf8');
  const referencedAssets = [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css))["']/g)]
    .map((match) => match[1].replace(/^\.?\//, ''))
    .map((asset) => join(path, asset));
  const initialPaths = new Set();
  const pendingScripts = [];

  for (const assetPath of referencedAssets) {
    if (!inventoryByPath.has(assetPath)) continue;
    initialPaths.add(assetPath);
    if (extname(assetPath).toLowerCase() === '.js') pendingScripts.push(assetPath);
  }

  while (pendingScripts.length > 0) {
    const scriptPath = pendingScripts.pop();
    if (!scriptPath || !existsSync(scriptPath)) continue;
    const source = readFileSync(scriptPath, 'utf8');
    const staticImports = [
      ...source.matchAll(/(?:^|[;\n])import(?!\s*\()[^;]*?(?:from\s*)?["']([^"']+)["']/g),
    ];
    for (const match of staticImports) {
      const specifier = match[1];
      if (!specifier.startsWith('.')) continue;
      const importedPath = resolve(dirname(scriptPath), specifier);
      if (!inventoryByPath.has(importedPath) || initialPaths.has(importedPath)) continue;
      initialPaths.add(importedPath);
      if (extname(importedPath).toLowerCase() === '.js') pendingScripts.push(importedPath);
    }
  }

  const initial = inventory.filter((asset) => initialPaths.has(asset.path));
  const deferred = inventory.filter((asset) => !initialPaths.has(asset.path));
  return {
    initial: assetGroupSummary(initial),
    deferred: assetGroupSummary(deferred),
  };
}

function memorySnapshot() {
  const usage = process.memoryUsage();
  return {
    rss: bytes(usage.rss),
    heapUsed: bytes(usage.heapUsed),
    external: bytes(usage.external),
  };
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

function waitForExit(child) {
  return new Promise((resolveExit) => {
    child.once('exit', (code, signal) => resolveExit({ code, signal }));
  });
}

async function processRssBytes(pid) {
  if (process.platform === 'win32') {
    const { stdout } = await execFileAsync('powershell', [
      '-NoProfile',
      '-Command',
      `(Get-Process -Id ${pid}).WorkingSet64`,
    ]);
    return Number(stdout.trim());
  }
  const { stdout } = await execFileAsync('ps', ['-o', 'rss=', '-p', String(pid)]);
  const rssKb = Number(stdout.trim());
  return Number.isFinite(rssKb) ? rssKb * 1024 : 0;
}

/**
 * WKWebView/WebView2 renderer and networking processes live outside the main
 * Rust PID. Sum the root process and its descendants so "app memory" is not
 * mistaken for a single-process RSS number.
 */
async function webKitHelperProcesses(platform = process.platform) {
  if (platform !== 'darwin') return [];
  let stdout;
  try {
    ({ stdout } = await execFileAsync('ps', ['-axo', 'pid=,rss=,comm=']));
  } catch {
    return [];
  }
  const helpers = [];
  for (const line of stdout.split('\n')) {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
    if (!match) continue;
    const [, pidText, rssText, command] = match;
    if (!/\/com\.apple\.WebKit\.(GPU|WebContent|Networking)\.xpc\//.test(command)) continue;
    helpers.push({ pid: Number(pidText), rss: Number(rssText) * 1024, command });
  }
  return helpers;
}

async function processTreeRssBytes(rootPid, platform = process.platform, baselineWebKitPids = null) {
  if (platform === 'win32') return processRssBytes(rootPid);
  let stdout;
  try {
    ({ stdout } = await execFileAsync('ps', ['-axo', 'pid=,ppid=,rss=']));
  } catch {
    return 0;
  }
  const childrenByParent = new Map();
  const rssByPid = new Map();
  for (const line of stdout.split('\n')) {
    const [pidText, parentText, rssText] = line.trim().split(/\s+/);
    const pid = Number(pidText);
    const parent = Number(parentText);
    const rss = Number(rssText);
    if (!Number.isFinite(pid) || !Number.isFinite(parent)) continue;
    rssByPid.set(pid, Number.isFinite(rss) ? rss * 1024 : 0);
    const children = childrenByParent.get(parent) ?? [];
    children.push(pid);
    childrenByParent.set(parent, children);
  }
  const pending = [rootPid];
  const seen = new Set();
  let total = 0;
  while (pending.length > 0) {
    const pid = pending.pop();
    if (seen.has(pid)) continue;
    seen.add(pid);
    total += rssByPid.get(pid) ?? 0;
    for (const child of childrenByParent.get(pid) ?? []) pending.push(child);
  }
  // macOS WKWebView helpers are reparented to launchd (PPID 1), so tree walking
  // alone misses every WebContent/GPU/Networking helper. Attribute helpers that
  // appeared after this isolated app launch; concurrent OS WebKit launches can
  // still make this an upper-bound sample.
  if (platform === 'darwin' && baselineWebKitPids) {
    const helpers = await webKitHelperProcesses(platform);
    for (const helper of helpers) {
      if (seen.has(helper.pid) || baselineWebKitPids.has(helper.pid)) continue;
      seen.add(helper.pid);
      total += helper.rss;
    }
  }
  return total;
}

async function waitForReadyFile(path, launchStart, timeoutMs) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (existsSync(path)) {
      let payload = null;
      try {
        payload = JSON.parse(readFileSync(path, 'utf8'));
      } catch {
        await sleep(20);
        continue;
      }
      const message = typeof payload?.message === 'string' ? payload.message : '';
      const expectedMessages = Number(message.match(/messages=(\d+)/)?.[1] ?? 0);
      const milestones = payload?.startupTimeline?.milestones ?? {};
      if (expectedMessages > 0 && !milestones.first_message_row_painted) {
        await sleep(20);
        continue;
      }
      return {
        detected: true,
        ready_ms: Number((performance.now() - launchStart).toFixed(2)),
        payload,
      };
    }
    await sleep(50);
  }
  return {
    detected: false,
    timeout_ms: timeoutMs,
  };
}

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { parse_error: true };
  }
}

async function collectRssSamples(pid, sampleMs, intervalMs = 100) {
  const samples = [];
  const deadline = performance.now() + sampleMs;
  while (performance.now() < deadline) {
    try {
      const rss = await processRssBytes(pid);
      if (rss > 0) {
        samples.push({
          elapsed_ms: Number((performance.now()).toFixed(2)),
          rss,
        });
      }
    } catch {
      break;
    }
    await sleep(intervalMs);
  }
  const peak = samples.reduce((max, sample) => Math.max(max, sample.rss), 0);
  return {
    samples: samples.length,
    peak_rss: peak,
    peak_rss_human: bytes(peak),
  };
}

async function collectTreeRssSamples(pid, sampleMs, intervalMs = 300, baselineWebKitPids = null) {
  const samples = [];
  const deadline = performance.now() + sampleMs;
  while (performance.now() < deadline) {
    try {
      const rss = await processTreeRssBytes(pid, process.platform, baselineWebKitPids);
      if (rss > 0) samples.push({ rss });
    } catch {
      break;
    }
    await sleep(intervalMs);
  }
  const peak = samples.reduce((max, sample) => Math.max(max, sample.rss), 0);
  return {
    samples: samples.length,
    peak_process_tree_rss: peak,
    peak_process_tree_rss_human: bytes(peak),
    note: 'root process, descendants, and newly spawned macOS WebKit helpers; concurrent OS WebKit launches can make this an upper-bound sample',
  };
}

async function sampleReleaseApp(binaryPath, sampleMs, options = {}) {
  if (!existsSync(binaryPath)) {
    return {
      attempted: false,
      reason: 'release binary missing; run `npm run bench:release` first',
    };
  }

  const launchStart = performance.now();
  const readyDir = mkdtempSync(join(tmpdir(), 'better-email-bench-ready-'));
  const readyFile = join(readyDir, 'frontend-ready.json');
  const syncFile = join(readyDir, 'sync-complete.json');
  const baselineWebKitPids = new Set((await webKitHelperProcesses()).map((helper) => helper.pid));
  const child = spawn(binaryPath, [], {
    cwd: root,
    stdio: 'ignore',
    detached: process.platform !== 'win32',
    env: {
      ...process.env,
      BETTER_EMAIL_BENCH_READY_FILE: readyFile,
      BETTER_EMAIL_BENCH_SYNC_FILE: syncFile,
      BETTER_EMAIL_BENCH_SYNC: options.sampleSync ? '1' : '',
    },
  });
  const exitPromise = waitForExit(child);
  const pid = child.pid;
  if (!pid) {
    return {
      attempted: true,
      started: false,
      reason: 'process did not expose a pid',
    };
  }

  try {
    const sampleDelayMs = Math.max(250, sampleMs);
    const readyPromise = waitForReadyFile(readyFile, launchStart, sampleDelayMs);
    const syncPromise = options.sampleSync
      ? waitForReadyFile(syncFile, launchStart, sampleDelayMs)
      : Promise.resolve(null);
    const peakPromise = collectRssSamples(pid, sampleDelayMs);
    const treePromise = collectTreeRssSamples(pid, sampleDelayMs, 300, baselineWebKitPids);
    const earlyExit = await Promise.race([exitPromise, sleep(sampleDelayMs).then(() => null)]);
    if (earlyExit) {
      const startupReady = existsSync(readyFile)
        ? await waitForReadyFile(readyFile, launchStart, 1)
        : { detected: false, reason: 'app exited before frontend ready marker was written' };
      const syncSample = options.sampleSync
        ? existsSync(syncFile)
          ? { detected: true, payload: readJsonFile(syncFile) }
          : { detected: false, reason: 'app exited before sync marker was written' }
        : null;
      const peakRss = await peakPromise;
      const peakTree = await treePromise;
      return {
        attempted: true,
        started: true,
        exited_early: true,
        pid,
        sample_ms: sampleDelayMs,
        exit_code: earlyExit.code,
        exit_signal: earlyExit.signal,
        launch_wait_ms: Number((performance.now() - launchStart).toFixed(2)),
        startup_ready: startupReady,
        sync_sample: syncSample,
        peak_rss_sample: peakRss,
        process_tree_rss_sample: peakTree,
        reason: 'release app exited before RSS sample could be collected',
      };
    }
    const startupReady = await readyPromise;
    const syncSample = await syncPromise;
    const peakRss = await peakPromise;
    const peakTree = await treePromise;
    const rss = await processRssBytes(pid);
    const treeRss = await processTreeRssBytes(pid, process.platform, baselineWebKitPids);
    const newWebKitHelpers = (await webKitHelperProcesses())
      .filter((helper) => !baselineWebKitPids.has(helper.pid))
      .map((helper) => ({ pid: helper.pid, rss: helper.rss, rss_human: bytes(helper.rss), command: helper.command }));
    return {
      attempted: true,
      started: true,
      pid,
      sample_ms: sampleDelayMs,
      launch_wait_ms: Number((performance.now() - launchStart).toFixed(2)),
      startup_ready: startupReady,
      sync_sample: syncSample,
      peak_rss_sample: peakRss,
      process_tree_rss_sample: peakTree,
      rss,
      rss_human: bytes(rss),
      process_tree_rss: treeRss,
      process_tree_rss_human: bytes(treeRss),
      webkit_helpers: newWebKitHelpers,
    };
  } catch (error) {
    return {
      attempted: true,
      started: true,
      pid,
      sample_ms: sampleMs,
      error: String(error),
    };
  } finally {
    try {
      if (process.platform === 'win32') {
        child.kill();
      } else {
        process.kill(-pid, 'SIGTERM');
      }
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // Best-effort cleanup only.
      }
    }
    rmSync(readyDir, { recursive: true, force: true });
  }
}

const start = performance.now();
const distPath = join(root, 'dist');
const targetDebugBinaryPath = join(root, 'src-tauri', 'target', 'debug', platformBinaryName);
const targetReleasePath = join(root, 'src-tauri', 'target', 'release');
const targetReleaseBinaryPath = join(targetReleasePath, platformBinaryName);
const targetReleaseBundlePath = join(targetReleasePath, 'bundle');
const sqlitePath = join(root, 'src-tauri', 'target', 'debug', 'better-email-test.sqlite3');
const releaseBinaryExists = existsSync(targetReleaseBinaryPath);
const bundlePathExists = existsSync(targetReleaseBundlePath);
const gaps = [];
const frontendLoad = frontendLoadGroups(distPath);

if (!releaseBinaryExists) {
  gaps.push('release binary is missing; run `npm run bench:release` for a real app binary size sample');
}
if (!bundlePathExists) {
  gaps.push('Tauri bundle artifacts are missing; run `npm run tauri:build` when installer/package size is needed');
}
if (existsSync(targetReleasePath)) {
  gaps.push('cargo_release_dir_cache is a build cache, not the user-facing app size; prefer tauri_release_binary and tauri_bundles');
}
if (!existsSync(sqlitePath)) {
  gaps.push('sample SQLite file is not present because current tests use temporary databases');
}
if (!sampleApp) {
  gaps.push('idle app RSS and startup readiness were not sampled; run `npm run bench:app` after building release');
}
if (!sampleSync) {
  gaps.push('sync peak RSS was not sampled; run `npm run bench:sync` after building release');
}

const report = {
  measured_at: new Date().toISOString(),
  elapsed_ms: Number((performance.now() - start).toFixed(2)),
  frontend_dist: artifactSummary(distPath),
  frontend_assets_largest: frontendAssets(distPath),
  frontend_initial_load: frontendLoad.initial,
  frontend_deferred_assets: frontendLoad.deferred,
  tauri_debug_binary: fileSummary(targetDebugBinaryPath),
  tauri_release_binary: fileSummary(targetReleaseBinaryPath),
  cargo_release_dir_cache: artifactSummary(targetReleasePath),
  tauri_bundles: bundleArtifacts(targetReleaseBundlePath),
  sample_sqlite: {
    path: sqlitePath,
    exists: existsSync(sqlitePath),
    size: bytes(walkSize(sqlitePath)),
  },
  node_process_memory: memorySnapshot(),
  measurement_gaps: gaps,
};

if (sampleApp) {
  report.release_app_idle_sample = await sampleReleaseApp(targetReleaseBinaryPath, appSampleMs, {
    sampleSync,
  });
}

console.log(JSON.stringify(report, null, 2));
