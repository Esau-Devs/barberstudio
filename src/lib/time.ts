import type { Settings } from './supabase';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):(00|30)$/;

export const isDateStr = (s: string) => DATE_RE.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
export const isSlotStr = (s: string) => TIME_RE.test(s);

/** 'HH:MM:SS' (Postgres) → 'HH:MM' */
export const hhmm = (t: string) => t.slice(0, 5);

/** Fecha 'YYYY-MM-DD' de hoy en la zona horaria del local. */
export function todayIn(tz: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Hora 'HH:MM' actual en la zona horaria del local. */
export function timeIn(tz: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
}

export function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** ISO: 1=lunes … 7=domingo */
export function isoDow(dateStr: string): number {
  const d = new Date(dateStr + 'T00:00:00Z').getUTCDay();
  return d === 0 ? 7 : d;
}

/** Bloques exactos de 30 min dentro del horario de atención. */
export function allSlots(s: Pick<Settings, 'open_time' | 'close_time'>): string[] {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const out: string[] = [];
  for (let m = toMin(s.open_time); m + 30 <= toMin(s.close_time); m += 30) {
    out.push(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  }
  return out;
}

export function slotLabel(t: string): string {
  const [h, m] = t.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function dateLabel(dateStr: string): string {
  return new Intl.DateTimeFormat('es-SV', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(dateStr + 'T00:00:00Z'),
  );
}

/** ¿Es una fecha/hora reservable por un cliente? Devuelve motivo o null si es válida. */
export function slotProblem(s: Settings, date: string, time: string, now = new Date()): string | null {
  if (!isDateStr(date) || !isSlotStr(time)) return 'Fecha u hora inválida.';
  if (!allSlots(s).includes(time)) return 'Ese horario está fuera del horario de atención.';
  if (!s.open_days.includes(isoDow(date))) return 'El local está cerrado ese día.';
  const today = todayIn(s.timezone, now);
  if (date < today || (date === today && time <= timeIn(s.timezone, now))) return 'Ese horario ya pasó.';
  if (date > addDays(today, s.booking_horizon_days)) return `Solo se puede reservar con hasta ${s.booking_horizon_days} días de anticipación.`;
  return null;
}

function tzOffsetMs(tz: string, at: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(at).map((x) => [x.type, x.value]),
  );
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** Instante UTC (ms) en que empieza un bloque, interpretando fecha/hora en la zona del local. */
export function slotStartMs(date: string, time: string, tz: string): number {
  const naive = Date.parse(`${date}T${hhmm(time)}:00Z`);
  return naive - tzOffsetMs(tz, new Date(naive));
}
