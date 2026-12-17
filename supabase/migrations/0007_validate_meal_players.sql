
BEGIN;

CREATE OR REPLACE FUNCTION public.generate_registration_charges(
    p_registration_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_event_id UUID;
    v_meal_player_1 BOOLEAN;
    v_meal_player_2 BOOLEAN;
    v_meal_players SMALLINT;
    v_meal_guests INTEGER;
    v_player_count INTEGER;
    v_existing_count INTEGER;
    v_registration_fee NUMERIC(10,2);
    v_meal_player_price NUMERIC(10,2);
    v_meal_guest_price NUMERIC(10,2);
BEGIN
    -- Comprobar permisos.
    IF auth.role() IS DISTINCT FROM 'service_role'
       AND (auth.uid() IS NULL OR NOT public.is_admin()) THEN
        RAISE EXCEPTION
            'No tienes permisos para generar los conceptos económicos.';
    END IF;

    IF p_registration_id IS NULL THEN
        RAISE EXCEPTION 'La inscripción es obligatoria.';
    END IF;

    -- Bloquear la inscripción y recuperar sus datos.
    SELECT
        r.event_id,
        r.meal_player_1,
        r.meal_player_2,
        r.meal_players,
        r.meal_guests
    INTO
        v_event_id,
        v_meal_player_1,
        v_meal_player_2,
        v_meal_players,
        v_meal_guests
    FROM public.registrations r
    WHERE r.id = p_registration_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'La inscripción indicada no existe.';
    END IF;

    -- Exigir una decisión individual para cada jugador.
    IF v_meal_player_1 IS NULL OR v_meal_player_2 IS NULL THEN
        RAISE EXCEPTION
            'Debes indicar individualmente si cada jugador solicita comida.';
    END IF;

    -- Comprobar coherencia entre elecciones individuales y total.
    IF v_meal_players <> (
        CASE WHEN v_meal_player_1 THEN 1 ELSE 0 END
        +
        CASE WHEN v_meal_player_2 THEN 1 ELSE 0 END
    ) THEN
        RAISE EXCEPTION
            'El total de jugadores con comida no coincide con las elecciones individuales.';
    END IF;

    IF v_meal_guests IS NULL OR v_meal_guests < 0 THEN
        RAISE EXCEPTION
            'El número de acompañantes no es válido.';
    END IF;

    -- Comprobar que existen exactamente dos jugadores.
    SELECT COUNT(*)
    INTO v_player_count
    FROM public.players p
    WHERE p.registration_id = p_registration_id;

    IF v_player_count <> 2 THEN
        RAISE EXCEPTION
            'La inscripción debe tener exactamente dos jugadores antes de generar sus conceptos.';
    END IF;

    -- Recuperar las tarifas del evento.
    SELECT
        ep.registration_fee_per_player,
        ep.meal_player_price,
        ep.meal_guest_price
    INTO
        v_registration_fee,
        v_meal_player_price,
        v_meal_guest_price
    FROM public.event_pricing ep
    WHERE ep.event_id = v_event_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'El evento no tiene una configuración de precios. Configúrala antes de generar los conceptos.';
    END IF;

    -- Evitar duplicados y detectar desgloses incompletos.
    SELECT COUNT(*)
    INTO v_existing_count
    FROM public.registration_charges rc
    WHERE rc.registration_id = p_registration_id;

    IF v_existing_count = 5 THEN
        RETURN;
    ELSIF v_existing_count <> 0 THEN
        RAISE EXCEPTION
            'La inscripción tiene un desglose económico incompleto. Revisa sus conceptos antes de continuar.';
    END IF;

    -- Generar los cinco conceptos económicos.
    INSERT INTO public.registration_charges (
        registration_id,
        charge_type,
        description,
        quantity,
        unit_price,
        total_amount
    )
    VALUES
        (
            p_registration_id,
            'registration_player_1',
            'Inscripción deportiva - Jugador 1',
            1,
            v_registration_fee,
            v_registration_fee
        ),
        (
            p_registration_id,
            'registration_player_2',
            'Inscripción deportiva - Jugador 2',
            1,
            v_registration_fee,
            v_registration_fee
        ),
        (
            p_registration_id,
            'meal_player_1',
            'Comida - Jugador 1',
            CASE WHEN v_meal_player_1 THEN 1 ELSE 0 END,
            v_meal_player_price,
            CASE WHEN v_meal_player_1 THEN v_meal_player_price ELSE 0 END
        ),
        (
            p_registration_id,
            'meal_player_2',
            'Comida - Jugador 2',
            CASE WHEN v_meal_player_2 THEN 1 ELSE 0 END,
            v_meal_player_price,
            CASE WHEN v_meal_player_2 THEN v_meal_player_price ELSE 0 END
        ),
        (
            p_registration_id,
            'meal_guests',
            'Comida - Acompañantes',
            v_meal_guests,
            v_meal_guest_price,
            ROUND(v_meal_guests * v_meal_guest_price, 2)
        );

END;
$function$;

COMMIT;
