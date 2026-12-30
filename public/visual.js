"use strict";
const $ = selector => document.querySelector(selector);
const fragment = new URLSearchParams(location.hash.slice(1));
const inMedia = document.documentElement.dataset.panel === "true";
const visualId = new URLSearchParams(location.search).get("id");
if (!inMedia && fragment.has("token")) {
  sessionStorage.setItem("diffcompass-token", fragment.get("token"));
  history.replaceState(null, "", location.pathname);
}
const headers = { "x-diffcompass-token": sessionStorage.getItem("diffcompass-token") || "" };
const drafts = new Map();
const motion = createMotion($);
let indexedMedia;
const recordings = new Set();
function recording(id) {
  if (indexedMedia !== session.screenshots) {
    indexedMedia = session.screenshots;
    recordings.clear();
    for (const media of indexedMedia) if (media.mimeType === "video/mp4") recordings.add(media.id);
  }
  return recordings.has(id);
}
const comparison = createComparisonTools($);
const mobile = createMobileReview($,comparison,showLatestTurn);
let session, selected, version, busy = false, loaded = false, start;
const surface = $("#surface");
const note = $("#feedback textarea");
const questionOnly = $("#questionOnly");
questionOnly.onchange = () => {
  draft().questionOnly = questionOnly.checked;
  controls();
};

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
  const base = inMedia && path !== "theme" ? "/api/visual-reviews/" + encodeURIComponent(visualId) + "/" : "/api/";
  const response = await fetch(base + path, data
    ? { method:"POST", headers:{ ...headers, "Content-Type":"application/json" }, body:JSON.stringify(data) }
    : { headers });
  if (!response.ok) throw new Error((await response.json()).error);
  return response;
}

window.reviewTourTheme.bind($("#theme-select"), async data => (await api("theme", data)).json(), error);

if (inMedia && parent !== window) {
  $("#backMedia").hidden = false;
  $("#backMedia").onclick = () => parent.postMessage("visual-back",location.origin);
  const syncTheme = () => {
    const theme = parent.document.documentElement.dataset.theme;
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  };
  syncTheme();
  parent.addEventListener("diffcompass-theme-change",syncTheme);
}

const current = () => session.visual.cases.find(item => item.id === selected);
const result = () => current().results[version];
const pending = item => !!item.results.at(-1).correction;
const editable = () => session.status === "open" && result() === current().results.at(-1) && !result().correction;
const answers = new Map();
function outstanding(correction) {
  const turn = correction?.conversation?.at(-1);
  return turn?.question && !turn.answer ? turn : undefined;
}
function activeCorrection() {
  return session.status === "open" && result() === current().results.at(-1) ? result().correction : undefined;
}
function showLatestTurn() {
  const thread = $("#previous .case-thread");
  if (!thread?.clientHeight) return;
  // An agent question and the reviewer's reply share the same container.
  thread.scrollTop = outstanding(activeCorrection()) ? thread.lastElementChild.offsetTop : thread.scrollHeight;
}

function deliveryLabel(id) {
  return session.visualProgress?.[id]?.followUpStatus === "queued" ? "Queued" : "Delivered";
}

function conversation(container,correction) {
  for (const turn of correction.conversation || []) {
    const thread = element("div","");
    thread.className = "clarification";
    if (turn.followUp) {
      if (turn === correction.conversation.at(-1) && session.visualProgress?.[correction.eventId]?.followUpStatus) {
        const label = element("small",deliveryLabel(correction.eventId));
        label.className = "delivery";
        label.setAttribute("role","status");
        thread.append(label);
      }
      thread.append(element("strong","You"),element("p",turn.followUp));
    }
    else thread.append(element("strong","Agent"),element("p",turn.question));
    if (turn.answer) thread.append(element("strong","You"),element("p",turn.answer));
    container.append(thread);
  }
}
function draft() {
  const id = result().image;
  if (!drafts.has(id)) drafts.set(id, { note:"", manual:[] });
  return drafts.get(id);
}

function areasOf(d) {
  return [...(d.links || []).flatMap(link => link.regions), ...d.manual];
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

function notePayload({ links = [],manual,note,timeMs,endTimeMs }) {
  const targets = links.map(link => link.target);
  if (!targets.length && !manual.length && timeMs === undefined) return {scope:"case",note};
  return { note,timeMs,endTimeMs,...(targets.length ? { targets,extraRegions:manual } : { regions:manual }) };
}

let reviewingAll = false, reviewDraft = "";
const shortcut = /Mac/.test(navigator.platform) ? "⌘" : "Ctrl";
$("#selectArea").title = "Drag to mark areas, or " + shortcut + "-drag on the result for one area";
function showScope(all) {
  reviewingAll = all;
  $("#comparisonAttachment").hidden = all;
  $("#caseScope").setAttribute("aria-pressed", String(!all));
  $("#reviewScope").setAttribute("aria-pressed", String(all));
  const thread = !all && activeCorrection();
  const turn = outstanding(thread);
  $("#caseDetails").hidden = all || !!thread;
  $("#previous").hidden = all;
  if (!all) showLatestTurn();
  $("#reviewThread").hidden = $("#reviewHelp").hidden = !all;
  $("#feedback form").hidden = all ? session.status !== "open" : !thread && !editable();
  note.value = all ? reviewDraft : thread ? answers.get(thread.eventId) || "" : draft().note;
  note.placeholder = all ? "Message about the entire review" : turn ? "Reply to the agent…" : thread ? "Add a follow-up…" : "Ask a question or suggest a change…";
  note.setAttribute("aria-label", all ? "Review message" : turn ? "Reply to agent" : thread ? "Follow-up message" : "Case feedback");
}
$("#caseScope").onclick = () => { showScope(false); controls(); };
$("#reviewScope").onclick = () => {
  setSelecting(false);
  showScope(true);
  controls();
  $("#reviewThread").scrollTop = $("#reviewThread").scrollHeight;
};

function renderMessages() {
  const thread = $("#reviewThread");
  const messages = session.visual.messages || [];
  thread.replaceChildren();
  for (const {id,note,reply} of messages) {
    thread.append(element("strong","You"),element("p",note));
    if (reply) thread.append(element("strong","Agent"),element("p",reply));
    else thread.append(statusBadge(requestStatus(id),id));
  }
  $("#reviewScope").textContent = "Entire review" + (messages.length ? " (" + messages.length + ")" : "");
  thread.scrollTop = thread.scrollHeight;
}

function requestStatus(id) {
  if (session.status !== "open") return "Cancelled";
  if (session.visual.cases.some(item => {
    const correction = item.results.at(-1).correction;
    return correction?.eventId === id && outstanding(correction);
  })) return "Waiting for your input";
  const stage = session.visualProgress?.[id]?.stage;
  if (stage === "received") return "Received";
  return stage === "working" || session.visualClaims?.includes(id) ? "In progress" : "Pending";
}

const correctionStages = ["Pending","Received","In progress","Ready to verify"];
const stageHelp = {
  "Pending":"Waiting for delivery to the agent.",
  "Received":"Delivered to the agent’s queue. Waiting for pickup.",
  "In progress":"The agent picked this up. Waiting for an updated capture.",
  "Ready to verify":"Accept this update now or approve the review in one go.",
};

function updateElapsed(time) {
  const seconds = Math.max(0,Math.floor((Date.now() - Number(time.dataset.since))/1000));
  const minutes = Math.floor(seconds/60);
  time.textContent = minutes >= 60 ? Math.floor(minutes/60) + "h " + minutes%60 + "m"
    : minutes ? minutes + "m " + seconds%60 + "s" : seconds + "s";
}

function appendElapsed(parent,id) {
  const since = session.visualProgress?.[id]?.since;
  if (!Number.isFinite(since)) return;
  const time = element("time","");
  time.dataset.since = since;
  time.dateTime = new Date(since).toISOString();
  time.title = "Since " + new Date(since).toLocaleTimeString();
  time.setAttribute("aria-live","off");
  updateElapsed(time);
  parent.append(time);
}

setInterval(() => document.querySelectorAll("time[data-since]").forEach(updateElapsed),1000);

function statusBadge(status,id) {
  const badge = element("strong",status);
  badge.className = "tracker-status";
  badge.dataset.status = status;
  if (id) appendElapsed(badge,id);
  return badge;
}

function correctionProgress(status) {
  const stages = element("ol","");
  stages.className = "correction-progress";
  stages.setAttribute("aria-label","Correction progress");
  const current = correctionStages.indexOf(status);
  correctionStages.forEach((stage,index) => {
    const step = element("li","");
    const marker = element("span",index < current ? "✓" : "");
    marker.setAttribute("aria-hidden","true");
    step.append(marker,element("span",stage));
    if (index === current) step.setAttribute("aria-current","step");
    if (index < current) step.className = "complete";
    stages.append(step);
  });
  return stages;
}

function showCorrectionStatus(heading,id) {
  const status = requestStatus(id);
  heading.replaceChildren(statusBadge(status,id));
  if (result().correction?.questionOnly) heading.append(element("small","Waiting for a written answer."));
  else if (stageHelp[status]) heading.append(element("small",stageHelp[status]));
}

function approvalItems() {
  const items = [];
  for (const item of session.visual.cases) {
    for (const [index,old] of item.results.slice(0,-1).entries()) {
      const draft = drafts.get(old.image);
      if (draft && (hasDraft(draft) || draft.queued?.length)) items.push({item,oldDraft:draft,index});
    }
    const d = drafts.get(item.results.at(-1).image);
    if (item.stale) items.push({reason:"Out of date",item,stale:item.stale});
    if (pending(item)) items.push({reason:"Pending correction",item,correction:item.results.at(-1).correction});
    else if (d && (hasDraft(d) || d.queued?.length)) items.push({reason:"Unsent feedback",item});
  }
  for (const request of session.visual.requests || []) {
    if (!request.unavailable) items.push({reason:"Pending capture",request});
  }
  if (reviewDraft.trim()) items.push({reason:"Unsent review message",review:true});
  for (const message of session.visual.messages || []) if (!message.reply) items.push({reason:"Entire review",review:true,message});
  if (version !== current().results.length - 1) items.push({reason:"Viewing an older result",latest:true,item:current()});
  return items;
}

function reducedMotion(item) {
  if (!item || !recording(item.reference)) return false;
  // Older reviews sometimes specify the setting only in the reproduction steps.
  return item.reducedMotion ?? /^(?:turn on|enable) reduced? motion\b/i.test(item.steps.trim());
}

function trackerLabel({reason,item,request}) {
  const c = item || request;
  if (!c) return reason;
  return [c.state,c.platform,c.profile?.device,c.configuration,request?.recording || (item && recording(item.reference)) ? "Recording" : "",reducedMotion(item) && "Reduced motion"].filter(Boolean).join(" · ");
}

async function goToApprovalItem({item,request,review,latest,update,stale}) {
  if (busy) return;
  mobile.close();
  if (request) {
    mobile.open("profiles");
    const row = Array.from($("#requests").children).find(el => el.dataset.request === request.id);
    row?.querySelector("button")?.focus();
    row?.scrollIntoView({block:"nearest"});
    return;
  }
  if (item) {
    const next = session.visual.cases.find(c => c.id === item.id);
    const targetVersion = update ?? next.results.length - 1;
    if (next.id !== selected) await selectCase(next,targetVersion);
    else if (version !== targetVersion) {
      version = targetVersion;
      await render();
    }
    if (stale) return $("#staleCase").scrollIntoView({block:"center"});
    if (latest || update !== undefined) {
      $("#surface").scrollIntoView({block:"center"});
      return;
    }
  }
  showScope(!!review);
  controls();
  mobile.open("feedback");
  const target = review || activeCorrection() ? note : $("#withdrawCorrection") || note;
  target.focus({preventScroll:true});
  (target === note ? note.form : target).scrollIntoView({block:"nearest"});
}

const tracker = $("#approvalList");
const trackerList = $("#approvalItems");
const trackerSearch = $("#trackerSearch"), trackerFilter = $("#trackerFilter");

let feedbackFilter = "all";
function filterTracker() {
  for (const button of trackerFilter.children) button.setAttribute("aria-pressed",String(button.value === feedbackFilter));
  const terms = trackerSearch.value.toLowerCase().trim().split(/\s+/);
  let visible = 0;
  for (const card of trackerList.children) {
    const text = terms[0] ? card.textContent.toLowerCase() : "";
    const filter = feedbackFilter;
    card.hidden = (filter === "mine" ? !card.dataset.requestId : filter !== "all" && card.dataset.group !== filter) ||
      !terms.every(term => text.includes(term));
    if (!card.hidden) visible++;
  }
  $("#trackerEmpty").hidden = visible > 0 || !trackerList.childElementCount;
}
trackerFilter.onclick = event => {
  const button = event.target.closest("button");
  if (!button) return;
  feedbackFilter = button.value;
  filterTracker();
  trackerList.scrollTop = 0;
};
trackerSearch.oninput = () => {
  filterTracker();
  trackerList.scrollTop = 0;
};

function expandCard(card,expanded) {
  card.querySelector(".tracker-toggle").setAttribute("aria-expanded",String(expanded));
  card.querySelector(".tracker-body").hidden = !expanded;
  card.querySelector(".tracker-preview").hidden = expanded;
}

function trackerCard(entry,status,eventId,group,row,actions) {
  const {item,correction,message,request,update} = entry;
  const card = element("article","");
  card.dataset.key = eventId || JSON.stringify([item?.id,entry.reason,entry.index,update]);
  card.dataset.group = group;
  const toggle = element("button","");
  toggle.className = "tracker-toggle";
  const target = item || request;
  const title = element("span",target ?
    [target.platform,target.configuration.split(" · ")[0],target.profile && target.profile.textScale+"%",
      item && recording(item.reference) && "Recording",update && "Update "+update,target.state || target.steps]
      .filter(Boolean).join(" · ") : entry.reason);
  if (entry.related) title.textContent = "+"+entry.related.length+" related · "+title.textContent;
  title.title = title.textContent;
  title.className = "tracker-title";
  const preview = element("span",entry.stale || correction?.note || message?.note || request?.steps ||
    entry.oldDraft?.note || (update && comparisonExplanation(item,item.results[update])) ||
    (entry.review ? reviewDraft : drafts.get(item?.results.at(-1).image)?.note) || entry.reason || "View details");
  preview.className = "tracker-preview";
  toggle.append(statusBadge(status,eventId),title,preview);
  row.className = "tracker-body";
  row.prepend(actions);
  if (correction) {
    card.dataset.requestId = correction.eventId;
    const header = element("div","");
    header.className = "request-header";
    header.append(toggle,requestLink(correction.eventId));
    card.append(header,row);
  } else card.append(toggle,row);
  toggle.onclick = () => {
    const expand = row.hidden;
    for (const other of trackerList.children) expandCard(other,other === card && expand);
    toggle.scrollIntoView({block:expand ? "start" : "nearest"});
  };
  return card;
}

$("#approvalReason").onclick = () => {
  mobile.close();
  trackerSearch.value = "";
  feedbackFilter = "all";
  renderTracker(approvalItems());
  tracker.showModal();
  trackerList.scrollTop = 0;
};
$("#newMessage").onclick = () => {
  tracker.close();
  goToApprovalItem({review:true});
};

function updateStatus(item,index) {
  if (index !== item.results.length - 1 || pending(item) || item.stale) return "Previous update";
  return item.results[index].accepted ? "Accepted" : "Ready to verify";
}

function renderResultAcceptance() {
  const item = current(), view = result();
  const slot = $("#resultAcceptance");
  const eligible = version > 0 && !item.stale && !view.correction && view === item.results.at(-1);
  const accepted = eligible && view.accepted;
  $("#comparisonNote").classList.toggle("accepted-note",!!accepted);
  $("#comparisonNote").classList.toggle("related-note",!!view.relatedTo);
  const origin = $("#resultOrigin");
  origin.hidden = !view.relatedTo;
  origin.replaceChildren();
  if (view.relatedTo) origin.append(requestLink(view.relatedTo,"Related update"));
  slot.hidden = !eligible || (!accepted && session.status !== "open");
  slot.replaceChildren();
  if (!slot.hidden) slot.append(accepted ? statusBadge("Accepted") : acceptanceButton(item,view));
}

function acceptanceRow(item,view) {
  const row = element("div","");
  row.className = "row update-acceptance";
  row.setAttribute("role","status");
  row.append(view.accepted ? statusBadge("Accepted") : view.relatedTo ? statusBadge("Related update") : element("strong","Ready to verify"),acceptanceButton(item,view));
  return row;
}

function acceptanceButton(item,view) {
  const button = element("button",view.accepted ? "Undo" : "Accept update");
  button.className = "accept-update";
  button.title = view.accepted ? "Undo acceptance of this update" : "Mark this capture as accepted and keep reviewing";
  button.disabled = busy;
  button.onclick = () => submit(async () => {
    try {
      const next = await (await api("visual/acceptance",{
        caseId:item.id,image:view.image,action:view.accepted ? "undo" : "accept",
      })).json();
      const old = session;
      session = next;
      if (next.revision !== old.revision+1) {
        if (current().results.length !== old.visual.cases.find(c => c.id === selected).results.length) version = current().results.length-1;
        await render();
      } else {
        navigation();
        renderResultAcceptance();
        $("#previous .update-acceptance")?.replaceWith(acceptanceRow(current(),result()));
      }
    } catch (e) {
      tracker.close();
      throw e;
    }
  });
  return button;
}

function requestLink(id,label = "Request") {
  const matches = r => r.correction?.eventId === id || r.answers?.some(a => a.eventId === id);
  const item = session.visual.cases.find(c => c.results.some(matches));
  const update = item.results.findIndex(matches);
  const screen = item.state || item.configuration.split(" · ")[0];
  const name = label === "Request" ? label : [label,screen,item.platform].join(" · ");
  const link = element("button",name+" #"+id.slice(0,8));
  link.title = "Open original request "+id+" · "+trackerLabel({item});
  link.className = "request-link";
  link.disabled = busy;
  link.onclick = async () => {
    tracker.close();
    await goToApprovalItem({item,update});
    showScope(false);
    controls();
    mobile.open("feedback");
    const original = Array.from(document.querySelectorAll("#previous [data-answer]")).find(node => node.dataset.answer === id) || $("#previous");
    if (original.dataset.answer) original.open = true;
    original.tabIndex = -1;
    original.focus({preventScroll:true});
    original.scrollIntoView({block:"nearest"});
  };
  return link;
}

function groupUpdates(entries,blockers) {
  const drafts = new Set(blockers.filter(b => b.oldDraft || b.reason === "Unsent feedback").map(b => b.item));
  const current = entries.filter(e => e.update && !drafts.has(e.item) && updateStatus(e.item,e.update) !== "Previous update");
  const origins = new Map(current.filter(e => e.correction).map(e => [e.correction.eventId,e]));
  const grouped = new Set();
  for (const entry of current) {
    const parent = origins.get(entry.item.results[entry.update].relatedTo);
    if (parent) {
      (parent.related ||= []).push(entry);
      grouped.add(entry);
    }
  }
  return entries.filter(e => !grouped.has(e));
}

function relatedUpdates(entry) {
  const id = entry.correction.eventId;
  const section = element("section","");
  section.className = "related-updates";
  const ready = [entry,...entry.related].map(e => e.item.results[e.update]).filter(r => !r.accepted);
  const summary = comparisonExplanation(entry.item,entry.item.results[entry.update]);
  section.append(element("blockquote",entry.correction.note),
    element("strong","What changed"),element("p",summary || "See the individual capture notes below."));
  const details = element("details","");
  details.append(element("summary",entry.related.length+" related capture"+(entry.related.length === 1 ? "" : "s")));
  for (const child of entry.related) {
    const result = child.item.results[child.update];
    const view = element("button",trackerLabel(child)+(child.item.state ? "" : " · "+child.item.steps));
    view.onclick = () => { tracker.close(); goToApprovalItem(child); };
    const row = element("div","");
    row.className = "row";
    row.append(view,acceptanceButton(child.item,result));
    details.append(row,element("p",comparisonExplanation(child.item,result)));
  }
  if (ready.length) {
    const accept = element("button","Accept "+ready.length+" remaining update"+(ready.length === 1 ? "" : "s"));
    accept.className = "accept-group";
    accept.disabled = busy;
    accept.onclick = () => submit(async () => {
      try {
        session = await (await api("visual/acceptance",{eventId:id,images:ready.map(r => r.image)})).json();
        await render();
      } catch (error) { tracker.close(); throw error; }
    });
    section.append(accept);
  }
  section.append(details);
  return section;
}

function renderTracker(blockers) {
  let entries = [...blockers];
  for (const item of session.visual.cases) {
    for (const result of item.results) {
      for (const correction of result.answers || []) entries.push({item,correction});
    }
    for (let update = item.results.length - 1; update > 0; update--) {
      entries.push({item,update,correction:item.results[update-1].correction});
    }
  }
  entries = groupUpdates(entries,blockers);
  for (const message of session.visual.messages || []) {
    if (message.reply) entries.push({reason:"Entire review",review:true,message});
  }
  for (const request of session.visual.requests || []) {
    if (request.unavailable) entries.push({request});
  }
  $("#trackerSummary").textContent = blockers.length
    ? blockers.length + (blockers.length === 1 ? " item needs" : " items need") + " attention before approval."
    : entries.length ? "No outstanding requests. You can approve the review."
    : "No feedback yet. Send a correction from a case or message the agent about the entire review.";
  const cards = tracker.open ? [...trackerList.children] : [];
  const expanded = cards.find(card => !card.querySelector(".tracker-body").hidden);
  const focused = document.activeElement.closest("#approvalItems article");
  const buttonIndex = focused && [...focused.querySelectorAll("button")].indexOf(document.activeElement);
  const anchor = cards.find(card => !card.hidden && card.getBoundingClientRect().bottom > trackerList.getBoundingClientRect().top);
  const offset = anchor && anchor.getBoundingClientRect().top - trackerList.getBoundingClientRect().top;
  const groups = {open:[],ready:[],history:[]};
  entries.forEach((entry,index) => {
    const {item,correction,request,message,update} = entry;
    const eventId = correction?.eventId || request?.id || message?.id;
    const status = entry.related?.some(e => !e.item.results[e.update].accepted) ? "Ready to verify"
      : update ? updateStatus(item,update)
      : entry.stale ? "Out of date" : message?.reply || correction?.reply ? "Answered" : request?.unavailable ? "Unavailable"
      : eventId ? requestStatus(eventId) : entry.latest ? "Older result" : "Draft";
    const row = element("div","");
    const showProgress = !entry.related && correction && !correction.questionOnly && correctionStages.includes(status);
    const title = element("strong",trackerLabel(entry));
    if (item) title.title = item.id;
    if (showProgress) {
      row.append(correctionProgress(status));
      const help = element("small",stageHelp[status]);
      row.append(help);
    }
    row.append(title);
    if (item && !item.state) row.append(element("small",item.steps));
    if (entry.oldDraft) {
      row.append(element("small","A newer capture arrived. This unsent draft still belongs to the earlier capture."));
      for (const part of [...(entry.oldDraft.queued || []),entry.oldDraft]) {
        if (part.timeMs !== undefined) row.append(element("small",timeLabel(part)));
        if (part.note) row.append(element("blockquote",part.note));
      }
    }
    if (entry.stale) row.append(element("p",entry.stale));
    if (entry.related) row.append(relatedUpdates(entry));
    else if (update && item.results[update].relatedTo) row.append(requestLink(item.results[update].relatedTo));
    if (correction) {
      for (const annotation of annotations(correction)) {
        if (annotation.context) row.append(element("small",annotation.context));
        if (annotation.timeMs !== undefined) row.append(element("small",timeLabel(annotation)));
        if (!entry.related || annotation !== correction) row.append(element("blockquote",annotation.note));
      }
      conversation(row,correction);
      if (correction.reply) row.append(element("strong","Agent"),element("p",correction.reply));
    } else if (message) {
      row.append(element("blockquote",message.note));
      if (message.reply) row.append(element("p",message.reply));
    } else if (request) row.append(element("p",request.unavailable || request.steps));
    if (update && !entry.related) {
      const result = item.results[update];
      row.append(element("strong","Update " + update),element("p",comparisonExplanation(item,result) || "Capture source · " + result.source));
    }
    const actions = element("div","");
    actions.className = "row";
    const view = element("button",entry.oldDraft ? "View earlier capture" : outstanding(correction) ? "Reply to agent" : entry.stale ? "View case" : update ? "View update" : request ? "View request" : entry.review ? "View conversation" : entry.latest ? "View latest" : correction ? "View case" : "Edit draft");
    view.onclick = () => { tracker.close(); goToApprovalItem(entry.oldDraft ? {item,update:entry.index} : entry); };
    if (correction?.reply) {
      view.textContent = "View answer";
      view.onclick = () => requestLink(correction.eventId).click();
    }
    actions.append(view);
    if (update && status !== "Previous update") {
      const single = acceptanceButton(item,item.results[update]);
      if (entry.related) single.textContent = item.results[update].accepted ? "Undo original acceptance" : "Accept original update only";
      actions.append(single);
    }
    if (entry.oldDraft) {
      const discard = element("button","Discard draft");
      discard.onclick = () => {
        drafts.delete(item.results[entry.index].image);
        if (item === current() && version === entry.index) mark();
        else controls();
      };
      actions.append(discard);
    }
    if (correction && !update && !correction.reply) {
      const withdraw = element("button",correction.questionOnly ? "Withdraw question" : "Withdraw correction");
      withdraw.onclick = () => { tracker.close(); confirmWithdrawal(item,correction); };
      actions.append(withdraw);
    }
    const group = index < blockers.length ? "open" : status === "Ready to verify" ? "ready" : "history";
    const card = trackerCard(entry,status,eventId,group,row,actions);
    expandCard(card,tracker.open ? expanded?.dataset.key === card.dataset.key : entries.length === 1);
    groups[group].push(card);
  });
  for (const list of [groups.ready,groups.history]) {
    list.sort((a,b) => Number(!!b.dataset.requestId)-Number(!!a.dataset.requestId));
  }
  trackerList.replaceChildren(...groups.open,...groups.ready,...groups.history);
  const mine = entries.filter(entry => entry.correction).length;

  for (const option of trackerFilter.children) {
    option.dataset.label ||= option.textContent;
    option.textContent = option.dataset.label+" ("+(option.value === "all" ? entries.length : option.value === "mine" ? mine : groups[option.value].length)+")";
  }
  $("#trackerTools").hidden = entries.length < 2 && !trackerSearch.value && feedbackFilter === "all";
  filterTracker();
  const restored = card => [...trackerList.children].find(c => c.dataset.key === card.dataset.key);
  if (expanded?.querySelector("details[open]")) {
    const details = restored(expanded)?.querySelector("details");
    if (details) details.open = true;
  }
  if (anchor) {
    const next = restored(anchor);
    if (next && !next.hidden) trackerList.scrollTop += next.getBoundingClientRect().top - trackerList.getBoundingClientRect().top - offset;
  }
  if (focused) {
    const next = restored(focused);
    const target = next && !next.hidden ? next.querySelectorAll("button")[buttonIndex] || next.querySelector(".tracker-toggle") : $("#approvalList form button:last-child");
    target.focus({preventScroll:true});
  }
}

function updateApproval(open) {
  const items = open ? approvalItems() : [];
  const button = $("#approvalReason");
  $("#approve").disabled = busy || !open || !loaded || !!items.length;
  button.hidden = !open;
  button.disabled = busy;
  button.classList.toggle("blocked", !!items.length);
  const single = items.length === 1 && items[0];
  const eventId = single && (single.correction?.eventId || single.request?.id || single.message?.id);
  const label = single?.stale ? "Out of date" : eventId ? requestStatus(eventId) : items.length ? items.length + " open" : "";
  button.dataset.status = label;
  button.textContent = "Feedback tracker" + (label ? " · " + label : "");
  if (!open) tracker.close();
  else if (tracker.open) renderTracker(items);
}

let selecting = false;
function controls() {
  const open = session.status === "open";
  $("#caseScope").disabled = $("#reviewScope").disabled = busy;
  $("#cancel").disabled = busy || !open;
  $("#requestCapture").hidden = !open;
  $("#requestCapture").disabled = busy || !loaded;
  updateApproval(open);
  const video = recording(result().image);
  const count = queued().length + Number(complete(draft()));
  $("#caseScope").textContent = areasOf(draft()).length || draft().timeMs !== undefined || queued().length ? "Selection" : "Current case";
  const thread = !reviewingAll && activeCorrection();
  $("#addNote").hidden = !!thread || reviewingAll || !video || queued().length >= 11;
  $("#addNote").disabled = busy || !loaded || !complete(draft());
  const wholeCase = !areasOf(draft()).length && draft().timeMs === undefined && !queued().length;
  $("#questionMode").hidden = reviewingAll || !!thread;
  questionOnly.checked = !!draft().questionOnly;
  questionOnly.disabled = busy;
  $("#send").textContent = reviewingAll ? "Send message" : questionOnly.checked ? "Send question" : count > 1 ? "Send " + count + " notes" : "Send feedback";
  const ready = video && !wholeCase ? count && (!hasDraft(draft()) || complete(draft())) : draft().note.trim();
  $("#send").disabled = busy || (reviewingAll ? !open || !reviewDraft.trim() : !loaded || !editable() || !ready);
  if (thread) {
    $("#send").textContent = outstanding(thread) ? "Send reply" : "Send follow-up";
    $("#send").disabled = busy || !loaded || !note.value.trim();
  }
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
  for (const link of document.querySelectorAll("#cases .request-link")) link.disabled = busy;
  for (const button of document.querySelectorAll("#previous .accept-update, #previous .request-link, #resultOrigin .request-link, #resultAcceptance .accept-update")) button.disabled = busy || !loaded;
}

function position(box, region) {
  Object.assign(box.style, {
    left: region.x * 100 + "%", top: region.y * 100 + "%",
    width: region.width * 100 + "%", height: region.height * 100 + "%",
  });
}

function removeArea(index) {
  const d = draft();
  for (const link of d.links || []) {
    if (index < link.regions.length) {
      link.regions.splice(index,1);
      link.target.indices.splice(index,1);
      if (!link.regions.length) d.links.splice(d.links.indexOf(link),1);
      return mark();
    }
    index -= link.regions.length;
  }
  d.manual.splice(index,1);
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
    : !areas.length && recording(result().image) ? timed ? (d.endTimeMs !== undefined ? "Range marked. Areas stay fixed throughout the interval." : "Time marked. You can also select an area.") : "Applies to this case. Mark a time or area for a specific moment."
    : !areas.length ? "Applies to this case. Select area or " + shortcut + "‑drag to mark a detail." : "";
  const contexts = (d.links || []).map(link => link.text);
  $("#selection").textContent = [...contexts, [count,help].filter(Boolean).join(" ")].filter(Boolean).join("\n");
  controls();
}

function setSelecting(enabled) {
  if (enabled) comparison.alignment.finish();
  selecting = enabled;
  start = undefined;
  if (enabled) {
    showScope(false);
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
    box.onpointerdown = event => { if (!shortcutDrag(event)) event.stopPropagation(); };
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
  if (selecting || start) setSelecting(false);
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
      const links = draft().links ??= [];
      const existing = links.find(link => link.target.field === field && link.target.index === index);
      const total = areasOf(draft()).length - (existing?.regions.length || 0) + item.regions.length;
      if (total > 12) return error("Select up to 12 areas. Remove some before adding this decision.");
      if (recording(result().image)) {
        if (draft().endTimeMs !== undefined) return error("Finish the range note before attaching a timed decision.");
        const time = item.timeMs ?? +$("#timeline").value;
        if (draft().timeMs !== undefined && draft().timeMs !== time) return error("Save this note with Add another note before attaching a different time.");
        draft().timeMs = time;
        motion.seek(time);
      }
      const link = { target:{ field,index,indices:item.regions.map((_, i) => i) },text,regions:[...item.regions] };
      if (existing) Object.assign(existing,link);
      else links.push(link);
      showScope(false);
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
  const key = item => JSON.stringify([item.state,item.platform,item.configuration,item.profile?.device]);
  const pairs = new Map(cases.filter(c => c.recordingFor).map(c => [c.recordingFor,c]));
  const unpaired = cases.filter(c => !c.recordingFor && !pairs.has(c.id));
  for (const [id,video] of pairs) groups.push([cases.find(c => c.id === id),video]);
  for (const matches of Object.values(Object.groupBy(unpaired,key))) {
    const stills = matches.filter(item => !recording(item.reference));
    const videos = matches.filter(item => recording(item.reference));
    if (stills.length === 1 && videos.length === 1) groups.push(matches);
    else for (const item of matches) groups.push([item]);
  }
  if (pairs.size) groups.sort((a,b) => cases.indexOf(a[0])-cases.indexOf(b[0]));
  return groups;
}

const positions = new Map();
function selectCase(item,targetVersion = item.results.length - 1) {
  mobile.close();
  if (busy || item.id === selected) return;
  if (loaded && recording(result().image)) positions.set(result().image, +$("#timeline").value);
  selected = item.id;
  version = targetVersion;
  return render();
}

function readyToVerify(item) {
  return session.status === "open" && item.results.length > 1 &&
    updateStatus(item,item.results.length - 1) === "Ready to verify";
}

function navigation() {
  const groups = configurationGroups(session.visual.cases);
  const active = groups.find(group => group.includes(current()));
  const video = recording(current().reference);
  $("#motionNotice").hidden = !reducedMotion(current());
  const mixed = session.visual.cases.some(item => recording(item.reference) !== video);
  const offer = session.status === "open" && !video && !active.some(item => recording(item.reference));
  const request = session.visual.requests?.find(r => r.recording && r.baseId === selected);
  const record = $("#requestRecording");
  record.hidden = !offer;
  record.disabled = !!request && !request.unavailable;
  record.textContent = !request ? "Request recording" : request.unavailable ? "Retry recording" : "Recording requested";
  record.onclick = () => openRecording(request);
  $("#mediaSwitch").hidden = !mixed && !offer;
  for (const [button, isVideo] of [[$("#screenshots"),false],[$("#recordings"),true]]) {
    const target = active.find(item => recording(item.reference) === isVideo);
    if (isVideo) button.textContent = reducedMotion(target) ? "Recordings · Reduced motion" : "Recordings";
    button.hidden = offer;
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
  const filters = $("#caseFilters");
  const search = $("#caseSearch"), platform = $("#platformFilter"), status = $("#caseStatus");
  const byState = groups.some(([item]) => item.state) || groups.length > 6;
  filters.hidden = !byState;
  $("nav").classList.toggle("many",byState);
  const oldPlatform = platform.value;
  const platforms = [...new Set(groups.map(([item]) => item.platform))];
  platform.replaceChildren(new Option("All platforms",""),...platforms.map(name => new Option(name,name)));
  if (platforms.includes(oldPlatform)) platform.value = oldPlatform;
  const stateOf = item => item.state || item.steps;
  const rows = groups.map(group => {
    const item = group.find(c => recording(c.reference) === video) || group[0];
    const text = group.flatMap(c => [c.id,c.state,c.platform,c.configuration,c.profile?.device,c.steps,reducedMotion(c) ? "Reduced motion" : "",c.results.at(-1).relatedTo]).join(" ").toLowerCase();
    return { group, item, text };
  });
  const selectedLabel = $("#activeCase");
  selectedLabel.hidden = !byState;
  selectedLabel.textContent = [current().state || current().id,current().platform,current().configuration].join(" · ");
  function draw() {
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    function matchesStatus(item) {
      const latest = item.results.at(-1);
      switch (status.value) {
        case "failed": return latest.checks.some(c => c.status === "failed");
        case "unverified": return latest.unverified.length || !latest.checks.length ||
          latest.checks.some(c => ["inconclusive","unverified"].includes(c.status));
        case "pending": return pending(item) && !outstanding(latest.correction);
        case "question": return !!outstanding(latest.correction);
        case "stale": return !!item.stale;
        case "ready": return readyToVerify(item) && !latest.relatedTo;
        case "related": return !!latest.relatedTo;
        case "updated": return item.results.length > 1;
        default: return true;
      }
    }
    const matches = [];
    for (const {group,item,text} of rows) {
      if (platform.value && platform.value !== item.platform) continue;
      if (!terms.every(term => text.includes(term))) continue;
      const target = matchesStatus(item) ? item : group.find(matchesStatus);
      if (target) matches.push({group,item:target});
    }
    $("#filterCount").textContent = matches.length + " of " + groups.length + " shown";
    $("#resetFilters").hidden = !search.value && !platform.value && !status.value;
    nav.replaceChildren();
    if (!matches.length) nav.append(element("p","No matches. Try another state or clear filters."));
    const sections = Object.groupBy(matches,({item}) => byState ? stateOf(item) : item.platform);
    for (const [label, entries] of Object.entries(sections)) {
      nav.append(element("h3",label));
      const ordered = byState ? Object.values(Object.groupBy(entries,({item}) => item.platform)).flat() : entries;
      const key = ({item}) => JSON.stringify([item.platform,item.configuration,item.profile?.device]);
      const profiles = Object.groupBy(entries,key);
      for (const {group,item} of ordered) {
        const [size, ...rest] = item.configuration.split(" · ");
        const button = element("button", byState ? item.platform + " · " + size : size);
        button.title = item.id + " · " + item.steps;
        if (item.profile) {
          button.append(element("small", item.profile.device + " · " + item.profile.appearance));
          button.append(element("small", item.profile.orientation + " · " + item.profile.textScale + "%"));
        } else if (rest.length) button.append(element("small", rest.join(" · ")));
        if (profiles[key({item})].length > 1) {
          button.append(element("small", byState ? item.id : item.steps));
        }
        if (mixed && group.length === 2 && status.value) button.append(element("small", recording(item.reference) ? "Recording" : "Screenshot"));
        if (mixed && group.length === 1) button.append(element("small", recording(item.reference) ? "Recordings only" : "Screenshots only"));
        if (group.some(reducedMotion)) {
          const badge = element("span","Reduced motion");
          badge.className = "motion-setting";
          button.append(badge);
        }
        function mediaBadge(c, label) {
          const badge = statusBadge(label);
          if (group.length > 1) {
            const media = recording(c.reference) ? "Recording" : "Screenshot";
            badge.textContent = media + " · " + label;
          }
          button.append(badge);
        }
        const waiting = [];
        for (const c of group) {
          if (c.stale) mediaBadge(c,"Out of date");
          if (session.status === "open" && pending(c)) {
            const correction = c.results.at(-1).correction;
            mediaBadge(c,requestStatus(correction.eventId));
            if (outstanding(correction)) waiting.push(c);
          }
        }
        const ready = readyToVerify(item) ? item : group.find(readyToVerify);
        if (ready) {
          mediaBadge(ready,ready.results.at(-1).relatedTo ? "Related update" : "Ready to verify");
        } else if (item.results.length > 1 && updateStatus(item,item.results.length-1) === "Accepted") mediaBadge(item,"Accepted");
        else if (item.results.length > 1 && !pending(item)) button.append(element("small", "Update " + (item.results.length - 1)));
        const update = (ready || item).results.at(-1);
        if (update.proactive && !update.relatedTo) button.append(element("small","Unlinked update"));
        button.append(checkSummary(item.results.at(-1)));
        button.setAttribute("aria-current", String(group === active));
        button.onclick = () => selectCase(!status.value && waiting.length === 1 ? waiting[0] : item);
        if (update.relatedTo) {
          const linked = element("div","");
          linked.className = "linked-case";
          linked.append(button,requestLink(update.relatedTo,"Related to"));
          nav.append(linked);
        } else nav.append(button);
      }
    }
  }
  search.oninput = platform.onchange = status.onchange = draw;
  $("#resetFilters").onclick = () => {
    search.value = platform.value = status.value = "";
    draw();
    search.focus();
  };
  draw();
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
// Older reviews sometimes use "frame" for a design screen, even beside recordings.
function comparisonExplanation(item,view) {
  // Only rewrite known design shorthand. A video frame is a real time position.
  const note = (view.comparisonNote || "")
    .replace(/^The frame also draws a touch circle and the phone's own bars\. A test picture has neither\./i,
      "The Reference includes a touch indicator and the phone’s system bars. The Result omits both.")
    .replace(/as in the frame\./gi,"as in the Reference.");
  const missingDesign = /^No (?:design )?frame (?:draws|shows) this state\.?/i;
  if (!missingDesign.test(note)) return note;
  const state = item.state ? "“"+item.state+"”" : "this state";
  const reference = item.referenceSource.trim().replace(/[.!]+$/,"");
  const source = /^The same screen in this build before the state appears\. It is not a design$/i.test(reference)
    ? "The Reference shows the same build just before this state appears."
    : "Reference — "+reference+".";
  return ["There’s no matching design for "+state+".",source,
    "Compare the Result with the Reference to see what changed. This comparison can’t verify a design match.",
    note.replace(missingDesign,"").trim()].filter(Boolean).join(" ");
}

function renderComparisonNote(item,view) {
  const note = $("#comparisonNote"), context = $("#comparisonContext");
  note.hidden = context.hidden = !view.comparisonNote;
  note.textContent = comparisonExplanation(item,view);
  if (context.dataset.image !== view.image) context.open = false;
  context.dataset.image = view.image;
  const info = context.querySelector("dl");
  info.replaceChildren();
  if (!view.comparisonNote) return;
  for (const [label,value] of [
    ["Case",trackerLabel({item})],["How to reproduce",item.steps],
    ["Reference",item.referenceSource],["Result",view.source],
  ]) info.append(element("dt",label),element("dd",value));
}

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
  $("#status").textContent = open ? "In review" : session.status === "accepted" ? "Approved" : session.status === "feedback" ? "Changes requested" : "Cancelled";
  $("h1").textContent = session.visual.title;
  $("#steps").textContent = item.steps;
  $("#staleCase").hidden = !item.stale;
  $("#staleCase").textContent = item.stale ? "Out of date · " + item.stale + " Approval requires a fresh capture." : "";
  $("#referenceSource").textContent = item.referenceSource;
  $("#source").textContent = view.source;
  renderComparisonNote(item,view);
  renderResultAcceptance();
  navigation();
  const picker = $("#history");
  picker.hidden = item.results.length < 2;
  picker.replaceChildren(...item.results.map((_, i) => new Option(i ? "Update " + i : "Original", i)));
  picker.value = version;
  const previous = $("#previous");
  previous.replaceChildren();
  const correction = view.correction || item.results[version - 1]?.correction;
  if (version > 0 && !view.correction && !item.stale && view === item.results.at(-1) && open) {
    previous.append(acceptanceRow(item,view));
  }
  if (view.relatedTo) previous.append(requestLink(view.relatedTo,"Related to"));
  if (correction) {
    const heading = element("div","");
    heading.setAttribute("role","status");
    if (view.correction && view === item.results.at(-1)) {
      heading.id = "correctionStatus";
      showCorrectionStatus(heading,correction.eventId);
    } else if (!previous.childElementCount) {
      heading.append(element("strong",view.correction ? "Sent to agent" : view.accepted ? "Accepted" : "Update received"));
    }
    if (heading.childElementCount) previous.append(heading);
    for (const entry of annotations(correction)) {
      if (entry.context) previous.append(element("small",entry.context));
      previous.append(element("p",entry.note));
      if (entry.timeMs !== undefined) {
        const jump = element("button","Go to " + timeLabel(entry));
        jump.onclick = () => jumpToNote(entry);
        previous.append(jump);
      }
    }
    if (open && view === item.results.at(-1) && view.correction) {
      const withdraw = element("button",correction.questionOnly ? "Withdraw question" : "Withdraw correction");
      withdraw.id = "withdrawCorrection";
      withdraw.onclick = () => confirmWithdrawal(item,correction);
      previous.append(withdraw);
    }
    if (correction.conversation?.length) {
      const thread = element("div","");
      thread.className = "case-thread";
      thread.tabIndex = 0;
      thread.setAttribute("role","region");
      thread.setAttribute("aria-label","Correction conversation");
      conversation(thread,correction);
      previous.append(thread);
    }
  }
  for (const answer of view.answers || []) {
    const details = element("details","");
    details.dataset.answer = answer.eventId;
    details.open = answer === view.answers.at(-1) && !view.correction;
    details.append(element("summary","Answered · "+answer.note));
    const body = element("div","");
    body.className = "clarification";
    for (const entry of annotations(answer)) {
      if (entry !== answer) body.append(element("p",entry.note));
      if (entry.context) body.append(element("small",entry.context));
    }
    conversation(body,answer);
    body.append(element("strong","Agent"),element("p",answer.reply));
    details.append(body);
    previous.append(details);
  }
  showScope(reviewingAll);
  renderMessages();
  $("#hint").hidden = !open;
  $("#hint").textContent = view.correction?.timeMs !== undefined ? "Use Go to in Feedback to revisit the marked time." : view.correction?.scope === "case" ? "Your feedback applies to this whole case." : view.correction ? "The outlines show where you requested changes."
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

function point(event, initial = false) {
  const local = comparison.alignment.point(event);
  if (local) {
    if (initial && (local.outside || local.x<0 || local.y<0 || local.x>1 || local.y>1)) return;
    return {x:Math.max(0,Math.min(1,local.x)),y:Math.max(0,Math.min(1,local.y))};
  }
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

function shortcutDrag(event) {
  return event.pointerType !== "touch" && (event.metaKey || (shortcut === "Ctrl" && event.ctrlKey));
}
document.addEventListener("keydown",event => surface.classList.toggle("quick-select",shortcutDrag(event)));
document.addEventListener("keyup",event => surface.classList.toggle("quick-select",shortcutDrag(event)));
window.addEventListener("blur",() => surface.classList.remove("quick-select"));
surface.onpointerdown = event => {
  if ((!selecting && !shortcutDrag(event)) || !surface.classList.contains("active") || event.button !== 0 || !event.isPrimary) return;
  if (areasOf(draft()).length >= 12) return;
  if (recording(result().image) && $("#marks").hidden) return error("Return to the marked time or add another note first.");
  error();
  event.stopPropagation(); // A zoomed pane would otherwise capture this pointer for panning.
  const origin = point(event,true);
  if (!origin) return;
  start = { ...origin, id:event.pointerId };
  if (!selecting && recording(result().image)) motion.seek(motion.selectionTime());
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
    showScope(false);
    unpin();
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
  drafts.set(result().image, { note:draft().note, manual:[], questionOnly:draft().questionOnly });
  unpin();
  mark();
};
$("#send").title = shortcut + " + Enter to send";
$("#send").setAttribute("aria-keyshortcuts","Meta+Enter Control+Enter");
note.addEventListener("keydown",event => {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.key !== "Enter" ||
      !(event.metaKey || event.ctrlKey) || event.altKey || note.readOnly || $("#send").disabled) return;
  event.preventDefault();
  note.form.requestSubmit($("#send"));
});
note.oninput = () => {
  if (!reviewingAll && activeCorrection()) { answers.set(activeCorrection().eventId,note.value); return controls(); }
  if (reviewingAll) { reviewDraft = note.value; return controls(); }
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
    if (reviewingAll) {
      session = await (await api("visual/messages",{note:reviewDraft})).json();
      reviewDraft = note.value = "";
      renderMessages();
      return;
    }
    const thread = activeCorrection();
    const regions = thread ? thread.regions || (thread.region ? [thread.region] : []) : areasOf(draft());
    const snapshot = comparison.attachment(regions);
    if (thread) {
      const turn = outstanding(thread);
      const message = turn ? {questionId:turn.id,answer:note.value} : {followUp:note.value};
      session = await (await api("visual/answer",{id:thread.eventId,...message,comparison:snapshot})).json();
      answers.delete(thread.eventId);
      await render();
      requestAnimationFrame(() => { if (activeCorrection()?.eventId === thread.eventId && !reviewingAll) note.focus({preventScroll:true}); });
      return;
    }
    const entries = [...queued(), ...(hasDraft(draft()) ? [draft()] : [])];
    const [first,...additional] = entries.sort((a,b) => a.timeMs - b.timeMs).map(notePayload);
    session = await (await api("visual/corrections", {
      caseId:selected, image, comparison:snapshot, ...(draft().questionOnly ? {questionOnly:true} : {}), ...first, ...(additional.length ? {additional} : {}),
    })).json();
    mobile.close();
    drafts.delete(image);
    await render();
  });
};

const dialog = $("dialog");
function confirmWithdrawal(item,correction) {
  if (busy) return;
  mobile.close();
  const label = correction.questionOnly ? "Withdraw question" : "Withdraw correction";
  $("#question").textContent = label+"?";
  $("#detail").textContent = [item.state || item.id,item.platform,item.configuration].join(" · ");
  for (const entry of annotations(correction)) $("#detail").append(element("blockquote",entry.note));
  $("#detail").append(element("div","This removes the request and its marks. The current capture stays in place. If the agent has already started, withdrawing won't stop or undo its work. A late reply won't replace this capture."));
  $("#confirm").textContent = label;
  dialog.returnValue = "";
  dialog.onclose = () => {
    if (dialog.returnValue !== "confirm") return;
    submit(async () => {
      session = await (await api("visual/corrections/withdraw",{id:correction.eventId})).json();
      await render();
    });
  };
  dialog.showModal();
}

function confirmClose(approve) {
  mobile.close();
  const revision = session.revision;
  $("#question").textContent = approve ? "Approve captured configurations?" : "Cancel this review?";
  $("#detail").textContent = approve ? "Approval covers all " + session.visual.cases.length + " captured cases, including those hidden by filters. No baselines will change."
    : "This closes the review. Pending requests and corrections will no longer receive updates.";
  const failures = session.visual.cases.filter(c => c.results.at(-1).checks?.some(check => check.status === "failed"));
  function warningList(title, items, describe) {
    if (!approve || !items?.length) return;
    const details = element("details");
    details.open = items.length <= 3;
    const list = element("ul");
    for (const item of items) list.append(element("li", describe(item)));
    details.append(element("summary", title + " (" + items.length + ")"), list);
    $("#detail").append(details);
  }
  const label = c => [c.state || c.id, c.platform, c.profile?.device, c.configuration].filter(Boolean).join(" · ");
  warningList("Unavailable captures excluded from approval", session.visual.requests, label);
  warningList("Cases with failed checks", failures, c => label(c) + (recording(c.reference) ? " (recording)" : " (screenshot)"));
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
    if (busy || start) return;
    const response = await api(session ? "session?revision=" + session.revision + (session.visualClaims?.length ? "&claimed=1" : "") : "session");
    if (response.status === 204) return;
    const next = await response.json();
    if (busy || start || next.revision < session?.revision) return;
    if (session && session.status !== "open") return;
    if (next.revision === session?.revision) {
      if (JSON.stringify(next.visualProgress) !== JSON.stringify(session.visualProgress) ||
          next.visualClaims?.join() !== session.visualClaims?.join()) {
        session.visualProgress = next.visualProgress;
        session.visualClaims = next.visualClaims;
        navigation();
        renderMessages();
        const heading = $("#correctionStatus");
        if (heading) {
          const id = result().correction.eventId;
          showCorrectionStatus(heading,id);
          const label = $("#previous .delivery");
          if (label) label.textContent = deliveryLabel(id);
        }
        updateApproval(true);
      }
      return;
    }
    if (!next.visual) return;
    const old = session && current();
    // Keep unsent text if an updated capture arrives while the reviewer types.
    for (const item of next.visual.cases) {
      const latest = item.results.at(-1);
      const answered = latest.answers?.at(-1)?.eventId;
      const id = answered && answers.has(answered) ? answered : item.results.at(-2)?.correction?.eventId;
      if (id && answers.get(id)?.trim() && !latest.correction && (!drafts.has(latest.image) || !hasDraft(drafts.get(latest.image)))) {
        drafts.set(latest.image,{note:answers.get(id),manual:[],questionOnly:answered === id});
        answers.delete(id);
      }
    }
    session = next;
    selected ??= session.visual.cases[0].id;
    if (!old || old.results.length !== current().results.length) version = current().results.length - 1;
    error();
    await render();
    if (!old && !inMedia) window.startReleaseNotes();
  } catch (e) { error("Cannot reach the review. " + e.message); }
  finally { if (!session || session.status === "open") setTimeout(refresh, 1500); }
}
refresh();
