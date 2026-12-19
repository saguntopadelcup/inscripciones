import {
  createClient,
  type SupabaseClient,
} from 'https://esm.sh/@supabase/supabase-js@2';

const EVENT_SLUG = 'tercera-prueba-2027';
const EVENT_DATE = '2027-01-23';
const ALLOWED_CATEGORIES = ['1ª', '2ª', '3ª', '4ª'];

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });

type GuardianInput = {
  name?: string;
  email?: string;
  phone?: string;
  participation_authorized?: boolean;
  data_consent?: boolean;
  image_consent?: boolean;
};

type PlayerInput = {
  full_name: string;
  email: string;
  phone: string;
  birth_date: string;
  privacy_ack: boolean;
  image_consent: boolean;
  guardian?: GuardianInput;
};

type InsertedPlayer = {
  id: string;
  email: string;
  full_name: string;
  player_number: number;
};

function asRecord(value: unknown): Record<string, unknown> {
  if (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  ) {
    return value as Record<string, unknown>;
  }

  return {};
}

function clean(value: unknown, max = 120): string {
  return String(value ?? '').trim().slice(0, max);
}

function isValidEmail(email: string): boolean {
  return email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function isValidPhone(phone: string): boolean {
  return phone.replace(/\D/g, '').length >= 9;
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function calculateAge(
  birthDate: string,
  referenceDate: string,
): number {
  const birth = new Date(`${birthDate}T00:00:00Z`);
  const reference = new Date(`${referenceDate}T00:00:00Z`);

  let age =
    reference.getUTCFullYear() - birth.getUTCFullYear();

  const birthdayPassed =
    reference.getUTCMonth() > birth.getUTCMonth() ||
    (
      reference.getUTCMonth() === birth.getUTCMonth() &&
      reference.getUTCDate() >= birth.getUTCDate()
    );

  if (!birthdayPassed) age--;

  return age;
}

function validatePlayer(player: PlayerInput) {
  const birthDate = clean(player.birth_date, 10);

  if (!isValidDate(birthDate)) {
    throw new Error(
      'La fecha de nacimiento de uno de los jugadores no es válida.',
    );
  }

  const age = calculateAge(birthDate, EVENT_DATE);

  if (age < 0 || age > 120) {
    throw new Error(
      'La fecha de nacimiento de uno de los jugadores no es válida.',
    );
  }

  const isMinor = age < 18;
  const guardian = player.guardian ?? {};

  if (isMinor) {
    const guardianName = clean(guardian.name);
    const guardianEmail = clean(
      guardian.email,
      254,
    ).toLowerCase();
    const guardianPhone = clean(guardian.phone, 20);

    if (
      guardianName.length < 3 ||
      !isValidEmail(guardianEmail) ||
      !isValidPhone(guardianPhone)
    ) {
      throw new Error(
        'Faltan los datos del representante legal de uno de los menores.',
      );
    }

    if (guardian.participation_authorized !== true) {
      throw new Error(
        'Es necesaria la autorización del representante legal para participar.',
      );
    }

    if (age < 14 && guardian.data_consent !== true) {
      throw new Error(
        'Es necesario el consentimiento del representante legal para el tratamiento de datos del menor.',
      );
    }

    if (guardian.image_consent !== true) {
      throw new Error(
        'Es necesaria la autorización de imagen del representante legal del menor.',
      );
    }

    return {
      isMinor: true,
      guardian: {
        name: guardianName,
        email: guardianEmail,
        phone: guardianPhone,
        participation_authorized: true,
        data_consent: guardian.data_consent === true,
        image_consent: guardian.image_consent === true,
      },
      imageConsent: guardian.image_consent === true,
    };
  }

  if (player.image_consent !== true) {
    throw new Error(
      'Ambos jugadores deben aceptar el consentimiento de imagen.',
    );
  }

  return {
    isMinor: false,
    guardian: null,
    imageConsent: true,
  };
}

/**
 * Elimina únicamente una inscripción incompleta.
 *
 * Esta función solo se utiliza cuando todavía no se han
 * completado los dos jugadores y sus notificaciones.
 *
 * Los errores de limpieza se registran individualmente
 * para intentar completar todas las eliminaciones.
 */
async function deleteIncompleteRegistration(
  db: SupabaseClient,
  registrationId: string,
): Promise<void> {
  const { data: players, error: playersError } = await db
    .from('players')
    .select('id')
    .eq('registration_id', registrationId);

  let playerIds: string[] = [];

  if (playersError) {
    console.error(
      'No se pudieron consultar los jugadores para limpiar:',
      playersError,
    );
  } else {
    playerIds = (
      (players ?? []) as Array<{ id: string }>
    ).map((player) => player.id);
  }

  if (playerIds.length > 0) {
    const { error: verificationError } = await db
      .from('email_link_verifications')
      .delete()
      .in('player_id', playerIds);

    if (verificationError) {
      console.error(
        'Error eliminando verificaciones incompletas:',
        verificationError,
      );
    }

    const { error: consentError } = await db
      .from('image_consents')
      .delete()
      .in('player_id', playerIds);

    if (consentError) {
      console.error(
        'Error eliminando consentimientos incompletos:',
        consentError,
      );
    }
  }

  const { error: notificationError } = await db
    .from('notifications')
    .delete()
    .eq('registration_id', registrationId);

  if (notificationError) {
    console.error(
      'Error eliminando notificaciones incompletas:',
      notificationError,
    );
  }

  // Eliminar primero los conceptos económicos de la inscripción.
  // Esta tabla se incorpora con la migración 0006.
  const { error: chargesError } = await db
    .from('registration_charges')
    .delete()
    .eq('registration_id', registrationId);

  if (chargesError) {
    console.error(
      'Error eliminando conceptos económicos incompletos:',
      chargesError,
    );
  }

  const { error: playerDeleteError } = await db
    .from('players')
    .delete()
    .eq('registration_id', registrationId);

  if (playerDeleteError) {
    console.error(
      'Error eliminando jugadores incompletos:',
      playerDeleteError,
    );
  }

  const { error: registrationDeleteError } = await db
    .from('registrations')
    .delete()
    .eq('id', registrationId);

  if (registrationDeleteError) {
    console.error(
      'Error eliminando inscripción incompleta:',
      registrationDeleteError,
    );
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }

  if (req.method !== 'POST') {
    return json({
      success: false,
      message: 'Método no permitido.',
    }, 405);
  }

  let registrationId: string | null = null;

  // Indica que ya están guardados los dos jugadores,
  // sus consentimientos y sus notificaciones.
  //
  // A partir de ese momento nunca eliminaremos la inscripción
  // por un fallo en el envío de los correos.
  let registrationReadyForVerification = false;

  try {
    const body = asRecord(await req.json());

    if (
      body.event_slug !== EVENT_SLUG ||
      typeof body.category !== 'string' ||
      !ALLOWED_CATEGORIES.includes(body.category)
    ) {
      return json({
        success: false,
        message:
          'Los datos de la prueba o la categoría no son válidos.',
      }, 400);
    }

    if (!Array.isArray(body.players) || body.players.length !== 2) {
      return json({
        success: false,
        message: 'Se necesitan los datos de los dos jugadores.',
      }, 400);
    }

    const players: PlayerInput[] = body.players.map(
      (value: unknown) => {
        const p = asRecord(value);

        const guardian = p.guardian
          ? asRecord(p.guardian)
          : null;

        return {
          full_name: clean(p.full_name),
          email: clean(p.email, 254).toLowerCase(),
          phone: clean(p.phone, 20),
          birth_date: clean(p.birth_date, 10),
          privacy_ack: p.privacy_ack === true,
          image_consent: p.image_consent === true,
          guardian: guardian
            ? {
              name: clean(guardian.name),
              email: clean(
                guardian.email,
                254,
              ).toLowerCase(),
              phone: clean(guardian.phone, 20),
              participation_authorized:
                guardian.participation_authorized === true,
              data_consent:
                guardian.data_consent === true,
              image_consent:
                guardian.image_consent === true,
            }
            : undefined,
        };
      },
    );

    // Validación de los dos jugadores.
    for (const player of players) {
      if (
        player.full_name.length < 3 ||
        !isValidEmail(player.email) ||
        !isValidPhone(player.phone) ||
        !player.privacy_ack
      ) {
        return json({
          success: false,
          message:
            'Revisa los datos obligatorios y las confirmaciones de privacidad de ambos jugadores.',
        }, 400);
      }
    }

    // Cada jugador debe tener una dirección diferente.
    if (players[0].email === players[1].email) {
      return json({
        success: false,
        message:
          'Cada jugador debe facilitar una dirección de correo electrónico diferente.',
      }, 400);
    }

    const playerValidations = players.map(validatePlayer);

    // -----------------------------------------------------
    // VALIDACIÓN DE COMIDA
    // -----------------------------------------------------

    if (
      typeof body.meal_player_1 !== 'boolean' ||
      typeof body.meal_player_2 !== 'boolean'
    ) {
      return json({
        success: false,
        message:
          'Debes indicar individualmente si cada jugador quiere menú.',
      }, 400);
    }

    const mealPlayer1 = body.meal_player_1;
    const mealPlayer2 = body.meal_player_2;

    const mealPlayers =
      Number(mealPlayer1) + Number(mealPlayer2);
    const submittedMealPlayers = body.meal_players;
    const mealGuests = body.meal_guests;

    if (
      typeof submittedMealPlayers !== 'number' ||
      !Number.isInteger(submittedMealPlayers) ||
      submittedMealPlayers !== mealPlayers ||
      typeof mealGuests !== 'number' ||
      !Number.isInteger(mealGuests) ||
      mealGuests < 0 ||
      mealGuests > 999
    ) {
      return json({
        success: false,
        message: 'La reserva de comida no es válida.',
      }, 400);
    }

    // Configuración Supabase.
    const url = Deno.env.get('SUPABASE_URL');
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!url || !key) {
      throw new Error(
        'Falta la configuración de Supabase.',
      );
    }

    const db = createClient(url, key);

    // Comprobar que el evento existe, está activo y tiene
    // configurado el cierre de inscripciones.
    const { data: event, error: eventError } = await db
      .from('events')
      .select('id, registration_close_at')
      .eq('slug', EVENT_SLUG)
      .eq('active', true)
      .single();

    if (eventError || !event) {
      return json({
        success: false,
        message: 'Las inscripciones no están disponibles.',
      }, 409);
    }

    // El cierre se compara como instante absoluto. PostgreSQL
    // almacena TIMESTAMPTZ y el valor devuelto incluye su zona.
    // La hora del cliente nunca interviene en esta comprobación.
    if (!event.registration_close_at) {
      console.error(
        'El evento no tiene configurada la fecha de cierre de inscripciones.',
      );

      return json({
        success: false,
        message:
          'Las inscripciones no están disponibles en este momento.',
      }, 409);
    }

    const registrationCloseAt = Date.parse(
      event.registration_close_at,
    );

    if (
      !Number.isFinite(registrationCloseAt) ||
      Date.now() >= registrationCloseAt
    ) {
      return json({
        success: false,
        message: 'El plazo de inscripción ha finalizado.',
      }, 409);
    }

    // Crear código de inscripción.
    const registrationCode =
      `SPC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    // Crear inscripción pendiente de verificación.
    const { data: registration, error: registrationError } =
      await db
        .from('registrations')
        .insert({
          registration_code: registrationCode,
          event_id: event.id,
          category: body.category,
          meal_player_1: mealPlayer1,
          meal_player_2: mealPlayer2,
          meal_players: mealPlayers,
          meal_guests: mealGuests,
          confirmation_channel: 'email',
          status: 'pending_verification',
        })
        .select('id, registration_code')
        .single();

    if (registrationError || !registration) {
      throw registrationError ??
      new Error(
        'No se ha podido crear la inscripción.',
      );
    }

    registrationId = registration.id;

    const insertedPlayers: InsertedPlayer[] = [];

    // -----------------------------------------------------
    // CREACIÓN DE LOS DOS JUGADORES
    // -----------------------------------------------------

    for (let i = 0; i < 2; i++) {
      const player = players[i];
      const validation = playerValidations[i];
      const guardian = validation.guardian;

      const {
        data: insertedPlayer,
        error: playerError,
      } = await db
        .from('players')
        .insert({
          registration_id: registration.id,
          player_number: i + 1,
          full_name: player.full_name,
          email: player.email,
          phone: player.phone,
          privacy_ack: player.privacy_ack,
          birth_date: player.birth_date,
          guardian_name: guardian?.name ?? null,
          guardian_email: guardian?.email ?? null,
          guardian_phone: guardian?.phone ?? null,
          guardian_authorized:
            guardian?.participation_authorized ?? false,
          guardian_data_consent:
            guardian?.data_consent ?? false,
          email_verified_at: null,
        })
        .select('id, email, full_name, player_number')
        .single();

      if (playerError || !insertedPlayer) {
        throw playerError ??
        new Error(
          'No se han podido guardar los datos de un jugador.',
        );
      }

      insertedPlayers.push(insertedPlayer);

      // Guardar consentimiento de imagen.
      const { error: consentError } = await db
        .from('image_consents')
        .insert({
          player_id: insertedPlayer.id,
          granted: validation.imageConsent,
          consent_text_version: 'spc-image-v1',
          granted_by: validation.isMinor
            ? 'legal_representative'
            : 'participant',
          representative_name: guardian?.name ?? null,
        });

      if (consentError) {
        throw consentError;
      }
    }

    // -----------------------------------------------------
    // CREAR NOTIFICACIONES INDIVIDUALES
    // -----------------------------------------------------

    for (const player of insertedPlayers) {
      const { error: notificationError } = await db
        .from('notifications')
        .insert({
          registration_id: registration.id,
          player_id: player.id,
          channel: 'email',
          recipient: player.email,
          status: 'pending',
        });

      if (notificationError) {
        throw notificationError;
      }
    }

    // -----------------------------------------------------
    // GENERAR CONCEPTOS ECONÓMICOS
    // -----------------------------------------------------

    const { error: chargesError } = await db.rpc(
      'generate_registration_charges',
      {
        p_registration_id: registration.id,
      },
    );

    if (chargesError) {
      console.error(
        'Error generando los conceptos económicos:',
        chargesError,
      );

      throw new Error(
        'No se pudieron preparar los importes de la inscripción.',
      );
    }

    // -----------------------------------------------------
    // INSCRIPCIÓN COMPLETA
    // -----------------------------------------------------

    // A partir de este punto están guardados:
    // - Los dos jugadores.
    // - Los consentimientos.
    // - Las notificaciones.
    // - Los cinco conceptos económicos.
    //
    // Los fallos de envío de correo NO deben eliminarla.
    registrationReadyForVerification = true;

    // -----------------------------------------------------
    // ENVIAR ENLACES INDIVIDUALES DE VERIFICACIÓN
    // -----------------------------------------------------

    let verificationEmailsSent = 0;

    const verificationEmailErrors: Array<{
      player_number: number;
      message: string;
    }> = [];

    for (const player of insertedPlayers) {
      try {
        const response = await fetch(
          `${url}/functions/v1/send-email-verification`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${key}`,
              apikey: key,
            },
            body: JSON.stringify({
              player_id: player.id,
            }),
          },
        );

        const result = await response
          .json()
          .catch(() => ({}));

        if (!response.ok || result.success !== true) {
          verificationEmailErrors.push({
            player_number: player.player_number,
            message:
              result.message ??
              `Error al enviar el correo (${response.status}).`,
          });

          console.error(
            `No se pudo enviar el enlace al jugador ${player.player_number}:`,
            result,
          );

          continue;
        }

        verificationEmailsSent++;
      } catch (sendError) {
        const message = sendError instanceof Error
          ? sendError.message
          : 'Error desconocido al enviar el correo.';

        verificationEmailErrors.push({
          player_number: player.player_number,
          message,
        });

        console.error(
          `Error de envío al jugador ${player.player_number}:`,
          sendError,
        );
      }
    }

    // -----------------------------------------------------
    // RESPUESTA
    // -----------------------------------------------------

    if (verificationEmailErrors.length > 0) {
      return json({
        success: true,
        registration_code: registrationCode,
        status: 'pending_verification',
        verification_emails_sent: verificationEmailsSent,
        verification_emails_failed:
          verificationEmailErrors.length,
        message:
          'La inscripción se ha guardado correctamente, pero no se han podido enviar todos los enlaces de verificación. La organización podrá revisar y reenviar los correos pendientes.',
      });
    }

    return json({
      success: true,
      registration_code: registrationCode,
      status: 'pending_verification',
      verification_emails_sent: verificationEmailsSent,
      verification_emails_failed: 0,
      message:
        'La inscripción se ha guardado. Cada jugador recibirá un correo individual para verificar su dirección.',
    });
  } catch (error) {
    console.error('create-registration:', error);

    // Solo eliminar si la inscripción todavía no ha llegado
    // a tener los dos jugadores y sus notificaciones guardados.
    //
    // Nunca borrar una inscripción por un fallo de Resend.
    if (
      registrationId &&
      !registrationReadyForVerification
    ) {
      try {
        const url = Deno.env.get('SUPABASE_URL');
        const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

        if (url && key) {
          const db = createClient(url, key);

          await deleteIncompleteRegistration(
            db,
            registrationId,
          );
        }
      } catch (cleanupError) {
        console.error(
          'No se ha podido limpiar la inscripción incompleta:',
          cleanupError,
        );
      }
    }

    return json({
      success: false,
      message:
        error instanceof Error
          ? error.message
          : 'No se ha podido guardar la inscripción.',
    }, 500);
  }
});

