import { defineConfig } from 'vite';

export default defineConfig({
  // Relative base so the build works from a GitHub Pages project path.
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rolldownOptions: {
      output: {
        // Vendor chunks change rarely; keeping them apart lets browsers keep
        // them cached across app deploys.
        advancedChunks: {
          groups: [
            { name: 'maplibre', test: /node_modules[\\/](maplibre-gl|@maplibre)/ },
            { name: 'pmtiles', test: /node_modules[\\/](pmtiles|fflate)/ },
          ],
        },
      },
    },
  },
  optimizeDeps: {
    // DuckDB-WASM ships its own workers/wasm; pre-bundling breaks their URLs.
    exclude: ['@duckdb/duckdb-wasm'],
  },
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
});
