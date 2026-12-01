/**
 * main.js
 * Renderização do cardápio, filtros, modal de personalização, animações e UI geral.
 */
(function () {
  "use strict";

  const RV = window.RV;
  const state = { category: "todos", cardQty: {}, modal: null };
  let observer;

  const escapeHtml = (value) =>
    String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");

  const categoryLabel = (id) =>
    RV.CATEGORIES.find((category) => category.id === id)?.label || id;

  function syncScroll() {
    const locked = ["cart-drawer", "product-modal", "checkout"].some((id) => {
      const el = document.getElementById(id);
      return el && el.classList.contains("is-open");
    });
    document.body.classList.toggle("no-scroll", locked);
  }
  RV.syncScroll = syncScroll;

  function toast(message) {
    const container = document.getElementById("toast");
    if (!container) return;
    const el = document.createElement("div");
    el.className = "toast";
    el.innerHTML = `<svg class="icon"><use href="#i-check"></use></svg><span>${escapeHtml(message)}</span>`;
    container.appendChild(el);
    requestAnimationFrame(() => el.classList.add("is-visible"));
    setTimeout(() => {
      el.classList.remove("is-visible");
      setTimeout(() => el.remove(), 350);
    }, 2600);
  }

  /* ------------------------------ Cardápio ------------------------------ */

  function skeletonCards() {
    return Array.from({ length: 8 })
      .map(
        () => `
        <div class="product-card skeleton-card" aria-hidden="true">
          <div class="skeleton skeleton--image"></div>
          <div class="skeleton skeleton--line"></div>
          <div class="skeleton skeleton--line skeleton--short"></div>
          <div class="skeleton skeleton--price"></div>
        </div>`
      )
      .join("");
  }

  function productCardHtml(product, index) {
    const qty = state.cardQty[product.id] || 1;
    return `
      <article class="product-card reveal" style="--delay:${Math.min(index * 55, 440)}ms" data-id="${product.id}">
        <button class="product-card__media" type="button" data-action="open" aria-label="Personalizar ${escapeHtml(product.name)}">
          <img src="${product.image || 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 900 700%22%3E%3Crect fill=%22%231c1c19%22 width=%22900%22 height=%22700%22/%3E%3Ctext x=%22450%22 y=%22360%22 text-anchor=%22middle%22 fill=%22%23d6a52a%22 font-family=%22Arial%22 font-size=%2232%22%3EFoto%20pendente%3C/text%3E%3C/svg%3E'}" alt="${escapeHtml(product.alt)}" loading="lazy" decoding="async" width="900" height="700" onerror="this.onerror=null;this.src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 900 700%22%3E%3Crect fill=%22%231c1c19%22 width=%22900%22 height=%22700%22/%3E%3Ctext x=%22450%22 y=%22360%22 text-anchor=%22middle%22 fill=%22%23d6a52a%22 font-family=%22Arial%22 font-size=%2232%22%3EFoto%20indispon%C3%ADvel%3C/text%3E%3C/svg%3E'">
          <span class="product-card__tag">${categoryLabel(product.category)}</span>
          ${product.imagePending ? '<span class="product-card__flag">Foto pendente</span>' : (product.options ? '<span class="product-card__flag">Personalizável</span>' : "")}
        </button>
        <div class="product-card__body">
          <h3><button type="button" data-action="open">${escapeHtml(product.name)}</button></h3>
          <p>${escapeHtml(product.description)}</p>
          <div class="product-card__footer">
            <strong class="price">${RV.money(product.price)}</strong>
            <div class="qty" role="group" aria-label="Quantidade de ${escapeHtml(product.name)}">
              <button type="button" data-action="dec" aria-label="Diminuir quantidade">−</button>
              <span data-qty>${qty}</span>
              <button type="button" data-action="inc" aria-label="Aumentar quantidade">+</button>
            </div>
          </div>
          <button class="btn btn--gold btn--add" type="button" data-action="open">
            ADICIONAR AO PEDIDO <svg class="icon"><use href="#i-arrow"></use></svg>
          </button>
        </div>
      </article>`;
  }

  function renderProducts() {
    const grid = document.getElementById("products-grid");
    if (!grid) return;
    grid.innerHTML = skeletonCards();

    window.setTimeout(() => {
      const list = RV.PRODUCTS.filter(
        (product) => state.category === "todos" || product.category === state.category
      );
      grid.innerHTML = list.map(productCardHtml).join("");
      const count = document.getElementById("menu-count");
      if (count) {
        count.textContent = `${list.length} ${list.length === 1 ? "opção" : "opções"} disponíveis`;
      }
      observeReveals(grid);
    }, 320);
  }

  function setCategory(category) {
    state.category = category;
    document.querySelectorAll("[data-category]").forEach((button) => {
      const active = button.dataset.category === category;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    renderProducts();
  }

  /* ------------------------------- Modal -------------------------------- */

  function modalState(productId, quantity, editingItem) {
    const options = {};
    const addons = {};
    let notes = "";

    if (editingItem) {
      Object.assign(options, editingItem.options || {});
      (editingItem.addons || []).forEach((addon) => {
        addons[addon.id] = addon.quantity;
      });
      notes = editingItem.notes || "";
    }

    return {
      productId,
      quantity: Math.max(1, quantity || 1),
      options,
      addons,
      notes,
      editingKey: editingItem ? editingItem.key : null,
    };
  }

  function selectedAddons() {
    const modal = state.modal;
    if (!modal) return [];
    return RV.addons()
      .filter((addon) => modal.addons[addon.id] > 0)
      .map((addon) => ({
        id: addon.id,
        name: addon.name,
        price: addon.price,
        quantity: modal.addons[addon.id],
      }));
  }

  function modalTotal() {
    const modal = state.modal;
    const product = RV.getProduct(modal.productId);
    const extras = selectedAddons().reduce((sum, addon) => sum + addon.price * addon.quantity, 0);
    return (product.price + extras) * modal.quantity;
  }

  function modalAddonsHtml() {
    const modal = state.modal;
    return RV.addons()
      .map((addon) => {
        const checked = modal.addons[addon.id] > 0;
        return `
        <div class="addon-row ${checked ? "is-checked" : ""}" data-addon-id="${addon.id}">
          <label class="addon-row__check">
            <input type="checkbox" data-role="addon-check" data-addon="${addon.id}" ${checked ? "checked" : ""}>
            <span class="addon-row__box"><svg class="icon"><use href="#i-check"></use></svg></span>
            <img src="${addon.image}" alt="" loading="lazy">
            <span class="addon-row__name">${escapeHtml(addon.name)}</span>
            <strong>+ ${RV.money(addon.price)}</strong>
          </label>
          <div class="qty qty--small" data-role="addon-qty" ${checked ? "" : "hidden"}>
            <button type="button" data-action="addon-dec" data-addon="${addon.id}" aria-label="Diminuir ${escapeHtml(addon.name)}">−</button>
            <span>${modal.addons[addon.id] || 1}</span>
            <button type="button" data-action="addon-inc" data-addon="${addon.id}" aria-label="Aumentar ${escapeHtml(addon.name)}">+</button>
          </div>
        </div>`;
      })
      .join("");
  }

  function modalOptionsHtml(product) {
    if (!product.options) return "";
    return product.options
      .map(
        (group) => `
        <fieldset class="option-group" data-option-group="${group.id}">
          <legend>${escapeHtml(group.label)} *</legend>
          <div class="option-pills">
            ${group.values
              .map(
                (value) => `
              <label class="option-pill ${state.modal.options[group.id] === value.label ? "is-selected" : ""}">
                <input type="radio" name="option-${group.id}" value="${escapeHtml(value.label)}" data-role="option" data-group="${group.id}" ${state.modal.options[group.id] === value.label ? "checked" : ""}>
                <span>${escapeHtml(value.label)}</span>
              </label>`
              )
              .join("")}
          </div>
          <small class="error" data-option-error="${group.id}"></small>
        </fieldset>`
      )
      .join("");
  }

  function renderModal() {
    const modalEl = document.getElementById("product-modal");
    const panel = document.getElementById("modal-panel");
    if (!modalEl || !panel || !state.modal) return;

    const product = RV.getProduct(state.modal.productId);
    const notesChips = ["Sem cebola", "Sem salada", "Pouca farofa", "Bem passado", "Retirar ingrediente"];

    panel.innerHTML = `
      <div class="modal__media">
        <img src="${product.image || 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 900 700%22%3E%3Crect fill=%22%231c1c19%22 width=%22900%22 height=%22700%22/%3E%3Ctext x=%22450%22 y=%22360%22 text-anchor=%22middle%22 fill=%22%23d6a52a%22 font-family=%22Arial%22 font-size=%2232%22%3EFoto%20pendente%3C/text%3E%3C/svg%3E'}" alt="${escapeHtml(product.alt)}" onerror="this.onerror=null;this.src='data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 900 700%22%3E%3Crect fill=%22%231c1c19%22 width=%22900%22 height=%22700%22/%3E%3Ctext x=%22450%22 y=%22360%22 text-anchor=%22middle%22 fill=%22%23d6a52a%22 font-family=%22Arial%22 font-size=%2232%22%3EFoto%20indispon%C3%ADvel%3C/text%3E%3C/svg%3E'">
        <span class="modal__badge">${categoryLabel(product.category)}</span>
      </div>
      <div class="modal__content">
        <button class="icon-btn modal__close" type="button" data-action="close" aria-label="Fechar personalização">
          <svg class="icon"><use href="#i-x"></use></svg>
        </button>
        <span class="section-kicker">MONTE SEU PEDIDO</span>
        <h2 id="modal-title">${escapeHtml(product.name)}</h2>
        <p class="modal__price">${RV.money(product.price)}</p>
        <p class="modal__description">${escapeHtml(product.description)}</p>

        ${modalOptionsHtml(product)}

        ${
          product.allowAddons
            ? `<fieldset class="option-group">
                <legend>Adicionais <small>(opcional — escolha quantos quiser)</small></legend>
                <div class="addon-list">${modalAddonsHtml()}</div>
              </fieldset>`
            : ""
        }

        <fieldset class="option-group">
          <legend>Observações</legend>
          <div class="chip-row">
            ${notesChips
              .map(
                (note) =>
                  `<button class="chip" type="button" data-action="note" data-note="${escapeHtml(note)}">${escapeHtml(note)}</button>`
              )
              .join("")}
          </div>
          <label class="field">
            <span>Escreva suas observações</span>
            <textarea rows="3" data-role="notes" placeholder="Ex.: sem cebola, ponto da carne, retirar algum ingrediente...">${escapeHtml(state.modal.notes)}</textarea>
          </label>
        </fieldset>

        <div class="modal__footer">
          <div class="qty qty--large" role="group" aria-label="Quantidade">
            <button type="button" data-action="qty-dec" aria-label="Diminuir quantidade">−</button>
            <span data-role="modal-qty">${state.modal.quantity}</span>
            <button type="button" data-action="qty-inc" aria-label="Aumentar quantidade">+</button>
          </div>
          <button class="btn btn--gold btn--block" type="button" data-action="add">
            ${state.modal.editingKey ? "SALVAR ALTERAÇÕES" : "ADICIONAR AO CARRINHO"} — <span data-role="modal-total">${RV.money(modalTotal())}</span>
          </button>
        </div>
      </div>`;

    modalEl.classList.add("is-open");
    modalEl.setAttribute("aria-hidden", "false");
    document.body.classList.add("no-scroll");
    panel.scrollTop = 0;
    panel.querySelector("[data-action='close']")?.focus();
  }

  function openProductModal(productId, quantity = 1, editingItem = null) {
    state.modal = modalState(productId, quantity, editingItem);
    renderModal();
  }
  RV.openProductModal = openProductModal;

  function closeModal() {
    const modalEl = document.getElementById("product-modal");
    if (!modalEl) return;
    modalEl.classList.remove("is-open");
    modalEl.setAttribute("aria-hidden", "true");
    state.modal = null;
    syncScroll();
  }

  function updateModalTotals() {
    const panel = document.getElementById("modal-panel");
    if (!panel) return;
    const qtyEl = panel.querySelector("[data-role='modal-qty']");
    const totalEl = panel.querySelector("[data-role='modal-total']");
    if (qtyEl) qtyEl.textContent = state.modal.quantity;
    if (totalEl) totalEl.textContent = RV.money(modalTotal());
  }

  function flyToCart(image) {
    const fab = document.getElementById("cart-fab");
    if (!image || !fab || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const from = image.getBoundingClientRect();
    const to = fab.getBoundingClientRect();
    const flyer = document.createElement("div");
    flyer.className = "fly-image";
    flyer.style.backgroundImage = `url("${image.src}")`;
    flyer.style.left = `${from.left}px`;
    flyer.style.top = `${from.top}px`;
    flyer.style.width = `${from.width}px`;
    flyer.style.height = `${from.height}px`;
    document.body.appendChild(flyer);
    const animation = flyer.animate(
      [
        { transform: "scale(1)", opacity: 0.95 },
        {
          transform: `translate(${to.left + to.width / 2 - (from.left + from.width / 2)}px, ${to.top + to.height / 2 - (from.top + from.height / 2)}px) scale(0.12)`,
          opacity: 0,
        },
      ],
      { duration: 620, easing: "cubic-bezier(.22,.9,.3,1)" }
    );
    animation.onfinish = () => flyer.remove();
  }

  function addModalToCart() {
    const modal = state.modal;
    if (!modal) return;
    const product = RV.getProduct(modal.productId);

    let valid = true;
    (product.options || []).forEach((group) => {
      const errorEl = document.querySelector(`[data-option-error="${group.id}"]`);
      if (!modal.options[group.id]) {
        valid = false;
        if (errorEl) errorEl.textContent = "Escolha uma opção para continuar.";
      } else if (errorEl) {
        errorEl.textContent = "";
      }
    });
    if (!valid) {
      toast("Escolha as opções obrigatórias antes de continuar.");
      return;
    }

    const notesEl = document.querySelector("[data-role='notes']");
    if (notesEl) modal.notes = notesEl.value.trim();

    const payload = {
      productId: product.id,
      name: product.name,
      image: product.image,
      alt: product.alt,
      unitPrice: product.price,
      quantity: modal.quantity,
      options: modal.options,
      addons: selectedAddons(),
      notes: modal.notes,
    };

    const sourceImage = document.querySelector(".modal__media img");
    const editingKey = modal.editingKey;

    if (editingKey) RV.Cart.updateItem(editingKey, payload);
    else RV.Cart.add(payload);

    closeModal();
    RV.Cart.bump();
    flyToCart(sourceImage);
    toast(editingKey ? "Item atualizado no carrinho." : `${product.name} adicionado ao carrinho.`);
  }

  /* ----------------------------- Animações ------------------------------ */

  function observeReveals(scope = document) {
    if (!observer) {
      if (!("IntersectionObserver" in window)) {
        scope.querySelectorAll(".reveal").forEach((el) => el.classList.add("is-visible"));
        return;
      }
      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-visible");
              observer.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
      );
    }
    scope.querySelectorAll(".reveal:not(.is-visible)").forEach((el) => observer.observe(el));
  }

  /* ------------------------------- Eventos ------------------------------ */

  function bindEvents() {
    document.addEventListener("click", (event) => {
      const categoryButton = event.target.closest("[data-category]");
      if (categoryButton) {
        setCategory(categoryButton.dataset.category);
        return;
      }

      const cardButton = event.target.closest("#products-grid [data-action]");
      if (cardButton) {
        const card = cardButton.closest("[data-id]");
        if (!card) return;
        const productId = card.dataset.id;
        const action = cardButton.dataset.action;
        if (action === "open") {
          openProductModal(productId, state.cardQty[productId] || 1);
          return;
        }
        if (action === "inc" || action === "dec") {
          const current = state.cardQty[productId] || 1;
          state.cardQty[productId] = Math.max(1, Math.min(99, current + (action === "inc" ? 1 : -1)));
          const label = card.querySelector("[data-qty]");
          if (label) label.textContent = state.cardQty[productId];
        }
        return;
      }

      const modalButton = event.target.closest("#product-modal [data-action]");
      if (modalButton && state.modal) {
        const action = modalButton.dataset.action;
        if (action === "close") closeModal();
        if (action === "qty-inc") {
          state.modal.quantity = Math.min(99, state.modal.quantity + 1);
          updateModalTotals();
        }
        if (action === "qty-dec") {
          state.modal.quantity = Math.max(1, state.modal.quantity - 1);
          updateModalTotals();
        }
        if (action === "addon-inc" || action === "addon-dec") {
          const id = modalButton.dataset.addon;
          const current = state.modal.addons[id] || 1;
          state.modal.addons[id] = Math.max(1, Math.min(20, current + (action === "addon-inc" ? 1 : -1)));
          const row = modalButton.closest("[data-addon-id]");
          const label = row && row.querySelector(".qty span");
          if (label) label.textContent = state.modal.addons[id];
          updateModalTotals();
        }
        if (action === "note") {
          const note = modalButton.dataset.note;
          const textarea = document.querySelector("[data-role='notes']");
          if (textarea) {
            textarea.value = textarea.value ? `${textarea.value.replace(/,\s*$/, "")}, ${note}` : note;
            textarea.focus();
          }
        }
        if (action === "add") addModalToCart();
        return;
      }

      const backdrop = event.target.closest("#product-modal .modal__backdrop");
      if (backdrop) closeModal();
    });

    document.addEventListener("change", (event) => {
      if (!state.modal) return;
      const target = event.target;
      if (target.dataset.role === "option") {
        state.modal.options[target.dataset.group] = target.value;
        const error = document.querySelector(`[data-option-error="${target.dataset.group}"]`);
        if (error) error.textContent = "";
        target.closest(".option-group")?.querySelectorAll(".option-pill").forEach((pill) => {
          pill.classList.toggle("is-selected", pill.contains(target));
        });
      }
      if (target.dataset.role === "addon-check") {
        const id = target.dataset.addon;
        const row = target.closest("[data-addon-id]");
        if (target.checked) {
          state.modal.addons[id] = state.modal.addons[id] || 1;
          row?.classList.add("is-checked");
          const qty = row?.querySelector("[data-role='addon-qty']");
          if (qty) qty.hidden = false;
        } else {
          delete state.modal.addons[id];
          row?.classList.remove("is-checked");
          const qty = row?.querySelector("[data-role='addon-qty']");
          if (qty) qty.hidden = true;
        }
        updateModalTotals();
      }
    });

    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      const modal = document.getElementById("product-modal");
      if (modal && modal.classList.contains("is-open")) return closeModal();
      if (RV.Checkout && RV.Checkout.isOpen()) return RV.Checkout.close();
      if (RV.Cart) RV.Cart.closeDrawer();
    });

    const navToggle = document.getElementById("nav-toggle");
    const nav = document.getElementById("site-nav");
    const navIcon = navToggle ? navToggle.querySelector("use") : null;
    const setNavOpen = (open) => {
      if (!navToggle || !nav) return;
      nav.classList.toggle("is-open", open);
      navToggle.setAttribute("aria-expanded", String(open));
      navToggle.setAttribute("aria-label", open ? "Fechar menu" : "Abrir menu");
      if (navIcon) navIcon.setAttribute("href", open ? "#i-x" : "#i-menu");
    };
    if (navToggle && nav) {
      navToggle.addEventListener("click", () => setNavOpen(!nav.classList.contains("is-open")));
      nav.addEventListener("click", (event) => {
        if (event.target.closest("a")) setNavOpen(false);
      });
      window.addEventListener("resize", () => {
        if (window.innerWidth > 860) setNavOpen(false);
      });
    }

    const navLinks = nav ? [...nav.querySelectorAll('a[href^="#"]')] : [];
    const navSections = navLinks
      .map((link) => ({ link, section: document.getElementById(link.getAttribute("href").slice(1)) }))
      .filter((item) => item.section);
    if (navSections.length) {
      let navTimer = null;
      const updateActiveLink = () => {
        const offset = (document.querySelector(".topbar")?.offsetHeight || 78) + 40;
        let active = navSections[0];
        navSections.forEach((item) => {
          if (item.section.getBoundingClientRect().top <= offset) active = item;
        });
        if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
          active = navSections[navSections.length - 1];
        }
        navSections.forEach((item) => {
          const on = item === active;
          item.link.classList.toggle("is-active", on);
          if (on) item.link.setAttribute("aria-current", "true");
          else item.link.removeAttribute("aria-current");
        });
      };
      window.addEventListener("scroll", () => {
        if (navTimer) return;
        navTimer = window.setTimeout(() => {
          navTimer = null;
          updateActiveLink();
        }, 80);
      }, { passive: true });
      window.addEventListener("resize", updateActiveLink);
      updateActiveLink();
    }

    document.querySelectorAll("[data-whatsapp]").forEach((el) => {
      el.href = RV.CONFIG.whatsappUrl;
    });

    document.querySelectorAll("[data-config]").forEach((el) => {
      const key = el.dataset.config;
      if (key === "city") el.textContent = RV.CONFIG.city;
      if (key === "phone") el.textContent = RV.CONFIG.whatsappDisplay;
      if (key === "address") el.textContent = RV.CONFIG.address;
      if (key === "hours") el.textContent = RV.CONFIG.hours;
      if (key === "verse-text") el.textContent = RV.CONFIG.verse.text;
      if (key === "verse-reference") el.textContent = RV.CONFIG.verse.reference;
    });

    document.querySelectorAll("[data-hero-order]").forEach((button) => {
      button.addEventListener("click", () => {
        document.getElementById("cardapio")?.scrollIntoView({ behavior: "smooth" });
      });
    });

    const year = document.getElementById("year");
    if (year) year.textContent = new Date().getFullYear();
  }

  bindEvents();
  setCategory("todos");
  observeReveals();

  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    });
  }
})();
