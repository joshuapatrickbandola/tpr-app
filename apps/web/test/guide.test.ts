import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const folder = new URL('../src/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, folder), 'utf8').replace(/\s+/g, ' ');

it('names only buttons and screens that are still in the app', () => {
  const names = new Set([...read('Guide.tsx').replace(/\/\*.*?\*\//g, '').matchAll(/<b>(.*?)<\/b>/g)].map((m) => m[1]!));
  expect(names.size).toBeGreaterThan(20);
  const app = readdirSync(folder)
    .filter((file) => file.endsWith('.tsx') && file !== 'Guide.tsx')
    .map(read)
    .join('\n')
    .replaceAll('{SUBJECTS[subject]} group', 'Math group English group');
  // On screen as text between tags, or in quotes.
  const isThere = (name: string) => [`> ${name} <`, `>${name}<`, `'${name}'`, `"${name}"`].some((text) => app.includes(text)) || name.endsWith(' group') && app.includes(name);
  expect([...names].filter((name) => !isThere(name))).toEqual([]);
});
