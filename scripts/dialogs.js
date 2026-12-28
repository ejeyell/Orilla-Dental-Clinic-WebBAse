(() => {
  let nextId = 0;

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
