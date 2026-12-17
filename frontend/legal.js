(() => {
  const get = (id) => document.getElementById(id);
  const legal = get("legal");
  if (window.PRIVACY_CONTACT)
    get("controller").textContent = window.PRIVACY_CONTACT;
  for (const button of document.querySelectorAll("[data-legal]")) {
    button.onclick = () => {
      const policy = button.dataset.legal === "policy";
      get("policy").hidden = !policy;
      get("terms").hidden = policy;
      get("legalTitle").textContent = policy
        ? "Política de privacidad"
        : "Términos y condiciones de uso";
      if (!legal.open) legal.showModal();
      legal.querySelector(".btn-close").focus();
      legal.scrollTop = 0;
    };
  }
  const form = get("form");
  function refresh() {
    const photo = get("photo");
    const needed = !photo.disabled && photo.files.length > 0;
    get("photoPermission").hidden = !needed;
    const check = form.elements.photoConsent;
    check.checked = false;
    check.disabled = !needed;
    check.required = needed;
  }
  form.addEventListener("change", (event) => {
    if (["photo", "kind"].includes(event.target.id)) refresh();
  });
  get("dialog").addEventListener("close", () => {
    form.elements.consent.checked = form.elements.terms.checked = false;
    get("photo").value = "";
    refresh();
  });
})();
