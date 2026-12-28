const adminSessionKey = "orilla-dental-admin-session";
const adminPasswordKey = "orilla-dental-admin-password";
const isLoginPage = window.location.pathname.endsWith("/login.html");
const globalTextSizeStorageKey = "orilla-dental-text-size";
const globalThemeStorageKey = "orilla-dental-theme";
const appointmentsStorageKey = "orilla-dental-appointments-v1";

const adminTextSize = (() => {
  const presets = { standard: 100, large: 115, "extra-large": 130 };

  function normalize(value) {
    const numeric = Number(presets[value] ?? value);
    return Number.isFinite(numeric) ? Math.max(100, Math.min(160, Math.round(numeric / 5) * 5)) : 100;
  }

  function apply(value, save = false) {
    const scale = normalize(value);
    document.documentElement.style.setProperty("--ui-text-scale", `${scale}%`);
    if (save) localStorage.setItem(globalTextSizeStorageKey, String(scale));
    return scale;
  }

  return { presets, normalize, apply };
})();

try { adminTextSize.apply(localStorage.getItem(globalTextSizeStorageKey)); }
catch (error) { console.warn("Could not load the saved text size preference:", error); }

try {
  const savedTheme = localStorage.getItem(globalThemeStorageKey);
  if (["light", "dark"].includes(savedTheme)) {
    document.documentElement.dataset.theme = savedTheme;
  }
} catch (error) {
  console.warn("Could not load the saved appearance preference:", error);
}

let canAccessAdmin = false;
try {
  canAccessAdmin = sessionStorage.getItem(adminSessionKey) === "authenticated" && Boolean(localStorage.getItem(adminPasswordKey));
} catch (error) {
  console.warn("Could not read the browser sign-in session:", error);
}
if (isLoginPage && canAccessAdmin) window.location.replace("index.html");
if (!isLoginPage && !canAccessAdmin) window.location.replace("login.html");

window.addEventListener("DOMContentLoaded", () => {
  updatePendingRequestBadges();
  document.querySelectorAll("[data-logout]").forEach((button) => {
    button.addEventListener("click", () => {
      if (!window.confirm("Are you sure you want to log out?")) return;
      sessionStorage.removeItem(adminSessionKey);
      window.location.replace("login.html");
    });
  });
});

function updatePendingRequestBadges() {
  let pendingCount = 0;
  try {
    const appointments = JSON.parse(localStorage.getItem(appointmentsStorageKey) || "[]");
    if (Array.isArray(appointments)) {
      pendingCount = appointments.filter((item) => item && item.requested && (item.requestStatus || "pending") === "pending").length;
    }
  } catch (error) {
    console.warn("Could not count online appointment requests:", error);
  }
  document.querySelectorAll("[data-pending-request-count]").forEach((badge) => {
    badge.textContent = String(pendingCount);
    badge.hidden = pendingCount === 0;
    badge.setAttribute("aria-label", `${pendingCount} pending online appointment requests`);
  });
}

window.refreshPendingRequestBadges = updatePendingRequestBadges;
window.addEventListener("storage", (event) => {
  if (event.key === appointmentsStorageKey) updatePendingRequestBadges();
  if (event.key === globalTextSizeStorageKey) adminTextSize.apply(event.newValue);
});
