import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { z } from 'zod';
import { transaction, type DB } from './db.ts';
import { normalizePhone } from '../shared/phone.ts';
import { yearWorkbook } from './export.ts';
import {
  MONTH_RE,
  automaticDueCents,
  dueCents,
  summarize,
  type MonthSettings,
  type PersonType,
} from '../shared/pricing.ts';

// ---------------------------------------------------------------- types returned by the API

export interface Person {
  id: number;
  name: string;
  defaultType: PersonType;
  archived: boolean;
  /** International digits without "+", e.g. "351912345678". */
  phone: string | null;
}

export interface Entry {
  personId: number;
  name: string;
  phone: string | null;
  type: PersonType;
  sessions: number;
  overrideCents: number | null;
  automaticCents: number;
  dueCents: number;
  paid: boolean;
  paidAt: string | null;
  /** Private note for this person in this month. */
  note: string | null;
  /** Unpaid amounts from earlier months, oldest first. */
  previousDebts: Debt[];
}

export interface Debt {
  month: string;
  dueCents: number;
  note: string | null;
}

/** Someone who still owes from earlier months but isn't in this month. */
export interface Debtor {
  personId: number;
  name: string;
  phone: string | null;
  debts: Debt[];
}

// ---------------------------------------------------------------- errors

class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}
const notFound = (what: string) => new HttpError(404, `${what} não encontrado`);

// ---------------------------------------------------------------- data access

type PersonRow = { id: number; name: string; default_type: PersonType; archived: number; phone: string | null };
type MonthRow = { month: string; pricing_mode: 'fixed' | 'total'; member_fee_cents: number; total_cents: number; session_price_cents: number };
type EntryRow = { person_id: number; name: string; phone: string | null; type: PersonType; sessions: number; override_cents: number | null; paid: number; paid_at: string | null; note: string | null };

const toPerson = (r: PersonRow): Person => ({ id: r.id, name: r.name, defaultType: r.default_type, archived: r.archived === 1, phone: r.phone });
const toSettings = (r: MonthRow): MonthSettings => ({
  pricingMode: r.pricing_mode,
  memberFeeCents: r.member_fee_cents,
  totalCents: r.total_cents,
  sessionPriceCents: r.session_price_cents,
});

function getMonthRow(db: DB, month: string): MonthRow | undefined {
  return db.prepare('SELECT * FROM months WHERE month = ?').get(month) as MonthRow | undefined;
}

function getPersonRow(db: DB, id: number): PersonRow | undefined {
  return db.prepare('SELECT * FROM people WHERE id = ?').get(id) as PersonRow | undefined;
}

/** A month on its own, without debts from earlier months. */
function monthBase(db: DB, month: string) {
  const row = getMonthRow(db, month);
  if (!row) throw notFound('Mês');
  const settings = toSettings(row);
  const rows = db
    .prepare(
      `SELECT e.person_id, p.name, p.phone, e.type, e.sessions, e.override_cents, e.paid, e.paid_at, e.note
         FROM entries e JOIN people p ON p.id = e.person_id
        WHERE e.month = ? ORDER BY p.name COLLATE NOCASE`,
    )
    .all(month) as EntryRow[];
  const pricing = rows.map((r) => ({ type: r.type, sessions: r.sessions, overrideCents: r.override_cents, paid: r.paid === 1 }));
  const summary = summarize(settings, pricing);
  const share = summary.memberShareCents;
  const entries: Omit<Entry, 'previousDebts'>[] = rows.map((r, i) => ({
    personId: r.person_id,
    name: r.name,
    phone: r.phone,
    type: r.type,
    sessions: r.sessions,
    overrideCents: r.override_cents,
    automaticCents: automaticDueCents(pricing[i]!, share, settings),
    dueCents: dueCents(pricing[i]!, share, settings),
    paid: r.paid === 1,
    paidAt: r.paid_at,
    note: r.note,
  }));
  return { month, settings, summary, entries };
}

/** Unpaid amounts (> 0) per person from months strictly before `month`, oldest first. */
function debtsBefore(db: DB, month: string): Map<number, { name: string; phone: string | null; debts: Debt[] }> {
  const months = db
    .prepare('SELECT DISTINCT month FROM entries WHERE month < ? AND paid = 0 ORDER BY month')
    .all(month) as { month: string }[];
  const out = new Map<number, { name: string; phone: string | null; debts: Debt[] }>();
  for (const { month: m } of months) {
    for (const e of monthBase(db, m).entries) {
      if (e.paid || e.dueCents === 0) continue;
      const d = out.get(e.personId) ?? { name: e.name, phone: e.phone, debts: [] };
      d.debts.push({ month: m, dueCents: e.dueCents, note: e.note });
      out.set(e.personId, d);
    }
  }
  return out;
}

const sumDebts = (debts: Debt[]) => debts.reduce((s, d) => s + d.dueCents, 0);

/** A month plus whatever people still owe from earlier months. */
function monthDetail(db: DB, month: string) {
  const base = monthBase(db, month);
  const debts = debtsBefore(db, month);
  const entries: Entry[] = base.entries.map((e) => ({ ...e, previousDebts: debts.get(e.personId)?.debts ?? [] }));
  const inMonth = new Set(entries.map((e) => e.personId));
  const otherDebtors: Debtor[] = [...debts]
    .filter(([id]) => !inMonth.has(id))
    .map(([personId, d]) => ({ personId, name: d.name, phone: d.phone, debts: d.debts }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  const previousDebtCents = [...debts.values()].reduce((s, d) => s + sumDebts(d.debts), 0);
  return { ...base, entries, otherDebtors, previousDebtCents };
}

// ---------------------------------------------------------------- validation

const cents = z.number().int().min(0).max(10_000_000);
const monthParam = z.object({ month: z.string().regex(MONTH_RE, 'Mês inválido (AAAA-MM)') });
const personParam = z.object({ id: z.coerce.number().int().positive() });
const entryParam = monthParam.extend({ personId: z.coerce.number().int().positive() });
const personType = z.enum(['member', 'extra']);
const name = z.string().trim().min(1, 'O nome não pode estar vazio').max(80);

// "" or null clears the number; anything else must look like a phone number
const phone = z
  .string()
  .max(30)
  .nullable()
  .transform((v, ctx) => {
    if (v == null || v.trim() === '') return null;
    const n = normalizePhone(v);
    if (!n) ctx.addIssue({ code: 'custom', message: 'Número de telemóvel inválido' });
    return n;
  });
const createPerson = z.object({ name, defaultType: personType.default('member'), phone: phone.optional() });
const updatePerson = z.object({ name: name.optional(), defaultType: personType.optional(), archived: z.boolean().optional(), phone: phone.optional() });
const updateSettings = z.object({
  pricingMode: z.enum(['fixed', 'total']).optional(),
  memberFeeCents: cents.optional(),
  totalCents: cents.optional(),
  sessionPriceCents: cents.optional(),
});
const addEntry = z.object({ personId: z.number().int().positive(), type: personType.optional(), sessions: z.number().int().min(0).max(100).optional() });
// trimmed; "" or null removes the note
const note = z
  .string()
  .max(400)
  .nullable()
  .transform((v, ctx) => {
    const t = v?.trim() ?? '';
    if (t.length > 200) ctx.addIssue({ code: 'custom', message: 'A nota pode ter no máximo 200 caracteres' });
    return t === '' ? null : t;
  });
const updateEntry = z.object({
  note: note.optional(),
  type: personType.optional(),
  sessions: z.number().int().min(0).max(100).optional(),
  overrideCents: cents.nullable().optional(),
  paid: z.boolean().optional(),
});

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => i.message).join('; '));
  return r.data;
}

// ---------------------------------------------------------------- app

export async function buildApp(opts: { db: DB; clientDistPath?: string; logger?: boolean | object }): Promise<FastifyInstance> {
  const { db } = opts;
  const app = Fastify({ logger: opts.logger ?? false });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, _req, reply) => {
    if (error instanceof HttpError) return reply.status(error.statusCode).send({ error: error.message });
    if (error.code === 'ERR_SQLITE_ERROR' && /UNIQUE/.test(error.message)) {
      return reply.status(409).send({ error: 'Já existe uma pessoa com esse nome' });
    }
    if (error.statusCode && error.statusCode < 500) return reply.status(error.statusCode).send({ error: error.message });
    app.log.error(error);
    return reply.status(500).send({ error: 'Erro interno' });
  });

  app.get('/api/health', async () => ({ ok: true }));

  // Browser-side errors (e.g. features that only exist on the phone) end up in `docker compose logs`.
  const clientError = z.object({
    context: z.string().max(100),
    name: z.string().max(100).optional(),
    message: z.string().max(1000).optional(),
    userAgent: z.string().max(400).optional(),
  });
  app.post('/api/client-error', async (req, reply) => {
    req.log.warn({ clientError: parse(clientError, req.body) }, 'client error');
    return reply.status(204).send();
  });

  // ---- people
  app.get('/api/people', async () =>
    (db.prepare('SELECT * FROM people ORDER BY archived, name COLLATE NOCASE').all() as PersonRow[]).map(toPerson),
  );

  app.post('/api/people', async (req, reply) => {
    const body = parse(createPerson, req.body);
    const r = db.prepare('INSERT INTO people (name, default_type, phone) VALUES (?, ?, ?)').run(body.name, body.defaultType, body.phone ?? null);
    return reply.status(201).send(toPerson(getPersonRow(db, Number(r.lastInsertRowid))!));
  });

  app.patch('/api/people/:id', async (req) => {
    const { id } = parse(personParam, req.params);
    const body = parse(updatePerson, req.body);
    const row = getPersonRow(db, id);
    if (!row) throw notFound('Pessoa');
    db.prepare('UPDATE people SET name = ?, default_type = ?, archived = ?, phone = ? WHERE id = ?').run(
      body.name ?? row.name,
      body.defaultType ?? row.default_type,
      body.archived === undefined ? row.archived : Number(body.archived),
      body.phone === undefined ? row.phone : body.phone,
      id,
    );
    return toPerson(getPersonRow(db, id)!);
  });

  app.get('/api/people/:id/history', async (req) => {
    const { id } = parse(personParam, req.params);
    const row = getPersonRow(db, id);
    if (!row) throw notFound('Pessoa');
    const months = db.prepare('SELECT month FROM entries WHERE person_id = ? ORDER BY month DESC').all(id) as { month: string }[];
    const history = months.map(({ month }) => {
      const detail = monthBase(db, month);
      const entry = detail.entries.find((e) => e.personId === id)!;
      return { month, type: entry.type, sessions: entry.sessions, dueCents: entry.dueCents, paid: entry.paid, paidAt: entry.paidAt, note: entry.note };
    });
    const owedCents = history.filter((h) => !h.paid).reduce((s, h) => s + h.dueCents, 0);
    return { person: toPerson(row), owedCents, history };
  });

  // Mark every unpaid month of a person before `before` as paid (settling carried-over debt).
  app.post('/api/people/:id/settle', async (req) => {
    const { id } = parse(personParam, req.params);
    const { before } = parse(z.object({ before: z.string().regex(MONTH_RE, 'Mês inválido (AAAA-MM)') }), req.body);
    if (!getPersonRow(db, id)) throw notFound('Pessoa');
    const r = db
      .prepare('UPDATE entries SET paid = 1, paid_at = ? WHERE person_id = ? AND month < ? AND paid = 0')
      .run(new Date().toISOString(), id, before);
    return { settled: Number(r.changes) };
  });

  // ---- yearly summary: collected vs expected per month, plus everything still owed (all years)
  app.get('/api/summary/:year', async (req) => {
    const { year } = parse(z.object({ year: z.coerce.number().int().min(2000).max(2100) }), req.params);
    const rows = db
      .prepare("SELECT month FROM months WHERE month GLOB ? ORDER BY month")
      .all(`${year}-*`) as { month: string }[];
    const months = rows.map(({ month }) => {
      const { summary: s } = monthBase(db, month);
      return {
        month,
        expectedCents: s.expectedCents,
        collectedCents: s.collectedCents,
        missingCents: s.missingCents,
        paidCount: s.paidCount,
        unpaidCount: s.unpaidCount,
      };
    });
    const total = (k: 'expectedCents' | 'collectedCents' | 'missingCents') => months.reduce((t, m) => t + m[k], 0);
    const years = (db.prepare('SELECT DISTINCT substr(month, 1, 4) AS y FROM months ORDER BY y').all() as { y: string }[]).map((r) => Number(r.y));
    // '9999-99' sorts after every real month, so this is every unpaid amount ever
    const owed = [...debtsBefore(db, '9999-99')]
      .map(([personId, d]) => ({ personId, name: d.name, phone: d.phone, owedCents: sumDebts(d.debts), debts: d.debts }))
      .sort((a, b) => b.owedCents - a.owedCents || a.name.localeCompare(b.name, 'pt'));
    return {
      year,
      years,
      months,
      totals: { expectedCents: total('expectedCents'), collectedCents: total('collectedCents'), missingCents: total('missingCents') },
      owed,
      owedTotalCents: owed.reduce((t, o) => t + o.owedCents, 0),
    };
  });

  // ---- Excel export of one year
  app.get('/api/export/:year', async (req, reply) => {
    const { year } = parse(z.object({ year: z.coerce.number().int().min(2000).max(2100) }), req.params);
    const rows = db.prepare('SELECT month FROM months WHERE month GLOB ? ORDER BY month').all(`${year}-*`) as { month: string }[];
    if (rows.length === 0) throw new HttpError(404, `Não há meses registados em ${year}`);
    const file = await yearWorkbook(year, rows.map(({ month }) => monthBase(db, month)));
    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', `attachment; filename="Volleyball Quotas ${year}.xlsx"`)
      .header('Cache-Control', 'no-store')
      .send(file);
  });

  // ---- months
  app.get('/api/months', async () => {
    const rows = db.prepare('SELECT month FROM months ORDER BY month DESC').all() as { month: string }[];
    return rows.map(({ month }) => {
      const d = monthBase(db, month);
      return { month, summary: d.summary };
    });
  });

  app.get('/api/months/:month', async (req) => monthDetail(db, parse(monthParam, req.params).month));

  // Creates a month: copies the pricing of the most recent earlier month and adds every active member.
  app.post('/api/months', async (req, reply) => {
    const { month } = parse(monthParam, req.body);
    if (getMonthRow(db, month)) throw new HttpError(409, 'Esse mês já existe');
    transaction(db, () => {
      const prev = db.prepare('SELECT * FROM months WHERE month < ? ORDER BY month DESC LIMIT 1').get(month) as MonthRow | undefined;
      db.prepare(
        'INSERT INTO months (month, pricing_mode, member_fee_cents, total_cents, session_price_cents) VALUES (?, ?, ?, ?, ?)',
      ).run(month, prev?.pricing_mode ?? 'fixed', prev?.member_fee_cents ?? 0, prev?.total_cents ?? 0, prev?.session_price_cents ?? 0);
      db.prepare(
        `INSERT INTO entries (month, person_id, type) SELECT ?, id, 'member' FROM people WHERE default_type = 'member' AND archived = 0`,
      ).run(month);
    });
    return reply.status(201).send(monthDetail(db, month));
  });

  app.patch('/api/months/:month', async (req) => {
    const { month } = parse(monthParam, req.params);
    const body = parse(updateSettings, req.body);
    const row = getMonthRow(db, month);
    if (!row) throw notFound('Mês');
    db.prepare(
      'UPDATE months SET pricing_mode = ?, member_fee_cents = ?, total_cents = ?, session_price_cents = ? WHERE month = ?',
    ).run(
      body.pricingMode ?? row.pricing_mode,
      body.memberFeeCents ?? row.member_fee_cents,
      body.totalCents ?? row.total_cents,
      body.sessionPriceCents ?? row.session_price_cents,
      month,
    );
    return monthDetail(db, month);
  });

  app.delete('/api/months/:month', async (req, reply) => {
    const { month } = parse(monthParam, req.params);
    const r = db.prepare('DELETE FROM months WHERE month = ?').run(month);
    if (r.changes === 0) throw notFound('Mês');
    return reply.status(204).send();
  });

  // ---- entries (a person in a month)
  app.post('/api/months/:month/entries', async (req, reply) => {
    const { month } = parse(monthParam, req.params);
    const body = parse(addEntry, req.body);
    if (!getMonthRow(db, month)) throw notFound('Mês');
    const person = getPersonRow(db, body.personId);
    if (!person) throw notFound('Pessoa');
    const type = body.type ?? person.default_type;
    const sessions = body.sessions ?? (type === 'extra' ? 1 : 0);
    const r = db.prepare('INSERT OR IGNORE INTO entries (month, person_id, type, sessions) VALUES (?, ?, ?, ?)').run(month, person.id, type, sessions);
    if (r.changes === 0) throw new HttpError(409, `${person.name} já está neste mês`);
    return reply.status(201).send(monthDetail(db, month));
  });

  app.patch('/api/months/:month/entries/:personId', async (req) => {
    const { month, personId } = parse(entryParam, req.params);
    const body = parse(updateEntry, req.body);
    const row = db.prepare('SELECT * FROM entries WHERE month = ? AND person_id = ?').get(month, personId) as
      | { type: PersonType; sessions: number; override_cents: number | null; paid: number; paid_at: string | null; note: string | null }
      | undefined;
    if (!row) throw notFound('Registo');
    const paid = body.paid === undefined ? row.paid : Number(body.paid);
    const paidAt = paid === 1 ? (row.paid === 1 ? row.paid_at : new Date().toISOString()) : null;
    db.prepare('UPDATE entries SET type = ?, sessions = ?, override_cents = ?, paid = ?, paid_at = ?, note = ? WHERE month = ? AND person_id = ?').run(
      body.type ?? row.type,
      body.sessions ?? row.sessions,
      body.overrideCents === undefined ? row.override_cents : body.overrideCents,
      paid,
      paidAt,
      body.note === undefined ? row.note : body.note,
      month,
      personId,
    );
    return monthDetail(db, month);
  });

  app.delete('/api/months/:month/entries/:personId', async (req) => {
    const { month, personId } = parse(entryParam, req.params);
    const r = db.prepare('DELETE FROM entries WHERE month = ? AND person_id = ?').run(month, personId);
    if (r.changes === 0) throw notFound('Registo');
    return monthDetail(db, month);
  });

  // ---- built client (production)
  if (opts.clientDistPath && fs.existsSync(opts.clientDistPath)) {
    await app.register(fastifyStatic, { root: path.resolve(opts.clientDistPath), wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: 'Não encontrado' });
      return reply.type('text/html').sendFile('index.html');
    });
  }

  return app;
}

