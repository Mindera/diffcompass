"use strict";

function formatTime(ms) {
  return Math.floor(ms / 60000) + ":" + ((ms % 60000) / 1000).toFixed(3).padStart(6,"0");
}

function createMotion($) {
  const panel = $("#motion"), timeline = $("#timeline"), play = $("#play"), speed = $("#speed");
  let videos = [], master, frame;
  const ms = v => Math.round(v.duration * 1000);
  const drag = $("#rangeDrag"), band = $("#rangeBand"), loop = $("#loopRange");
  const from = $("#rangeStart"), to = $("#rangeEnd"), mode = $("#rangeMode");
  let range, anchor, looping = false;
  function setLoop(enabled) {
    looping = enabled;
    loop.setAttribute("aria-pressed", String(enabled));
    loop.textContent = enabled ? "Looping" : "Loop";
  }
  function arm(enabled) {
    drag.hidden = !enabled;
    mode.setAttribute("aria-pressed",String(enabled));
    mode.textContent = enabled ? "Cancel drag" : range ? "Reselect" : "Select range";
    $("#rangeTools").hidden = !enabled && !range;
    anchor = undefined;
  }
  function selectRange(start, end, write = true) {
    range = start >= 0 && end > start && end <= +timeline.max ? { timeMs:start, endTimeMs:end } : undefined;
    band.hidden = loop.disabled = !range;
    if (write) {
      from.value = range ? (start/1000).toFixed(3) : "";
      to.value = range ? (end/1000).toFixed(3) : "";
    }
    if (!range) setLoop(false);
    else {
      const width = Math.max(0,timeline.clientWidth-16);
      band.style.left = 8 + start / +timeline.max * width + "px";
      const span = (end-start) / +timeline.max * width;
      band.style.width = span + "px";
      band.classList.toggle("narrow",span < 26);
      band.classList.toggle("long",start / +timeline.max * width < 32);
      band.classList.toggle("at-end",(1-end / +timeline.max)*width < 32);
      for (const [edge,value,min,max] of [[$("#startEdge"),start,0,end-1],[$("#endEdge"),end,start+1,+timeline.max]]) {
        edge.setAttribute("aria-valuemin",min);
        edge.setAttribute("aria-valuemax",max);
        edge.setAttribute("aria-valuenow",value);
        edge.setAttribute("aria-valuetext",formatTime(value));
      }
    }
    updatePin();
  }
  function updatePin() {
    if (!master) return;
    const d = draft(), button = $("#pinTime");
    const same = range && range.timeMs === d.timeMs && range.endTimeMs === d.endTimeMs;
    button.textContent = same ? "Marked" : range ? (d.timeMs !== undefined ? "Apply range" : "Mark range") : "Mark time";
    button.disabled = busy || !!same || !!d.target || (!range && !!areasOf(d).length);
    const help = $("#rangeHelp");
    if (range) button.setAttribute("aria-describedby","rangeHelp");
    else button.removeAttribute("aria-describedby");
    if (!range) {
      help.textContent = "Drag on the timeline or enter start and end times.";
      return;
    }
    const duration = ((range.endTimeMs-range.timeMs)/1000).toFixed(3) + " s";
    help.textContent = duration + (same ? " attached to your feedback." : " selected.");
    if (!same && editable() && !d.target) {
      const action = document.createElement("strong");
      action.textContent = button.textContent;
      help.append(" Choose ", action, d.timeMs === undefined
        ? " to attach it to your feedback." : " to update your feedback.");
    }
  }
  new ResizeObserver(() => {
    if (range) selectRange(range.timeMs,range.endTimeMs,false);
  }).observe(timeline);
  function restore(entry) {
    setLoop(false);
    selectRange(entry?.timeMs,Math.min(entry?.endTimeMs,+timeline.max));
    arm(false);
  }
  mode.onclick = () => {
    unpin();
    setSelecting(false);
    pause();
    arm(drag.hidden);
  };
  $("#removeRange").onclick = $("#clearRange").onclick = () => { pause(); restore(); mode.focus({preventScroll:true}); };

  for (const edge of band.querySelectorAll(".range-edge")) {
    const left = edge.id === "startEdge";
    let origin;
    function resize(time) {
      if (!range) return;
      const start = left ? Math.max(0,Math.min(time,range.endTimeMs-1)) : range.timeMs;
      const end = left ? range.endTimeMs : Math.min(+timeline.max,Math.max(time,range.timeMs+1));
      selectRange(start,end);
      seek(left ? start : end);
    }
    edge.onpointerdown = event => {
      if (!range || !event.isPrimary || event.button !== 0) return;
      unpin();
      setSelecting(false);
      pause();
      edge.setPointerCapture(event.pointerId);
      origin = { x:event.clientX, time:left ? range.timeMs : range.endTimeMs };
      band.classList.add("resizing");
    };
    edge.onpointermove = event => {
      if (!origin || !edge.hasPointerCapture(event.pointerId)) return;
      const delta = (event.clientX-origin.x) / Math.max(1,timeline.clientWidth-16);
      resize(origin.time + Math.round(delta * +timeline.max));
    };
    edge.onpointerup = edge.onpointermove;
    edge.onlostpointercapture = () => {
      origin = undefined;
      band.classList.remove("resizing");
    };
    edge.onkeydown = event => {
      if (!range) return;
      const value = left ? range.timeMs : range.endTimeMs;
      const step = event.shiftKey ? 100 : 1;
      const times = { ArrowLeft:value-step, ArrowDown:value-step, ArrowRight:value+step, ArrowUp:value+step, Home:0, End:+timeline.max };
      if (!Object.hasOwn(times,event.key)) return;
      event.preventDefault();
      unpin();
      setSelecting(false);
      resize(times[event.key]);
    };
  }
  const timeAt = event => {
    const rect = timeline.getBoundingClientRect();
    const fraction = (event.clientX - rect.left - 8) / Math.max(1,rect.width-16);
    return Math.round(Math.max(0,Math.min(1,fraction)) * +timeline.max);
  };
  drag.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    drag.setPointerCapture(event.pointerId);
    anchor = timeAt(event);
    seek(anchor);
  };
  drag.onpointermove = event => {
    if (anchor === undefined || !drag.hasPointerCapture(event.pointerId)) return;
    const t = timeAt(event);
    selectRange(Math.min(t,anchor), Math.max(t,anchor));
    seek(t);
  };
  drag.onpointerup = event => {
    drag.onpointermove(event);
    if (anchor === undefined) return;
    anchor = undefined;
    if (range) {
      arm(false);
      seek(range.timeMs);
    }
  };
  drag.onpointercancel = () => { anchor = undefined; };
  from.oninput = to.oninput = () => {
    pause();
    selectRange(Math.round(from.valueAsNumber*1000),Math.round(to.valueAsNumber*1000),false);
    if (range) { arm(false); seek(range.timeMs); }
    else arm(true);
  };
  loop.onclick = () => {
    if (!range) return;
    setLoop(!looping);
    if (looping) {
      seek(range.timeMs);
      play.click();
    }
  };
  function selectionTime() {
    const d = draft(), time = +timeline.value;
    const interval = d.endTimeMs !== undefined ? d : range;
    if (interval && (!areasOf(d).length || interval === d)) {
      return time >= interval.timeMs && time <= interval.endTimeMs ? time : interval.timeMs;
    }
    return d.timeMs ?? time;
  }
  function paint(time) {
    timeline.value = time;
    $("#clock").value = formatTime(time) + " / " + formatTime(ms(master));
    timeline.setAttribute("aria-valuetext",formatTime(time));
    const entry = inspected || result().correction || draft();
    const at = entry.timeMs;
    $("#prevFrame").disabled = time <= 0;
    $("#nextFrame").disabled = time >= ms(master);
    $("#marks").hidden = at !== undefined && (time < at-1 || time > (entry.endTimeMs ?? at)+1);

  }
  function pause() {
    cancelAnimationFrame(frame);
    for (const v of videos) v.pause();
    play.textContent = "Play";
  }
  function seek(time) {
    if (!master) return;
    pause();
    const t = Math.min(time,ms(master));
    for (const v of videos) {
      const target = Math.min(v.duration,t/1000);
      if (v.currentTime !== target) v.currentTime = target;
    }
    paint(t);
  }
  function tick() {
    if (!master) return;
    if (looping && range && (master.ended || master.currentTime*1000 >= range.endTimeMs)) {
      seek(range.timeMs);
      return resume();
    }
    if (master.ended) return seek(ms(master));
    const time = master.currentTime;
    for (const v of videos) {
      if (v !== master && !v.seeking && Math.abs(v.currentTime - Math.min(v.duration,time)) > .045) {
        v.currentTime = Math.min(v.duration,time);
      }
    }
    paint(Math.round(time*1000));
    frame = requestAnimationFrame(tick);
  }
  play.onclick = async () => {
    if (!master.paused) return seek(Math.round(master.currentTime*1000));
    unpin();
    setSelecting(false);
    arm(false);
    if (looping && range && (+timeline.value < range.timeMs || +timeline.value >= range.endTimeMs)) seek(range.timeMs);
    else if (master.ended || +timeline.value >= ms(master)) seek(0);
    await resume();
  };
  async function resume() {
    play.textContent = "Pause";
    const active = master;
    try {
      await Promise.all(videos.filter(v => v.currentTime < v.duration).map(v => v.play()));
      if (active === master && !active.paused) tick();
    } catch (e) {
      if (active === master && e.name !== "AbortError") { pause(); error("Playback unavailable. Check the MP4 encoding."); }
    }
  };
  speed.onchange = () => { for (const v of videos) v.playbackRate = Number(speed.value); };
  timeline.oninput = () => {
    unpin();
    setSelecting(false);
    seek(+timeline.value);
  };
  function step(direction) {
    if (!master) return;
    const current = master.paused ? +timeline.value : Math.round(master.currentTime*1000);
    const frames = $("#result").frames;
    let target = current + direction*33;
    if (frames && (current < ms($("#result")) || direction < 0)) {
      let lo = 0, hi = frames.length;
      while (lo < hi) {
        const mid = (lo+hi) >>> 1;
        if (frames[mid] <= current) lo = mid+1;
        else hi = mid;
      }
      target = direction > 0 ? frames[lo] ?? ms($("#result"))
        : current >= ms($("#result")) ? frames.at(-1) : frames[lo-2] ?? 0;
    }
    unpin();
    setSelecting(false);
    seek(Math.max(0,target));
  }
  $("#prevFrame").onclick = () => step(-1);
  $("#nextFrame").onclick = () => step(1);
  document.addEventListener("keydown",event => {
    if (!master || event.metaKey || event.ctrlKey || event.altKey || document.querySelector("dialog[open]") ||
        event.target.closest("textarea,select,input:not([type=range]),[contenteditable]")) return;
    if (event.key === "," || event.key === ".") {
      event.preventDefault();
      step(event.key === "," ? -1 : 1);
    }
  });
  function pin(explicit = false) {
    const d = draft();
    if (!master) return;
    const time = master.paused ? +timeline.value : Math.round(master.currentTime*1000);
    if (explicit) delete d.endTimeMs;
    if (explicit || (!areasOf(d).length && d.endTimeMs === undefined)) {
      if (range) Object.assign(d,range);
      else d.timeMs = time;
    }
    seek(d.endTimeMs !== undefined && time >= d.timeMs && time <= d.endTimeMs ? time : d.timeMs);
    mark();
  }
  $("#pinTime").onclick = () => { showScope(false); pin(true); mobile.open("feedback"); note.focus(); };
  $("#jumpTime").onclick = () => jumpToNote(draft());
  function reset() {
    pause();
    restore();
    videos = [];
    master = undefined;
    panel.hidden = true;
    $("#marks").hidden = false;
  }
  function show(time) {
    videos = [$("#reference"),$("#result")];
    master = videos[0].duration > videos[1].duration ? videos[0] : videos[1];
    if (!videos.every(v => Number.isFinite(v.duration) && v.duration > 0)) throw Error("Missing recording duration.");
    timeline.max = ms(master);
    from.max = to.max = ms(master)/1000;
    restore(draft().timeMs !== undefined ? draft() : result().correction || current().results[version-1]?.correction);
    $("#frameNote").hidden = !!$("#result").frames;
    renderMarkers();
    speed.onchange();
    panel.hidden = false;
    $("#pinTime").hidden = !editable();
    const hint = $("#durationNote");
    hint.hidden = ms(videos[0]) === ms(videos[1]);
    hint.textContent = "Reference " + formatTime(ms(videos[0])) + " · Result " + formatTime(ms(videos[1])) + ". The shorter recording holds its last frame.";
    seek(time ?? 0);
  }
  return { show, reset, seek, pin, restore, selectionTime, updatePin };
}

// Read only the MP4 metadata, never the encoded frames. Decode order can differ
// from presentation order, so apply composition offsets before sorting.
async function frameTimes(blob) {
  try {
    const read = async (offset, size) => new DataView(await blob.slice(offset,offset+size).arrayBuffer());
    let data;
    for (let pos=0, boxes=0; pos+8<=blob.size && boxes<128; boxes++) {
      const header = await read(pos,16);
      const size = header.getUint32(0) === 1 ? Number(header.getBigUint64(8)) : header.getUint32(0);
      if (size < 8 || pos+size > blob.size) return;
      if (header.getUint32(4) === 0x6d6f6f76) { // moov
        if (size > 16*1024*1024) return;
        data = await read(pos,size);
        break;
      }
      pos += size;
    }
    if (!data) return;
    const u32 = n => data.getUint32(n);
    function* children(parent, type) {
      const end = parent+u32(parent);
      for (let i=parent+8; i+8<=end; i+=u32(i)) {
        if (u32(i)<8 || i+u32(i)>end) throw Error();
        if (String.fromCharCode(...new Uint8Array(data.buffer,i+4,4)) === type) yield i;
      }
    }
    const child = (p,type) => children(p,type).next().value;
    for (const track of children(0,"trak")) {
      const media = child(track,"mdia");
      if (media === undefined) continue;
      const handler = child(media,"hdlr");
      if (!handler || u32(handler+16)!==0x76696465) continue; // vide
      const header = child(media,"mdhd");
      const scale = u32(header+(data.getUint8(header+8) === 1 ? 28 : 20));
      const table = child(child(media,"minf"),"stbl");
      const times = [];
      function expand(box, apply) {
        if (!box || u32(box+12)*8+16>u32(box)) throw Error();
        let index = 0;
        for (let i=box+16; i<box+16+u32(box+12)*8; i+=8) {
          const count = u32(i);
          if (!count || index+count>500000) throw Error();
          const value = data.getUint8(box+8) === 1 ? data.getInt32(i+4) : u32(i+4);
          for (let j=0; j<count; j++) apply(index++,value);
        }
        if (index!==times.length) throw Error();
      }
      let clock = 0;
      expand(child(table,"stts"),(i,delta) => { times.push(clock); clock+=delta; });
      const offsets = child(table,"ctts");
      if (offsets) expand(offsets,(i,offset) => { times[i]+=offset; });
      if (!scale || times.length<2) return;
      times.sort((a,b) => a-b);
      return times.map(t => Math.ceil((t-times[0])*1000/scale));
    }
  } catch { /* Unsupported or incomplete sample table. Use labeled time steps. */ }
}
