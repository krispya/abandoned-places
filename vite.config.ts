import { koota } from 'koota/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  plugins: [koota()],
});
