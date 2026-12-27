/*
 * BotArena engine tests. Run:  node tests/engine.test.mjs
 * Uses only Node's built-in assert; tests the exact game/engine.js that
 * ships in the browser app.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const BA = require("../game/engine.js");

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log("ok - " + name);
}

/* ---------------------------------------------------------- order shape */
test("order sequence: exactly 30 orders, size 1-5, ceiling 8-28", () => {
  for (const seed of ["1", "42", "hello", "2026-12-28"]) {
    const orders = BA.generateOrders(seed);
    assert.equal(orders.length, 30);
    for (const o of orders) {
      assert.ok(Number.isInteger(o.size) && o.size >= 1 && o.size <= 5, JSON.stringify(o));
      assert.ok(
        Number.isInteger(o.priceCeiling) && o.priceCeiling >= 8 && o.priceCeiling <= 28,
        JSON.stringify(o)
      );
    }
  }
});

test("at least 4 built-in deterministic bots with distinct ids", () => {
  assert.ok(BA.BOTS.length >= 4);
  const ids = BA.BOTS.map((b) => b.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const required of ["sprint", "marge", "taktik", "zufall-fix"]) {
    assert.ok(ids.includes(required), "missing bot " + required);
  }
});

/* ------------------------------------------------------------ determinism */
test("determinism: same seed + same bots => byte-identical log and hash", () => {
  for (const [a, b, seed] of [
    ["taktik", "sprint", "42"],
    ["zufall-fix", "marge", "7"],
    ["zufall-fix", "zufall-fix", "99"],
    ["marge-v2", "taktik-v2", "arena"],
  ]) {
    const one = BA.runDuel(a, b, seed);
    const two = BA.runDuel(a, b, seed);
    assert.equal(BA.canonicalStringify(one), BA.canonicalStringify(two));
    assert.equal(one.hash, two.hash);
    assert.equal(BA.shortHash(one), one.hash.slice(0, 12));
  }
});

test("different seeds (almost always) produce different order sequences", () => {
  const a = BA.generateOrders("42");
  const b = BA.generateOrders("43");
  assert.notDeepEqual(a, b);
});

test("every built-in bot is a pure function of visible state", () => {
  const state = {
    seed: "42", leg: 1, seat: "B", orderIndex: 11, ordersRemaining: 19,
    order: { size: 3, priceCeiling: 20 }, cost: 9, capacityRemaining: 14,
  };
  for (const bot of BA.BOTS) {
    const first = bot.bid({ ...state, order: { ...state.order } });
    for (let i = 0; i < 5; i++) {
      assert.equal(bot.bid({ ...state, order: { ...state.order } }), first, bot.id);
    }
    assert.ok(first === null || Number.isInteger(first), bot.id);
  }
});

/* ------------------------------------------- 30 orders / seat swap scoring */
test("duel: 2 legs x 30 orders, seats swapped, capacity reset, totals add up", () => {
  const log = BA.runDuel("taktik", "sprint", "42");
  assert.equal(log.orders.length, 30);
  assert.equal(log.legs.length, 2);
  assert.equal(log.legs[0].seatA, "taktik");
  assert.equal(log.legs[0].seatB, "sprint");
  assert.equal(log.legs[1].seatA, "sprint"); // swapped
  assert.equal(log.legs[1].seatB, "taktik");
  for (const leg of log.legs) {
    assert.equal(leg.rounds.length, 30);
    // Same order sequence in both legs.
    leg.rounds.forEach((r, i) => {
      assert.equal(r.size, log.orders[i].size);
      assert.equal(r.priceCeiling, log.orders[i].priceCeiling);
    });
    // Capacity starts at 24, only decreases by won order sizes, never < 0.
    let capA = 24, capB = 24, scoreA = 0, scoreB = 0;
    for (const r of leg.rounds) {
      if (r.winnerSeat === "A") { capA -= r.size; scoreA += r.profit; }
      if (r.winnerSeat === "B") { capB -= r.size; scoreB += r.profit; }
      assert.equal(r.capacityAfter.A, capA);
      assert.equal(r.capacityAfter.B, capB);
      assert.ok(capA >= 0 && capB >= 0);
      assert.equal(r.scoreAfter.A, scoreA);
      assert.equal(r.scoreAfter.B, scoreB);
    }
    assert.deepEqual(leg.score, { A: scoreA, B: scoreB });
    assert.deepEqual(leg.capacityLeft, { A: capA, B: capB });
  }
  // Totals are per bot across the seat swap.
  assert.equal(log.totals.A, log.legs[0].score.A + log.legs[1].score.B);
  assert.equal(log.totals.B, log.legs[0].score.B + log.legs[1].score.A);
  const expected = log.totals.A > log.totals.B ? "A" : log.totals.B > log.totals.A ? "B" : "draw";
  assert.equal(log.result, expected);
});

test("mirror duel (same bot both sides) is decided only by seat priority", () => {
  const log = BA.runDuel("sprint", "sprint", "42");
  // Identical bots bid identically; seat A wins every tie in both legs,
  // so both bots collect the same seat-A winnings => draw.
  assert.equal(log.totals.A, log.totals.B);
  assert.equal(log.result, "draw");
});

/* ------------------------------------------------------------- bid validity */
test("bid validity: > cost, <= ceiling, integer, enough capacity", () => {
  const order = { size: 3, priceCeiling: 20 }; // cost 9
  assert.equal(BA.checkBid(10, order, 24).valid, true);
  assert.equal(BA.checkBid(20, order, 24).valid, true); // at ceiling: ok
  assert.equal(BA.checkBid(9, order, 24).valid, false); // == cost: invalid
  assert.equal(BA.checkBid(8, order, 24).valid, false); // below cost
  assert.equal(BA.checkBid(21, order, 24).valid, false); // above ceiling
  assert.equal(BA.checkBid(12.5, order, 24).valid, false); // non-integer
  assert.equal(BA.checkBid(12, order, 2).valid, false); // capacity 2 < size 3
  assert.equal(BA.checkBid(12, order, 3).valid, true); // exactly enough
  const pass = BA.checkBid(null, order, 24);
  assert.equal(pass.valid, false);
  assert.equal(pass.passed, true);
  // Unprofitable order: ceiling <= cost => no valid bid exists.
  const bad = { size: 5, priceCeiling: 8 }; // cost 15
  assert.equal(BA.checkBid(8, bad, 24).valid, false);
  assert.equal(BA.checkBid(16, bad, 24).valid, false);
});

test("resolution: lowest valid bid wins, tie -> seat A, profit = bid - cost", () => {
  const fixed = (id, bid) => ({ id, name: id, bid: () => bid });
  // Both bid cost+5 every order they can afford: ties -> seat A wins leg,
  // and after the swap the other bot wins leg 2 => equal totals... unless
  // capacity runs out asymmetrically; use seed where both legs identical
  // (they are, same sequence) => draw with equal seat-A winnings.
  const log = BA.runDuel(fixed("x", 100), fixed("y", 100), "42"); // always > ceiling
  assert.equal(log.totals.A, 0);
  assert.equal(log.totals.B, 0);
  assert.equal(log.result, "draw");
  for (const leg of log.legs) {
    for (const r of leg.rounds) {
      assert.equal(r.winnerSeat, null);
      assert.equal(r.profit, 0);
      assert.deepEqual(r.capacityAfter, { A: 24, B: 24 });
    }
  }

  // Low bidder beats high bidder; winner pays capacity, earns bid - cost.
  const low = { id: "low", name: "low", bid: (s) => (s.capacityRemaining >= s.order.size && s.order.priceCeiling > s.cost ? s.cost + 1 : null) };
  const high = { id: "high", name: "high", bid: (s) => (s.capacityRemaining >= s.order.size && s.order.priceCeiling > s.cost ? s.order.priceCeiling : null) };
  const duel = BA.runDuel(low, high, "42");
  for (const leg of duel.legs) {
    for (const r of leg.rounds) {
      if (r.winnerSeat) {
        const winnerBid = r.bids[r.winnerSeat];
        assert.equal(r.profit, winnerBid - r.cost);
        assert.ok(r.profit >= 1);
      }
    }
  }
  assert.ok(duel.totals.A > 0, "low bidder should win orders");
});

test("tie at same valid bid goes to seat A in both legs", () => {
  const twin = (id) => ({
    id, name: id,
    bid: (s) => (s.capacityRemaining >= s.order.size && s.order.priceCeiling > s.cost + 2 ? s.cost + 3 : null),
  });
  const log = BA.runDuel(twin("p"), twin("q"), "42");
  let ties = 0;
  for (const leg of log.legs) {
    for (const r of leg.rounds) {
      if (r.valid.A && r.valid.B && r.bids.A === r.bids.B) {
        ties++;
        assert.equal(r.winnerSeat, "A");
        assert.match(r.reason, /seat priority/);
      }
    }
  }
  assert.ok(ties > 0, "expected at least one tie in this duel");
});

/* ------------------------------------------------------------- leaderboard */
test("leaderboard: every pair both seatings, W/D/L, league points, average", () => {
  const seeds = ["42", "43", "44"];
  const { rows, duels } = BA.runLeaderboard(null, seeds);
  const n = BA.BOTS.length;
  assert.equal(rows.length, n);
  // pairs * 2 seatings * seeds
  assert.equal(duels.length, ((n * (n - 1)) / 2) * 2 * seeds.length);
  for (const row of rows) {
    assert.equal(row.played, (n - 1) * 2 * seeds.length);
    assert.equal(row.wins + row.draws + row.losses, row.played);
    assert.equal(row.leaguePoints, row.wins * 3 + row.draws);
    assert.ok(Math.abs(row.averageScore - row.totalScore / row.played) < 1e-9);
  }
  // Sorted by league points desc, then average score desc.
  for (let i = 1; i < rows.length; i++) {
    assert.ok(
      rows[i - 1].leaguePoints > rows[i].leaguePoints ||
        (rows[i - 1].leaguePoints === rows[i].leaguePoints &&
          rows[i - 1].averageScore >= rows[i].averageScore - 1e-9),
      "rows out of order at " + i
    );
  }
  // Cross-check one pairing against a direct duel.
  const direct = BA.runDuel("taktik", "sprint", "42");
  const entry = duels.find((d) => d.botA === "taktik" && d.botB === "sprint" && d.seed === "42");
  assert.ok(entry);
  assert.deepEqual(entry.totals, direct.totals);
  assert.equal(entry.hash, direct.hash);
  // Deterministic: rerun gives identical table.
  const again = BA.runLeaderboard(null, seeds);
  assert.deepEqual(again.rows, rows);
});

/* ------------------------------------------------------- version comparison */
test("version comparison: same opponents/seeds, changed orders listed", () => {
  const cmp = BA.compareVersions("taktik", "taktik-v2", ["sprint", "marge", "zufall-fix"], ["42", "43", "44"]);
  assert.equal(cmp.perOpponent.length, 3);
  assert.equal(cmp.summary.X.played, 9);
  assert.equal(cmp.summary.Y.played, 9);
  assert.equal(cmp.scoreDiff, cmp.summary.Y.totalScore - cmp.summary.X.totalScore);
  for (const agg of cmp.perOpponent) {
    assert.equal(agg.duels.length, 3);
    assert.equal(agg.X.wins + agg.X.draws + agg.X.losses, 3);
    assert.equal(agg.Y.wins + agg.Y.draws + agg.Y.losses, 3);
  }
  // Identical versions change nothing.
  const same = BA.compareVersions("taktik", "taktik", ["sprint", "marge", "zufall-fix"], ["42"]);
  assert.equal(same.changedOrders.length, 0);
  assert.equal(same.scoreDiff, 0);
  // Every listed change really differs.
  for (const c of cmp.changedOrders) {
    assert.ok(
      c.xBid !== c.yBid || c.opponentBidX !== c.opponentBidY ||
        c.xWinner !== c.yWinner || c.xProfit !== c.yProfit,
      JSON.stringify(c)
    );
  }
});

/* --------------------------------------------------------- JSON round trip */
test("JSON export/import round trip preserves log and hash", () => {
  const log = BA.runDuel("taktik-v2", "zufall-fix", "1234");
  const text = BA.exportLog(log);
  const back = BA.importLog(text);
  assert.equal(BA.canonicalStringify(back), BA.canonicalStringify(log));
  assert.equal(back.hash, log.hash);
  // Re-exporting the import is stable.
  assert.equal(BA.exportLog(back), text);
});

test("import rejects tampered, truncated and foreign JSON", () => {
  const log = BA.runDuel("sprint", "marge", "42");
  const tampered = JSON.parse(BA.exportLog(log));
  tampered.totals.A += 100;
  assert.throws(() => BA.importLog(JSON.stringify(tampered)), /hash mismatch/);
  assert.throws(() => BA.importLog("{not json"), /not valid JSON/);
  assert.throws(() => BA.importLog(JSON.stringify({ hello: 1 })), /format/);
  const truncated = JSON.parse(BA.exportLog(log));
  truncated.legs[0].rounds.pop();
  truncated.hash = BA.hashLog(truncated); // even with a "fixed" hash
  assert.throws(() => BA.importLog(JSON.stringify(truncated)), /exactly 30 rounds/);
});

/* ------------------------------------------------------------ bot behavior */
test("bot personalities: Sprint bids cost+1, Marge demands margin, Zufall-fix is seeded", () => {
  const state = (over) => ({
    seed: "42", leg: 0, seat: "A", orderIndex: 0, ordersRemaining: 30,
    order: { size: 2, priceCeiling: 20 }, cost: 6, capacityRemaining: 24,
    ...over,
  });
  assert.equal(BA.getBot("sprint").bid(state()), 7);
  // Marge passes thin orders, bids high on fat ones.
  assert.equal(BA.getBot("marge").bid(state({ order: { size: 4, priceCeiling: 16 }, cost: 12 })), null);
  assert.ok(BA.getBot("marge").bid(state()) >= 16);
  // Nobody bids on an unprofitable order or without capacity.
  for (const bot of BA.BOTS) {
    assert.equal(bot.bid(state({ order: { size: 5, priceCeiling: 8 }, cost: 15 })), null, bot.id);
    assert.equal(bot.bid(state({ capacityRemaining: 1 })), null, bot.id);
  }
  // Zufall-fix varies by order index but repeats exactly for same state.
  const bids = new Set();
  for (let i = 0; i < 30; i++) {
    bids.add(BA.getBot("zufall-fix").bid(state({ orderIndex: i, ordersRemaining: 30 - i })));
  }
  assert.ok(bids.size > 3, "zufall-fix should not bid one constant value");
});

console.log("\n" + passed + " tests passed");
