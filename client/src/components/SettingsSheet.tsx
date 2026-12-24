import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { api, monthLabel, type MonthDetail } from '../api.ts';
import { formatEuros, memberShareCents, type PricingMode } from '../../../shared/pricing.ts';
import { Button, Field, MoneyInput, Segmented, Sheet, useToast } from './ui.tsx';
import { useMonthMutation } from './MonthView.tsx';

export function SettingsSheet({ open, data, onClose, onDeleted }: { open: boolean; data: MonthDetail; onClose: () => void; onDeleted: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title={`Preços · ${monthLabel(data.month)}`}>
      {/* remount the form each time it opens so it starts from the saved values */}
      {open && <SettingsForm data={data} onClose={onClose} onDeleted={onDeleted} />}
    </Sheet>
  );
}

function SettingsForm({ data, onClose, onDeleted }: { data: MonthDetail; onClose: () => void; onDeleted: () => void }) {
  const { month, settings, summary } = data;
  const qc = useQueryClient();
  const toast = useToast();
  const [mode, setMode] = useState<PricingMode>(settings.pricingMode);
  const [fee, setFee] = useState<number | null>(settings.memberFeeCents);
  const [total, setTotal] = useState<number | null>(settings.totalCents);
  const [session, setSession] = useState<number | null>(settings.sessionPriceCents);
  const save = useMonthMutation(month, () =>
    api.updateMonth(month, { pricingMode: mode, memberFeeCents: fee ?? 0, totalCents: total ?? 0, sessionPriceCents: session ?? 0 }),
  );
  const del = useMutation({
    mutationFn: () => api.deleteMonth(month),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ['month', month] });
      qc.invalidateQueries({ queryKey: ['months'] });
      qc.invalidateQueries({ queryKey: ['summary'] });
      qc.invalidateQueries({ queryKey: ['history'] });
      onClose();
      onDeleted();
      toast('Mês apagado');
    },
    onError: (e) => toast(e.message, 'error'),
  });

  const preview = memberShareCents({ pricingMode: mode, memberFeeCents: fee ?? 0, totalCents: total ?? 0, sessionPriceCents: 0 }, summary.memberCount);
  const valid = (mode === 'fixed' ? fee != null : total != null) && session != null;

  return (
    <form
      className="space-y-5 pb-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save.mutate(undefined, { onSuccess: onClose });
      }}
    >
      <Segmented<PricingMode>
        value={mode}
        onChange={setMode}
        options={[
          ['fixed', 'Quota fixa'],
          ['total', 'Total a dividir'],
        ]}
      />
      {mode === 'fixed' ? (
        <Field label="Quota por membro permanente">
          <MoneyInput cents={fee} onChange={setFee} />
        </Field>
      ) : (
        <Field
          label="Total do mês (ex.: aluguer do pavilhão)"
          hint={
            summary.memberCount === 0
              ? 'Ainda não há membros permanentes neste mês.'
              : `Dividido por ${summary.memberCount} ${summary.memberCount === 1 ? 'membro' : 'membros'} = ${preview == null ? '—' : formatEuros(preview)} cada (arredondado para cima ao cêntimo).`
          }
        >
          <MoneyInput cents={total} onChange={setTotal} />
        </Field>
      )}
      <Field label="Preço por sessão (extras)">
        <MoneyInput cents={session} onChange={setSession} />
      </Field>
      <p className="text-xs text-slate-500">Valores ajustados à mão em pessoas específicas não mudam. Os próximos meses criados copiam estes preços.</p>
      <Button type="submit" className="w-full" disabled={!valid || save.isPending}>
        Guardar
      </Button>
      <Button
        type="button"
        variant="danger"
        className="w-full"
        disabled={del.isPending}
        onClick={() => {
          if (confirm(`Apagar ${monthLabel(month)} e todos os pagamentos registados neste mês?`)) del.mutate();
        }}
      >
        <Trash2 size={18} /> Apagar mês
      </Button>
    </form>
  );
}
