/**
 * checkout.js
 * Fluxo de finalização: identificação, revisão e envio do pedido pelo WhatsApp.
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
    type: "retirada",
    address: "",
    neighborhood: "",
    reference: "",
    payment: "pix",
    needsChange: "nao",
    changeValue: "",
    notes: "",
  });

  const state = { step: 1, form: emptyForm() };
  let root;

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function open() {
    if (!root) return;
    state.step = 1;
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

  function isOpen() {
    return !!(root && root.classList.contains("is-open"));
  }

  function readForm() {
    if (!root) return state.form;
    const get = (name) => root.querySelector(`[name="${name}"]`);
    const checked = (name) => root.querySelector(`[name="${name}"]:checked`);
    state.form = {
      name: (get("name") && get("name").value.trim()) || "",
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
      const value = Number(form.changeValue.replace(",", "."));
      if (!value || value <= 0) errors.changeValue = "Informe o valor necessário de troco.";
    }
    return errors;
  }

  function showErrors(errors) {
    root.querySelectorAll("[data-error-for]").forEach((el) => {
      el.textContent = errors[el.dataset.errorFor] || "";
    });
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
          <h2 id="checkout-title">${step === 1 ? "Seus dados" : step === 2 ? "Revise seu pedido" : "Quase lá!"}</h2>
        </div>
        <button class="icon-btn" type="button" data-action="close" aria-label="Fechar finalização">
          <svg class="icon"><use href="#i-x"></use></svg>
        </button>
      </header>
      <ol class="steps" aria-label="Etapas do pedido">
        <li class="${step >= 1 ? "is-active" : ""}"><span>1</span> Dados</li>
        <li class="${step >= 2 ? "is-active" : ""}"><span>2</span> Revisão</li>
        <li class="${step >= 3 ? "is-active" : ""}"><span>3</span> WhatsApp</li>
      </ol>`;
  }

  function formHtml() {
    const f = state.form;
    return `
      <form class="checkout-form" novalidate>
        <fieldset class="form-block">
          <legend>1. Identificação</legend>
          <label class="field">
            <span>Nome do cliente *</span>
            <input type="text" name="name" autocomplete="name" placeholder="Como podemos chamar você?" value="${escapeHtml(f.name)}">
            <small class="error" data-error-for="name"></small>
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
            ${Object.entries(PAYMENTS)
              .map(
                ([value, label]) => `
              <label class="choice ${f.payment === value ? "is-selected" : ""}">
                <input type="radio" name="payment" value="${value}" ${f.payment === value ? "checked" : ""}>
                <span>${label}</span>
              </label>`
              )
              .join("")}
          </div>
          <div class="change-box ${f.payment === "dinheiro" ? "is-visible" : ""}" id="change-box">
            <p>Precisa de troco?</p>
            <div class="choice-row">
              <label class="choice ${f.needsChange === "nao" ? "is-selected" : ""}">
                <input type="radio" name="needsChange" value="nao" ${f.needsChange === "nao" ? "checked" : ""}>
                <span>Não</span>
              </label>
              <label class="choice ${f.needsChange === "sim" ? "is-selected" : ""}">
                <input type="radio" name="needsChange" value="sim" ${f.needsChange === "sim" ? "checked" : ""}>
                <span>Sim</span>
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
          <button class="btn btn--gold" type="submit">CONTINUAR PARA REVISÃO <svg class="icon"><use href="#i-arrow"></use></svg></button>
        </div>
      </form>`;
  }

  function reviewHtml() {
    const f = state.form;
    const order = RV.Cart.items();
    const total = RV.Cart.totals().total;
    return `
      <div class="review">
        <div class="review__block">
          <h3>Resumo do pedido</h3>
          <div class="review__meta">
            <p><strong>Nome:</strong> ${escapeHtml(f.name)}</p>
            <p><strong>Tipo:</strong> ${f.type === "entrega" ? "Entrega" : "Retirada"}</p>
            ${
              f.type === "entrega"
                ? `<p><strong>Endereço:</strong> ${escapeHtml(f.address)} — ${escapeHtml(f.neighborhood)}</p>
                   <p><strong>Referência:</strong> ${escapeHtml(f.reference)}</p>`
                : ""
            }
            <p><strong>Pagamento:</strong> ${PAYMENTS[f.payment]}${
              f.payment === "dinheiro" && f.needsChange === "sim"
                ? ` (troco para ${RV.money(f.changeValue)})`
                : ""
            }</p>
            ${f.notes ? `<p><strong>Observações:</strong> ${escapeHtml(f.notes)}</p>` : ""}
          </div>
        </div>

        <div class="review__block">
          <h3>Itens</h3>
          <ul class="review__items">
            ${order
              .map((item) => {
                const options = Object.values(item.options || {}).join(" • ");
                return `
                <li>
                  <div>
                    <strong>${item.quantity}x ${escapeHtml(item.name)}</strong>
                    ${options ? `<small>${escapeHtml(options)}</small>` : ""}
                    ${(item.addons || [])
                      .map(
                        (a) =>
                          `<small>+ ${escapeHtml(a.name)}${a.quantity > 1 ? ` × ${a.quantity}` : ""} — ${RV.money(a.price * a.quantity)}</small>`
                      )
                      .join("")}
                    ${item.notes ? `<small>“${escapeHtml(item.notes)}”</small>` : ""}
                  </div>
                  <b>${RV.money(RV.Cart.itemSubtotal(item))}</b>
                </li>`;
              })
              .join("")}
          </ul>
        </div>

        <div class="review__total">
          <span>TOTAL DO PEDIDO</span>
          <strong>${RV.money(total)}</strong>
        </div>
        <p class="review__note"><svg class="icon"><use href="#i-info"></use></svg> Ao enviar, a mensagem será aberta no WhatsApp. O pedido só será confirmado após retorno do restaurante na conversa.</p>

        <div class="checkout__actions">
          <button class="btn btn--ghost" type="button" data-action="back">VOLTAR</button>
          <button class="btn btn--whatsapp" type="button" data-action="send">
            <svg class="icon"><use href="#i-whatsapp"></use></svg> ENVIAR PEDIDO PELO WHATSAPP
          </button>
        </div>
      </div>`;
  }

  function successHtml() {
    return `
      <div class="checkout-success">
        <div class="checkout-success__icon"><svg class="icon"><use href="#i-check"></use></svg></div>
        <h3>Mensagem aberta no WhatsApp</h3>
        <p>Seu pedido foi encaminhado para a conversa do restaurante. <strong>Aguarde a confirmação na conversa</strong> — o envio da mensagem não significa que o pedido já foi confirmado.</p>
        <a class="btn btn--whatsapp" href="${RV.CONFIG.whatsappUrl}" target="_blank" rel="noopener noreferrer">
          <svg class="icon"><use href="#i-whatsapp"></use></svg> ABRIR CONVERSA
        </a>
        <button class="btn btn--ghost" type="button" data-action="close">FECHAR</button>
      </div>`;
  }

  function render() {
    if (!root) return;
    const panel = root.querySelector(".checkout__panel");
    panel.innerHTML = headerHtml() + (state.step === 1 ? formHtml() : state.step === 2 ? reviewHtml() : successHtml());
    panel.scrollTop = 0;
  }

  function buildMessage() {
    const f = state.form;
    const items = RV.Cart.items();
    const total = RV.Cart.totals().total;
    const lines = [
      "*🍽️ NOVO PEDIDO — RESTAURANTE VITÓRIA*",
      "",
      "*DADOS DO CLIENTE*",
      `Nome: ${f.name}`,
      "",
      "*TIPO DE PEDIDO*",
      f.type === "entrega" ? "Entrega" : "Retirada",
      "",
      "*ITENS DO PEDIDO*",
      "",
    ];

    items.forEach((item) => {
      lines.push(`${item.quantity}x ${item.name} — ${RV.money(item.unitPrice)}`);
      const options = Object.values(item.options || {});
      if (options.length) lines.push(`Opção: ${options.join(" / ")}`);
      if (item.addons && item.addons.length) {
        lines.push("Adicionais:");
        item.addons.forEach((addon) => {
          lines.push(
            `- ${addon.name}${addon.quantity > 1 ? ` (${addon.quantity}x)` : ""} — ${RV.money(addon.price * addon.quantity)}`
          );
        });
      }
      if (item.notes) lines.push(`Observação: ${item.notes}`);
      lines.push(`*SUBTOTAL: ${RV.money(RV.Cart.itemSubtotal(item))}*`, "");
    });

    if (f.type === "entrega") {
      lines.push(
        "*ENTREGA*",
        `Endereço: ${f.address}`,
        `Bairro: ${f.neighborhood}`,
        `Referência: ${f.reference}`,
        ""
      );
    }

    let paymentLine = PAYMENTS[f.payment];
    if (f.payment === "dinheiro" && f.needsChange === "sim") {
      paymentLine += ` — preciso de troco para ${RV.money(f.changeValue)}`;
    }
    lines.push("*PAGAMENTO*", paymentLine, "", `*TOTAL DO PEDIDO: ${RV.money(total)}*`, "", "Obrigado por escolher o Restaurante Vitória!");

    return lines.join("\n");
  }

  function send() {
    if (!RV.Cart.totals().count) return;
    const message = buildMessage();
    const url = `${RV.CONFIG.whatsappUrl}?text=${encodeURIComponent(message)}`;
    const link = document.createElement("a");
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
    RV.Cart.clear();
    state.step = 3;
    render();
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
      render();
    });

    root.addEventListener("change", (event) => {
      if (event.target.name === "type" || event.target.name === "payment" || event.target.name === "needsChange") {
        readForm();
        render();
      }
    });

    root.addEventListener("click", (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const action = button.dataset.action;
      if (action === "close") close();
      if (action === "back") {
        readForm();
        state.step = 1;
        render();
      }
      if (action === "send") send();
    });
  }

  bind();

  RV.Checkout = { open, close, isOpen };
})();
