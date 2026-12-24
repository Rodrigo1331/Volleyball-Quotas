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
