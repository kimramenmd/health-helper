// Три базовых набора подготовки (ТЗ, п.27) и совместимость подготовки. Перенос labs/prep.py.

const KAL = {
  id: 'kal',
  title: 'Кал, общие правила',
  steps: [
    'Контейнер стерильный из аптеки, не домашняя банка',
    'Не дезинфицировать контейнер ничем',
    'Сбор утром, объём с грецкий орех, не более трети контейнера',
    'Не допускать попадания мочи и воды',
    'Доставить в лабораторию в течение 1–2 часов',
    'Если не успеваете, хранить в холодильнике, не в морозилке',
  ],
  bring: ['Контейнер с материалом', 'Назначение врача'],
  avoid_before: [
    { text: 'Антибиотики и противогрибковые — минимум за 3 дня', days: 3 },
    { text: 'Слабительные и ректальные свечи — за 3 дня', days: 3 },
  ],
  buy_ahead: ['стерильный контейнер для кала в аптеке'],
  morning: [
    'Собрать кал в стерильный контейнер, не больше трети',
    'Отвезти в лабораторию в течение 1–2 часов',
  ],
  fasting: false,
  before_time: null,
};

const BLOOD_FASTING = {
  id: 'blood_fasting',
  title: 'Кровь натощак',
  steps: [
    'Голод 8–12 часов',
    'Воду обычную пить можно и нужно',
    'Нельзя чай, кофе, сок, жвачку',
    'Приходить утром',
  ],
  bring: ['Назначение врача'],
  avoid_before: [
    { text: 'Добавки с биотином и B12 — за 3–5 дней', days: 5 },
    { text: 'Тяжёлая тренировка — за 48–72 часа', days: 3 },
    { text: 'Жирная пища накануне вечером', days: 1 },
  ],
  buy_ahead: [],
  morning: [
    'Не есть; чай, кофе, сок и жвачку — нельзя',
    'Воду пить можно',
  ],
  fasting: true,
  before_time: null,
};

const BLOOD_HORMONES = {
  id: 'blood_hormones',
  title: 'Кровь на гормоны',
  steps: ['Забор строго до 10:00', ...BLOOD_FASTING.steps],
  bring: [...BLOOD_FASTING.bring],
  avoid_before: [...BLOOD_FASTING.avoid_before],
  buy_ahead: [],
  morning: ['Успеть сдать кровь до 10:00', ...BLOOD_FASTING.morning],
  fasting: true,
  before_time: '10:00',
};

const deepFreeze = (o) => {
  Object.values(o).forEach((v) => { if (v && typeof v === 'object') deepFreeze(v); });
  return Object.freeze(o);
};

export const PREPS = new Map([KAL, BLOOD_FASTING, BLOOD_HORMONES].map((p) => [p.id, deepFreeze(p)]));

/** PREPS.get(prep_id): null вместо undefined, без доступа к служебным полям объекта. */
export function getPrep(id) {
  return PREPS.get(id) ?? null;
}

// Какие подготовки можно совместить в одном походе (кроме одинаковых).
// Кал + кровь: подготовки не мешают друг другу — приносим контейнер и сдаём кровь натощак.
const pairKey = (a, b) => [a, b].sort().join('|');
const COMPATIBLE = new Set([
  pairKey('blood_fasting', 'blood_hormones'),
  pairKey('kal', 'blood_fasting'),
  pairKey('kal', 'blood_hormones'),
]);

export function prepsCompatible(a, b) {
  if (a === b || a == null || b == null) return true;
  return COMPATIBLE.has(pairKey(a, b));
}
