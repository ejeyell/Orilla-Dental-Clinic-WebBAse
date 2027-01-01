(() => {
  const appointmentKey = "orilla-dental-appointments-v1";
  const settingsKey = "orilla-dental-booking-settings-v1";
  const displayKey = "orilla-dental-waiting-room-v1";
  const attemptsKey = "orilla-dental-request-attempts-v1";
  const attemptWindow = 60_000;
  const attemptLimit = 5;
  const browserAttemptLimit = 10;
  const suspensionDuration = 5 * 60_000;
  const defaultDentist = { id: "raul-orilla", name: "Dr. Raul A. Orilla", active: true };

  function readAppointments(fallback = []) {
    const saved = localStorage.getItem(appointmentKey);
    if (saved === null) return fallback;
    const appointments = JSON.parse(saved);
    if (!Array.isArray(appointments)) throw new Error("Saved appointments must be a list.");
    const today = dateKey();
    return appointments.filter(Boolean).map((item) => {
      if (item.done || (item.requested && item.requestStatus !== "confirmed")) return item;
      // Earlier first-come check-ins stored their timestamp in the call ID.
      const legacy = !item.notHere && item.callId?.match(/-(\d{13})$/);
      const arrival = item.checkedInAt || (legacy && new Date(Number(legacy[1])).toISOString());
      if (arrival && !item.notHere && dateKey(new Date(arrival)) === item.date) {
        return { ...item, checkedInAt: arrival, notHere: false };
      }
      // Existing preferred-time bookings used to join the queue on approval.
      if (item.date >= today) return { ...item, notHere: true };
      return item;
    });
  }

  function readSettings() {
    const saved = JSON.parse(localStorage.getItem(settingsKey) || "{}");
    return {
      dentists: saved.dentists || [{ ...defaultDentist }],
      dailyLimit: saved.dailyLimit || 8,
      bookingMode: saved.bookingMode === "fcfs" ? "fcfs" : "preferred",
    };
  }

  function withScheduleLock(task) {
    return navigator.locks ? navigator.locks.request(appointmentKey, task) : Promise.resolve().then(task);
  }

  function updateAppointments(change, fallback) {
    return withScheduleLock(() => {
      const appointments = readAppointments(fallback);
      const settings = readSettings();
      // Staff actions can mutate a visit in place, including when reopening a request.
      const previous = window.clinicHistory?.recordVisitAssignments && new Map(appointments.map((item) => [item.id, item.dentistId]));
      const updated = change(appointments, settings);
      localStorage.setItem(appointmentKey, JSON.stringify(updated));
      if (previous) window.clinicHistory.recordVisitAssignments(previous, updated, settings);
      window.refreshPendingRequestBadges?.();
      return updated;
    });
  }

  function updateSettings(change) {
    return withScheduleLock(() => {
      const settings = readSettings();
      change(settings);
      localStorage.setItem(settingsKey, JSON.stringify(settings));
      return settings;
    });
  }

  function phoneNumber(contact) {
    const phone = String(contact || "").replace(/\D/g, "");
    return phone.startsWith("63") && phone.length === 12 ? `0${phone.slice(2)}` : phone;
  }

  function patientIdentity(name, contact) {
    const normalizedName = String(name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const phone = phoneNumber(contact);
    return normalizedName && phone ? `identity:${normalizedName}|${phone}` : "";
  }

  // Filter obvious junk without using a name dictionary. Staff still need to
  // check who made a request before confirming it.
  function requestNameIssue(value) {
    const name = String(value || "").normalize("NFKC").trim().replace(/\s+/gu, " ");
    const words = name.split(" ");
    const wordPattern = /^\p{L}[\p{L}\p{M}]*(?:['’‐‑-]\p{L}[\p{L}\p{M}]*)*\.?$/u;
    if (name.length > 100 || /\p{Default_Ignorable_Code_Point}/u.test(name) || !words.every((word) => wordPattern.test(word))) {
      return "Check your full name. Use letters, spaces, apostrophes or hyphens, with periods only after initials or abbreviations.";
    }
    // Fold accents for comparisons only. Keep the original spelling on the request.
    const parts = words.map((word) => word.toLowerCase().normalize("NFD").replace(/[^\p{L}]/gu, ""));
    const names = parts.filter((part) => !/^(jr|sr|ii|iii|iv|v)$/.test(part));
    const full = (part) => [...part].length >= 2;
    if (names.filter(full).length < 2 || !full(names[0]) || !full(names.at(-1))) {
      return "Enter both your first and last name with at least two letters each. You can include a middle initial.";
    }
    const placeholder = /^(?:test(?:er|ing)?|sample|example|dummy|fake(?:person)?|troll|spam|prank|anonymous|unknown|none|null|undefined|admin|user|patient|customer|firstname|lastname|fullname|name|noname|nobody)+$/;
    const junk = /^(?:asd|qwe|zxc|haha|hehe|lol|lmao|fuck|shit|gago|putangina)+$/;
    const sequences = ["abcdefghijklmnopqrstuvwxyz", "qwertyuiop", "asdfghjkl", "zxcvbnm"];
    const suspicious = (part) => {
      if (!full(part)) return false;
      if (placeholder.test(part) || junk.test(part) || /^(.)\1+$/u.test(part) || /(.)\1{3}/u.test(part)
        || /(.{2,4})\1{2}/u.test(part) || /[b-df-hj-np-tv-xz]{6}|^[b-df-hj-np-tv-xz]{5}$/.test(part)) return true;
      if (part.length < 3) return false;
      const reversed = [...part].reverse().join("");
      return sequences.some((row) => row.includes(part) || row.includes(reversed));
    };
    if (names.some(suspicious) || names.every((part) => part === names[0])
      || /^(?:not(?:a)?real(?:person)?|johndoe|janedoe|noone|blahblah|helloworld)$/.test(names.join(""))) {
      return "Please enter the patient’s actual first and last name. If the spelling is correct, contact the clinic to book.";
    }
    return "";
  }

  // Share these checks between both public forms and the final locked write.
  function requestFieldIssue({ name, contact, reason }) {
    const nameIssue = requestNameIssue(name);
    if (nameIssue) return { field: "name", message: nameIssue };
    const visit = String(reason || "").trim();
    const number = String(contact || "").trim();
    function filler(text) {
      const letters = text.toLowerCase().replace(/[^\p{L}]/gu, "");
      return [...letters].length < 2 || /^(.)\1+$/u.test(letters)
        || /^(?:asdf(?:ghjkl?)?|qwerty(?:uiop)?|test(?:ing)?|sample|dummy|troll|spam|abc(?:def)?|xyz|none)+$/.test(letters)
        || /(.)\1{4}/u.test(letters) || /^(.{2,4})\1{3,}$/u.test(letters);
    }
    const digits = phoneNumber(number);
    if (number.length > 30 || !/^\+?[\d ()-]+$/.test(number)
      || !/^\d{7,15}$/.test(digits) || (/^(?:09|639)/.test(digits) && !/^09\d{9}$/.test(digits))
      || /^([0-9])\1+$/.test(digits) || /^09(\d)\1{8}$/.test(digits)
      || "01234567890123456789".includes(digits) || "98765432109876543210".includes(digits)) {
      return { field: "contact", message: "Enter a valid phone number. For a Philippine mobile number, use 09XX XXX XXXX or +63 9XX XXX XXXX." };
    }
    if (visit.length > 100 || filler(visit) || /(?:^n\/?a$|https?:\/\/|www\.|[<>]|\p{Cc})/iu.test(visit)) {
      return { field: "reason", message: "Describe your reason for visiting in a few words or choose an option below. Leave out links." };
    }
    return null;
  }

  // Called inside updateAppointments' schedule lock, including on duplicate attempts.
  function requestIssue(saved, settings, request) {
    const invalid = requestFieldIssue(request);
    if (invalid) return invalid.message;
    const phone = phoneNumber(request.contact);
    const patient = patientIdentity(request.name, phone);
    if (!patient) return "Enter a name and phone number with digits.";
    if (request.bookingMode !== settings.bookingMode) {
      return "The clinic changed its booking options. Review the updated form and submit again.";
    }
    const now = Date.now();
    const attempts = JSON.parse(localStorage.getItem(attemptsKey) || "{}");
    for (const [key, state] of Object.entries(attempts)) {
      state.times = state.times.filter((time) => time > now - attemptWindow);
      if (!state.times.length && !(state.until > now)) delete attempts[key];
    }
    // Limit rapid submissions even if the sender keeps changing numbers.
    const browser = attempts.browser ??= { times: [] };
    const state = attempts[phone] ??= { times: [] };
    if (!(state.until > now) && !(browser.until > now)) {
      browser.times.push(now);
      if (browser.times.length > browserAttemptLimit) browser.until = now + suspensionDuration;
      state.times.push(now);
      if (state.times.length > attemptLimit) state.until = now + suspensionDuration;
      localStorage.setItem(attemptsKey, JSON.stringify(attempts));
    }
    if (browser.until > now) {
      return `Too many attempts. New requests in this browser are paused until ${new Date(browser.until).toLocaleTimeString()}. You can still check your request status.`;
    }
    if (state.until > now) {
      return `Too many attempts. Requests for this number are paused until ${new Date(state.until).toLocaleTimeString()}. You can still check your request status.`;
    }
    const duplicate = saved.some((item) => item.requested && item.requestStatus !== "declined"
      && item.date === request.date && (item.time || "") === request.time
      && patientIdentity(item.name, item.contact) === patient);
    if (duplicate) return "You already requested this slot. Check your request status on the booking page.";
    return bookingIssue(availability(saved, settings, request.date, request.time));
  }

  function availability(appointments, settings, date, time = "", excludeId = null) {
    const booked = appointments.filter((item) => item.id !== excludeId && item.date === date
      && (!item.requested || item.requestStatus === "confirmed"));
    const unassigned = booked.filter((item) => !item.dentistId);
    const open = settings.dentists.filter((dentist) => dentist.active).map((dentist) => {
      const assigned = booked.filter((item) => item.dentistId === dentist.id);
      return { dentist, remaining: Math.max(0, settings.dailyLimit - assigned.length), assigned };
    });
    const remaining = Math.max(0, open.reduce((total, entry) => total + entry.remaining, 0) - unassigned.length);
    let available = remaining ? open.filter((entry) => entry.remaining > 0) : [];
    if (time) {
      available = available.filter((entry) => !entry.assigned.some((item) => item.time === time));
      if (available.length <= unassigned.filter((item) => item.time === time).length) available = [];
    }
    return { booked: booked.length, remaining, dentists: available.map((entry) => entry.dentist) };
  }

  function bookingIssue(slot, dentistId) {
    if (!slot.remaining) return "This date is fully booked. Choose another date.";
    if (!slot.dentists.length) return "This time is fully booked. Choose another time.";
    if (dentistId && !slot.dentists.some((dentist) => dentist.id === dentistId)) {
      return "This dentist is unavailable. Choose another dentist or change the schedule.";
    }
    return "";
  }

  function dentistName(settings, id) {
    return settings.dentists.find((dentist) => dentist.id === id)?.name || "Unassigned";
  }

  function dateKey(date = new Date()) {
    return `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function formatDate(date, options = { dateStyle: "long" }) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return "";
    const parsed = new Date(`${date}T12:00:00`);
    return !Number.isNaN(parsed.getTime()) && dateKey(parsed) === date
      ? new Intl.DateTimeFormat(undefined, options).format(parsed) : "";
  }

  function formatTime(time) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time || "")) return "";
    return new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(new Date(`2000-01-01T${time}`));
  }

  // Use the mode saved on each request. A blank time on a legacy record does not imply walk-in service.
  function scheduleLabel(appointment) {
    return appointment.bookingMode === "fcfs" ? "First come, first served" : formatTime(appointment.time);
  }

  function arrivalTime(item) {
    const date = new Date(item.checkedInAt);
    return item.checkedInAt && dateKey(date) === item.date
      ? new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(date) : "";
  }

  function arrivalLabel(item) {
    if (item.done || (item.requested && item.requestStatus !== "confirmed")) return "";
    if (item.notHere) return item.date < dateKey() ? "Not here" : "Awaiting check-in";
    const time = arrivalTime(item);
    return time ? `Arrived ${time}` : "";
  }

  function watchDay(root, onChange) {
    let day = dateKey();
    let timer;
    function check() {
      clearTimeout(timer);
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(check, midnight - now + 50);
      if (day === dateKey(now)) return;
      day = dateKey(now);
      onChange(day);
    }
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    root.addEventListener("clinic:page-leave", () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    }, { once: true });
  }

  const callKey = (item) => item.callId || item.id;
  const clinician = (item) => item.dentistId || "";

  function dayQueue(items, date = dateKey()) {
    const active = items.filter((item) => item.date === date && !item.done && !item.notHere
      && (!item.requested || item.requestStatus === "confirmed"))
      .sort((a, b) => (a.checkedInAt || "").localeCompare(b.checkedInAt || ""));
    let state;
    try { state = JSON.parse(localStorage.getItem(displayKey) || "{}"); }
    catch { state = {}; }
    if (state?.date !== date || date !== dateKey()) state = {};
    const called = new Set(Array.isArray(state.calledIds) ? state.calledIds : []);
    const current = new Set(Array.isArray(state.currentIds) ? state.currentIds : [state.currentId]);
    const calling = active.filter((item) => current.has(callKey(item)));
    const waiting = active.filter((item) => !called.has(callKey(item)));
    const lines = new Map();
    const positions = new Map();
    for (const item of waiting) {
      const id = clinician(item);
      if (!lines.has(id)) lines.set(id, []);
      positions.set(item.id, lines.get(id).push(item));
    }
    return { active, waiting, calling, lines, positions, called };
  }

  // Serialize calling with check-ins and edits across reception tabs.
  function updateCalls(action, dentistId, date, expectedId) {
    return withScheduleLock(() => {
      if (date !== dateKey()) throw new Error("The day changed. Review today's queue.");
      const { active, waiting, calling, called } = dayQueue(readAppointments(), date);
      const matches = (item) => dentistId === null || clinician(item) === dentistId;
      const current = new Set(calling.map(callKey));
      if (action === "next") {
        const next = waiting.find(matches);
        if (!next || callKey(next) !== expectedId) throw new Error("The queue changed. Review the next patient.");
        for (const item of calling) if (clinician(item) === clinician(next)) current.delete(callKey(item));
        called.add(callKey(next));
        current.add(callKey(next));
      } else {
        for (const item of active.filter(matches)) {
          current.delete(callKey(item));
          if (action === "reset") called.delete(callKey(item));
        }
      }
      localStorage.setItem(displayKey, JSON.stringify({ date, currentIds: [...current], calledIds: [...called] }));
    });
  }

  function mountCalendar(container, { selectedDate, minDate = "", getDay, onSelect, customerView = false }) {
    const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
    const dayFormat = { dateStyle: "full" };
    let currentMonth = monthOf(selectedDate || dateKey());
    container.innerHTML = `
      <div class="booking-calendar-navigation">
        <button type="button" data-month="-1" aria-label="Previous month">‹</button>
        <strong class="booking-calendar-month" aria-live="polite"></strong>
        <button type="button" data-month="1" aria-label="Next month">›</button>
      </div>
      <div class="booking-calendar-weekdays" aria-hidden="true">
        <span>Sun</span><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span>
      </div>
      <div class="booking-calendar-days" role="group" aria-label="Days of the month"></div>
      <div class="booking-calendar-legend">
        <span><i class="booking-dot" aria-hidden="true"></i> ${customerView ? "Today" : "Has bookings"}</span>
        <span><i class="booking-dot is-full" aria-hidden="true"></i> Fully booked</span>
      </div>`;

    const title = container.querySelector(".booking-calendar-month");
    const days = container.querySelector(".booking-calendar-days");
    const previous = container.querySelector('[data-month="-1"]');
    const next = container.querySelector('[data-month="1"]');

    function monthOf(key) {
      return new Date(`${key.slice(0, 7)}-01T12:00:00`);
    }

    function render(date, followSelection = false) {
      const today = dateKey();
      if (customerView) minDate = today;
      selectedDate = date;
      if (followSelection && (date || customerView)) currentMonth = monthOf(date || today);
      const focusedDate = days.contains(document.activeElement) && document.activeElement.dataset.date;
      const endOfMonth = new Date(currentMonth);
      endOfMonth.setMonth(endOfMonth.getMonth() + 1, 0);
      const monthLength = endOfMonth.getDate();
      const monthTitle = monthFormat.format(currentMonth);
      if (title.textContent !== monthTitle) title.textContent = monthTitle;
      const monthKey = dateKey(currentMonth).slice(0, 7);
      previous.disabled = monthKey <= (minDate ? minDate.slice(0, 7) : "0001-01");
      next.disabled = monthKey >= "9999-12";
      days.replaceChildren();
      for (let day = 1; day <= monthLength; day += 1) {
        const date = new Date(currentMonth);
        date.setDate(day);
        const key = dateKey(date);
        const disabled = Boolean(minDate && key < minDate);
        const { booked, remaining } = disabled ? { booked: 0, remaining: 1 } : getDay(key);
        const full = !remaining;
        const button = document.createElement("button");
        button.type = "button";
        button.className = "booking-calendar-day";
        button.dataset.date = key;
        button.textContent = String(day);
        button.disabled = disabled || (customerView && full);
        button.tabIndex = -1;
        button.classList.toggle("has-bookings", !customerView && booked > 0);
        button.classList.toggle("is-full", full);
        button.setAttribute("aria-pressed", String(key === selectedDate));
        if (key === today) button.setAttribute("aria-current", "date");
        const status = full ? ", fully booked" : customerView && !disabled
          ? `, ${remaining} ${remaining === 1 ? "opening" : "openings"}` : booked ? ", has bookings" : "";
        button.setAttribute("aria-label", `${formatDate(key, dayFormat)}${status}`);
        if (day === 1) button.style.gridColumnStart = String(currentMonth.getDay() + 1);
        days.append(button);
      }
      const tabStop = Array.from(days.children).find((day) => !day.disabled && day.dataset.date === focusedDate)
        || days.querySelector('[aria-pressed="true"]:enabled') || days.querySelector("button:enabled");
      if (tabStop) tabStop.tabIndex = 0;
      if (focusedDate) (tabStop || next).focus({ preventScroll: true });
    }

    // Give each calendar one tab stop, even when the entire month is available.
    days.setAttribute("aria-label", "Days of the month. Use arrow keys to move and Enter to select.");
    days.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
      if (!step || !event.target.dataset.date) return;
      event.preventDefault();
      let index = Array.prototype.indexOf.call(days.children, event.target) + step;
      while (days.children[index]?.disabled) index += step;
      const destination = days.children[index];
      if (!destination) return;
      event.target.tabIndex = -1;
      destination.tabIndex = 0;
      destination.focus();
    });

    container.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (button?.dataset.month) {
        currentMonth.setMonth(currentMonth.getMonth() + Number(button.dataset.month));
        render(selectedDate);
      } else if (button?.dataset.date) {
        onSelect(button.dataset.date);
      }
    });

    render(selectedDate);
    return render;
  }

  window.clinicBooking = {
    displayKey, callKey, clinician, dayQueue, updateCalls, watchDay, arrivalTime,
    appointmentKey, settingsKey, readAppointments, readSettings, updateAppointments, updateSettings,
    requestIssue, requestFieldIssue, patientIdentity, phoneNumber,
    availability, bookingIssue, dentistName, dateKey, formatDate, formatTime, scheduleLabel, arrivalLabel, mountCalendar,
  };
})();
