/**
 * POST /api/enroll - registrations from the one-page form on /enroll.
 *
 * Replaces JotForm entirely (the school stopped paying for it, 2026-12-14):
 *
 *   1. Validate (the same required and optional fields JotForm had).
 *   2. Store in D1 (REGISTRATIONS) FIRST. Once that write succeeds the
 *      registration cannot be lost, whatever happens next.
 *   3. Deliver to the school's Apps Script web app (apps-script/registrations),
 *      which appends a row per child to the "ISP Registrations 2026-27" Google
 *      Sheet (shared with info@ispmd.org) and emails info@ispmd.org. Delivery is
 *      idempotent per registration id, so failed deliveries are retried on
 *      later requests (see flushPending) without duplicating rows or emails.
 *   4. Return the registration number and, when money is due, a PayPal
 *      checkout link with the exact amount and the registration number on it.
 *
 * Environment (Pages secrets / vars):
 *   APPS_SCRIPT_URL    the Apps Script web app /exec URL
 *   APPS_SCRIPT_TOKEN  shared secret, also in the script's Config.gs
 *   PAYPAL_BUSINESS    the school's PayPal account email. Without it the
 *                      parent is sent to the school's PayPal donate button
 *                      and enters the amount themselves.
 */

interface D1Result<T> {
  results?: T[];
}
interface D1Prepared {
  bind(...v: unknown[]): D1Prepared;
  run(): Promise<unknown>;
  all<T>(): Promise<D1Result<T>>;
}
interface D1Database {
  prepare(sql: string): D1Prepared;
}
interface Env {
  REGISTRATIONS: D1Database;
  APPS_SCRIPT_URL?: string;
  APPS_SCRIPT_TOKEN?: string;
  PAYPAL_BUSINESS?: string;
}
interface Context {
  request: Request;
  env: Env;
  waitUntil(p: Promise<unknown>): void;
}

const SITE = 'https://www.ispmd.org';
const DONATE_URL = 'https://www.paypal.com/donate/?hosted_button_id=24GHPP5NMDF74';

/* Option texts, verbatim from the school's original JotForm questions. */
const GENDERS = ['Male', 'Female'] as const;
const PROGRAMS = ['Both', 'Quranic Arabic only', 'Islamic Studies only'] as const;
const READING = [
  'Can recognize no or few Arabic letters',
  'Can recognize some or most Arabic letters',
  'Can read short Arabic words',
  'Can read ayahs in Arabic with difficulty',
  'Can read ayahs in Arabic relatively easily',
] as const;
const FEE_LABEL = { one: 'one student', family: '2 or more students', none: '' } as const;
const AMOUNTS = { one: 60, family: 100, none: 0 } as const;

interface Person {
  first?: string;
  last?: string;
  email?: string;
  mobile?: string;
  whatsapp?: boolean;
  home?: string;
}
interface Address {
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
}
interface Child {
  first: string;
  last: string;
  gender: string;
  dob: string;
  program: string;
  reading?: string;
  health: string;
}
interface Registration {
  parent: Person;
  address: Address;
  parent2?: Person & { address?: Address };
  emergency: { name: string; phone: string; email: string };
  talents?: string;
  children: Child[];
  mission: boolean;
  insurance: boolean;
  fee: keyof typeof AMOUNTS;
  donation?: number;
  website?: string;
  startedAt?: number;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const s = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function phone(v: unknown): string {
  const d = s(v, 40).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : '';
}

function validate(e: Registration): string[] {
  const errors: string[] = [];
  const need = (ok: unknown, msg: string) => {
    if (!ok) errors.push(msg);
  };
  need(s(e.parent?.first), 'Parent first name');
  need(s(e.parent?.last), 'Parent last name');
  need(EMAIL.test(s(e.parent?.email)), 'Parent email');
  need(phone(e.parent?.mobile), 'Parent mobile phone');
  need(s(e.address?.street), 'Street address');
  need(s(e.address?.city), 'City');
  need(s(e.address?.state), 'State');
  need(/^\d{5}(-\d{4})?$/.test(s(e.address?.zip)), 'ZIP code');
  need(s(e.emergency?.name), 'Emergency contact name');
  need(phone(e.emergency?.phone), 'Emergency contact phone');
  need(EMAIL.test(s(e.emergency?.email)), 'Emergency contact email');
  if (s(e.parent2?.email)) need(EMAIL.test(s(e.parent2?.email)), 'Second parent email');
  need(Array.isArray(e.children) && e.children.length >= 1 && e.children.length <= 12, 'At least one child');
  (Array.isArray(e.children) ? e.children : []).forEach((c, i) => {
    const n = `Child ${i + 1}`;
    need(s(c.first), `${n}: first name`);
    need(s(c.last), `${n}: last name`);
    need((GENDERS as readonly string[]).includes(c.gender), `${n}: gender`);
    need(/^\d{4}-\d{2}-\d{2}$/.test(s(c.dob)), `${n}: date of birth`);
    need((PROGRAMS as readonly string[]).includes(c.program), `${n}: program`);
    if (c.program !== 'Islamic Studies only') need((READING as readonly string[]).includes(s(c.reading)), `${n}: Quran reading`);
    need(s(c.health), `${n}: health and learning needs`);
  });
  need(e.insurance === true, 'Insurance acknowledgment');
  need(e.fee in AMOUNTS, 'Tuition choice');
  if (e.donation !== undefined && e.donation !== null) {
    need(typeof e.donation === 'number' && Number.isFinite(e.donation) && e.donation >= 0 && e.donation <= 100000, 'Donation amount');
  }
  return errors;
}

/** Only the fields the form defines, trimmed and normalised: what gets stored. */
function clean(e: Registration): Registration {
  const person = (p?: Person): Person => ({
    first: s(p?.first, 120),
    last: s(p?.last, 120),
    email: s(p?.email, 200).toLowerCase(),
    mobile: phone(p?.mobile),
    whatsapp: !!p?.whatsapp && !!phone(p?.mobile),
    home: phone(p?.home),
  });
  const addr = (a?: Address): Address => ({ street: s(a?.street, 200), city: s(a?.city, 120), state: s(a?.state, 40), zip: s(a?.zip, 10) });
  const p2 = e.parent2 ? { ...person(e.parent2), address: e.parent2.address && s(e.parent2.address.street) ? addr(e.parent2.address) : undefined } : undefined;
  return {
    parent: person(e.parent),
    address: addr(e.address),
    parent2: p2 && (p2.first || p2.last || p2.email || p2.mobile) ? p2 : undefined,
    emergency: { name: s(e.emergency.name, 200), phone: phone(e.emergency.phone), email: s(e.emergency.email, 200).toLowerCase() },
    talents: s(e.talents, 4000),
    children: e.children.map((c) => ({
      first: s(c.first, 120),
      last: s(c.last, 120),
      gender: c.gender,
      dob: s(c.dob, 10),
      program: c.program,
      reading: c.program === 'Islamic Studies only' ? undefined : s(c.reading, 200),
      health: s(c.health, 4000),
    })),
    mission: e.mission === true,
    insurance: true,
    fee: e.fee,
    donation: e.donation ? Math.round(e.donation * 100) / 100 : 0,
  };
}

/** ISP26-XXXXXX: short enough to read over the phone, no 0/O/1/I. */
function newId(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return 'ISP26-' + [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
}

/** Hand one registration to the Apps Script inbox. Idempotent on its side. */
async function deliver(env: Env, id: string, createdAt: string, r: Registration): Promise<{ ok: boolean; error?: string }> {
  if (!env.APPS_SCRIPT_URL || !env.APPS_SCRIPT_TOKEN) return { ok: false, error: 'apps-script-not-configured' };
  try {
    // Apps Script answers a POST with a 302 to a googleusercontent URL that
    // serves the result; fetch follows it.
    const res = await fetch(env.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: env.APPS_SCRIPT_TOKEN, id, createdAt, registration: r }),
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
    });
    const text = await res.text();
    let out: { ok?: boolean; error?: string } = {};
    try {
      out = JSON.parse(text);
    } catch {
      return { ok: false, error: `non-json ${res.status}: ${text.slice(0, 160)}` };
    }
    return out.ok ? { ok: true } : { ok: false, error: out.error ?? `status ${res.status}` };
  } catch (err) {
    return { ok: false, error: String((err as Error)?.message ?? err) };
  }
}

async function markDelivery(env: Env, id: string, result: { ok: boolean; error?: string }) {
  if (result.ok) {
    await env.REGISTRATIONS.prepare('UPDATE registrations SET delivered_at = ?, attempts = attempts + 1, last_error = NULL WHERE id = ?')
      .bind(new Date().toISOString(), id)
      .run();
  } else {
    await env.REGISTRATIONS.prepare('UPDATE registrations SET attempts = attempts + 1, last_error = ? WHERE id = ?')
      .bind((result.error ?? 'unknown').slice(0, 500), id)
      .run();
  }
}

/** Retry up to three older registrations the sheet has not accepted yet. */
async function flushPending(env: Env, skipId: string) {
  const { results = [] } = await env.REGISTRATIONS.prepare(
    'SELECT id, created_at, payload FROM registrations WHERE delivered_at IS NULL AND id != ? AND attempts < 50 ORDER BY created_at LIMIT 3'
  )
    .bind(skipId)
    .all<{ id: string; created_at: string; payload: string }>();
  for (const row of results) {
    const r = await deliver(env, row.id, row.created_at, JSON.parse(row.payload));
    await markDelivery(env, row.id, r);
  }
}

/** PayPal checkout with the exact amount and the registration number on it. */
function paymentUrl(env: Env, id: string, r: Registration): string {
  if (!env.PAYPAL_BUSINESS) return DONATE_URL;
  const q = new URLSearchParams({
    cmd: '_cart',
    upload: '1',
    business: env.PAYPAL_BUSINESS,
    currency_code: 'USD',
    invoice: id,
    custom: id,
    no_shipping: '1',
    return: `${SITE}/enroll/?paid=${id}`,
    cancel_return: `${SITE}/enroll/`,
  });
  let i = 1;
  if (AMOUNTS[r.fee] > 0) {
    q.set(`item_name_${i}`, `ISP registration 2026-27, ${FEE_LABEL[r.fee]} (${id})`);
    q.set(`amount_${i}`, AMOUNTS[r.fee].toFixed(2));
    i++;
  }
  if (r.donation && r.donation > 0) {
    q.set(`item_name_${i}`, `Donation to the Islamic School of Potomac (${id})`);
    q.set(`amount_${i}`, r.donation.toFixed(2));
  }
  return `https://www.paypal.com/cgi-bin/webscr?${q.toString()}`;
}

export async function onRequestPost({ request, env, waitUntil }: Context): Promise<Response> {
  let raw: Registration;
  try {
    raw = (await request.json()) as Registration;
  } catch {
    return json({ ok: false, error: 'bad-request' }, 400);
  }
  // Honeypot and a minimum fill time: nobody completes this form in 4s.
  if (s(raw.website) || (raw.startedAt && Date.now() - raw.startedAt < 4000)) {
    return json({ ok: false, error: 'rejected' }, 400);
  }
  const errors = validate(raw);
  if (errors.length) return json({ ok: false, error: 'invalid', fields: errors }, 422);

  const r = clean(raw);
  const id = newId();
  const createdAt = new Date().toISOString();
  const due = AMOUNTS[r.fee] + (r.donation ?? 0);

  // 1. The durable copy. If this fails, nothing has been accepted: say so.
  try {
    await env.REGISTRATIONS.prepare('INSERT INTO registrations (id, created_at, payload, total_due) VALUES (?, ?, ?, ?)')
      .bind(id, createdAt, JSON.stringify(r), due)
      .run();
  } catch (err) {
    return json({ ok: false, error: 'storage', detail: String((err as Error)?.message ?? err) }, 503);
  }

  // 2. The school's sheet and email. A failure here is retried later; the
  //    registration is already safe, so the parent is told it was received.
  const delivered = await deliver(env, id, createdAt, r);
  await markDelivery(env, id, delivered).catch(() => {});
  waitUntil(flushPending(env, id).catch(() => {}));

  return json({
    ok: true,
    id,
    amount: due,
    payUrl: due > 0 ? paymentUrl(env, id, r) : undefined,
    amountPreset: due > 0 ? !!env.PAYPAL_BUSINESS : undefined,
    delivered: delivered.ok,
  });
}

export function onRequest(): Response {
  return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
}
