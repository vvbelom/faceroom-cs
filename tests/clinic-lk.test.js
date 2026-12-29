// Расчёт раздела «Личный кабинет» клиники (site/app.js, блок «ЛК клиники, расчёт», 28.12.2026).
// Запуск: node tests/clinic-lk.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");
const src = fs.readFileSync(path.join(__dirname, "..", "site", "app.js"), "utf8").replace(/\r\n/g, "\n");
const take = re => { const m = src.match(re); assert(m, `нет в app.js: ${re}`); return m[0]; };
const block = src.slice(src.indexOf("// ── ЛК клиники, расчёт: начало ──"), src.indexOf("// ── ЛК клиники, расчёт: конец ──"));
assert(block.length > 100, "блок расчёта не найден");
const load = data => new Function("DATA", take(/const parseDay = .*\n/) + take(/const iso = .*\n/) + take(/const addDays = .*\n/) + take(/const dayRange = .*\n/) + block +
  "\nreturn { clkStats, clkNew, clkAccounts, clkUse, clkOpenIssues, clkIssues, clkEntered, clkFillMonth, clkVisitMonth, clkWeek, clkTodoDoctors };")({ clinic_lk: data });
const days = (a, b) => { const out = []; for (let t = Date.parse(a); t <= Date.parse(b); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10)); return out; };
let failed = 0;
const check = (name, fn) => { try { fn(); console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "\n     ", e.message); } };

// Врачи 1 и 2. Пациенты: 0 — кабинет с октября, заполнен; 1 — завели в день приёма 10.12, нет плана и фото;
// 2 — завели на следующий день после приёма 12.12, заполнен; 3 — завели через неделю после приёма; 4 — приёма не было.
const D = {
  from: "2026-09-01", to: "2026-12-27", activity_since: "2026-12-29", fill_labels: ["кабинет", "план", "фото"],
  patients: [
    { c: "2026-10-01", d: 1, f: "2026-10-02", e: 2, m: [] },
    { c: "2026-12-10", d: 1, f: "2026-12-10", e: 1, m: [1, 2] },
    { c: "2026-12-13", d: 2, f: null, e: 0, m: [] },
    { c: "2026-12-20", d: 2, f: "2026-12-26", e: 0, m: [2] },
    { c: "2026-12-26", d: 2, f: null, e: 0, m: null },
  ],
  visits: [
    ["2026-11-05", 0, 0, 1],
    ["2026-12-10", 0, 0, 1], ["2026-12-10", 1, 1, 1], ["2026-12-12", 2, 2, 2], ["2026-12-13", 3, 3, 2],
    ["2026-12-14", 4, -1, 2],                                   // кабинета нет
    ["2026-12-15", 1, 1, 2],                                    // второй приём — у другого врача
  ],
  events: ["login:code", "view:care", "click:book"],
  activity: { "2026-10-02": [[0, 0]], "2026-12-10": [[0, 0, 1], [1, 0]], "2026-12-12": [[1, 0, 1, 2]], "2026-12-26": [[3, 0]] },
  issues: [["2026-12-10", null, 1, 0], ["2026-12-11", "2026-12-13", 2, 1], ["2026-12-12", "2026-12-12", 2, 0]],
  todo: [],
};
const api = load(D), dec = days("2026-12-01", "2026-12-27");

check("Разные пациенты, а не приёмы: кто был дважды — один", () => assert.equal(api.clkStats(dec).visits, 5));
check("Кабинет был до приёма, завели в день приёма и на следующий; через неделю — не в счёт", () => {
  const r = api.clkStats(dec);
  assert.deepEqual([r.had, r.joined, r.eligible, r.account], [1, 2, 4, 3]);
});
check("Заполнены полностью и чего не хватает — среди тех, у кого кабинет есть", () => {
  const r = api.clkStats(dec);
  assert.equal(r.full, 2);
  assert.deepEqual(r.miss, [0, 1, 1]);
});
check("За один день: у того, кому завели назавтра, — уже конверсия", () => {
  const r = api.clkStats(["2026-12-12"]);
  assert.deepEqual([r.visits, r.had, r.joined, r.eligible], [1, 0, 1, 1]);
});
check("Второй приём периода: кабинет уже был", () => assert.deepEqual([api.clkStats(["2026-12-15"]).had, api.clkStats(["2026-12-15"]).joined], [1, 0]));
check("По врачу приёма: пациент у двух врачей засчитан каждому", () => {
  assert.equal(api.clkStats(dec, 1).visits, 2);
  assert.equal(api.clkStats(dec, 2).visits, 4);
});
check("Дни без приёмов — нули, дни до данных кабинета — нет данных", () => {
  assert.equal(api.clkStats(["2026-12-01"]).visits, 0);
  assert.equal(api.clkStats(["2026-08-20"]), null);
  assert.equal(api.clkNew(["2026-08-20"]), null);
  assert.equal(api.clkAccounts("2026-08-20"), null);
});
check("YClients не ответил — по приёмам нет данных, остальное считается", () => {
  const a = load({ ...D, visits: null });
  assert.equal(a.clkStats(dec), null);
  assert.equal(a.clkNew(dec), 4);
});
check("Кабинеты: новые за период и всего на день", () => {
  assert.equal(api.clkNew(dec), 4);
  assert.equal(api.clkAccounts("2026-12-12"), 2);
});
check("Входил: Telegram подключён или был вход", () => assert.deepEqual(D.patients.map(p => api.clkEntered(p, D.to)), [true, true, false, true, false]));
check("Активность: разные люди, дни, вернулись, впервые вошли", () => {
  const r = api.clkUse(dec);
  assert.deepEqual([r.active, r.days, r.returned, r.first], [3, 4, 2, 2]);
  assert.deepEqual(r.events, { "login:code": 3, "view:care": 2, "click:book": 1 });
});
check("Возврат за 7 и 30 дней — только за кем уже можно наблюдать", () => {
  const r = api.clkUse(dec);
  assert.deepEqual([r.eligible7, r.back7, r.eligible30], [1, 1, 0]);   // вошедший 26.12 ещё не успел, 10.12 — вернулся 12.12
  const oct = api.clkUse(days("2026-10-01", "2026-10-31"));
  assert.deepEqual([oct.eligible30, oct.back30], [1, 0]);
});
check("Не заполнено на конец дня: закрытое в этот день уже не висит, до начала проверок — нет данных", () => {
  assert.deepEqual(["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"].map(api.clkOpenIssues), [null, 1, 2, 2, 1]);
});
check("Дозаполнили — без снятых вручную", () => {
  assert.deepEqual(api.clkIssues(dec), { closed: 1, opened: 3 });
  assert.equal(api.clkIssues(["2026-12-01"]), null);
});
// Верх раздела (просьба клиники 29.12.2026)
check("Заполнение за месяц: все пациенты с приёмов, без кабинета — незаполненный", () => {
  assert.deepEqual(api.clkFillMonth("2026-12"), { visits: 5, full: 2 });
  assert.deepEqual(api.clkFillMonth("2026-11"), { visits: 1, full: 1 });
  assert.deepEqual(api.clkFillMonth("2026-10"), { visits: 0, full: 0 });
});
check("Заполнение за месяц: кабинет завели через неделю после приёма и заполнили — засчитан", () => {
  const a = load({ ...D, patients: D.patients.map((p, i) => (i === 3 ? { ...p, m: [] } : p)) });
  assert.equal(a.clkFillMonth("2026-12").full, 3);
  assert.equal(a.clkStats(dec).full, 2);                        // в показателях периода — по-прежнему нет
});
check("Заполнение за месяц: о ком неизвестно — не считаем; YClients не ответил — нет данных", () => {
  const a = load({ ...D, patients: D.patients.map((p, i) => (i === 1 ? { ...p, m: null } : p)) });
  assert.deepEqual(a.clkFillMonth("2026-12"), { visits: 4, full: 2 });
  assert.equal(load({ ...D, visits: null }).clkFillMonth("2026-12"), null);
});
check("Месяц — последний с приёмами: 3 января это ещё декабрь", () => {
  assert.equal(load({ ...D, to: "2027-01-02" }).clkVisitMonth(), "2026-12");
  assert.equal(load({ ...D, visits: null }).clkVisitMonth(), "2026-12");
});
check("Пользовались за последнюю неделю: семь дней по последний день данных, разные пациенты", () => {
  const w = api.clkWeek();
  assert.deepEqual([w.days.length, w.days[0], w.days.at(-1), w.active], [7, "2026-12-21", "2026-12-27", 1]);
  assert.equal(load({ ...D, to: "2026-12-16" }).clkWeek().active, 2);
  assert.equal(load({ ...D, activity: {} }).clkWeek().active, 0);
});
check("Кому дозаполнить по врачам: у кого больше — выше, внутри — кто висит дольше", () => {
  const t = (d, name, age) => ({ d, name, age, visit: "2026-12-10", items: ["план"] });
  const a = load({ ...D, todo: [t(1, "Белкина", 3), t(2, "Орлова", 1), t(2, "Громова", 9), t(2, "Дубова", 9), t(0, "Зимина", 2)] });
  assert.deepEqual(a.clkTodoDoctors().map(g => [g.id, g.list.map(x => x.name)]), [[2, ["Громова", "Дубова", "Орлова"]], [0, ["Зимина"]], [1, ["Белкина"]]]);
  assert.deepEqual(api.clkTodoDoctors(), []);
});
console.log(failed ? `\nНе прошло: ${failed}` : "\nВсе проверки прошли");
process.exit(failed ? 1 : 0);
