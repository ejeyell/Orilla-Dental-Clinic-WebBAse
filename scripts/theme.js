(() => {
  const storageKey = "orilla-dental-theme";
  const deviceTheme = window.matchMedia("(prefers-color-scheme: dark)");
  const choices = [
    { value: "light", label: "Light", icon: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>' },
    { value: "system", label: "Default (device appearance)", icon: '<circle cx="7.3" cy="11.7" r="2.7"/><path d="M7.3 6V4.5m0 14.4v-1.5M1.9 11.7H1m2.5-4.2L2.4 6.4m1.1 9.4-1.1 1.1M16.5 5a7 7 0 0 0 5 11.4A7.3 7.3 0 1 1 16.5 5Z"/>' },
    { value: "dark", label: "Dark", icon: '<path d="M20.9 14.5A8.8 8.8 0 0 1 9.5 3.1 9 9 0 1 0 20.9 14.5Z"/>' },
  ];
  let nextGroup = 0;
  let mode = "system";

  function render() {
    const theme = mode === "system" ? (deviceTheme.matches ? "dark" : "light") : mode;
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.themeMode = mode;
    const themeColor = document.querySelector('meta[name="theme-color"][data-dark-color]');
    if (themeColor) themeColor.content = theme === "dark" ? themeColor.dataset.darkColor : themeColor.dataset.lightColor;

    document.querySelectorAll(".theme-switch").forEach((control) => {
      const active = control.querySelector(`input[value="${mode}"]`);
      active.checked = true;
    });
  }

  function setMode(value, save = false) {
    mode = value === "light" || value === "dark" ? value : "system";
    render();
    if (save) {
      try { localStorage.setItem(storageKey, mode); }
      catch (error) { console.warn("Could not save the appearance preference:", error); }
    }
  }

  function mount(root = document) {
    root.querySelectorAll("[data-theme-switch]").forEach((slot) => {
      if (slot.firstElementChild) return;
      const name = `clinic-color-theme-${++nextGroup}`;
      const control = document.createElement("div");
      control.className = "theme-switch";
      control.setAttribute("role", "radiogroup");
      control.setAttribute("aria-label", "Color theme");
      control.innerHTML = choices.map(({ value, label, icon }) => `
        <label title="${label}">
          <input type="radio" name="${name}" value="${value}" aria-label="${label}">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${icon}</svg>
        </label>`).join("");
      control.addEventListener("change", (event) => {
        if (event.target.checked) setMode(event.target.value, true);
      });
      slot.append(control);
    });
    render();
  }

  try { setMode(localStorage.getItem(storageKey)); }
  catch (error) { setMode("system"); }

  deviceTheme.addEventListener("change", () => {
    if (mode === "system") render();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === storageKey || event.key === null) setMode(event.newValue);
  });
  document.addEventListener("DOMContentLoaded", () => mount());
  window.clinicTheme = { mount };
})();
