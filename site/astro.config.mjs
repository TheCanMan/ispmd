// @ts-check
import { defineConfig } from 'astro/config';
import { satteri } from '@astrojs/markdown-satteri';

/**
 * `site` is required for canonical URLs, Open Graph tags, and the absolute
 * URL embedded in the generated .ics file.
 *
 * The site is served at https://www.ispmd.org (a CNAME to the Pages project);
 * the bare ispmd.org is still on Squarespace DNS and redirects to www with
 * the path kept, so www is the one canonical host. ispmd.pages.dev serves the
 * same build and must never be the canonical: search engines would index the
 * Pages hostname instead of the school's domain.
 *
 * The deploy workflow sets SITE_URL explicitly; the default matches it so a
 * local build (and `npm run gate`) emits exactly what production does.
 */
const SITE = process.env.SITE_URL ?? 'https://www.ispmd.org';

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
