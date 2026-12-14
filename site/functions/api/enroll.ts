/**
 * POST /api/enroll - the school's registration, from the one-page form on
 * /enroll, delivered into the school's existing JotForm forms.
 *
 * The school registers families through three chained JotForm forms:
 *
 *   Step 1  261994492004057  family, second parent, emergency contact
 *   Step 2  261993824867072  one submission PER CHILD ("Register another
 *                            student? Yes" loops back to Step 2)
 *   Step 3  261993824009060  agreements, tuition, donation, PayPal checkout
 *
 * Their notifications, inbox and any connected sheets are configured inside
 * the school's JotForm account. Posting into the same three forms means every
 * registration lands exactly where it always has, and staff change nothing.
 *
 * JotForm answers an accepted submission with a redirect to the form's next
 * step (Step 1 -> Step 2, Step 2 -> Step 2 or Step 3). That redirect is
 * checked for every post, so the parent is only told "received" when JotForm
 * has actually taken each record; anything else returns an error and the
 * page offers the original JotForm form instead.
 *
 * Payment stays inside JotForm: its PayPal field computes a checksum in the
 * browser, so this function does not submit Step 3 when money is due. It
 * returns a Step 3 link with every answer pre-filled (verified: JotForm
 * totals it and its PayPal field carries the amount), and the parent makes
 * one click into the same PayPal checkout as before. With "Prefer not to
 * pay", Step 3 is submitted here and the registration is complete.
 */

interface Context {
  request: Request;
}

const FORMS = {
  family: '261994492004057',
  child: '261993824867072',
  completion: '261993824009060',
} as const;

const SUBMIT = (id: string) => `https://submit.jotform.com/submit/${id}`;
const FORM_URL = (id: string) => `https://form.jotform.com/${id}`;

/* Option texts, verbatim from the JotForm forms (they are what JotForm stores). */
const GENDERS = ['Male', 'Female'] as const;
const PROGRAMS = ['Both', 'Quranic Arabic only', 'Islamic Studies only'] as const;
const READING = [
  'Can recognize no or few Arabic letters',
  'Can recognize some or most Arabic letters',
  'Can read short Arabic words',
  'Can read ayahs in Arabic with difficulty',
  'Can read ayahs in Arabic relatively easily',
] as const;
const FEES = {
  one: 'For one student ($60)',
  family: 'For 2 or more students ($100)',
  none: 'Prefer not to pay',
} as const;
const AMOUNTS = { one: 60, family: 100, none: 0 } as const;
const MISSION = 'I agree to uphold the above provisions';
const INSURANCE = 'I understand and acknowledge this statement.';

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
  dob: string; // YYYY-MM-DD
  program: string;
  reading?: string;
  health: string;
}
interface Enrollment {
  parent: Person & Required<Pick<Person, 'first' | 'last' | 'email' | 'mobile'>>;
  address: Required<Address>;
  parent2?: Person & { address?: Address };
  emergency: { name: string; phone: string; email: string };
  talents?: string;
  children: Child[];
  mission: boolean;
  insurance: boolean;
  fee: keyof typeof FEES;
  donation?: number;
  /* spam guards */
  website?: string;
  startedAt?: number;
}

/* ------------------------------------------------------------------ */

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

const s = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** JotForm's phone mask: (000) 000-0000. */
function phone(v: unknown): string {
  const d = s(v, 40).replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : '';
}

function validate(e: Enrollment): string[] {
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
  if (e.parent2?.email) need(EMAIL.test(s(e.parent2.email)), 'Second parent email');
  need(Array.isArray(e.children) && e.children.length >= 1 && e.children.length <= 12, 'At least one child');
  (e.children ?? []).forEach((c, i) => {
    const n = `Child ${i + 1}`;
    need(s(c.first), `${n}: first name`);
    need(s(c.last), `${n}: last name`);
    need((GENDERS as readonly string[]).includes(c.gender), `${n}: gender`);
    need(/^\d{4}-\d{2}-\d{2}$/.test(s(c.dob)), `${n}: date of birth`);
    need((PROGRAMS as readonly string[]).includes(c.program), `${n}: program`);
    if (c.program !== 'Islamic Studies only') {
      need((READING as readonly string[]).includes(s(c.reading)), `${n}: Arabic reading`);
    }
    need(s(c.health), `${n}: health and learning needs`);
  });
  need(e.insurance === true, 'Insurance acknowledgment');
  need(e.fee in FEES, 'Tuition choice');
  if (e.donation !== undefined) need(Number.isFinite(e.donation) && e.donation >= 0 && e.donation <= 100000, 'Donation amount');
  return errors;
}

/** The hidden fields every JotForm submission carries. */
function base(formId: string): FormData {
  const f = new FormData();
  const now = Date.now();
  f.set('formID', formId);
  f.set('simple_spc', `${formId}-${formId}`);
  f.set('submitSource', 'form');
  f.set('buildDate', String(now));
  f.set('jsExecutionTracker', `build-date-${now}`);
  f.set('eventObserver', '1');
  f.set('event_id', `${now}_${formId}_ispmd`);
  f.set('timeToSubmit', '60');
  f.set('website', '');
  return f;
}

/**
 * Post one submission. JotForm accepts with a redirect to the next step (or,
 * for the last form, a 200 thank-you page). `expect` is a fragment of the
 * URL the redirect must reach.
 */
async function post(formId: string, data: FormData, expect: string | null): Promise<{ ok: boolean; detail: string }> {
  const res = await fetch(SUBMIT(formId), {
    method: 'POST',
    body: data,
    redirect: 'manual',
    headers: { referer: FORM_URL(formId), origin: 'https://form.jotform.com' },
  });
  const location = res.headers.get('location') ?? '';
  if (res.status >= 300 && res.status < 400) {
    const ok = expect === null || location.includes(expect);
    return { ok, detail: `${res.status} -> ${location}` };
  }
  const text = await res.text();
  // JotForm also answers with a 200 page that redirects by script or shows
  // the thank-you text. Look for the expected next form, or for the
  // thank-you page when nothing follows.
  if (res.ok && expect && text.includes(expect)) return { ok: true, detail: `200 contains ${expect}` };
  if (res.ok && expect === null && !/error|could not be|invalid/i.test(text.slice(0, 4000))) return { ok: true, detail: '200 thank-you' };
  return { ok: false, detail: `${res.status} ${text.slice(0, 300).replace(/\s+/g, ' ')}` };
}

function familySubmission(e: Enrollment): FormData {
  const f = base(FORMS.family);
  const p = e.parent;
  f.set('q8_parentName', s(p.first, 120));
  f.set('q9_input9', s(p.last, 120));
  f.set('q4_parentEmail', s(p.email, 200));
  f.set('q6_parentMobile[full]', phone(p.mobile));
  f.set('q40_addThis', p.whatsapp ? 'Yes' : 'Not now');
  if (phone(p.home)) f.set('q36_parentHome[full]', phone(p.home));
  f.set('q10_parentAddress10', s(e.address.street, 200));
  f.set('q11_input11', s(e.address.city, 120));
  f.set('q12_input12', s(e.address.state, 40));
  f.set('q13_input13', s(e.address.zip, 10));
  const q = e.parent2;
  if (q && (s(q.first) || s(q.last) || s(q.email) || phone(q.mobile))) {
    f.set('q15_parent2', s(q.first, 120));
    f.set('q16_input16', s(q.last, 120));
    if (s(q.email)) f.set('q17_parent217', s(q.email, 200));
    if (phone(q.mobile)) {
      f.set('q18_parent218[full]', phone(q.mobile));
      f.set('q41_addMobile', q.whatsapp ? 'Yes' : 'Not now');
    }
    if (phone(q.home)) f.set('q37_parent237[full]', phone(q.home));
    if (q.address && s(q.address.street)) {
      f.set('q19_parent219', s(q.address.street, 200));
      f.set('q20_input20', s(q.address.city, 120));
      f.set('q21_input21', s(q.address.state, 40));
      f.set('q22_input22', s(q.address.zip, 10));
    }
  }
  f.set('q23_emergencyContact23', s(e.emergency.name, 200));
  f.set('q24_emergencyContact[full]', phone(e.emergency.phone));
  f.set('q26_emergencyContact26', s(e.emergency.email, 200));
  if (s(e.talents)) f.set('q27_weWelcome', s(e.talents, 4000));
  f.set('q38_startcount', '1');
  return f;
}

function childSubmission(e: Enrollment, c: Child, n: number, more: boolean): FormData {
  const f = base(FORMS.child);
  const [y, m, d] = s(c.dob).split('-');
  f.set('q30_student30', String(n));
  f.set('q11_studentName', s(c.first, 120));
  f.set('q12_studentLastName', s(c.last, 120));
  f.set('q34_studentsGender', c.gender);
  f.set('q4_studentsDate[month]', m);
  f.set('q4_studentsDate[day]', d);
  f.set('q4_studentsDate[year]', y);
  f.set('q33_areYou', c.program);
  if (c.program !== 'Islamic Studies only' && c.reading) f.set('q14_whichOf', c.reading);
  f.set('q15_pleaseDescribe', s(c.health, 4000));
  f.set('q7_registerAnother', more ? 'Yes' : 'No');
  f.set('q13_parentEmail', s(e.parent.email, 200));
  f.set('q32_adder', String(n + 1));
  return f;
}

function completionSubmission(e: Enrollment): FormData {
  const f = base(FORMS.completion);
  if (e.mission) f.set('q21_theIslamic21', MISSION);
  f.set('q3_theIslamic', INSURANCE);
  f.set('q16_registration16', FEES[e.fee]);
  f.set('q18_donation18', '0');
  f.set('q19_totalAmount', '0');
  f.set('q15_parentEmail', s(e.parent.email, 200));
  return f;
}

/** Step 3 with every answer pre-filled; JotForm totals it for PayPal. */
function paymentUrl(e: Enrollment): string {
  const q = new URLSearchParams({ parentEmail: s(e.parent.email, 200) });
  if (e.mission) q.set('theIslamic21', MISSION);
  q.set('theIslamic', INSURANCE);
  q.set('registration16', FEES[e.fee]);
  if (e.donation) q.set('donation18', String(Math.round(e.donation * 100) / 100));
  return `${FORM_URL(FORMS.completion)}?${q.toString()}`;
}

export async function onRequestPost({ request }: Context): Promise<Response> {
  let e: Enrollment;
  try {
    e = (await request.json()) as Enrollment;
  } catch {
    return json({ ok: false, error: 'bad-request' }, 400);
  }

  // Honeypot and a minimum fill time: a person cannot complete this in 4s.
  if (s(e.website) || (e.startedAt && Date.now() - e.startedAt < 4000)) {
    return json({ ok: false, error: 'rejected' }, 400);
  }

  const errors = validate(e);
  if (errors.length) return json({ ok: false, error: 'invalid', fields: errors }, 422);

  const log: string[] = [];
  const family = await post(FORMS.family, familySubmission(e), FORMS.child);
  log.push(`family ${family.detail}`);
  if (!family.ok) return json({ ok: false, error: 'delivery', step: 'family', log }, 502);

  for (let i = 0; i < e.children.length; i++) {
    const more = i < e.children.length - 1;
    const r = await post(FORMS.child, childSubmission(e, e.children[i], i + 1, more), more ? FORMS.child : FORMS.completion);
    log.push(`child ${i + 1} ${r.detail}`);
    if (!r.ok) return json({ ok: false, error: 'delivery', step: `child-${i + 1}`, log }, 502);
  }

  const due = AMOUNTS[e.fee] + (e.donation && e.donation > 0 ? e.donation : 0);
  if (due > 0) return json({ ok: true, payUrl: paymentUrl(e), amount: due, log });

  const done = await post(FORMS.completion, completionSubmission(e), null);
  log.push(`completion ${done.detail}`);
  if (!done.ok) return json({ ok: false, error: 'delivery', step: 'completion', log }, 502);
  return json({ ok: true, amount: 0, log });
}

export function onRequest(): Response {
  return new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
}
