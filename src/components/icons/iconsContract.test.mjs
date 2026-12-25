import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as tabler from '@tabler/icons-react';

/*
 * 图标契约：
 * 1. 图标只能从 src/components/icons 引入，业务文件不得依赖图标库本身。
 * 2. 尺寸只允许 16 / 18 / 20（UI_UX_SPEC「图标系统」一节）。
 * 3. 描边宽度由 global.css 的 --ui-icon-stroke 统一控制，调用点不得再传 strokeWidth。
 * 4. 入口文件导出的每个图标都必须在图标库中真实存在。
 */

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const iconsDir = join(repoRoot, 'src', 'components', 'icons');
const barrelPath = join(iconsDir, 'index.ts');
const barrel = readFileSync(barrelPath, 'utf8');

const ALLOWED_SIZES = new Set(['16', '18', '20']);
const iconNames = [...barrel.matchAll(/Icon\w+ as (\w+)/g)].map((match) => match[1]);
const exportedTablerNames = [...barrel.matchAll(/(Icon\w+) as \w+/g)].map((match) => match[1]);

function sourceFiles(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, acc);
    else if (/\.tsx?$/.test(entry) && !full.startsWith(iconsDir)) acc.push(full);
  }
  return acc;
}

const files = sourceFiles(join(repoRoot, 'src')).sort();
const iconSet = new Set(iconNames);

function styleFiles(dir, acc = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) styleFiles(full, acc);
    else if (entry.endsWith('.css')) acc.push(full);
  }
  return acc;
}

function iconUsages() {
  const usages = [];
  for (const file of files) {
    const code = readFileSync(file, 'utf8');
    if (!code.includes('from \'') || !/(^|\n)\s*import \{/.test(code)) continue;
    for (const name of iconSet) {
      const pattern = new RegExp(`<${name}(\\s[^<>]*?)?/>`, 'g');
      for (const match of code.matchAll(pattern)) {
        const line = code.slice(0, match.index).split('\n').length;
        usages.push({ file: relative(repoRoot, file), line, name, attrs: match[1] ?? '' });
      }
    }
  }
  return usages;
}

describe('图标契约', () => {
  it('业务代码不直接依赖图标库', () => {
    const offenders = files.filter((file) => readFileSync(file, 'utf8').includes("from '@tabler/icons-react'"));
    expect(offenders.map((file) => relative(repoRoot, file))).toEqual([]);
  });

  it('图标尺寸只使用 16 / 18 / 20', () => {
    const offenders = iconUsages()
      .map((usage) => ({ ...usage, size: /size=\{(\d+)\}/.exec(usage.attrs)?.[1] }))
      .filter((usage) => usage.size !== undefined && !ALLOWED_SIZES.has(usage.size))
      .map((usage) => `${usage.file}:${usage.line} <${usage.name} size={${usage.size}}>`);
    expect(offenders).toEqual([]);
  });

  it('调用点不自行指定描边宽度', () => {
    const offenders = iconUsages()
      .filter((usage) => usage.attrs.includes('strokeWidth'))
      .map((usage) => `${usage.file}:${usage.line} <${usage.name}>`);
    expect(offenders).toEqual([]);
  });

  it('样式表不会把产品图标压到 16px 以下或改成非规范尺寸', () => {
    const offenders = [];
    for (const file of styleFiles(join(repoRoot, 'src'))) {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = rule[1].trim().replace(/\s+/g, ' ');
        if (!/(^|[\s>+~,(])svg\b|\.account-switcher-chevron\b/.test(selector)) continue;
        for (const dimension of ['width', 'height']) {
          const value = new RegExp(`(?:^|;)\\s*${dimension}\\s*:\\s*(\\d+(?:\\.\\d+)?)px`).exec(rule[2]);
          if (value && !ALLOWED_SIZES.has(value[1])) {
            offenders.push(`${relative(repoRoot, file)} ${selector} ${dimension}: ${value[1]}px`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('入口导出的图标都存在于图标库', () => {
    const missing = exportedTablerNames.filter((name) => !(name in tabler));
    expect(missing).toEqual([]);
  });

  it('入口对外暴露的是业务语义名', () => {
    const raw = iconNames.filter((name) => name.startsWith('Icon'));
    expect(raw).toEqual([]);
  });

  it('安全与警示语义使用完整可辨的轮廓', () => {
    expect(barrel).toContain('IconShield as ShieldCheck');
    expect(barrel).toContain('IconAlertTriangle as ShieldAlert');
    expect(barrel).not.toContain('IconShieldCheck as ShieldCheck');
    expect(barrel).not.toContain('IconShieldExclamation as ShieldAlert');
  });

  it('图标总数保持稳定（防止误删导出）', () => {
    expect(iconNames.length).toBeGreaterThanOrEqual(129);
  });
});
