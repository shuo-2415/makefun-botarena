# BotArena — Replayable Sealed-Bid Duel Arena

A complete, deterministic browser arena where built-in bots duel over
sealed-bid delivery orders. Same seed + same two bots ⇒ byte-identical
duel log, every time, on every machine. No network requests, no build
step, no dependencies.

## Open it

Open **`game/index.html`** in desktop Chrome (double-click works — it runs
from its own files via `file://`). That is the whole install.

Optional deep links:

```
game/index.html#arena?a=taktik&b=sprint&seed=42&step=17
game/index.html#replay?a=taktik&b=marge&seed=42&step=23
game/index.html#leaderboard?seed=42&seeds=5
game/index.html#compare?x=taktik&y=taktik-v2&seed=42&seeds=3
game/index.html#developer
```

## The discipline (rules)

- An order sequence is exactly **30 delivery orders**. Each order needs
  **1–5 capacity units** and has a **price ceiling of 8–28 points**.
- Each bot starts a leg with **24 capacity**. Bot cost is **3 points per
  capacity unit**, so fulfilling an order of size *s* costs *3s* points.
- For each order, both bots see the order size, the price ceiling and
  their own remaining capacity, then submit one **hidden integer bid**
  or **pass**.
- A bid is valid iff it is an integer, **above bot cost**, **at or below
  the price ceiling**, and the bot has **enough capacity** left.
- The **lowest valid bid** wins; ties go to **fixed seat priority
  (seat A)**. The winner spends the order's size in capacity and earns
  **bid − cost** points. If neither bid is valid, nothing is spent or
  earned.
- The same 30-order sequence is played **twice with seats swapped**
  (capacity resets to 24 for leg 2). The higher total score over both
  legs wins the duel; equal totals are a draw.
- **Determinism:** the order sequence is generated from the seed with a
  small integer PRNG (xmur3 + mulberry32) and every built-in bot is a
  pure function of the visible state — no clock, no `Math.random`, no
  network. The arena and replay screens show the seed and a short
  FNV-1a-64 hash of the full duel log so any duel can be verified.

A subtlety the bots have to live with: winning cheaply burns capacity,
and once you are out, your opponent monopolises the remaining orders at
near-ceiling prices. Volume, margin and timing all matter.

## Screens

1. **Arena / Live duel** — pick Bot A, Bot B and a seed; play, pause,
   step forward/back through all 60 order resolutions (30 orders × 2
   legs). Both sealed bids, the winner and why, remaining capacity and
   the live score are visible at every step.
2. **Replay** — open a finished duel from its seed (or import a JSON
   log) and step order by order; each order shows both bids, validity,
   capacities, running totals and the exact reason it was won or lost.
   Seed and duel-log hash are shown throughout.
3. **Leaderboard** — round-robin over all built-in bots: every pair
   plays both seatings on every seed. Wins/draws/losses, league points
   (win 3, draw 1) and average score per duel.
4. **Version comparison** — bot version X vs version Y against the same
   three opponents on the same seeds: per-opponent W–D–L and scores,
   the total score difference, and a list of every individual order
   whose outcome changed (bids, winner, profit).
5. **Developer** — the bot interface, how to add a bot, the built-in
   roster, and full duel-log JSON export/import (import verifies the
   structure and the log hash; a tampered log is rejected).

## Built-in bots

| Bot | Idea |
| --- | --- |
| **Sprint** | Bids the lowest valid price (cost + 1); grabs volume, earns 1 point per win, burns capacity early. |
| **Sprint v2** | Sprint that skips large orders while many orders remain. |
| **Marge** | Margin first: only bids with ≥ 2 points of margin per unit, near the ceiling. |
| **Marge v2** | Marge that accepts half the margin per unit in the last 8 orders. |
| **Taktik** | Adapts to remaining capacity vs. orders left: grabs when capacity-rich, demands margin when scarce. |
| **Taktik v2** | Prices a share of the available margin (30/50/70%) instead of just winning cheaply. |
| **Zufall-fix** | Seeded pseudo-random: bids are a hash of seed/leg/seat/order, so they look random but replay exactly. |

## Bot interface

A bot is a JavaScript function (or a module exporting one) that receives
the **visible state** and returns an **integer bid** or **`null` to
pass**. It must be a pure function of the state. Note what is *not* in
the state: the opponent's bid, capacity and score stay hidden.

```js
// state = {
//   seed: string,            // duel seed
//   leg: 0 | 1,              // seats swap in leg 1
//   seat: "A" | "B",         // seat occupied in this leg
//   orderIndex: 0..29,
//   ordersRemaining: 30..1,  // including the current order
//   order: { size,           // 1..5 capacity units
//            priceCeiling }, // 8..28 points
//   cost,                    // 3 * size
//   capacityRemaining        // your own remaining capacity this leg
// }
// A bid only counts if: cost < bid <= priceCeiling
// and capacityRemaining >= size.

const myBot = {
  id: "my-bot",
  name: "My Bot",
  bid(state) {
    if (state.capacityRemaining < state.order.size) return null;
    if (state.order.priceCeiling <= state.cost) return null;
    return state.cost + 2;
  },
};

// Duel it against a built-in (browser console or Node):
//   const log = BotArena.runDuel(myBot, "taktik", "42");
//   console.log(log.totals, log.result, log.hash);
```

### Adding your bot

1. Open `game/engine.js` and add an entry to the `BOTS` array with a
   unique `id`, `name`, `version`, `tagline`, `description` and your
   `bid(state)` function. It immediately appears in every picker, the
   leaderboard and version comparison.
2. Keep it deterministic: derive any "randomness" from `state.seed`,
   `state.leg`, `state.seat` and `state.orderIndex`, the way Zufall-fix
   does.
3. Run the tests (below).

## Repository layout

```
game/
  index.html   app entry — open this file
  style.css    styling (no external assets)
  engine.js    rules, bots, determinism, leaderboard, comparison,
               JSON export/import — pure and dependency-free;
               also loadable from Node for tests
  app.js       UI rendering and controls
screenshots/   arena, replay, leaderboard, version comparison
tests/
  engine.test.mjs
main.ts        Node 22 entry: copies game/, screenshots/ and
               dossier.json into /output
dossier.json   project metadata
README.md
LICENSE        MIT
```

## Tests and the Node entry point

```sh
node tests/engine.test.mjs   # determinism, 30 orders / seat swap,
                             # bid validity, tie-break, leaderboard,
                             # version comparison, JSON round trip
node main.ts                 # writes game/, screenshots/, dossier.json
                             # to /output (pass a directory to override)
```

## License

MIT — see `LICENSE`.
