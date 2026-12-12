// @ts-check
import { defineConfig } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';

/**
 * `site` is required for canonical URLs, Open Graph tags, and the absolute
 * URL embedded in the generated .ics file.
 *
 * Today this builds for the Cloudflare Pages project while ispmd.org still
 * points at Squarespace. Emitting canonical tags for ispmd.org before cutover
 * would point search engines at a different site, so the default is the Pages
 * URL and cutover is a single environment variable:
 *
 *   SITE_URL=https://ispmd.org npm run build
 */
const SITE = process.env.SITE_URL ?? 'https://ispmd.pages.dev';

// https://astro.build/config
export default defineConfig({
  site: SITE,
  markdown: {
    /**
     * Only the library renders Markdown. Its GFM footnotes become a "Notes"
     * section at the foot of each chapter; the heading text is set here and
     * the library stylesheet makes it visible.
     */
    processor: satteri({
      features: {
        gfm: { footnotes: { label: 'Notes' } },
      },
    }),
  },
  vite: {
    build: {
      // Three.js is dynamically imported by the homepage only.
      chunkSizeWarningLimit: 700,
    },
  },
});
