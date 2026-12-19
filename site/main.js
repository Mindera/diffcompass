(() => {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const finePointer = window.matchMedia("(pointer: fine)").matches;
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  /* ───────── Toast + copy ───────── */
  const toast = $(".toast");
  let toastTimer;
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add("is-on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("is-on"), 1800);
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied to clipboard");
    } catch {
      showToast("Select the text to copy it");
    }
  }
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-copy], [data-copy-from]");
    if (!el) return;
    const text = el.dataset.copy ?? document.getElementById(el.dataset.copyFrom)?.textContent ?? "";
    copy(text);
    el.classList.add("is-copied");
    setTimeout(() => el.classList.remove("is-copied"), 1200);
  });

  /* ───────── Latest release ───────── */
  const releaseEl = $("[data-release]");
  fetch("https://api.github.com/repos/Mindera/diffcompass/releases/latest", { headers: { Accept: "application/vnd.github+json" } })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => { if (j && j.tag_name && releaseEl) releaseEl.textContent = j.tag_name; })
    .catch(() => {});

  /* ───────── Nav scroll state ───────── */
  const nav = $(".nav");
  const onScrollNav = () => nav.classList.toggle("is-scrolled", window.scrollY > 12);
  onScrollNav();
  window.addEventListener("scroll", onScrollNav, { passive: true });

  /* ───────── Reveal on scroll ───────── */
  const revealIO = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (en.isIntersecting) { en.target.classList.add("is-in"); revealIO.unobserve(en.target); }
    }
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.12 });
  $$(".reveal").forEach((el, i) => { el.style.setProperty("--i", i % 6); revealIO.observe(el); });

  // Word-by-word statement
  const statement = $(".reveal-words");
  if (statement) {
    const walk = (node) => {
      for (const child of Array.from(node.childNodes)) {
        if (child.nodeType === 3) {
          const frag = document.createDocumentFragment();
          child.textContent.split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.append(part); return; }
            const w = document.createElement("span");
            w.className = "w";
            w.textContent = part;
            frag.append(w);
          });
          child.replaceWith(frag);
        } else if (child.nodeType === 1) walk(child);
      }
    };
    walk(statement);
    const words = $$(".w", statement);
    const lightWords = () => {
      const r = statement.getBoundingClientRect();
      const vh = window.innerHeight;
      const p = Math.min(1, Math.max(0, (vh * 0.85 - r.top) / (r.height + vh * 0.35)));
      const n = Math.round(p * words.length);
      words.forEach((w, i) => w.classList.toggle("on", i < n));
    };
    if (reduceMotion) words.forEach((w) => w.classList.add("on"));
    else { lightWords(); window.addEventListener("scroll", lightWords, { passive: true }); }
  }

  /* ───────── Hero word rotator ───────── */
  const rotWords = $$(".rotator-word");
  if (rotWords.length && !reduceMotion) {
    let ri = 0;
    const rotator = $(".rotator");
    const sizeTo = (w) => { rotator.style.width = w.offsetWidth + "px"; };
    requestAnimationFrame(() => sizeTo(rotWords[0]));
    setInterval(() => {
      const cur = rotWords[ri];
      ri = (ri + 1) % rotWords.length;
      const next = rotWords[ri];
      cur.classList.remove("is-active");
      cur.classList.add("is-leaving");
      setTimeout(() => cur.classList.remove("is-leaving"), 700);
      next.classList.add("is-active");
      sizeTo(next);
    }, 2600);
    window.addEventListener("resize", () => sizeTo(rotWords[ri]));
  }

  /* ───────── Constellation canvas ───────── */
  const canvas = $(".constellation");
  if (canvas && !reduceMotion) {
    const ctx = canvas.getContext("2d");
    let w, h, dpr, pts = [];
    const mouse = { x: -9999, y: -9999 };
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.round(Math.min(110, (w * h) / 14000));
      pts = Array.from({ length: count }, () => ({
        x: Math.random() * w, y: Math.random() * h,
        vx: (Math.random() - 0.5) * 0.25, vy: (Math.random() - 0.5) * 0.25,
        r: Math.random() * 1.4 + 0.4,
        hue: Math.random() < 0.18 ? "violet" : Math.random() < 0.3 ? "teal" : "slate"
      }));
    };
    resize();
    window.addEventListener("resize", resize);
    canvas.parentElement.addEventListener("pointermove", (e) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top;
    });
    canvas.parentElement.addEventListener("pointerleave", () => { mouse.x = mouse.y = -9999; });
    const colors = { violet: "163,155,255", teal: "127,230,214", slate: "178,191,218" };
    let visible = true;
    new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(canvas);
    const tick = () => {
      requestAnimationFrame(tick);
      if (!visible) return;
      ctx.clearRect(0, 0, w, h);
      for (const p of pts) {
        p.x += p.vx; p.y += p.vy;
        if (p.x < 0 || p.x > w) p.vx *= -1;
        if (p.y < 0 || p.y > h) p.vy *= -1;
        const dx = mouse.x - p.x, dy = mouse.y - p.y, d = Math.hypot(dx, dy);
        if (d < 160) { p.x += dx * 0.006; p.y += dy * 0.006; }
      }
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const a = pts[i], b = pts[j];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d < 120) {
            const md = Math.hypot(mouse.x - a.x, mouse.y - a.y);
            const boost = md < 180 ? 0.35 : 0;
            ctx.strokeStyle = `rgba(143,146,255,${(1 - d / 120) * (0.12 + boost)})`;
            ctx.lineWidth = 0.7;
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          }
        }
      }
      for (const p of pts) {
        ctx.fillStyle = `rgba(${colors[p.hue]},${p.hue === "slate" ? 0.5 : 0.9})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      }
    };
    tick();
  }

  /* ───────── Hero 3D tilt + parallax chips ───────── */
  const stage = $("[data-tilt]");
  if (stage && !reduceMotion) {
    const chips = $$(".float-chip", stage);
    let mx = 0, my = 0;
    const apply = () => {
      const r = stage.getBoundingClientRect();
      const vh = window.innerHeight;
      const p = Math.min(1, Math.max(0, 1 - (r.top - vh * 0.15) / (vh * 0.75)));
      const rx = (1 - p) * 24 + my * -4;
      const ry = mx * 6;
      const s = 0.9 + p * 0.1;
      stage.style.setProperty("--rx", rx.toFixed(2) + "deg");
      stage.style.setProperty("--ry", ry.toFixed(2) + "deg");
      stage.style.setProperty("--s", s.toFixed(3));
      chips.forEach((c) => {
        const k = parseFloat(c.dataset.depth || "1");
        c.style.transform = `translate3d(${mx * 18 * k}px, ${(my * 14 - (1 - p) * 40) * k}px, 0)`;
      });
    };
    apply();
    window.addEventListener("scroll", apply, { passive: true });
    if (finePointer) {
      window.addEventListener("pointermove", (e) => {
        mx = e.clientX / window.innerWidth - 0.5;
        my = e.clientY / window.innerHeight - 0.5;
        apply();
      }, { passive: true });
    }
  }

  /* ───────── Spotlight cards ───────── */
  if (finePointer) {
    document.addEventListener("pointermove", (e) => {
      const card = e.target.closest(".spot");
      if (!card) return;
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", e.clientX - r.left + "px");
      card.style.setProperty("--my", e.clientY - r.top + "px");
    }, { passive: true });
  }

  /* ───────── Magnetic buttons ───────── */
  if (finePointer && !reduceMotion) {
    $$(".magnetic").forEach((b) => {
      b.addEventListener("pointermove", (e) => {
        const r = b.getBoundingClientRect();
        const x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
        b.style.transform = `translate(${x * 0.18}px, ${y * 0.28}px)`;
      });
      b.addEventListener("pointerleave", () => { b.style.transform = ""; });
    });
  }

  /* ───────── Mode switcher ───────── */
  const modes = $("[data-modes]");
  if (modes) {
    const tabs = $$(".mode-tab", modes);
    const shots = $$(".mode-shots img", modes);
    const url = $("[data-mode-url]", modes);
    const names = ["Changes", "Briefing", "Changes · Guided tour"];
    let mi = 0, timer, auto = !reduceMotion;
    const DURATION = 6000;
    const set = (i, fromUser) => {
      mi = i;
      tabs.forEach((t, k) => {
        t.classList.toggle("is-active", k === i);
        t.setAttribute("aria-selected", String(k === i));
        const bar = $(".mode-progress i", t);
        bar.style.transition = "none"; bar.style.width = "0";
        if (k === i && auto) {
          void bar.offsetWidth;
          bar.style.transition = `width ${DURATION}ms linear`;
          bar.style.width = "100%";
        }
      });
      shots.forEach((s, k) => s.classList.toggle("is-active", k === i));
      url.textContent = "127.0.0.1 · " + names[i];
      clearTimeout(timer);
      if (fromUser) auto = false;
      if (auto) timer = setTimeout(() => set((mi + 1) % tabs.length), DURATION);
    };
    tabs.forEach((t, i) => t.addEventListener("click", () => set(i, true)));
    new IntersectionObserver(([en]) => {
      if (en.isIntersecting && auto) set(mi);
      else clearTimeout(timer);
    }, { threshold: 0.35 }).observe(modes);
    set(0);
  }

  /* ───────── Syntax highlighter (tiny, for illustrative snippets) ───────── */
  const KW = {
    ts: "export function interface return const let if else import from type async await new",
    go: "func return for if else select case range go defer var const package import struct",
    py: "def return from import if else for in and or not lambda class",
    kt: "suspend fun val var return if else when class object import"
  };
  function highlight(src, lang) {
    const kws = new Set(KW[lang].split(" "));
    const re = /(#.*$|\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`)|\b(\d+(?:\.\d+)?)\b|([A-Za-z_]\w*)(?=\s*\()|([A-Za-z_]\w*)|([\s\S])/gm;
    let out = "", m;
    while ((m = re.exec(src))) {
      if (m[1]) out += `<c>${esc(m[1])}</c>`;
      else if (m[2]) out += `<s>${esc(m[2])}</s>`;
      else if (m[3]) out += `<u>${m[3]}</u>`;
      else if (m[4]) out += kws.has(m[4]) ? `<k>${m[4]}</k>` : `<f>${m[4]}</f>`;
      else if (m[5]) out += kws.has(m[5]) ? `<k>${m[5]}</k>` : /^[A-Z]/.test(m[5]) ? `<t>${m[5]}</t>` : m[5];
      else out += esc(m[6]);
    }
    return out;
  }

  /* ───────── Diagrams for each case ───────── */
  const DIAGRAMS = {
    arch: `
      <svg viewBox="0 0 520 170" class="map-svg" role="img" aria-label="Checkout caller requests a receipt from the receipt formatter, which calculates the amount with cart totals">
        <path class="edge" d="M128 85 H196" marker-end="url(#arrow)"/>
        <path class="edge" d="M326 85 H392" marker-end="url(#arrow)"/>
        <text x="162" y="72" class="edge-label">requests</text>
        <text x="359" y="72" class="edge-label">calculates</text>
        <g class="node"><rect x="18" y="57" width="110" height="56" rx="9"/><text x="73" y="83">Checkout caller</text><text x="73" y="99" class="sub">context only</text></g>
        <g class="node node-hot"><rect x="198" y="57" width="128" height="56" rx="9"/><text x="262" y="83">Receipt formatter</text><text x="262" y="99" class="sub">added</text></g>
        <g class="node node-chg"><rect x="394" y="57" width="110" height="56" rx="9"/><text x="449" y="83">Cart totals</text><text x="449" y="99" class="sub">changed</text></g>
      </svg>`,
    lifecycle: `
      <svg viewBox="0 0 520 170" class="map-svg" role="img" aria-label="Worker states: Syncing, Waiting, Done, Cancelled and Exhausted">
        <path class="edge" d="M110 60 H186" marker-end="url(#arrow)"/>
        <path class="edge" d="M240 82 C240 120 210 128 160 128 C110 128 80 116 76 84" marker-end="url(#arrow)"/>
        <path class="edge edge-new" d="M296 54 L388 28" marker-end="url(#arrow)"/>
        <path class="edge edge-new" d="M296 70 L388 86" marker-end="url(#arrow)"/>
        <path class="edge edge-new" d="M290 80 L388 140" marker-end="url(#arrow)"/>
        <text x="148" y="50" class="edge-label">error</text>
        <text x="160" y="146" class="edge-label">backoff elapsed</text>
        <text x="340" y="30" class="edge-label">success</text>
        <text x="350" y="70" class="edge-label">ctx done</text>
        <text x="326" y="130" class="edge-label">max attempts</text>
        <g class="node"><rect x="20" y="38" width="90" height="44" rx="22"/><text x="65" y="64">Syncing</text></g>
        <g class="node node-chg"><rect x="188" y="38" width="108" height="44" rx="22"/><text x="242" y="64">Waiting</text></g>
        <g class="node node-end"><rect x="390" y="10" width="112" height="34" rx="17"/><text x="446" y="31">Done</text></g>
        <g class="node node-hot"><rect x="390" y="68" width="112" height="34" rx="17"/><text x="446" y="89">Cancelled</text></g>
        <g class="node node-hot"><rect x="390" y="124" width="112" height="34" rx="17"/><text x="446" y="145">Exhausted</text></g>
      </svg>`,
    impact: `
      <svg viewBox="0 0 520 170" class="map-svg radial" role="img" aria-label="rate_for is called by invoice_total and quote_total; refunds is not migrated">
        <circle class="ring" cx="260" cy="85" r="44"/><circle class="ring r2" cx="260" cy="85" r="74"/>
        <path class="edge" d="M210 74 L118 40" /><path class="edge" d="M210 96 L118 130"/>
        <path class="edge" d="M310 74 L398 40"/><path class="edge edge-warn" d="M310 96 L398 130"/>
        <g class="node node-hot"><rect x="206" y="64" width="108" height="42" rx="10"/><text x="260" y="84">rate_for</text><text x="260" y="98" class="sub">billing/tax.py</text></g>
        <g class="node node-chg"><rect x="20" y="22" width="110" height="36" rx="8"/><text x="75" y="45">invoice_total</text></g>
        <g class="node node-chg"><rect x="20" y="112" width="110" height="36" rx="8"/><text x="75" y="135">quote_total</text></g>
        <g class="node"><rect x="390" y="22" width="110" height="36" rx="8"/><text x="445" y="45">test_tax.py</text></g>
        <g class="node node-warn"><rect x="390" y="112" width="110" height="36" rx="8"/><text x="445" y="129">refunds.py</text><text x="445" y="141" class="sub">own rate · not migrated</text></g>
      </svg>`,
    sequence: `
      <svg viewBox="0 0 520 190" class="map-svg seq" role="img" aria-label="ApiClient executes a request, receives 401, refreshes with AuthService, then retries">
        <g class="lifeline"><rect x="20" y="4" width="96" height="26" rx="6"/><text x="68" y="21">ApiClient</text><path d="M68 30 V186"/></g>
        <g class="lifeline"><rect x="212" y="4" width="96" height="26" rx="6"/><text x="260" y="21">API</text><path d="M260 30 V186"/></g>
        <g class="lifeline"><rect x="404" y="4" width="96" height="26" rx="6"/><text x="452" y="21">AuthService</text><path d="M452 30 V186"/></g>
        <path class="edge m" style="--k:0" d="M68 50 H254" marker-end="url(#arrow)"/><text x="160" y="45" class="edge-label">execute(request)</text>
        <path class="edge m ret" style="--k:1" d="M260 76 H74" marker-end="url(#arrow)"/><text x="160" y="71" class="edge-label">401 Unauthorized</text>
        <path class="edge m hot" style="--k:2" d="M68 104 H446" marker-end="url(#arrow-hot)"/><text x="260" y="99" class="edge-label hot">refresh(token)</text>
        <path class="edge m ret" style="--k:3" d="M452 130 H74" marker-end="url(#arrow)"/><text x="260" y="125" class="edge-label">fresh token</text>
        <path class="edge m" style="--k:4" d="M68 160 H254" marker-end="url(#arrow)"/><text x="160" y="155" class="edge-label">retry with fresh token</text>
      </svg>`
  };

  /* ───────── Analysis cases (scrollytelling) ───────── */
  const CASES = window.DIFFCOMPASS_CASES || [];
  const STEP_TITLES = [
    ["Capture", "Capture the comparison"],
    ["Brief", "Read the outcome first"],
    ["Diagram", "See the shape of the change"],
    ["Tour", "Walk the code, one stop at a time"],
    ["Ask", "Ask, comment, decide"]
  ];
  const casesBar = $("[data-cases]");
  const mock = $(".mock");
  const mockBody = $("[data-mock-body]");
  const stepsList = $("[data-story-steps]");
  const diagramTab = $("[data-diagram-tab]");

  function renderCase(c) {
    const lines = c.lines.map((l, i) => {
      const cls = ["ln", l.t, l.stop ? "stop" : "", l.flag ? "flag" : ""].join(" ");
      const badge = l.flag ? `<em class="badge-${l.flag.toLowerCase()}">${l.flag}</em>` : "";
      const sign = l.t === "add" ? "+" : l.t === "del" ? "−" : " ";
      return `<div class="${cls}" style="--d:${i}"><i>${l.n}</i><b>${sign}</b><span>${highlight(l.s, c.lang) || "&nbsp;"}${badge}</span></div>`;
    }).join("");
    const pips = Array.from({ length: c.tour.of }, (_, k) => `<i class="${k + 1 === c.tour.at ? "on" : k + 1 < c.tour.at ? "done" : ""}"></i>`).join("");
    mockBody.innerHTML = `
      <div class="mock-file">
        <span class="mono"><b class="mod">MODIFIED</b> ${esc(c.file)}</span>
        <span class="mono"><span class="add">${c.counts[0]}</span> <span class="del">${c.counts[1]}</span></span>
      </div>
      <div class="code code-${c.lang}">${lines}</div>
      <div class="layer layer-brief">
        <p class="layer-kicker">${esc(c.brief.kicker)}</p>
        <h4>${esc(c.brief.title)}</h4>
        <p>${c.brief.body}</p>
        <div class="brief-cite"><span class="mono">${esc(c.brief.cite[0])}</span><span class="mono add">${esc(c.brief.cite[1])}</span></div>
      </div>
      <div class="layer layer-map">
        <p class="layer-kicker">${esc(c.diagram.kicker)}</p>
        ${DIAGRAMS[c.diagram.svg]}
        <div class="evidence"><span class="ev-dot"></span>${c.diagram.evidence}</div>
      </div>
      <div class="dock">
        <div class="dock-idle"><span class="ev-dot"></span><span>Before and after trees captured · ${esc(c.meta)}</span></div>
        <div class="layer layer-tour">
          <div class="tour-progress">${pips}<span>Stop ${c.tour.at} of ${c.tour.of}</span></div>
          <div class="tour-card">
            <span class="tour-kicker">${esc(c.tour.phase)} · Current stop</span>
            <strong>${esc(c.tour.stop)}</strong>
            <span>${c.tour.body}</span>
          </div>
          <div class="tour-next"><span class="tour-kicker amber">Next stop</span> ${esc(c.tour.next)}</div>
        </div>
        <div class="layer layer-ask">
          <div class="bubble me">${esc(c.ask.q)}</div>
          <div class="bubble agent">
            <span class="agent-name"><span class="dot dot-violet"></span>Tour agent</span>
            <span class="typing"><i></i><i></i><i></i></span>
            <span class="answer">${c.ask.a}</span>
          </div>
          <div class="finding-chip"><span class="prio ${c.ask.finding[0].toLowerCase()}">${c.ask.finding[0]}</span>${esc(c.ask.finding[1])}<span class="finding-state">Open · needs your decision</span></div>
      </div>
      </div>`;
    diagramTab.textContent = c.diagramTab;

    stepsList.innerHTML = c.steps.map((text, i) => `
      <li class="story-step${i === currentStep ? " is-active" : ""}" data-step="${i}">
        <span class="step-num">0${i + 1} · ${STEP_TITLES[i][0]}</span>
        <h3>${STEP_TITLES[i][1]}</h3>
        <p>${text}</p>
        ${i === 0 ? `<button class="step-code" type="button" data-copy="${esc(c.command)}"><span class="prompt">$</span> ${esc(c.command)}</button>` : ""}
      </li>`).join("");
    $$(".story-step", stepsList).forEach((el) => stepIO.observe(el));
  }

  let currentStep = 0;
  let currentCase = 0;
  const setStep = (i) => {
    currentStep = i;
    mock.dataset.step = String(i);
    $$(".story-step", stepsList).forEach((el) => el.classList.toggle("is-active", Number(el.dataset.step) === i));
  };
  // Desktop: steps scroll vertically past a sticky mock. Phones: steps are a
  // horizontal swipe row under the mock, so watch the row's centre instead.
  const narrow = window.matchMedia("(max-width: 860px)").matches;
  const stepIO = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) setStep(Number(en.target.dataset.step));
  }, narrow
    ? { root: stepsList, rootMargin: "0px -45% 0px -45%", threshold: 0 }
    : { rootMargin: "-45% 0px -45% 0px", threshold: 0 });

  // Clicking a step jumps the mock to that step (helps on small screens too)
  stepsList?.addEventListener("click", (e) => {
    const li = e.target.closest(".story-step");
    if (!li || e.target.closest("[data-copy]")) return;
    setStep(Number(li.dataset.step));
    if (narrow) li.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "nearest", inline: "center" });
  });

  if (casesBar && CASES.length) {
    casesBar.innerHTML = CASES.map((c, i) => `
      <button class="case${i === 0 ? " is-active" : ""}" role="tab" aria-selected="${i === 0}" data-case="${i}">
        <span class="case-label">${esc(c.label)}</span>
        <span class="case-title">${esc(c.title)}</span>
        <span class="case-meta">${esc(c.meta)}</span>
      </button>`).join("");
    casesBar.addEventListener("click", (e) => {
      const b = e.target.closest(".case");
      if (!b) return;
      const i = Number(b.dataset.case);
      if (i === currentCase) return;
      currentCase = i;
      $$(".case", casesBar).forEach((el, k) => { el.classList.toggle("is-active", k === i); el.setAttribute("aria-selected", String(k === i)); });
      mock.classList.add("is-switching");
      setTimeout(() => {
        renderCase(CASES[i]);
        mock.classList.remove("is-switching");
        setStep(currentStep);
      }, reduceMotion ? 0 : 220);
    });
    renderCase(CASES[0]);
  }

  /* ───────── Terminal tabs + typing ───────── */
  const term = $("[data-tabs]");
  if (term) {
    const tabs = $$(".term-tabs button", term);
    const panels = $$(".term-panel", term);
    tabs.forEach((t) => t.addEventListener("click", () => {
      tabs.forEach((x) => { x.classList.toggle("is-active", x === t); x.setAttribute("aria-selected", String(x === t)); });
      panels.forEach((p) => p.classList.toggle("is-active", p.dataset.panel === t.dataset.tab));
    }));
    const typed = $("[data-type]", term);
    const after = $("[data-after-type]", term);
    if (typed && !reduceMotion) {
      const full = typed.textContent;
      typed.textContent = "";
      typed.classList.add("caret");
      after.classList.add("is-hidden");
      const io = new IntersectionObserver(([en]) => {
        if (!en.isIntersecting) return;
        io.disconnect();
        let k = 0;
        const step = () => {
          k += Math.max(1, Math.round(Math.random() * 3));
          typed.textContent = full.slice(0, k);
          if (k < full.length) setTimeout(step, 18 + Math.random() * 30);
          else { typed.classList.remove("caret"); setTimeout(() => after.classList.remove("is-hidden"), 250); }
        };
        setTimeout(step, 300);
      }, { threshold: 0.5 });
      io.observe(term);
    }
  }

  /* ───────── Demo video ───────── */
  const video = $("[data-demo]");
  const sound = $("[data-sound]");
  if (video) {
    if (!reduceMotion) {
      new IntersectionObserver(([en]) => {
        if (en.isIntersecting) video.play().catch(() => {});
        else video.pause();
      }, { threshold: 0.4 }).observe(video);
    } else {
      video.controls = true;
    }
    sound?.addEventListener("click", () => {
      video.muted = !video.muted;
      if (!video.muted) video.play().catch(() => {});
      sound.setAttribute("aria-pressed", String(!video.muted));
      $("span", sound).textContent = video.muted ? "Sound off" : "Sound on";
    });
  }

  /* ───────── Gallery: drag to scroll + lightbox ───────── */
  const gallery = $("[data-gallery]");
  const lightbox = $("[data-lightbox]");
  if (gallery && lightbox) {
    let down = false, sx = 0, sl = 0, moved = false;
    gallery.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse") return; down = true; moved = false; sx = e.clientX; sl = gallery.scrollLeft; });
    window.addEventListener("pointerup", () => { down = false; gallery.classList.remove("is-dragging"); });
    gallery.addEventListener("pointermove", (e) => {
      if (!down) return;
      const dx = e.clientX - sx;
      if (Math.abs(dx) > 4) { moved = true; gallery.classList.add("is-dragging"); }
      gallery.scrollLeft = sl - dx;
    });
    const img = $("img", lightbox);
    const close = () => { lightbox.classList.remove("is-open"); setTimeout(() => { lightbox.hidden = true; }, 250); };
    gallery.addEventListener("click", (e) => {
      const shot = e.target.closest(".shot");
      if (!shot || moved) return;
      img.src = shot.dataset.full;
      img.alt = $("img", shot).alt;
      lightbox.hidden = false;
      requestAnimationFrame(() => lightbox.classList.add("is-open"));
    });
    lightbox.addEventListener("click", close);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !lightbox.hidden) close(); });
  }
})();
