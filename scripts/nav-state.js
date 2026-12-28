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
    if (group.querySelector('[aria-current="page"]')) {
      group.open = true;
    } else if (Object.prototype.hasOwnProperty.call(state, key)) {
      group.open = Boolean(state[key]);
    }
    group.addEventListener("toggle", () => {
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
    appointments: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 9.5h17M8 14h3m-3 3h7"/>',
    allAppointments: '<path d="M8 5h12M8 12h12M8 19h12"/><path d="m3 5 1 1 2-2M3 12l1 1 2-2M3 19l1 1 2-2"/>',
    requests: '<path d="M4 5.5h16v13H4z"/><path d="m4.5 7 7.5 6 7.5-6M8 3.5v2m8-2v2"/>',
    prices: '<path d="m20 13-7 7-10-10V3h7z"/><circle cx="7.5" cy="7.5" r="1"/>',
    customers: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 20v-1.4a5.5 5.5 0 0 1 11 0V20zM16 5.3a3.2 3.2 0 0 1 0 6.1m1 3.1a5.5 5.5 0 0 1 3.5 5.1V20h-3"/>',
    history: '<path d="M3.5 11a8.5 8.5 0 1 1 1.8 5.8"/><path d="M3.5 5.5V11h5.5M12 7v5l3.5 2"/>',
    controls: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="var(--panel-bg, #fff)"/><circle cx="15" cy="12" r="2" fill="var(--panel-bg, #fff)"/><circle cx="8" cy="18" r="2" fill="var(--panel-bg, #fff)"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.1.9-1.1 1.9-1.4-.5a7.8 7.8 0 0 1-1.6.9l-.3 1.5h-2.2l-.3-1.5a7.8 7.8 0 0 1-1.7-.9l-1.3.5-1.1-1.9 1.1-.9a7 7 0 0 1 0-1.9l-1.1-.9 1.1-1.9 1.4.5a7.8 7.8 0 0 1 1.6-.9l.3-1.5h2.2l.3 1.5a7.8 7.8 0 0 1 1.7.9l1.3-.5 1.1 1.9-1.1.9a7 7 0 0 1-.1 1.8Z" transform="translate(-1.5 -1.5)"/>',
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
