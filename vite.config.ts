import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    base: '/',
    plugins: [react(), tailwindcss()],
    define: {
      // Security: never inline .env Gemini API keys into public client bundles or APKs.
      // Production AI calls route through /api/gemini/* on the backend or use a user-supplied key in Settings.
      'process.env.GEMINI_API_KEY': JSON.stringify(''),
      'process.env.VITE_GEMINI_API_KEY': JSON.stringify(''),
      'import.meta.env.VITE_GEMINI_API_KEY': JSON.stringify(''),
      'import.meta.env.GEMINI_API_KEY': JSON.stringify(''),
    },
    resolve: {
      dedupe: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
    },
    optimizeDeps: {
      entries: ['index.html', 'src/**/*.{ts,tsx,js,jsx}'],
      include: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'motion/react',
        'framer-motion',
        'lucide-react',
        'canvas-confetti',
        'katex',
        'recharts',
        'firebase/app',
        'firebase/auth',
        'firebase/firestore',
        'jspdf',
        'jszip',
      ],
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: false,
      chunkSizeWarningLimit: 1200,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules')) {
              if (id.includes('pdfjs-dist') || id.includes('jspdf') || id.includes('jszip')) {
                return 'vendor-pdf';
              }
              if (id.includes('katex')) {
                return 'vendor-katex';
              }
              if (id.includes('firebase')) {
                return 'vendor-firebase';
              }
              if (id.includes('@google/genai')) {
                return 'vendor-genai';
              }
              if (id.includes('recharts') || id.includes('d3-')) {
                return 'vendor-charts';
              }
              if (id.includes('framer-motion') || id.includes('motion')) {
                return 'vendor-motion';
              }
              if (id.includes('html2canvas') || id.includes('html2canvas-pro') || id.includes('html-to-image') || id.includes('canvas-confetti')) {
                return 'vendor-canvas';
              }
              if (id.includes('@material') || id.includes('material-symbols')) {
                return 'vendor-material';
              }
              if (id.includes('lucide-react')) {
                return 'vendor-lucide';
              }
              return 'vendor-framework';
            }
          },
        },
      },
    },
    server: {
      hmr: false,
    },
  };
});
