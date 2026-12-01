/**
 * assets/js/pdv/app.js
 * Shell do painel administrativo e Dashboard (Etapa 2).
 * Opção A - Local-only: dados lidos do armazenamento local do navegador.
 */
(function () {
  "use strict";

  const RV = window.RV;
  const Storage = RV && RV.Storage;
  if (!Storage) {
    console.error("RV.Storage não encontrado. Carregue storage.js antes de app.js.");
    return;
  }

  const VIEWS = {
    dashboard: { title: "Dashboard", icon: "i-dashboard", stage: 2 },
    pos: { title: "Frente de Caixa", icon: "i-cash", stage: 3 },
    orders: { title: "Pedidos", icon: "i-orders", stage: 3 },
    tabs: { title: "Comandas", icon: "i-tabs", stage: 5 },
    products: { title: "Produtos", icon: "i-products", stage: 6 },
    categories: { title: "Categorias", icon: "i-categories", stage: 6 },
    customers: { title: "Clientes", icon: "i-customers", stage: 6 },
    cash: { title: "Caixa", icon: "i-register", stage: 5 },
    reports: { title: "Relatórios", icon: "i-reports", stage: 6 },
    settings: { title: "Configurações", icon: "i-settings", stage: 6 },
  };

  const PLANNED = {
    pos: [
      "Busca de produtos e seleção por categoria.",
      "Inclusão/quantidade/descontos/acréscimos/observações.",
      "Identificação do cliente, mesa e finalização com pagamento dividido.",
    ],
    orders: [
      "Fila de pedidos com número sequencial, data/hora e status.",
      "Filtros por data, status, cliente e número.",
      "Detalhe completo do pedido e ações de impressão.",
    ],
    tabs: [
      "Abertura/fechamento de comanda por mesa.",
      "Inclusão de itens, subtotal e pagamento.",
      "Listagem de comandas abertas e impressão de fechamento.",
    ],
    products: [
      "Cadastro, edição, ativação/inativação e destaque.",
      "Alteração de preços, descrição, imagem e categoria.",
      "Preservação do catálogo atual como base inicial.",
    ],
    categories: [
      "Cadastro e edição de categorias.",
      "Ativação/inativação e ordenação.",
      "Uso compartilhado por cardápio e PDV.",
    ],
    customers: [
      "Cadastro e consulta de clientes.",
      "Histórico de pedidos e contato.",
      "Uso no PDV e no cardápio.",
    ],
    cash: [
      "Abertura/fechamento de caixa com valor inicial.",
      "Entradas, sangrias, suprimentos e vendas.",
      "Conferência: esperado x informado por forma de pagamento.",
    ],
    reports: [
      "Vendas por período/produto/categoria/forma de pagamento.",
      "Produtos mais vendidos, cancelados, faturamento e ticket médio.",
      "Filtros por período.",
    ],
    settings: [
      "Configurações da loja e operação.",
      "Parâmetros de impressão térmica 58/80mm.",
      "Perfis/permissões e preferências administrativas (Etapa 6).",
    ],
  };

  const SESSION_KEY = "rv-pdv-session-v1";
  const els = {};

  async function sha256(text) {
    const data = new TextEncoder().encode(String(text));
    const hash = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  function getSession() {
    try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null"); } catch (_) { return null; }
  }
  function setSession(session) { sessionStorage.setItem(SESSION_KEY, JSON.stringify(session)); }
  function clearSession() { sessionStorage.removeItem(SESSION_KEY); }

  function money(value) {
    return (RV.money ? RV.money(value) : Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function sameDay(iso, refDate) {
    const d = new Date(iso);
    return (
      d.getFullYear() === refDate.getFullYear() &&
      d.getMonth() === refDate.getMonth() &&
      d.getDate() === refDate.getDate()
    );
  }

  function getMetrics() {
    const orders = Storage.orders.all();
    const today = new Date();
    const todayOrders = orders.filter((o) => o.createdAt && sameDay(o.createdAt, today));
    const validToday = todayOrders.filter((o) => o.status !== "Cancelado");
    const revenueToday = validToday.reduce((sum, o) => sum + Number(o.total || 0), 0);
    const pending = orders.filter((o) => ["Aguardando confirmação", "Confirmado"].includes(o.status)).length;
    const preparing = orders.filter((o) => o.status === "Em preparação").length;
    const completed = orders.filter((o) => ["Pronto", "Saiu para entrega", "Entregue"].includes(o.status)).length;
    const avgTicket = validToday.length ? revenueToday / validToday.length : 0;

    return {
      orders,
      todayOrders,
      revenueToday,
      totalToday: todayOrders.length,
      pending,
      preparing,
      completed,
      avgTicket,
    };
  }

  function statCard(label, value, meta, icon, cls) {
    return `
      <article class="pdv-stat ${cls || ""}">
        <div class="pdv-stat__head">
          <span class="pdv-stat__label">${escapeHtml(label)}</span>
          <span class="pdv-stat__icon"><svg class="icon"><use href="#${icon}"></use></svg></span>
        </div>
        <div class="pdv-stat__value">${escapeHtml(value)}</div>
        <div class="pdv-stat__meta">${escapeHtml(meta)}</div>
      </article>`;
  }

  function renderDashboard() {
    const m = getMetrics();
    const recent = m.orders
      .slice()
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      .slice(0, 6);

    const recentHtml = recent.length
      ? `<div class="pdv-list">${recent
          .map((o) => {
            const dt = o.createdAt ? new Date(o.createdAt).toLocaleString("pt-BR") : "—";
            return `
              <div class="pdv-list__item">
                <div>
                  <div class="pdv-list__title">Pedido #${escapeHtml(o.seq || "—")} • ${escapeHtml(o.customer?.name || "Cliente")}</div>
                  <div class="pdv-list__sub">${escapeHtml(dt)} • ${escapeHtml(o.serviceType || "—")}</div>
                </div>
                <span class="pdv-badge ${o.status === "Entregue" ? "is-gold" : "is-warn"}">${escapeHtml(o.status || "—")}</span>
              </div>`;
          })
          .join("")}</div>`
      : `<div class="pdv-empty"><strong>Nenhum pedido registrado ainda</strong><p>Quando o cardápio/PDV registrarem pedidos nesta base local, eles aparecerão aqui.</p></div>`;

    return `
      <section class="pdv-grid pdv-stats" aria-label="Indicadores do dia">
        ${statCard("Vendas do dia", money(m.revenueToday), "Faturamento de pedidos válidos hoje", "i-cash", "is-good")}
        ${statCard("Total de pedidos", String(m.totalToday), "Pedidos criados hoje neste dispositivo", "i-orders", "is-info")}
        ${statCard("Pedidos pendentes", String(m.pending), "Aguardando confirmação/confirmados", "i-clock", "is-warn")}
        ${statCard("Em preparação", String(m.preparing), "Pedidos com status Em preparação", "i-bag", "is-info")}
        ${statCard("Concluídos", String(m.completed), "Pronto, saiu para entrega ou entregue", "i-check", "is-good")}
        ${statCard("Faturamento diário", money(m.revenueToday), "Base local do dia atual", "i-reports", "is-good")}
        ${statCard("Ticket médio", money(m.avgTicket), "Receita válida / pedidos válidos do dia", "i-dashboard", "is-info")}
        ${statCard("Base local", "Ativa", "Sem sincronização automática entre dispositivos", "i-alert", "is-warn")}
      </section>

      <section class="pdv-grid pdv-panels">
        <article class="pdv-panel">
          <div class="pdv-panel__head">
            <div>
              <h2>Pedidos recentes</h2>
              <p>Últimos registros armazenados neste navegador</p>
            </div>
            <span class="pdv-badge">${m.orders.length} total</span>
          </div>
          <div class="pdv-panel__body">${recentHtml}</div>
        </article>

        <article class="pdv-panel">
          <div class="pdv-panel__head">
            <div>
              <h2>Status operacional</h2>
              <p>Visão rápida da operação</p>
            </div>
          </div>
          <div class="pdv-panel__body">
            <div class="pdv-status-grid">
              <div class="pdv-status"><span>Pendentes</span><strong>${m.pending}</strong></div>
              <div class="pdv-status"><span>Em preparo</span><strong>${m.preparing}</strong></div>
              <div class="pdv-status"><span>Concluídos</span><strong>${m.completed}</strong></div>
            </div>
            <div class="pdv-note" style="margin-top:16px;">
              <strong>Etapa 2 ativa.</strong> Dashboard e estrutura administrativa criados. Os módulos de operação (caixa, pedidos, comandas, impressão, etc.) serão implementados nas próximas etapas.
            </div>
          </div>
        </article>
      </section>`;
  }

  function renderPlaceholder(viewKey) {
    const view = VIEWS[viewKey];
    const items = PLANNED[viewKey] || [];
    return `
      <section class="pdv-panel pdv-placeholder">
        <div class="pdv-panel__body">
          <div class="pdv-placeholder__icon"><svg class="icon"><use href="#${view.icon}"></use></svg></div>
          <p class="pdv-kicker">Etapa ${view.stage}</p>
          <h2>${escapeHtml(view.title)}</h2>
          <p>Este módulo faz parte do escopo do PDV e está planejado para implementação na <strong>Etapa ${view.stage}</strong>. A estrutura de navegação já está ativa para evolução incremental sem recriar o projeto.</p>
          <ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
          <div class="pdv-note">Modo atual: <strong>Local-only (Opção A)</strong>. Os dados serão armazenados apenas neste navegador/dispositivo até que uma camada de sincronização/backend seja autorizada.</div>
        </div>
      </section>`;
  }

  function renderView(viewKey) {
    const view = VIEWS[viewKey] ? viewKey : "dashboard";
    const meta = VIEWS[view];
    els.title.textContent = meta.title;
    document.title = `${meta.title} — Painel PDV | Restaurante Vitória`;

    els.navItems.forEach((btn) => {
      const active = btn.dataset.view === view;
      btn.classList.toggle("is-active", active);
      if (active) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });

    els.content.innerHTML = view === "dashboard" ? renderDashboard() : renderPlaceholder(view);
    location.hash = view;
    closeSidebar();
  }

  function openSidebar() {
    els.sidebar.classList.add("is-open");
    els.overlay.hidden = false;
    document.body.classList.add("no-scroll");
  }

  function closeSidebar() {
    els.sidebar.classList.remove("is-open");
    els.overlay.hidden = true;
    document.body.classList.remove("no-scroll");
  }

  function updateClock() {
    const now = new Date();
    els.clock.textContent = now.toLocaleString("pt-BR", {
      weekday: "short", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
    });
  }

  function currentView() {
    const key = (location.hash || "#dashboard").replace("#", "");
    return VIEWS[key] ? key : "dashboard";
  }

  function getAdminUsers() {
    return Storage.users.all().filter((u) => u && u.active !== false);
  }

  function showShell(session) {
    els.auth.hidden = true;
    els.shell.hidden = false;
    els.userLabel.textContent = session && session.name ? session.name : "Atendente";
    updateClock();
    if (!els.clockTimer) els.clockTimer = setInterval(updateClock, 30000);
    renderView(currentView());
  }

  function showAuth() {
    els.shell.hidden = true;
    els.auth.hidden = false;
    clearSession();
    const users = getAdminUsers();
    renderAuth(users.length === 0);
  }

  function renderAuth(isSetup) {
    els.auth.innerHTML = `
      <div class="pdv-auth__card">
        <div class="pdv-auth__brand">
          <img src="assets/images/logo.png" alt="Logotipo do Restaurante Vitória" width="56" height="56">
          <span><strong>RESTAURANTE VITÓRIA</strong><small>Acesso ao Painel PDV</small></span>
        </div>
        <h1>${isSetup ? "Criar acesso inicial" : "Acessar PDV"}</h1>
        <p>${isSetup
          ? "Nenhum usuário local foi encontrado neste dispositivo. Crie o primeiro acesso para proteger o painel."
          : "Entre com seu usuário e senha para acessar o painel administrativo."}</p>
        <form id="pdv-auth-form" novalidate>
          <div class="pdv-field">
            <label for="pdv-auth-name">${isSetup ? "Nome do responsável" : "Usuário"}</label>
            <input id="pdv-auth-name" name="name" autocomplete="username" required maxlength="80" placeholder="${isSetup ? "Ex.: Administrador" : "Seu nome de usuário"}">
          </div>
          <div class="pdv-field">
            <label for="pdv-auth-pass">${isSetup ? "Criar senha" : "Senha"}</label>
            <input id="pdv-auth-pass" name="pass" type="password" autocomplete="${isSetup ? "new-password" : "current-password"}" required minlength="4" placeholder="Mínimo 4 caracteres">
          </div>
          ${isSetup ? `<div class="pdv-field"><label for="pdv-auth-pass2">Confirmar senha</label><input id="pdv-auth-pass2" name="pass2" type="password" autocomplete="new-password" required minlength="4" placeholder="Repita a senha"></div>` : ""}
          <div class="pdv-auth__error" id="pdv-auth-error"></div>
          <div class="pdv-auth__actions">
            <a class="btn btn--ghost" href="index.html">Voltar ao site</a>
            <button class="btn btn--gold" type="submit">${isSetup ? "Criar acesso" : "Entrar"}</button>
          </div>
        </form>
        <div class="pdv-auth__note">Modo local-only (Opção A): autenticação válida apenas neste navegador/dispositivo. Senha armazenada com hash SHA-256, não em texto puro.</div>
      </div>`;

    const form = document.getElementById("pdv-auth-form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = document.getElementById("pdv-auth-error");
      err.textContent = "";
      const name = form.name.value.trim();
      const pass = form.pass.value;
      if (name.length < 2) { err.textContent = "Informe um nome de usuário válido."; return; }
      if (pass.length < 4) { err.textContent = "A senha deve ter pelo menos 4 caracteres."; return; }

      try {
        if (isSetup) {
          const pass2 = form.pass2.value;
          if (pass !== pass2) { err.textContent = "As senhas não conferem."; return; }
          const passwordHash = await sha256(pass);
          const user = Storage.users.insert({ name, role: "Administrador", active: true, passwordHash });
          setSession({ id: user.id, name: user.name, role: user.role });
          showShell({ name: user.name, role: user.role });
        } else {
          const passwordHash = await sha256(pass);
          const user = getAdminUsers().find((u) => u.name.toLowerCase() === name.toLowerCase() && u.passwordHash === passwordHash);
          if (!user) { err.textContent = "Usuário ou senha inválidos."; return; }
          setSession({ id: user.id, name: user.name, role: user.role });
          showShell({ name: user.name, role: user.role });
        }
      } catch (_) {
        err.textContent = "Não foi possível autenticar neste navegador.";
      }
    });
  }

  function bind() {
    els.auth = document.getElementById("pdv-auth");
    els.shell = document.getElementById("pdv-shell");
    els.sidebar = document.getElementById("pdv-sidebar");
    els.overlay = document.getElementById("pdv-overlay");
    els.content = document.getElementById("pdv-content");
    els.title = document.getElementById("pdv-view-title");
    els.clock = document.getElementById("pdv-clock");
    els.userLabel = document.getElementById("pdv-user");
    els.navItems = Array.from(document.querySelectorAll(".pdv-nav__item"));

    document.getElementById("pdv-menu-btn").addEventListener("click", openSidebar);
    document.getElementById("pdv-sidebar-close").addEventListener("click", closeSidebar);
    els.overlay.addEventListener("click", closeSidebar);
    document.getElementById("pdv-refresh").addEventListener("click", () => renderView(currentView()));
    document.getElementById("pdv-logout").addEventListener("click", showAuth);

    els.navItems.forEach((btn) => {
      btn.addEventListener("click", () => renderView(btn.dataset.view));
    });

    window.addEventListener("hashchange", () => {
      if (!els.shell.hidden) renderView(currentView());
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeSidebar();
    });
  }

  function init() {
    Storage.ensure();
    bind();
    const session = getSession();
    const users = getAdminUsers();
    if (session && users.some((u) => u.id === session.id)) {
      showShell(session);
    } else {
      showAuth();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();