import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        stealth: fileURLToPath(new URL('./index.html', import.meta.url)),
        shielded: fileURLToPath(new URL('./shielded.html', import.meta.url)),
      },
    },
  },
});
