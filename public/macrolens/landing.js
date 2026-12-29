(() => {
  // One step of each food: words for it, then kcal, protein, carbs and fat in grams.
  const MEALS = {
    eggs: [["Eggs", "egg", 2, 78, 6.3, 0.6, 5.3], ["Buttered toast", "slice", 2, 116, 2.7, 14, 5.4], ["Orange juice", "glass", 1, 68, 1, 15.6, 0.3]],
    rice: [["Rice", "cup", 1, 260, 5.4, 56, 0.6], ["Dal", "bowl", 1, 220, 12, 30, 6], ["Paneer curry", "bowl", 1, 270, 15, 10.5, 19.5], ["Cucumber salad", "plate", 1, 30, 1, 6, 0.4]],
    pasta: [["Spaghetti", "plate", 1, 316, 11.6, 62, 1.9], ["Tomato sauce", "ladle", 1, 60, 1.6, 8, 2.4], ["Parmesan", "spoon", 2, 21, 1.8, 0.2, 1.4], ["Olive oil", "spoon", 1, 40, 0, 0, 4.5]],
  };
  const GAP = 12; // degrees between arcs, wide enough for their round ends
  const START = -125;
  const $ = (id) => document.getElementById(id);
  const arcs = [...document.querySelectorAll(".arc")];
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const plural = (unit, n) => (n === 1 ? unit : unit === "glass" ? "glasses" : `${unit}s`);
  const amount = (n, unit) => `${n} ${plural(unit, n)}`;
  const tens = (n) => Math.round(n / 10) * 10;

  let foods = [];
  let shown = { kcal: 0, arcs: [102, 102, 102], turn: -360 };
  let frame = 0;

  const totals = () => foods.reduce((sum, f) => sum.map((s, i) => s + f.each[i] * f.count), [0, 0, 0, 0]);

  function draw(state) {
    let at = START + state.turn;
    arcs.forEach((arc, i) => {
      const length = Math.max(state.arcs[i], 0.01);
      arc.setAttribute("stroke-dasharray", `${length} ${360 - length}`);
      arc.setAttribute("transform", `rotate(${at} 100 100)`);
      at += length + GAP;
    });
    $("kcal").textContent = tens(state.kcal).toLocaleString("en-IN");
  }

  function settle(turn, time) {
    const [kcal, p, c, f] = totals();
    const energy = [p * 4, c * 4, f * 9];
    const all = energy[0] + energy[1] + energy[2];
    // With no food left, the ring rests in three equal parts, like the logo.
    const target = { kcal, arcs: energy.map((e) => (360 - 3 * GAP) * (all ? e / all : 1 / 3)), turn: 0 };
    $("p").textContent = `${Math.round(p)} g`;
    $("c").textContent = `${Math.round(c)} g`;
    $("f").textContent = `${Math.round(f)} g`;
    const from = { ...shown, turn: shown.turn + turn };
    cancelAnimationFrame(frame);
    if (still.matches) return draw((shown = target));
    const begun = performance.now();
    const step = (now) => {
      const t = Math.min(Math.max((now - begun) / time, 0), 1);
      const e = 1 - (1 - t) ** 4;
      const mix = (a, b) => a + (b - a) * e;
      shown = { kcal: mix(from.kcal, target.kcal), arcs: from.arcs.map((a, i) => mix(a, target.arcs[i])), turn: mix(from.turn, 0) };
      draw(shown);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }

  const say = () => {
    const [kcal, p, c, f] = totals().map(Math.round);
    $("said").textContent = `${tens(kcal)} kcal, ${p} g protein, ${c} g carbs, ${f} g fat`;
  };

  function row(food) {
    const li = document.createElement("li");
    li.innerHTML = '<p class="name"></p><button type="button">−</button><button type="button">+</button><p class="kc"></p>';
    const [name, less, more, kc] = li.children;
    const words = document.createElement("span");
    name.append(food.name, words);
    less.setAttribute("aria-label", `Less ${food.name.toLowerCase()}`);
    more.setAttribute("aria-label", `More ${food.name.toLowerCase()}`);
    const update = () => {
      words.textContent = food.count ? amount(food.count, food.unit) : "None";
      kc.textContent = Math.round(food.each[0] * food.count);
      less.setAttribute("aria-disabled", food.count === 0);
      more.setAttribute("aria-disabled", food.count === 9);
    };
    const change = (by) => {
      const next = Math.min(Math.max(food.count + by, 0), 9);
      if (next === food.count) return;
      food.count = next;
      update();
      settle(0, 500);
      say();
    };
    less.onclick = () => change(-1);
    more.onclick = () => change(1);
    update();
    return li;
  }

  function serve(key, turn, time) {
    foods = MEALS[key].map(([name, unit, count, ...each]) => ({ name, unit, count, each }));
    $("items").replaceChildren(...foods.map(row));
    document.querySelectorAll("[data-meal]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.meal === key));
    settle(turn, time);
  }

  document.querySelectorAll("[data-meal]").forEach((b) => {
    b.onclick = () => {
      if (b.getAttribute("aria-pressed") === "true") return;
      serve(b.dataset.meal, -240, 1100);
      say();
    };
  });
  serve("rice", 0, 1600);
})();
