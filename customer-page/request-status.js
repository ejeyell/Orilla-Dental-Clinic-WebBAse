(() => {
  const booking = window.clinicBooking;
  const clinicStatusKey = "orilla-dental-clinic-status";
  const availability = document.querySelector("#clinic-availability");
  const dialog = document.querySelector("#status-dialog");
  const lookup = document.querySelector("#status-lookup-form");
  const results = document.querySelector("#request-status-results");
  const pages = document.querySelector("#status-pages");
  const newer = document.querySelector("#newer-request");
  const older = document.querySelector("#older-request");
  let currentPage = 0;

  function applyClinicStatus() {
    try {
      const closed = localStorage.getItem(clinicStatusKey) === "closed";
      availability.classList.toggle("is-closed", closed);
      availability.textContent = closed ? "Clinic closed" : "Clinic open";
      availability.hidden = false;
      document.querySelector("#closed-message").hidden = !closed;
    } catch { availability.hidden = true; }
  }

  function showStatuses(page = 0) {
    results.replaceChildren();
    results.hidden = false;
    pages.hidden = true;
    const identity = booking.patientIdentity(lookup.elements.name.value, lookup.elements.contact.value);
    if (!identity) {
      results.textContent = "Enter your name and a phone number with digits.";
      return;
    }
    let matches;
    try {
      matches = booking.readAppointments().filter((item) => item.requested &&
        booking.patientIdentity(item.name, item.contact) === identity);
    } catch {
      results.textContent = "Couldn’t load appointment requests in this browser. Please try again.";
      return;
    }
    if (!matches.length) {
      results.textContent = "No matching requests in this browser. Check your details and try again.";
      return;
    }
    let settings;
    try { settings = booking.readSettings(); } catch { /* A visit can be shown without the roster. */ }
    matches.sort((a, b) => new Date(b.submittedAt || 0) - new Date(a.submittedAt || 0));
    currentPage = Math.max(0, Math.min(page, matches.length - 1));
    const request = matches[currentPage];
    const status = request.requestStatus || "pending";
    const item = document.createElement("article");
    item.className = "request-status-item";
    const label = document.createElement("strong");
    if (status === "confirmed") {
      item.classList.add("is-confirmed");
      label.textContent = request.done ? "Visit completed" : "Request approved";
    } else if (status === "declined") {
      item.classList.add("is-declined");
      label.textContent = "Request not approved";
    } else {
      label.textContent = "Awaiting review";
    }
    const date = document.createElement("p");
    date.textContent = [booking.formatDate(request.date), booking.scheduleLabel(request)].filter(Boolean).join(" · ");
    const details = document.createElement("p");
    const dentist = status === "confirmed" && request.dentistId && settings
      ? booking.dentistName(settings, request.dentistId) : "";
    details.textContent = [request.reason, dentist].filter(Boolean).join(" · ");
    item.append(label, date, details);
    results.append(item);
    pages.hidden = matches.length < 2;
    newer.disabled = currentPage === 0;
    older.disabled = currentPage === matches.length - 1;
    pages.querySelector("span").textContent = `${currentPage + 1} of ${matches.length}`;
  }

  function openStatus(patient) {
    dialog.showModal();
    if (!patient) return;
    lookup.elements.name.value = patient.name;
    lookup.elements.contact.value = patient.contact;
    showStatuses();
    results.focus();
  }
  function clearResults() {
    results.hidden = pages.hidden = true;
    results.replaceChildren();
  }

  newer.addEventListener("click", () => showStatuses(currentPage - 1));
  older.addEventListener("click", () => showStatuses(currentPage + 1));
  document.querySelector("#check-status").addEventListener("click", () => openStatus());
  document.querySelector("#appointment-request-form").addEventListener("request-status", (event) => openStatus(event.detail));
  document.querySelector("#close-status").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    clearResults();
    lookup.reset();
  });
  lookup.addEventListener("input", clearResults);
  lookup.addEventListener("submit", (event) => {
    event.preventDefault();
    showStatuses();
    results.focus();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === clinicStatusKey || event.key === null) applyClinicStatus();
    if (dialog.open && !results.hidden && [booking.appointmentKey, booking.settingsKey, null].includes(event.key)) showStatuses(currentPage);
  });
  applyClinicStatus();
  if (location.hash === "#status") openStatus();
})();
