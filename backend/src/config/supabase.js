import { createClient } from "@supabase/supabase-js";

/**
 * Creates a stateless Supabase Auth provider from public SUPABASE_URL + SUPABASE_ANON_KEY.
 * Never embeds service role keys or persists browser session storage on the server.
 */
export function createSupabaseAuthProvider(config) {
  if (!config.supabaseUrl || !config.supabaseAnonKey) {
    return null;
  }

  const client = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false
    }
  });

  return {
    async signInWithPassword({ email, password }) {
      return client.auth.signInWithPassword({ email, password });
    },
    async getUser(accessToken) {
      return client.auth.getUser(accessToken);
    }
  };
}
