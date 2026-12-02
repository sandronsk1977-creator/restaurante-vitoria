/**
 * checkout.js
 * Finalização de pedido: grava no Supabase (sem WhatsApp).
 */
(function () {
  "use strict";

  const RV = (window.RV = window.RV || {});
  const PAYMENTS = {
    pix: "Pix",
    dinheiro: "Dinheiro",
    credito: "Cartão de crédito",
    debito: "Cartão de débito",
  };

  const emptyForm = () => ({
    name: "",
    phone: "",
    type: "retirada",
    address: "",
    neighborhood: "",
    reference: "",
    payment: "pix",
    needsChange: "nao",
    changeValue: "",
    notes: "",
  });

  const LAST_ORDER_KEY = "rv-last-order-v1";
  const state = {
    step: 1,
    form: emptyForm(),
    lastOrderSeq: null,
    lastOrderToken: null,
    tracking: null,
    trackingLoading: false,
    trackingError: "",
    saving: false,
    error: "",
  };
  let root;

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }

  async function prefillFromAccount() {
    try {
      const profile = RV.Account?.getProfile?.();
      const user = RV.Account?.getUser?.();
      if (profile?.name && !state.form.name) state.form.name = profile.name;
      if ((profile?.phone) && !state.form.phone) state.form.phone = profile.phone;
      if (!state.form.name && user?.user_metadata?.name) state.form.name = user.user_metadata.name;
    } catch (_) {}
  }

  async function open() {
    if (!root) return;
    state.step = 1;
    state.error = "";
    state.tracking = null;
    state.trackingError = "";
    state.trackingLoading = false;
    try {
      const saved = JSON.parse(localStorage.getItem(LAST_ORDER_KEY) || "null");
      state.lastOrderSeq = saved?.seq || null;
      state.lastOrderToken = saved?.token || null;
    } catch (_) {
      state.lastOrderSeq = null;
      state.lastOrderToken = null;
    }
    await prefillFromAccount();
    render();
    root.classList.add("is-open");
    root.setAttribute("aria-hidden", "false");
    document.body.classList.add("no-scroll");
    const first = root.querySelector("input, button, textarea");
    if (first) first.focus();
  }

  function close() {
    if (!root) return;
    root.classList.remove("is-open");
    root.setAttribute("aria-hidden", "true");
    if (RV.syncScroll) RV.syncScroll();
  }

  function isOpen() { return !!(root && root.classList.contains("is-open")); }

  function readForm() {
    if (!root) return state.form;
    const get = (name) => root.querySelector(`[name="${name}"]`);
    const checked = (name) => root.querySelector(`[name="${name}"]:checked`);
    state.form = {
      name: (get("name") && get("name").value.trim()) || "",
      phone: (get("phone") && get("phone").value.trim()) || "",
      type: (checked("type") && checked("type").value) || "retirada",
      address: (get("address") && get("address").value.trim()) || "",
      neighborhood: (get("neighborhood") && get("neighborhood").value.trim()) || "",
      reference: (get("reference") && get("reference").value.trim()) || "",
      payment: (checked("payment") && checked("payment").value) || "pix",
      needsChange: (checked("needsChange") && checked("needsChange").value) || "nao",
      changeValue: (get("changeValue") && get("changeValue").value.trim()) || "",
      notes: (get("notes") && get("notes").value.trim()) || "",
    };
    return state.form;
  }

  function validate(form) {
    const errors = {};
    if (form.name.length < 3) errors.name = "Informe o nome do cliente.";
    if (form.type === "entrega") {
      if (!form.address) errors.address = "Informe o endereço completo.";
      if (!form.neighborhood) errors.neighborhood = "Informe o bairro.";
      if (!form.reference) errors.reference = "Informe um ponto de referência.";
    }
    if (form.payment === "dinheiro" && form.needsChange === "sim") {
      const value = Number(String(form.changeValue).replace(",", "."));
      if (!value || value <= 0) errors.changeValue = "Informe o valor necessário de troco.";
      else if (value < RV.Cart.totals().total) errors.changeValue = "O valor para troco deve ser maior ou igual ao total do pedido.";
    }
    return errors;
  }

  function showErrors(errors) {
    root.querySelectorAll("[data-error-for]").forEach((el) => { el.textContent = errors[el.dataset.errorFor] || ""; });
    const firstKey = Object.keys(errors)[0];
    if (firstKey) {
      const field = root.querySelector(`[name="${firstKey}"]`);
      if (field) field.focus();
    }
  }

  function headerHtml() {
    const step = state.step;
    return `
      <header class="checkout__header">
        <div>
          <span class="section-kicker">FINALIZAR PEDIDO</span>
          <h2 id="checkout-title">${step === 1 ? "Seus dados" : step === 2 ? "Revise seu pedido" : "Pedido enviado!"}</h2>
        </div>
        <button class="icon-btn" type="button" data-action="close" aria-label="Fechar finalização">
          <svg class="icon"><use href="#i-x"></use></svg>
        </button>
      </header>
      <ol class="steps" aria-label="Etapas do pedido">
        <li class="${step >= 1 ? "is-active" : ""}"><span>1</span> Dados</li>
        <li class="${step >= 2 ? "is-active" : ""}"><span>2</span> Revisão</li>
        <li class="${step >= 3 ? "is-active" : ""}"><span>3</span> PDV</li>
      </ol>`;
  }

  function formHtml() {
    const f = state.form;
    const user = RV.Account?.getUser?.();
    return `
      <form class="checkout-form" novalidate>
        ${!user ? `<div class="form-info" style="margin-bottom:12px;">Você pode finalizar como visitante. Se entrar na sua conta, o pedido ficará salvo em "Meus pedidos".</div>` : ""}
        <fieldset class="form-block">
          <legend>1. Identificação</legend>
          <label class="field">
            <span>Nome do cliente *</span>
            <input type="text" name="name" autocomplete="name" placeholder="Como podemos chamar você?" value="${escapeHtml(f.name)}">
            <small class="error" data-error-for="name"></small>
          </label>
          <label class="field">
            <span>Telefone</span>
            <input type="tel" name="phone" autocomplete="tel" placeholder="(00) 00000-0000" value="${escapeHtml(f.phone)}">
          </label>
        </fieldset>

        <fieldset class="form-block">
          <legend>2. Tipo de pedido *</legend>
          <div class="choice-row">
            <label class="choice ${f.type === "retirada" ? "is-selected" : ""}">
              <input type="radio" name="type" value="retirada" ${f.type === "retirada" ? "checked" : ""}>
              <span><svg class="icon"><use href="#i-bag"></use></svg> Retirada</span>
            </label>
            <label class="choice ${f.type === "entrega" ? "is-selected" : ""}">
              <input type="radio" name="type" value="entrega" ${f.type === "entrega" ? "checked" : ""}>
              <span><svg class="icon"><use href="#i-pin"></use></svg> Entrega</span>
            </label>
          </div>
        </fieldset>

        <fieldset class="form-block delivery-fields ${f.type === "entrega" ? "is-visible" : ""}" id="delivery-fields">
          <legend>3. Endereço de entrega</legend>
          <label class="field">
            <span>Endereço completo *</span>
            <input type="text" name="address" autocomplete="street-address" placeholder="Rua, número, complemento" value="${escapeHtml(f.address)}">
            <small class="error" data-error-for="address"></small>
          </label>
          <div class="field-grid">
            <label class="field">
              <span>Bairro *</span>
              <input type="text" name="neighborhood" placeholder="Seu bairro" value="${escapeHtml(f.neighborhood)}">
              <small class="error" data-error-for="neighborhood"></small>
            </label>
            <label class="field">
              <span>Ponto de referência *</span>
              <input type="text" name="reference" placeholder="Próximo a..." value="${escapeHtml(f.reference)}">
              <small class="error" data-error-for="reference"></small>
            </label>
          </div>
        </fieldset>

        <fieldset class="form-block">
          <legend>${f.type === "entrega" ? "4" : "3"}. Forma de pagamento *</legend>
          <div class="choice-row choice-row--pay">
            ${Object.entries(PAYMENTS).map(([value, label]) => `
              <label class="choice ${f.payment === value ? "is-selected" : ""}">
                <input type="radio" name="payment" value="${value}" ${f.payment === value ? "checked" : ""}>
                <span>${label}</span>
              </label>`).join("")}
          </div>
          <div class="change-box ${f.payment === "dinheiro" ? "is-visible" : ""}" id="change-box">
            <p>Precisa de troco?</p>
            <div class="choice-row">
              <label class="choice ${f.needsChange === "nao" ? "is-selected" : ""}">
                <input type="radio" name="needsChange" value="nao" ${f.needsChange === "nao" ? "checked" : ""}><span>Não</span>
              </label>
              <label class="choice ${f.needsChange === "sim" ? "is-selected" : ""}">
                <input type="radio" name="needsChange" value="sim" ${f.needsChange === "sim" ? "checked" : ""}><span>Sim</span>
              </label>
            </div>
            <label class="field ${f.needsChange === "sim" ? "is-visible" : ""}" id="change-value-field">
              <span>Valor necessário para troco (R$)</span>
              <input type="number" min="0.01" step="0.01" name="changeValue" placeholder="Ex.: 50,00" value="${escapeHtml(f.changeValue)}">
              <small class="error" data-error-for="changeValue"></small>
            </label>
          </div>
        </fieldset>

        <fieldset class="form-block">
          <legend>${f.type === "entrega" ? "5" : "4"}. Observações gerais</legend>
          <label class="field">
            <span>Algo mais que devemos saber?</span>
            <textarea name="notes" rows="3" placeholder="Ex.: portaria, horário de entrega, detalhes do pedido...">${escapeHtml(f.notes)}</textarea>
          </label>
        </fieldset>

        <div class="checkout__actions">
          <button class="btn btn--ghost" type="button" data-action="close">VOLTAR AO CARDÁPIO</button>
          ${state.lastOrderToken ? `<button class="btn btn--ghost" type="button" data-action="track-last">ACOMPANHAR ÚLTIMO PEDIDO</button>` : ""}
          <button class="btn btn--gold" type="submit">CONTINUAR PARA REVISÃO <svg class="icon"><use href="#i-arrow"></use></svg></button>
        </div>
      </form>`;
  }

  function reviewHtml() {
    const f = state.form;
    const order = RV.Cart.items();
    const total = RV.Cart.totals().total;
    const user = RV.Account?.getUser?.();
    return `
      <div class="review">
        <div class="review__block">
          <h3>Resumo do pedido</h3>
          <div class="review__meta">
            <p><strong>Nome:</strong> ${escapeHtml(f.name)}</p>
            ${f.phone ? `<p><strong>Telefone:</strong> ${escapeHtml(f.phone)}</p>` : ""}
            <p><strong>Tipo:</strong> ${f.type === "entrega" ? "Entrega" : "Retirada"}</p>
            ${f.type === "entrega" ? `<p><strong>Endereço:</strong> ${escapeHtml(f.address)} — ${escapeHtml(f.neighborhood)}</p><p><strong>Referência:</strong> ${escapeHtml(f.reference)}</p>` : ""}
            <p><strong>Pagamento:</strong> ${PAYMENTS[f.payment]}${f.payment === "dinheiro" && f.needsChange === "sim" ? ` (troco para ${RV.money(f.changeValue)})` : ""}</p>
            ${f.notes ? `<p><strong>Observações:</strong> ${escapeHtml(f.notes)}</p>` : ""}
          </div>
        </div>

        <div class="review__block">
          <h3>Itens</h3>
          <ul class="review__items">
            ${order.map((item) => {
              const options = Object.values(item.options || {}).join(" • ");
              return `
                <li>
                  <div>
                    <strong>${item.quantity}x ${escapeHtml(item.name)}</strong>
                    ${options ? `<small>${escapeHtml(options)}</small>` : ""}
                    ${(item.addons || []).map((a) => `<small>+ ${escapeHtml(a.name)}${a.quantity > 1 ? ` × ${a.quantity}` : ""} — ${RV.money(a.price * a.quantity)}</small>`).join("")}
                    ${item.notes ? `<small>“${escapeHtml(item.notes)}”</small>` : ""}
                  </div>
                  <b>${RV.money(RV.Cart.itemSubtotal(item))}</b>
                </li>`;
            }).join("")}
          </ul>
        </div>

        <div class="review__total"><span>TOTAL DO PEDIDO</span><strong>${RV.money(total)}</strong></div>
        ${!user ? `<p class="review__note"><svg class="icon"><use href="#i-info"></use></svg> Pedido como visitante. Ao confirmar, você receberá um código para acompanhar o status. Se entrar na conta, o pedido também aparece em "Meus pedidos".</p>` : `<p class="review__note"><svg class="icon"><use href="#i-info"></use></svg> O pedido será enviado diretamente para o painel do restaurante. Você poderá acompanhar o status em "Minha conta".</p>`}
        ${state.error ? `<p class="form-error" style="margin-top:8px;">${escapeHtml(state.error)}</p>` : ""}

        <div class="checkout__actions">
          <button class="btn btn--ghost" type="button" data-action="back">VOLTAR</button>
          ${!user ? `<button class="btn btn--ghost" type="button" data-action="login">ENTRAR (OPCIONAL)</button>` : ""}
          <button class="btn btn--gold" type="button" data-action="send" ${state.saving ? "disabled" : ""}>${state.saving ? "ENVIANDO..." : "CONFIRMAR PEDIDO"}</button>
        </div>
      </div>`;
  }

  function statusClass(s) {
    s = String(s || "").toLowerCase();
    if (s.includes("cancel")) return "is-cancel";
    if (s.includes("entregue") || s.includes("pronto")) return "is-done";
    if (s.includes("prepara")) return "is-prep";
    return "is-wait";
  }

  function successHtml() {
    const seq = state.lastOrderSeq;
    const tracking = state.tracking || {};
    const status = tracking.status || "Aguardando confirmação";
    const items = Array.isArray(tracking.items) ? tracking.items : [];
    return `
      <div class="checkout-success">
        <div class="checkout-success__icon"><svg class="icon"><use href="#i-check"></use></svg></div>
        <h3>${seq ? `Pedido #${escapeHtml(seq)} enviado!` : "Pedido enviado!"}</h3>
        <p>Seu pedido foi registrado no painel do restaurante. Acompanhe o status abaixo.</p>
        ${state.lastOrderToken ? `
          <div class="account-order" style="text-align:left;">
            <div class="account-order__head">
              <div><strong>Status atual</strong><small>${escapeHtml(seq ? `Pedido #${seq}` : "")}</small></div>
              <span class="pdv-badge ${statusClass(status)}">${escapeHtml(status)}</span>
            </div>
            <div class="account-order__items">
              ${state.trackingLoading ? `<div><span>Atualizando...</span><span></span></div>` : ""}
              ${!state.trackingLoading && !items.length ? `<div><span>Nenhum item para exibir.</span><span></span></div>` : ""}
              ${items.map((it) => `<div><span>${Number(it.quantity || 1)}x ${escapeHtml(it.name || "Item")}</span><span>${RV.money(it.line_subtotal != null ? it.line_subtotal : Number(it.unit_price || 0) * Number(it.quantity || 1))}</span></div>`).join("")}
            </div>
            ${tracking.total != null ? `<div class="account-order__meta"><span>Total</span><span>${RV.money(tracking.total)}</span></div>` : ""}
          </div>
          ${state.trackingError ? `<p class="form-error" style="margin-top:8px;">${escapeHtml(state.trackingError)}</p>` : ""}
          <button class="btn btn--outline btn--block" type="button" data-action="track" ${state.trackingLoading ? "disabled" : ""}>ATUALIZAR STATUS</button>
        ` : ""}
        <button class="btn btn--gold" type="button" data-action="my-orders">ACOMPANHAR PEDIDO</button>
        <button class="btn btn--ghost" type="button" data-action="close">FECHAR</button>
      </div>`;
  }

  async function fetchTracking() {
    if (!state.lastOrderToken || !RV.sb) return;
    state.trackingLoading = true;
    state.trackingError = "";
    render();
    const { data, error } = await RV.sb.rpc("get_order_by_token", { p_token: state.lastOrderToken });
    state.trackingLoading = false;
    if (error) {
      state.trackingError = "Não foi possível atualizar o status agora. Tente novamente.";
      render();
      return;
    }
    const row = Array.isArray(data) ? data[0] : data;
    if (row) {
      state.tracking = {
        status: row.status || "Aguardando confirmação",
        total: row.total,
        items: Array.isArray(row.items) ? row.items : [],
      };
    }
    render();
  }

  function friendlyOrderError(err) {
    const msg = String(err?.message || "");
    if (/Produto inválido|indisponível/i.test(msg)) return "Um dos itens ficou indisponível. Atualize o carrinho e tente novamente.";
    if (/Adicional inválido|não permitido como adicional/i.test(msg)) return "Um dos adicionais ficou indisponível. Revise o carrinho.";
    if (/Valor para troco|troco deve ser/i.test(msg)) return "O valor para troco deve ser maior ou igual ao total do pedido.";
    if (/Endereço incompleto/i.test(msg)) return "Complete o endereço de entrega (rua e bairro).";
    if (/Telefone inválido/i.test(msg)) return "Informe um telefone válido.";
    if (/Método de pagamento inválido/i.test(msg)) return "Escolha uma forma de pagamento válida.";
    if (/Pedido sem itens/i.test(msg)) return "Seu carrinho está vazio.";
    if (/Muitos pedidos/i.test(msg)) return msg;
    if (/Quantidade|limite/i.test(msg)) return "Revise as quantidades do pedido.";
    if (/Could not find the function|schema cache|does not exist/i.test(msg)) return "O serviço de pedidos ainda não está configurado no Supabase. Tente novamente mais tarde.";
    return "Não foi possível enviar o pedido. Tente novamente.";
  }

  function render() {
    if (!root) return;
    const panel = root.querySelector(".checkout__panel");
    panel.innerHTML = headerHtml() + (state.step === 1 ? formHtml() : state.step === 2 ? reviewHtml() : successHtml());
    panel.scrollTop = 0;
  }

  async function send() {
    if (state.saving) return;
    if (!RV.Cart.totals().count) return;
    if (!RV.sb) {
      state.error = "Serviço de pedidos indisponível. Tente novamente mais tarde.";
      render();
      return;
    }
    state.saving = true;
    state.error = "";
    render();

    const f = state.form;
    const cartItems = RV.Cart.items();
    const items = cartItems.map((item) => ({
      productId: item.productId,
      quantity: Number(item.quantity || 1),
      options: Object.assign({}, item.options || {}),
      addons: (item.addons || []).map((a) => ({
        productId: a.id || a.productId || "",
        quantity: Number(a.quantity || 1),
      })),
      notes: item.notes || "",
    }));

    const deliveryAddress = f.type === "entrega"
      ? { street: f.address, neighborhood: f.neighborhood, reference: f.reference }
      : {};

    const payment = { method: PAYMENTS[f.payment] || f.payment };
    if (f.payment === "dinheiro" && f.needsChange === "sim") {
      const change = Number(String(f.changeValue).replace(",", "."));
      if (Number.isFinite(change) && change > 0) payment.changeFor = change.toFixed(2);
    }

    const { data, error } = await RV.sb.rpc("create_public_order", {
      p_customer_name: f.name,
      p_customer_phone: f.phone || "",
      p_service_type: f.type === "entrega" ? "Entrega" : "Retirada",
      p_delivery_address: deliveryAddress,
      p_notes: f.notes || "",
      p_items: items,
      p_payment: payment,
    });

    state.saving = false;
    if (error) {
      console.error("Erro ao criar pedido", error);
      state.error = friendlyOrderError(error);
      render();
      return;
    }

    const order = data && typeof data === "object" ? data : {};
    state.lastOrderSeq = order.seq || null;
    state.lastOrderToken = order.access_token || null;
    state.tracking = { status: order.status || "Aguardando confirmação", items: [] };
    state.trackingError = "";
    try {
      if (state.lastOrderToken) {
        localStorage.setItem(LAST_ORDER_KEY, JSON.stringify({
          seq: state.lastOrderSeq,
          token: state.lastOrderToken,
          createdAt: Date.now(),
        }));
      }
    } catch (_) { /* armazenamento indisponível: acompanhamento segue na sessão */ }

    RV.Cart.clear();
    state.step = 3;
    render();
    if (state.lastOrderToken) fetchTracking();
  }

  function bind() {
    root = document.getElementById("checkout");
    if (!root) return;

    root.addEventListener("submit", (event) => {
      event.preventDefault();
      const form = readForm();
      const errors = validate(form);
      showErrors(errors);
      if (Object.keys(errors).length) return;
      state.step = 2;
      state.error = "";
      render();
    });

    root.addEventListener("change", (event) => {
      if (["type", "payment", "needsChange"].includes(event.target.name)) {
        readForm();
        render();
      }
    });

    root.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const action = button.dataset.action;
      if (action === "close") close();
      if (action === "back") { readForm(); state.step = 1; render(); }
      if (action === "login") { readForm(); RV.Account?.open?.("login"); }
      if (action === "send") await send();
      if (action === "track") await fetchTracking();
      if (action === "track-last") { state.step = 3; state.tracking = null; render(); await fetchTracking(); }
      if (action === "my-orders") { close(); RV.Account?.open?.(RV.Account?.getUser?.() ? "orders" : "login"); }
    });
  }

  bind();
  RV.Checkout = { open, close, isOpen };
})();