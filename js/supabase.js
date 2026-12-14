import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
import {CONFIG,isConfigured} from './config.js';
export const supabase=isConfigured()?createClient(CONFIG.supabaseUrl,CONFIG.supabaseAnonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}):null;
