(() => {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const stored = document.documentElement.dataset.preference;
  let choice = stored;
  if (!choice) {
    try { choice = localStorage.getItem("diffcompass-theme"); } catch {}
    if (!["dark","light"].includes(choice)) choice = "system";
  }

  function apply() {
    const resolved = choice === "system" ? (media.matches ? "dark" : "light") : choice;
    document.documentElement.dataset.theme = resolved;
    document.documentElement.style.colorScheme = resolved;
    window.dispatchEvent(new CustomEvent("diffcompass-theme-change", { detail: { theme: resolved } }));
  }

  function bind(select, request, report) {
    select.value = choice;
    let saving = false;
    let sequence = 0;
    async function sync(data) {
      if (saving) return;
      const current = ++sequence;
      if (data) saving = select.disabled = true;
      try {
        const { theme } = await request(data);
        if (sequence === current && theme && theme !== choice) {
          choice = select.value = theme;
          apply();
        }
      } catch {
        if (data) report("Could not save the theme. It applies to this tab only.");
      } finally {
        if (data) saving = select.disabled = false;
      }
    }
    select.addEventListener("change", () => {
      choice = select.value;
      apply();
      void sync({theme:choice});
    });
    window.addEventListener("focus", () => sync());
    if (!stored && choice !== "system") void sync({theme:choice,migrate:true});
  }
  media.addEventListener("change", () => { if (choice === "system") apply(); });
  apply();
  window.reviewTourTheme = { bind };
})();
