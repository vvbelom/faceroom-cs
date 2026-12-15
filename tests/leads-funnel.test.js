// Расчёт воронки клиники «по клиентам» (site/app.js, блок «расчёт по клиентам») —
// случаи из ТЗ METOD iki от 15.12.2026, раздел «Как проверить расчёт».
// Запуск: node tests/leads-funnel.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const src = fs.readFileSync(path.join(__dirname, "..", "site", "app.js"), "utf8").replace(/\r\n/g, "\n");
const take = re => { const m = src.match(re); assert(m, `нет в app.js: ${re}`); return m[0]; };
const block = src.slice(src.indexOf("// ── расчёт по клиентам: начало ──"), src.indexOf("// ── расчёт по клиентам: конец ──"));
assert(block.length > 100, "блок расчёта не найден");
const helpers = [
  take(/const parseDay = .*\n/), take(/const iso = .*\n/), take(/const addDays = .*\n/),
  take(/const pct = .*\n/), take(/const fmtPct = .*\n/),
].join("");
// eslint-disable-next-line no-new-func
const api = new Function("DATA", `${helpers}\n${block}\nreturn { leadsPeople, leadsTotals, contactsByGroup, leadsCoverage, pct, fmtPct };`)({});
const { leadsPeople, leadsTotals, contactsByGroup, leadsCoverage, pct, fmtPct } = api;

const TODAY = "2026-12-16";
let failed = 0;
function check(name, fn) {
  try { fn(); console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "\n     ", e.message); }
}

// Человек 0 — клиент YClients без визитов до обращений: написал 1-го, позвонил 2-го,
// администратор оформил запись 3-го, пришёл 15-го и оплатил 8 000 ₽.
// Человек 1 — был в клинике в октябре (действующий). Человек 2 — без номера.
// Человек 3 — лид 30 ноября, запись 2 декабря; в декабре написал ещё раз (та же запись).
// Человек 4 — поставщик (не клиент).
const L = {
  window_days: 7, yclients: "ok",
  people: [
    { k: "c", h: 1, fv: "2026-12-15 15:00" },
    { k: "c", h: 1, fv: "2026-10-03 12:00" },
    { k: "u", h: 0 },
    { k: "c", h: 1 },
    { k: "p", h: 1 },
  ],
  contacts: [
    { d: "2026-12-01", at: "2026-12-01 10:00", ch: "messages", p: 0, l: 1, b: 1, ct: 1, rec: [0] },
    { d: "2026-12-02", at: "2026-12-02 12:00", ch: "calls", p: 0, l: 1, b: 1, ct: 1, rec: [0] },
    { d: "2026-12-02", at: "2026-12-02 13:00", ch: "messages", p: 1, l: 1, b: 0, ct: 1 },
    { d: "2026-12-03", at: "2026-12-03 09:00", ch: "messages", p: 2, l: 1, b: 0, ct: 0 },
    { d: "2026-11-30", at: "2026-11-30 18:00", ch: "calls", p: 3, l: 1, b: 1, ct: 1, rec: [1] },
    { d: "2026-12-01", at: "2026-12-01 11:00", ch: "messages", p: 3, l: 1, b: 1, ct: 1, rec: [1] },
    { d: "2026-12-01", at: "2026-12-01 12:00", ch: "calls", p: 4, l: 0, b: 0, ct: 1, r: "non_client" },
    { d: "2026-12-14", at: "2026-12-14 12:00", ch: "calls", p: 1, l: 1, b: 0, ct: 1 },
  ],
  records: [
    { c: "2026-12-03 11:00", v: "2026-12-15 15:00", a: 1, rev: 8000 },
    { c: "2026-12-02 10:00", v: "2026-12-05 10:00", a: 1, rev: 5000 },
  ],
  days: { calls: { "2026-12-01": "ok", "2026-12-02": "partial" }, messages: { "2026-12-01": "ok" } },
};
const byP = rows => Object.fromEntries(rows.map(r => [r.p, r]));

check("Два канала: по обращениям — два успешных лида", () => {
  const g = contactsByGroup(L, "2026-12-01", "2026-12-03", TODAY);
  const p0 = L.contacts.filter(c => c.p === 0);
  assert.strictEqual(p0.length, 2);
  assert.strictEqual(g.new.leads >= 2 && g.new.bookings >= 2, true);
});

check("Два канала: по людям — один лид и одна запись в канале переписки", () => {
  const r = byP(leadsPeople(L, "2026-12-01", "2026-12-03", TODAY))[0];
  assert.strictEqual(r.channel, "messages");
  assert.strictEqual(r.lead, true);
  assert.strictEqual(r.booked, true);
  assert.deepStrictEqual(r.recs, [0]);
});

check("Первая оплата: за 1–3 декабря — новый клиент, визит и 8 000 ₽", () => {
  const rows = leadsPeople(L, "2026-12-01", "2026-12-03", TODAY).filter(r => r.p === 0);
  assert.strictEqual(rows[0].status, "new");                   // первый визит — уже после обращения
  const t = leadsTotals(rows, L);
  assert.deepStrictEqual([t.people, t.booked, t.came, t.visits, t.revenue], [1, 1, 1, 1, 8000]);
});

check("Повторный визит: визит до периода — действующий", () => {
  assert.strictEqual(byP(leadsPeople(L, "2026-12-01", "2026-12-03", TODAY))[1].status, "existing");
});

check("Нет телефона: лид, статус неизвестен, отдельно от людей", () => {
  const r = byP(leadsPeople(L, "2026-12-01", "2026-12-03", TODAY))[2];
  assert.strictEqual(r.lead, true);
  assert.strictEqual(r.status, "unknown");
  assert.strictEqual(r.anon, true);
  assert.strictEqual(r.contactLeft, 0);
});

check("Граница месяца: в ноябре у лида есть запись", () => {
  const r = byP(leadsPeople(L, "2026-11-01", "2026-11-30", TODAY))[3];
  assert.strictEqual(r.booked, true);
  assert.strictEqual(leadsTotals([r], L).revenue, 5000);
});

check("Граница месяца: за ноябрь и декабрь оплата не удваивается", () => {
  const rows = leadsPeople(L, "2026-11-01", "2026-12-31", TODAY);
  const t = leadsTotals(rows.filter(r => !r.anon), L);
  assert.strictEqual(t.revenue, 13000);                          // 8 000 + 5 000, каждая запись — один раз
  assert.strictEqual(t.records, 2);
});

check("Поставщик — не «обратился»", () => {
  const rows = leadsPeople(L, "2026-12-01", "2026-12-03", TODAY);
  assert.strictEqual(rows.some(r => r.p === 4), false);
  const g = contactsByGroup(L, "2026-12-01", "2026-12-03", TODAY, "calls");
  assert.strictEqual(g.new.contacts + g.existing.contacts + g.unknown.contacts, 1);   // только звонок человека 0
});

check("Статус — на первое обращение в выбранном периоде", () => {
  // в периоде только звонок 14 декабря человека 1 — он всё равно действующий (визит в октябре)
  assert.strictEqual(byP(leadsPeople(L, "2026-12-10", "2026-12-16", TODAY))[1].status, "existing");
  // человек 0 за 14–16 декабря не обращался — его нет
  assert.strictEqual(byP(leadsPeople(L, "2026-12-10", "2026-12-16", TODAY))[0], undefined);
});

check("Незакрытое окно: лид 14 декабря без записи", () => {
  const r = byP(leadsPeople(L, "2026-12-14", "2026-12-14", TODAY))[1];
  assert.strictEqual(r.windowOpen, true);
  assert.strictEqual(byP(leadsPeople(L, "2026-12-02", "2026-12-02", TODAY))[1].windowOpen, false);
});

check("Деление на ноль — тире", () => {
  assert.strictEqual(fmtPct(pct(0, 0)), "—");
  assert.strictEqual(fmtPct(pct(1, 4)), "25%");
});

check("Покрытие днями со списком", () => {
  const c = leadsCoverage(L, "calls", ["2026-12-01", "2026-12-02", "2026-12-03"]);
  assert.deepStrictEqual(c, { listed: 2, partial: ["2026-12-02"] });
});

check("Человек без лидов: обратился, но не лид и без контакта в доле", () => {
  const L2 = { ...L, contacts: [{ d: "2026-12-05", at: "2026-12-05 10:00", ch: "calls", p: 1, l: 0, b: 0, ct: 1, r: "service" }] };
  const rows = leadsPeople(L2, "2026-12-05", "2026-12-05", TODAY);
  const t = leadsTotals(rows, L2);
  assert.deepStrictEqual([t.people, t.leads, t.contactKnown, t.booked], [1, 0, 0, 0]);
});

if (failed) { console.log(`\nНе прошло: ${failed}`); process.exit(1); }
console.log("\nВсе проверки прошли");
