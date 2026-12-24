// Pricing rules shared by the server (source of truth) and the client (live previews).
// All money is in integer cents to avoid floating-point rounding errors.

export type PersonType = 'member' | 'extra';
export type PricingMode = 'fixed' | 'total';

export interface MonthSettings {
  /** 'fixed': every member pays memberFeeCents. 'total': totalCents is split among the members. */
  pricingMode: PricingMode;
  memberFeeCents: number;
  totalCents: number;
  /** What an extra pays per session attended. */
  sessionPriceCents: number;
}

export interface EntryPricingInput {
  type: PersonType;
  sessions: number;
  overrideCents: number | null;
  paid: boolean;
}

export interface MonthSummary {
  memberCount: number;
  extraCount: number;
  /** Default amount per member this month (null when splitting a total among zero members). */
  memberShareCents: number | null;
  expectedCents: number;
  collectedCents: number;
  missingCents: number;
  paidCount: number;
  unpaidCount: number;
  /** Total mode only: what the members' amounts add up to vs. the month's total (positive = short). */
  membersExpectedCents: number;
  shortfallCents: number | null;
}

/** Default amount a member owes this month. Splitting a total rounds UP to the cent so the total is always covered. */
export function memberShareCents(settings: MonthSettings, memberCount: number): number | null {
  if (settings.pricingMode === 'fixed') return settings.memberFeeCents;
  if (memberCount === 0) return null;
  return Math.ceil(settings.totalCents / memberCount);
}

/** The amount this person would owe without a manual override. */
export function automaticDueCents(entry: Pick<EntryPricingInput, 'type' | 'sessions'>, share: number | null, settings: MonthSettings): number {
  return entry.type === 'member' ? (share ?? 0) : entry.sessions * settings.sessionPriceCents;
}

export function dueCents(entry: EntryPricingInput, share: number | null, settings: MonthSettings): number {
  return entry.overrideCents ?? automaticDueCents(entry, share, settings);
}

export function summarize(settings: MonthSettings, entries: EntryPricingInput[]): MonthSummary {
  const members = entries.filter((e) => e.type === 'member');
  const share = memberShareCents(settings, members.length);
  let expected = 0;
  let collected = 0;
  let paidCount = 0;
  for (const e of entries) {
    const due = dueCents(e, share, settings);
    expected += due;
    if (e.paid) {
      collected += due;
      paidCount += 1;
    }
  }
  const membersExpected = members.reduce((sum, e) => sum + dueCents(e, share, settings), 0);
  return {
    memberCount: members.length,
    extraCount: entries.length - members.length,
    memberShareCents: share,
    expectedCents: expected,
    collectedCents: collected,
    missingCents: expected - collected,
    paidCount,
    unpaidCount: entries.length - paidCount,
    membersExpectedCents: membersExpected,
    shortfallCents: settings.pricingMode === 'total' ? settings.totalCents - membersExpected : null,
  };
}

// ---- formatting / parsing (pt-PT) ----

const eur = new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' });

export function formatEuros(cents: number): string {
  return eur.format(cents / 100);
}

/** Parses "25", "25,5", "25.50", "€ 25,50" into cents. Returns null for anything else. */
export function parseEuros(input: string): number | null {
  const s = input.replace(/[€\s]/g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

/** Cents → "25,50" for editing in an input (no currency symbol). */
export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',').replace(/,00$/, '');
}

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
