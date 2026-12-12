# Islamic School of Potomac - ispmd.org

New website for the [Islamic School of Potomac](https://ispmd.org), a Sunday school in Potomac, Maryland serving Muslim children ages 5-18.

Replaces an aging Squarespace site. Built as a design showcase: Astro 7 + GSAP + Lenis + Three.js, static, deployed to Cloudflare Pages.

## Layout

- `site/` - the Astro site. See `site/DESIGN.md` for the design system and `site/COPY.md` for the copy deck.
- `site/LIBRARY.md` - the Library (`/library`): Dr. A. S. Hashim's books and the rest of islamicbooks.info, carried over word for word. Contract, scope, exclusions and checks.
- `site/functions/` - the Pages Function that serves library media (audio, slide images, PDFs) from the R2 bucket `ispmd-library`.
- `research/` - legacy site content, the verified 2026-27 calendar transcription, image inventory
- `.github/workflows/deploy.yml` - Cloudflare Pages deploy on push to `main`

## Develop

```sh
cd site
npm install
npm run dev
```

## Deploy

```sh
cd site
npm run build
npx wrangler pages deploy dist --project-name ispmd --branch main
```

Requires `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

Before any push, run `npm run gate` in `site/` and require `GATE: CLEAN`. The library checks in it need the source crawl at `~/Developer/islamicbooks-mirror` and the media staging folder at `~/Developer/islamicbooks-media` (see `site/LIBRARY.md`).

Library media is not in git. After changing it, upload with `scripts/library/upload-media.sh` (idempotent).

## Status

`www.ispmd.org` serves this site (Cloudflare Pages). The apex `ispmd.org` DNS is still at Squarespace.
The Library is published with the school's confirmed permission (2026-12-12).

## Architecture in one line

Every photo and video position is a slot in `site/src/data/media.ts` with a declared aspect ratio, so real photography drops in later as a data edit rather than a layout rewrite.

Full planning artifacts live in Traycer under epic `c3b21fdb-f266-4468-a47b-b8040e98ccc1`.
