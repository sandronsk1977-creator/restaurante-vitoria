/**
 * assets/js/pdv/app.js
 * Painel PDV (Supabase): auth staff/admin, catálogo real, pedidos, caixa e dashboard.
 */
(function () {
  "use strict";

  const RV = window.RV;
  const sb = () => RV.sb;
  const Storage = RV.Storage; // fallback local quando o seed ainda não foi aplicado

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

  // Visões administrativas: nunca liberadas para staff.
  // A restrição real também é aplicada no Supabase (RLS/RPC); isto é apenas a camada de UX.
  const ADMIN_ONLY_VIEWS = new Set(["dashboard", "products", "categories", "reports", "settings"]);

  const PLANNED = {
    tabs: ["Abertura/fechamento de comanda por mesa.", "Inclusão de itens, subtotal e pagamento.", "Listagem de comandas abertas e impressão de fechamento."],
    products: ["Cadastro, edição, ativação/inativação e destaque.", "Alteração de preços, descrição, imagem e categoria.", "Preservação do catálogo atual como base inicial."],
    categories: ["Cadastro e edição de categorias.", "Ativação/inativação e ordenação.", "Uso compartilhado por cardápio e PDV."],
    customers: ["Cadastro e consulta de clientes.", "Histórico de pedidos e contato.", "Uso no PDV e no cardápio."],
    cash: ["Abertura/fechamento de caixa com valor inicial.", "Entradas, sangrias, suprimentos e vendas.", "Conferência: esperado x informado por forma de pagamento."],
    reports: ["Vendas por período/produto/categoria/forma de pagamento.", "Produtos mais vendidos, cancelados, faturamento e ticket médio.", "Filtros por período."],
    settings: ["Configurações da loja e operação.", "Parâmetros de impressão térmica 58/80mm.", "Perfis/permissões e preferências administrativas (Etapa 6)."],
  };

  const STATUS_FLOW = ["Aguardando confirmação", "Confirmado", "Em preparação", "Pronto", "Saiu para entrega", "Entregue"];
  const PAYMENT_METHODS = ["Dinheiro", "Pix", "Cartão de crédito", "Cartão de débito"];
  const SERVICE_TYPES = ["Balcão", "Mesa", "Retirada", "Entrega"];

  const els = {};
  let currentUser = null;
  let currentProfile = null;
  let ordersCache = [];
  let ordersLoading = false;
  let ordersChannel = null;
  let catalog = { cats: [], prods: [], loaded: false, error: "" };
  let activeCash = null;
  let cashMovements = [];
  let cashLoading = false;
  let cashMessage = "";
  let accessNotice = "";
  let skipSignOutNotice = false;

  const pos = {
    category: "todos", search: "", cart: [],
    customerName: "", customerPhone: "", serviceType: "Balcão", table: "",
    address: { street: "", neighborhood: "", reference: "", city: "Goiânia - GO", cep: "" },
    discount: "", surcharge: "", notes: "",
    payments: [{ method: "Dinheiro", amount: "" }],
  };
  const ordersUI = { status: "todos", date: todayStr(), q: "", selectedId: null };

  function todayStr() {
    const d = new Date(); const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  function money(value) { return (RV.money ? RV.money(value) : Number(value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })); }
  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
  }
  function num(v) { const n = Number(String(v == null ? "" : v).replace(",", ".")); return Number.isFinite(n) ? n : 0; }
  function fmtDateTime(iso) { if (!iso) return "—"; const d = new Date(iso); return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("pt-BR", { day:"2-digit",month:"2-digit",year:"numeric",hour:"2-digit",minute:"2-digit" }); }
  function sameDay(iso, refDate) { const d = new Date(iso); return d.getFullYear()===refDate.getFullYear() && d.getMonth()===refDate.getMonth() && d.getDate()===refDate.getDate(); }
  function statusClass(status) { const s = String(status||"").toLowerCase(); if (s.includes("cancel")) return "is-cancel"; if (s.includes("entregue")||s.includes("pronto")) return "is-done"; if (s.includes("prepara")) return "is-prep"; return "is-wait"; }

  async function getProfile(user) {
    if (!user || !sb()) return null;
    const { data } = await sb().from("profiles").select("*").eq("id", user.id).maybeSingle();
    return data || { id: user.id, email: user.email, name: user.user_metadata?.name || "", role: "customer" };
  }

  function normalizeOrder(row) {
    const items = (row.order_items || []).map((it) => ({
      id: it.id,
      productId: it.product_external_id,
      name: it.name_snapshot,
      quantity: it.quantity,
      unitPrice: Number(it.unit_price || 0),
      options: it.options || {},
      addons: Array.isArray(it.addons) ? it.addons : [],
      notes: it.notes || "",
      subtotal: Number(it.line_subtotal || 0),
    }));
    const payments = (row.payments || []).map((p) => ({
      id: p.id,
      method: p.method,
      amount: Number(p.amount || 0),
      status: p.status,
      changeFor: p.change_for,
      cashRegisterId: p.cash_register_id,
      paidAt: p.paid_at,
    }));
    return {
      ...row,
      items,
      payments,
      payment: payments.length
        ? { method: payments.length === 1 ? payments[0].method : "Pagamento dividido", split: payments }
        : null,
      address: row.delivery_address || {},
    };
  }

  async function loadCatalog() {
    if (!sb()) return;
    const [catRes, prodRes] = await Promise.all([
      sb().from("categories").select("id,slug,name,sort_order,active").eq("active", true).order("sort_order", { ascending: true }),
      sb().from("products")
        .select("id,external_id,category_id,name,description,price,image_url,active,allow_addons,sort_order")
        .eq("active", true)
        .order("sort_order", { ascending: true }),
    ]);

    if (catRes.error || prodRes.error) {
      catalog = { ...catalog, loaded: false, error: (catRes.error || prodRes.error)?.message || "Falha ao carregar catálogo." };
      return;
    }

    const cats = (catRes.data || []).map((c) => ({
      id: c.id, slug: c.slug, name: c.name, sortOrder: Number(c.sort_order || 0),
    }));
    const prods = (prodRes.data || []).map((p) => ({
      id: p.id,
      externalId: p.external_id,
      name: p.name,
      description: p.description || "",
      price: Number(p.price || 0),
      categoryId: p.category_id,
      image: p.image_url || "",
      allowAddons: !!p.allow_addons,
      sortOrder: Number(p.sort_order || 0),
    })).filter((p) => !!p.externalId);

    if (!cats.length || !prods.length) {
      catalog = { ...catalog, loaded: false, error: "Catálogo do banco vazio. Aplique o seed.sql para habilitar o PDV." };
      return;
    }

    catalog = { cats, prods, loaded: true, error: "" };
  }

  async function loadActiveCash() {
    if (!sb()) return;
    const { data, error } = await sb().from("cash_registers")
      .select("*")
      .eq("status", "Aberto")
      .order("opened_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    activeCash = error ? null : (data || null);
  }

  async function loadCash(forceRender) {
    if (!sb()) return;
    cashLoading = true;
    if (forceRender) renderCurrent();
    await loadActiveCash();
    if (activeCash?.id) {
      const { data, error } = await sb().from("cash_movements")
        .select("*")
        .eq("cash_register_id", activeCash.id)
        .order("created_at", { ascending: false })
        .limit(100);
      cashMovements = error ? [] : (data || []);
    } else {
      cashMovements = [];
    }
    cashLoading = false;
    if (forceRender || currentView() === "cash") renderCurrent();
  }

  async function loadOrders(forceRender) {
    if (!sb()) return;
    ordersLoading = true;
    if (forceRender) renderCurrent();
    const { data, error } = await sb().from("orders")
      .select("*, order_items(*), payments(*)")
      .order("created_at", { ascending: false })
      .limit(200);
    ordersLoading = false;
    if (error) { console.error("Erro ao carregar pedidos", error); }
    else { ordersCache = (data || []).map(normalizeOrder); }
    if (forceRender || ["dashboard","orders","pos"].includes(currentView())) renderCurrent();
  }

  function subscribeOrders() {
    if (!sb() || ordersChannel) return;
    ordersChannel = sb().channel("pdv-orders")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, () => loadOrders(true))
      .subscribe();
  }
  function unsubscribeOrders() {
    if (ordersChannel && sb()) { sb().removeChannel(ordersChannel); ordersChannel = null; }
  }

  function getMetrics() {
    const orders = ordersCache;
    const today = new Date();
    const todayOrders = orders.filter((o) => o.created_at && sameDay(o.created_at, today));
    const validToday = todayOrders.filter((o) => o.status !== "Cancelado");
    const revenueToday = validToday.reduce((sum, o) => sum + Number(o.total || 0), 0);
    const pending = orders.filter((o) => ["Aguardando confirmação", "Confirmado"].includes(o.status)).length;
    const preparing = orders.filter((o) => o.status === "Em preparação").length;
    const completed = orders.filter((o) => ["Pronto", "Saiu para entrega", "Entregue"].includes(o.status)).length;
    const avgTicket = validToday.length ? revenueToday / validToday.length : 0;
    return { orders, todayOrders, revenueToday, totalToday: todayOrders.length, pending, preparing, completed, avgTicket };
  }

  function statCard(label, value, meta, icon, cls) {
    return `<article class="pdv-stat ${cls || ""}"><div class="pdv-stat__head"><span class="pdv-stat__label">${escapeHtml(label)}</span><span class="pdv-stat__icon"><svg class="icon"><use href="#${icon}"></use></svg></span></div><div class="pdv-stat__value">${escapeHtml(value)}</div><div class="pdv-stat__meta">${escapeHtml(meta)}</div></article>`;
  }

  function renderDashboard() {
    const m = getMetrics();
    const recent = m.orders.slice().sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0)).slice(0,6);
    const recentHtml = recent.length ? `<div class="pdv-list">${recent.map((o)=>`
      <div class="pdv-list__item"><div><div class="pdv-list__title">Pedido #${escapeHtml(o.seq||"—")} • ${escapeHtml(o.customer_name||"Cliente")}</div><div class="pdv-list__sub">${escapeHtml(fmtDateTime(o.created_at))} • ${escapeHtml(o.service_type||"—")}</div></div><span class="pdv-badge ${statusClass(o.status)}">${escapeHtml(o.status||"—")}</span></div>`).join("")}</div>`
      : `<div class="pdv-empty"><strong>${ordersLoading ? "Carregando pedidos..." : "Nenhum pedido registrado ainda"}</strong><p>Pedidos do cardápio e da Frente de Caixa aparecerão aqui.</p></div>`;
    return `
      <section class="pdv-grid pdv-stats" aria-label="Indicadores do dia">
        ${statCard("Vendas do dia", money(m.revenueToday), "Faturamento de pedidos válidos hoje", "i-cash", "is-good")}
        ${statCard("Total de pedidos", String(m.totalToday), "Pedidos criados hoje", "i-orders", "is-info")}
        ${statCard("Pedidos pendentes", String(m.pending), "Aguardando confirmação/confirmados", "i-clock", "is-warn")}
        ${statCard("Em preparação", String(m.preparing), "Pedidos com status Em preparação", "i-bag", "is-info")}
        ${statCard("Concluídos", String(m.completed), "Pronto, saiu para entrega ou entregue", "i-check", "is-good")}
        ${statCard("Faturamento diário", money(m.revenueToday), "Base do dia atual", "i-reports", "is-good")}
        ${statCard("Ticket médio", money(m.avgTicket), "Receita válida / pedidos válidos do dia", "i-dashboard", "is-info")}
        ${statCard("Base online", "Supabase", "Pedidos sincronizados entre dispositivos", "i-alert", "is-warn")}
      </section>
      <section class="pdv-grid pdv-panels">
        <article class="pdv-panel"><div class="pdv-panel__head"><div><h2>Pedidos recentes</h2><p>Últimos registros</p></div><span class="pdv-badge">${m.orders.length} total</span></div><div class="pdv-panel__body">${recentHtml}</div></article>
        <article class="pdv-panel"><div class="pdv-panel__head"><div><h2>Status operacional</h2><p>Visão rápida</p></div></div><div class="pdv-panel__body">
          <div class="pdv-status-grid"><div class="pdv-status"><span>Pendentes</span><strong>${m.pending}</strong></div><div class="pdv-status"><span>Em preparo</span><strong>${m.preparing}</strong></div><div class="pdv-status"><span>Concluídos</span><strong>${m.completed}</strong></div></div>
          <div class="pdv-note" style="margin-top:16px;"><strong>Etapa 3 ativa.</strong> Pedidos e Frente de Caixa integrados ao Supabase. Clientes acompanham pelo site.</div>
        </div></article>
      </section>`;
  }

  /* ---------- POS ---------- */
  function getCatalog() {
    if (catalog.loaded) return { cats: catalog.cats, prods: catalog.prods };
    const cats = (Storage?.categories?.all() || [])
      .filter((c) => c.active !== false)
      .sort((a,b)=>(a.sortOrder||0)-(b.sortOrder||0))
      .map((c) => ({ id: c.id, name: c.name || c.label || "", sortOrder: c.sortOrder || 0 }));
    const prods = (Storage?.products?.all() || [])
      .filter((p) => p.active !== false)
      .sort((a,b)=>(a.sortOrder||0)-(b.sortOrder||0))
      .map((p) => ({ ...p, externalId: p.externalId || p.id }));
    return { cats, prods };
  }
  function posCartSubtotal() { return pos.cart.reduce((s,it)=>s + (Number(it.unitPrice)*Number(it.qty)), 0); }
  function posTotals() { const subtotal=posCartSubtotal(); const discount=isAdmin()?Math.max(0,num(pos.discount)):0; const surcharge=Math.max(0,num(pos.surcharge)); return { subtotal, discount, surcharge, total: Math.max(0, subtotal-discount+surcharge) }; }

  function renderPos() {
    const { cats, prods } = getCatalog();
    const q = pos.search.trim().toLowerCase();
    const filtered = prods.filter((p) => (pos.category==="todos" || p.categoryId===pos.category) && (!q || String(p.name||"").toLowerCase().includes(q) || String(p.description||"").toLowerCase().includes(q)));
    const totals = posTotals();
    const paySum = pos.payments.reduce((s,p)=>s+Math.max(0,num(p.amount)),0);
    const payMissing = Math.max(0, totals.total - paySum);
    const catalogWarning = !catalog.loaded && catalog.error
      ? `<div class="pdv-note" style="margin-bottom:12px;">${escapeHtml(catalog.error)} Exibindo catálogo local enquanto o banco não estiver pronto.</div>`
      : "";
    const cashNote = activeCash
      ? `<div class="pdv-note" style="margin-bottom:12px;">Caixa aberto em ${escapeHtml(fmtDateTime(activeCash.opened_at))} • fundo ${money(activeCash.opening_amount)}.</div>`
      : `<div class="pdv-note" style="margin-bottom:12px;">Nenhum caixa aberto. Abra o caixa antes de finalizar pedidos no PDV.</div>`;
    return `
      <section class="pdv-pos">
        <div class="pdv-pos__catalog pdv-panel">
          <div class="pdv-panel__head"><div><h2>Produtos</h2><p>Selecione itens para montar o pedido</p></div><span class="pdv-badge">${filtered.length} itens</span></div>
          <div class="pdv-panel__body">
            ${catalogWarning}
            <div class="pdv-pos__toolbar"><label class="pdv-search"><svg class="icon"><use href="#i-search"></use></svg><input id="pos-search" type="search" placeholder="Buscar produto..." value="${escapeHtml(pos.search)}"></label></div>
            <div class="pdv-cats" id="pos-cats">
              <button class="pdv-cat ${pos.category==="todos"?"is-active":""}" data-cat="todos">Todos</button>
              ${cats.map((c)=>`<button class="pdv-cat ${pos.category===c.id?"is-active":""}" data-cat="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`).join("")}
            </div>
            <div class="pdv-products" id="pos-products">
              ${filtered.map((p)=>`<button class="pdv-product" data-add="${escapeHtml(p.id)}"><span class="pdv-product__name">${escapeHtml(p.name)}</span><span class="pdv-product__desc">${escapeHtml(p.description||"")}</span><span class="pdv-product__price">${money(p.price)}</span></button>`).join("") || `<div class="pdv-empty"><strong>Nenhum produto encontrado</strong><p>Ajuste a busca ou categoria.</p></div>`}
            </div>
          </div>
        </div>
        <div class="pdv-pos__cart pdv-panel">
          <div class="pdv-panel__head"><div><h2>Pedido atual</h2><p>Frente de Caixa</p></div><button class="btn btn--ghost btn--sm" id="pos-clear" type="button">Limpar</button></div>
          <div class="pdv-panel__body pdv-pos__cart-body">
            <div class="pdv-cart-items" id="pos-cart-items">
              ${pos.cart.length ? pos.cart.map((it,idx)=>`
                <div class="pdv-cart-item"><div class="pdv-cart-item__main"><strong>${escapeHtml(it.name)}</strong><small>${money(it.unitPrice)} un.</small></div>
                <div class="pdv-cart-item__qty"><button class="icon-btn icon-btn--sm" data-qty="${idx}" data-delta="-1" type="button"><svg class="icon"><use href="#i-minus"></use></svg></button><span>${it.qty}</span><button class="icon-btn icon-btn--sm" data-qty="${idx}" data-delta="1" type="button"><svg class="icon"><use href="#i-plus"></use></svg></button></div>
                <div class="pdv-cart-item__right"><strong>${money(it.unitPrice*it.qty)}</strong><button class="link-btn link-btn--danger" data-remove="${idx}" type="button"><svg class="icon"><use href="#i-trash"></use></svg></button></div></div>`).join("") : `<div class="pdv-empty"><strong>Carrinho vazio</strong><p>Adicione produtos pelo catálogo.</p></div>`}
            </div>
            <div class="pdv-form-grid">
              <label class="pdv-field"><span>Cliente</span><input id="pos-customer" value="${escapeHtml(pos.customerName)}" placeholder="Nome do cliente"></label>
              <label class="pdv-field"><span>Telefone</span><input id="pos-phone" value="${escapeHtml(pos.customerPhone)}" placeholder="(00) 00000-0000"></label>
              <label class="pdv-field"><span>Tipo</span><select id="pos-service">${SERVICE_TYPES.map((t)=>`<option value="${t}" ${pos.serviceType===t?"selected":""}>${t}</option>`).join("")}</select></label>
              <label class="pdv-field"><span>Mesa / Ref.</span><input id="pos-table" value="${escapeHtml(pos.table)}" placeholder="Ex.: Mesa 4"></label>
              ${isAdmin() ? `<label class="pdv-field"><span>Desconto (R$)</span><input id="pos-discount" inputmode="decimal" value="${escapeHtml(pos.discount)}" placeholder="0,00"></label>` : ""}
              <label class="pdv-field"><span>Acréscimo (R$)</span><input id="pos-surcharge" inputmode="decimal" value="${escapeHtml(pos.surcharge)}" placeholder="0,00"></label>
            </div>
            ${pos.serviceType==="Entrega" ? `
            <div class="pdv-form-grid">
              <label class="pdv-field"><span>Rua/Endereço *</span><input id="pos-addr-street" value="${escapeHtml(pos.address.street)}" placeholder="Rua, número"></label>
              <label class="pdv-field"><span>Bairro *</span><input id="pos-addr-neighborhood" value="${escapeHtml(pos.address.neighborhood)}" placeholder="Bairro"></label>
              <label class="pdv-field"><span>Referência</span><input id="pos-addr-reference" value="${escapeHtml(pos.address.reference)}" placeholder="Ponto de referência"></label>
              <label class="pdv-field"><span>Cidade</span><input id="pos-addr-city" value="${escapeHtml(pos.address.city)}" placeholder="Cidade"></label>
              <label class="pdv-field"><span>CEP</span><input id="pos-addr-cep" value="${escapeHtml(pos.address.cep)}" placeholder="00000-000"></label>
            </div>` : ""}
            <label class="pdv-field"><span>Observações do pedido</span><textarea id="pos-notes" rows="2" placeholder="Observações gerais...">${escapeHtml(pos.notes)}</textarea></label>
            <div class="pdv-payments">
              <div class="pdv-payments__head"><strong>Pagamento</strong><button class="btn btn--ghost btn--sm" id="pos-add-pay" type="button">+ Forma</button></div>
              ${pos.payments.map((p,i)=>`<div class="pdv-pay-row"><select data-pay-method="${i}">${PAYMENT_METHODS.map((m)=>`<option value="${m}" ${p.method===m?"selected":""}>${m}</option>`).join("")}</select><input data-pay-amount="${i}" inputmode="decimal" placeholder="Valor R$" value="${escapeHtml(p.amount)}">${pos.payments.length>1?`<button class="icon-btn icon-btn--sm" data-pay-remove="${i}" type="button"><svg class="icon"><use href="#i-x"></use></svg></button>`:""}</div>`).join("")}
              <small class="pdv-muted">Pagamento dividido: some os valores das formas. Em dinheiro, informe o valor recebido para calcular o troco; valor vazio assume o total.</small>
            </div>
            <div class="pdv-totals">
              <div><span>Subtotal</span><span>${money(totals.subtotal)}</span></div>
              <div><span>Desconto</span><span>- ${money(totals.discount)}</span></div>
              <div><span>Acréscimo</span><span>+ ${money(totals.surcharge)}</span></div>
              <div class="pdv-totals__grand"><span>Total</span><strong>${money(totals.total)}</strong></div>
              <div class="pdv-totals__pay ${payMissing>0?"is-warn":"is-ok"}"><span>${payMissing>0?"Falta":"Pagamento"}</span><span>${payMissing>0?money(payMissing):money(paySum||totals.total)}</span></div>
            </div>
            ${cashNote}
            <div id="pos-msg" class="pdv-inline-msg" aria-live="polite"></div>
            <button class="btn btn--gold btn--block" id="pos-finalize" type="button" ${pos.cart.length?"":"disabled"}>FINALIZAR PEDIDO</button>
          </div>
        </div>
      </section>`;
  }

  function bindPosEvents() {
    const q = (id) => document.getElementById(id);
    q("pos-search")?.addEventListener("input", (e) => { pos.search = e.target.value; renderView("pos"); const s = document.getElementById("pos-search"); s?.focus(); s?.setSelectionRange(s.value.length,s.value.length); });
    document.querySelectorAll("[data-cat]").forEach((btn)=>btn.addEventListener("click",()=>{ pos.category=btn.dataset.cat; renderView("pos"); }));
    document.querySelectorAll("[data-add]").forEach((btn)=>btn.addEventListener("click",()=>{
      const p=(getCatalog().prods||[]).find((x)=>String(x.id)===String(btn.dataset.add));
      if(!p) return;
      const externalId = p.externalId || p.id;
      const ex=pos.cart.find((i)=>i.externalId===externalId);
      if(ex) ex.qty+=1;
      else pos.cart.push({ externalId, productId:externalId, name:p.name, unitPrice:Number(p.price||0), qty:1, notes:"" });
      renderView("pos");
    }));
    document.querySelectorAll("[data-qty]").forEach((btn)=>btn.addEventListener("click",()=>{ const it=pos.cart[Number(btn.dataset.qty)]; if(!it) return; it.qty+=Number(btn.dataset.delta); if(it.qty<=0) pos.cart.splice(Number(btn.dataset.qty),1); renderView("pos"); }));
    document.querySelectorAll("[data-remove]").forEach((btn)=>btn.addEventListener("click",()=>{ pos.cart.splice(Number(btn.dataset.remove),1); renderView("pos"); }));
    q("pos-clear")?.addEventListener("click",()=>{ pos.cart=[]; pos.discount=""; pos.surcharge=""; pos.notes=""; pos.address={ street:"", neighborhood:"", reference:"", city:"Goiânia - GO", cep:"" }; pos.payments=[{method:"Dinheiro",amount:""}]; renderView("pos"); });
    [["pos-customer","customerName"],["pos-phone","customerPhone"],["pos-table","table"],["pos-discount","discount"],["pos-surcharge","surcharge"]].forEach(([id,key])=>q(id)?.addEventListener("input",(e)=>{pos[key]=e.target.value;}));
    [["pos-addr-street","street"],["pos-addr-neighborhood","neighborhood"],["pos-addr-reference","reference"],["pos-addr-city","city"],["pos-addr-cep","cep"]].forEach(([id,key])=>q(id)?.addEventListener("input",(e)=>{pos.address[key]=e.target.value;}));
    q("pos-notes")?.addEventListener("input",(e)=>{pos.notes=e.target.value;});
    q("pos-service")?.addEventListener("change",(e)=>{pos.serviceType=e.target.value; renderView("pos");});
    q("pos-add-pay")?.addEventListener("click",()=>{ pos.payments.push({method:"Pix",amount:""}); renderView("pos"); });
    document.querySelectorAll("[data-pay-method]").forEach((el)=>el.addEventListener("change",(e)=>{ pos.payments[Number(e.target.dataset.payMethod)].method=e.target.value; }));
    document.querySelectorAll("[data-pay-amount]").forEach((el)=>el.addEventListener("input",(e)=>{ pos.payments[Number(e.target.dataset.payAmount)].amount=e.target.value; }));
    document.querySelectorAll("[data-pay-remove]").forEach((btn)=>btn.addEventListener("click",()=>{ pos.payments.splice(Number(btn.dataset.payRemove),1); if(!pos.payments.length) pos.payments.push({method:"Dinheiro",amount:""}); renderView("pos"); }));
    q("pos-finalize")?.addEventListener("click", finalizePosOrder);
  }

  async function finalizePosOrder() {
    const msg = document.getElementById("pos-msg");
    msg.className = "pdv-inline-msg"; msg.textContent = "";
    if (!pos.cart.length) { msg.textContent="Adicione ao menos um produto."; msg.classList.add("is-error"); return; }
    if (!catalog.loaded) { msg.textContent="Catálogo do banco não carregado. Aplique o seed.sql e recarregue o painel."; msg.classList.add("is-error"); return; }
    if (!activeCash?.id) { msg.textContent="Abra o caixa antes de finalizar o pedido."; msg.classList.add("is-error"); return; }
    if (!pos.customerName.trim()) { msg.textContent="Informe o nome do cliente."; msg.classList.add("is-error"); return; }
    if (pos.serviceType==="Mesa" && !pos.table.trim()) { msg.textContent="Informe a mesa/referência."; msg.classList.add("is-error"); return; }
    if (pos.serviceType==="Entrega" && (!pos.address.street.trim() || !pos.address.neighborhood.trim())) {
      msg.textContent="Informe rua e bairro para entrega."; msg.classList.add("is-error"); return;
    }

    const totals = posTotals();
    let payments = pos.payments
      .map((p)=>({ method:p.method, amount:Math.max(0,num(p.amount)) }))
      .filter((p)=>p.amount>0);

    if (!payments.length) {
      payments = [{ method: pos.payments[0]?.method || "Dinheiro", amount: totals.total }];
    } else if (payments.length === 1) {
      const single = payments[0];
      if (single.amount <= 0) single.amount = totals.total;
      if (single.method !== "Dinheiro" && Math.abs(single.amount - totals.total) > 0.009) {
        msg.textContent=`Pagamento ${single.method} deve ser exatamente ${money(totals.total)}.`;
        msg.classList.add("is-error"); return;
      }
      if (single.method === "Dinheiro" && single.amount < totals.total) {
        msg.textContent=`Valor recebido menor que o total. Informe ao menos ${money(totals.total)}.`;
        msg.classList.add("is-error"); return;
      }
    } else {
      const paySum = payments.reduce((s,p)=>s+p.amount,0);
      if (Math.abs(paySum - totals.total) > 0.009) {
        msg.textContent=`Pagamento dividido deve somar exatamente ${money(totals.total)}. Informado: ${money(paySum)}.`;
        msg.classList.add("is-error"); return;
      }
    }

    const payload = {
      p_customer_name: pos.customerName.trim(),
      p_customer_phone: pos.customerPhone.trim(),
      p_service_type: pos.serviceType,
      p_table_ref: pos.table.trim(),
      p_notes: pos.notes.trim(),
      p_items: pos.cart.map((it)=>({
        productId: it.externalId || it.productId,
        quantity: Number(it.qty),
        options: {},
        addons: [],
        notes: it.notes || "",
      })),
      p_payments: payments,
      p_discount: totals.discount,
      p_surcharge: totals.surcharge,
      p_delivery_address: pos.serviceType==="Entrega" ? pos.address : {},
      p_cash_register_id: activeCash.id,
    };

    msg.textContent = "Salvando pedido...";
    const { data, error } = await sb().rpc("create_staff_order", payload);
    if (error) {
      console.error(error);
      msg.textContent = error.message || "Erro ao salvar pedido no Supabase.";
      msg.classList.add("is-error");
      return;
    }

    pos.cart=[]; pos.customerName=""; pos.customerPhone=""; pos.table=""; pos.discount=""; pos.surcharge=""; pos.notes="";
    pos.address={ street:"", neighborhood:"", reference:"", city:"Goiânia - GO", cep:"" };
    pos.payments=[{method:"Dinheiro",amount:""}];
    await Promise.all([loadOrders(false), loadCash(false)]);
    renderView("pos");
    const m2 = document.getElementById("pos-msg");
    if (m2) {
      m2.className="pdv-inline-msg is-ok";
      const troco = Number(data?.change || 0);
      m2.textContent = `Pedido #${data?.seq ?? "—"} criado com sucesso.${troco > 0 ? ` Troco: ${money(troco)}.` : ""}`;
    }
  }

  /* ---------- ORDERS ---------- */
  function getFilteredOrders() {
    let list = ordersCache.slice();
    if (ordersUI.date) {
      list = list.filter((o) => {
        if (!o.created_at) return false;
        const d = new Date(o.created_at); const p=(n)=>String(n).padStart(2,"0");
        return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}` === ordersUI.date;
      });
    }
    if (ordersUI.status !== "todos") list = list.filter((o) => o.status === ordersUI.status);
    const q = ordersUI.q.trim().toLowerCase();
    if (q) list = list.filter((o) => (`#${o.seq||""} ${o.customer_name||""} ${o.customer_phone||""} ${o.service_type||""} ${o.status||""}`).toLowerCase().includes(q));
    list.sort((a,b)=>new Date(b.created_at||0)-new Date(a.created_at||0));
    return list;
  }

  function renderOrders() {
    const list = getFilteredOrders();
    const selected = ordersUI.selectedId ? ordersCache.find((o) => o.id === ordersUI.selectedId) : null;
    const statusOpts = ["todos","Aguardando confirmação","Confirmado","Em preparação","Pronto","Saiu para entrega","Entregue","Cancelado"];
    return `
      <section class="pdv-orders"><div class="pdv-panel">
        <div class="pdv-panel__head"><div><h2>Fila de pedidos</h2><p>Gerencie status e acompanhe atendimento</p></div><span class="pdv-badge">${list.length} pedidos</span></div>
        <div class="pdv-panel__body">
          <div class="pdv-filters">
            <label class="pdv-field"><span>Data</span><input id="ord-date" type="date" value="${escapeHtml(ordersUI.date)}"></label>
            <label class="pdv-field"><span>Status</span><select id="ord-status">${statusOpts.map((s)=>`<option value="${escapeHtml(s)}" ${ordersUI.status===s?"selected":""}>${s==="todos"?"Todos":escapeHtml(s)}</option>`).join("")}</select></label>
            <label class="pdv-field pdv-field--grow"><span>Buscar</span><input id="ord-q" type="search" placeholder="Nº, cliente, telefone..." value="${escapeHtml(ordersUI.q)}"></label>
            <div class="pdv-field pdv-field--actions"><span>&nbsp;</span><button class="btn btn--ghost btn--sm" id="ord-clear-date" type="button">Todas datas</button></div>
          </div>
          <div class="pdv-orders__layout">
            <div class="pdv-orders__list" id="ord-list">
              ${ordersLoading && !list.length ? `<div class="pdv-empty"><strong>Carregando...</strong></div>` : ""}
              ${!ordersLoading && !list.length ? `<div class="pdv-empty"><strong>Nenhum pedido encontrado</strong><p>Ajuste os filtros ou aguarde novos pedidos.</p></div>` : ""}
              ${list.map((o)=>`
                <button class="pdv-order-row ${ordersUI.selectedId===o.id?"is-selected":""}" data-order-id="${escapeHtml(o.id)}">
                  <div class="pdv-order-row__main"><strong>#${escapeHtml(o.seq||"—")} • ${escapeHtml(o.customer_name||"Cliente")}</strong><small>${escapeHtml(fmtDateTime(o.created_at))} • ${escapeHtml(o.service_type||"—")} ${o.table_ref ? "• "+escapeHtml(o.table_ref):""}</small></div>
                  <div class="pdv-order-row__side"><strong>${money(o.total)}</strong><span class="pdv-badge ${statusClass(o.status)}">${escapeHtml(o.status||"—")}</span></div>
                </button>`).join("")}
            </div>
            <div class="pdv-orders__detail" id="ord-detail">
              ${selected ? renderOrderDetail(selected) : `<div class="pdv-empty"><strong>Selecione um pedido</strong><p>O detalhe completo aparecerá aqui.</p></div>`}
            </div>
          </div>
        </div>
      </div></section>`;
  }

  function renderOrderDetail(o) {
    const items = Array.isArray(o.items) ? o.items : [];
    const payments = Array.isArray(o.payments) ? o.payments : [];
    const addr = o.address || {};
    const canAdvance = STATUS_FLOW.indexOf(o.status) >= 0 && STATUS_FLOW.indexOf(o.status) < STATUS_FLOW.length - 1;
    const nextStatus = canAdvance ? STATUS_FLOW[STATUS_FLOW.indexOf(o.status)+1] : null;
    const pendingPayments = payments.filter((p) => ["Pendente", "Parcial"].includes(p.status));
    const paymentLabel = payments.length ? (payments.length === 1 ? payments[0].method : "Pagamento dividido") : "—";
    return `
      <div class="pdv-detail">
        <div class="pdv-detail__head">
          <div><p class="pdv-kicker">Pedido #${escapeHtml(o.seq||"—")}</p><h3>${escapeHtml(o.customer_name||"Cliente")}</h3><p class="pdv-muted">${escapeHtml(fmtDateTime(o.created_at))} • ${escapeHtml(o.origin==="cardapio"?"Cardápio":"PDV")}</p></div>
          <span class="pdv-badge ${statusClass(o.status)}">${escapeHtml(o.status||"—")}</span>
        </div>
        <div class="pdv-detail__grid">
          <div><span class="pdv-muted">Tipo</span><strong>${escapeHtml(o.service_type||"—")}</strong></div>
          <div><span class="pdv-muted">Mesa/Ref.</span><strong>${escapeHtml(o.table_ref||"—")}</strong></div>
          <div><span class="pdv-muted">Telefone</span><strong>${escapeHtml(o.customer_phone||"—")}</strong></div>
          <div><span class="pdv-muted">Pagamento</span><strong>${escapeHtml(paymentLabel)}</strong></div>
        </div>
        ${(o.service_type==="Entrega" && (addr.street||addr.neighborhood)) ? `<div class="pdv-detail__block"><span class="pdv-muted">Endereço</span><div>${escapeHtml(addr.street||"")} ${addr.neighborhood ? "• "+escapeHtml(addr.neighborhood):""}</div>${addr.reference?`<div class="pdv-muted">Ref.: ${escapeHtml(addr.reference)}</div>`:""}</div>` : ""}
        <div class="pdv-detail__block"><span class="pdv-muted">Itens</span><div class="pdv-detail__items">
          ${items.map((it)=>`<div class="pdv-detail__item"><div><strong>${Number(it.quantity||1)}x ${escapeHtml(it.name||"Item")}</strong>${it.options&&Object.keys(it.options).length?`<small>${escapeHtml(Object.values(it.options).join(" / "))}</small>`:""}${(it.addons||[]).length?`<small>+ ${escapeHtml(it.addons.map((a)=>a.name+(a.quantity>1?" x"+a.quantity:"")).join(", "))}</small>`:""}${it.notes?`<small>Obs.: ${escapeHtml(it.notes)}</small>`:""}</div><strong>${money(it.subtotal != null ? it.subtotal : Number(it.unitPrice||0)*Number(it.quantity||1))}</strong></div>`).join("") || `<div class="pdv-muted">Sem itens.</div>`}
        </div></div>
        ${o.notes ? `<div class="pdv-detail__block"><span class="pdv-muted">Observações</span><div>${escapeHtml(o.notes)}</div></div>` : ""}
        <div class="pdv-detail__block"><span class="pdv-muted">Totais</span><div class="pdv-totals pdv-totals--compact"><div><span>Subtotal</span><span>${money(o.subtotal ?? o.total)}</span></div><div><span>Desconto</span><span>- ${money(o.discount||0)}</span></div><div><span>Acréscimo</span><span>+ ${money(o.surcharge||0)}</span></div><div class="pdv-totals__grand"><span>Total</span><strong>${money(o.total)}</strong></div></div></div>
        <div class="pdv-detail__block"><span class="pdv-muted">Pagamento</span><div class="pdv-detail__items">${payments.map((p)=>{
          const change = p.changeFor != null && Number(p.changeFor) > Number(p.amount) ? Number(p.changeFor) - Number(p.amount) : 0;
          return `<div class="pdv-detail__item"><span>${escapeHtml(p.method||"—")}${p.status?` • ${escapeHtml(p.status)}`:""}${change>0?` • troco ${money(change)}`:""}</span><strong>${money(p.amount ?? o.total)}</strong></div>`;
        }).join("") || `<div class="pdv-muted">Sem pagamento registrado.</div>`}</div></div>
        <div class="pdv-detail__actions">
          <label class="pdv-field" style="margin:0;flex:1;min-width:180px;"><span>Status</span><select id="ord-status-change">${["Aguardando confirmação","Confirmado","Em preparação","Pronto","Saiu para entrega","Entregue","Cancelado"].map((s)=>`<option value="${s}" ${o.status===s?"selected":""}>${s}</option>`).join("")}</select></label>
          <button class="btn btn--outline btn--sm" id="ord-apply-status" type="button">Aplicar status</button>
          ${nextStatus ? `<button class="btn btn--gold btn--sm" id="ord-advance" data-next="${escapeHtml(nextStatus)}" type="button">Avançar: ${escapeHtml(nextStatus)}</button>` : ""}
          ${pendingPayments.length ? `<button class="btn btn--gold btn--sm" id="ord-confirm-payment" type="button">Confirmar pagamento</button>` : ""}
          <button class="btn btn--ghost btn--sm" id="ord-print" type="button"><svg class="icon"><use href="#i-print"></use></svg> Imprimir</button>
        </div>
      </div>`;
  }

  function bindOrdersEvents() {
    document.getElementById("ord-date")?.addEventListener("change", (e)=>{ ordersUI.date=e.target.value; renderView("orders"); });
    document.getElementById("ord-status")?.addEventListener("change", (e)=>{ ordersUI.status=e.target.value; renderView("orders"); });
    const q = document.getElementById("ord-q");
    q?.addEventListener("input", (e)=>{ ordersUI.q=e.target.value; renderView("orders"); const nq=document.getElementById("ord-q"); nq?.focus(); nq?.setSelectionRange(nq.value.length,nq.value.length); });
    document.getElementById("ord-clear-date")?.addEventListener("click", ()=>{ ordersUI.date=""; renderView("orders"); });
    document.querySelectorAll("[data-order-id]").forEach((btn)=>btn.addEventListener("click",()=>{ ordersUI.selectedId=btn.dataset.orderId; renderView("orders"); }));

    const showOrderError = (message) => {
      const box = document.getElementById("ord-detail");
      if (!box) return;
      const div = document.createElement("div");
      div.className = "pdv-inline-msg is-error";
      div.textContent = message;
      box.prepend(div);
    };

    const applyStatus = async (status) => {
      if (!ordersUI.selectedId) return;
      const { error } = await sb().rpc("update_order_status", { p_order_id: ordersUI.selectedId, p_status: status });
      if (error) { showOrderError(error.message || "Não foi possível alterar o status."); return; }
      await loadOrders(true);
    };
    document.getElementById("ord-apply-status")?.addEventListener("click", ()=>{ const s=document.getElementById("ord-status-change")?.value; if(s) applyStatus(s); });
    document.getElementById("ord-advance")?.addEventListener("click", (e)=>{ const s=e.currentTarget.dataset.next; if(s) applyStatus(s); });
    document.getElementById("ord-confirm-payment")?.addEventListener("click", async ()=>{
      if (!ordersUI.selectedId) return;
      const { error } = await sb().rpc("confirm_order_payment", {
        p_order_id: ordersUI.selectedId,
        p_cash_register_id: activeCash?.id || null,
      });
      if (error) { showOrderError(error.message || "Não foi possível confirmar o pagamento."); return; }
      await Promise.all([loadOrders(true), loadCash(false)]);
    });
    document.getElementById("ord-print")?.addEventListener("click", ()=>{ const o=ordersCache.find((x)=>x.id===ordersUI.selectedId); if(o) printOrder(o); });
  }

  function printOrder(o) {
    const items = Array.isArray(o.items) ? o.items : [];
    const payments = Array.isArray(o.payments) && o.payments.length ? o.payments : [{method:o.payment?.method||"—", amount:o.total}];
    const addr = o.address || {};
    const win = window.open("", "_blank", "width=420,height=700");
    if (!win) return;
    const rows = items.map((it)=>{ const opts=it.options&&Object.keys(it.options).length?`<div class="muted">${escapeHtml(Object.values(it.options).join(" / "))}</div>`:""; const adds=(it.addons||[]).length?`<div class="muted">+ ${escapeHtml(it.addons.map((a)=>a.name+(a.quantity>1?" x"+a.quantity:"")).join(", "))}</div>`:""; const obs=it.notes?`<div class="muted">Obs: ${escapeHtml(it.notes)}</div>`:""; return `<tr><td>${Number(it.quantity||1)}x ${escapeHtml(it.name||"Item")}${opts}${adds}${obs}</td><td class="r">${money(it.subtotal ?? Number(it.unitPrice||0)*Number(it.quantity||1))}</td></tr>`; }).join("");
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Pedido #${escapeHtml(o.seq||"")}</title><style>body{font-family:Arial,sans-serif;margin:0;padding:16px;color:#111}.ticket{max-width:360px;margin:0 auto}h1{font-size:18px;margin:0 0 4px;text-align:center}.muted{color:#555;font-size:12px}.c{text-align:center}.hr{border-top:1px dashed #999;margin:10px 0}table{width:100%;border-collapse:collapse;font-size:13px}td{padding:4px 0;vertical-align:top}.r{text-align:right;white-space:nowrap}.grand{font-weight:700;font-size:15px}@media print{body{padding:0}.ticket{max-width:none}}</style></head><body><div class="ticket">
      <h1>Restaurante Vitória</h1><div class="c muted">Pedido #${escapeHtml(o.seq||"—")} • ${escapeHtml(fmtDateTime(o.created_at))}</div><div class="c muted">${escapeHtml(o.origin==="cardapio"?"Origem: Cardápio":"Origem: PDV")}</div><div class="hr"></div>
      <div><strong>Cliente:</strong> ${escapeHtml(o.customer_name||"—")}</div><div><strong>Tipo:</strong> ${escapeHtml(o.service_type||"—")} ${o.table_ref?"• Mesa/Ref: "+escapeHtml(o.table_ref):""}</div>
      ${o.customer_phone?`<div><strong>Tel:</strong> ${escapeHtml(o.customer_phone)}</div>`:""}${addr.street?`<div><strong>Endereço:</strong> ${escapeHtml(addr.street)} ${addr.neighborhood?"• "+escapeHtml(addr.neighborhood):""} ${addr.reference?"• Ref: "+escapeHtml(addr.reference):""}</div>`:""}
      <div class="hr"></div><table><tbody>${rows}</tbody></table><div class="hr"></div>
      <table><tbody><tr><td>Subtotal</td><td class="r">${money(o.subtotal ?? o.total)}</td></tr><tr><td>Desconto</td><td class="r">- ${money(o.discount||0)}</td></tr><tr><td>Acréscimo</td><td class="r">+ ${money(o.surcharge||0)}</td></tr><tr class="grand"><td>Total</td><td class="r">${money(o.total)}</td></tr></tbody></table>
      <div class="hr"></div><div><strong>Pagamento:</strong></div>${payments.map((p)=>`<div class="muted">${escapeHtml(p.method||"—")}: ${money(p.amount ?? o.total)}</div>`).join("")}
      ${o.notes?`<div class="hr"></div><div><strong>Obs:</strong> ${escapeHtml(o.notes)}</div>`:""}<div class="hr"></div><div class="c muted">Documento não fiscal</div>
    </div></body></html>`);
    win.document.close();
    win.focus();
    // Impressão disparada pela janela principal (sem <script> inline, compatível com CSP).
    setTimeout(() => { try { win.print(); } catch (_) { /* janela fechada */ } }, 120);
  }

  /* ---------- CAIXA ---------- */
  function isAdmin() { return currentProfile?.role === "admin"; }

  function cashExpected() {
    if (!activeCash) return 0;
    // Saldo físico da gaveta: apenas movimentos em dinheiro.
    // Vendas em Pix/cartão não entram no esperado da gaveta.
    const delta = cashMovements.reduce((sum, m) => {
      const amount = Number(m.amount || 0);
      const isCash = m.method === "Dinheiro";
      if (["Sangria", "Estorno"].includes(m.type)) return sum - amount;
      if (isCash && ["Venda", "Entrada", "Suprimento", "Ajuste"].includes(m.type)) return sum + amount;
      return sum;
    }, 0);
    return Number(activeCash.opening_amount || 0) + delta;
  }

  function renderCash() {
    const msg = cashMessage
      ? `<div class="pdv-inline-msg ${cashMessage.type === "error" ? "is-error" : "is-ok"}">${escapeHtml(cashMessage.text)}</div>`
      : "";
    if (!activeCash) {
      return `
        <section class="pdv-panel"><div class="pdv-panel__body">
          <p class="pdv-kicker">CAIXA</p><h2>Abrir caixa</h2>
          <p class="pdv-muted">Informe o fundo de troco para iniciar o expediente.</p>
          ${msg}
          <div class="pdv-form-grid" style="margin-top:12px;">
            <label class="pdv-field"><span>Fundo de abertura (R$)</span><input id="cash-opening" inputmode="decimal" placeholder="0,00"></label>
            <label class="pdv-field pdv-field--grow"><span>Observações</span><input id="cash-open-notes" placeholder="Opcional"></label>
          </div>
          <button class="btn btn--gold btn--sm" id="cash-open" type="button">ABRIR CAIXA</button>
        </div></section>`;
    }

    const expected = cashExpected();
    const signed = (m) => (["Sangria", "Estorno"].includes(m.type) ? -Number(m.amount || 0) : Number(m.amount || 0));
    return `
      <section class="pdv-panel"><div class="pdv-panel__body">
        <div class="pdv-panel__head" style="padding:0 0 12px;"><div><p class="pdv-kicker">CAIXA ABERTO</p><h2>${escapeHtml(fmtDateTime(activeCash.opened_at))}</h2></div><span class="pdv-badge is-good">Aberto</span></div>
        ${msg}
        <div class="pdv-detail__grid">
          <div><span class="pdv-muted">Fundo</span><strong>${money(activeCash.opening_amount)}</strong></div>
          <div><span class="pdv-muted">Vendas/entradas</span><strong>${money(expected - Number(activeCash.opening_amount || 0))}</strong></div>
          <div><span class="pdv-muted">Esperado na gaveta</span><strong>${money(expected)}</strong></div>
          <div><span class="pdv-muted">Movimentos</span><strong>${cashMovements.length}</strong></div>
        </div>
        <div class="pdv-detail__block"><span class="pdv-muted">Movimentos recentes</span><div class="pdv-detail__items">
          ${cashMovements.map((m)=>`<div class="pdv-detail__item"><div><strong>${escapeHtml(m.type)}</strong><small>${escapeHtml(fmtDateTime(m.created_at))} ${m.description?`• ${escapeHtml(m.description)}`:""} ${m.method?`• ${escapeHtml(m.method)}`:""}</small></div><strong>${money(signed(m))}</strong></div>`).join("") || `<div class="pdv-muted">Nenhum movimento ainda.</div>`}
        </div></div>
        <div class="pdv-form-grid" style="margin-top:12px;">
          <label class="pdv-field"><span>Lançamento manual</span><select id="cash-move-type">
            <option value="Entrada">Entrada</option>
            <option value="Suprimento">Suprimento</option>
            <option value="Sangria">Sangria</option>
            ${isAdmin() ? `<option value="Estorno">Estorno</option>` : ""}
          </select></label>
          <label class="pdv-field"><span>Valor (R$)</span><input id="cash-move-amount" inputmode="decimal" placeholder="0,00"></label>
          <label class="pdv-field pdv-field--grow"><span>Descrição</span><input id="cash-move-desc" placeholder="Opcional"></label>
        </div>
        <button class="btn btn--outline btn--sm" id="cash-add-movement" type="button">LANÇAR MOVIMENTO</button>
        ${isAdmin() ? `
        <div class="pdv-detail__block" style="margin-top:20px;"><span class="pdv-muted">Fechamento</span>
          <div class="pdv-form-grid">
            <label class="pdv-field"><span>Valor informado na gaveta (R$)</span><input id="cash-closing" inputmode="decimal" placeholder="0,00"></label>
            <label class="pdv-field pdv-field--grow"><span>Observações</span><input id="cash-close-notes" placeholder="Opcional"></label>
          </div>
          <button class="btn btn--gold btn--sm" id="cash-close" type="button">FECHAR CAIXA</button>
        </div>` : `
        <div class="pdv-detail__block" style="margin-top:20px;"><span class="pdv-muted">Fechamento</span>
          <p class="pdv-muted">O fechamento do caixa é exclusivo do administrador.</p>
        </div>`}
      </div></section>`;
  }

  function bindCashEvents() {
    const q = (id) => document.getElementById(id);
    const setMessage = (text, type) => { cashMessage = { text, type }; renderView("cash"); };

    q("cash-open")?.addEventListener("click", async () => {
      const amount = num(q("cash-opening")?.value);
      const notes = q("cash-open-notes")?.value || "";
      if (amount < 0) { setMessage("Fundo de abertura inválido.", "error"); return; }
      const { error } = await sb().rpc("open_cash_register", { p_opening_amount: amount, p_notes: notes });
      if (error) { setMessage(error.message || "Não foi possível abrir o caixa.", "error"); return; }
      cashMessage = { text: "Caixa aberto com sucesso.", type: "ok" };
      await Promise.all([loadCash(false), loadOrders(false)]);
      renderView("cash");
    });

    q("cash-add-movement")?.addEventListener("click", async () => {
      if (!activeCash?.id) return;
      const type = q("cash-move-type")?.value || "Entrada";
      const amount = num(q("cash-move-amount")?.value);
      const description = q("cash-move-desc")?.value || "";
      if (amount <= 0) { setMessage("Informe um valor maior que zero.", "error"); return; }
      const { error } = await sb().rpc("add_cash_movement", {
        p_cash_register_id: activeCash.id,
        p_type: type,
        p_amount: amount,
        p_description: description,
        p_method: "Dinheiro",
      });
      if (error) { setMessage(error.message || "Não foi possível lançar o movimento.", "error"); return; }
      cashMessage = { text: "Movimento lançado.", type: "ok" };
      await loadCash(false);
      renderView("cash");
    });

    q("cash-close")?.addEventListener("click", async () => {
      if (!activeCash?.id) return;
      const informed = num(q("cash-closing")?.value);
      const notes = q("cash-close-notes")?.value || "";
      const { data, error } = await sb().rpc("close_cash_register", {
        p_cash_register_id: activeCash.id,
        p_closing_amount_informed: informed,
        p_notes: notes,
      });
      if (error) { setMessage(error.message || "Não foi possível fechar o caixa.", "error"); return; }
      const diff = Number(data?.difference_amount || 0);
      cashMessage = {
        text: `Caixa fechado. Esperado: ${money(data?.closing_amount_expected || 0)}; informado: ${money(informed)}; diferença: ${money(diff)}.`,
        type: diff === 0 ? "ok" : "error",
      };
      await Promise.all([loadCash(false), loadOrders(false)]);
      renderView("cash");
    });
  }

  /* ---------- SHELL / AUTH / ROUTING ---------- */
  function renderPlaceholder(viewKey) {
    const view = VIEWS[viewKey];
    const items = PLANNED[viewKey] || [];
    return `<section class="pdv-panel pdv-placeholder"><div class="pdv-panel__body"><div class="pdv-placeholder__icon"><svg class="icon"><use href="#${view.icon}"></use></svg></div><p class="pdv-kicker">Etapa ${view.stage}</p><h2>${escapeHtml(view.title)}</h2><p>Este módulo faz parte do escopo do PDV e está planejado para implementação na <strong>Etapa ${view.stage}</strong>.</p><ul>${items.map((item)=>`<li>${escapeHtml(item)}</li>`).join("")}</ul><div class="pdv-note">Modo atual: <strong>Supabase</strong> para catálogo, pedidos, caixa e autenticação. Esta visão permanece planejada.</div></div></section>`;
  }

  function renderCurrent() { renderView(currentView()); }

  function renderView(viewKey) {
    let view = VIEWS[viewKey] ? viewKey : "orders";
    if (!isAdmin() && ADMIN_ONLY_VIEWS.has(view)) {
      accessNotice = "Acesso restrito ao administrador.";
      view = "orders";
    }
    const meta = VIEWS[view];
    els.title.textContent = meta.title;
    document.title = `${meta.title} — Painel PDV | Restaurante Vitória`;
    els.navItems.forEach((btn) => { const active = btn.dataset.view === view; btn.classList.toggle("is-active", active); if (active) btn.setAttribute("aria-current","page"); else btn.removeAttribute("aria-current"); });

    if (view === "dashboard") els.content.innerHTML = renderDashboard();
    else if (view === "pos") { els.content.innerHTML = renderPos(); bindPosEvents(); }
    else if (view === "orders") { els.content.innerHTML = renderOrders(); bindOrdersEvents(); }
    else if (view === "cash") { els.content.innerHTML = renderCash(); bindCashEvents(); }
    else els.content.innerHTML = renderPlaceholder(view);

    if (accessNotice) {
      els.content.insertAdjacentHTML("afterbegin", `<div class="pdv-inline-msg is-error">${escapeHtml(accessNotice)}</div>`);
      accessNotice = "";
    }

    history.replaceState(null, "", "#" + view);
    closeSidebar();
  }

  function openSidebar() { els.sidebar.classList.add("is-open"); els.overlay.hidden = false; document.body.classList.add("no-scroll"); }
  function closeSidebar() { els.sidebar.classList.remove("is-open"); els.overlay.hidden = true; document.body.classList.remove("no-scroll"); }
  function updateClock() { const now = new Date(); els.clock.textContent = now.toLocaleString("pt-BR", { weekday:"short", day:"2-digit", month:"2-digit", year:"numeric", hour:"2-digit", minute:"2-digit" }); }
  function currentView() {
    const key = (location.hash || "").replace("#", "");
    if (!key || !VIEWS[key]) return isAdmin() ? "dashboard" : "orders";
    if (!isAdmin() && ADMIN_ONLY_VIEWS.has(key)) {
      accessNotice = "Acesso restrito ao administrador.";
      return "orders";
    }
    return key;
  }

  async function showShell() {
    els.auth.hidden = true; els.shell.hidden = false;
    els.userLabel.textContent = currentProfile?.name || currentUser?.email || "Staff";
    els.navItems.forEach((btn) => {
      const adminOnly = ADMIN_ONLY_VIEWS.has(btn.dataset.view);
      btn.style.display = (!isAdmin() && adminOnly) ? "none" : "";
    });
    updateClock();
    if (!els.clockTimer) els.clockTimer = setInterval(updateClock, 30000);
    subscribeOrders();
    await Promise.all([loadCatalog(), loadCash(false)]);
    await loadOrders(true);
    renderCurrent();
  }

  function showAuth(msg) {
    els.shell.hidden = true; els.auth.hidden = false;
    unsubscribeOrders();
    els.auth.innerHTML = `
      <div class="pdv-auth__card">
        <div class="pdv-auth__brand"><img src="assets/images/logo.png" alt="Logotipo do Restaurante Vitória" width="56" height="56"><span><strong>RESTAURANTE VITÓRIA</strong><small>Acesso ao Painel PDV</small></span></div>
        <h1>Acessar PDV</h1>
        <p>Entre com o e-mail e senha de staff ou administrador.</p>
        <form id="pdv-auth-form" novalidate>
          <div class="pdv-field"><label for="pdv-auth-email">E-mail</label><input id="pdv-auth-email" name="email" type="email" autocomplete="email" required placeholder="admin@email.com"></div>
          <div class="pdv-field"><label for="pdv-auth-pass">Senha</label><input id="pdv-auth-pass" name="pass" type="password" autocomplete="current-password" required minlength="6" placeholder="Sua senha"></div>
          <div class="pdv-auth__error" id="pdv-auth-error">${escapeHtml(msg || "")}</div>
          <div class="pdv-auth__actions"><a class="btn btn--ghost" href="index.html">Voltar ao site</a><button class="btn btn--gold" type="submit">Entrar</button></div>
        </form>
        <div class="pdv-auth__note">Acesso restrito a staff/administrador ativo. Autenticação via Supabase.</div>
      </div>`;
    const form = document.getElementById("pdv-auth-form");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = document.getElementById("pdv-auth-error");
      err.textContent = "";
      const email = form.email.value.trim();
      const pass = form.pass.value;
      if (!email || !pass) { err.textContent = "Informe e-mail e senha."; return; }
      try {
        const { data, error } = await sb().auth.signInWithPassword({ email, password: pass });
        if (error) throw error;
        currentUser = data.user;
        currentProfile = await getProfile(currentUser);
        const allowed = ["admin", "staff"].includes(currentProfile?.role) && currentProfile?.active !== false;
        if (!allowed) {
          skipSignOutNotice = true;
          await sb().auth.signOut();
          currentUser = null; currentProfile = null;
          showAuth("Esta conta não tem permissão de staff/administrador ativo.");
          return;
        }
        showShell();
      } catch (ex) {
        err.textContent = /invalid login credentials/i.test(ex?.message || "") ? "E-mail ou senha inválidos." : (ex?.message || "Não foi possível entrar.");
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
    document.getElementById("pdv-refresh").addEventListener("click", async () => { await Promise.all([loadCatalog(), loadCash(false), loadOrders(true)]); renderCurrent(); });
    document.getElementById("pdv-logout").addEventListener("click", async () => { await sb().auth.signOut(); currentUser=null; currentProfile=null; showAuth(); });
    els.navItems.forEach((btn) => btn.addEventListener("click", () => renderView(btn.dataset.view)));
    window.addEventListener("hashchange", () => { if (!els.shell.hidden) renderView(currentView()); });
    window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeSidebar(); });

    if (sb()) {
      sb().auth.onAuthStateChange((event) => {
        if (event === "SIGNED_OUT") {
          currentUser = null; currentProfile = null;
          if (skipSignOutNotice) { skipSignOutNotice = false; return; }
          showAuth("Sessão encerrada. Entre novamente.");
        }
      });
    }
  }

  async function init() {
    bind();
    if (!sb()) { showAuth("Supabase não configurado. Verifique supabase-config.js."); return; }
    const { data } = await sb().auth.getSession();
    currentUser = data.session?.user || null;
    if (currentUser) {
      currentProfile = await getProfile(currentUser);
      const allowed = ["admin", "staff"].includes(currentProfile?.role) && currentProfile?.active !== false;
      if (allowed) { showShell(); return; }
      skipSignOutNotice = true;
      await sb().auth.signOut();
      currentUser = null; currentProfile = null;
      showAuth("Esta conta não tem permissão de staff/administrador ativo.");
      return;
    }
    showAuth();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
