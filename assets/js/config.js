import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export const SUPABASE_URL = 'https://loicsbdylrumreqhiekj.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_jAiVrzvpUMW7_YHCddrNdA_NWfgU8Wp';

// We use the smart-function URL you successfully deployed
export const EDGE_FUNCTION_URL = `${SUPABASE_URL}/functions/v1/smart-function`;

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  }
});