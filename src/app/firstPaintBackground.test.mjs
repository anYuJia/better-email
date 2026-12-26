import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relativePath) => readFileSync(join(repoRoot, relativePath), 'utf8');

const tokensCss = read('src/design-tokens.css').replace(/\/\*[\s\S]*?\*\//g, '');
const rootBlock = tokensCss.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
const darkBlock = tokensCss.match(/:root\[data-theme="dark"\]\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

function variable(block, name) {
  return block.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1]?.trim() ?? '';
}

function parseOklch(block, name) {
  const value = variable(block, name).replace(
    /var\(--primitive-hue-(\w+)\)/,
    (_, key) => variable(rootBlock, `primitive-hue-${key}`),
  );
  const match = value.match(/oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)\)/);
  if (!match) throw new Error(`Cannot parse --${name}: ${value}`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function oklchToHex([lightness, chroma, hue]) {
  const angle = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(angle);
  const b = chroma * Math.sin(angle);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((channel) => Math.min(1, Math.max(0, channel)));
  const encode = (value) => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
  return `#${linear
    .map((value) => Math.round(encode(value) * 255).toString(16).padStart(2, '0'))
    .join('')}`;
}

const lightCanvasHex = oklchToHex(parseOklch(rootBlock, 'color-canvas'));
const darkCanvasHex = oklchToHex(parseOklch(darkBlock, 'color-canvas'));

function hexToRgb(hex) {
  return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
}

describe('first-paint canvas matches --color-canvas', () => {
  it('derives the expected sRGB equivalents from the design tokens', () => {
    expect(lightCanvasHex).toBe('#f8f9fb');
    expect(darkCanvasHex).toBe('#121417');
  });

  it('index.html paints first frame with the canvas colour in both themes', () => {
    const html = read('index.html');
    expect(html).toMatch(new RegExp(`:root\\s*\\{[^}]*--app-bg:\\s*${lightCanvasHex};`));
    expect(html).toMatch(new RegExp(`:root\\[data-theme='dark'\\]\\s*\\{[^}]*--app-bg:\\s*${darkCanvasHex};`));
  });

  it('splash screen uses the same canvas colour in both themes', () => {
    const splash = read('public/splashscreen.html');
    expect(splash).toMatch(new RegExp(`:root\\s*\\{[^}]*--splash-bg:\\s*${lightCanvasHex};`));
    expect(splash).toMatch(new RegExp(`:root\\[data-theme="dark"\\]\\s*\\{[^}]*--splash-bg:\\s*${darkCanvasHex};`));
  });

  it('tauri windows start on the light canvas colour', () => {
    const config = JSON.parse(read('src-tauri/tauri.conf.json'));
    const windows = config.app.windows.filter((window) => window.backgroundColor !== undefined);
    expect(windows.length).toBeGreaterThanOrEqual(2);
    for (const window of windows) {
      expect(window.backgroundColor, `${window.label} backgroundColor`).toBe(lightCanvasHex);
    }
  });

  it('rust native window background matches the same canvas colours', () => {
    const rust = read('src-tauri/src/lib.rs');
    const [lr, lg, lb] = hexToRgb(lightCanvasHex);
    const [dr, dg, db] = hexToRgb(darkCanvasHex);
    expect(rust).toContain(`tauri::Theme::Dark => tauri::window::Color(${dr}, ${dg}, ${db}, 255)`);
    expect(rust).toContain(`tauri::window::Color(${lr}, ${lg}, ${lb}, 255)`);
    expect(rust).not.toContain('#f7f8f7');
  });

  it('startup failure surface and app error boundary use real canvas/text tokens', () => {
    const appRoot = read('src/app/AppRoot.tsx');
    expect(appRoot).toContain('var(--color-canvas, #f8f9fb)');
    expect(appRoot).toContain('var(--color-text-primary');
    expect(appRoot).not.toContain('var(--color-bg');
    const globalCss = read('src/styles/global.css');
    const boundary = globalCss.match(/\.app-error-boundary\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(boundary).toMatch(/background:\s*var\(--ui-bg\)/);
    expect(variable(rootBlock, 'ui-bg')).toBe('var(--color-canvas)');
  });
});
