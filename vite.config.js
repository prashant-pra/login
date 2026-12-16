import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig } from 'vite';

const require = createRequire(import.meta.url);

export default defineConfig({
  plugins: [{
    name: 'local-ocr-assets',
    generateBundle() {
      const assets = {
        'ocr/worker.min.js': 'tesseract.js/dist/worker.min.js',
        'ocr/worker.min.js.LICENSE.txt': 'tesseract.js/dist/worker.min.js.LICENSE.txt',
        'ocr/tesseract-core-lstm.wasm.js': 'tesseract.js-core/tesseract-core-lstm.wasm.js',
        'ocr/tesseract-core-LICENSE.txt': 'tesseract.js-core/LICENSE',
        'ocr/lang/eng.traineddata.gz': '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
      };
      for (const [fileName, modulePath] of Object.entries(assets)) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(require.resolve(modulePath)) });
      }
    },
  }],
});
