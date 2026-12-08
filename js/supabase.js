import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

export const isConfigured =
  !SUPABASE_URL.includes('YOUR-PROJECT-REF') && !SUPABASE_PUBLISHABLE_KEY.includes('REPLACE_ME');

if (/^sb_secret_|service_role/.test(SUPABASE_PUBLISHABLE_KEY)) {
  throw new Error('A secret key was put in js/config.js. Remove it and rotate it in Supabase now.');
}

// The session is kept in this device's localStorage and refreshed
// automatically, so you stay logged in until you press "Log out".
export const supabase = isConfigured
  ? createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: 'tracker-auth',
      },
    })
  : null;
