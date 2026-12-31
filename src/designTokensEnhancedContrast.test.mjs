import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/design-tokens.css', 'utf8');

function blockAfter(text, opener) {
  const start = text.indexOf(opener);
  if (start < 0) throw new Error(`Cannot find ${opener}`);
  const open = text.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  throw new Error(`Unclosed block ${opener}`);
}

const baseRoot = blockAfter(css, ':root {');
const baseDark = blockAfter(css, ':root[data-theme="dark"] {');
const enhancedBlock = blockAfter(css, '@media (prefers-contrast: more) {');
const enhancedRoot = blockAfter(enhancedBlock, ':root {');
const enhancedDark = blockAfter(enhancedBlock, ':root[data-theme="dark"] {');

function variable(block, name) {
  return block.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1]?.trim() ?? '';
}

const hues = {
  neutral: Number(variable(baseRoot, 'primitive-hue-neutral')),
  paper: Number(variable(baseRoot, 'primitive-hue-paper')),
  accent: Number(variable(baseRoot, 'primitive-hue-accent')),
  success: Number(variable(baseRoot, 'primitive-hue-success')),
  warning: Number(variable(baseRoot, 'primitive-hue-warning')),
  danger: Number(variable(baseRoot, 'primitive-hue-danger')),
};

function parseOklch(value) {
  const tokenHue = value.match(/^oklch\(([\d.]+)\s+([\d.]+)\s+var\(--primitive-hue-(\w+)\)\)$/);
  if (tokenHue) return [Number(tokenHue[1]), Number(tokenHue[2]), hues[tokenHue[3]]];
  const literalHue = value.match(/^oklch\(([\d.]+)\s+([\d.]+)\s+([\d.]+)\)$/);
  if (literalHue) return [Number(literalHue[1]), Number(literalHue[2]), Number(literalHue[3])];
  throw new Error(`Cannot parse colour: ${value}`);
}

function role(theme, name) {
  const [base, enhanced] = theme === 'dark' ? [baseDark, enhancedDark] : [baseRoot, enhancedRoot];
  const value = variable(enhanced, name) || variable(base, name);
  const alias = value.match(/^var\(--([\w-]+)\)$/);
  return parseOklch(alias ? variable(base, alias[1]) || variable(enhanced, alias[1]) : value);
}

function luminance([lightness, chroma, hue]) {
  const angle = hue * Math.PI / 180;
  const a = chroma * Math.cos(angle);
  const b = chroma * Math.sin(angle);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const channels = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((channel) => Math.min(1, Math.max(0, channel)));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(first, second) {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const neutralSurfaces = [
  'color-canvas',
  'color-surface-sidebar',
  'color-surface-list',
  'color-surface-reader',
  'color-surface-raised',
  'color-surface-muted',
  'color-surface-selected',
];

describe('prefers-contrast: more — token remap', () => {
  it('adds an explicit enhanced block for both themes while keeping normal defaults', () => {
    expect(enhancedBlock).toContain('--color-text-tertiary');
    expect(enhancedBlock).toContain(':root[data-theme="dark"]');
    expect(variable(baseRoot, 'ui-focus-outline')).toBe('1px solid var(--color-focus)');
    expect(variable(baseRoot, 'color-border-subtle')).toBe('oklch(0.916 0.005 var(--primitive-hue-neutral))');
    expect(variable(baseDark, 'color-border-subtle')).toBe('oklch(0.345 0.010 var(--primitive-hue-neutral))');
  });

  for (const theme of ['light', 'dark']) {
    it(`${theme}: body hierarchy reaches enhanced 7:1+ on every neutral surface`, () => {
      const surfaces = neutralSurfaces.map((name) => [name, role(theme, name)]);
      for (const [name, ratio] of [
        ['color-text-primary', 12],
        ['color-text-secondary', 9],
        ['color-text-tertiary', 7],
      ]) {
        for (const [surface, color] of surfaces) {
          expect(contrast(role(theme, name), color), `${theme}: ${name} on ${surface}`).toBeGreaterThanOrEqual(ratio);
        }
      }
    });

    it(`${theme}: accent and semantic text stay readable on their semantic surfaces`, () => {
      for (const surface of ['color-surface-raised', 'color-surface-selected', 'color-accent-soft']) {
        expect(contrast(role(theme, 'color-text-accent'), role(theme, surface)), `${theme}: accent text on ${surface}`)
          .toBeGreaterThanOrEqual(7.5);
      }
      const semanticPairs = [
        ['color-success', ['color-surface-raised', 'color-success-soft']],
        ['color-warning', ['color-surface-raised', 'color-warning-soft']],
        ['color-danger', ['color-surface-raised', 'color-danger-soft']],
      ];
      for (const [foreground, backgrounds] of semanticPairs) {
        for (const background of backgrounds) {
          expect(contrast(role(theme, foreground), role(theme, background)), `${theme}: ${foreground} on ${background}`)
            .toBeGreaterThanOrEqual(7);
        }
      }
    });

    it(`${theme}: primary-action labels reach enhanced 7:1 across accent states`, () => {
      const label = role(theme, 'color-text-on-accent');
      for (const state of ['color-accent', 'color-accent-hover', 'color-accent-pressed']) {
        expect(contrast(label, role(theme, state)), `${theme}: label on ${state}`).toBeGreaterThanOrEqual(7);
      }
    });

    it(`${theme}: interactive edges and focus indicator meet enhanced non-text contrast`, () => {
      const structural = ['color-canvas', 'color-surface-sidebar', 'color-surface-list', 'color-surface-reader', 'color-surface-raised'];
      for (const surface of structural) {
        expect(contrast(role(theme, 'color-border-subtle'), role(theme, surface)), `${theme}: subtle border on ${surface}`)
          .toBeGreaterThanOrEqual(3);
        expect(contrast(role(theme, 'color-border-strong'), role(theme, surface)), `${theme}: strong border on ${surface}`)
          .toBeGreaterThanOrEqual(4);
      }
      for (const surface of [...neutralSurfaces, 'color-accent-soft']) {
        expect(contrast(role(theme, 'color-focus'), role(theme, surface)), `${theme}: focus on ${surface}`)
          .toBeGreaterThanOrEqual(5);
      }
      const enhanced = theme === 'dark' ? enhancedDark : enhancedRoot;
      expect(variable(enhanced, 'ui-focus-outline')).toBe('2px solid var(--color-focus)');
      expect(variable(enhanced, 'ui-focus-ring')).toBe('0 0 0 3px var(--color-focus)');
    });
  }
});
