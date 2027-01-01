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
  // Each space is keyed by its standard neighbors. Extra teeth keep their own
  // patient-local IDs, so correcting a position never relabels earlier records.
  const spaces = new Map();
  for (const set of ["permanent", "primary"]) {
    for (const start of [0, 2]) {
      const right = quadrants[start][set].split(" ");
      const row = [...right, ...quadrants[start + 1][set].split(" ")];
      for (let index = 0; index <= row.length; index++) {
        const a = row[index - 1];
        const b = row[index];
        const key = `${a || ""}-${b || ""}`;
        const label = a && b ? `Between ${a} and ${b}` : `Behind ${a || b}`;
        const side = index <= right.length ? start : start + 1;
        const anchor = index <= right.length ? a || b : b || a;
        spaces.set(key, { set, side, anchor, label, offset: index <= right.length ? index : index - right.length });
      }
    }
  }

  function patientTeeth(profile) {
    const chart = new Map(teeth);
    for (const extra of profile.extraTeeth || []) {
      const space = spaces.get(extra.position);
      if (!space) continue;
      const { set, name, type } = teeth.get(space.anchor);
      const details = [space.label, extra.description].filter(Boolean).join(" · ");
      chart.set(extra.id, { set, name, type, extra, space, details, label: `Extra tooth ${extra.id} · ${details}` });
    }
    return chart;
  }

  function quadrantNumbers(chart, side, set) {
    const row = quadrants[side][set].split(" ");
    // Insert from the back so positions remain relative to the original FDI row.
    const extras = [...chart.values()].filter((item) => item.set === set && item.space?.side === side);
    extras.reverse().sort((a, b) => b.space.offset - a.space.offset);
    for (const { extra, space } of extras) row.splice(space.offset, 0, extra.id);
    return row;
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
      const request = action(tx.objectStore(Array.isArray(storeName) ? storeName[0] : storeName), tx);
      tx.oncomplete = () => resolve(request?.result);
      tx.onabort = () => reject(request?.error || tx.error || new Error("The record changed in another view."));
    });
  }

  // Another tab may have removed or merged this patient, or changed the chart.
  function writeChartRecord(patientId, numbers, write) {
    const extras = numbers.filter((id) => !teeth.has(id));
    return transaction(["records", "profiles"], "readwrite", (store, tx) => {
      const profile = tx.objectStore("profiles").get(patientId);
      profile.onsuccess = () => {
        if (!profile.result || profile.result.removedAt) return tx.abort();
        const saved = profile.result.extraTeeth || [];
        if (extras.some((id) => !saved.some((tooth) => tooth.id === id))) return tx.abort();
        write(store, tx);
      };
      return profile;
    });
  }

  function createId(prefix) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return `${prefix}-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  }

  const identity = window.clinicBooking.patientIdentity;
  const phoneNumber = window.clinicBooking.phoneNumber;

  // Older merges kept a secondary number in the archived source or previousContact.
  function profilePhones(...profiles) {
    const phones = new Map();
    for (const profile of profiles) {
      const numbers = [profile.contact, ...(profile.alternateContacts || []),
        ...(profile.mergedProfiles || []).flatMap((item) => [item.contact, item.previousContact])];
      for (const number of numbers) {
        const key = phoneNumber(number);
        if (key && !phones.has(key)) phones.set(key, number);
      }
    }
    return [...phones.values()];
  }

  function newProfile() {
    return {
      id: createId("PT"), updatedAt: new Date().toISOString(),
      name: "", contact: "", alternateContacts: [], email: "", birthDate: "", notes: "",
      clinicianId: "", clinicianName: "", assignmentHistory: [], links: [], appointmentTeeth: {},
      mergedProfiles: [], followUps: [], extraTeeth: [], nextExtraTooth: 1,
    };
  }

  // Save the change with the profile, so a failed or stale write leaves no history entry.
  function assignClinician(profile, clinician, context) {
    if ((profile.clinicianId || "") === (clinician?.id || "")) return;
    const previous = { id: profile.clinicianId, name: profile.clinicianName };
    const change = window.clinicHistory.assignment(previous, clinician, "Profile", context);
    profile.assignmentHistory = [...(profile.assignmentHistory || []), {
      ...change, occurredAt: profile.updatedAt, profileId: profile.id,
    }];
    profile.clinicianId = change.toId;
    profile.clinicianName = clinician?.name || "";
  }

  function profileAssignments(profile) {
    return (profile.assignmentHistory || []).map((item) => ({
      ...item, patientId: profile.id, patientName: profile.name, contact: profile.contact,
      details: item.profileId === profile.id ? item.details : `${item.details} · Merged profile ${item.profileId}`,
    }));
  }

  // Read and claim visit links in a single IndexedDB transaction. Reopening a
  // visit, retrying a write or opening a second staff tab must reuse its chart.
  async function syncCompletedProfiles() {
    const booking = window.clinicBooking;
    const visits = booking.readAppointments().filter((item) => item.done && item.id && item.name?.trim()
      && (!item.requested || item.requestStatus === "confirmed"));
    if (!visits.length) return;
    const settings = booking.readSettings();
    const changed = new Set();
    await transaction("profiles", "readwrite", (store) => {
      const read = store.getAll();
      read.onsuccess = () => {
        const links = new Map(read.result.flatMap((profile) => profile.links.map((link) => [link, profile])));
        for (const visit of visits) {
          const key = `appointment:${visit.id}`;
          if (links.has(key)) continue;
          const patient = identity(visit.name, visit.contact);
          let profile = patient && links.get(patient);
          if (profile?.removedAt) continue;
          if (!profile) {
            profile = newProfile();
            profile.name = visit.name.trim();
            profile.contact = visit.contact || "";
            const dentist = settings.dentists.find((item) => item.id === visit.dentistId);
            if (dentist) assignClinician(profile, dentist, "Profile created from a completed visit");
            if (patient) {
              profile.links.push(patient);
              links.set(patient, profile);
            }
          }
          profile.links.push(key);
          links.set(key, profile);
          changed.add(profile);
        }
        for (const profile of changed) {
          profile.updatedAt = new Date(Math.max(Date.now(), (Date.parse(profile.updatedAt) || 0) + 1)).toISOString();
          store.put(profile);
        }
      };
      return read;
    });
    if (changed.size) notifyChange();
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
    // Resolve all links before filtering. A removed chart must not come back
    // as a draft via a visit, installment or an old name after a merge.
    return {
      entries: entries.filter((entry) => !entry.removedAt),
      removed: entries.filter((entry) => entry.removedAt),
      byReference,
    };
  }

  function patientLinks(entry) {
    return [...entry.links, ...entry.sources.flatMap((source) => [source.key, source.identity]),
      ...profilePhones(entry).map((phone) => identity(entry.name, phone))].filter(Boolean);
  }

  function matchesPatient(entry, term) {
    const digits = /^[+\d() .-]+$/.test(term) && phoneNumber(term);
    if (digits && profilePhones(entry).some((number) => phoneNumber(number).includes(digits))) return true;
    return [entry, ...(entry.mergedProfiles || [])].some((profile) =>
      [patientNameKey(profile.name), profile.contact, profile.previousContact, profile.id].join(" ").toLocaleLowerCase().includes(patientNameKey(term)));
  }

  function patientNameKey(name) {
    return (name || "").normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  }

  // Only offer small corrections, never a directory-wide override. Ignore
  // accents and punctuation here, but require the exact saved spelling below.
  function closeSpelling(first, second) {
    const letters = (value) => [...patientNameKey(value).normalize("NFD").replace(/[^\p{L}]/gu, "")];
    const a = letters(first);
    const b = letters(second);
    const limit = Math.min(a.length, b.length) < 5 ? 1 : 2;
    if (!a.length || !b.length || Math.abs(a.length - b.length) > limit) return false;
    // Bounded edit distance with adjacent transpositions (e.g. Sanots / Santos).
    function matches(i, j, remaining) {
      while (i < a.length && a[i] === b[j]) { i++; j++; }
      if (i === a.length || j === b.length) return a.length - i + b.length - j <= remaining;
      if (!remaining) return false;
      return matches(i + 1, j + 1, remaining - 1) || matches(i + 1, j, remaining - 1)
        || matches(i, j + 1, remaining - 1)
        || (a[i] === b[j + 1] && a[i + 1] === b[j] && matches(i + 2, j + 2, remaining - 1));
    }
    return matches(0, 0, limit);
  }

  function canMerge(source, target, verifiedName = source.name) {
    const name = patientNameKey(verifiedName);
    return Boolean(name && target?.id && source.id !== target.id && name === patientNameKey(target.name)
      && (name === patientNameKey(source.name) || closeSpelling(source.name, target.name)));
  }

  class ProfileConflict extends Error {}

  function matchNumber(contact) {
    const number = phoneNumber(contact);
    return /^\+?[\d ()-]+$/.test(String(contact || "").trim()) && /^\d{7,15}$/.test(number)
      && !/^(\d)\1+$/.test(number) ? number : "";
  }

  function samePatient(profile, target, current) {
    const number = matchNumber(profile.contact);
    const name = patientNameKey(profile.name);
    return target.id && target.id !== current?.id && !target.removedAt && name && number
      && name === patientNameKey(target.name) && (!current || name === patientNameKey(current.name))
      && profilePhones(target).some((contact) => matchNumber(contact) === number);
  }

  function conflictingDetails(first, second) {
    return ["birthDate", "email"].some((field) => first?.[field] && second[field]
      && first[field].trim().toLowerCase() !== second[field].trim().toLowerCase());
  }

  // The unique link index also catches two tabs creating the same patient at
  // once. Never merge on a historical spelling, a phone alone or an empty value.
  async function saveOrMatchProfile(profile, current, matches) {
    if (matches.length > 1) throw new ProfileConflict("Several profiles match. Review them and use Merge to.");
    let [match] = matches;
    if (!match) {
      try {
        await saveProfile(profile, current);
        return profile;
      } catch (error) {
        const link = identity(profile.name, profile.contact);
        if (error.name !== "ConstraintError" || !link) throw error;
        match = await transaction("profiles", "readonly", (store) => store.index("links").get(link));
        if (!match || !samePatient(profile, match, current)) throw error;
      }
    }
    if (conflictingDetails(profile, match) || conflictingDetails(current, match)) {
      throw new ProfileConflict("The birth date or email differs from the matching profile. Check the details before merging.");
    }
    const source = {
      ...profile, id: current?.id, updatedAt: current?.updatedAt, key: current?.key, sources: current?.sources || [],
      name: current?.name || profile.name, alternateContacts: profilePhones(profile, current || {}).slice(1),
    };
    const target = { ...match, sources: [] };
    return mergeProfiles(source, target, profilePhones(target)[0], "", true);
  }

  async function mergeProfiles(source, target, contact, correction, automatic = false) {
    if (!canMerge(source, target, correction || source.name)) throw new Error("The full names must match.");
    const phones = profilePhones(target, source);
    if (!phones.includes(contact) && (phones.length || contact)) throw new Error("Choose a saved phone number.");
    // Draft profiles have no IndexedDB timestamp. Recheck their original sources
    // before linking them, including when staff verified a spelling correction.
    const latest = new Map(collectSources().map((item) => [item.key, item]));
    for (const original of [...source.sources, ...target.sources]) {
      const current = latest.get(original.key);
      if (!current || current.item.name !== original.item.name || current.item.contact !== original.item.contact) {
        throw new Error("A linked visit or installment changed.");
      }
    }
    const { key, sources, ...merged } = structuredClone(target);
    merged.contact = contact;
    merged.alternateContacts = phones.filter((phone) => phone !== contact);
    merged.updatedAt = new Date(Math.max(Date.now(), (Date.parse(target.updatedAt) || 0) + 1)).toISOString();
    merged.links = [...new Set([...patientLinks(target), ...patientLinks(source), source.key,
      ...phones.map((phone) => identity(target.name, phone))].filter(Boolean))];
    merged.followUps = [...(target.followUps || []), ...(source.followUps || [])];
    for (const field of ["birthDate", "email"]) merged[field] ||= source[field] || "";
    merged.assignmentHistory = [...(target.assignmentHistory || []), ...(source.assignmentHistory || [])];
    if (!target.clinicianId && source.clinicianId) {
      assignClinician(merged, { id: source.clinicianId, name: source.clinicianName }, "Inherited from merged profile");
    }
    merged.mergedProfiles = [...(target.mergedProfiles || []), ...(source.mergedProfiles || [])];
    if (automatic && source.notes && !`\n\n${merged.notes || ""}\n\n`.includes(`\n\n${source.notes}\n\n`)) {
      const combined = [merged.notes, source.notes].filter(Boolean).join("\n\n");
      if (combined.length <= 4000) merged.notes = combined;
      else if (!source.key) throw new ProfileConflict("The combined notes exceed 4,000 characters. Save the additional notes as a chart entry.");
    }
    // A repeat of New patient reuses the chart without creating a phantom ID.
    if (source.key) merged.mergedProfiles.push({
      id: source.id, name: source.name, contact: source.contact, email: source.email, birthDate: source.birthDate,
      clinicianName: source.clinicianName, notes: source.notes, mergedAt: merged.updatedAt,
      automatic,
      correctedTo: correction ? target.name : "",
      previousContact: target.contact !== contact ? target.contact : "",
    });

    // Extra tooth IDs are local to each patient. Never conflate two E1s.
    const remap = new Map();
    merged.extraTeeth ||= [];
    merged.nextExtraTooth ||= 1;
    for (const tooth of source.extraTeeth || []) {
      const id = `E${merged.nextExtraTooth++}`;
      remap.set(tooth.id, id);
      merged.extraTeeth.push({ ...tooth, id });
    }
    const mappedTeeth = (record) => toothNumbers(record).map((id) => remap.get(id) || id);
    merged.appointmentTeeth ||= {};
    for (const [id, numbers] of Object.entries(source.appointmentTeeth || {})) {
      merged.appointmentTeeth[id] = [...new Set([...toothNumbers(merged.appointmentTeeth[id]), ...mappedTeeth(numbers)])];
    }

    // Transfer unique links and chart data together. Any conflict rolls back both profiles.
    await transaction(["profiles", "records"], "readwrite", (profiles, tx) => {
      for (const profile of [target, source]) {
        if (!profile.id) continue;
        const read = profiles.get(profile.id);
        read.onsuccess = () => {
          if (!read.result || read.result.removedAt || read.result.updatedAt !== profile.updatedAt
            || read.result.name !== profile.name) tx.abort();
        };
      }
      if (source.id) {
        profiles.delete(source.id);
        const records = tx.objectStore("records");
        const cursor = records.index("patient").openCursor(source.id);
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          const record = row.value;
          record.patientId = target.id;
          record.teeth = mappedTeeth(record);
          delete record.tooth;
          row.update(record);
          row.continue();
        };
      }
      profiles.put(merged);
    });
    notifyChange();
    if (source.followUps?.length) window.dispatchEvent(new Event("clinic:follow-ups-changed"));
    return merged;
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
    return [...new Set(numbers.map(String).filter((number) => teeth.has(number) || /^E[1-9]\d*$/.test(number)))];
  }

  function toothLabel(source) {
    const numbers = toothNumbers(source);
    if (!numbers.length) return "";
    return `${numbers.length === 1 ? "Tooth" : "Teeth"} ${numbers.join(", ")}`;
  }

  function latestConditions(records) {
    const current = new Map();
    for (const record of records) {
      if (record.kind !== "condition") continue;
      for (const number of toothNumbers(record)) {
        if (record.updatedAt > (current.get(number)?.updatedAt || "")) current.set(number, record);
      }
    }
    return current;
  }

  const pickerValues = new WeakMap();
  function pickedTeeth(form) {
    return [...(pickerValues.get(form.elements.tooth) || [])];
  }

  function fillToothPicker(select, profile, initial, onUpdate) {
    const chart = patientTeeth(profile);
    select.replaceChildren(new Option("Add one or more teeth", ""));
    for (const set of ["permanent", "primary"]) {
      const group = element("optgroup");
      group.label = set === "permanent" ? "Permanent teeth" : "Primary teeth";
      for (const side of quadrants.keys()) {
        for (const id of quadrantNumbers(chart, side, set)) group.append(new Option(chart.get(id).label, id));
      }
      select.append(group);
    }
    const chosen = new Set(toothNumbers(initial));
    const choices = select.parentElement.querySelector(".tooth-choices");
    pickerValues.set(select, chosen);
    const perPage = 6;
    let page = 0;
    function render() {
      select.value = "";
      select.options[0].textContent = chosen.size ? "Add another tooth" : "Add one or more teeth";
      for (const option of select.options) option.disabled = chosen.has(option.value);
      choices.replaceChildren();
      const pages = Math.ceil(chosen.size / perPage);
      page = Math.min(page, Math.max(0, pages - 1));
      const start = page * perPage;
      for (const id of [...chosen].slice(start, start + perPage)) {
        const remove = button(`${id} ×`, "tooth-chip", () => {
          chosen.delete(id);
          render();
          select.focus();
        });
        remove.title = chart.get(id)?.label || toothLabel(id);
        remove.setAttribute("aria-label", `Remove tooth ${id} from selection`);
        choices.append(remove);
      }
      if (pages > 1) {
        const pager = element("div", "", "tooth-pages");
        for (const step of [-1, 1]) {
          const move = button(step === -1 ? "‹" : "›", "tooth-chip", () => {
            page += step;
            render();
            const controls = choices.querySelectorAll(".tooth-pages button");
            const same = controls[step === -1 ? 0 : 1];
            (same.disabled ? controls[step === -1 ? 1 : 0] : same).focus();
          });
          move.setAttribute("aria-label", step === -1 ? "Previous selected teeth" : "Next selected teeth");
          move.disabled = page + step < 0 || page + step >= pages;
          pager.append(move);
          if (step === -1) pager.append(`${start + 1}–${Math.min(chosen.size, start + perPage)} of ${chosen.size}`);
        }
        choices.append(pager);
      }
      if (chosen.size > 1) choices.append(button("Clear all", "tooth-clear", () => {
        chosen.clear();
        render();
        select.focus();
      }));
      onUpdate?.();
    }
    select.onchange = () => {
      if (chart.has(select.value)) chosen.add(select.value);
      page = Math.max(0, Math.floor((chosen.size - 1) / perPage));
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

  // One quadrant in crown view, mirrored around the midline and between jaws.
  // Each row gives the distance from the midline, depth, width and rotation.
  const arches = {
    permanent: { depth: 291, crowns: [
      [21, 24, 42, 9], [61, 35, 39, 25], [96, 56, 40, 42], [126, 87, 43, 56],
      [149, 125, 45, 69], [166, 169, 50, 76], [177, 216, 50, 79], [182, 264, 47, 85],
    ] },
    primary: { depth: 235, crowns: [
      [25, 28, 50, 12], [72, 48, 50, 32], [112, 84, 52, 52], [144, 134, 62, 66], [162, 196, 64, 80],
    ] },
  };
  const crownPaths = {
    incisor: ["M6 12Q8 6 26 6T46 12Q48 22 36 38Q26 51 16 38Q4 22 6 12Z", "M12 15Q26 9 40 15M20 36Q26 42 32 36"],
    canine: ["M5 20Q5 13 20 6Q26 3 32 6Q47 13 47 20Q45 32 34 43Q26 51 18 43Q7 32 5 20Z", "M11 18L24 11Q26 10 28 11L41 18M22 38L26 41L30 38"],
    premolar: ["M7 17Q10 5 25 4Q42 4 45 17Q48 25 44 31Q42 47 26 48Q10 47 8 31Q4 25 7 17Z", "M15 14Q24 6 36 13M10 23L15 26L11 30M41 23L37 26L41 30M16 38Q26 45 36 38"],
    molar: ["M5 11Q12 1 24 5Q39 0 46 13Q51 20 47 28Q50 41 37 46Q31 49 24 46Q10 50 5 39Q1 33 5 26Q1 19 5 11Z", "M10 16Q11 8 21 10L25 14L31 10Q39 9 41 16M25 5V14M5 26L12 24L15 28M47 28L41 24L37 28M11 36Q13 43 21 41L26 37L31 41Q40 42 41 35M26 37L24 46"],
  };

  // Spread any extra crowns along the same curve, keeping both back teeth fixed.
  function archPoints(set, count) {
    const { crowns } = arches[set];
    const right = crowns.map(([x, y, width, angle]) => [-x, y, width, -angle]).reverse();
    const path = [...right, ...crowns];
    const scale = (path.length - 1) / (count - 1);
    return Array.from({ length: count }, (_, i) => {
      const offset = Math.min(path.length - 1, i * scale);
      const a = path[Math.floor(offset)];
      const b = path[Math.ceil(offset)];
      const fraction = offset - Math.floor(offset);
      const [x, y, width, angle] = a.map((value, j) => value + (b[j] - value) * fraction);
      return [x, y, width * scale, angle];
    });
  }

  function drawCrown(control, tooth, quadrant, [x, y, width, angle]) {
    const { type, set } = tooth;
    const { depth } = arches[set];
    const left = quadrant % 2 === 0;
    const lower = quadrant >= 2;
    const [shape, grooves] = crownPaths[type.split(" ").pop().toLowerCase()];
    control.style.left = `${100 * ((left ? 1 : 0) + x / 212)}%`;
    control.style.top = `${100 * (lower ? 1 - y / depth : y / depth)}%`;
    control.style.width = `${100 * width / 212}%`;
    control.innerHTML = `<svg viewBox="0 0 52 52" aria-hidden="true" focusable="false">
      <g transform="rotate(${lower ? 180 - angle : angle} 26 26)">
        <path class="tooth-outline" d="${shape}"/>
        <path class="tooth-groove" d="${grooves}"/>
      </g>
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

  async function followUpList() {
    const profiles = await transaction("profiles", "readonly", (store) => store.getAll());
    return profiles.filter((profile) => !profile.removedAt)
      .map(({ id, name, contact = "", clinicianId = "", clinicianName = "", followUps = [], links = [] }) =>
        ({ id, name, contact, clinicianId, clinicianName, followUps, links }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  async function saveFollowUp(patientId, fields, original = null) {
    const date = fields.date;
    const reason = String(fields.reason || "").trim().replace(/\s+/g, " ");
    const notes = String(fields.notes || "").trim();
    const completed = Boolean(fields.completed);
    if (!patientId) throw new Error("Choose a saved patient profile.");
    if (!window.clinicBooking.formatDate(date)) throw new Error("Enter a valid follow-up date.");
    if (!reason) throw new Error("Enter a reason for the follow-up.");

    let saved;
    let issue;
    try {
      // Read and update in one transaction so another tab's edits cannot be overwritten.
      await transaction("profiles", "readwrite", (store) => {
        const read = store.get(patientId);
        read.onsuccess = () => {
          const profile = read.result;
          if (!profile || profile.removedAt) {
            issue = "This patient profile is no longer available. Refresh and choose the current profile.";
            return;
          }
          const tasks = profile.followUps ||= [];
          const index = original ? tasks.findIndex((item) => item.id === original.id) : -1;
          const current = tasks[index];
          if (original && (!current || current.updatedAt !== original.updatedAt)) {
            issue = "This follow-up changed in another tab. Reopen it to see the latest details.";
            return;
          }
          if (!completed && tasks.some((item) => item !== current && !item.completed && item.date === date
            && item.reason.toLocaleLowerCase() === reason.toLocaleLowerCase())) {
            issue = "This patient already has an open follow-up for that date and reason. Edit it or choose another date.";
            return;
          }
          const updatedAt = new Date(Math.max(Date.now(), (Date.parse(profile.updatedAt) || 0) + 1)).toISOString();
          saved = {
            id: current?.id || createId("FU"), date, reason, notes, completed, updatedAt,
            completedAt: completed ? current?.completedAt || updatedAt : null,
          };
          if (current) tasks[index] = saved;
          else tasks.push(saved);
          profile.updatedAt = updatedAt;
          store.put(profile);
        };
        return read;
      });
    } catch (error) {
      throw new Error(error.name === "QuotaExceededError"
        ? "This browser has insufficient storage for the follow-up."
        : "Could not save the follow-up in this browser. Refresh and try again.");
    }
    if (issue) throw new Error(issue);
    notifyChange();
    window.dispatchEvent(new Event("clinic:follow-ups-changed"));
    return saved;
  }

  function activityOwner(event, byReference) {
    return byReference.get(`patient:${event.patientId}`)
      || byReference.get(`appointment:${event.appointmentId}`)
      || byReference.get(`installment:${event.loanId}`)
      || byReference.get(identity(event.patientName, event.contact));
  }

  async function readActivity(events, patientId) {
    const profiles = await transaction("profiles", "readonly", (store) => store.getAll());
    const patients = new Map(profiles.map((profile) => [profile.id, profile]));
    const { byReference } = createDirectory(profiles);
    // Bookmarks may still refer to a previous ID after a merge.
    const canonicalId = (id) => byReference.get(`patient:${id}`)?.id || id;
    patientId = canonicalId(patientId);
    const patient = patients.get(patientId);
    if (patientId && !patient) return { entries: [], patient: null };
    const records = await transaction("records", "readonly", (store) => patientId
      ? store.index("patient").getAll(patientId) : store.getAll());
    const entries = [];
    for (const profile of patient ? [patient] : profiles) {
      entries.push(...profileAssignments(profile));
      for (const task of profile.followUps || []) {
        const due = window.clinicBooking.formatDate(task.date, { dateStyle: "medium" });
        entries.push({
          eventType: "follow-up", action: task.reason, occurredAt: task.updatedAt,
          patientId: profile.id, patientName: profile.name, contact: profile.contact,
          details: [`Due ${due}`, profile.clinicianName, task.notes].filter(Boolean).join(" · "),
          status: task.completed ? "Completed" : "Open",
        });
      }
    }
    for (const event of events) {
      // Prefer explicit links over demographics, which can change after a visit.
      const owner = activityOwner(event, byReference);
      const id = canonicalId(event.patientId) || owner?.id;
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
        occurredAt: record.kind === "condition" && record.updatedAt ? record.updatedAt : record.date,
        status: files.length ? `${files.length} ${files.length === 1 ? "file" : "files"} attached` : "Recorded",
      });
    }
    return { entries, patient };
  }

  async function saveProfile(profile, current, removingTooth = "") {
    await transaction(removingTooth ? ["profiles", "records"] : "profiles", "readwrite", (store, tx) => {
      if (!current?.id) return store.add(profile);
      const stored = store.get(profile.id);
      stored.onsuccess = () => {
        if (!stored.result || stored.result.updatedAt !== current.updatedAt || stored.result.removedAt !== current.removedAt) return tx.abort();
        if (!removingTooth) return store.put(profile);
        const records = tx.objectStore("records").index("patient").getAll(profile.id);
        records.onsuccess = () => {
          const linked = [...records.result, ...Object.values(stored.result.appointmentTeeth || {})];
          if (linked.some((item) => toothNumbers(item).includes(removingTooth))) return tx.abort();
          store.put(profile);
        };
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
    const activeTab = root.querySelector("#active-patients");
    const removedTab = root.querySelector("#removed-patients");
    const detail = root.querySelector("#patient-detail");
    const message = root.querySelector("#patients-message");
    const profileForm = document.querySelector("#patient-profile-form");
    const matchHelp = profileForm.querySelector("#profile-match-help");
    const matchInstructions = matchHelp.textContent;
    const mergeForm = document.querySelector("#patient-merge-form");
    const mergeTarget = mergeForm.elements.destination;
    const mergePhone = mergeForm.elements.phone;
    const mergeName = mergeForm.elements.verifiedName;
    const verifyCorrection = mergeForm.elements.verifiedCorrection;
    const phoneSummary = mergeForm.querySelector("#merge-phones");
    const mergeSubmit = mergeForm.querySelector("[type=submit]");
    const extraForm = document.querySelector("#extra-tooth-form");
    const removeExtra = extraForm.querySelector("#remove-extra-tooth");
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
    let references = new Map();
    let removed = [];
    let showingRemoved = false;
    let selected = null;
    let editingProfile = null;
    let mergeSource = null;
    let mergeCandidates = [];
    let editingExtra = null;
    let recordPatient = null;
    let procedurePatient = null;
    let editingProcedure = null;
    let linkingRecord = null;
    let dentalPatientId = null;
    let dentition = "permanent";
    let chartView = "front";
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
      const url = new URL(location.href);
      for (const key of ["patient", "appointment", "installment", "record"]) url.searchParams.delete(key);
      openedRecord = null;
      if (entry) {
        const [kind, ...id] = entry.key.split(":");
        url.searchParams.set(kind, id.join(":"));
      }
      history.replaceState(history.state, "", url);
    }

    function switchDirectory(showRemoved) {
      if (showRemoved === showingRemoved) return;
      showingRemoved = showRemoved;
      announce("");
      search.value = "";
      updateReference(null);
      refresh();
    }

    function renderDirectory() {
      activeTab.setAttribute("aria-pressed", String(!showingRemoved));
      removedTab.setAttribute("aria-pressed", String(showingRemoved));
      removedTab.querySelector("span").textContent = removed.length;
      const term = search.value.trim().toLocaleLowerCase();
      const results = (showingRemoved ? removed : entries).filter((entry) => matchesPatient(entry, term));
      directory.replaceChildren();
      if (!results.length) {
        const empty = showingRemoved ? "No removed profiles." : "No active patients.";
        directory.append(element("p", term ? "No patients match this search." : empty, "workspace-empty"));
      }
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
        row.append(element("strong", entry.name), element("span", [entry.id || "Profile pending", ...profilePhones(entry)].join(" · ")));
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

    function automaticMatches(fields) {
      return matchNumber(fields.contact) ? entries.filter((item) => samePatient(fields, item, editingProfile)) : [];
    }

    function previewMatch() {
      const fields = Object.fromEntries(new FormData(profileForm));
      const matches = automaticMatches(fields);
      const [match] = matches;
      const conflict = match && (conflictingDetails(fields, match) || conflictingDetails(editingProfile, match));
      if (!match) matchHelp.textContent = matchInstructions;
      else if (matches.length > 1) matchHelp.textContent = "Several profiles match. Review them and use Merge to.";
      else if (conflict) matchHelp.textContent = `The email or birth date differs from the profile for ${match.name} · ${match.id}.`;
      else matchHelp.textContent = `Saving will merge these details into ${match.name} · ${match.id}. The existing patient ID and phone numbers will be kept.`;
      matchHelp.classList.toggle("has-match", Boolean(match));
      matchHelp.classList.toggle("has-conflict", Boolean(conflict) || matches.length > 1);
    }

    function openProfileForm(entry = null) {
      editingProfile = entry ? { ...entry } : null;
      profileForm.reset();
      profileForm.querySelector("h2").textContent = entry?.id ? "Edit patient profile" : "New patient profile";
      for (const field of ["name", "contact", "email", "birthDate", "notes"]) profileForm.elements[field].value = entry?.[field] || "";
      profileForm.elements.birthDate.max = booking.dateKey();
      previewMatch();
      announce("", false, profileForm.querySelector("[data-dialog-message]"));
      profileForm.closest("dialog").showModal();
      profileForm.elements.name.focus();
    }

    function profileLabel(entry) {
      return [entry.name, entry.contact, entry.birthDate && formatDate(entry.birthDate), entry.id || "Profile pending"].filter(Boolean).join(" · ");
    }

    async function changeProfileStatus(entry) {
      const restoring = Boolean(entry.removedAt);
      const action = restoring ? "Restore profile" : "Remove profile";
      if (!await window.clinicDialogs.confirm({
        title: action + "?",
        message: profileLabel(entry) + (restoring
          ? ". Return this profile and its follow-ups to the active lists?"
          : ". This hides the profile and its follow-ups. Appointments, payments, notes and files are kept. You can restore it from Removed."),
        accept: action,
        danger: !restoring,
      })) return;
      const { key, sources, ...profile } = entry;
      profile.updatedAt = new Date(Math.max(Date.now(), (Date.parse(entry.updatedAt) || 0) + 1)).toISOString();
      if (restoring) delete profile.removedAt;
      else profile.removedAt = profile.updatedAt;
      try {
        await saveProfile(profile, entry);
      } catch {
        announce("The profile could not be updated. Check for changes in another tab and try again.", true);
        return refresh();
      }
      window.dispatchEvent(new Event("clinic:follow-ups-changed"));
      window.clinicHistory?.record({
        eventType: "record", category: "Patient profile", patientId: entry.id,
        patientName: entry.name, contact: entry.contact,
        action: restoring ? "Profile restored" : "Profile removed",
      });
      if (!root.isConnected) return;
      search.value = "";
      showingRemoved = false;
      updateReference(restoring ? entry : null);
      announce(restoring ? `Restored ${entry.name}.` : `Removed ${entry.name}. You can restore the profile from Removed.`);
      await refresh();
      root.scrollTop = 0;
    }

    function updateMergePhone() {
      const target = mergeCandidates.find((entry) => entry.id === mergeTarget.value);
      const phones = target ? profilePhones(target, mergeSource) : [];
      mergePhone.replaceChildren(...phones.map((number) => new Option(number, number)));
      if (!phones.length) mergePhone.add(new Option(target ? "No number on file" : "Choose a profile first", ""));
      mergePhone.disabled = phones.length < 2;
      phoneSummary.textContent = phones.length ? `Numbers to keep · ${phones.join(" · ")}`
        : target ? "Neither record has a phone number." : "All phone numbers will stay on the selected profile.";
      const correction = Boolean(target && !canMerge(mergeSource, target));
      verifyCorrection.checked = false;
      verifyCorrection.required = correction;
      verifyCorrection.disabled = verifyCorrection.closest("label").hidden = !correction;
      mergeSubmit.disabled = !target;
    }

    function filterMergeTargets() {
      const term = mergeForm.elements.filter.value.trim().toLocaleLowerCase();
      mergeCandidates = entries.filter((item) => canMerge(mergeSource, item, mergeName.value));
      const matches = mergeCandidates.filter((entry) => matchesPatient(entry, term));
      mergeTarget.replaceChildren(new Option(matches.length ? "Choose a profile" : "No matching profiles", ""));
      for (const entry of matches) mergeTarget.add(new Option(profileLabel(entry), entry.id));
      updateMergePhone();
    }

    function openMergeForm(entry) {
      mergeSource = entry;
      mergeForm.reset();
      mergeName.value = entry.name;
      mergeForm.querySelector("#merge-source").textContent = `Merge from · ${profileLabel(entry)}`;
      announce("", false, mergeForm.querySelector("[data-dialog-message]"));
      filterMergeTargets();
      mergeForm.closest("dialog").showModal();
      if (mergeCandidates.length) mergeTarget.focus();
      else {
        mergeName.focus();
        mergeName.select();
      }
    }

    mergeName.addEventListener("input", filterMergeTargets);
    mergeForm.elements.filter.addEventListener("input", filterMergeTargets);
    mergeTarget.addEventListener("change", updateMergePhone);
    mergeForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const source = mergeSource;
      const target = mergeCandidates.find((entry) => entry.id === mergeTarget.value);
      if (!canMerge(source, target, mergeName.value) || mergeSubmit.disabled) return;
      const correction = canMerge(source, target) ? "" : mergeName.value.trim();
      if (correction && !verifyCorrection.checked) return;
      const contact = mergePhone.value;
      const phones = profilePhones(target, source);
      const error = mergeForm.querySelector("[data-dialog-message]");
      const differentBirthDates = source.birthDate && target.birthDate && source.birthDate !== target.birthDate;
      const accepted = await window.clinicDialogs.confirm({
        title: differentBirthDates ? "Dates of birth differ. Merge anyway?"
          : correction ? "Correct the name and merge?" : "Merge these patient records?",
        message: [
          `Move ${profileLabel(source)} into ${profileLabel(target)}.`,
          correction && `The chart will use “${target.name}”. The original spelling stays in the merge history.`,
          phones.length && `Keep ${phones.join(" and ")}. Primary phone · ${contact}.`,
          "The selected profile keeps its ID. This cannot be undone.",
        ].filter(Boolean).join(" "),
        accept: "Merge records", danger: true,
      });
      if (!accepted) return;
      if (!entries.includes(source) || !entries.includes(target)) {
        return announce("The directory changed. Close this window and review both entries again.", true, error);
      }
      mergeSubmit.disabled = true;
      try {
        await mergeProfiles(source, target, contact, correction);
      } catch (err) {
        announce("Merge canceled. Check for changes or a phone number linked to another profile. Both records are unchanged.", true, error);
        return;
      } finally { mergeSubmit.disabled = false; }
      mergeForm.closest("dialog").close();
      if (!root.isConnected) return;
      search.value = "";
      updateReference(target);
      announce(`Records merged into ${target.name} · ${target.id}.`);
      refresh(true);
    });

    function fillToothSpaces(position = "") {
      const set = extraForm.elements.dentition.value;
      const select = extraForm.elements.position;
      select.replaceChildren(new Option("Choose a location", ""));
      for (const [start, name] of [[0, "Upper arch"], [2, "Lower arch"]]) {
        const group = element("optgroup");
        group.label = name;
        for (const [key, space] of spaces) {
          if (space.set === set && space.side >= start && space.side < start + 2) {
            group.append(new Option(space.label, key));
          }
        }
        select.append(group);
      }
      select.value = position;
    }

    function openExtraForm(entry, extra = null, linked = false) {
      const { key, sources, ...profile } = entry;
      const id = extra?.id || `E${profile.nextExtraTooth || 1}`;
      editingExtra = { profile, id, existing: Boolean(extra) };
      extraForm.reset();
      extraForm.elements.dentition.value = dentition;
      fillToothSpaces(extra?.position);
      extraForm.elements.description.value = extra?.description || "";
      extraForm.querySelector("h2").textContent = `${extra ? "Edit" : "Add"} extra tooth ${id}`;
      extraForm.querySelector("#extra-tooth-description").textContent = `${profile.name} · ` + (linked
        ? `${id} has linked history. You can move it without losing its records.`
        : `${id} is a label for this patient only. Standard tooth numbers stay the same.`);
      removeExtra.hidden = !extra || linked;
      extraForm.querySelector("[type=submit]").textContent = extra ? "Save changes" : "Add tooth";
      announce("", false, extraForm.querySelector("[data-dialog-message]"));
      extraForm.closest("dialog").showModal();
      extraForm.elements.position.focus();
    }

    async function saveExtraTooth(remove = false) {
      const { profile, id, existing } = editingExtra;
      const position = extraForm.elements.position.value;
      const description = extraForm.elements.description.value.trim();
      const error = extraForm.querySelector("[data-dialog-message]");
      if (remove) {
        if (!existing || removeExtra.hidden || !await window.clinicDialogs.confirm({
          title: `Remove extra tooth ${id}?`, message: `Remove ${id} from ${profile.name}’s chart?`,
          accept: "Remove tooth", danger: true,
        })) return;
      } else if (spaces.get(position)?.set !== extraForm.elements.dentition.value) {
        return announce("Choose a location for the extra tooth.", true, error);
      }
      const extraTeeth = [...(profile.extraTeeth || [])];
      const tooth = { id, position, description };
      if (!existing) extraTeeth.push(tooth);
      else {
        const index = extraTeeth.findIndex((item) => item.id === id);
        if (remove) extraTeeth.splice(index, 1);
        else extraTeeth[index] = tooth;
      }
      const updated = { ...profile, extraTeeth, updatedAt: new Date().toISOString() };
      if (!existing) updated.nextExtraTooth = (profile.nextExtraTooth || 1) + 1;
      const submit = extraForm.querySelector("[type=submit]");
      submit.disabled = removeExtra.disabled = true;
      try {
        await saveProfile(updated, profile, remove ? id : "");
        extraForm.closest("dialog").close();
        if (!root.isConnected) return;
        const patient = entries.find((item) => item.id === profile.id);
        if (patient) Object.assign(patient, updated);
        if (selected?.id !== profile.id) return;
        if (remove) selectedTooth = "";
        announce(`Extra tooth ${id} ${remove ? "removed" : existing ? "updated" : "added"}.`);
        renderDetails(false, remove ? "" : id);
      } catch (err) {
        announce("The chart could not be updated. Reopen it to check for changes or linked records.", true, error);
      } finally { submit.disabled = removeExtra.disabled = false; }
    }

    function roster() {
      try { return booking.readSettings().dentists.filter((dentist) => dentist.active); }
      catch (error) { return []; }
    }

    function assignmentPanel(entry, log) {
      const panel = element("details", "", "assignment-history");
      const summary = element("summary", "Clinician assignment history");
      const count = element("span", "", "workspace-chip");
      summary.append(count);
      const visitChanges = log.filter((item) => item.eventType === "assignment" && activityOwner(item, references) === entry);
      const timestamp = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
      const body = element("div", "", "assignment-body");
      panel.append(summary, body);
      function render() {
        const changes = [...profileAssignments(entry), ...visitChanges].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
        count.textContent = changes.length;
        body.replaceChildren();
        if (!changes.length) {
          body.append(element("p", "No assignment changes recorded yet.", "workspace-muted"));
          return;
        }
        const rows = element("ul", "", "patient-history");
        for (const change of changes.slice(0, 3)) {
          rows.append(historyRow(change.details, timestamp.format(new Date(change.occurredAt)), change.status));
        }
        const link = element("a", "View all assignments", "workspace-link");
        link.href = `history.html?patient=${encodeURIComponent(entry.id)}&type=assignment`;
        link.dataset.adminRoute = "";
        body.append(rows, link);
      }
      render();
      return { panel, render };
    }

    function clinicianField(entry, onChange) {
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
        profile.updatedAt = new Date(Math.max(Date.now(), (Date.parse(entry.updatedAt) || 0) + 1)).toISOString();
        assignClinician(profile, clinician);
        select.disabled = true;
        try {
          await saveProfile(profile, entry);
          Object.assign(entry, profile);
          if (select.isConnected) {
            hint.textContent = clinician ? "Saved for new notes and records." : "Assignment cleared.";
            hint.classList.add("is-saved");
            onChange();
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
      fillToothPicker(entryForm.elements.tooth, entry, selection, updateNoteFields);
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
      fillToothPicker(procedureForm.elements.tooth, entry, record || selection);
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
        await writeChartRecord(record.patientId, [], (store, tx) => {
          const request = store.get(record.id);
          request.onsuccess = () => {
            if (request.result?.patientId !== record.patientId) return tx.abort();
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
      if (record.kind === "visit" && !showFiles) row.append(linkToothButton(record));
      if (allowRemoveRecord) row.append(removeRecordButton(record));
      return row;
    }

    function linkToothButton(record) {
      const linked = toothNumbers(record).length > 0;
      const link = button(linked ? "Change teeth" : "Link teeth", "table-button dialog-trigger tooth-link", () => {
        if (!selected?.id) return;
        linkingRecord = { record, profile: { ...selected } };
        linkForm.querySelector("h2").textContent = linked ? "Change linked teeth" : "Link teeth";
        linkForm.querySelector("#tooth-link-description").textContent = [selected.name, record.title, formatDate(record.date)].join(" · ");
        fillToothPicker(linkForm.elements.tooth, selected, record, () => {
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
          await writeChartRecord(record.patientId, [], (store, tx) => {
            const request = store.get(record.id);
            request.onsuccess = () => {
              if (request.result?.patientId !== record.patientId) return tx.abort();
              store.delete(record.id);
            };
            return request;
          });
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

    function conditionEditor(entry, numbers, current, onSaved, bulk = false) {
      const editor = element("div", "", "condition-editor");
      const label = element("label", "Tooth condition");
      const select = element("select", "", "booking-select");
      select.id = "tooth-condition";
      const before = new Map(numbers.map((number) => [number, current.get(number)]));
      const conditionOf = (number) => before.get(number)?.condition || "unset";
      const values = new Set(numbers.map(conditionOf));
      if (values.size !== 1) {
        const placeholder = new Option(numbers.length ? "Mixed conditions" : "Select teeth first", "");
        placeholder.disabled = true;
        select.add(placeholder);
      }
      for (const [key, name] of conditions) select.add(new Option(name, key));
      select.value = values.size === 1 ? conditionOf(numbers[0]) : "";
      select.disabled = !numbers.length;
      label.append(select);
      const swatch = element("span", "", "condition-swatch");
      swatch.setAttribute("aria-hidden", "true");
      const status = element("p", "", "booking-feedback is-error");
      status.setAttribute("role", "alert");
      status.hidden = true;
      const caption = bulk && numbers.length ? `Apply to ${numbers.length} ${numbers.length === 1 ? "tooth" : "teeth"}` : "Save condition";
      const save = button(caption, "table-button is-primary save-condition", async () => {
        const value = select.value;
        const changed = numbers.filter((number) => conditionOf(number) !== value);
        if (!changed.length || !conditions.has(value)) return;
        save.disabled = select.disabled = true;
        const updatedAt = new Date().toISOString();
        const updates = changed.map((number) => ({
          id: createId("REC"), patientId: entry.id, teeth: [number], kind: "condition",
          date: booking.dateKey(), updatedAt, condition: value,
          title: value === "unset" ? "Condition cleared" : `Marked as ${conditions.get(value)}`,
          notes: before.get(number) ? `Previously ${conditions.get(conditionOf(number)).toLowerCase()}` : "",
        }));
        try {
          // Check every selected tooth and commit the whole selection atomically.
          await writeChartRecord(entry.id, numbers, (store, tx) => {
            const stored = store.index("patient").getAll(entry.id);
            stored.onsuccess = () => {
              const latest = latestConditions(stored.result);
              if (numbers.some((number) => latest.get(number)?.id !== before.get(number)?.id)) return tx.abort();
              for (const update of updates) store.add(update);
            };
            return stored;
          });
        } catch (error) {
          select.disabled = save.disabled = false;
          announce("No conditions were saved. Reopen the chart and check for changes.", true, status);
          return;
        }
        notifyChange();
        if (editor.isConnected) onSaved(updates);
        else if (root.isConnected && selected?.id === entry.id) renderDetails();
      });
      function preview() {
        swatch.dataset.condition = select.value || "mixed";
        save.disabled = !select.value || numbers.every((number) => conditionOf(number) === select.value);
      }
      select.addEventListener("change", preview);
      preview();
      editor.append(swatch, label, save, status);
      return editor;
    }

    function dentalChart(entry, records, focusTooth) {
      const chart = patientTeeth(entry);
      const panel = element("section", "", "workspace-panel patient-section dental-chart");
      panel.setAttribute("aria-labelledby", "dental-title");
      const header = element("div", "", "workspace-heading-row");
      const title = element("h3", "Dental chart");
      title.id = "dental-title";
      const switcher = element("div", "", "dentition-switch");
      switcher.setAttribute("role", "group");
      switcher.setAttribute("aria-label", "Teeth to display");
      const viewSwitch = element("div", "", "dentition-switch chart-views");
      viewSwitch.setAttribute("role", "group");
      viewSwitch.setAttribute("aria-label", "Dental chart view");
      const body = element("div", "", "dental-body");
      const chartInfo = element("div", "", "dental-info");
      const diagram = element("div", "", "dental-diagram");
      diagram.setAttribute("role", "toolbar");
      diagram.setAttribute("aria-label", "Choose a tooth with the arrow keys, then press Enter");
      diagram.addEventListener("keydown", (event) => {
        const current = event.target.closest("[data-tooth]");
        if (!current || event.altKey || event.ctrlKey || event.metaKey) return;
        const controls = [...diagram.querySelectorAll("[data-tooth]")];
        const index = controls.indexOf(current);
        const upper = archNumbers(0).length;
        const lower = controls.length - upper;
        // Up and down go to the nearest opposite tooth even with unequal arches.
        const opposite = index < upper
          ? upper + Math.floor((index + .5) * lower / upper)
          : Math.floor((index - upper + .5) * upper / lower);
        const moves = {
          ArrowLeft: index - 1, ArrowRight: index + 1,
          ArrowUp: opposite, ArrowDown: opposite,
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
      const currentConditions = latestConditions(records);
      const selection = new Set();
      let selecting = false;
      for (const record of records) {
        for (const number of toothNumbers(record)) {
          if (!byTooth.has(number)) byTooth.set(number, []);
          byTooth.get(number).push(record);
        }
      }
      if (dentalPatientId !== entry.id) {
        dentalPatientId = entry.id;
        selectedTooth = "";
        const numbers = [...byTooth.keys(), ...(entry.extraTeeth || []).map((item) => item.id)];
        dentition = numbers.length && numbers.every((id) => chart.get(id)?.set === "primary") ? "primary" : "permanent";
      }
      const requested = focusTooth || toothNumbers(records.find((record) => record.id === openedRecord))[0];
      if (chart.has(requested)) selectedTooth = requested;
      if (selectedTooth) {
        if (chart.has(selectedTooth)) dentition = chart.get(selectedTooth).set;
        else selectedTooth = "";
      }

      const guidance = element("p", "", "workspace-muted");
      function beginSelection(numbers) {
        selecting = true;
        selectedTooth = "";
        for (const id of numbers) selection.add(id);
        draw();
      }
      function exitSelection() {
        selecting = false;
        selection.clear();
        draw();
      }
      const multiple = button("Select multiple", "table-button select-multiple", () => {
        if (selecting) exitSelection();
        else beginSelection(selectedTooth ? [selectedTooth] : []);
      });
      const quickSelect = element("div", "", "arch-shortcuts");
      quickSelect.append(element("strong", "Select an entire arch"),
        element("p", "Choose an arch, then deselect any teeth to leave out before saving.", "workspace-muted"));
      const shortcuts = element("div", "", "tooth-actions");
      for (const [jaw, start] of [["Upper", 0], ["Lower", 2]]) {
        shortcuts.append(button(`${jaw} arch`, "table-button", () => {
          beginSelection(archNumbers(start));
          bulkEditor.querySelector("select").focus({ preventScroll: true });
          selectionBar.scrollIntoView({ block: "nearest" });
        }));
      }
      quickSelect.append(shortcuts);

      function archNumbers(start) {
        return [start, start + 1].flatMap((side) => quadrantNumbers(chart, side, dentition));
      }
      const selectionBar = element("div", "", "tooth-selection");
      const feedback = element("p", "", "booking-feedback chart-feedback");
      feedback.setAttribute("role", "status");
      feedback.hidden = true;
      const selectedNumbers = element("strong");
      selectedNumbers.setAttribute("role", "status");
      const selectionActions = element("div", "", "tooth-actions");
      const clear = button("Clear", "table-button", () => {
        selectedTooth = "";
        if (chartView === "wireframe") {
          exitSelection();
          shortcuts.querySelector("button").focus({ preventScroll: true });
          quickSelect.scrollIntoView({ block: "nearest" });
          return;
        }
        selection.clear();
        updateSelection();
        diagram.querySelector('[tabindex="0"]').focus();
      });
      const addNote = button("Procedure note", "secondary-btn", () => openProcedureForm(entry, null, [...selection]));
      const addVisit = button("Record procedure", "primary-btn", () => openRecordForm(entry, "visit", [...selection]));
      selectionActions.append(clear, addNote, addVisit);
      const bulkEditor = element("div", "", "bulk-editor");
      selectionBar.append(selectedNumbers, selectionActions, bulkEditor);

      function conditionsSaved(updates) {
        for (const update of updates) {
          const number = update.teeth[0];
          currentConditions.set(number, update);
          if (!byTooth.has(number)) byTooth.set(number, []);
          byTooth.get(number).unshift(update);
        }
        draw();
        const changed = updates.map((item) => item.teeth[0]);
        announce(`${updates[0].title} · ${toothLabel(changed)}`, false, feedback);
        panel.querySelector("#tooth-condition")?.focus({ preventScroll: true });
      }

      function updateSelection() {
        feedback.hidden = true;
        quickSelect.hidden = chartView !== "wireframe" || selection.size > 0;
        bulkEditor.replaceChildren(conditionEditor(entry, [...selection], currentConditions, conditionsSaved, true));
        selectedNumbers.textContent = selection.size ? toothLabel([...selection]) : "No teeth selected";
        clear.disabled = addNote.disabled = addVisit.disabled = !selection.size;
        diagram.querySelectorAll("[data-tooth]").forEach((control) => {
          control.setAttribute("aria-pressed", String(selection.has(control.dataset.tooth)));
        });
      }

      function chooseTooth(number, control) {
        if (!selecting) {
          if (selectedTooth !== number) return showTooth(number, true);
          showTooth("");
        } else {
          if (selection.has(number)) selection.delete(number);
          else selection.add(number);
          updateSelection();
        }
        diagram.querySelector('[tabindex="0"]').tabIndex = -1;
        control.tabIndex = 0;
      }

      function showTooth(number, reveal = false) {
        feedback.hidden = true;
        selectedTooth = number;
        quickSelect.hidden = chartView !== "wireframe" || Boolean(number);
        const tooth = chart.get(number);
        diagram.querySelectorAll("[data-tooth]").forEach((control, index) => {
          control.setAttribute("aria-pressed", String(control.dataset.tooth === number));
          control.tabIndex = (number ? control.dataset.tooth === number : index === 0) ? 0 : -1;
        });
        history.replaceChildren();
        history.hidden = !tooth;
        if (!tooth) return;
        const heading = element("div", "", "workspace-heading-row");
        const name = element("div");
        const label = element("h4", tooth.extra ? `Extra tooth ${number}` : toothLabel(number));
        label.id = "tooth-heading";
        name.append(label, element("p", tooth.details || `${tooth.name} · ${tooth.type}`, "workspace-muted"));
        const actions = element("div", "", "tooth-actions");
        actions.append(
          button("Add note", "primary-btn dialog-trigger add-tooth-note", () => openRecordForm(entry, "note", number)),
          button("Record procedure", "secondary-btn dialog-trigger record-treatment", () => openRecordForm(entry, "visit", number)),
        );
        if (tooth.extra) {
          const linked = byTooth.has(number) || Object.values(entry.appointmentTeeth || {}).some((ids) => toothNumbers(ids).includes(number));
          actions.append(button("Edit extra tooth", "table-button dialog-trigger edit-extra-tooth",
            () => openExtraForm(entry, tooth.extra, linked)));
        }
        heading.append(name, actions);
        history.append(heading, conditionEditor(entry, [number], currentConditions, conditionsSaved));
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
        if (chartView === "wireframe" && dentition === "primary") {
          history.append(button("Back to teeth", "table-button back-to-teeth", () => {
            const active = diagram.querySelector('[aria-pressed="true"]');
            diagram.querySelector('[tabindex="0"]').tabIndex = -1;
            active.tabIndex = 0;
            active.focus({ preventScroll: true });
            active.scrollIntoView({ block: "center" });
          }));
        }
        if (reveal) heading.scrollIntoView({ block: "nearest" });
      }

      function draw() {
        const arch = chartView === "wireframe";
        quickSelect.hidden = true;
        multiple.textContent = selecting ? "Exit selection" : "Select multiple";
        multiple.setAttribute("aria-pressed", String(selecting));
        body.dataset.view = chartView;
        viewSwitch.querySelectorAll("button").forEach((tab) => tab.setAttribute("aria-pressed", String(tab.dataset.view === chartView)));
        guidance.textContent = selecting ? "Choose teeth to set a condition or record one procedure. Select a tooth again to remove it."
          : "Select a tooth to review its history or add a note. Select it again to deselect.";
        selectionBar.hidden = !selecting;
        addExtra.hidden = selecting;
        for (const tab of switcher.querySelectorAll("button")) {
          tab.setAttribute("aria-pressed", String(tab.dataset.set === dentition));
          tab.classList.toggle("has-records", [...chart].some(([id, tooth]) => tooth.set === tab.dataset.set && (tooth.extra || byTooth.has(id))));
        }
        diagram.replaceChildren();
        diagram.dataset.set = dentition;
        const layout = quadrants.map((_, side) => quadrantNumbers(chart, side, dentition));
        const points = arch ? [0, 2].flatMap((start) => archPoints(dentition, layout[start].length + layout[start + 1].length)) : [];
        let point = 0;
        for (const [index, quadrant] of quadrants.entries()) {
          const group = element("div", "", "dental-quadrant");
          group.setAttribute("role", "group");
          group.setAttribute("aria-label", quadrant.name);
          if (!arch) {
            group.style.setProperty("--tooth-count", layout[index].length);
            group.append(element("span", quadrant.name, "quadrant-name"));
          }
          else group.style.aspectRatio = `212 / ${arches[dentition].depth}`;
          for (const number of layout[index]) {
            const tooth = chart.get(number);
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
            if (tooth.extra) control.classList.add("extra-tooth");
            if (arch) drawCrown(control, tooth, index, points[point++]);
            else control.innerHTML = toothDrawing(tooth.type, tooth.name.startsWith("Lower"));
            control.append(element("span", number));
            if (condition !== "unset") control.append(element("span", conditionName[0], "condition-code"));
            group.append(control);
          }
          diagram.append(group);
        }
        if (arch) {
          for (const [jaw, start] of [["Upper", 0], ["Lower", 2]]) {
            const numbers = archNumbers(start);
            const count = numbers.filter((id) => (currentConditions.get(id)?.condition || "unset") !== "unset").length;
            const label = element("div", "", "arch-label");
            label.append(element("strong", `${jaw} arch`), element("span", `${count} of ${numbers.length} charted`));
            diagram.append(label);
          }
          const axis = element("div", "", "arch-axis");
          axis.append(element("span", "Right"), element("span", "Left"));
          diagram.append(axis);
        }
        if (selecting) {
          history.hidden = true;
          history.replaceChildren();
          diagram.querySelectorAll(".tooth-button").forEach((item, index) => item.tabIndex = index === 0 ? 0 : -1);
          updateSelection();
        } else {
          bulkEditor.replaceChildren();
          showTooth(selectedTooth);
        }
      }

      for (const [view, name] of [["front", "Front view"], ["wireframe", "Wireframe"]]) {
        const control = button(name, "", () => {
          if (chartView === view) return;
          chartView = view;
          draw();
        });
        control.dataset.view = view;
        viewSwitch.append(control);
      }
      for (const set of ["permanent", "primary"]) {
        const tab = button(set === "permanent" ? "Permanent" : "Primary", "", () => {
          if (dentition === set) return;
          dentition = set;
          selectedTooth = "";
          draw();
        });
        tab.dataset.set = set;
        switcher.append(tab);
      }
      const chartTools = element("div", "", "tooth-actions chart-tools");
      const addExtra = button("Add extra tooth", "table-button dialog-trigger add-extra-tooth", () => openExtraForm(entry));
      chartTools.append(viewSwitch, switcher, multiple);
      header.append(title, addExtra);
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
      chartInfo.append(legend, selectionBar, feedback, key, quickSelect, history);
      body.append(diagram, chartInfo);
      panel.append(header, chartTools, guidance, body);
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
        const actions = element("div", "", "workspace-header-actions");
        const followUpLink = element("a", "Follow-ups", "table-button");
        followUpLink.href = `follow-ups.html?patient=${encodeURIComponent(entry.id)}`;
        followUpLink.dataset.adminRoute = "";
        const historyLink = element("a", "View history", "table-button is-primary chart-history-link");
        historyLink.href = `history.html?patient=${encodeURIComponent(entry.id)}`;
        historyLink.dataset.adminRoute = "";
        actions.append(followUpLink, historyLink);
        heading.append(actions);
      }
      const fields = element("dl", "", "chart-summary-list");
      const latest = visitRows.find((visit) => visit.completed)?.date;
      const nextDue = (entry.followUps || []).filter((task) => !task.completed).map((task) => task.date).sort()[0];
      for (const [label, value] of [
        ["Last completed visit", latest ? formatDate(latest) : "None yet"],
        ["Next appointment", nextDate ? formatDate(nextDate) : "None scheduled"],
        ...(entry.id ? [["Next follow-up", nextDue ? formatDate(nextDue) : "None pending"]] : []),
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
      if (entry.removedAt) {
        actions.append(button("Restore profile", "primary-btn dialog-trigger", () => changeProfileStatus(entry)));
        heading.append(title, actions);
        const date = formatDate(booking.dateKey(new Date(entry.removedAt)));
        profile.append(heading, element("p", `Removed ${date}. Restore this profile to access its chart, files and follow-ups.`, "patient-note"));
        detail.append(profile);
        if (scrollToChart) detail.scrollIntoView({ block: "nearest" });
        return;
      }
      actions.append(button(entry.id ? "Edit profile" : "Create profile",
        entry.id ? "table-button dialog-trigger" : "primary-btn dialog-trigger", () => openProfileForm(entry)));
      const exact = entries.some((item) => canMerge(entry, item));
      if (exact || entries.some((item) => canMerge(entry, item, item.name))) {
        actions.append(button(exact ? "Merge to" : "Correct name & merge", "table-button dialog-trigger", () => openMergeForm(entry)));
      }
      if (entry.id) {
        actions.append(button("Add record", "secondary-btn dialog-trigger", () => openRecordForm(entry)),
          button("Remove profile", "table-button is-danger dialog-trigger", () => changeProfileStatus(entry)));
      }
      heading.append(title, actions);
      profile.append(heading);
      const info = element("div", "", "patient-profile-info");
      const fields = element("dl", "", "patient-facts");
      const phones = profilePhones(entry);
      for (const [label, value] of [[phones.length > 1 ? "Primary phone" : "Phone", phones[0]],
        ["Other phones", phones.slice(1).join(" · ")], ["Email", entry.email], ["Date of birth", entry.birthDate ? formatDate(entry.birthDate) : ""]]) {
        if (!value) continue;
        const field = element("div");
        field.append(element("dt", label), element("dd", value));
        fields.append(field);
      }
      if (fields.childElementCount) info.append(fields);
      const logEntries = window.clinicHistory?.read() || [];
      const assignments = entry.id && assignmentPanel(entry, logEntries);
      if (entry.id) info.append(clinicianField(entry, assignments.render));
      if (info.childElementCount) profile.append(info);
      if (assignments) profile.append(assignments.panel);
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
      const links = new Set(patientLinks(entry));
      const today = booking.dateKey();
      let settings;
      let outstanding = 0;
      let nextDate = "";
      try { settings = booking.readSettings(); } catch (error) { settings = { dentists: [] }; }
      for (const { item, kind } of [...entry.sources].sort((a, b) => String(b.item.date || "").localeCompare(String(a.item.date || "")))) {
        if (kind === "appointment") {
          const unconfirmed = item.requested && item.requestStatus !== "confirmed";
          const status = unconfirmed ? (item.requestStatus === "declined" ? "Declined" : "Pending")
            : item.done ? "Completed" : booking.arrivalLabel(item) || (item.notHere ? "Not here" : "Scheduled");
          const clinician = item.dentistId ? booking.dentistName(settings, item.dentistId) : "";
          const arrival = booking.arrivalTime(item);
          const info = [formatDate(item.date), booking.scheduleLabel(item), clinician, item.done && arrival && `Arrived ${arrival}`].filter(Boolean).join(" · ");
          if (status === "Completed") addCompletedVisit(item.id, item.reason || "Appointment", item.date || "", clinician, info);
          else visitRows.push({ date: item.date || "", row: historyRow(item.reason || "Appointment", info, status) });
          if (!unconfirmed && !item.done
            && item.date >= today && (!nextDate || item.date < nextDate)) nextDate = item.date;
        } else if (Number.isFinite(Number(item.amount)) && Number.isFinite(Number(item.paid))) {
          const balance = Math.max(0, Number(item.amount) - Number(item.paid));
          outstanding += balance;
          paymentRows.push({ date: item.date || "", row: historyRow(item.service || "Installment", `${formatDate(item.date)} · ${currency.format(Number(item.paid))} paid of ${currency.format(Number(item.amount))}`, balance > 0.005 ? `${currency.format(balance)} due` : "Paid in full") });
        }
      }
      const liveAppointmentIds = new Set(entry.sources.filter((source) => source.kind === "appointment").map((source) => source.item.id));
      const recoveredVisits = new Set();
      for (const log of logEntries) {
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
      if (entry.mergedProfiles?.length) {
        const previous = element("details", "", "merged-profiles");
        previous.append(element("summary", `Merged records (${entry.mergedProfiles.length})`));
        for (const item of entry.mergedProfiles) {
          const info = [item.automatic && "Automatic match", profileLabel(item), item.correctedTo && `Name corrected to ${item.correctedTo}`, item.email, item.clinicianName, item.previousContact && `Previous phone ${item.previousContact}`];
          previous.append(element("p", [info.filter(Boolean).join(" · "), item.notes].filter(Boolean).join("\n"), "patient-note"));
        }
        profile.append(previous);
      }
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
        references = index.byReference;
        const params = new URLSearchParams(location.search);
        const reference = ["patient", "appointment", "installment"].find((key) => params.has(key));
        entries = index.entries;
        removed = index.removed;
        selected = reference ? index.byReference.get(`${reference}:${params.get(reference)}`) || null
          : showingRemoved ? removed[0] : entries.find((entry) => entry.id) || entries[0] || null;
        if (selected) showingRemoved = Boolean(selected.removedAt);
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

    for (const form of [profileForm, mergeForm, extraForm, entryForm, procedureForm, linkForm]) {
      form.querySelectorAll("[data-close-dialog]").forEach((item) => item.addEventListener("click", () => form.closest("dialog").close()));
    }
    newPatient.disabled = true;
    extraForm.elements.dentition.addEventListener("change", () => fillToothSpaces());
    extraForm.addEventListener("submit", (event) => {
      event.preventDefault();
      saveExtraTooth();
    });
    removeExtra.addEventListener("click", () => saveExtraTooth(true));
    newPatient.addEventListener("click", () => openProfileForm());
    activeTab.addEventListener("click", () => switchDirectory(false));
    removedTab.addEventListener("click", () => switchDirectory(true));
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

    profileForm.addEventListener("input", (event) => {
      if (event.target.name === "notes") return;
      announce("", false, profileForm.querySelector("[data-dialog-message]"));
      previewMatch();
    });
    profileForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const current = editingProfile;
      const fields = new FormData(profileForm);
      const { key, sources, ...profile } = current?.id ? current : newProfile();
      profile.updatedAt = new Date().toISOString();
      for (const name of ["name", "contact", "email", "birthDate", "notes"]) profile[name] = String(fields.get(name)).trim();
      const errorMessage = profileForm.querySelector("[data-dialog-message]");
      if (!profile.name) return announce("Enter the patient’s name.", true, errorMessage);
      if (current?.mergedProfiles?.length) {
        const phones = profilePhones(profile, current);
        profile.contact = phones[0] || "";
        profile.alternateContacts = phones.slice(1);
      }
      profile.links = [...new Set([...(current?.links || []), ...(current?.sources || []).flatMap((source) => [source.key, source.identity]),
        ...profilePhones(profile).map((number) => identity(profile.name, number))].filter(Boolean))];
      const submit = profileForm.querySelector("[type=submit]");
      submit.disabled = true;
      try {
        const saved = await saveOrMatchProfile(profile, current, automaticMatches(profile));
        profileForm.closest("dialog").close();
        if (!root.isConnected) return;
        updateReference({ key: `patient:${saved.id}` });
        search.value = "";
        announce(saved.id === profile.id ? "Patient profile saved."
          : `Matching details merged automatically into ${saved.name} · ${saved.id}.`);
        refresh(true);
      } catch (error) {
        const conflict = "That name and number already belong to a profile. Check Active and Removed before merging or restoring it.";
        announce(error instanceof ProfileConflict ? error.message : error.name === "ConstraintError" ? conflict
          : "The profile could not be saved. Reopen it if it was edited in another tab.", true, errorMessage);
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
          await writeChartRecord(profile.id, numbers, (store, tx) => {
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
        await writeChartRecord(record.patientId, record.teeth, (store) => store.add(record));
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
        await writeChartRecord(note.patientId, note.teeth, (store, tx) => {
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

  window.clinicPatients = { mount, readActivity, followUpList, saveFollowUp, changeKey, syncCompletedProfiles };
  // Include visits finished before automatic profiles were introduced. Also
  // retry if a previous visit was saved while patient storage was unavailable.
  if (canAccessAdmin) syncCompletedProfiles().catch((error) => {
    console.warn("Could not create profiles for completed visits.", error);
  });
})();
