(() => {
  const appointmentKey = "orilla-dental-appointments-v1";
  const settingsKey = "orilla-dental-booking-settings-v1";
  const defaultDentist = { id: "raul-orilla", name: "Dr. Raul A. Orilla", active: true };

  function readAppointments(fallback = []) {
    const saved = localStorage.getItem(appointmentKey);
    if (saved === null) return fallback;
    const appointments = JSON.parse(saved);
    if (!Array.isArray(appointments)) throw new Error("Saved appointments must be a list.");
    return appointments.filter(Boolean);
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
      const updated = change(appointments, readSettings());
      localStorage.setItem(appointmentKey, JSON.stringify(updated));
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

  function arrivalLabel(appointment) {
    if (appointment?.bookingMode !== "fcfs" || appointment.requestStatus !== "confirmed" || appointment.done) return "";
    return appointment.notHere ? "Awaiting check-in" : "Checked in";
  }

  function mountCalendar(container, { selectedDate, minDate = "", getDay, onSelect }) {
    const today = dateKey();
    const monthFormat = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
    const dayFormat = { dateStyle: "full" };
    let currentMonth = monthOf(selectedDate || today);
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
        <span><i class="booking-dot" aria-hidden="true"></i> Has bookings</span>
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
      selectedDate = date;
      if (followSelection && date) currentMonth = monthOf(date);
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
        button.disabled = disabled;
        button.classList.toggle("has-bookings", booked > 0);
        button.classList.toggle("is-full", full);
        button.setAttribute("aria-pressed", String(key === selectedDate));
        if (key === today) button.setAttribute("aria-current", "date");
        const status = full ? ", fully booked" : booked ? ", has bookings" : "";
        button.setAttribute("aria-label", `${formatDate(key, dayFormat)}${status}`);
        if (day === 1) button.style.gridColumnStart = String(currentMonth.getDay() + 1);
        days.append(button);
        if (key === focusedDate) button.focus({ preventScroll: true });
      }
    }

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
    appointmentKey, settingsKey, readAppointments, readSettings, updateAppointments, updateSettings,
    availability, bookingIssue, dentistName, dateKey, formatDate, formatTime, scheduleLabel, arrivalLabel, mountCalendar,
  };
})();
