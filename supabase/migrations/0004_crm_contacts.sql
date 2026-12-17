
BEGIN;

-- =====================================================
-- 1. FICHAS PERMANENTES DE JUGADORES
-- =====================================================

CREATE TABLE public.player_contacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    player_code TEXT NOT NULL UNIQUE
        DEFAULT (
            'SPC-J-' ||
            upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))
        ),

    full_name TEXT NOT NULL,
    normalized_name TEXT NOT NULL,

    email TEXT,
    normalized_email TEXT,

    phone TEXT,
    normalized_phone TEXT,

    birth_date DATE,

    guardian_name TEXT,
    guardian_email TEXT,
    guardian_phone TEXT,
    guardian_authorized BOOLEAN,
    guardian_data_consent BOOLEAN,

    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'archived', 'anonymized')),

    notes TEXT,

    archived_at TIMESTAMPTZ,
    anonymized_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT player_contacts_name_not_empty
        CHECK (length(trim(full_name)) > 0),

    CONSTRAINT player_contacts_status_dates
        CHECK (
            (status <> 'archived' OR archived_at IS NOT NULL)
            AND
            (status <> 'anonymized' OR anonymized_at IS NOT NULL)
        )
);

COMMENT ON TABLE public.player_contacts IS
'Fichas permanentes de jugadores del CRM. No representan inscripciones concretas.';

-- =====================================================
-- 2. VINCULACIÓN CON LOS PARTICIPANTES EXISTENTES
-- =====================================================

ALTER TABLE public.players
ADD COLUMN contact_id UUID
REFERENCES public.player_contacts(id)
ON DELETE SET NULL;

COMMENT ON COLUMN public.players.contact_id IS
'Ficha permanente del jugador vinculada por confirmación administrativa.';

-- Una ficha no puede aparecer dos veces en la misma inscripción.
CREATE UNIQUE INDEX players_registration_contact_unique
ON public.players (registration_id, contact_id)
WHERE contact_id IS NOT NULL;

-- =====================================================
-- 3. ÍNDICES PARA BÚSQUEDAS Y SUGERENCIAS
-- =====================================================

CREATE INDEX player_contacts_normalized_name_idx
ON public.player_contacts (normalized_name);

CREATE INDEX player_contacts_normalized_email_idx
ON public.player_contacts (normalized_email)
WHERE normalized_email IS NOT NULL;

CREATE INDEX player_contacts_normalized_phone_idx
ON public.player_contacts (normalized_phone)
WHERE normalized_phone IS NOT NULL;

CREATE INDEX player_contacts_status_idx
ON public.player_contacts (status);

CREATE INDEX players_contact_id_idx
ON public.players (contact_id)
WHERE contact_id IS NOT NULL;

-- =====================================================
-- 4. SEGURIDAD RLS
-- =====================================================

ALTER TABLE public.player_contacts ENABLE ROW LEVEL SECURITY;

CREATE POLICY player_contacts_admin_select
ON public.player_contacts
FOR SELECT
TO authenticated
USING (public.is_admin());

CREATE POLICY player_contacts_admin_insert
ON public.player_contacts
FOR INSERT
TO authenticated
WITH CHECK (public.is_admin());

CREATE POLICY player_contacts_admin_update
ON public.player_contacts
FOR UPDATE
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE
ON public.player_contacts
TO authenticated;

-- No se concede DELETE al frontend.
-- El archivo y la anonimización se gestionarán mediante
-- operaciones controladas y auditadas.

COMMIT;
