/**
 * assets/js/pdv/storage.js
 * Camada de dados local (Opção A - Local-only).
 * Persistência em localStorage por dispositivo/navegador.
 * NÃO sincroniza automaticamente entre dispositivos.
 */
(function () {
  "use strict";

  const RV = (window.RV = window.RV || {});
  const DB_KEY = "rv-pdv-db-v1";

  const DEFAULT_SETTINGS = {
    printerWidth: 80,
    autoPrintOnConfirm: false,
    storeName: "Restaurante Vitória",
    storePhone: "+55 (62) 98166-8576",
    storeAddress: "R. Orquídea, 175 - St. Dona Iris, Trindade - GO, 75380-000",
  };

  function uid(prefix) {
    return (
      prefix +
      "_" +
      Date.now().toString(36) +
      "_" +
      Math.random().toString(36).slice(2, 10)
    );
  }

  function nowISO() {
    return new Date().toISOString();
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function load() {
    try {
      const raw = localStorage.getItem(DB_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function baseDB() {
    const seedProducts = (RV.PRODUCTS || []).map((p, index) => ({
      id: p.id,
      name: p.name,
      categoryId: p.category,
      price: Number(p.price || 0),
      description: p.description || "",
      image: p.image || "",
      alt: p.alt || p.name || "",
      active: p.available !== false,
      featured: false,
      allowAddons: !!p.allowAddons,
      options: clone(p.options || []),
      sortOrder: index + 1,
    }));

    const seedCategories = (RV.CATEGORIES || [])
      .filter((c) => c.id !== "todos")
      .map((c, index) => ({ id: c.id, name: c.label, active: true, sortOrder: index + 1 }));

    return {
      version: 1,
      seq: { order: 0 },
      settings: clone(DEFAULT_SETTINGS),
      categories: seedCategories,
      products: seedProducts,
      customers: [],
      orders: [],
      tabs: [],
      cashSessions: [],
      cashMovements: [],
      users: [],
      audit: [],
    };
  }

  function ensureDB() {
    let db = load();
    if (!db) {
      db = baseDB();
      save(db);
    }
    // Garantir coleções mínimas
    const base = baseDB();
    Object.keys(base).forEach((k) => {
      if (db[k] === undefined) db[k] = clone(base[k]);
    });
    db.seq = db.seq || { order: 0 };
    if (typeof db.seq.order !== "number") db.seq.order = 0;
    db.settings = Object.assign({}, DEFAULT_SETTINGS, db.settings || {});
    return db;
  }

  function save(db) {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  }

  function mutate(fn) {
    const db = ensureDB();
    const result = fn(db);
    save(db);
    return result;
  }

  function read(fn) {
    const db = ensureDB();
    return fn(clone(db));
  }

  function nextOrderSeq() {
    return mutate((db) => {
      db.seq.order = (Number(db.seq.order) || 0) + 1;
      return db.seq.order;
    });
  }

  function collection(name) {
    return {
      all() {
        return read((db) => db[name] || []);
      },
      get(id) {
        return read((db) => (db[name] || []).find((item) => item.id === id) || null);
      },
      insert(item) {
        return mutate((db) => {
          db[name] = db[name] || [];
          const record = Object.assign({ id: uid(name.slice(0, 3)) }, item, {
            createdAt: item.createdAt || nowISO(),
            updatedAt: nowISO(),
          });
          db[name].push(record);
          return clone(record);
        });
      },
      update(id, patch) {
        return mutate((db) => {
          db[name] = db[name] || [];
          const idx = db[name].findIndex((item) => item.id === id);
          if (idx === -1) return null;
          db[name][idx] = Object.assign({}, db[name][idx], patch, { updatedAt: nowISO() });
          return clone(db[name][idx]);
        });
      },
      remove(id) {
        return mutate((db) => {
          db[name] = db[name] || [];
          const before = db[name].length;
          db[name] = db[name].filter((item) => item.id !== id);
          return db[name].length !== before;
        });
      },
      setAll(items) {
        return mutate((db) => {
          db[name] = clone(items);
          return clone(db[name]);
        });
      },
    };
  }

  const api = {
    key: DB_KEY,
    uid,
    nowISO,
    ensure: ensureDB,
    readDB: () => read((db) => db),
    mutate,
    read,
    nextOrderSeq,
    settings: {
      get() {
        return read((db) => Object.assign({}, DEFAULT_SETTINGS, db.settings || {}));
      },
      update(patch) {
        return mutate((db) => {
          db.settings = Object.assign({}, DEFAULT_SETTINGS, db.settings || {}, patch || {});
          return clone(db.settings);
        });
      },
    },
    categories: collection("categories"),
    products: collection("products"),
    customers: collection("customers"),
    orders: collection("orders"),
    tabs: collection("tabs"),
    cashSessions: collection("cashSessions"),
    cashMovements: collection("cashMovements"),
    users: collection("users"),
    audit: collection("audit"),
    resetSeed() {
      const db = baseDB();
      save(db);
      return clone(db);
    },
  };

  RV.Storage = api;
})();