// Другие города в «Переписках» и «Отзывах» (site/app.js, блок «города») — заказчица, 28.12.2026: «по умолчанию
// должно быть спб + мск (как сейчас, без этих новых городов), но чтобы остальные города тоже можно было отдельно
// посмотреть-выбрать в выпадашке». Запуск: node tests/cities.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const src = fs.readFileSync(path.join(__dirname, "..", "site", "app.js"), "utf8").replace(/\r\n/g, "\n");
const block = src.slice(src.indexOf("// ── города: начало ──"), src.indexOf("// ── города: конец ──"));
assert(block.length > 100, "блок городов не найден");
const fn = name => { const i = src.indexOf(`function ${name}(`); assert(i >= 0, name); return src.slice(i, src.indexOf("\n}", i) + 2); };
const line = re => { const m = src.match(re); assert(m, `нет в app.js: ${re}`); return m[0]; };
const code = [line(/const parseDay = .*\n/), line(/const iso = .*\n/), line(/const addDays = .*\n/), line(/const short = .*\n/), block, line(/const studiosOf = .*\n/), line(/function pickStudio.*\n/), line(/const studioNames = .*\n/),
  line(/const respMinutes = .*\n/), line(/const lkData = .*\n/), ...["convTotals", "msgTotals", "addResponse", "chatRatings"].map(fn)].join("\n");

const page = (ALL, view) => new Function("ALL", "state", `let DATA = ALL;
  const org = () => DATA.org, lkStudios = () => [...ALL.studios, "Уфа"];
  ${code}
  DATA = scopeData();
  return { DATA, inCities: inCities(), label: allLabel(), network: networkLabel(), studiosOf, pickStudio, state,
           conv: days => convTotals("messages", days), msg: days => msgTotals(days), ratings: days => chatRatings(days).counts,
           names: () => studioNames() };`)(ALL, { tab: "messages", studio: "", allCities: false, ...view });

const D = "2026-12-28";
const stat = (n, stars) => ({ n_dialogs: n, n_unanswered: 1, n_ai_issues: 0, avg_response_sec: 60, n_responses: n, rating_counts: { 5: stars }, ratings: [] });
const data = {
  org: { id: "faceroom", all_label: "Вся сеть", reviews_sources: "YClients и карты" }, today: "2026-12-29", doworks: [1],
  studios: ["Попова", "Малый"], conversion: { calls: {}, messages: { [D]: { studios: { "Попова": { clients: 10, booked: 5 } } } } },
  calls: {}, msgstats: { [D]: { studios: { "Попова": stat(20, 2), "Малый": stat(10, 1) } } }, reviews: [{ studio: "Малый" }],
  lk: { ratings: ["сеть"], city_ratings: ["город"], regions: ["Уфа"] },
  cities: { studios: ["Уфа", "Пермь"], reviews: [{ studio: "Уфа", source: "2ГИС", date: "2026-12-14" }],
    conversion: { calls: {}, messages: { [D]: { studios: { "Уфа": { clients: 4, booked: 1 }, "Пермь": { clients: 6, booked: 3 } } } } },
    calls: {}, msgstats: { [D]: { studios: { "Уфа": stat(7, 3), "Пермь": stat(3, 0) } } } },
};
const clinic = { org: { id: "metod", all_label: "Вся клиника" }, studios: ["METOD iki"], conversion: { calls: {}, messages: {} }, calls: {} };

let failed = 0;
function check(name, f) {
  try { f(); console.log("ok  ", name); } catch (e) { failed++; console.log("FAIL", name, "\n     ", e.message); }
}

check("По умолчанию — СПб + Москва, города в цифры не входят", () => {
  const p = page(data, {});
  assert.strictEqual(p.DATA, data);
  assert.deepStrictEqual([p.label, p.conv([D]).clients, p.msg([D]).n_dialogs, p.ratings([D])[5]], ["СПб + Москва", 10, 30, 3]);
  assert.deepStrictEqual(p.studiosOf("messages"), ["Попова", "Малый", "Уфа", "Пермь"]);
});
check("Студия сети — как раньше", () => {
  const p = page(data, { studio: "Малый" });
  assert.deepStrictEqual([p.inCities, p.msg([D]).n_dialogs, p.names()], [false, 10, ["Малый"]]);
});
check("Город — только его данные, общее (дата, «Доработки») на месте", () => {
  const p = page(data, { studio: "Уфа" });
  assert.deepStrictEqual([p.inCities, p.conv([D]).booked, p.msg([D]).n_dialogs, p.ratings([D])[5]], [true, 1, 7, 3]);
  assert.deepStrictEqual([p.DATA.today, p.DATA.doworks, p.DATA.org.id, p.DATA.org.reviews_sources, p.DATA.lk.ratings], ["2026-12-29", [1], "faceroom", "YClients, отзывы с карт — по 14.12", ["город"]]);
  assert.deepStrictEqual(data.lk.ratings, ["сеть"]);
});
check("Откуда отзывы города — по самим отзывам", () => {
  const src = (studio, reviews = data.cities.reviews) => page({ ...data, cities: { ...data.cities, reviews } }, { tab: "reviews", studio }).DATA.org.reviews_sources;
  assert.strictEqual(src("Пермь"), "YClients, отзывы с карт пока не собираются");
  assert.strictEqual(src("Уфа", [{ studio: "Уфа", source: "Яндекс Карты", date: "2026-12-28" }]), "YClients и карты");
  assert.strictEqual(page(data, { tab: "reviews" }).DATA.org.reviews_sources, "YClients и карты");
});
check("Все города — сумма городов без сети", () => {
  const p = page(data, { tab: "reviews", allCities: true });
  assert.deepStrictEqual([p.label, p.conv([D]).clients, p.msg([D]).n_dialogs, p.DATA.reviews.length], ["Все города", 10, 10, 1]);
});
check("В остальных разделах городов нет", () => {
  for (const tab of ["calls", "plan", "dynamics", "admins"]) {
    const p = page(data, { tab, allCities: true });
    assert.deepStrictEqual([p.inCities, p.label, p.studiosOf(tab)], [false, "Вся сеть", ["Попова", "Малый"]]);
  }
});
check("Данных о городах нет (клиника, старая сборка) — страница прежняя", () => {
  const p = page(clinic, {});
  assert.deepStrictEqual([p.DATA === clinic, p.label, p.studiosOf("messages")], [true, "Вся клиника", ["METOD iki"]]);
});
check("Выбор в списке: «Все города» и обратно", () => {
  const p = page(data, { studio: "Малый" });
  p.pickStudio("*"); assert.deepStrictEqual([p.state.studio, p.state.allCities], ["", true]);
  p.pickStudio("Пермь"); assert.deepStrictEqual([p.state.studio, p.state.allCities], ["Пермь", false]);
});

if (failed) { console.log(`\nНе прошло: ${failed}`); process.exit(1); }
console.log("\nВсе проверки прошли");
