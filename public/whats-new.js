(() => {
  const node = (tag, text, className) => {
    const el = document.createElement(tag);
    if (text) el.textContent = text;
    if (className) el.className = className;
    return el;
  };

  function changeItem(text) {
    const item = node("li");
    for (const part of text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g)) {
      if (part.startsWith("`") && part.endsWith("`")) item.append(node("code",part.slice(1,-1)));
      else if (part.startsWith("**") && part.endsWith("**")) item.append(node("strong",part.slice(2,-2)));
      else item.append(part);
    }
    return item;
  }

  function show({version,since,releases}) {
    if (!releases.length || document.getElementById("release-notes")) return;
    const dialog = node("dialog");
    dialog.id = "release-notes";
    dialog.setAttribute("aria-labelledby","release-title");
    const top = node("div",null,"release-top");
    const brand = node("div","DiffCompass","release-brand");
    const logo = node("img");
    logo.src = "/brand/favicon.svg";
    logo.alt = "";
    brand.prepend(logo);
    brand.append(node("span","v" + version));
    const title = node("h2","What’s new");
    title.id = "release-title";
    top.append(brand,title);
    if (since) top.append(node("p",releases.length + (releases.length === 1 ? " release" : " releases") + " since v" + since));
    const list = node("div",null,"release-list");
    for (const [index,entry] of releases.entries()) {
      const group = node("details");
      group.open = index === 0 || (!!since && index < 3);
      const summary = node("summary","v" + entry.version);
      const changes = node("ul");
      changes.append(...entry.changes.map(changeItem));
      if (releases.length > 1) group.append(summary,changes);
      else { list.append(changes); break; }
      list.append(group);
    }
    const footer = node("div",null,"release-footer");
    const close = node("button","Got it");
    close.type = "button";
    close.autofocus = true;
    close.onclick = () => dialog.close();
    footer.append(close);
    dialog.append(top,list,footer);
    dialog.addEventListener("close",() => dialog.remove(),{once:true});
    document.body.append(dialog);
    dialog.showModal();
  }

  async function load(manual) {
    try {
      const response = await fetch("/api/whats-new",{
        method:manual ? "GET" : "POST",
        headers:{"x-diffcompass-token":sessionStorage.getItem("diffcompass-token")},
      });
      if (!response.ok) throw new Error("Could not load release notes.");
      show(await response.json());
    } catch (error) {
      // A read-only state directory must never prevent reviewing.
      console.warn("DiffCompass release notes",error);
    }
  }

  window.startReleaseNotes = () => {
    document.getElementById("whats-new-button")?.addEventListener("click",() => {
      document.getElementById("settings-menu").open = false;
      void load(true);
    });
    function visible() {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange",visible);
      void load(false);
    }
    document.addEventListener("visibilitychange",visible);
    visible();
  };
})();
