(() => {
  const installmentKey = "orilla-dental-loan-customers-v1";
  const recordTypes = { visit: "Completed visit", xray: "X-ray", note: "Note", document: "Document" };
  let connection;

  function openDatabase() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const request = indexedDB.open("orilla-dental-patient-records", 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          db.createObjectStore("profiles", { keyPath: "id" }).createIndex("links", "links", { multiEntry: true, unique: true });
          db.createObjectStore("records", { keyPath: "id" }).createIndex("patient", "patientId");
        };
        request.onsuccess = () => {
          request.result.onversionchange = () => {
            request.result.close();
            connection = null;
          };
          resolve(request.result);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error("Close other clinic tabs and reopen Patient Records."));
      }).catch((error) => { connection = null; throw error; });
    }
    return connection;
  }

  async function transaction(storeName, mode, action) {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = database.transaction(storeName, mode);
      const request = action(tx.objectStore(storeName), tx);
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(request?.error || tx.error || new Error("The record changed in another view."));
    });
  }

  function createId(prefix) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return `${prefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  }

  function identity(name, contact) {
    const normalizedName = String(name || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
    const phone = String(contact || "").replace(/\D/g, "");
    const normalizedPhone = phone.startsWith("63") && phone.length === 12 ? `0${phone.slice(2)}` : phone;
    return normalizedName && normalizedPhone ? `identity:${normalizedName}|${normalizedPhone}` : "";
  }

  function readInstallments() {
    const data = JSON.parse(localStorage.getItem(installmentKey) || "[]");
    return Array.isArray(data) ? data : [];
  }

  function collectSources() {
    const sources = [];
    for (const [kind, read] of [["appointment", () => window.clinicBooking.readAppointments()], ["installment", readInstallments]]) {
      try {
        for (const item of read()) {
          if (!item?.id || !item.name) continue;
          sources.push({ kind, item, key: `${kind}:${item.id}`, identity: identity(item.name, item.contact) });
        }
      } catch (error) { console.warn(`Could not read ${kind} history:`, error); }
    }
    return sources;
  }

  function createDirectory(profiles) {
    const entries = profiles.map((profile) => ({ ...profile, key: `patient:${profile.id}`, sources: [] }));
    const savedLinks = new Map(entries.flatMap((entry) => entry.links.map((link) => [link, entry])));
    const draftPatients = new Map();
    const byReference = new Map(entries.map((entry) => [entry.key, entry]));
    for (const source of collectSources()) {
      const draftKey = source.identity || source.key;
      let entry = savedLinks.get(source.key) || savedLinks.get(source.identity) || draftPatients.get(draftKey);
      if (!entry) {
        entry = { key: source.key, name: source.item.name, contact: source.item.contact || "", links: [], sources: [] };
        draftPatients.set(draftKey, entry);
        entries.push(entry);
      }
      entry.sources.push(source);
      byReference.set(source.key, entry);
    }
    entries.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
    return { entries, byReference };
  }

  function element(tag, value = "", className = "") {
    const item = document.createElement(tag);
    if (value) item.textContent = value;
    if (className) item.className = className;
    return item;
  }

  function button(text, className, action) {
    const item = element("button", text, className);
    item.type = "button";
    item.addEventListener("click", action);
    return item;
  }

  async function acceptAttachment(file) {
    if (!file || !file.size) return null;
    if (file.size > 25 * 1024 ** 2) throw new Error("Choose a file no larger than 25 MB.");
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const startsWith = (signature) => signature.every((byte, index) => bytes[index] === byte);
    const text = String.fromCharCode(...bytes);
    let type = "";
    if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) type = "image/png";
    else if (startsWith([255, 216, 255])) type = "image/jpeg";
    else if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") type = "image/webp";
    else if (text.startsWith("%PDF-")) type = "application/pdf";
    if (!type) throw new Error("Choose a valid JPG, PNG, WebP, or PDF file.");
    return { name: file.name, type, blob: file.slice(0, file.size, type) };
  }

  function mount() {
    const root = document.querySelector(".patients-main");
    if (!root) return;
    const booking = window.clinicBooking;
    const currency = new Intl.NumberFormat(undefined, { style: "currency", currency: "PHP" });
    const search = root.querySelector("#patient-search");
    const directory = root.querySelector("#patient-directory-list");
    const detail = root.querySelector("#patient-detail");
    const message = root.querySelector("#patients-message");
    const profileForm = document.querySelector("#patient-profile-form");
    const entryForm = document.querySelector("#patient-entry-form");
    const newPatient = root.querySelector("#new-patient");
    const urls = [];
    let entries = [];
    let selected = null;
    let editingProfile = null;
    let recordPatient = null;
    let detailVersion = 0;
    let refreshVersion = 0;

    const formatDate = (date) => booking.formatDate(date, { dateStyle: "medium" }) || "Date not recorded";

    function announce(text, error = false, target = message) {
      target.textContent = text;
      target.hidden = !text;
      target.classList.toggle("is-error", error);
    }

    function clearPreviews() {
      urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
    }
    root.addEventListener("clinic:page-leave", clearPreviews, { once: true });

    function updateReference(entry) {
      const [kind, ...id] = entry.key.split(":");
      const url = new URL(location.href);
      for (const key of ["patient", "appointment", "installment"]) url.searchParams.delete(key);
      url.searchParams.set(kind, id.join(":"));
      history.replaceState(history.state, "", url);
    }

    function renderDirectory() {
      const term = search.value.trim().toLocaleLowerCase();
      const results = entries.filter((entry) => `${entry.name} ${entry.contact || ""} ${entry.id || ""}`.toLocaleLowerCase().includes(term));
      directory.replaceChildren();
      if (!results.length) directory.append(element("p", term ? "No patients match this search." : "No patients added yet.", "workspace-empty"));
      results.forEach((entry) => {
        const row = button("", "patient-directory-item", () => {
          updateReference(entry);
          selected = entry;
          renderDirectory();
          renderDetails();
          if (matchMedia("(max-width: 800px)").matches) detail.scrollIntoView({ block: "start" });
        });
        row.setAttribute("aria-pressed", String(selected?.key === entry.key));
        row.append(element("strong", entry.name), element("span", [entry.id || "Profile pending", entry.contact].filter(Boolean).join(" · ")));
        directory.append(row);
      });
    }

    function section(title) {
      const item = element("section", "", "workspace-panel patient-section");
      item.append(element("h3", title));
      return item;
    }

    function historyRow(title, description, status = "") {
      const row = element("li", "", "patient-history-row");
      const copy = element("div");
      copy.append(element("strong", title), element("span", description));
      row.append(copy);
      if (status) row.append(element("span", status, "workspace-chip"));
      return row;
    }

    function openProfileForm(entry = null) {
      editingProfile = entry;
      profileForm.reset();
      profileForm.querySelector("h2").textContent = entry?.id ? "Edit patient profile" : "New patient profile";
      for (const field of ["name", "contact", "email", "birthDate", "notes"]) profileForm.elements[field].value = entry?.[field] || "";
      profileForm.elements.birthDate.max = booking.dateKey();
      announce("", false, profileForm.querySelector("[data-dialog-message]"));
      profileForm.closest("dialog").showModal();
      profileForm.elements.name.focus();
    }

    function openRecordForm(entry) {
      recordPatient = entry;
      entryForm.reset();
      entryForm.elements.date.value = booking.dateKey();
      announce("", false, entryForm.querySelector("[data-dialog-message]"));
      entryForm.closest("dialog").showModal();
      entryForm.elements.kind.focus();
    }

    function manualRecord(record) {
      const row = historyRow(record.title, [formatDate(record.date), record.clinician].filter(Boolean).join(" · "), recordTypes[record.kind]);
      if (record.notes) row.append(element("p", record.notes, "patient-note"));
      if (record.attachment) {
        const url = URL.createObjectURL(record.attachment.blob);
        urls.push(url);
        const link = element("a", record.attachment.name, "workspace-link");
        link.href = url;
        if (record.attachment.type.startsWith("image/")) {
          const image = element("img", "", "patient-image");
          image.src = url;
          image.alt = record.title;
          image.loading = "lazy";
          link.target = "_blank";
          link.rel = "noopener";
          link.append(image);
        } else link.download = record.attachment.name;
        row.append(link);
      }
      row.append(button("Remove record", "table-button is-danger", async () => {
        if (!window.confirm(`Remove “${record.title}” from this profile?`)) return;
        try {
          await transaction("records", "readwrite", (store) => store.delete(record.id));
          announce("Record removed.");
          renderDetails();
        } catch (error) { announce("The record could not be removed.", true); }
      }));
      return row;
    }

    async function renderDetails() {
      const version = ++detailVersion;
      clearPreviews();
      const entry = selected;
      detail.replaceChildren();
      if (!entry) {
        detail.append(element("p", "Select a patient to view their records.", "workspace-panel workspace-empty"));
        return;
      }
      const profile = element("section", "", "workspace-panel patient-profile");
      const heading = element("div", "", "workspace-heading-row");
      const title = element("div");
      title.append(element("h2", entry.name), element("p", entry.id ? `Patient ID ${entry.id}` : "Create a profile to assign a patient ID and save records.", "workspace-muted"));
      heading.append(title, button(entry.id ? "Edit profile" : "Create profile", "table-button", () => openProfileForm(entry)));
      if (entry.id) heading.append(button("Add record", "primary-btn", () => openRecordForm(entry)));
      profile.append(heading);
      const fields = element("dl", "", "patient-facts");
      for (const [label, value] of [["Phone", entry.contact], ["Email", entry.email], ["Date of birth", entry.birthDate ? formatDate(entry.birthDate) : ""]]) {
        if (!value) continue;
        const field = element("div");
        field.append(element("dt", label), element("dd", value));
        fields.append(field);
      }
      if (fields.childElementCount) profile.append(fields);
      if (entry.notes) profile.append(element("p", entry.notes, "patient-note"));
      detail.append(profile);

      let records = [];
      if (entry.id) {
        try { records = await transaction("records", "readonly", (store) => store.index("patient").getAll(entry.id)); }
        catch (error) { if (root.isConnected && version === detailVersion) announce("Saved patient records could not be opened.", true); }
      }
      if (!root.isConnected || version !== detailVersion) return;
      const visits = section("Visits and appointments");
      const attachments = section("X-rays, documents, and notes");
      const payments = section("Installments and payments");
      const visitRows = [];
      const files = element("ul", "", "patient-history");
      const paymentList = element("ul", "", "patient-history");
      records.sort((a, b) => b.date.localeCompare(a.date)).forEach((record) => {
        if (record.kind === "visit") visitRows.push({ date: record.date, row: manualRecord(record) });
        else files.append(manualRecord(record));
      });
      const links = new Set([...entry.links, ...entry.sources.flatMap((source) => [source.key, source.identity]), identity(entry.name, entry.contact)].filter(Boolean));
      let settings;
      try { settings = booking.readSettings(); } catch (error) { settings = { dentists: [] }; }
      for (const { item, kind } of [...entry.sources].sort((a, b) => String(b.item.date || "").localeCompare(String(a.item.date || "")))) {
        if (kind === "appointment") {
          const status = item.requested && item.requestStatus !== "confirmed" ? (item.requestStatus === "declined" ? "Declined" : "Pending")
            : item.done ? "Completed" : item.notHere ? "Not here" : "Scheduled";
          const info = [formatDate(item.date), booking.formatTime(item.time), item.dentistId ? booking.dentistName(settings, item.dentistId) : ""].filter(Boolean).join(" · ");
          visitRows.push({ date: item.date || "", row: historyRow(item.reason || "Appointment", info, status) });
        } else if (Number.isFinite(Number(item.amount)) && Number.isFinite(Number(item.paid))) {
          const balance = Math.max(0, Number(item.amount) - Number(item.paid));
          paymentList.append(historyRow(item.service || "Installment", `${formatDate(item.date)} · ${currency.format(Number(item.paid))} paid of ${currency.format(Number(item.amount))}`, balance > 0.005 ? `${currency.format(balance)} due` : "Paid in full"));
        }
      }
      const liveAppointmentIds = new Set(entry.sources.filter((source) => source.kind === "appointment").map((source) => source.item.id));
      const recoveredVisits = new Set();
      for (const log of window.clinicHistory?.read() || []) {
        if (![identity(log.patientName, log.contact), `appointment:${log.appointmentId}`, `installment:${log.loanId}`].some((key) => links.has(key))) continue;
        if (log.eventType === "payment" && Number.isFinite(Number(log.amount)) && Number(log.amount) !== 0) {
          paymentList.append(historyRow(log.action, `${formatDate(log.occurredAt.slice(0, 10))} · ${currency.format(Number(log.amount))}`));
        }
        if (log.action === "Appointment finished" && log.appointmentId && !liveAppointmentIds.has(log.appointmentId) && !recoveredVisits.has(log.appointmentId)) {
          recoveredVisits.add(log.appointmentId);
          const date = log.appointmentDate || log.occurredAt.slice(0, 10);
          visitRows.push({ date, row: historyRow(log.details || "Appointment", formatDate(date), "Completed") });
        }
      }
      const timeline = element("ul", "", "patient-history");
      visitRows.sort((a, b) => b.date.localeCompare(a.date)).forEach(({ row }) => timeline.append(row));
      visits.append(timeline.childElementCount ? timeline : element("p", "No visits or appointments recorded.", "workspace-muted"));
      attachments.append(files.childElementCount ? files : element("p", "No attachments or notes on file.", "workspace-muted"));
      payments.append(paymentList.childElementCount ? paymentList : element("p", "No installment activity recorded.", "workspace-muted"));
      detail.append(visits, attachments, payments);
    }

    async function refresh() {
      const version = ++refreshVersion;
      try {
        const profiles = await transaction("profiles", "readonly", (store) => store.getAll());
        if (!root.isConnected || version !== refreshVersion) return;
        const index = createDirectory(profiles);
        const params = new URLSearchParams(location.search);
        const reference = ["patient", "appointment", "installment"].find((key) => params.has(key));
        entries = index.entries;
        selected = reference ? index.byReference.get(`${reference}:${params.get(reference)}`) || null : null;
        if (reference && !selected) announce("This patient record is unavailable in this browser.", true);
        newPatient.disabled = false;
        renderDirectory();
        renderDetails();
      } catch (error) {
        if (root.isConnected) announce("Patient storage could not be opened in this browser.", true);
      }
    }

    for (const form of [profileForm, entryForm]) {
      form.querySelectorAll("[data-close-dialog]").forEach((item) => item.addEventListener("click", () => form.closest("dialog").close()));
    }
    newPatient.disabled = true;
    newPatient.addEventListener("click", () => openProfileForm());
    search.addEventListener("input", renderDirectory);

    profileForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const current = editingProfile;
      const fields = new FormData(profileForm);
      const profile = { id: current?.id || createId("PT"), updatedAt: new Date().toISOString() };
      for (const name of ["name", "contact", "email", "birthDate", "notes"]) profile[name] = String(fields.get(name)).trim();
      const errorMessage = profileForm.querySelector("[data-dialog-message]");
      if (!profile.name) return announce("Enter the patient’s name.", true, errorMessage);
      profile.links = [...new Set([...(current?.links || []), ...(current?.sources || []).flatMap((source) => [source.key, source.identity]), identity(profile.name, profile.contact)].filter(Boolean))];
      const submit = profileForm.querySelector("[type=submit]");
      submit.disabled = true;
      try {
        await transaction("profiles", "readwrite", (store, tx) => {
          if (!current?.id) return store.add(profile);
          const stored = store.get(profile.id);
          stored.onsuccess = () => {
            if (stored.result?.updatedAt === current.updatedAt) store.put(profile);
            else tx.abort();
          };
          return stored;
        });
        profileForm.closest("dialog").close();
        if (!root.isConnected) return;
        updateReference({ key: `patient:${profile.id}` });
        search.value = "";
        announce("Patient profile saved.");
        refresh();
      } catch (error) {
        announce(error.name === "ConstraintError" ? "A profile already owns one of these patient references. Search for the existing profile." : "The profile could not be saved. Reopen it if it was edited in another tab.", true, errorMessage);
      } finally { submit.disabled = false; }
    });

    entryForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const fields = new FormData(entryForm);
      const record = { id: createId("REC"), patientId: recordPatient.id };
      for (const name of ["kind", "title", "date", "clinician", "notes"]) record[name] = String(fields.get(name)).trim();
      const errorMessage = entryForm.querySelector("[data-dialog-message]");
      if (!record.title || !recordTypes[record.kind] || !booking.formatDate(record.date)) return announce("Enter a title and a valid date.", true, errorMessage);
      const submit = entryForm.querySelector("[type=submit]");
      submit.disabled = true;
      try {
        record.attachment = await acceptAttachment(fields.get("file"));
        if (record.kind === "xray" && !record.attachment) throw new Error("Choose an image or PDF for this X-ray record.");
        await transaction("records", "readwrite", (store) => store.add(record));
        entryForm.closest("dialog").close();
        if (!root.isConnected) return;
        announce("Patient record saved.");
        renderDetails();
      } catch (error) {
        announce(error.name === "QuotaExceededError" ? "This browser does not have enough storage for the attachment." : error.message || "The record could not be saved.", true, errorMessage);
      } finally { submit.disabled = false; }
    });

    window.addEventListener("storage", (event) => {
      if (root.isConnected && [installmentKey, booking.appointmentKey, booking.settingsKey, "orilla-dental-history-v1"].includes(event.key)) refresh();
    });
    refresh();
  }

  window.clinicPatients = { mount };
})();
