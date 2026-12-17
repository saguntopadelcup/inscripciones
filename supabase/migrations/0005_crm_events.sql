
BEGIN;

-- =====================================================
-- 1. AMPLIAR EVENTS
-- =====================================================

ALTER TABLE public.events
    ADD COLUMN event_type TEXT NOT NULL DEFAULT 'regular',
    ADD COLUMN season_year INTEGER,
    ADD COLUMN event_number INTEGER,
    ADD COLUMN status TEXT NOT NULL DEFAULT 'scheduled',
    ADD COLUMN registration_open_at TIMESTAMPTZ,
    ADD COLUMN registration_close_at TIMESTAMPTZ,
    ADD COLUMN config JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Completar la temporada de los eventos existentes.
UPDATE public.events
SET season_year = EXTRACT(YEAR FROM event_date)::INTEGER
WHERE season_year IS NULL;

-- Identificar la tercera prueba ya existente.
UPDATE public.events
SET event_number = 3
WHERE slug = 'tercera-prueba-2027'
  AND event_type = 'regular'
  AND event_number IS NULL;

ALTER TABLE public.events
    ALTER COLUMN season_year SET NOT NULL;

ALTER TABLE public.events
    ADD CONSTRAINT events_type_check
    CHECK (event_type IN ('regular', 'master_final'));

ALTER TABLE public.events
    ADD CONSTRAINT events_status_check
    CHECK (
        status IN (
            'draft',
            'scheduled',
            'registration_open',
            'registration_closed',
            'in_progress',
            'completed',
            'cancelled'
        )
    );

ALTER TABLE public.events
    ADD CONSTRAINT events_season_year_check
    CHECK (season_year BETWEEN 2000 AND 2200);

ALTER TABLE public.events
    ADD CONSTRAINT events_number_check
    CHECK (
        (
            event_type = 'regular'
            AND event_number IS NOT NULL
            AND event_number > 0
        )
        OR
        (
            event_type = 'master_final'
            AND event_number IS NULL
        )
    );

ALTER TABLE public.events
    ADD CONSTRAINT events_registration_dates_check
    CHECK (
        registration_open_at IS NULL
        OR registration_close_at IS NULL
        OR registration_close_at >= registration_open_at
    );

-- Numeración de pruebas regulares por temporada.
CREATE UNIQUE INDEX events_regular_number_unique
ON public.events (season_year, event_number)
WHERE event_type = 'regular';

-- Un Master Final por temporada.
CREATE UNIQUE INDEX events_master_final_unique
ON public.events (season_year)
WHERE event_type = 'master_final';

CREATE INDEX events_season_status_idx
ON public.events (season_year, status);

CREATE INDEX events_date_idx
ON public.events (event_date);

COMMENT ON COLUMN public.events.event_type IS
'Tipo de evento: regular o master_final.';

COMMENT ON COLUMN public.events.config IS
'Configuración específica del evento en formato JSONB.';

-- =====================================================
-- 2. CATEGORÍAS POR EVENTO
-- =====================================================

CREATE TABLE public.event_categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    event_id UUID NOT NULL
        REFERENCES public.events(id)
        ON DELETE CASCADE,

    category TEXT NOT NULL
        CHECK (category IN ('1ª', '2ª', '3ª', '4ª')),

    min_level NUMERIC(4,2),
    max_level NUMERIC(4,2),

    capacity INTEGER,

    active BOOLEAN NOT NULL DEFAULT true,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT event_categories_unique
        UNIQUE (event_id, category),

    CONSTRAINT event_categories_capacity_check
        CHECK (capacity IS NULL OR capacity > 0),

    CONSTRAINT event_categories_level_check
        CHECK (
            min_level IS NULL
            OR max_level IS NULL
            OR min_level <= max_level
        )
);

COMMENT ON TABLE public.event_categories IS
'Categorías deportivas habilitadas y configuradas para cada evento.';

-- =====================================================
-- 3. CONFIGURACIÓN INICIAL DEL EVENTO EXISTENTE
-- =====================================================

INSERT INTO public.event_categories (
    event_id,
    category,
    min_level,
    max_level
)
SELECT
    id,
    category,
    min_level,
    max_level
FROM public.events
CROSS JOIN (
    VALUES
        ('1ª', 4.00::numeric, 4.75::numeric),
        ('2ª', 3.25::numeric, 3.75::numeric),
        ('3ª', 2.25::numeric, 3.00::numeric),
        ('4ª', NULL::numeric, 2.00::numeric)
) AS categories(category, min_level, max_level)
WHERE slug = 'tercera-prueba-2027'
ON CONFLICT (event_id, category) DO NOTHING;

-- =====================================================
-- 4. ÍNDICES
-- =====================================================

CREATE INDEX event_categories_event_idx
ON public.event_categories (event_id);

CREATE INDEX event_categories_active_idx
ON public.event_categories (event_id, active);

-- =====================================================
-- 5. RLS: EVENTS
-- =====================================================

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

CREATE POLICY events_admin_insert
ON public.events
FOR INSERT
TO authenticated
WITH CHECK (public.is_admin());

CREATE POLICY events_admin_update
ON public.events
FOR UPDATE
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE
ON public.events
TO authenticated;

-- =====================================================
-- 6. RLS: EVENT CATEGORIES
-- =====================================================

ALTER TABLE public.event_categories ENABLE ROW LEVEL SECURITY;

CREATE POLICY event_categories_admin_select
ON public.event_categories
FOR SELECT
TO authenticated
USING (public.is_admin());

CREATE POLICY event_categories_admin_insert
ON public.event_categories
FOR INSERT
TO authenticated
WITH CHECK (public.is_admin());

CREATE POLICY event_categories_admin_update
ON public.event_categories
FOR UPDATE
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

GRANT SELECT, INSERT, UPDATE
ON public.event_categories
TO authenticated;

-- No se habilita DELETE directo desde el frontend.
-- Los eventos se cancelan y las categorías se desactivan.

COMMIT;
