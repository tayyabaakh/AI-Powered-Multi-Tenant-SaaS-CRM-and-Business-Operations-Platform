const long = new Intl.DateTimeFormat(undefined, { dateStyle: 'long' });
const short = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const moment = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

export const formatDate = (value: string): string => long.format(new Date(value));

/** For tables and choices, where space is short. */
export const formatShortDate = (value: string): string => short.format(new Date(value));

export const formatMoment = (value: string): string => moment.format(new Date(value));

/** For a day without a time, such as `2027-03-31`, which is the same day everywhere. */
export const formatDay = (value: string): string => day.format(new Date(value));

const pad = (part: number): string => String(part).padStart(2, '0');

/** The day of a moment here, as `2027-03-31`. */
const toDay = (date: Date): string =>
  [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');

/** Today here, or a number of days before or after it, as `2027-03-31`. */
export function today(offset = 0): string {
  const date = new Date();
  // Noon exists on every day, also when the clocks change.
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return toDay(date);
}

/** Names the days around today, for example "Tomorrow, 2:00 PM". */
export function formatDue(value: string): string {
  const date = new Date(value);
  const names = ['Yesterday', 'Today', 'Tomorrow'];
  const name = names.find((_, index) => toDay(date) === today(index - 1));
  return name ? `${name}, ${time.format(date)}` : moment.format(date);
}

/** A moment as the text of a `datetime-local` field, in the time zone of this device. */
export function toLocalInput(value: string): string {
  const date = new Date(value);
  return `${toDay(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The moment that the text of a `datetime-local` field means here. */
export const fromLocalInput = (value: string): string => new Date(value).toISOString();

/** When a day such as `2027-03-31` begins here, or the day a number of days later. */
export function startOfDay(value: string, offset = 0): string {
  const [year = 0, month = 1, date = 1] = value.split('-').map(Number);
  return new Date(year, month - 1, date + offset).toISOString();
}

const DAY = /^(19[7-9]\d|2[01]\d\d)-\d\d-\d\d$/;

export const isDay = (value: string): boolean =>
  DAY.test(value) && new Date(value).toJSON()?.startsWith(value) === true;
