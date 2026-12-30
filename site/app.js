/* FaceRoom · кабинет управляющего.

   Данные лежат рядом в data.enc.json зашифрованными (PBKDF2-SHA256 + AES-256-GCM):
   репозиторий публичный, а в данных телефоны клиентов. Расшифровка — здесь, в
   браузере, паролем управляющих; наружу ничего не отправляется.

   Весь текст из данных (имена, заметки, отзывы) вставляется через textContent:
   это чужой текст, и разметкой он быть не должен. */
"use strict";

let DATA = null;          // то, что показывает раздел: студии сети или, если выбран город, — города
let ALL = null;           // всё, что пришло в файле (см. «Другие города»)
// Чья это страница: FaceRoom (по умолчанию) или клиника METOD iki. Подписи и
// набор разделов приходят в самих данных (payload.org из cs_dashboard/build_data.py),
// поэтому app.js у обеих страниц один и тот же.
const ORG_DEFAULT = { id: "faceroom", name: "FaceRoom", all_label: "Вся сеть", doworks: true,
                      doworks_by: "управляющими",
                      reviews_sources: "YClients и карты (Яндекс Карты, 2ГИС)" };
const org = () => Object.assign({}, ORG_DEFAULT, (DATA && DATA.org) || {});
const state = { tab: "calls", studio: "", allCities: false, period: "cur_week", query: "",
                otherPeriod: "today",                      // период «Плана коммуникаций», см. switchTab
                planFilter: { type: new Set(), status: new Set(), outcome: new Set() }, planGrain: "day",
                tagFilter: { calls: new Set(), messages: new Set() }, listFilter: {}, reviewsKind: "public", admin: "",
                dynSlice: { messages: "day", calls: "day" },
                // «Конверсии» клиники: режим (contacts — по обращениям, people — по клиентам), канал, группа
                funnelMode: "contacts", funnelChannel: "", funnelGroup: "" };

// ── Мелочи ─────────────────────────────────────────────────────────────────
const $ = sel => document.querySelector(sel);

function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "style") n.style.cssText = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return n;
}
const svgEl = (tag, attrs) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
  return n;
};
const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля",
                "августа", "сентября", "октября", "ноября", "декабря"];
const WEEKDAYS = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
const parseDay = s => new Date(s + "T12:00:00");
const iso = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return iso(d); };
const dayRange = (a, b) => { const out = []; for (let d = a; d <= b; d = addDays(d, 1)) out.push(d); return out; };
const short = s => `${s.slice(8, 10)}.${s.slice(5, 7)}`;
const longDay = s => { const d = parseDay(s); return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${WEEKDAYS[d.getDay()]}`; };
const pct = (a, b) => (b ? Math.round(100 * a / b) : null);
const fmtPct = v => (v === null || v === undefined ? "—" : `${v}%`);
const sum = arr => arr.reduce((a, b) => a + b, 0);

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

// Телефон в таблицах ведёт не на звонок, а в карточку клиента —
// запись разговора в Мегафоне или карточку в YClients. Аккаунт один на всю
// сеть (поправьте MEGAFON_BASE/YCLIENTS_GROUP, если для каких-то студий он другой).
const MEGAFON_BASE = "https://vats758751.megapbx.ru/#/history";
const YCLIENTS_GROUP = "187230";
// «⋮ → Не ошибка»: пишет в doworks_write (Yandex Cloud Function, репозиторий
// wahelp-daily-bot/cs_dashboard/) — статья с инструкцией по деплою там же.
const DOWORKS_URL = "https://functions.yandexcloud.net/d4ea62enn93ncfu2t2rl";
// Чем страница подтверждает право отмечать. FaceRoom — паролем управляющих (он же
// открывает страницу). Клиника METOD iki — токеном из своих расшифрованных данных
// (payload.org.doworks_token): её пароль в функцию отметок не заводили. Поле org
// говорит функции, чьи это отметки, — они хранятся раздельно.
function doworksAuth() {
  let password = "";
  try { password = sessionStorage.getItem("fr-cs") || ""; } catch (e) { /* ничего */ }
  const o = org();
  return o.doworks_token ? { org: o.id, token: o.doworks_token } : { org: o.id, password };
}
function externalPhoneLink(ch, raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (!d) return null;
  const pretty = d.length === 11 && d[0] === "7"
    ? `+7 ${d.slice(1, 4)} ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}` : `+${d}`;
  const href = ch === "calls"
    ? `${MEGAFON_BASE}?type=external&direction=total&searchQuery=${d}`
    : `https://yclients.ru/group_clients/${YCLIENTS_GROUP}?page=1&name=${d}`;
  return el("a", { href, target: "_blank", rel: "noopener" }, pretty);
}

// ── Расшифровка ────────────────────────────────────────────────────────────
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function decrypt(blob, password) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: b64(blob.salt), iterations: blob.kdf.iterations, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(blob.iv) }, key, b64(blob.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

async function enter(password) {
  const msg = $("#gateMsg"), btn = $("#enter");
  msg.className = ""; msg.textContent = "Открываю…"; btn.disabled = true;
  try {
    const resp = await fetch("data.enc.json", { cache: "no-store" });
    if (!resp.ok) throw new Error("nodata");
    const blob = await resp.json();
    try { DATA = ALL = await decrypt(blob, password); }
    catch (e) { throw new Error("password"); }
    try { sessionStorage.setItem("fr-cs", password); } catch (e) { /* приватный режим */ }
    $("#gate").hidden = true; $("#app").hidden = false;
    start();
  } catch (e) {
    msg.className = "err";
    msg.textContent = e.message === "password" ? "Неверный пароль"
      : "Данные пока не опубликованы — попробуйте позже";
    try { sessionStorage.removeItem("fr-cs"); } catch (x) { /* ничего */ }
  } finally { btn.disabled = false; }
}

// ── Другие города ──────────────────────────────────────────────────────────
// Заказчица, 28.12.2026: «Переписки» и «Отзывы» остальных городов — в этом же отчёте, в списке студий «как у ЛК»,
// но по умолчанию — СПб + Москва, как раньше. Города лежат в данных отдельно от сети (payload.cities, устройство то
// же, что у самих данных), и раздел показывает либо сеть, либо города: render() подставляет нужное в DATA. Поэтому в
// цифры сети они не попадают ни в одном разделе.
// ── города: начало ──
const CITY_TABS = ["messages", "reviews"];
const ALL_CITIES = "*";                                   // «Все города» в списке студий
const cityStudios = () => ((ALL && ALL.cities) || {}).studios || [];
const hasCities = tab => CITY_TABS.includes(tab) && cityStudios().length > 0;
const inCities = () => hasCities(state.tab) && (state.allCities || cityStudios().includes(state.studio));
// Сеть целиком в этих двух разделах — «СПб + Москва»: рядом в списке — другие города.
const networkLabel = () => (hasCities(state.tab) ? "СПб + Москва" : org().all_label);
const allLabel = () => (inCities() ? "Все города" : networkLabel());
// Что показать разделу. Всё, чего у городов нет (дата, «Доработки»), берётся из общих данных.
function scopeData() {
  if (!inCities()) return ALL;
  return Object.assign(Object.create(ALL), ALL.cities, {
    org: { ...ALL.org, reviews_sources: citySources() },
    lk: ALL.lk && { ...ALL.lk, ratings: ALL.lk.city_ratings || [] } });
}
// Отзывы с карт есть не у всех городов и не за все дни — говорим об этом, а не показываем тишину как «отзывов не было».
function citySources() {
  const maps = ALL.cities.reviews.filter(r => r.source !== "YClients" && (!state.studio || r.studio === state.studio)).map(r => r.date);
  if (!maps.length) return "YClients, отзывы с карт пока не собираются";
  const last = maps.reduce((a, b) => (a > b ? a : b));
  return last >= addDays(ALL.today, -14) ? "YClients и карты" : `YClients, отзывы с карт — по ${short(last)}`;
}
// ── города: конец ──

// ── Периоды ────────────────────────────────────────────────────────────────
// Календарные периоды вместо скользящих окон: границы понятны (пн–вс, 1-е
// число), поэтому «к пред. периоду» — это неделя к неделе или месяц к месяцу,
// а не произвольные N дней подряд.
const PERIODS = [
  { id: "1d", label: "Вчера" },
  { id: "cur_week", label: "Текущая неделя" },
  { id: "prev_week", label: "Прошлая неделя" },
  { id: "cur_month", label: "Текущий месяц" },
  { id: "prev_month", label: "Прошлый месяц" },
];
// Работа на сегодня есть только у «Плана коммуникаций» — остальные разделы показывают прошедшие дни.
const PERIOD_TODAY = { id: "today", label: "Сегодня" };
const periodsOf = tab => (tab === "plan" ? [PERIOD_TODAY, ...PERIODS] : PERIODS);
function yesterday() { return addDays(DATA.today, -1); }
const mondayOf = s => { const d = parseDay(s); const k = (d.getDay() + 6) % 7; d.setDate(d.getDate() - k); return iso(d); };
const firstOfMonth = s => s.slice(0, 8) + "01";

// Любой месяц на выбор (просьба заказчицы 03.11.2026): «прошлый месяц» каждое
// 1-е число уезжает вперёд, и до сентября было уже не дотянуться. Такой
// период хранится как "m:ГГГГ-ММ".
const MONTHS_NOM = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль",
                    "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const monthOf = p => (/^m:\d{4}-\d{2}$/.test(p || "") ? p.slice(2) : null);
const prevMonth = m => iso(new Date(+m.slice(0, 4), +m.slice(5, 7) - 2, 15)).slice(0, 7);
const lastOfMonth = m => iso(new Date(+m.slice(0, 4), +m.slice(5, 7), 0, 12)).slice(0, 10);
// Месяцы, за которые есть хоть какие-то дневные данные, — новые сверху.
function dataMonths() {
  const days = [ALL.conversion.calls, ALL.conversion.messages, ALL.calls, ALL.msgstats || {}].flatMap(Object.keys);
  const last = yesterday().slice(0, 7);
  const first = days.length ? days.reduce((a, b) => (a < b ? a : b)).slice(0, 7) : last;
  const out = [];
  for (let m = last; m >= first; m = prevMonth(m)) out.push(m);
  return out;
}
// Год — только у месяцев не этого года: «Сентябрь», а в январе — «Декабрь 2026».
const monthLabel = m => MONTHS_NOM[+m.slice(5, 7) - 1] + (m.slice(0, 4) === yesterday().slice(0, 4) ? "" : ` ${m.slice(0, 4)}`);
const isMonthly = p => p === "cur_month" || p === "prev_month" || !!monthOf(p);

function periodDays(p = state.period) {
  const end = yesterday();
  if (p === "today") return [DATA.today];
  if (p === "1d") return [end];
  if (p === "cur_week") return dayRange(mondayOf(end), end);
  if (p === "prev_week") { const sun = addDays(mondayOf(end), -1); return dayRange(mondayOf(sun), sun); }
  if (p === "cur_month") return dayRange(firstOfMonth(end), end);
  if (p === "prev_month") { const last = addDays(firstOfMonth(end), -1); return dayRange(firstOfMonth(last), last); }
  const m = monthOf(p);
  if (m) { const last = lastOfMonth(m); return dayRange(`${m}-01`, last < end ? last : end); }
  return dayRange(mondayOf(end), end);
}
// Сравнение — всегда с полным предыдущим календарным куском (неделей или
// месяцем), даже если текущий период ещё не закончился: так «к пред. периоду»
// сравнивает сравнимое, а не рвущуюся на середине неделю.
function prevDays(days = periodDays()) {
  const p = state.period;
  if (p === "1d") return [addDays(days[0], -1)];
  if (isMonthly(p)) {
    const last = addDays(firstOfMonth(days[0]), -1);
    return dayRange(firstOfMonth(last), last);
  }
  const sun = addDays(mondayOf(days[0]), -1);
  return dayRange(mondayOf(sun), sun);
}
function periodLabel() {
  const p = state.period;
  if (p === "1d") return "к пред. дню";
  if (isMonthly(p)) return "к пред. месяцу";
  return "к пред. неделе";
}
function periodCaption(days = periodDays()) {
  return days.length === 1 ? longDay(days[0]) : `${short(days[0])} — ${short(days[days.length - 1])}`;
}
// Окно графика по дням — теперь следует за периодом сверху. «Вчера» и
// «текущая неделя» бывают совсем короткими (1–7 дней) — графику не за что
// зацепиться, поэтому у них минимум 14 дней. У «полных» периодов (прошлая
// неделя, текущий/прошлый месяц) — ровно сам период, без растягивания.
function chartDays() {
  const days = periodDays();
  if ((state.period === "1d" || state.period === "cur_week") && days.length < 14) {
    const end = days[days.length - 1];
    return dayRange(addDays(end, -13), end);
  }
  return days;
}

// ── Выборки ────────────────────────────────────────────────────────────────
const studioNames = () => (state.studio ? [state.studio] : DATA.studios);

// С какого дня в срезах появилось поле: правила счёта менялись, и за дни «до»
// цифры считались иначе — это надо подписывать, а не молча смешивать.
function firstDayWith(channel, field) {
  const days = Object.keys(DATA.conversion[channel]).sort();
  return days.find(d => Object.values(DATA.conversion[channel][d].studios || {}).some(r => field in r)) || null;
}
// То же самое для msgstats/ — там списки по отдельным людям (unanswered,
// issues) появились позже агрегатов (n_unanswered, n_ai_issues), которые
// используются в графике «Без ответа и замечания».
function firstDayWithMsgstats(field) {
  const days = Object.keys(DATA.msgstats || {}).sort();
  return days.find(d => Object.values(DATA.msgstats[d].studios || {}).some(r => field in r)) || null;
}

function convTotals(channel, days, studio = state.studio) {
  const t = { clients: 0, booked: 0, excluded: 0, reasons: {}, primary: 0, primaryBooked: 0,
              primaryUnknown: 0, daysWithData: 0 };
  for (const day of days) {
    const snap = DATA.conversion[channel][day];
    if (!snap) continue;
    t.daysWithData++;
    for (const [name, r] of Object.entries(snap.studios || {})) {
      if (studio && name !== studio) continue;
      t.clients += r.clients || 0; t.booked += r.booked || 0;
      t.primary += r.primary || 0; t.primaryBooked += r.primary_booked || 0;
      t.primaryUnknown += r.primary_unknown || 0;
      for (const [k, n] of Object.entries(r.no_booking_expected || {})) {
        t.reasons[k] = (t.reasons[k] || 0) + n; t.excluded += n;
      }
    }
  }
  return t;
}

// Сколько людей в списке дня. У дней старше DATA.lists_from списков в данных
// уже нет (файл не раздувается), а их длина осталась рядом — в n_<список>;
// без этого «не перезвонили» и замечания за старые месяцы стали бы нулями.
const listLen = (row, key) => (typeof row[`n_${key}`] === "number" ? row[`n_${key}`] : (row[key] || []).length);

const CALL_FIELDS = ["in_total", "in_missed", "in_missed_callback", "in_booked", "out_total", "out_noanswer", "out_booked"];
function callTotals(days, studio = state.studio) {
  const t = Object.fromEntries(CALL_FIELDS.map(f => [f, 0]));
  t.noCallback = 0; t.daysWithData = 0;
  for (const day of days) {
    const snap = DATA.calls[day];
    if (!snap) continue;
    t.daysWithData++;
    for (const [name, r] of Object.entries(snap.studios || {})) {
      if (studio && name !== studio) continue;
      for (const f of CALL_FIELDS) t[f] += r[f] || 0;
      t.noCallback += listLen(r, "missed_no_callback");
    }
  }
  return t;
}

// ── Плитки ─────────────────────────────────────────────────────────────────
// delta: {now, before, unit: "pp"|"pct"|"abs", better: "up"|"down", label, suffix?}
function deltaNode(d) {
  if (!d || d.now === null || d.before === null || d.before === undefined) return null;
  let diff, text;
  if (d.unit === "pp") { diff = d.now - d.before; text = `${Math.abs(diff)} п.п.`; }
  else if (d.unit === "abs") { diff = Math.round((d.now - d.before) * 10) / 10; text = ruNum(Math.abs(diff)) + (d.suffix || ""); }
  else {
    if (!d.before) return null;
    diff = Math.round(100 * (d.now - d.before) / d.before); text = `${Math.abs(diff)}%`;
  }
  if (!diff) return el("div", { class: "delta flat" }, `= ${d.label}`);
  const up = diff > 0;
  const good = (up && d.better === "up") || (!up && d.better === "down");
  return el("div", { class: `delta ${up ? "up" : "down"}-${good ? "good" : "bad"}` },
            `${up ? "↑" : "↓"} ${text} ${d.label}`);
}

function tile({ label, value, sub, delta, key }) {
  return el("div", { class: "tile" },
    el("div", { class: "lbl" }, key ? el("i", { class: "key", style: `background:var(${key})` }) : null, label),
    el("div", { class: "val" }, value),
    sub ? el("div", { class: "sub" }, sub) : null,
    deltaNode(delta));
}

// ── Графики (SVG) ──────────────────────────────────────────────────────────
// Одна ось, тонкие линии 2px, маркеры 8px с кольцом цвета поверхности, волосяная
// сетка. Подсказка показывает все серии в точке; стрелки ← → на клавиатуре
// двигают её так же, как мышь. У каждого графика есть таблица-двойник.
// Круглые деления: шаг из ряда 1–2–2,5–5 × 10ⁿ, не больше пяти делений, а для
// целых величин (звонки, отзывы) — только целый шаг. Иначе на оси «11,3 · 7,5 · 3,8».
function niceScale(maxValue, integer) {
  if (maxValue <= 0) return { max: integer ? 4 : 1, step: integer ? 1 : 0.25 };
  const raw = maxValue / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  let step = 10 * p;
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) { step = m * p; break; }
  if (integer) step = Math.max(1, Math.round(step));
  return { max: Math.ceil(maxValue / step) * step, step };
}
const ruNum = v => String(Math.round(v * 10) / 10).replace(".", ",");

// Монотонная кубическая кривая: проходит точно через все точки данных и не
// «перелетает» за соседние экстремумы (в отличие от Catmull-Rom) — безопасно
// для чтения графика, не рисует ложных провалов/пиков между реальными точками.
function monotonePath(pts) {
  if (pts.length < 2) return pts.length ? `M${pts[0].x},${pts[0].y}` : "";
  const dx = [], slope = [];
  for (let i = 0; i < pts.length - 1; i++) { dx[i] = pts[i + 1].x - pts[i].x; slope[i] = (pts[i + 1].y - pts[i].y) / dx[i]; }
  const m = [slope[0]];
  for (let i = 1; i < pts.length - 1; i++) m.push(slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2);
  m.push(slope[slope.length - 1]);
  let d = `M${pts[0].x},${pts[0].y} `;
  for (let i = 0; i < pts.length - 1; i++) {
    const c1x = pts[i].x + dx[i] / 3, c1y = pts[i].y + m[i] * dx[i] / 3;
    const c2x = pts[i + 1].x - dx[i] / 3, c2y = pts[i + 1].y - m[i + 1] * dx[i] / 3;
    d += `C${c1x},${c1y} ${c2x},${c2y} ${pts[i + 1].x},${pts[i + 1].y} `;
  }
  return d;
}
// Обходит точки серии участками без пропусков (null рвёт линию, как и раньше)
// и вызывает fn(points) на каждом непрерывном куске.
function forEachRun(values, point, fn) {
  let run = [];
  values.forEach((v, i) => {
    if (v === null || v === undefined) { if (run.length) fn(run); run = []; return; }
    run.push(point(i, v));
  });
  if (run.length) fn(run);
}
// То же самое, но возвращает массив кусков — нужен, чтобы соединить соседние
// куски пунктирным «мостиком» через пропуск, а не оставлять пустоту.
function buildRuns(values, point) {
  const runs = [];
  forEachRun(values, point, run => runs.push(run));
  return runs;
}

function chart(opts) {
  // opts: {kind: "line"|"stack", labels, series: [{name, color, values, detail?}], yMax, fmt, height, tipTitle}
  // detail — подпись к значению в подсказке и в таблице («37 из 70»): за
  // процентом должно быть видно, сколько это людей.
  const box = el("div", { class: "chart", tabindex: "0", role: "img" });
  const legend = opts.series.length > 1
    ? el("div", { class: "legend" }, opts.series.map(s => el("span", {},
        el("i", { class: opts.kind === "line" ? "line" : "rect",
                  style: s.dash ? `background:repeating-linear-gradient(90deg, var(${s.color}) 0 5px, transparent 5px 9px)`
                                : `background:var(${s.color})` }), s.name)))
    : null;
  const tableBtn = el("button", { class: "as-table", type: "button" }, "Показать таблицей");
  const tableBox = el("div", { class: "tbl-wrap", hidden: true });
  tableBtn.addEventListener("click", () => {
    tableBox.hidden = !tableBox.hidden;
    tableBtn.textContent = tableBox.hidden ? "Показать таблицей" : "Скрыть таблицу";
  });
  const fmt = opts.fmt || ruNum;
  tableBox.append(el("table", {},
    el("thead", {}, el("tr", {}, el("th", {}, "Дата"), opts.series.map(s => el("th", {}, s.name)))),
    el("tbody", {}, opts.labels.map((lab, i) => el("tr", {},
      el("td", {}, opts.tipTitle ? opts.tipTitle(i) : lab),
      opts.series.map(s => el("td", {}, s.values[i] === null || s.values[i] === undefined ? "—"
        : [fmt(s.values[i]), s.detail && s.detail[i] ? el("span", { class: "pct" }, s.detail[i]) : null])))))));
  const wrap = el("div", {}, legend, box, tableBtn, tableBox);
  // Рисуется, когда раздел уже в документе (renderContent), — ширину нужно
  // измерить. Не через requestAnimationFrame: в фоновой вкладке кадров нет.
  charts.push(() => drawChart(box, opts));
  box.setAttribute("aria-label", opts.aria || "график");
  return wrap;
}
let charts = [];

function drawChart(box, o) {
  box.textContent = "";
  const W = Math.max(280, box.clientWidth || 600), H = o.height || 190;
  const padL = 36, padR = o.kind === "line" && o.series.length === 1 ? 40 : 10, padT = 8, padB = 24;
  const n = o.labels.length, plotW = W - padL - padR, plotH = H - padT - padB;
  const svg = svgEl("svg", { viewBox: `0 0 ${W} ${H}`, height: H });
  const surface = cssVar("--card");
  const values = o.kind === "stack"
    ? o.labels.map((_, i) => sum(o.series.map(s => s.values[i] || 0)))
    : o.series.flatMap(s => s.values.filter(v => v !== null && v !== undefined));
  const integer = o.kind === "stack" || o.integer;
  const scale = o.yMax ? { max: o.yMax, step: o.yMax / 4 } : niceScale(Math.max(0, ...values), integer);
  const yMax = scale.max;
  const y = v => padT + plotH - (v / yMax) * plotH;
  const band = plotW / Math.max(1, n);
  const x = i => padL + band * (i + 0.5);
  const fmt = o.fmt || ruNum;

  // сетка и ось
  for (let v = 0, k = 0; v <= yMax + 1e-9; v += scale.step, k++) {
    const yy = Math.round(y(v)) + 0.5;
    svg.append(svgEl("line", { x1: padL, x2: W - padR, y1: yy, y2: yy, class: k ? "gridline" : "baseline" }));
    const t = svgEl("text", { x: padL - 6, y: yy + 4, "text-anchor": "end", class: "tick" });
    t.textContent = fmt(Math.round(v * 100) / 100); svg.append(t);
  }
  const every = Math.ceil(n / Math.max(1, Math.floor(plotW / 44)));
  o.labels.forEach((lab, i) => {
    if (i % every && i !== n - 1) return;
    if (i !== n - 1 && n - 1 - i < every) return;   // последняя подпись всегда видна — соседнюю не рисуем, чтобы не наехали
    const t = svgEl("text", { x: x(i), y: H - 6, "text-anchor": "middle", class: "tick" });
    t.textContent = lab; svg.append(t);
  });
  if (!values.length) {
    const t = svgEl("text", { x: padL + plotW / 2, y: padT + plotH / 2, "text-anchor": "middle", class: "empty" });
    t.textContent = "Нет данных за этот период"; svg.append(t);
    box.append(svg); return;
  }

  if (o.kind === "stack") {
    // Столбцы не толще 24px, 2px просвета между сегментами, 4px скругление сверху.
    const bw = Math.min(24, band * 0.62);
    o.labels.forEach((_, i) => {
      let acc = 0;
      const segs = o.series.map(s => ({ v: s.values[i] || 0, color: s.color })).filter(s => s.v > 0);
      segs.forEach((s, j) => {
        const y0 = y(acc), y1 = y(acc + s.v);
        const top = j === segs.length - 1;
        const h = Math.max(0, y0 - y1 - (j ? 2 : 0));
        const yTop = y0 - (j ? 2 : 0) - h;
        const r = top ? Math.min(4, h, bw / 2) : 0;
        const x0 = x(i) - bw / 2;
        const d = `M${x0},${yTop + h} V${yTop + r} Q${x0},${yTop} ${x0 + r},${yTop} H${x0 + bw - r} ` +
                  `Q${x0 + bw},${yTop} ${x0 + bw},${yTop + r} V${yTop + h} Z`;
        svg.append(svgEl("path", { d, fill: `var(${s.color})` }));
        acc += s.v;
      });
    });
  } else {
    // Заливка — под линией, только у серий с s.fill; рисуется первой, чтобы
    // сами линии остались поверх.
    o.series.forEach(s => {
      if (!s.fill) return;
      forEachRun(s.values, (i, v) => ({ x: x(i), y: y(v) }), pts => {
        if (pts.length < 2) return;
        const d = monotonePath(pts) + `L${pts[pts.length - 1].x},${y(0)} L${pts[0].x},${y(0)} Z`;
        svg.append(svgEl("path", { d, fill: `color-mix(in srgb, var(${s.color}) 16%, transparent)`, stroke: "none" }));
      });
    });
    o.series.forEach(s => {
      const runs = buildRuns(s.values, (i, v) => ({ x: x(i), y: y(v) }));
      let d = "";
      runs.forEach(pts => { d += monotonePath(pts); });
      const lineAttrs = { d, fill: "none", stroke: `var(${s.color})`, "stroke-width": 2,
                          "stroke-linejoin": "round", "stroke-linecap": "round" };
      if (s.dash) lineAttrs["stroke-dasharray"] = "6 5";
      svg.append(svgEl("path", lineAttrs));
      // Мостики через пропуски — нейтральным серым (--axis), а не цветом
      // серии: иначе при редких данных почти вся линия становится пунктирной
      // и перестаёт читаться как «тут данных не было».
      for (let i = 0; i < runs.length - 1; i++) {
        const a = runs[i][runs[i].length - 1], b = runs[i + 1][0];
        svg.append(svgEl("path", { d: `M${a.x},${a.y} L${b.x},${b.y}`, fill: "none", stroke: "var(--axis)",
          "stroke-width": 2, "stroke-linecap": "round", "stroke-dasharray": "6 5" }));
      }
      const dots = n <= 16;
      s.values.forEach((v, i) => {
        if (v === null || v === undefined) return;
        const last = s.values.slice(i + 1).every(u => u === null || u === undefined);
        const isolated = (s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null;
        if (dots || last || isolated) {
          svg.append(svgEl("circle", { cx: x(i), cy: y(v), r: 4, fill: `var(${s.color})`, stroke: surface, "stroke-width": 2 }));
        }
        if (last && o.series.length === 1) {
          const t = svgEl("text", { x: x(i) + 8, y: y(v) + 4, class: "endlabel" });
          t.textContent = fmt(v); svg.append(t);
        }
      });
    });
  }

  // подсказка: вертикальная линия прилипает к ближайшему дню
  const cross = svgEl("line", { y1: padT, y2: padT + plotH, class: "cross", visibility: "hidden" });
  const hover = svgEl("g", {});
  svg.append(cross, hover);
  const tip = el("div", { class: "tip", hidden: true });
  box.append(svg, tip);
  let active = -1;
  const show = i => {
    active = Math.max(0, Math.min(n - 1, i));
    const cx = x(active);
    cross.setAttribute("x1", cx); cross.setAttribute("x2", cx); cross.setAttribute("visibility", "visible");
    hover.textContent = "";
    if (o.kind === "line") o.series.forEach(s => {
      const v = s.values[active];
      if (v === null || v === undefined) return;
      hover.append(svgEl("circle", { cx, cy: y(v), r: 5, fill: `var(${s.color})`, stroke: surface, "stroke-width": 2 }));
    });
    tip.textContent = "";
    tip.append(el("div", { class: "h" }, o.tipTitle ? o.tipTitle(active) : o.labels[active]));
    o.series.forEach(s => {
      const v = s.values[active];
      tip.append(el("div", { class: "r" }, el("i", { style: `background:var(${s.color})` }),
        el("b", {}, v === null || v === undefined ? "—" : fmt(v)), el("span", {}, s.name),
        s.detail && s.detail[active] ? el("span", { class: "d" }, `· ${s.detail[active]}`) : null));
    });
    if (o.kind === "stack" && o.totalName) {
      tip.append(el("div", { class: "r" }, el("i", { style: "background:transparent" }),
        el("b", {}, fmt(sum(o.series.map(s => s.values[active] || 0)))), el("span", {}, o.totalName)));
    }
    tip.hidden = false;
    const scale = box.clientWidth / W;
    const left = cx * scale, tw = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(box.clientWidth - tw, left + 12 > box.clientWidth - tw ? left - tw - 12 : left + 12))}px`;
    tip.style.top = `${padT * scale}px`;
  };
  const hide = () => { cross.setAttribute("visibility", "hidden"); hover.textContent = ""; tip.hidden = true; };
  svg.addEventListener("pointermove", e => {
    const r = svg.getBoundingClientRect();
    show(Math.floor(((e.clientX - r.left) * W / r.width - padL) / band));
  });
  svg.addEventListener("pointerleave", hide);
  box.onkeydown = e => {
    if (e.key === "ArrowRight") { show(active < 0 ? n - 1 : active + 1); e.preventDefault(); }
    else if (e.key === "ArrowLeft") { show(active < 0 ? n - 1 : active - 1); e.preventDefault(); }
    else if (e.key === "Escape") hide();
  };
  box.onfocus = () => show(n - 1);
  box.onblur = hide;
}

// ── Таблицы ────────────────────────────────────────────────────────────────
// warn — показатель заметно хуже контрольного значения (сейчас только у
// администраторов, сравнение со средним по сети); остальным вызовам frac()
// он не нужен и по умолчанию выключен.
function frac(a, b, warn) {
  return b ? [`${a}/${b}`, el("span", { class: `pct${warn ? " flag-bad" : ""}` }, `${warn ? "⚠ " : ""}${fmtPct(pct(a, b))}`)] : "—";
}
function table(head, rows) {
  return el("div", { class: "tbl-wrap" }, el("table", {},
    el("thead", {}, el("tr", {}, head.map(h => el("th", {}, h)))),
    el("tbody", {}, rows)));
}

// ── Экспорт таблиц в CSV ─────────────────────────────────────────────────────
// Разделитель «;» и BOM в начале файла — чтобы Excel с русской локалью
// открывал файл сразу по колонкам, с кириллицей без кракозябр.
function csvField(v) {
  const s = String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
// Соседние узлы в ячейках часто идут без пробела в разметке (время и текст
// заметки, дробь и процент, несколько заметок друг за другом) — textContent
// просто склеивает их в один ком. Собираем ячейку по текстовым узлам
// рекурсивно, вставляя пробел на каждой границе. «12/14» (дробь) Excel
// норовит принять за дату — меняем «/» на «из» прямо в этом текстовом узле.
function textParts(node) {
  if (node.nodeType === 3) {
    const t = node.nodeValue.trim();
    if (!t) return [];
    return [/^\d+\/\d+$/.test(t) ? t.replace("/", " из ") : t];
  }
  if (node.nodeType !== 1) return [];
  if (node.classList.contains("stars")) { const t = node.getAttribute("title"); return t ? [t] : []; }
  // Колонка «⋮ → Не ошибка» — служебный UI (кнопка/галочка), не данные
  // отчёта: без этого в CSV появлялась бы лишняя колонка с «⋮»/«✓».
  if (node.classList.contains("note-col")) return [];
  return [...node.childNodes].flatMap(textParts);
}
function cellCSV(td) {
  // «Кто требует внимания»: несколько заметок (.cm) в одной ячейке —
  // разделяем явно, иначе читаются как одно предложение.
  const notes = [...td.children].filter(c => c.classList.contains("cm"));
  const raw = notes.length
    ? notes.map(n => textParts(n).join(" ")).join(" | ")
    : textParts(td).join(" ");
  return csvField(raw);
}
// Раскладывает строки таблицы в прямоугольную сетку, учитывая rowspan/colspan
// (нужно для двухрядного заголовка «Администраторов» — группы «Звонки»/
// «Переписки» над своими колонками): объединённая ячейка пишется один раз,
// остальные клетки, которые она перекрывает, остаются пустыми — как Excel
// сам показывает объединённые ячейки. Для таблиц без span ничего не меняет.
function tableToCSV(container) {
  const tableEl = container.matches("table") ? container : container.querySelector("table");
  if (!tableEl) return "﻿"; // пустой результат фильтра — таблицы нет, скачиваем пустой файл, а не падаем
  const grid = [];
  [...tableEl.querySelectorAll("tr")].forEach((tr, r) => {
    grid[r] = grid[r] || [];
    let col = 0;
    for (const cell of tr.children) {
      while (grid[r][col] !== undefined) col++;
      const text = cellCSV(cell);
      const cs = parseInt(cell.getAttribute("colspan") || "1", 10);
      const rs = parseInt(cell.getAttribute("rowspan") || "1", 10);
      for (let i = 0; i < cs; i++) {
        for (let j = 0; j < rs; j++) {
          grid[r + j] = grid[r + j] || [];
          grid[r + j][col + i] = i === 0 && j === 0 ? text : "";
        }
      }
      col += cs;
    }
  });
  return "﻿" + grid.map(row => row.join(";")).join("\r\n");
}
function downloadCSV(filename, container) {
  const blob = new Blob([tableToCSV(container)], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// getContainer — функция, а не готовый узел: таблицу «Кто требует внимания»
// перерисовывают фильтры, и к моменту клика нужна самая свежая версия.
function dlButton(filename, getContainer) {
  return el("button", { class: "as-table", type: "button", onclick: () => downloadCSV(filename, getContainer()) }, "⬇ Скачать CSV");
}

// ── Конверсия: общие куски «Звонков» и «Переписок» ─────────────────────────
// С 29.09.2026 отдельных вкладок «Конверсия» и «Не записались» нет (просьба
// заказчицы): конверсия и люди, с которыми надо поработать, живут в разделе
// своего канала, рядом с остальными цифрами по нему.
const REASONS = { service: "уточняли по своей записи", confirm: "подтверждали запись",
                  late: "предупреждали об опоздании", feedback: "отвечали на запрос впечатлений",
                  not_client: "писали не клиенты", other: "обращались не по услугам",
                  has_booking: "уже были записаны", reschedule: "переносили запись",
                  mailing: "отвечали на рассылку", certificate: "про сертификаты, абонементы, депозит",
                  // только в воронке клиники по людям (список обращений, DATA.leads)
                  non_client: "звонили не клиенты", rescheduled: "переносили запись (по YClients)",
                  unknown: "причина не восстановлена" };
const CH_COLOR = { calls: "--calls", messages: "--messages" };

function reasonsText(t) {
  // Все причины, а не две самые частые: иначе число «Не считали» не сходится
  // с расшифровкой под ним.
  return Object.entries(t.reasons).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${REASONS[k] || k} ${n}`).join(", ");
}
const sinceNote = (first, days) => (first && first > days[0] ? ` · считаются с ${short(first)}` : "");
// Когда за весь период данных нет — не молчим «нет данных», а говорим,
// с какого дня это вообще стало считаться (форматы конверсии менялись).
const noDataNote = (ch, field, days) => {
  const first = firstDayWith(ch, field);
  return first && first > days[0] ? `нет данных · считается с ${short(first)}` : "нет данных";
};

function convTiles(ch, days) {
  const before = prevDays(days), label = periodLabel();
  const c = convTotals(ch, days), cb = convTotals(ch, before);
  return [
    tile({ label: "Конверсия в запись", key: CH_COLOR[ch], value: fmtPct(pct(c.booked, c.clients)),
           sub: c.clients ? `${c.booked} из ${c.clients} записались` : noDataNote(ch, "clients", days),
           delta: { now: pct(c.booked, c.clients), before: pct(cb.booked, cb.clients), unit: "pp", better: "up", label } }),
    tile({ label: "Первичные", key: "--primary", value: fmtPct(pct(c.primaryBooked, c.primary)),
           sub: c.primary ? `${c.primaryBooked} из ${c.primary} записались${sinceNote(firstDayWith(ch, "primary"), days)}` : noDataNote(ch, "primary", days),
           delta: { now: pct(c.primaryBooked, c.primary), before: pct(cb.primaryBooked, cb.primary), unit: "pp", better: "up", label } }),
    tile({ label: "Не считали", value: String(c.excluded),
           sub: c.excluded ? reasonsText(c) : "запись и не предполагалась" }),
  ];
}

function convChart(ch) {
  const cd = chartDays();
  const at = d => (DATA.conversion[ch][d] ? convTotals(ch, [d]) : null);
  const totals = cd.map(at);
  const line = (num, den) => totals.map(t => (t && t[den] ? pct(t[num], t[den]) : null));
  const detail = (num, den) => totals.map(t => (t && t[den] ? `${t[num]} из ${t[den]}` : null));
  const firstPrimary = firstDayWith(ch, "primary");
  return el("div", { class: "card" },
    el("h2", {}, "Конверсия в запись по дням, %"),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · записались из обратившихся · ${periodCaption(cd)}` +
      (firstPrimary && firstPrimary > cd[0] ? ` · первичные — с ${short(firstPrimary)}` : "")),
    chart({ kind: "line", labels: cd.map(short), tipTitle: i => longDay(cd[i]), yMax: 100, fmt: v => `${ruNum(v)}%`,
            aria: `Конверсия ${ch === "calls" ? "звонков" : "переписок"} в запись по дням: все обратившиеся и первичные`,
            series: [{ name: "Все обратившиеся", color: CH_COLOR[ch], values: line("booked", "clients"), detail: detail("booked", "clients") },
                     { name: "Первичные", color: "--primary", values: line("primaryBooked", "primary"), detail: detail("primaryBooked", "primary") }] }));
}

function convByStudio(ch, days, extra) {
  if (state.studio || DATA.studios.length < 2) return null;   // у клиники одна «студия» — сравнивать нечего
  // У переписок рядом с конверсией — без ответа и замечания, доля от диалогов.
  const withProblems = ch === "messages";
  const cells = (t, p) => [el("td", {}, frac(t.booked, t.clients)),
    el("td", {}, t.primary ? frac(t.primaryBooked, t.primary) : "—"),
    withProblems ? el("td", {}, p.n_dialogs ? frac(p.n_unanswered, p.n_dialogs) : "—") : null,
    withProblems ? el("td", {}, p.n_dialogs ? frac(p.n_ai_issues, p.n_dialogs) : "—") : null,
    withProblems ? el("td", {}, p.respMin === null ? "—" : `${ruNum(p.respMin)} мин`) : null,
    el("td", {}, String(t.excluded || "—"))];
  const rows = DATA.studios.map(s => {
    const t = convTotals(ch, days, s), p = msgTotals(days, s);
    if (!t.clients && !t.excluded && !(withProblems && p.n_dialogs)) return null;
    return el("tr", { class: "click", onclick: () => setStudio(s) }, el("td", {}, s), cells(t, p));
  }).filter(Boolean);
  if (!rows.length) return null;
  rows.push(el("tr", { class: "total" }, el("td", {}, allLabel()), cells(convTotals(ch, days), msgTotals(days))));
  const tbl = table(["Студия", "Записались", "Первичные", ...(withProblems ? ["Без ответа", "С замечаниями", "Ответ"] : []), "Не считали"], rows);
  return el("div", { class: "card" },
    el("div", { class: "card-head" }, el("h2", {}, "По студиям"),
      dlButton(`${ch === "calls" ? "звонки" : "переписки"}-по-студиям.csv`, () => tbl)),
    el("p", { class: "cap" }, `${periodCaption(days)} · нажмите на студию, чтобы посмотреть только её`),
    extra || null, tbl);
}

// Проблемы переписок по дням (msgstats/): диалоги, без ответа, с замечаниями.
function msgTotals(days, studio = state.studio) {
  const t = { n_dialogs: 0, n_unanswered: 0, n_ai_issues: 0, n_first_time: 0, daysWithData: 0 };
  const resp = { sum: 0, weight: 0 };
  for (const day of days) {
    const snap = (DATA.msgstats || {})[day];
    if (!snap) continue;
    t.daysWithData++;
    for (const [name, r] of Object.entries(snap.studios || {})) {
      if (studio && name !== studio) continue;
      t.n_dialogs += r.n_dialogs || 0; t.n_unanswered += r.n_unanswered || 0; t.n_ai_issues += r.n_ai_issues || 0;
      t.n_first_time += r.n_first_time || 0;
      addResponse(resp, r, r.n_responses);
    }
  }
  t.respMin = respMinutes(resp);
  return t;
}
// Время ответа — среднее до первой реакции администратора. Сеть и период
// усредняются с весом: числом диалогов, где ответ был (n_responses, с
// 01.10.2026), а для более ранних дней — числом диалогов. Студия без ответов
// (avg_response_sec = null) в среднее не входит — иначе тянула бы его к нулю.
function addResponse(acc, r, weight) {
  if (typeof r.avg_response_sec !== "number") return;
  const w = typeof weight === "number" ? weight : (r.n_dialogs || 0);
  acc.sum += r.avg_response_sec * w; acc.weight += w;
}
const respMinutes = acc => (acc.weight ? Math.round(acc.sum / acc.weight / 6) / 10 : null);

function convNote(ch, days) {
  if (inCities()) return el("div", { class: "note-box" },
    "Запись — новая запись в YClients в любой студии, созданная в день обращения или в следующие 7 дней. Перенос своей записи — ",
    "не обращение: в конверсию не входит, как и обращения, где записи и не ждали («Не считали»). Правила те же, что у СПб и Москвы.");
  const first = firstDayWith(ch, "no_booking_expected");
  return el("div", { class: "note-box" },
    "Запись — новая запись в YClients в любой студии сети, созданная в день обращения или в следующие 7 дней (с 13.11.2026; ",
    "раньше — только в день обращения). Перенос своей записи — не обращение: в конверсию не входит. Как меняется доля, если ",
    "ждать записи день, неделю или месяц, — в разделе «Динамика». ",
    "В конверсию не входят обращения, где записи и не ждали («Не считали»). Отмены остаются — это шанс перезаписать клиента.",
    first && first > days[0]
      ? ` Такие обращения вычёркиваются с ${short(first)}; за более ранние дни они входят в расчёт, и конверсия там ниже.` : "");
}

// ── Кто требует внимания: таблица с тегами ─────────────────────────────────
// Строка — человек за день: студия, телефон (или имя, если номера нет), теги
// и комментарий. Тегов у строки может быть несколько: пропустили, не
// перезвонили и не записался — это один и тот же человек.
const TAGS = {
  primary:    { label: "первичный", cls: "t-primary" },
  unbooked:   { label: "не записался", cls: "t-unbooked" },
  unanswered: { label: "не ответили", cls: "t-bad" },
  nocallback: { label: "не перезвонили", cls: "t-bad" },
  critical:   { label: "⚠ критичное замечание", cls: "t-bad" },
  issue:      { label: "замечание", cls: "t-issue" },
};
const TAG_FILTERS = {
  calls: [["unbooked", "Не записались"], ["nocallback", "Не перезвонили"], ["issue", "Замечания"], ["primary", "Первичные"]],
  messages: [["unbooked", "Не записались"], ["unanswered", "Не ответили"], ["issue", "Замечания"], ["primary", "Первичные"]],
};
// Мультивыбор чипов: ничего не выбрано — показываем всё (отдельной кнопки
// «Все» не нужно), несколько выбранных работают как «И» — сужают список до
// строк со всеми выбранными тегами сразу, а не любой из них.
const hasTag = (row, t) => (t === "issue" ? row.tags.has("issue") || row.tags.has("critical") : row.tags.has(t));

function peopleRows(ch, days) {
  const out = [];
  let trimmed = false;
  const firstMsgList = ch === "messages" ? firstDayWithMsgstats("unanswered") : null;
  let untracked = false;
  // Кто именно первичный — в срезах конверсии с 01.10.2026 (primary_phones);
  // раньше сохранялось только число первичных за день.
  const firstPrimary = firstDayWith(ch, "primary_phones");
  let primaryUntracked = false;
  for (const day of [...days].reverse()) {
    const conv = DATA.conversion[ch][day];
    if (firstMsgList && day < firstMsgList) untracked = true;
    if (conv && (!firstPrimary || day < firstPrimary)) primaryUntracked = true;
    const cs = ch === "calls" ? DATA.calls[day] : null;
    const ms = ch === "messages" ? (DATA.msgstats || {})[day] : null;
    if ([conv, cs, ms].some(s => s && s.lists_trimmed)) trimmed = true;
    for (const studio of studioNames()) {
      const byKey = new Map();
      const row = (phone, name) => {
        const key = phone || `имя:${name}`;
        if (!byKey.has(key)) byKey.set(key, { day, studio, phone: phone || "", name: name || "", tags: new Set(), notes: [] });
        const r = byKey.get(key);
        if (!r.name && name) r.name = name;
        return r;
      };
      const cv = ((conv && conv.studios) || {})[studio] || {};
      for (const u of cv.unbooked || []) {
        const r = row(u.phone, u.name);
        r.tags.add("unbooked");
        if (u.reason) (r.outcomes ||= new Set()).add(u.reason);
        if (u.primary) r.tags.add("primary");
        if (u.note) r.notes.push(u.note);
      }
      const s = ((cs && cs.studios) || {})[studio] || {};
      for (const p of s.missed_no_callback || []) row(p, "").tags.add("nocallback");
      if (cs && cs.source !== "backfill") {
        for (const it of s.issues || []) {
          const r = row(it.phone, "");
          r.tags.add(it.severity >= 3 ? "critical" : "issue");
          r.notes.push(it);
        }
      }
      // Переписки: без ответа и замечания модели (со 2-го этапа, 29.09.2026)
      const m = ((ms && ms.studios) || {})[studio] || {};
      for (const u of m.unanswered || []) {
        const r = row(u.phone, u.name);
        r.tags.add("unanswered");
        r.notes.push({ kind: "unanswered", time: u.time, text: u.preview });
      }
      for (const it of m.issues || []) {
        const r = row(it.phone, it.name);
        r.tags.add("issue");
        r.notes.push({ kind: "msg-issue", time: it.time, text: it.text });
      }
      // Заметка конверсии «без ответа — «…»» повторяет строку «не ответили»,
      // у которой есть ещё и время, — оставляем одну.
      // «Первичный» — пометка к строке, а не причина в неё попасть: в таблице
      // только те, с кем что-то не так.
      const primaryPhones = new Set(cv.primary_phones || []);
      for (const r of byKey.values()) {
        if (r.tags.has("unanswered")) r.notes = r.notes.filter(n => !(typeof n === "string" && n.startsWith("без ответа")));
        if (r.phone && primaryPhones.has(r.phone)) r.tags.add("primary");
      }
      out.push(...byKey.values());
    }
  }
  return { rows: out, trimmed, untracked, firstMsgList, primaryUntracked, firstPrimary };
}
// Подпись к спискам людей, когда в периоде есть дни, по которым списков уже
// нет (старше DATA.lists_from, см. listLen).
const listsNoteText = () => `Списки по людям есть только ${DATA.lists_from ? `с ${short(DATA.lists_from)}` : "за последние месяцы"}` +
  " — за более ранние дни остались одни цифры.";
const emptyPeopleText = (hasRows, trimmed, none) => (hasRows ? "Ничего не нашлось" : trimmed ? listsNoteText() : none);

function noteNode(n) {
  if (typeof n === "string") return el("div", { class: "cm" }, n);
  if (n.kind === "unanswered") return el("div", { class: "cm" },
    n.time ? el("span", { class: "time" }, n.time) : null, `«${n.text || ""}» — без ответа`);
  if (n.kind === "msg-issue") return el("div", { class: "cm" },
    n.time ? el("span", { class: "time" }, n.time) : null, n.text || "");
  // замечание по звонку: время, направление, итог разговора и сами замечания
  return el("div", { class: "cm" },
    el("span", { class: "time" }, `${n.time || ""} ${n.direction === "in" ? "↙ входящий" : "↗ исходящий"}`),
    n.summary ? ` ${n.summary}` : "",
    (n.issues || []).length ? el("ul", {}, n.issues.map(x => el("li", {}, x))) : null);
}

// ── «⋮ → Не ошибка»: отметка конкретного замечания, см. DOWORKS_URL ─────────
// Пишет в doworks_write, оттуда на следующей сборке отчёта попадает в
// DATA.doworks (раздел «Доработки», кнопка-пчела в шапке). На статистику пока
// не влияет. Локально (только в этом браузере) запоминаем отправленные —
// после перезагрузки страницы такие замечания сразу показывают «отправлено»,
// не дожидаясь пересборки, которая обновит это для всех.
//
// «⋮»/«✓» живут в отдельной узкой колонке справа от «Комментария» (см.
// noteColumn), а не внутри текста замечания — иначе кнопка «уезжала» вниз на
// многострочных замечаниях. Форма — не inline, а плавающий поповер
// (position: fixed, через positionPopover), чтобы не растягивать ячейку/строку.
function noteSummary(n) {
  if (typeof n === "string") return n;
  if (n.kind === "unanswered") return `${n.time ? n.time + " " : ""}«${n.text || ""}» — без ответа`;
  if (n.kind === "msg-issue") return `${n.time ? n.time + " " : ""}${n.text || ""}`;
  const dir = n.direction === "in" ? "↙ входящий" : "↗ исходящий";
  const issues = (n.issues || []).join("; ");
  return `${n.time || ""} ${dir}${n.summary ? ` ${n.summary}` : ""}${issues ? ` — ${issues}` : ""}`.trim();
}
function doworksSentMap() {
  try { return JSON.parse(localStorage.getItem("fr-cs-doworks-sent") || "{}"); } catch (e) { return {}; }
}
function doworksMarkSent(key, info) {
  const m = doworksSentMap();
  m[key] = info;
  try { localStorage.setItem("fr-cs-doworks-sent", JSON.stringify(m)); } catch (e) { /* приватный режим */ }
}
function lastManagerName() {
  try { return localStorage.getItem("fr-cs-manager-name") || ""; } catch (e) { return ""; }
}
// ctx: {channel, day, studio, phone, name} — строка-источник замечания.
function noteFlagKey(n, ctx) {
  return `${ctx.channel}|${ctx.day}|${ctx.studio}|${ctx.phone || ctx.name}|${noteSummary(n)}`.slice(0, 300);
}

// Один открытый поповер в любой момент — новый закрывает предыдущий.
let openNotePopover = null;
function closeNotePopover() {
  if (!openNotePopover) return;
  openNotePopover.remove();
  openNotePopover = null;
  document.removeEventListener("mousedown", onNotePopoverOutsideClick);
  document.removeEventListener("keydown", onNotePopoverEsc);
}
function onNotePopoverOutsideClick(e) {
  if (openNotePopover && !openNotePopover.contains(e.target)) closeNotePopover();
}
function onNotePopoverEsc(e) { if (e.key === "Escape") closeNotePopover(); }
// Ставит поповер рядом с кнопкой: снизу, если влезает, иначе сверху; по
// горизонтали — зажат в пределах окна, чтобы не вылезал за край на телефоне.
function positionPopover(pop, btn) {
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth, h = pop.offsetHeight;
  const left = Math.max(10, Math.min(r.left, window.innerWidth - w - 10));
  const top = r.bottom + h + 6 > window.innerHeight ? Math.max(10, r.top - h - 6) : r.bottom + 6;
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

function openNoteForm(btn, n, ctx) {
  closeNotePopover();
  const key = noteFlagKey(n, ctx);
  const nameInput = el("input", { type: "text", placeholder: "Ваше имя", value: lastManagerName() });
  const commentInput = el("textarea", { placeholder: "Комментарий — почему это не ошибка" });
  const err = el("div", { class: "note-err" });
  const submitBtn = el("button", { class: "note-submit", type: "button" }, "Отправить");
  const cancelBtn = el("button", { class: "note-cancel", type: "button" }, "Отмена");
  const pop = el("div", { class: "note-popover" },
    nameInput, commentInput, err, el("div", { class: "note-form-actions" }, cancelBtn, submitBtn));
  cancelBtn.onclick = closeNotePopover;
  submitBtn.onclick = async () => {
    const manager = nameInput.value.trim(), comment = commentInput.value.trim();
    if (!manager) { err.textContent = "Укажите имя"; return; }
    if (!comment) { err.textContent = "Комментарий обязателен"; return; }
    err.textContent = ""; submitBtn.disabled = true; submitBtn.textContent = "Отправляю…";
    try {
      const resp = await fetch(DOWORKS_URL, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...doworksAuth(), manager, comment, source: { channel: ctx.channel, day: ctx.day,
          studio: ctx.studio, phone: ctx.phone || "", name: ctx.name || "", note: noteSummary(n) } }) });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || data.status !== "ok") throw new Error(data.message || `Ошибка ${resp.status}`);
      try { localStorage.setItem("fr-cs-manager-name", manager); } catch (e) { /* приватный режим */ }
      doworksMarkSent(key, { manager, comment, sentAt: new Date().toISOString(), id: data.id });
      closeNotePopover();
      btn.replaceWith(el("span", { class: "note-sent", title: `${manager}: ${comment}` }, "✓"));
    } catch (e) {
      err.textContent = e.message || "Не получилось отправить, попробуйте ещё раз";
      submitBtn.disabled = false; submitBtn.textContent = "Отправить";
    }
  };
  document.body.append(pop);
  positionPopover(pop, btn);
  nameInput.focus();
  openNotePopover = pop;
  setTimeout(() => {
    document.addEventListener("mousedown", onNotePopoverOutsideClick);
    document.addEventListener("keydown", onNotePopoverEsc);
  }, 0);
}

function noteIndicator(n, ctx) {
  const already = doworksSentMap()[noteFlagKey(n, ctx)];
  if (already) return el("span", { class: "note-sent", title: `${already.manager}: ${already.comment}` }, "✓");
  const btn = el("button", { class: "note-flag", type: "button", title: "Отметить как не ошибку",
                             "aria-label": "Отметить как не ошибку" }, "⋮");
  btn.onclick = () => openNoteForm(btn, n, ctx);
  return btn;
}
// Колонка справа от «Комментария»: по индикатору на каждое замечание строки
// (обычно одно, иногда несколько) — без видимого разделителя с соседней
// колонкой, будто просто продолжение таблицы.
function noteColumn(notes, ctx) {
  if (!org().doworks) return el("td", { "data-l": "", class: "note-col" });   // у организации нет «Доработок»
  return el("td", { "data-l": "", class: "note-col" }, notes.map(n => noteIndicator(n, ctx)));
}

const PAGE = 50;
function peopleCard(ch, days) {
  const { rows, trimmed, untracked, firstMsgList, primaryUntracked, firstPrimary } = peopleRows(ch, days);
  const filters = TAG_FILTERS[ch];
  const sel = state.tagFilter[ch];
  const card = el("div", { class: "card people" });
  const title = "Кто требует внимания";
  card.append(el("div", { class: "card-head" }, el("h2", {}, title),
      dlButton(`${ch === "calls" ? "звонки" : "переписки"}-кто-требует-внимания.csv`, () => body)),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · ${periodCaption(days)} · строка — человек за день` +
      (inCities() ? " · время местное" : "")));

  const chips = el("div", { class: "chips", role: "group", "aria-label": "Показать" });
  const search = el("input", { class: "search", type: "search", placeholder: "Телефон, имя, текст",
                               value: state.query, "aria-label": "Поиск по таблице" });
  const body = el("div", {});
  card.append(el("div", { class: "tools" }, chips, search), body);

  const draw = (limit = PAGE) => {
    const q = state.query.trim().toLowerCase();
    const noteText = n => (typeof n === "string" ? n : `${n.summary || ""} ${n.text || ""} ${(n.issues || []).join(" ")}`);
    const hay = r => `${r.phone} ${r.name} ${r.notes.map(noteText).join(" ")}`.toLowerCase();
    const searched = q ? rows.filter(r => hay(r).includes(q)) : rows;
    chips.textContent = "";
    filters.forEach(([id, lab]) => {
      const n = searched.filter(r => hasTag(r, id)).length;
      chips.append(el("button", { type: "button", "aria-pressed": String(sel.has(id)),
        onclick: () => { sel.has(id) ? sel.delete(id) : sel.add(id); draw(); } }, lab, el("span", { class: "n" }, String(n))));
    });
    const shown = searched.filter(r => [...sel].every(t => hasTag(r, t)));
    body.textContent = "";
    if (!shown.length) {
      body.append(el("div", { class: "empty-box" }, emptyPeopleText(rows.length, trimmed, "За этот период никого нет")));
      return;
    }
    body.append(el("div", { class: "tbl-wrap" }, el("table", { class: "ppl" },
      el("thead", {}, el("tr", {}, ["Дата", "Студия", "Клиент", "Теги", "Комментарий", ""].map(h => el("th", {}, h)))),
      el("tbody", {}, shown.slice(0, limit).map(r => el("tr", {},
        el("td", { "data-l": "Дата" }, short(r.day)),
        el("td", { "data-l": "Студия" }, r.studio),
        el("td", { "data-l": "Клиент", class: "who" }, externalPhoneLink(ch, r.phone) || r.name || "без номера",
          r.phone && r.name ? el("span", { class: "nm" }, r.name) : null),
        el("td", { "data-l": "Теги", class: "tags" }, Object.keys(TAGS).filter(t => r.tags.has(t))
          .map(t => el("span", { class: `tag ${TAGS[t].cls}` }, TAGS[t].label))),
        el("td", { "data-l": "Комментарий", class: "cmt" }, r.notes.length ? r.notes.map(noteNode) : "—"),
        noteColumn(r.notes, { channel: ch, day: r.day, studio: r.studio, phone: r.phone, name: r.name })))))));
    if (shown.length > limit) {
      body.append(el("button", { class: "more", type: "button", onclick: () => draw(limit + PAGE) },
        `Показать ещё (${shown.length - limit})`));
    }
  };
  search.addEventListener("input", () => { state.query = search.value; draw(); });
  draw();
  // Пустую таблицу объясняет сама заглушка (emptyPeopleText), подпись — когда обрезана часть периода.
  if (trimmed && rows.length) card.append(el("p", { class: "cap", style: "margin-top:8px" }, listsNoteText()));
  if (untracked) card.append(el("p", { class: "cap", style: "margin-top:8px" },
    `Без ответа и замечания по людям собираются с ${short(firstMsgList)} — за более ранние дни есть только общая доля, на графике выше.`));
  if (primaryUntracked) card.append(el("p", { class: "cap", style: "margin-top:8px" },
    firstPrimary
      ? `Тег «первичный» ставится с ${short(firstPrimary)} — за более ранние дни известно только число первичных, без имён.`
      : "Тег «первичный» начнёт ставиться со следующего отчёта — до этого сохранялось только число первичных, без имён."));
  return card;
}

// ── Раздел «Звонки» ────────────────────────────────────────────────────────
function viewCalls(root) {
  const days = periodDays(), before = prevDays(days);
  const label = periodLabel();
  const t = callTotals(days), tb = callTotals(before);
  const [convTile, primaryTile, exclTile] = convTiles("calls", days);
  const answered = t.in_total - t.in_missed, answeredB = tb.in_total - tb.in_missed;
  root.append(el("div", { class: "tiles six" },
    tile({ label: "Входящие", value: t.daysWithData ? String(t.in_total) : "—",
           delta: { now: t.in_total, before: tb.daysWithData ? tb.in_total : null, unit: "pct", better: "up", label } }),
    tile({ label: "Принято", value: fmtPct(pct(answered, t.in_total)),
           sub: t.in_total ? [`${answered} из ${t.in_total}`, el("br"),
             `пропущено ${t.in_missed} · не перезвонили ${t.noCallback}, перезвонили ${t.in_missed_callback}`] : "",
           delta: { now: pct(answered, t.in_total), before: tb.daysWithData ? pct(answeredB, tb.in_total) : null, unit: "pp", better: "up", label } }),
    tile({ label: "Исходящие", value: t.daysWithData ? String(t.out_total) : "—",
           sub: t.out_total ? `${fmtPct(pct(t.out_total - t.out_noanswer, t.out_total))} дозвонились · без ответа ${t.out_noanswer}` : "нет данных",
           delta: { now: t.out_total, before: tb.daysWithData ? tb.out_total : null, unit: "pct", better: "up", label } }),
    convTile, primaryTile, exclTile));

  const cd = chartDays();
  const val = (d, f) => (DATA.calls[d] ? callTotals([d])[f] : null);
  const callsCard = el("div", { class: "card" },
    el("h2", {}, "Звонки по дням"),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · ${periodCaption(cd)}`),
    chart({ kind: "line", labels: cd.map(short), tipTitle: i => longDay(cd[i]), integer: true,
            aria: "Звонки по дням: входящие, исходящие и первичные",
            series: [{ name: "Входящие", color: "--calls", values: cd.map(d => val(d, "in_total")), fill: true },
                     { name: "Исходящие", color: "--accent", values: cd.map(d => val(d, "out_total")) },
                     { name: "Первичные", color: "--primary", values: cd.map(d => (DATA.conversion.calls[d] ? convTotals("calls", [d]).primary : null)), dash: true }] }));
  root.append(el("div", { class: "grid2" }, callsCard, convChart("calls")));
  const byStudio = convByStudio("calls", days);
  if (byStudio) root.append(byStudio);
  root.append(peopleCard("calls", days));

  const restored = [...days].filter(d => DATA.calls[d] && DATA.calls[d].source === "backfill");
  if (restored.length) root.append(el("div", { class: "note-box" },
    `По ${restored.length} ${plural(restored.length, "дню", "дням", "дням")} (${restored.map(short).join(", ")}) звонки восстановлены задним числом: ` +
    "цифры есть, а разбора разговоров тогда ещё не было."));
  root.append(convNote("calls", days));
}

// ── Раздел «Переписки» ─────────────────────────────────────────────────────
const MQ = ["n_dialogs", "n_new_bookings", "n_unanswered", "n_first_time", "n_first_time_booked", "n_ai_issues"];
function mqTotals(rows) {
  const t = Object.fromEntries(MQ.map(f => [f, 0]));
  const resp = { sum: 0, weight: 0 };
  for (const [name, r] of Object.entries(rows || {})) {
    if (state.studio && name !== state.studio) continue;
    for (const f of MQ) t[f] += r[f] || 0;
    addResponse(resp, r);
  }
  t.respMin = respMinutes(resp);
  return t;
}
const weekLabel = w => `${short(w.start)}–${short(w.end)}`;

// Диалоги по дням: всего и первичные — счётом, не в процентах (в отличие от
// конверсии/качества ниже). Первичные — пунктиром: так виднее, что это
// разрез того же «Всего», а не отдельная метрика.
function dialogsChart() {
  const cd = chartDays();
  const pt = cd.map(d => ((DATA.msgstats || {})[d] ? msgTotals([d]) : null));
  // Первичные — n_first_time дневного среза msgstats (с 01.10.2026 пишется
  // каждый вечер, за 06.07–30.09 восстановлен из истории дневной статистики).
  return el("div", { class: "card" },
    el("h2", {}, "Диалоги по дням"),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · ${periodCaption(cd)}`),
    chart({ kind: "line", labels: cd.map(short), tipTitle: i => longDay(cd[i]), integer: true,
            aria: "Диалоги по дням: всего и первичные",
            series: [{ name: "Все диалоги", color: "--messages", values: pt.map(t => (t ? t.n_dialogs : null)), fill: true },
                     { name: "Первичные", color: "--primary", values: pt.map(t => (t ? t.n_first_time : null)), dash: true }] }));
}

function msgProblemsChart() {
  const cd = chartDays();
  const pt = cd.map(d => ((DATA.msgstats || {})[d] ? msgTotals([d]) : null));
  const share = f => pt.map(t => (t && t.n_dialogs ? pct(t[f], t.n_dialogs) : null));
  const count = f => pt.map(t => (t && t.n_dialogs ? `${t[f]} из ${t.n_dialogs}` : null));
  return el("div", { class: "card" },
    el("h2", {}, "Без ответа и замечания по дням, %"),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · ${periodCaption(cd)}`),
    chart({ kind: "line", labels: cd.map(short), tipTitle: i => longDay(cd[i]), fmt: v => `${ruNum(v)}%`,
            aria: "Доля диалогов без ответа и с замечаниями по дням",
            series: [{ name: "⚠ Без ответа", color: "--bad", values: share("n_unanswered"), detail: count("n_unanswered") },
                     { name: "Замечания", color: "--issue", values: share("n_ai_issues"), detail: count("n_ai_issues") }] }));
}

// Диалоги по неделям — долгосрочный тренд (12 недель), независимо от периода
// сверху. Первичные — тем же пунктиром, что и в «Диалогах по дням».
function weeklyDialogsChart(weeks) {
  const labels = weeks.map(w => short(w.start));
  const tipTitle = i => `Неделя ${weekLabel(weeks[i])}`;
  const at = f => weeks.map(w => { const t = mqTotals(w.studios); return t.n_dialogs ? f(t) : null; });
  return el("div", { class: "card" }, el("h2", {}, "Диалоги по неделям"),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · по неделям`),
    chart({ kind: "line", labels, tipTitle, fmt: ruNum, integer: true, height: 160,
            aria: "Диалоги по неделям: всего и первичные",
            series: [{ name: "Все диалоги", color: "--messages", values: at(t => t.n_dialogs), fill: true },
                     { name: "Первичные", color: "--primary", values: at(t => t.n_first_time), dash: true }] }));
}

function viewMessages(root) {
  const days = periodDays(), before = prevDays(days);
  const label = periodLabel();
  const c = convTotals("messages", days), cb = convTotals("messages", before);
  const p = msgTotals(days), pb = msgTotals(before);
  // Первичные — берём готовую плитку из convTiles (та же логика, что и в
  // «Звонках»); «Конверсию» и «Не считали» строим сами — у переписок для них
  // отдельная, двухстрочная подпись (см. ниже).
  const [, primaryTile] = convTiles("messages", days);

  const convSub = c.clients
    ? [`${c.booked} из ${c.clients} обратившихся по записи${inCities() ? sinceNote(firstDayWith("messages", "clients"), days) : ""}`,
       c.excluded ? el("br") : null,
       c.excluded ? `не считали ${c.excluded} · запись не предполагалась` : null]
    : noDataNote("messages", "clients", days);
  const convTile = tile({ label: "Конверсия в запись", key: CH_COLOR.messages, value: fmtPct(pct(c.booked, c.clients)),
    sub: convSub,
    delta: { now: pct(c.booked, c.clients), before: pct(cb.booked, cb.clients), unit: "pp", better: "up", label } });

  root.append(el("div", { class: "tiles six" },
    tile({ label: "Диалогов", value: p.daysWithData ? String(p.n_dialogs) : "—",
           sub: p.daysWithData ? `данных за ${p.daysWithData} из ${days.length} дн.` : "нет данных" }),
    tile({ label: "⚠ Без ответа", key: "--bad", value: fmtPct(pct(p.n_unanswered, p.n_dialogs)),
           sub: p.n_dialogs ? `${p.n_unanswered} из ${p.n_dialogs} диалогов` : "",
           delta: { now: pct(p.n_unanswered, p.n_dialogs), before: pb.n_dialogs ? pct(pb.n_unanswered, pb.n_dialogs) : null,
                    unit: "pp", better: "down", label } }),
    tile({ label: "Замечания", key: "--issue", value: fmtPct(pct(p.n_ai_issues, p.n_dialogs)),
           sub: p.n_dialogs ? `${p.n_ai_issues} из ${p.n_dialogs} диалогов` : "",
           delta: { now: pct(p.n_ai_issues, p.n_dialogs), before: pb.n_dialogs ? pct(pb.n_ai_issues, pb.n_dialogs) : null,
                    unit: "pp", better: "down", label } }),
    convTile, primaryTile,
    tile({ label: "Время ответа", value: p.respMin === null ? "—" : `${ruNum(p.respMin)} мин`,
           sub: p.respMin === null ? "нет данных" : "в среднем до первого ответа",
           delta: { now: p.respMin, before: pb.respMin, unit: "abs", suffix: " мин", better: "down", label } })));

  root.append(el("div", { class: "subgroup" }, "По дням"));
  root.append(el("div", { class: "grid2" }, dialogsChart(), convChart("messages"), msgProblemsChart()));

  const weeks = (DATA.messages_quality.weeks || []).slice(-12);
  if (weeks.length) {
    root.append(el("div", { class: "subgroup" }, "По неделям · долгосрочный тренд"));
    const series = f => weeks.map(w => { const t = mqTotals(w.studios); return t.n_dialogs ? f(t) : null; });
    const respChart = el("div", { class: "card" }, el("h2", {}, "Время ответа по неделям, мин"),
      el("p", { class: "cap" }, `${state.studio || allLabel()} · по неделям`),
      chart({ kind: "line", labels: weeks.map(w => short(w.start)), tipTitle: i => `Неделя ${weekLabel(weeks[i])}`,
              fmt: ruNum, height: 160, aria: "Время ответа по неделям",
              series: [{ name: "минут", color: "--calls", values: series(t => t.respMin) }] }));
    root.append(el("div", { class: "grid2" }, weeklyDialogsChart(weeks), respChart));
  }

  const byStudio = convByStudio("messages", days);
  if (byStudio) root.append(byStudio);
  root.append(peopleCard("messages", days));
  root.append(convNote("messages", days));
}

// ── Раздел «Отзывы» ────────────────────────────────────────────────────────
// Этап 3 правок заказчицы 29.09: два вида отзывов переключателем —
// публичные (YClients и площадки через Поинтер) и из переписок (оценка визита
// 1–5 в ответ на запрос бота; по студиям — с 30.09.2026, раньше только по сети).
function starsNode(n) {
  return el("span", { class: "stars", title: `${n} из 5`, "aria-label": `${n} из 5` },
    "★".repeat(Math.max(0, n)), el("span", { class: "off" }, "★".repeat(Math.max(0, 5 - n))));
}

function chatRatings(days, studio = state.studio) {
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const list = [];
  let networkOnlyDays = 0, perStudioFrom = null, trimmed = false;
  for (const day of days) {
    const snap = (DATA.msgstats || {})[day];
    if (!snap) continue;
    const studios = snap.studios || {};
    if (Object.values(studios).some(r => r.rating_counts)) {
      if (!perStudioFrom) perStudioFrom = day;
      if (snap.lists_trimmed) trimmed = true;          // счёт оценок есть, а кто их ставил — уже нет
      for (const [name, r] of Object.entries(studios)) {
        if (studio && name !== studio) continue;
        for (const [k, n] of Object.entries(r.rating_counts || {})) counts[k] = (counts[k] || 0) + n;
        for (const x of r.ratings || []) list.push({ ...x, day, studio: name });
      }
    } else if (snap.rating_counts_network) {
      if (studio) { networkOnlyDays++; continue; }       // по студиям раньше не сохранялось
      for (const [k, n] of Object.entries(snap.rating_counts_network)) counts[k] = (counts[k] || 0) + n;
    }
  }
  return { counts, list, networkOnlyDays, perStudioFrom, trimmed };
}
function ratingSummary(counts) {
  const total = sum(Object.values(counts));
  const avg = total ? Math.round(10 * sum(Object.entries(counts).map(([k, n]) => k * n)) / total) / 10 : null;
  return { total, avg, neg: (counts[1] || 0) + (counts[2] || 0) + (counts[3] || 0) };
}

// Таблица со счётчиками-фильтрами, поиском и «показать ещё» — для отзывов.
function listCard({ id, title, cap, head, rows, chips, hay, render }) {
  const card = el("div", { class: "card people" }, el("h2", {}, title), el("p", { class: "cap" }, cap));
  if (!chips.some(([k]) => k === state.listFilter[id])) state.listFilter[id] = chips[0][0];
  const chipBox = el("div", { class: "chips", role: "group", "aria-label": "Показать" });
  const search = el("input", { class: "search", type: "search", placeholder: "Имя, телефон, текст",
                               value: state.query, "aria-label": "Поиск по таблице" });
  const body = el("div", {});
  card.append(el("div", { class: "tools" }, chipBox, search), body);
  const draw = (limit = PAGE) => {
    const q = state.query.trim().toLowerCase();
    const searched = q ? rows.filter(r => hay(r).toLowerCase().includes(q)) : rows;
    chipBox.textContent = "";
    chips.forEach(([k, lab, pred]) => chipBox.append(el("button", { type: "button", "aria-pressed": String(k === state.listFilter[id]),
      onclick: () => { state.listFilter[id] = k; draw(); } }, lab, el("span", { class: "n" }, String(searched.filter(pred).length)))));
    const pred = chips.find(([k]) => k === state.listFilter[id])[2];
    const shown = searched.filter(pred);
    body.textContent = "";
    if (!shown.length) { body.append(el("div", { class: "empty-box" }, rows.length ? "Ничего не нашлось" : "За этот период ничего нет")); return; }
    body.append(el("div", { class: "tbl-wrap" }, el("table", { class: "ppl" },
      el("thead", {}, el("tr", {}, head.map(h => el("th", {}, h)))),
      el("tbody", {}, shown.slice(0, limit).map(render)))));
    if (shown.length > limit) body.append(el("button", { class: "more", type: "button", onclick: () => draw(limit + PAGE) },
      `Показать ещё (${shown.length - limit})`));
  };
  search.addEventListener("input", () => { state.query = search.value; draw(); });
  draw();
  return card;
}
const isNeg = r => r.stars ? r.stars <= 3 : r.rating <= 3;
const clientCell = (phone, name) => el("td", { "data-l": "Клиент", class: "who" },
  externalPhoneLink("messages", phone) || name || "—", phone && name ? el("span", { class: "nm" }, name) : null);

function viewReviews(root) {
  const days = periodDays();
  const inPeriod = r => r.date >= days[0] && r.date <= days[days.length - 1] && (!state.studio || r.studio === state.studio);
  const pub = DATA.reviews.filter(inPeriod);
  const pubRated = pub.filter(r => r.stars);
  const pubAvg = pubRated.length ? Math.round(10 * sum(pubRated.map(r => r.stars)) / pubRated.length) / 10 : null;
  const sources = [...new Set(pub.map(r => r.source).filter(Boolean))];
  const chat = chatRatings(days), cs = ratingSummary(chat.counts);
  const chatNote = state.studio && chat.networkOnlyDays ? " · по студиям — с 30.09" : "";

  root.append(el("div", { class: "tiles six" },
    tile({ label: "Публичные — количество", value: String(pubRated.length),
           sub: sources.length ? sources.join(", ") : "нет данных" }),
    tile({ label: "Публичные — средняя оценка", value: pubAvg === null ? "—" : ruNum(pubAvg) }),
    tile({ label: "Публичные — негативные", key: "--bad", value: String(pub.filter(isNeg).length), sub: "1–3★" }),
    tile({ label: "Из переписок — количество", value: String(cs.total),
           sub: `${plural(cs.total, "оценка", "оценки", "оценок")} визитов${chatNote}` }),
    tile({ label: "Из переписок — средняя оценка", value: cs.avg === null ? "—" : ruNum(cs.avg) }),
    tile({ label: "Из переписок — негативные", key: "--bad", value: String(cs.neg), sub: "1–3★" })));
  // Оценки визитов из личного кабинета (просьба заказчицы 26.11.2026: «в раздел отзывы (не публичные),
  // отдельно отфильтровать, что это из лк») — клиент отвечает в кабинете на «Как вам …?» после визита.
  const lkr = lkRatings(days), lks = ratingSummary(lkr.counts);
  if (lkData()) root.append(el("div", { class: "tiles three" },
    tile({ label: "Из кабинета — количество", value: String(lks.total), sub: `${plural(lks.total, "оценка", "оценки", "оценок")} визитов в личном кабинете` }),
    tile({ label: "Из кабинета — средняя оценка", value: lks.avg === null ? "—" : ruNum(lks.avg) }),
    tile({ label: "Из кабинета — негативные", key: "--bad", value: String(lks.neg), sub: "1–3★" })));

  const kinds = [["all", "Все"], ["public", "Публичные"], ["chat", "Из переписок"], ...(lkData() ? [["lk", "Из кабинета"]] : [])];
  root.append(el("div", { class: "seg kind", role: "group", "aria-label": "Вид отзывов" },
    kinds.map(([k, lab]) => el("button", { type: "button",
      "aria-pressed": String(state.reviewsKind === k), onclick: () => { state.reviewsKind = k; save(); renderContent(); } }, lab))));

  // Считалки по произвольному набору дней — используются и для дневного
  // окна (chartDays), и для недельных вёдер (weekDays) ниже. «Все» —
  // публичные, из переписок и из кабинета складываются в одни и те же 1–5★.
  function pubRatingCounts(ds) {
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    for (const r of DATA.reviews) if (ds.includes(r.date) && (!state.studio || r.studio === state.studio) && r.stars) counts[r.stars]++;
    return counts;
  }
  function reviewCounts(ds) {
    if (state.reviewsKind === "chat") return chatRatings(ds).counts;
    if (state.reviewsKind === "public") return pubRatingCounts(ds);
    if (state.reviewsKind === "lk") return lkRatings(ds).counts;
    const a = pubRatingCounts(ds), b = chatRatings(ds).counts, c = lkRatings(ds).counts, out = {};
    for (const k of [1, 2, 3, 4, 5]) out[k] = (a[k] || 0) + (b[k] || 0) + (c[k] || 0);
    return out;
  }
  const reviewBucket = (ds, good) => { const c = reviewCounts(ds); return good ? c[4] + c[5] : c[1] + c[2] + c[3]; };
  const reviewAvg = ds => ratingSummary(reviewCounts(ds)).avg;
  const what = state.reviewsKind === "chat" ? "Оценки визитов из переписок"
    : state.reviewsKind === "lk" ? "Оценки визитов из кабинета"
    : state.reviewsKind === "public" ? "Публичные отзывы" : "Все отзывы";
  const studioNote = state.reviewsKind !== "public" && state.studio && !inCities() ? " · по студиям оценки из переписок сохраняются с 30.09, раньше — только по сети" : "";

  // По дням — окно следует за периодом сверху, как в «Звонках»/«Перепиках».
  const cd = chartDays();
  const dailyCap = `${state.studio || allLabel()} · ${periodCaption(cd)}${studioNote}`;
  root.append(el("div", { class: "subgroup" }, "По дням"));
  root.append(el("div", { class: "grid2" },
    el("div", { class: "card" }, el("h2", {}, `${what} по дням`), el("p", { class: "cap" }, dailyCap),
      chart({ kind: "stack", labels: cd.map(short), tipTitle: i => longDay(cd[i]), integer: true, totalName: "всего",
              aria: `${what} по дням: количество`,
              series: [{ name: "4–5★", color: "--primary", values: cd.map(d => reviewBucket([d], true)) },
                       { name: "⚠ 1–3★", color: "--bad", values: cd.map(d => reviewBucket([d], false)) }] })),
    el("div", { class: "card" }, el("h2", {}, "Средняя оценка по дням"), el("p", { class: "cap" }, dailyCap),
      chart({ kind: "line", labels: cd.map(short), tipTitle: i => longDay(cd[i]), yMax: 5, fmt: ruNum,
              aria: "Средняя оценка по дням",
              series: [{ name: "Средняя", color: "--accent", values: cd.map(d => reviewAvg([d])) }] }))));

  // По неделям — долгосрочный тренд, последние 12, независимо от периода.
  const lastMon = mondayOf(yesterday());
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(lastMon, -7 * (11 - i)));
  const weekDays = w => dayRange(w, addDays(w, 6));
  const weeksCap = `${state.studio || allLabel()} · последние 12 недель${studioNote}`;
  root.append(el("div", { class: "subgroup" }, "По неделям · долгосрочный тренд"));
  root.append(el("div", { class: "grid2" },
    el("div", { class: "card" }, el("h2", {}, `${what} по неделям`), el("p", { class: "cap" }, weeksCap),
      chart({ kind: "stack", labels: weeks.map(short), tipTitle: i => `Неделя с ${short(weeks[i])}`, integer: true, totalName: "всего",
              aria: `${what} по неделям: количество`,
              series: [{ name: "4–5★", color: "--primary", values: weeks.map(w => reviewBucket(weekDays(w), true)) },
                       { name: "⚠ 1–3★", color: "--bad", values: weeks.map(w => reviewBucket(weekDays(w), false)) }] })),
    el("div", { class: "card" }, el("h2", {}, "Средняя оценка по неделям"), el("p", { class: "cap" }, weeksCap),
      chart({ kind: "line", labels: weeks.map(short), tipTitle: i => `Неделя с ${short(weeks[i])}`, yMax: 5, fmt: ruNum,
              aria: "Средняя оценка по неделям",
              series: [{ name: "Средняя", color: "--accent", values: weeks.map(w => reviewAvg(weekDays(w))) }] }))));

  const hasText = r => !!(r.text && r.text.trim());
  const textChips = [["text", "С текстом", hasText], ["notext", "Без текста", r => !hasText(r)]];
  // В переписках клиент отвечает на запрос оценки текстом всегда — даже
  // голой цифрой («5»). «Без текста» здесь значит «ничего содержательного
  // не дописал», поэтому порог по длине, а не просто наличие поля.
  const hasComment = r => !!(r.text && r.text.trim().length >= 5);
  const commentChips = [["text", "С текстом", hasComment], ["notext", "Без текста", r => !hasComment(r)]];

  if (state.reviewsKind === "all" || state.reviewsKind === "public") {
    root.append(listCard({ id: "public", title: "Публичные отзывы",
      cap: `${state.studio || allLabel()} · ${periodCaption(days)} · ${org().reviews_sources}`,
      head: ["Дата", "Студия", "Откуда", "Оценка", "Клиент", "Отзыв"], rows: pub,
      chips: [["all", "Все", () => true], ["neg", "1–3★", isNeg], ...textChips,
              ...sources.map(s => [`src:${s}`, s, r => r.source === s])],
      hay: r => `${r.phone} ${r.client} ${r.text} ${r.source} ${r.studio} ${r.specialist}`,
      render: r => el("tr", { class: isNeg(r) ? "neg" : "" },
        el("td", { "data-l": "Дата" }, short(r.date)), el("td", { "data-l": "Студия" }, r.studio),
        el("td", { "data-l": "Откуда" }, r.source || "—"), el("td", { "data-l": "Оценка" }, r.stars ? starsNode(r.stars) : "—"),
        clientCell(r.phone, r.client),
        el("td", { "data-l": "Отзыв", class: "cmt" }, r.text || "без текста",
          r.specialist ? el("div", { class: "sp" }, `мастер: ${r.specialist}`) : null)) }));
  }
  if (lkData() && (state.reviewsKind === "all" || state.reviewsKind === "lk")) {
    const rows = lkr.list.slice().sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
    root.append(listCard({ id: "lk", title: "Оценки визитов из личного кабинета",
      cap: `${state.studio || allLabel()} · ${periodCaption(days)} · клиент ответил в кабинете на «Как вам …?» после визита`,
      head: ["Дата", "Студия", "Оценка", "Клиент", "Визит"], rows,
      chips: [["all", "Все", () => true], ["neg", "1–3★", isNeg]],
      hay: r => `${r.phone} ${r.name} ${r.service} ${r.expert} ${r.studio}`,
      render: r => el("tr", { class: isNeg(r) ? "neg" : "" },
        el("td", { "data-l": "Дата" }, `${short(r.date)} ${r.time || ""}`), el("td", { "data-l": "Студия" }, r.studio),
        el("td", { "data-l": "Оценка" }, starsNode(r.rating)), clientCell(r.phone, r.name),
        el("td", { "data-l": "Визит", class: "cmt" }, r.service || "—",
          r.expert || r.visit_date ? el("div", { class: "sp" },
            [r.expert ? `эксперт: ${r.expert}` : "", r.visit_date ? `визит ${short(r.visit_date)}` : ""].filter(Boolean).join(" · ")) : null)) }));
  }
  if (state.reviewsKind === "all" || state.reviewsKind === "chat") {
    const rows = chat.list.sort((a, b) => (b.day + b.time).localeCompare(a.day + a.time));
    root.append(listCard({ id: "chat", title: "Оценки визитов из переписок",
      cap: `${state.studio || allLabel()} · ${periodCaption(days)} · ответ клиента на запрос оценки и что он дописал в течение часа`,
      head: ["Дата", "Студия", "Оценка", "Клиент", "Сообщение"], rows,
      chips: [["all", "Все", () => true], ["neg", "1–3★", isNeg], ...commentChips],
      hay: r => `${r.phone} ${r.name} ${r.text} ${r.studio}`,
      render: r => el("tr", { class: isNeg(r) ? "neg" : "" },
        el("td", { "data-l": "Дата" }, `${short(r.day)} ${r.time || ""}`), el("td", { "data-l": "Студия" }, r.studio),
        el("td", { "data-l": "Оценка" }, starsNode(r.rating)), clientCell(r.phone, r.name),
        el("td", { "data-l": "Сообщение", class: "cmt" }, r.text || "—")) }));
    if (chat.trimmed) root.append(el("div", { class: "note-box" },
      `${listsNoteText()} Все оценки за период — в плитках и на графике.`));
    else if (!rows.length && !inCities()) root.append(el("div", { class: "note-box" },
      "Оценки из переписок по отдельным клиентам сохраняются с 30.09.2026. За более ранние дни есть только общий счёт по сети — он в плитках и на графике."));
  }
}

// ── Раздел «Администраторы» ────────────────────────────────────────────────
// Просьба заказчицы 06.10.2026: личная динамика администраторов. Звонки и
// переписки у нас считаются по студии за день, а не по человеку, поэтому день
// студии приписывается тому, кто стоит на него в графике YClients (Филиал →
// Настройки → График работы). Двое в графике за день — день идёт обоим и
// считается «сменой вдвоём». Строка таблицы — человек в студии: в разных
// студиях разная база, сравнивать имеет смысл внутри одной.
const shiftData = () => DATA.shifts || null;
const shiftsOn = (day, studio) => ((shiftData().days || {})[day] || {})[studio] || [];
const personName = who => ((shiftData().people || {})[who] || {}).name || "без имени";
const inShiftRange = day => { const s = shiftData(); return !!s && day >= s.from && day <= s.to; };

function adminAcc() {
  return { shifts: 0, shared: 0, cClients: 0, cBooked: 0, cIssues: 0, cAnalyzed: 0, cCalls: 0, cDays: 0, noCallback: 0, cMissed: 0,
           mClients: 0, mBooked: 0, dialogs: 0, unanswered: 0, msgIssues: 0, resp: { sum: 0, weight: 0 } };
}
// Добавляет в накопитель день студии: все её показатели за этот день.
function addStudioDay(a, day, studio) {
  const cc = ((DATA.conversion.calls[day] || {}).studios || {})[studio];
  if (cc) { a.cClients += cc.clients || 0; a.cBooked += cc.booked || 0; }
  const cs = DATA.calls[day], st = ((cs || {}).studios || {})[studio];
  if (st) {
    a.cDays++;
    a.noCallback += listLen(st, "missed_no_callback");
    a.cMissed += st.in_missed || 0;
    // Восстановленные задним числом дни (01–24.09) — без разбора разговоров.
    if (cs.source !== "backfill") {
      a.cIssues += listLen(st, "issues"); a.cAnalyzed++;
      a.cCalls += (st.in_total || 0) + (st.out_total || 0);
    }
  }
  const mc = ((DATA.conversion.messages[day] || {}).studios || {})[studio];
  if (mc) { a.mClients += mc.clients || 0; a.mBooked += mc.booked || 0; }
  const ms = (((DATA.msgstats || {})[day] || {}).studios || {})[studio];
  if (ms) {
    a.dialogs += ms.n_dialogs || 0; a.unanswered += ms.n_unanswered || 0; a.msgIssues += ms.n_ai_issues || 0;
    addResponse(a.resp, ms, ms.n_responses);
  }
}

// Администраторы за дни: Map «кто|студия» → {who, studio, acc, days}.
// Плюс дни студий без администратора в графике — их показатели ни на кого не
// записываются, и это надо показать, а не потерять молча.
function adminRows(days) {
  const rows = new Map(), unassigned = {};
  for (const day of days) {
    if (!inShiftRange(day)) continue;
    for (const studio of studioNames()) {
      if ((shiftData().failed || []).includes(studio)) continue;
      const on = shiftsOn(day, studio);
      if (!on.length) {
        const hasData = (DATA.conversion.calls[day] || {}).studios?.[studio] || (DATA.msgstats || {})[day]?.studios?.[studio];
        if (hasData) unassigned[studio] = (unassigned[studio] || 0) + 1;
        continue;
      }
      for (const s of on) {
        const key = `${s.who}|${studio}`;
        if (!rows.has(key)) rows.set(key, { key, who: s.who, studio, acc: adminAcc(), days: [] });
        const r = rows.get(key);
        r.acc.shifts++;
        if (on.length > 1) r.acc.shared++;
        r.days.push(day);
        addStudioDay(r.acc, day, studio);
      }
    }
  }
  const order = s => (DATA.studios.indexOf(s) + 1 || 99);
  return { rows: [...rows.values()].sort((a, b) => order(a.studio) - order(b.studio) || b.acc.shifts - a.acc.shifts),
           unassigned };
}
function studioAcc(days, studio) {
  const a = adminAcc();
  for (const day of days) for (const s of studio ? [studio] : studioNames()) addStudioDay(a, day, s);
  return a;
}

// Порог подсветки «хуже сети»: просадка показателя относительно среднего по
// ВСЕЙ сети — даже если сверху выбрана одна студия (studioNames() тут не
// годится, он уважает фильтр; обходим его явным DATA.studios).
const WARN_PP = 3;       // процентных пунктов — для долей (конверсия, замечания, …)
const WARN_RESP_MIN = 5; // минут сверх сетевого среднего — для времени ответа
function networkBaseline(days) {
  const a = adminAcc();
  for (const day of days) for (const s of DATA.studios) addStudioDay(a, day, s);
  return {
    conv: pct(a.cBooked + a.mBooked, a.cClients + a.mClients),
    callsBooked: pct(a.cBooked, a.cClients),
    callIssues: a.cAnalyzed ? pct(a.cIssues, a.cCalls) : null,
    noCallback: a.cMissed ? pct(a.noCallback, a.cMissed) : null,
    msgBooked: pct(a.mBooked, a.mClients),
    unanswered: a.dialogs ? pct(a.unanswered, a.dialogs) : null,
    msgIssues: a.dialogs ? pct(a.msgIssues, a.dialogs) : null,
    resp: respMinutes(a.resp),
  };
}

// net — сетевой бейзлайн (networkBaseline), всегда по всей сети, независимо
// от фильтра студии сверху. lowBad/highBad — просадка относительно него на
// WARN_PP п.п. и больше: lowBad для долей, где больше — лучше (конверсия),
// highBad — где меньше — лучше (замечания, не перезвонили, без ответа).
function adminCells(a, net) {
  const resp = respMinutes(a.resp);
  const conv = pct(a.cBooked + a.mBooked, a.cClients + a.mClients);
  const callsBooked = pct(a.cBooked, a.cClients);
  const callIssues = a.cAnalyzed ? pct(a.cIssues, a.cCalls) : null;
  const noCallback = a.cMissed ? pct(a.noCallback, a.cMissed) : null;
  const msgBooked = pct(a.mBooked, a.mClients);
  const unanswered = a.dialogs ? pct(a.unanswered, a.dialogs) : null;
  const msgIssues = a.dialogs ? pct(a.msgIssues, a.dialogs) : null;
  const lowBad = (v, base) => v !== null && base !== null && base - v >= WARN_PP;
  const highBad = (v, base) => v !== null && base !== null && v - base >= WARN_PP;
  const respBad = resp !== null && net.resp !== null && resp - net.resp >= WARN_RESP_MIN;
  return [
    el("td", { "data-l": "Смен" }, String(a.shifts), a.shared ? el("span", { class: "pct" }, `вдвоём ${a.shared}`) : null),
    el("td", { "data-l": "Общая конверсия" }, frac(a.cBooked + a.mBooked, a.cClients + a.mClients, lowBad(conv, net.conv))),
    el("td", { "data-l": "Звонки · записались", class: "grp" }, frac(a.cBooked, a.cClients, lowBad(callsBooked, net.callsBooked))),
    el("td", { "data-l": "Замечания по звонкам" }, a.cAnalyzed ? frac(a.cIssues, a.cCalls, highBad(callIssues, net.callIssues)) : "—"),
    el("td", { "data-l": "Не перезвонили" }, a.cMissed ? frac(a.noCallback, a.cMissed, highBad(noCallback, net.noCallback)) : "—"),
    el("td", { "data-l": "Переписки · записались", class: "grp" }, frac(a.mBooked, a.mClients, lowBad(msgBooked, net.msgBooked))),
    el("td", { "data-l": "Без ответа" }, a.dialogs ? frac(a.unanswered, a.dialogs, highBad(unanswered, net.unanswered)) : "—"),
    el("td", { "data-l": "С замечаниями" }, a.dialogs ? frac(a.msgIssues, a.dialogs, highBad(msgIssues, net.msgIssues)) : "—"),
    el("td", { "data-l": "Ответ" }, resp === null ? "—"
      : respBad ? el("span", { class: "flag-bad" }, `⚠ ${ruNum(resp)} мин`) : `${ruNum(resp)} мин`),
  ];
}
// Два ряда заголовков: «Звонки»/«Переписки» группируют свои колонки одной
// подписью сверху, чтобы не повторять слово в каждом заголовке колонки.
function adminHead() {
  return el("thead", {},
    el("tr", {},
      el("th", { rowspan: "2" }, "Администратор"), el("th", { rowspan: "2" }, "Смен"),
      el("th", { rowspan: "2" }, "Общая конверсия"),
      el("th", { colspan: "3", class: "grp" }, "Звонки"), el("th", { colspan: "4", class: "grp" }, "Переписки")),
    el("tr", {},
      el("th", { class: "grp" }, "Записи"), el("th", {}, "Замечания"), el("th", {}, "Не перезвонили"),
      el("th", { class: "grp" }, "Записи"), el("th", {}, "Без ответа"), el("th", {}, "Замечания"), el("th", {}, "Ответ")));
}

// Личная динамика: последние 12 недель по сменам этого человека в этой
// студии, независимо от периода сверху — как «по неделям» в других разделах.
function adminTrend(r) {
  const lastMon = mondayOf(yesterday());
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(lastMon, -7 * (11 - i)));
  const accs = weeks.map(w => {
    const a = adminAcc();
    for (const day of dayRange(w, addDays(w, 6))) {
      if (!inShiftRange(day) || !shiftsOn(day, r.studio).some(s => s.who === r.who)) continue;
      a.shifts++;
      addStudioDay(a, day, r.studio);
    }
    return a.shifts ? a : null;
  });
  const val = f => accs.map(a => (a ? f(a) : null));
  const share = (num, den) => val(a => (a[den] ? pct(a[num], a[den]) : null));
  const detail = (num, den) => val(a => (a[den] ? `${a[num]} из ${a[den]} · ${a.shifts} ${plural(a.shifts, "смена", "смены", "смен")}` : null));
  const labels = weeks.map(short), tipTitle = i => `Неделя с ${short(weeks[i])}`;
  const cap = `${personName(r.who)} · ${r.studio} · по неделям, только его смены`;
  const card = (title, c) => el("div", { class: "card" }, el("h2", {}, title), el("p", { class: "cap" }, cap), c);
  return el("div", { class: "grid2" },
    card("Конверсия в запись, %", chart({ kind: "line", labels, tipTitle, yMax: 100, fmt: v => `${ruNum(v)}%`,
      aria: "Конверсия в запись по неделям: звонки и переписки",
      series: [{ name: "Звонки", color: "--calls", values: share("cBooked", "cClients"), detail: detail("cBooked", "cClients") },
               { name: "Переписки", color: "--messages", values: share("mBooked", "mClients"), detail: detail("mBooked", "mClients") }] })),
    card("Переписки: без ответа и замечания, %", chart({ kind: "line", labels, tipTitle, fmt: v => `${ruNum(v)}%`,
      aria: "Доля переписок без ответа и с замечаниями по неделям",
      series: [{ name: "⚠ Без ответа", color: "--bad", values: share("unanswered", "dialogs"), detail: detail("unanswered", "dialogs") },
               { name: "Замечания", color: "--issue", values: share("msgIssues", "dialogs"), detail: detail("msgIssues", "dialogs") }] })),
    card("Время ответа в переписках, мин", chart({ kind: "line", labels, tipTitle, fmt: ruNum,
      aria: "Среднее время ответа по неделям",
      series: [{ name: "минут", color: "--messages", values: val(a => respMinutes(a.resp)) }] })),
    card("Звонки: замечания и не перезвонили, %", chart({ kind: "line", labels, tipTitle, fmt: v => `${ruNum(v)}%`,
      aria: "Доля звонков с замечаниями и доля пропущенных без перезвона по неделям",
      series: [{ name: "Замечания", color: "--issue", values: share("cIssues", "cCalls"), detail: detail("cIssues", "cCalls") },
               { name: "⚠ Не перезвонили", color: "--bad", values: share("noCallback", "cMissed"), detail: detail("noCallback", "cMissed") }] })));
}

const ADMIN_ISSUE_CH = [["calls", "Звонок"], ["messages", "Переписка"]];
// Общий список тегов обоих каналов (у звонков и переписок частично разные —
// см. TAG_FILTERS) — чипы ниже показывают только те, что реально встретились.
const ADMIN_ISSUE_TAGS = [["primary", "Первичный"], ["unbooked", "Не записался"], ["unanswered", "Не ответили"],
                          ["nocallback", "Не перезвонили"], ["issue", "Замечание"]];

// Конкретные случаи (не агрегаты): те же данные, что в общей «Кто требует
// внимания», но отфильтрованные на смены этого администратора — r.days и
// r.studio пришли из adminRows() для текущего периода сверху. Чипы канала и
// тегов — мультивыбор, и работают вместе как «И»: «Звонок» + «Не записался» +
// «Первичный» одновременно сузят список до строк со всеми тремя признаками.
function adminIssuesCard(r) {
  let trimmed = false;
  const rowsOf = ch => {
    const p = peopleRows(ch, r.days);
    trimmed = trimmed || p.trimmed;
    return p.rows.filter(x => x.studio === r.studio).map(x => ({ ...x, ch }));
  };
  const rows = [...rowsOf("calls"), ...rowsOf("messages")].sort((a, b) => b.day.localeCompare(a.day));
  const selCh = new Set(), selTags = new Set();
  const matches = x => (!selCh.size || selCh.has(x.ch)) && [...selTags].every(t => hasTag(x, t));

  const chChips = el("div", { class: "chips", role: "group", "aria-label": "Канал" });
  const tagChips = el("div", { class: "chips", role: "group", "aria-label": "Тип" });
  const body = el("div", {});
  const card = el("div", { class: "card people" });
  card.append(el("div", { class: "card-head" }, el("h2", {}, "Ошибки и пропуски"),
      dlButton("ошибки-администратора.csv", () => body)),
    el("p", { class: "cap" }, `${personName(r.who)} · ${r.studio} · его смены за ${periodCaption(r.days)}`),
    el("div", { class: "tools" }, chChips, tagChips), body);

  const draw = () => {
    chChips.textContent = "";
    ADMIN_ISSUE_CH.forEach(([id, lab]) => {
      const n = rows.filter(x => x.ch === id).length;
      if (!n) return;
      chChips.append(el("button", { type: "button", "aria-pressed": String(selCh.has(id)),
        onclick: () => { selCh.has(id) ? selCh.delete(id) : selCh.add(id); draw(); } }, lab, el("span", { class: "n" }, String(n))));
    });
    tagChips.textContent = "";
    ADMIN_ISSUE_TAGS.forEach(([id, lab]) => {
      const n = rows.filter(x => hasTag(x, id)).length;
      if (!n) return;
      tagChips.append(el("button", { type: "button", "aria-pressed": String(selTags.has(id)),
        onclick: () => { selTags.has(id) ? selTags.delete(id) : selTags.add(id); draw(); } }, lab, el("span", { class: "n" }, String(n))));
    });
    const shown = rows.filter(matches);
    body.textContent = "";
    if (!shown.length) {
      body.append(el("div", { class: "empty-box" }, emptyPeopleText(rows.length, trimmed, "За эти смены ошибок и пропусков не найдено")));
      return;
    }
    body.append(el("div", { class: "tbl-wrap" }, el("table", { class: "ppl" },
      el("thead", {}, el("tr", {}, ["Дата", "Канал", "Клиент", "Теги", "Комментарий", ""].map(h => el("th", {}, h)))),
      el("tbody", {}, shown.map(x => el("tr", {},
        el("td", { "data-l": "Дата" }, short(x.day)),
        el("td", { "data-l": "Канал" }, x.ch === "calls" ? "Звонок" : "Переписка"),
        el("td", { "data-l": "Клиент", class: "who" }, externalPhoneLink(x.ch, x.phone) || x.name || "без номера",
          x.phone && x.name ? el("span", { class: "nm" }, x.name) : null),
        el("td", { "data-l": "Теги", class: "tags" }, Object.keys(TAGS).filter(t => x.tags.has(t))
          .map(t => el("span", { class: `tag ${TAGS[t].cls}` }, TAGS[t].label))),
        el("td", { "data-l": "Комментарий", class: "cmt" }, x.notes.length ? x.notes.map(noteNode) : "—"),
        noteColumn(x.notes, { channel: x.ch, day: x.day, studio: x.studio, phone: x.phone, name: x.name })))))));
  };
  draw();
  if (trimmed && rows.length) card.append(el("p", { class: "cap", style: "margin-top:8px" }, listsNoteText()));
  return card;
}

// ── Клиника: «Задачи менеджеру» — проверка отметок по звонкам и сообщениям ─────
// Просьба Евгении 18.12.2026: менеджер нажал «Выполнено» — был ли на самом деле звонок или
// сообщение. Каждое утро бот (cs_dashboard/task_check.py) сверяет отметки менеджеров в кабинете
// со звонками клиники и сообщениями менеджеров в WhatsApp и Telegram клиники за неделю до
// отметки; здесь — сводка за 30 дней (DATA.tasks), подробности — у самих задач в кабинете.
function tasksCheckCard() {
  const t = DATA && DATA.tasks;
  if (!t || !(t.managers || []).length) return null;
  const card = el("div", { class: "card people", id: "tasks-check" });
  const cell = (label, v) => el("td", { "data-l": label }, v);
  const rows = t.managers.map(m => el("tr", {},
    el("td", { "data-l": "Менеджер", class: "who" }, m.name,
      el("span", { class: "nm" }, [m.closed ? `закрыто ${m.closed}` : "", m.cancelled ? `отменено ${m.cancelled}` : "",
                                   m.contacts ? `«связались» ${m.contacts}` : ""].filter(Boolean).join(" · "))),
    cell("Проверено отметок", String(m.checked)),
    cell("✓ Подтверждено", `${m.ok}${m.checked ? ` · ${Math.round(100 * m.ok / m.checked)}%` : ""}`),
    cell("⚠ Не нашлось", m.warn ? el("b", { class: "tc-warn-n" }, String(m.warn)) : "0"),
    cell("? Не проверить", String(m.nodata))));
  card.append(el("div", { class: "card-head" }, el("h2", {}, "Задачи менеджеру — проверка отметок")),
    el("p", { class: "cap" }, `за ${t.days} дней (${short(t.from)} — ${short(t.to)}) · отметки «позвонил», «написал», ` +
      "«запись сделана» и закрытия задач кабинета против звонков клиники и сообщений менеджеров в WhatsApp и Telegram клиники"),
    el("div", { class: "tbl-wrap" }, el("table", { class: "ppl" },
      el("thead", {}, el("tr", {}, ["Менеджер", "Проверено", "✓ Подтверждено", "⚠ Не нашлось", "? Не проверить"].map(h => el("th", {}, h)))),
      el("tbody", {}, rows))));
  const warn = t.warn || [];
  if (warn.length) {
    const kind = k => (t.kinds && t.kinds[k]) || "";
    card.append(el("h3", { class: "tc-h" }, `Не нашлось — ${warn.length}`),
      el("ul", { class: "tc-list" }, warn.slice(0, 40).map(w => el("li", {},
        el("span", { class: "tc-at" }, `${short(w.at.slice(0, 10))} ${w.at.slice(11, 16)}`), " · ", w.who, " · ",
        el("b", {}, w.title || kind(w.kind)), el("div", { class: "tc-why" }, w.text)))));
    if (warn.length > 40) card.append(el("p", { class: "cap" }, `и ещё ${warn.length - 40} — все в кабинете.`));
  }
  card.append(el("p", { class: "cap" }, "Звонок — исходящий на номер пациента (и недозвон) или отвеченный входящий от него; " +
    "сообщение — ручное сообщение менеджера в канале клиники (без рассылок и уведомлений); ищем за 7 дней до отметки. " +
    "✓ — нашёлся звонок или сообщение либо процедура по задаче уже записана или проведена в YClients; " +
    "? — пациент в эти дни был в клинике (могли договориться лично) или звонков за день ещё нет в журнале. " +
    "Не видно звонков с личных телефонов, СМС и Telegram без номера — такое «не нашлось» уточните у менеджера. ",
    t.admin_url ? el("a", { href: t.admin_url, target: "_blank", rel: "noopener" }, "Кабинет → Задачи → «Не подтверждено»") : ""));
  return card;
}

function viewAdmins(root) {
  const tasksCard = org().id === "metod" ? tasksCheckCard() : null;
  if (!shiftData()) {
    root.append(el("div", { class: "empty-box" },
      "График администраторов из YClients пока не загружен — раздел заполнится со следующим обновлением данных."));
    if (tasksCard) root.append(tasksCard);
    return;
  }
  const days = periodDays();
  const { rows, unassigned } = adminRows(days);
  const card = el("div", { class: "card people" });
  const body = el("div", {});
  card.append(el("div", { class: "card-head" }, el("h2", {}, "Администраторы"),
      dlButton("администраторы.csv", () => body)),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · ${periodCaption(days)} · смены по графику YClients · нажмите на строку — личная динамика`),
    body);
  if (!rows.length) {
    body.append(el("div", { class: "empty-box" }, "В графике YClients за этот период нет смен администраторов"));
  } else {
    const total = studioAcc(days.filter(inShiftRange), state.studio);
    total.shifts = sum(rows.map(r => r.acc.shifts));
    const net = networkBaseline(days.filter(inShiftRange));
    const tr = rows.map(r => el("tr", { class: `click${state.admin === r.key ? " sel" : ""}`,
        onclick: () => { state.admin = state.admin === r.key ? "" : r.key; renderContent();
                         if (state.admin) $("#admin-trend")?.scrollIntoView({ behavior: "smooth", block: "start" }); } },
      el("td", { "data-l": "Администратор", class: "who" }, personName(r.who), el("span", { class: "nm" }, r.studio)),
      adminCells(r.acc, net)));
    tr.push(el("tr", { class: "total" }, el("td", { "data-l": "", class: "who" }, state.studio || allLabel(),
      el("span", { class: "nm" }, "все дни, для сравнения")), adminCells(total, net)));
    body.append(el("div", { class: "tbl-wrap" }, el("table", { class: "ppl adm" }, adminHead(), el("tbody", {}, tr))));
  }
  root.append(card);

  // Ранний месяц может начинаться раньше, чем загружен график смен.
  const outside = days.filter(d => !inShiftRange(d));
  if (outside.length) root.append(el("div", { class: "note-box" },
    `График смен из YClients загружен с ${short(shiftData().from)} — ${outside.length} ${plural(outside.length, "день", "дня", "дней")} ` +
    "этого периода в таблицу не вошли."));
  const gaps = Object.entries(unassigned);
  if (gaps.length) root.append(el("div", { class: "note-box" },
    `Нет администратора в графике YClients: ${gaps.map(([s, n]) => `${s} — ${n} ${plural(n, "день", "дня", "дней")}`).join(", ")}. ` +
    "Показатели этих дней ни на кого не записаны — проверьте график работы в YClients."));
  if ((shiftData().failed || []).length) root.append(el("div", { class: "note-box" },
    `YClients не отдал график: ${shiftData().failed.join(", ")} — эти студии сейчас без администраторов.`));

  const sel = rows.find(r => r.key === state.admin);
  if (sel) {
    root.append(el("div", { class: "subgroup", id: "admin-trend" }, `${personName(sel.who)} · динамика`));
    root.append(adminTrend(sel));
    root.append(adminIssuesCard(sel));
  }
  const single = DATA.studios.length < 2;    // клиника: одна «студия», сравнение — с ней же целиком
  root.append(el("div", { class: "note-box" },
    `Звонки и переписки считаются по ${single ? "клинике" : "студии"} за день, поэтому день приписывается администратору, который стоит в графике ` +
    "работы YClients (Филиал → Настройки → График работы). Если в графике двое — день засчитан обоим («вдвоём»). " +
    "Замечания по звонкам — разговоры, где модель нашла ошибки администратора, в процентах от звонков за дни с разбором. " +
    `Строка «${allLabel()}»${single ? "" : " или студии"} — все дни периода, для сравнения. ` +
    `⚠ — показатель заметно хуже среднего ${single ? "по клинике" : "по всей сети"} (${WARN_PP} п.п. и больше для долей, ${WARN_RESP_MIN} мин и больше ` +
    (single ? "для времени ответа)." : "для времени ответа) — сравнение всегда со всей сетью, даже если выше выбрана одна студия.")));
  if (tasksCard) root.append(tasksCard);
}

// ── Раздел «Личный кабинет» ────────────────────────────────────────────────
// Просьба заказчицы 26.11.2026: сводка по кабинету клиентов и как эксперты
// заполняют карточки рекомендаций («вчера было 10 чел в студии, из них
// заполнены карточки у 4 = 40%, за месяц было 100 чел, заполнено 35 карточек
// = 35%»). Цифры считает сам кабинет (репозиторий faceroom_lk, Cabinet\CsReport),
// по дням и студиям:
//   пришли — разные клиенты с визитом «клиент пришёл» в YClients;
//   карточка на визите — эксперт заполнил карточку рекомендаций к этому визиту;
//   с карточкой — карточка с этого или прошлого визита (не старше
//     lk.with_card_days дней): клиенту посреди курса новую карточку не заполняют;
// то же по экспертам — сотрудникам записей. Клиент, который за день был у двух
// сотрудников, засчитан каждому, поэтому сумма по экспертам бывает больше студии.
// Активные клиенты кабинета — разными людьми за день, неделю или месяц (готовыми
// числами из кабинета: сложить дни нельзя).
// С 15.12.2026 (фрейм заказчицы (9): «когда выбираешь конкретную студию/филиал, не
// все отчеты показывают данные по нему») у каждого пользователя кабинета есть
// студия — последнего визита в YClients (кабинет, версия 3): итоги, «с карточкой
// среди пользователей» и активные — и по студии. Сотрудники FaceRoom со своим
// кабинетом — «Команда», без карточки клиента в YClients — «Нет в YClients»,
// закрытые студии и города без кабинета — «Другие студии».
const lkData = () => DATA.lk || null;
const LK_USER_SCOPES = [["other", "Другие студии"], ["team", "Команда FaceRoom"], ["none", "Нет в YClients"]];
// Пользователи кабинета по студиям за всё время ({студия: {accounts, with_card}}) или null — кабинет старой версии
const lkUserStudios = () => { const s = (lkData().totals || {}).studios; return s && typeof s === "object" ? s : null; };
const LK_EXPERTS_PAGE = 30;
// Города, где работает кабинет, кроме сети управляющих (DATA.lk.regions; заказчица, 10.12.2026: «на странице ЛК
// добавить остальные города, где есть ЛК»). В общий список студий (DATA.studios) они не входят. «Вся сеть» —
// по-прежнему студии управляющих, вместе с городами — «Сеть и города». В «Переписках» и «Отзывах» города — отдельно
// от сети, см. «Другие города» выше.
const lkRegions = () => ((lkData() && lkData().regions) || []).filter(s => !DATA.studios.includes(s));
const lkStudios = () => [...DATA.studios, ...lkRegions()];
const lkAllLabel = () => (lkRegions().length ? "Сеть и города" : allLabel());

function lkBodyOnly(studio, staffId, expert) {
  // В Уфе этот специалист работает и по лицу, и по телу. ID записи сотрудника в YClients.
  return expert.kind === "body" && !(studio === "Уфа" && String(staffId) === "3682515");
}

// Сумма по дням: пришли, карточка на визите, уже была карточка, заполнили (у кого не было), с карточкой,
// зарегистрированы до визита и после; по экспертам — то же и клиенты без карточки (кому дозаполнить).
// studio — название студии, список названий (итог по нескольким студиям) или пусто — все студии раздела.
function lkTotals(days, studio = state.studio) {
  const among = Array.isArray(studio) ? studio : null;
  const t = { visits: 0, cards: 0, had: 0, filled: 0, withCard: 0, regBefore: 0, regAfter: 0, regs: 0, daysWithData: 0, experts: new Map() };
  for (const day of days) {
    const snap = (lkData().days || {})[day];
    if (!snap) continue;
    t.daysWithData++;
    if (!studio) t.regs += snap.registrations || 0;       // по сети — и те, кого нет в YClients
    for (const [name, r] of Object.entries(snap.studios || {})) {
      if (among ? !among.includes(name) : (studio && name !== studio)) continue;
      t.visits += r.visits || 0; t.cards += r.cards || 0; t.withCard += r.with_card || 0;
      t.had += r.had || 0; t.filled += r.filled || 0; t.regBefore += r.reg_before || 0; t.regAfter += r.reg_after || 0;
      if (studio) t.regs += r.registrations || 0;
      for (const [id, e] of Object.entries(r.experts || {})) {
        // Заказчица, 15.12: «в детализации по экспертам отображаем только экспертов по лицу, тк эксперты по телу
        // не должны заполнять карточки» — должность из YClients (кабинет: kind = body)
        if (lkBodyOnly(name,id,e)) continue;
        const key = `${name}|${id}`;
        if (!t.experts.has(key)) t.experts.set(key, { studio: name, name: e.name || "без имени", visits: 0, cards: 0, had: 0, filled: 0, withCard: 0, missing: [] });
        const a = t.experts.get(key);
        a.visits += e.visits || 0; a.cards += e.cards || 0; a.withCard += e.with_card || 0;
        a.had += e.had || 0; a.filled += e.filled || 0;
        for (const [who, phone] of e.missing || []) a.missing.push({ day, who, phone });
      }
    }
  }
  t.expected = t.visits - t.had;
  for (const e of t.experts.values()) e.expected = e.visits - e.had;
  return t;
}

// Разные люди за период — готовыми числами из кабинета (сложить дни нельзя): день, неделя (с понедельника)
// или месяц. Другие наборы дней так не посчитать — null.
function lkBucketKey(days) {
  if (days.length === 1) return ["day", days[0]];
  const last = days[days.length - 1];
  if (days[0] === mondayOf(days[0]) && mondayOf(last) === days[0]) return ["week", days[0]];
  if (days[0] === firstOfMonth(days[0]) && last.slice(0, 7) === days[0].slice(0, 7)) return ["month", days[0].slice(0, 7)];
  return null;
}
function lkActive(days, studio = state.studio) {
  const k = lkBucketKey(days);
  if (!k) return null;
  if (studio) {
    if (!lkData().active_studios) return null;            // кабинет старой версии — по студиям не знаем
    return (((lkData().active_studios[k[0]] || {})[k[1]] || {})[studio]) || 0;
  }
  return ((lkData().active || {})[k[0]] || {})[k[1]] ?? null;
}
function lkBucket(days, studio = state.studio) {
  const k = lkBucketKey(days);
  const b = k ? ((lkData().buckets || {})[k[0]] || {})[k[1]] : null;
  if (!b) return null;
  return { ...(b[studio || "all"] || { visits: 0, card: 0, expected: 0, filled: 0 }), regs: b.regs || 0 };
}

function lkLegacyTiles(root, lk, days, t) {
  const before = prevDays(days), label = periodLabel();
  const tb = lkTotals(before);
  const b = lkBucket(days), bb = lkBucket(before);
  const active = lkActive(days), activeBefore = lkActive(before);
  const tot = lk.totals || {};
  const users = lkUserStudios();
  // Выбрана студия — её пользователи (кабинет версии 3), иначе — все пользователи кабинета
  const own = state.studio && users ? (users[state.studio] || { accounts: 0, with_card: 0 }) : null;
  const accounts = own ? own.accounts : tot.accounts, withCardNow = own ? own.with_card : tot.with_card;
  const scopeLabel = state.studio ? (own ? `студия ${state.studio}` : "по сети — по студиям нет данных") : "по сети";
  const where = state.studio ? "в студии" : (lkRegions().length ? "по сети и городам" : "по сети");
  const regs = state.studio ? t.regs : (b ? b.regs : t.regs);
  const regsBefore = state.studio ? tb.regs : (bb ? bb.regs : tb.regs);

  // Плитки (заказчица, 01.12): кабинет за всё время, активные, регистрации и клиенты с карточкой — от разных клиентов
  // за период, заполнение карточек — от тех, у кого их ещё не было. Оценки из кабинета — в «Отзывах».
  // Заполнение — тоже от разных клиентов (готовые числа кабинета за день, неделю, месяц): до 18.12 плитка складывала
  // дни, то есть считала визиты, а соседние — людей, и заказчица спросила: «2600 человек посетили студии за выбранный
  // период? или 3382?». Период без готовых чисел — по визитам, так и подписано.
  const fill = b ? { filled: b.filled, expected: b.expected, of: "разных клиентов" } : { filled: t.filled, expected: t.expected, of: "визитов" };
  const fillBefore = b ? (bb && bb.expected ? pct(bb.filled, bb.expected) : null) : (tb.expected ? pct(tb.filled, tb.expected) : null);
  root.append(el("div", { class: "tiles six" },
    tile({ label: "Пользователи кабинета", value: accounts !== undefined ? String(accounts) : "—",
           sub: `зарегистрированы за всё время${tot.on ? ` · на ${short(tot.on)}` : ""} · ${scopeLabel}` }),
    tile({ label: "С карточкой рекомендаций", key: "--primary", value: fmtPct(pct(withCardNow || 0, accounts || 0)),
           sub: accounts ? `${withCardNow || 0} из ${accounts} пользователей кабинета · карточка не старше ${lk.with_card_days || 120} дн.` : "пользователей пока нет" }),
    tile({ label: "Активные в кабинете", value: active === null ? "—" : String(active),
           sub: active === null ? "нет данных" : `${plural(active, "клиент заходил", "клиента заходили", "клиентов заходили")} · ${state.studio ? `студия ${state.studio}` : "по всей сети"}`,
           delta: { now: active, before: activeBefore, unit: "pct", better: "up", label } }),
    tile({ label: "Регистрации за период", key: "--calls", value: b ? fmtPct(pct(regs, b.visits)) : String(regs),
           sub: b ? `${regs} ${plural(regs, "регистрация", "регистрации", "регистраций")} · от ${b.visits} разных клиентов ${where}` : "регистраций в кабинете",
           delta: { now: regs, before: regsBefore, unit: "pct", better: "up", label } }),
    tile({ label: "Клиенты с карточкой", key: "--accent", value: b ? fmtPct(pct(b.card, b.visits)) : "—",
           sub: b ? `${b.card} из ${b.visits} разных клиентов — карточка была или её заполнили` : "нет данных",
           delta: { now: b ? pct(b.card, b.visits) : null, before: bb ? pct(bb.card, bb.visits) : null, unit: "pp", better: "up", label } }),
    tile({ label: "Заполнение карточек", key: "--messages", value: fmtPct(pct(fill.filled, fill.expected)),
           sub: fill.expected ? `${fill.filled} из ${fill.expected} ${fill.of} — у кого карточки ещё не было` : "нет данных",
           delta: { now: pct(fill.filled, fill.expected), before: fillBefore, unit: "pp", better: "up", label } })));
}

function lkRegistrations(lk, days, studio = state.studio) {
  if (!days.length || days.some(d => lk.days?.[d]?.registrations == null)) return null;
  return sum(days.map(d => studio ? lk.days[d].studios?.[studio]?.registrations ?? 0 : lk.days[d].registrations));
}
const lkRegistrationHelp = "Все новые аккаунты по дате регистрации, включая онлайн. В сети учтены и пользователи без привязки. Студия регистрации определяется по первой связанной карточке YClients.";
function lkRule(lk, days) {
  const start = lk.summary.periods[days[0]+":"+days.at(-1)]?.all?.windowFrom;
  if (!start || days.at(-1)<start) return "В день визита";
  return days[0]>=start ? "За 24 ч с начала визита" : "До "+short(start)+" — в день визита, с "+short(start)+" — за 24 ч с начала визита";
}
function lkConversionHelp(lk,days,provisional=false) {
  return "Конверсия среди пришедших без ЛК. "+lkRule(lk,days)+". При расчёте за 24 часа учитываем регистрацию с начала визита, в том числе на следующий день. Если визитов несколько, регистрацию относим к последнему перед ней. "+
    (provisional?"Конверсия за выбранный период предварительная — с начала некоторых визитов прошло меньше суток.":"Пока не прошли сутки, результат предварительный.");
}
const lkFillHelp = "Выполнение считаем среди посетителей без актуальной карточки. Исключаем тех, кто за выбранный интервал был только у экспертов по телу. Если клиент был и у других экспертов, учитываем его один раз. Карточку относим к дате визита, даже если её заполнили позже.";
function lkCardRange(lk, days, studio = state.studio) {
  const row = lkRange(lk.summary.periods, days, studio);
  if (!row || !row.expected) return row;
  // Номер клиента общий для всех дней и студий одной выгрузки.
  // Сначала собираем весь интервал, чтобы не исключить смешанные визиты.
  const people = new Map(), other = new Set();
  const unavailable = { ...row, expected:null, filled:null, missingKinds:true };
  for (const day of days) {
    for (const [name, data] of Object.entries(lk.days?.[day]?.studios || {})) {
      if (studio && name !== studio) continue;
      for (const [staffId,expert] of Object.entries(data.experts || {})) {
        if (!Array.isArray(expert.clients)) return unavailable;
        const bodyOnly = lkBodyOnly(name,staffId,expert);
        for (const [id, status] of expert.clients) {
          if (!bodyOnly) other.add(id);
          // 0 — уже была, 1 — не заполнили, 2 — заполнили.
          people.set(id, Math.max(people.get(id) || 0, status));
        }
      }
    }
  }
  let expected = 0, filled = 0, excluded = 0, excludedFilled = 0;
  for (const [id, status] of people) {
    if (!status) continue;
    expected++;
    if (status === 2) filled++;
    if (other.has(id)) continue;
    excluded++;
    if (status === 2) excludedFilled++;
  }
  if (people.size !== row.visits || expected !== row.expected || filled !== row.filled) return unavailable;
  return { ...row, expected:expected-excluded, filled:filled-excludedFilled, excluded };
}
function lkOutcome(base, count, registration) {
  const visitors = base===1 ? "пришёл 1 человек, " : "пришли "+base.toLocaleString("ru-RU")+", ";
  const n = count.toLocaleString("ru-RU");
  if (registration) return "Без ЛК "+visitors+(count
    ? "из них "+n+" "+plural(count,"зарегистрировался","зарегистрировались","зарегистрировались")+"."
    : "никто не зарегистрировался.");
  return "Без карточки "+visitors+(count
    ? "для "+n+" из них заполнили рекомендации."
    : "никому не заполнили рекомендации.");
}
function lkOverview(lk, days) {
  const studio = state.studio, scope = studio || "all";
  const tot = lk.totals || {}, summary = lk.summary;
  // Общий итог совпадает со строкой «Всего», включая команду и аккаунты без студии.
  const accounts = !studio ? tot.accounts
    : tot.studios ? (tot.studios[studio]?.accounts ?? 0) : null;
  const current = summary?.current ? summary.current[scope] ?? 0 : null;
  const at = tot.on ? "На " + longDay(tot.on) : "На дату обновления";
  const date = periodCaption(days);
  function read(range) {
    return lkCardRange(lk, range, studio);
  }
  const now = read(days);
  const partial = isMonthly(state.period) ? days.at(-1) !== lastOfMonth(days[0].slice(0, 7))
    : state.period !== "1d" && days.length < 7;
  const previous = prevDays(days);
  const compare = partial ? previous.slice(0, days.length) : previous;
  const pending = Object.entries(lk.pending || {}).some(([s, ds]) =>
    (!studio || studio === s) && ds.some(d => days.includes(d) || compare.includes(d)));
  const prev = pending || (partial && compare.length < days.length) ? null : read(compare);
  const label = "к " + periodCaption(compare);
  const regs = lkRegistrations(lk,days);
  const rule = lkRule(lk,days);
  const number = n => n == null ? "—" : n.toLocaleString("ru-RU");
  const count = (title, key, sub) => tile({ label: title, value: number(now?.[key]), sub,
    delta: { now: now?.[key] ?? null, before: prev?.[key], unit: "pct", better: "up", label } });
  function ratio(title, key, base, who) {
    const rate = row => row?.[key] == null ? null : pct(row[key], row[base]);
    const item = tile({ label: title, value: fmtPct(rate(now)),
      sub: key==="joined" && now?.missingTime ? "Нет времени части визитов" :
        key==="filled" && now?.missingKinds ? "Не хватает данных по экспертам" :
        now?.[key] == null ? "Нет данных" : now[base] ?
          (base==="visits" ? number(now[key])+" из "+number(now[base])+" "+who : lkOutcome(now[base],now[key],key==="joined"))
        : !now.visits ? "Нет посетителей" : base==="eligible" ? "У всех уже был ЛК" : "Карточки заполнять не требовалось",
      delta: { now: rate(now), before: key==="joined" && rule!==lkRule(lk,compare) ? null : rate(prev), unit: "pp", better: "up", label } });
    if (key==="filled" && now?.excluded) item.append(el("div",{class:"sub"},"Не учли тех, кто был только у экспертов по телу ("+number(now.excluded)+")."));
    return item;
  }
  function block(title, ...items) {
    items.forEach((item, index) => {
      const value = item.querySelector(".val");
      const line = el("div", { class: "lk-value-line" });
      value.replaceWith(line);
      line.append(value, el("span", { class: index ? "lk-period" : "lk-period lk-total" },
        index ? "За период" : "Всего"));
    });
    const help = title === "Личный кабинет"
      ? lkRegistrationHelp+" Охват — доля посетителей с ЛК хотя бы в один день визита. "+lkConversionHelp(lk,days,now?.provisional)
      : "В итоге учтены все клиенты с действующей карточкой, включая тех, у кого нет ЛК. Охват считаем среди всех посетителей. "+lkFillHelp;
    return el("section", { class: "card" }, el("h2", {}, title, lkInfo(title, help)),
      el("div", { class: "lk-metrics" }, items));
  }
  return el("div", { class: "lk-overview" },
    el("p", { class: "cap" }, studio || lkAllLabel(), " · ", date,
      now ? " · Уникальных посетителей: " + number(now.visits) : " · Нет данных за период"),
    el("div", { class: "grid2" },
      block("Личный кабинет",
        tile({ label: studio ? "Клиенты с ЛК" : "Пользователи ЛК", value: number(accounts), sub: at }),
        tile({label:"Новые регистрации",value:number(regs),sub:"Все каналы · "+date,
          delta:{now:regs,before:partial&&compare.length<days.length?null:lkRegistrations(lk,compare),unit:"pct",better:"up",label}}),
        ratio("Охват ЛК", "account", "visits", "посетителей"),
        ratio("Конверсия в регистрацию", "joined", "eligible")),
      block("Карточки рекомендаций",
        tile({ label: "Клиенты с актуальной карточкой", value: number(current), sub: at + " · до " + (lk.with_card_days || 120) + " дней" }),
        count("Заполнено карточек", "cards", "К визитам за " + date),
        ratio("Охват рекомендациями", "card", "visits", "посетителей"),
        ratio("Выполнение по заполнению", "filled", "expected"))));
}

function lkRatings(days, studio = state.studio) {
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const list = [];
  if (!lkData()) return { counts, list };
  const from = days[0], to = days[days.length - 1];
  for (const r of lkData().ratings || []) {
    if (r.date < from || r.date > to || (studio && r.studio !== studio)) continue;
    counts[r.rating] = (counts[r.rating] || 0) + 1;
    list.push(r);
  }
  return { counts, list };
}

// Карточки — по студиям и экспертам (заказчица, 01.12): визиты, уже была карточка, заполнили на визите, заполнение
// (от тех, у кого карточки не было), всего с карточкой (были + заполнили) от визитов. Это суммы по дням: за неделю и
// месяц клиент, который пришёл дважды, — два визита (до 18.12 колонка называлась «Пришли», и её путали с «разными
// клиентами» плиток: «2600 человек посетили студии за выбранный период? или 3382?»).
function lkCardCells(t) {
  return [el("td", { "data-l": "Визиты" }, t.visits ? String(t.visits) : "—"),
    el("td", { "data-l": "Уже с карточкой" }, t.visits ? String(t.had) : "—"),
    el("td", { "data-l": "Заполнили на визите" }, t.visits ? String(t.filled) : "—"),
    el("td", { "data-l": "Заполнение" }, frac(t.filled, t.expected)),
    el("td", { "data-l": "Всего с карточкой" }, frac(t.had + t.filled, t.visits))];
}
// Регистрации — по студиям: визиты, уже были в кабинете, зарегистрировались, доля регистраций среди тех, кого
// в кабинете не было, и всех зарегистрированных среди визитов (тоже суммы по дням).
function lkRegCells(t) {
  return [el("td", { "data-l": "Визиты" }, t.visits ? String(t.visits) : "—"),
    el("td", { "data-l": "Уже в кабинете" }, t.visits ? String(t.regBefore) : "—"),
    el("td", { "data-l": "Зарегистрировались" }, t.visits ? String(t.regAfter) : "—"),
    el("td", { "data-l": "Регистрации" }, frac(t.regAfter, t.visits - t.regBefore)),
    el("td", { "data-l": "Всего в кабинете" }, frac(t.regBefore + t.regAfter, t.visits))];
}

// Строки таблиц «По студиям»: студии сети управляющих, затем города. Между ними — итог сети («Вся сеть»), чтобы он
// оставался сравнимым с другими разделами и с прошлыми месяцами; общий итог со всеми городами — последней строкой.
function lkStudioRows(days, cells) {
  const row = s => {
    const sx = lkTotals(days, s);
    return sx.visits ? el("tr", { class: "click", onclick: () => setStudio(s) }, el("td", {}, s), cells(sx)) : null;
  };
  const network = DATA.studios.map(row).filter(Boolean);
  const regions = lkRegions().map(row).filter(Boolean);
  if (!regions.length) return network;
  const sub = network.length ? [el("tr", { class: "total" }, el("td", {}, allLabel()), cells(lkTotals(days, DATA.studios)))] : [];
  return [...network, ...sub, ...regions];
}

// Графики, построенные уже после отрисовки страницы (раскрыли блок, сменили «По дням / По неделям»), — нарисовать
// сразу: chart() только откладывает рисование до renderContent, и такие графики оставались пустыми до следующей
// перерисовки (заказчица, 15.12: «линейные графики иногда отображаются, а иногда нет, что сделать чтобы
// отобразилось непонятно»)
function withCharts(build) {
  const from = charts.length;
  build();
  charts.slice(from).forEach(f => f());
}

// «За всё время по студиям» (заказчица, 15.12: «добавить стату за все время по студиям где сколько регистраций и
// заполненных карточек не за выбранный период а в целом»; «чтобы видеть как вот это число [пользователи кабинета]
// распределяется по студиям», «выносить в таблицу контакты которых нет в юк, но они зареганы»): строки — студии сети,
// итог сети, города, затем «Другие студии», «Команда FaceRoom», «Нет в YClients» и общий итог.
// value(ключ) → ячейки строки; ключи — названия студий и other/team/none; scopes — какие из них показывать.
function lkAllTimeRows(value, { scopes = ["other", "team", "none"] } = {}) {
  const row = (key, label, cls) => {
    const cells = value(key);
    return cells ? el("tr", { class: cls || (DATA.studios.includes(key) || lkRegions().includes(key) ? "click" : ""),
      onclick: DATA.studios.includes(key) || lkRegions().includes(key) ? () => setStudio(key) : null }, el("td", {}, label), cells) : null;
  };
  const network = DATA.studios.map(s => row(s, s)).filter(Boolean);
  const regions = lkRegions().map(s => row(s, s)).filter(Boolean);
  const sub = regions.length && network.length ? [row(DATA.studios, allLabel(), "total")].filter(Boolean) : [];
  const extra = LK_USER_SCOPES.filter(([k]) => scopes.includes(k)).map(([k, label]) => row(k, label)).filter(Boolean);
  return [...network, ...sub, ...regions, ...extra];
}
// Полоска в ячейке — доля от самой большой строки (макет заказчицы — столбики по студиям); у итогов (max = null) — без неё
function lkBarCell(n, max, label) {
  if (max === null) return el("td", { "data-l": label }, String(n));
  return el("td", { "data-l": label }, el("span", { class: "bar-cell" },
    el("i", { style: `width:${max ? Math.max(2, Math.round(100 * n / max)) : 0}%` }), el("b", {}, String(n))));
}

// Раскрывающийся блок раздела (по умолчанию свёрнут; заказчица, 01.12: «ниже разворачивающиеся дашборды»)
function lkFold(id, title, sub, build, help) {
  const body = el("div", { class: "fold-body" });
  const box = el("details", { class: "fold", ontoggle: () => {
    state.lkOpen = { ...(state.lkOpen || {}), [id]: box.open };
    if (box.open && !body.childElementCount) withCharts(() => build(body));
  } }, el("summary", {}, el("span", {}, el("b", {}, title,
    lkInfo(title,help||id==="regs"?help||"Графики и активность — за выбранный период. Состав пользователей — на последнюю дату отчёта.":"Графики и таблицы учитывают выбранный период. Распределение по студиям показывает все заполненные карточки за всё время.")),
    sub ? el("span", { class: "fold-sub" }, sub) : null)), body);
  if ((state.lkOpen || {})[id]) { box.open = true; build(body); }
  return box;
}

// По дням или неделям — для графиков разделов
function lkGrainSeg(grains, onPick) {
  const names = { day: "По дням", week: "По неделям", month: "По месяцам" };
  const cur = grains.includes(state.lkGrain) ? state.lkGrain : grains[0];
  return el("div", { class: "seg kind", role: "group", "aria-label": "Шаг графика" },
    grains.map(g => el("button", { type: "button", "aria-pressed": String(cur === g), onclick: () => { state.lkGrain = g; withCharts(onPick); } }, names[g])));
}
function lkSteps(cd, grain) {
  if (grain === "week") {
    const out = new Map();
    for (const d of cd) { const m = mondayOf(d); if (!out.has(m)) out.set(m, []); out.get(m).push(d); }
    return [...out.entries()].map(([m, ds]) => ({ key: m, label: `с ${short(m)}`, title: `Неделя с ${longDay(m)}`, days: ds }));
  }
  if (grain === "month") {
    const out = new Map();
    for (const d of cd) { const m = d.slice(0, 7); if (!out.has(m)) out.set(m, []); out.get(m).push(d); }
    return [...out.entries()].map(([m, ds]) => ({ key: m, label: monthLabel(m), title: monthLabel(m), days: ds }));
  }
  return cd.map(d => ({ key: d, label: short(d), title: longDay(d), days: [d] }));
}

// ЛК: всплывающие пояснения рядом с кнопкой, в том числе внутри диалогов.
function lkInfo(title, text) {
  const b = el("button", { class: "lk-info", type: "button", "aria-label": "Пояснение · " + title, "aria-expanded": "false" }, "i");
  b.onclick = e => {
    e.stopPropagation();
    e.preventDefault();
    if (b.getAttribute("aria-expanded") === "true") { document.querySelector(".lk-tip")?.removeTip(); return; }
    document.querySelector(".lk-tip")?.removeTip();
    const close = el("button", { type: "button", "aria-label": "Закрыть" }, "×");
    const box = el("div", { class: "lk-tip", role: "dialog", "aria-label": title }, close, el("strong", {}, title), el("p", {}, text));
    const host = b.closest("dialog") || document.body;
    const events = new AbortController(), opt = { capture: true, signal: events.signal };
    const hide = () => { events.abort(); box.remove(); b.setAttribute("aria-expanded", "false"); };
    box.removeTip = hide;
    const place = () => {
      const r = b.getBoundingClientRect();
      if (!b.isConnected || !r.width || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return hide();
      const bottom = innerHeight - r.bottom - 18, top = r.top - 18;
      box.style.maxHeight = Math.max(0, top, bottom) + "px";
      box.style.left = Math.max(10, Math.min(document.documentElement.clientWidth - box.offsetWidth - 10, r.left + r.width / 2 - box.offsetWidth / 2)) + "px";
      box.style.top = (bottom >= box.offsetHeight || bottom >= top ? r.bottom + 8 : r.top - box.offsetHeight - 8) + "px";
    };
    host.append(box);
    if (host !== document.body) host.addEventListener("close", hide, opt);
    b.setAttribute("aria-expanded", "true");
    close.onclick = hide;
    document.addEventListener("click", ev => { if (!box.contains(ev.target) && ev.target !== b) hide(); }, opt);
    document.addEventListener("keydown", ev => { if (ev.key === "Escape") { ev.preventDefault(); hide(); b.focus(); } }, opt);
    document.addEventListener("scroll", place, opt);
    window.addEventListener("resize", place, opt);
    place();
  };
  return b;
}

function lkRange(rows, days, studio = state.studio) {
  const r = rows?.[days[0] + ":" + days.at(-1)];
  if (!r?.all) return null;
  return r[studio || "all"] || { visits: 0, eligible: 0, joined: 0, account: 0, active: 0, days: 0, returned: 0, cards:0, card:0, expected:0, filled:0 };
}
function lkChoice(names, picked, select) {
  return el("div", { class: "seg kind lk-choice" }, names.map((name,i) => el("button", {
    type: "button", "aria-pressed": String(i === picked), onclick: () => select(i)
  }, name)));
}
function lkPanel(title, help, ...content) {
  return el("section", { class: "card" }, el("h2", {}, title, lkInfo(title, help)), ...content);
}
function lkDetail(title, help, ...content) {
  return el("details", { class: "lk-detail" }, el("summary", {}, title, lkInfo(title, help)), content);
}
function lkStudioTable(lk, days) {
  const labels = ["Студия", "Все регистрации", "Пришли", "Уже с ЛК", "Без ЛК", "Из них зарегистрировались", "Конверсия", "Охват"];
  const tips = ["Для конверсии — студия визита.", lkRegistrationHelp,"Разные клиенты за период.", "ЛК был до первого визита периода.",
    "Для старого расчёта — без ЛК на начало дня, для 24 часов — на момент визита.", lkConversionHelp(lk,days),
    lkConversionHelp(lk,days), "Доля посетителей, имевших ЛК хотя бы в один день визита."];
  const rows = [...lkStudios(), ""].map(s => {
    const r = lkRange(lk.summary.periods, days, s);
    if (!r) return null;
    return el("tr", { class: s ? "" : "total" }, [s || lkAllLabel(), lkRegistrations(lk,days,s)??"—",r.visits, r.eligible==null?"—":r.visits-r.eligible, r.eligible??"—", r.joined??"—",
      fmtPct(pct(r.joined,r.eligible)),fmtPct(pct(r.account,r.visits))].map((v,i) => el("td", { "data-l": labels[i] }, v)));
  }).filter(Boolean);
  if (!rows.length) return null;
  const tbl = table(labels, rows);
  const csv = dlButton("регистрации-по-студиям.csv", () => {
    const copy = tbl.cloneNode(true);
    copy.querySelectorAll(".lk-info").forEach(b=>b.remove());
    return copy;
  });
  tbl.querySelectorAll("th").forEach((h,i) => h.append(lkInfo(labels[i],tips[i])));
  return lkDetail("Показатели по студиям", "За период каждый посетитель учитывается один раз в каждой студии и один раз в общем итоге. "+lkRegistrationHelp,
    el("p",{class:"cap"},"Конверсия · "+lkRule(lk,days)+(lkRange(lk.summary.periods,days)?.provisional?" · предварительно":"")), csv, tbl);
}

function lkCharts(lk, days, body) {
  let weekly = false, total = false, compare = false;
  const controls = el("div"), plots = el("div", { class: "grid2" }), activity = el("div", { class: "card" });
  const prev = prevDays(days).slice(0,days.length);
  const canGroup = days.length > 7 && days.every((_,i) => i%7 || lkRange(lk.summary.periods, days.slice(i,i+7)));
  const chartSlots = [];
  function draw() {
    // При смене режима заменяем только графики этого блока.
    for (const f of chartSlots) { const i = charts.indexOf(f); if (i >= 0) charts.splice(i,1); }
    chartSlots.length = 0;
    const start = charts.length;
    const steps = [];
    for (let i=0; i<days.length; i+=weekly?7:1) steps.push(days.slice(i,i+(weekly?7:1)));
    const prior = steps.map((s,i)=>prev.slice(i*(weekly?7:1),i*(weekly?7:1)+s.length));
    const fractions = {
      coverage: ["account","visits","посетителей"],
      conversion: ["joined","eligible","пришедших без ЛК"]
    };
    const value = (ds,key,details) => {
      if (!ds.length) return null;
      if (key==="registrations") return lkRegistrations(lk,ds);
      const r = lkRange(lk.summary.periods,ds);
      if (key === "active") return lkRange(lk.insights,ds)?.active ?? (r ? lkActive(ds) : null);
      if (key === "accounts") {
        const a = lk.accounts_daily?.[ds.at(-1)];
        return state.studio ? (a?.studios ? a.studios[state.studio]?.accounts ?? 0 : null) : a?.accounts ?? null;
      }
      if (!r) return null;
      if (fractions[key]) {
        const [part,base,who] = fractions[key];
        if (details) {
          if (key==="conversion" && r.missingTime) return "Нет времени части визитов";
          const counts = r[base] ? `${r[part]} из ${r[base]} ${who}` : "";
          return key==="conversion" ? [counts,lkRule(lk,ds),r.provisional?"предварительно":""].filter(Boolean).join(" · ") : counts;
        }
        return pct(r[part],r[base]);
      }
      return null;
    };
    const redraw = () => { draw(); chartSlots.forEach(f=>f()); };
    const check = el("input", { type:"checkbox", checked:compare, onchange: e=>{ compare=e.target.checked; redraw(); } });
    const heading = "Динамика ЛК" + (days.length===1 ? "" : weekly ? " по неделям" : " по дням");
    controls.replaceChildren(el("div",{class:"lk-tools"},el("h2",{},heading,lkInfo("Динамика ЛК","Сверху — итог за весь период. Каждая точка графика — отдельный день или неделя. Пунктир показывает предыдущий период. Недельные точки внутри месяца объединяют по семь дней с его начала.")),
      el("label",{},check," Сравнить с ",periodCaption(prev)),canGroup?lkChoice(["По дням","По неделям"],+weekly,i=>{weekly=!!i;redraw();}):null));
    function graph(title,fields,percent=false) {
      const series = fields.flatMap(([key,name,color]) => {
        const line = (ranges, earlier) => {
          const points = details => ranges.map((ds,i)=>ds.length===steps[i].length ? value(ds,key,details) : null);
          return {name:earlier?name+" · ранее":name,color,dash:earlier,
            values:points(false),detail:percent?points(true):null};
        };
        return compare ? [line(steps,false),line(prior,true)] : [line(steps,false)];
      });
      if (steps.length===1) return el("div",{class:"lk-day"},fields.map(([key,name])=>{
        const fmt = n => percent ? fmtPct(n) : n ?? "—";
        return el("div",{},name,el("b",{},fmt(value(days,key))),
          percent?el("small",{},value(days,key,true)):null,
          el("small",{},periodCaption(prev)," · ",fmt(value(prev,key))));
      }));
      return chart({kind:"line",aria:title,integer:!percent,height:164,labels:steps.map(ds=>short(ds[0])),
        tipTitle:i=>periodCaption(steps[i])+(compare&&prior[i].length?" / "+periodCaption(prior[i]):""),
        yMax:percent?100:undefined,fmt:percent?fmtPct:ruNum,series});
    }
    const names=["Новые регистрации","Всего пользователей"];
    if (steps.length===1) check.parentNode.remove();
    plots.replaceChildren(el("section",{class:"card"},el("div",{class:"lk-tools"},lkChoice(names,+total,i=>{total=!!i;redraw();}),
      lkInfo("Пользователи",lkRegistrationHelp+" Всего — все аккаунты на конец каждого дня или недели.")),
      graph(names[+total],[[total?"accounts":"registrations",names[+total],"--calls"]])),
      lkPanel("Охват и конверсия","Охват — доля посетителей с кабинетом. "+lkConversionHelp(lk,days),
        graph("Охват и конверсия",[["coverage","Охват ЛК","--calls"],["conversion","Конверсия","--lk-purple"]],true)));
    activity.replaceChildren(el("h2",{},"Активные пользователи",lkInfo("Активность","Уникальные пользователи с действиями в ЛК в каждом интервале. Одного человека нельзя суммировать по дням.")),
      graph("Активность",[["active","Активные","--accent"]]));
    chartSlots.push(...charts.slice(start));
  }
  draw();
  body.append(controls,plots);
  return activity;
}
function lkUsage(body, lk, ds, graph) {
  const r = lkRange(lk.insights,ds);
  const a = lk.accounts_daily?.[ds.at(-1)];
  const base = state.studio ? a?.studios?.[state.studio]?.accounts ?? 0 : a?.accounts;
  const active = r?.active ?? lkActive(ds);
  const stat = (title, value, sub, help) => el("div",{},el("strong",{},value),el("small",{},sub),el("div",{},title,lkInfo(title,help)));
  const stats = [stat("Активные за период",active==null?"—":fmtPct(pct(active,base)),active==null?"":active+" из "+(base??"—"),
    "Пользователи с хотя бы одним действием за период, включая день регистрации. Доля от базы на конец периода.")];
  if (r) {
    stats.push(stat("Вернулись в другой день",r.returned,"","Активны в выбранные даты хотя бы в один день после дня регистрации."));
    if(ds.length>1) stats.push(stat("Дней на пользователя",active?ruNum(r.days/active):"—","","Среднее число разных дней с действиями на одного активного пользователя."));
    for(const n of [7,30]) {
      const e=r["eligible"+n]||0, b=r["back"+n]||0;
      const wait=addDays(ds[0],n)>lk.to;
      stats.push(stat("Возврат за "+n+" дней",fmtPct(pct(b,e)),e?b+" из "+e:wait?"Ещё рано считать":"Нет регистраций для расчёта",
        "Из зарегистрировавшихся в выбранные даты берём тех, за кем уже можно наблюдать "+n+" дней. Считаем долю вернувшихся с 1-го по "+n+"-й день после регистрации."));
    }
  }
  body.append(el("h2",{class:"lk-heading"},"Активность и возвращаемость"),el("div",{class:"grid2"},
    el("div",{class:"card lk-stats"},stats,!r?el("p",{class:"cap"},"Возвраты за этот период пока недоступны."):null),graph));
  if(!r) return;
  const bars = (title,events,help) => lkPanel(title,help,Object.entries(events).map(([k,name])=>{
    const v=r.events?.[k]||0, p=pct(v,active);
    return el("div",{class:"lk-bar"},name,el("span",{},el("i",{style:"width:"+(p||0)+"%"})),String(v),el("b",{},fmtPct(p)));
  }));
  body.append(lkDetail("Что делают пользователи в ЛК","Каждая строка — доля активных пользователей за период. Один человек может быть в нескольких строках.",
    el("div",{class:"grid2"},
      bars("Что смотрят",{"view:visits":"Мои записи","view:recommendations":"Рекомендации","view:cashback":"Кешбэк","view:cashback_promo":"Новогодняя акция","view:lessons":"Практики"},"Открытия экранов. Просмотр страницы акции не означает участия."),
      bars("Что делают",{book:"Нажали «Записаться»","view:recommendation":"Открыли карточку","click:cash_info":"Условия кешбэка","click:video":"Нажали на видео","click:contacts":"Открыли контакты"},"Учитываются нажатия. Они не подтверждают завершение записи или просмотр видео.")),
    el("p",{class:"lk-readers"},r.cards?fmtPct(pct(r.readers,r.cards))+" · "+r.readers+" из "+r.cards+" пользователей с актуальной карточкой открывали отдельную рекомендацию":"Нет пользователей с актуальной карточкой",
      lkInfo("Интерес к рекомендациям","Среди пользователей с карточкой на конец периода — те, кто открывал экран отдельной рекомендации за выбранные даты. Номер карточки и прочтение не фиксируются."))));
}

function lkButton(label,action,cls="lk-link") {
  return el("button",{type:"button",class:cls,onclick:action},label);
}
function lkPager(n,page,change) {
  const pages=Math.ceil(n/10);
  const back=lkButton("‹ Назад",()=>change(page-1),"lk-soft");
  const next=lkButton("Далее ›",()=>change(page+1),"lk-soft");
  back.disabled=page===0;
  next.disabled=page+1>=pages;
  return el("div",{class:"lk-pager"},el("span",{},n?(page*10+1)+"–"+Math.min(n,page*10+10)+" из "+n:"Нет совпадений"),
    pages>1?el("div",{class:"lk-actions"},back,(page+1)+" / "+pages,next):null);
}
function lkCopyPhone(phone) {
  if(!phone)return "—";
  const copy=lkButton(phone+" ⧉",async()=>{
    try {
      await navigator.clipboard.writeText(phone);
      copy.textContent=phone+" ✓";
    } catch {
      const range=document.createRange(),selection=window.getSelection();
      range.setStart(copy.firstChild,0); range.setEnd(copy.firstChild,phone.length);
      selection.removeAllRanges();selection.addRange(range);
    }
  },"lk-link lk-phone");
  copy.title="Скопировать номер";
  return copy;
}
function lkContacts(days,people,mode,expert=null) {
  const unlinked=mode==="unlinked";
  const title=expert?expert.name+" · "+expert.studio:unlinked?"Без привязки к студии":"Без актуальной карточки";
  const dialog=el("dialog",{class:"lk-clients","aria-label":title});
  const options=unlinked?{period:"Регистрация за период",all:"За всё время"}:
    {all:"Все без актуальной карточки",never:"Карточки не было",expired:"Карточка устарела"};
  const filter=expert?null:el("select",{"aria-label":unlinked?"Дата регистрации":"Состояние карточки"},
    Object.entries(options).map(([key,text])=>el("option",{value:key},text)));
  const query=el("input",{type:"search",placeholder:"Имя или телефон","aria-label":"Имя или телефон"});
  const out=el("div",{class:"lk-results"}),foot=el("div");
  const stamp=d=>d?d.slice(0,10).split("-").reverse().join("."):"—";
  const base=expert?people:people.filter(p=>unlinked?p.studio==="none":!p.hasCard);
  const head=["Клиент","Телефон",...(expert?["Даты визитов"]:unlinked?["Регистрация"]:["Регистрация","Студия ЛК","Карточка"])];
  let page=0,desc=true;
  const sort=lkButton("Сначала новые ↓",()=>{
    desc=!desc;sort.textContent=desc?"Сначала новые ↓":"Сначала старые ↑";reset();
  },"lk-soft");
  const note=el("p",{class:"cap"});
  function reset(){page=0;draw()}
  function draw(){
    const term=query.value.trim().toLowerCase(),digits=term.replace(/\D/g,"");
    const rows=base.filter(p=>{
      if(filter?.value==="period"&&!days.includes(p.registered))return false;
      if(filter?.value==="never"&&p.last_card || filter?.value==="expired"&&!p.last_card)return false;
      return !term||String(p.name||"").toLowerCase().includes(term)||!!(digits&&String(p.phone||"").replace(/\D/g,"").includes(digits));
    });
    const date=p=>expert?p.dates[0]:p.registered||"";
    rows.sort((a,b)=>(desc?-1:1)*date(a).localeCompare(date(b)));
    const dates=expert?" · визиты "+periodCaption(days):filter.value==="period"?" · "+periodCaption(days):"";
    note.textContent=(expert?.legacy?"История пропусков · проверьте актуальность карточки · ":expert?"К дозаполнению · ":"")+"Клиентов "+rows.length+dates;
    const lines=rows.slice(page*10,page*10+10).map(p=>{
      const values=[p.name||"Без имени",lkCopyPhone(String(p.phone||"")),expert?p.dates.map(short).join(" · "):stamp(p.registered)];
      if(!expert&&!unlinked)values.push(({none:"Без привязки",other:"Другие студии"}[p.studio]||p.studio),
        p.last_card?"Устарела · от "+stamp(p.last_card):"Не было");
      return el("tr",{},values.map((v,i)=>el("td",{"data-l":head[i]},v)));
    });
    out.replaceChildren(table(head,lines));
    out.scrollTop=0;
    foot.replaceChildren(lkPager(rows.length,page,p=>{page=p;draw()}));
  }
  query.oninput=reset;
  if(filter)filter.onchange=reset;
  const help=expert?.legacy?"В старой выгрузке объединены записи с одинаковым телефоном. Карточку могли заполнить позже.":
    expert?"Одна строка на клиента, все даты пропусков у этого эксперта за период. Клиенты, которым уже оформили карточку, исключены.":
    unlinked?"В ЛК нет связи с карточкой клиента в YClients. Это не означает, что у клиента нет визитов или записи. Период относится к дате регистрации.":
    "Все клиенты ЛК без действующей карточки на дату отчёта, включая просроченные. Сотрудники в списки контактов не входят.";
  dialog.append(el("button",{class:"lk-close",type:"button","aria-label":"Закрыть",onclick:()=>dialog.close()},"×"),
    el("h2",{},title,lkInfo(title,help)),note,el("div",{class:"lk-search"},query,filter,sort),out,foot,
    el("p",{class:"cap"},expert?"Заполнить рекомендации можно в боте экспертов.":"Перед звонком проверьте запись в YClients и согласие на связь."));
  dialog.onclose=()=>dialog.remove();
  document.body.append(dialog);draw();dialog.showModal();
}
function lkDonut(total, center, caption, items) {
  const keys = el("div",{class:"lk-keys"}), stops=[];
  let angle=0;
  const ring=el("div",{class:"lk-ring"},el("div",{},el("strong",{},center),el("small",{},caption)));
  const arcs=[];
  for(const [name,n,color,click,level] of items){
    if (level!=="subtotal" && n && total) {
      const end=angle+360*n/total;
      stops.push(color+" "+angle+"deg "+end+"deg");
      arcs.push({end,click});angle=end;
    }
    const value=n.toLocaleString("ru-RU")+(total?" · "+fmtPct(pct(n,total)):"");
    keys.append(el(click?"button":"div",{class:"lk-key "+(level||""),type:click?"button":null,onclick:click},
      color?el("i",{style:"background:"+color}):null,name,el("b",{},value)));
  }
  if(stops.length)ring.style.background="conic-gradient("+stops.join(",")+")";
  if(arcs.some(a=>a.click))ring.onclick=e=>{
    const rect=ring.getBoundingClientRect(), x=e.clientX-rect.left-rect.width/2,y=e.clientY-rect.top-rect.height/2;
    if(Math.hypot(x,y)<rect.width*.36)return;
    const deg=(Math.atan2(x,-y)*180/Math.PI+360)%360;
    arcs.find(a=>a.end>deg)?.click?.();
  };
  return el("div",{class:"lk-donut"},ring,keys);
}

function lkUsersTable(users,tot) {
  const stat = key => {
    const keys = Array.isArray(key) ? key : [key];
    return keys.reduce((a, k) => ({ accounts: a.accounts + ((users[k] || {}).accounts || 0), with_card: a.with_card + ((users[k] || {}).with_card || 0) }), { accounts: 0, with_card: 0 });
  };
  const max = Math.max(1, ...[...lkStudios(), ...LK_USER_SCOPES.map(([k]) => k)].map(k => stat(k).accounts));
  const cells = key => {
    const u = stat(key);
    return u.accounts ? [lkBarCell(u.accounts, Array.isArray(key) ? null : max, "Пользователи"), el("td", { "data-l": "С карточкой" }, frac(u.with_card, u.accounts))] : null;
  };
  const rows = state.studio ? [cells(state.studio)].filter(Boolean).map(c => el("tr", {}, el("td", {}, state.studio), c))
    : lkAllTimeRows(cells);
  if (!state.studio) rows.push(el("tr", { class: "total" }, el("td", {}, "Всего"),
    el("td", { "data-l": "Пользователи" }, String(tot.accounts || 0)), el("td", { "data-l": "С карточкой" }, frac(tot.with_card || 0, tot.accounts || 0))));
  return rows.length ? table(["Студия", "Пользователи кабинета", "С карточкой рекомендаций"], rows) : null;
}

function lkCardDisplay(lk,days,studio,on,donut) {
  const dates = days.length===1 ? chartDays() : days;
  const snapshot = el("div",{},donut,el("p",{class:"cap"},"На "+short(on)+" · срок действия карточки — "+(lk.with_card_days||120)+" дней."));
  const trend = el("div",{hidden:true});
  let redraw;
  const choice = lkChoice(["Состав","Динамика"],0,index=>{
    const showTrend = index===1;
    snapshot.hidden=showTrend;
    trend.hidden=!showTrend;
    [...choice.children].forEach((b,i)=>b.setAttribute("aria-pressed",String(i===index)));
    if (!showTrend) return;
    if (!trend.childElementCount) {
      const points=dates.map(d=>{
        const row=lk.accounts_daily?.[d];
        return studio ? row?.studios?.[studio] : row;
      });
      trend.append(el("p",{class:"cap"},"По дням · "+periodCaption(dates)+" · на конец дня"));
      if (!points.some(p=>p?.accounts && p.with_card!=null)) {
        trend.append(el("p",{class:"cap"},"Нет данных за эти даты."));
        return;
      }
      trend.append(chart({kind:"line",aria:"Доля пользователей ЛК с актуальной карточкой",height:164,
        labels:dates.map(short),tipTitle:i=>longDay(dates[i]),yMax:100,fmt:fmtPct,
        series:[{name:"С карточкой",color:"--lk-purple",
          values:points.map(p=>p?.with_card!=null?pct(p.with_card,p.accounts):null),
          detail:points.map(p=>p?.accounts && p.with_card!=null?p.with_card+" из "+p.accounts:null)}]}));
      redraw=charts.at(-1);
    }
    redraw?.();
  });
  return el("div",{class:"lk-card-display"},choice,snapshot,trend);
}

function lkComposition(body,lk,days) {
  const studio=state.studio,tot=lk.totals||{},users=tot.studios||{};
  const scope=studio?users[studio]||{}:tot;
  const n=scope.accounts||0,withCard=scope.with_card||0;
  const on=tot.on||lk.to, oldest=addDays(on,-(lk.with_card_days||120));
  const people=lk.contacts?.filter(p=>!studio||p.studio===studio).map(p=>({...p,
    hasCard:!!p.last_card&&p.last_card>=oldest&&p.last_card<=on}));
  const open=k=>people?()=>lkContacts(days,people,k):null;
  const button=(label,k)=>people?el("button",{type:"button",class:"lk-list",onclick:open(k)},label+" →"):null;
  const items=[["С карточкой",withCard,"var(--lk-purple)"],
    ["Без актуальной карточки",n-withCard,"#94a8be",open("missing")]];
  const cards=lkPanel("Актуальная карточка рекомендаций","Состав — на последнюю дату отчёта. Динамика — доля пользователей ЛК с актуальной карточкой на конец каждого дня. При выборе одного дня показываем 14 дней до него включительно. Сотрудники входят в итог сети, но исключены из контактов.",
    lkCardDisplay(lk,days,studio,on,lkDonut(n,fmtPct(pct(withCard,n)),"с карточкой",items)),
    button("Клиенты без актуальной карточки","missing"));
  const grid=el("div",{class:"grid2"});
  if(!studio){
    const pie=el("div");
    const palette=["#337bda","#9166d5","#48a8bc","#7eb4f3","#5b59ac","#65baa6","#c285a9","#879abb"];
    function compose(byStudio){
      const counts=new Map();
      for(const [key,v] of Object.entries(users)){
        const extra=LK_USER_SCOPES.find(([k])=>k===key);
        const label=extra?(key==="none"?"Без привязки":extra[1]):byStudio?key:lk.cities?.[key]||key;
        if(v.accounts)counts.set(label,(counts.get(label)||0)+v.accounts);
      }
      const rows=[...counts].sort((a,b)=>b[1]-a[1]).map(([label,v],i)=>[label,v,palette[i%palette.length]]);
      pie.replaceChildren(lk.cities&&Object.keys(lk.cities).length?lkChoice(["По городам","По студиям"],+byStudio,i=>compose(!!i)):null,
        lkDonut(n,n.toLocaleString("ru-RU"),"всего",rows));
    }
    compose(false);
    grid.append(lkPanel("Пользователи ЛК","Все аккаунты, включая сотрудников и пользователей без привязки. Студию передаёт ЛК по последнему визиту либо по первой связанной карточке YClients.",pie,
      button("Без привязки к студии","unlinked")));
  }
  grid.append(cards);
  const download=lkUserStudios()&&n?dlButton("пользователи-кабинета-по-студиям.csv",()=>lkUsersTable(users,tot)):null;
  if(download)download.textContent=studio?"↓ Пользователи и карточки · CSV":"↓ По студиям · CSV";
  body.append(el("div",{class:"lk-tools"},el("h2",{class:"lk-heading"},"Состав пользователей · на "+short(on)),download),grid);
}
function lkDashboard(body,lk,days){
  body.classList.add("lk-dashboard");
  const graph=lkCharts(lk,days,body);
  if(!state.studio){
    const tbl=lkStudioTable(lk,days);
    if(tbl)body.append(tbl);
  }
  lkUsage(body,lk,days,graph);
  lkComposition(body,lk,days);
}

function lkCardCharts(body,lk,days) {
  const studio=state.studio,prev=prevDays(days).slice(0,days.length);
  const controls=el("div",{class:"lk-tools"}),plots=el("div",{class:"grid2"});
  const history=lk.summary.periods;
  const hasActive=history[lk.to+":"+lk.to]?.all?.activeCards!=null;
  const totals=lk.totals?.cards;
  const modes=[["cards","Заполнено"],["activeCards","Актуальные"]];
  if(!studio&&totals)modes.push(["studios","По студиям"]);
  const canGroup=days.length>7&&days.every((_,i)=>i%7||lkRange(history,days.slice(i,i+7)));
  let mode=0,weekly=false,compare=false,slots=[];
  function draw(){
    charts=charts.filter(f=>!slots.includes(f));
    const start=charts.length;
    const stride=weekly?7:1, steps=[], prior=[];
    for(let i=0;i<days.length;i+=stride){
      const step=days.slice(i,i+stride), earlier=prev.slice(i,i+step.length);
      steps.push(step);prior.push(earlier.length===step.length?earlier:[]);
    }
    const redraw=()=>{draw();slots.forEach(f=>f())};
    const check=el("input",{type:"checkbox",checked:compare,onchange:e=>{compare=e.target.checked;redraw()}});
    controls.replaceChildren(el("h2",{},"Динамика карточек",lkInfo("Динамика карточек","Каждая точка — день или семь дней с начала выбранного месяца. Пунктир показывает предыдущий период. Актуальные карточки считаются на конец каждого интервала.")),
      el("label",{},check," Сравнить с ",periodCaption(prev)));
    if(canGroup)controls.append(lkChoice(["По дням","По неделям"],+weekly,i=>{weekly=!!i;redraw()}));
    const point=(ds,key)=>{
      if(!ds.length)return {};
      const end=ds.at(-1),r=key==="rate"?lkCardRange(lk,ds,studio):lkRange(history,key==="activeCards"?[end]:ds,studio);
      if(!r)return {};
      if(key==="activeCards"){
        if(history[end+":"+end]?.all?.activeCards!=null)return {value:r.activeCards??0};
        return {value:end===lk.to?lk.summary.current[studio||"all"]??0:null};
      }
      if(key==="cards")return {value:r.cards??0};
      const [n,d]=key==="coverage"?[r.card,r.visits]:[r.filled,r.expected];
      return {value:pct(n,d),detail:d?n+" из "+d:null};
    };
    function graph(fields,ratio=false){
      const fmt=ratio?fmtPct:n=>n==null?"—":n.toLocaleString("ru-RU");
      const series=fields.flatMap(([key,name,color])=>{
        function line(ranges,dash){
          const pts=ranges.map(ds=>point(ds,key));
          return {name:name+(dash?" · ранее":""),color,dash,fill:!ratio&&!dash,
            values:pts.map(p=>p.value??null),detail:pts.map(p=>p.detail)};
        }
        return compare?[line(steps,false),line(prior,true)]:[line(steps,false)];
      });
      if(steps.length===1)return el("div",{class:"lk-day"},series.map(l=>el("div",{},l.name,
        el("b",{},fmt(l.values[0])),el("small",{},l.detail[0]||periodCaption(l.dash?prev:days)))));
      return chart({kind:"line",height:178,aria:fields.map(f=>f[1]).join(", "),labels:steps.map(ds=>short(ds[0])),
        tipTitle:i=>periodCaption(steps[i])+(compare&&prior[i].length?" / "+periodCaption(prior[i]):""),
        yMax:ratio?100:undefined,integer:!ratio,fmt,series});
    }
    const left=el("section",{class:"card"},
      el("div",{class:"lk-tools"},lkChoice(modes.map(m=>m[1]),mode,i=>{mode=i;redraw()}),
        lkInfo("Карточки","Заполнено — все карточки к визитам периода. Актуальные — уникальные клиенты с действующей карточкой на конец дня, в том числе без ЛК. По студиям — доля в количестве заполненных карточек за всё время.")));
    const key=modes[mode][0];
    if(key==="studios"){
      const colors=["#8c69d8","#3885da","#42a5b8","#61b5a6","#a18bbd","#83ade8","#677ac1","#bd80b3","#4c9f96","#cf9e70","#8a9db7"];
      const ranked=Object.entries(totals).filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]);
      const rows=ranked.map(([s,n],i)=>[s==="other"?"Другие студии":s,n,colors[i%colors.length],lkStudios().includes(s)?()=>setStudio(s):null]);
      const count=sum(rows.map(r=>r[1]));
      left.append(el("div",{class:"lk-tools"},el("span",{class:"cap"},"За всё время · на "+short(lk.to)),
        dlButton("карточки-за-всё-время.csv",()=>table(["Студия","Заполнено","Доля"],rows.map(([s,n])=>el("tr",{},[s,n,fmtPct(pct(n,count))].map(v=>el("td",{},v))))))),
        lkDonut(count,count.toLocaleString("ru-RU"),"карточек",rows));
    }else if(key==="activeCards"&&!hasActive){
      left.append(el("div",{class:"lk-day"},el("div",{},"На "+short(lk.to),el("b",{},String(lk.summary.current[studio||"all"]??0)))),
        el("p",{class:"cap"},"В этой выгрузке пока нет истории актуальных карточек по дням."));
    }else{
      left.append(el("p",{class:"cap"},key==="cards"?"Количество карточек по дате визита":"Клиенты с действующей карточкой на конец дня"),
        graph([[key,key==="cards"?"Заполнено":"С актуальной карточкой","--lk-purple"]]));
    }
    plots.replaceChildren(left,lkPanel("Охват и выполнение","Охват — среди всех посетителей. "+lkFillHelp,
      graph([["coverage","Охват","--calls"],["rate","Выполнение","--lk-purple"]],true)));
    slots=charts.slice(start);
  }
  body.append(controls,plots);
  draw();
}
// Одинаковые номера в пределах выгрузки обозначают одного клиента. Пропуски
// прошлых визитов остаются в статистике, контакты берём только из открытых задач.
function lkCardExperts(lk,days) {
  const groups=new Map();
  for(const d of days){
    for(const [studio,row] of Object.entries(lk.days?.[d]?.studios||{})){
      if(state.studio&&studio!==state.studio)continue;
      for(const [id,x] of Object.entries(row.experts||{})){
        if(lkBodyOnly(studio,id,x))continue;
        const key=studio+"|"+id;
        if(!groups.has(key))groups.set(key,{name:x.name||"Без имени",studio,people:new Map(),tasks:new Map()});
        const r=groups.get(key);
        if(!Array.isArray(x.clients))return null;
        // Для исходного типа body сервер не передаёт контакты на дозаполнение.
        if(x.kind==="body" && x.clients.some(([,status])=>status===1))r.noTasksData=true;
        for(const [number,status,index] of x.clients){
          r.people.set(number,Math.max(r.people.get(number)||0,status));
          if(index==null||status!==1)continue;
          const [name,phone]=x.missing[index];
          if(!r.tasks.has(number))r.tasks.set(number,{name,phone,dates:[]});
          r.tasks.get(number).dates.push(d);
        }
      }
    }
  }
  return [...groups.values()].map(({name,studio,people,tasks,noTasksData})=>{
    const statuses=[...people.values()];
    const need=statuses.filter(v=>v>0).length,filled=statuses.filter(v=>v===2).length;
    const contacts=[...tasks.entries()].filter(([id])=>people.get(id)!==2).map(([,p])=>({...p,dates:[...new Set(p.dates)].sort().reverse()}));
    const work=noTasksData && need>filled ? null : contacts.length;
    return {name,studio,total:people.size,need,filled,miss:need-filled,rate:pct(filled,need),work,contacts};
  });
}
function lkCardBreakdown(lk,days,expert,t) {
  const toRow=s=>{
    const r=lkCardRange(lk,days,s);
    if(!r)return null;
    return {name:s||lkAllLabel(),total:r.visits,cards:r.cards||0,coverage:pct(r.card,r.visits),
      need:r.expected,filled:r.filled,rate:pct(r.filled,r.expected)};
  };
  let rows=expert?lkCardExperts(lk,days):lkStudios().map(toRow).filter(r=>r&&(r.total||r.cards));
  const legacy=rows===null;
  if(legacy)rows=[...t.experts.values()].map(e=>{
    const history=new Map();
    for(const {day,who,phone} of e.missing){
      const id=String(phone||"").replace(/\D/g,"")||Symbol();
      if(!history.has(id))history.set(id,{name:who,phone,dates:[]});
      const dates=history.get(id).dates;
      if(!dates.includes(day))dates.push(day);
    }
    const contacts=[...history.values()].map(p=>({...p,dates:p.dates.sort().reverse()}));
    return {name:e.name,studio:e.studio,total:e.visits,need:e.expected,legacy,contacts,
      filled:e.filled,miss:e.expected-e.filled,rate:pct(e.filled,e.expected)};
  });
  const cols=expert?[["name","Эксперт"],...(!state.studio?[["studio","Студия"]]:[]),["total",legacy?"Визиты":"Клиенты"],
    ["need","Нужно было"],["filled","Заполнили"],["miss","Не заполнили"],["rate","Выполнение"],...(!legacy?[["work","К работе"]]:[])]:
    [["name","Студия"],["total","Посетители"],["cards","Карточки"],["coverage","Охват"],["need","Нужно было"],["filled","Заполнили"],["rate","Выполнение"]];
  let key=expert?(legacy?"miss":"work"):"rate",dir=-1,page=0;
  const search=el("input",{type:"search",placeholder:"Найти эксперта","aria-label":"Найти эксперта"});
  const only=el("input",{type:"checkbox"}),box=el("div",{class:"rec-rows"});
  const caption=expert?"Показатели по экспертам":"Показатели по студиям";
  const tip=expert?(legacy?"В этой выгрузке показатели экспертов доступны только по визитам.":
    "Каждый клиент учитывается один раз у каждого эксперта. Если карточку заполнил третий эксперт, у первых двух остаётся пропуск, а из рабочих списков клиент исчезает. Эксперты по телу исключены."):
    "Каждый посетитель считается один раз в студии и один раз в итогах сети. Карточек может быть несколько. "+lkFillHelp;
  const selected=()=>rows.filter(r=>(!only.checked||r.work)&&r.name.toLowerCase().includes(search.value.trim().toLowerCase()))
    .sort((a,b)=>a[key]==null?+(b[key]!=null):b[key]==null?-1:dir*(typeof a[key]==="string"?a[key].localeCompare(b[key],"ru"):a[key]-b[key])||a.name.localeCompare(b.name,"ru"));
  const value=(r,k)=>k==="coverage"||k==="rate"?fmtPct(r[k]):k==="work"&&r.work===null?"Нет данных":r[k];
  function withTotal(data){
    const total=!expert&&toRow("");
    return total?[...data,{...total,overall:true}]:data;
  }
  const csv=dlButton(expert?"карточки-по-экспертам.csv":"карточки-по-студиям.csv",()=>
    table(cols.map(c=>c[1]),withTotal(selected()).map(r=>el("tr",{},cols.map(([k])=>el("td",{},value(r,k)))))));
  const controls=el("div",{class:"lk-search rec-controls"},expert?[search,legacy?null:el("label",{},only," Только с задачами")]:
    el("span",{class:"cap"},"Нажмите на студию для перехода к экспертам"),csv);
  const note=legacy?"Пока показатели считаются по визитам. Нажмите на эксперта, чтобы увидеть историю пропусков. Карточку могли заполнить позже.":
    "«Не заполнили» — клиенты за период. «К работе» — кому по-прежнему нужна карточка на "+short(lk.to)+". Нажмите на эксперта для просмотра контактов.";
  const detail=lkDetail(caption,tip,controls,expert?el("p",{class:"cap"},note):null,box);
  detail.classList.add("rec-detail");
  detail.open=!!(expert&&state.studio);
  detail.querySelector("summary").append(el("small",{}," · "+rows.length+" · "+periodCaption(days)));
  function draw(){
    const data=selected();
    const headers=cols.map(([k,title])=>lkButton(title+(key===k?(dir===1?" ↑":" ↓"):""),()=>{
      dir=key===k?-dir:typeof rows[0]?.[k]==="string"?1:-1;key=k;page=0;draw();
    },"rec-sort"));
    const lines=withTotal(expert?data.slice(page*10,page*10+10):data).map(r=>{
      const open=r.overall||r.work===null?null:()=>expert?lkContacts(days,r.contacts,"expert",r):setStudio(r.name);
      return el("tr",{class:r.overall?"total":open?"click":"",onclick:open},cols.map(([k,label])=>{
        let val=value(r,k);
        if(k==="rate"&&r.rate!=null)val=[el("span",{class:"rec-meter"},el("i",{style:"width:"+r.rate+"%"})),val];
        if(k==="work"&&r.work!==null)val=el("b",{class:"rec-live"},val+" ›");
        if(k==="name"&&open)val=lkButton(val,e=>{e.stopPropagation();open()});
        return el("td",{"data-l":label},val);
      }));
    });
    box.replaceChildren(table(headers,lines));
    if(expert)box.append(lkPager(data.length,page,p=>{
      page=p;draw();
      if(controls.getBoundingClientRect().top<0)controls.scrollIntoView({block:"start"});
    }));
    else if(!rows.length)box.append(el("p",{class:"cap"},"Нет данных за период"));
  }
  search.oninput=only.onchange=()=>{page=0;draw()};
  draw();
  return detail;
}
function lkRecommendations(body,lk,days,t){
  body.classList.add("lk-dashboard","rec-dashboard");
  lkCardCharts(body,lk,days);
  if(!state.studio)body.append(lkCardBreakdown(lk,days,false,t));
  body.append(lkCardBreakdown(lk,days,true,t));
}
function viewLk(root) {
  const lk = lkData();
  if (!lk) {
    root.append(el("div", { class: "empty-box" }, "Данных личного кабинета пока нет — раздел заполнится со следующим обновлением."));
    return;
  }
  const days = periodDays(), t = lkTotals(days);
  const tot = lk.totals || {}, users = lkUserStudios();
  const ready = lk.summary?.current?.all != null && lk.summary?.periods;
  if (ready) root.append(lkOverview(lk, days));
  else lkLegacyTiles(root, lk, days, t);

  const cap = `${state.studio || lkAllLabel()} · ${periodCaption(days)}`;

  // ── Личный кабинет
  root.append(lkFold("regs", "Личный кабинет", "регистрации, активность и показатели по студиям", body => {
    if (ready) return lkDashboard(body,lk,days);
    // Совместимость с выгрузками без summary.
    const draw = () => {
      body.textContent = "";
      const grain = ["week", "month"].includes(state.lkGrain) ? state.lkGrain : "day";
      const cd = chartDays();
      const stepsDw = lkSteps(cd, grain === "month" ? "week" : grain);
      const regAt = s => lkRegistrations(lk,s.days);
      // Выбрана студия — её пользователи кабинета (кабинет версии 3), иначе — все
      const acc = s => {
        const row = (lk.accounts_daily || {})[s.days[s.days.length - 1]] || null;
        if (!row || !state.studio) return row;
        return row.studios ? (row.studios[state.studio] || { accounts: 0, with_card: 0 }) : null;
      };
      const actSteps = lkSteps(cd, grain);
      const actAt = s => (state.studio
        ? (lk.active_studios ? ((((lk.active_studios[grain] || {})[s.key]) || {})[state.studio] || 0) : null)
        : ((lk.active || {})[grain] || {})[s.key] ?? null);
      const scopeCap = state.studio || "по сети";
      body.append(lkGrainSeg(["day", "week", "month"], draw));
      body.append(el("div", { class: "grid2" },
        el("div", { class: "card" }, el("h2", {}, "Регистрации"), el("p", { class: "cap" }, `${state.studio || lkAllLabel()} · ${periodCaption(cd)}`),
          chart({ kind: "line", labels: stepsDw.map(s => s.label), tipTitle: i => stepsDw[i].title, integer: true, aria: "Регистрации в кабинете",
                  series: [{ name: "Регистрации", color: "--calls", values: stepsDw.map(regAt), fill: true }] })),
        el("div", { class: "card" }, el("h2", {}, "С карточкой среди пользователей"), el("p", { class: "cap" }, `${scopeCap} · ${periodCaption(cd)} · на конец дня или недели`),
          chart({ kind: "line", labels: stepsDw.map(s => s.label), tipTitle: i => stepsDw[i].title, yMax: 100, fmt: v => `${ruNum(v)}%`,
                  aria: "Пользователи кабинета с действующей карточкой рекомендаций, % от зарегистрированных",
                  series: [{ name: "С карточкой", color: "--primary", values: stepsDw.map(s => { const a = acc(s); return a && a.accounts ? pct(a.with_card, a.accounts) : null; }),
                             detail: stepsDw.map(s => { const a = acc(s); return a ? `${a.with_card} из ${a.accounts}` : null; }) }] }))));
      body.append(el("div", { class: "card" }, el("h2", {}, "Активные в кабинете"),
        el("p", { class: "cap" }, `${scopeCap} · разные клиенты за ${grain === "day" ? "день" : grain === "week" ? "неделю" : "месяц"}`),
        chart({ kind: "line", labels: actSteps.map(s => s.label), tipTitle: i => actSteps[i].title, integer: true, aria: "Активные клиенты кабинета",
                series: [{ name: "Активные", color: "--accent", values: actSteps.map(actAt), fill: true }] })));

      if (!state.studio && lkStudios().length > 1) {
        const rows = lkStudioRows(days, lkRegCells);
        if (rows.length) {
          rows.push(el("tr", { class: "total" }, el("td", {}, lkAllLabel()), lkRegCells(t)));
          const tbl = table(["Студия", "Визиты", "Уже в кабинете", "Зарегистрировались", "Регистрации", "Всего в кабинете"], rows);
          body.append(el("div", { class: "card" },
            el("div", { class: "card-head" }, el("h2", {}, "По студиям"), dlButton("регистрации-по-студиям.csv", () => tbl)),
            el("p", { class: "cap" }, `${periodCaption(days)} · «Регистрации» — от тех, кого в кабинете ещё не было`), tbl));
        }
      } else if (state.studio) {
        body.append(el("div", { class: "card" }, el("h2", {}, state.studio),
          table(["Студия", "Визиты", "Уже в кабинете", "Зарегистрировались", "Регистрации", "Всего в кабинете"], [el("tr", {}, el("td", {}, state.studio), lkRegCells(t))])));
      }

      if (users) {
        const tbl = lkUsersTable(users,tot);
        if (tbl) {
          body.append(el("div", { class: "card" },
            el("div", { class: "card-head" }, el("h2", {}, "Пользователи кабинета — за всё время"), dlButton("пользователи-кабинета-по-студиям.csv", () => tbl)),
            el("p", { class: "cap" }, `все зарегистрированные${tot.on ? ` на ${short(tot.on)}` : ""}, не только пришедшие за период · ` +
              "студия — последнего визита в YClients; «Нет в YClients» — номера нет среди клиентов: ещё не были в студии или записаны на другой номер; " +
              "«Команда FaceRoom» — сотрудники со своим кабинетом; «Другие студии» — закрытые и города без кабинета"), tbl));
        }
      }
    };
    draw();
  }));

  // ── Карточки рекомендаций
  root.append(lkFold("cards", "Карточки рекомендаций", "динамика, студии и эксперты", body => {
    if (ready) return lkRecommendations(body,lk,days,t);
    const draw = () => {
      body.textContent = "";
      const grain = state.lkGrain === "week" ? "week" : "day";
      const steps = lkSteps(chartDays(), grain);
      const st = steps.map(s => lkTotals(s.days));
      body.append(el("div", { class: "card" }, el("h2", {}, "Заполнение карточек, %"),
        el("p", { class: "cap" }, `${state.studio || lkAllLabel()} · ${periodCaption(chartDays())} · по визитам клиентов, у кого карточки ещё не было`),
        lkGrainSeg(["day", "week"], draw),
        chart({ kind: "line", labels: steps.map(s => s.label), tipTitle: i => steps[i].title, yMax: 100, fmt: v => `${ruNum(v)}%`,
                aria: "Заполнение карточек рекомендаций и доля клиентов с карточкой",
                series: [{ name: "Заполнение", color: "--messages", values: st.map(x => (x.expected ? pct(x.filled, x.expected) : null)), detail: st.map(x => (x.expected ? `${x.filled} из ${x.expected}` : null)) },
                         { name: "Всего с карточкой", color: "--primary", values: st.map(x => (x.visits ? pct(x.had + x.filled, x.visits) : null)), detail: st.map(x => (x.visits ? `${x.had + x.filled} из ${x.visits}` : null)), dash: true }] })));

      if (!state.studio && lkStudios().length > 1) {
        const rows = lkStudioRows(days, lkCardCells);
        if (rows.length) {
          rows.push(el("tr", { class: "total" }, el("td", {}, lkAllLabel()), lkCardCells(t)));
          const tbl = table(["Студия", "Визиты", "Уже с карточкой", "Заполнили на визите", "Заполнение", "Всего с карточкой"], rows);
          body.append(el("div", { class: "card" },
            el("div", { class: "card-head" }, el("h2", {}, "По студиям"), dlButton("карточки-по-студиям.csv", () => tbl)),
            el("p", { class: "cap" }, `${periodCaption(days)} · нажмите на студию, чтобы посмотреть её экспертов`), tbl));
        }
      }

      // За всё время: сколько карточек заполнено по студии записи и сколько пользователей кабинета сейчас с карточкой
      const cardsAll = (lk.totals || {}).cards;
      if (cardsAll && users) {
        const nCards = key => (Array.isArray(key) ? sum(key.map(k => cardsAll[k] || 0)) : cardsAll[key] || 0);
        const uStat = key => {
          const keys = Array.isArray(key) ? key : [key];
          return keys.reduce((a, k) => ({ accounts: a.accounts + ((users[k] || {}).accounts || 0), with_card: a.with_card + ((users[k] || {}).with_card || 0) }), { accounts: 0, with_card: 0 });
        };
        const keys = state.studio ? [state.studio] : null;
        const max = Math.max(1, ...lkStudios().map(nCards));
        const cells = key => {
          const n = nCards(key), u = uStat(key);
          if (!n && !u.accounts) return null;
          return [lkBarCell(n, Array.isArray(key) ? null : max, "Заполнено карточек"), el("td", { "data-l": "Пользователи с карточкой" }, frac(u.with_card, u.accounts))];
        };
        const rows = keys ? keys.map(s => { const c = cells(s); return c ? el("tr", {}, el("td", {}, s), c) : null; }).filter(Boolean)
          : lkAllTimeRows(cells, { scopes: ["other"] });
        if (!keys) rows.push(el("tr", { class: "total" }, el("td", {}, "Всего"),
          el("td", { "data-l": "Заполнено карточек" }, String(sum(Object.values(cardsAll)))),
          el("td", { "data-l": "Пользователи с карточкой" }, frac(tot.with_card || 0, tot.accounts || 0))));
        if (rows.length) {
          const tbl = table(["Студия", "Заполнено карточек", "Пользователи кабинета с карточкой"], rows);
          body.append(el("div", { class: "card" },
            el("div", { class: "card-head" }, el("h2", {}, "За всё время"), dlButton("карточки-за-всё-время.csv", () => tbl)),
            el("p", { class: "cap" }, `не за выбранный период, а всего${tot.on ? ` на ${short(tot.on)}` : ""} · карточки — по студии записи, ` +
              `пользователи кабинета — по студии последнего визита; карточка не старше ${lk.with_card_days || 120} дн.`), tbl));
        }
      }

      // Экспертов по сети — десятки: сначала самые загруженные; нажатие — клиенты без карточки (кому дозаполнить)
      const experts = [...t.experts.values()].filter(e => e.visits > 0)
        .sort((a, b2) => b2.visits - a.visits || a.name.localeCompare(b2.name, "ru"));
      const box = el("div", {});
      const expertRows = list => list.flatMap(e => {
        const open = state.lkExpert === `${e.studio}|${e.name}`;
        const row = el("tr", { class: "click", onclick: () => { state.lkExpert = open ? null : `${e.studio}|${e.name}`; drawExperts(shown); } },
          el("td", { "data-l": "Эксперт", class: "who" }, `${open ? "▾" : "▸"} ${e.name}`), el("td", { "data-l": "Студия" }, e.studio), lkCardCells(e));
        if (!open) return [row];
        const missing = e.missing.slice().sort((x, y) => (x.day < y.day ? 1 : -1));
        const detail = el("tr", { class: "sub-row" }, el("td", { colspan: "7" }, missing.length
          ? el("div", {}, el("p", { class: "cap" }, `Без карточки рекомендаций — ${missing.length}: можно дозаполнить в боте экспертов`),
            el("ul", { class: "miss" }, missing.map(m => el("li", {}, el("span", { class: "miss-day" }, short(m.day)), " ", m.who, m.phone ? [" · ", externalPhoneLink("messages", m.phone)] : null))))
          : el("p", { class: "cap" }, "У всех клиентов за период карточка есть")));
        return [row, detail];
      });
      let shown = LK_EXPERTS_PAGE;
      const drawExperts = limit => {
        shown = limit;
        box.textContent = "";
        if (!experts.length) { box.append(el("div", { class: "empty-box" }, "За этот период визитов нет")); return; }
        box.append(table(["Эксперт", "Студия", "Визиты", "Уже с карточкой", "Заполнили на визите", "Заполнение", "Всего с карточкой"], expertRows(experts.slice(0, limit))));
        if (experts.length > limit) box.append(el("button", { class: "more", type: "button", onclick: () => drawExperts(limit + LK_EXPERTS_PAGE) },
          `Показать ещё (${experts.length - limit})`));
      };
      drawExperts(LK_EXPERTS_PAGE);
      const csv = () => table(["Эксперт", "Студия", "Визиты", "Уже с карточкой", "Заполнили на визите", "Заполнение", "Всего с карточкой"],
        experts.map(e => el("tr", {}, el("td", {}, e.name), el("td", {}, e.studio), lkCardCells(e))));
      body.append(el("div", { class: "card" },
        el("div", { class: "card-head" }, el("h2", {}, "По экспертам"), experts.length ? dlButton("карточки-по-экспертам.csv", csv) : null),
        el("p", { class: "cap" }, `${cap} · сотрудник записи в YClients · нажмите на эксперта — клиенты без карточки`), box));
    };
    draw();
  }));

  const pending = Object.entries(lk.pending || {}).filter(([s]) => !state.studio || s === state.studio);
  if (pending.length) root.append(el("div", { class: "note-box" },
    `Визиты из YClients ещё догружаются: ${pending.map(([s, ds]) => `${s} — ${ds.length} ${plural(ds.length, "день", "дня", "дней")}`).join(", ")}. ` +
    "За эти дни визиты пока неполные — цифры появятся со следующим обновлением."));
  root.append(el("div", { class: "note-box" },
    ready ? "В сводке охват и выполнение считаются по разным клиентам. "+lkRegistrationHelp+" "+lkConversionHelp(lk,days)+" " +
    "Охват ЛК учитывает тех, у кого кабинет был хотя бы в один из дней визита. Карточки относятся к студии и дате записи. "
    : "В верхних плитках каждый клиент учитывается один раз за период. ",
    ready ? "В охвате и выполнении каждый посетитель учитывается один раз за выбранный интервал. В выполнении не учитываем тех, кто был только у экспертов по телу. Один клиент может встречаться у нескольких экспертов." :
    "В детализации карточек рекомендаций учитываются визиты со статусом «клиент пришёл» в YClients. За неделю и месяц дни " +
    "складываются (клиент, который пришёл дважды, — два визита). «Уже с карточкой» — у клиента была карточка рекомендаций " +
    `с прошлого визита не старше ${lk.with_card_days || 120} дней: новую ему не заполняют. «Заполнение» — у кого карточки не было и к этому визиту её ` +
    "заполнили (в том числе позже — цифры прошлых дней уточняются). " +
    "По экспертам — сотрудник записи, только эксперты по лицу: эксперты по телу карточки не заполняют; клиент, который был у двух сотрудников, засчитан каждому. " +
    "«Пользователи кабинета» — все зарегистрированные за всё время по последний день данных, по студии последнего визита; «Активные» — кто заходил " +
    "в кабинет за период (каждый зарегистрированный хотя бы раз заходил). Оценки визитов из кабинета — в разделе «Отзывы»."));
}

// ── Раздел «Личный кабинет» клиники ────────────────────────────────────────
// Евгения, холст 28.12.2026: «Сделать в сервисе качества вкладку про ЛК аналитику как у ФР». Сводка, графики и блоки —
// как в «Личном кабинете» FaceRoom, но сам кабинет другой: его пациенту заводит врач, а вместо карточки рекомендаций
// врач после приёма заполняет обязательные пункты (жалобы, план лечения, домашний уход…) — те же,
// что каждый вечер проверяет бот. Данные — DATA.clinic_lk (кабинет клиники, lk/api/stats.php): пациенты — номерами,
// без имён; показатели за любой период считаются здесь. Имена — только в списке «кому дозаполнить» (todo).
// ── ЛК клиники, расчёт: начало ──
const clk = () => (DATA && DATA.clinic_lk) || null;
// Приёмы за период: разные пациенты; у кого кабинет уже был до первого приёма периода (had), кому завели — не позже
// следующего дня после последнего приёма (joined); у кого он заполнен полностью сейчас (full) и чего не хватает (miss).
function clkStats(days, doc = 0) {
  const d = clk();
  if (!d || !d.visits || !days.length || days.at(-1) < d.from) return null;
  const from = days[0], to = days.at(-1), people = new Map();
  for (const [day, client, patient, doctor] of d.visits) {
    if (day < from || day > to || (doc && doctor !== doc)) continue;
    const x = people.get(client) || { patient, first: day, last: day };
    if (day < x.first) x.first = day;
    if (day > x.last) x.last = day;
    people.set(client, x);
  }
  const r = { visits: people.size, had: 0, joined: 0, full: 0, miss: d.fill_labels.map(() => 0) };
  for (const x of people.values()) {
    const p = x.patient >= 0 ? d.patients[x.patient] : null;
    if (!p || p.c > addDays(x.last, 1)) continue;
    if (p.c < x.first) r.had++; else r.joined++;
    if (p.m && !p.m.length) r.full++;
    for (const i of p.m || []) r.miss[i]++;
  }
  r.account = r.had + r.joined;
  r.eligible = r.visits - r.had;
  return r;
}
const clkEntered = (p, day) => p.e === 2 || !!(p.f && p.f <= day);          // Telegram подключают только при входе
function clkAccounts(day) {
  const d = clk();
  return day < d.from ? null : d.patients.filter(p => p.c <= day).length;
}
function clkNew(days) {
  const d = clk();
  return !days.length || days.at(-1) < d.from ? null : d.patients.filter(p => p.c >= days[0] && p.c <= days.at(-1)).length;
}
// Кто и что делал в кабинете за период. returned — заходил в другой день после первого входа; back7/back30 — из впервые
// вошедших за период, за кем уже можно наблюдать столько дней, — вернулись.
function clkUse(days) {
  const d = clk();
  if (!days.length || days.at(-1) < d.from) return null;
  const from = days[0], to = days.at(-1), people = new Map(), all = clkActiveDays(d);
  for (const day of days) for (const [p, ...list] of d.activity[day] || []) {
    const x = people.get(p) || { days: 0, returned: false, events: new Set() };
    x.days++;
    if (d.patients[p].f < day) x.returned = true;
    list.forEach(e => x.events.add(d.events[e]));
    people.set(p, x);
  }
  const r = { active: people.size, days: 0, returned: 0, first: 0, events: {}, eligible7: 0, back7: 0, eligible30: 0, back30: 0 };
  for (const x of people.values()) {
    r.days += x.days;
    if (x.returned) r.returned++;
    x.events.forEach(e => { r.events[e] = (r.events[e] || 0) + 1; });
  }
  d.patients.forEach((p, i) => {
    if (!p.f || p.f < from || p.f > to) return;
    r.first++;
    for (const n of [7, 30]) {
      if (addDays(p.f, n) > d.to) continue;
      r["eligible" + n]++;
      if ((all.get(i) || []).some(day => day > p.f && day <= addDays(p.f, n))) r["back" + n]++;
    }
  });
  return r;
}
function clkActiveDays(d) {
  const out = new Map();
  for (const [day, rows] of Object.entries(d.activity)) for (const [p] of rows) {
    if (!out.has(p)) out.set(p, []);
    out.get(p).push(day);
  }
  return out;
}
// Замечания «не заполнено»: сколько висело на конец дня, сколько закрыли и нашли за период. До первой проверки — null.
const clkFillSince = () => { const d = clk().issues.map(x => x[0]); return d.length ? d.reduce((a, b) => (a < b ? a : b)) : null; };
function clkOpenIssues(day) {
  const since = clkFillSince();
  return !since || day < since ? null : clk().issues.filter(([o, c]) => o <= day && (!c || c > day)).length;
}
function clkIssues(days) {
  const since = clkFillSince();
  if (!since || !days.length || days.at(-1) < since) return null;
  const inside = day => day && day >= days[0] && day <= days.at(-1);
  return { closed: clk().issues.filter(([, c, , done]) => done && inside(c)).length, opened: clk().issues.filter(([o]) => inside(o)).length };
}
// Заполнение за месяц («ГГГГ-ММ»): сколько пациентов было на приёме и у скольких из них сейчас заполнено всё. Кабинет,
// который завели позже приёма, тоже считается — важно, что он есть. Пациентов, о ком неизвестно (m: null), не берём.
function clkFillMonth(month) {
  const d = clk();
  if (!d.visits) return null;
  const people = new Map(d.visits.filter(([day]) => day.startsWith(month)).map(([, client, patient]) => [client, d.patients[patient]]));
  const known = [...people.values()].filter(p => !p || p.m);
  return { visits: known.length, full: known.filter(p => p && !p.m.length).length };
}
// Последний месяц, в котором были приёмы (они по порядку): в первых числах января это ещё декабрь
const clkVisitMonth = () => (clk().visits?.at(-1)?.[0] || clk().to).slice(0, 7);
// Кто заходил в кабинет за последние семь дней данных
function clkWeek() {
  const days = dayRange(addDays(clk().to, -6), clk().to);
  return { days, active: clkUse(days).active };
}
// Кому дозаполнить, по врачам: выше — у кого больше; у врача выше — кто висит дольше
const clkTodoOrder = (a, b) => b.age - a.age || a.name.localeCompare(b.name, "ru");
function clkTodoDoctors() {
  const by = new Map();
  for (const x of clk().todo) by.set(x.d, [...(by.get(x.d) || []), x]);
  return [...by].map(([id, list]) => ({ id, list: list.sort(clkTodoOrder) })).sort((a, b) => b.list.length - a.list.length || a.id - b.id);
}
// ── ЛК клиники, расчёт: конец ──

const CLK_VIEWS = { "view:care": "Домашний уход", "view:nutrition": "Нутритивная поддержка", "view:tests": "Анализы",
  "view:hair": "Вкладка «Волосы»", "view:body": "Вкладка «Тело»", "view:visits": "Завершённые визиты", "view:program": "Моя программа",
  "view:photos": "Фото", "view:privileges": "Привилегии", "view:profile": "Мой профиль" };
const CLK_CLICKS = { "click:book": "Онлайн-запись", "send:question": "Задали вопрос врачу", "click:chat": "Написать в клинику",
  "click:order": "Заказать средство", "click:more": "Подробнее о процедуре", "send:photo": "Загрузили фото", "send:test": "Загрузили анализ",
  "click:massage": "Массаж в Face Room", "click:review": "Оставить отзыв", "click:doctor": "Страница врача" };
const clkDoctor = id => clk().doctors[id] || "Врач не определён";
const clkJoinHelp = "Конверсия — кому завели кабинет среди тех, у кого до первого приёма периода его не было: в день приёма или на следующий.";
const clkVisitHelp = "Считаем разных пациентов на приёмах у врачей, у которых есть кабинет врача (записи YClients: приём прошёл, пациент не отмечен как «не пришёл»). Приёмы косметологов-эстетистов и записи на администраторов не входят.";
// Какие пункты обязательны, клиника выбирает в админке кабинета («Заполнение»): перечисляем те, что проверяются сейчас.
// Первый в списке — «кабинет не заведён», он не про заполнение
const clkFillHelp = () => "Обязательные пункты — те же, что каждый вечер проверяет бот: " + clk().fill_labels.slice(1).join(", ") +
  ". Заполнен полностью — нет ни одного пропуска на дату обновления.";
const clkNum = n => (n == null ? "—" : n.toLocaleString("ru-RU"));

function clkBlock(title, help, items) {
  items.forEach((item, i) => {
    const value = item.querySelector(".val"), line = el("div", { class: "lk-value-line" });
    value.replaceWith(line);
    line.append(value, el("span", { class: i ? "lk-period" : "lk-period lk-total" }, i ? "За период" : "Всего"));
  });
  return el("section", { class: "card" }, el("h2", {}, title, lkInfo(title, help)), el("div", { class: "lk-metrics" }, items));
}

// Верх раздела, над выбором периода: от периода не зависит. Просьба клиники 29.12.2026: «нужно на самом верху красным: не заполнены
// кабинеты у таких-то врачей, сколько-то кабинетов, такие-то пациенты», а вместо «непонятных метрик» — «процент заполнения за
// месяц» и «сколько всего и сколько из них пользовались за последнюю неделю». Прежние плитки — внутри блоков ниже.
function clkTop() {
  return [clkAlert(), clkMain(), el("h3", { class: "section-title" }, "Подробно за период")];
}

function clkAlert() {
  const d = clk(), n = d.todo.length, since = clkFillSince();
  if (!since) return null;                                                   // вечерней проверки ещё не было
  const at = "На " + new Date(DATA.generated_at).toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const help = lkInfo("Не заполнены кабинеты", `Пациенты, у которых после приёма заполнено не всё, и те, кому кабинет не завели. Их находит вечерняя проверка — с ${short(since)}; ` +
    "кто был на приёме раньше и с тех пор не приходил, сюда не попал. " + clkFillHelp() + " Врач дозаполнил — пациент уйдёт из списка со следующим обновлением страницы, утром.");
  if (!n) return el("section", { class: "clk-alert done" }, el("h2", {}, "Незаполненных кабинетов нет", help), el("p", { class: "cap" }, at));
  const patient = x => el("li", {}, el("b", {}, x.name), el("small", {}, `приём ${short(x.visit)}${x.age ? ` · висит ${x.age} дн.` : ""}`),
    el("span", {}, x.items.includes(d.fill_labels[0]) ? "Кабинет не заведён" : "Не заполнено: " + x.items.join(", ")));
  return el("section", { class: "clk-alert" }, el("h2", {}, `Не заполнены кабинеты: ${clkNum(n)}`, help),
    el("p", { class: "cap" }, at + ". Нажмите на врача — кто из пациентов и чего не хватает."),
    clkTodoDoctors().map(({ id, list }) => el("details", {}, el("summary", {}, el("b", {}, clkDoctor(id)),
      el("span", { class: "n" }, `${list.length} ${plural(list.length, "кабинет", "кабинета", "кабинетов")}`),
      el("span", { class: "who" }, list.map(x => x.name).join(", "))), el("ul", {}, list.map(patient)))),
    el("button", { type: "button", class: "as-table", onclick: () => clkTodo(0) }, "Весь список, поиск и выгрузка →"));
}

function clkMain() {
  const d = clk(), month = clkVisitMonth(), fill = clkFillMonth(month), before = clkFillMonth(prevMonth(month)), week = clkWeek();
  const total = d.patients.filter(p => p.c <= d.to).length, name = m => MONTHS_NOM[+m.slice(5, 7) - 1].toLowerCase();
  const fillHelp = "Сколько пациентов из тех, кто был в этом месяце на приёме у врача, сейчас с полностью заполненным кабинетом. " + clkFillHelp() +
    " Хотя бы одного пункта нет или кабинет не заведён — пациент считается незаполненным.";
  return el("div", { class: "tiles three clk-main" },
    tile({ label: [`Заполнение кабинетов за ${name(month)}`, lkInfo("Заполнение за месяц", fillHelp)], value: fmtPct(fill && pct(fill.full, fill.visits)),
      sub: !fill ? "YClients не ответил при сборке — число появится со следующим обновлением" : !fill.visits ? "Приёмов не было"
        : [`Заполнено всё у ${clkNum(fill.full)} из ${clkNum(fill.visits)} пациентов, которые были на приёме`,
           before.visits ? el("div", {}, `За ${name(prevMonth(month))} — ${fmtPct(pct(before.full, before.visits))}`) : null] }),
    tile({ label: "Всего кабинетов", value: clkNum(total), sub: "На " + longDay(d.to) }),
    tile({ label: ["Пользовались за последнюю неделю", lkInfo("Пользовались за последнюю неделю", "Сколько пациентов хотя бы раз открыли свой кабинет за последние семь дней. " +
        `Каждое открытие кабинет записывает с ${short(d.activity_since)}; раньше — только входы по коду из Telegram, вопросы врачу и загрузки. Просмотр из админки не считается.`)],
      value: clkNum(week.active), sub: [`${fmtPct(pct(week.active, total))} от всех · ${periodCaption(week.days)}`,
        week.days[0] < d.activity_since ? el("div", {}, `Неделя неполная: все входы записываем с ${short(d.activity_since)}`) : null] }));
}

// Показатели за выбранный период: по карточке для каждого раскрывающегося блока
function clkPeriodCards(d, days) {
  const partial = isMonthly(state.period) ? days.at(-1) !== lastOfMonth(days[0].slice(0, 7)) : state.period !== "1d" && days.length < 7;
  const before = partial ? prevDays(days).slice(0, days.length) : prevDays(days);
  const now = clkStats(days), prev = before.length ? clkStats(before) : null, label = "к " + periodCaption(before);
  const at = "На " + longDay(d.to), all = d.patients.filter(p => p.c <= d.to);
  const entered = all.filter(p => clkEntered(p, d.to)).length;
  const seen = all.filter(p => p.m), full = seen.filter(p => !p.m.length).length;
  const issues = clkIssues(days), issuesBefore = clkIssues(before), since = clkFillSince();
  const nodata = !d.visits ? "YClients не ответил при сборке" : "Нет данных";
  const rate = (r, a, b) => (r ? pct(r[a], r[b]) : null);
  const ratio = (title, a, b, sub, empty) => tile({ label: title, value: fmtPct(rate(now, a, b)),
    sub: !now ? nodata : now[b] ? sub(clkNum(now[a]), clkNum(now[b])) : empty,
    delta: { now: rate(now, a, b), before: rate(prev, a, b), unit: "pp", better: "up", label } });
  return {
    regs: clkBlock("Итоги", "Кабинет пациенту заводит врач. Входили — подключили Telegram или хотя бы раз зашли в кабинет; входы по паролю кабинет записывает с " +
      short(d.activity_since) + ". Охват — доля пациентов периода, у которых кабинет есть. " + clkJoinHelp + " " + clkVisitHelp, [
      tile({ label: "Кабинеты пациентов", value: clkNum(all.length), sub: `${at} · входили ${clkNum(entered)} (${fmtPct(pct(entered, all.length))})` }),
      tile({ label: "Новые кабинеты", value: clkNum(clkNew(days)), sub: periodCaption(days),
             delta: { now: clkNew(days), before: before.length ? clkNew(before) : null, unit: "pct", better: "up", label } }),
      ratio("Охват ЛК", "account", "visits", (a, b) => `${a} из ${b} пациентов на приёмах`, "Приёмов не было"),
      ratio("Конверсия в кабинет", "joined", "eligible", (a, b) => `Без ЛК пришли ${b}, завели ${a}`, "У всех кабинет уже был")]),
    cards: clkBlock("Итоги", clkFillHelp() + " Охват — среди всех пациентов периода, выполнение — среди тех, у кого кабинет есть. Дозаполнили — закрытые замечания вечерней проверки" +
      (since ? `, она идёт с ${short(since)}.` : "."), [
      tile({ label: "Заполнены полностью", value: clkNum(full), sub: `${at} · из ${clkNum(seen.length)} кабинетов после приёма (${fmtPct(pct(full, seen.length))})` }),
      tile({ label: "Дозаполнили кабинетов", value: clkNum(issues && issues.closed), sub: issues ? `Новых замечаний: ${issues.opened}` : since ? `Проверка идёт с ${short(since)}` : "Проверок ещё не было",
             delta: { now: issues ? issues.closed : null, before: issuesBefore && before[0] >= since ? issuesBefore.closed : null, unit: "pct", better: "up", label } }),
      ratio("Охват заполнением", "full", "visits", (a, b) => `${a} из ${b} пациентов на приёмах`, "Приёмов не было"),
      ratio("Выполнение по заполнению", "full", "account", (a, b) => `Кабинет есть у ${b}, заполнен полностью у ${a}`, "Кабинетов нет")])
  };
}

// Графики блока: слева — количество (переключатель показателей), справа — доли; ещё один — отдельной карточкой (extra).
// По дням или неделям и пунктиром прошлый период, как у FaceRoom.
function clkDynamics(body, days, { title, help, modes, right, extra }) {
  let weekly = days.length > 14, compare = false, mode = 0, slots = [];
  const controls = el("div", { class: "lk-tools" }), plots = el("div", { class: "grid2" }), more = extra ? el("section", { class: "card" }) : null;
  const prev = prevDays(days).slice(0, days.length);
  function draw() {
    charts = charts.filter(f => !slots.includes(f));
    const start = charts.length, size = weekly ? 7 : 1, steps = [], prior = [];
    for (let i = 0; i < days.length; i += size) {
      const step = days.slice(i, i + size), early = prev.slice(i, i + step.length);
      steps.push(step);
      prior.push(early.length === step.length ? early : []);
    }
    const redraw = () => { draw(); slots.forEach(f => f()); };
    const graph = (fields, percent) => {
      const fmt = percent ? fmtPct : clkNum;
      if (steps.length === 1) return el("div", { class: "lk-day" }, fields.map(f => el("div", {}, f.name, el("b", {}, fmt(f.value(days))),
        f.detail ? el("small", {}, f.detail(days) || "") : null, el("small", {}, ` ${periodCaption(prev)} · ${fmt(f.value(prev))}`))));
      const line = (f, ranges, dash) => ({ name: f.name + (dash ? " · ранее" : ""), color: f.color, dash, fill: !percent && !dash,
        values: ranges.map(ds => (ds.length ? f.value(ds) : null)), detail: f.detail ? ranges.map(ds => (ds.length ? f.detail(ds) : null)) : null });
      return chart({ kind: "line", height: 172, aria: fields.map(f => f.name).join(", "), labels: steps.map(ds => short(ds[0])),
        tipTitle: i => periodCaption(steps[i]) + (compare && prior[i].length ? " / " + periodCaption(prior[i]) : ""),
        yMax: percent ? 100 : undefined, integer: !percent, fmt,
        series: fields.flatMap(f => (compare ? [line(f, steps, false), line(f, prior, true)] : [line(f, steps, false)])) });
    };
    controls.replaceChildren(el("h2", {}, title + (steps.length === 1 ? "" : weekly ? " по неделям" : " по дням"), lkInfo(title, help)));
    if (steps.length > 1) {
      controls.append(el("label", {}, el("input", { type: "checkbox", checked: compare, onchange: e => { compare = e.target.checked; redraw(); } }), " Сравнить с ", periodCaption(prev)));
      if (days.length > 7) controls.append(lkChoice(["По дням", "По неделям"], +weekly, i => { weekly = !!i; redraw(); }));
    }
    plots.replaceChildren(
      el("section", { class: "card" }, el("div", { class: "lk-tools" }, lkChoice(modes.map(m => m.name), mode, i => { mode = i; redraw(); }), lkInfo(modes[mode].name, modes[mode].help)),
        graph([modes[mode]], false)),
      lkPanel(right.title, right.help, graph(right.fields, true)));
    if (more) more.replaceChildren(el("h2", {}, extra.name, lkInfo(extra.name, extra.help)), graph([extra], false));
    slots = charts.slice(start);
  }
  body.append(controls, plots);
  draw();
  return more;
}

function clkUsage(body, d, days, graph) {
  const r = clkUse(days), base = clkAccounts(days.at(-1));
  const stat = (title, value, sub, help) => el("div", {}, el("strong", {}, value), el("small", {}, sub), el("div", {}, title, lkInfo(title, help)));
  const stats = [];
  if (r) {
    stats.push(stat("Активные за период", fmtPct(pct(r.active, base)), `${r.active} из ${base}`, "Пациенты, которые хотя бы раз зашли в кабинет за период. Доля — от всех кабинетов на конец периода."),
      stat("Вошли впервые", clkNum(r.first), "", "Первый вход пациента пришёлся на выбранный период."),
      stat("Вернулись в другой день", clkNum(r.returned), "", "Заходили в выбранные даты хотя бы в один день после дня первого входа."));
    if (days.length > 1) stats.push(stat("Дней на пациента", r.active ? ruNum(r.days / r.active) : "—", "", "Сколько разных дней в среднем заходил один активный пациент."));
    for (const n of [7, 30]) {
      const e = r["eligible" + n];
      stats.push(stat(`Возврат за ${n} дней`, fmtPct(pct(r["back" + n], e)), e ? `${r["back" + n]} из ${e}` : r.first ? "Ещё рано считать" : "Новых входов не было",
        `Из впервые вошедших в выбранные даты берём тех, за кем уже можно наблюдать ${n} дней, и считаем вернувшихся с 1-го по ${n}-й день.`));
    }
  }
  const since = d.activity_since;
  const early = days[0] < since;
  body.append(el("h2", { class: "lk-heading" }, "Активность и возвращаемость"), el("div", { class: "grid2" },
    el("div", { class: "card" }, el("div", { class: "lk-stats clk-stats" }, stats),
      early ? el("p", { class: "cap" }, `До ${short(since)} кабинет записывал только входы по коду из Telegram, вопросы врачу и загрузки: по паролю пациенты тоже заходили, но здесь их не видно.`) : null),
    graph));
  const active = r ? r.active : 0;
  const bars = (title, names, help) => {
    const rows = Object.entries(names).map(([k, name]) => [name, (r && r.events[k]) || 0]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
    return lkPanel(title, help, rows.length ? rows.map(([name, v]) => el("div", { class: "lk-bar" }, name, el("span", {}, el("i", { style: `width:${pct(v, active)}%` })), String(v), el("b", {}, fmtPct(pct(v, active)))))
      : el("p", { class: "cap" }, days.at(-1) < since ? `За эти дни данных нет: кабинет записывает разделы и кнопки с ${short(since)}.` : "За этот период пока ничего."));
  };
  body.append(lkDetail("Что пациенты делают в ЛК", `Каждая строка — доля активных пациентов за период, один человек может быть в нескольких строках. Разделы и кнопки кабинет записывает с ${short(since)}.`,
    el("div", { class: "grid2" },
      bars("Что смотрят", CLK_VIEWS, "Открытия разделов. «Лицо» с планом и визитами открывается первым у всех, поэтому его здесь нет."),
      bars("Что делают", CLK_CLICKS, "Нажатия кнопок. Они не подтверждают, что пациент довёл запись или заказ до конца."))));
}

function clkComposition(body, d) {
  const all = d.patients.filter(p => p.c <= d.to), palette = ["#337bda", "#9166d5", "#48a8bc", "#7eb4f3", "#5b59ac", "#65baa6", "#c285a9", "#879abb"];
  const pie = el("div");
  const compose = byLogin => {
    let rows;
    if (byLogin) {
      const tg = all.filter(p => p.e === 2).length, pass = all.filter(p => p.e !== 2 && clkEntered(p, d.to)).length;
      rows = [["Входят, Telegram подключён", tg, palette[0]], ["Входят по паролю", pass, palette[2]], ["Ещё не входили", all.length - tg - pass, "#94a8be"]];
    } else {
      const n = new Map();
      all.forEach(p => n.set(p.d, (n.get(p.d) || 0) + 1));
      rows = [...n].sort((a, b) => b[1] - a[1]).map(([id, v], i) => [clkDoctor(id), v, palette[i % palette.length]]);
    }
    pie.replaceChildren(lkChoice(["По врачам", "По входу"], +byLogin, i => compose(!!i)), lkDonut(all.length, clkNum(all.length), "всего", rows));
  };
  compose(false);
  const seen = all.filter(p => p.m), full = seen.filter(p => !p.m.length).length, few = seen.filter(p => p.m.length > 0 && p.m.length < 3).length;
  const todo = d.todo.length;
  body.append(el("div", { class: "lk-tools" }, el("h2", { class: "lk-heading" }, "Кабинеты пациентов · на " + short(d.to))),
    el("div", { class: "grid2" },
      lkPanel("Кабинеты пациентов", `По ведущему врачу или по тому, входил ли пациент. Входы по паролю кабинет записывает с ${short(d.activity_since)}: кто раньше заходил только по паролю, пока числится среди «ещё не входили».`, pie),
      lkPanel("Заполнение кабинетов", clkFillHelp(),
        lkDonut(all.length, fmtPct(pct(full, seen.length)), "заполнены", [["Заполнены полностью", full, "var(--lk-purple)"], ["Не хватает 1–2 пунктов", few, "#c9b3ef"],
          ["Не хватает 3 и больше", seen.length - full - few, "#94a8be"], ["Приёма ещё не было", all.length - seen.length, "var(--line)"]]),
        todo ? el("button", { type: "button", class: "lk-list", onclick: () => clkTodo(0) }, `Кому дозаполнить · ${todo} →`) : null)));
}

function clkDoctorRows(days) {
  const d = clk(), ids = new Set((d.visits || []).filter(v => v[0] >= days[0] && v[0] <= days.at(-1)).map(v => v[3]));
  return [...ids].map(id => ({ id, name: clkDoctor(id), ...clkStats(days, id) })).filter(r => r.visits).sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name, "ru"));
}
function clkDoctorTable(days) {
  const rows = clkDoctorRows(days), total = clkStats(days);
  if (!rows.length) return null;
  const head = ["Врач", "Пришли", "Уже с ЛК", "Без ЛК", "Завели кабинет", "Конверсия", "Охват"];
  const line = (r, cls) => el("tr", { class: cls }, [r.name, r.visits, r.had, r.eligible, r.joined, fmtPct(pct(r.joined, r.eligible)), fmtPct(pct(r.account, r.visits))]
    .map((v, i) => el("td", { "data-l": head[i] }, v)));
  const tbl = table(head, [...rows.map(r => line(r, "")), line({ name: "Вся клиника", ...total }, "total")]);
  return lkDetail("Показатели по врачам", "Врач приёма, а не ведущий. Пациент, который был у двух врачей, засчитан каждому, в итоге — один раз. " + clkJoinHelp,
    dlButton("кабинеты-по-врачам.csv", () => tbl), tbl);
}

// Кому дозаполнить: открытые замечания вечерней проверки (doc — id врача, 0 — все)
function clkTodo(doc) {
  const d = clk(), base = d.todo.filter(x => !doc || x.d === doc).sort(clkTodoOrder);
  const title = doc ? `${clkDoctor(doc)} · кому дозаполнить` : "Кому дозаполнить";
  const dialog = el("dialog", { class: "lk-clients", "aria-label": title });
  const query = el("input", { type: "search", placeholder: "Имя пациента", "aria-label": "Имя пациента" });
  const head = ["Пациент", ...(doc ? [] : ["Врач"]), "Приём", "Не заполнено", "Висит"], out = el("div", { class: "lk-results" }), foot = el("div"), note = el("p", { class: "cap" });
  let page = 0;
  const cells = x => [x.name, ...(doc ? [] : [clkDoctor(x.d)]), x.visit.split("-").reverse().join("."), x.items.join(", "), x.age ? `${x.age} дн.` : "сегодня"];
  const draw = () => {
    const term = query.value.trim().toLowerCase(), rows = base.filter(x => x.name.toLowerCase().includes(term));
    note.textContent = `Пациентов ${rows.length} · на ${short(d.to)}`;
    out.replaceChildren(table(head, rows.slice(page * 10, page * 10 + 10).map(x => el("tr", {}, cells(x).map((v, i) => el("td", { "data-l": head[i] }, v))))));
    foot.replaceChildren(lkPager(rows.length, page, p => { page = p; draw(); }));
  };
  query.oninput = () => { page = 0; draw(); };
  dialog.append(el("button", { class: "lk-close", type: "button", "aria-label": "Закрыть", onclick: () => dialog.close() }, "×"),
    el("h2", {}, title, lkInfo(title, "Открытые замечания вечерней проверки на дату обновления страницы. Свежий список — в кабинете врача («Заполнение кабинетов») и в админке («Заполнение»).")),
    note, el("div", { class: "lk-search" }, query, dlButton("кому-дозаполнить.csv", () => table(head, base.map(x => el("tr", {}, cells(x).map(v => el("td", {}, v))))))), out, foot);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  draw();
  dialog.showModal();
}

function clkFilling(body, d, days) {
  body.classList.add("lk-dashboard", "rec-dashboard");
  const since = clkFillSince(), share = (a, b) => ds => { const r = clkStats(ds); return r ? pct(r[a], r[b]) : null; };
  const detail = (a, b) => ds => { const r = clkStats(ds); return r && r[b] ? `${r[a]} из ${r[b]}` : null; };
  clkDynamics(body, days, { title: "Динамика заполнения", help: "Каждая точка — день или семь дней с начала периода. Пунктир — предыдущий период.",
    modes: [
      { name: "Не заполнено", color: "--bad", value: ds => clkOpenIssues(ds.at(-1)), help: `Сколько замечаний вечерней проверки висело на конец дня или недели${since ? ` — с ${short(since)}, когда проверка началась` : ""}.` },
      { name: "Дозаполнили", color: "--lk-purple", value: ds => { const r = clkIssues(ds); return r && r.closed; }, help: "Сколько замечаний врачи закрыли — кабинет заполнен полностью." }],
    right: { title: "Охват и выполнение", help: "По дате приёма, состояние кабинетов — на дату обновления: дозаполнили позже — точка вырастет. Охват — среди всех пациентов на приёмах, выполнение — у кого кабинет есть. " + clkFillHelp(),
      fields: [{ name: "Охват", color: "--calls", value: share("full", "visits"), detail: detail("full", "visits") },
               { name: "Выполнение", color: "--lk-purple", value: share("full", "account"), detail: detail("full", "account") }] } });
  const now = clkStats(days);
  if (!now || !now.visits) { body.append(el("p", { class: "cap" }, d.visits ? "За этот период приёмов нет." : "Приёмы из YClients при сборке не загрузились — таблицы появятся со следующим обновлением.")); return; }
  const miss = now.miss.map((n, i) => [d.fill_labels[i], n]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
  body.append(lkPanel("Чего не хватает чаще всего", "Пациенты периода, у кого кабинет есть, а пункт не заполнен на дату обновления.",
    miss.length ? miss.map(([name, n]) => el("div", { class: "lk-bar" }, name[0].toUpperCase() + name.slice(1), el("span", {}, el("i", { style: `width:${pct(n, now.account)}%` })), String(n), el("b", {}, fmtPct(pct(n, now.account)))))
      : el("p", { class: "cap" }, "У всех пациентов периода заполнено всё.")));
  const todoOf = id => d.todo.filter(x => x.d === id).length;
  const rows = clkDoctorRows(days), head = ["Врач", "Пациенты", "Кабинет есть", "Заполнены", "Не заполнены", "Выполнение", "К работе"];
  // врачи без приёмов в периоде, но с открытыми замечаниями — тоже: работа у них осталась
  for (const id of new Set(d.todo.map(x => x.d))) if (!rows.some(r => r.id === id)) rows.push({ id, name: clkDoctor(id), visits: 0, account: 0, full: 0 });
  const line = (r, cls) => {
    const n = cls ? d.todo.length : todoOf(r.id), rate = pct(r.full, r.account), open = n ? () => clkTodo(cls ? 0 : r.id) : null;
    return el("tr", { class: cls || (open ? "click" : ""), onclick: open }, [r.name, r.visits, r.account, r.full, r.account - r.full,
      rate == null ? "—" : [el("span", { class: "rec-meter" }, el("i", { style: `width:${rate}%` })), fmtPct(rate)],
      n ? el("b", { class: "rec-live" }, `${n} ›`) : "0"].map((v, i) => el("td", { "data-l": head[i] }, v)));
  };
  const tbl = table(head, [...rows.map(r => line(r, "")), line({ name: "Вся клиника", ...now }, "total")]);
  const box = lkDetail("По врачам", "Врач приёма. Заполнены — кабинеты без единого пропуска на дату обновления. К работе — открытые замечания вечерней проверки по приёмам этого врача за всё время, не только за период: нажмите, чтобы увидеть пациентов.",
    el("div", { class: "lk-search rec-controls" }, el("span", { class: "cap" }, "Нажмите на врача — кому дозаполнить"), dlButton("заполнение-по-врачам.csv", () => tbl)), el("div", { class: "rec-rows" }, tbl));
  box.classList.add("rec-detail");
  box.open = true;
  body.append(box);
}

function viewClinicLk(root) {
  const d = clk(), days = periodDays(), now = clkStats(days), cards = clkPeriodCards(d, days);
  root.append(el("p", { class: "cap clk-when" }, `${org().name} · ${periodCaption(days)}`,
    now ? ` · Пациентов на приёмах врачей: ${clkNum(now.visits)}` : d.visits ? " · Нет данных" : " · YClients не ответил при сборке"));
  if (days.at(-1) < d.from) {
    root.append(el("div", { class: "empty-box" }, `Личный кабинет клиники работает с сентября 2026 — данные есть с ${short(d.from)}.`));
    return;
  }
  const share = (a, b) => ds => { const r = clkStats(ds); return r ? pct(r[a], r[b]) : null; };
  const detail = (a, b) => ds => { const r = clkStats(ds); return r && r[b] ? `${r[a]} из ${r[b]}` : null; };
  root.append(lkFold("regs", "Личный кабинет", "кабинеты, активность пациентов и показатели по врачам", body => {
    body.classList.add("lk-dashboard");
    body.append(el("div", { class: "lk-overview" }, cards.regs));
    const graph = clkDynamics(body, days, { title: "Динамика ЛК", help: "Каждая точка — день или семь дней с начала периода. Пунктир — предыдущий период.",
      modes: [
        { name: "Новые кабинеты", color: "--calls", value: clkNew, help: "Сколько кабинетов завели — по дате, когда врач создал карточку пациента." },
        { name: "Всего кабинетов", color: "--calls", value: ds => clkAccounts(ds.at(-1)), help: "Все действующие кабинеты на конец дня или недели. Отключённые не входят." }],
      right: { title: "Охват и конверсия", help: "Охват — доля пациентов на приёмах, у которых кабинет есть. " + clkJoinHelp + " " + clkVisitHelp,
        fields: [{ name: "Охват ЛК", color: "--calls", value: share("account", "visits"), detail: detail("account", "visits") },
                 { name: "Конверсия", color: "--lk-purple", value: share("joined", "eligible"), detail: detail("joined", "eligible") }] },
      extra: { name: "Активные пациенты", color: "--accent", value: ds => { const r = clkUse(ds); return r && r.active; }, help: "Разные пациенты, которые заходили в кабинет в каждом интервале. Одного человека нельзя суммировать по дням." } });
    const tbl = d.visits ? clkDoctorTable(days) : null;
    if (tbl) body.append(tbl);
    clkUsage(body, d, days, graph);
    clkComposition(body, d);
  }, "Графики и активность — за выбранный период. Состав кабинетов — на последнюю дату отчёта."));
  root.append(lkFold("cards", "Заполнение кабинетов", "динамика, чего не хватает, врачи и пациенты", body => {
    body.append(el("div", { class: "lk-overview" }, cards.cards));
    clkFilling(body, d, days);
  },
    "Графики и таблица учитывают выбранный период. Список «кому дозаполнить» — все открытые замечания."));
  if (!d.visits) root.append(el("div", { class: "note-box" }, "Приёмы из YClients при сборке страницы не загрузились: охват, конверсия и заполнение по врачам появятся со следующим обновлением."));
  root.append(el("div", { class: "note-box" }, clkVisitHelp + " " + clkJoinHelp + " " + clkFillHelp() + ` Активность пациентов кабинет записывает с ${short(d.activity_since)}; просмотр кабинета из админки не считается.`));
}

// ── Раздел «Динамика» ──────────────────────────────────────────────────────
// Просьба заказчицы 15.12.2026: конверсия в запись по месяцам — все месяцы с
// данными, но не больше шести, — в трёх срезах по одним и тем же обращениям:
// записались в день обращения, в течение недели, в течение месяца (30 дней).
// Отдельно переписки и звонки, линии «все обратившиеся» и «первичные». Срезы
// считает booked_later.py: у строки студии в срезе дня booked_day/_week/_month и
// то же у первичных. Плюс таблица первичных, которые так и не записались, за
// месяц — со скачиванием: кто записался позже (booked_on), из неё уходит.
const DYN_SLICES = [["day", "В день обращения"], ["week", "За неделю"], ["month", "За месяц"]];
const DYN_MONTHS = 6;
const DYN_CH = [["messages", "Переписки"], ["calls", "Звонки"]];

function dynMonths() {
  const days = [DATA.conversion.calls, DATA.conversion.messages].flatMap(Object.keys);
  return [...new Set(days.map(d => d.slice(0, 7)))].sort().slice(-DYN_MONTHS);
}
// Месяц для таблицы — из периода сверху: выбранный месяц, текущий или прошлый;
// у «вчера» и недель — месяц, в котором период кончается.
const dynTableMonth = () => { const d = periodDays(); return d[d.length - 1].slice(0, 7); };

// Сумма за месяц. Срез, которого нет хоть у одного дня с обращениями, — null:
// «не считали» честнее, чем заниженная доля (недели и месяца нет у дней, которые
// booked_later.py ещё не пересчитал; у первичных их нет до 01.10.2026).
function dynTotals(ch, month, studio = state.studio) {
  const t = { clients: 0, primary: 0, days: 0, last: "", num: { day: 0, week: 0, month: 0 },
              pnum: { day: 0, week: 0, month: 0 }, unknown: new Set() };
  for (const [day, snap] of Object.entries(DATA.conversion[ch])) {
    if (day.slice(0, 7) !== month) continue;
    t.days++; if (day > t.last) t.last = day;
    for (const [name, r] of Object.entries(snap.studios || {})) {
      if (studio && name !== studio) continue;
      t.clients += r.clients || 0; t.primary += r.primary || 0;
      // день — как в вечернем отчёте: без тех, кого утром дописала «неделя»
      t.num.day += "booked_day" in r ? r.booked_day : Math.max(0, (r.booked || 0) - (r.booked_later || 0));
      t.pnum.day += "primary_booked_day" in r ? r.primary_booked_day
        : Math.max(0, (r.primary_booked || 0) - (r.primary_booked_later || 0));
      for (const s of ["week", "month"]) {
        if (`booked_${s}` in r) t.num[s] += r[`booked_${s}`]; else if (r.clients) t.unknown.add(s);
        if (`primary_booked_${s}` in r) t.pnum[s] += r[`primary_booked_${s}`]; else if (r.primary) t.unknown.add(`p_${s}`);
      }
    }
  }
  return t;
}

// Представление тех же точек, что на графиках. Выбор канала и сортировка живут только на странице.
const dynView = { ch: "messages", primary: false, key: "delta", dir: 1, filter: 0 };
const dynDiff = (a,b) => a == null || b == null ? null : a-b;
const dynPp = x => x == null ? "—" : (x>0?"+":"") + x + " п.п.";

function dynSpark(row, network, months) {
  const button = el("button", {type:"button",class:"dyn-spark","aria-label":"По месяцам · "+row.name});
  const svg = svgEl("svg",{viewBox:"0 0 124 36","aria-hidden":"true"});
  let last;
  row.values.forEach((v,i)=>{
    const x = 119 - (row.values.length-1-i)*114/Math.max(1,row.values.length-1);
    if(v == null){ last=null; return; }
    const y = 33-v*.3;
    if(last) svg.append(svgEl("line",{x1:last.x,y1:last.y,x2:x,y2:y,stroke:"currentColor","stroke-width":2}));
    svg.append(svgEl("circle",{cx:x,cy:y,r:i===months.length-1?3:2,fill:"currentColor"}));
    last={x,y};
  });
  button.append(svg);
  function close(){
    button.querySelector(".dyn-popup")?.remove();
    window.removeEventListener("scroll",close,true);
    window.removeEventListener("resize",close);
  }
  function show(){
    if(button.querySelector(".dyn-popup"))return;
    const box=el("span",{class:"dyn-popup",role:"tooltip"},el("b",{},row.name),
      months.map((m,i)=>el("span",{},monthLabel(m),el("strong",{},fmtPct(row.values[i])),
        row===network ? null : el("small",{},"Сеть "+fmtPct(network.values[i])+" · "+dynPp(dynDiff(row.values[i],network.values[i]))),
        el("small",{},row.details[i]||"Нет данных"))));
    document.querySelector(".dyn-popup")?.parentElement?.onblur?.();
    button.append(box);
    window.addEventListener("scroll",close,true);
    window.addEventListener("resize",close);
    const r=button.getBoundingClientRect();
    box.style.left=Math.max(8,Math.min(innerWidth-box.offsetWidth-8,r.left))+"px";
    box.style.top=Math.max(8,r.bottom+box.offsetHeight+8<innerHeight?r.bottom+4:r.top-box.offsetHeight-4)+"px";
  }
  button.onpointerenter=e=>{if(e.pointerType==="mouse")show()};
  button.onpointerleave=e=>{if(e.pointerType==="mouse")close()};
  button.onblur=close;
  button.onkeydown=e=>{if(e.key==="Escape")close()};
  button.onclick=()=>{button.focus({preventScroll:true});show()};
  return button;
}

function dynStudios(expanded) {
  const view=dynView, ch=view.ch, slice=state.dynSlice[ch], months=dynMonths();
  const last=months.at(-1), prev=months.at(-2);
  const fold=el("details",{class:"card lk-detail dyn-fold",open:expanded},
    el("summary",{},"Динамика по студиям",el("small",{}," · "+(state.studio||allLabel()))));
  if(!last){fold.append("Нет данных");return fold}
  const {val,det}=dynAccessors(slice);
  function prepare(studio){
    const ts=months.map(m=>dynTotals(ch,m,studio));
    const values=ts.map(t=>val(t,view.primary)), details=ts.map(t=>det(t,view.primary));
    const v=values.at(-1), t=ts.at(-1);
    return {studio,name:studio||allLabel(),values,details,v,last:t.last,
      booked:v==null?null:(view.primary?t.pnum:t.num)[slice],
      weak:ts.slice(-2).some(x=>{const n=view.primary?x.primary:x.clients;return n>0&&n<20}),
      delta:dynDiff(v,values.at(-2))};
  }
  const network=prepare("");
  const rows=DATA.studios.map(prepare);
  for(const r of rows)r.gap=dynDiff(r.v,network.v);
  const body=el("div",{class:"dyn-body"});
  const filters=[["Все",()=>true],["Снижение",r=>r.delta<0],["Рост",r=>r.delta>0],
    ["Ниже сети",r=>r.gap<0],["Требуют внимания",r=>r.gap<0&&r.delta<0]];
  function segment(label,items,current,change){
    return el("div",{},el("p",{class:"cap"},label),el("div",{class:"seg",role:"group","aria-label":label},
      items.map(([id,text])=>el("button",{type:"button","aria-pressed":String(id===current),
        onclick:()=>{view.filter=0;change(id)}},text))));
  }
  function refresh(){fold.replaceWith(dynStudios(true))}
  fold.append(el("div",{class:"dyn-groups"},
    segment("Канал",DYN_CH,ch,id=>{view.ch=id;refresh()}),
    segment("Клиенты",[[false,"Все обратившиеся"],[true,"Первичные"]],view.primary,id=>{view.primary=id;refresh()}),
    segment("Когда записались",DYN_SLICES,slice,id=>{
      state.dynSlice[ch]=id;save();renderContent();
      $(".dyn-fold").open=true;
    })));
  const provisional=network.last && addDays(network.last,{day:0,week:7,month:30}[slice])>yesterday();
  fold.append(el("p",{class:"cap"},monthLabel(last)+(network.last?" по "+short(network.last):" · нет данных")+
    (prev?" · сравнение с "+monthLabel(prev).toLowerCase():"")+
    (provisional?" · предварительно, срок записи ещё не прошёл":"")),body);
  function cell(r){
    const tone=r===network||r.gap==null?"neutral":r.gap<0?"below":"above";
    return el("tr",{class:"dyn-"+tone+(state.studio&&r.studio===state.studio?" dyn-selected":"")},
      el("td",{},lkButton(r.name,()=>{view.filter=0;setStudio(r.studio)}),r.weak?" *":""),
      el("td",{},dynSpark(r,network,months)),
      el("td",{},el("span",{class:"dyn-meter"},r.v==null?null:el("i",{},
        el("i",{style:"width:"+r.v+"%"}),r===network||network.v==null?null:el("em",{style:"left:"+network.v+"%"})),
        el("b",{},fmtPct(r.v)))),
      el("td",{},r.details.at(-1)||"—"),
      el("td",{class:r.weak?"":r.delta<0?"dyn-loss":r.delta>0?"dyn-gain":""},dynPp(r.delta)),
      el("td",{},dynPp(r.gap)));
  }
  function draw(){
    const visible=rows.filter(filters[view.filter][1]);
    const cols=[["studio","Студия"],["","За "+months.length+" мес."],["v","Конверсия"],["booked","Записались"],
      ["delta","Изменение"],["gap","К сети"]];
    visible.sort((a,b)=>{
      const x=a[view.key],y=b[view.key];
      if(x==null||y==null)return Number(x==null)-Number(y==null);
      return view.dir*(typeof x==="string"?x.localeCompare(y,"ru"):x-y);
    });
    const head=cols.map(([k,label])=>{
      const active=k===view.key;
      return el("th",{"aria-sort":active?(view.dir===1?"ascending":"descending"):null},
        !k?label:lkButton(label+(active?(view.dir===1?" ↑":" ↓"):" ↕"),()=>{
          view.dir=active?-view.dir:k==="studio"?1:-1;view.key=k;draw()
        },"dyn-sort"));
    });
    const buttons=filters.map(([label,match],i)=>el("button",{class:"lk-soft",type:"button",
      "aria-pressed":String(view.filter===i),onclick:()=>{view.filter=i;draw()}},label+" · "+rows.filter(match).length));
    body.replaceChildren(el("div",{class:"lk-actions"},buttons,lkInfo("Требуют внимания",
      "Конверсия снизилась к предыдущему месяцу и сейчас ниже результата сети. Учитываем выбранные канал, группу клиентов и срок записи. Сравнение в процентных пунктах. У неполного месяца результат может измениться.")),
      el("div",{class:"tbl-wrap"},el("table",{},el("thead",{},el("tr",{},head)),
        el("tbody",{},visible.length?visible.map(cell):el("tr",{},el("td",{colspan:6},"Нет студий по этому фильтру"))),
        el("tfoot",{},cell(network)))),
      rows.some(r=>r.v==null||r.delta==null)||network.v==null||network.delta==null
        ? el("p",{class:"cap"},"Прочерк — нет обращений или данных для расчёта. Если нет показателя сети, сравнение с ней недоступно.") : "",
      el("p",{class:"cap"},el("i",{class:"dyn-above"})," На уровне сети или выше　",el("i",{class:"dyn-below"}),
        " Ниже сети　│ Отметка сети · Цвет по последнему месяцу. Нажмите на линию для детализации.",
        visible.some(r=>r.weak)?" * Меньше 20 обращений в одном из двух месяцев.":""));
  }
  draw();
  return fold;
}

function dynAccessors(slice) {
  const val = (t, primary) => {
    if (!t.days) return null;
    if (t.unknown.has(primary ? `p_${slice}` : slice)) return null;
    const num = primary ? t.pnum[slice] : t.num[slice], den = primary ? t.primary : t.clients;
    return den ? pct(num, den) : null;
  };
  const det = (t, primary) => {
    if (!t.days || t.unknown.has(primary ? `p_${slice}` : slice)) return null;
    const num = primary ? t.pnum[slice] : t.num[slice], den = primary ? t.primary : t.clients;
    return den ? `${num} из ${den}` : null;
  };
  return {val, det};
}

function dynChart(ch, chLabel) {
  const slice = state.dynSlice[ch] || "day";
  const months = dynMonths();
  const totals = months.map(m => dynTotals(ch, m));
  const {val,det}=dynAccessors(slice);
  const seg = el("div", { class: "seg", role: "group", "aria-label": "Срез" },
    DYN_SLICES.map(([id, lab]) => el("button", { type: "button", "aria-pressed": String(id === slice),
      onclick: () => { state.dynSlice[ch] = id;
        const open = $(".dyn-fold")?.open;
        dynView.ch = ch; dynView.filter = 0;
        save(); render();
        if (open !== undefined) $(".dyn-fold").open = open; } }, lab)));
  const lastMonth = months[months.length - 1];
  const lastT = totals[totals.length - 1];
  const unfinished = lastT && lastT.last && lastT.last < lastOfMonth(lastMonth) ? ` · ${monthLabel(lastMonth)} — по ${short(lastT.last)}` : "";
  const noPrimary = totals.some(t => t.days && t.unknown.has(`p_${slice}`)) && slice !== "day"
    ? " · первичных, записавшихся позже, отмечаем с октября" : "";
  return el("div", { class: "card" },
    el("h2", {}, `${chLabel}: конверсия в запись по месяцам, %`),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · записались ${DYN_SLICES.find(s => s[0] === slice)[1].toLowerCase()}` +
      ` из обратившихся${unfinished}${noPrimary}`),
    el("div", { class: "dyn-tools" }, seg),
    chart({ kind: "line", labels: months.map(monthLabel), tipTitle: i => monthLabel(months[i]), yMax: 100,
            fmt: v => `${ruNum(v)}%`,
            aria: `${chLabel}: конверсия в запись по месяцам (${DYN_SLICES.find(s => s[0] === slice)[1].toLowerCase()}), все обратившиеся и первичные`,
            series: [{ name: "Все обратившиеся", color: CH_COLOR[ch], values: totals.map(t => val(t, false)), detail: totals.map(t => det(t, false)) },
                     { name: "Первичные", color: "--primary", values: totals.map(t => val(t, true)), detail: totals.map(t => det(t, true)) }] }));
}

// Первичные, которые обратились за месяц и так и не записались: ни в день
// обращения, ни в следующие 30 дней (записался позже — у строки booked_on, её
// нет в таблице). Один человек — одна строка: первое обращение, сколько раз и по
// каким каналам обращался.
function neverBookedRows(month, studio = state.studio) {
  const byKey = new Map();
  let trimmed = false;
  for (const [ch] of DYN_CH) {
    for (const [day, snap] of Object.entries(DATA.conversion[ch])) {
      if (day.slice(0, 7) !== month) continue;
      if (snap.lists_trimmed) { trimmed = true; continue; }
      for (const [name, r] of Object.entries(snap.studios || {})) {
        if (studio && name !== studio) continue;
        for (const u of r.unbooked || []) {
          if (!u.primary || u.booked_on) continue;
          const key = u.phone ? `p${u.phone}` : `n${name}|${u.name || ""}|${day}|${u.note || ""}`;
          const row = byKey.get(key);
          if (!row) byKey.set(key, { day, studio: name, phone: u.phone || "", name: u.name || "", note: u.note || "",
                                     chs: new Set([ch]), times: 1 });
          else {
            row.times++; row.chs.add(ch);
            if (day < row.day) Object.assign(row, { day, studio: name, note: u.note || row.note });
          }
        }
      }
    }
  }
  const rows = [...byKey.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return { rows, trimmed };
}

function neverBookedCard() {
  const month = dynTableMonth();
  const { rows, trimmed } = neverBookedRows(month);
  const card = el("div", { class: "card people" });
  const head = ["Первое обращение", "Студия", "Канал", "Клиент", "Обращений", "Что было"];
  // Длинный список свёрнут до PAGE строк, но скрытые строки остаются в таблице — CSV берёт все.
  // Таблица людей (ppl) — с выравниванием влево, как «Кто требует внимания».
  const pplTable = (h, trs) => el("div", { class: "tbl-wrap" }, el("table", { class: "ppl" },
    el("thead", {}, el("tr", {}, h.map(x => el("th", {}, x)))), el("tbody", {}, trs)));
  const tbl = rows.length ? pplTable(head, rows.map((r, i) => el("tr", i >= PAGE ? { hidden: true } : {},
    el("td", { "data-l": "Первое обращение" }, short(r.day)),
    el("td", { "data-l": "Студия" }, r.studio),
    el("td", { "data-l": "Канал" }, [...r.chs].map(c => (c === "calls" ? "звонок" : "переписка")).join(", ")),
    // Ссылка — по каналу: звонок — история Мегафона, переписка — карточка в YClients
    el("td", { "data-l": "Клиент", class: "who" }, externalPhoneLink([...r.chs][0], r.phone) || r.name || "без номера",
      r.phone && r.name ? el("span", { class: "nm" }, r.name) : null),
    el("td", { "data-l": "Обращений" }, String(r.times)),
    el("td", { "data-l": "Что было", class: "cmt" }, r.note)))) : null;
  card.append(
    el("div", { class: "card-head" }, el("h2", {}, `Первичные, которые так и не записались · ${monthLabel(month)}`),
      tbl ? dlButton(`первичные-не-записались-${month}.csv`, () => tbl) : null),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · первичные клиенты, которые обратились в этом месяце и не записались ` +
      "ни в день обращения, ни в течение 30 дней после него (запись в YClients в любой студии сети). Записался позже — уходит " +
      "из таблицы со следующим обновлением страницы. Месяц — из периода сверху."),
    tbl || el("div", { class: "empty-box" }, trimmed
      ? `Списки людей хранятся с ${short(DATA.lists_from)} — за этот месяц остались только цифры`
      : "За этот месяц таких нет"));
  if (org().id === "faceroom" && tbl) {
    // Все строки остаются доступны штатному экспорту CSV.
    const trs = [...tbl.querySelectorAll("tbody tr")];
    const pager = el("div", {});
    function showPage(page) {
      trs.forEach((tr,i) => { tr.hidden = Math.floor(i / 10) !== page; });
      pager.replaceChildren(lkPager(rows.length,page,next => {
        showPage(next);
        if (card.getBoundingClientRect().top < 0) card.scrollIntoView({block:"start"});
      }));
    }
    card.append(pager);
    showPage(0);
  } else if (rows.length > PAGE) {
    const more = el("button", { class: "more", type: "button", onclick: () => {
      tbl.querySelectorAll("tr[hidden]").forEach(tr => { tr.hidden = false; });
      more.remove();
    } }, `Показать всех (${rows.length})`);
    card.append(more);
  }
  return card;
}

function viewDynamics(root) {
  root.append(el("div", { class: "grid2" }, ...DYN_CH.map(([ch, lab]) => dynChart(ch, lab))));
  if (org().id === "faceroom" && DATA.studios.length > 1) {
    root.append(dynStudios(!state.studio));
  }
  root.append(neverBookedCard());
  root.append(el("div", { class: "note-box" },
    "Обращения одни и те же, меняется только срок: «в день обращения» — запись создана в тот же день (так считает вечерний ",
    "отчёт), «за неделю» — в течение 7 дней, «за месяц» — в течение 30 дней после обращения, в любой студии сети. ",
    "У обращений последних дней срок ещё не истёк — доля за неделю и за месяц у последнего месяца будет расти. ",
    "Что не входит в конверсию («Не считали»), — как в разделах «Звонки» и «Переписки»."));
}

// ── Раздел «План коммуникаций» ─────────────────────────────────────────────
// Доска заказчицы 23.12.2026: кому из клиентов сегодня позвонить или написать, сделали ли это и чем
// кончилось. Строка DATA.plan.rows — касание: клиент из списка Power BI на день d. Всё считает сборка
// (wahelp-daily-bot, cs_dashboard/contact_plan.py — там же правила переноса): h — что было по дням
// [[день, статус, время]], st / on / at — итоговый статус, день и время касания, o — чем кончилось,
// b — день записи, c — что ответил, w — почему в работе сегодня.
// DATA.plan.days — цифры по студиям за все дни: списки людей хранятся только за последние месяцы.
const planData = () => (DATA && DATA.plan) || null;
const PLAN_TYPES = { primary: "Первичный", "3d": "3 д после 1 визита", "14d": "14 д, 3+ визита", "90d": "90 д, 3+ визита" };
const PLAN_STATUS = { work: ["в работу", "t-unbooked"], call: ["позвонили", "t-primary"], na: ["позвонили", "t-issue"],
                      msg: ["написали", "t-primary"], skip: ["пропуск", "t-bad"], unknown: ["нет данных", "t-issue"] };
const PLAN_OUTCOME = { booked: ["запись", "t-primary"], ans: ["ответ", "t-unbooked"], none: ["нет ответа", "t-issue"] };

// ── расчёт плана: начало ──
const PLAN_DONE = ["call", "msg", "na"];        // звонок без ответа — тоже касание
// Один день — всё, что в этот день было в работе, вместе с переносами, и статус именно за него.
// Неделя и месяц — касания, запланированные на эти дни, с итоговым статусом: пропустили в понедельник
// и позвонили во вторник — это одно выполненное касание, а не пропуск и звонок.
function planRows(plan, days, studio, today) {
  const rows = plan.rows.filter(r => !studio || r.s === studio);
  const day = days[0];
  if (days.length > 1) return rows.filter(r => r.d >= day && r.d <= days[days.length - 1]).map(r => ({ ...r, view: r.st }));
  if (day === today) return plan.today === today ? rows.filter(r => r.w).map(r => ({ ...r, view: "work", o: "", c: "" })) : [];
  return rows.flatMap(r => {
    const was = (r.h || []).find(x => x[0] === day);
    if (!was) return [];
    // Итог относится к последнему касанию. Пропустили, а клиент записался сам — запись показываем.
    const own = r.on === day || (was[1] === "skip" && !r.on);
    return [{ ...r, view: was[1], on: day, at: was[2], o: own ? r.o : was[1] === "na" ? "none" : "", c: own ? r.c : "" }];
  });
}
function planSummary(rows) {
  const n = f => rows.filter(f).length;
  return { total: rows.length, call: n(r => r.view === "call"), msg: n(r => r.view === "msg"), na: n(r => r.view === "na"),
           skip: n(r => r.view === "skip"), booked: n(r => PLAN_DONE.includes(r.view) && r.o === "booked"),
           retry: n(r => r.view === "na" && r.w), missed: n(r => r.view === "skip" && r.w),
           why: { new: n(r => r.w === "new"), missed: n(r => r.w === "missed"), retry: n(r => r.w === "retry") } };
}
// known — есть ли что показать: без плана (раздел ведётся с DATA.plan.since) и без журналов на графике разрыв, а не ноль
function planTotals(plan, days, studio) {
  const t = { plan: 0, call: 0, msg: 0, na: 0, skip: 0, unknown: 0, booked: 0 };
  const rows = days.flatMap(d => Object.entries(plan.days[d] || {}));
  for (const [name, r] of rows) if (!studio || name === studio) for (const k of Object.keys(t)) t[k] += r[k] || 0;
  return { ...t, done: t.call + t.msg + t.na, known: rows.length > 0 && !(t.plan && t.unknown === t.plan) };
}
// Внутри группы фильтров — «или», между группами — «и»: «14 д» + «90 д» + «Пропуск».
const planMatch = (r, f) => (!f.type.size || f.type.has(r.t))
  && (!f.status.size || f.status.has(r.view === "na" ? "call" : r.view === "work" ? r.w : r.view))
  && (!f.outcome.size || f.outcome.has(r.o));
// ── расчёт плана: конец ──

function planTiles(plan, days) {
  if (days.length === 1) {
    const s = planSummary(planRows(plan, days, state.studio, DATA.today));
    if (state.period === "today") return [
      tile({ label: "В работу сегодня", value: String(s.total), sub: plural(s.total, "контакт", "контакта", "контактов") }),
      tile({ label: "Новые", value: String(s.why.new), sub: "по списку на сегодня" }),
      tile({ label: "Пропущенные", value: String(s.why.missed), sub: "с начала недели, никто не позвонил и не написал" }),
      tile({ label: "Вчера не дозвонились", value: String(s.why.retry), sub: "вторая и последняя попытка" })];
    return [
      tile({ label: "Было в работе", value: String(s.total), sub: s.booked ? `записались ${s.booked}` : plural(s.total, "контакт", "контакта", "контактов") }),
      tile({ label: "Позвонили", value: String(s.call), sub: s.na ? `ещё ${s.na} не дозвонились${s.retry ? `, на сегодня перенесли ${s.retry}` : ""}` : "поговорили с клиентом" }),
      tile({ label: "Написали", value: String(s.msg) }),
      tile({ label: "Пропустили", value: String(s.skip), sub: s.missed ? `на сегодня перенесли ${s.missed}` : s.skip ? "на сегодня не переносятся" : "" })];
  }
  const t = planTotals(plan, days, state.studio), b = planTotals(plan, prevDays(days), state.studio), label = periodLabel();
  const share = (what, of, better) => ({ now: pct(t[what], t[of]), before: pct(b[what], b[of]), unit: "pp", better, label });
  return [
    tile({ label: "Запланировано", value: String(t.plan), sub: plural(t.plan, "касание", "касания", "касаний") }),
    tile({ label: "Выполнено", key: "--primary", value: fmtPct(pct(t.done, t.plan)),
           sub: t.plan ? `${t.done} из ${t.plan} · позвонили ${t.call + t.na}, написали ${t.msg}` : "", delta: share("done", "plan", "up") }),
    tile({ label: "Записались", value: fmtPct(pct(t.booked, t.done)), sub: t.done ? `${t.booked} из ${t.done} выполненных` : "",
           delta: share("booked", "done", "up") }),
    tile({ label: "Пропуски", key: "--bad", value: fmtPct(pct(t.skip, t.plan)), sub: t.plan ? `${t.skip} из ${t.plan}` : "",
           delta: share("skip", "plan", "down") })];
}

function planChart(plan, days) {
  const card = el("div", { class: "card" });
  const draw = () => {
    const grain = isMonthly(state.period) ? state.planGrain : "day";
    const steps = lkSteps(days, grain).map(x => ({ ...x, t: planTotals(plan, x.days, state.studio) }));
    const val = f => steps.map(x => (x.t.known ? x.t[f] : null));
    card.textContent = "";
    card.append(el("h2", {}, "Выполненные касания и пропуски"),
      el("p", { class: "cap" }, `${state.studio || allLabel()} · ${periodCaption(days)} · по дню, на который касание запланировано`));
    if (isMonthly(state.period)) card.append(el("div", { class: "seg kind", role: "group", "aria-label": "Шаг графика" },
      [["day", "По дням"], ["week", "По неделям"]].map(([id, name]) => el("button", { type: "button",
        "aria-pressed": String(grain === id), onclick: () => { state.planGrain = id; withCharts(draw); } }, name))));
    card.append(chart({ kind: "line", integer: true, labels: steps.map(x => x.label), tipTitle: i => steps[i].title,
      aria: "Выполненные касания и пропуски",
      series: [{ name: "Выполнено", color: "--primary", values: val("done") }, { name: "Пропуски", color: "--bad", values: val("skip") }] }));
  };
  draw();
  return card;
}

function planTable(rows) {
  const tag = ([label, cls]) => el("span", { class: `tag ${cls}` }, label);
  const small = text => (text ? el("div", { class: "plan-sub" }, text) : null);
  const status = r => {
    if (r.view === "work") return { new: "", missed: `пропущен с ${short(r.d)}`, retry: "вчера не дозвонились" }[r.w];
    if (r.view === "skip") return r.w && state.period === "1d" ? "в работе сегодня" : "";
    return [r.on && r.on !== r.d ? short(r.on) : "", r.at, r.view === "na" ? "не дозвонились" : ""].filter(Boolean).join(", ");
  };
  return el("div", { class: "tbl-wrap" }, el("table", { class: "ppl" },
    el("thead", {}, el("tr", {}, ["Дата", "Студия", "Клиент", "Тип касания", "Статус", "Итог"].map(h => el("th", {}, h)))),
    el("tbody", {}, rows.map(r => el("tr", {},
      el("td", { "data-l": "Дата" }, short(r.d)),
      el("td", { "data-l": "Студия" }, r.s),
      clientCell(r.p, r.n),
      el("td", { "data-l": "Тип касания" }, PLAN_TYPES[r.t]),
      el("td", { "data-l": "Статус" }, tag(PLAN_STATUS[r.view]), small(status(r))),
      el("td", { "data-l": "Итог", class: "cmt" }, r.o ? tag(PLAN_OUTCOME[r.o]) : "—",
        small(r.o === "booked" ? `создана ${short(r.b)}` : ""), small(r.c)))))));
}

function planCard(plan, days) {
  const rows = planRows(plan, days, state.studio, DATA.today)
    .sort((a, b) => (b.d < a.d ? -1 : b.d > a.d ? 1 : a.s.localeCompare(b.s)));
  const isToday = state.period === "today", f = state.planFilter;
  const groups = [["type", "Тип касания", Object.entries(PLAN_TYPES)],
    ["status", "Статус", isToday ? [["new", "Новые"], ["missed", "Пропущенные"], ["retry", "Не дозвонились"]]
                                 : [["call", "Позвонили"], ["msg", "Написали"], ["skip", "Пропуск"]]],
    ...(isToday ? [] : [["outcome", "Итог", [["booked", "Запись"], ["ans", "Ответ"], ["none", "Нет ответа"]]]])];
  // Фильтры чужого вида (статусы вчерашнего дня на «Сегодня») молча спрятали бы строки
  for (const k of Object.keys(f)) {
    const known = (groups.find(g => g[0] === k) || [0, 0, []])[2].map(([id]) => id);
    [...f[k]].forEach(id => { if (!known.includes(id)) f[k].delete(id); });
  }
  let shown = rows;
  const card = el("div", { class: "card people" });
  const search = el("input", { class: "search", type: "search", placeholder: "Телефон, имя, ответ",
                               value: state.query, "aria-label": "Поиск по таблице" });
  const chips = el("div", { class: "plan-filters" }), body = el("div", {});
  card.append(el("div", { class: "card-head" }, el("h2", {}, isToday ? "Кому позвонить или написать сегодня" : "Касания"),
      dlButton(`план-коммуникаций-${days[0]}${days.length > 1 ? `-${days[days.length - 1]}` : ""}.csv`, () => planTable(shown))),
    el("p", { class: "cap" }, `${state.studio || allLabel()} · ${periodCaption(days)}`),
    el("div", { class: "tools" }, chips, search), body);
  const draw = (limit = PAGE) => {
    const q = state.query.trim().toLowerCase();
    const found = q ? rows.filter(r => `${r.p} ${r.n} ${r.c || ""}`.toLowerCase().includes(q)) : rows;
    chips.textContent = "";
    groups.forEach(([key, label, items]) => chips.append(el("div", { class: "chips", role: "group", "aria-label": label },
      items.map(([id, name]) => {
        // Счётчик — сколько останется с этим фильтром при выбранных в соседних группах
        const n = found.filter(r => planMatch(r, { ...f, [key]: new Set([id]) })).length;
        return el("button", { type: "button", "aria-pressed": String(f[key].has(id)),
          onclick: () => { f[key].has(id) ? f[key].delete(id) : f[key].add(id); draw(); } }, name, el("span", { class: "n" }, String(n)));
      }))));
    shown = found.filter(r => planMatch(r, f));
    body.textContent = "";
    if (!shown.length) {
      body.append(el("div", { class: "empty-box" }, emptyPeopleText(rows.length, days[0] < (DATA.lists_from || "") && plan.since < DATA.lists_from,
        isToday ? "На сегодня никого нет" : days[days.length - 1] < plan.since ? `План ведётся с ${short(plan.since)}` : "За этот период касаний нет")));
      return;
    }
    body.append(planTable(shown.slice(0, limit)));
    if (shown.length > limit) body.append(el("button", { class: "more", type: "button", onclick: () => draw(limit + PAGE) },
      `Показать ещё (${shown.length - limit})`));
  };
  search.addEventListener("input", () => { state.query = search.value; draw(); });
  draw();
  return card;
}

function viewPlan(root) {
  const plan = planData(), days = periodDays();
  const warn = [];
  if (plan.today !== DATA.today) warn.push(`План сегодня не обновился: последние данные — на ${longDay(plan.today)}.`);
  else if (!plan.list_ready) warn.push("Список Power BI на сегодня ещё не пришёл — пока видны только переносы с прошлых дней.");
  const blind = days.filter(d => Object.values(plan.days[d] || {}).some(r => r.unknown));
  if (blind.length) warn.push(`За ${blind.map(short).join(", ")} нет журнала звонков или переписок — были ли касания, проверить нельзя.`);
  if (state.period === "today" && plan.primary_warnings?.length)
    warn.push("Список первичных неполный. Не удалось проверить " + plan.primary_warnings.map(x =>
      ({calls:"звонки", messages:"переписки", history:"историю записей"})[x] || "источники").join(", ") + ".");
  if (days[0] < plan.since && state.period !== "today") warn.push("План ведётся с " + longDay(plan.since) + ".");
  if (warn.length) root.append(el("div", { class: "note-box" }, warn.join(" ")));
  // Старые месяцы могут содержать только итоги без персональных строк.
  const available = plan.rows.filter(r => r.d >= days[0] && r.d <= days.at(-1)).length;
  if (typeof mountCommunicationPlan === "function" && available === planTotals(plan, days, "").plan) {
    const host = el("div", {});
    root.append(host);
    try {
      mountCommunicationPlan(host, plan, days, prevDays(days), DATA.today, state.studio,
        DATA.studios, state.period, setStudio);
      return;
    } catch (error) {
      host.remove();
      console.warn("План показан в прежнем виде", error.name);
    }
  }
  root.append(el("div", { class: "tiles" }, planTiles(plan, days)));
  if (days.length > 1) root.append(planChart(plan, days));
  root.append(planCard(plan, days), el("div", { class: "note-box" },
    "Клиенты — из отчёта Power BI «Клиентский сервис»: 3 дня после первого визита, 14 и 90 дней — если визитов от трёх; ",
    "без будущей записи и без категорий «Не звонить клиенту», «Сотрудник», «Блогер». Студия — та, где был последний визит. ",
    "Звонки сверяются с Мегафоном, сообщения — с wahelp. Пропущенные остаются в работе до конца недели; кому звонили и не ",
    "дозвонились — ещё один день. «Запись» — новая запись в любой студии сети в течение 7 дней после касания. ",
    "Не видно сообщений в Telegram, если у клиента там нет номера, и звонков с личных телефонов."));
}

// ── Каркас ─────────────────────────────────────────────────────────────────
// when — раздел есть не у всех: «Личный кабинет» — только когда в данных есть кабинет (у FaceRoom).
const INSTAGRAM_STORAGE = "metod-cs-instagram-v1";
const FUNNEL_FIELDS = [["contacts", "Обращения"], ["leads", "Лиды"], ["bookings", "Записи"]];
const FUNNEL_REASONS = [
  ["pending", "В работе"], ["schedule", "Не подошло время"], ["price", "Не устроила цена"],
  ["thinking", "Клиент взял время подумать"],
  ["customerSilent", "Клиент перестал отвечать"], ["teamSilent", "Администратор не вернулся к диалогу"],
  ["declined", "Другая причина отказа"], ["unknown", "Причина неизвестна после проверки"],
];
let funnelRange = null;
const funnelDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const funnelRangeValid = ({ from, to }) => funnelDate(from) && funnelDate(to) && from <= to;
const funnelOverlap = (a, b) => a.from <= b.to && b.from <= a.to;
const funnelSameRange = (a, b) => a.from === b.from && a.to === b.to;
const funnelRangeLabel = ({ from, to }) => from === to ? from : `${from} — ${to}`;

function instagramFigures(input) {
  const counts = Object.fromEntries(FUNNEL_FIELDS.map(([key]) => [key, input[key] ?? null]));
  const reasons = Object.fromEntries(FUNNEL_REASONS.map(([key]) => [key, input.reasons?.[key] ?? 0]));
  const stages = Object.values(counts).filter(n => n !== null);
  if (!stages.length) throw new Error("Укажите хотя бы один показатель.");
  if ([...stages, ...Object.values(reasons)].some(n => !Number.isSafeInteger(n) || n < 0 || n > 10000000)) {
    throw new Error("Укажите целые числа от 0 до 10 000 000.");
  }
  if (stages.some((n, i) => i > 0 && n > stages[i - 1])) {
    throw new Error("Число записей ≤ лидов, число лидов ≤ обращений.");
  }
  const classified = sum(Object.values(reasons));
  if (classified && (counts.leads === null || counts.bookings === null || classified > counts.leads - counts.bookings)) {
    throw new Error("Укажите лиды и записи. Сумма причин не должна превышать число лидов без записи.");
  }
  return { ...counts, reasons };
}

function mergeInstagram(base, changes) {
  const next = [...base];
  for (const { from, to, figures } of changes) {
    const entry = { from, to, figures: instagramFigures(figures) };
    if (!funnelRangeValid(entry)) throw new Error("Проверьте даты периода.");
    if (next.some(other => funnelOverlap(entry, other) && !funnelSameRange(entry, other))) {
      throw new Error("Периоды пересекаются. Выберите сохранённый период целиком или задайте другие даты.");
    }
    const index = next.findIndex(other => funnelSameRange(entry, other));
    if (index < 0) next.push(entry);
    else next[index] = entry;
  }
  return next.sort((a, b) => a.from.localeCompare(b.from));
}

function instagramEntries() {
  return mergeInstagram([], JSON.parse(localStorage.getItem(INSTAGRAM_STORAGE) || "[]"));
}

function funnelSum(rows, key) {
  const values = rows.map(r => r[key]).filter(n => n !== null);
  return values.length ? sum(values) : null;
}

function funnelRate(rows, outcome, base) {
  const paired = rows.filter(r => r[outcome] !== null && r[base] !== null);
  return fmtPct(pct(funnelSum(paired, outcome), funnelSum(paired, base)));
}

function funnelInstagram(days, range, entries) {
  const onlineDays = new Set();
  const rows = [];
  for (const day of days) {
    for (const [studio, data] of Object.entries(DATA.conversion.instagram?.[day]?.studios || {})) {
      if (state.studio && studio !== state.studio) continue;
      try {
        rows.push(instagramFigures(data));
        onlineDays.add(day);
      } catch { /* An incomplete collector row supplies no figures for this studio. */ }
    }
  }
  const covered = new Set(onlineDays);
  const manual = [];
  let partial = false, overlap = false;
  for (const entry of entries.filter(item => funnelOverlap(item, range))) {
    if (entry.from < range.from || entry.to > range.to) { partial = true; continue; }
    const entryDays = days.filter(day => entry.from <= day && day <= entry.to);
    if (entryDays.some(day => onlineDays.has(day))) { overlap = true; continue; }
    rows.push(entry.figures);
    manual.push(entry);
    entryDays.forEach(day => covered.add(day));
  }
  return { rows, onlineDays, covered, manual, partial, overlap };
}

function funnelInputs(range, entries, refresh) {
  const editor = el("details", { class: "card funnel-editor" }, el("summary", {}, "Внести итоги Instagram Direct"));
  const form = el("form", { class: "funnel-form" });
  const status = el("p", { class: "funnel-note", role: "status" });
  const setStatus = (message, error = false) => {
    status.textContent = message;
    status.classList.toggle("funnel-error", error);
  };
  const field = (label, attrs) => {
    const input = el("input", attrs);
    return [el("label", {}, label, input), input];
  };
  const date = label => field(label, { type: "date", required: true });
  const count = label => field(label, { type: "number", min: 0, max: 10000000, step: 1, inputmode: "numeric" });
  const [fromLabel, from] = date("С");
  const [toLabel, to] = date("По");
  const metrics = FUNNEL_FIELDS.map(([, label]) => count(label));
  const reasons = FUNNEL_REASONS.map(([, label]) => count(label));
  const saved = el("select", { "aria-label": "Сохранённые в браузере итоги" },
    el("option", { value: "" }, "Сохранённые итоги"),
    [...entries].reverse().map(entry => el("option", { value: entry.from }, funnelRangeLabel(entry))));
  function fill(entry) {
    from.value = entry.from;
    to.value = entry.to;
    metrics.forEach(([, input], i) => { input.value = entry.figures?.[FUNNEL_FIELDS[i][0]] ?? ""; });
    reasons.forEach(([, input], i) => { input.value = entry.figures?.reasons?.[FUNNEL_REASONS[i][0]] || ""; });
    saved.value = entry.figures ? entry.from : "";
  }
  fill(entries.find(entry => funnelSameRange(entry, range)) || range);
  saved.addEventListener("change", () => {
    fill(entries.find(entry => entry.from === saved.value) || range);
    setStatus("");
  });
  const read = ([, input]) => input.value === "" ? null : input.valueAsNumber;
  function saveEntries(next, message, viewRange = range) {
    localStorage.setItem(INSTAGRAM_STORAGE, JSON.stringify(next));
    funnelRange = viewRange;
    refresh();
    const current = $(".funnel-editor");
    current.open = true;
    current.querySelector('[role="status"]').textContent = message;
  }
  form.addEventListener("submit", event => {
    event.preventDefault();
    const figures = Object.fromEntries(FUNNEL_FIELDS.map(([key], i) => [key, read(metrics[i])]));
    figures.reasons = Object.fromEntries(FUNNEL_REASONS.map(([key], i) => [key, read(reasons[i])]));
    const entry = { from: from.value, to: to.value, figures };
    try { saveEntries(mergeInstagram(instagramEntries(), [entry]), "Итоги Instagram сохранены в этом браузере.", entry); }
    catch (error) { setStatus(error.message, true); }
  });
  const download = el("button", { class: "icon-btn", type: "button", disabled: !entries.length }, "Скачать итоги Instagram");
  download.addEventListener("click", () => {
    const periods = entries.map(({ from, to, figures }) => ({ from, to, channels: { instagram: figures } }));
    const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, periods }, null, 2)], { type: "application/json" }));
    el("a", { href: url, download: "metod-iki-instagram.json" }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const file = el("input", { type: "file", accept: ".json,application/json" });
  file.addEventListener("change", async () => {
    try {
      const source = file.files[0];
      if (!source) return;
      if (source.size > 2000000) throw new Error("Файл слишком большой.");
      const backup = JSON.parse(await source.text());
      if (backup.version !== 1 || !Array.isArray(backup.periods)) throw new Error("Выберите резервную копию воронки.");
      const incoming = backup.periods.filter(item => item?.channels?.instagram)
        .map(({ from, to, channels }) => ({ from, to, figures: channels.instagram }));
      if (!incoming.length) throw new Error("В файле нет итогов Instagram.");
      const current = instagramEntries();
      const next = mergeInstagram(current, incoming);
      if (incoming.some(item => current.some(other => funnelSameRange(item, other))) &&
          !window.confirm("Заменить итоги Instagram за совпадающие периоды?")) return;
      saveEntries(next, `Импортировано периодов Instagram: ${incoming.length}.`, incoming.at(-1));
    } catch (error) { setStatus(error.message, true); }
    finally { file.value = ""; }
  });
  form.append(
    el("div", { class: "filters funnel-fields" }, fromLabel, toLabel, saved),
    el("div", { class: "funnel-fields" }, metrics.map(([label]) => label)),
    el("details", { class: "funnel-reason-inputs" }, el("summary", {}, "Причины незаписи"),
      el("div", { class: "funnel-fields" }, reasons.map(([label]) => label))),
    el("button", { class: "icon-btn funnel-submit", type: "submit" }, "Сохранить итоги"),
  );
  editor.append(el("p", { class: "funnel-note" },
    "Ручной ввод сохраняется в этом браузере. Пустое поле означает, что показатель неизвестен. Если обращений не было, введите 0."),
    form, el("div", { class: "funnel-fields funnel-backup" }, download, el("label", {}, "Импортировать итоги Instagram", file)), status);
  return editor;
}

const outcomeLabels = new Map(FUNNEL_REASONS);

// Use a recorded outcome first. For older payloads recognise only explicit
// outcome statements. A question about price or available times is not a refusal.
function leadOutcome(row) {
  if (row.outcomes?.size) {
    const [key] = row.outcomes;
    return row.outcomes.size === 1 && outcomeLabels.has(key) ? key : null;
  }
  const found = new Set();
  for (const note of row.notes.filter(n => typeof n === "string")) {
    const text = note.toLowerCase().replace(/^разговор\s+\d+:\d+\s*[—–-]\s*/u, "").trim()
      .replace(/^[«"]|[.!»"]+$/gu, "").trim();
    if (/^(?:сравнивал[аи]? с другой клиникой,\s*)?(?:обещал[аи]? подумать|попросил[аи]? время подумать|я подумаю)$/u.test(text)) found.add("thinking");
    if (/^(?:не (?:устроила|подошла) (?:цена|стоимость)|отказ(?:ался|алась)? из-за (?:цены|стоимости))$/u.test(text)) found.add("price");
    if (/^(?:не подошло (?:предложенное )?время|не подошла (?:предложенная )?дата)$/u.test(text)) found.add("schedule");
  }
  return found.size === 1 ? [...found][0] : null;
}

function unbookedChannel(key, days, rows) {
  const counts = Object.fromEntries(FUNNEL_REASONS.map(([reason]) => [reason, 0]));
  const paired = rows.filter(r => r.leads != null && r.bookings != null);
  const leads = funnelSum(paired, "leads");
  const total = leads === null ? null : leads - funnelSum(paired, "bookings");
  const cases = [];
  if (key === "instagram") {
    for (const r of paired) {
      for (const [reason] of FUNNEL_REASONS) counts[reason] += r.reasons[reason] || 0;
    }
  } else {
    const groups = new Map();
    for (const row of peopleRows(key, days).rows) {
      if (!row.tags.has("unbooked")) continue;
      const id = JSON.stringify([row.day, row.studio]);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(row);
    }
    for (const group of groups.values()) {
      const { day, studio } = group[0];
      const snapshot = DATA.conversion[key][day].studios[studio];
      // When people and totals disagree, keep the aggregate and avoid assigning
      // an outcome from an unidentified subset of that day's list.
      if (group.length > snapshot.clients - snapshot.booked) continue;
      for (const row of group) {
        const reason = leadOutcome(row);
        if (reason) counts[reason]++;
        cases.push({ row, reason });
      }
    }
  }
  return { key, leads, total, counts, cases, unreviewed: total === null ? null : total - sum(Object.values(counts)) };
}

function unbookedDetails(channel, title) {
  const details = el("details", { class: "funnel-cases" },
    el("summary", {}, `${title} · обращения для разбора (${channel.cases.length})`));
  let built = false;
  details.addEventListener("toggle", () => {
    if (!details.open || built) return;
    built = true;
    const list = el("ol", {});
    for (const { row, reason } of channel.cases) {
      const signal = row.tags.has("nocallback") ? "Есть пропущенный звонок без обратного звонка"
        : row.tags.has("unanswered") ? "Есть сообщение без ответа администратора" : null;
      list.append(el("li", {},
        el("div", { class: "funnel-case-head" }, el("strong", {}, row.name || "Клиент"), el("time", { datetime: row.day }, row.day.split("-").reverse().join("."))),
        el("div", {}, reason ? outcomeLabels.get(reason) : "Причина не указана"),
        row.notes.length ? row.notes.map(noteNode) : el("div", { class: "cm" }, "Комментария к обращению нет."),
        signal ? el("div", { class: "funnel-note" }, signal) : null,
        externalPhoneLink(channel.key, row.phone)));
    }
    details.append(list);
  });
  return details;
}

function unbookedReport(channels, days) {
  const reports = channels.map(ch => unbookedChannel(ch.key, days, ch.rows));
  const known = reports.filter(r => r.total !== null);
  const card = el("section", { class: "card funnel-card funnel-loss" },
    el("h2", { class: "section-title" }, "Почему лиды не записались"));
  if (!known.length) {
    card.append(el("p", { class: "funnel-note" }, "За выбранный период нет данных о лидах и записях."));
    return card;
  }
  const leads = sum(known.map(r => r.leads)), total = sum(known.map(r => r.total));
  if (!total) {
    card.append(el("p", {}, leads ? "Все лиды с известным исходом записались." : "За дни с данными лидов не было."));
    return card;
  }
  const unreviewed = sum(known.map(r => r.unreviewed));
  card.append(el("p", { class: "funnel-loss-overview" },
    `Без записи · ${total} из ${leads} лидов. Причина или статус указаны у ${total - unreviewed}.`));
  const makeRow = (label, getValue, cls) => el("tr", { class: cls },
    el("th", { scope: "row" }, label), el("td", {}, sum(known.map(getValue))),
    reports.map(r => el("td", {}, r.total === null ? "—" : getValue(r))));
  const rows = FUNNEL_REASONS.filter(([key]) => known.some(r => r.counts[key] > 0))
    .sort(([a], [b]) => sum(known.map(r => r.counts[b] - r.counts[a])))
    .map(([key, label]) => makeRow(label, r => r.counts[key]));
  rows.push(makeRow("Не разобрано", r => r.unreviewed), makeRow("Всего без записи", r => r.total, "total"));
  card.append(table(["Причина или статус", "Всего", ...channels.map(ch => ch.title)], rows));
  for (const [i, report] of reports.entries()) {
    if (report.key === "instagram" || !report.total) continue;
    if (report.cases.length) card.append(unbookedDetails(report, channels[i].title));
    if (report.cases.length < report.total) card.append(el("p", { class: "funnel-note" },
      `${channels[i].title} · по ${report.total - report.cases.length} из ${report.total} лидов без записи доступен только числовой итог.`));
  }
  return card;
}

// ── Воронка «по клиентам» (ТЗ клиники 15.12.2026) ──────────────────────────────
// Данные — DATA.leads (cs_dashboard/leads.py в репозитории ботов): люди, их обращения
// (из списков срезов конверсии) и записи YClients из окна после обращения. Период на
// странице выбирают любой, поэтому людей за него склеивает страница — функции ниже.
// Они без DOM: их проверяет tests/leads-funnel.test.js (node tests/leads-funnel.test.js).
// ── расчёт по клиентам: начало ──
const LEADS_NON_CLIENT = new Set(["non_client", "not_client"]);
// В итоги «по обращениям» (лиды + «Не считали», как в цифрах срезов) не входят не
// клиенты звонков и переносы, найденные по YClients или переписке.
const LEADS_NOT_IN_TOTALS = new Set(["non_client", "rescheduled"]);
const LEAD_GROUPS = [["new", "Новые"], ["existing", "Действующие"], ["unknown", "Статус неизвестен"]];
const leadsData = () => (DATA && DATA.leads) || null;

// Люди за период [from, to] (дни отчётов, оба включительно). У каждого: статус на
// момент первого обращения в периоде, канал первого лида (нет лида — первого
// обращения), записи из окна после его лидов, пришёл ли, впереди ли приём.
function leadsPeople(L, from, to, today) {
  const by = new Map();
  for (const c of L.contacts) {
    if (c.d < from || c.d > to) continue;
    if (!by.has(c.p)) by.set(c.p, []);
    by.get(c.p).push(c);
  }
  const out = [];
  for (const [p, list] of by) {
    // Не клиенты (поставщики, реклама) не «обращались» — ни в числе людей, ни в лидах
    const cs = list.filter(c => !LEADS_NON_CLIENT.has(c.r)).sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    if (!cs.length) continue;
    const person = L.people[p];
    const leads = cs.filter(c => c.l);
    const first = cs[0];
    // Визит, состоявшийся уже после обращения, клиента новым не делает «действующим»
    const status = person.k === "u" || !person.h ? "unknown"
      : person.fv && person.fv < first.at ? "existing" : "new";
    const recs = [...new Set(leads.flatMap(c => c.rec || []))].sort((a, b) => a - b);
    const booked = leads.length > 0 && (recs.length > 0 || leads.some(c => c.b));
    const recList = recs.map(i => L.records[i]);
    out.push({
      p, person, anon: person.k === "u", status, contacts: cs, lead: leads.length > 0,
      channel: (leads[0] || first).ch,
      contactLeft: leads.length ? (leads.some(c => c.ct) ? 1 : 0) : null,
      booked, recs,
      came: booked && recList.some(r => r.a === 1 && !r.x),
      future: booked && recList.some(r => r.f),
      // Лид без записи, у которого ещё не прошли 7 дней: запись может появиться
      windowOpen: leads.length > 0 && !booked && leads.some(c => addDays(c.d, L.window_days || 7) >= today),
    });
  }
  return out.sort((a, b) => (a.contacts[0].at < b.contacts[0].at ? -1 : a.contacts[0].at > b.contacts[0].at ? 1 : 0));
}

// Сводка по людям: выручка и визиты — по разным записям (одна запись — один раз,
// даже если к ней ведут обращения из соседних месяцев).
function leadsTotals(rows, L) {
  const t = { people: rows.length, leads: 0, contactKnown: 0, contactLeft: 0, booked: 0, came: 0, revenue: 0,
              revenueUnknown: 0, records: 0, visits: 0, future: 0, windowOpen: 0, bookedNoRecord: 0 };
  const seen = new Set();
  for (const r of rows) {
    if (r.lead) {
      t.leads++;
      if (r.contactLeft !== null) { t.contactKnown++; t.contactLeft += r.contactLeft; }
    }
    if (r.windowOpen) t.windowOpen++;
    if (!r.booked) continue;
    t.booked++;
    if (r.came) t.came++;
    if (r.future) t.future++;
    if (!r.recs.length) t.bookedNoRecord++;
    for (const i of r.recs) {
      if (seen.has(i)) continue;
      seen.add(i);
      const rec = L.records[i];
      t.records++;
      if (rec.a === 1 && !rec.x) {
        t.visits++;
        if (rec.rev === null || rec.rev === undefined) t.revenueUnknown++;
        else t.revenue += rec.rev;
      }
    }
  }
  return t;
}

// Разбивка по группам в режиме «по обращениям»: каждое обращение — в группе своего
// человека (статус — на его первое обращение в периоде). Только дни со списком людей.
function contactsByGroup(L, from, to, today, channel) {
  const status = new Map(leadsPeople(L, from, to, today).map(r => [r.p, r.status]));
  const g = Object.fromEntries(LEAD_GROUPS.map(([k]) => [k, { contacts: 0, leads: 0, bookings: 0 }]));
  for (const c of L.contacts) {
    if (c.d < from || c.d > to || (channel && c.ch !== channel) || LEADS_NOT_IN_TOTALS.has(c.r)) continue;
    const acc = g[status.get(c.p) || "unknown"];
    acc.contacts++;
    if (c.l) { acc.leads++; if (c.b) acc.bookings++; }
  }
  return g;
}

// Дни, за которые есть список людей: ok — сходится с цифрами среза, partial — восстановлен частично
function leadsCoverage(L, channel, days) {
  const own = (L.days || {})[channel] || {};
  const listed = days.filter(d => own[d]);
  return { listed: listed.length, partial: listed.filter(d => own[d] !== "ok") };
}
// ── расчёт по клиентам: конец ──

const FUNNEL_CHANNELS = [["calls", "Звонки"], ["messages", "Переписки в мессенджерах"], ["instagram", "Instagram Direct"]];
const rub = n => `${n.toLocaleString("ru-RU")}\u00a0₽`;   // без переноса знака на новую строку
const pctOf = (a, b) => fmtPct(pct(a, b));
const endDot = t => (t.endsWith(".") ? t : `${t}.`);
const leadGroupLabel = new Map(LEAD_GROUPS);

function funnelModeBar() {
  const L = leadsData();
  const bar = el("div", { class: "filters funnel-modes" });
  if (L) {
    bar.append(el("div", { class: "seg", role: "group", "aria-label": "Режим" },
      [["contacts", "По обращениям"], ["people", "По клиентам"]].map(([id, label]) =>
        el("button", { type: "button", "aria-pressed": String(state.funnelMode === id),
          onclick: () => { state.funnelMode = id; save(); render(); } }, label))));
  }
  const pick = (label, value, options, set) => {
    const sel = el("select", { "aria-label": label }, options.map(([v, t]) => el("option", { value: v, selected: v === value }, t)));
    sel.addEventListener("change", () => { set(sel.value); save(); render(); });
    return sel;
  };
  bar.append(pick("Канал", state.funnelChannel, [["", "Все каналы"], ...FUNNEL_CHANNELS], v => { state.funnelChannel = v; }));
  if (L) bar.append(pick("Группа клиентов", state.funnelGroup, [["", "Все клиенты"], ...LEAD_GROUPS], v => { state.funnelGroup = v; }));
  return bar;
}

// Режим «по обращениям» с фильтром группы: цифры каналов — из списка обращений
// (дни без списка в такую выборку не входят — это видно в «Дней с данными»).
function funnelGroupRows(channels, range, days) {
  const L = leadsData();
  if (!L || !state.funnelGroup) return;
  for (const ch of channels) {
    if (ch.key === "instagram") { ch.rows = []; ch.covered = 0; continue; }     // у итогов Instagram групп нет
    const g = contactsByGroup(L, range.from, range.to, DATA.today, ch.key)[state.funnelGroup];
    const cov = leadsCoverage(L, ch.key, days);
    ch.covered = cov.listed;
    ch.rows = cov.listed ? [{ contacts: g.contacts, leads: g.leads, bookings: g.bookings }] : [];
  }
}

function funnelGroupsCard(range, days) {
  const L = leadsData();
  if (!L) return null;
  const keys = (state.funnelChannel ? [state.funnelChannel] : ["calls", "messages"]).filter(k => k !== "instagram");
  if (!keys.length) return null;
  const per = keys.map(k => contactsByGroup(L, range.from, range.to, DATA.today, k));
  const row = (label, get, cls) => {
    const v = per.reduce((a, g) => { const x = get(g); return { contacts: a.contacts + x.contacts, leads: a.leads + x.leads, bookings: a.bookings + x.bookings }; },
      { contacts: 0, leads: 0, bookings: 0 });
    return el("tr", { class: cls }, el("th", { scope: "row" }, label), el("td", {}, v.contacts), el("td", {}, v.leads),
      el("td", {}, v.bookings), el("td", {}, pctOf(v.leads, v.contacts)), el("td", {}, pctOf(v.bookings, v.leads)));
  };
  const rows = LEAD_GROUPS.map(([k, label]) => row(label, g => g[k]));
  rows.push(row("Итого", g => LEAD_GROUPS.reduce((a, [k]) => ({ contacts: a.contacts + g[k].contacts,
    leads: a.leads + g[k].leads, bookings: a.bookings + g[k].bookings }), { contacts: 0, leads: 0, bookings: 0 }), "total"));
  const cov = keys.map(k => { const c = leadsCoverage(L, k, days);
    return `${k === "calls" ? "звонки" : "переписки"} — ${c.listed} из ${days.length} дн.` +
      (c.partial.length ? ` (частично: ${c.partial.map(short).join(", ")})` : ""); });
  return el("section", { class: "card funnel-card" },
    el("h2", { class: "section-title" }, "Новые и действующие клиенты"),
    table(["Группа", "Обращения", "Лиды", "Записи", "В лид", "Из лида в запись"], rows),
    el("p", { class: "funnel-note" }, "Группа — по истории визитов в METOD iki на момент первого обращения человека в выбранном " +
      "периоде: действующие — был хотя бы один визит «пришёл», новые — не было; статус неизвестен — нет номера, номер общий " +
      "у нескольких клиентов или YClients не ответил. Обращения — как в разделах «Звонки» и «Переписки» (лиды и «Не считали»)."),
    el("p", { class: "funnel-note" }, `Считается по дням со списком людей: ${endDot(cov.join("; "))} Instagram Direct — итогами, без групп.`));
}

function funnelPeopleCase(r, L) {
  const who = r.anon ? "Без идентификации" : (r.person.nm || "") + (r.person.ph ? ` ${phoneText(r.person.ph)}` : "") || "Клиент";
  const chLabel = { calls: "Звонок", messages: "Переписка" };
  const lines = r.contacts.map(c => el("div", { class: "cm" },
    `${short(c.d)} ${c.at.slice(11, 16)} · ${chLabel[c.ch] || c.ch}${c.src ? ` (${c.src})` : ""} · ` +
    (c.l ? (c.b || (c.rec || []).length ? "лид, запись" : "лид без записи") : `не лид: ${REASONS[c.r] || c.r}`)));
  const recs = r.recs.map(i => {
    const x = L.records[i];
    const state_ = x.x ? "запись удалена" : x.a === 1 ? "пришёл" : x.a === -1 ? "не пришёл" : x.f ? "приём впереди" : "без отметки";
    const rev = x.a === 1 && !x.x ? (x.rev === null || x.rev === undefined ? " · сумма неизвестна" : ` · ${rub(x.rev)}`) : "";
    return el("div", { class: "cm" }, `Запись создана ${short(x.c.slice(0, 10))} → приём ${short(x.v.slice(0, 10))} ${x.v.slice(11, 16)} · ${state_}${rev}`);
  });
  return el("li", {},
    el("div", { class: "funnel-case-head" }, el("strong", {}, who),
      el("span", { class: "funnel-note" }, `${leadGroupLabel.get(r.status)} · ${r.channel === "calls" ? "звонки" : "переписки"}`)),
    lines, recs.length ? recs : null);
}

function phoneText(d) {
  return d.length === 11 && d[0] === "7" ? `+7 ${d.slice(1, 4)} ${d.slice(4, 7)}-${d.slice(7, 9)}-${d.slice(9)}` : `+${d}`;
}

function viewFunnelPeople(root, range, days) {
  const L = leadsData();
  const ycOk = L.yclients === "ok";
  if (state.funnelChannel === "instagram") {
    root.append(el("div", { class: "note-box" }, "По Instagram Direct итоги вносятся вручную, без людей — в воронке по клиентам " +
      "их нет. Цифры Instagram — в режиме «По обращениям»."));
    return;
  }
  const all = leadsPeople(L, range.from, range.to, DATA.today);
  const byChannel = r => !state.funnelChannel || r.channel === state.funnelChannel;
  const byGroup = r => !state.funnelGroup || r.status === state.funnelGroup;
  const rows = all.filter(r => byChannel(r) && byGroup(r));
  const known = rows.filter(r => !r.anon), anon = rows.filter(r => r.anon);
  const t = leadsTotals(known, L), ta = leadsTotals(anon, L);
  const dash = v => (ycOk ? v : "—");
  root.append(el("div", { class: "tiles six" },
    tile({ label: "Обратились", value: String(t.people), sub: anon.length ? `+ ${anon.length} без идентификации` : "разных людей" }),
    tile({ label: "Лиды", value: String(t.leads), sub: ta.leads ? `+ ${ta.leads} без идентификации` : "могли записаться" }),
    tile({ label: "Оставили контакт", value: String(t.contactLeft), sub: `${pctOf(t.contactLeft, t.contactKnown)} лидов` }),
    tile({ label: "Записались", value: String(t.booked), sub: `записей ${t.records}` + (ta.booked ? ` · + ${ta.booked} без идентификации` : "") }),
    tile({ label: "Пришли", value: dash(String(t.came)), sub: ycOk ? `визитов ${t.visits}` + (t.future ? ` · впереди ${t.future}` : "") : "YClients не ответил" }),
    tile({ label: "Выручка", value: dash(rub(t.revenue)), sub: !ycOk ? "YClients не ответил"
      : t.revenueUnknown ? `у ${t.revenueUnknown} визитов сумма неизвестна` : "оплаты по визитам из воронки" })),
    el("div", { class: "tiles" },
      tile({ label: "Из обращения в лид", value: pctOf(t.leads, t.people) }),
      tile({ label: "Из лида в запись", value: pctOf(t.booked, t.leads) }),
      tile({ label: "Из записи в визит", value: ycOk ? pctOf(t.came, t.booked) : "—" }),
      tile({ label: "Оставили контакт", value: pctOf(t.contactLeft, t.contactKnown), sub: "доля лидов" })));

  const head = ["", "Обратились", "Лиды", "Оставили контакт", "Записались", "Пришли", "Выручка", "В лид", "В запись", "В визит"];
  const line = (label, tt, cls) => el("tr", { class: cls }, el("th", { scope: "row" }, label),
    el("td", {}, tt.people), el("td", {}, tt.leads), el("td", {}, tt.contactLeft), el("td", {}, tt.booked),
    el("td", {}, dash(tt.came)), el("td", {}, ycOk ? rub(tt.revenue) : "—"),
    el("td", {}, pctOf(tt.leads, tt.people)), el("td", {}, pctOf(tt.booked, tt.leads)), el("td", {}, ycOk ? pctOf(tt.came, tt.booked) : "—"));
  // По группам — внутри выбранного канала; по каналам — внутри выбранной группы
  const chRows = all.filter(byChannel), grRows = all.filter(byGroup);
  const groupLines = LEAD_GROUPS.map(([k, label]) => line(label, leadsTotals(chRows.filter(r => !r.anon && r.status === k), L)));
  groupLines.push(line("Итого людей", leadsTotals(chRows.filter(r => !r.anon), L), "total"));
  const chAnon = chRows.filter(r => r.anon);
  if (chAnon.length) groupLines.push(line("Без идентификации", leadsTotals(chAnon, L)));
  const channelLines = FUNNEL_CHANNELS.map(([k, label]) => k === "instagram"
    ? el("tr", {}, el("th", { scope: "row" }, label), head.slice(1).map(() => el("td", {}, "—")))
    : line(label, leadsTotals(grRows.filter(r => !r.anon && r.channel === k), L)));
  channelLines.push(line("Итого людей", leadsTotals(grRows.filter(r => !r.anon), L), "total"));

  const cov = ["calls", "messages"].map(k => { const c = leadsCoverage(L, k, days);
    return `${k === "calls" ? "звонки" : "переписки"} — ${c.listed} из ${days.length} дн.` +
      (c.partial.length ? ` (восстановлены частично: ${c.partial.map(short).join(", ")})` : ""); });
  const updated = L.generated_at ? `${short(L.generated_at.slice(0, 10))} в ${L.generated_at.slice(11, 16)}` : "—";
  const notes = [
    `Люди сопоставлены по дням со списком обращений: ${endDot(cov.join("; "))} Instagram Direct — итогами, без людей.`,
    t.windowOpen ? `У ${t.windowOpen} лидов без записи ещё не прошло 7 дней — запись может появиться.` : null,
    t.future ? `У ${t.future} записавшихся приём ещё впереди.` : null,
    t.bookedNoRecord ? `У ${t.bookedNoRecord} записавшихся запись в YClients не найдена (записали другого человека или на другой номер) — в «Пришли» и выручку они не входят.` : null,
    ycOk ? null : "YClients не ответил при последнем обновлении: статус, визиты и выручка неизвестны.",
    `Обновлено ${updated}.`,
  ].filter(Boolean);

  const list = rows.slice(0, 500);
  const details = el("details", { class: "funnel-cases" }, el("summary", {}, `Люди за период (${rows.length})`));
  let built = false;
  details.addEventListener("toggle", () => {
    if (!details.open || built) return;
    built = true;
    details.append(el("ol", {}, list.map(r => funnelPeopleCase(r, L))),
      rows.length > list.length ? el("p", { class: "funnel-note" }, `Показаны первые ${list.length} из ${rows.length}.`) : null);
  });

  root.append(
    el("section", { class: "card funnel-card" }, el("h2", { class: "section-title" }, "Новые и действующие клиенты"),
      table(head.map((h, i) => (i ? h : "Группа")), groupLines)),
    el("section", { class: "card funnel-card" }, el("h2", { class: "section-title" }, "Каналы"),
      table(head.map((h, i) => (i ? h : "Канал")), channelLines),
      el("p", { class: "funnel-note" }, "Канал человека — его первого обращения-лида в периоде (если лида не было — первого обращения).")),
    el("div", { class: "note-box" },
      "Один человек за период — один раз: по клиенту в YClients или его номеру, в том числе номеру, который он написал в " +
      "переписке; без номера — отдельно («без идентификации»), по собеседнику в мессенджере. Группа — по визитам «пришёл» в " +
      "METOD iki до первого обращения в периоде (первый визит уже после обращения — клиент новый). Записались — запись в " +
      "YClients, созданная с дня обращения-лида по 7-й день после (приём может быть позже). Пришли — визит «пришёл»: отмены и " +
      "неявки не считаются. Выручка — оплаты за эти визиты деньгами (за вычетом возвратов) и сертификатами, без скидок; каждая " +
      "запись и операция — один раз."),
    el("section", { class: "card funnel-card" }, notes.map(n => el("p", { class: "funnel-note" }, n)), details));
}

function viewFunnel(root) {
  const preset = periodDays();
  const range = funnelRange || { from: preset[0], to: preset.at(-1) };
  const first = Date.parse(range.from), last = Date.parse(range.to);
  const days = [];
  for (let time = first; time <= last; time += 86400000) days.push(new Date(time).toISOString().slice(0, 10));
  let entries = [], storageError = false;
  try { entries = instagramEntries(); } catch { storageError = true; }
  const instagram = funnelInstagram(days, range, entries);
  const channels = [["calls", "Звонки"], ["messages", "Переписки в мессенджерах"]].map(([key, title]) => {
    const available = days.filter(day => Object.entries(DATA.conversion[key]?.[day]?.studios || {})
      .some(([studio]) => !state.studio || state.studio === studio));
    const totals = available.length ? convTotals(key, available) : null;
    return { key, title, covered: available.length, rows: totals ? [{
      contacts: totals.clients + totals.excluded, leads: totals.clients, bookings: totals.booked,
    }] : [] };
  });
  channels.push({ key: "instagram", title: "Instagram Direct", covered: instagram.covered.size, rows: instagram.rows });
  funnelGroupRows(channels, range, days);
  const shownChannels = state.funnelChannel ? channels.filter(ch => ch.key === state.funnelChannel) : channels;
  const all = shownChannels.flatMap(channel => channel.rows);
  const show = value => value === null ? "—" : value.toLocaleString("ru-RU");
  const display = (rows, key) => show(funnelSum(rows, key));
  const coverage = [
    instagram.covered.size ? `Instagram Direct · данные за ${instagram.covered.size} из ${days.length} дн.` : "За выбранный период данных Instagram Direct нет.",
    instagram.onlineDays.size ? `Из автоматической сводки · ${instagram.onlineDays.size} дн.` : null,
    instagram.manual.length ? `Введено вручную · ${instagram.manual.length} пер.` : null,
    instagram.partial ? "Ручные итоги включаются только целиком. Выберите даты сохранённого периода." : null,
    instagram.overlap ? "Пересекающиеся ручные итоги пропущены, используются автоматические данные за доступные дни." : null,
  ].filter(Boolean).join(" ");
  const filter = el("form", { class: "funnel-fields funnel-range" });
  const from = el("input", { type: "date", value: range.from, required: true });
  const to = el("input", { type: "date", value: range.to, required: true });
  const filterError = el("span", { class: "funnel-error", role: "status" });
  filter.append(el("label", {}, "С", from), el("label", {}, "По", to),
    el("button", { class: "icon-btn", type: "submit" }, "Показать"), filterError);
  filter.addEventListener("submit", event => {
    event.preventDefault();
    const selected = { from: from.value, to: to.value };
    if (!funnelRangeValid(selected)) { filterError.textContent = "Проверьте даты периода."; return; }
    funnelRange = selected;
    render();
  });
  const tableRows = shownChannels.map(({ title, rows, covered }) => el("tr", {},
    el("th", { scope: "row" }, title),
    FUNNEL_FIELDS.map(([key]) => el("td", {}, display(rows, key))),
    el("td", {}, funnelRate(rows, "leads", "contacts")), el("td", {}, funnelRate(rows, "bookings", "leads")),
    el("td", {}, `${covered} из ${days.length}`)));
  root.append(filter, funnelModeBar());
  if (state.funnelMode === "people" && leadsData()) {
    viewFunnelPeople(root, range, days);
    return;
  }
  root.append(
    el("div", { class: "tiles" },
      FUNNEL_FIELDS.map(([key, label]) => tile({ label, value: display(all, key), sub: "По доступным данным" })),
      tile({ label: "Из лида в запись", value: funnelRate(all, "bookings", "leads"), sub: "По данным с двумя показателями" })),
    el("section", { class: "card funnel-card" }, el("h2", { class: "section-title" }, "Каналы"),
      table(["Канал", "Обращения", "Лиды", "Записи", "В лид", "Из лида в запись", "Дней с данными"], tableRows),
      el("p", { class: "funnel-note" }, coverage),
      el("p", { class: "funnel-note" }, "В итогах по каналам один человек может учитываться несколько раз."),
      state.funnelGroup ? el("p", { class: "funnel-note" }, `Группа «${leadGroupLabel.get(state.funnelGroup)}»: цифры каналов — из списка обращений, ` +
        "только по дням, где он есть; Instagram Direct — итогами, без групп.") : null),
    funnelGroupsCard(range, days),
    unbookedReport(shownChannels, days),
    storageError ? el("p", { class: "funnel-error", role: "status" }, "Сохранённые в браузере итоги Instagram недоступны.")
      : funnelInputs(range, entries, render));
}

const TABS = [
  { id: "calls", label: "Звонки", view: viewCalls },
  { id: "messages", label: "Переписки", view: viewMessages },
  { id: "plan", label: "План коммуникаций", view: viewPlan, when: () => !!planData() },
  { id: "funnel", label: "Конверсии", view: viewFunnel, when: () => org().id === "metod" },
  { id: "dynamics", label: "Динамика", view: viewDynamics },
  { id: "reviews", label: "Отзывы", view: viewReviews },
  { id: "admins", label: "Администраторы", view: viewAdmins },
  { id: "lk", label: "Личный кабинет", view: viewLk, when: () => !!lkData() },
  // top — блок над выбором периода, который от периода не зависит
  { id: "clinic_lk", label: "Личный кабинет", view: viewClinicLk, top: clkTop, when: () => !!clk() },
];
const tabsOn = () => TABS.filter(t => !t.when || t.when());

// Студии раздела: общий список, а в «Личном кабинете», «Переписках» и «Отзывах» — ещё и города.
const studiosOf = tab => (tab === "lk" && lkData() ? lkStudios() : hasCities(tab) ? [...ALL.studios, ...cityStudios()] : ALL.studios);
function pickStudio(s) { state.allCities = s === ALL_CITIES; state.studio = state.allCities ? "" : s; }
function setStudio(s) { if (state.tab === "dynamics") dynView.filter = 0; pickStudio(s); save(); render(); window.scrollTo({ top: 0, behavior: "smooth" }); }
// У «Плана коммуникаций» свой период: им пользуются каждый день, и он открывается на «Сегодня».
// Период остальных разделов при этом не сбивается.
function switchTab(id) {
  if ((id === "plan") !== (state.tab === "plan")) [state.period, state.otherPeriod] = [state.otherPeriod, state.period];
  state.tab = id;
}
function save() {
  try { localStorage.setItem("fr-cs-view", JSON.stringify({ tab: state.tab, studio: state.allCities ? ALL_CITIES : state.studio,
    period: state.tab === "plan" ? state.otherPeriod : state.period,
    reviewsKind: state.reviewsKind, dynSlice: state.dynSlice, funnelMode: state.funnelMode,
    funnelChannel: state.funnelChannel, funnelGroup: state.funnelGroup })); }
  catch (e) { /* не страшно */ }
}
function restore() {
  try {
    const v = JSON.parse(localStorage.getItem("fr-cs-view") || "{}");
    if (PERIODS.some(p => p.id === v.period) || dataMonths().includes(monthOf(v.period))) state.period = v.period;
    if (tabsOn().some(t => t.id === v.tab)) switchTab(v.tab);
    if (studiosOf(state.tab).includes(v.studio) || (v.studio === ALL_CITIES && hasCities(state.tab))) pickStudio(v.studio);
    if (v.reviewsKind === "chat" || v.reviewsKind === "public" || v.reviewsKind === "all"
        || (v.reviewsKind === "lk" && lkData())) state.reviewsKind = v.reviewsKind;
    for (const [ch] of DYN_CH) {
      if (DYN_SLICES.some(([id]) => id === (v.dynSlice || {})[ch])) state.dynSlice[ch] = v.dynSlice[ch];
    }
    if (v.funnelMode === "people" || v.funnelMode === "contacts") state.funnelMode = v.funnelMode;
    if (["", "calls", "messages", "instagram"].includes(v.funnelChannel)) state.funnelChannel = v.funnelChannel;
    if (["", "new", "existing", "unknown"].includes(v.funnelGroup)) state.funnelGroup = v.funnelGroup;
  } catch (e) { /* по умолчанию */ }
}

function renderFilters() {
  const f = $("#filters");
  f.textContent = "";
  const lk = state.tab === "lk" && lkData();
  const cities = lk ? lkRegions() : hasCities(state.tab) ? cityStudios() : [];
  const option = s => el("option", { value: s, selected: s === state.studio }, s);
  const sel = el("select", { "aria-label": "Студия" },
    el("option", { value: "" }, lk ? lkAllLabel() : networkLabel()),
    ALL.studios.map(option),
    cities.length ? el("optgroup", { label: "Другие города" },
      lk || cities.length < 2 ? null : el("option", { value: ALL_CITIES, selected: state.allCities }, "Все города"),
      cities.map(option)) : null);
  sel.addEventListener("change", () => setStudio(sel.value));
  if (state.tab === "dynamics" && org().id === "faceroom" && state.studio)
    f.append(lkButton("← Вся сеть", () => setStudio(""), "lk-soft"));
  if (ALL.studios.length > 1) f.append(sel);     // у клиники одна «студия» — выбирать нечего
  f.append(el("div", { class: "seg", role: "group", "aria-label": "Период" },
    periodsOf(state.tab).map(p => el("button", { type: "button", "aria-pressed": String(p.id === state.period && !(state.tab === "funnel" && funnelRange)),
      onclick: () => { state.period = p.id; if (state.tab === "funnel") funnelRange = null; save(); render(); } }, p.label))));
  // Отдельным списком, а не шестой кнопкой: на телефоне ряд периодов листается
  // вбок, и кнопка в его конце пряталась бы за краем экрана.
  const cur = state.tab === "funnel" && funnelRange ? null : monthOf(state.period);
  const month = el("select", { class: `month${cur ? " on" : ""}`, "aria-label": "Месяц" },
    el("option", { value: "", disabled: true, selected: !cur }, "Выбрать месяц"),
    dataMonths().map(m => el("option", { value: m, selected: m === cur }, monthLabel(m))));
  month.addEventListener("change", () => { state.period = `m:${month.value}`; if (state.tab === "funnel") funnelRange = null; save(); render(); });
  f.append(month);
}

function renderTabs() {
  const t = $("#tabs");
  t.textContent = "";
  tabsOn().forEach(tab => t.append(el("button", { class: "tab", role: "tab", type: "button",
    "aria-selected": String(tab.id === state.tab),
    onclick: () => { switchTab(tab.id); save(); render(); } }, tab.label)));
}

function renderContent() {
  charts = [];
  const root = $("#content"), tab = tabsOn().find(t => t.id === state.tab) || TABS[0], top = $("#tab-top");
  root.textContent = "";
  // при смене периода этот блок остаётся как был: раскрытые в нём списки не схлопываются
  if (top && !tab.top) top.remove();
  if (!top && tab.top) $("#filters").before(el("div", { id: "tab-top" }, tab.top()));
  tab.view(root);
  charts.forEach(f => f());
}

function render() {
  DATA = ALL;
  if (!tabsOn().some(t => t.id === state.tab)) switchTab(tabsOn()[0].id);   // раздела нет в этих данных
  // Выбран город, а раздел уже другой — там городов нет
  if (state.studio ? !studiosOf(state.tab).includes(state.studio) : state.allCities && !hasCities(state.tab)) { pickStudio(""); save(); }
  DATA = scopeData();
  renderTabs(); renderFilters(); renderContent();
}

// ── «Доработки»: таблица отметок «не ошибка» (DATA.doworks, см. noteColumn
// выше) — не вкладка, а всплывающая панель по кнопке-пчеле в шапке: это
// служебный, не основной сценарий страницы. «Выполнено» шлёт action=resolve
// на DOWORKS_URL; на успехе запись убирается из DATA.doworks и перерисовкой
// панели — чтобы не копить разобранное вечно (со следующей сборки отчёта она
// и для остальных управляющих пропадёт из payload, см. split_doworks).
// С 15.12.2026 (просьба заказчицы: «пчела должна убирать решённые ошибки из
// списка, отмечать их галочками») отметки, которые «Пчёлка» разобрала до конца,
// в открытых не показываются: они в DATA.doworks_done и видны по кнопке
// «Разобрано ✓» — с итогом разбора. У открытых — пометка, чего они ждут (r.pchelka).
const DOWORKS_CH = [["calls", "Звонок"], ["messages", "Переписка"]];
function doworksStatus(info) {
  if (!info || !info.label) return null;
  return el("div", { class: "doworks-status" }, info.label,
    info.note ? el("span", { class: "doworks-why" }, info.note) : null,
    info.at ? el("span", { class: "doworks-at" }, short(info.at)) : null);
}
function doworksResolveAction(r, onRemoved) {
  const btn = el("button", { class: "note-flag", type: "button", title: "Отметить выполненным",
                             "aria-label": "Отметить выполненным" }, "✓");
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      const resp = await fetch(DOWORKS_URL, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...doworksAuth(), action: "resolve", id: r.id, day: r.marked_at.slice(0, 10) }) });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || data.status !== "ok") throw new Error(data.message || `Ошибка ${resp.status}`);
      // Короткая зелёная пауза перед исчезновением — иначе непонятно, сработал
      // ли клик (строка пропадала бы мгновенно и незаметно).
      btn.classList.add("note-flag-done");
      btn.title = "Выполнено";
      setTimeout(onRemoved, 700);
    } catch (e) {
      btn.disabled = false;
      btn.title = e.message || "Не получилось, попробуйте ещё раз";
    }
  };
  return btn;
}
function doworksPanel() {
  const selCh = new Set();
  let view = "open";                                   // open — ждут; done — разобрано ✓
  const close = () => overlay.remove();
  const onEsc = e => { if (e.key === "Escape") { close(); document.removeEventListener("keydown", onEsc); } };

  const views = el("div", { class: "seg", role: "group", "aria-label": "Какие отметки" });
  const chips = el("div", { class: "chips", role: "group", "aria-label": "Канал" });
  const cap = el("p", { class: "cap" });
  const body = el("div", {});
  const overlay = el("div", { class: "modal-overlay", onclick: e => { if (e.target === overlay) close(); } },
    el("div", { class: "modal modal-wide doworks-modal" },
      el("div", { class: "modal-head" }, el("h2", {}, "Доработки"),
        el("button", { class: "icon-btn", type: "button", "aria-label": "Закрыть", onclick: close }, "✕")),
      cap,
      el("div", { class: "tools" }, views, chips),
      el("div", { class: "modal-body" }, body)));

  const draw = () => {
    const open = ALL.doworks || [], done = ALL.doworks_done || [];
    const items = view === "done" ? done : open;
    cap.textContent = view === "done"
      ? "Разобранные отметки: «Пчёлка» нашла причину и исправила, проверила, что бот прав, или разбор закрыли вручную. Итог — в правой колонке."
      : `Замечания, отмеченные ${org().doworks_by} как «не ошибка», которые ещё не разобраны до конца: что с каждой — в правой колонке. «Выполнено» — когда разобрались, уйдёт из списка.`;
    views.textContent = "";
    [["open", "Ждут", open.length], ["done", "Разобрано ✓", done.length]].forEach(([id, lab, n]) => {
      views.append(el("button", { type: "button", "aria-pressed": String(view === id),
        onclick: () => { view = id; selCh.clear(); draw(); } }, `${lab} · ${n}`));
    });
    chips.textContent = "";
    DOWORKS_CH.forEach(([id, lab]) => {
      const n = items.filter(r => r.source.channel === id).length;
      if (!n) return;
      chips.append(el("button", { type: "button", "aria-pressed": String(selCh.has(id)),
        onclick: () => { selCh.has(id) ? selCh.delete(id) : selCh.add(id); draw(); } }, lab, el("span", { class: "n" }, String(n))));
    });
    const shown = items.filter(r => !selCh.size || selCh.has(r.source.channel));
    body.textContent = "";
    if (!shown.length) {
      body.append(el("div", { class: "empty-box" }, items.length ? "Ничего не нашлось"
        : view === "done" ? "Разобранных отметок пока нет" : "Всё разобрано — открытых отметок нет"));
      return;
    }
    const last = view === "done" ? "Итог разбора" : "Что с ней";
    body.append(el("div", { class: "tbl-wrap" }, el("table", { class: "ppl" },
      el("thead", {}, el("tr", {}, ["Дата", "Студия", "Канал", "Клиент", "Что было / комментарий", "Отметил", last,
        ...(view === "done" ? [] : [""])].map(h => el("th", {}, h)))),
      el("tbody", {}, shown.map(r => el("tr", {},
        el("td", { "data-l": "Дата" }, short(r.source.day)),
        el("td", { "data-l": "Студия" }, r.source.studio),
        el("td", { "data-l": "Канал" }, r.source.channel === "calls" ? "Звонок" : "Переписка"),
        el("td", { "data-l": "Клиент", class: "who" },
          externalPhoneLink(r.source.channel, r.source.phone) || r.source.name || "без номера"),
        el("td", { "data-l": "Что было / комментарий", class: "cmt" },
          r.source.note ? el("div", { class: "doworks-orig" }, `«${r.source.note}»`) : null,
          el("div", { class: "doworks-comment" }, r.comment)),
        el("td", { "data-l": "Отметил" }, `${r.manager} · ${short(r.marked_at)}`),
        el("td", { "data-l": last, class: "cmt" }, doworksStatus(view === "done" ? r.done : r.pchelka)),
        view === "done" ? null : el("td", { "data-l": "", class: "note-col" }, doworksResolveAction(r, () => {
          const idx = ALL.doworks.indexOf(r);
          if (idx >= 0) ALL.doworks.splice(idx, 1);
          // Закрытая вручную — сразу в «Разобрано», как будет и после следующей сборки
          ALL.doworks_done = [{ ...r, done: { by: "manager", label: "✓ отмечено выполненным", note: "",
                                               at: new Date().toISOString().slice(0, 10) } }, ...(ALL.doworks_done || [])];
          renderDoworksButton();
          draw();
        }))))))));
  };
  draw();
  document.body.append(overlay);
  document.addEventListener("keydown", onEsc);
}
function renderDoworksButton() {
  const btn = $("#doworks-btn");
  const n = (ALL.doworks || []).length;
  btn.hidden = !org().doworks;                   // есть ли «Пчёлка» — решают данные (payload.org.doworks)
  if (btn.hidden) return;
  btn.title = n ? `Доработки (${n})` : "Доработки";
  btn.onclick = doworksPanel;
}

function start() {
  restore();
  const gen = new Date(DATA.generated_at);
  $("#updated").textContent = `Данные по ${longDay(yesterday())}\nобновлено ${gen.toLocaleString("ru-RU", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}`;
  renderDoworksButton();
  render();
  let t = 0;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => charts.forEach(f => f()), 150); });
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  if (mq.addEventListener) mq.addEventListener("change", () => charts.forEach(f => f()));
}

// ── Тема ───────────────────────────────────────────────────────────────────
function applyTheme(t) {
  if (t) document.documentElement.setAttribute("data-theme", t);
  else document.documentElement.removeAttribute("data-theme");
  if (DATA) charts.forEach(f => f());
}
(function initTheme() {
  let t = null;
  try { t = localStorage.getItem("fr-cs-theme"); } catch (e) { /* нет хранилища */ }
  applyTheme(t);
  const btn = $("#theme");
  btn.addEventListener("click", () => {
    const dark = document.documentElement.getAttribute("data-theme") === "dark"
      || (!document.documentElement.getAttribute("data-theme") && matchMedia("(prefers-color-scheme: dark)").matches);
    const next = dark ? "light" : "dark";
    try { localStorage.setItem("fr-cs-theme", next); } catch (e) { /* не страшно */ }
    applyTheme(next);
  });
})();

// ── Вход ───────────────────────────────────────────────────────────────────
$("#enter").addEventListener("click", () => enter($("#pwd").value));
$("#pwd").addEventListener("keydown", e => { if (e.key === "Enter") enter($("#pwd").value); });
$("#logout").addEventListener("click", () => {
  try { sessionStorage.removeItem("fr-cs"); } catch (e) { /* ничего */ }
  location.reload();
});
(function autoEnter() {
  let saved = null;
  try { saved = sessionStorage.getItem("fr-cs"); } catch (e) { /* ничего */ }
  if (saved) { $("#pwd").value = saved; enter(saved); }
})();
