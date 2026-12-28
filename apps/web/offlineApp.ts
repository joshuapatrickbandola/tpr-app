import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

const read = (path: string) => readFileSync(new URL(path, import.meta.url));

const DECODERS = ['jbig2_nowasm_fallback.js', 'openjpeg_nowasm_fallback.js'];
const readDecoder = (name: string) => readFileSync(createRequire(import.meta.url).resolve(`pdfjs-dist/wasm/${name}`));

/** Puts the PDF viewer's decoders for scanned pages at /pdf/, because it asks for them by name. */
export function pdfDecoders(): Plugin {
  return {
    name: 'tpr-pdf-decoders',
    configureServer(server) {
      server.middlewares.use('/pdf/', (req, res, next) => {
        const name = req.url?.slice(1).split('?')[0] ?? '';
        if (!DECODERS.includes(name)) return next();
        res.setHeader('Content-Type', 'text/javascript');
        res.end(readDecoder(name));
      });
    },
    generateBundle() {
      for (const name of DECODERS) this.emitFile({ type: 'asset', fileName: `pdf/${name}`, source: readDecoder(name) });
    },
  };
}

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
