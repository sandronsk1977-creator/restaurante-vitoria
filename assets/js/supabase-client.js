/**
 * Cliente Supabase + helpers de autenticação/perfil.
 * Depende de: supabase-config.js e assets/vendor/supabase/supabase.js
 */
(function () {
  "use strict";
  const RV = (window.RV = window.RV || {});
  if (!window.supabase || !RV.SUPABASE_URL || !RV.SUPABASE_ANON_KEY) {
    console.warn("Supabase não configurado.");
    return;
  }

  // Sessões independentes: o PDV usa uma chave de storage própria.
  // Assim, o logout do cliente no cardápio não encerra a sessão de admin/staff
  // aberta no PDV no mesmo navegador/origem.
  const isPdv = /\/pdv(\.html)?$/i.test(window.location.pathname);
  const sbOptions = isPdv ? { auth: { storageKey: "rv-pdv-auth" } } : {};
  const sb = window.supabase.createClient(RV.SUPABASE_URL, RV.SUPABASE_ANON_KEY, sbOptions);
  RV.sb = sb;

  RV.sbAuth = {
    async getSession() {
      const { data } = await sb.auth.getSession();
      return data.session || null;
    },
    async getUser() {
      const { data } = await sb.auth.getUser();
      return data.user || null;
    },
    async getProfile() {
      const user = await this.getUser();
      if (!user) return null;
      const { data, error } = await sb.from("profiles").select("*").eq("id", user.id).maybeSingle();
      if (error) console.warn("profile error", error);
      return data || { id: user.id, email: user.email, name: user.user_metadata?.name || "", role: "customer" };
    },
    async signUp({ name, email, password, phone }) {
      const { data, error } = await sb.auth.signUp({
        email,
        password,
        options: { data: { name: name || "", phone: phone || "" } },
      });
      if (error) throw error;
      // O trigger on_auth_user_created já cria o perfil no servidor.
      // Só fazemos upsert quando há sessão (confirmação de e-mail desativada);
      // com confirmação ativa não há JWT e o perfil já foi criado pelo trigger.
      if (data.session && data.user) {
        const { error: profileError } = await sb
          .from("profiles")
          .upsert(
            { id: data.user.id, email, name: name || "", phone: phone || "" },
            { onConflict: "id" }
          );
        if (profileError) console.warn("profile upsert", profileError);
      }
      return data;
    },
    async signIn({ email, password }) {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return data;
    },
    async signOut() {
      await sb.auth.signOut();
    },
    onAuthStateChange(cb) {
      return sb.auth.onAuthStateChange(cb);
    },
  };
})();