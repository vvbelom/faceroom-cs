// node tests/lk-cards.test.js
"use strict";
const assert = require("node:assert/strict");
const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "../site/app.js"), "utf8");
const functions = ["lkRange", "lkCardRange", "lkOutcome", "plural", "lkRule"].map(name => {
  const start = src.indexOf("function " + name + "(");
  assert(start >= 0);
  return src.slice(start,src.indexOf("\n}",start)+2);
});
const {lkCardRange,lkOutcome,lkRule} = new Function("short", functions.join("\n") +
  "\nreturn {lkCardRange,lkOutcome,lkRule};")(s=>s.slice(8)+"."+s.slice(5,7));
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
assert.match(lkOutcome(64,17,true),/64 человека.*17 зарегистрировались/);
assert.match(lkOutcome(52,29,false),/52 человека.*29 из них/);
assert.match(lkOutcome(1,0,false),/пришёл 1 человек.*Никому/);
delete first.experts.face.clients;
assert.equal(read([a,b]).expected,null);
assert.equal(read([a,b]).card,5);
console.log("OK: LK cards");
