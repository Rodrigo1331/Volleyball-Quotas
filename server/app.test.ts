import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from './app.ts';
import { openDatabase } from './db.ts';
import { parseEuros, summarize, memberShareCents, formatEuros, type MonthSettings } from '../shared/pricing.ts';

async function setup() {
  const app = await buildApp({ db: openDatabase(':memory:') });
  const call = async (method: string, url: string, payload?: unknown) => {
    const res = await app.inject({ method: method as 'GET', url, payload: payload as object });
    return { status: res.statusCode, body: res.body ? res.json() : null };
  };
  const person = async (name: string, defaultType: 'member' | 'extra' = 'member') =>
    (await call('POST', '/api/people', { name, defaultType })).body.id as number;
  return { app, call, person };
}

const settings = (s: Partial<MonthSettings>): MonthSettings => ({
  pricingMode: 'fixed', memberFeeCents: 0, totalCents: 0, sessionPriceCents: 0, ...s,
});

test('pricing: fixed fee, total split rounds up, extras per session', () => {
  assert.equal(memberShareCents(settings({ memberFeeCents: 2500 }), 7), 2500);
  assert.equal(memberShareCents(settings({ pricingMode: 'total', totalCents: 20000 }), 8), 2500);
  assert.equal(memberShareCents(settings({ pricingMode: 'total', totalCents: 10000 }), 3), 3334); // 33,333… → 33,34
  assert.equal(memberShareCents(settings({ pricingMode: 'total', totalCents: 10000 }), 0), null);

  const s = settings({ pricingMode: 'total', totalCents: 10000, sessionPriceCents: 500 });
  const sum = summarize(s, [
    { type: 'member', sessions: 0, overrideCents: null, paid: true },
    { type: 'member', sessions: 0, overrideCents: null, paid: false },
    { type: 'member', sessions: 0, overrideCents: 1000, paid: false }, // discount
    { type: 'extra', sessions: 3, overrideCents: null, paid: true },
  ]);
  assert.equal(sum.memberShareCents, 3334);
  assert.equal(sum.expectedCents, 3334 + 3334 + 1000 + 1500);
  assert.equal(sum.collectedCents, 3334 + 1500);
  assert.equal(sum.missingCents, 3334 + 1000);
  assert.equal(sum.shortfallCents, 10000 - (3334 + 3334 + 1000)); // override leaves the total short
  assert.deepEqual([sum.memberCount, sum.extraCount, sum.paidCount, sum.unpaidCount], [3, 1, 2, 2]);
});

test('parseEuros / formatEuros', () => {
  assert.equal(parseEuros('25'), 2500);
  assert.equal(parseEuros('25,5'), 2550);
  assert.equal(parseEuros(' 25.50 € '), 2550);
  assert.equal(parseEuros('2,555'), null);
  assert.equal(parseEuros('abc'), null);
  assert.equal(parseEuros('-3'), null);
  assert.match(formatEuros(2550), /25,50\s?€/);
});

test('creating a month adds active members and copies the previous month pricing', async () => {
  const { call, person } = await setup();
  const ana = await person('Ana');
  await person('Bruno');
  const extra = await person('Carla', 'extra');
  const archived = await person('Duarte');
  await call('PATCH', `/api/people/${archived}`, { archived: true });

  let r = await call('POST', '/api/months', { month: '2026-11' });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.entries.map((e: { name: string }) => e.name), ['Ana', 'Bruno']);

  await call('PATCH', '/api/months/2026-11', { pricingMode: 'total', totalCents: 6000, sessionPriceCents: 500 });
  r = await call('POST', '/api/months', { month: '2026-12' });
  assert.equal(r.body.settings.pricingMode, 'total');
  assert.equal(r.body.settings.totalCents, 6000);
  assert.equal(r.body.summary.memberShareCents, 3000);

  // extras are added by hand, with 1 session by default
  r = await call('POST', '/api/months/2026-12/entries', { personId: extra });
  const carla = r.body.entries.find((e: { name: string }) => e.name === 'Carla');
  assert.deepEqual([carla.type, carla.sessions, carla.dueCents], ['extra', 1, 500]);
  assert.equal((await call('POST', '/api/months/2026-12/entries', { personId: extra })).status, 409);

  // override one member; the other keeps the automatic share
  r = await call('PATCH', `/api/months/2026-12/entries/${ana}`, { overrideCents: 1500, paid: true });
  const anaE = r.body.entries.find((e: { name: string }) => e.name === 'Ana');
  assert.deepEqual([anaE.dueCents, anaE.automaticCents, anaE.paid, typeof anaE.paidAt], [1500, 3000, true, 'string']);
  assert.equal(r.body.summary.shortfallCents, 1500);
  r = await call('PATCH', `/api/months/2026-12/entries/${ana}`, { overrideCents: null, paid: false });
  const anaR = r.body.entries.find((e: { name: string }) => e.name === 'Ana');
  assert.deepEqual([anaR.dueCents, anaR.paid, anaR.paidAt], [3000, false, null]);

  assert.equal((await call('POST', '/api/months', { month: '2026-12' })).status, 409);
  assert.equal((await call('POST', '/api/months', { month: '2026-13' })).status, 400);
});

test('people: unique names, history and amount owed', async () => {
  const { call, person } = await setup();
  const ana = await person('Ana');
  assert.equal((await call('POST', '/api/people', { name: 'ana' })).status, 409);
  assert.equal((await call('POST', '/api/people', { name: '   ' })).status, 400);
  await call('POST', '/api/months', { month: '2026-11' });
  await call('PATCH', '/api/months/2026-11', { memberFeeCents: 2000 });
  await call('POST', '/api/months', { month: '2026-12' });
  await call('PATCH', `/api/months/2026-11/entries/${ana}`, { paid: true });
  const h = await call('GET', `/api/people/${ana}/history`);
  assert.deepEqual(h.body.history.map((x: { month: string; paid: boolean }) => [x.month, x.paid]), [['2026-12', false], ['2026-11', true]]);
  assert.equal(h.body.owedCents, 2000);
});

test('unpaid amounts from earlier months carry over, and can be settled', async () => {
  const { call, person } = await setup();
  const ana = await person('Ana');
  const bruno = await person('Bruno');
  const carla = await person('Carla', 'extra');

  await call('POST', '/api/months', { month: '2026-10' });
  await call('PATCH', '/api/months/2026-10', { memberFeeCents: 2000, sessionPriceCents: 500 });
  await call('POST', '/api/months/2026-10/entries', { personId: carla, sessions: 2 });
  await call('PATCH', `/api/months/2026-10/entries/${bruno}`, { paid: true });

  await call('POST', '/api/months', { month: '2026-11' });
  await call('PATCH', '/api/months/2026-11', { memberFeeCents: 2500 });
  await call('PATCH', `/api/months/2026-11/entries/${bruno}`, { overrideCents: 0 }); // nothing owed → no debt

  let d = (await call('POST', '/api/months', { month: '2026-12' })).body;
  const entry = (n: string) => d.entries.find((e: { name: string }) => e.name === n);
  assert.deepEqual(entry('Ana').previousDebts, [
    { month: '2026-10', dueCents: 2000, note: null },
    { month: '2026-11', dueCents: 2500, note: null },
  ]);
  assert.deepEqual(entry('Bruno').previousDebts, []);
  // Carla only played in October and isn't in December: listed separately
  assert.deepEqual(d.otherDebtors, [{ personId: carla, name: 'Carla', phone: null, debts: [{ month: '2026-10', dueCents: 1000, note: null }] }]);
  assert.equal(d.previousDebtCents, 2000 + 2500 + 1000);

  // later months don't count as "previous"
  d = (await call('GET', '/api/months/2026-10')).body;
  assert.equal(d.previousDebtCents, 0);

  // settling Ana before December pays October and November, not December
  const r = await call('POST', `/api/people/${ana}/settle`, { before: '2026-12' });
  assert.equal(r.body.settled, 2);
  d = (await call('GET', '/api/months/2026-12')).body;
  assert.deepEqual(entry('Ana').previousDebts, []);
  assert.equal(entry('Ana').paid, false);
  assert.equal(d.previousDebtCents, 1000);
  assert.equal((await call('POST', '/api/people/999/settle', { before: '2026-12' })).status, 404);
});

test('phone numbers are optional and normalized for WhatsApp', async () => {
  const { call } = await setup();
  const { normalizePhone, formatPhone, whatsappLink } = await import('../shared/phone.ts');
  assert.equal(normalizePhone('912 345 678'), '351912345678');
  assert.equal(normalizePhone('+351 912-345-678'), '351912345678');
  assert.equal(normalizePhone('0044 7700 900123'), '447700900123');
  assert.equal(normalizePhone('12345'), null);
  assert.equal(formatPhone('351912345678'), '+351 912 345 678');
  assert.equal(whatsappLink('Olá Ana! 22,50 €', '351912345678'), 'https://wa.me/351912345678?text=Ol%C3%A1%20Ana!%2022%2C50%20%E2%82%AC');
  assert.equal(whatsappLink('x'), 'https://wa.me/?text=x');

  const ana = (await call('POST', '/api/people', { name: 'Ana', phone: '912345678' })).body;
  assert.equal(ana.phone, '351912345678');
  assert.equal((await call('POST', '/api/people', { name: 'Bruno' })).body.phone, null);
  assert.equal((await call('POST', '/api/people', { name: 'Carla', phone: 'abc' })).status, 400);
  assert.equal((await call('PATCH', `/api/people/${ana.id}`, { name: 'Ana Silva' })).body.phone, '351912345678'); // kept
  assert.equal((await call('PATCH', `/api/people/${ana.id}`, { phone: '' })).body.phone, null); // cleared
});

test('Android contact numbers with invisible marks are accepted', async () => {
  const { normalizePhone } = await import('../shared/phone.ts');
  assert.equal(normalizePhone('‪+351 961 234-567‬'), '351961234567');
  assert.equal(normalizePhone('961 234 567'), '351961234567');
  assert.equal(normalizePhone('+44+77'), null);
});

test('yearly summary: per-month totals and everything still owed', async () => {
  const { call, person } = await setup();
  const ana = await person('Ana');
  const bruno = await person('Bruno');
  await call('POST', '/api/months', { month: '2025-12' });
  await call('PATCH', '/api/months/2025-12', { memberFeeCents: 2000 });
  await call('PATCH', `/api/months/2025-12/entries/${bruno}`, { paid: true }); // Ana owes 20 from last year
  await call('POST', '/api/months', { month: '2026-01' });
  await call('PATCH', `/api/months/2026-01/entries/${ana}`, { paid: true }); // Bruno owes 20
  await call('POST', '/api/months', { month: '2026-02' });
  await call('PATCH', '/api/months/2026-02', { memberFeeCents: 2500 });
  await call('PATCH', `/api/months/2026-02/entries/${ana}`, { paid: true });
  await call('PATCH', `/api/months/2026-02/entries/${bruno}`, { paid: true });

  const s = (await call('GET', '/api/summary/2026')).body;
  assert.deepEqual(s.years, [2025, 2026]);
  assert.deepEqual(s.months.map((m: { month: string; collectedCents: number; expectedCents: number }) => [m.month, m.collectedCents, m.expectedCents]), [
    ['2026-01', 2000, 4000],
    ['2026-02', 5000, 5000],
  ]);
  assert.deepEqual(s.totals, { expectedCents: 9000, collectedCents: 7000, missingCents: 2000 });
  // owed covers every year, biggest first
  assert.equal(s.owedTotalCents, 4000);
  assert.deepEqual(s.owed.map((o: { name: string; owedCents: number }) => [o.name, o.owedCents]), [['Ana', 2000], ['Bruno', 2000]]);
  assert.equal((await call('GET', '/api/summary/2024')).body.months.length, 0);
  assert.equal((await call('GET', '/api/summary/abc')).status, 400);
});

test('notes per person per month', async () => {
  const { call, person } = await setup();
  const ana = await person('Ana');
  await call('POST', '/api/months', { month: '2026-11' });
  await call('PATCH', '/api/months/2026-11', { memberFeeCents: 2000 });
  let d = (await call('PATCH', `/api/months/2026-11/entries/${ana}`, { note: '  paga para a semana  ' })).body;
  assert.equal(d.entries[0].note, 'paga para a semana');
  // other edits keep the note
  d = (await call('PATCH', `/api/months/2026-11/entries/${ana}`, { sessions: 2 })).body;
  assert.equal(d.entries[0].note, 'paga para a semana');
  // not copied into the next month, but travels with the debt
  d = (await call('POST', '/api/months', { month: '2026-12' })).body;
  assert.equal(d.entries[0].note, null);
  assert.deepEqual(d.entries[0].previousDebts, [{ month: '2026-11', dueCents: 2000, note: 'paga para a semana' }]);
  const h = (await call('GET', `/api/people/${ana}/history`)).body;
  assert.equal(h.history.find((x: { month: string }) => x.month === '2026-11').note, 'paga para a semana');
  assert.equal((await call('PATCH', `/api/months/2026-11/entries/${ana}`, { note: 'x'.repeat(201) })).status, 400);
  d = (await call('PATCH', `/api/months/2026-11/entries/${ana}`, { note: '   ' })).body;
  assert.equal(d.entries[0].note, null);
});

test('Excel export of a year', async () => {
  const { app, call, person } = await setup();
  const ana = await person('Ana');
  await person('Bruno');
  await call('POST', '/api/months', { month: '2026-11' });
  await call('PATCH', '/api/months/2026-11', { memberFeeCents: 2000 });
  await call('PATCH', `/api/months/2026-11/entries/${ana}`, { paid: true, note: 'segredo' });
  const res = await app.inject({ method: 'GET', url: '/api/export/2026' });
  assert.equal(res.statusCode, 200);
  assert.match(String(res.headers['content-disposition']), /Volleyball Quotas 2026\.xlsx/);
  const buf = res.rawPayload;
  assert.equal(buf.subarray(0, 2).toString(), 'PK'); // a zip, i.e. an .xlsx
  // unzip and check the sheets and some content
  const { unzipSync, strFromU8 } = await import('fflate');
  const files = unzipSync(new Uint8Array(buf));
  const all = Object.entries(files).map(([, v]) => strFromU8(v)).join('\n');
  for (const s of ['Resumo 2026', 'Por pessoa', 'Pagamentos', 'Novembro', 'Ana', 'Bruno']) assert.ok(all.includes(s), s);
  assert.ok(!all.includes('segredo'), 'notes must not be exported');
  assert.equal((await call('GET', '/api/export/2025')).status, 404);
});
