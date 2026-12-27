/*
 * BotArena UI. All game logic lives in engine.js (window.BotArena);
 * this file only renders state and wires controls. No network requests.
 *
 * Deep links (also used to capture the screenshots in ../screenshots):
 *   index.html#arena?a=taktik&b=sprint&seed=42&step=17
 *   index.html#replay?a=taktik&b=marge&seed=42&step=23
 *   index.html#leaderboard?seed=42&seeds=5
 *   index.html#compare?x=taktik&y=taktik-v2&seed=42&seeds=3
 *   index.html#developer
 */
(function () {
  "use strict";
  var BA = window.BotArena;

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtBid(bid) { return bid === null || bid === undefined ? "pass" : String(bid); }

  /* ------------------------------------------------------------ deep link */
  function parseHash() {
    var raw = location.hash.replace(/^#/, "");
    var parts = raw.split("?");
    var params = {};
    if (parts[1]) {
      parts[1].split("&").forEach(function (kv) {
        var i = kv.indexOf("=");
        if (i > 0) params[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1));
      });
    }
    return { tab: parts[0] || "arena", params: params };
  }
  var initial = parseHash();

  /* ---------------------------------------------------------------- tabs */
  var tabs = document.querySelectorAll(".tab");
  function showTab(name) {
    tabs.forEach(function (t) { t.classList.toggle("active", t.dataset.tab === name); });
    ["arena", "replay", "leaderboard", "compare", "developer"].forEach(function (n) {
      $("tab-" + n).classList.toggle("active", n === name);
    });
  }
  tabs.forEach(function (t) {
    t.addEventListener("click", function () {
      showTab(t.dataset.tab);
      history.replaceState(null, "", "#" + t.dataset.tab);
    });
  });

  /* ------------------------------------------------------------- pickers */
  function fillBotSelect(select, selectedId) {
    select.innerHTML = BA.BOTS.map(function (b) {
      return '<option value="' + esc(b.id) + '"' +
        (b.id === selectedId ? " selected" : "") + ">" + esc(b.name) + "</option>";
    }).join("");
  }
  function botTagline(id) {
    try { return BA.getBot(id).tagline; } catch (e) { return ""; }
  }

  /* ------------------------------------------------------- duel view model */
  // Flatten a duel log into 60 rounds and precompute, for every prefix
  // length k (0..60), each bot's cumulative score. Bot A = log.bots.A
  // (seat A in leg 1, seat B in leg 2), Bot B = log.bots.B.
  function viewModel(log) {
    var flat = log.legs[0].rounds.concat(log.legs[1].rounds);
    var prefix = [{ A: 0, B: 0 }];
    flat.forEach(function (r, i) {
      var prev = prefix[i];
      var next = { A: prev.A, B: prev.B };
      if (r.winnerSeat) {
        var winnerIsBotA = (r.leg === 0 && r.winnerSeat === "A") ||
                           (r.leg === 1 && r.winnerSeat === "B");
        if (winnerIsBotA) next.A += r.profit; else next.B += r.profit;
      }
      prefix.push(next);
    });
    return { log: log, flat: flat, prefix: prefix };
  }

  // Capacity of each BOT at a given step (current leg only; resets to 24
  // at the start of each leg).
  function capacitiesAt(vm, step) {
    if (step === 0 || step === 30) return { A: BA.START_CAPACITY, B: BA.START_CAPACITY };
    var r = vm.flat[step - 1];
    if (r.leg === 0) return { A: r.capacityAfter.A, B: r.capacityAfter.B };
    return { A: r.capacityAfter.B, B: r.capacityAfter.A };
  }

  function resultText(log) {
    if (log.result === "draw") {
      return "Draw " + log.totals.A + " – " + log.totals.B;
    }
    var winner = log.result === "A" ? log.bots.A : log.bots.B;
    return winner.name + " wins " + log.totals.A + " – " + log.totals.B;
  }

  /* ================================================================ ARENA */
  var arena = { vm: null, step: 0, timer: null };

  function arenaLoad(step) {
    var a = $("arena-bot-a").value;
    var b = $("arena-bot-b").value;
    var seed = $("arena-seed").value.trim() || "42";
    arena.vm = viewModel(BA.runDuel(a, b, seed));
    arena.step = Math.max(0, Math.min(60, step || 0));
    arenaStop();
    arenaRender();
  }

  function arenaStop() {
    if (arena.timer) { clearInterval(arena.timer); arena.timer = null; }
    $("arena-play").textContent = "▶ Play";
  }

  function bidChip(round, seat) {
    var bid = round.bids[seat];
    if (bid === null) return '<span class="bid-chip pass">pass</span>';
    var cls = round.winnerSeat === seat ? "bid-chip win"
      : round.valid[seat] ? "bid-chip" : "bid-chip invalid";
    return '<span class="' + cls + '">' + bid + "</span>";
  }

  function botCardHTML(bot, seatLabel, score, capacity, lastRound, seatInRound, isWinner) {
    var pct = Math.round((capacity / BA.START_CAPACITY) * 100);
    var last = "—";
    if (lastRound) {
      last = bidChip(lastRound, seatInRound) +
        (lastRound.winnerSeat === seatInRound
          ? " <strong>won +" + lastRound.profit + "</strong>"
          : lastRound.bids[seatInRound] === null ? ""
          : lastRound.valid[seatInRound] ? " lost" : " " + esc(lastRound.bidReasons[seatInRound]));
    }
    return (
      '<div class="seat">' + esc(seatLabel) + "</div>" +
      '<div class="name">' + esc(bot.name) + "</div>" +
      '<div class="tagline">' + esc(botTagline(bot.id)) + "</div>" +
      '<div class="big-score">' + score + "</div>" +
      '<div class="score-label">points (both legs)</div>' +
      '<div class="capacity-bar"><div class="capacity-fill" style="width:' + pct + '%"></div></div>' +
      '<div class="capacity-text">capacity left this leg: <strong>' + capacity + " / " +
        BA.START_CAPACITY + "</strong></div>" +
      '<div class="last-bid">last bid: ' + last + "</div>"
    );
  }

  function arenaRender() {
    var vm = arena.vm;
    var log = vm.log;
    var step = arena.step;
    var leg = step >= 30 ? 1 : 0;
    var last = step > 0 ? vm.flat[step - 1] : null;
    var next = step < 60 ? vm.flat[step] : null;
    var scores = vm.prefix[step];
    var caps = capacitiesAt(vm, step);

    $("arena-meta-seed").textContent = log.seed;
    $("arena-meta-hash").textContent = BA.shortHash(log);
    $("arena-meta-hash").title = "Full FNV-1a-64 hash: " + log.hash;
    $("arena-meta-progress").textContent = "Order " + step + " / 60 revealed";
    $("arena-meta-leg").textContent = step === 60
      ? "Duel finished"
      : "Leg " + (leg + 1) + " of 2 · " + (leg === 0
          ? log.bots.A.name + " in seat A, " + log.bots.B.name + " in seat B"
          : "seats swapped: " + log.bots.B.name + " in seat A, " + log.bots.A.name + " in seat B");
    $("arena-meta-result").textContent = step === 60 ? resultText(log) : "";
    $("arena-th-a").textContent = log.bots.A.name + " bid";
    $("arena-th-b").textContent = log.bots.B.name + " bid";

    var seatOfA = last ? (last.leg === 0 ? "A" : "B") : "A";
    var seatOfB = last ? (last.leg === 0 ? "B" : "A") : "B";
    var cardA = $("arena-card-a");
    var cardB = $("arena-card-b");
    cardA.className = "bot-card card seat-a" +
      (last && last.winnerSeat === seatOfA ? " winner-flash" : "");
    cardB.className = "bot-card card seat-b" +
      (last && last.winnerSeat === seatOfB ? " winner-flash" : "");
    cardA.innerHTML = botCardHTML(log.bots.A,
      "Bot A · seat " + (leg === 0 ? "A" : "B") + " this leg",
      scores.A, caps.A, last, seatOfA);
    cardB.innerHTML = botCardHTML(log.bots.B,
      "Bot B · seat " + (leg === 0 ? "B" : "A") + " this leg",
      scores.B, caps.B, last, seatOfB);

    var orderCard = $("arena-order-card");
    if (!last && next) {
      orderCard.innerHTML =
        '<div class="order-title">Next order · leg 1, #' + (next.orderIndex + 1) + "</div>" +
        '<div class="order-main">size ' + next.size + " · ceiling " + next.priceCeiling + "</div>" +
        '<div class="order-sub">bot cost ' + next.cost + " points · bids are sealed until revealed</div>" +
        '<div class="reason">Press <strong>Play</strong> or <strong>Step</strong> to reveal both sealed bids.</div>';
    } else if (last) {
      orderCard.innerHTML =
        '<div class="order-title">Leg ' + (last.leg + 1) + " · order #" + (last.orderIndex + 1) +
          " of 30</div>" +
        '<div class="order-main">size ' + last.size + " · ceiling " + last.priceCeiling + "</div>" +
        '<div class="order-sub">bot cost ' + last.cost + " · " +
          esc(log.bots.A.name) + " bid " + fmtBid(last.bids[seatOfA]) + " · " +
          esc(log.bots.B.name) + " bid " + fmtBid(last.bids[seatOfB]) + "</div>" +
        '<div class="reason">' + esc(last.reason) + "</div>" +
        (next
          ? '<div class="order-sub">next: leg ' + (next.leg + 1) + " #" + (next.orderIndex + 1) +
            " · size " + next.size + " · ceiling " + next.priceCeiling + "</div>"
          : '<div class="order-sub"><strong>' + esc(resultText(log)) + "</strong></div>");
    }

    // Order strip for the current leg.
    var legStart = leg * 30;
    var legRevealed = step - legStart;
    $("arena-orders").innerHTML = log.orders.map(function (o, i) {
      var cls = "order-cell";
      if (i < legRevealed) {
        cls += " done";
        var r = vm.flat[legStart + i];
        if (r.winnerSeat) {
          var winnerIsBotA = (r.leg === 0 && r.winnerSeat === "A") ||
                             (r.leg === 1 && r.winnerSeat === "B");
          cls += winnerIsBotA ? " won-a" : " won-b";
        }
      }
      if (i === legRevealed - 1) cls += " current";
      return '<div class="' + cls + '" title="Order #' + (i + 1) + ": size " + o.size +
        ", ceiling " + o.priceCeiling + '">#' + (i + 1) + "<b>" + o.size + "u · ≤" +
        o.priceCeiling + "</b></div>";
    }).join("");

    // Revealed rounds table.
    var rows = "";
    for (var i = 0; i < step; i++) {
      var r = vm.flat[i];
      var sA = r.leg === 0 ? "A" : "B";
      var sB = r.leg === 0 ? "B" : "A";
      var winnerName = r.winnerSeat === null ? "—"
        : r.winnerSeat === sA ? log.bots.A.name : log.bots.B.name;
      var p = vm.prefix[i + 1];
      rows += "<tr" + (i === step - 1 ? ' class="current-row"' : "") + ">" +
        "<td>" + (r.leg + 1) + "</td><td>" + (r.orderIndex + 1) + "</td>" +
        "<td>" + r.size + "</td><td>" + r.priceCeiling + "</td><td>" + r.cost + "</td>" +
        "<td>" + bidChip(r, sA) + "</td><td>" + bidChip(r, sB) + "</td>" +
        "<td>" + esc(winnerName) + "</td><td>" + (r.winnerSeat ? "+" + r.profit : "0") + "</td>" +
        "<td>" + r.capacityAfter.A + " / " + r.capacityAfter.B + "</td>" +
        "<td>" + p.A + " / " + p.B + "</td></tr>";
    }
    $("arena-rounds").querySelector("tbody").innerHTML =
      rows || '<tr><td colspan="11" class="left hint">No orders revealed yet.</td></tr>';

    $("arena-back").disabled = step === 0;
    $("arena-step").disabled = step === 60;
  }

  $("arena-load").addEventListener("click", function () { arenaLoad(0); });
  $("arena-bot-a").addEventListener("change", function () { arenaLoad(0); });
  $("arena-bot-b").addEventListener("change", function () { arenaLoad(0); });
  $("arena-random-seed").addEventListener("click", function () {
    // UI convenience only — the duel itself stays deterministic per seed.
    $("arena-seed").value = String(Math.floor(Math.random() * 1000000));
    arenaLoad(0);
  });
  $("arena-step").addEventListener("click", function () {
    arenaStop();
    if (arena.step < 60) { arena.step++; arenaRender(); }
  });
  $("arena-back").addEventListener("click", function () {
    arenaStop();
    if (arena.step > 0) { arena.step--; arenaRender(); }
  });
  $("arena-restart").addEventListener("click", function () {
    arenaStop(); arena.step = 0; arenaRender();
  });
  $("arena-play").addEventListener("click", function () {
    if (arena.timer) { arenaStop(); return; }
    if (arena.step >= 60) arena.step = 0;
    $("arena-play").textContent = "⏸ Pause";
    arena.timer = setInterval(function () {
      if (arena.step >= 60) { arenaStop(); return; }
      arena.step++;
      arenaRender();
      if (arena.step >= 60) arenaStop();
    }, Number($("arena-speed").value));
  });
  $("arena-speed").addEventListener("change", function () {
    if (arena.timer) { arenaStop(); $("arena-play").click(); }
  });

  /* =============================================================== REPLAY */
  var replay = { vm: null, step: 0, source: "generated from seed" };

  function replayLoadFromSeed(step) {
    var a = $("replay-bot-a").value;
    var b = $("replay-bot-b").value;
    var seed = $("replay-seed").value.trim() || "42";
    replay.vm = viewModel(BA.runDuel(a, b, seed));
    replay.source = "generated from seed";
    replay.step = Math.max(0, Math.min(60, step || 0));
    replayRender();
  }

  function replayLoadLog(log, step) {
    replay.vm = viewModel(log);
    replay.source = "imported JSON log (hash verified)";
    replay.step = Math.max(0, Math.min(60, step || 0));
    // Reflect the imported duel in the pickers when the bots are built-in.
    if (BA.BOTS.some(function (b) { return b.id === log.bots.A.id; })) {
      $("replay-bot-a").value = log.bots.A.id;
    }
    if (BA.BOTS.some(function (b) { return b.id === log.bots.B.id; })) {
      $("replay-bot-b").value = log.bots.B.id;
    }
    $("replay-seed").value = log.seed;
    replayRender();
  }

  function replayRender() {
    var vm = replay.vm;
    var log = vm.log;
    var step = replay.step;
    $("replay-meta-seed").textContent = log.seed;
    $("replay-meta-hash").textContent = BA.shortHash(log);
    $("replay-meta-hash").title = "Full FNV-1a-64 hash: " + log.hash;
    $("replay-meta-progress").textContent = "Order " + step + " / 60";
    $("replay-source").textContent = "Source: " + replay.source +
      " · " + log.bots.A.name + " vs " + log.bots.B.name;
    $("replay-meta-result").textContent = resultText(log);
    $("replay-slider").value = String(step);

    var detail = $("replay-detail");
    if (step === 0) {
      detail.innerHTML =
        "<strong>" + esc(log.bots.A.name) + "</strong> vs <strong>" + esc(log.bots.B.name) +
        "</strong> · seed <span class=\"mono\">" + esc(log.seed) + "</span> · hash " +
        '<span class="mono">' + BA.shortHash(log) + "</span><br>" +
        '<span class="hint">Step forward to walk through all 60 order resolutions ' +
        "(30 orders × 2 legs, seats swapped). Final result: " + esc(resultText(log)) + ".</span>";
    } else {
      var r = vm.flat[step - 1];
      var seatABot = r.leg === 0 ? log.bots.A : log.bots.B;
      var seatBBot = r.leg === 0 ? log.bots.B : log.bots.A;
      var scores = vm.prefix[step];
      detail.innerHTML =
        "<strong>Leg " + (r.leg + 1) + " · order #" + (r.orderIndex + 1) + " of 30</strong>" +
        " · size " + r.size + " · price ceiling " + r.priceCeiling + " · bot cost " + r.cost +
        "<table>" +
        "<tr><td>Seat A — " + esc(seatABot.name) + "</td><td>" + bidChip(r, "A") +
          (r.bids.A === null || r.valid.A ? "" : ' <span class="hint">' + esc(r.bidReasons.A) + "</span>") + "</td>" +
          "<td>capacity after: " + r.capacityAfter.A + "</td></tr>" +
        "<tr><td>Seat B — " + esc(seatBBot.name) + "</td><td>" + bidChip(r, "B") +
          (r.bids.B === null || r.valid.B ? "" : ' <span class="hint">' + esc(r.bidReasons.B) + "</span>") + "</td>" +
          "<td>capacity after: " + r.capacityAfter.B + "</td></tr>" +
        "<tr><td>Running total</td><td colspan=\"2\">" + esc(log.bots.A.name) + " " + scores.A +
          " · " + esc(log.bots.B.name) + " " + scores.B + "</td></tr>" +
        "</table>" +
        '<div class="reason">' + esc(r.reason) +
        (r.winnerSeat ? " Profit +" + r.profit + "." : "") + "</div>";
    }

    var rows = vm.flat.map(function (r, i) {
      var seatABot = r.leg === 0 ? log.bots.A : log.bots.B;
      var seatBBot = r.leg === 0 ? log.bots.B : log.bots.A;
      var winnerName = r.winnerSeat === null ? "—"
        : r.winnerSeat === "A" ? seatABot.name : seatBBot.name;
      var cls = i === step - 1 ? "current-row" : i >= step ? "future-row" : "";
      return "<tr" + (cls ? ' class="' + cls + '"' : "") + ">" +
        "<td>" + (r.leg + 1) + "</td><td>" + (r.orderIndex + 1) + "</td>" +
        "<td>" + r.size + "</td><td>" + r.priceCeiling + "</td><td>" + r.cost + "</td>" +
        "<td>" + bidChip(r, "A") + "</td><td>" + bidChip(r, "B") + "</td>" +
        "<td>" + esc(winnerName) + "</td><td>" + (r.winnerSeat ? "+" + r.profit : "0") + "</td>" +
        '<td class="left">' + esc(r.reason) + "</td></tr>";
    }).join("");
    $("replay-rounds").querySelector("tbody").innerHTML = rows;

    $("replay-back").disabled = step === 0;
    $("replay-first").disabled = step === 0;
    $("replay-step").disabled = step === 60;
    $("replay-last").disabled = step === 60;
  }

  function replayGo(step) {
    replay.step = Math.max(0, Math.min(60, step));
    replayRender();
  }
  $("replay-load").addEventListener("click", function () { replayLoadFromSeed(0); });
  $("replay-step").addEventListener("click", function () { replayGo(replay.step + 1); });
  $("replay-back").addEventListener("click", function () { replayGo(replay.step - 1); });
  $("replay-first").addEventListener("click", function () { replayGo(0); });
  $("replay-last").addEventListener("click", function () { replayGo(60); });
  $("replay-slider").addEventListener("input", function () {
    replayGo(Number($("replay-slider").value));
  });

  /* ========================================================== LEADERBOARD */
  function leaderboardRun() {
    var first = parseInt($("lb-seed").value, 10);
    if (!Number.isFinite(first)) first = 42;
    var count = Number($("lb-count").value);
    var seeds = [];
    for (var i = 0; i < count; i++) seeds.push(String(first + i));
    var result = BA.runLeaderboard(null, seeds);
    $("lb-method").textContent =
      BA.BOTS.length + " bots · " + result.duels.length + " duels · seeds " +
      seeds.join(", ") + " · each pair in both seatings";
    $("lb-table").querySelector("tbody").innerHTML = result.rows.map(function (row, i) {
      return "<tr><td>" + (i + 1) + "</td><td>" + esc(row.name) + "</td>" +
        "<td>" + row.played + "</td><td>" + row.wins + "</td><td>" + row.draws + "</td>" +
        "<td>" + row.losses + "</td><td><strong>" + row.leaguePoints + "</strong></td>" +
        "<td>" + row.averageScore.toFixed(2) + "</td><td>" + row.totalScore + "</td></tr>";
    }).join("");
    $("lb-note").textContent =
      "Fully deterministic: rerunning with the same seeds reproduces this table exactly. " +
      "Seat priority makes seating matter, so every pairing is played as A-vs-B and B-vs-A; " +
      "each duel itself already contains both seatings across its two legs.";
  }
  $("lb-run").addEventListener("click", leaderboardRun);

  /* ============================================================== COMPARE */
  function compareRun() {
    var x = $("cmp-x").value;
    var y = $("cmp-y").value;
    var opps = [$("cmp-opp-1").value, $("cmp-opp-2").value, $("cmp-opp-3").value];
    var first = parseInt($("cmp-seed").value, 10);
    if (!Number.isFinite(first)) first = 42;
    var count = Number($("cmp-count").value);
    var seeds = [];
    for (var i = 0; i < count; i++) seeds.push(String(first + i));
    var cmp = BA.compareVersions(x, y, opps, seeds);

    function summaryCard(bot, s) {
      return '<div class="card"><div class="name">' + esc(bot.name) + "</div>" +
        '<div class="big">' + s.totalScore + "</div>" +
        '<div class="hint">total points · ' + s.wins + "W–" + s.draws + "D–" + s.losses +
        "L in " + s.played + " duels</div></div>";
    }
    var diff = cmp.scoreDiff;
    $("cmp-summary").innerHTML =
      summaryCard(cmp.botX, cmp.summary.X) +
      '<div class="card"><div class="name">Δ score (Y − X)</div>' +
      '<div class="big" style="color:' + (diff > 0 ? "var(--good)" : diff < 0 ? "var(--bad)" : "inherit") + '">' +
      (diff > 0 ? "+" : "") + diff + "</div>" +
      '<div class="hint">same 3 opponents · same seeds ' + esc(seeds.join(", ")) +
      " · " + cmp.changedOrders.length + " orders changed outcome</div></div>" +
      summaryCard(cmp.botY, cmp.summary.Y);

    $("cmp-th-x").textContent = cmp.botX.name + ": W–D–L";
    $("cmp-th-y").textContent = cmp.botY.name + ": W–D–L";
    $("cmp-table").querySelector("tbody").innerHTML = cmp.perOpponent.map(function (agg) {
      var d = agg.Y.totalScore - agg.X.totalScore;
      return "<tr><td>" + esc(agg.opponentName) + "</td>" +
        "<td>" + agg.X.wins + "–" + agg.X.draws + "–" + agg.X.losses + "</td>" +
        "<td>" + agg.X.totalScore + "</td>" +
        "<td>" + agg.Y.wins + "–" + agg.Y.draws + "–" + agg.Y.losses + "</td>" +
        "<td>" + agg.Y.totalScore + "</td>" +
        "<td>" + (d > 0 ? "+" : "") + d + "</td></tr>";
    }).join("");

    $("cmp-changed-note").textContent =
      cmp.changedOrders.length + " of " + (opps.length * seeds.length * 60) +
      " order resolutions differ between " + cmp.botX.name + " and " + cmp.botY.name +
      " (winner, a bid, or profit changed — opponent bids can shift too once capacity paths diverge)";
    var shown = cmp.changedOrders.slice(0, 300);
    $("cmp-changed").querySelector("tbody").innerHTML = shown.map(function (c) {
      function winnerLabel(w) {
        return w === "version" ? "version bot" : w === "opponent" ? c.opponentName : "none";
      }
      return "<tr><td>" + esc(c.opponentName) + "</td><td>" + esc(c.seed) + "</td>" +
        "<td>" + (c.leg + 1) + "</td><td>" + (c.orderIndex + 1) + "</td>" +
        "<td>" + c.size + "</td><td>" + c.priceCeiling + "</td>" +
        "<td>" + fmtBid(c.xBid) + "</td><td>" + fmtBid(c.yBid) + "</td>" +
        "<td>" + fmtBid(c.opponentBidX) + "</td><td>" + fmtBid(c.opponentBidY) + "</td>" +
        "<td>" + esc(winnerLabel(c.xWinner)) + "</td><td>" + esc(winnerLabel(c.yWinner)) + "</td>" +
        "<td>" + c.xProfit + "</td><td>" + c.yProfit + "</td></tr>";
    }).join("") ||
      '<tr><td colspan="14" class="left hint">No order changed — the two versions played identically on these seeds.</td></tr>';
  }
  $("cmp-run").addEventListener("click", compareRun);

  /* ============================================================ DEVELOPER */
  $("dev-bots").innerHTML = BA.BOTS.map(function (b) {
    return '<div class="bot-entry"><h3>' + esc(b.name) +
      ' <span class="hint mono">' + esc(b.id) + "</span></h3>" +
      '<div class="tagline">' + esc(b.tagline) + "</div>" +
      "<p>" + esc(b.description) + "</p></div>";
  }).join("");

  function devStatus(message, ok) {
    var el = $("dev-status");
    el.textContent = message;
    el.className = "status " + (ok ? "ok" : "err");
  }

  $("dev-export").addEventListener("click", function () {
    var log = arena.vm.log;
    $("dev-json").value = BA.exportLog(log);
    devStatus("Exported " + log.bots.A.name + " vs " + log.bots.B.name +
      " · seed " + log.seed + " · hash " + BA.shortHash(log) +
      " · " + resultText(log) + ".", true);
  });
  $("dev-download").addEventListener("click", function () {
    if (!$("dev-json").value.trim()) $("dev-export").click();
    var log = arena.vm.log;
    var blob = new Blob([$("dev-json").value], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "botarena-" + log.bots.A.id + "-vs-" + log.bots.B.id +
      "-seed-" + log.seed + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  });
  $("dev-copy").addEventListener("click", function () {
    if (!$("dev-json").value.trim()) $("dev-export").click();
    var text = $("dev-json").value;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        function () { devStatus("Copied duel log JSON to clipboard.", true); },
        function () { devStatus("Clipboard unavailable — select the text and copy manually.", false); }
      );
    } else {
      $("dev-json").select();
      devStatus("Select-all done — press Ctrl/Cmd+C to copy.", true);
    }
  });

  function importFromText(text) {
    try {
      var log = BA.importLog(text);
      replayLoadLog(log, 0);
      devStatus("Imported " + log.bots.A.name + " vs " + log.bots.B.name +
        " · seed " + log.seed + " · hash " + BA.shortHash(log) +
        " verified · " + resultText(log) + ". Opened in Replay.", true);
      showTab("replay");
      history.replaceState(null, "", "#replay");
    } catch (e) {
      devStatus("Import failed: " + e.message, false);
    }
  }
  $("dev-import").addEventListener("click", function () {
    importFromText($("dev-json").value);
  });
  $("dev-import-file").addEventListener("change", function () {
    var file = $("dev-import-file").files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      $("dev-json").value = String(reader.result);
      importFromText(String(reader.result));
    };
    reader.onerror = function () { devStatus("Could not read that file.", false); };
    reader.readAsText(file);
  });

  /* ----------------------------------------------------------------- init */
  var p = initial.params;
  fillBotSelect($("arena-bot-a"), p.a || "taktik");
  fillBotSelect($("arena-bot-b"), p.b || "sprint");
  fillBotSelect($("replay-bot-a"), p.a || "taktik");
  fillBotSelect($("replay-bot-b"), p.b || "marge");
  fillBotSelect($("cmp-x"), p.x || "taktik");
  fillBotSelect($("cmp-y"), p.y || "taktik-v2");
  fillBotSelect($("cmp-opp-1"), p.opp1 || "sprint");
  fillBotSelect($("cmp-opp-2"), p.opp2 || "marge");
  fillBotSelect($("cmp-opp-3"), p.opp3 || "zufall-fix");
  if (p.seed) {
    $("arena-seed").value = p.seed;
    $("replay-seed").value = p.seed;
    $("lb-seed").value = p.seed;
    $("cmp-seed").value = p.seed;
  }
  if (p.seeds) {
    if (["1", "3", "5", "10", "25"].indexOf(p.seeds) >= 0) $("lb-count").value = p.seeds;
    if (["1", "3", "5", "10"].indexOf(p.seeds) >= 0) $("cmp-count").value = p.seeds;
  }
  var startStep = parseInt(p.step, 10);
  arenaLoad(Number.isFinite(startStep) ? startStep : 0);
  replayLoadFromSeed(Number.isFinite(startStep) ? startStep : 0);
  leaderboardRun();
  compareRun();
  showTab(["arena", "replay", "leaderboard", "compare", "developer"].indexOf(initial.tab) >= 0
    ? initial.tab : "arena");
})();
