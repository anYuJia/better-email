import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function sourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
    const child = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      // Settings surfaces belong to another owner; they are checked there.
      if (child === 'src/components/settings') continue;
      out.push(...sourceFiles(child));
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.push(child);
    }
  }
  return out;
}

const files = sourceFiles('src').map((file) => ({
  file,
  lines: readFileSync(join(repoRoot, file), 'utf8').split('\n'),
}));

describe('user-facing error copy never leaks a raw Error: prefix', () => {
  it('status sinks (setStatus / onStatus / setLoadError) do not interpolate String(error)', () => {
    const offenders = [];
    for (const { file, lines } of files) {
      lines.forEach((line, index) => {
        if (/\b(?:setStatus|onStatus|setLoadError|setSaveError|setBatchError|setActionError|setDeleteRefreshError)\(\s*(?:`|'|"|String\()/.test(line)
          && /String\((?:error|err|reason|cause|saveError)\)/.test(line)) {
          offenders.push(`${file}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it('no source outside settings hand-rolls a single Error: strip instead of errorText()', () => {
    const offenders = [];
    for (const { file, lines } of files) {
      lines.forEach((line, index) => {
        if (/replace\(\/\^Error/.test(line) && !file.startsWith('src/app/errorText')) {
          offenders.push(`${file}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it('remaining String(error) usage is confined to log payload fields', () => {
    const offenders = [];
    for (const { file, lines } of files) {
      lines.forEach((line, index) => {
        const isLogPayload = /^\s*(?:error|message):/.test(line)
          || /[{,]\s*error:\s*String\(error\)\s*\}/.test(line);
        if (/String\((?:error|reason|saveError)\)/.test(line) && !isLogPayload) {
          offenders.push(`${file}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
