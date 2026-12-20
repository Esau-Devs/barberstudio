import { api, $, esc } from './api';

type Meta = { today: string; last_day: string; open_days: number[] };
type Slot = { time: string; label: string; available: boolean };
export type Selection = { date: string; time: string } | null;

const THEMES = {
  default: {
    daySel: 'border-electric bg-electric text-white', dayIdle: 'border-line bg-navy-2 hover:border-electric/70',
    slotSel: 'border-electric bg-electric text-white', slotIdle: 'border-line bg-navy-2 text-slate-100 hover:border-electric/70',
    busy: 'border-line/60 bg-ink text-muted/60', free: 'text-emerald-400',
  },
  ub: {
    daySel: 'border-ub-blue bg-ub-blue text-white', dayIdle: 'border-ub-line bg-ub-surface2 hover:border-ub-sky/70',
    slotSel: 'border-ub-blue bg-ub-blue text-white', slotIdle: 'border-ub-line bg-ub-surface2 text-slate-100 hover:border-ub-sky/70',
    busy: 'border-ub-line/60 bg-ub-ink text-ub-mute/50', free: 'text-ub-sky',
  },
} as const;

const isoDow = (d: string) => { const n = new Date(d + 'T00:00:00Z').getUTCDay(); return n === 0 ? 7 : n; };
const addDays = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-SV', { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'));

/**
 * Selector de día + horarios en bloques de 30 min con estado Disponible / Ocupado.
 * Se refresca solo cada 20 s para reflejar reservas de otras personas en tiempo real.
 */
export function mountSlotPicker(root: HTMLElement, onChange: (s: Selection) => void, themeName: keyof typeof THEMES = 'default') {
  const T = THEMES[themeName];
  const daysEl = $(root, '[data-days]');
  const slotsEl = $(root, '[data-slots]');
  const hint = $(root, '[data-slots-hint]');
  let meta: Meta | null = null;
  let date = '';
  let time = '';
  let timer: number | undefined;

  const emit = () => onChange(date && time ? { date, time } : null);

  async function loadSlots(quiet = false) {
    if (!date) return;
    if (!quiet) slotsEl.innerHTML = '<p class="col-span-full text-sm text-muted">Cargando horarios…</p>';
    const r = await api<{ slots: Slot[]; open: boolean; message?: string }>(`/api/availability?date=${date}`);
    if (!r.ok) { slotsEl.innerHTML = `<p class="col-span-full text-sm text-red-300">${esc(r.data.message ?? 'No se pudieron cargar los horarios.')}</p>`; return; }
    if (time && !r.data.slots.find((s) => s.time === time && s.available)) { time = ''; emit(); }
    slotsEl.innerHTML = r.data.slots.map((s) => {
      const sel = s.time === time;
      const base = 'min-h-12 rounded-xl border px-2 py-1.5 text-center text-sm transition';
      if (!s.available) return `<button type="button" disabled class="${base} cursor-not-allowed ${T.busy}"><span class="block font-medium line-through decoration-current/40">${s.label}</span><span class="block text-[10px] uppercase tracking-wide">Ocupado</span></button>`;
      return `<button type="button" data-time="${s.time}" aria-pressed="${sel}" class="${base} ${sel ? T.slotSel : T.slotIdle}"><span class="block font-semibold">${s.label}</span><span class="block text-[10px] uppercase tracking-wide ${sel ? 'text-white/80' : T.free}">Disponible</span></button>`;
    }).join('');
    hint.textContent = '';
  }

  function renderDays() {
    if (!meta) return;
    const days: string[] = [];
    for (let d = meta.today; d <= meta.last_day; d = addDays(d, 1)) if (meta.open_days.includes(isoDow(d))) days.push(d);
    daysEl.innerHTML = days.map((d) => {
      const sel = d === date;
      return `<button type="button" data-date="${d}" aria-pressed="${sel}" class="flex min-h-16 w-14 shrink-0 flex-col items-center justify-center rounded-xl border text-center transition ${sel ? T.daySel : T.dayIdle}"><span class="text-[11px] uppercase ${sel ? 'text-white/80' : 'text-muted'}">${fmt(d, { weekday: 'short' })}</span><span class="text-lg font-semibold">${fmt(d, { day: 'numeric' })}</span><span class="text-[10px] ${sel ? 'text-white/80' : 'text-muted'}">${fmt(d, { month: 'short' })}</span></button>`;
    }).join('');
  }

  daysEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-date]');
    if (!b) return;
    date = b.dataset.date!; time = ''; emit(); renderDays(); loadSlots();
  });
  slotsEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-time]');
    if (!b) return;
    time = b.dataset.time!; emit(); loadSlots(true);
  });

  (async () => {
    const r = await api<Meta>('/api/availability');
    if (!r.ok) { daysEl.innerHTML = '<p class="text-sm text-red-300">No se pudo cargar el calendario.</p>'; return; }
    meta = r.data; renderDays();
    const first = daysEl.querySelector<HTMLButtonElement>('[data-date]');
    if (first) { date = first.dataset.date!; renderDays(); loadSlots(); }
  })();

  timer = window.setInterval(() => {
    if (!root.isConnected) return clearInterval(timer);
    if (document.visibilityState === 'visible' && root.offsetParent !== null) loadSlots(true);
  }, 20000);

  return { refresh: () => loadSlots(true), reset: () => { time = ''; emit(); loadSlots(true); } };
}
