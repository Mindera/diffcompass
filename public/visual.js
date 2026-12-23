"use strict";
const $ = selector => document.querySelector(selector);
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.has("token")) {
  sessionStorage.setItem("diffcompass-token", fragment.get("token"));
  history.replaceState(null, "", location.pathname);
}
const headers = { "x-diffcompass-token": sessionStorage.getItem("diffcompass-token") || "" };
const drafts = new Map();
const motion = createMotion($);
const recording = id => session.screenshots.some(s => s.id === id && s.mimeType === "video/mp4");
const comparison = createComparisonTools($);
const mobile = createMobileReview($,comparison);
let session, selected, version, busy = false, loaded = false, start;
const surface = $("#surface");
const note = $("#feedback textarea");

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function error(message = "") {
  $("#sheetError").textContent = message;
  $("#sheetError").hidden = !message;
  $("#error").textContent = message;
  $("#error").hidden = !message;
}

async function api(path, data) {
  const response = await fetch("/api/" + path, data
    ? { method:"POST", headers:{ ...headers, "Content-Type":"application/json" }, body:JSON.stringify(data) }
    : { headers });
  if (!response.ok) throw new Error((await response.json()).error);
  return response;
}

const current = () => session.visual.cases.find(item => item.id === selected);
const result = () => current().results[version];
const pending = item => !!item.results.at(-1).correction;
const editable = () => session.status === "open" && !result().correction;
function draft() {
  const id = result().image;
  if (!drafts.has(id)) drafts.set(id, { note:"", manual:[] });
  return drafts.get(id);
}

function areasOf(d) {
  return [...(d.linked || []), ...d.manual];
}

const timeLabel = entry => formatTime(entry.timeMs) + (entry.endTimeMs === undefined ? "" : " – " + formatTime(entry.endTimeMs));
let inspected;
const queued = () => draft().queued || [];
const hasDraft = d => !!(areasOf(d).length || d.timeMs !== undefined || d.note.trim());
const annotations = correction => [correction, ...(correction.additional || [])];
const complete = d => d.timeMs !== undefined && !!d.note.trim();

function replaceDraft(active, queue) {
  drafts.set(result().image, { ...active, queued:queue });
  note.value = active.note;
  inspected = undefined;
  unpin();
  setSelecting(false);
  motion.restore(active);
  motion.seek(active.timeMs ?? +$("#timeline").value);
  error();
}

function editNote(entry) {
  if (busy) return;
  const { queued:queue, ...active } = draft();
  if (hasDraft(active) && !complete(active)) return error("Finish or clear the current note before editing another.");
  const others = queue.filter(n => n !== entry);
  if (complete(active)) others.push(active);
  replaceDraft(entry,others);
}

$("#addNote").onclick = () => {
  const { queued:queue = [], ...active } = draft();
  if (!complete(active) || queue.length >= 11) return;
  replaceDraft({ note:"", manual:[] },[...queue,active]);
  mobile.close();
  $("#timeline").focus();
};

function jumpToNote(entry) {
  unpin();
  inspected = result().correction ? entry : undefined;
  setSelecting(false);
  mobile.showResult();
  motion.restore(entry);
  motion.seek(entry.timeMs);
}

function renderMarkers() {
  const layer = $("#timeMarkers");
  layer.replaceChildren();
  if (!recording(result().image)) return;
  const correction = result().correction || current().results[version-1]?.correction;
  const entries = [
    ...(correction ? annotations(correction) : []),
    ...queued(), draft(),
  ];
  for (const entry of entries) {
    if (entry.timeMs === undefined) continue;
    const button = element("button","");
    button.type = "button";
    button.title = timeLabel(entry) + " · " + (entry.note || "Current note");
    button.setAttribute("aria-label",button.title);
    button.style.left = Math.min(100,entry.timeMs / Number($("#timeline").max)*100) + "%";
    if (entry.endTimeMs !== undefined) {
      button.className = "interval";
      button.style.width = Math.max(0,Math.min(entry.endTimeMs,+$("#timeline").max)-entry.timeMs) / +$("#timeline").max*100 + "%";
    }
    button.onclick = () => queued().includes(entry) ? editNote(entry) : jumpToNote(entry);
    layer.append(button);
  }
}

function renderQueue() {
  const list = $("#queuedNotes");
  list.replaceChildren();
  for (const entry of queued()) {
    const row = element("div","");
    const edit = element("button",timeLabel(entry) + " · " + entry.note);
    edit.title = "Edit note · " + entry.note;
    edit.type = "button";
    edit.onclick = () => editNote(entry);
    const remove = element("button","×");
    remove.type = "button";
    remove.setAttribute("aria-label","Remove note at " + timeLabel(entry));
    remove.onclick = () => {
      if (busy) return;
      draft().queued = queued().filter(n => n !== entry);
      mark();
    };
    row.append(edit,remove);
    list.append(row);
  }
  renderMarkers();
}

function notePayload({ target,manual,note,timeMs,endTimeMs }) {
  return { note,timeMs,endTimeMs,...(target ? { target,extraRegions:manual } : { regions:manual }) };
}

let selecting = false;
function controls() {
  const open = session.status === "open";
  $("#cancel").disabled = busy || !open;
  $("#requestCapture").hidden = !open;
  $("#requestCapture").disabled = busy || !loaded;
  $("#approve").disabled = busy || !open || !loaded || session.visual.cases.some(pending) || session.visual.requests?.some(r => !r.unavailable) ||
    [...drafts.values()].some(d => hasDraft(d) || d.queued?.length) || version !== current().results.length - 1;
  const video = recording(result().image);
  const count = queued().length + Number(complete(draft()));
  $("#addNote").hidden = !video || queued().length >= 11;
  $("#addNote").disabled = busy || !loaded || !complete(draft());
  $("#send").textContent = count > 1 ? "Send " + count + " notes" : "Send correction";
  $("#send").disabled = busy || !loaded || !editable() || (video
    ? !count || (hasDraft(draft()) && !complete(draft()))
    : !areasOf(draft()).length || !note.value.trim());
  surface.classList.toggle("active", loaded && editable() && !busy);
  $("#selectArea").hidden = !editable();
  $("#selectArea").disabled = busy || !loaded;
  $("#selectArea").setAttribute("aria-pressed", String(selecting));
  $("#selectArea").textContent = selecting ? "Done selecting" : "Select area";
  $(".pair").classList.toggle("selecting", selecting);
  surface.classList.toggle("selecting", selecting);
  mobile.update();
  motion.updatePin();
  note.disabled = busy;
}

function position(box, region) {
  Object.assign(box.style, {
    left: region.x * 100 + "%", top: region.y * 100 + "%",
    width: region.width * 100 + "%", height: region.height * 100 + "%",
  });
}

function removeArea(index) {
  const d = draft();
  const linked = d.linked?.length || 0;
  if (index < linked) {
    d.linked.splice(index, 1);
    d.target.indices.splice(index, 1);
    if (!d.linked.length) {
      delete d.target;
      delete d.context;
    }
  } else {
    d.manual.splice(index - linked, 1);
  }
  mark();
}

function mark() {
  const saved = inspected || result().correction;
  const d = draft();
  const areas = saved ? saved.regions || [saved.region] : areasOf(d);
  $("#marks").replaceChildren(...areas.map((area, i) => {
    const box = document.createElement("span");
    if (!i) box.id = "mark";
    if (areas.length > 1) {
      box.dataset.number = i + 1;
      if (area.x < .15) box.className = area.x + area.width > .85 ? "full-width" : "near-left";
    }
    position(box, area);
    if (!saved && editable()) {
      const remove = document.createElement("button");
      remove.innerHTML = '<svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="M2 2L10 10M10 2L2 10" stroke="currentColor" stroke-width="2"/></svg>';
      remove.type = "button";
      remove.setAttribute("aria-label", "Remove selection " + (i + 1));
      if (area.x + area.width > .89) {
        remove.classList.add(area.width < .2 ? "outside-left" : "inset-right");
      }
      if (area.y < .1) remove.classList.add("inset-top");
      remove.onpointerdown = event => event.stopPropagation();
      remove.onclick = event => {
        if (busy || !loaded) return;
        removeArea(i);
        if (event.detail === 0) {
          const remaining = $("#marks").querySelectorAll("button");
          (remaining[i] || remaining[i-1] || $("#selectArea")).focus();
        }
      };
      box.append(remove);
    }
    return box;
  }));
  renderQueue();
  const timed = d.timeMs !== undefined;
  $("#jumpTime").hidden = !timed;
  if (timed) $("#jumpTime").textContent = "Go to " + timeLabel(d);
  $("#clear").textContent = recording(result().image) ? "Discard current note" : "Clear all";
  $(".selection-actions").hidden = !areas.length && !timed && !(recording(result().image) && d.note);

  if (!areas.length) $("#marks").hidden = false;
  $("#undo").hidden = !d.manual.length;
  const count = areas.length ? areas.length + (areas.length === 1 ? " area selected." : " areas selected.") : "";
  const help = areas.length >= 12 ? "Limit reached. Undo or clear to select again."
    : selecting ? "Drag on the result to add an area. Esc to finish."
    : !areas.length && recording(result().image) ? timed ? (d.endTimeMs !== undefined ? "Range marked. Areas stay fixed throughout the interval." : "Time marked. You can also select an area.") : "Mark a time or select an area on the result."
    : !areas.length ? "Choose Select area or request a change from a decision." : "";
  $("#selection").textContent = [d.context, count, help].filter(Boolean).join(" ");
  controls();
}

function setSelecting(enabled) {
  selecting = enabled;
  start = undefined;
  if (enabled) {
    mobile.showResult();
    unpin();
    if (recording(result().image)) motion.seek(motion.selectionTime());
  }
  mark();
}

$("#selectArea").onclick = () => setSelecting(!selecting);

let pinned, preview;
function highlight(entry) {
  preview = entry;
  const layer = $("#highlights");
  layer.replaceChildren();
  for (const row of document.querySelectorAll(".evidence")) {
    row.classList.toggle("lit", entry?.button === row);
    row.setAttribute("aria-pressed", String(pinned?.button === row));
  }
  if (!entry) return;
  if (recording(result().image) && entry.item.timeMs !== undefined) {
    if (selecting) setSelecting(false);
    motion.seek(entry.item.timeMs);
  }
  layer.dataset.tone = entry.tone;
  for (const region of entry.item.regions) {
    const box = element("button", "");
    box.type = "button";
    box.setAttribute("aria-label", "Go to " + entry.text);
    box.onpointerdown = event => event.stopPropagation();
    box.onclick = () => {
      mobile.open(entry.tone === "decisions" ? "decisions" : "checks");
      entry.button.focus({ preventScroll:true });
      entry.button.scrollIntoView({ block:"nearest" });
    };
    position(box, region);
    layer.append(box);
  }
}

function unpin() {
  pinned = undefined;
  highlight();
}

document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
  if (selecting) setSelecting(false);
  unpin();
});

function evidenceRow(item, index, field) {
  const text = typeof item === "string" ? item : item.name || item.text;
  const linked = item.regions?.length;
  const button = element(linked ? "button" : "p", text);
  if (field === "checks") {
    const badge = element("span", item.status);
    badge.className = "badge " + item.status;
    button.replaceChildren(badge, element("strong", text), element("small", item.origin + " · " + item.evidence));
  }
  if (recording(result().image) && item.timeMs !== undefined) {
    const tag = element("span", formatTime(item.timeMs));
    tag.className = "time-tag";
    button.prepend(tag);
    if (!linked) {
      const jump = element("button", "");
      jump.append(...button.childNodes);
      jump.onclick = () => { mobile.showResult(); unpin(); setSelecting(false); motion.seek(item.timeMs); };
      return jump;
    }
  }
  if (!linked) return button;
  const tone = field === "checks" ? item.status : field;
  const entry = { button, tone, text, item };
  const wrap = element("div", "");
  wrap.dataset.tone = tone;
  wrap.className = "linked";
  button.className = "evidence";
  button.setAttribute("aria-pressed", "false");
  button.setAttribute("aria-controls", "highlights");
  button.onmouseenter = () => highlight(entry);
  button.onmouseleave = () => { if (preview === entry) highlight(pinned); };
  button.onfocus = () => { if (button.matches(":focus-visible")) highlight(entry); };
  button.onblur = () => { if (preview === entry && pinned !== entry) highlight(pinned); };
  button.onclick = () => {
    if (pinned === entry) return unpin();
    mobile.showResult();
    pinned = entry;
    highlight(entry);
    comparison.reveal(item.regions[0]);
    if (!matchMedia("(hover: hover)").matches || surface.getBoundingClientRect().bottom < 0) {
      surface.scrollIntoView({ block:"center" });
    }
  };
  wrap.append(button);
  if (editable()) {
    const change = element("button", "Request a change");
    change.className = "attach";
    change.onclick = () => {
      if (!loaded || busy) return;
      if (draft().manual.length + item.regions.length > 12) return error("Clear some manual areas before attaching this decision.");
      if (recording(result().image)) {
        if (draft().endTimeMs !== undefined) return error("Finish the range note before attaching a timed decision.");
        const time = item.timeMs ?? +$("#timeline").value;
        if (draft().manual.length && draft().timeMs !== time) return error("Clear the areas marked at another time before attaching this decision.");
        draft().timeMs = time;
        motion.seek(time);
      }
      Object.assign(draft(), { target:{ field, index, indices:item.regions.map((_, i) => i) }, context:text, linked:[...item.regions] });
      unpin();
      setSelecting(false);
      mobile.open("feedback");
      note.focus();
    };
    wrap.append(change);
  }
  return wrap;
}

// Keep independent evidence, versions and drafts for each pair. A profile can
// have several states, so never guess between multiple possible counterparts.
function configurationGroups(cases) {
  const groups = [];
  const key = item => JSON.stringify([item.platform,item.configuration,item.profile?.device]);
  for (const matches of Object.values(Object.groupBy(cases,key))) {
    const stills = matches.filter(item => !recording(item.reference));
    const videos = matches.filter(item => recording(item.reference));
    if (stills.length === 1 && videos.length === 1) groups.push(matches);
    else for (const item of matches) groups.push([item]);
  }
  return groups;
}

const positions = new Map();
function selectCase(item) {
  mobile.close();
  if (busy || item.id === selected) return;
  if (loaded && recording(result().image)) positions.set(result().image, +$("#timeline").value);
  selected = item.id;
  version = item.results.length - 1;
  return render();
}

function navigation() {
  const groups = configurationGroups(session.visual.cases);
  const active = groups.find(group => group.includes(current()));
  const video = recording(current().reference);
  const mixed = session.visual.cases.some(item => recording(item.reference) !== video);
  $("#mediaSwitch").hidden = !mixed;
  for (const [button, isVideo] of [[$("#screenshots"),false],[$("#recordings"),true]]) {
    const target = active.find(item => recording(item.reference) === isVideo);
    button.disabled = !target;
    button.title = target ? "" : "Unavailable for this configuration";
    button.setAttribute("aria-pressed", String(isVideo === video));
    button.onclick = async () => {
      if (!target || busy || target.id === selected) return;
      await selectCase(target);
      if (isVideo && loaded) mobile.focusCapture();
    };
  }
  updateCoverage(session.visual, session.status, groups.length);
  const nav = $("#cases");
  nav.replaceChildren();
  for (const [platform, entries] of Object.entries(Object.groupBy(groups, group => group[0].platform))) {
    nav.append(element("h3", platform));
    for (const group of entries) {
      const item = group.find(c => recording(c.reference) === video) || group[0];
      const [size, ...rest] = item.configuration.split(" · ");
      const button = element("button", size);
      if (item.profile) {
        button.append(element("small", item.profile.device + " · " + item.profile.appearance));
        button.append(element("small", item.profile.orientation + " · " + item.profile.textScale + "%"));
      } else if (rest.length) button.append(element("small", rest.join(" · ")));
      if (entries.some(([c]) => !group.includes(c) && c.configuration === item.configuration && c.profile?.device === item.profile?.device)) {
        button.append(element("small", item.steps));
      }
      if (mixed && group.length === 1) button.append(element("small", recording(item.reference) ? "Recordings only" : "Screenshots only"));
      if (group.some(pending)) button.append(element("small", "Awaiting agent"));
      else if (item.results.length > 1) button.append(element("small", "Update " + (item.results.length - 1)));
      button.append(checkSummary(item.results.at(-1)));
      button.setAttribute("aria-current", String(group === active));
      button.onclick = () => selectCase(item);
      nav.append(button);
    }
  }
}

async function capture(img, id, turn) {
  if (img.dataset.image === id) return;
  const response = await api("screenshots/" + encodeURIComponent(id));
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  if (turn !== generation) return URL.revokeObjectURL(url);
  const video = recording(id);
  if (video !== (img.tagName === "VIDEO")) {
    const node = document.createElement(video ? "video" : "img");
    node.id = img.id;
    node.draggable = false;
    node.setAttribute("aria-label", img.id === "result" ? "Implementation capture" : "Reference capture");
    img.replaceWith(node);
    if (img.src) URL.revokeObjectURL(img.src);
    img = node;
  }
  delete img.dataset.image;
  if (img.src) URL.revokeObjectURL(img.src);
  if (video) {
    const frames = img.id === "result" ? frameTimes(blob) : undefined;
    img.muted = true;
    img.playsInline = true;
    await new Promise((resolve,reject) => {
      img.onloadeddata = resolve;
      img.onerror = () => reject(Error("Use an MP4 encoding supported by this browser."));
      img.src = url;
    });
    const times = await frames;
    if (turn === generation) img.frames = times;
  } else {
    img.src = url;
    await img.decode();
  }
  if (turn === generation) img.dataset.image = id;
}

let generation = 0;
async function render() {
  inspected = undefined;
  motion.reset();
  const turn = ++generation;
  selecting = false;
  loaded = false;
  $(".tools").disabled = true;
  start = undefined;
  const item = current(), view = result();
  const open = session.status === "open";
  $("main").hidden = false;
  $("#status").textContent = open ? "In review" : session.status === "accepted" ? "Approved" : "Cancelled";
  $("h1").textContent = session.visual.title;
  $("#steps").textContent = item.steps;
  $("#referenceSource").textContent = item.referenceSource;
  $("#source").textContent = view.source;
  $("#comparisonNote").hidden = !view.comparisonNote;
  $("#comparisonNote").textContent = view.comparisonNote || "";
  navigation();
  const picker = $("#history");
  picker.hidden = item.results.length < 2;
  picker.replaceChildren(...item.results.map((_, i) => new Option(i ? "Update " + i : "Original", i)));
  picker.value = version;
  const previous = $("#previous");
  previous.replaceChildren();
  const correction = view.correction || item.results[version - 1]?.correction;
  if (correction) {
    previous.append(element("strong", view.correction ? (pending(item) && view === item.results.at(-1) && open ? "Awaiting agent" : "Sent to agent") : "Returned for review"));
    for (const entry of annotations(correction)) {
      if (entry.context) previous.append(element("small",entry.context));
      previous.append(element("p",entry.note));
      if (entry.timeMs !== undefined) {
        const jump = element("button","Go to " + timeLabel(entry));
        jump.onclick = () => jumpToNote(entry);
        previous.append(jump);
      }
    }
  }
  $("#feedback form").hidden = !editable();
  note.value = draft().note;
  $("#hint").textContent = view.correction?.timeMs !== undefined ? "Use Go to in Correction to revisit the marked time." : view.correction ? "The outlines show where you requested changes."
    : version ? "Compare the update with the reference. Select the original to revisit your mark."
    : "Checks are evidence. Only you can approve the review.";
  unpin();
  $(".guide").hidden = !view.decisions?.some(item => item.regions?.length);
  for (const field of ["decisions", "unverified", "checks"]) {
    const entries = view[field] || [];
    $("#" + field).replaceChildren(...entries.map((item, index) => evidenceRow(item, index, field)));
    if (!entries.length) $("#" + field).append(element("p", field === "checks" ? "No checks reported." : "None reported."));
  }
  mark();
  $(".pair").style.visibility = "hidden";
  try {
    await Promise.all([capture($("#reference"), item.reference, turn), capture($("#result"), view.image, turn)]);
    if (turn !== generation) return;
    comparison.show(item, view);
    mobile.sync();
    if (recording(view.image)) motion.show(draft().timeMs ?? correction?.timeMs ?? positions.get(view.image));
    $(".tools").disabled = false;
    $(".pair").style.visibility = "";
    loaded = true;
    controls();
  } catch (e) { if (turn === generation) error("Could not display the captures. " + e.message); }
}

function point(event) {
  const rect = surface.getBoundingClientRect();
  const clamp = n => Math.max(0, Math.min(1, n));
  return { x:clamp((event.clientX - rect.left) / rect.width), y:clamp((event.clientY - rect.top) / rect.height) };
}
function draggedArea(event) {
  const end = point(event);
  const width = Math.abs(start.x - end.x), height = Math.abs(start.y - end.y);
  const rect = surface.getBoundingClientRect();
  if (width * rect.width < 4 || height * rect.height < 4) return;
  return { x:Math.min(start.x,end.x), y:Math.min(start.y,end.y), width, height };
}

surface.onpointerdown = event => {
  if (!selecting || (recording(result().image) && $("#marks").hidden) || !surface.classList.contains("active") || event.button !== 0 || !event.isPrimary) return;
  if (areasOf(draft()).length >= 12) return;
  start = { ...point(event), id:event.pointerId };
  surface.setPointerCapture(event.pointerId);
};
surface.onpointermove = event => {
  if (start?.id !== event.pointerId) return;
  const area = draggedArea(event);
  let box = $("#marks .drawing");
  if (!area) return box?.remove();
  if (!box) {
    box = document.createElement("span");
    box.className = "drawing";
    $("#marks").append(box);
  }
  position(box, area);
};
surface.onpointerup = event => {
  if (start?.id !== event.pointerId) return;
  const area = draggedArea(event);
  start = undefined;
  if (area) {
    if (recording(result().image)) motion.pin();
    draft().manual.push(area);
  }
  mark();
};
surface.onlostpointercapture = event => {
  if (start?.id !== event.pointerId) return;
  start = undefined;
  mark();
};
$("#undo").onclick = () => { draft().manual.pop(); mark(); };
$("#clear").onclick = () => {
  if (recording(result().image)) return replaceDraft({ note:"",manual:[] },queued());
  drafts.set(result().image, { note:note.value, manual:[] });
  unpin();
  mark();
};
note.oninput = () => {
  draft().note = note.value;
  if (recording(result().image)) $(".selection-actions").hidden = !hasDraft(draft());
  renderMarkers();
  controls();
};
$("#history").onchange = event => { version = Number(event.target.value); render(); };

async function submit(action) {
  if (busy) return;
  busy = true;
  error();
  controls();
  try { await action(); }
  catch (e) { error(e.message); }
  finally { busy = false; controls(); }
}
$("#feedback form").onsubmit = event => {
  event.preventDefault();
  if ($("#send").disabled) return;
  const image = result().image;
  submit(async () => {
    const entries = [...queued(), ...(hasDraft(draft()) ? [draft()] : [])];
    const [first,...additional] = entries.sort((a,b) => a.timeMs - b.timeMs).map(notePayload);
    session = await (await api("visual/corrections", {
      caseId:selected, image, ...first, ...(additional.length ? {additional} : {}),
    })).json();
    mobile.close();
    drafts.delete(image);
    await render();
  });
};

const dialog = $("dialog");
function confirmClose(approve) {
  mobile.close();
  const revision = session.revision;
  $("#question").textContent = approve ? "Approve captured configurations?" : "Cancel this review?";
  $("#detail").textContent = approve ? "This closes the review and tells the agent you accept the results. No baselines will change."
    : "This closes the review. Pending requests and corrections will no longer receive updates.";
  const failures = session.visual.cases.filter(c => c.results.at(-1).checks?.some(check => check.status === "failed"));
  if (approve && session.visual.requests?.length) {
    $("#detail").append(element("p", "Unavailable captures are excluded from approval: " + session.visual.requests.map(r => r.platform + " " + r.configuration).join(", ")));
  }
  if (approve && failures.length) {
    $("#detail").append(element("p", "Failed checks remain in " + failures.map(c => c.platform + " " + c.configuration + (recording(c.reference) ? " (recording)" : " (screenshot)")).join(", ") + "."));
  }
  $("#confirm").textContent = approve ? "Approve review" : "Cancel review";
  dialog.returnValue = "";
  dialog.onclose = () => {
    if (dialog.returnValue !== "confirm") return;
    submit(async () => {
      const outcome = approve ? "accepted" : "cancelled";
      await api("close", { outcome, revision });
      session.status = outcome;
      await render();
    });
  };
  dialog.showModal();
}
$("#approve").onclick = () => confirmClose(true);
$("#cancel").onclick = () => confirmClose(false);

async function refresh() {
  try {
    if (busy) return;
    const next = await (await api("session")).json();
    if (busy || next.revision <= session?.revision) return;
    if (session && session.status !== "open") return;
    const old = session && current();
    session = next;
    selected ??= session.visual.cases[0].id;
    if (old && old.results.at(-1).image !== current().results.at(-1).image) drafts.delete(old.results.at(-1).image);
    if (!old || old.results.length !== current().results.length) version = current().results.length - 1;
    error();
    await render();
  } catch (e) { error("Cannot reach the review. " + e.message); }
  finally { if (!session || session.status === "open") setTimeout(refresh, 1500); }
}
refresh();
