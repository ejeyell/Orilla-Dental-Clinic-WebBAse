(() => {
  let nextId = 0;

  // Short windows and large text can make one sheet impractical. Page by the
  // rendered grid rows so a field stays with its label, help and selected values.
  function fitEditor(dialog) {
    const form = dialog.querySelector("form");
    const pager = document.createElement("div");
    pager.className = "dialog-pages";
    pager.innerHTML = `
      <button class="secondary-btn" type="button">Back</button>
      <span role="status">1 / 2</span>
      <button class="secondary-btn" type="button">Next</button>`;
    pager.hidden = true;
    form.querySelector(".dialog-heading").after(pager);
    const [back, next] = pager.querySelectorAll("button");
    const status = pager.querySelector("span");
    let pages = [];
    let index = 0;

    function showPage(number, focus = false) {
      index = number;
      pages.forEach((fields, page) => {
        fields.forEach((field) => field.toggleAttribute("data-other-page", page !== index));
      });
      status.textContent = `${index + 1} / ${pages.length}`;
      status.setAttribute("aria-label", `Page ${index + 1} of ${pages.length}`);
      back.disabled = index === 0;
      next.disabled = index === pages.length - 1;
      dialog.scrollTop = 0;
      if (focus) {
        const control = pages[index].map((field) => field.querySelector(":is(input, select, textarea, button):enabled:not([hidden])")).find(Boolean);
        (control || (next.disabled ? back : next)).focus({ preventScroll: true });
      }
    }

    function layout(newMessage = false) {
      if (!dialog.open) return;
      changes.disconnect();
      const previous = pages[index]?.[0];
      form.querySelectorAll("[data-other-page]").forEach((item) => item.removeAttribute("data-other-page"));
      pager.hidden = true;
      pages = [];
      if (dialog.scrollHeight > dialog.clientHeight) {
        pager.hidden = false;
        const rows = [];
        // A file selection may be many screens tall. In paged layouts the
        // filename list becomes part of the grid so each name stays readable.
        const items = form.querySelectorAll(":scope > :not(.dialog-heading, .dialog-actions, .dialog-pages, [role=alert], .booking-feedback), .patient-file-selection > .workspace-heading-row, #patient-file-names > li");
        for (const item of items) {
          if (!item.offsetHeight) continue;
          let row = rows.at(-1);
          if (!row || row.top !== item.offsetTop) {
            row = { top: item.offsetTop, height: 0, fields: [] };
            rows.push(row);
          }
          row.height = Math.max(row.height, item.offsetHeight);
          row.fields.push(item);
        }
        const gap = parseFloat(getComputedStyle(form).rowGap);
        let available = rows.reduce((sum, row) => sum + row.height + gap, 0)
          - (dialog.scrollHeight - dialog.clientHeight) - 2;
        // On very small screens a long error can crowd out a whole field.
        // In that case show it on the first page instead of repeating it.
        const feedback = form.querySelector(":scope > :is([role=alert], .booking-feedback):not([hidden])");
        if (feedback && rows.some((row) => row.height + gap > available)) {
          available += feedback.offsetHeight + gap;
          rows.unshift({ height: feedback.offsetHeight, fields: [feedback] });
        }
        let used = 0;
        for (const row of rows) {
          if (!pages.length || used + row.height + gap > available) {
            pages.push([]);
            used = 0;
          }
          pages.at(-1).push(...row.fields);
          used += row.height + gap;
        }
        pager.hidden = pages.length < 2;
        if (!pager.hidden) {
          const active = pages.findIndex((fields) => fields.some((field) => field.contains(document.activeElement)));
          const prior = pages.findIndex((fields) => fields.includes(previous));
          const revealMessage = newMessage === true && pages[0].includes(feedback);
          showPage(revealMessage ? 0 : active >= 0 ? active : Math.max(0, prior));
        }
      }
      changes.observe(form, { subtree: true, childList: true, attributeFilter: ["hidden"] });
    }

    // Keep all controls in the form. Reveal the first invalid input before the
    // browser focuses it, even when Save was pressed on a different page.
    function revealInvalid(event) {
      if (pager.hidden) return;
      if (event.target === form.querySelector(":invalid")) {
        const page = pages.findIndex((fields) => fields.some((field) => field.contains(event.target)));
        if (page >= 0) showPage(page);
      } else if (event.target.closest("[data-other-page]")) {
        // A later invalid field on a different page cannot receive focus yet.
        event.preventDefault();
      }
    }
    const changes = new MutationObserver((records) => {
      if (records.some((record) => !pager.contains(record.target))) {
        layout(records.some((record) => record.target.matches("[role=alert], .booking-feedback")));
      }
    });
    back.addEventListener("click", () => showPage(index - 1, true));
    next.addEventListener("click", () => showPage(index + 1, true));
    form.addEventListener("invalid", revealInvalid, true);
    window.addEventListener("resize", layout);
    const page = document.querySelector(".main-panel");
    const leave = () => dialog.close();
    page?.addEventListener("clinic:page-leave", leave, { once: true });
    dialog.addEventListener("close", () => {
      changes.disconnect();
      page?.removeEventListener("clinic:page-leave", leave);
      window.removeEventListener("resize", layout);
      form.removeEventListener("invalid", revealInvalid, true);
      form.querySelectorAll("[data-other-page]").forEach((item) => item.removeAttribute("data-other-page"));
      pager.remove();
    }, { once: true });
    layout();
  }

  // The staff router replaces each page's dialog elements during navigation.
  document.addEventListener("toggle", (event) => {
    const dialog = event.target;
    if (dialog.matches("dialog.appointment-dialog[open]") && dialog.querySelector("input,select,textarea")) {
      fitEditor(dialog);
    }
  }, true);

  function prompt({ title, message, accept, cancel, danger }) {
    const dialog = document.createElement("dialog");
    const messageId = `clinic-prompt-message-${++nextId}`;
    dialog.className = "appointment-dialog clinic-prompt";
    dialog.dataset.sharedDialog = "";
    dialog.setAttribute("aria-label", title);
    dialog.setAttribute("aria-describedby", messageId);
    dialog.innerHTML = `
      <form method="dialog">
        <div class="dialog-heading"><h2></h2></div>
        <p class="dialog-description"></p>
        <div class="dialog-actions">
          <button class="cancel-btn" type="submit" value="cancel">Cancel</button>
          <button class="primary-btn" type="submit" value="accept"></button>
        </div>
      </form>`;
    dialog.querySelector("h2").textContent = title;
    const description = dialog.querySelector("p");
    description.id = messageId;
    description.textContent = message;
    const cancelButton = dialog.querySelector('[value="cancel"]');
    const acceptButton = dialog.querySelector('[value="accept"]');
    acceptButton.textContent = accept;
    acceptButton.classList.toggle("dialog-danger", Boolean(danger));
    cancelButton.hidden = !cancel;
    (cancel ? cancelButton : acceptButton).autofocus = true;
    const page = document.querySelector(".main-panel");
    const onLeave = () => dialog.close("cancel");
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        page?.removeEventListener("clinic:page-leave", onLeave);
        dialog.remove();
        resolve(dialog.returnValue === "accept");
      }, { once: true });
      page?.addEventListener("clinic:page-leave", onLeave, { once: true });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  window.clinicDialogs = {
    confirm: (options) => prompt({ ...options, cancel: true }),
    notice: (message) => prompt({ title: "Clinic notice", message, accept: "Close" }),
  };
})();
