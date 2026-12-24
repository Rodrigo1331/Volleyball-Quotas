import { useState } from 'react';
import { Minus, Plus, RotateCcw, UserMinus } from 'lucide-react';
import { api, monthLabel, type Entry, type MonthDetail } from '../api.ts';
import { automaticDueCents, formatEuros, memberShareCents, type PersonType } from '../../../shared/pricing.ts';
import { Button, Field, MoneyInput, Segmented, Sheet, cx, inputClass } from './ui.tsx';
import { useMonthMutation } from './MonthView.tsx';
import { PreviousDebts } from './Debts.tsx';
import { MessagePanel } from './Message.tsx';

export function EntrySheet({ entry, data, onClose }: { entry: Entry; data: MonthDetail; onClose: () => void }) {
  const { month, settings, summary } = data;
  const [type, setType] = useState<PersonType>(entry.type);
  const [sessions, setSessions] = useState(entry.sessions);
  const [custom, setCustom] = useState(entry.overrideCents != null);
  const [override, setOverride] = useState<number | null>(entry.overrideCents);
  const [paid, setPaid] = useState(entry.paid);
  const [note, setNote] = useState(entry.note ?? '');

  // the member share depends on how many members there are, which changes if this person switches type
  const memberDelta = (type === 'member' ? 1 : 0) - (entry.type === 'member' ? 1 : 0);
  const share = memberShareCents(settings, summary.memberCount + memberDelta);
  const automatic = automaticDueCents({ type, sessions }, share, settings);
  const finalCents = custom ? override : automatic;

  const save = useMonthMutation(month, () =>
    api.updateEntry(month, entry.personId, { type, sessions, overrideCents: custom ? override : null, paid, note }),
  );
  const remove = useMonthMutation(month, () => api.removeEntry(month, entry.personId));

  return (
    <Sheet open onClose={onClose} title={entry.name}>
      <form
        className="space-y-5 pb-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!custom || override != null) save.mutate(undefined, { onSuccess: onClose });
        }}
      >
        <Segmented<PersonType>
          value={type}
          onChange={(t) => {
            setType(t);
            if (t === 'extra' && sessions === 0) setSessions(1);
          }}
          options={[
            ['member', 'Membro permanente'],
            ['extra', 'Extra'],
          ]}
        />

        {type === 'extra' && (
          <Field label={`Sessões em ${monthLabel(month).toLowerCase()}`}>
            <div className="flex items-center gap-3">
              <Button type="button" variant="soft" className="size-12 px-0" onClick={() => setSessions((s) => Math.max(0, s - 1))} aria-label="Menos uma sessão">
                <Minus size={20} />
              </Button>
              <span className="min-w-12 text-center text-2xl font-semibold tabular-nums">{sessions}</span>
              <Button type="button" variant="soft" className="size-12 px-0" onClick={() => setSessions((s) => Math.min(100, s + 1))} aria-label="Mais uma sessão">
                <Plus size={20} />
              </Button>
              <span className="ml-auto text-sm text-slate-400">× {formatEuros(settings.sessionPriceCents)}</span>
            </div>
          </Field>
        )}

        <div className="rounded-2xl bg-slate-950 p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-slate-400">Valor automático</span>
            <span className={cx('tabular-nums', custom ? 'text-slate-500 line-through' : 'font-semibold')}>{formatEuros(automatic)}</span>
          </div>
          {custom ? (
            <div className="mt-3 space-y-2">
              <MoneyInput cents={override} onChange={setOverride} autoFocus placeholder="Valor a pagar" />
              <button type="button" className="flex items-center gap-1.5 text-sm text-amber-300" onClick={() => setCustom(false)}>
                <RotateCcw size={14} /> Voltar ao valor automático
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="mt-2 text-sm text-amber-300"
              onClick={() => {
                setCustom(true);
                setOverride(automatic);
              }}
            >
              Ajustar valor só para esta pessoa
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setPaid(!paid)}
          className={cx(
            'flex min-h-14 w-full items-center justify-between rounded-2xl px-4 font-medium',
            paid ? 'bg-emerald-400/15 text-emerald-300' : 'bg-slate-800 text-slate-300',
          )}
        >
          <span>{paid ? 'Pago' : 'Por pagar'}</span>
          <span className="tabular-nums">{finalCents == null ? '—' : formatEuros(finalCents)}</span>
        </button>

        <Field label="Nota (só para ti)" hint={note.length > 150 ? `${note.length}/200` : undefined}>
          <textarea
            className={cx(inputClass, 'resize-none py-3 text-sm')}
            rows={2}
            maxLength={200}
            placeholder="Ex.: paga para a semana, pagou em dinheiro ao João…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>

        <PreviousDebts personId={entry.personId} month={month} debts={entry.previousDebts} />

        <MessagePanel
          personId={entry.personId}
          phone={entry.phone}
          owed={{ name: entry.name, month, current: entry.paid ? null : entry, previousDebts: entry.previousDebts }}
        />

        <Button type="submit" className="w-full" disabled={save.isPending || (custom && override == null)}>
          Guardar
        </Button>
        <Button
          type="button"
          variant="danger"
          className="w-full"
          disabled={remove.isPending}
          onClick={() => {
            if (confirm(`Retirar ${entry.name} de ${monthLabel(month)}?`)) remove.mutate(undefined, { onSuccess: onClose });
          }}
        >
          <UserMinus size={18} /> Retirar deste mês
        </Button>
      </form>
    </Sheet>
  );
}
