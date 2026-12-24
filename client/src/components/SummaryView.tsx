import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, FileSpreadsheet, MessageCircle } from 'lucide-react';
import { api, currentMonth, debtFrom, latestNote, monthLabel, type YearSummary } from '../api.ts';
import { formatEuros } from '../../../shared/pricing.ts';
import { personalMessage } from '../message.ts';
import { whatsappLink } from '../../../shared/phone.ts';
import { cx, NoteLine } from './ui.tsx';

// Chart colours: one green ramp (validated as an ordinal pair against the slate-900 surface):
// the bright step is money received, the dim step is the track = what was expected.
const RECEIVED = '#34d399';
const EXPECTED = '#1d5c4b';

const MONTH_INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const monthShort = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 1).toLocaleDateString('pt-PT', { month: 'short' }).replace('.', '');
const wholeEuros = (cents: number) => `${Math.round(cents / 100).toLocaleString('pt-PT')} €`;

/** A clean axis maximum (1, 2, 2.5 or 5 × 10ⁿ euros) at or above `cents`. */
function niceMax(cents: number) {
  const euros = Math.max(cents / 100, 10);
  const pow = 10 ** Math.floor(Math.log10(euros));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * pow >= euros)!;
  return step * pow * 100;
}

export function SummaryView({ year, setYear, openMonth }: { year: number; setYear: (y: number) => void; openMonth: (m: string) => void }) {
  const q = useQuery({ queryKey: ['summary', year], queryFn: () => api.summary(year) });

  return (
    <>
      <header className="pt-safe sticky top-0 z-20 bg-slate-950/90 backdrop-blur">
        <div className="flex items-center justify-between px-2 py-2">
          <button className="rounded-full p-3 active:bg-slate-800" onClick={() => setYear(year - 1)} aria-label="Ano anterior">
            <ChevronLeft />
          </button>
          <h1 className="text-lg font-semibold">Resumo {year}</h1>
          <button className="rounded-full p-3 active:bg-slate-800" onClick={() => setYear(year + 1)} aria-label="Ano seguinte">
            <ChevronRight />
          </button>
        </div>
      </header>
      {q.isPending ? (
        <p className="p-8 text-center text-slate-500">A carregar…</p>
      ) : q.error ? (
        <p className="p-8 text-center text-rose-300">{q.error.message}</p>
      ) : (
        <SummaryBody data={q.data} openMonth={openMonth} />
      )}
    </>
  );
}

function SummaryBody({ data, openMonth }: { data: YearSummary; openMonth: (m: string) => void }) {
  const { year, months, totals, owed, owedTotalCents } = data;
  const pct = totals.expectedCents > 0 ? Math.round((totals.collectedCents / totals.expectedCents) * 100) : null;

  return (
    <main className="space-y-4 px-4 pb-28">
      {months.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-slate-700 p-6 text-center text-slate-400">Não há meses registados em {year}.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-2">
            <Tile label="Recebido" value={formatEuros(totals.collectedCents)} sub={pct != null ? `${pct}% do esperado` : undefined} />
            <Tile label="Esperado" value={formatEuros(totals.expectedCents)} sub={`${months.length} ${months.length === 1 ? 'mês' : 'meses'}`} />
            <Tile label="Em falta" value={formatEuros(totals.missingCents)} alert={totals.missingCents > 0} />
          </div>
          <MonthChart data={data} openMonth={openMonth} />
          <MonthTable months={months} openMonth={openMonth} />
          <a
            href={`/api/export/${year}`}
            download={`Volleyball Quotas ${year}.xlsx`}
            className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-slate-800 px-4 font-medium text-slate-100 active:scale-[.98]"
          >
            <FileSpreadsheet size={18} className="text-emerald-400" /> Exportar {year} para Excel
          </a>
        </>
      )}
      <OwedList owed={owed} total={owedTotalCents} />
    </main>
  );
}

function Tile({ label, value, sub, alert }: { label: string; value: string; sub?: string; alert?: boolean }) {
  return (
    <div className="rounded-2xl bg-slate-900 p-3">
      <p className="text-xs text-slate-500">{label}</p>
      <p className={cx('mt-0.5 text-[15px] font-semibold tabular-nums', alert ? 'text-rose-300' : 'text-slate-100')}>{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}

/** Twelve columns: dim track = expected, bright fill = received. Tap (or hover) a month for its numbers. */
function MonthChart({ data, openMonth }: { data: YearSummary; openMonth: (m: string) => void }) {
  const byMonth = new Map(data.months.map((m) => [m.month, m]));
  const slots = MONTH_INITIALS.map((initial, i) => {
    const month = `${data.year}-${String(i + 1).padStart(2, '0')}`;
    return { month, initial, data: byMonth.get(month) };
  });
  // ~8% headroom so the tallest month doesn't touch the top line
  const max = niceMax(Math.max(...data.months.map((m) => m.expectedCents), 0) * 1.08);
  const ticks = [max, max / 2, 0];
  const [selected, setSelected] = useState<string | null>(null);
  const sel = selected ? byMonth.get(selected) : undefined;
  const H = 150;

  return (
    <section className="rounded-2xl bg-slate-900 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-slate-300">Recebido vs. esperado</h2>
        <div className="flex gap-3 text-xs text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: RECEIVED }} /> Recebido
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: EXPECTED }} /> Esperado
          </span>
        </div>
      </div>

      {/* details of the tapped month (the tooltip, placed where a thumb can't cover it) */}
      <div className="mb-2 flex min-h-10 items-center justify-between rounded-xl bg-slate-950 px-3 py-2 text-xs">
        {sel ? (
          <>
            <span className="font-medium text-slate-200">{monthLabel(sel.month)}</span>
            <span className="tabular-nums text-slate-400">
              {formatEuros(sel.collectedCents)} de {formatEuros(sel.expectedCents)}
              {sel.missingCents > 0 ? ` · faltam ${formatEuros(sel.missingCents)}` : ' · tudo pago'}
            </span>
            <button className="flex items-center text-amber-300" onClick={() => openMonth(sel.month)} aria-label={`Abrir ${monthLabel(sel.month)}`}>
              <ChevronRight size={18} />
            </button>
          </>
        ) : (
          <span className="text-slate-500">Toca num mês para ver os valores.</span>
        )}
      </div>

      <div className="flex gap-2">
        {/* y axis */}
        <div className="relative w-9 shrink-0 text-right text-[10px] text-slate-500 tabular-nums" style={{ height: H }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${(1 - t / max) * 100}%` }}>
              {wholeEuros(t)}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative" style={{ height: H }}>
            {ticks.map((t) => (
              <div key={t} className="absolute inset-x-0 h-px bg-slate-800" style={{ top: `${(1 - t / max) * 100}%` }} />
            ))}
            <div className="absolute inset-0 grid grid-cols-12">
              {slots.map((s) => {
                const d = s.data;
                const isSel = selected === s.month;
                return (
                  <button
                    key={s.month}
                    type="button"
                    disabled={!d}
                    onClick={() => setSelected(isSel ? null : s.month)}
                    onMouseEnter={() => d && setSelected(s.month)}
                    aria-label={d ? `${monthLabel(s.month)}: ${formatEuros(d.collectedCents)} de ${formatEuros(d.expectedCents)}` : `${monthLabel(s.month)}: sem dados`}
                    className={cx('relative h-full rounded-md', isSel && 'bg-slate-800/60')}
                  >
                    {d && d.expectedCents > 0 && (
                      <>
                        <span
                          className="absolute bottom-0 left-1/2 w-[min(16px,70%)] -translate-x-1/2 rounded-t"
                          style={{ height: `${(d.expectedCents / max) * 100}%`, background: EXPECTED }}
                        />
                        <span
                          className="absolute bottom-0 left-1/2 w-[min(16px,70%)] -translate-x-1/2 rounded-t transition-[height]"
                          style={{ height: `${(d.collectedCents / max) * 100}%`, background: RECEIVED }}
                        />
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="mt-1.5 grid grid-cols-12 text-center text-[10px] text-slate-500">
            {slots.map((s) => (
              <span key={s.month} className={cx(selected === s.month && 'font-semibold text-slate-200', !s.data && 'opacity-40')}>
                {s.initial}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

/** The same numbers as a table (the accessible view); a row opens that month. */
function MonthTable({ months, openMonth }: { months: YearSummary['months']; openMonth: (m: string) => void }) {
  return (
    <section>
      <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">Por mês</h2>
      <ul className="divide-y divide-slate-800 overflow-hidden rounded-2xl bg-slate-900">
        {[...months].reverse().map((m) => (
          <li key={m.month}>
            <button onClick={() => openMonth(m.month)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-800">
              <span className="w-10 text-sm font-medium capitalize">{monthShort(m.month)}</span>
              <span className="flex-1 text-sm text-slate-300 tabular-nums">
                {formatEuros(m.collectedCents)} <span className="text-slate-500">/ {formatEuros(m.expectedCents)}</span>
              </span>
              {m.missingCents > 0 ? (
                <span className="text-sm text-rose-300 tabular-nums">−{formatEuros(m.missingCents)}</span>
              ) : (
                <span className="flex items-center gap-1 text-xs text-emerald-300">
                  <Check size={14} /> pago
                </span>
              )}
              <ChevronRight size={16} className="text-slate-600" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Everyone who still owes anything, from any year. */
function OwedList({ owed, total }: { owed: YearSummary['owed']; total: number }) {
  const now = currentMonth();
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between px-1">
        <h2 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Em dívida · todos os anos</h2>
        {total > 0 && <span className="text-sm font-semibold text-rose-300 tabular-nums">{formatEuros(total)}</span>}
      </div>
      {owed.length === 0 ? (
        <p className="flex items-center justify-center gap-2 rounded-2xl bg-slate-900 p-4 text-sm text-emerald-300">
          <Check size={16} /> Ninguém deve nada.
        </p>
      ) : (
        <ul className="divide-y divide-slate-800 overflow-hidden rounded-2xl bg-slate-900">
          {owed.map((o) => {
            const text = personalMessage({ name: o.name, month: now, current: null, previousDebts: o.debts });
            return (
              <li key={o.personId} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{o.name}</p>
                  <p className="text-xs text-slate-500">{o.debts.length === 1 ? monthLabel(o.debts[0]!.month) : debtFrom(o.debts, now).replace(/^de /, '').replace('anteriores', 'em falta')}</p>
                  <NoteLine note={latestNote(o.debts)} />
                </div>
                {o.phone && text && (
                  <a
                    href={whatsappLink(text, o.phone)}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Enviar lembrete a ${o.name} no WhatsApp`}
                    className="grid size-10 shrink-0 place-items-center rounded-full text-emerald-400 active:bg-slate-800"
                  >
                    <MessageCircle size={20} />
                  </a>
                )}
                <span className="font-semibold text-rose-300 tabular-nums">{formatEuros(o.owedCents)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
