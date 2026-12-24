import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, ChevronRight, UserPlus } from 'lucide-react';
import { api, monthLabel, type Person } from '../api.ts';
import { formatEuros, type PersonType } from '../../../shared/pricing.ts';
import { Button, Field, NoteLine, Segmented, Sheet, cx, inputClass, useToast } from './ui.tsx';
import { PhoneInput, useSavePhone } from './Message.tsx';
import { formatPhone, normalizePhone } from '../../../shared/phone.ts';

export function PeopleView() {
  const people = useQuery({ queryKey: ['people'], queryFn: api.people });
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [showArchived, setShowArchived] = useState(false);

  const list = people.data ?? [];
  const active = list.filter((p) => !p.archived);
  const archived = list.filter((p) => p.archived);
  const groups: [string, Person[]][] = [
    ['Membros permanentes', active.filter((p) => p.defaultType === 'member')],
    ['Extras', active.filter((p) => p.defaultType === 'extra')],
  ];
  const open = list.find((p) => p.id === openId);

  return (
    <>
      <header className="pt-safe sticky top-0 z-20 bg-slate-950/90 backdrop-blur">
        <div className="flex items-center justify-between px-4 py-3">
          <h1 className="text-lg font-semibold">Pessoas</h1>
          <Button className="min-h-10 px-3 text-sm" onClick={() => setAdding(true)}>
            <UserPlus size={16} /> Nova
          </Button>
        </div>
      </header>
      <main className="space-y-5 px-4 pb-28">
        {people.isSuccess && list.length === 0 && (
          <p className="rounded-2xl border border-dashed border-slate-700 p-6 text-center text-slate-400">
            Ainda não há ninguém. Começa por adicionar os membros permanentes.
          </p>
        )}
        {groups.map(([title, g]) => (
          <PeopleList key={title} title={title} people={g} onOpen={setOpenId} />
        ))}
        {archived.length > 0 && (
          <div>
            <button className="px-1 text-sm text-slate-500" onClick={() => setShowArchived(!showArchived)}>
              {showArchived ? 'Esconder' : 'Mostrar'} arquivados ({archived.length})
            </button>
            {showArchived && (
              <div className="mt-2">
                <PeopleList title="" people={archived} onOpen={setOpenId} />
              </div>
            )}
          </div>
        )}
      </main>
      <Sheet open={adding} onClose={() => setAdding(false)} title="Nova pessoa">
        {adding && <NewPerson onDone={() => setAdding(false)} />}
      </Sheet>
      <Sheet open={!!open} onClose={() => setOpenId(null)} title={open?.name ?? ''}>
        {open && <PersonDetail key={open.id} person={open} />}
      </Sheet>
    </>
  );
}

function PeopleList({ title, people, onOpen }: { title: string; people: Person[]; onOpen: (id: number) => void }) {
  if (people.length === 0) return null;
  return (
    <section>
      {title && (
        <h2 className="mb-2 px-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">
          {title} · {people.length}
        </h2>
      )}
      <ul className="divide-y divide-slate-800 overflow-hidden rounded-2xl bg-slate-900">
        {people.map((p) => (
          <li key={p.id}>
            <button onClick={() => onOpen(p.id)} className="flex min-h-13 w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-800">
              <span className={cx('flex-1 truncate font-medium', p.archived && 'text-slate-500')}>{p.name}</span>
              {p.phone && <span className="text-xs text-slate-500 tabular-nums">{formatPhone(p.phone)}</span>}
              <ChevronRight size={18} className="text-slate-600" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function NewPerson({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [type, setType] = useState<PersonType>('member');
  const [phone, setPhone] = useState('');
  const phoneOk = phone.trim() === '' || normalizePhone(phone) != null;
  const create = useMutation({
    mutationFn: () => api.createPerson(name.trim(), type, phone),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ['people'] });
      toast(`${p.name} adicionado`);
      onDone();
    },
    onError: (e) => toast(e.message, 'error'),
  });
  return (
    <form
      className="space-y-4 pb-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() && phoneOk) create.mutate();
      }}
    >
      <input className={inputClass} placeholder="Nome" autoFocus autoCapitalize="words" value={name} onChange={(e) => setName(e.target.value)} />
      <PhoneInput value={phone} onChange={setPhone} onPickName={(n) => setName((cur) => cur.trim() || n)} />
      <Segmented<PersonType>
        value={type}
        onChange={setType}
        options={[
          ['member', 'Membro permanente'],
          ['extra', 'Extra'],
        ]}
      />
      <p className="text-xs text-slate-500">
        {type === 'member'
          ? 'Os membros permanentes entram automaticamente em cada mês novo. Para incluir já num mês existente, usa "Adicionar pessoa ao mês".'
          : 'Os extras são adicionados ao mês só quando vão jogar e pagam por sessão.'}
      </p>
      <Button type="submit" className="w-full" disabled={!name.trim() || !phoneOk || create.isPending}>
        Adicionar
      </Button>
    </form>
  );
}

function PersonDetail({ person }: { person: Person }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(person.name);
  const history = useQuery({ queryKey: ['history', person.id], queryFn: () => api.history(person.id) });
  const update = useMutation({
    mutationFn: (patch: Partial<Pick<Person, 'name' | 'defaultType' | 'archived'>>) => api.updatePerson(person.id, patch),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['people'] });
      qc.invalidateQueries({ queryKey: ['month'] });
      qc.invalidateQueries({ queryKey: ['history', person.id] });
      qc.invalidateQueries({ queryKey: ['summary'] });
    },
    onError: (e) => toast(e.message, 'error'),
  });

  return (
    <div className="space-y-5 pb-2">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim() && name.trim() !== person.name) update.mutate({ name: name.trim() }, { onSuccess: () => toast('Nome alterado') });
        }}
      >
        <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} aria-label="Nome" />
        {name.trim() !== person.name && (
          <Button type="submit" disabled={!name.trim()}>
            OK
          </Button>
        )}
      </form>
      <PhoneField personId={person.id} phone={person.phone} />
      <Field label="Tipo por defeito" hint="Só afeta os meses criados a partir de agora.">
        <Segmented<PersonType>
          value={person.defaultType}
          onChange={(t) => update.mutate({ defaultType: t })}
          options={[
            ['member', 'Membro permanente'],
            ['extra', 'Extra'],
          ]}
        />
      </Field>

      <section>
        <div className="mb-2 flex items-baseline justify-between">
          <h3 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Histórico</h3>
          {history.data && history.data.owedCents > 0 && (
            <span className="text-sm text-rose-300">Deve {formatEuros(history.data.owedCents)}</span>
          )}
        </div>
        {history.data?.history.length === 0 && <p className="text-sm text-slate-500">Ainda não participou em nenhum mês.</p>}
        <ul className="divide-y divide-slate-800 overflow-hidden rounded-2xl bg-slate-950">
          {history.data?.history.map((h) => (
            <li key={h.month} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <div className="flex-1">
                <p>{monthLabel(h.month)}</p>
                <p className="text-xs text-slate-500">{h.type === 'member' ? 'Membro' : `Extra · ${h.sessions} ${h.sessions === 1 ? 'sessão' : 'sessões'}`}</p>
                <NoteLine note={h.note} full />
              </div>
              <span className="tabular-nums">{formatEuros(h.dueCents)}</span>
              <span className={cx('w-20 text-right text-xs font-medium', h.paid ? 'text-emerald-300' : 'text-rose-300')}>{h.paid ? 'Pago' : 'Por pagar'}</span>
            </li>
          ))}
        </ul>
      </section>

      <Button
        variant={person.archived ? 'soft' : 'danger'}
        className="w-full"
        onClick={() =>
          update.mutate({ archived: !person.archived }, { onSuccess: () => toast(person.archived ? 'Pessoa reativada' : 'Pessoa arquivada') })
        }
      >
        {person.archived ? <ArchiveRestore size={18} /> : <Archive size={18} />}
        {person.archived ? 'Reativar' : 'Arquivar (deixou de jogar)'}
      </Button>
      {!person.archived && <p className="-mt-3 text-center text-xs text-slate-500">Arquivar mantém o histórico mas deixa de aparecer nos meses novos.</p>}
    </div>
  );
}

function PhoneField({ personId, phone }: { personId: number; phone: string | null }) {
  const toast = useToast();
  const [value, setValue] = useState(phone ? formatPhone(phone) : '');
  const save = useSavePhone(personId);
  const normalized = value.trim() === '' ? null : normalizePhone(value);
  const changed = normalized !== phone && (value.trim() === '' || normalized != null);
  return (
    <Field label="Telemóvel (opcional)" hint="Para abrir a conversa no WhatsApp com a mensagem já escrita. Sem indicativo assume +351.">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) save.mutate(value, { onSuccess: () => toast(normalized ? 'Número guardado' : 'Número removido') });
        }}
      >
        <PhoneInput value={value} onChange={setValue} />
        {changed && (
          <Button type="submit" disabled={save.isPending}>
            OK
          </Button>
        )}
      </form>
    </Field>
  );
}
