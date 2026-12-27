/*
 * BotArena engine — sealed-bid delivery-order duels.
 *
 * Pure, deterministic, dependency-free. Runs in the browser as a classic
 * script (window.BotArena) and in Node via require() for tests, so the
 * exact code that ships in game/ is the code that is tested.
 *
 * Rules implemented (the arena's first discipline):
 *  - An order sequence is exactly 30 delivery orders. Each order needs
 *    1–5 capacity units and has a price ceiling of 8–28 points.
 *  - Each bot starts a leg with 24 capacity. Bot cost is 3 points per
 *    capacity unit, so fulfilling an order of size s costs 3*s points.
 *  - For every order both bots see the order size, the price ceiling and
 *    their own remaining capacity, then submit one hidden integer bid
 *    or pass (null).
 *  - A bid is valid iff it is an integer, > bot cost, <= price ceiling,
 *    and the bot still has enough capacity for the order.
 *  - The lowest valid bid wins the order; a tie is broken by fixed seat
 *    priority (seat A before seat B). The winner spends `size` capacity
 *    and earns bid - cost points. If neither bid is valid, nobody earns
 *    or spends anything.
 *  - The same 30-order sequence is played twice (two legs) with the bots'
 *    seats swapped and capacity reset to 24 for the second leg. The bot
 *    with the higher total score over both legs wins the duel; equal
 *    totals are a draw.
 *  - Determinism: the same seed and the same two bots always produce the
 *    byte-identical duel log (and therefore the same log hash).
 */
(function (global) {
  "use strict";

  var ORDERS_PER_SEQUENCE = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;
  var MIN_SIZE = 1;
  var MAX_SIZE = 5;
  var MIN_CEILING = 8;
  var MAX_CEILING = 28;
  var LOG_FORMAT = "botarena-duel-log";
  var LOG_VERSION = 1;

  /* ---------------------------------------------------------- seeded RNG */
  // xmur3 string hash -> mulberry32 PRNG. Small, fast, fully deterministic
  // across engines (only 32-bit integer ops and Math.imul).
  function xmur3(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }

  function mulberry32(a) {
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rngFromSeed(seed) {
    return mulberry32(xmur3(String(seed))());
  }

  // Deterministic 0..1 value for a tuple of parts (used by Zufall-fix so
  // its "randomness" is a pure function of the visible state).
  function hash01(parts) {
    var seedFn = xmur3(parts.join("|"));
    return mulberry32(seedFn())();
  }

  /* ------------------------------------------------------------- orders */
  function generateOrders(seed) {
    var rng = rngFromSeed("botarena-orders:" + String(seed));
    var orders = [];
    for (var i = 0; i < ORDERS_PER_SEQUENCE; i++) {
      orders.push({
        index: i,
        size: MIN_SIZE + Math.floor(rng() * (MAX_SIZE - MIN_SIZE + 1)),
        priceCeiling:
          MIN_CEILING + Math.floor(rng() * (MAX_CEILING - MIN_CEILING + 1)),
      });
    }
    return orders;
  }

  function orderCost(order) {
    return COST_PER_UNIT * order.size;
  }

  /* --------------------------------------------------------- bid validity */
  // Returns { valid: boolean, reason: string }. `bid` is null for pass.
  function checkBid(bid, order, capacityRemaining) {
    var cost = orderCost(order);
    if (bid === null || bid === undefined) {
      return { valid: false, passed: true, reason: "pass" };
    }
    if (typeof bid !== "number" || !Number.isInteger(bid)) {
      return { valid: false, passed: false, reason: "bid is not an integer" };
    }
    if (capacityRemaining < order.size) {
      return {
        valid: false,
        passed: false,
        reason:
          "insufficient capacity (" + capacityRemaining + " < " + order.size + ")",
      };
    }
    if (bid <= cost) {
      return {
        valid: false,
        passed: false,
        reason: "bid " + bid + " is not above bot cost " + cost,
      };
    }
    if (bid > order.priceCeiling) {
      return {
        valid: false,
        passed: false,
        reason: "bid " + bid + " exceeds price ceiling " + order.priceCeiling,
      };
    }
    return { valid: true, passed: false, reason: "valid bid" };
  }

  /* ---------------------------------------------------------------- bots */
  // Bot interface: bid(visibleState) -> integer bid, or null to pass.
  // visibleState = {
  //   seed,            // duel seed (string)
  //   leg,             // 0 or 1
  //   seat,            // "A" or "B" (seat occupied in this leg)
  //   orderIndex,      // 0..29 within the sequence
  //   ordersRemaining, // including the current order (30..1)
  //   order: { size, priceCeiling },
  //   cost,            // 3 * size
  //   capacityRemaining // own remaining capacity in this leg
  // }
  // Bots must be pure functions of this state: no Date, no Math.random,
  // no hidden mutable state. That is what makes every duel replayable.

  function canBid(state) {
    return (
      state.capacityRemaining >= state.order.size &&
      state.order.priceCeiling > state.cost
    );
  }

  var BOTS = [
    {
      id: "sprint",
      name: "Sprint",
      version: "v1",
      family: "Sprint",
      tagline: "Low-price volume grabber",
      description:
        "Always bids the lowest valid price (cost + 1) whenever it has " +
        "capacity. Wins almost every contested order but earns only " +
        "1 point per order, and burns capacity early.",
      bid: function (state) {
        if (!canBid(state)) return null;
        return state.cost + 1;
      },
    },
    {
      id: "sprint-v2",
      name: "Sprint v2",
      version: "v2",
      family: "Sprint",
      tagline: "Volume grabber that skips 1-point marathons",
      description:
        "Like Sprint, but passes on large orders (size 4–5) while many " +
        "orders remain, saving capacity for cheaper wins later.",
      bid: function (state) {
        if (!canBid(state)) return null;
        if (state.order.size >= 4 && state.ordersRemaining > 10) return null;
        return state.cost + 1;
      },
    },
    {
      id: "marge",
      name: "Marge",
      version: "v1",
      family: "Marge",
      tagline: "Margin first",
      description:
        "Only bids when the ceiling leaves at least 2 points of margin " +
        "per capacity unit, and then bids near the ceiling (cost + 75% " +
        "of the available margin). Rarely wins against aggressive bots, " +
        "but every win pays well.",
      bid: function (state) {
        if (!canBid(state)) return null;
        var margin = state.order.priceCeiling - state.cost;
        if (margin < 2 * state.order.size) return null;
        return state.cost + Math.ceil(margin * 0.75);
      },
    },
    {
      id: "marge-v2",
      name: "Marge v2",
      version: "v2",
      family: "Marge",
      tagline: "Margin first, less picky late in the leg",
      description:
        "Like Marge, but in the last 8 orders it accepts half the " +
        "margin per unit (1 point instead of 2), because unused " +
        "capacity is worthless at the end of a leg. It still bids " +
        "near the ceiling, so a late win still pays.",
      bid: function (state) {
        if (!canBid(state)) return null;
        var margin = state.order.priceCeiling - state.cost;
        var required = state.ordersRemaining <= 8 ? 1 : 2;
        if (margin < required * state.order.size) return null;
        return state.cost + Math.ceil(margin * 0.75);
      },
    },
    {
      id: "taktik",
      name: "Taktik",
      version: "v1",
      family: "Taktik",
      tagline: "Adapts to remaining capacity and orders",
      description:
        "Compares remaining capacity with orders left. Capacity-rich " +
        "late in a leg it bids low to convert spare capacity into " +
        "points; capacity-poor early it demands a healthy margin and " +
        "passes on thin orders.",
      bid: function (state) {
        if (!canBid(state)) return null;
        var margin = state.order.priceCeiling - state.cost;
        var perOrder = state.capacityRemaining / state.ordersRemaining;
        if (perOrder >= 1.6) return state.cost + 1; // spare capacity: grab
        if (perOrder >= 1.0) {
          // balanced: take a modest slice of the margin
          if (margin < state.order.size) return null;
          return state.cost + Math.max(1, Math.ceil(margin * 0.35));
        }
        // scarce capacity: only well-paid orders
        if (margin < 3 * state.order.size) return null;
        return state.cost + Math.ceil(margin * 0.6);
      },
    },
    {
      id: "taktik-v2",
      name: "Taktik v2",
      version: "v2",
      family: "Taktik",
      tagline: "Taktik, tuned: prices the margin, not just the win",
      description:
        "A tuned Taktik that learned v1's lesson: winning cheaply " +
        "burns capacity and lets the opponent monopolise the rest. " +
        "v2 always claims a share of the available margin — 30% when " +
        "capacity-rich, 50% when balanced, 70% when scarce — so its " +
        "wins pay more even if it wins slightly fewer orders.",
      bid: function (state) {
        if (!canBid(state)) return null;
        var margin = state.order.priceCeiling - state.cost;
        var perOrder = state.capacityRemaining / state.ordersRemaining;
        if (perOrder >= 1.6) {
          return state.cost + Math.max(1, Math.ceil(margin * 0.3));
        }
        if (perOrder >= 0.9) {
          if (margin < state.order.size) return null;
          return state.cost + Math.ceil(margin * 0.5);
        }
        if (margin < 3 * state.order.size) return null;
        return state.cost + Math.ceil(margin * 0.7);
      },
    },
    {
      id: "zufall-fix",
      name: "Zufall-fix",
      version: "v1",
      family: "Zufall-fix",
      tagline: "Seeded pseudo-random",
      description:
        "Looks random, is not: its bid is a hash of seed, leg, seat and " +
        "order index. Passes about 20% of biddable orders, otherwise " +
        "bids uniformly between cost + 1 and the ceiling. Same seed, " +
        "same bids, every time.",
      bid: function (state) {
        if (!canBid(state)) return null;
        var r = hash01([
          "zufall-fix",
          state.seed,
          state.leg,
          state.seat,
          state.orderIndex,
          state.order.size,
          state.order.priceCeiling,
        ]);
        if (r < 0.2) return null;
        var span = state.order.priceCeiling - state.cost; // >= 1 here
        return state.cost + 1 + Math.floor(((r - 0.2) / 0.8) * span);
      },
    },
  ];

  function getBot(id) {
    for (var i = 0; i < BOTS.length; i++) {
      if (BOTS[i].id === id) return BOTS[i];
    }
    throw new Error("unknown bot id: " + id);
  }

  // Accept a bot id, a bot object from BOTS, or any {id, name, bid} object
  // (so developers and tests can duel custom bots through the same engine).
  function resolveBot(bot) {
    if (typeof bot === "string") return getBot(bot);
    if (bot && typeof bot.bid === "function") {
      return {
        id: bot.id || "custom",
        name: bot.name || bot.id || "Custom bot",
        version: bot.version || "custom",
        bid: bot.bid,
      };
    }
    throw new Error("bot must be an id or an object with a bid(state) function");
  }

  /* ------------------------------------------------------------ duel core */
  function playLeg(orders, seatABot, seatBBot, seed, leg) {
    var capacity = { A: START_CAPACITY, B: START_CAPACITY };
    var score = { A: 0, B: 0 };
    var rounds = [];

    for (var i = 0; i < orders.length; i++) {
      var order = orders[i];
      var cost = orderCost(order);
      var bots = { A: seatABot, B: seatBBot };
      var bids = {};
      var checks = {};

      ["A", "B"].forEach(function (seat) {
        var state = {
          seed: String(seed),
          leg: leg,
          seat: seat,
          orderIndex: i,
          ordersRemaining: orders.length - i,
          order: { size: order.size, priceCeiling: order.priceCeiling },
          cost: cost,
          capacityRemaining: capacity[seat],
        };
        var bid = bots[seat].bid(state);
        bids[seat] = bid === undefined ? null : bid;
        checks[seat] = checkBid(bids[seat], order, capacity[seat]);
      });

      var winnerSeat = null;
      var reason;
      var aOk = checks.A.valid;
      var bOk = checks.B.valid;
      if (aOk && bOk) {
        if (bids.A < bids.B) {
          winnerSeat = "A";
          reason =
            seatABot.name + " wins with the lower valid bid (" +
            bids.A + " < " + bids.B + ").";
        } else if (bids.B < bids.A) {
          winnerSeat = "B";
          reason =
            seatBBot.name + " wins with the lower valid bid (" +
            bids.B + " < " + bids.A + ").";
        } else {
          winnerSeat = "A"; // fixed seat priority: A before B
          reason =
            "Tie at " + bids.A + " — fixed seat priority gives the order " +
            "to seat A (" + seatABot.name + ").";
        }
      } else if (aOk || bOk) {
        winnerSeat = aOk ? "A" : "B";
        var loserSeat = aOk ? "B" : "A";
        reason =
          bots[winnerSeat].name + " wins with the only valid bid (" +
          bids[winnerSeat] + "); " + bots[loserSeat].name + ": " +
          checks[loserSeat].reason + ".";
      } else {
        reason =
          "No valid bid — " + seatABot.name + ": " + checks.A.reason +
          "; " + seatBBot.name + ": " + checks.B.reason + ".";
      }

      var profit = 0;
      if (winnerSeat) {
        profit = bids[winnerSeat] - cost;
        capacity[winnerSeat] -= order.size;
        score[winnerSeat] += profit;
      }

      rounds.push({
        leg: leg,
        orderIndex: i,
        size: order.size,
        priceCeiling: order.priceCeiling,
        cost: cost,
        bids: { A: bids.A, B: bids.B },
        valid: { A: aOk, B: bOk },
        bidReasons: { A: checks.A.reason, B: checks.B.reason },
        winnerSeat: winnerSeat,
        winnerBotId: winnerSeat ? bots[winnerSeat].id : null,
        profit: profit,
        capacityAfter: { A: capacity.A, B: capacity.B },
        scoreAfter: { A: score.A, B: score.B },
        reason: reason,
      });
    }

    return {
      leg: leg,
      seatA: seatABot.id,
      seatB: seatBBot.id,
      rounds: rounds,
      score: { A: score.A, B: score.B },
      capacityLeft: { A: capacity.A, B: capacity.B },
    };
  }

  // Run a full duel: leg 0 botA in seat A, leg 1 seats swapped, same
  // 30-order sequence, capacity reset. Returns the complete duel log.
  function runDuel(botAInput, botBInput, seed) {
    var botA = resolveBot(botAInput);
    var botB = resolveBot(botBInput);
    var seedStr = String(seed);
    var orders = generateOrders(seedStr);

    var leg0 = playLeg(orders, botA, botB, seedStr, 0);
    var leg1 = playLeg(orders, botB, botA, seedStr, 1);

    // Totals per bot (not per seat): botA sits in A in leg 0, B in leg 1.
    var totalA = leg0.score.A + leg1.score.B;
    var totalB = leg0.score.B + leg1.score.A;
    var winnerBotId = totalA > totalB ? botA.id : totalB > totalA ? botB.id : null;

    var log = {
      format: LOG_FORMAT,
      version: LOG_VERSION,
      seed: seedStr,
      bots: {
        A: { id: botA.id, name: botA.name, version: botA.version },
        B: { id: botB.id, name: botB.name, version: botB.version },
      },
      rules: {
        ordersPerSequence: ORDERS_PER_SEQUENCE,
        legs: 2,
        startCapacity: START_CAPACITY,
        costPerUnit: COST_PER_UNIT,
      },
      orders: orders,
      legs: [leg0, leg1],
      totals: { A: totalA, B: totalB },
      winnerBotId: winnerBotId,
      result:
        winnerBotId === null
          ? "draw"
          : winnerBotId === botA.id
            ? "A"
            : "B",
    };
    log.hash = hashLog(log);
    return log;
  }

  /* --------------------------------------------------------------- hashing */
  // Canonical JSON: object keys sorted recursively, so the hash depends
  // only on content, never on key insertion order.
  function canonicalStringify(value) {
    if (value === null || typeof value !== "object") {
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      return "[" + value.map(canonicalStringify).join(",") + "]";
    }
    var keys = Object.keys(value).sort();
    return (
      "{" +
      keys
        .map(function (k) {
          return JSON.stringify(k) + ":" + canonicalStringify(value[k]);
        })
        .join(",") +
      "}"
    );
  }

  // FNV-1a 64-bit over the canonical log (excluding the hash field itself).
  function hashLog(log) {
    var copy = {};
    Object.keys(log).forEach(function (k) {
      if (k !== "hash") copy[k] = log[k];
    });
    var text = canonicalStringify(copy);
    var hash = 0xcbf29ce484222325n;
    var prime = 0x100000001b3n;
    var mask = 0xffffffffffffffffn;
    for (var i = 0; i < text.length; i++) {
      // UTF-16 code units are fine: the log is ASCII by construction
      // except bot names, and this is identical in every JS engine.
      hash ^= BigInt(text.charCodeAt(i) & 0xff);
      hash = (hash * prime) & mask;
      hash ^= BigInt((text.charCodeAt(i) >> 8) & 0xff);
      hash = (hash * prime) & mask;
    }
    return hash.toString(16).padStart(16, "0");
  }

  function shortHash(log) {
    return (log.hash || hashLog(log)).slice(0, 12);
  }

  /* ------------------------------------------------------ export / import */
  function exportLog(log) {
    return JSON.stringify(log, null, 2);
  }

  // Parse and validate an imported duel log. Throws with a readable
  // message on any problem; returns the log with a verified hash.
  function importLog(text) {
    var log;
    try {
      log = JSON.parse(text);
    } catch (e) {
      throw new Error("not valid JSON: " + e.message);
    }
    if (!log || log.format !== LOG_FORMAT) {
      throw new Error('missing format "' + LOG_FORMAT + '"');
    }
    if (!Array.isArray(log.orders) || log.orders.length !== ORDERS_PER_SEQUENCE) {
      throw new Error("log must contain exactly " + ORDERS_PER_SEQUENCE + " orders");
    }
    if (!Array.isArray(log.legs) || log.legs.length !== 2) {
      throw new Error("log must contain exactly 2 legs");
    }
    log.legs.forEach(function (leg, li) {
      if (!Array.isArray(leg.rounds) || leg.rounds.length !== ORDERS_PER_SEQUENCE) {
        throw new Error(
          "leg " + li + " must contain exactly " + ORDERS_PER_SEQUENCE + " rounds"
        );
      }
    });
    if (typeof log.seed !== "string" || !log.bots || !log.bots.A || !log.bots.B) {
      throw new Error("log is missing seed or bot identities");
    }
    var recomputed = hashLog(log);
    if (log.hash && log.hash !== recomputed) {
      throw new Error(
        "hash mismatch: log claims " + log.hash + " but content hashes to " +
          recomputed + " (the log was modified)"
      );
    }
    log.hash = recomputed;
    return log;
  }

  /* ----------------------------------------------------------- leaderboard */
  // Round-robin over the given bots (default: all built-ins). Every
  // unordered pair plays `seeds.length` duels in each seating (A vs B and
  // B vs A), because seat priority makes seating matter. League points:
  // win 3, draw 1, loss 0. Average score is per duel played.
  function runLeaderboard(botIds, seeds) {
    var ids = botIds && botIds.length ? botIds.slice() : BOTS.map(function (b) { return b.id; });
    var seedList = seeds && seeds.length ? seeds.map(String) : ["42"];
    var table = {};
    ids.forEach(function (id) {
      table[id] = {
        botId: id,
        name: getBot(id).name,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        leaguePoints: 0,
        totalScore: 0,
        averageScore: 0,
      };
    });

    var duels = [];
    for (var i = 0; i < ids.length; i++) {
      for (var j = i + 1; j < ids.length; j++) {
        seedList.forEach(function (seed) {
          [[ids[i], ids[j]], [ids[j], ids[i]]].forEach(function (pair) {
            var log = runDuel(pair[0], pair[1], seed);
            duels.push({
              seed: seed,
              botA: pair[0],
              botB: pair[1],
              totals: log.totals,
              result: log.result,
              hash: log.hash,
            });
            var rowA = table[pair[0]];
            var rowB = table[pair[1]];
            rowA.played++;
            rowB.played++;
            rowA.totalScore += log.totals.A;
            rowB.totalScore += log.totals.B;
            if (log.result === "A") {
              rowA.wins++; rowB.losses++; rowA.leaguePoints += 3;
            } else if (log.result === "B") {
              rowB.wins++; rowA.losses++; rowB.leaguePoints += 3;
            } else {
              rowA.draws++; rowB.draws++;
              rowA.leaguePoints += 1; rowB.leaguePoints += 1;
            }
          });
        });
      }
    }

    var rows = ids.map(function (id) {
      var row = table[id];
      row.averageScore = row.played ? row.totalScore / row.played : 0;
      return row;
    });
    rows.sort(function (x, y) {
      return (
        y.leaguePoints - x.leaguePoints ||
        y.averageScore - x.averageScore ||
        y.wins - x.wins ||
        x.name.localeCompare(y.name)
      );
    });
    return { rows: rows, duels: duels, seeds: seedList };
  }

  /* ---------------------------------------------------- version comparison */
  // Bot version X and version Y each face the same three opponents on the
  // same seeds, always from seat A (the duel itself swaps seats per leg).
  // Reports per-opponent aggregates plus every individual order whose
  // outcome (winner, bids or profit) changed between X and Y.
  function compareVersions(botXId, botYId, opponentIds, seeds) {
    var seedList = seeds && seeds.length ? seeds.map(String) : ["42"];
    var perOpponent = [];
    var changedOrders = [];
    var summary = {
      X: { wins: 0, draws: 0, losses: 0, totalScore: 0, played: 0 },
      Y: { wins: 0, draws: 0, losses: 0, totalScore: 0, played: 0 },
    };

    opponentIds.forEach(function (oppId) {
      var agg = {
        opponentId: oppId,
        opponentName: getBot(oppId).name,
        X: { wins: 0, draws: 0, losses: 0, totalScore: 0, opponentScore: 0 },
        Y: { wins: 0, draws: 0, losses: 0, totalScore: 0, opponentScore: 0 },
        duels: [],
      };
      seedList.forEach(function (seed) {
        var logX = runDuel(botXId, oppId, seed);
        var logY = runDuel(botYId, oppId, seed);
        agg.duels.push({
          seed: seed,
          xTotals: logX.totals,
          yTotals: logY.totals,
          xResult: logX.result,
          yResult: logY.result,
          xHash: logX.hash,
          yHash: logY.hash,
        });
        [["X", logX], ["Y", logY]].forEach(function (pair) {
          var key = pair[0];
          var log = pair[1];
          agg[key].totalScore += log.totals.A;
          agg[key].opponentScore += log.totals.B;
          summary[key].totalScore += log.totals.A;
          summary[key].played++;
          if (log.result === "A") { agg[key].wins++; summary[key].wins++; }
          else if (log.result === "B") { agg[key].losses++; summary[key].losses++; }
          else { agg[key].draws++; summary[key].draws++; }
        });

        // Order-by-order diff. Both duels share the same order sequence
        // (same seed); the version bot sits in seat A in leg 0 and seat B
        // in leg 1, the opponent in the other seat.
        for (var leg = 0; leg < 2; leg++) {
          for (var oi = 0; oi < ORDERS_PER_SEQUENCE; oi++) {
            var rx = logX.legs[leg].rounds[oi];
            var ry = logY.legs[leg].rounds[oi];
            var versionSeat = leg === 0 ? "A" : "B";
            var oppSeat = leg === 0 ? "B" : "A";
            var changed =
              rx.winnerSeat !== ry.winnerSeat ||
              rx.bids[versionSeat] !== ry.bids[versionSeat] ||
              rx.bids[oppSeat] !== ry.bids[oppSeat] ||
              rx.profit !== ry.profit;
            if (changed) {
              changedOrders.push({
                opponentId: oppId,
                opponentName: getBot(oppId).name,
                seed: seed,
                leg: leg,
                orderIndex: oi,
                size: rx.size,
                priceCeiling: rx.priceCeiling,
                xBid: rx.bids[versionSeat],
                yBid: ry.bids[versionSeat],
                opponentBidX: rx.bids[oppSeat],
                opponentBidY: ry.bids[oppSeat],
                xWinner: rx.winnerSeat === null ? "none" : rx.winnerSeat === versionSeat ? "version" : "opponent",
                yWinner: ry.winnerSeat === null ? "none" : ry.winnerSeat === versionSeat ? "version" : "opponent",
                xProfit: rx.winnerSeat === versionSeat ? rx.profit : 0,
                yProfit: ry.winnerSeat === versionSeat ? ry.profit : 0,
              });
            }
          }
        }
      });
      perOpponent.push(agg);
    });

    return {
      botX: { id: botXId, name: getBot(botXId).name },
      botY: { id: botYId, name: getBot(botYId).name },
      seeds: seedList,
      perOpponent: perOpponent,
      summary: summary,
      scoreDiff: summary.Y.totalScore - summary.X.totalScore,
      changedOrders: changedOrders,
    };
  }

  var api = {
    ORDERS_PER_SEQUENCE: ORDERS_PER_SEQUENCE,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    BOTS: BOTS,
    getBot: getBot,
    generateOrders: generateOrders,
    orderCost: orderCost,
    checkBid: checkBid,
    runDuel: runDuel,
    hashLog: hashLog,
    shortHash: shortHash,
    canonicalStringify: canonicalStringify,
    exportLog: exportLog,
    importLog: importLog,
    runLeaderboard: runLeaderboard,
    compareVersions: compareVersions,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  global.BotArena = api;
})(typeof window !== "undefined" ? window : globalThis);
