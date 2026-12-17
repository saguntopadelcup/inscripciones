
BEGIN;

-- =====================================================
-- 1. DESGLOSE INDIVIDUAL DE COMIDAS
-- =====================================================

ALTER TABLE public.registrations
    ADD COLUMN meal_player_1 BOOLEAN,
    ADD COLUMN meal_player_2 BOOLEAN;

COMMENT ON COLUMN public.registrations.meal_player_1
    IS 'Indica si el jugador 1 solicita comida. NULL identifica registros antiguos sin desglose individual.';

COMMENT ON COLUMN public.registrations.meal_player_2
    IS 'Indica si el jugador 2 solicita comida. NULL identifica registros antiguos sin desglose individual.';


-- =====================================================
-- 2. PRECIOS CONFIGURABLES POR EVENTO
-- =====================================================

CREATE TABLE public.event_pricing (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    event_id UUID NOT NULL UNIQUE
        REFERENCES public.events(id) ON DELETE CASCADE,

    registration_fee_per_player NUMERIC(10,2) NOT NULL DEFAULT 28.00,
    meal_player_price NUMERIC(10,2) NOT NULL DEFAULT 5.00,
    meal_guest_price NUMERIC(10,2) NOT NULL DEFAULT 8.00,

    currency TEXT NOT NULL DEFAULT 'EUR'
        CHECK (currency = 'EUR'),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT event_pricing_registration_check
        CHECK (registration_fee_per_player > 0),

    CONSTRAINT event_pricing_meal_player_check
        CHECK (meal_player_price >= 0),

    CONSTRAINT event_pricing_meal_guest_check
        CHECK (meal_guest_price >= 0)
);

COMMENT ON TABLE public.event_pricing
    IS 'Precios históricos y configurables de inscripción y comidas por evento.';


INSERT INTO public.event_pricing (
    event_id,
    registration_fee_per_player,
    meal_player_price,
    meal_guest_price,
    currency
)
SELECT
    id,
    28.00,
    5.00,
    8.00,
    'EUR'
FROM public.events
ON CONFLICT (event_id) DO NOTHING;


-- =====================================================
-- 3. CONCEPTOS ECONÓMICOS DE CADA INSCRIPCIÓN
-- =====================================================

CREATE TABLE public.registration_charges (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    registration_id UUID NOT NULL
        REFERENCES public.registrations(id) ON DELETE RESTRICT,

    charge_type TEXT NOT NULL
        CHECK (
            charge_type IN (
                'registration_player_1',
                'registration_player_2',
                'meal_player_1',
                'meal_player_2',
                'meal_guests'
            )
        ),

    description TEXT NOT NULL,

    quantity INTEGER NOT NULL DEFAULT 1,

    unit_price NUMERIC(10,2) NOT NULL
        CHECK (unit_price >= 0),

    total_amount NUMERIC(10,2) NOT NULL
        CHECK (total_amount >= 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT registration_charges_total_check
        CHECK (
            total_amount = round(quantity * unit_price, 2)
        ),

    CONSTRAINT registration_charges_quantity_check
        CHECK (
            (
                charge_type IN (
                    'registration_player_1',
                    'registration_player_2'
                )
                AND quantity = 1
            )
            OR
            (
                charge_type IN (
                    'meal_player_1',
                    'meal_player_2'
                )
                AND quantity IN (0, 1)
            )
            OR
            (
                charge_type = 'meal_guests'
                AND quantity >= 0
            )
        ),

    CONSTRAINT registration_charges_unique
        UNIQUE (registration_id, charge_type),

    CONSTRAINT registration_charges_id_registration_unique
        UNIQUE (id, registration_id)
);

COMMENT ON TABLE public.registration_charges
    IS 'Desglose económico de cada inscripción: deporte y comidas.';


-- =====================================================
-- 4. COBROS PRESENCIALES
-- =====================================================

ALTER TABLE public.players
    ADD CONSTRAINT players_id_registration_unique
    UNIQUE (id, registration_id);


CREATE TABLE public.payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    registration_id UUID NOT NULL
        REFERENCES public.registrations(id) ON DELETE RESTRICT,

    amount NUMERIC(10,2) NOT NULL
        CHECK (amount > 0),

    payment_method TEXT NOT NULL
        CHECK (
            payment_method IN (
                'cash',
                'bank_transfer',
                'card_present',
                'other'
            )
        ),

    payer_type TEXT NOT NULL
        CHECK (
            payer_type IN (
                'player_1',
                'player_2',
                'pair',
                'other'
            )
        ),

    payer_player_id UUID,

    payer_label TEXT,

    status TEXT NOT NULL DEFAULT 'received'
        CHECK (status IN ('received', 'voided')),

    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    recorded_by UUID
        REFERENCES auth.users(id) ON DELETE SET NULL,

    notes TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT payments_payer_check
        CHECK (
            (
                payer_type IN ('player_1', 'player_2')
                AND payer_player_id IS NOT NULL
            )
            OR
            (
                payer_type IN ('pair', 'other')
                AND payer_player_id IS NULL
            )
        ),

    CONSTRAINT payments_id_registration_unique
        UNIQUE (id, registration_id),

    CONSTRAINT payments_payer_registration_fkey
        FOREIGN KEY (payer_player_id, registration_id)
        REFERENCES public.players(id, registration_id)
        ON DELETE RESTRICT
);

COMMENT ON TABLE public.payments
    IS 'Registro de cobros presenciales realizados por el administrador. No procesa pagos online.';


-- Validación de la identidad del pagador.

CREATE OR REPLACE FUNCTION public.validate_payment_payer()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    expected_player_number SMALLINT;
BEGIN

    IF TG_OP = 'INSERT' AND NEW.status <> 'received' THEN
        RAISE EXCEPTION
            'Un cobro nuevo debe registrarse inicialmente como recibido.';
    END IF;
    IF NEW.payer_type IN ('player_1', 'player_2') THEN

        expected_player_number :=
            CASE NEW.payer_type
                WHEN 'player_1' THEN 1
                WHEN 'player_2' THEN 2
            END;

        IF NEW.payer_player_id IS NULL OR NOT EXISTS (
            SELECT 1
            FROM public.players p
            WHERE p.id = NEW.payer_player_id
              AND p.registration_id = NEW.registration_id
              AND p.player_number = expected_player_number
        ) THEN
            RAISE EXCEPTION
                'El jugador indicado no corresponde al tipo de pagador seleccionado.';
        END IF;

    ELSIF NEW.payer_type IN ('pair', 'other') THEN

        IF NEW.payer_player_id IS NOT NULL THEN
            RAISE EXCEPTION
                'Los pagos de pareja u otros pagadores no deben identificar un jugador individual.';
        END IF;

    END IF;

    RETURN NEW;
END;
$$;


CREATE TRIGGER payments_validate_payer
BEFORE INSERT OR UPDATE OF payer_type, payer_player_id, registration_id
ON public.payments
FOR EACH ROW
EXECUTE FUNCTION public.validate_payment_payer();


-- =====================================================
-- 5. DISTRIBUCIÓN DE LOS COBROS
-- =====================================================


CREATE TABLE public.payment_allocations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    registration_id UUID NOT NULL
        REFERENCES public.registrations(id) ON DELETE RESTRICT,

    payment_id UUID NOT NULL,
    charge_id UUID NOT NULL,

    quantity INTEGER NOT NULL DEFAULT 1
        CHECK (quantity > 0),

    amount NUMERIC(10,2) NOT NULL
        CHECK (amount > 0),

    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT payment_allocations_payment_registration_fkey
        FOREIGN KEY (payment_id, registration_id)
        REFERENCES public.payments(id, registration_id)
        ON DELETE RESTRICT,

    CONSTRAINT payment_allocations_charge_registration_fkey
        FOREIGN KEY (charge_id, registration_id)
        REFERENCES public.registration_charges(id, registration_id)
        ON DELETE RESTRICT,

    CONSTRAINT payment_allocations_unique
        UNIQUE (payment_id, charge_id)
);

COMMENT ON TABLE public.payment_allocations
    IS 'Distribución de cobros presenciales por concepto y cantidad de unidades pagadas.';



-- Validación de límites de asignación.


CREATE OR REPLACE FUNCTION public.validate_payment_allocation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_payment_amount NUMERIC(10,2);
    v_payment_status TEXT;
    v_charge_amount NUMERIC(10,2);
    v_charge_unit_price NUMERIC(10,2);
    v_charge_quantity INTEGER;
    v_allocated_payment NUMERIC(10,2);
    v_allocated_charge NUMERIC(10,2);
    v_allocated_quantity INTEGER;
BEGIN
    SELECT amount, status
    INTO v_payment_amount, v_payment_status
    FROM public.payments
    WHERE id = NEW.payment_id
      AND registration_id = NEW.registration_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'El pago no existe o no pertenece a esta inscripción.';
    END IF;

    IF v_payment_status <> 'received' THEN
        RAISE EXCEPTION 'No se pueden asignar pagos anulados.';
    END IF;

    SELECT total_amount, unit_price, quantity
    INTO v_charge_amount, v_charge_unit_price, v_charge_quantity
    FROM public.registration_charges
    WHERE id = NEW.charge_id
      AND registration_id = NEW.registration_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'El concepto no existe o no pertenece a esta inscripción.';
    END IF;

    IF NEW.amount <> ROUND(NEW.quantity * v_charge_unit_price, 2) THEN
        RAISE EXCEPTION 'El importe no coincide con la cantidad y el precio unitario.';
    END IF;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_allocated_payment
    FROM public.payment_allocations
    WHERE payment_id = NEW.payment_id;

    SELECT COALESCE(SUM(amount), 0), COALESCE(SUM(quantity), 0)
    INTO v_allocated_charge, v_allocated_quantity
    FROM public.payment_allocations
    WHERE charge_id = NEW.charge_id;

    IF v_allocated_payment + NEW.amount > v_payment_amount THEN
        RAISE EXCEPTION 'La asignación supera el importe del cobro.';
    END IF;

    IF v_allocated_quantity + NEW.quantity > v_charge_quantity THEN
        RAISE EXCEPTION 'La cantidad asignada supera las unidades pendientes de este concepto.';
    END IF;

    IF v_allocated_charge + NEW.amount > v_charge_amount THEN
        RAISE EXCEPTION 'La asignación supera el importe total del concepto.';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER payment_allocations_validate
BEFORE INSERT ON public.payment_allocations
FOR EACH ROW
EXECUTE FUNCTION public.validate_payment_allocation();

-- =====================================================
-- REGISTRO TRANSACCIONAL DE COBROS PRESENCIALES
-- =====================================================

CREATE OR REPLACE FUNCTION public.record_payment(
    p_registration_id UUID,
    p_payment_method TEXT,
    p_payer_type TEXT,
    p_allocations JSONB,
    p_payer_player_id UUID DEFAULT NULL,
    p_payer_label TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_payment_id UUID;
    v_total NUMERIC(10,2) := 0;
    v_count INTEGER;
    v_distinct_count INTEGER;
    v_item RECORD;
    v_unit_price NUMERIC(10,2);
    v_charge_quantity INTEGER;
    v_already_paid_quantity INTEGER;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'No tienes permisos para registrar cobros.';
    END IF;

    IF p_registration_id IS NULL THEN
        RAISE EXCEPTION 'La inscripción es obligatoria.';
    END IF;

    IF p_payment_method IS NULL
       OR p_payment_method NOT IN ('cash', 'bank_transfer', 'card_present', 'other') THEN
        RAISE EXCEPTION 'Método de pago no válido.';
    END IF;

    IF p_payer_type IS NULL
       OR p_payer_type NOT IN ('player_1', 'player_2', 'pair', 'other') THEN
        RAISE EXCEPTION 'Tipo de pagador no válido.';
    END IF;

    IF p_allocations IS NULL
       OR jsonb_typeof(p_allocations) <> 'array'
       OR jsonb_array_length(p_allocations) = 0 THEN
        RAISE EXCEPTION 'Debes indicar al menos un concepto que se va a cobrar.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM jsonb_to_recordset(p_allocations)
            AS a(charge_id UUID, quantity INTEGER)
        WHERE a.charge_id IS NULL
           OR a.quantity IS NULL
           OR a.quantity <= 0
    ) THEN
        RAISE EXCEPTION 'Hay conceptos con identificadores o cantidades inválidas.';
    END IF;

    SELECT COUNT(*), COUNT(DISTINCT a.charge_id)
    INTO v_count, v_distinct_count
    FROM jsonb_to_recordset(p_allocations)
        AS a(charge_id UUID, quantity INTEGER);

    IF v_count <> v_distinct_count THEN
        RAISE EXCEPTION 'No puedes repetir un concepto en el mismo cobro.';
    END IF;

    -- Bloquear los conceptos en orden estable y calcular el importe.
    FOR v_item IN
        SELECT a.charge_id, a.quantity
        FROM jsonb_to_recordset(p_allocations)
            AS a(charge_id UUID, quantity INTEGER)
        ORDER BY a.charge_id
    LOOP
        SELECT quantity, unit_price
        INTO v_charge_quantity, v_unit_price
        FROM public.registration_charges
        WHERE id = v_item.charge_id
          AND registration_id = p_registration_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Uno de los conceptos no pertenece a esta inscripción.';
        END IF;

        SELECT COALESCE(SUM(pa.quantity), 0)
        INTO v_already_paid_quantity
        FROM public.payment_allocations pa
        JOIN public.payments p ON p.id = pa.payment_id
        WHERE pa.charge_id = v_item.charge_id
          AND p.status = 'received';

        IF v_already_paid_quantity + v_item.quantity > v_charge_quantity THEN
            RAISE EXCEPTION 'La cantidad solicitada supera las unidades pendientes del concepto.';
        END IF;

        v_total := v_total + ROUND(v_item.quantity * v_unit_price, 2);
    END LOOP;

    IF v_total <= 0 THEN
        RAISE EXCEPTION 'El importe del cobro debe ser superior a cero.';
    END IF;

    INSERT INTO public.payments (
        registration_id,
        amount,
        payment_method,
        payer_type,
        payer_player_id,
        payer_label,
        status,
        recorded_by,
        notes
    )
    VALUES (
        p_registration_id,
        v_total,
        p_payment_method,
        p_payer_type,
        p_payer_player_id,
        p_payer_label,
        'received',
        auth.uid(),
        p_notes
    )
    RETURNING id INTO v_payment_id;

    FOR v_item IN
        SELECT a.charge_id, a.quantity
        FROM jsonb_to_recordset(p_allocations)
            AS a(charge_id UUID, quantity INTEGER)
        ORDER BY a.charge_id
    LOOP
        SELECT unit_price
        INTO v_unit_price
        FROM public.registration_charges
        WHERE id = v_item.charge_id
          AND registration_id = p_registration_id;

        INSERT INTO public.payment_allocations (
            registration_id,
            payment_id,
            charge_id,
            quantity,
            amount
        )
        VALUES (
            p_registration_id,
            v_payment_id,
            v_item.charge_id,
            v_item.quantity,
            ROUND(v_item.quantity * v_unit_price, 2)
        );
    END LOOP;

    RETURN v_payment_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_payment(
    UUID, TEXT, TEXT, JSONB, UUID, TEXT, TEXT
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.record_payment(
    UUID, TEXT, TEXT, JSONB, UUID, TEXT, TEXT
) TO authenticated;



-- =====================================================
-- GENERACIÓN AUTOMÁTICA DE CONCEPTOS ECONÓMICOS
-- =====================================================

CREATE OR REPLACE FUNCTION public.generate_registration_charges(
    p_registration_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_event_id UUID;
    v_meal_player_1 BOOLEAN;
    v_meal_player_2 BOOLEAN;
    v_meal_guests INTEGER;
    v_player_count INTEGER;
    v_existing_count INTEGER;
    v_registration_fee NUMERIC(10,2);
    v_meal_player_price NUMERIC(10,2);
    v_meal_guest_price NUMERIC(10,2);
BEGIN
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND (auth.uid() IS NULL OR NOT public.is_admin()) THEN
        RAISE EXCEPTION 'No tienes permisos para generar los conceptos económicos.';
    END IF;

    IF p_registration_id IS NULL THEN
        RAISE EXCEPTION 'La inscripción es obligatoria.';
    END IF;

    SELECT r.event_id, r.meal_player_1, r.meal_player_2, r.meal_guests
    INTO v_event_id, v_meal_player_1, v_meal_player_2, v_meal_guests
    FROM public.registrations r
    WHERE r.id = p_registration_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'La inscripción indicada no existe.';
    END IF;

    IF v_meal_player_1 IS NULL OR v_meal_player_2 IS NULL THEN
        RAISE EXCEPTION
            'Debes indicar individualmente si cada jugador solicita comida.';
    END IF;

    IF v_meal_guests IS NULL OR v_meal_guests < 0 THEN
        RAISE EXCEPTION 'El número de acompañantes no es válido.';
    END IF;

    SELECT COUNT(*) INTO v_player_count
    FROM public.players p
    WHERE p.registration_id = p_registration_id;

    IF v_player_count <> 2 THEN
        RAISE EXCEPTION
            'La inscripción debe tener exactamente dos jugadores antes de generar sus conceptos.';
    END IF;

    SELECT ep.registration_fee_per_player, ep.meal_player_price, ep.meal_guest_price
    INTO v_registration_fee, v_meal_player_price, v_meal_guest_price
    FROM public.event_pricing ep
    WHERE ep.event_id = v_event_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'El evento no tiene una configuración de precios. Configúrala antes de generar los conceptos.';
    END IF;

    SELECT COUNT(*) INTO v_existing_count
    FROM public.registration_charges rc
    WHERE rc.registration_id = p_registration_id;

    IF v_existing_count = 5 THEN
        RETURN;
    ELSIF v_existing_count <> 0 THEN
        RAISE EXCEPTION
            'La inscripción tiene un desglose económico incompleto. Revisa sus conceptos antes de continuar.';
    END IF;

    INSERT INTO public.registration_charges (
        registration_id, charge_type, description, quantity, unit_price, total_amount
    )
    VALUES
        (p_registration_id, 'registration_player_1',
         'Inscripción deportiva - Jugador 1', 1,
         v_registration_fee, v_registration_fee),
        (p_registration_id, 'registration_player_2',
         'Inscripción deportiva - Jugador 2', 1,
         v_registration_fee, v_registration_fee),
        (p_registration_id, 'meal_player_1',
         'Comida - Jugador 1',
         CASE WHEN v_meal_player_1 THEN 1 ELSE 0 END,
         v_meal_player_price,
         CASE WHEN v_meal_player_1 THEN v_meal_player_price ELSE 0 END),
        (p_registration_id, 'meal_player_2',
         'Comida - Jugador 2',
         CASE WHEN v_meal_player_2 THEN 1 ELSE 0 END,
         v_meal_player_price,
         CASE WHEN v_meal_player_2 THEN v_meal_player_price ELSE 0 END),
        (p_registration_id, 'meal_guests',
         'Comida - Acompañantes', v_meal_guests,
         v_meal_guest_price,
         ROUND(v_meal_guests * v_meal_guest_price, 2));
END;
$$;

REVOKE ALL ON FUNCTION public.generate_registration_charges(UUID)
    FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.generate_registration_charges(UUID)
    TO authenticated, service_role;


-- =====================================================
-- 6. PROTECCIÓN DE IMPORTES Y ANULACIONES
-- =====================================================

CREATE OR REPLACE FUNCTION public.prevent_allocated_amount_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN

    IF TG_TABLE_NAME = 'payments' THEN

        -- Los datos originales del cobro son inmutables.
        IF NEW.registration_id IS DISTINCT FROM OLD.registration_id
           OR NEW.amount IS DISTINCT FROM OLD.amount
           OR NEW.payment_method IS DISTINCT FROM OLD.payment_method
           OR NEW.payer_type IS DISTINCT FROM OLD.payer_type
           OR NEW.payer_player_id IS DISTINCT FROM OLD.payer_player_id
           OR NEW.payer_label IS DISTINCT FROM OLD.payer_label
           OR NEW.received_at IS DISTINCT FROM OLD.received_at
           OR NEW.recorded_by IS DISTINCT FROM OLD.recorded_by
           OR NEW.created_at IS DISTINCT FROM OLD.created_at
        THEN
            RAISE EXCEPTION
                'No se pueden modificar los datos originales de un cobro registrado.';
        END IF;

        -- Solo se permite pasar de recibido a anulado.
        IF NEW.status IS DISTINCT FROM OLD.status THEN

            IF OLD.status <> 'received'
               OR NEW.status <> 'voided' THEN
                RAISE EXCEPTION
                    'La transición de estado del cobro no está permitida.';
            END IF;

            IF EXISTS (
                SELECT 1
                FROM public.payment_allocations
                WHERE payment_id = OLD.id
            ) THEN
                RAISE EXCEPTION
                    'No se puede anular un pago con asignaciones. Primero debe revertirse su distribución.';
            END IF;

        END IF;


    ELSIF TG_TABLE_NAME = 'registration_charges' THEN

    -- Protege todos los datos económicos de un concepto
    -- que ya tiene asignaciones.
    IF (
        NEW.registration_id IS DISTINCT FROM OLD.registration_id
        OR NEW.charge_type IS DISTINCT FROM OLD.charge_type
        OR NEW.quantity IS DISTINCT FROM OLD.quantity
        OR NEW.unit_price IS DISTINCT FROM OLD.unit_price
        OR NEW.total_amount IS DISTINCT FROM OLD.total_amount
    ) AND EXISTS (
        SELECT 1
        FROM public.payment_allocations
        WHERE charge_id = OLD.id
    ) THEN

        RAISE EXCEPTION
            'No se pueden modificar los datos económicos de un concepto que ya tiene asignaciones.';
    END IF;

    END IF;

    RETURN NEW;
END;
$$;


CREATE TRIGGER payments_protect_allocated_amount
BEFORE UPDATE ON public.payments
FOR EACH ROW
EXECUTE FUNCTION public.prevent_allocated_amount_changes();


CREATE TRIGGER charges_protect_allocated_amount
BEFORE UPDATE ON public.registration_charges
FOR EACH ROW
EXECUTE FUNCTION public.prevent_allocated_amount_changes();


-- =====================================================
-- 7. ÍNDICES
-- =====================================================

CREATE INDEX registration_charges_registration_idx
    ON public.registration_charges(registration_id);

CREATE INDEX registration_charges_type_idx
    ON public.registration_charges(charge_type);

CREATE INDEX payments_received_at_idx
    ON public.payments(received_at DESC);

CREATE INDEX payments_status_idx
    ON public.payments(status);

CREATE INDEX payments_recorded_by_idx
    ON public.payments(recorded_by);

CREATE INDEX payments_payer_player_idx
    ON public.payments(payer_player_id)
    WHERE payer_player_id IS NOT NULL;

CREATE INDEX payment_allocations_payment_idx
    ON public.payment_allocations(payment_id);

CREATE INDEX payment_allocations_charge_idx
    ON public.payment_allocations(charge_id);


-- =====================================================
-- 8. ROW LEVEL SECURITY
-- =====================================================

ALTER TABLE public.event_pricing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registration_charges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;


-- Precios por evento

CREATE POLICY event_pricing_admin_select
    ON public.event_pricing
    FOR SELECT TO authenticated
    USING (public.is_admin());

CREATE POLICY event_pricing_admin_insert
    ON public.event_pricing
    FOR INSERT TO authenticated
    WITH CHECK (public.is_admin());

CREATE POLICY event_pricing_admin_update
    ON public.event_pricing
    FOR UPDATE TO authenticated
    USING (public.is_admin())
    WITH CHECK (public.is_admin());


-- Conceptos económicos: lectura directa para el administrador.
-- Las escrituras se realizan únicamente mediante funciones controladas.
CREATE POLICY registration_charges_admin_select
    ON public.registration_charges
    FOR SELECT TO authenticated
    USING (public.is_admin());


-- Cobros: lectura directa; escrituras solo mediante record_payment().
CREATE POLICY payments_admin_select
    ON public.payments
    FOR SELECT TO authenticated
    USING (public.is_admin());

-- Distribución: lectura directa; escrituras solo mediante record_payment().
CREATE POLICY payment_allocations_admin_select
    ON public.payment_allocations
    FOR SELECT TO authenticated
    USING (public.is_admin());


-- =====================================================
-- 9. PERMISOS
-- =====================================================

GRANT SELECT, INSERT, UPDATE
    ON public.event_pricing TO authenticated;

GRANT SELECT
    ON public.registration_charges TO authenticated;

REVOKE INSERT, UPDATE, DELETE
    ON public.registration_charges FROM authenticated;

GRANT SELECT ON public.payments TO authenticated;
GRANT SELECT ON public.payment_allocations TO authenticated;

REVOKE INSERT, UPDATE, DELETE
    ON public.payments FROM authenticated;

REVOKE INSERT, UPDATE, DELETE
    ON public.payment_allocations FROM authenticated;


COMMIT;
