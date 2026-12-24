/**
 * Phone numbers are stored as international digits without "+" (e.g. "351912345678"),
 * which is exactly what WhatsApp's wa.me links expect.
 */

/** Normalizes what was typed; returns null if it isn't a plausible number. Portuguese numbers may omit +351. */
export function normalizePhone(input: string): string | null {
  // Android contacts often wrap numbers in invisible direction marks (U+202A…) and use odd spaces,
  // so keep only digits and a leading "+".
  let s = input.trim().replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  else if (s.startsWith('00')) s = s.slice(2);
  else if (/^[29]\d{8}$/.test(s)) s = `351${s}`; // local Portuguese number
  return /^[1-9]\d{7,14}$/.test(s) ? s : null;
}

/** "+351 912 345 678" for Portuguese numbers, "+<digits>" otherwise. */
export function formatPhone(digits: string): string {
  const pt = /^351(\d{3})(\d{3})(\d{3})$/.exec(digits);
  return pt ? `+351 ${pt[1]} ${pt[2]} ${pt[3]}` : `+${digits}`;
}

/** Link that opens a WhatsApp chat with the message typed in; without a number WhatsApp asks who to send it to. */
export function whatsappLink(text: string, phone?: string | null): string {
  return `https://wa.me/${phone ?? ''}?text=${encodeURIComponent(text)}`;
}
