import { describe, expect, it } from 'vitest';
import { matchPaths } from '../src/lib/files.ts';

describe('naming a file in a message', () => {
  const files = ['README.md', 'src/index.ts', 'src/providers/index.ts', 'src/pricing.ts', 'docs/AGENTS.md'];

  it('puts names that start with what was typed first, and short paths before long ones', () => {
    expect(matchPaths(files, 'ind', 5)).toEqual(['src/index.ts', 'src/providers/index.ts']);
    expect(matchPaths(files, 'agents', 5)).toEqual(['docs/AGENTS.md']);
  });
  it('also finds letters in order, and lists the top files when nothing is typed', () => {
    expect(matchPaths(files, 'spi', 5)).toContain('src/providers/index.ts');
    expect(matchPaths(files, '', 2)).toEqual(['README.md', 'src/index.ts']);
    expect(matchPaths(files, 'zzz', 5)).toEqual([]);
  });
});
