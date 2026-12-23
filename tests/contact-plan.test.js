// «План коммуникаций» (site/app.js, блок «расчёт плана») — цифры с доски заказчицы 23.12.2026.
// Запуск: node tests/contact-plan.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const src = fs.readFileSync(path.join(__dirname, "..", "site", "app.js"), "utf8").replace(/\r\n/g, "\n");
const block = src.slice(src.indexOf("// ── расчёт плана: начало ──"), src.indexOf("// ── расчёт плана: конец ──"));
assert(block.length > 100, "блок расчёта не найден");
const { planRows, planSummary, planTotals, planMatch } =
  new Function(`${block}\nreturn { planRows, planSummary, planTotals, planMatch };`)();

let failed = 0;
function check(name, fn) {
  try { fn(); console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "\n     ", e.message); }
}
const MON = "2026-12-21", TUE = "2026-12-22", WED = "2026-12-23", WEEK = [MON, TUE];
const row = (d, h, more = {}) => ({ d, s: "Попова", p: "79990000001", n: "Анна", t: "14d", h, st: h.length ? h[h.length - 1][1] : "", ...more });
const done = (d, st, o = "ans", more = {}) => row(d, [[d, st, "12:00"]], { on: d, at: "12:00", o, ...more });

// Вчера (вторник) по доске: «было 10 контактов, 5 позвонили, 2 написали, 3 перенесли в работу на
// сегодня — 2 не дозвонились, 1 пропустили». Сегодня новых двое.
const rows = [
  ...Array.from({ length: 4 }, () => done(TUE, "call")), done(TUE, "msg", "none"), done(TUE, "msg", "booked", { b: WED }),
  row(MON, [[MON, "skip", ""], [TUE, "call", "15:00"]], { on: TUE, at: "15:00", o: "booked", b: TUE }),      // пропуск понедельника закрыт
  done(TUE, "na", "none", { w: "retry" }), done(TUE, "na", "none", { w: "retry" }),
  row(TUE, [[TUE, "skip", ""]], { w: "missed", s: "Малый" }),
  row(WED, [], { w: "new" }), row(WED, [], { w: "new" }),
  done(MON, "call"),
];
const plan = { today: WED, since: MON, rows, days: {
  [MON]: { "Попова": { plan: 2, call: 2, booked: 1 } },
  [TUE]: { "Попова": { plan: 8, call: 4, msg: 2, na: 2, booked: 1 }, "Малый": { plan: 1, skip: 1 } } } };

check("Вчера — всё, что было в работе, с переносом понедельника", () => {
  const s = planSummary(planRows(plan, [TUE], "", WED));
  assert.deepStrictEqual([s.total, s.call, s.msg, s.na, s.skip], [10, 5, 2, 2, 1]);
  assert.deepStrictEqual([s.retry, s.missed, s.booked], [2, 1, 2]);
});
check("Сегодня — новые, пропущенные и вторая попытка", () => {
  const got = planRows(plan, [WED], "", WED), s = planSummary(got);
  assert.deepStrictEqual([s.total, s.why], [5, { new: 2, missed: 1, retry: 2 }]);
  assert(got.every(r => r.view === "work" && !r.o));           // вчерашний итог в работе на сегодня не показываем
});
check("Неделя — касание считается один раз, с итоговым статусом", () => {
  const got = planRows(plan, WEEK, "", WED);
  assert.strictEqual(got.length, 11);
  assert.deepStrictEqual(got.filter(r => r.d === MON).map(r => r.view), ["call", "call"]);
  const t = planTotals(plan, WEEK, "");
  assert.deepStrictEqual([t.plan, t.done, t.skip, t.booked, t.known], [11, 10, 1, 2, true]);
});
check("День переноса: в понедельник это был пропуск, во вторник — звонок", () => {
  const mon = planRows(plan, [MON], "", WED).map(r => [r.view, r.o]);
  assert.deepStrictEqual(mon, [["skip", ""], ["call", "ans"]]);
});
check("Записался сам, хотя пропустили, — запись видна, в выполненные не идёт", () => {
  const p = { ...plan, rows: [row(TUE, [[TUE, "skip", ""]], { o: "booked", b: TUE })] };
  const [r] = planRows(p, [TUE], "", WED);
  assert.deepStrictEqual([r.view, r.o, planSummary([r]).booked], ["skip", "booked", 0]);
});
check("Студия и дни без плана", () => {
  assert.strictEqual(planRows(plan, [TUE], "Малый", WED).length, 1);
  assert.deepStrictEqual([planTotals(plan, WEEK, "Малый").plan, planTotals(plan, ["2026-12-01"], "").known], [1, false]);
});
check("День без журналов — разрыв на графике, а не ноль", () => {
  const p = { days: { [MON]: { "Попова": { plan: 3, unknown: 3 } }, [TUE]: { "Попова": { plan: 2, skip: 2 } } } };
  assert.deepStrictEqual([planTotals(p, [MON], "").known, planTotals(p, WEEK, "").known, planTotals(p, WEEK, "").skip], [false, true, 2]);
});
check("План не обновился — вчерашний список не выдаётся за сегодняшний", () => {
  assert.deepStrictEqual(planRows(plan, ["2026-12-24"], "", "2026-12-24"), []);
});
check("Фильтры: внутри группы «или», между группами «и»; звонок без ответа — тоже «Позвонили»", () => {
  const f = (type, status, outcome) => ({ type: new Set(type), status: new Set(status), outcome: new Set(outcome) });
  const got = planRows(plan, [TUE], "", WED), n = x => got.filter(r => planMatch(r, x)).length;
  assert.deepStrictEqual([n(f([], [], [])), n(f([], ["call"], [])), n(f([], ["call", "msg"], [])), n(f(["3d"], [], []))], [10, 7, 9, 0]);
  assert.strictEqual(n(f(["14d"], ["call"], ["none"])), 2);
  const today = planRows(plan, [WED], "", WED);
  assert.strictEqual(today.filter(r => planMatch(r, f([], ["retry"], []))).length, 2);
});
process.exit(failed ? 1 : 0);
