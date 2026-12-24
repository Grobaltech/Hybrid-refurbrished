import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});
const validUsername = (v: string) => /^[a-z0-9._-]{3,40}$/.test(v);
const validEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const validUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization");
  if (!url || !key) return reply({ error: "Server configuration is incomplete." }, 500);
  if (!authorization?.startsWith("Bearer ")) return reply({ error: "Please sign in again." }, 401);

  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await db.auth.getUser(authorization.slice(7));
  const user = authData.user;
  if (authError || !user) return reply({ error: "Your session is invalid or expired. Sign in again." }, 401);
  const { data: caller, error: callerError } = await db.from("profiles")
    .select("id, role, disabled, shop_id, branch_id").eq("id", user.id).maybeSingle();
  if (callerError) return reply({ error: "Could not verify your account permissions." }, 500);
  if (!caller || caller.disabled) return reply({ error: "Your account is disabled or has no staff profile." }, 403);

  try {
    const body = await req.json();
    const action = String(body?.action ?? "");

    // Platform provisioning is reserved exclusively for the System Super Admin.
    if (action === "create_shop_director") {
      if (caller.role !== "super_admin") return reply({ error: "Only the System Super Admin can create a Shop Director." }, 403);
      const username = String(body.username ?? "").trim().toLowerCase();
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      if (!validUsername(username)) return reply({ error: "Username must be 3–40 characters and use letters, numbers, dots, underscores or hyphens." }, 400);
      if (!validEmail(email)) return reply({ error: "Enter a valid director email address." }, 400);
      if (password.length < 10) return reply({ error: "Password must contain at least 10 characters." }, 400);
      if (email === String(user.email ?? "").toLowerCase()) return reply({ error: "The Shop Director must use a different email." }, 400);
      const { data: existing, error: existingError } = await db.from("profiles").select("id").eq("role", "admin").limit(1);
      if (existingError) throw existingError;
      if (existing?.length) return reply({ error: "A Shop Director account already exists." }, 409);

      let createdId: string | null = null, shopId: string | null = null;
      try {
        const { data: created, error: createError } = await db.auth.admin.createUser({
          email, password, email_confirm: true, user_metadata: { username, account_type: "shop_director" },
        });
        if (createError || !created.user) throw createError ?? new Error("Could not create director login.");
        createdId = created.user.id;
        const { data: shop, error: shopError } = await db.from("shops")
          .insert({ director_id: createdId, currency: "UGX", timezone: "Africa/Kampala" }).select("id").single();
        if (shopError || !shop) throw shopError ?? new Error("Could not create shop workspace.");
        shopId = shop.id;
        const { error: profileError } = await db.from("profiles").insert({
          id: createdId, username, role: "admin", email, disabled: false, shop_id: shopId,
        });
        if (profileError) throw profileError;
        const { data: branch, error: branchError } = await db.from("branches")
          .insert({ shop_id: shopId, name: "Main Branch", code: "MAIN", created_by: createdId }).select("id").single();
        if (branchError || !branch) throw branchError ?? new Error("Could not create the main branch.");
        const { error: updateError } = await db.from("profiles").update({ branch_id: branch.id }).eq("id", createdId);
        if (updateError) throw updateError;
        return reply({ ok: true, id: createdId, shop_id: shopId, branch_id: branch.id, role: "admin", message: "Shop Director and workspace created." }, 201);
      } catch (error) {
        if (shopId) await db.from("shops").delete().eq("id", shopId);
        if (createdId) await db.auth.admin.deleteUser(createdId);
        throw error;
      }
    }

    // Shop staff management: the Shop Director is the only shop-level administrator.
    if (caller.role !== "admin") return reply({ error: "Shop Director permission required." }, 403);
    if (!caller.shop_id) return reply({ error: "Your director account is not linked to a shop workspace." }, 403);

    if (action === "list") {
      const { data, error } = await db.from("profiles")
        .select("id, username, email, phone, role, disabled, created_at, branch_id")
        .eq("shop_id", caller.shop_id).neq("role", "admin").order("created_at", { ascending: false });
      if (error) throw error;
      return reply({ users: data ?? [] });
    }

    if (action === "create") {
      const username = String(body.username ?? "").trim().toLowerCase();
      const email = String(body.email ?? "").trim().toLowerCase();
      const password = String(body.password ?? "");
      const role = String(body.role ?? "cashier");
      if (!validUsername(username)) return reply({ error: "Username must be 3–40 characters and use letters, numbers, dots, underscores or hyphens." }, 400);
      if (!validEmail(email)) return reply({ error: "Enter a valid staff email address." }, 400);
      if (password.length < 10) return reply({ error: "Password must contain at least 10 characters." }, 400);
      if (!["manager", "cashier"].includes(role)) return reply({ error: "A Shop Director can create Manager or Cashier accounts only." }, 400);
      const branchId = String(body.branch_id ?? caller.branch_id ?? "");
      if (!validUuid(branchId)) return reply({ error: "Select a valid branch for this staff member." }, 400);
      const { data: branch, error: branchError } = await db.from("branches").select("id").eq("id", branchId).eq("shop_id", caller.shop_id).maybeSingle();
      if (branchError) throw branchError;
      if (!branch) return reply({ error: "The selected branch does not belong to your shop." }, 403);

      const { data: created, error: createError } = await db.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { username },
      });
      if (createError || !created.user) return reply({ error: createError?.message ?? "Could not create staff login." }, 400);
      const { error: insertError } = await db.from("profiles").insert({
        id: created.user.id, username, role, phone: body.phone ? String(body.phone).trim() : null,
        email, disabled: false, shop_id: caller.shop_id, branch_id: branchId,
      });
      if (insertError) {
        await db.auth.admin.deleteUser(created.user.id);
        return reply({ error: insertError.message }, 400);
      }
      return reply({ ok: true, id: created.user.id, message: "Staff account created." }, 201);
    }

    const userId = String(body.user_id ?? "");
    if (!validUuid(userId)) return reply({ error: "A valid user ID is required." }, 400);
    const { data: target, error: targetError } = await db.from("profiles")
      .select("id, role, shop_id").eq("id", userId).maybeSingle();
    if (targetError) throw targetError;
    if (!target || target.shop_id !== caller.shop_id) return reply({ error: "Staff account not found in your shop." }, 404);
    if (target.role === "super_admin" || target.role === "admin") return reply({ error: "A Shop Director cannot manage another Shop Director or a System Super Admin." }, 403);

    if (action === "set_disabled") {
      const disabled = body.disabled === true;
      const { error } = await db.from("profiles").update({ disabled }).eq("id", userId).eq("shop_id", caller.shop_id);
      if (error) throw error;
      const { error: authUpdateError } = await db.auth.admin.updateUserById(userId, { ban_duration: disabled ? "876000h" : "none" });
      if (authUpdateError) throw authUpdateError;
      return reply({ ok: true });
    }
    if (action === "set_role") {
      const role = String(body.role ?? "");
      if (!["manager", "cashier"].includes(role)) return reply({ error: "Staff roles can only be Manager or Cashier." }, 400);
      const { error } = await db.from("profiles").update({ role }).eq("id", userId).eq("shop_id", caller.shop_id);
      if (error) throw error;
      return reply({ ok: true });
    }
    if (action === "reset_password") {
      const password = String(body.password ?? "");
      if (password.length < 10) return reply({ error: "Password must contain at least 10 characters." }, 400);
      const { error } = await db.auth.admin.updateUserById(userId, { password });
      if (error) throw error;
      return reply({ ok: true });
    }
    if (action === "get_access") {
      const [caps, pages] = await Promise.all([
        db.from("user_caps").select("cap, allowed").eq("user_id", userId),
        db.from("user_page_access").select("page, allowed").eq("user_id", userId),
      ]);
      if (caps.error) throw caps.error;
      if (pages.error) throw pages.error;
      return reply({ caps: (caps.data ?? []).filter(x => x.allowed).map(x => x.cap),
        pages: Object.fromEntries((pages.data ?? []).map(x => [x.page, x.allowed])) });
    }
    if (action === "set_access") {
      const caps = Array.isArray(body.caps) ? [...new Set(body.caps.map(String).filter(Boolean))] : [];
      const pages = body.pages && typeof body.pages === "object" && !Array.isArray(body.pages) ? body.pages : {};
      const { error: deleteCapsError } = await db.from("user_caps").delete().eq("user_id", userId);
      if (deleteCapsError) throw deleteCapsError;
      if (caps.length) {
        const { error } = await db.from("user_caps").insert(caps.map(cap => ({ user_id: userId, cap, allowed: true })));
        if (error) throw error;
      }
      const { error: deletePagesError } = await db.from("user_page_access").delete().eq("user_id", userId);
      if (deletePagesError) throw deletePagesError;
      const entries = Object.entries(pages).filter(([page, allowed]) =>
        /^[a-z0-9_-]{1,80}$/i.test(page) && typeof allowed === "boolean")
        .map(([page, allowed]) => ({ user_id: userId, page, allowed }));
      if (entries.length) {
        const { error } = await db.from("user_page_access").insert(entries);
        if (error) throw error;
      }
      return reply({ ok: true });
    }
    return reply({ error: "Unknown admin action." }, 400);
  } catch (error) {
    console.error("smooth-processor error:", error);
    return reply({ error: error instanceof Error ? error.message : "Unexpected server error." }, 500);
  }
});