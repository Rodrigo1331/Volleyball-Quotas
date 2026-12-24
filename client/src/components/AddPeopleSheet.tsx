import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, UserPlus } from 'lucide-react';
import { api, type MonthDetail } from '../api.ts';
import type { PersonType } from '../../../shared/pricing.ts';
import { Button, Segmented, Sheet, inputClass, useToast } from './ui.tsx';
import { useMonthMutation } from './MonthView.tsx';

export function AddPeopleSheet({ open, data, onClose }: { open: boolean; data: MonthDetail; onClose: () => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Adicionar ao mês">
      {open && <AddPeople data={data} />}
    </Sheet>
  );
}

function AddPeople({ data }: { data: MonthDetail }) {
  const { month, entries } = data;
  const qc = useQueryClient();
  const toast = useToast();
  const people = useQuery({ queryKey: ['people'], queryFn: api.people });
  const [name, setName] = useState('');
  const [type, setType] = useState<PersonType>('extra');
  const add = useMonthMutation(month, (v: { personId: number; type?: PersonType }) => api.addEntry(month, v.personId, v.type));

  const inMonth = new Set(entries.map((e) => e.personId));
  const available = (people.data ?? []).filter((p) => !p.archived && !inMonth.has(p.id));
  const extras = available.filter((p) => p.defaultType === 'extra');
  const members = available.filter((p) => p.defaultType === 'member');

  const createAndAdd = async () => {
    const n = name.trim();
    if (!n) return;
    try {
      const p = await api.createPerson(n, type);
      qc.invalidateQueries({ queryKey: ['people'] });
      add.mutate({ personId: p.id, type }, { onSuccess: () => toast(`${n} adicionado`) });
      setName('');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <div className="space-y-5 pb-2">
      {[
        ['Extras', extras],
        ['Membros permanentes', members],
      ].map(([title, list]) =>
        (list as typeof available).length === 0 ? null : (
          <section key={title as string}>
            <h3 className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">{title as string}</h3>
            <div className="flex flex-wrap gap-2">
              {(list as typeof available).map((p) => (
                <button
                  key={p.id}
                  disabled={add.isPending}
                  onClick={() => add.mutate({ personId: p.id }, { onSuccess: () => toast(`${p.name} adicionado`) })}
                  className="flex min-h-10 items-center gap-1.5 rounded-full bg-slate-800 py-1 pr-4 pl-3 text-sm active:bg-slate-700"
                >
                  <Plus size={16} className="text-amber-300" /> {p.name}
                </button>
              ))}
            </div>
          </section>
        ),
      )}
      {available.length === 0 && people.isSuccess && <p className="text-sm text-slate-500">Todas as pessoas já estão neste mês.</p>}

      <section className="space-y-3 border-t border-slate-800 pt-5">
        <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Pessoa nova</h3>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void createAndAdd();
          }}
        >
          <input className={inputClass} placeholder="Nome" value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="words" />
          <Segmented<PersonType>
            value={type}
            onChange={setType}
            options={[
              ['extra', 'Extra'],
              ['member', 'Membro permanente'],
            ]}
          />
          <Button type="submit" variant="soft" className="w-full" disabled={!name.trim() || add.isPending}>
            <UserPlus size={18} /> Criar e adicionar
          </Button>
        </form>
      </section>
    </div>
  );
}
