import { fail } from './validation.mjs';
// The application's Beijing calendar uses UTC+08:00, independent of the host timezone.
export const beijingDateKey = value => new Date(Date.parse(value) + 8 * 60 * 60_000).toISOString().slice(0, 10);

export function calendarMonth(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || Number(month.slice(0, 4)) < 1) {
    fail('invalid', '月份请使用有效的 YYYY-MM 格式');
  }
  const last = new Date(`${month}-01T00:00:00Z`);
  last.setUTCMonth(last.getUTCMonth() + 1); last.setUTCDate(0);
  const days = Array.from({ length: last.getUTCDate() }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
  return { start: `${month}-01T00:00:00+08:00`, days };
}


export function validateDueAt(value, currentTime) {
  if (value === undefined || value === null || value === '') return null;
  // Require an explicit timezone, and reject dates that Date.parse would silently roll over.
  const match = typeof value === 'string' && value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/);
  if (!match) fail('invalid', '截止时间格式无效，请填写带时区的日期时间');
  const [, year, month, day, hour, minute, second = '0', , zone] = match;
  const y = Number(year), m = Number(month), d = Number(day);
  const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const stamp = Date.parse(value);
  if (y < 1 || m < 1 || m > 12 || d < 1 || d > days[m - 1] || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59 ||
      (zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59)) || !Number.isFinite(stamp)) {
    fail('invalid', '截止时间不是有效的日期时间');
  }
  if (stamp <= currentTime) fail('invalid', '截止时间须晚于当前时间（北京时间）');
  return new Date(stamp).toISOString();
}
