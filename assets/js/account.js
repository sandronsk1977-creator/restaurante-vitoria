/**
 * Conta do cliente: login/cadastro e acompanhamento de pedidos (Supabase).
 */
(function () {
  "use strict";
  const RV = (window.RV = window.RV || {});
  const sb = () => RV.sb;
  const auth = () => RV.sbAuth;

  const els = {};
  const state = { view: "login", user: null, profile: null, orders: [], loading: false, error: "", info: "" };
  let ordersChannel = null;

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }
  function money(v) { return RV.money ? RV.money(v) : Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); }
  function fmt(iso) { if (!iso) return "—"; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("pt-BR", { day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit" }); }
  function statusClass(s) { s=String(s||"").toLowerCase(); if(s.includes("cancel")) return "is-cancel"; if(s.includes("entregue")||s.includes("pronto")) return "is-done"; if(s.includes("prepara")) return "is-prep"; return "is-wait"; }

  function normalizeOrder(row) {
    const items = (row.order_items || []).map((it) => ({
      name: it.name_snapshot,
      quantity: it.quantity,
      unitPrice: Number(it.unit_price || 0),
      subtotal: Number(it.line_subtotal || 0),
      notes: it.notes || "",
    }));
    const payments = (row.payments || []).map((p) => ({ method: p.method, amount: Number(p.amount || 0), status: p.status }));
    return { ...row, items, payments };
  }

  function open(view) {
    if (view) state.view = view;
    els.modal.classList.add("is-open");
    els.modal.setAttribute("aria-hidden", "false");
    document.body.classList.add("no-scroll");
    render();
    if (state.user) { subscribeOrders(); loadOrders(); }
  }
  function close() {
    els.modal.classList.remove("is-open");
    els.modal.setAttribute("aria-hidden", "true");
    if (RV.syncScroll) RV.syncScroll();
  }
  function isOpen() { return els.modal && els.modal.classList.contains("is-open"); }

  function subscribeOrders() {
    if (!sb() || !state.user?.id || ordersChannel) return;
    ordersChannel = sb().channel(`account-orders-${state.user.id}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "orders",
        filter: `user_id=eq.${state.user.id}`,
      }, () => { if (isOpen() && state.user) loadOrders(); })
      .subscribe();
  }
  function unsubscribeOrders() {
    if (ordersChannel && sb()) {
      sb().removeChannel(ordersChannel);
      ordersChannel = null;
    }
  }

  async function refreshSession() {
    if (!auth()) return;
    const session = await auth().getSession();
    state.user = session?.user || null;
    state.profile = state.user ? await auth().getProfile() : null;
    updateNav();
    return state.user;
  }

  function updateNav() {
    const link = document.getElementById("account-link");
    if (!link) return;
    if (state.user) {
      const name = state.profile?.name || state.user.email || "Minha conta";
      link.textContent = name.split(" ")[0] || "Minha conta";
      link.title = "Minha conta";
    } else {
      link.textContent = "Entrar";
      link.title = "Entrar na sua conta";
    }
  }

  async function loadOrders() {
    if (!state.user || !sb()) return;
    state.loading = true; render();
    const { data, error } = await sb().from("orders")
      .select("*, order_items(*), payments(*)")
      .eq("user_id", state.user.id)
      .order("created_at", { ascending: false })
      .limit(30);
    state.loading = false;
    if (error) {
      if (/jwt|token|expired|not authenticated|permission/i.test(error.message || "")) {
        state.user = null;
        state.profile = null;
        state.orders = [];
        unsubscribeOrders();
        updateNav();
        state.error = "Sessão expirada. Entre novamente.";
        state.view = "login";
      } else {
        state.error = "Não foi possível carregar seus pedidos.";
      }
    } else {
      state.orders = (data || []).map(normalizeOrder);
      state.error = "";
    }
    render();
  }

  function authHtml() {
    return `
      <header class="checkout__header">
        <div><span class="section-kicker">MINHA CONTA</span><h2 id="account-title">${state.view === "signup" ? "Criar conta" : "Entrar"}</h2></div>
        <button class="icon-btn" type="button" data-a="close" aria-label="Fechar"><svg class="icon"><use href="#i-x"></use></svg></button>
      </header>
      <div class="account-tabs">
        <button class="account-tab ${state.view === "login" ? "is-active" : ""}" data-a="view" data-view="login">Entrar</button>
        <button class="account-tab ${state.view === "signup" ? "is-active" : ""}" data-a="view" data-view="signup">Criar conta</button>
      </div>
      <form id="account-form" class="checkout-form" novalidate>
        ${state.view === "signup" ? `
          <label class="field"><span>Nome *</span><input name="name" autocomplete="name" required placeholder="Seu nome"></label>
          <label class="field"><span>Telefone</span><input name="phone" autocomplete="tel" placeholder="(00) 00000-0000"></label>
        ` : ""}
        <label class="field"><span>E-mail *</span><input name="email" type="email" autocomplete="email" required placeholder="voce@email.com"></label>
        <label class="field"><span>Senha *</span><input name="password" type="password" autocomplete="${state.view === "signup" ? "new-password" : "current-password"}" required minlength="6" placeholder="Mínimo 6 caracteres"></label>
        ${state.error ? `<p class="form-error">${esc(state.error)}</p>` : ""}
        ${state.info ? `<p class="form-info">${esc(state.info)}</p>` : ""}
        <div class="checkout__actions">
          <button class="btn btn--ghost" type="button" data-a="close">FECHAR</button>
          <button class="btn btn--gold" type="submit">${state.view === "signup" ? "CRIAR CONTA" : "ENTRAR"}</button>
        </div>
      </form>
      <p class="review__note" style="margin-top:8px;"><svg class="icon"><use href="#i-info"></use></svg> Sua conta permite acompanhar o status dos pedidos pelo site.</p>`;
  }

  function ordersHtml() {
    const name = state.profile?.name || state.user?.email || "Cliente";
    const items = state.orders || [];
    return `
      <header class="checkout__header">
        <div><span class="section-kicker">MINHA CONTA</span><h2 id="account-title">Meus pedidos</h2></div>
        <button class="icon-btn" type="button" data-a="close" aria-label="Fechar"><svg class="icon"><use href="#i-x"></use></svg></button>
      </header>
      <div class="account-user">
        <div><strong>${esc(name)}</strong><small>${esc(state.user?.email || "")}</small></div>
        <button class="btn btn--ghost btn--sm" type="button" data-a="logout">Sair</button>
      </div>
      <div class="account-orders">
        ${state.loading ? `<div class="pdv-empty"><strong>Carregando...</strong></div>` : ""}
        ${!state.loading && !items.length ? `<div class="pdv-empty"><strong>Nenhum pedido ainda</strong><p>Quando você fizer um pedido, ele aparecerá aqui para acompanhamento.</p></div>` : ""}
        ${!state.loading ? items.map((o) => `
          <article class="account-order">
            <div class="account-order__head">
              <div><strong>Pedido #${esc(o.seq || "—")}</strong><small>${esc(fmt(o.created_at))}</small></div>
              <span class="pdv-badge ${statusClass(o.status)}">${esc(o.status || "—")}</span>
            </div>
            <div class="account-order__meta">
              <span>${esc(o.service_type || "")}</span><span>${esc((o.payments || []).map((p) => p.method).join(" / ") || "")}</span><span>${money(o.total)}</span>
            </div>
            <div class="account-order__items">
              ${(Array.isArray(o.items) ? o.items : []).map((it) => `<div><span>${Number(it.quantity||1)}x ${esc(it.name||"Item")}</span><span>${money(it.subtotal != null ? it.subtotal : Number(it.unitPrice||0)*Number(it.quantity||1))}</span></div>`).join("")}
            </div>
          </article>`).join("") : ""}
      </div>
      <div class="checkout__actions"><button class="btn btn--outline btn--block" type="button" data-a="refresh">ATUALIZAR PEDIDOS</button></div>`;
  }

  function render() {
    if (!els.panel) return;
    els.panel.innerHTML = state.user ? ordersHtml() : authHtml();
  }

  async function handleSubmit(e) {
    e.preventDefault();
    state.error = ""; state.info = "";
    if (!auth()) { state.error = "Serviço de conta indisponível."; render(); return; }
    const fd = new FormData(e.target);
    const email = String(fd.get("email") || "").trim();
    const password = String(fd.get("password") || "");
    const name = String(fd.get("name") || "").trim();
    const phone = String(fd.get("phone") || "").trim();
    if (!email || !password) { state.error = "Preencha e-mail e senha."; render(); return; }
    if (password.length < 6) { state.error = "A senha deve ter pelo menos 6 caracteres."; render(); return; }
    try {
      if (state.view === "signup") {
        if (!name) { state.error = "Informe seu nome."; render(); return; }
        await auth().signUp({ name, email, password, phone });
        await refreshSession();
        state.error = ""; state.info = "";
        if (state.user) { await loadOrders(); }
        else { state.info = "Conta criada. Verifique seu e-mail se necessário e faça login."; state.view = "login"; render(); }
      } else {
        await auth().signIn({ email, password });
        await refreshSession();
        await loadOrders();
      }
    } catch (err) {
      state.error = err?.message || "Não foi possível autenticar.";
      // mensagens amigáveis comuns
      if (/invalid login credentials/i.test(state.error)) state.error = "E-mail ou senha inválidos.";
      if (/already registered/i.test(state.error)) state.error = "Este e-mail já está cadastrado. Tente entrar.";
      render();
    }
  }

  function bind() {
    els.modal = document.getElementById("account-modal");
    els.panel = document.getElementById("account-panel");
    if (!els.modal) return;

    document.getElementById("account-link")?.addEventListener("click", (e) => {
      e.preventDefault();
      state.error = ""; state.info = "";
      open(state.user ? "orders" : "login");
    });

    els.modal.addEventListener("click", (e) => {
      if (e.target === els.modal) close();
      const btn = e.target.closest("[data-a]");
      if (!btn) return;
      const a = btn.dataset.a;
      if (a === "close") close();
      if (a === "view") { state.view = btn.dataset.view; state.error = ""; state.info = ""; render(); }
      if (a === "logout") { unsubscribeOrders(); auth()?.signOut().then(() => { state.user = null; state.profile = null; state.orders = []; updateNav(); render(); }); }
      if (a === "refresh") loadOrders();
    });

    els.modal.addEventListener("submit", (e) => {
      if (e.target.id === "account-form") handleSubmit(e);
    });

    window.addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen()) close(); });

    if (auth()) {
      auth().onAuthStateChange(async (_event, session) => {
        state.user = session?.user || null;
        state.profile = state.user ? await auth().getProfile().catch(() => null) : null;
        updateNav();
        if (state.user) {
          subscribeOrders();
          if (isOpen()) loadOrders();
        } else {
          unsubscribeOrders();
          state.orders = [];
          if (isOpen()) render();
        }
      });
      refreshSession().then(() => {
        if (state.user) { subscribeOrders(); loadOrders(); }
      });
    }

    window.addEventListener("beforeunload", unsubscribeOrders);
  }

  RV.Account = { open, close, isOpen, refreshSession, getUser: () => state.user, getProfile: () => state.profile };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
  else bind();
})();