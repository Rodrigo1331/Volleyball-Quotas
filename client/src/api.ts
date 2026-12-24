import type { Debt, Debtor, Entry, Person } from '../../server/app.ts';
import type { MonthSettings, MonthSummary, PersonType } from '../../shared/pricing.ts';

export type { Debt, Debtor, Entry, Person };

export interface MonthDetail {
  month: string;
  settings: MonthSettings;
  summary: MonthSummary;
  entries: Entry[];
  /** People not in this month who still owe from earlier months. */
  otherDebtors: Debtor[];
  /** Everything still owed from months before this one (entries + otherDebtors). */
  previousDebtCents: number;
}
export interface MonthListItem { month: string; summary: MonthSummary }
export interface HistoryItem { month: string; type: PersonType; sessions: number; dueCents: number; paid: boolean; paidAt: string | null; note: string | null }
export interface PersonHistory { person: Person; owedCents: number; history: HistoryItem[] }

export interface YearSummary {
  year: number;
  years: number[];
  months: { month: string; expectedCents: number; collectedCents: number; missingCents: number; paidCount: number; unpaidCount: number }[];
  totals: { expectedCents: number; collectedCents: number; missingCents: number };
  /** Everyone who still owes anything, from any year, biggest first. */
  owed: { personId: number; name: string; phone: string | null; owedCents: number; debts: Debt[] }[];
  owedTotalCents: number;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Erro ${res.status}`);
  return data as T;
}

export const api = {
  people: () => request<Person[]>('GET', '/api/people'),
  createPerson: (name: string, defaultType: PersonType, phone?: string) => request<Person>('POST', '/api/people', { name, defaultType, phone }),
  updatePerson: (id: number, patch: Partial<Pick<Person, 'name' | 'defaultType' | 'archived'>> & { phone?: string }) =>
    request<Person>('PATCH', `/api/people/${id}`, patch),
  settle: (id: number, before: string) => request<{ settled: number }>('POST', `/api/people/${id}/settle`, { before }),
  history: (id: number) => request<PersonHistory>('GET', `/api/people/${id}/history`),

  months: () => request<MonthListItem[]>('GET', '/api/months'),
  summary: (year: number) => request<YearSummary>('GET', `/api/summary/${year}`),
  month: (m: string) => request<MonthDetail>('GET', `/api/months/${m}`),
  createMonth: (m: string) => request<MonthDetail>('POST', '/api/months', { month: m }),
  updateMonth: (m: string, s: Partial<MonthSettings>) => request<MonthDetail>('PATCH', `/api/months/${m}`, s),
  deleteMonth: (m: string) => request<void>('DELETE', `/api/months/${m}`),
  addEntry: (m: string, personId: number, type?: PersonType) => request<MonthDetail>('POST', `/api/months/${m}/entries`, { personId, type }),
  updateEntry: (m: string, personId: number, patch: Partial<Pick<Entry, 'type' | 'sessions' | 'overrideCents' | 'paid' | 'note'>>) =>
    request<MonthDetail>('PATCH', `/api/months/${m}/entries/${personId}`, patch),
  removeEntry: (m: string, personId: number) => request<MonthDetail>('DELETE', `/api/months/${m}/entries/${personId}`),
};

// ---- month helpers ("YYYY-MM")
export const currentMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const shiftMonth = (m: string, delta: number) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const d = new Date(y, mo - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
export const monthLabel = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const name = new Date(y, mo - 1, 1).toLocaleDateString('pt-PT', { month: 'long' });
  return `${name[0]!.toUpperCase()}${name.slice(1)} ${y}`;
};

/** "novembro" (same year as `current`) or "novembro 2025". */
export const shortMonth = (m: string, current: string) => {
  const label = monthLabel(m).toLowerCase();
  return m.slice(0, 4) === current.slice(0, 4) ? label.slice(0, label.lastIndexOf(' ')) : label;
};

/** "22,50 € de novembro" / "47,50 € de 2 meses anteriores" — caller formats the amount. */
export const debtFrom = (debts: Debt[], current: string) =>
  debts.length === 1 ? `de ${shortMonth(debts[0]!.month, current)}` : `de ${debts.length} meses anteriores`;

/** The most recent note among someone's unpaid months, if any. */
export const latestNote = (debts: Debt[]) => [...debts].reverse().find((d) => d.note)?.note ?? null;

export const sumDebts = (debts: Debt[]) => debts.reduce((s, d) => s + d.dueCents, 0);

/** Sends an error from the browser to the server log (best effort, never throws). */
export function reportClientError(context: string, error: unknown) {
  const e = error instanceof Error ? error : new Error(String(error));
  fetch('/api/client-error', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context, name: e.name, message: e.message.slice(0, 1000), userAgent: navigator.userAgent.slice(0, 400) }),
  }).catch(() => {});
}

export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // http:// on the LAN has no clipboard API; fall back to the old way
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}
