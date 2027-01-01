// Calendar day / hour of a timestamp in a given time zone, memoised.
// Intl formatting is far too slow to repeat for every sale on every report. Offsets only ever change on
// whole minutes, so results are cached per UTC minute.
const MAX_ENTRIES = 300_000;
const zones = new Map();
let systemZone = '';
const hasDateTimeFormat = typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function';

export const systemTimeZone = () =>
  (systemZone ||= hasDateTimeFormat
    ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    : process.env.TZ || 'Africa/Cairo');

function zoneFor(timeZone) {
  let z = zones.get(timeZone);
  if (!z) {
    z = hasDateTimeFormat
      ? {
          day: new Intl.DateTimeFormat('en-CA', { timeZone }),
          hour: new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }),
          timeZone,
          days: new Map(),
          hours: new Map(),
        }
      : { day: null, hour: null, timeZone, days: new Map(), hours: new Map() };
    zones.set(timeZone, z);
  }
  return z;
}

function localDay(date, utc) {
  const year = utc ? date.getUTCFullYear() : date.getFullYear();
  const month = String((utc ? date.getUTCMonth() : date.getMonth()) + 1).padStart(2, '0');
  const day = String(utc ? date.getUTCDate() : date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function lookup(cache, format, value, timeZone, field) {
  const iso =
    typeof value === 'string' && value[10] === 'T' && value.endsWith('Z') ? value : new Date(value).toISOString();
  const key = iso.slice(0, 16);
  let out = cache.get(key);
  if (out === undefined) {
    const date = new Date(iso);
    if (format) out = format.format(date);
    else if (field === 'day') out = localDay(date, ['UTC', 'Etc/UTC', 'GMT'].includes(timeZone));
    else
      out = String(['UTC', 'Etc/UTC', 'GMT'].includes(timeZone) ? date.getUTCHours() : date.getHours()).padStart(
        2,
        '0'
      );
    if (cache.size >= MAX_ENTRIES) cache.clear();
    cache.set(key, out);
  }
  return out;
}

export const DEFAULT_SHOP_TZ = process.env.TZ || 'Africa/Cairo';

export function resolveShopTimeZone(data) {
  const configured = data?.settings?.timeZone || data?.settings?.timezone || '';
  if (typeof configured === 'string' && configured.trim()) return configured.trim();
  return DEFAULT_SHOP_TZ;
}

export function dayIn(timeZone, value) {
  const z = zoneFor(timeZone);
  return lookup(z.days, z.day, value, timeZone, 'day');
}

export function todayIn(timeZone = DEFAULT_SHOP_TZ, offsetDays = 0) {
  const ms = Date.now() + Number(offsetDays || 0) * 864e5;
  return dayIn(timeZone || DEFAULT_SHOP_TZ, ms);
}

export function hourIn(timeZone, value) {
  const z = zoneFor(timeZone);
  return Number(lookup(z.hours, z.hour, value, timeZone, 'hour'));
}
