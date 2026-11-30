import { defineConfig } from '../nocobase-workspace/node_modules/vite/dist/node/index.js';
import react from '../nocobase-workspace/node_modules/@vitejs/plugin-react/dist/index.js';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname);

export default defineConfig({
  plugins: [react({ jsxRuntime: 'classic' })],
  define: {
    'import.meta.env.VITE_NOTES_AI_EMPLOYEE': JSON.stringify('notes-assistant'),
    'import.meta.env.VITE_NOTES_LLM_SERVICE': JSON.stringify('notes-deepseek'),
  },
  build: {
    target: 'es2020',
    outDir: resolve(root, 'dist/client'),
    emptyOutDir: true,
    lib: {
      entry: resolve(root, 'src/client/index.tsx'),
      name: 'NotesWorkspacePlugin',
      formats: ['umd'],
      fileName: () => 'index.js',
    },
    rollupOptions: {
      external: ['react', '@nocobase/client'],
      output: {
        globals: {
          react: 'React',
          '@nocobase/client': '@nocobase/client',
        },
        amd: {
          id: '@local/plugin-notes-workspace',
        },
      },
    },
  },
});
