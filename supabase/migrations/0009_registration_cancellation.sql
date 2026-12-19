BEGIN;

-- =====================================================
-- ANULACIÓN LÓGICA DE INSCRIPCIONES
-- La operación y su auditoría se ejecutan en una única transacción.
-- =====================================================

CREATE OR REPLACE FUNCTION public.cancel_registration(
    p_registration_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_previous_status TEXT;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'No tienes permisos para anular inscripciones.';
    END IF;

    IF p_registration_id IS NULL THEN
        RAISE EXCEPTION 'La inscripción es obligatoria.';
    END IF;

    -- El mismo bloqueo se utiliza en record_payment para serializar ambas operaciones.
    SELECT status
    INTO v_previous_status
    FROM public.registrations
    WHERE id = p_registration_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'La inscripción indicada no existe.';
    END IF;

    IF v_previous_status = 'cancelled' THEN
        RAISE EXCEPTION 'La inscripción ya está anulada.';
    END IF;

    IF v_previous_status NOT IN ('registered', 'pending_verification') THEN
        RAISE EXCEPTION 'La inscripción no se encuentra en un estado que permita anularla.';
    END IF;

    UPDATE public.registrations
    SET status = 'cancelled'
    WHERE id = p_registration_id;

    INSERT INTO public.audit_logs (
        actor_user_id,
        action,
        entity_type,
        entity_id,
        details
    )
    VALUES (
        auth.uid(),
        'registration_cancelled',
        'registration',
        p_registration_id,
        jsonb_build_object(
            'previous_status', v_previous_status,
            'new_status', 'cancelled'
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_registration(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_registration(UUID) TO authenticated;

-- =====================================================
-- PROTECCIÓN DE COBROS EN INSCRIPCIONES ANULADAS
-- Bloquea la inscripción antes de validar y registrar el cobro.
-- Así, cancel_registration y record_payment no pueden cruzarse.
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
    v_registration_status TEXT;
BEGIN
    IF auth.uid() IS NULL OR NOT public.is_admin() THEN
        RAISE EXCEPTION 'No tienes permisos para registrar cobros.';
    END IF;

    IF p_registration_id IS NULL THEN
        RAISE EXCEPTION 'La inscripción es obligatoria.';
    END IF;

    -- Bloqueo compartido con cancel_registration para evitar carreras.
    SELECT status
    INTO v_registration_status
    FROM public.registrations
    WHERE id = p_registration_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'La inscripción indicada no existe.';
    END IF;

    IF v_registration_status = 'cancelled' THEN
        RAISE EXCEPTION 'No se pueden registrar cobros de una inscripción anulada.';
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

COMMIT;
