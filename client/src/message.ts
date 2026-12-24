import { shortMonth, sumDebts, type Debt } from './api.ts';
import { formatEuros } from '../../shared/pricing.ts';

/** What one person owes this month (null if nothing) plus older debts. */
export interface Owed {
  name: string;
  month: string;
  current: { dueCents: number; type: 'member' | 'extra'; sessions: number } | null;
  previousDebts: Debt[];
}

const sessionsText = (n: number) => `${n} ${n === 1 ? 'sessão' : 'sessões'}`;

/** Friendly personal reminder in Portuguese, or null when the person owes nothing. */
export function personalMessage({ name, month, current, previousDebts }: Owed): string | null {
  const owesNow = current != null && current.dueCents > 0;
  if (!owesNow && previousDebts.length === 0) return null;
  const lines = [`Olá ${name}! 🏐`];
  const thisMonth = shortMonth(month, month);

  if (owesNow) {
    const extra = current.type === 'extra' ? ` (${sessionsText(current.sessions)})` : '';
    lines.push(`Falta pagar o voleibol de ${thisMonth}${extra}: ${formatEuros(current.dueCents)}.`);
  }
  if (previousDebts.length > 0) {
    const list = previousDebts.map((d) => `${shortMonth(d.month, month)} – ${formatEuros(d.dueCents)}`).join(', ');
    if (owesNow) lines.push(`Também ficou por pagar: ${list}.`);
    else if (previousDebts.length === 1)
      lines.push(`Ficou por pagar o voleibol de ${shortMonth(previousDebts[0]!.month, month)}: ${formatEuros(previousDebts[0]!.dueCents)}.`);
    else lines.push(`Ficou por pagar o voleibol de: ${list}.`);
  }
  const total = (owesNow ? current.dueCents : 0) + sumDebts(previousDebts);
  if (owesNow ? previousDebts.length > 0 : previousDebts.length > 1) lines.push(`Total: ${formatEuros(total)}.`);
  lines.push('Obrigado!');
  return lines.join('\n');
}
