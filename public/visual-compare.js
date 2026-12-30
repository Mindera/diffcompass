"use strict";

// Compare decoded sRGB pixels at capture resolution. Use strips to bound temporary
// memory, and draw into a separate canvas so marks and zoom never affect the count.
function paintDifferences(reference, result, canvas, alignment) {
  const w = reference.naturalWidth, h = reference.naturalHeight;
  const inverse = alignment?.matrix.inverse();
  let total = 0;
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
      if (alignment && image === result) {
        ctx.clearRect(0,0,w,rows);
        ctx.setTransform(1,0,0,1,0,-y);
        const {a,b,c,d,e,f} = alignment.matrix;
        ctx.transform(a,b,c,d,e,f);
        ctx.drawImage(image,0,0);
        ctx.resetTransform();
      } else ctx.drawImage(image, 0, y, w, rows, 0, 0, w, rows);
      return ctx.getImageData(0, 0, w, rows);
    };
    const a = read(reference).data, frame = read(result), b = frame.data;
    for (let i = 0; i < b.length; i += 4) {
      const x = (i / 4) % w, row = y + Math.floor(i / 4 / w);
      if (alignment) {
        const sx = inverse.a*(x+.5)+inverse.c*(row+.5)+inverse.e;
        const sy = inverse.b*(x+.5)+inverse.d*(row+.5)+inverse.f;
        if (sx<0 || sy<0 || sx>=result.naturalWidth || sy>=result.naturalHeight ||
            x<alignment.cropX || x>=alignment.cropX+alignment.cropWidth ||
            row<alignment.cropY || row>=alignment.cropY+alignment.cropHeight) {
          b[i] = b[i+1] = b[i+2] = 90;
          b[i+3] = 255;
          continue;
        }
      }
      total++;
      if (a[i] !== b[i] || a[i+1] !== b[i+1] || a[i+2] !== b[i+2] || a[i+3] !== b[i+3]) {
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
  return { count, total, x:left/w, y:top/h, width:(right-left+1)/w, height:(bottom-top+1)/h };
}

function createComparisonTools($) {
  const pair = $(".pair"), zoom = $("#zoom"), slider = $("#opacity");
  const panes = [...pair.querySelectorAll(".pane")];
  let [reference, result] = [$("#reference"), $("#result")];
  const modes = [...$(".modes").querySelectorAll("button")];
  const canvas = $("#pixels"), underlay = $("#underlay");
  let mode = "side", imageId, caseId, diff, drag;
  const alignment = createAlignment($, () => {
    diff = undefined;
    if (mode === "difference") compare();
  });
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
  function reveal(region, referenceSpace = false) {
    if (!Number(zoom.value)) return;
    const point = { x:region.x + region.width / 2, y:region.y + region.height / 2 };
    for (const pane of panes) moveTo(pane, referenceSpace ? point : alignment.project(point));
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
    for (const img of [reference, pair.classList.contains("single") ? underlay : result]) {
      img.style.width = factor ? (img === underlay ? reference.naturalWidth : img.videoWidth || img.naturalWidth) * factor + "px" : "";
    }
    for (const pane of panes) moveTo(pane, point);
  }
  zoom.onchange = () => scale();
  $("#resetZoom").onclick = () => { zoom.value = "0"; scale({ x:.5, y:.5 }); };
  $("#plus").onclick = () => { zoom.selectedIndex++; scale(); };
  $("#minus").onclick = () => { zoom.selectedIndex--; scale(); };
  $("#locate").onclick = () => {
    const max = Math.min(panes[1].clientWidth / (reference.naturalWidth * diff.width + 32),
      Math.max(360, innerHeight - 350) / (reference.naturalHeight * diff.height + 32));
    zoom.value = String([4,3,2,1.5,1].find(n => n <= max) || 1);
    scale();
    reveal(diff,true);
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
      diff ??= paintDifferences(reference, result, canvas, alignment.comparison());
      const percent = diff.count / diff.total * 100;
      const label = percent && percent < .01 ? "<0.01" : percent.toFixed(2);
      summary.textContent = diff.count
        ? diff.count.toLocaleString() + " changed pixels · " + label + "%"
        : "No pixel differences · " + diff.total.toLocaleString() + " pixels compared";
      if (alignment.comparison()) {
        summary.textContent = diff.total ? diff.count.toLocaleString()+" changed / "+diff.total.toLocaleString()+" compared · "+label+"% · Alignment can change pixels"
          : "No overlap. Adjust or reset alignment.";
      }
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
    for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.mode === (difference ? "overlay" : mode)));
    $("#difference").setAttribute("aria-pressed",String(difference));
    $(".blend").hidden = !overlay;
    underlay.hidden = !overlay && !difference;
    underlay.style.visibility = difference ? "hidden" : "";
    $(".diff-info").hidden = canvas.hidden = !difference;
    if ((overlay || difference) && underlay.src !== reference.src) underlay.src = reference.src;
    alignment.show(imageId,reference,result,mode);
    blend();
    if (difference) compare();
    $("#resultTitle").textContent = overlay ? "Reference + result" : difference && !canvas.hidden ? "Pixel differences" : "Result";
    scale(point);
    $("#comparisonAttachment").textContent = overlay ? "Overlay snapshot attached" :
      difference && !canvas.hidden ? "Difference snapshot attached" : "";
  }
  $("#difference").onclick = () => display(mode === "difference" ? "overlay" : "difference");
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
      ? "Reference " + dimensions(reference) + " · Result " + dimensions(result) + ". Different sizes. Overlay uses native scale. Difference compares overlap only." : "";
    for (const button of modes) {
      const aligned = button.dataset.mode === "overlay";
      button.hidden = recording && aligned;
      button.disabled = recording && aligned;
      if (button.disabled && (button.dataset.mode === mode || mode === "difference")) mode = "side";
    }
    display(mode, reset ? { x:.5, y:.5 } : center(panes[1]));
  }
  function pinch(factor, point, pane, x, y) {
    const media = pane.querySelector(pair.classList.contains("single") ? "#underlay" : "#reference,#result");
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
  // Rebuild the comparison without browser chrome, controls or transient hover state.
  function attachment(regions) {
    if (mode !== "overlay" && mode !== "difference") return;
    if (mode === "difference" && (!diff || canvas.hidden)) return;
    const width = reference.naturalWidth, height = reference.naturalHeight;
    const scale = Math.min(1,2400/Math.max(width,height),Math.sqrt(2000000/(width*height)));
    const preview = document.createElement("canvas");
    preview.width = Math.max(1,Math.round(width*scale));
    preview.height = Math.max(1,Math.round(height*scale));
    const ctx = preview.getContext("2d");
    ctx.scale(preview.width/width,preview.height/height);
    const {offsetX,offsetY,resultScale,angle,cropX,cropY,cropWidth,cropHeight,matrix} = alignment.settings();
    const {a,b,c,d,e,f} = matrix;
    if (mode === "difference") {
      ctx.drawImage(canvas,0,0,width,height);
    } else {
      ctx.save();
      ctx.globalAlpha = 1-slider.value/100;
      ctx.drawImage(reference,0,0,width,height);
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = slider.value/100;
      ctx.transform(a,b,c,d,e,f);
      ctx.drawImage(result,0,0);
      ctx.restore();
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "white";
      ctx.fillRect(0,0,width,height);
      ctx.globalCompositeOperation = "source-over";
    }
    const unit = 1/scale;
    regions.forEach((region,index) => {
      const x = region.x*result.naturalWidth, y = region.y*result.naturalHeight;
      ctx.save();
      ctx.transform(a,b,c,d,e,f);
      ctx.beginPath();
      ctx.rect(x,y,region.width*result.naturalWidth,region.height*result.naturalHeight);
      ctx.restore();
      ctx.fillStyle = "#ff63201a";
      ctx.fill();
      ctx.lineWidth = 4*unit;
      ctx.strokeStyle = "white";
      ctx.stroke();
      ctx.lineWidth = 2*unit;
      ctx.strokeStyle = "#ed4b20";
      ctx.stroke();
      if (regions.length > 1) {
        const p = matrix.transformPoint({x,y});
        ctx.fillStyle = "#b43713";
        ctx.fillRect(p.x,p.y,20*unit,17*unit);
        ctx.fillStyle = "white";
        ctx.font = "bold "+12*unit+"px sans-serif";
        ctx.fillText(String(index+1),p.x+3*unit,p.y+13*unit);
      }
    });
    ctx.beginPath();
    ctx.rect(0,0,width,height);
    ctx.rect(cropX,cropY,cropWidth,cropHeight);
    ctx.fillStyle = "#0d1425b8";
    ctx.fill("evenodd");
    return {
      mode, width,height,offsetX,offsetY,resultScale,angle,cropX,cropY,cropWidth,cropHeight,
      opacity:Number(slider.value), zoom:Number(zoom.value),
      ...(mode === "difference" ? {changed:diff.count,compared:diff.total} : {}),
      png:preview.toDataURL("image/png").split(",")[1],
    };
  }
  return { show, reveal, display, pinch, alignment, attachment };
}
// All distances are original reference pixels. Keep adjustments local to this result.
function createAlignment($, invalidate) {
  const surface = $("#surface"), handle = $("#alignHandle");
  const saved = new Map();
  const fields = ["offsetX","offsetY","resultScale","angle","cropX","cropY","cropWidth","cropHeight"];
  const defaults = () => ({offsetX:0,offsetY:0,resultScale:100,angle:0,cropX:0,cropY:0,cropWidth:w,cropHeight:h});
  const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
  let w,h,rw,rh,state,mode,editing=false,cropping=false,start,key;
  const combined = () => mode === "overlay" || mode === "difference";
  const cropped = () => state.cropWidth !== w || state.cropHeight !== h;
  const changed = () => cropped() || state.offsetX !== 0 || state.offsetY !== 0 || state.angle !== 0 || state.resultScale !== 100;
  function matrix() {
    return new DOMMatrix().translate(rw/2+state.offsetX,rh/2+state.offsetY)
      .rotate(state.angle).scale(state.resultScale/100).translate(-rw/2,-rh/2);
  }
  function refresh() {
    const single = combined();
    const m = single && matrix();
    for (const layer of [$("#result"),$("#marks"),$("#highlights")]) {
      layer.style.width = single ? rw/w*100+"%" : "";
      layer.style.height = single ? rh/h*100+"%" : "";
      layer.style.transform = single
        ? "translate("+m.e/rw*100+"%,"+m.f/rh*100+"%) rotate("+state.angle+"deg) scale("+state.resultScale/100+")" : "";
    }
    $("#alignmentBar").hidden = !single;

    $("#align").textContent = editing ? "Done aligning" : "Align result";
    $("#align").setAttribute("aria-expanded",String(editing));
    $("#resetAlignment").hidden = !changed();
    $("#alignTools").hidden = handle.hidden = !editing;
    handle.classList.toggle("cropping",cropping);
    $("#crop").setAttribute("aria-pressed",String(cropping));
    $("#cropFields").hidden = !cropping;
    $("#clearCrop").hidden = !cropped();
    $("#alignHelp").textContent = cropping ? "Drag a rectangle to limit the comparison. Values are in reference pixels."
      : "Drag the result or use arrow keys to move 1 px. Hold Shift for 10 px.";
    const frame = $("#cropFrame");
    frame.hidden = !single || !cropped();
    frame.style.inset = [state.cropY/h,1-(state.cropX+state.cropWidth)/w,1-(state.cropY+state.cropHeight)/h,state.cropX/w].map(v=>v*100+"%").join(" ");
    const adjusted = changed() || w !== rw || h !== rh;
    $("#alignmentSummary").textContent = adjusted
      ? (mode === "difference" ? "Aligned comparison · overlap only" : "Result") +
        " · "+state.resultScale+"% · "+state.angle+"° · "+state.offsetX+", "+state.offsetY+" px"+
        (cropped() ? " · Crop "+state.cropWidth+" × "+state.cropHeight : "")
      : "Original size";
    for (const id of fields) if (document.activeElement !== $("#"+id)) $("#"+id).value = state[id];
  }
  function update(values) {
    Object.assign(state,values);
    state.cropX = clamp(Math.round(state.cropX),0,w-1);
    state.cropY = clamp(Math.round(state.cropY),0,h-1);
    state.cropWidth = clamp(Math.round(state.cropWidth),1,w-state.cropX);
    state.cropHeight = clamp(Math.round(state.cropHeight),1,h-state.cropY);
    state.resultScale = clamp(state.resultScale,1,1000);
    state.angle %= 360;
    for (const id of ["offsetX","offsetY"]) state[id] = clamp(Math.round(state[id]),-1e6,1e6);
    saved.set(key,state);
    invalidate();
    refresh();
  }
  function edit(enabled) {
    editing = enabled;
    cropping = false;
    start = undefined;
    refresh();
  }
  $("#align").onclick = () => {
    if (mode === "difference") $("#difference").click();
    if (!editing) setSelecting(false);
    edit(!editing);
    if (editing && matchMedia("(max-width:760px)").matches) {
      $("#alignmentBar").scrollIntoView({block:"start"});
    }
  };
  $("#resetAlignment").onclick = () => { cropping = false; update(defaults()); };
  $("#crop").onclick = () => { cropping = !cropping; refresh(); };
  $("#clearCrop").onclick = () => update({cropX:0,cropY:0,cropWidth:w,cropHeight:h});
  $("#quarterLeft").onclick = () => update({angle:state.angle-90});
  $("#quarterRight").onclick = () => update({angle:state.angle+90});
  for (const id of fields) {
    const input = $("#"+id);
    input.oninput = () => { if (Number.isFinite(input.valueAsNumber)) update({[id]:input.valueAsNumber}); };
    input.onchange = input.onblur = () => { input.value = state[id]; };
  }
  document.addEventListener("keydown",e => {
    if (!editing || document.querySelector("dialog[open]")) return;
    if (e.key === "Escape") return edit(false);
    if (e.metaKey || e.ctrlKey || e.altKey || ![handle,document.body,$("#align")].includes(e.target) && !e.target.closest("#alignTools button")) return;
    const delta = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
    if (!delta || cropping) return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    update({offsetX:state.offsetX+step*delta[0],offsetY:state.offsetY+step*delta[1]});
  });
  function pixel(e) {
    const rect = surface.getBoundingClientRect();
    return {x:(e.clientX-rect.left)*w/rect.width,y:(e.clientY-rect.top)*h/rect.height};
  }
  handle.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    e.stopPropagation();
    handle.focus({preventScroll:true});
    handle.setPointerCapture(e.pointerId);
    start = {...pixel(e),id:e.pointerId,...state};
  };
  handle.onpointermove = e => {
    if (start?.id !== e.pointerId) return;
    const {x,y} = pixel(e);
    if (!cropping) return update({offsetX:start.offsetX+x-start.x,offsetY:start.offsetY+y-start.y});
    const endX = clamp(x,0,w), endY = clamp(y,0,h);
    update({cropX:Math.min(start.x,endX),cropY:Math.min(start.y,endY),
      cropWidth:Math.abs(start.x-endX),cropHeight:Math.abs(start.y-endY)});
  };
  handle.onlostpointercapture = () => { start = undefined; };
  return {
    show(id,ref,result,next) {
      if (key !== id || next !== "overlay") { editing = cropping = false; start = undefined; }
      key = id;
      mode = next;
      w = ref.naturalWidth; h = ref.naturalHeight;
      rw = result.naturalWidth; rh = result.naturalHeight;
      state = saved.get(id) || defaults();
      refresh();
    },
    finish() { if (editing) edit(false); },
    settings() { return {...state,matrix:matrix()}; },
    comparison() { return changed() || w !== rw || h !== rh ? {...state,matrix:matrix()} : null; },
    point(event) {
      if (!combined()) return;
      const p = pixel(event);
      const local = matrix().inverse().transformPoint(p);
      return {x:local.x/rw,y:local.y/rh,outside:p.x<state.cropX || p.y<state.cropY ||
        p.x>state.cropX+state.cropWidth || p.y>state.cropY+state.cropHeight};
    },
    project(point) {
      if (!combined()) return point;
      const p = matrix().transformPoint({x:point.x*rw,y:point.y*rh});
      return {x:p.x/w,y:p.y/h};
    }
  };
}
