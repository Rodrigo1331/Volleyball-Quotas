import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, History } from 'lucide-react';
import { api, monthLabel, sumDebts, type Debt, type Debtor } from '../api.ts';
import { formatEuros } from '../../../shared/pricing.ts';
import { Button, NoteLine, Sheet, useToast } from './ui.tsx';
import { MessagePanel } from './Message.tsx';

/** Marks every unpaid month before `month` as paid for one person. */
export function useSettle(month: string) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (personId: number) => api.settle(personId, month),
    onSuccess: () => {
      // older months changed too, so refresh every cached month
      qc.invalidateQueries({ queryKey: ['month'] });
      qc.invalidateQueries({ queryKey: ['months'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      qc.invalidateQueries({ queryKey: ['history'] });
      toast('Dívida anterior marcada como paga');
    },
    onError: (e) => toast(e.message, 'error'),
  });
}

/** List of earlier unpaid months with a button to mark them all as paid. */
export function PreviousDebts({ personId, month, debts, onSettled }: { personId: number; month: string; debts: Debt[]; onSettled?: () => void }) {
  const settle = useSettle(month);
  if (debts.length === 0) return null;
  return (
    <div className="rounded-2xl border border-rose-400/20 bg-rose-400/5 p-4">
      <p className="mb-2 flex items-center gap-2 text-sm font-medium text-rose-200">
        <History size={16} /> Em dívida de meses anteriores
      </p>
      <ul className="space-y-1 text-sm">
        {debts.map((d) => (
          <li key={d.month} className="text-slate-300">
            <div className="flex justify-between">
              <span>{monthLabel(d.month)}</span>
              <span className="tabular-nums">{formatEuros(d.dueCents)}</span>
            </div>
            <NoteLine note={d.note} full />
          </li>
        ))}
        {debts.length > 1 && (
          <li className="flex justify-between border-t border-rose-400/20 pt-1 font-semibold text-rose-200">
            <span>Total</span>
            <span className="tabular-nums">{formatEuros(sumDebts(debts))}</span>
          </li>
        )}
      </ul>
      <Button
        type="button"
        variant="soft"
        className="mt-3 w-full text-sm"
        disabled={settle.isPending}
        onClick={() => settle.mutate(personId, { onSuccess: onSettled })}
      >
        <CheckCheck size={18} /> {debts.length === 1 ? `Pagou ${monthLabel(debts[0]!.month).toLowerCase()}` : 'Pagou tudo o que devia'}
      </Button>
    </div>
  );
}

/** Sheet for someone who owes from earlier months but isn't in this month. */
export function DebtorSheet({ debtor, month, onClose }: { debtor: Debtor; month: string; onClose: () => void }) {
  return (
    <Sheet open onClose={onClose} title={debtor.name}>
      <div className="space-y-3 pb-2">
        <p className="text-sm text-slate-400">Não está em {monthLabel(month).toLowerCase()}, mas ainda deve de meses anteriores.</p>
        <PreviousDebts personId={debtor.personId} month={month} debts={debtor.debts} onSettled={onClose} />
        <MessagePanel personId={debtor.personId} phone={debtor.phone} owed={{ name: debtor.name, month, current: null, previousDebts: debtor.debts }} />
      </div>
    </Sheet>
  );
}
