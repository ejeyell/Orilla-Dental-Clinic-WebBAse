(() => {
  const booking = window.clinicBooking;
  const form = document.querySelector("#appointment-request-form");
  // The full customer page and the standalone form use the same controls and validation.
  form.innerHTML = `
    <section class="schedule" aria-labelledby="schedule-heading">
      <div class="section-heading">
        <h2 id="schedule-heading"><span class="number">1</span>Choose your visit</h2>
        <button type="button" class="text-button" id="next-date">Next available</button>
      </div>
      <div id="request-calendar" class="booking-calendar"></div>
      <div class="date-row">
        <label>Preferred date<input id="requested-date" name="date" type="date" required aria-describedby="request-availability" /></label>
        <label id="requested-time-field">Preferred time<input id="requested-time" name="time" type="time" required aria-describedby="request-availability" /></label>
      </div>
      <p id="request-availability" role="status" hidden></p>
    </section>

    <section class="patient" aria-labelledby="details-heading">
      <h2 id="details-heading"><span class="number">2</span>Your details</h2>
      <label>Full name
        <span class="input-wrap">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21v-2c0-3 3-5 8-5s8 2 8 5v2"/></svg>
          <input id="patient-name" name="name" type="text" placeholder="First and last name" autocomplete="name" maxlength="100" required aria-describedby="patient-name-help request-message" />
        </span>
        <small id="patient-name-help">Use the patient’s full name. Staff will check the name and phone number before confirming.</small>
      </label>
      <label>Phone number
        <span class="input-wrap">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h4l2 5-3 2a16 16 0 0 0 7 7l2-3 5 2v4a2 2 0 0 1-2 2C9 21 3 15 2 5a2 2 0 0 1 2-2Z"/></svg>
          <input id="patient-contact" name="contact" type="tel" placeholder="09XX XXX XXXX" autocomplete="tel" maxlength="30" required aria-describedby="request-message" />
        </span>
      </label>
      <div>
        <label>Reason for visit
          <span class="input-wrap">
            <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5c-2 3 1 8 2 12 1 5 3 5 4 1 1-6 3-6 4 0 1 4 3 4 4-1 1-4 4-9 2-12-2-4-6-1-8-1S6 1 4 5Z"/></svg>
            <input id="visit-reason" name="reason" type="text" placeholder="Type a reason or choose below" maxlength="100" required aria-describedby="request-message" />
          </span>
        </label>
        <div class="reason-options" role="group" aria-label="Common reasons for a visit">
          <button type="button">Check-up</button>
          <button type="button">Cleaning</button>
          <button type="button">Toothache</button>
          <button type="button">Braces</button>
        </div>
      </div>
      <div class="send-request">
        <div class="visit-summary">
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-12 5 2 2 4-4"/>
          </svg>
          <div><strong id="visit-summary-date">Your preferred visit</strong>
          <p id="booking-mode-note">Select a date and time to request your visit.</p></div>
        </div>
        <p class="notice error" id="request-message" role="alert" hidden></p>
        <button class="primary request-submit" type="submit">
          <span>Send appointment request</span>
          <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>
        </button>
      </div>
    </section>
    <section class="receipt" hidden aria-labelledby="receipt-heading">
      <svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5L20 7"/></svg>
      <h2 id="receipt-heading" tabindex="-1">Request received</h2>
      <p id="receipt-help"></p>
      <div class="receipt-details">
        <strong id="receipt-date"></strong>
        <p id="receipt-reason"></p>
      </div>
      <div class="receipt-actions">
        <button id="new-request" class="secondary" type="button">New request</button>
        <button id="receipt-status" class="primary" type="button" aria-haspopup="dialog">Check status</button>
      </div>
    </section>`;

  const { date, time, reason, contact } = form.elements;
  const calendarContainer = form.querySelector("#request-calendar");
  const timeField = form.querySelector("#requested-time-field");
  const availability = form.querySelector("#request-availability");
  const summary = form.querySelector("#visit-summary-date");
  const modeNote = form.querySelector("#booking-mode-note");
  const submit = form.querySelector(".request-submit");
  const message = form.querySelector("#request-message");
  const nextDate = form.querySelector("#next-date");
  const receipt = form.querySelector(".receipt");
  const reasonOptions = form.querySelectorAll(".reason-options button");
  const intro = document.querySelector("#booking-intro");
  const title = document.querySelector("#page-title");
  let appointments = [];
  let settings;
  let calendar;
  let sent;

  function showError(text = "", field = null) {
    if (field) field.closest("label").after(message);
    else if (text) submit.before(message);
    message.textContent = text;
    message.hidden = !text;
  }

  // Keep the correction beside the field, even on a repeated submit. Native
  // validation bubbles can cover the next input on small screens.
  form.addEventListener("invalid", (event) => {
    const field = event.target;
    if (!field.validity.customError || !field.closest(".patient")) return;
    event.preventDefault();
    showError(field.validationMessage, field);
    field.focus();
  }, true);

  function selectDate(value) {
    date.value = value;
    showError();
    refresh(true);
  }

  function visitTimePassed(day, preferredTime) {
    return Boolean(day && preferredTime && new Date(`${day}T${preferredTime}`) <= new Date());
  }

  function updateSchedule() {
    const firstCome = settings.bookingMode === "fcfs";
    const day = date.value;
    const slot = booking.availability(appointments, settings, day, time.value);
    const issue = !day ? "" : day < date.min ? "Please choose today or a future date."
      : booking.bookingIssue(slot) || (visitTimePassed(day, time.value) ? "Choose a later time or a future date." : "");
    date.setCustomValidity(issue && (!slot.remaining || day < date.min) ? issue : "");
    time.setCustomValidity(issue && slot.remaining && day >= date.min ? issue : "");
    availability.hidden = !day;
    availability.classList.toggle("error", Boolean(issue));
    availability.textContent = issue || (time.value ? "This time is available to request."
      : `${slot.remaining} ${slot.remaining === 1 ? "opening" : "openings"} on this date.`);
    const formatted = booking.formatDate(day, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    summary.textContent = formatted ? [formatted, booking.formatTime(time.value)].filter(Boolean).join(" · ")
      : firstCome ? "First come, first served" : "Your preferred visit";
    modeNote.textContent = issue ? "Choose another available slot."
      : firstCome ? "Check in at reception on arrival. Patients are seen in check-in order."
      : !day || !time.value ? "Choose a date and time for your request."
      : "Please wait for the clinic to confirm your visit.";
  }

  function refresh(followSelection = false) {
    date.min = booking.dateKey();
    try {
      appointments = booking.readAppointments();
      settings = booking.readSettings();
    } catch {
      settings = null;
      calendarContainer.hidden = true;
      availability.hidden = false;
      availability.classList.add("error");
      availability.textContent = "Availability could not be loaded. Please contact the clinic directly.";
      submit.disabled = nextDate.disabled = true;
      return;
    }
    const firstCome = settings.bookingMode === "fcfs";
    if (firstCome !== time.disabled) time.value = "";
    time.disabled = timeField.hidden = firstCome;
    time.required = !firstCome;
    form.classList.toggle("first-come", firstCome);
    if (intro) intro.textContent = firstCome
      ? "Choose a date for your visit. Once confirmed, your place in line depends on when you check in."
      : "Choose a date and time that work for you. Our team will contact you to confirm your visit.";
    nextDate.disabled = false;
    calendarContainer.hidden = false;
    submit.disabled = form.getAttribute("aria-busy") === "true";
    if (!calendar) {
      calendar = booking.mountCalendar(calendarContainer, {
        selectedDate: date.value,
        customerView: true,
        getDay: (day) => booking.availability(appointments, settings, day),
        onSelect: selectDate,
      });
    } else calendar(date.value, followSelection);
    updateSchedule();
  }

  nextDate.addEventListener("click", () => {
    // Skip full days and, when a time is already entered, conflicts at that time.
    const cursor = new Date();
    cursor.setHours(12, 0, 0, 0);
    if (visitTimePassed(booking.dateKey(cursor), time.value)) cursor.setDate(cursor.getDate() + 1);
    if (settings.dentists.some((dentist) => dentist.active)) {
      for (let offset = 0; offset <= appointments.length; offset++) {
        const day = booking.dateKey(cursor);
        if (!booking.bookingIssue(booking.availability(appointments, settings, day, time.value))) {
          selectDate(day);
          return;
        }
        cursor.setDate(cursor.getDate() + 1);
      }
    }
    availability.hidden = false;
    availability.classList.add("error");
    availability.textContent = "No dates are currently available. Please check back later.";
  });

  function syncReasons() {
    for (const option of reasonOptions) {
      option.setAttribute("aria-pressed", String(option.textContent === reason.value));
    }
  }
  for (const option of reasonOptions) {
    option.addEventListener("click", () => {
      reason.value = option.getAttribute("aria-pressed") === "true" ? "" : option.textContent;
      reason.setCustomValidity("");
      syncReasons();
      showError();
    });
  }
  form.addEventListener("input", (event) => {
    event.target.setCustomValidity("");
    showError();
    if (event.target === reason) syncReasons();
    if (event.target === date) refresh(true);
    if (event.target === time && settings) updateSchedule();
  });

  function showReceipt(request) {
    sent = request;
    form.querySelector(".schedule").hidden = form.querySelector(".patient").hidden = true;
    receipt.hidden = false;
    receipt.querySelector("#receipt-date").textContent = [booking.formatDate(request.date), booking.scheduleLabel(request)].join(" · ");
    receipt.querySelector("#receipt-reason").textContent = request.reason;
    receipt.querySelector("#receipt-help").textContent =
      "Your request is awaiting review. The clinic will contact you to confirm your visit and assigned dentist.";
    if (title) title.closest(".welcome").hidden = true;
    receipt.querySelector("h2").focus();
  }

  form.querySelector("#new-request").addEventListener("click", () => {
    sent = null;
    form.reset();
    syncReasons();
    if (title) title.closest(".welcome").hidden = false;
    receipt.hidden = true;
    form.querySelector(".schedule").hidden = form.querySelector(".patient").hidden = false;
    refresh(true);
    nextDate.focus();
  });
  form.querySelector("#receipt-status").addEventListener("click", () => {
    if (document.querySelector("#status-dialog")) {
      form.dispatchEvent(new CustomEvent("request-status", { detail: { name: sent.name, contact: sent.contact } }));
    } else location.href = "index.html#status";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sent || submit.disabled || !settings) return;
    if (date.value < booking.dateKey() || visitTimePassed(date.value, time.value)) {
      refresh(true);
      form.reportValidity();
      return;
    }
    const request = {
      id: globalThis.crypto?.randomUUID?.() || `request-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      name: form.elements.name.value.trim().replace(/\s+/g, " "),
      contact: contact.value.trim(),
      reason: reason.value.trim(),
      date: date.value,
      time: time.value,
      bookingMode: settings.bookingMode,
      done: false,
      notHere: false,
      requested: true,
      requestStatus: "pending",
      submittedAt: new Date().toISOString()
    };
    const invalid = booking.requestFieldIssue(request);
    if (invalid) {
      const field = form.elements[invalid.field];
      field.setCustomValidity(invalid.message);
      field.reportValidity();
      return;
    }
    form.setAttribute("aria-busy", "true");
    submit.disabled = true;
    submit.querySelector("span").textContent = "Sending…";
    let issue = "";
    try {
      await booking.updateAppointments((saved, currentSettings) => {
        issue = booking.requestIssue(saved, currentSettings, request);
        if (issue) throw new Error(issue);
        return [...saved, request];
      });
      form.reset();
      showReceipt(request);
    } catch {
      showError(issue || "We couldn’t save your request in this browser. Please contact the clinic directly.");
    } finally {
      form.removeAttribute("aria-busy");
      submit.querySelector("span").textContent = "Send appointment request";
      refresh();
    }
  });

  window.addEventListener("storage", (event) => {
    if ([booking.appointmentKey, booking.settingsKey, null].includes(event.key)) refresh();
  });
  booking.watchDay(form, (today) => {
    if (date.value && date.value < today) {
      date.value = "";
      showError("The day has changed. Choose a new visit date.");
    }
    refresh(true);
  });
  if (window.parent !== window && window.ResizeObserver) {
    const parentOrigin = location.protocol === "file:" ? "*" : location.origin;
    new ResizeObserver(() => {
      window.parent.postMessage({ type: "orilla-appointment-form-height", height: form.offsetHeight }, parentOrigin);
    }).observe(form);
  }
  syncReasons();
  refresh();
})();
