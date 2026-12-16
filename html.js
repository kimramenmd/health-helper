// Безопасная сборка HTML: всё, что подставлено в html`…`, экранируется,
// кроме вложенных html`…` и raw() из нашего же кода (иконки). Текст из данных сюда попадает только экранированным.

class Safe {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' };

export function esc(v) {
  return String(v).replace(/[&<>"'`]/g, (c) => ESC[c]);
}

/** Только для разметки, написанной в коде (не для данных). */
export const raw = (s) => new Safe(String(s));

function part(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  return esc(v);
}

export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += part(v) + strings[i + 1]; });
  return new Safe(out);
}
