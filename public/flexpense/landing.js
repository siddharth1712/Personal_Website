(function () {
  "use strict";
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var money = function (minor) {
    return "$" + (minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  };

  // The top bar gets a line once the page scrolls.
  var top = document.getElementById("top");
  var onScroll = function () { top.classList.toggle("scrolled", window.scrollY > 8); };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // Sections rise into view once.
  var rise = document.querySelectorAll(".rise");
  if ("IntersectionObserver" in window && !reduce) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
      });
    }, { rootMargin: "0px 0px -8% 0px" });
    rise.forEach(function (el, i) { el.style.transitionDelay = (i % 4) * 70 + "ms"; io.observe(el); });
  } else {
    rise.forEach(function (el) { el.classList.add("in"); });
  }

  // Numbers count up when they come into view.
  function countTo(el, to, from, ms) {
    if (reduce) { el.textContent = money(to); return; }
    var start = null;
    function step(t) {
      if (start === null) start = t;
      var p = Math.min(1, (t - start) / ms), e = 1 - Math.pow(1 - p, 3);
      el.textContent = money(Math.round(from + (to - from) * e));
      if (p < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  // The home page example: figures count up and the donut draws itself.
  var home = document.getElementById("home-demo");
  function playHome() {
    home.querySelectorAll(".count").forEach(function (el) { countTo(el, +el.dataset.to, 0, 1200); });
    var circ = 2 * Math.PI * 80;
    home.querySelectorAll(".seg").forEach(function (c, i) {
      var len = +c.dataset.len - 2, off = +c.dataset.off;
      c.style.strokeDashoffset = (-off).toString();
      setTimeout(function () { c.style.strokeDasharray = len + " " + circ; }, reduce ? 0 : 150 + i * 120);
    });
  }
  if ("IntersectionObserver" in window && !reduce) {
    var hio = new IntersectionObserver(function (en) {
      if (en[0].isIntersecting) { playHome(); hio.disconnect(); }
    }, { threshold: 0.35 });
    hio.observe(home);
  } else { playHome(); }

  // The To do example answers itself, then comes back.
  var q = document.getElementById("q"), qHtml = q.innerHTML;
  q.addEventListener("click", function (ev) {
    var b = ev.target.closest("button[data-a]");
    if (!b) return;
    var once = b.dataset.a === "once";
    q.classList.add("done");
    q.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6"/></svg>'
      + (once ? "Counted once. The duplicate is merged into the first record." : "Both counted. Each stays its own payment.")
      + '<div style="margin-top:12px"><button type="button" class="again" style="font:inherit;font-size:14px;border:1px solid var(--line-strong);background:none;color:var(--ink);border-radius:10px;padding:7px 12px;cursor:pointer">Show it again</button></div>';
  });
  q.addEventListener("click", function (ev) {
    if (ev.target.classList.contains("again")) { q.classList.remove("done"); q.innerHTML = qHtml; }
  });

  // The hero: an email is read, checked, and becomes a line in the ledger.
  var scene = document.getElementById("scene");
  var k = function (name) { return scene.querySelector('[data-k="' + name + '"]'); };
  var rows = k("rows"), total = k("total");
  var spent = 222054;
  var scenes = [
    { av: "RC", who: "Demo Rewards Card", addr: "alerts@card.demo.example", subj: "Transaction alert",
      body: 'Your card ending 4421 was used for <span class="hl">USD 18.60</span> at <span class="hl">QUICKRIDE TAXI</span> on 14 Dec.',
      check: "Amount found in the email", ic: "QT", col: "var(--c2)", name: "Quickride taxi", meta: "Transport · 14 Dec",
      amount: "$18.60", cls: "", tag: "New", add: 1860, sub: "12% less than November" },
    { av: "DC", who: "Demo Checking", addr: "alerts@bank.demo.example", subj: "Money received",
      body: '<span class="hl">USD 5,200.00</span> has been credited to your account ending 0917 by <span class="hl">DEMO EMPLOYER INC</span>, salary for December.',
      check: "Salary: came in, not spent", ic: "DE", col: "var(--ok)", name: "Demo Employer", meta: "Salary · 1 Dec",
      amount: "+$5,200.00", cls: "in", tag: "Came in", add: 0, sub: "Came in this month: $10,400.00" },
    { av: "DC", who: "Demo Checking", addr: "alerts@bank.demo.example", subj: "Transfer successful",
      body: '<span class="hl">USD 500.00</span> sent from account ending 0917 to <span class="hl">DEMO SAVINGS</span> ending 2210.',
      check: "Your own account: not spending", ic: "DS", col: "var(--c-other)", name: "Demo Savings", meta: "Moved to your savings · 15 Dec",
      amount: "$500.00", cls: "moved", tag: "Not spending", add: 0, sub: "Saved this month: $8,160.86" }
  ];
  var dots = scene.querySelectorAll(".scene-note button");
  var mail = scene.querySelector(".mail");
  var timers = [], current = 0;
  function later(fn, ms) { timers.push(setTimeout(fn, reduce ? 0 : ms)); }
  function clear() { timers.forEach(clearTimeout); timers = []; }

  function play(i) {
    clear();
    current = i;
    var s = scenes[i];
    if (i === 0) { spent = 222054; total.textContent = money(spent); }
    dots.forEach(function (d, j) { d.setAttribute("aria-current", j === i ? "true" : "false"); });
    scene.classList.remove("s2", "s3");
    mail.style.opacity = "0";
    mail.style.transform = "translateY(-10px)";
    later(function () {
      k("av").textContent = s.av; k("who").textContent = s.who; k("addr").textContent = s.addr;
      k("subj").textContent = s.subj; k("body").innerHTML = s.body; k("check").textContent = s.check;
      mail.style.opacity = "1"; mail.style.transform = "none";
    }, 350);
    later(function () { scene.classList.add("s2"); }, 1200);
    later(function () { scene.classList.add("s3"); }, 2300);
    later(function () {
      var li = document.createElement("li");
      li.className = "new";
      li.innerHTML = '<span class="ic" style="background:' + s.col + '">' + s.ic + '</span><span class="nm">' + s.name
        + ' <span class="tag">' + s.tag + '</span><small>' + s.meta + '</small></span><span class="am ' + s.cls + '">' + s.amount + '</span>';
      rows.insertBefore(li, rows.firstChild);
      while (rows.children.length > 3) rows.removeChild(rows.lastChild);
      k("sub").textContent = s.sub;
      if (s.add) { countTo(total, spent + s.add, spent, 900); spent += s.add; }
    }, 3300);
    if (!reduce) later(function () { play((current + 1) % scenes.length); }, 8200);
  }
  dots.forEach(function (d, j) { d.addEventListener("click", function () { play(j); }); });
  // Pause the loop while the hero is off screen.
  if ("IntersectionObserver" in window && !reduce) {
    var sio = new IntersectionObserver(function (en) {
      if (en[0].isIntersecting) { if (!timers.length) play(current); } else { clear(); }
    }, { threshold: 0.2 });
    sio.observe(scene);
  } else { play(0); }
})();
