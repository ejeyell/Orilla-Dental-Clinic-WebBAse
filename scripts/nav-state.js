(() => {
  const storageKey = "orilla-dental-admin-nav-state-v1";
  const groups = Array.from(document.querySelectorAll(".nav-menu .nav-group"));
  if (!groups.length) return;

  const readState = () => {
    try {
      const value = JSON.parse(sessionStorage.getItem(storageKey) || "{}");
      return value && typeof value === "object" ? value : {};
    } catch (error) {
      return {};
    }
  };

  let state = readState();
  groups.forEach((group) => {
    const title = group.querySelector(":scope > summary");
    if (!title) return;
    const key = title.textContent.trim();
    group.open = Boolean(group.querySelector('[aria-current="page"]')) || state[key] !== false;
    group.addEventListener("toggle", () => {
      if (group.closest(".nav-rail")) return;
      state = readState();
      state[key] = group.open;
      try {
        sessionStorage.setItem(storageKey, JSON.stringify(state));
      } catch (error) {
        // Keep navigation usable when browser storage is unavailable.
      }
    });
  });
})();

// Keep admin navigation inside the existing page shell. This avoids a full
// document reload when staff move between dashboard sections.
(() => {
  const routerKey = "orilla-dental-admin-router-v1";
  if (window[routerKey]) return;
  window[routerKey] = true;

  const iconMarkup = {
    followUps: '<path d="M5 10a7 7 0 0 1 14 0c0 4 2 5 2 7H3c0-2 2-3 2-7zM9.5 20a3 3 0 0 0 5 0M12 2v1"/>',
    appointments: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 9.5h17M8 14h3m-3 3h7"/>',
    allAppointments: '<path d="M8 5h12M8 12h12M8 19h12"/><path d="m3 5 1 1 2-2M3 12l1 1 2-2M3 19l1 1 2-2"/>',
    requests: '<path d="M4 5.5h16v13H4z"/><path d="m4.5 7 7.5 6 7.5-6M8 3.5v2m8-2v2"/>',
    prices: '<path d="m20 13-7 7-10-10V3h7z"/><circle cx="7.5" cy="7.5" r="1"/>',
    customers: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 20v-1.4a5.5 5.5 0 0 1 11 0V20zM16 5.3a3.2 3.2 0 0 1 0 6.1m1 3.1a5.5 5.5 0 0 1 3.5 5.1V20h-3"/>',
    installments: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M3 10h18M6 15h4"/>',
    menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    sidebar: '<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M9 4v16m7-11-3 3 3 3"/>',
    history: '<path d="M3.5 11a8.5 8.5 0 1 1 1.8 5.8"/><path d="M3.5 5.5V11h5.5M12 7v5l3.5 2"/>',
    controls: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4m-2-13 5 2.5-5 2.5z"/>',
    dentists: '<path d="M5 3v6a5 5 0 0 0 10 0V3m-10 0h2m8 0h-2m-3 11v2a5 5 0 0 0 10 0v-1"/><circle cx="20" cy="12.5" r="2.5"/>',
    settings: '<path d="M3 6h2m4 0h12M3 12h11m4 0h3M3 18h4m4 0h10"/><circle cx="7" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
    clinic: '<path d="M3.5 8h17v12h-17zM8 8V5h8v3M3.5 12h17M10 12v2h4v-2"/>',
    system: '<circle cx="12" cy="12" r="3"/><path d="M19 13.5a7.5 7.5 0 0 0 0-3l1.5-1.2-1.8-3.1-1.8.7a7.5 7.5 0 0 0-2.6-1.5L14 3.5h-4l-.3 1.9A7.5 7.5 0 0 0 7 6.9l-1.8-.7-1.8 3.1L5 10.5a7.5 7.5 0 0 0 0 3l-1.5 1.2 1.8 3.1 1.8-.7a7.5 7.5 0 0 0 2.6 1.5l.3 1.9h4l.3-1.9a7.5 7.5 0 0 0 2.6-1.5l1.8.7 1.8-3.1z"/>',
    logout: '<path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M14 8l4 4-4 4m4-4H8"/>',
  };

  function createIcon(markup) {
    const wrapper = document.createElement("span");
    wrapper.className = "nav-icon";
    wrapper.setAttribute("aria-hidden", "true");
    wrapper.innerHTML = `<svg viewBox="0 0 24 24" focusable="false">${markup}</svg>`;
    return wrapper;
  }

  const groupIcons = [iconMarkup.appointments, iconMarkup.clinic, iconMarkup.system];
  document.querySelectorAll(".nav-menu .nav-group > .nav-group-title").forEach((title, index) => {
    if (title.querySelector(".nav-icon")) return;
    const label = document.createElement("span");
    label.className = "nav-label";
    label.textContent = title.textContent.trim();
    title.replaceChildren(createIcon(groupIcons[index] || iconMarkup.system), label);
  });

  document.querySelectorAll(".nav-menu [data-logout]").forEach((button) => {
    if (button.querySelector(".nav-icon")) return;
    const label = document.createElement("span");
    label.className = "nav-label";
    label.textContent = button.textContent.trim();
    button.replaceChildren(createIcon(iconMarkup.logout), label);
  });

  const linkIcons = {
    "follow-ups.html": "followUps",
    "index.html": "appointments", "all-appointments.html": "allAppointments", "requests.html": "requests",
    "price-offer.html": "prices", "loan-customers.html": "installments", "patients.html": "customers",
    "history.html": "history", "controls.html": "controls", "dentist-settings.html": "dentists", "settings.html": "settings",
  };
  const menu = document.querySelector(".nav-menu");
  const sidebar = menu.closest(".sidebar");
  const brand = sidebar.querySelector(".brand-block");
  brand.querySelector(".brand-mark").src = "../customer-page/dental-icon.svg";
  brand.querySelector(".brand-name").textContent = "Orilla Dental Clinic";
  let followUps = menu.querySelector('a[href="follow-ups.html"]');
  if (!followUps) {
    followUps = document.createElement("a");
    followUps.href = "follow-ups.html";
    followUps.className = "nav-item request-nav-item";
    followUps.textContent = "Follow-ups";
    menu.querySelector('a[href="requests.html"]').after(followUps);
  }
  const dueCount = document.createElement("span");
  dueCount.className = "nav-count";
  dueCount.hidden = true;
  followUps.append(dueCount);
  async function refreshDueCount() {
    try {
      const profiles = await window.clinicPatients.followUpList();
      const today = window.clinicBooking.dateKey();
      const count = profiles.reduce((sum, profile) => sum +
        profile.followUps.filter((task) => !task.completed && task.date <= today).length, 0);
      dueCount.textContent = String(count);
      dueCount.setAttribute("aria-label", `${count} follow-ups due today or overdue`);
      dueCount.hidden = !count;
    } catch { dueCount.hidden = true; }
  }
  window.addEventListener("clinic:follow-ups-changed", refreshDueCount);
  window.addEventListener("storage", (event) => {
    if (event.key === window.clinicPatients.changeKey || event.key === null) refreshDueCount();
  });
  window.clinicBooking.watchDay(menu, refreshDueCount);
  refreshDueCount();
  if (!menu.querySelector('a[href="dentist-settings.html"]')) {
    const dentists = document.createElement("a");
    dentists.href = "dentist-settings.html";
    dentists.className = "nav-item";
    dentists.textContent = "Dentist settings";
    menu.querySelector('a[href="settings.html"]').before(dentists);
  }
  menu.querySelectorAll("a.nav-item").forEach((link) => {
    const icon = linkIcons[link.getAttribute("href")];
    if (!icon) return;
    const label = document.createElement("span");
    label.className = "nav-label";
    label.textContent = link.firstChild.textContent.trim();
    link.title = label.textContent;
    link.firstChild.replaceWith(createIcon(iconMarkup[icon]), label);
  });

  const availability = document.createElement("a");
  availability.href = "controls.html";
  availability.dataset.adminRoute = "";
  availability.className = "nav-availability";
  menu.querySelector(".nav-footer").prepend(availability);
  function refreshAvailability() {
    try {
      const closed = localStorage.getItem("orilla-dental-clinic-status") === "closed";
      availability.classList.toggle("is-closed", closed);
      availability.textContent = closed ? "Clinic closed" : "Clinic open";
      availability.title = availability.textContent + " · Manage clinic availability";
    } catch { availability.hidden = true; }
  }
  refreshAvailability();
  window.addEventListener("storage", (event) => {
    if (event.key === "orilla-dental-clinic-status" || event.key === null) refreshAvailability();
  });
  window.addEventListener("clinic:availability-changed", refreshAvailability);

  const compact = matchMedia("(max-width: 760px)");
  const narrow = matchMedia("(max-width: 1080px)");
  const railToggle = document.createElement("button");
  railToggle.type = "button";
  railToggle.className = "nav-rail-toggle";
  railToggle.append(createIcon(iconMarkup.sidebar));
  railToggle.setAttribute("aria-controls", "clinic-navigation");
  brand.append(railToggle);
  const groups = [...menu.querySelectorAll(".nav-group")];
  const railKey = "orilla-dental-sidebar";
  let railMode;
  try { railMode = sessionStorage.getItem(railKey); } catch { /* Use the screen size. */ }
  function sizeSidebar() {
    const rail = !compact.matches && (railMode ? railMode === "icons" : narrow.matches);
    if (rail !== sidebar.classList.contains("nav-rail")) {
      sidebar.classList.toggle("nav-rail", rail);
      for (const group of groups) {
        if (rail) group.dataset.wasOpen = String(group.open);
        group.open = rail || Boolean(group.querySelector(".active")) || group.dataset.wasOpen === "true";
      }
    }
    railToggle.title = rail ? "Expand sidebar" : "Collapse sidebar";
    railToggle.setAttribute("aria-label", railToggle.title);
    railToggle.setAttribute("aria-expanded", String(!rail));
  }
  menu.querySelector(".logout-nav").title = "Log out";
  railToggle.addEventListener("click", () => {
    railMode = sidebar.classList.contains("nav-rail") ? "labels" : "icons";
    try { sessionStorage.setItem(railKey, railMode); } catch { /* Session only. */ }
    sizeSidebar();
  });
  sizeSidebar();
  compact.addEventListener("change", sizeSidebar);
  narrow.addEventListener("change", sizeSidebar);
  const toggleMenu = document.createElement("button");
  toggleMenu.className = "nav-toggle";
  toggleMenu.type = "button";
  toggleMenu.append(createIcon(iconMarkup.menu), "Menu");
  menu.id = "clinic-navigation";
  toggleMenu.setAttribute("aria-controls", menu.id);
  brand.append(toggleMenu);
  sidebar.classList.add("has-menu");
  function setMenu(open, restoreFocus = false) {
    toggleMenu.setAttribute("aria-expanded", String(open));
    menu.hidden = compact.matches && !open;
    if (restoreFocus && compact.matches) toggleMenu.focus();
  }
  setMenu(false);
  compact.addEventListener("change", () => setMenu(false, menu.contains(document.activeElement)));
  toggleMenu.addEventListener("click", () => setMenu(menu.hidden));
  for (const type of ["pointerdown", "focusin"]) {
    document.addEventListener(type, (event) => {
      if (compact.matches && !menu.hidden && !sidebar.contains(event.target)) setMenu(false);
    });
  }
  sidebar.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const group = event.target.closest(".nav-group");
    if (event.key === "Escape" && compact.matches) {
      setMenu(false, true);
    } else if (group && !sidebar.classList.contains("nav-rail") && ["ArrowLeft", "Escape"].includes(event.key)) {
      group.open = false;
      group.querySelector("summary").focus();
    } else if (group && event.key === "ArrowRight") {
      group.open = true;
      group.querySelector("a")?.focus();
    } else if (["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) {
      if (menu.hidden) setMenu(true);
      const items = [...menu.querySelectorAll("summary, .nav-group[open] a, .nav-availability, .logout-nav")]
        .filter((item) => item.getClientRects().length);
      const index = items.indexOf(event.target);
      const last = items.length - 1;
      const target = event.key === "Home" ? 0 : event.key === "End" ? last
        : event.key === "ArrowUp" ? (index <= 0 ? last : index - 1) : (index + 1) % items.length;
      items[target].focus();
    } else return;
    event.preventDefault();
  });

  let pageEvents = null;
  let requestController = null;

  function runPageScripts(parsedPage) {
    pageEvents?.abort();
    pageEvents = new AbortController();

    const originalWindowAdd = window.addEventListener;
    const originalDocumentAdd = document.addEventListener;
    const bindPageEvent = (original) => function (type, listener, options) {
      const pageOptions = typeof options === "boolean"
        ? { capture: options, signal: pageEvents.signal }
        : { ...(options || {}), signal: options?.signal || pageEvents.signal };
      return original.call(this, type, listener, pageOptions);
    };

    window.addEventListener = bindPageEvent(originalWindowAdd);
    document.addEventListener = bindPageEvent(originalDocumentAdd);
    try {
      parsedPage.querySelectorAll("script:not([src])").forEach((script) => {
        const source = script.textContent.trim();
        if (source) new Function(source).call(window);
      });
    } finally {
      window.addEventListener = originalWindowAdd;
      document.addEventListener = originalDocumentAdd;
    }
  }

  function updateNavigation(url) {
    document.querySelectorAll(".nav-menu a.nav-item[href]").forEach((link) => {
      const linkUrl = new URL(link.href, window.location.href);
      const active = linkUrl.pathname === url.pathname;
      link.classList.toggle("active", active);
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");

      const group = link.closest(".nav-group");
      if (active && group) group.open = true;
    });
  }

  async function navigate(url, { addHistory = true } = {}) {
    requestController?.abort();
    requestController = new AbortController();
    const currentMain = document.querySelector(".main-panel");
    if (!currentMain) return false;

    currentMain.setAttribute("aria-busy", "true");
    try {
      const response = await fetch(url.href, {
        signal: requestController.signal,
        headers: { "X-Requested-With": "admin-router" },
      });
      if (!response.ok) throw new Error(`Navigation failed (${response.status})`);

      const html = await response.text();
      const parsedPage = new DOMParser().parseFromString(html, "text/html");
      const nextMain = parsedPage.querySelector(".main-panel");
      if (!nextMain) throw new Error("The destination is not an admin page.");

      if (addHistory) window.history.pushState({}, "", url.href);
      document.title = parsedPage.title;
      const pageMain = document.importNode(nextMain, true);
      currentMain.dispatchEvent(new Event("clinic:page-leave"));
      currentMain.replaceWith(pageMain);

      document.querySelectorAll("body > dialog:not([data-shared-dialog])").forEach((dialog) => dialog.remove());
      parsedPage.querySelectorAll("body > dialog").forEach((dialog) => {
        document.body.appendChild(document.importNode(dialog, true));
      });

      updateNavigation(url);
      setMenu(false);
      runPageScripts(parsedPage);
      window.clinicTheme?.mount(pageMain);
      pageMain.scrollTo(0, 0);
      return true;
    } catch (error) {
      if (error.name === "AbortError") return false;
      // Keep navigation working when served from file:// or if fetch is unavailable.
      window.location.assign(url.href);
      return false;
    } finally {
      document.querySelector(".main-panel")?.removeAttribute("aria-busy");
    }
  }

  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest(".nav-menu a.nav-item[href], a[data-admin-route][href]");
    if (!link || link.target || link.hasAttribute("download")) return;

    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.endsWith(".html")) return;
    if (compact.matches && menu.contains(link)) setMenu(false, true);
    if (url.pathname === window.location.pathname && url.search === window.location.search) {
      event.preventDefault();
      return;
    }

    event.preventDefault();
    navigate(url);
  });

  window.addEventListener("popstate", () => {
    navigate(new URL(window.location.href), { addHistory: false });
  });
})();
