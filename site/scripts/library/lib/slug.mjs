/**
 * Slugs: lowercase ASCII kebab-case, derived from the title, stable.
 *
 * "Stable" is the requirement that matters - these become URLs - so the rule
 * is mechanical and never consults the source filename. Arabic titles have no
 * ASCII form, so an Arabic-titled work falls back to its source filename,
 * transliterated by the author in the filename itself.
 */

const FOLD = {
  à: 'a', á: 'a', â: 'a', ä: 'a', ã: 'a', å: 'a', ā: 'a',
  è: 'e', é: 'e', ê: 'e', ë: 'e', ē: 'e',
  ì: 'i', í: 'i', î: 'i', ï: 'i', ī: 'i',
  ò: 'o', ó: 'o', ô: 'o', ö: 'o', õ: 'o', ō: 'o',
  ù: 'u', ú: 'u', û: 'u', ü: 'u', ū: 'u',
  ñ: 'n', ç: 'c', ß: 'ss', ÿ: 'y', ý: 'y',
};

export function slugify(s, fallback = '') {
  const base = String(s ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[­​-‍﻿]/g, '')
    .replace(/['’ʼʾʿ`]/g, '')
    .replace(/[à-ÿā-ſ]/g, (c) => FOLD[c] ?? c)
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  // A slug that survives as nothing but digits is not a name.
  //
  // An Arabic title reduces to whatever ASCII digits happen to be in it:
  // "من يعرف هذا السرّ في الرقم 12؟" became "12", and the next article with a
  // 12 in its title became "12-2". Those are public URLs that say nothing, so
  // a base with no ASCII letter in it is treated as no base at all and the
  // fallback - the author's own transliteration in the filename - is used
  // instead. A digit-only slug is only accepted when there is no fallback to
  // prefer, and then it is still better than "untitled".
  if (base && /[a-z]/.test(base)) return base;
  // One step only. An Arabic title and an Arabic fallback both reduce to
  // nothing, and recursing on the empty string never terminates.
  if (fallback) {
    const alt = slugify(fallback, '');
    if (alt && alt !== 'untitled' && /[a-z]/.test(alt)) return alt;
  }
  return base || 'untitled';
}

/** Unique within a set, by appending -2, -3 ... Deterministic given insertion order. */
export function uniqueSlug(slug, taken) {
  if (!taken.has(slug)) {
    taken.add(slug);
    return slug;
  }
  for (let i = 2; ; i++) {
    const s = `${slug}-${i}`;
    if (!taken.has(s)) {
      taken.add(s);
      return s;
    }
  }
}
