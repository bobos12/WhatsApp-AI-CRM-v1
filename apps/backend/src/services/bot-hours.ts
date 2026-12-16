import { instantToWallClock, isValidTimeZone } from '../lib/timezone';

export const DEFAULT_TIMEZONE = 'Asia/Riyadh';

const DAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const DAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export interface Hours { start: string; end: string; timezone?: string; /** 0 = Sunday. Omit for every day. */ days?: number[] }

const toMinutes = (hhmm: string, fallback: number): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : fallback;
};

function local(now: Date, timezone?: string): { day: number; minutes: number } {
  const tz = timezone && isValidTimeZone(timezone) ? timezone : DEFAULT_TIMEZONE;
  const wall = instantToWallClock(now, tz);
  return { day: new Date(`${wall}:00Z`).getUTCDay(), minutes: toMinutes(wall.slice(11), 0) };
}

/** Whether `now` falls inside the hours. A range like 20:00–02:00 runs past midnight. */
export function isOpen(h: Hours, now: Date): boolean {
  const { day, minutes } = local(now, h.timezone);
  const start = toMinutes(h.start, 540);
  const end = toMinutes(h.end, 1080);
  const works = (d: number) => !h.days || h.days.includes((d + 7) % 7);
  if (start === end) return works(day);
  if (start < end) return works(day) && minutes >= start && minutes < end;
  return (works(day) && minutes >= start) || (works(day - 1) && minutes < end);
}

/**
 * When the team next opens: in words ("بكرة من الساعة 9 الصبح", "السبت من الساعة 9 الصبح") and how
 * many days ahead that is. Null if no day is a working day.
 */
export function nextOpening(h: Hours, now: Date, lang: 'ar' | 'en'): { when: string; daysAhead: number } | null {
  const { day, minutes } = local(now, h.timezone);
  const start = toMinutes(h.start, 540);
  for (let ahead = 0; ahead <= 7; ahead += 1) {
    const d = (day + ahead) % 7;
    if (h.days && !h.days.includes(d)) continue;
    if (ahead === 0 && minutes >= start) continue;
    const hour = Math.floor(start / 60);
    const min = start % 60 ? `:${String(start % 60).padStart(2, '0')}` : '';
    const clock = `${hour % 12 || 12}${min}`;
    if (lang === 'en') {
      const when = ahead === 0 ? 'today' : ahead === 1 ? 'tomorrow' : `on ${DAYS_EN[d]}`;
      return { when: `${when} from ${clock} ${hour < 12 ? 'AM' : 'PM'}`, daysAhead: ahead };
    }
    const when = ahead === 0 ? 'اليوم' : ahead === 1 ? 'بكرة' : DAYS_AR[d];
    const part = hour < 12 ? 'الصبح' : hour < 15 ? 'الظهر' : hour < 18 ? 'العصر' : 'المساء';
    return { when: `${when} من الساعة ${clock} ${part}`, daysAhead: ahead };
  }
  return null;
}
