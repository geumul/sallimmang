// A day, and a day with a time (#169). Both are kept as the text somebody meant, on the clock of wherever the thing
// happens. No time zone is kept, guessed or converted to: a wrong guess can't be told from what was typed afterwards.
// Scripts read and send 2026-12-24T19:00, which every language can parse. People type and read 2026-12-24 19:00.

// YYYY-MM-DD, a day that exists: 2026-02-31 and 24/12/2026 are not.
export function isRealDay(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const longest = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]!;
  return day <= longest;
}

// As it's stored. One way to write each minute, so that as text they sort by time.
export function isDayTime(text: string): boolean {
  const match = /^([^T]*)T([01]\d|2[0-3]):[0-5]\d$/.exec(text);
  return match !== null && isRealDay(match[1]!);
}

// What a person typed, as it's stored. What isn't a day and a time comes back as it was, so the refusal quotes that.
export function dayTimeFrom(typed: string): string {
  const text = typed.trim();
  const match = /^(\S+?)(?:\s+|T)(\d{1,2}):(\d{2})$/.exec(text);
  const stored = match ? `${match[1]}T${match[2]!.padStart(2, '0')}:${match[3]}` : text;
  return isDayTime(stored) ? stored : text;
}

export function dayTimeShown(text: string): string {
  return isDayTime(text) ? text.replace('T', ' ') : text;
}

// When it's that day and time on this machine's clock. Never early: what the clock skips in spring is as much later, and of a
// time that comes twice in autumn it's the second.
export function momentOf(dayTime: string): Date {
  const [year, month, day, hour, minute] = dayTime.split(/[-T:]/).map(Number) as [number, number, number, number, number];
  const first = new Date(year, month - 1, day, hour, minute);
  // How far the clock goes back within a day of it. Then this may be the first of two.
  const back = (new Date(first.getTime() + 24 * 60 * 60_000).getTimezoneOffset() - first.getTimezoneOffset()) * 60_000;
  const second = new Date(first.getTime() + back);
  return back > 0 && second.getHours() === first.getHours() && second.getMinutes() === first.getMinutes() ? second : first;
}

// The other way round: what this machine's clock says at a moment, as it's stored.
export function dayTimeAt(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${String(at.getFullYear()).padStart(4, '0')}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}
