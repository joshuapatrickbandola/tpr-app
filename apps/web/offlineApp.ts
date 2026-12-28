import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const read = (path: string) => readFileSync(new URL(path, import.meta.url));

/** Writes /sw.js with every file the app needs, and a version that changes when any of them does. */
export function offlineApp(): Plugin {
  return {
    name: 'tpr-offline-app',
    apply: 'build',
    generateBundle(_options, bundle) {
      const source = read('./sw.js').toString();
      const built = Object.keys(bundle).filter((file) => !file.endsWith('.html')).sort(); // names include a hash
      const extra = readdirSync(new URL('./public/', import.meta.url))
        .filter((file) => !file.startsWith('_')) // settings for Cloudflare, not files the app loads
        .sort();
      const hash = createHash('sha256').update(source).update(built.join()).update(read('./index.html'));
      for (const file of extra) hash.update(read(`./public/${file}`));
      const files = [...built, ...extra].map((file) => `/${file}`);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source
          .replace('__VERSION__', hash.digest('hex').slice(0, 12))
          .replace('__FILES__', () => JSON.stringify(files)),
      });
    },
  };
}
