(() => {
  const installmentKey = "orilla-dental-loan-customers-v1";
  const changeKey = "orilla-dental-patient-charts-changed";
  const recordTypes = { visit: "Completed visit", xray: "Image attachment", note: "General note", document: "Document", procedure: "Procedure note", condition: "Condition update" };
  const conditions = new Map([
    ["unset", "Not charted"], ["healthy", "Healthy"], ["watch", "Watch"], ["decay", "Decay"],
    ["filled", "Filled"], ["crown", "Crown"], ["root", "Root canal"], ["missing", "Missing"],
  ]);
  const entryTypes = ["visit", "note", "document"];
  const allFileFormats = "image/png,image/jpeg,image/webp,application/pdf,.docx,.txt";
  // FDI numbers are arranged from the patient's right to the patient's left.
  const quadrants = [
    { name: "Upper right", permanent: "18 17 16 15 14 13 12 11", primary: "55 54 53 52 51" },
    { name: "Upper left", permanent: "21 22 23 24 25 26 27 28", primary: "61 62 63 64 65" },
    { name: "Lower right", permanent: "48 47 46 45 44 43 42 41", primary: "85 84 83 82 81" },
    { name: "Lower left", permanent: "31 32 33 34 35 36 37 38", primary: "71 72 73 74 75" },
  ];
  const teeth = new Map();
  for (const set of ["permanent", "primary"]) {
    const types = ["Central incisor", "Lateral incisor", "Canine"];
    if (set === "permanent") types.push("First premolar", "Second premolar");
    types.push("First molar", "Second molar", "Third molar");
    for (const { name, [set]: numbers } of quadrants) {
      for (const number of numbers.split(" ")) {
        const type = types[Number(number[1]) - 1];
        teeth.set(number, { set, name, type, label: `Tooth ${number} · ${name} · ${type}` });
      }
    }
  }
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
    const byReference = new Map([...savedLinks, ...entries.map((entry) => [entry.key, entry])]);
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

  // Earlier charts stored a single FDI number in record.tooth or appointmentTeeth[id].
  function toothNumbers(source) {
    const value = source?.teeth ?? source?.tooth ?? source;
    const numbers = Array.isArray(value) ? value : [value];
    return [...new Set(numbers.map(String).filter((number) => teeth.has(number)))];
  }

  function toothLabel(source) {
    const numbers = toothNumbers(source);
    if (!numbers.length) return "";
    return `${numbers.length === 1 ? "Tooth" : "Teeth"} ${numbers.join(", ")}`;
  }

  const pickerValues = new WeakMap();
  function pickedTeeth(form) {
    return [...(pickerValues.get(form.elements.tooth) || [])];
  }

  function fillToothPicker(select, initial, onUpdate) {
    if (!select.options.length) {
      select.add(new Option("Add one or more teeth", ""));
      for (const set of ["permanent", "primary"]) {
        const group = element("optgroup");
        group.label = set === "permanent" ? "Permanent teeth" : "Primary teeth";
        for (const [id, tooth] of teeth) {
          if (tooth.set === set) group.append(new Option(tooth.label, id));
        }
        select.append(group);
      }
    }
    const chosen = new Set(toothNumbers(initial));
    const choices = select.parentElement.querySelector(".tooth-choices");
    pickerValues.set(select, chosen);
    function render() {
      select.value = "";
      select.options[0].textContent = chosen.size ? "Add another tooth" : "Add one or more teeth";
      for (const option of select.options) option.disabled = chosen.has(option.value);
      choices.replaceChildren();
      for (const id of chosen) {
        const remove = button(`${id} ×`, "tooth-chip", () => {
          chosen.delete(id);
          render();
          select.focus();
        });
        remove.title = teeth.get(id).label;
        remove.setAttribute("aria-label", `Remove tooth ${id} from selection`);
        choices.append(remove);
      }
      if (chosen.size > 1) choices.append(button("Clear all", "tooth-clear", () => {
        chosen.clear();
        render();
        select.focus();
      }));
      onUpdate?.();
    }
    select.onchange = () => {
      if (teeth.has(select.value)) chosen.add(select.value);
      render();
    };
    render();
  }

  function toothDrawing(type, lower) {
    // Distinct crown and root outlines. The lower arch is reflected in CSS.
    const outlines = {
      incisor: "M10 34C12 24 13 3 18 3S24 24 26 34Q30 39 28 53Q27 57 18 57T8 53Q6 39 10 34Z",
      canine: "M10 34C15 16 14 3 19 2C23 2 23 20 27 34Q32 38 28 50L19 58Q17 59 15 57L7 49Q4 38 10 34Z",
      premolar: "M8 32C8 25 4 7 9 5C13 4 16 25 18 25C21 24 21 2 26 3C30 5 26 24 28 33C33 41 31 52 25 56Q21 59 17 55Q10 60 6 51Q2 40 8 32Z",
      molar: (lower
        ? "M5 32C6 20 1 5 6 4C11 2 14 25 18 26C23 24 25 2 30 4C35 6 29 24 31 33"
        : "M5 32C5 24 1 7 5 5C10 3 12 25 14 23C16 18 14 6 18 5C22 4 21 23 23 23C25 22 27 3 32 5C35 7 30 25 31 33")
        + "C36 40 34 53 29 55Q24 59 19 55Q14 59 8 56C2 54 0 40 5 32Z",
    };
    const shape = type.split(" ").pop().toLowerCase();
    const grooves = {
      incisor: "M10 35Q18 32 26 35M12 40L11 50M23 39L24 50",
      canine: "M9 35Q18 31 27 35M18 40V52",
      premolar: "M8 34Q18 31 28 34M10 50Q17 44 24 50M17 47V54",
      molar: "M5 34Q18 30 31 34M8 49Q13 45 19 49Q23 45 28 49M19 49V54",
    };
    return `<svg viewBox="0 0 36 60" aria-hidden="true" focusable="false">
      <path class="tooth-outline" d="${outlines[shape]}"/>
      <path class="tooth-groove" d="${grooves[shape]}"/>
    </svg>`;
  }

  function filesFor(record) {
    if (Array.isArray(record.attachments)) return record.attachments;
    return record.attachment ? [{ ...record.attachment, id: "original-file" }] : [];
  }

  function notifyChange() {
    try { localStorage.setItem(changeKey, createId("CHANGE")); }
    catch (error) { /* The record is already in IndexedDB. */ }
  }

  async function readActivity(events, patientId) {
    const [profiles, records] = await Promise.all([
      transaction("profiles", "readonly", (store) => store.getAll()),
      transaction("records", "readonly", (store) => patientId
        ? store.index("patient").getAll(patientId) : store.getAll()),
    ]);
    const patients = new Map(profiles.map((profile) => [profile.id, profile]));
    const { byReference } = createDirectory(profiles);
    const patient = patients.get(patientId);
    if (patientId && !patient) return { entries: [], patient: null };
    const entries = [];
    for (const event of events) {
      // Prefer explicit links over demographics, which can change after a visit.
      const owner = byReference.get(`appointment:${event.appointmentId}`)
        || byReference.get(`installment:${event.loanId}`)
        || byReference.get(identity(event.patientName, event.contact));
      const id = event.patientId || owner?.id;
      if (patientId && id !== patientId) continue;
      const linked = event.appointmentId && patients.get(id)?.appointmentTeeth?.[event.appointmentId];
      const numbers = event.eventType === "appointment" ? toothNumbers(linked) : [];
      entries.push({ ...event, patientId: id, teeth: numbers, details: [toothLabel(numbers), event.details].filter(Boolean).join(" · ") });
    }
    for (const record of records) {
      const patient = patients.get(record.patientId);
      const files = filesFor(record);
      const numbers = toothNumbers(record);
      const toothNote = record.kind === "note" && numbers.length;
      entries.push({
        eventType: "record",
        recordKind: toothNote ? "tooth-note" : record.kind,
        teeth: numbers,
        hasFiles: files.length > 0,
        action: record.title,
        category: toothNote ? "Tooth note" : recordTypes[record.kind] || "Chart entry",
        patientName: patient?.name || "Patient record",
        contact: patient?.contact || "",
        patientId: record.patientId,
        recordId: record.id,
        details: [toothLabel(numbers), record.clinician, record.notes, ...files.map((file) => file.name)].filter(Boolean).join(" · "),
        occurredAt: record.date,
        status: files.length ? `${files.length} ${files.length === 1 ? "file" : "files"} attached` : "Recorded",
      });
    }
    return { entries, patient };
  }

  async function saveProfile(profile, current) {
    await transaction("profiles", "readwrite", (store, tx) => {
      if (!current?.id) return store.add(profile);
      const stored = store.get(profile.id);
      stored.onsuccess = () => {
        if (stored.result && stored.result.updatedAt === current.updatedAt) store.put(profile);
        else tx.abort();
      };
      return stored;
    });
    notifyChange();
  }

  async function acceptAttachment(file) {
    if (!file.size) throw new Error(`“${file.name}” is empty.`);
    if (file.size > 25 * 1024 ** 2) throw new Error(`“${file.name}” exceeds the 25 MB limit.`);
    const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const startsWith = (signature) => signature.every((byte, index) => bytes[index] === byte);
    const text = String.fromCharCode(...bytes);
    let type = "";
    if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) type = "image/png";
    else if (startsWith([255, 216, 255])) type = "image/jpeg";
    else if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") type = "image/webp";
    else if (text.startsWith("%PDF-")) type = "application/pdf";
    else if (/\.docx$/i.test(file.name) && startsWith([80, 75, 3, 4])) {
      type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    } else if (/\.txt$/i.test(file.name) && !bytes.includes(0)) type = "text/plain";
    if (!type) throw new Error(`“${file.name}” is not a supported file type.`);
    return { id: createId("FILE"), name: file.name, type, blob: file.slice(0, file.size, type) };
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
    const procedureForm = document.querySelector("#procedure-note-form");
    const linkForm = document.querySelector("#tooth-link-form");
    const imageDialog = document.querySelector("#patient-image-dialog");
    const imagePreview = imageDialog.querySelector("img");
    const downloadPreview = imageDialog.querySelector("[download]");
    const fileInput = entryForm.elements.file;
    const fileSelection = entryForm.querySelector("#patient-file-selection");
    const fileNames = entryForm.querySelector("#patient-file-names");
    const newPatient = root.querySelector("#new-patient");
    const urls = [];
    let entries = [];
    let selected = null;
    let editingProfile = null;
    let recordPatient = null;
    let procedurePatient = null;
    let editingProcedure = null;
    let linkingRecord = null;
    let dentalPatientId = null;
    let dentition = "permanent";
    let selectedTooth = "";
    let detailVersion = 0;
    let refreshVersion = 0;
    let autoTitle = "";
    let openedRecord = new URLSearchParams(location.search).get("record");

    const formatDate = (date) => booking.formatDate(date, { dateStyle: "medium" }) || "Date not recorded";

    function announce(text, error = false, target = message) {
      target.textContent = text;
      target.hidden = !text;
      target.classList.toggle("is-error", error);
    }

    function clearPreviews() {
      if (imageDialog.open) imageDialog.close();
      urls.splice(0).forEach((url) => URL.revokeObjectURL(url));
    }
    root.addEventListener("clinic:page-leave", clearPreviews, { once: true });
    imageDialog.addEventListener("close", () => {
      imagePreview.removeAttribute("src");
      downloadPreview.removeAttribute("href");
    });

    function updateReference(entry) {
      const [kind, ...id] = entry.key.split(":");
      const url = new URL(location.href);
      for (const key of ["patient", "appointment", "installment", "record"]) url.searchParams.delete(key);
      openedRecord = null;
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
          announce("");
          updateReference(entry);
          selected = entry;
          directory.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
          row.setAttribute("aria-pressed", "true");
          renderDetails(true);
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
      editingProfile = entry ? { ...entry } : null;
      profileForm.reset();
      profileForm.querySelector("h2").textContent = entry?.id ? "Edit patient profile" : "New patient profile";
      for (const field of ["name", "contact", "email", "birthDate", "notes"]) profileForm.elements[field].value = entry?.[field] || "";
      profileForm.elements.birthDate.max = booking.dateKey();
      announce("", false, profileForm.querySelector("[data-dialog-message]"));
      profileForm.closest("dialog").showModal();
      profileForm.elements.name.focus();
    }

    function roster() {
      try { return booking.readSettings().dentists.filter((dentist) => dentist.active); }
      catch (error) { return []; }
    }

    function clinicianField(entry) {
      const field = element("label", "Assigned clinician", "patient-clinician");
      const select = element("select", "", "booking-select");
      select.id = "patient-clinician";
      select.setAttribute("aria-describedby", "clinician-help");
      const choices = roster();
      select.add(new Option("Unassigned", ""));
      choices.forEach(({ name, id }) => select.add(new Option(name, id)));
      if (entry.clinicianId && !choices.some(({ id }) => id === entry.clinicianId)) {
        const option = new Option(`${entry.clinicianName || "Clinician"} (inactive)`, entry.clinicianId);
        option.disabled = true;
        select.add(option);
      }
      select.value = entry.clinicianId || "";
      select.addEventListener("change", async () => {
        const clinician = roster().find(({ id }) => id === select.value);
        if (select.value && !clinician) {
          select.value = entry.clinicianId || "";
          return announce("That clinician is inactive. Refresh the chart to see the current roster.", true);
        }
        const { key, sources, ...profile } = entry;
        profile.clinicianId = clinician?.id || "";
        profile.clinicianName = clinician?.name || "";
        profile.updatedAt = new Date().toISOString();
        select.disabled = true;
        try {
          await saveProfile(profile, entry);
          Object.assign(entry, profile);
          if (select.isConnected) {
            hint.textContent = clinician ? "Saved for new notes and records." : "Assignment cleared.";
            hint.classList.add("is-saved");
          }
        } catch (error) {
          select.value = entry.clinicianId || "";
          if (select.isConnected) announce("Could not update this chart. Reopen the profile and try again.", true);
        } finally { select.disabled = false; }
      });
      const hint = element("small", select.selectedOptions[0]?.disabled
        ? "Choose an active clinician for new entries." : "Saves automatically for new notes and records.", "workspace-muted");
      hint.id = "clinician-help";
      hint.setAttribute("role", "status");
      field.append(select, hint);
      return field;
    }

    function setClinicianOptions(form, entry, record = null) {
      const { clinicianChoice: select, clinician: input } = form.elements;
      const choices = roster();
      const name = record ? record.clinician || "" : choices.find(({ id }) => id === entry.clinicianId)?.name || "";
      select.replaceChildren(new Option("Unassigned", ""));
      choices.forEach((dentist) => select.add(new Option(dentist.name, dentist.id)));
      select.add(new Option("Other clinician…", "custom"));
      select.value = choices.find((dentist) => dentist.name === name)?.id || (name ? "custom" : "");
      input.value = name;
      function update() {
        const custom = select.value === "custom";
        input.closest("label").hidden = !custom;
        input.required = custom;
        if (!custom) input.value = choices.find(({ id }) => id === select.value)?.name || "";
      }
      select.onchange = () => {
        input.value = "";
        update();
        if (input.required) input.focus();
      };
      update();
    }

    function updateFilePicker() {
      const kind = entryForm.elements.kind.value;
      const files = [...fileInput.files];
      fileInput.required = kind === "document";
      fileSelection.hidden = !files.length;
      fileSelection.querySelector("#patient-file-count").textContent = `${files.length} ${files.length === 1 ? "file" : "files"} selected`;
      fileNames.replaceChildren(...files.map((file) => element("li", file.name)));
      const title = entryForm.elements.title;
      if (!title.value || title.value === autoTitle) {
        autoTitle = files[0]?.name.replace(/\.[^.]+$/, "").slice(0, title.maxLength) || "";
        title.value = autoTitle;
      }
    }

    function openRecordForm(entry, kind = "visit", selection = []) {
      if (!entry.id) return;
      recordPatient = entry;
      entryForm.reset();
      setClinicianOptions(entryForm, entry);
      autoTitle = "";
      entryForm.elements.kind.value = kind;
      fillToothPicker(entryForm.elements.tooth, selection, updateNoteFields);
      entryForm.elements.date.value = booking.dateKey();
      updateFilePicker();
      announce("", false, entryForm.querySelector("[data-dialog-message]"));
      entryForm.closest("dialog").showModal();
      if (kind === "document") fileInput.focus();
      else if (pickedTeeth(entryForm).length) entryForm.elements[kind === "note" ? "notes" : "title"].focus();
      else entryForm.elements.kind.focus();
    }

    function updateNoteFields() {
      const { kind, notes, title } = entryForm.elements;
      const numbers = pickedTeeth(entryForm);
      const toothNote = kind.value === "note" && numbers.length;
      const heading = kind.value === "document" ? "Upload documents"
        : numbers.length ? (toothNote ? "Add note" : "Record procedure") : "Add a record";
      const selection = numbers.length > 3 ? `${numbers.length} teeth` : toothLabel(numbers);
      entryForm.querySelector("h2").textContent = [heading, selection].filter(Boolean).join(" · ");
      notes.required = Boolean(toothNote);
      title.placeholder = toothNote ? "Optional title" : "";
      kind.querySelector('[value="note"]').textContent = numbers.length ? "Tooth note" : "General note";
    }

    function openProcedureForm(entry, record = null, selection = []) {
      if (!entry.id) return;
      procedurePatient = entry.id;
      editingProcedure = record;
      procedureForm.reset();
      procedureForm.querySelector("h2").textContent = record ? "Edit procedure note" : "Add procedure note";
      for (const field of ["title", "notes"]) procedureForm.elements[field].value = record?.[field] || "";
      setClinicianOptions(procedureForm, entry, record);
      fillToothPicker(procedureForm.elements.tooth, record || selection);
      procedureForm.elements.date.value = record?.date || booking.dateKey();
      announce("", false, procedureForm.querySelector("[data-dialog-message]"));
      procedureForm.closest("dialog").showModal();
      procedureForm.elements.title.focus();
    }

    async function removeFile(record, file) {
      const approved = await window.clinicDialogs.confirm({
        title: "Remove file?", message: `Remove “${file.name}” from this chart entry.`, accept: "Remove file", danger: true,
      });
      if (!approved) return;
      try {
        await transaction("records", "readwrite", (store) => {
          const request = store.get(record.id);
          request.onsuccess = () => {
            if (!request.result) return;
            const updated = { ...request.result, attachments: filesFor(request.result).filter((item) => item.id !== file.id) };
            delete updated.attachment;
            store.put(updated);
          };
          return request;
        });
        notifyChange();
        announce("File removed from the chart.");
        renderDetails();
      } catch (error) { announce("The file could not be removed.", true); }
    }

    function fileCard(record, file) {
      const card = element("li", "", "patient-file-card");
      const url = URL.createObjectURL(file.blob);
      urls.push(url);
      const image = file.type.startsWith("image/");
      card.append(element("strong", file.name));
      if (image) {
        const thumbnail = element("img", "", "patient-image");
        thumbnail.src = url;
        thumbnail.alt = "";
        thumbnail.loading = "lazy";
        const preview = button("", "patient-file-preview", () => {
          imageDialog.querySelector("h2").textContent = file.name;
          imagePreview.src = url;
          imagePreview.alt = record.title;
          downloadPreview.href = url;
          downloadPreview.download = file.name;
          imageDialog.showModal();
        });
        preview.setAttribute("aria-label", `Preview ${file.name}`);
        preview.append(thumbnail, element("span", "Preview image"));
        card.append(preview);
      }
      const download = element("a", "Download", "table-button");
      download.href = url;
      download.download = file.name;
      download.setAttribute("aria-label", `Download ${file.name}`);
      const remove = button("Remove file", "table-button dialog-trigger is-danger", () => removeFile(record, file));
      remove.setAttribute("aria-label", `Remove ${file.name}`);
      const actions = element("div", "", "patient-file-actions");
      actions.append(download, remove);
      card.append(actions);
      return card;
    }

    function manualRecord(record, showFiles = true, allowRemoveRecord = true, revealFiles) {
      const category = record.kind === "note" && toothNumbers(record).length ? "Tooth note" : recordTypes[record.kind];
      const row = historyRow(record.title, [toothLabel(record), formatDate(record.date), record.clinician].filter(Boolean).join(" · "), record.title === category ? "" : category);
      row.dataset.recordId = record.id;
      row.tabIndex = -1;
      if (record.notes) row.append(element("p", record.notes, "patient-note"));
      const files = filesFor(record);
      if (files.length && showFiles) {
        const list = element("ul", "", "patient-file-grid");
        files.forEach((file) => list.append(fileCard(record, file)));
        row.append(list);
      } else if (files.length) {
        row.append(button(`${files.length} attached ${files.length === 1 ? "file" : "files"}`, "table-button", () => {
          const filesSection = detail.querySelector("#patient-files");
          revealFiles(record.id);
          const target = [...filesSection.querySelectorAll("[data-record-id]")].find((item) => item.dataset.recordId === record.id);
          target?.scrollIntoView({ block: "start" });
          target?.focus({ preventScroll: true });
        }));
      }
      if (allowRemoveRecord) row.append(linkToothButton(record), removeRecordButton(record));
      return row;
    }

    function linkToothButton(record) {
      const linked = toothNumbers(record).length > 0;
      const link = button(linked ? "Change teeth" : "Link teeth", "table-button dialog-trigger tooth-link", () => {
        if (!selected?.id) return;
        linkingRecord = { record, profile: { ...selected } };
        linkForm.querySelector("h2").textContent = linked ? "Change linked teeth" : "Link teeth";
        linkForm.querySelector("#tooth-link-description").textContent = [selected.name, record.title, formatDate(record.date)].join(" · ");
        fillToothPicker(linkForm.elements.tooth, record, () => {
          const submit = linkForm.querySelector("[type=submit]");
          const empty = !pickedTeeth(linkForm).length;
          submit.disabled = !linked && empty;
          submit.textContent = linked && empty ? "Remove links" : "Save links";
        });
        announce("", false, linkForm.querySelector("[data-dialog-message]"));
        linkForm.closest("dialog").showModal();
        linkForm.elements.tooth.focus();
      });
      link.setAttribute("aria-label", `${link.textContent} for ${record.title}`);
      return link;
    }

    function removeRecordButton(record) {
      const isProcedure = record.kind === "procedure";
      return button(isProcedure ? "Remove note" : "Remove record", "table-button dialog-trigger is-danger", async () => {
        const scope = toothNumbers(record).length > 1 ? toothLabel(record).toLowerCase() : "this chart";
        if (!await window.clinicDialogs.confirm({
          title: isProcedure ? "Remove procedure note?" : "Remove chart entry?",
          message: `Remove “${record.title}”${isProcedure ? "" : " and its attached files"} from ${scope}?`,
          accept: isProcedure ? "Remove note" : "Remove record",
          danger: true,
        })) return;
        try {
          await transaction("records", "readwrite", (store) => store.delete(record.id));
          notifyChange();
          announce(isProcedure ? "Procedure note removed." : "Record removed.");
          renderDetails();
        } catch (error) { announce("The record could not be removed.", true); }
      });
    }

    // Deep links reveal the selected record without loading every older file preview.
    function showPreview(panel, list, items, render, size = 3) {
      const remaining = items.slice();
      const more = button("", "table-button chart-more", () => {
        const next = appendBatch();
        next.tabIndex = -1;
        next.focus();
      });
      function updateCount() {
        more.hidden = !remaining.length;
        more.textContent = `Show more (${remaining.length} remaining)`;
      }
      function appendBatch() {
        const rows = remaining.splice(0, size).map((item) => render(item));
        list.append(...rows);
        updateCount();
        return rows[0];
      }
      function reveal(id) {
        const index = remaining.findIndex((item) => item.id === id);
        if (index < 0) return;
        const [item] = remaining.splice(index, 1);
        const row = render(item);
        row.classList.add("linked-record");
        list.prepend(row);
        updateCount();
      }
      panel.append(list, more);
      appendBatch();
      if (openedRecord) reveal(openedRecord);
      return reveal;
    }

    function conditionEditor(entry, number, previous) {
      const editor = element("div", "", "condition-editor");
      const label = element("label", "Tooth condition");
      const select = element("select", "", "booking-select");
      select.id = "tooth-condition";
      const current = previous?.condition || "unset";
      for (const [key, name] of conditions) select.add(new Option(name, key));
      select.value = current;
      label.append(select);
      const swatch = element("span", "", "condition-swatch");
      swatch.setAttribute("aria-hidden", "true");
      const status = element("p", "", "booking-feedback is-error");
      status.setAttribute("role", "alert");
      status.hidden = true;
      const save = button("Save condition", "table-button is-primary", async () => {
        const value = select.value;
        if (value === current || !conditions.has(value)) return;
        save.disabled = select.disabled = true;
        const update = {
          id: createId("REC"), patientId: entry.id, teeth: [number], kind: "condition",
          date: booking.dateKey(), updatedAt: new Date().toISOString(), condition: value,
          title: value === "unset" ? "Condition cleared" : `Marked as ${conditions.get(value)}`,
          notes: previous ? `Previously ${conditions.get(current).toLowerCase()}` : "",
        };
        try {
          await transaction("records", "readwrite", (store, tx) => {
            const stored = store.index("patient").getAll(entry.id);
            stored.onsuccess = () => {
              const latest = stored.result.filter((item) => item.kind === "condition" && toothNumbers(item).includes(number))
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
              if (latest?.id !== previous?.id) return tx.abort();
              store.add(update);
            };
            return stored;
          });
          notifyChange();
          if (editor.isConnected) renderDetails(false, number);
          else if (root.isConnected && selected?.id === entry.id) renderDetails();
        } catch (error) {
          select.disabled = save.disabled = false;
          announce("The condition could not be saved. Reopen the chart and check for changes.", true, status);
        }
      });
      function preview() {
        swatch.dataset.condition = select.value;
        save.disabled = select.value === current;
      }
      select.addEventListener("change", preview);
      preview();
      editor.append(swatch, label, save, status);
      return editor;
    }

    function dentalChart(entry, records, focusTooth) {
      const panel = element("section", "", "workspace-panel patient-section dental-chart");
      panel.setAttribute("aria-labelledby", "dental-title");
      const header = element("div", "", "workspace-heading-row");
      const title = element("h3", "Dental chart");
      title.id = "dental-title";
      const switcher = element("div", "", "dentition-switch");
      switcher.setAttribute("role", "group");
      switcher.setAttribute("aria-label", "Teeth to display");
      const diagram = element("div", "", "dental-diagram");
      diagram.setAttribute("role", "toolbar");
      diagram.setAttribute("aria-label", "Choose a tooth with the arrow keys, then press Enter");
      diagram.addEventListener("keydown", (event) => {
        const current = event.target.closest("[data-tooth]");
        if (!current || event.altKey || event.ctrlKey || event.metaKey) return;
        const controls = [...diagram.querySelectorAll("[data-tooth]")];
        const index = controls.indexOf(current);
        const half = controls.length / 2;
        const moves = {
          ArrowLeft: index - 1, ArrowRight: index + 1,
          ArrowUp: index - half, ArrowDown: index + half,
          Home: 0, End: controls.length - 1,
        };
        if (!Object.hasOwn(moves, event.key)) return;
        event.preventDefault();
        current.tabIndex = -1;
        const next = controls[(moves[event.key] + controls.length) % controls.length];
        next.tabIndex = 0;
        next.focus();
      });
      const legend = element("div", "", "dental-legend");
      const history = element("section", "", "tooth-detail");
      history.id = "tooth-detail";
      history.tabIndex = -1;
      history.setAttribute("aria-labelledby", "tooth-heading");
      const byTooth = new Map();
      const currentConditions = new Map();
      const selection = new Set();
      let selecting = false;
      for (const record of records) {
        for (const number of toothNumbers(record)) {
          if (!byTooth.has(number)) byTooth.set(number, []);
          byTooth.get(number).push(record);
          if (record.kind === "condition" && record.updatedAt > (currentConditions.get(number)?.updatedAt || "")) {
            currentConditions.set(number, record);
          }
        }
      }
      if (dentalPatientId !== entry.id) {
        dentalPatientId = entry.id;
        selectedTooth = "";
        const numbers = [...byTooth.keys()];
        dentition = numbers.length && numbers.every((id) => teeth.get(id).set === "primary") ? "primary" : "permanent";
      }
      const requested = focusTooth || toothNumbers(records.find((record) => record.id === openedRecord))[0];
      if (teeth.has(requested)) {
        selectedTooth = requested;
        dentition = teeth.get(requested).set;
      }

      const guidance = element("p", "", "workspace-muted");
      const multiple = button("Select multiple", "table-button select-multiple", () => {
        selecting = !selecting;
        selection.clear();
        if (selecting && selectedTooth) selection.add(selectedTooth);
        multiple.textContent = selecting ? "Exit selection" : "Select multiple";
        multiple.setAttribute("aria-pressed", String(selecting));
        draw();
      });
      multiple.setAttribute("aria-pressed", "false");
      const selectionBar = element("div", "", "tooth-selection");
      const selectedNumbers = element("strong");
      selectedNumbers.setAttribute("role", "status");
      const selectionActions = element("div", "", "tooth-actions");
      const clear = button("Clear", "table-button", () => {
        selection.clear();
        updateSelection();
        diagram.querySelector('[tabindex="0"]').focus();
      });
      const addNote = button("Procedure note", "secondary-btn", () => openProcedureForm(entry, null, [...selection]));
      const addVisit = button("Record procedure", "primary-btn", () => openRecordForm(entry, "visit", [...selection]));
      selectionActions.append(clear, addNote, addVisit);
      selectionBar.append(selectedNumbers, selectionActions);

      function updateSelection() {
        selectedNumbers.textContent = selection.size ? toothLabel([...selection]) : "No teeth selected";
        clear.disabled = addNote.disabled = addVisit.disabled = !selection.size;
        diagram.querySelectorAll("[data-tooth]").forEach((control) => {
          control.setAttribute("aria-pressed", String(selection.has(control.dataset.tooth)));
        });
      }

      function chooseTooth(number, control) {
        if (!selecting) return showTooth(number, true);
        if (selection.has(number)) selection.delete(number);
        else selection.add(number);
        diagram.querySelector('[tabindex="0"]').tabIndex = -1;
        control.tabIndex = 0;
        updateSelection();
      }

      function showTooth(number, reveal = false) {
        selectedTooth = number;
        const tooth = teeth.get(number);
        diagram.querySelectorAll("[data-tooth]").forEach((control, index) => {
          control.setAttribute("aria-pressed", String(control.dataset.tooth === number));
          control.tabIndex = (number ? control.dataset.tooth === number : index === 0) ? 0 : -1;
        });
        history.replaceChildren();
        history.hidden = !tooth;
        if (!tooth) return;
        const heading = element("div", "", "workspace-heading-row");
        const name = element("div");
        const label = element("h4", toothLabel(number));
        label.id = "tooth-heading";
        name.append(label, element("p", `${tooth.name} · ${tooth.type}`, "workspace-muted"));
        const actions = element("div", "", "tooth-actions");
        actions.append(
          button("Add note", "primary-btn dialog-trigger add-tooth-note", () => openRecordForm(entry, "note", number)),
          button("Record procedure", "secondary-btn dialog-trigger record-treatment", () => openRecordForm(entry, "visit", number)),
        );
        heading.append(name, actions);
        history.append(heading, conditionEditor(entry, number, currentConditions.get(number)));
        const items = byTooth.get(number) || [];
        if (!items.length) history.append(element("p", "No procedures or notes linked to this tooth yet.", "workspace-muted"));
        else {
          history.append(element("h5", `Tooth history (${items.length})`));
          showPreview(history, element("ul", "", "patient-history"), items, (record) => {
            const category = record.kind === "note" ? "Tooth note" : record.kind === "visit" ? "Completed procedure" : recordTypes[record.kind];
            const related = toothNumbers(record);
            const row = historyRow(record.title, [formatDate(record.date), record.clinician,
              related.length > 1 ? toothLabel(related) : ""].filter(Boolean).join(" · "), record.title === category ? "" : category);
            if (record.notes) row.append(element("p", record.notes, "patient-note"));
            if (record.kind === "condition") {
              row.dataset.recordId = record.id;
              row.tabIndex = -1;
            } else if (record.appointmentId) row.append(linkToothButton(record));
            else row.append(button("View entry", "table-button", () => {
              openedRecord = record.id;
              renderDetails();
            }));
            return row;
          });
        }
        history.append(button("Back to teeth", "table-button back-to-teeth", () => {
          const active = diagram.querySelector('[aria-pressed="true"]');
          diagram.querySelector('[tabindex="0"]').tabIndex = -1;
          active.tabIndex = 0;
          active.focus({ preventScroll: true });
          active.scrollIntoView({ block: "center" });
        }));
        if (reveal) {
          history.focus({ preventScroll: true });
          heading.scrollIntoView({ block: "nearest" });
        }
      }

      function draw() {
        guidance.textContent = selecting ? "Choose teeth on either chart for one shared procedure. Select a tooth again to remove it."
          : "Select a tooth to set its condition, review procedures or add a note.";
        selectionBar.hidden = !selecting;
        switcher.querySelectorAll("button").forEach((tab) => tab.setAttribute("aria-pressed", String(tab.dataset.set === dentition)));
        diagram.replaceChildren();
        diagram.dataset.set = dentition;
        for (const quadrant of quadrants) {
          const group = element("div", "", "dental-quadrant");
          group.setAttribute("role", "group");
          group.setAttribute("aria-label", quadrant.name);
          group.append(element("span", quadrant.name, "quadrant-name"));
          for (const number of quadrant[dentition].split(" ")) {
            const tooth = teeth.get(number);
            const count = byTooth.get(number)?.length || 0;
            const control = button("", "tooth-button", () => chooseTooth(number, control));
            control.dataset.tooth = number;
            const condition = currentConditions.get(number)?.condition || "unset";
            const conditionName = conditions.get(condition);
            control.dataset.condition = condition;
            control.title = `${tooth.label} · ${conditionName}`;
            if (!selecting) control.setAttribute("aria-controls", history.id);
            control.setAttribute("aria-label", `${control.title}, ${count} ${count === 1 ? "entry" : "entries"}`);
            control.classList.toggle("has-records", byTooth.get(number)?.some((item) => item.kind !== "condition") || false);
            control.innerHTML = toothDrawing(tooth.type, tooth.name.startsWith("Lower"));
            control.append(element("span", number));
            if (condition !== "unset") control.append(element("span", conditionName[0], "condition-code"));
            group.append(control);
          }
          diagram.append(group);
        }
        if (selecting) {
          history.hidden = true;
          diagram.querySelectorAll(".tooth-button").forEach((item, index) => item.tabIndex = index === 0 ? 0 : -1);
          updateSelection();
        } else showTooth(selectedTooth);
      }

      for (const set of ["permanent", "primary"]) {
        const tab = button(set === "permanent" ? "Permanent" : "Primary", "", () => {
          if (dentition === set) return;
          dentition = set;
          selectedTooth = "";
          draw();
        });
        tab.dataset.set = set;
        if ([...byTooth.keys()].some((key) => teeth.get(key).set === set)) tab.classList.add("has-records");
        switcher.append(tab);
      }
      const chartTools = element("div", "", "tooth-actions");
      chartTools.append(multiple, switcher);
      header.append(title, chartTools);
      legend.append(element("span", "FDI numbering · Patient’s right and left"),
        element("span", "Linked records", "has-records"));
      const key = element("ul", "", "condition-key");
      key.setAttribute("aria-label", "Tooth condition colors");
      for (const [code, name] of conditions) {
        const item = element("li");
        item.dataset.condition = code;
        const swatch = element("span", code === "unset" ? "–" : name[0], "condition-swatch");
        swatch.setAttribute("aria-hidden", "true");
        item.append(swatch, name);
        key.append(item);
      }
      panel.append(header, guidance, diagram, legend, selectionBar, key, history);
      draw();
      return panel;
    }

    function procedureSection(entry, records) {
      const panel = element("section", "", "workspace-panel patient-section procedure-notes-section");
      panel.setAttribute("aria-labelledby", "procedure-notes-title");
      const header = element("div", "", "workspace-heading-row procedure-notes-header");
      const title = element("h3", "Procedure notes");
      title.id = "procedure-notes-title";
      header.append(title, button("Add procedure note", "primary-btn dialog-trigger", () => openProcedureForm(entry)));
      panel.append(header);
      if (!records.length) {
        panel.append(element("p", "Add the procedure and instructions the doctor should see before the visit.", "workspace-muted"));
        return panel;
      }

      const list = element("ul", "", "procedure-note-list");
      showPreview(panel, list, records, (record) => {
        const item = element("li", "", "procedure-note-card");
        item.dataset.recordId = record.id;
        item.tabIndex = -1;
        const meta = [toothLabel(record), formatDate(record.date), record.clinician].filter(Boolean).join(" · ");
        const actions = element("div", "", "procedure-note-actions");
        const edit = button("Edit note", "table-button dialog-trigger", () => openProcedureForm(entry, record));
        edit.setAttribute("aria-label", `Edit procedure note for ${record.title}`);
        actions.append(edit, removeRecordButton(record));
        item.append(element("h4", record.title), element("p", meta, "procedure-note-meta"),
          element("p", record.notes, "procedure-instructions"), actions);
        return item;
      }, 2);
      return panel;
    }

    function renderSnapshot(entry, visitRows, nextDate, balance, totalFiles) {
      const snapshot = element("section", "", "patient-snapshot");
      snapshot.id = "patient-snapshot";
      snapshot.setAttribute("aria-label", "Chart summary");
      const heading = element("div", "", "workspace-heading-row");
      heading.append(element("h3", "Chart summary"));
      if (entry.id) {
        const historyLink = element("a", "View history", "table-button is-primary chart-history-link");
        historyLink.href = `history.html?patient=${encodeURIComponent(entry.id)}`;
        historyLink.dataset.adminRoute = "";
        heading.append(historyLink);
      }
      const fields = element("dl", "", "chart-summary-list");
      const latest = visitRows.find((visit) => visit.completed)?.date;
      for (const [label, value] of [
        ["Last completed visit", latest ? formatDate(latest) : "None yet"],
        ["Next appointment", nextDate ? formatDate(nextDate) : "None scheduled"],
        ["Balance due", currency.format(balance)],
        ...(totalFiles == null ? [] : [["Attached files", String(totalFiles)]]),
      ]) {
        const row = element("div");
        row.append(element("dt", label), element("dd", value));
        fields.append(row);
      }
      snapshot.append(heading, fields);
      return snapshot;
    }

    async function renderDetails(scrollToChart = false, focusTooth = "") {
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
      const actions = element("div", "", "profile-actions");
      actions.append(button(entry.id ? "Edit profile" : "Create profile",
        entry.id ? "table-button dialog-trigger" : "primary-btn dialog-trigger", () => openProfileForm(entry)));
      if (entry.id) actions.append(button("Add record", "secondary-btn dialog-trigger", () => openRecordForm(entry)));
      heading.append(title, actions);
      profile.append(heading);
      const info = element("div", "", "patient-profile-info");
      const fields = element("dl", "", "patient-facts");
      for (const [label, value] of [["Phone", entry.contact], ["Email", entry.email], ["Date of birth", entry.birthDate ? formatDate(entry.birthDate) : ""]]) {
        if (!value) continue;
        const field = element("div");
        field.append(element("dt", label), element("dd", value));
        fields.append(field);
      }
      if (fields.childElementCount) info.append(fields);
      if (entry.id) info.append(clinicianField(entry));
      if (info.childElementCount) profile.append(info);
      detail.append(profile);

      let records = [];
      if (entry.id) {
        try { records = await transaction("records", "readonly", (store) => store.index("patient").getAll(entry.id)); }
        catch (error) { if (root.isConnected && version === detailVersion) announce("Saved patient records could not be opened.", true); }
      }
      if (!root.isConnected || version !== detailVersion) return;
      const visits = section("Visits and appointments");
      const attachments = section("Files and notes");
      attachments.id = "patient-files";
      attachments.classList.add("patient-files-section");
      const uploadDocuments = button("Upload documents", "secondary-btn dialog-trigger patient-upload-button", () => openRecordForm(entry, "document"));
      attachments.append(uploadDocuments);
      visits.classList.add("patient-visits-section");
      const payments = section("Installments and payments");
      payments.classList.add("patient-payments-section");
      const visitRows = [];
      const linkedVisits = [];
      function addCompletedVisit(appointmentId, title, date, clinician, info) {
        const numbers = toothNumbers(entry.appointmentTeeth?.[appointmentId]);
        const row = historyRow(title, [toothLabel(numbers), info].filter(Boolean).join(" · "), "Completed");
        if (entry.id) {
          const visit = { appointmentId, title, date, clinician, teeth: numbers, kind: "visit" };
          row.append(linkToothButton(visit));
          if (numbers.length) linkedVisits.push(visit);
        }
        visitRows.push({ date, row, completed: true });
      }
      const procedures = [];
      const files = [];
      const paymentRows = [];
      records.sort((a, b) => b.date.localeCompare(a.date) || (b.updatedAt || "").localeCompare(a.updatedAt || "")).forEach((record) => {
        if (record.kind === "condition") return;
        if (record.kind === "procedure") procedures.push(record);
        else if (record.kind === "visit") {
          visitRows.push({ id: record.id, date: record.date, record, completed: true });
          if (filesFor(record).length) files.push(record);
        } else files.push(record);
      });
      const links = new Set([...entry.links, ...entry.sources.flatMap((source) => [source.key, source.identity]), identity(entry.name, entry.contact)].filter(Boolean));
      const today = booking.dateKey();
      let settings;
      let outstanding = 0;
      let nextDate = "";
      try { settings = booking.readSettings(); } catch (error) { settings = { dentists: [] }; }
      for (const { item, kind } of [...entry.sources].sort((a, b) => String(b.item.date || "").localeCompare(String(a.item.date || "")))) {
        if (kind === "appointment") {
          const status = item.requested && item.requestStatus !== "confirmed" ? (item.requestStatus === "declined" ? "Declined" : "Pending")
            : item.done ? "Completed" : item.notHere ? "Not here" : "Scheduled";
          const clinician = item.dentistId ? booking.dentistName(settings, item.dentistId) : "";
          const info = [formatDate(item.date), booking.formatTime(item.time), clinician].filter(Boolean).join(" · ");
          if (status === "Completed") addCompletedVisit(item.id, item.reason || "Appointment", item.date || "", clinician, info);
          else visitRows.push({ date: item.date || "", row: historyRow(item.reason || "Appointment", info, status) });
          if (status === "Scheduled" && item.date >= today && (!nextDate || item.date < nextDate)) nextDate = item.date;
        } else if (Number.isFinite(Number(item.amount)) && Number.isFinite(Number(item.paid))) {
          const balance = Math.max(0, Number(item.amount) - Number(item.paid));
          outstanding += balance;
          paymentRows.push({ date: item.date || "", row: historyRow(item.service || "Installment", `${formatDate(item.date)} · ${currency.format(Number(item.paid))} paid of ${currency.format(Number(item.amount))}`, balance > 0.005 ? `${currency.format(balance)} due` : "Paid in full") });
        }
      }
      const liveAppointmentIds = new Set(entry.sources.filter((source) => source.kind === "appointment").map((source) => source.item.id));
      const recoveredVisits = new Set();
      for (const log of window.clinicHistory?.read() || []) {
        if (![identity(log.patientName, log.contact), `appointment:${log.appointmentId}`, `installment:${log.loanId}`].some((key) => links.has(key))) continue;
        if (log.eventType === "payment" && Number.isFinite(Number(log.amount)) && Number(log.amount) !== 0) {
          paymentRows.push({ date: log.occurredAt, row: historyRow(log.action, `${formatDate(booking.dateKey(new Date(log.occurredAt)))} · ${currency.format(Number(log.amount))}`) });
        }
        if (log.action === "Appointment finished" && log.appointmentId && !liveAppointmentIds.has(log.appointmentId) && !recoveredVisits.has(log.appointmentId)) {
          recoveredVisits.add(log.appointmentId);
          const date = log.appointmentDate || log.occurredAt.slice(0, 10);
          addCompletedVisit(log.appointmentId, log.details || "Appointment", date, "", formatDate(date));
        }
      }
      const newestFirst = (a, b) => b.date.localeCompare(a.date);
      const list = () => element("ul", "", "patient-history");
      const revealFiles = showPreview(attachments, list(), files, (record) => manualRecord(record, true, record.kind !== "visit"));
      if (!files.length) attachments.append(element("p", "No files or general notes yet.", "workspace-muted"));
      if (visitRows.length) showPreview(visits, list(), visitRows.sort(newestFirst), (visit) =>
        visit.row || manualRecord(visit.record, false, true, revealFiles));
      else visits.append(element("p", "No visits or appointments recorded.", "workspace-muted"));
      if (paymentRows.length) showPreview(payments, list(), paymentRows.sort(newestFirst), (item) => item.row);
      else payments.append(element("p", "No installment activity recorded.", "workspace-muted"));
      const fileCount = entry.id ? records.reduce((total, record) => total + filesFor(record).length, 0) : null;
      profile.append(renderSnapshot(entry, visitRows, nextDate, outstanding, fileCount));
      if (entry.notes) profile.append(element("p", entry.notes, "patient-note"));
      const chart = element("div", "", "patient-chart-grid");
      if (entry.id) {
        detail.append(dentalChart(entry, [...records, ...linkedVisits].sort(newestFirst), focusTooth));
        chart.classList.add("has-profile");
        chart.append(procedureSection(entry, procedures));
      }
      chart.append(visits);
      if (entry.id) chart.append(attachments);
      chart.append(payments);
      detail.append(chart);
      if (scrollToChart) {
        if (detail.getBoundingClientRect().top > directory.getBoundingClientRect().top) detail.scrollIntoView({ block: "start" });
        else root.scrollTop = 0;
      }
      if (focusTooth) {
        const panel = detail.querySelector("#tooth-detail");
        panel?.focus({ preventScroll: true });
        panel?.querySelector(".workspace-heading-row")?.scrollIntoView({ block: "nearest" });
      } else if (openedRecord) {
        const target = [...detail.querySelectorAll("[data-record-id]")].find((item) => item.dataset.recordId === openedRecord);
        if (target) {
          target.scrollIntoView({ block: "start" });
          target.focus({ preventScroll: true });
        }
        openedRecord = null;
      }
    }

    async function refresh(scrollToChart = false) {
      const version = ++refreshVersion;
      try {
        const profiles = await transaction("profiles", "readonly", (store) => store.getAll());
        if (!root.isConnected || version !== refreshVersion) return;
        const index = createDirectory(profiles);
        const params = new URLSearchParams(location.search);
        const reference = ["patient", "appointment", "installment"].find((key) => params.has(key));
        entries = index.entries;
        selected = reference ? index.byReference.get(`${reference}:${params.get(reference)}`) || null
          : entries.find((entry) => entry.id) || entries[0] || null;
        if (reference && !selected) announce("This patient record is unavailable in this browser.", true);
        newPatient.disabled = false;
        renderDirectory();
        const active = directory.querySelector('[aria-pressed="true"]');
        if (active) directory.scrollTop = active.offsetTop - directory.offsetTop;
        renderDetails(scrollToChart && Boolean(reference));
      } catch (error) {
        if (root.isConnected) announce("Patient storage could not be opened in this browser.", true);
      }
    }

    for (const form of [profileForm, entryForm, procedureForm, linkForm]) {
      form.querySelectorAll("[data-close-dialog]").forEach((item) => item.addEventListener("click", () => form.closest("dialog").close()));
    }
    newPatient.disabled = true;
    newPatient.addEventListener("click", () => openProfileForm());
    search.addEventListener("input", renderDirectory);
    fileInput.accept = allFileFormats;
    entryForm.elements.kind.addEventListener("change", updateFilePicker);
    entryForm.elements.kind.addEventListener("change", updateNoteFields);
    fileInput.addEventListener("change", updateFilePicker);
    entryForm.querySelector("#clear-patient-files").addEventListener("click", () => {
      fileInput.value = "";
      updateFilePicker();
      fileInput.focus();
    });

    profileForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const current = editingProfile;
      const fields = new FormData(profileForm);
      const profile = {
        id: current?.id || createId("PT"), updatedAt: new Date().toISOString(),
        clinicianId: current?.clinicianId || "", clinicianName: current?.clinicianName || "",
        appointmentTeeth: current?.appointmentTeeth || {},
      };
      for (const name of ["name", "contact", "email", "birthDate", "notes"]) profile[name] = String(fields.get(name)).trim();
      const errorMessage = profileForm.querySelector("[data-dialog-message]");
      if (!profile.name) return announce("Enter the patient’s name.", true, errorMessage);
      profile.links = [...new Set([...(current?.links || []), ...(current?.sources || []).flatMap((source) => [source.key, source.identity]), identity(profile.name, profile.contact)].filter(Boolean))];
      const submit = profileForm.querySelector("[type=submit]");
      submit.disabled = true;
      try {
        await saveProfile(profile, current);
        profileForm.closest("dialog").close();
        if (!root.isConnected) return;
        updateReference({ key: `patient:${profile.id}` });
        search.value = "";
        announce("Patient profile saved.");
        refresh(true);
      } catch (error) {
        announce(error.name === "ConstraintError" ? "A profile already owns one of these patient references. Search for the existing profile." : "The profile could not be saved. Reopen it if it was edited in another tab.", true, errorMessage);
      } finally { submit.disabled = false; }
    });

    linkForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!linkingRecord) return;
      const { record, profile } = linkingRecord;
      const numbers = pickedTeeth(linkForm);
      const submit = linkForm.querySelector("[type=submit]");
      submit.disabled = true;
      try {
        const updatedAt = new Date().toISOString();
        if (record.appointmentId) {
          const { key, sources, ...stored } = profile;
          const appointmentTeeth = { ...profile.appointmentTeeth };
          if (numbers.length) appointmentTeeth[record.appointmentId] = numbers;
          else delete appointmentTeeth[record.appointmentId];
          await saveProfile({ ...stored, updatedAt, appointmentTeeth }, profile);
          const entry = entries.find((item) => item.id === profile.id);
          if (entry) Object.assign(entry, { updatedAt, appointmentTeeth });
        } else {
          await transaction("records", "readwrite", (store, tx) => {
            const stored = store.get(record.id);
            stored.onsuccess = () => {
              const latest = stored.result;
              if (latest?.patientId !== profile.id || latest.updatedAt !== record.updatedAt) return tx.abort();
              const { tooth, ...storedRecord } = latest;
              store.put({ ...storedRecord, teeth: numbers, updatedAt });
            };
            return stored;
          });
          notifyChange();
        }
        linkForm.closest("dialog").close();
        if (!root.isConnected || selected?.id !== profile.id) return;
        announce(numbers.length ? `Linked to ${toothLabel(numbers).toLowerCase()}.` : "Tooth links removed.");
        renderDetails(false, numbers[0]);
      } catch (error) {
        announce("Could not update the tooth link. Reopen the chart and try again.", true, linkForm.querySelector("[data-dialog-message]"));
      } finally { submit.disabled = false; }
    });

    entryForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!recordPatient?.id) return;
      const fields = new FormData(entryForm);
      const record = { id: createId("REC"), patientId: recordPatient.id, updatedAt: new Date().toISOString() };
      for (const name of ["kind", "title", "date", "clinician", "notes"]) record[name] = String(fields.get(name)).trim();
      record.teeth = pickedTeeth(entryForm);
      const files = [...fileInput.files];
      if (!record.title && files.length) record.title = files[0].name.replace(/\.[^.]+$/, "").slice(0, 140) || recordTypes[record.kind];
      const errorMessage = entryForm.querySelector("[data-dialog-message]");
      if (record.kind === "note" && record.teeth.length) {
        if (!record.notes) return announce("Enter a note for this tooth.", true, errorMessage);
        if (!record.title) record.title = "Tooth note";
      }
      if (!record.title || !entryTypes.includes(record.kind) || !booking.formatDate(record.date)) return announce("Choose a record type, title, and valid date.", true, errorMessage);
      const submit = entryForm.querySelector("[type=submit]");
      submit.disabled = true;
      try {
        if (!files.length && record.kind === "document") throw new Error("Choose at least one file for this record.");
        record.attachments = await Promise.all(files.map(acceptAttachment));
        await transaction("records", "readwrite", (store) => store.add(record));
        entryForm.closest("dialog").close();
        notifyChange();
        if (!root.isConnected) return;
        announce(files.length ? `${files.length} ${files.length === 1 ? "file" : "files"} saved to the chart.` : "Patient record saved.");
        openedRecord = record.teeth.length ? null : record.id;
        renderDetails(false, record.teeth[0]);
      } catch (error) {
        announce(error.name === "QuotaExceededError" ? "This browser does not have enough storage for the attachment." : error.message || "The record could not be saved.", true, errorMessage);
      } finally { submit.disabled = false; }
    });

    procedureForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!procedurePatient) return;
      const original = editingProcedure;
      const fields = new FormData(procedureForm);
      const note = {
        id: original?.id || createId("REC"),
        patientId: procedurePatient,
        kind: "procedure",
        updatedAt: new Date().toISOString(),
      };
      for (const field of ["title", "date", "clinician", "notes"]) note[field] = String(fields.get(field)).trim();
      note.teeth = pickedTeeth(procedureForm);
      const errorMessage = procedureForm.querySelector("[data-dialog-message]");
      if (!note.title || !note.notes || !booking.formatDate(note.date)) {
        return announce("Enter a procedure, a valid date, and instructions for the doctor.", true, errorMessage);
      }
      const submit = procedureForm.querySelector("[type=submit]");
      let changed = false;
      submit.disabled = true;
      try {
        await transaction("records", "readwrite", (store, tx) => {
          if (!original) return store.add(note);
          const stored = store.get(note.id);
          stored.onsuccess = () => {
            const latest = stored.result;
            if (latest?.patientId === note.patientId && latest.kind === note.kind && latest.updatedAt === original.updatedAt) {
              const { tooth, ...prior } = latest;
              store.put({ ...prior, ...note });
            } else {
              changed = true;
              tx.abort();
            }
          };
          return stored;
        });
        procedureForm.closest("dialog").close();
        notifyChange();
        if (!root.isConnected) return;
        announce("Procedure note saved.");
        openedRecord = note.id;
        renderDetails();
      } catch (error) {
        announce(changed ? "This note changed in another view. Reopen it to see the latest instructions."
          : "The procedure note could not be saved in this browser.", true, errorMessage);
      } finally { submit.disabled = false; }
    });

    window.addEventListener("storage", (event) => {
      if (root.isConnected && [changeKey, installmentKey, booking.appointmentKey, booking.settingsKey, "orilla-dental-history-v1"].includes(event.key)) refresh();
    });
    refresh(true);
  }

  window.clinicPatients = { mount, readActivity, changeKey };
})();
