import writeXlsxFile, { type Cell, type CellObject, type Row } from 'write-excel-file/node';
import type { MonthSummary, PersonType } from '../shared/pricing.ts';

/** What the export needs from each month (a subset of the month detail). */
export interface ExportMonth {
  month: string;
  summary: MonthSummary;
  entries: {
    personId: number;
    name: string;
    type: PersonType;
    sessions: number;
    overrideCents: number | null;
    dueCents: number;
    paid: boolean;
    paidAt: string | null;
  }[];
}

// Notes and phone numbers are deliberately left out: this file is meant to be shareable.

const EUR = '#,##0.00 "€"';
const PCT = '0%';
const HEADER = { fontWeight: 'bold', backgroundColor: '#E2E8F0', borderColor: '#CBD5E1', borderStyle: 'thin' } as const;
const TOTAL = { fontWeight: 'bold', backgroundColor: '#F1F5F9', topBorderColor: '#64748B', topBorderStyle: 'thin' } as const;
const PAID = { backgroundColor: '#D1FAE5' } as const; // light green
const UNPAID = { backgroundColor: '#FEE2E2' } as const; // light red

const monthName = (m: string) => {
  const s = new Date(Number(m.slice(0, 4)), Number(m.slice(5)) - 1, 1).toLocaleDateString('pt-PT', { month: 'long' });
  return s[0]!.toUpperCase() + s.slice(1);
};
const euros = (cents: number): CellObject => ({ value: cents / 100, type: Number, format: EUR });
const header = (labels: string[]): Row => labels.map((value) => ({ value, ...HEADER }));

function summarySheet(year: number, months: ExportMonth[]): Row[] {
  const first = 3; // data starts on row 3 (title, header)
  const last = first + months.length - 1;
  const rows: Row[] = [
    [{ value: `Volleyball Quotas – ${year}`, fontWeight: 'bold', fontSize: 14, columnSpan: 7 }],
    header(['Mês', 'Membros', 'Extras', 'Esperado', 'Recebido', 'Em falta', '% recebido']),
  ];
  months.forEach((m, i) => {
    const r = first + i;
    const s = m.summary;
    rows.push([
      monthName(m.month),
      s.memberCount,
      s.extraCount,
      euros(s.expectedCents),
      euros(s.collectedCents),
      euros(s.missingCents),
      { value: s.expectedCents ? s.collectedCents / s.expectedCents : 0, type: Number, format: PCT, formula: `IF(D${r}=0,0,E${r}/D${r})` },
    ]);
  });
  const sum = (k: 'expectedCents' | 'collectedCents' | 'missingCents') => months.reduce((t, m) => t + m.summary[k], 0);
  const t = last + 1;
  rows.push([
    { value: 'Total', ...TOTAL },
    { value: '', ...TOTAL },
    { value: '', ...TOTAL },
    { ...euros(sum('expectedCents')), formula: `SUM(D${first}:D${last})`, ...TOTAL },
    { ...euros(sum('collectedCents')), formula: `SUM(E${first}:E${last})`, ...TOTAL },
    { ...euros(sum('missingCents')), formula: `SUM(F${first}:F${last})`, ...TOTAL },
    {
      value: sum('expectedCents') ? sum('collectedCents') / sum('expectedCents') : 0,
      type: Number,
      format: PCT,
      formula: `IF(D${t}=0,0,E${t}/D${t})`,
      ...TOTAL,
    },
  ]);
  return rows;
}

function perPersonSheet(months: ExportMonth[]): Row[] {
  // everyone who appears in the year, alphabetically
  const people = new Map<number, string>();
  for (const m of months) for (const e of m.entries) people.set(e.personId, e.name);
  const sorted = [...people].sort((a, b) => a[1].localeCompare(b[1], 'pt'));
  const n = months.length;
  const rows: Row[] = [
    header(['Nome', ...months.map((m) => monthName(m.month).slice(0, 3)), 'Pago', 'Em falta']),
  ];
  for (const [id, name] of sorted) {
    let paid = 0;
    let missing = 0;
    const cells: Cell[] = months.map((m) => {
      const e = m.entries.find((x) => x.personId === id);
      if (!e) return null;
      if (e.paid) paid += e.dueCents;
      else missing += e.dueCents;
      return { ...euros(e.dueCents), ...(e.paid ? PAID : UNPAID) };
    });
    rows.push([
      name,
      ...cells,
      euros(paid),
      euros(missing),
    ]);
  }
  rows.push([]);
  rows.push([{ value: 'Verde = pago · Vermelho = por pagar · vazio = não jogou nesse mês', fontStyle: 'italic', textColor: '#64748B', columnSpan: n + 3 }]);
  return rows;
}

function paymentsSheet(months: ExportMonth[]): Row[] {
  const rows: Row[] = [header(['Mês', 'Nome', 'Tipo', 'Sessões', 'Valor', 'Valor ajustado', 'Pago', 'Data do pagamento'])];
  for (const m of months) {
    for (const e of m.entries) {
      rows.push([
        { value: m.month, type: String, format: '@' },
        e.name,
        e.type === 'member' ? 'Membro' : 'Extra',
        e.type === 'extra' ? e.sessions : null,
        euros(e.dueCents),
        e.overrideCents != null ? 'Sim' : '',
        { value: e.paid ? 'Sim' : 'Não', ...(e.paid ? PAID : UNPAID) },
        e.paidAt ? { value: new Date(e.paidAt), type: Date, format: 'dd/mm/yyyy' } : null,
      ]);
    }
  }
  return rows;
}

/** Builds the .xlsx for one year: Resumo, Por pessoa, Pagamentos. */
export async function yearWorkbook(year: number, months: ExportMonth[]): Promise<Buffer> {
  const perPerson = perPersonSheet(months);
  const payments = paymentsSheet(months);
  return writeXlsxFile(
    [
      {
        sheet: `Resumo ${year}`,
        data: summarySheet(year, months),
        columns: [{ width: 14 }, { width: 10 }, { width: 8 }, { width: 13 }, { width: 13 }, { width: 13 }, { width: 12 }],
        stickyRowsCount: 2,
      },
      {
        sheet: 'Por pessoa',
        data: perPerson,
        columns: [{ width: 22 }, ...months.map(() => ({ width: 10 })), { width: 12 }, { width: 12 }],
        stickyRowsCount: 1,
        stickyColumnsCount: 1,
        orientation: 'landscape',
      },
      {
        sheet: 'Pagamentos',
        data: payments,
        columns: [{ width: 10 }, { width: 22 }, { width: 9 }, { width: 9 }, { width: 12 }, { width: 15 }, { width: 7 }, { width: 18 }],
        stickyRowsCount: 1,
        orientation: 'landscape',
        autoFilter: payments.length > 1 ? { from: { row: 1, column: 1 }, to: { row: payments.length, column: 8 } } : undefined,
      },
    ],
    { fontFamily: 'Calibri', fontSize: 11 },
  ).toBuffer();
}
