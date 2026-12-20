import { Chart, registerables } from 'chart.js';
import { api, $, $$, esc, money } from './api';

Chart.register(...registerables);
Chart.defaults.color = '#8a97b2';
Chart.defaults.borderColor = '#1c2740';

const root = document.getElementById('admin')!;
const sheet = document.querySelector<HTMLElement>('[data-sheet]')!;
const sheetBody = $(sheet, '[data-sheet-body]');
const fab = document.querySelector<HTMLButtonElement>('[data-fab]')!;
const toastEl = $(root, '[data-toast]');

type Appt = any;
let date = '';
let todayStr = '';
let items: Appt[] = [];
let freeSlots: string[] = [];
let services: { id: string; name: string; price: number; active: boolean }[] = [];
let clients: any[] = [];
let filter: 'all' | 'restricted' = 'all';
let statRows: any[] = [];
let metric: 'revenue' | 'cuts' = 'revenue';
let chart: Chart | undefined;
let view = 'agenda';

// ---------- utilidades ----------
const slotLabel = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
const shift = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-SV', { ...o, timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z'));
const monthLabel = (m: string) => fmt(m.slice(0, 10), { month: 'short', year: '2-digit' });

function toast(msg: string, ok = true) {
  toastEl.className = `px-4 pt-3 text-sm empty:hidden ${ok ? 'text-emerald-400' : 'text-red-300'}`;
  toastEl.textContent = msg;
  setTimeout(() => { if (toastEl.textContent === msg) toastEl.textContent = ''; }, 4500);
}

function openSheet(html: string, bind?: (body: HTMLElement) => void) {
  sheetBody.innerHTML = html;
  sheet.hidden = false;
  document.body.style.overflow = 'hidden';
  bind?.(sheetBody);
}
function closeSheet() { sheet.hidden = true; sheetBody.innerHTML = ''; document.body.style.overflow = ''; }
$(sheet, '[data-sheet-close]').addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) closeSheet(); });

async function act(url: string, body: unknown, okMsg: string, then: () => Promise<void>) {
  const r = await api(url, 'POST', body);
  if (r.status === 401) { location.href = '/admin/login'; return null; }
  if (r.ok) { closeSheet(); toast(okMsg); await then(); }
  else {
    const e = sheetBody.querySelector('[data-sheet-error]');
    if (e && !sheet.hidden) e.textContent = r.data.message ?? 'Error';
    else toast(r.data.message ?? 'Error', false);
  }
  return r;
}

const sheetTitle = (t: string, sub = '') => `<h2 class="text-xl font-bold">${t}</h2>${sub ? `<p class="mt-0.5 text-sm text-muted">${sub}</p>` : ''}`;
const err = '<p data-sheet-error role="alert" class="min-h-5 text-sm text-red-300"></p>';
const bigRow = (id: string, title: string, sub: string, icon: string) =>
  `<button data-pick="${id}" class="flex w-full items-center gap-3 rounded-2xl border border-line bg-navy-2 p-4 text-left active:border-electric"><span class="grid size-10 place-items-center rounded-xl bg-electric/15 text-electric-hi">${icon}</span><span class="flex-1"><span class="block font-semibold">${title}</span><span class="block text-xs text-muted">${sub}</span></span><span class="text-muted">›</span></button>`;

// ---------- navegación ----------
const TITLES: Record<string, string> = { agenda: 'Agenda', clients: 'Clientes', stats: 'Métricas', shop: 'Local' };
const loaders: Record<string, () => Promise<void>> = { agenda: loadAgenda, clients: loadClients, stats: loadStats, shop: loadShop };
function openTab(id: string) {
  view = id;
  $$(document.body, '[data-tab]').forEach((b) => {
    const on = b.dataset.tab === id;
    b.setAttribute('aria-selected', String(on));
    b.classList.toggle('text-electric-hi', on);
    b.classList.toggle('text-muted', !on);
  });
  $$(root, '[data-view]').forEach((v) => (v.hidden = v.dataset.view !== id));
  $(root, '[data-title]').textContent = TITLES[id];
  $(root, '[data-date-btn]').hidden = id !== 'agenda';
  fab.hidden = id !== 'agenda';
  if (id !== 'agenda') $(root, '[data-sub]').textContent = '';
  window.scrollTo({ top: 0 });
  loaders[id]();
}
$$(document.body, '[data-tab]').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab!)));
$(root, '[data-logout]').addEventListener('click', async () => { await api('/api/admin/logout', 'POST', {}); location.href = '/admin/login'; });

// ---------- AGENDA ----------
const ST: Record<string, [string, string, string]> = {
  unverified: ['Sin verificar', 'bg-amber-400', 'border-amber-500/40 text-amber-300'],
  confirmed: ['Confirmada', 'bg-emerald-400', 'border-emerald-500/40 text-emerald-300'],
  completed: ['Completada', 'bg-electric-hi', 'border-electric/50 text-electric-hi'],
  no_show: ['No-show', 'bg-red-400', 'border-red-500/40 text-red-300'],
  block: ['Bloqueado', 'bg-muted', 'border-line text-muted'],
};
const whoOf = (a: Appt) => (a.kind === 'block' ? 'Horario bloqueado' : a.clients ? `${a.clients.first_name} ${a.clients.last_name}` : a.walkin_name ?? 'Walk-in');

async function loadAgenda() {
  const r = await api(`/api/admin/agenda${date ? `?date=${date}` : ''}`);
  if (r.status === 401) { location.href = '/admin/login'; return; }
  if (!r.ok) return toast(r.data.message ?? 'No se pudo cargar la agenda', false);
  const d = r.data;
  date = d.date; todayStr = d.today; items = d.items; freeSlots = d.free_slots;
  $<HTMLInputElement>(root, '[data-date]').value = date;
  $(root, '[data-sub]').textContent = `${fmt(date, { weekday: 'long', day: 'numeric', month: 'long' })}${date === todayStr ? ' · Hoy' : ''}`;

  // Tira semanal
  $(root, '[data-strip]').innerHTML = Array.from({ length: 7 }, (_, i) => shift(date, i - 3)).map((day) => {
    const sel = day === date, isToday = day === todayStr;
    return `<button data-day="${day}" aria-pressed="${sel}" class="flex min-h-16 flex-col items-center justify-center rounded-xl text-center transition ${sel ? 'bg-electric text-white' : 'text-slate-300 active:bg-navy-2'}">
      <span class="text-[10px] uppercase ${sel ? 'text-white/80' : 'text-muted'}">${fmt(day, { weekday: 'short' }).replace('.', '')}</span>
      <span class="text-lg font-bold leading-tight">${fmt(day, { day: 'numeric' })}</span>
      <span class="mt-0.5 size-1 rounded-full ${isToday ? (sel ? 'bg-white' : 'bg-electric-hi') : 'bg-transparent'}"></span></button>`;
  }).join('');

  const k = d.kpis;
  $(root, '[data-summary]').innerHTML = [['Reservadas', k.booked], ['Hechas', k.completed], ['No-shows', k.no_shows], ['Ingresos', money(k.revenue)]]
    .map(([l, v]) => `<div><p class="text-lg font-extrabold">${v}</p><p class="text-[11px] text-muted">${l}</p></div>`).join('');

  $(root, '[data-agenda]').innerHTML = items.length
    ? items.map((a, i) => {
        const key = a.kind === 'block' ? 'block' : a.status;
        const [label, dot] = ST[key];
        const [tm, ap] = slotLabel(a.time_slot).split(' ');
        const warn = a.clients && (a.clients.no_show_count > 0 || a.clients.account_status !== 'active');
        return `<button data-appt="${i}" class="flex w-full items-center gap-3 rounded-2xl border border-line bg-navy p-3.5 text-left transition active:bg-navy-2 ${a.status === 'cancelled' ? 'opacity-50' : ''}">
          <span class="w-14 shrink-0"><span class="block text-base font-bold leading-tight">${tm}</span><span class="block text-[11px] text-muted">${ap}</span></span>
          <span class="min-w-0 flex-1"><span class="block truncate font-semibold">${esc(whoOf(a))}${warn ? ' <span class="text-amber-300">⚠</span>' : ''}</span><span class="block truncate text-xs text-muted">${esc(a.services?.name ?? (a.kind === 'block' ? 'No disponible' : ''))}${a.kind === 'walkin' ? ' · Walk-in' : ''}</span></span>
          <span class="flex items-center gap-2 text-xs text-muted"><span class="size-2 rounded-full ${dot}"></span>${label}</span></button>`;
      }).join('')
    : `<div class="rounded-2xl border border-dashed border-line px-4 py-10 text-center"><p class="font-semibold">Sin citas este día</p><p class="mt-1 text-sm text-muted">Usa el botón <b class="text-electric-hi">+</b> para registrar un walk-in.</p></div>`;
}

$(root, '[data-strip]').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-day]');
  if (b) { date = b.dataset.day!; loadAgenda(); }
});
$$(root, '[data-week]').forEach((b) => b.addEventListener('click', () => { date = shift(date, Number(b.dataset.week)); loadAgenda(); }));
$(root, '[data-date]').addEventListener('change', (e) => { const v = (e.target as HTMLInputElement).value; if (v) { date = v; loadAgenda(); } });

// Detalle de cita (hoja)
$(root, '[data-agenda]').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-appt]');
  if (b) openAppt(items[Number(b.dataset.appt)]);
});

function openAppt(a: Appt) {
  const block = a.kind === 'block', c = a.clients;
  const key = block ? 'block' : a.status;
  const [label, , chip] = ST[key] ?? ST.confirmed;
  const live = a.status === 'confirmed' || a.status === 'unverified';
  const row = (l: string, v: string) => `<div class="flex justify-between gap-4 py-2.5"><dt class="text-muted">${l}</dt><dd class="text-right font-medium">${v}</dd></div>`;
  const details = block ? '' : `<dl class="mt-4 divide-y divide-line text-sm">
      ${row('Servicio', esc(a.services?.name ?? '—'))}
      ${c ? row('Cliente', `${esc(c.client_code)}`) : ''}
      ${c ? row('Teléfono', `<a class="text-electric-hi" href="tel:${esc(c.phone)}">${esc(c.phone)}</a>`) : ''}
      ${c ? row('Ausencias', `${c.no_show_count}${c.account_status !== 'active' ? ` · <span class="text-red-300">${esc(c.account_status)}</span>` : ''}`) : ''}
      ${a.status === 'completed' ? row('Cobrado', money(a.price_charged ?? 0) + (a.used_free_cut ? ' (gratis)' : '')) : ''}
    </dl>`;
  const btn = (id: string, text: string, cls: string) => `<button data-do="${id}" class="${cls} w-full">${text}</button>`;
  const actions = live ? `<div class="mt-5 space-y-2">
      ${a.status === 'confirmed' && !block ? btn('complete', 'Completar corte', 'btn-primary') : ''}
      ${a.status === 'confirmed' && !block && c?.free_cuts_available ? btn('complete_free', `Completar con corte gratis (${c.free_cuts_available})`, 'btn-ghost') : ''}
      ${a.status === 'confirmed' && !block ? btn('no_show', 'Marcar No-Show', 'btn-danger') : ''}
      ${btn('cancel', block ? 'Desbloquear horario' : 'Cancelar cita', 'btn-ghost')}
    </div>` : '';
  openSheet(
    `<div class="flex items-start justify-between gap-3"><div>${sheetTitle(esc(whoOf(a)), slotLabel(a.time_slot) + ' · ' + fmt(date, { weekday: 'long', day: 'numeric', month: 'short' }))}</div><span class="chip ${chip}">${label}</span></div>${details}${actions}${err}`,
    (body) => body.addEventListener('click', async (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-do]');
      if (!b) return;
      let action = b.dataset.do!;
      const use_free_cut = action === 'complete_free';
      if (use_free_cut) action = 'complete';
      if (action === 'no_show' && !confirm('¿Marcar como no-show? Se aplicará la penalización automática.')) return;
      b.disabled = true;
      await act('/api/admin/action', { id: a.id, action, use_free_cut }, action === 'complete' ? 'Corte completado' : action === 'no_show' ? 'Marcado como no-show' : 'Hecho', loadAgenda);
      b.disabled = false;
    }),
  );
}

// FAB → acciones
fab.addEventListener('click', () => {
  const ic = {
    walk: '<svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="7" r="3.5"/><path d="M5 21c.6-4 3.3-6 7-6s6.4 2 7 6"/></svg>',
    lock: '<svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
  };
  openSheet(`${sheetTitle('Nueva acción', fmt(date, { weekday: 'long', day: 'numeric', month: 'long' }))}<div class="mt-4 space-y-2">${bigRow('walkin', 'Cita walk-in', 'Cliente presente, sin reserva previa', ic.walk)}${bigRow('block', 'Bloquear horario', 'Descanso, almuerzo o día cerrado', ic.lock)}</div>`, (body) =>
    body.addEventListener('click', (e) => {
      const p = (e.target as HTMLElement).closest<HTMLElement>('[data-pick]');
      if (p) (p.dataset.pick === 'walkin' ? openWalkin : openBlock)();
    }),
  );
});

const slotOpts = () => freeSlots.map((t) => `<option value="${t}">${slotLabel(t)}</option>`).join('') || '<option value="">Sin horarios libres</option>';
const svcOpts = () => services.filter((s) => s.active).map((s) => `<option value="${s.id}">${esc(s.name)} · ${money(Number(s.price))}</option>`).join('');

async function openWalkin() {
  if (!services.length) { const r = await api('/api/admin/services'); if (r.ok) services = r.data.services; }
  openSheet(`${sheetTitle('Cita walk-in', 'Se confirma al instante')}
    <form data-f class="mt-4 space-y-3" novalidate>
      <div><label class="label">Hora</label><select name="time" class="input">${slotOpts()}</select></div>
      <div><label class="label">Servicio</label><select name="service_id" class="input">${svcOpts()}</select></div>
      <div class="grid grid-cols-2 gap-1 rounded-xl border border-line bg-ink p-1"><button type="button" data-m="name" class="min-h-9 rounded-lg bg-electric text-sm font-semibold text-white">Sin registro</button><button type="button" data-m="code" class="min-h-9 rounded-lg text-sm font-semibold text-muted">Con código</button></div>
      <div data-p="name"><label class="label">Nombre</label><input name="name" class="input" maxlength="60" placeholder="Nombre del cliente" /></div>
      <div data-p="code" hidden><label class="label">Código de cliente</label><input name="client_code" class="input uppercase" maxlength="8" placeholder="BRB-XXXX" /></div>
      ${err}<button class="btn-primary w-full">Registrar walk-in</button></form>`, (body) => {
    const f = body.querySelector<HTMLFormElement>('[data-f]')!;
    let m: 'name' | 'code' = 'name';
    body.querySelectorAll<HTMLElement>('[data-m]').forEach((b) => b.addEventListener('click', () => {
      m = b.dataset.m as 'name' | 'code';
      body.querySelectorAll<HTMLElement>('[data-m]').forEach((x) => (x.className = `min-h-9 rounded-lg text-sm font-semibold ${x === b ? 'bg-electric text-white' : 'text-muted'}`));
      body.querySelectorAll<HTMLElement>('[data-p]').forEach((p) => (p.hidden = p.dataset.p !== m));
    }));
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
      const payload: Record<string, unknown> = { date, time: v('time'), service_id: v('service_id') };
      if (m === 'code') payload.client_code = v('client_code').toUpperCase(); else payload.name = v('name');
      act('/api/admin/walkin', payload, 'Walk-in registrado', loadAgenda);
    });
  });
}

function openBlock() {
  openSheet(`${sheetTitle('Bloquear horario', 'No se podrá reservar en ese bloque')}
    <form data-f class="mt-4 space-y-3" novalidate>
      <div data-time><label class="label">Hora</label><select name="time" class="input">${slotOpts()}</select></div>
      <label class="flex min-h-11 items-center gap-3 rounded-xl border border-line bg-navy-2 px-3 text-sm"><input type="checkbox" name="all_day" class="size-5 accent-[#2563EB]" /> Bloquear todo el día</label>
      ${err}<button class="btn-primary w-full">Bloquear</button></form>`, (body) => {
    const f = body.querySelector<HTMLFormElement>('[data-f]')!;
    const all = f.elements.namedItem('all_day') as HTMLInputElement;
    all.addEventListener('change', () => (body.querySelector<HTMLElement>('[data-time]')!.hidden = all.checked));
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      act('/api/admin/block', { date, time: all.checked ? undefined : (f.elements.namedItem('time') as HTMLSelectElement).value, all_day: all.checked }, 'Horario bloqueado', loadAgenda);
    });
  });
}

// ---------- CLIENTES ----------
let searchTimer: number | undefined;
const CS: Record<string, [string, string]> = {
  active: ['Activo', 'border-emerald-500/40 text-emerald-300'],
  restricted: ['Restringido', 'border-amber-500/40 text-amber-300'],
  banned: ['Baneado', 'border-red-500/40 text-red-300'],
};
async function loadClients() {
  const q = $<HTMLInputElement>(root, '[data-search]').value.trim();
  const r = await api(`/api/admin/clients?q=${encodeURIComponent(q)}${filter === 'restricted' ? '&filter=restricted' : ''}`);
  if (!r.ok) return toast(r.data.message ?? 'Error al cargar clientes', false);
  clients = r.data.clients;
  $(root, '[data-clients]').innerHTML = clients.length
    ? clients.map((c, i) => `<button data-client="${i}" class="flex w-full items-center gap-3 rounded-2xl border border-line bg-navy p-3.5 text-left active:bg-navy-2">
        <span class="grid size-10 shrink-0 place-items-center rounded-full bg-electric/15 font-bold text-electric-hi">${esc(c.first_name[0] ?? '?')}</span>
        <span class="min-w-0 flex-1"><span class="block truncate font-semibold">${esc(c.first_name)} ${esc(c.last_name)}</span><span class="block text-xs tracking-wider text-muted">${esc(c.client_code)} · ${c.completed_count} cortes</span></span>
        ${c.account_status !== 'active' ? `<span class="chip ${CS[c.account_status][1]}">${CS[c.account_status][0]}</span>` : c.no_show_count ? `<span class="chip border-amber-500/40 text-amber-300">${c.no_show_count} no-show</span>` : ''}
        <span class="text-muted">›</span></button>`).join('')
    : '<div class="rounded-2xl border border-dashed border-line px-4 py-10 text-center text-sm text-muted">Sin resultados</div>';
}
$(root, '[data-search]').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = window.setTimeout(loadClients, 300); });
$$(root, '[data-filter]').forEach((b) => b.addEventListener('click', () => {
  filter = b.dataset.filter as typeof filter;
  $$(root, '[data-filter]').forEach((x) => (x.className = `chip min-h-9 px-4 ${x === b ? 'border-electric bg-electric text-white' : 'border-line text-muted'}`));
  loadClients();
}));
$(root, '[data-clients]').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-client]');
  if (b) openClient(clients[Number(b.dataset.client)]);
});

function openClient(c: any) {
  const [sl, sc] = CS[c.account_status];
  const stat = (l: string, v: string | number, warn = false) => `<div class="rounded-xl border border-line bg-navy-2 p-3 text-center"><p class="text-xl font-extrabold ${warn ? 'text-amber-300' : ''}">${v}</p><p class="text-[11px] text-muted">${l}</p></div>`;
  const stepper = (name: string, label: string, val: number, max: number) => `<div class="flex items-center justify-between rounded-xl border border-line bg-navy-2 p-2 pl-4"><span class="text-sm">${label}</span>
      <span class="flex items-center gap-1"><button type="button" data-step="${name}:-1" class="grid size-10 place-items-center rounded-lg bg-ink text-lg active:bg-line" aria-label="Menos">−</button><output data-out="${name}" data-max="${max}" class="w-8 text-center text-lg font-bold">${val}</output><button type="button" data-step="${name}:1" class="grid size-10 place-items-center rounded-lg bg-ink text-lg active:bg-line" aria-label="Más">+</button></span></div>`;
  const stBtn = (s: string, text: string, cls: string) => c.account_status !== s ? `<button data-status="${s}" class="${cls} flex-1">${text}</button>` : '';
  openSheet(`<div class="flex items-start justify-between gap-3"><div>${sheetTitle(`${esc(c.first_name)} ${esc(c.last_name)}`, `<span class="tracking-widest">${esc(c.client_code)}</span>`)}</div><span class="chip ${sc}">${sl}</span></div>
    <p class="mt-3 text-sm text-muted">${esc(c.email)}<br><a class="text-electric-hi" href="tel:${esc(c.phone)}">${esc(c.phone)}</a></p>
    <div class="mt-4 grid grid-cols-3 gap-2">${stat('Cortes', c.completed_count)}${stat('No-shows', c.no_show_count, c.no_show_count > 0)}${stat('Gratis', c.free_cuts_available)}</div>
    <p class="label mt-5">Fidelidad</p>
    <div class="space-y-2">${stepper('stamps', 'Sellos', c.stamps_count, 5)}${stepper('free', 'Cortes gratis', c.free_cuts_available, 50)}<button data-save class="btn-ghost w-full">Guardar sellos</button></div>
    <p class="label mt-5">Estado de la cuenta</p>
    <div class="flex gap-2">${stBtn('active', c.account_status === 'active' ? '' : 'Desbloquear', 'btn-primary')}${stBtn('restricted', 'Restringir', 'btn-ghost')}${stBtn('banned', 'Banear', 'btn-danger')}</div>${err}`, (body) => {
    body.addEventListener('click', async (e) => {
      const t = e.target as HTMLElement;
      const st = t.closest<HTMLElement>('[data-step]');
      if (st) {
        const [name, d] = st.dataset.step!.split(':');
        const out = body.querySelector<HTMLOutputElement>(`[data-out="${name}"]`)!;
        out.value = String(Math.min(Number(out.dataset.max), Math.max(0, Number(out.value) + Number(d))));
        return;
      }
      if (t.closest('[data-save]')) {
        const v = (n: string) => Number(body.querySelector<HTMLOutputElement>(`[data-out="${n}"]`)!.value);
        return void act('/api/admin/client-action', { id: c.id, action: 'adjust', stamps: v('stamps'), free_cuts: v('free') }, 'Sellos actualizados', loadClients);
      }
      const s = t.closest<HTMLElement>('[data-status]');
      if (s) {
        if (s.dataset.status === 'banned' && !confirm('¿Banear a este cliente? No podrá reservar online.')) return;
        act('/api/admin/client-action', { id: c.id, action: 'set_status', status: s.dataset.status }, 'Estado actualizado', loadClients);
      }
    });
  });
}

// ---------- MÉTRICAS ----------
const delta = (cur: number, prev: number) => (cur === prev ? '—' : prev === 0 ? (cur > 0 ? '+100%' : '—') : `${cur >= prev ? '+' : ''}${(((cur - prev) / prev) * 100).toFixed(0)}%`);
const dcls = (d: string) => (d.startsWith('-') ? 'text-red-300' : d === '—' ? 'text-muted' : 'text-emerald-400');

async function loadStats() {
  const r = await api('/api/admin/stats?months=6');
  if (!r.ok) return toast(r.data.message ?? 'Error al cargar métricas', false);
  statRows = r.data.months;
  const cur = statRows.at(-1), prev = statRows.at(-2) ?? { cuts: 0, revenue: 0, no_shows: 0, new_clients: 0 };
  $(root, '[data-hero]').textContent = money(Number(cur.revenue));
  const hd = delta(Number(cur.revenue), Number(prev.revenue));
  const heroDelta = $(root, '[data-hero-delta]');
  heroDelta.className = `text-sm ${dcls(hd)}`;
  heroDelta.textContent = `${hd} vs mes anterior (${money(Number(prev.revenue))})`;
  const mini = (l: string, v: number, p: number) => { const d = delta(v, p); return `<div class="rounded-2xl border border-line bg-navy p-3"><p class="text-[11px] text-muted">${l}</p><p class="text-xl font-extrabold">${v}</p><p class="text-[11px] ${dcls(d)}">${d}</p></div>`; };
  $(root, '[data-mini]').innerHTML = mini('Cortes', cur.cuts, prev.cuts) + mini('Nuevos', cur.new_clients, prev.new_clients) + mini('No-shows', cur.no_shows, prev.no_shows);
  $(root, '[data-table]').innerHTML = [...statRows].reverse().map((x) => `<div class="flex items-center justify-between border-b border-line/60 py-2.5 last:border-0"><span class="capitalize">${monthLabel(x.month)}</span><span class="text-muted">${x.cuts} cortes</span><b>${money(Number(x.revenue))}</b></div>`).join('');
  drawChart();
}
function drawChart() {
  const labels = statRows.map((x) => monthLabel(x.month));
  const data = statRows.map((x) => (metric === 'revenue' ? Number(x.revenue) : x.cuts));
  chart?.destroy();
  chart = new Chart($<HTMLCanvasElement>(root, '[data-chart]'), {
    type: 'bar',
    data: { labels, datasets: [{ data, backgroundColor: data.map((_, i) => (i === data.length - 1 ? '#2563EB' : '#1e3a8a')), borderRadius: 8, maxBarThickness: 36 }] },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, grid: { color: '#1c2740' } }, x: { grid: { display: false } } } },
  });
}
$$(root, '[data-metric]').forEach((b) => b.addEventListener('click', () => {
  metric = b.dataset.metric as typeof metric;
  $$(root, '[data-metric]').forEach((x) => { const on = x === b; x.setAttribute('aria-selected', String(on)); x.className = `min-h-9 rounded-lg text-sm font-semibold ${on ? 'bg-electric text-white' : 'text-muted'}`; });
  drawChart();
}));

// ---------- LOCAL ----------
async function loadShop() {
  const r = await api('/api/admin/services');
  if (r.ok) services = r.data.services;
}
$(root, '[data-row="qr"]').addEventListener('click', openQr);
$(root, '[data-row="services"]').addEventListener('click', openServices);

async function openQr() {
  const r = await api('/api/admin/qr');
  if (!r.ok) return toast(r.data.message ?? 'No se pudo leer el QR', false);
  openSheet(`${sheetTitle('QR del mostrador', 'Al regenerarlo, el anterior deja de funcionar')}
    <div data-qr class="mx-auto mt-4 aspect-square w-60 overflow-hidden rounded-2xl bg-white p-2">${r.data.svg}</div>
    <p class="mt-2 text-center text-xs text-muted">Generado: ${new Date(r.data.rotated_at).toLocaleString('es-SV')}</p>
    <label class="mt-4 flex min-h-12 items-center justify-between rounded-xl border border-line bg-navy-2 px-4 text-sm"><span>Rotar automáticamente cada día</span><input data-daily type="checkbox" class="size-5 accent-[#2563EB]" ${r.data.rotate_daily ? 'checked' : ''} /></label>
    ${err}<button data-rotate class="btn-primary mt-2 w-full">Regenerar QR</button>`, (body) => {
    body.querySelector('svg')?.setAttribute('class', 'h-full w-full');
    body.querySelector('[data-daily]')!.addEventListener('change', async (e) => {
      const on = (e.target as HTMLInputElement).checked;
      const x = await api('/api/admin/qr', 'POST', { action: on ? 'daily_on' : 'daily_off' });
      toast(x.ok ? 'Preferencia guardada' : x.data.message ?? 'Error', x.ok);
    });
    body.querySelector('[data-rotate]')!.addEventListener('click', async () => {
      if (!confirm('Se invalidará el QR actual. ¿Regenerar?')) return;
      const x = await api('/api/admin/qr', 'POST', { action: 'rotate' });
      if (x.ok) { toast('QR regenerado'); openQr(); }
    });
  });
}

function openServices() {
  const list = services.map((s) => `<div data-svc="${s.id}" class="grid grid-cols-[1fr_4.5rem] gap-2 rounded-2xl border border-line bg-navy-2 p-3">
      <input data-n class="input !min-h-10" value="${esc(s.name)}" maxlength="60" aria-label="Nombre" />
      <input data-p class="input !min-h-10" type="number" min="0" step="0.5" value="${s.price}" aria-label="Precio" />
      <label class="flex items-center gap-2 text-xs text-muted"><input data-a type="checkbox" class="size-5 accent-[#2563EB]" ${s.active ? 'checked' : ''} /> Activo</label>
      <button data-save class="btn-ghost !min-h-10">Guardar</button></div>`).join('');
  openSheet(`${sheetTitle('Servicios y precios')}<div class="mt-4 space-y-2">${list}</div>
    <form data-new class="mt-4 grid grid-cols-[1fr_4.5rem] gap-2 border-t border-line pt-4" novalidate>
      <input name="name" class="input" placeholder="Nuevo servicio" maxlength="60" /><input name="price" class="input" type="number" min="0" step="0.5" placeholder="$" />
      ${err.replace('<p', '<p class="col-span-2"').replace('class="min-h-5', 'class="min-h-5')}<button class="btn-primary col-span-2">Agregar servicio</button></form>`, (body) => {
    body.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-save]');
      if (!b) return;
      const row = b.closest<HTMLElement>('[data-svc]')!;
      act('/api/admin/services', {
        id: row.dataset.svc, name: row.querySelector<HTMLInputElement>('[data-n]')!.value.trim(),
        price: Number(row.querySelector<HTMLInputElement>('[data-p]')!.value), active: row.querySelector<HTMLInputElement>('[data-a]')!.checked, duration_minutes: 30,
      }, 'Servicio guardado', loadShop);
    });
    body.querySelector<HTMLFormElement>('[data-new]')!.addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.currentTarget as HTMLFormElement;
      const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value.trim();
      act('/api/admin/services', { name: v('name'), price: Number(v('price')), active: true, duration_minutes: 30 }, 'Servicio agregado', loadShop);
    });
  });
}

// Arranque
api('/api/admin/services').then((r) => { if (r.ok) services = r.data.services; });
loadAgenda();
setInterval(() => { if (document.visibilityState === 'visible' && view === 'agenda' && sheet.hidden) loadAgenda(); }, 30000);
