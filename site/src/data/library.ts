/**
 * Library helpers shared by every library page. See LIBRARY.md.
 */

/**
 * Heavy media (audio, slide images, PDFs) lives in the R2 bucket
 * `ispmd-library` and is served same-origin by the Pages Function at
 * functions/library/media/[[path]].ts. Override the base for local work:
 *
 *   PUBLIC_LIBRARY_MEDIA_BASE=http://localhost:4500 npm run dev
 */
const MEDIA_BASE = (import.meta.env.PUBLIC_LIBRARY_MEDIA_BASE ?? '/library/media').replace(/\/$/, '');

export function mediaUrl(key: string): string {
  return `${MEDIA_BASE}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

/** Original author and publisher of the material, for attribution lines. */
export const source = {
  site: 'islamicbooks.info',
  siteUrl: 'https://islamicbooks.info/',
  author: 'Dr. A. S. Hashim',
  publisher: 'Quran Account, Inc.',
} as const;
