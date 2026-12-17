// ============================================================
// ECONOMY — the cash ledger, the price list and purchases (Phase 5E)
// ============================================================
//
// Money breaks silently, so the checks are aimed at the ways a ledger goes wrong
// rather than at the happy path:
//
//   • **conservation** — every credit shows up in `earned`, every debit in
//     `spent`, and `cash === earned - spent` after any sequence of operations;
//   • **refusal** — an unaffordable or already-owned item changes nothing at all,
//     not "nothing except a little";
//   • **bounds** — a match cannot earn past the ceiling and no payout is ever
//     negative, whatever the caller passes in;
//   • **junk in, honest out** — NaN, Infinity and negatives are ignored, never
//     silently added.

import assert from "node:assert/strict";
import {
  BUY_ITEMS,
  CASH,
  EMPTY_LEDGER,
  MAX_MATCH_CASH,
  buyItem,
  canAfford,
  canBuy,
  credit,
  debit,
  formatCash,
  isBuyItemId,
  newLedger,
  payoutFor,
  purchase,
  type Ledger,
} from "../../../src/lib/economy";
import { suite, section, test } from "../harness";

suite("economy");

section("the ledger");

test("a new ledger starts empty and is not shared", () => {
  const a = newLedger();
  const b = newLedger();
  assert.equal(a.cash, 0);
  assert.equal(a.earned, 0);
  assert.notEqual(a, b);
  // `EMPTY_LEDGER` is a constant; a match must never be handed it by reference.
  assert.notEqual(a, EMPTY_LEDGER);
  assert.equal(newLedger(500).cash, 500);
  assert.equal(newLedger(-20).cash, 0, "negative starting cash is clamped to zero");
  assert.equal(newLedger(Number.NaN).cash, 0);
  assert.equal(newLedger(1e9).cash, MAX_MATCH_CASH, "the ceiling applies to the start too");
});

test("credit adds and tracks earnings", () => {
  const l = credit(newLedger(), 250);
  assert.deepEqual(l, { cash: 250, earned: 250, spent: 0 });
});

test("junk credits are ignored", () => {
  const l = newLedger(100);
  for (const bad of [0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(credit(l, bad).cash, l.cash, `credit(${bad}) must be a no-op`);
  }
});

test("debit refuses more than the balance and changes nothing", () => {
  const l = newLedger(300);
  const res = debit(l, 500);
  assert.equal(res.ok, false);
  assert.equal(res.ledger, l, "a refusal returns the same object");
  assert.equal(l.cash, 300, "the input is not mutated");
  assert.equal(debit(l, 300).ok, true);
  assert.equal(debit(l, 300).ledger.cash, 0);
  assert.equal(debit(l, 0).ok, true, "a zero charge is allowed");
  assert.equal(debit(l, -100).ok, false, "a negative charge is a bug, not a refund");
});

test("cash is always earned minus spent", () => {
  let l: Ledger = newLedger();
  const credits = [80, 250, 1200, 300, 900];
  const debits = [600, 1500, 250];
  for (const c of credits) l = credit(l, c);
  for (const d of debits) l = debit(l, d).ledger;
  assert.equal(l.cash, l.earned - l.spent);
  assert.equal(l.earned, credits.reduce((a, b) => a + b, 0));
  assert.equal(l.spent, debits.reduce((a, b) => a + b, 0));
});

test("a match cannot earn past the cap", () => {
  let l = newLedger();
  for (let i = 0; i < 400; i += 1) l = credit(l, CASH.crate);
  assert.equal(l.earned, MAX_MATCH_CASH);
  assert.equal(l.cash, MAX_MATCH_CASH);
  // Spending does not re-open the ceiling: the cap is on earnings, not balance.
  l = debit(l, 5000).ledger;
  assert.equal(credit(l, 1000).earned, MAX_MATCH_CASH);
  assert.equal(credit(l, 1000).cash, MAX_MATCH_CASH - 5000);
});

section("the price list");

test("the plan's eight items at the plan's prices", () => {
  const byId = new Map(BUY_ITEMS.map((i) => [i.id, i.price]));
  assert.equal(BUY_ITEMS.length, 8);
  assert.equal(byId.get("armorBundle"), 1500);
  assert.equal(byId.get("gasMask"), 600);
  assert.equal(byId.get("selfRevive"), 4000);
  assert.equal(byId.get("munitions"), 2000);
  assert.equal(byId.get("uav"), 3800);
  assert.equal(byId.get("airstrike"), 6200);
  assert.equal(byId.get("loadoutDrop"), 9500);
  assert.equal(byId.get("buyback"), 4500);
  for (const item of BUY_ITEMS) {
    assert.ok(item.price > 0 && Number.isFinite(item.price));
    assert.ok(item.label.length > 0 && item.blurb.length > 0);
  }
});

test("lookup and id guards", () => {
  assert.equal(buyItem("uav")?.price, 3800);
  assert.equal(buyItem("nope"), null);
  assert.equal(isBuyItemId("airstrike"), true);
  assert.equal(isBuyItemId("Airstrike"), false);
  assert.equal(isBuyItemId(42), false);
  assert.equal(isBuyItemId(null), false);
});

test("canAfford is exact at the boundary", () => {
  const l = newLedger(3800);
  assert.equal(canAfford(l, 3800), true);
  assert.equal(canAfford(l, 3801), false);
  assert.equal(canAfford(l, Number.NaN), false);
  assert.equal(canAfford(l, -1), false);
});

section("purchases");

test("a purchase debits exactly the price", () => {
  const l = newLedger(5000);
  const res = purchase("uav", l);
  assert.equal(res.ok, true);
  assert.equal(res.ledger.cash, 1200);
  assert.equal(res.ledger.spent, 3800);
});

test("refusals leave the ledger untouched, and the reason is legible", () => {
  const poor = newLedger(100);
  assert.equal(purchase("airstrike", poor).ledger, poor);
  const r = canBuy("airstrike", poor);
  assert.equal(r.ok, false);
  assert.match(r.reason, /cash/);

  const rich = newLedger(20000);
  assert.match(canBuy("gasMask", rich, { hasMask: true }).reason, /mask/);
  assert.match(canBuy("selfRevive", rich, { hasSelfRevive: true }).reason, /kit/);
  assert.match(canBuy("armorBundle", rich, { platesFull: true }).reason, /plates/);
  assert.match(canBuy("buyback", rich, { squadmateDown: false }).reason, /squadmate/);
  assert.match(canBuy("uav", rich, { uavActive: true }).reason, /sweep/);
  assert.match(canBuy("uav", rich, { inInsertion: true }).reason, /airborne/);
  assert.equal(canBuy("unknown", rich).ok, false);
});

test("ownership is checked before affordability", () => {
  // A player who owns the mask and cannot afford another must be told the useful
  // thing ("you have one"), not the confusing one ("you are poor").
  const r = canBuy("gasMask", newLedger(0), { hasMask: true });
  assert.match(r.reason, /mask/);
});

test("a purchase is atomic across a long sequence", () => {
  let l = newLedger(40000);
  // 600 + 2000 + 3800 + 6200 + 4500 = 17 100, comfortably inside the 24 000 cap
  // that `newLedger` clamps the starting balance to.
  const order = ["gasMask", "munitions", "uav", "airstrike", "buyback"] as const;
  let spent = 0;
  for (const id of order) {
    const res = purchase(id, l, { squadmateDown: true });
    assert.equal(res.ok, true, `${id} should have been affordable`);
    l = res.ledger;
    spent += buyItem(id)!.price;
  }
  assert.equal(l.spent, spent);
  assert.equal(l.cash, l.earned - l.spent);
  // Buying the mask twice is refused, and does not charge twice.
  const again = purchase("gasMask", l, { hasMask: true });
  assert.equal(again.ok, false);
  assert.equal(again.ledger.spent, spent);
  // The last item is affordable on its own, and refused when the balance is short.
  assert.equal(purchase("loadoutDrop", newLedger(9500)).ok, true);
  assert.equal(purchase("loadoutDrop", newLedger(9499)).ok, false);
});

section("payouts");

test("payout table", () => {
  assert.equal(payoutFor("pickup1"), 80);
  assert.equal(payoutFor("pickup2"), 160);
  assert.equal(payoutFor("pickup3"), 300);
  assert.equal(payoutFor("kill"), 250);
  assert.equal(payoutFor("crate"), 1200);
  assert.equal(payoutFor("contract"), CASH.contractMin, "no reward given → the floor");
});

test("contract rewards are clamped into the plan's band", () => {
  assert.equal(payoutFor("contract", 100), 900, "below the band → floor");
  assert.equal(payoutFor("contract", 9999), 1500, "above the band → ceiling");
  assert.equal(payoutFor("contract", 1200), 1200);
  assert.equal(payoutFor("contract", 1234.6), 1235, "rounded");
  assert.equal(payoutFor("contract", Number.NaN), 900);
});

test("the whole reward table fits under the cap", () => {
  const all = (["pickup3", "kill", "crate"] as const).reduce((n, s) => n + payoutFor(s), 0);
  assert.ok(all < MAX_MATCH_CASH);
});

section("display");

test("formatCash groups thousands and never shows junk", () => {
  assert.equal(formatCash(0), "0");
  assert.equal(formatCash(999), "999");
  assert.equal(formatCash(1000), "1 000");
  assert.equal(formatCash(24000), "24 000");
  assert.equal(formatCash(-5), "0");
  assert.equal(formatCash(Number.NaN), "0");
  assert.equal(formatCash(1234.7), "1 235");
});
