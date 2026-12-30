import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

// Mechanical guards for the module structure described in ARCHITECTURE.md.
// Every invariant here is load-bearing: a violation fails the build.

const root = path.resolve(import.meta.dir, '..');
const scanRoots = ['src/shared', 'panel', 'service', 'background', 'status', 'scripts'];

const sourceFiles = (): string[] => {
  const files: string[] = [];
  const walk = (relative: string) => {
    const absolute = path.join(root, relative);
    for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
      const child = `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() && entry.name.endsWith('.ts')) files.push(child);
    }
  };
  for (const base of scanRoots) walk(base);
  return files.sort();
};

const importsOf = (file: string): string[] => {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const specs: string[] = [];
  for (const match of text.matchAll(/(?:from\s+|import\(\s*)['"]([^'"]+)['"]/g)) {
    const spec = match[1] ?? '';
    if (!spec.startsWith('.')) continue;
    specs.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
  }
  return specs;
};

const files = sourceFiles();
const production = files.filter((file) => !file.endsWith('.test.ts'));

describe('architecture guards', () => {
  test('shared contracts depend on nothing higher', () => {
    for (const file of files.filter((entry) => entry.startsWith('src/shared/'))) {
      for (const dependency of importsOf(file)) {
        expect(dependency.startsWith('src/shared/')).toBe(true);
      }
    }
    expect(production).toContain('src/shared/edit-contract.ts');
  });

  test('panel and service never cross the guest/service seam directly', () => {
    for (const file of production.filter((entry) => entry.startsWith('panel/'))) {
      for (const dependency of importsOf(file)) {
        expect(dependency.startsWith('service/')).toBe(false);
        expect(dependency.startsWith('node:')).toBe(false);
      }
    }
    for (const file of production.filter((entry) => entry.startsWith('service/'))) {
      for (const dependency of importsOf(file)) {
        expect(dependency.startsWith('panel/')).toBe(false);
        expect(dependency.startsWith('background/')).toBe(false);
        expect(dependency.startsWith('status/')).toBe(false);
      }
    }
  });

  test('panel UI and model modules stay below features and the composition root', () => {
    for (const file of production.filter((entry) => entry.startsWith('panel/ui/') || entry.startsWith('panel/model/'))) {
      for (const dependency of importsOf(file)) {
        expect(dependency.startsWith('panel/features/')).toBe(false);
        expect(dependency === 'panel/main.ts').toBe(false);
        expect(dependency.startsWith('panel/client/')).toBe(false);
      }
    }
  });

  test('only the typed client talks serviceRequest and only the editing service reads editing-token', () => {
    for (const file of production.filter((entry) => entry.startsWith('panel/'))) {
      const text = fs.readFileSync(path.join(root, file), 'utf8');
      if (file === 'panel/client/api.ts') continue;
      expect(text.includes('serviceRequest')).toBe(false);
    }
    const tokenReaders = production
      .filter((file) => !file.startsWith('scripts/'))
      .filter((file) => /['"]editing-token['"]/.test(fs.readFileSync(path.join(root, file), 'utf8')));
    expect(tokenReaders.sort()).toEqual(['service/editing/constants.ts']);
  });

  test('Jira domain modules do not depend on delivery layers', () => {
    for (const file of production.filter((entry) => entry.startsWith('service/jira/'))) {
      for (const dependency of importsOf(file)) {
        expect(dependency.startsWith('service/editing')).toBe(false);
        expect(dependency.startsWith('service/provider')).toBe(false);
        expect(['service/server.ts', 'service/main.ts'].includes(dependency)).toBe(false);
      }
    }
  });
});
