/**
 * Serves library media (audio, slide images, PDFs) from the R2 bucket
 * `ispmd-library`, same-origin at /library/media/<key>.
 *
 * Why a Function and not a public bucket: ispmd.org's DNS is not on
 * Cloudflare, so the bucket cannot get a custom domain, and r2.dev URLs are
 * rate-limited and not meant for production. Same-origin also means no CORS
 * and one cache policy.
 *
 * Range requests are honoured (audio seeking on iOS Safari depends on 206
 * responses), as are conditional requests via ETag.
 */

interface R2Range {
  offset?: number;
  length?: number;
  suffix?: number;
}
interface R2Object {
  size: number;
  httpEtag: string;
  range?: R2Range;
  httpMetadata?: { contentType?: string };
  writeHttpMetadata(headers: Headers): void;
}
interface R2ObjectBody extends R2Object {
  body: ReadableStream;
}
interface R2Bucket {
  get(
    key: string,
    options?: { range?: Headers; onlyIf?: Headers }
  ): Promise<R2ObjectBody | R2Object | null>;
  head(key: string): Promise<R2Object | null>;
}
interface Env {
  LIBRARY_MEDIA: R2Bucket;
}
interface Context {
  request: Request;
  env: Env;
  params: { path?: string | string[] };
}

function hasBody(o: R2Object | R2ObjectBody): o is R2ObjectBody {
  return 'body' in o && o.body != null;
}

const TYPES: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  webp: 'image/webp',
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  png: 'image/png',
};

/** Keys are written by our own pipelines: lowercase, no spaces, no dot segments. */
const KEY = /^[a-z0-9][a-z0-9/._-]*$/;

export async function onRequest({ request, env, params }: Context): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const parts = Array.isArray(params.path) ? params.path : [params.path ?? ''];
  const key = parts.map((p) => decodeURIComponent(p)).join('/');
  if (!KEY.test(key) || key.split('/').some((s) => s === '..' || s === '.')) {
    return new Response('Not found', { status: 404 });
  }

  const object =
    request.method === 'HEAD'
      ? await env.LIBRARY_MEDIA.head(key)
      : await env.LIBRARY_MEDIA.get(key, { range: request.headers, onlyIf: request.headers });
  if (!object) return new Response('Not found', { status: 404 });

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  if (!headers.has('content-type')) {
    headers.set('content-type', TYPES[key.split('.').pop() ?? ''] ?? 'application/octet-stream');
  }
  headers.set('etag', object.httpEtag);
  headers.set('accept-ranges', 'bytes');
  // Media keys are content-stable; a changed file gets a new key.
  headers.set('cache-control', 'public, max-age=604800, stale-while-revalidate=86400');
  headers.set('x-content-type-options', 'nosniff');

  if (request.method === 'HEAD') {
    headers.set('content-length', String(object.size));
    return new Response(null, { status: 200, headers });
  }
  // get() with onlyIf returns an object without a body when a precondition
  // fails. For If-None-Match / If-Modified-Since that means the client's copy
  // is current (304); for If-Match / If-Unmodified-Since it means it is not (412).
  if (!hasBody(object)) {
    const notModified = request.headers.has('if-none-match') || request.headers.has('if-modified-since');
    return new Response(null, { status: notModified ? 304 : 412, headers });
  }

  const range = object.range;
  if (range && request.headers.has('range')) {
    const offset = range.suffix !== undefined ? object.size - range.suffix : (range.offset ?? 0);
    const length = range.suffix !== undefined ? range.suffix : (range.length ?? object.size - offset);
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set('content-length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('content-length', String(object.size));
  return new Response(object.body, { status: 200, headers });
}
