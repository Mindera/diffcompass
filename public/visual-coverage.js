"use strict";

// Profiles describe the requested environment. A capture's source describes
// where it actually ran, which may be a simulation.
const profileSizes = {
  Android: [["Compact phone",360,640], ["Large phone",412,820], ["Tablet",800,1024]],
  iOS: [["Compact phone",375,667], ["Standard phone",390,844], ["Large phone",430,932], ["Tablet",820,1180]],
  Web: [["Mobile",390,740], ["Tablet",768,1024], ["Laptop",1280,800], ["Wide",1440,900]],
  Desktop: [["Small window",1024,768], ["Laptop",1440,900], ["Full HD",1920,1080]],
};

function checkSummary(result) {
  const checks = result.checks || [];
  const failed = checks.filter(c => c.status === "failed").length;
  const passed = checks.filter(c => c.status === "passed").length;
  const inconclusive = checks.filter(c => c.status === "inconclusive").length;
  const gaps = checks.length - passed - failed - inconclusive + (result.unverified?.length || 0);
  const parts = [];
  if (failed) parts.push(failed + " failed");
  if (passed) parts.push(passed + " passed");
  if (!checks.length) parts.push("No checks");
  if (inconclusive) parts.push(inconclusive + " inconclusive");
  if (gaps) parts.push(gaps + " unverified");
  const status = element("small", parts.join(" · "));
  status.className = failed ? "warning" : gaps || inconclusive || !checks.length ? "open-checks" : "passed-checks";
  status.title = "Unverified items include unverified behaviour and unverified checks.";
  return status;
}

function updateCoverage(review, status, count) {
  const requests = review.requests || [];
  const pendingCount = requests.filter(r => !r.unavailable).length;
  const total = count + requests.length;
  $("#coverageCount").textContent = count + " of " + total + " captured" +
    (pendingCount && status === "open" ? " · " + pendingCount + " pending" : "");
  const list = $("#requests");
  list.replaceChildren();
  if (requests.length) list.append(element("h3", "Capture requests"));
  for (const request of requests) {
    const row = element("div", "");
    row.className = "capture-request";
    row.dataset.request = request.id;
    row.append(element("strong", [request.recording && "Recording", request.state, request.platform, request.profile?.device].filter(Boolean).join(" · ")),
      element("small", request.configuration), element("small", request.steps));
    const state = element("small", request.unavailable ? "Unavailable · " + request.unavailable
      : requestStatus(request.id));
    state.className = request.unavailable ? "warning" : "request-status";
    row.append(state);
    if (status === "open") {
      const remove = element("button", request.unavailable ? "Dismiss" : "Withdraw");
      remove.onclick = () => submit(async () => {
        session = await (await api("visual/withdraw", { id:request.id })).json();
        navigation();
        mobile.update();
      });
      if (request.unavailable) {
        const retry = element("button", "Retry");
        retry.onclick = () => request.recording ? openRecording(request) : openProfile(request);
        row.append(retry);
      }
      row.append(remove);
    }
    list.append(row);
  }
}

function openProfile(retry) {
  mobile.close();
  const base = retry || current();
  const source = retry ? session.visual.cases.find(c => c.id === retry.baseId) : base;
  $("#coverageTitle").textContent = recording(source.reference) ? "Request a recording" : "Request a screenshot";
  const dialog = $("#coverage"), form = dialog.querySelector("form");
  const { platform, preset, device, width, height, appearance, textScale, steps } = form.elements;
  const errorBox = $("#captureError");
  const send = form.querySelector('[type="submit"]');
  errorBox.hidden = true;
  form.oninput = () => { errorBox.hidden = true; };
  platform.value = Object.hasOwn(profileSizes, base.platform) ? base.platform : "Web";
  const update = () => {
    const w = width.valueAsNumber, h = height.valueAsNumber;
    $("#orientation").textContent = !w || !h ? "" : w === h ? "Square" : w > h ? "Landscape" : "Portrait";
    $("#rotate").disabled = !w || !h || w === h;
    const match = profileSizes[platform.value].find(([name,a,b]) =>
      device.value === name && ((w === a && h === b) || (w === b && h === a)));
    preset.value = match?.[0] || "Custom";
  };
  function size(name, w, h) {
    errorBox.hidden = true;
    device.value = name;
    width.value = w;
    height.value = h;
    update();
  }
  function presets() {
    const choices = profileSizes[platform.value];
    preset.replaceChildren(...choices.map(([name,w,h]) => new Option(name + " · " + w + " × " + h, name)), new Option("Custom"));
    size(...choices[0]);
  }
  platform.onchange = presets;
  preset.onchange = () => {
    if (preset.value === "Custom") {
      device.value = "Custom";
      device.select();
    } else size(...profileSizes[platform.value].find(([name]) => name === preset.value));
  };
  width.oninput = height.oninput = device.oninput = update;
  $("#rotate").onclick = () => size(device.value, height.value, width.value);
  presets();
  const p = base.profile;
  if (p) size(p.device, p.width, p.height);
  appearance.value = p?.appearance || "Light";
  textScale.value = p?.textScale || 100;
  steps.value = base.steps;
  form.elements.state.value = base.state || "";
  $("#dismissCapture").onclick = () => dialog.close();
  form.onsubmit = event => {
    event.preventDefault();
    if (busy) return;
    const data = {
      baseId:retry?.baseId || base.id, retryId:retry?.id, platform:platform.value, steps:steps.value, state:form.elements.state.value.trim(),
      profile:{ device:device.value, width:width.valueAsNumber, height:height.valueAsNumber,
        textScale:textScale.valueAsNumber, appearance:appearance.value },
    };
    submit(async () => {
      send.disabled = true;
      try {
        session = await (await api("visual/captures", data)).json();
        dialog.close();
        navigation();
        mobile.update();
      } catch (e) {
        errorBox.hidden = false;
        errorBox.textContent = e.message;
      } finally { send.disabled = false; }
    });
  };
  dialog.showModal();
}

document.querySelector("#requestCapture").onclick = () => openProfile();

function openRecording(retry) {
  if (busy) return;
  mobile.close();
  const base = retry ? session.visual.cases.find(c => c.id === retry.baseId) : current();
  const dialog = $("#recordingDialog"), form = dialog.querySelector("form");
  const error = $("#recordingError"), steps = form.elements.steps;
  const send = form.querySelector('[type="submit"]');
  $("#recordingCase").textContent = trackerLabel({item:base});
  steps.value = retry?.steps || (base.steps === "Not supplied" ? "" : base.steps);
  error.hidden = true;
  form.querySelector('[type="button"]').onclick = () => dialog.close();
  form.onsubmit = event => {
    event.preventDefault();
    submit(async () => {
      send.disabled = true;
      try {
        session = await (await api("visual/captures", {
          baseId:base.id,retryId:retry?.id,recording:true,steps:steps.value
        })).json();
        dialog.close();
        navigation();
        mobile.update();
      } catch (e) {
        error.hidden = false;
        error.textContent = e.message;
      } finally { send.disabled = false; }
    });
  };
  dialog.showModal();
  steps.focus();
}
