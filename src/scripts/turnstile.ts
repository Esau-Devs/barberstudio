/** Cloudflare Turnstile en modo invisible (solo muestra desafío si hace falta). */
declare global { interface Window { turnstile?: any; onloadTurnstile?: () => void } }

let widgetId: string | undefined;
let token: string | null = null;
let waiters: Array<(t: string) => void> = [];
let host: HTMLElement | null = null;
let siteKey = '';

function render() {
  if (!window.turnstile || !host || widgetId) return;
  widgetId = window.turnstile.render(host, {
    sitekey: siteKey,
    appearance: 'interaction-only',
    callback: (t: string) => {
      token = t;
      waiters.splice(0).forEach((w) => w(t));
    },
    'expired-callback': () => { token = null; },
    'error-callback': () => { token = null; },
  });
}

export function initTurnstile(el: HTMLElement) {
  host = el;
  siteKey = el.dataset.sitekey ?? '';
  if (window.turnstile) return render();
  if (!document.querySelector('script[data-turnstile]')) {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.dataset.turnstile = '1';
    s.onload = render;
    document.head.appendChild(s);
  } else {
    document.querySelector('script[data-turnstile]')!.addEventListener('load', render);
  }
}

/** Devuelve un token de un solo uso y reinicia el widget para el siguiente intento. */
export async function takeToken(): Promise<string> {
  const t = token ?? (await new Promise<string>((resolve, reject) => {
    waiters.push(resolve);
    setTimeout(() => reject(new Error('turnstile-timeout')), 15000);
  }));
  token = null;
  if (widgetId && window.turnstile) window.turnstile.reset(widgetId);
  return t;
}
