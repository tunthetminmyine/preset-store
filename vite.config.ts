import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Phase 2: frontend only. Phase 3 adds @cloudflare/vite-plugin so the Worker API runs alongside.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  test: {
    include: ['tests/**/*.test.ts'],
  },
});
