/* Shared member identity client. The SDK owns session persistence and recovery. */
(() => {
  'use strict';

  let client, sdk;
  function memberClient() {
    const config = window.COMMON_CONFIG;
    if (config?.communityBackendReady !== true || !config.supabaseUrl ||
        !config.supabaseAnonKey || !window.supabase?.createClient) return null;

    client ??= window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });
    return client;
  }

  async function loadMemberClient() {
    const config = window.COMMON_CONFIG;
    if (config?.communityBackendReady !== true || !config.supabaseUrl || !config.supabaseAnonKey) return null;
    if (!window.supabase?.createClient) {
      sdk ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.119.2/dist/umd/supabase.min.js';
        script.onload = resolve;
        script.onerror = () => { script.remove(); reject(Error('Member client could not load.')); };
        document.head.append(script);
      }).catch(error => { sdk = null; throw error; });
      await sdk;
    }
    return memberClient();
  }

  window.CommonSession = Object.freeze({ memberClient, loadMemberClient });
})();
