"use strict";

function createMobileReview($, comparison, showLatestTurn) {
  const compact = matchMedia("(max-width:760px)");
  const sheet = $("#reviewSheet"), body = $("#sheetContent"), pair = $(".pair");
  const layout = $("#mobileLayout"), zoom = $("#zoom");
  const nav = $("nav");
  const sections = {
    profiles:[$("#appearance"),nav,$("#cancel")],
    decisions:[$("#decisions").parentElement],
    checks:[$("#unverified").parentElement,$("#checks").parentElement],
    feedback:[$("#feedback")],
  };
  const titles = { profiles:"Configurations", decisions:"Agent decisions", checks:"Checks & unverified", feedback:"Feedback" };
  const homes = new Map();
  for (const node of Object.values(sections).flat()) {
    const home = document.createComment("sheet slot");
    node.before(home);
    homes.set(node,home);
  }
  function close() {
    if (sheet.open) sheet.close();
    for (const node of [...body.children]) homes.get(node).after(node);
  }
  function open(key) {
    if (!compact.matches) return;
    close();
    $("#sheetTitle").textContent = titles[key];
    sheet.dataset.view = key;
    body.append(...sections[key]);
    sheet.showModal();
    if (key === "feedback") showLatestTurn();
    body.scrollTop = 0;
  }
  sheet.oncancel = e => { e.preventDefault(); close(); };
  sheet.onclick = e => { if (e.target === sheet && e.clientY < sheet.getBoundingClientRect().top) close(); };
  $("#closeSheet").onclick = close;
  for (const button of document.querySelectorAll("[data-sheet]")) {
    button.setAttribute("aria-haspopup","dialog");
    button.onclick = () => open(button.dataset.sheet);
  }
  function face(resultVisible) {
    pair.dataset.face = resultVisible ? "result" : "reference";
    $("#showReference").setAttribute("aria-pressed",String(!resultVisible));
    $("#showResult").setAttribute("aria-pressed",String(resultVisible));
  }
  function showResult() {
    if (!compact.matches) return;
    close();
    face(true);
  }
  $("#showReference").onclick = () => { setSelecting(false); face(false); };
  $("#showResult").onclick = showResult;
  function sync() {
    const mode = $(".modes [aria-pressed=true]").dataset.mode;
    for (const option of layout.options) {
      const button = document.querySelector('[data-mode="'+option.value+'"]');
      if (button) {
        option.disabled = button.disabled || button.hidden;
        option.hidden = button.hidden;
      }
    }
    if (mode !== "side" || layout.value !== "swipe") layout.value = mode;
    const swipe = compact.matches && layout.value === "swipe";
    pair.classList.toggle("swipe",swipe);
    $("#faces").hidden = !swipe;
    face(true);
  }
  layout.onchange = () => {
    setSelecting(false);
    comparison.display(layout.value === "swipe" ? "side" : layout.value);
    sync();
  };
  compact.onchange = () => {
    close();
    if (loaded) sync();
  };
  function fit() {
    if (!compact.matches) return;
    const bar = $("#reviewBar").offsetHeight;
    const tools = $("#motion").offsetHeight;
    const caption = Math.max(...[...pair.querySelectorAll("figcaption")].map(el => el.offsetHeight));
    const available = innerHeight - bar - tools - caption - 36;
    pair.style.setProperty("--phone-fit", Math.max(220,available)+"px");
  }
  const observer = new ResizeObserver(entries => {
    fit();
    if (compact.matches && entries.some(e => e.target === $("#motion")) &&
        !$("#motion").hidden && $("#motion").getBoundingClientRect().top <= 1) focusCapture();
  });
  for (const el of [$("#motion"),$("#reviewBar"),...pair.querySelectorAll("figcaption")]) observer.observe(el);
  window.addEventListener("resize",fit);
  function focusCapture() {
    if (!compact.matches || sheet.open || pair.classList.contains("stacked")) return;
    fit();
    const bottom = $("#reviewBar").getBoundingClientRect().top;
    const top = $("#motion").offsetHeight;
    const rect = pair.getBoundingClientRect();
    if (rect.bottom > bottom || rect.top < top) window.scrollBy(0,rect.top-top-10);
  }
  $("#play").addEventListener("click",focusCapture);
  $("#selectArea").addEventListener("click",() => { if (!selecting) focusCapture(); });
  function update() {
    const item = current();
    const profile = item.profile;
    const title = profile ? profile.width + " × " + profile.height + " · " + profile.textScale + "% · " + profile.appearance : item.configuration;
    const count = session.visual.requests?.length;
    $("#profilePicker").textContent = item.platform + " · " + title + (count ? " · " + count + (count === 1 ? " request" : " requests") : "");
    const d = draft();
    const notes = queued().length + Number(hasDraft(d)) + Number(!!reviewDraft.trim());
    $('[data-sheet="feedback"]').textContent = "Feedback" + (notes ? " (" + notes + ")" : "");
    const failed = result().checks.filter(c => c.status === "failed").length;
    $('[data-sheet="checks"]').classList.toggle("has-failure",!!failed);
  }

  // A fitted pane leaves vertical page scrolling to the browser. At higher
  // magnification the same gesture pans the capture, including its annotations.
  for (const pane of pair.querySelectorAll(".pane")) {
    const points = new Map();
    let swipeStart, pinch;
    const distance = () => {
      const [a,b] = [...points.values()];
      return Math.hypot(a.x-b.x,a.y-b.y);
    };
    pane.addEventListener("pointerdown",e => {
      if (!compact.matches || e.pointerType !== "touch" || selecting || e.target.closest("button")) return;
      points.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if (points.size === 1 && !+zoom.value) swipeStart = {x:e.clientX,y:e.clientY};
      if (points.size !== 2) return;
      swipeStart = undefined;
      const media = pane.querySelector(pair.classList.contains("single") ? "#underlay" : "#reference,#result");
      const rect = media.getBoundingClientRect();
      const [a,b] = [...points.values()];
      const x = (a.x+b.x)/2, y = (a.y+b.y)/2;
      pinch = { distance:Math.max(1,distance()), factor:rect.width/(media.naturalWidth || media.videoWidth),
        x:(x-rect.left)/rect.width,y:(y-rect.top)/rect.height };
    });
    pane.addEventListener("pointermove",e => {
      if (!points.has(e.pointerId)) return;
      points.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if (!pinch || points.size !== 2) return;
      const factor = pinch.factor * distance()/pinch.distance;
      const [a,b] = [...points.values()];
      comparison.pinch(factor,pinch,pane,(a.x+b.x)/2,(a.y+b.y)/2);
    });
    function finish(e) {
      if (!points.delete(e.pointerId)) return;
      if (swipeStart && e.type === "pointerup" && pair.classList.contains("swipe")) {
        const dx = e.clientX-swipeStart.x, dy = e.clientY-swipeStart.y;
        if (Math.abs(dx)>45 && Math.abs(dx)>Math.abs(dy)*1.5) face(dx<0);
      }
      pinch = swipeStart = undefined;
    }
    pane.addEventListener("pointerup",finish);
    pane.addEventListener("pointercancel",finish);
  }
  return { open, close, sync, update, showResult, focusCapture };
}
