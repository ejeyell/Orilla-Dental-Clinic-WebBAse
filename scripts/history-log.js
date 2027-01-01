(() => {
  const storageKey = "orilla-dental-history-v1";

  function read() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (!saved) return [];
      const entries = JSON.parse(saved);
      if (!Array.isArray(entries)) throw new TypeError("Saved clinic history must be a list.");
      return entries.filter((entry) =>
        entry &&
        typeof entry.id === "string" &&
        typeof entry.eventType === "string" &&
        typeof entry.action === "string" &&
        typeof entry.patientName === "string" &&
        typeof entry.occurredAt === "string"
      );
    } catch (error) {
      console.error("Could not load clinic history:", error);
      return null;
    }
  }

  function record(entry) {
    try {
      const entries = read();
      if (entries === null) throw new Error("Existing clinic history could not be read.");
      entries.unshift({
        ...entry,
        id: crypto.randomUUID(),
        occurredAt: new Date().toISOString(),
      });
      localStorage.setItem(storageKey, JSON.stringify(entries));
      return true;
    } catch (error) {
      console.error("Could not record clinic history:", error);
      window.clinicDialogs.notice("The information was saved, but the activity could not be added to History.");
      return false;
    }
  }

  // Store names as they appeared at the time, even if the roster changes.
  function assignment(from, to, scope, context) {
    const fromName = from?.name || "Unassigned";
    const toName = to?.name || "Unassigned";
    return {
      eventType: "assignment", category: "Clinician assignment", status: scope,
      action: !to?.id ? "Clinician cleared" : from?.id ? "Clinician reassigned" : "Clinician assigned",
      fromId: from?.id || "", toId: to?.id || "", fromName, toName,
      details: [`${fromName} → ${toName}`, context].filter(Boolean).join(" · "),
    };
  }

  function recordVisitAssignments(previous, visits, settings) {
    const dentist = (id) => id && (settings.dentists.find((item) => item.id === id) || { id, name: "Former clinician" });
    for (const visit of visits) {
      const before = previous.get(visit.id) || "";
      if (before === (visit.dentistId || "")) continue;
      const date = window.clinicBooking.formatDate(visit.date, { dateStyle: "medium" });
      record({
        ...assignment(dentist(before), dentist(visit.dentistId), "Appointment", [date, visit.reason].filter(Boolean).join(" · ")),
        patientName: visit.name, contact: visit.contact, appointmentId: visit.id, appointmentDate: visit.date,
      });
    }
  }

  window.clinicHistory = { read, record, assignment, recordVisitAssignments };
})();
