import { defineConfig } from 'vite'

// base './' so the same build works from the .ehpk package, from /app/ on
// the Homing server, and from the Vite dev server.
export default defineConfig({
  base: './',
  build: { target: 'es2022', outDir: 'dist', emptyOutDir: true },
})
