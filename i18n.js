// One shared locale for replay, live controls and figures. Changing it never reloads a flight.
let language = 'en';
const listeners = new Set();
export const t = (zh, en) => language === 'zh' ? zh : en;
export function onLanguageChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function setLanguage(next) {
  if (!['en','zh'].includes(next)) return;
  language = next;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = t('zh-CN','en');
    document.querySelectorAll('[data-lang]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.lang === language));
    });
  }
  listeners.forEach(fn => fn(language));
}
export function bindPage() {
  const strings = [];
  for (const [data, attr] of [['data-zh', 'textContent'], ['data-zh-title','title'], ['data-zh-label','aria-label'], ['data-zh-alt','alt']]) {
    for (const el of document.querySelectorAll('[' + data + ']')) {
      const en = attr === 'textContent' ? el.textContent : el.getAttribute(attr);
      const zh = el.getAttribute(data);
      strings.push(() => {
        if (!el.isConnected) return;
        if (attr === 'textContent') el.textContent = t(zh, en);
        else el.setAttribute(attr, t(zh,en));
      });
    }
  }
  document.querySelectorAll('[data-lang]').forEach(el => el.addEventListener('click', () => setLanguage(el.dataset.lang)));
  onLanguageChange(() => strings.forEach(apply => apply()));
}
