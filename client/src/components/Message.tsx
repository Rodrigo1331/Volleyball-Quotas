import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Copy, MessageCircle, Phone } from 'lucide-react';
import { api, copyText } from '../api.ts';
import { personalMessage, type Owed } from '../message.ts';
import { formatPhone, normalizePhone, whatsappLink } from '../../../shared/phone.ts';
import { Button, cx, inputClass, useToast } from './ui.tsx';

/** Saves (or clears) a person's phone number and refreshes everything that shows it. */
export function useSavePhone(personId: number) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (phone: string) => api.updatePerson(personId, { phone }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['people'] });
      qc.invalidateQueries({ queryKey: ['month'] });
    },
    onError: (e) => toast(e.message, 'error'),
  });
}

/** Phone input that accepts "912 345 678" or "+44 …"; shows whether it's valid. */
export function PhoneInput({ value, onChange, autoFocus, onEnter }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; onEnter?: () => void }) {
  const invalid = value.trim() !== '' && normalizePhone(value) == null;
  return (
    <input
      className={cx(inputClass, invalid && 'border-rose-500')}
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      autoFocus={autoFocus}
      placeholder="Telemóvel (opcional)"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={
        onEnter &&
        ((e) => {
          if (e.key === 'Enter') {
            e.preventDefault(); // don't submit a surrounding form
            onEnter();
          }
        })
      }
    />
  );
}

/**
 * Ready-made reminder for one person. With a number it opens their WhatsApp chat with the text typed
 * in; without one, WhatsApp asks who to send it to. The text can be edited first.
 */
export function MessagePanel({ personId, phone, owed }: { personId: number; phone: string | null; owed: Owed }) {
  const toast = useToast();
  const initial = personalMessage(owed);
  // follows the amounts until the user edits the text
  const [edited, setEdited] = useState<string | null>(null);
  const text = edited ?? initial ?? '';
  const [adding, setAdding] = useState(false);
  const [number, setNumber] = useState('');
  const save = useSavePhone(personId);
  if (!initial) return null;
  const saveNumber = () => {
    if (normalizePhone(number)) save.mutate(number, { onSuccess: () => toast('Número guardado') });
  };

  return (
    <div className="space-y-3 rounded-2xl bg-slate-950 p-4">
      <p className="flex items-center gap-2 text-sm font-medium text-slate-300">
        <MessageCircle size={16} className="text-emerald-400" /> Mensagem para {owed.name}
      </p>
      <textarea
        className={cx(inputClass, 'resize-none py-3 text-sm leading-relaxed')}
        rows={Math.max(3, text.split('\n').length + 1)}
        value={text}
        onChange={(e) => setEdited(e.target.value)}
        aria-label="Mensagem"
      />
      <div className="grid grid-cols-[1fr_auto] gap-2">
        <a
          href={whatsappLink(text, phone)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 text-sm font-medium text-slate-950 active:scale-[.98]"
        >
          <MessageCircle size={18} /> {phone ? 'Abrir conversa no WhatsApp' : 'Enviar no WhatsApp'}
        </a>
        <Button
          type="button"
          variant="soft"
          className="px-3"
          aria-label="Copiar mensagem"
          onClick={async () => toast((await copyText(text)) ? 'Mensagem copiada' : 'Não foi possível copiar')}
        >
          <Copy size={18} />
        </Button>
      </div>

      {phone ? (
        <p className="flex items-center gap-1.5 text-xs text-slate-500">
          <Phone size={12} /> {formatPhone(phone)}
        </p>
      ) : adding ? (
        // not a <form>: this panel sits inside the person sheet's own form
        <div className="flex gap-2">
          <PhoneInput value={number} onChange={setNumber} autoFocus onEnter={saveNumber} />
          <Button type="button" variant="soft" disabled={!normalizePhone(number) || save.isPending} onClick={saveNumber}>
            Guardar número
          </Button>
        </div>
      ) : (
        <p className="text-xs text-slate-500">
          Sem número: o WhatsApp pede para escolher o contacto.{' '}
          <button type="button" className="text-amber-300" onClick={() => setAdding(true)}>
            Adicionar número
          </button>
        </p>
      )}
    </div>
  );
}
