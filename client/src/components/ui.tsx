import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, StickyNote, X } from 'lucide-react';
import { centsToInput, parseEuros } from '../../../shared/pricing.ts';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

// ---------------------------------------------------------------- bottom sheet

// When we remove our own history entry (sheet closed by a button), the resulting popstate must not
// close whatever is open next.
let ignoredPops = 0;
window.addEventListener('popstate', (e) => {
  if (ignoredPops > 0) {
    ignoredPops--;
    e.stopImmediatePropagation();
  }
}, true);

/**
 * While `open`, adds a history entry so the phone's back button calls `onClose` instead of leaving
 * the app. Closing any other way removes that entry again.
 */
export function useBackToClose(open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    history.pushState({ ...history.state, overlay: true }, '');
    let poppedByBack = false;
    const onPop = () => {
      poppedByBack = true;
      close.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (!poppedByBack && history.state?.overlay) {
        ignoredPops++;
        history.back();
      }
    };
  }, [open]);
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useBackToClose(open, onClose);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="pb-safe relative max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border-t border-slate-700 bg-slate-900 px-5 pt-3">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-700" />
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="truncate text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="-mr-2 rounded-full p-2 text-slate-400 active:bg-slate-800" aria-label="Fechar">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- buttons & inputs

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' | 'soft' };
export function Button({ variant = 'primary', className, ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      className={cx(
        'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 font-medium transition active:scale-[.98] disabled:opacity-40',
        variant === 'primary' && 'bg-amber-400 text-slate-950',
        variant === 'soft' && 'bg-slate-800 text-slate-100',
        variant === 'ghost' && 'text-slate-300 active:bg-slate-800',
        variant === 'danger' && 'bg-rose-500/15 text-rose-300',
        className,
      )}
    />
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="grid rounded-xl bg-slate-800 p-1" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={cx('min-h-10 rounded-lg text-sm font-medium', v === value ? 'bg-slate-600 text-white shadow' : 'text-slate-400')}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm text-slate-400">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 text-base outline-none focus:border-amber-400';

/** Euro amount input that reports cents (or null when the text isn't a valid amount). */
export function MoneyInput({ cents, onChange, placeholder, autoFocus }: { cents: number | null; onChange: (c: number | null, text: string) => void; placeholder?: string; autoFocus?: boolean }) {
  const [text, setText] = useState(cents == null ? '' : centsToInput(cents));
  const invalid = text.trim() !== '' && parseEuros(text) == null;
  return (
    <div className="relative">
      <input
        className={cx(inputClass, 'pr-10', invalid && 'border-rose-500')}
        inputMode="decimal"
        autoFocus={autoFocus}
        placeholder={placeholder ?? '0,00'}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value.trim() === '' ? null : parseEuros(e.target.value), e.target.value);
        }}
      />
      <span className="pointer-events-none absolute top-1/2 right-4 -translate-y-1/2 text-slate-500">€</span>
    </div>
  );
}

export function PaidToggle({ paid, onToggle, disabled }: { paid: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      disabled={disabled}
      aria-label={paid ? 'Marcar como por pagar' : 'Marcar como pago'}
      aria-pressed={paid}
      className={cx(
        'grid size-11 shrink-0 place-items-center rounded-full border-2 transition active:scale-90',
        paid ? 'border-emerald-400 bg-emerald-400 text-slate-950' : 'border-slate-600 text-transparent',
      )}
    >
      <Check size={22} strokeWidth={3} />
    </button>
  );
}

// ---------------------------------------------------------------- toast

const ToastCtx = createContext<(msg: string, kind?: 'ok' | 'error') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ msg: string; kind: 'ok' | 'error'; id: number } | null>(null);
  const show = useCallback((msg: string, kind: 'ok' | 'error' = 'ok') => setToast({ msg, kind, id: Date.now() }), []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), Math.max(2600, toast.msg.length * 70));
    return () => clearTimeout(t);
  }, [toast]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {toast && (
        <div className="pt-safe pointer-events-none fixed inset-x-0 top-3 z-50 flex justify-center px-4">
          <div
            key={toast.id}
            className={cx('rounded-full px-4 py-2.5 text-sm font-medium shadow-lg', toast.kind === 'ok' ? 'bg-slate-100 text-slate-900' : 'bg-rose-500 text-white')}
          >
            {toast.msg}
          </div>
        </div>
      )}
    </ToastCtx.Provider>
  );
}

/** One-line private note under a name (cut short; the full text is in the person's sheet). */
export function NoteLine({ note, full }: { note: string | null | undefined; full?: boolean }) {
  if (!note) return null;
  return (
    <p className="flex min-w-0 items-start gap-1 text-xs text-sky-200/80 italic">
      <StickyNote size={12} className="mt-0.5 shrink-0" />
      <span className={full ? 'break-words' : 'truncate'}>{note}</span>
    </p>
  );
}
