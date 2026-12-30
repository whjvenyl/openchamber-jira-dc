import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';

const read = (path: string): string => fs.readFileSync(path, 'utf8');
const exists = (path: string): boolean => fs.existsSync(path) && fs.statSync(path).size > 0;

describe('demo page, screenshots and README links', () => {
  test('every screenshot referenced by the README or demo page exists', () => {
    const readme = read('README.md');
    const demo = read('docs/index.html');
    const readmeShots = [...readme.matchAll(/docs\/screenshots\/([\w.-]+\.png)/g)].map((match) => match[1] ?? '');
    const demoShots = [...demo.matchAll(/screenshots\/([\w.-]+\.png)/g)].map((match) => match[1] ?? '');
    expect(readmeShots.length).toBeGreaterThanOrEqual(8);
    expect(new Set(readmeShots)).toEqual(new Set(demoShots));
    for (const shot of new Set(readmeShots)) {
      expect(exists(`docs/screenshots/${shot}`)).toBe(true);
    }
    expect(exists('docs/jira-mark.svg')).toBe(true);
    expect(exists('docs/features.md')).toBe(true);
    expect(readme).toContain('docs/features.md');
    expect(fs.existsSync('LICENSE')).toBe(true);
  });

  test('capture script covers every demo shot hook and writes the referenced files', () => {
    const script = read('scripts/capture-screenshots.sh');
    const demo = read('docs/index.html');
    const shots = [...script.matchAll(/shoot\s+(\w+)\s+\d+\s+\d+\s+([\w.-]+\.png)/g)]
      .map((match) => ({ hook: match[1] ?? '', file: match[2] ?? '' }));
    expect(shots.map((shot) => shot.hook).sort()).toEqual([
      'assignee', 'board', 'create', 'inline', 'labels', 'list', 'mention', 'people', 'preview', 'project',
    ]);
    for (const shot of shots) {
      expect(demo).toContain(`'${shot.hook}'`);
      expect(exists(`docs/screenshots/${shot.file}`)).toBe(true);
    }
    expect(read('README.md')).toContain('?shot=list|project|people|preview|inline|labels|assignee|mention|create|board');
  });

  test('release docs stay aligned with package.json version', () => {
    const pkg = JSON.parse(read('package.json')) as { version: string };
    const readme = read('README.md');
    expect(readme).toContain(`version ${pkg.version}`);
    expect(readme).toContain(`#v${pkg.version}`);
    expect(read('scripts/capture-screenshots.sh')).toContain('board.png');
    expect(read('.github/workflows/release.yml')).toContain('board/index.html board/main.js');
  });
});
