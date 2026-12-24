import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, ClipboardCopy, History, MessageCircle, Plus, Settings2, TriangleAlert } from 'lucide-react';
import { api, ApiError, copyText, debtFrom, latestNote, monthLabel, shiftMonth, sumDebts, type Debtor, type Entry, type MonthDetail } from '../api.ts';
import { formatEuros } from '../../../shared/pricing.ts';
import { Button, cx, NoteLine, PaidToggle, useToast } from './ui.tsx';
import { SettingsSheet } from './SettingsSheet.tsx';
import { EntrySheet } from './EntrySheet.tsx';
import { AddPeopleSheet } from './AddPeopleSheet.tsx';
import { DebtorSheet } from './Debts.tsx';
import { personalMessage } from '../message.ts';
import { whatsappLink } from '../../../shared/phone.ts';

type Filter = 'all' | 'unpaid' | 'paid';

/** Every write returns the fresh month, so we drop it straight into the cache. */
export function useMonthMutation<V>(month: string, fn: (v: V) => Promise<MonthDetail>) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data) => {
      qc.setQueryData(['month', month], data);
      qc.invalidateQueries({ queryKey: ['months'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      qc.invalidateQueries({ queryKey: ['history'] });
    },
    onError: (e) => toast(e.message, 'error'),
  });
}

export function MonthView({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  const q = useQuery({ queryKey: ['month', month], queryFn: () => api.month(month) });
  const missing = q.error instanceof ApiError && q.error.status === 404;

  return (
    <>
      <header className="pt-safe sticky top-0 z-20 bg-slate-950/90 backdrop-blur">
        <div className="flex items-center justify-between px-2 py-2">
          <button className="rounded-full p-3 active:bg-slate-800" onClick={() => setMonth(shiftMonth(month, -1))} aria-label="Mês anterior">
            <ChevronLeft />
          </button>
          <h1 className="text-lg font-semibold">{monthLabel(month)}</h1>
          <button className="rounded-full p-3 active:bg-slate-800" onClick={() => setMonth(shiftMonth(month, 1))} aria-label="Mês seguinte">
            <ChevronRight />
          </button>
        </div>
      </header>
      {q.isPending ? (
        <p className="p-8 text-center text-slate-500">A carregar…</p>
      ) : missing ? (
        <CreateMonth month={month} />
      ) : q.error ? (
        <p className="p-8 text-center text-rose-300">{q.error.message}</p>
      ) : (
        <MonthBody data={q.data!} onDeleted={() => q.refetch()} />
      )}
    </>
  );
}

function CreateMonth({ month }: { month: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const people = useQuery({ queryKey: ['people'], queryFn: api.people });
  const members = people.data?.filter((p) => !p.archived && p.defaultType === 'member').length ?? 0;
  const create = useMutation({
    mutationFn: () => api.createMonth(month),
    onSuccess: (d) => {
      qc.setQueryData(['month', month], d);
      qc.invalidateQueries({ queryKey: ['months'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
    },
    onError: (e) => toast(e.message, 'error'),
  });
  return (
    <div className="m-4 rounded-2xl border border-dashed border-slate-700 p-6 text-center">
      <p className="text-slate-300">Este mês ainda não foi criado.</p>
      <p className="mt-1 text-sm text-slate-500">
        {members === 0
          ? 'Ainda não há membros permanentes. Podes adicioná-los no separador Pessoas.'
          : `Vai incluir ${members} ${members === 1 ? 'membro permanente' : 'membros permanentes'}. Os preços são copiados do mês anterior.`}
      </p>
      <Button className="mt-5 w-full" onClick={() => create.mutate()} disabled={create.isPending}>
        <Plus size={18} /> Criar {monthLabel(month)}
      </Button>
    </div>
  );
}

function MonthBody({ data, onDeleted }: { data: MonthDetail; onDeleted: () => void }) {
  const { month, settings, summary, entries, otherDebtors, previousDebtCents } = data;
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>('all');
  const [sheet, setSheet] = useState<null | 'settings' | 'add' | number | { debtor: number }>(null);
  const togglePaid = useMonthMutation(month, (e: Entry) => api.updateEntry(month, e.personId, { paid: !e.paid }));

  const owes = (e: Entry) => !e.paid || e.previousDebts.length > 0;
  const shown = entries.filter((e) => filter === 'all' || (filter === 'paid' ? !owes(e) : owes(e)));
  const owingCount = entries.filter(owes).length + otherDebtors.length;
  const members = shown.filter((e) => e.type === 'member');
  const extras = shown.filter((e) => e.type === 'extra');
  const progress = summary.expectedCents > 0 ? summary.collectedCents / summary.expectedCents : 0;
  const selected = typeof sheet === 'number' ? entries.find((e) => e.personId === sheet) : undefined;
  const debtor = typeof sheet === 'object' && sheet ? otherDebtors.find((d) => d.personId === sheet.debtor) : undefined;

  const unpaidText = useMemo(() => {
    const lines: string[] = [];
    for (const e of entries) {
      const owesNow = !e.paid && e.dueCents > 0;
      if (!owesNow && e.previousDebts.length === 0) continue;
      const parts: string[] = [];
      if (owesNow) parts.push(`${formatEuros(e.dueCents)}${e.type === 'extra' ? ` (${e.sessions} ${e.sessions === 1 ? 'sessão' : 'sessões'})` : ''}`);
      if (e.previousDebts.length) parts.push(`${owesNow ? '+ ' : ''}${formatEuros(sumDebts(e.previousDebts))} ${debtFrom(e.previousDebts, month)}`);
      lines.push(`• ${e.name} – ${parts.join(' ')}`);
    }
    for (const d of otherDebtors) lines.push(`• ${d.name} – ${formatEuros(sumDebts(d.debts))} ${debtFrom(d.debts, month)}`);
    if (lines.length === 0) return null;
    return [
      `🏐 Voleibol – ${monthLabel(month)}`,
      'Falta pagar:',
      ...lines,
      '',
      `Total em falta: ${formatEuros(summary.missingCents + previousDebtCents)}`,
    ].join('\n');
  }, [entries, otherDebtors, month, summary.missingCents, previousDebtCents]);

  return (
    <main className="space-y-4 px-4 pb-28">
      {/* pricing */}
      <button onClick={() => setSheet('settings')} className="flex w-full items-center gap-3 rounded-2xl bg-slate-900 p-4 text-left active:bg-slate-800">
        <div className="min-w-0 flex-1">
          <p className="text-xs tracking-wide text-slate-500 uppercase">{settings.pricingMode === 'total' ? 'Total do mês a dividir' : 'Quota fixa'}</p>
          <p className="mt-0.5 font-medium">
            {settings.pricingMode === 'total' ? (
              <>
                {formatEuros(settings.totalCents)} ÷ {summary.memberCount} ={' '}
                <span className="text-amber-300">{summary.memberShareCents == null ? '—' : formatEuros(summary.memberShareCents)}</span>
              </>
            ) : (
              <span className="text-amber-300">{formatEuros(settings.memberFeeCents)}</span>
            )}
            <span className="text-slate-400"> / membro</span>
          </p>
          <p className="text-sm text-slate-400">Extras: {formatEuros(settings.sessionPriceCents)} / sessão</p>
        </div>
        <Settings2 className="shrink-0 text-slate-500" size={20} />
      </button>

      {summary.shortfallCents != null && summary.shortfallCents !== 0 && (
        <div className="flex gap-3 rounded-2xl bg-amber-400/10 p-3 text-sm text-amber-200">
          <TriangleAlert size={18} className="mt-0.5 shrink-0" />
          <p>
            {summary.shortfallCents > 0
              ? `Com os valores ajustados, os membros pagam menos ${formatEuros(summary.shortfallCents)} do que o total do mês.`
              : `Com os arredondamentos e ajustes, os membros pagam mais ${formatEuros(-summary.shortfallCents)} do que o total do mês.`}
          </p>
        </div>
      )}

      {/* totals */}
      <div className="rounded-2xl bg-slate-900 p-4">
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat label="Recebido" value={formatEuros(summary.collectedCents)} className="text-emerald-300" />
          <Stat label="Em falta" value={formatEuros(summary.missingCents)} className="text-rose-300" />
          <Stat label="Esperado" value={formatEuros(summary.expectedCents)} />
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-800">
          <div className="h-full rounded-full bg-emerald-400 transition-all" style={{ width: `${Math.min(100, progress * 100)}%` }} />
        </div>
        <p className="mt-2 text-center text-xs text-slate-500">
          {summary.paidCount} de {summary.paidCount + summary.unpaidCount} pagaram
        </p>
        {previousDebtCents > 0 && (
          <p className="mt-2 flex items-center justify-center gap-1.5 border-t border-slate-800 pt-2 text-sm text-rose-300">
            <History size={14} /> Dívidas de meses anteriores: <span className="font-semibold tabular-nums">{formatEuros(previousDebtCents)}</span>
          </p>
        )}
      </div>

      {/* filter */}
      <div className="flex gap-2">
        {(
          [
            ['all', `Todos ${entries.length}`],
            ['unpaid', `Por pagar ${owingCount}`],
            ['paid', `Pagos ${entries.length - entries.filter(owes).length}`],
          ] as [Filter, string][]
        ).map(([v, label]) => (
          <button
            key={v}
            onClick={() => setFilter(v)}
            className={cx('min-h-9 rounded-full px-3.5 text-sm font-medium', filter === v ? 'bg-slate-100 text-slate-900' : 'bg-slate-900 text-slate-400')}
          >
            {label}
          </button>
        ))}
      </div>

      <Section title="Membros" count={members.length}>
        {members.map((e) => (
          <Row key={e.personId} e={e} month={month} onOpen={() => setSheet(e.personId)} onToggle={() => togglePaid.mutate(e)} />
        ))}
      </Section>
      <Section title="Extras" count={extras.length}>
        {extras.map((e) => (
          <Row key={e.personId} e={e} month={month} onOpen={() => setSheet(e.personId)} onToggle={() => togglePaid.mutate(e)} />
        ))}
      </Section>
      {filter !== 'paid' && (
        <Section title="Dívidas anteriores" count={otherDebtors.length}>
          {otherDebtors.map((d) => (
            <DebtorRow key={d.personId} d={d} month={month} onOpen={() => setSheet({ debtor: d.personId })} />
          ))}
        </Section>
      )}
      {shown.length === 0 && entries.length > 0 && <p className="text-center text-sm text-slate-500">Ninguém nesta lista.</p>}

      <div className="grid gap-2">
        <Button variant="soft" onClick={() => setSheet('add')}>
          <Plus size={18} /> Adicionar pessoa ao mês
        </Button>
        <Button
          variant="ghost"
          disabled={!unpaidText}
          onClick={async () => toast((await copyText(unpaidText!)) ? 'Lista copiada — cola no WhatsApp' : 'Não foi possível copiar', 'ok')}
        >
          <ClipboardCopy size={18} /> Copiar lista de quem falta pagar
        </Button>
      </div>

      <SettingsSheet open={sheet === 'settings'} data={data} onClose={() => setSheet(null)} onDeleted={onDeleted} />
      <AddPeopleSheet open={sheet === 'add'} data={data} onClose={() => setSheet(null)} />
      {debtor && <DebtorSheet key={debtor.personId} debtor={debtor} month={month} onClose={() => setSheet(null)} />}
      {selected && <EntrySheet key={selected.personId} entry={selected} data={data} onClose={() => setSheet(null)} />}
    </main>
  );
}

function Stat({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <p className={cx('mt-0.5 font-semibold tabular-nums', className)}>{value}</p>
    </div>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  if (count === 0) return null;
  return (
    <section>
      <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">
        {title} · {count}
      </h2>
      <ul className="divide-y divide-slate-800 overflow-hidden rounded-2xl bg-slate-900">{children}</ul>
    </section>
  );
}

function Row({ e, month, onOpen, onToggle }: { e: Entry; month: string; onOpen: () => void; onToggle: () => void }) {
  const adjusted = e.overrideCents != null;
  return (
    <li onClick={onOpen} className="flex cursor-pointer items-center gap-3 px-4 py-2.5 active:bg-slate-800">
      <div className="min-w-0 flex-1">
        <p className={cx('truncate font-medium', e.paid && 'text-slate-400')}>{e.name}</p>
        <NoteLine note={e.note} />
        {e.previousDebts.length > 0 && (
          <p className="text-xs font-medium text-rose-300">
            + {formatEuros(sumDebts(e.previousDebts))} {debtFrom(e.previousDebts, month)}
          </p>
        )}
        <p className="text-xs text-slate-500">
          {e.type === 'extra' && `${e.sessions} ${e.sessions === 1 ? 'sessão' : 'sessões'}`}
          {e.type === 'extra' && adjusted && ' · '}
          {adjusted && <span className="text-amber-300/80">valor ajustado</span>}
          {e.paid && e.paidAt && (e.type === 'extra' || adjusted ? ' · ' : '') + `pago a ${new Date(e.paidAt).toLocaleDateString('pt-PT', { day: 'numeric', month: 'short' })}`}
        </p>
      </div>
      <WhatsAppQuick phone={e.phone} text={personalMessage({ name: e.name, month, current: e.paid ? null : e, previousDebts: e.previousDebts })} />
      <span className={cx('font-semibold tabular-nums', e.paid ? 'text-emerald-300' : 'text-slate-100')}>{formatEuros(e.dueCents)}</span>
      <PaidToggle paid={e.paid} onToggle={onToggle} />
    </li>
  );
}

function DebtorRow({ d, month, onOpen }: { d: Debtor; month: string; onOpen: () => void }) {
  return (
    <li onClick={onOpen} className="flex cursor-pointer items-center gap-3 px-4 py-3 active:bg-slate-800">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{d.name}</p>
        <p className="text-xs text-slate-500">Não está neste mês</p>
        <NoteLine note={latestNote(d.debts)} />
      </div>
      <WhatsAppQuick phone={d.phone} text={personalMessage({ name: d.name, month, current: null, previousDebts: d.debts })} />
      <span className="text-right text-sm font-semibold text-rose-300 tabular-nums">
        {formatEuros(sumDebts(d.debts))}
        <span className="block text-xs font-normal text-slate-500">{debtFrom(d.debts, month)}</span>
      </span>
    </li>
  );
}

/** One tap to open the person's WhatsApp chat with the reminder typed in (only when we have their number). */
function WhatsAppQuick({ phone, text }: { phone: string | null; text: string | null }) {
  if (!phone || !text) return null;
  return (
    <a
      href={whatsappLink(text, phone)}
      target="_blank"
      rel="noreferrer"
      onClick={(ev) => ev.stopPropagation()}
      aria-label="Enviar lembrete no WhatsApp"
      className="-mx-1 grid size-10 shrink-0 place-items-center rounded-full text-emerald-400 active:bg-slate-800"
    >
      <MessageCircle size={20} />
    </a>
  );
}
