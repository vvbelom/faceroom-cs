// node tests/lk-cards.test.js
"use strict";
const assert = require("node:assert/strict");
const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../site/app.js"), "utf8");
const functions = ["lkBodyOnly","lkCardExperts","lkRange", "lkCardRange", "lkOutcome", "plural", "lkRule"].map(name => {
  const start = src.indexOf("function " + name + "(");
  assert(start >= 0);
  return src.slice(start,src.indexOf("\n}",start)+2);
});
const state={studio:""};
const {lkCardRange,lkOutcome,lkRule,lkCardExperts} = new Function("short","state","pct", functions.join("\n") +
  "\nreturn {lkCardRange,lkOutcome,lkRule,lkCardExperts};")(s=>s.slice(8)+"."+s.slice(5,7),state,(n,d)=>d?Math.round(100*n/d):null);
const a = "2026-12-14", b = "2026-12-20";
const make = (kind,...clients) => ({kind,clients});
const first = {experts:{
  face:make("face",[1,1],[2,2],[3,0]),
  second:make("face",[1,1]),
  body:make("body",[4,1],[5,2],[6,1],[7,1])
}};
const next = {experts:{face:make("face",[1,2],[6,1])}};
const other = {experts:{face:make("face",[7,2])}};
const row = {visits:7,expected:6,filled:4,card:5,cards:4,windowFrom:b};
const studio = {...row,filled:3};
const lk = {
  days:{[a]:{studios:{A:first}},[b]:{studios:{A:next,B:other}}},
  summary:{periods:{
    [a+":"+b]:{all:row,A:studio},
    [a+":"+a]:{all:{...row,filled:2,windowFrom:null}},
    [b+":"+b]:{all:{visits:3,expected:3,filled:2,windowFrom:b}}
  }}
};
const read = (ds,scope="")=>lkCardRange(lk,ds,scope);
assert.deepEqual(read([a,b]),{...row,expected:4,filled:3,excluded:2});
assert.deepEqual(read([a,b],"A"),{...studio,expected:3,filled:2,excluded:3});
assert.equal(read([a]).expected,2);
assert.equal(read([a]).filled,1);
assert.equal(read([b]).expected,3);
assert.equal(row.expected,6);
assert.match(lkRule(lk,[a,b]),/До 20.12.*с 20.12.*24 ч с начала визита/);
assert.equal(lkRule(lk,[a]),"В день визита");
assert.equal(lkRule(lk,[b]),"За 24 ч с начала визита");
assert.equal(lkOutcome(64,17,true),"Без ЛК пришли 64, из них 17 зарегистрировались.");
assert.equal(lkOutcome(51,29,false),"Без карточки пришли 51, для 29 из них заполнили рекомендации.");
assert.match(lkOutcome(1,0,false),/пришёл 1 человек.*никому/);
delete first.experts.face.clients;
assert.equal(read([a,b]).expected,null);
assert.equal(read([a,b]).card,5);
// Только нужный сотрудник нужной студии. Повторный визит не увеличивает итог.
const fill = {visits:5,expected:5,filled:4,card:4,cards:4};
const sample = {
  days:{
    [a]:{studios:{
      "Уфа":{experts:{3682515:make("body",[1,1],[2,1]),20:make("body",[3,2])}},
      "Пушкарская":{experts:{3682515:make("body",[4,2]),21:make("body",[5,2])}}
    }},
    [b]:{studios:{"Уфа":{experts:{3682515:make("body",[1,2])}}}}
  },
  summary:{periods:{[a+":"+b]:{all:fill,"Уфа":{visits:3,expected:3,filled:2}}}}
};
assert.deepEqual(lkCardRange(sample,[a,b]),{...fill,expected:2,filled:1,excluded:3});
const experts=lkCardExperts(sample,[a,b]);
assert.equal(experts.length,1);
assert.equal(experts[0].studio,"Уфа");
assert.equal(experts[0].rate,50);
assert.equal(experts[0].work,null);
state.studio="Уфа";
assert.deepEqual(lkCardRange(sample,[a,b]),{visits:3,expected:2,filled:1,excluded:1});
assert.equal(lkCardExperts(sample,[a,b]).length,1);
state.studio="Пушкарская";
assert.equal(lkCardExperts(sample,[a,b]).length,0);
console.log("OK: LK cards");
