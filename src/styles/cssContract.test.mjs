import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (relativePath) => readFileSync(join(repoRoot, relativePath), 'utf8');

/* ---------------------------------------------------------------- helpers */

function listFiles(dir, test, out = []) {
  for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
    const child = `${dir}/${entry.name}`;
    if (entry.isDirectory()) listFiles(child, test, out);
    else if (test(entry.name)) out.push(child);
  }
  return out;
}
const cssFiles = () => listFiles('src', (name) => name.endsWith('.css')).sort();
const codeFiles = () =>
  listFiles('src', (name) => /\.(?:ts|tsx|mjs)$/.test(name) && !name.includes('.test.')).sort();

const normWs = (text) => text.replace(/\s+/g, ' ').trim();
const normSelector = (selector) => normWs(selector).replace(/\s*([>+~])\s*/g, '$1');

/**
 * Minimal CSS block parser (comments stripped, strings/parens respected).
 * Returns flat rule records with normalized selector lists, declarations and
 * the at-rule context chain (media/container/supports/...).
 */
function parseCss(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];

  function skipString(text, index) {
    const quote = text[index];
    let i = index + 1;
    while (i < text.length) {
      if (text[i] === '\\') { i += 2; continue; }
      if (text[i] === quote) return i + 1;
      i += 1;
    }
    return i;
  }

  function splitTopLevel(text, separator) {
    const parts = [];
    let depth = 0;
    let start = 0;
    let i = 0;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '"' || ch === "'") { i = skipString(text, i); continue; }
      if (ch === '(' || ch === '[') depth += 1;
      else if (ch === ')' || ch === ']') depth -= 1;
      else if (ch === separator && depth === 0) {
        parts.push(text.slice(start, i));
        start = i + 1;
      }
      i += 1;
    }
    parts.push(text.slice(start));
    return parts;
  }

  function parseDecls(body) {
    const decls = [];
    for (const chunk of splitTopLevel(body, ';')) {
      const idx = chunk.indexOf(':');
      if (idx < 0) continue;
      const prop = chunk.slice(0, idx).trim();
      if (!prop || prop.startsWith('@')) continue;
      let value = normWs(chunk.slice(idx + 1));
      let important = false;
      if (/!important\s*$/i.test(value)) {
        important = true;
        value = value.replace(/\s*!important\s*$/i, '');
      }
      decls.push({ prop: prop.toLowerCase(), rawProp: prop, value, important });
    }
    return decls;
  }

  function walk(text, context) {
    let i = 0;
    while (i < text.length) {
      const open = text.indexOf('{', i);
      if (open < 0) break;
      let prelude = text.slice(i, open);
      const lastSemicolon = prelude.lastIndexOf(';');
      if (lastSemicolon >= 0) prelude = prelude.slice(lastSemicolon + 1);
      prelude = prelude.trim();
      let depth = 0;
      let j = open;
      while (j < text.length) {
        const ch = text[j];
        if (ch === '"' || ch === "'") { j = skipString(text, j); continue; }
        if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
        j += 1;
      }
      const body = text.slice(open + 1, j);
      i = j + 1;
      if (!prelude) continue;
      if (prelude.startsWith('@')) {
        const name = /^@([\w-]+)/.exec(prelude)?.[1] ?? '';
        if (['keyframes', '-webkit-keyframes', 'font-face', 'property'].includes(name)) continue;
        walk(body, context ? `${context} | ${normWs(prelude)}` : normWs(prelude));
      } else {
        rules.push({
          context,
          selectorText: normWs(prelude),
          selectors: splitTopLevel(prelude, ',').map((s) => normSelector(s)).filter(Boolean),
          decls: parseDecls(body),
        });
      }
    }
  }

  walk(clean, '');
  return rules;
}

/* --------------------------------------------------- 1. token liveness */

function customPropertyGraph() {
  const definitions = new Map(); // name -> { file, value }
  const edges = new Map(); // name -> Set(referenced custom props)
  for (const file of cssFiles()) {
    for (const rule of parseCss(read(file))) {
      for (const decl of rule.decls) {
        if (!decl.rawProp.startsWith('--')) continue;
        definitions.set(decl.rawProp, { file, value: decl.value });
        const refs = [...decl.value.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]);
        if (!edges.has(decl.rawProp)) edges.set(decl.rawProp, new Set());
        for (const ref of refs) edges.get(decl.rawProp).add(ref);
      }
    }
  }
  return { definitions, edges };
}

function aliveTokens() {
  const { definitions, edges } = customPropertyGraph();
  const roots = new Set();
  // Usages in component declarations (anything that is not a custom-property definition).
  for (const file of cssFiles()) {
    for (const rule of parseCss(read(file))) {
      for (const decl of rule.decls) {
        if (decl.rawProp.startsWith('--')) continue;
        for (const m of decl.value.matchAll(/var\(\s*(--[\w-]+)/g)) roots.add(m[1]);
      }
    }
  }
  // Usages from TS/TSX/MJS (inline styles, Tailwind arbitrary values, quoted names).
  for (const file of codeFiles()) {
    const source = read(file);
    for (const m of source.matchAll(/var\(\s*(--[\w-]+)/g)) roots.add(m[1]);
    for (const m of source.matchAll(/['"`](--ui-[\w-]+|--st-[\w-]+)['"`]/g)) roots.add(m[1]);
  }
  const alive = new Set();
  const queue = [...roots];
  while (queue.length > 0) {
    const name = queue.pop();
    if (alive.has(name)) continue;
    alive.add(name);
    for (const ref of edges.get(name) ?? []) queue.push(ref);
  }
  return { definitions, alive };
}

describe('CSS token contract — no dead design tokens', () => {
  const { definitions, alive } = aliveTokens();

  it('every --ui-* token defined in design-tokens.css is reachable from real usage', () => {
    const dead = [...definitions.entries()]
      .filter(([name, def]) => def.file === 'src/design-tokens.css' && name.startsWith('--ui-') && !alive.has(name))
      .map(([name]) => name);
    expect(dead).toEqual([]);
  });

  it('every --st-* token defined in settings-tokens.css is reachable from real usage', () => {
    const dead = [...definitions.entries()]
      .filter(([name, def]) => def.file === 'src/components/settings/settings-tokens.css' && !alive.has(name))
      .map(([name]) => name);
    expect(dead).toEqual([]);
  });

  it('keeps the legacy alias escape hatch closed (no --z-* / --surface-active shims)', () => {
    const source = read('src/design-tokens.css');
    expect(source).not.toMatch(/--z-(?:composer|dialog)\s*:/);
    expect(source).not.toMatch(/--surface-active\s*:/);
  });
});

/* ------------------------------------------------------- 2. z-index rules */

describe('CSS layering contract — global layers use --ui-z-* tokens', () => {
  const tokensSource = read('src/design-tokens.css');
  const tokenValues = new Map(
    [...tokensSource.matchAll(/(--ui-z-[\w-]+)\s*:\s*(\d+)\s*;/g)].map((m) => [m[1], Number(m[2])]),
  );

  it('names the global layers, including the select portal layer', () => {
    expect(tokenValues.get('--ui-z-select')).toBe(10050);
    expect(tokenValues.get('--ui-z-dialog')).toBe(10000);
    expect(tokenValues.get('--ui-z-tooltip')).toBe(10000);
    expect(tokenValues.get('--ui-z-toast')).toBe(10001);
    expect(tokenValues.get('--ui-z-chrome')).toBe(3000);
    expect(tokenValues.get('--ui-z-popover')).toBe(2500);
    // Layers at or above 1000 are strictly ordered unless they share a layer by design.
    const ordered = ['--ui-z-composer', '--ui-z-overlay', '--ui-z-gate', '--ui-z-menu',
      '--ui-z-popover', '--ui-z-contact-portal', '--ui-z-image-preview', '--ui-z-chrome',
      '--ui-z-dialog', '--ui-z-toast', '--ui-z-toast-raised', '--ui-z-select'];
    const values = ordered.map((name) => tokenValues.get(name));
    for (const value of values) expect(typeof value).toBe('number');
    expect([...values].sort((a, b) => a - b)).toEqual(values);
  });

  it('no component CSS uses a raw z-index at or above 1000', () => {
    const offenders = [];
    for (const file of cssFiles()) {
      for (const rule of parseCss(read(file))) {
        for (const decl of rule.decls) {
          if (decl.prop !== 'z-index') continue;
          if (/^var\(\s*--ui-z-[\w-]+\s*\)$/.test(decl.value)) {
            const token = /--ui-z-[\w-]+/.exec(decl.value)[0];
            if (!tokenValues.has(token)) offenders.push(`${file}: unknown ${token}`);
            continue;
          }
          if (/^var\(/.test(decl.value)) {
            offenders.push(`${file}: non-token z-index var ${decl.value}`);
            continue;
          }
          if (['auto', 'initial', 'inherit', 'unset', 'revert'].includes(decl.value)) continue;
          if (!/^\d+$/.test(decl.value) || Number(decl.value) >= 1000) {
            offenders.push(`${file}: raw z-index ${decl.value}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('component code never hardcodes a >= 1000 Tailwind z-index utility', () => {
    const offenders = [];
    for (const file of listFiles('src', (name) => name.endsWith('.tsx') && !name.includes('.test.'))) {
      const source = read(file);
      for (const m of source.matchAll(/\bz-\[([^\]]+)\]/g)) {
        const value = m[1].trim();
        if (/^\d+$/.test(value) && Number(value) >= 1000) offenders.push(`${file}: z-[${value}]`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('every declared --ui-z-* layer is actually consumed', () => {
    const used = new Set();
    for (const file of [...cssFiles(), ...codeFiles()]) {
      const source = read(file);
      for (const m of source.matchAll(/var\(\s*(--ui-z-[\w-]+)/g)) used.add(m[1]);
    }
    expect([...tokenValues.keys()].filter((name) => !used.has(name))).toEqual([]);
  });
});

/* ------------------------------------ 3. no shadowed duplicate declarations */

describe('CSS duplicate-layer contract — no declaration is already overridden as a copy', () => {
  const allRules = new Map(); // file -> parsed rules
  for (const file of cssFiles()) allRules.set(file, parseCss(read(file)));

  it('same file + same selector list: an earlier declaration is never fully shadowed by a later copy', () => {
    const offenders = [];
    for (const [file, rules] of allRules) {
      for (let r = 0; r < rules.length; r += 1) {
        const rule = rules[r];
        for (const decl of rule.decls) {
          const coveredByLater = rule.selectors.every((selector) => rules.slice(r + 1).some((later) => (
            later.context === rule.context
            && later.selectors.includes(selector)
            && later.decls.some((d) => d.prop === decl.prop && !(decl.important && !d.important))
          )));
          if (coveredByLater) {
            offenders.push(`${file}: ${rule.selectorText.slice(0, 80)} { ${decl.rawProp}: ${decl.value} }`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('main cascade: a plain rule is never shadowed by a matching .app-shell copy', () => {
    // Expand the @import cascade of the entry sheet, in order.
    const entry = join(repoRoot, 'src', 'ui-2026.css');
    const ordered = [];
    const visit = (abs) => {
      const text = readFileSync(abs, 'utf8');
      for (const m of text.matchAll(/@import\s+['"](.+?)['"]/g)) {
        if (m[1].startsWith('./')) visit(join(dirname(abs), m[1]));
      }
      const rel = relative(repoRoot, abs);
      if (allRules.has(rel)) ordered.push([rel, allRules.get(rel)]);
    };
    visit(entry);

    const shellProviders = new Map();
    const flat = [];
    for (const [file, rules] of ordered) {
      for (const rule of rules) flat.push({ file, rule });
    }
    for (const { rule } of flat) {
      for (const selector of rule.selectors) {
        if (!selector.startsWith('.app-shell ')) continue;
        const base = selector.slice('.app-shell '.length);
        for (const decl of rule.decls) {
          const key = `${base}\u0000${rule.context}\u0000${decl.prop}`;
          if (!shellProviders.has(key)) shellProviders.set(key, []);
          shellProviders.get(key).push({ rule, decl });
        }
      }
    }
    const offenders = [];
    for (const { file, rule } of flat) {
      for (const decl of rule.decls) {
        const covered = rule.selectors.every((selector) => {
          const providers = (shellProviders.get(`${selector}\u0000${rule.context}\u0000${decl.prop}`) ?? [])
            .filter((p) => p.rule !== rule && !(decl.important && !p.decl.important))
            .filter((p) => p.rule.context === '' || p.rule.context === rule.context);
          return providers.length > 0;
        });
        if (covered) offenders.push(`${file}: ${rule.selectorText.slice(0, 80)} { ${decl.rawProp}: ${decl.value} }`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
