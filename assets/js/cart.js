/**
 * cart.js
 * Estado do carrinho, persistência em LocalStorage e painel lateral do carrinho.
 */
(function () {
  "use strict";

  const RV = (window.RV = window.RV || {});
  const STORAGE_KEY = "restaurante-vitoria-cart-v1";
  const IMG_FALLBACK =
    "data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 900 700%22%3E%3Crect fill=%22%231c1c19%22 width=%22900%22 height=%22700%22/%3E%3Ctext x=%22450%22 y=%22360%22 text-anchor=%22middle%22 fill=%22%23d6a52a%22 font-family=%22Arial%22 font-size=%2232%22%3EFoto%20indispon%C3%ADvel%3C/text%3E%3C/svg%3E";

  // Fallback de imagem sem handler inline (compatível com CSP script-src 'self').
  document.addEventListener(
    "error",
    (event) => {
      const img = event.target;
      if (!img || img.tagName !== "IMG" || !img.dataset.fallbackSrc || img.dataset.fallbackApplied) return;
      img.dataset.fallbackApplied = "1";
      img.src = img.dataset.fallbackSrc;
    },
    true
  );

  const els = {};
  let items = [];

  function readStorage() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      return Array.isArray(saved) ? saved : [];
    } catch (_) {
      return [];
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (_) {
      /* armazenamento indisponível: o carrinho segue funcionando na sessão */
    }
  }

  function makeKey(data) {
    return [
      data.productId,
      JSON.stringify(data.options || {}),
      JSON.stringify(data.addons || []),
      (data.notes || "").trim(),
    ].join("::");
  }

  function itemSubtotal(item) {
    const extras = (item.addons || []).reduce(
      (sum, addon) => sum + addon.price * addon.quantity,
      0
    );
    return (item.unitPrice + extras) * item.quantity;
  }

  function totals() {
    return items.reduce(
      (acc, item) => {
        acc.count += item.quantity;
        acc.total += itemSubtotal(item);
        return acc;
      },
      { count: 0, total: 0 }
    );
  }

  function emit() {
    window.dispatchEvent(
      new CustomEvent("rv:cartchange", { detail: { items: items.slice(), ...totals() } })
    );
  }

  function commit() {
    persist();
    emit();
    render();
  }

  function add(data) {
    const key = makeKey(data);
    const existing = items.find((item) => item.key === key);
    if (existing) {
      existing.quantity += data.quantity;
    } else {
      items.push({ ...data, key });
    }
    commit();
  }

  function updateItem(key, data) {
    const index = items.findIndex((item) => item.key === key);
    if (index === -1) return;
    items[index] = { ...data, key: makeKey(data) };
    commit();
  }

  function updateQuantity(key, quantity) {
    const item = items.find((entry) => entry.key === key);
    if (!item) return;
    item.quantity = Math.max(1, Math.min(99, Number(quantity) || 1));
    commit();
  }

  function remove(key) {
    items = items.filter((item) => item.key !== key);
    commit();
  }

  function clear() {
    items = [];
    commit();
  }

  function optionsText(item) {
    return Object.values(item.options || {}).join(" • ");
  }

  function addonsHtml(item) {
    if (!item.addons || !item.addons.length) return "";
    return `<ul class="cart-item__addons">${item.addons
      .map(
        (addon) =>
          `<li>${escapeHtml(addon.name)}${addon.quantity > 1 ? ` × ${addon.quantity}` : ""} <span>+ ${RV.money(addon.price * addon.quantity)}</span></li>`
      )
      .join("")}</ul>`;
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function render() {
    if (!els.list) return;
    const { count, total } = totals();

    if (els.fabLabel) {
      els.fabLabel.textContent = `CARRINHO • ${count} ${count === 1 ? "ITEM" : "ITENS"} • ${RV.money(total)}`;
    }

    if (!items.length) {
      els.list.innerHTML = `
        <div class="cart-empty">
          <div class="cart-empty__icon"><svg class="icon"><use href="#i-cart"></use></svg></div>
          <h3>Seu carrinho está vazio</h3>
          <p>Escolha um prato delicioso no cardápio e monte seu pedido.</p>
          <button class="btn btn--outline" type="button" data-action="close-and-menu">VER CARDÁPIO</button>
        </div>`;
    } else {
      els.list.innerHTML = items
        .map(
          (item) => `
          <article class="cart-item" data-key="${escapeHtml(item.key)}">
            <img src="${escapeHtml(item.image || IMG_FALLBACK)}" data-fallback-src="${escapeHtml(IMG_FALLBACK)}" alt="${escapeHtml(item.alt || item.name)}" loading="lazy">
            <div class="cart-item__info">
              <div class="cart-item__top">
                <h3>${escapeHtml(item.name)}</h3>
                <button class="icon-btn" type="button" data-action="remove" aria-label="Remover ${escapeHtml(item.name)} do carrinho">
                  <svg class="icon"><use href="#i-trash"></use></svg>
                </button>
              </div>
              ${optionsText(item) ? `<p class="cart-item__option">${escapeHtml(optionsText(item))}</p>` : ""}
              ${addonsHtml(item)}
              ${item.notes ? `<p class="cart-item__note">“${escapeHtml(item.notes)}”</p>` : ""}
              <div class="cart-item__bottom">
                <div class="qty qty--small" role="group" aria-label="Quantidade de ${escapeHtml(item.name)}">
                  <button type="button" data-action="dec" aria-label="Diminuir quantidade">−</button>
                  <span>${item.quantity}</span>
                  <button type="button" data-action="inc" aria-label="Aumentar quantidade">+</button>
                </div>
                <strong>${RV.money(itemSubtotal(item))}</strong>
              </div>
              <button class="link-btn" type="button" data-action="edit">
                <svg class="icon"><use href="#i-edit"></use></svg> EDITAR ITEM
              </button>
            </div>
          </article>`
        )
        .join("");
    }

    if (els.total) els.total.textContent = RV.money(total);
    if (els.count) {
      els.count.textContent = `${count} ${count === 1 ? "item" : "itens"}`;
    }
    if (els.checkoutBtn) els.checkoutBtn.disabled = count === 0;
    if (els.fab) els.fab.classList.toggle("is-empty", count === 0);
  }

  function openDrawer() {
    if (!els.drawer) return;
    els.drawer.classList.add("is-open");
    els.drawer.setAttribute("aria-hidden", "false");
    if (els.backdrop) els.backdrop.classList.add("is-visible");
    document.body.classList.add("no-scroll");
    const close = els.drawer.querySelector("[data-action='close']");
    if (close) close.focus();
  }

  function closeDrawer() {
    if (!els.drawer) return;
    els.drawer.classList.remove("is-open");
    els.drawer.setAttribute("aria-hidden", "true");
    if (els.backdrop) els.backdrop.classList.remove("is-visible");
    if (RV.syncScroll) RV.syncScroll();
  }

  function bind() {
    els.fab = document.getElementById("cart-fab");
    els.fabLabel = document.getElementById("cart-fab-label");
    els.drawer = document.getElementById("cart-drawer");
    els.backdrop = document.getElementById("cart-backdrop");
    els.list = document.getElementById("cart-items");
    els.total = document.getElementById("cart-total");
    els.count = document.getElementById("cart-count");
    els.checkoutBtn = document.getElementById("checkout-start");

    if (els.fab) els.fab.addEventListener("click", openDrawer);
    if (els.backdrop) els.backdrop.addEventListener("click", closeDrawer);

    if (els.drawer) {
      els.drawer.addEventListener("click", (event) => {
        const button = event.target.closest("[data-action]");
        if (!button) return;
        const action = button.dataset.action;
        const article = button.closest("[data-key]");
        const key = article && article.dataset.key;

        if (action === "close") closeDrawer();
        if (action === "close-and-menu") {
          closeDrawer();
          document.getElementById("cardapio")?.scrollIntoView({ behavior: "smooth" });
        }
        if (action === "remove") remove(key);
        if (action === "inc") {
          const item = items.find((entry) => entry.key === key);
          if (item) updateQuantity(key, item.quantity + 1);
        }
        if (action === "dec") {
          const item = items.find((entry) => entry.key === key);
          if (item) updateQuantity(key, item.quantity - 1);
        }
        if (action === "edit") {
          const item = items.find((entry) => entry.key === key);
          if (item && RV.openProductModal) {
            closeDrawer();
            RV.openProductModal(item.productId, item.quantity, item);
          }
        }
      });
    }

    if (els.checkoutBtn) {
      els.checkoutBtn.addEventListener("click", () => {
        if (!items.length) return;
        closeDrawer();
        if (RV.Checkout) RV.Checkout.open();
      });
    }

    window.addEventListener("rv:cartchange", () => {
      if (els.drawer && els.drawer.classList.contains("is-open")) render();
    });
  }

  items = readStorage();
  bind();
  render();

  RV.Cart = {
    add,
    updateItem,
    updateQuantity,
    remove,
    clear,
    totals,
    items: () => items.slice(),
    itemSubtotal,
    openDrawer,
    closeDrawer,
    render,
    bump() {
      if (!els.fab) return;
      els.fab.classList.remove("is-bumping");
      void els.fab.offsetWidth;
      els.fab.classList.add("is-bumping");
    },
  };
})();
