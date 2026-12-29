import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, runnerImport, type Plugin } from 'vite';
import { pdfDecoders } from '../web/offlineApp';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Screens the demo replaces: there is no Google sign-in, and no PIN to set or forget. */
const REPLACED: Record<string, string> = { './SignIn': here('./src/ChooseRole.tsx'), './Lock': here('./src/NoLock.tsx') };
function replacedScreens(): Plugin {
  const web = here('../web/src/').replaceAll('\\', '/');
  return {
    name: 'tpr-demo-screens',
    enforce: 'pre',
    resolveId: (source, importer) => (importer?.replaceAll('\\', '/').startsWith(web) ? REPLACED[source] : undefined),
  };
}

/** Makes the sample database once, and puts it at /sample.json. */
function sampleData(): Plugin {
  let made: Promise<string> | undefined;
  const make = () => (made ??= runnerImport<typeof import('./build/makeSample')>(here('./build/makeSample.ts')).then(({ module }) => module.makeSample()));
  return {
    name: 'tpr-demo-sample',
    configureServer(server) {
      server.middlewares.use('/sample.json', (_req, res, next) => void make().then((data) => res.end(data), next));
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sample.json', source: await make() });
    },
  };
}

const server = { port: 5174, strictPort: true };
export default defineConfig({
  plugins: [replacedScreens(), react(), pdfDecoders(), sampleData()],
  define: { __BUILT__: JSON.stringify(new Date().toISOString()) },
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  build: { chunkSizeWarningLimit: 2000 },
  server,
  preview: server,
});
