
export const CONFIG = {
    supabaseUrl: import.meta.env?.VITE_SUPABASE_URL || '',
    supabaseAnonKey: import.meta.env?.VITE_SUPABASE_ANON_KEY || '',
    eventSlug: 'tercera-prueba-2027',
    eventDate: '2027-01-23',
};

export const isConfigured = () =>
    Boolean(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
