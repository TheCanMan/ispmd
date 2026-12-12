import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'zod';

/**
 * The academic calendar.
 *
 * `loader:` is load-bearing, not stylistic. `defineCollection({ type: 'data' })`
 * is the legacy API: on Astro 7 it does not error, it returns ZERO ENTRIES and
 * the build exits 0. That produces an empty calendar page, an empty .ics and a
 * next-class island with no data, on the one surface families cannot get from
 * the current site at all - and it produces them silently.
 *
 * src/data/calendar.ts carries the non-empty assertion that turns the residual
 * risk into a loud build failure.
 */
const calendar = defineCollection({
  loader: glob({ pattern: '*.json', base: './src/content/calendar' }),
  schema: z.object({
    year: z.string(),
    sessions: z
      .array(
        z.object({
          date: z.string().date(),
          kind: z.enum(['class', 'no-school', 'milestone']),
          title: z.string().min(1),
          note: z.string().optional(),
          semester: z.union([z.literal(1), z.literal(2)]),
        })
      )
      .min(1)
      /**
       * The school meets on Sundays and only on Sundays. A transcription slip
       * of one day is invisible in a list of 33 dates and very visible to a
       * parent who drives to a closed building, so it fails the build.
       */
      .refine(
        (sessions) =>
          sessions.every((s) => new Date(`${s.date}T12:00:00Z`).getUTCDay() === 0),
        { message: 'Every session date must fall on a Sunday.' }
      )
      .refine(
        (sessions) => new Set(sessions.map((s) => s.date)).size === sessions.length,
        { message: 'Two sessions share a date.' }
      ),
  }),
});

/* ------------------------------------------------------------------------
 * THE LIBRARY - see LIBRARY.md for the contract these schemas encode.
 *
 * Three levels: collection -> work -> section. Text lives in sections
 * (markdown files, one per original source page). Heavy media (audio, slide
 * images, original decks) lives in R2 and is referenced by key only; see
 * src/data/library.ts mediaUrl().
 * ---------------------------------------------------------------------- */

const LIB = './src/content/library';

/**
 * Entry ids come from the file path, never from a `slug` field. The glob
 * loader otherwise uses a `slug` property as the id, and section slugs repeat
 * across works ("glossary", "introduction"): later files then OVERWRITE
 * earlier ones with only a build warning, and 41 chapters vanished from the
 * site that way. Routes still use `data.slug`; ids are just unique keys.
 */
const pathId = ({ entry }: { entry: string }) => entry.replace(/\.(md|json)$/, '');

const collectionId = z.enum([
  'books', // Series of Islamic Books, 20 volumes
  'madhhabs', // Schools of Thought: A Shi'a-Sunni Dialogue
  'khutbas', // 40 Khutbas of Jumu'ah
  'articles', // Interesting articles, English, various authors
  'articles-ar', // Articles in Arabic, various authors
  'duas', // Du'aas translated, with recitation audio
  'quizzes', // Multiple-choice question sets
  'slides', // Slide shows
  'nahjul', // Themes of Nahjul Balaaghah (slide shows)
  'listen', // Listen: YouTube recitations and talks, Arabic
]);

const slug = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'kebab-case ascii slug');
const mediaKey = z.string().regex(/^[a-z0-9][a-z0-9/._-]*$/, 'R2 key: lowercase, no spaces');
const sourceUrl = z.url().startsWith('https://islamicbooks.info/');

const audioRef = z.object({
  key: mediaKey,
  title: z.string().min(1),
  mime: z.enum(['audio/mpeg', 'audio/mp4']),
  durationSec: z.number().positive(),
  bytes: z.number().int().positive(),
});

const libraryCollections = defineCollection({
  loader: glob({ pattern: '*.json', base: `${LIB}/collections`, generateId: pathId }),
  schema: z.object({
    id: collectionId,
    title: z.string().min(1),
    summary: z.string().min(1),
    order: z.number().int(),
    kind: z.enum(['text', 'slides', 'quiz', 'video']),
    sourceUrl,
  }),
});

const libraryWorks = defineCollection({
  loader: glob({ pattern: '**/*.json', base: `${LIB}/works`, generateId: pathId }),
  schema: z.object({
    collection: collectionId,
    slug,
    title: z.string().min(1),
    /** Book number in the original series table, books only. */
    number: z.number().int().positive().optional(),
    level: z.enum(['Elementary', 'Basic', 'Mid-Level', 'Advanced']).optional(),
    /** The source's own "Content" column, verbatim. Never inferred. */
    perspective: z.enum(['Sunni', "Shi'a", "Shi'a-Sunni"]).optional(),
    subject: z.string().optional(),
    author: z.string().min(1),
    summary: z.string().optional(),
    lang: z.enum(['en', 'ar']),
    order: z.number().int(),
    sourceUrl,
    /** Deck id in libraryDecks, for slide/quiz works. */
    deck: z.string().optional(),
    /** Quiz id in libraryQuizzes, for quiz works. */
    quiz: z.string().optional(),
    /** Listen collection only. */
    video: z.object({ youtubeId: z.string(), title: z.string() }).array().optional(),
  }),
});

const librarySections = defineCollection({
  loader: glob({ pattern: '**/*.md', base: `${LIB}/sections`, generateId: pathId }),
  schema: z.object({
    collection: collectionId,
    /** slug of the owning work */
    work: slug,
    slug,
    title: z.string().min(1),
    order: z.number().int().nonnegative(),
    lang: z.enum(['en', 'ar']),
    sourceUrl,
    /** The author's own one-line theme for this chapter (Title.htm), verbatim. */
    summary: z.string().optional(),
    audio: audioRef.array().optional(),
  }),
});

const libraryDecks = defineCollection({
  loader: glob({ pattern: '*.json', base: `${LIB}/decks`, generateId: pathId }),
  schema: z.object({
    id: slug,
    title: z.string().min(1),
    sourceUrl,
    slides: z
      .object({
        key: mediaKey,
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        /** Text extracted from the slide; used for alt text and search. */
        text: z.string(),
      })
      .array()
      .min(1),
    pdf: z.object({ key: mediaKey, bytes: z.number().int().positive() }),
  }),
});

const libraryQuizzes = defineCollection({
  loader: glob({ pattern: '*.json', base: `${LIB}/quizzes`, generateId: pathId }),
  schema: z.object({
    id: slug,
    title: z.string().min(1),
    deck: slug,
    sourceUrl,
    questions: z
      .object({
        prompt: z.string().min(1),
        choices: z.string().min(1).array().min(2),
        answer: z.number().int().nonnegative(),
        /** 1-based slide numbers in the deck this question was read from. */
        slides: z.number().int().positive().array().min(1),
      })
      .refine((q) => q.answer < q.choices.length, 'answer index out of range')
      .array()
      .min(1),
  }),
});

export const collections = {
  calendar,
  libraryCollections,
  libraryWorks,
  librarySections,
  libraryDecks,
  libraryQuizzes,
};
