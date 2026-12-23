"use strict";

// Compare decoded sRGB pixels at capture resolution. Use strips to bound temporary
// memory, and draw into a separate canvas so marks and zoom never affect the count.
function paintDifferences(reference, result, canvas) {
  const w = result.naturalWidth, h = result.naturalHeight;
  if (w * h > 16_000_000 || Math.max(w,h) > 16384) throw Error("Capture too large for pixel comparison.");
  canvas.width = w;
  canvas.height = h;
  const output = canvas.getContext("2d");
  const strip = document.createElement("canvas");
  strip.width = w;
  strip.height = Math.min(h, 128);
  const ctx = strip.getContext("2d", { willReadFrequently:true });
  ctx.globalCompositeOperation = "copy";
  let count = 0, left = w, top = h, right = 0, bottom = 0;
  for (let y = 0; y < h; y += strip.height) {
    const rows = Math.min(strip.height, h - y);
    const read = image => {
      ctx.drawImage(image, 0, y, w, rows, 0, 0, w, rows);
      return ctx.getImageData(0, 0, w, rows);
    };
    const a = read(reference).data, frame = read(result), b = frame.data;
    for (let i = 0; i < b.length; i += 4) {
      if (a[i] !== b[i] || a[i+1] !== b[i+1] || a[i+2] !== b[i+2] || a[i+3] !== b[i+3]) {
        const x = (i / 4) % w, row = y + Math.floor(i / 4 / w);
        left = Math.min(left,x);
        right = Math.max(right,x);
        top = Math.min(top,row);
        bottom = Math.max(bottom,row);
        count++;
        b[i] = 226;
        b[i+1] = 30;
        b[i+2] = 114;
      } else {
        const luma = .21 * b[i] + .72 * b[i+1] + .07 * b[i+2];
        const gray = 250 - (255 - luma) * .54 * b[i+3] / 255;
        b[i] = b[i+1] = b[i+2] = gray;
      }
      b[i+3] = 255;
    }
    output.putImageData(frame, 0, y);
  }
  return { count, total:w*h, x:left/w, y:top/h, width:(right-left+1)/w, height:(bottom-top+1)/h };
}

function createComparisonTools($) {
  const pair = $(".pair"), zoom = $("#zoom"), slider = $("#opacity");
  const panes = [...pair.querySelectorAll(".pane")];
  let [reference, result] = [$("#reference"), $("#result")];
  const modes = [...$(".modes").querySelectorAll("button")];
  const canvas = $("#pixels"), underlay = $("#underlay");
  let mode = "side", imageId, caseId, diff, drag;
  const panning = () => pair.classList.contains("zoomed") && !pair.classList.contains("selecting");
  const center = pane => ({
    x:(pane.scrollLeft + pane.clientWidth / 2) / pane.scrollWidth,
    y:(pane.scrollTop + pane.clientHeight / 2) / pane.scrollHeight,
  });
  function moveTo(pane, point) {
    pane.scrollLeft = point.x * pane.scrollWidth - pane.clientWidth / 2;
    pane.scrollTop = point.y * pane.scrollHeight - pane.clientHeight / 2;
    mirrored.set(pane, { x:pane.scrollLeft, y:pane.scrollTop });
  }
  function reveal(region) {
    if (!Number(zoom.value)) return;
    for (const pane of panes) moveTo(pane, { x:region.x + region.width / 2, y:region.y + region.height / 2 });
  }
  // Ignore scroll events caused by mirroring the other pane, including rounded offsets.
  const mirrored = new WeakMap();
  panes.forEach((pane, i) => {
    const other = panes[1-i];
    pane.onscroll = () => {
      if (!Number(zoom.value) || !other.clientWidth || !pane.clientWidth) return;
      const last = mirrored.get(pane);
      mirrored.delete(pane);
      if (last?.x === pane.scrollLeft && last.y === pane.scrollTop) return;
      moveTo(other, center(pane));
    };
    pane.onpointerdown = event => {
      if (!panning() || !event.isPrimary || event.button !== 0) return;
      pane.setPointerCapture(event.pointerId);
      drag = { x:event.clientX + pane.scrollLeft, y:event.clientY + pane.scrollTop };
    };
    pane.onpointermove = event => {
      if (!drag || !pane.hasPointerCapture(event.pointerId)) return;
      pane.scrollLeft = drag.x - event.clientX;
      pane.scrollTop = drag.y - event.clientY;
    };
    pane.onlostpointercapture = () => { drag = undefined; };
  });

  function scale(point = center(panes[1])) {
    const factor = Number(zoom.value);
    pair.classList.toggle("zoomed", !!factor);
    $("#resetZoom").disabled = $("#minus").disabled = !factor;
    $("#plus").disabled = zoom.selectedIndex === zoom.options.length - 1;
    drag = undefined;
    for (const img of [reference, result]) {
      img.style.width = factor ? (img.videoWidth || img.naturalWidth) * factor + "px" : "";
    }
    for (const pane of panes) moveTo(pane, point);
  }
  zoom.onchange = () => scale();
  $("#resetZoom").onclick = () => { zoom.value = "0"; scale({ x:.5, y:.5 }); };
  $("#plus").onclick = () => { zoom.selectedIndex++; scale(); };
  $("#minus").onclick = () => { zoom.selectedIndex--; scale(); };
  $("#locate").onclick = () => {
    const max = Math.min(panes[1].clientWidth / (result.naturalWidth * diff.width + 32),
      Math.max(360, innerHeight - 350) / (result.naturalHeight * diff.height + 32));
    zoom.value = String([4,3,2,1.5,1].find(n => n <= max) || 1);
    scale();
    reveal(diff);
  };

  function blend() {
    result.style.opacity = mode === "overlay" ? slider.value / 100 : "";
    underlay.style.opacity = 1 - slider.value / 100;
    result.style.mixBlendMode = mode === "overlay" ? "plus-lighter" : "";
    $(".blend output").value = slider.value + "%";
  }
  slider.oninput = blend;

  function compare() {
    const summary = $("#summary");
    try {
      diff ??= paintDifferences(reference, result, canvas);
      const percent = diff.count / diff.total * 100;
      const label = percent && percent < .01 ? "<0.01" : percent.toFixed(2);
      summary.textContent = diff.count
        ? diff.count.toLocaleString() + " changed pixels · " + label + "%"
        : "No pixel differences · " + diff.total.toLocaleString() + " pixels compared";
      summary.classList.toggle("changed", !!diff.count);
      $("#locate").hidden = !diff.count;
      canvas.hidden = false;
    } catch (error) {
      summary.textContent = (error.message === "Capture too large for pixel comparison."
        ? "Pixel comparison supports up to 16 megapixels and 16,384 pixels per side."
        : "Pixel comparison unavailable for this image.") + " Showing the result.";
      summary.classList.remove("changed");
      $("#locate").hidden = true;
      canvas.hidden = true;
    }
  }

  function display(next, point = center(panes[1])) {
    mode = next;
    const overlay = mode === "overlay", difference = mode === "difference";
    pair.classList.toggle("single", overlay || difference);
    $("#combinedSource").hidden = !overlay && !difference;
    pair.classList.toggle("stacked", mode === "stacked");
    for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
    $(".blend").hidden = underlay.hidden = !overlay;
    $(".diff-info").hidden = canvas.hidden = !difference;
    if (overlay && underlay.src !== reference.src) underlay.src = reference.src;
    blend();
    if (difference) compare();
    $("#resultTitle").textContent = overlay ? "Reference + result" : difference && !canvas.hidden ? "Pixel differences" : "Result";
    scale(point);
  }
  for (const button of modes) button.onclick = () => display(button.dataset.mode);

  function show(item, view) {
    reference = $("#reference");
    result = $("#result");
    const recording = result.tagName === "VIDEO";
    const reset = item.id !== caseId;
    if (reset) {
      zoom.querySelector("[data-custom]")?.remove();
      zoom.value = "0";
      slider.value = "50";
    }
    if (imageId !== view.image) {
      diff = undefined;
      canvas.width = canvas.height = 0;
      imageId = view.image;
    }
    caseId = item.id;
    $("#combinedSource").textContent = item.referenceSource + " → ";
    const dimensions = img => (img.videoWidth || img.naturalWidth) + " × " + (img.videoHeight || img.naturalHeight);
    const mismatch = dimensions(reference) !== dimensions(result);
    $("#mismatch").hidden = !mismatch || recording;
    $("#mismatch").textContent = mismatch
      ? "Reference " + dimensions(reference) + " · Result " + dimensions(result) + ". Overlay and difference require equal dimensions." : "";
    for (const button of modes) {
      const aligned = ["overlay","difference"].includes(button.dataset.mode);
      button.hidden = recording && aligned;
      button.disabled = (recording || mismatch) && aligned;
      if (button.disabled && button.dataset.mode === mode) mode = "side";
    }
    display(mode, reset ? { x:.5, y:.5 } : center(panes[1]));
  }
  function pinch(factor, point, pane, x, y) {
    const media = pane.querySelector("#reference,#result");
    const maxHeight = media.videoHeight ? parseFloat(pair.style.getPropertyValue("--phone-fit")) || innerHeight
      : Math.max(260,innerHeight-436);
    const fit = Math.min(1,pane.clientWidth/(media.videoWidth || media.naturalWidth),
      maxHeight/(media.videoHeight || media.naturalHeight));
    factor = factor <= fit*1.04 ? 0 : Math.min(4,Math.round(factor*100)/100);
    zoom.querySelector("[data-custom]")?.remove();
    if (![...zoom.options].some(option => +option.value === factor)) {
      const custom = new Option(Math.round(factor*100)+"%",factor);
      custom.dataset.custom = "";
      zoom.insertBefore(custom,[...zoom.options].find(o => +o.value>factor));
    }
    zoom.value = String(factor);
    scale(point);
    if (factor) {
      const bounds = media.getBoundingClientRect();
      pane.scrollLeft += bounds.left + point.x*bounds.width - x;
      pane.scrollTop += bounds.top + point.y*bounds.height - y;
      if (panes[0].clientWidth) moveTo(pane === panes[0] ? panes[1] : panes[0],center(pane));
    }
  }
  return { show, reveal, display, pinch };
}
