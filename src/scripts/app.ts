import { api, $, $$, esc, money, setBusy } from './api';
import { takeToken } from './turnstile';
import { mountSlotPicker, type Selection } from './slots';

type Appt = { manage_token: string; date: string; time: string; service: string; price: number; reschedules_left: number; can_change: boolean };
type Me = {
  client: { first_name: string; last_name: string; phone: string; completed_count: number; account_status: 'active' | 'restricted' | 'banned' };
  appointment: Appt | null;
  loyalty: { stamps_count: number; free_cuts_available: number; stamps_per_card: number; can_stamp_today: boolean };
  settings: { min_reschedule_hours: number; max_reschedules: number };
};

const root = document.getElementById('app')!;
const sheet = document.querySelector<HTMLElement>('[data-sheet]')!;
const sheetBody = $(sheet, '[data-sheet-body]');
const toastEl = document.querySelector<HTMLElement>('[data-toast]')!;

let me: Me | null = null;
let pendingPhone = '';
let pendingQr: string | null = new URL(location.href).searchParams.get('t');
if (pendingQr) history.replaceState(null, '', location.pathname);

// ---------- utilidades ----------
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const dateShort = (d: string) => cap(new Intl.DateTimeFormat('es-SV', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z')).replace(/[.,]/g, ''));
const dateLong = (d: string) => cap(new Intl.DateTimeFormat('es-SV', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(d + 'T00:00:00Z')));
const timeLabel = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
const fmtPhone = (p: string) => { const n = p.replace(/^\+503/, ''); return /^\d{8}$/.test(n) ? `+503 ${n.slice(0, 4)} ${n.slice(4)}` : p; };

let toastTimer: number | undefined;
function toast(msg: string, ok = true) {
  toastEl.textContent = msg;
  toastEl.className = `fixed inset-x-4 top-4 z-50 mx-auto w-fit max-w-[92vw] rounded-2xl border px-4 py-2.5 text-center text-sm font-medium shadow-xl ${ok ? 'border-ub-sky/40 bg-ub-surface2 text-slate-100' : 'border-red-400/40 bg-red-950 text-red-200'}`;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastEl.hidden = true), 4200);
}

let onSheetClose: (() => void) | null = null;
function openSheet(html: string, bind?: (body: HTMLElement) => void, onClose?: () => void) {
  sheetBody.innerHTML = html;
  onSheetClose = onClose ?? null;
  sheet.hidden = false;
  document.body.style.overflow = 'hidden';
  bind?.(sheetBody);
}
function closeSheet() {
  if (sheet.hidden) return;
  const cb = onSheetClose; onSheetClose = null;
  sheet.hidden = true; sheetBody.innerHTML = ''; document.body.style.overflow = '';
  cb?.();
}
$(sheet, '[data-sheet-close]').addEventListener('click', closeSheet);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

// ---------- vistas ----------
function show(v: string) {
  $$(root, '[data-view]').forEach((el) => {
    const on = el.dataset.view === v;
    el.hidden = !on;
    if (on) { el.classList.remove('view-in'); void el.offsetWidth; el.classList.add('view-in'); }
  });
  const withHeader = v === 'book' || v === 'home';
  $(root, '[data-header]').hidden = !withHeader;
  $(root, '[data-switch]').hidden = v !== 'book';
  window.scrollTo({ top: 0 });
}

async function loadMe() {
  const r = await api<any>('/api/me');
  me = r.ok ? (r.data as Me) : null;
  return r.ok;
}

function route() {
  if (!me) { show('identify'); return; }
  if (pendingQr || me.appointment) { renderHome(); show('home'); afterHome(); }
  else { renderBook(); show('book'); }
}

// ---------- 1 · Teléfono ----------
const idForm = $<HTMLFormElement>(root, '[data-identify]');
idForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $(idForm, '[data-error]'); const btn = $<HTMLButtonElement>(idForm, '[data-submit]');
  err.textContent = '';
  const raw = (idForm.elements.namedItem('phone') as HTMLInputElement).value.trim();
  if (raw.replace(/\D/g, '').length < 8) return void (err.textContent = 'Ingresa tu número de 8 dígitos.');
  setBusy(btn, true, 'Verificando…');
  let tok = '';
  try { tok = await takeToken(); } catch { setBusy(btn, false, 'Continuar'); return void (err.textContent = 'No pudimos verificar el captcha. Recarga la página.'); }
  const r = await api<any>('/api/identify', 'POST', { phone: raw, turnstile_token: tok });
  setBusy(btn, false, 'Continuar');
  if (!r.ok) return void (err.textContent = r.data.message ?? 'No se pudo continuar.');
  if (r.data.registered) { await loadMe(); route(); return; }
  pendingPhone = r.data.phone;
  $(root, '[data-reg-phone]').textContent = fmtPhone(pendingPhone);
  show('register');
});

// ---------- 2 · Registro ----------
const regForm = $<HTMLFormElement>(root, '[data-register]');
$(root, '[data-change-phone]').addEventListener('click', () => show('identify'));
regForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $(regForm, '[data-error]'); const btn = $<HTMLButtonElement>(regForm, '[data-submit]');
  err.textContent = '';
  const v = (n: string) => (regForm.elements.namedItem(n) as HTMLInputElement).value.trim();
  if (!v('first_name') || !v('last_name') || !v('email')) return void (err.textContent = 'Completa todos los campos.');
  setBusy(btn, true, 'Guardando…');
  let tok = '';
  try { tok = await takeToken(); } catch { setBusy(btn, false, 'Guardar y continuar'); return void (err.textContent = 'No pudimos verificar el captcha. Recarga la página.'); }
  const r = await api<any>('/api/register', 'POST', { phone: pendingPhone, first_name: v('first_name'), last_name: v('last_name'), email: v('email'), turnstile_token: tok });
  setBusy(btn, false, 'Guardar y continuar');
  if (!r.ok) return void (err.textContent = r.data.message ?? 'No se pudo guardar.');
  await loadMe(); route();
});

// ---------- 3 · Agendar ----------
let step = 1;
let selection: Selection = null;
let picker: ReturnType<typeof mountSlotPicker> | null = null;
const next1 = $<HTMLButtonElement>(root, '[data-step="1"] [data-next]');
const next2 = $<HTMLButtonElement>(root, '[data-step="2"] [data-next]');
const backBtn = $<HTMLButtonElement>(root, '[data-back]');
const service = () => root.querySelector<HTMLInputElement>('input[name="service"]:checked');

function goStep(n: number) {
  step = n;
  $$(root, '[data-step]').forEach((el) => (el.hidden = el.dataset.step !== String(n)));
  backBtn.hidden = n === 1;
  $(root, '[data-step-label]').textContent = `Paso ${n} de 3`;
  $$(root, '[data-bar]').forEach((b, i) => (b.className = `h-1 flex-1 rounded-full ${i < n ? 'bg-ub-sky' : 'bg-ub-line'}`));
  if (n === 3 && selection) {
    const s = service()!;
    $(root, '[data-sum-service]').textContent = s.dataset.name ?? '';
    $(root, '[data-sum-when]').textContent = `${dateLong(selection.date)} · ${timeLabel(selection.time)}`;
    $(root, '[data-sum-price]').textContent = money(Number(s.dataset.price));
    $(root, '[data-rules]').textContent = me ? `Podrás reagendar hasta ${me.settings.max_reschedules} veces y cancelar hasta ${me.settings.min_reschedule_hours} h antes.` : '';
    $(root, '[data-step="3"] [data-error]').textContent = '';
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
backBtn.addEventListener('click', () => goStep(step - 1));
$$(root, 'input[name="service"]').forEach((r) => r.addEventListener('change', () => (next1.disabled = false)));
next1.addEventListener('click', () => goStep(2));
next2.addEventListener('click', () => goStep(3));

function renderBook() {
  const blocked = me!.client.account_status !== 'active';
  $(root, '[data-blocked]').hidden = !blocked;
  $(root, '[data-wizard]').hidden = blocked;
  if (!blocked && !picker) {
    picker = mountSlotPicker($(root, '[data-slot-picker]'), (s) => { selection = s; next2.disabled = !s; }, 'ub');
  }
  goStep(1);
}

$<HTMLButtonElement>(root, '[data-confirm]').addEventListener('click', async (e) => {
  const btn = e.currentTarget as HTMLButtonElement;
  const err = $(root, '[data-step="3"] [data-error]');
  err.textContent = '';
  if (!selection || !service()) return;
  setBusy(btn, true, 'Reservando…');
  const r = await api<any>('/api/book', 'POST', { service_id: service()!.value, date: selection.date, time: selection.time });
  setBusy(btn, false, 'Confirmar reserva');
  if (!r.ok) {
    if (r.status === 401) { me = null; return route(); }
    err.textContent = r.data.message ?? 'No se pudo reservar.';
    if (['SLOT_TAKEN', 'SLOT_INVALID'].includes(r.data.code)) { picker?.reset(); goStep(2); }
    if (r.data.code === 'MAX_ACTIVE_BOOKINGS') { await loadMe(); route(); }
    return;
  }
  // Cita lista: se limpia el asistente y se muestra el inicio.
  selection = null; next1.disabled = true; next2.disabled = true;
  $$<HTMLInputElement>(root, 'input[name="service"]').forEach((i) => (i.checked = false));
  picker?.reset();
  await loadMe(); route();
  toast('¡Cita confirmada! 🎉');
});

// ---------- 4 · Inicio ----------
const SCISSORS = '<svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88M14.47 14.48 20 20M8.12 8.12 12 12"/></svg>';
const GIFT = '<svg viewBox="0 0 24 24" class="size-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>';

function apptCard(a: Appt) {
  let actions = '';
  if (!a.can_change) {
    actions = `<p class="rounded-xl bg-ub-surface2 px-3 py-2.5 text-sm text-ub-mute">Faltan menos de ${me!.settings.min_reschedule_hours} h para tu cita. Para cambios, contacta al local.</p>`;
  } else {
    actions = `<div class="flex items-center gap-2">
      ${a.reschedules_left > 0 ? '<button data-act="resched" class="ub-btn-ghost !min-h-11 flex-1 !text-sm">Reagendar</button>' : ''}
      <button data-act="cancel" class="min-h-11 flex-1 rounded-2xl px-4 text-sm font-semibold text-red-300 active:bg-red-500/10">Cancelar cita</button></div>
      ${a.reschedules_left === 0 ? '<p class="mt-2 text-xs text-ub-mute">Ya usaste tus reagendaciones online.</p>' : `<p class="mt-2 text-xs text-ub-mute">Te ${a.reschedules_left === 1 ? 'queda 1 reagendación' : `quedan ${a.reschedules_left} reagendaciones`}.</p>`}`;
  }
  return `<div class="ub-card">
    <div class="flex items-start justify-between gap-3">
      <div><p class="text-xs font-semibold uppercase tracking-widest text-ub-sky">Próxima cita</p>
        <p class="mt-1 text-2xl font-extrabold tracking-tight">${dateShort(a.date)}</p><p class="text-lg font-semibold text-slate-300">${timeLabel(a.time)}</p></div>
      <span class="ub-chip border-emerald-400/30 bg-emerald-400/10 text-emerald-300">Confirmada</span>
    </div>
    <p class="mt-2 text-sm text-ub-mute">${esc(a.service)} · ${money(a.price)}</p>
    <div class="my-4 h-px bg-ub-line"></div>${actions}</div>`;
}

function bookCta() {
  const restricted = me!.client.account_status !== 'active';
  return `<div class="ub-card space-y-3">
    <div><p class="text-xs font-semibold uppercase tracking-widest text-ub-sky">Tu próximo corte</p>
    <p class="mt-1 text-xl font-bold">${restricted ? 'Reserva online restringida' : 'No tienes citas agendadas'}</p>
    <p class="mt-1 text-sm text-ub-mute">${restricted ? 'Contacta al local o realiza un anticipo para volver a agendar.' : 'Elige servicio, día y hora en menos de un minuto.'}</p></div>
    ${restricted ? '' : '<button data-act="book" class="ub-btn-primary">Agendar cita</button>'}</div>`;
}

function loyaltyCard() {
  const l = me!.loyalty;
  const left = Math.max(0, l.stamps_per_card - l.stamps_count);
  const cells = Array.from({ length: l.stamps_per_card }, (_, i) => i < l.stamps_count
    ? `<span class="grid aspect-square place-items-center rounded-xl bg-ub-sky text-ub-ink">${SCISSORS}</span>`
    : `<span class="grid aspect-square place-items-center rounded-xl border border-dashed border-ub-line text-xs font-semibold text-ub-mute">${i + 1}</span>`).join('');
  const gift = l.free_cuts_available > 0
    ? `<span class="grid aspect-square place-items-center rounded-xl bg-white text-ub-ink">${GIFT}</span>`
    : `<span class="grid aspect-square place-items-center rounded-xl border border-dashed border-ub-sky/50 text-ub-sky">${GIFT}</span>`;
  const free = l.free_cuts_available > 0
    ? `<p class="mt-4 rounded-xl border border-ub-sky/30 bg-ub-sky/10 px-3 py-2.5 text-sm font-semibold text-ub-sky">🎁 Tienes ${l.free_cuts_available} corte${l.free_cuts_available === 1 ? '' : 's'} gratis. Avísale a tu barbero.</p>` : '';
  const action = l.can_stamp_today
    ? '<button data-act="scan" class="ub-btn-primary mt-4">Sellar mi corte de hoy</button>'
    : '<p class="mt-4 text-xs text-ub-mute">Después de tu corte, escanea el QR del mostrador para recibir tu sello.</p>';
  return `<div class="ub-card">
    <div class="flex items-start justify-between gap-3">
      <div><h2 class="text-lg font-bold">Tarjeta de sellos</h2>
        <p class="text-sm text-ub-mute">${left === 0 ? '¡Completaste tu tarjeta!' : `Te ${left === 1 ? 'falta 1 corte' : `faltan ${left} cortes`} para 1 gratis`}</p></div>
      <p class="text-2xl font-extrabold text-ub-sky">${l.stamps_count}<span class="text-base text-ub-mute">/${l.stamps_per_card}</span></p>
    </div>
    <div class="mt-4 grid gap-2" style="grid-template-columns:repeat(${l.stamps_per_card + 1},minmax(0,1fr))">${cells}${gift}</div>${free}${action}</div>`;
}

function renderHome() {
  if (!me) return;
  const c = me.client;
  $(root, '[data-client-name]').textContent = `${c.first_name} ${c.last_name}`;
  $(root, '[data-welcome]').textContent = c.completed_count > 0 ? 'Bienvenido de nuevo' : 'Bienvenido';
  $(root, '[data-cuts]').textContent = `${c.completed_count} ${c.completed_count === 1 ? 'corte' : 'cortes'}`;
  $(root, '[data-phone]').textContent = fmtPhone(c.phone);
  $(root, '[data-appt]').innerHTML = me.appointment ? apptCard(me.appointment) : bookCta();
  $(root, '[data-loyalty]').innerHTML = loyaltyCard();
}

function afterHome() {
  if (pendingQr) { const t = pendingQr; pendingQr = null; void stamp(t); }
}

async function refreshHome() { await loadMe(); route(); }

root.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
  if (!b || !me) return;
  const act = b.dataset.act;
  if (act === 'book') { renderBook(); show('book'); }
  else if (act === 'resched' && me.appointment) openResched(me.appointment);
  else if (act === 'cancel' && me.appointment) openCancel(me.appointment);
  else if (act === 'scan') void openScan();
});

$(root, '[data-switch]').addEventListener('click', () => { renderHome(); show('home'); });
$(root, '[data-logout]').addEventListener('click', async () => {
  await api('/api/logout', 'POST', {});
  me = null; pendingQr = null; pendingPhone = '';
  (idForm.elements.namedItem('phone') as HTMLInputElement).value = '';
  show('identify');
});

// ---------- Reagendar / Cancelar / Sellar (hojas) ----------
const sheetTitle = (t: string, sub = '') => `<h2 class="text-2xl font-extrabold tracking-tight">${t}</h2>${sub ? `<p class="mt-1 text-sm text-ub-mute">${sub}</p>` : ''}`;
const sheetErr = '<p data-sheet-error role="alert" class="mt-2 min-h-5 text-center text-sm text-red-300"></p>';

function openResched(a: Appt) {
  openSheet(`${sheetTitle('Reagendar cita', `Actual: ${dateShort(a.date)} · ${timeLabel(a.time)}`)}
    <div data-slot-picker class="mt-5">
      <p class="ub-label">Día</p>
      <div data-days class="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2"><p class="text-sm text-ub-mute">Cargando…</p></div>
      <p class="ub-label mt-3">Hora</p>
      <div data-slots class="grid grid-cols-3 gap-2"></div>
      <p data-slots-hint></p>
    </div>${sheetErr}
    <button data-confirm class="ub-btn-primary mt-2" disabled>Confirmar nuevo horario</button>`, (body) => {
    let sel: Selection = null;
    const btn = $<HTMLButtonElement>(body, '[data-confirm]');
    mountSlotPicker($(body, '[data-slot-picker]'), (s) => { sel = s && !(s.date === a.date && s.time === a.time) ? s : null; btn.disabled = !sel; }, 'ub');
    btn.addEventListener('click', async () => {
      if (!sel) return;
      setBusy(btn, true, 'Guardando…');
      const r = await api<any>('/api/reschedule', 'POST', { manage_token: a.manage_token, date: sel.date, time: sel.time });
      if (r.ok) { closeSheet(); await refreshHome(); toast('Cita reagendada ✔'); return; }
      setBusy(btn, false, 'Confirmar nuevo horario');
      $(body, '[data-sheet-error]').textContent = r.data.message ?? 'No se pudo reagendar.';
      if (['TOO_LATE', 'RESCHEDULE_LIMIT', 'BAD_STATE', 'NOT_FOUND'].includes(r.data.code)) setTimeout(async () => { closeSheet(); await refreshHome(); }, 1800);
    });
  });
}

function openCancel(a: Appt) {
  openSheet(`${sheetTitle('¿Cancelar tu cita?', `${dateShort(a.date)} · ${timeLabel(a.time)} · ${esc(a.service)}`)}
    <p class="mt-3 text-sm text-ub-mute">Tu horario quedará libre y podrás agendar otro cuando quieras.</p>${sheetErr}
    <div class="mt-3 space-y-2"><button data-yes class="ub-btn-danger">Sí, cancelar cita</button><button data-no class="ub-btn-ghost">Mantener mi cita</button></div>`, (body) => {
    $(body, '[data-no]').addEventListener('click', closeSheet);
    const yes = $<HTMLButtonElement>(body, '[data-yes]');
    yes.addEventListener('click', async () => {
      setBusy(yes, true, 'Cancelando…');
      const r = await api<any>('/api/cancel', 'POST', { manage_token: a.manage_token });
      if (r.ok) { closeSheet(); await refreshHome(); toast('Cita cancelada'); return; }
      setBusy(yes, false, 'Sí, cancelar cita');
      $(body, '[data-sheet-error]').textContent = r.data.message ?? 'No se pudo cancelar.';
    });
  });
}

async function stamp(qr: string) {
  const r = await api<any>('/api/scan-stamp', 'POST', { qr });
  if (r.status === 401) { me = null; return route(); }
  if (!r.ok) return toast(r.data.message ?? 'No se pudo sellar.', false);
  await loadMe(); renderHome();
  toast(r.data.free_cut_earned ? '¡Tarjeta completa! Ganaste un corte gratis 🎉' : '¡Sello agregado!');
}

async function openScan() {
  let scanner: any = null;
  const stop = async () => { try { await scanner?.stop(); scanner?.clear(); } catch { /* ya detenido */ } scanner = null; };
  openSheet(`${sheetTitle('Sellar mi corte', 'Apunta la cámara al QR del mostrador.')}
    <div class="mt-4 overflow-hidden rounded-2xl border border-ub-line"><div id="qr-reader" class="w-full"></div></div>${sheetErr}
    <button data-close class="ub-btn-ghost mt-2">Cerrar</button>`, (body) => {
    $(body, '[data-close]').addEventListener('click', closeSheet);
  }, () => void stop());
  try {
    const { Html5Qrcode } = await import('html5-qrcode');
    scanner = new Html5Qrcode('qr-reader');
    await scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 240, height: 240 } },
      async (text: string) => { closeSheet(); await stamp(text); }, () => {});
  } catch {
    const e = sheetBody.querySelector('[data-sheet-error]');
    if (e) e.textContent = 'No pudimos abrir la cámara. Dale permiso al navegador o escanea el QR con la cámara de tu teléfono.';
  }
}

// ---------- arranque ----------
(async () => {
  await loadMe();
  route();
})();
