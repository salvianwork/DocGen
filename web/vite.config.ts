import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // The website's security policy does not allow fonts written into the CSS.
  build: { assetsInlineLimit: 0 },
  // During development the API runs on its own port.
  server: {
    // For the code in ../shared.
    fs: { allow: ['..'] },
    proxy: { '/v1': 'http://127.0.0.1:3000' },
  },
});
