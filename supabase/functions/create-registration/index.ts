import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

// =====================================================
// CONFIGURACIÓN
// =====================================================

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
      'Content-Type': 'application/json',
    },
  });

// =====================================================
// TIPOS
// =====================================================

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

// =====================================================
// UTILIDADES
// =====================================================

function clean(value: unknown, max = 120): string {
  return String(value ?? '').trim().slice(0, max);
}

function isValidEmail(email: string): boolean {
  return /^\S+@\S+\.\S+$/.test(email);
}

function isValidPhone(phone: string): boolean {
  return phone.replace(/\D/g, '').length >= 9;
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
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

  if (!birthdayPassed) {
    age--;
  }

  return age;
}

// =====================================================
// VALIDACIÓN DE REPRESENTANTES LEGALES
// =====================================================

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

    if (
      player.image_consent === true &&
      guardian.image_consent !== true
    ) {
      throw new Error(
        'La autorización de imagen del menor debe ser otorgada por su representante legal.',
      );
    }

    return {
      age,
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

  return {
    age,
    isMinor: false,
    guardian: null,
    imageConsent: player.image_consent === true,
  };
}

// =====================================================
// FUNCIÓN PRINCIPAL
// =====================================================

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

  try {
    // -------------------------------------------------
    // 1. RECIBIR Y VALIDAR SOLICITUD
    // -------------------------------------------------

    const body = await req.json();

    if (
      body.event_slug !== EVENT_SLUG ||
      !ALLOWED_CATEGORIES.includes(body.category)
    ) {
      return json({
        success: false,
        message:
          'Los datos de la prueba o la categoría no son válidos.',
      }, 400);
    }

    if (
      !Array.isArray(body.players) ||
      body.players.length !== 2
    ) {
      return json({
        success: false,
        message: 'Se necesitan los datos de los dos jugadores.',
      }, 400);
    }

    // -------------------------------------------------
    // 2. LIMPIAR DATOS DE LOS JUGADORES
    // -------------------------------------------------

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

    // -------------------------------------------------
    // 3. VALIDAR DATOS GENERALES
    // -------------------------------------------------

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

    // Evitar que ambos jugadores usen el mismo correo.
    if (players[0].email === players[1].email) {
      return json({
        success: false,
        message:
          'Cada jugador debe facilitar una dirección de correo electrónico diferente.',
      }, 400);
    }

    // -------------------------------------------------
    // 4. VALIDAR EDAD Y REPRESENTANTES
    // -------------------------------------------------

    const playerValidations = players.map((player) =>
      validatePlayer(player)
    );

    // -------------------------------------------------
    // 5. VALIDAR RESERVA DE COMIDA
    // -------------------------------------------------

    const mealPlayers = Number(body.meal_players);
    const mealGuests = Number(body.meal_guests);

    if (
      ![0, 1, 2].includes(mealPlayers) ||
      !Number.isInteger(mealGuests) ||
      mealGuests < 0 ||
      mealGuests > 999
    ) {
      return json({
        success: false,
        message: 'La reserva de comida no es válida.',
      }, 400);
    }

    // -------------------------------------------------
    // 6. CANAL ÚNICO DE CONFIRMACIÓN: EMAIL
    // -------------------------------------------------

    // La confirmación se envía individualmente a la dirección
    // que ha facilitado cada jugador. No se acepta un canal desde
    // el navegador para impedir activar otros proveedores.

    // -------------------------------------------------
    // 7. CONECTAR CON SUPABASE
    // -------------------------------------------------

    const url = Deno.env.get('SUPABASE_URL');
    const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!url || !key) {
      throw new Error(
        'Falta la configuración de Supabase en las variables de entorno.',
      );
    }

    const db = createClient(url, key);

    // -------------------------------------------------
    // 8. COMPROBAR DISPONIBILIDAD DEL EVENTO
    // -------------------------------------------------

    const {
      data: event,
      error: eventError,
    } = await db
      .from('events')
      .select('id')
      .eq('slug', body.event_slug)
      .eq('active', true)
      .single();

    if (eventError || !event) {
      return json({
        success: false,
        message: 'Las inscripciones no están disponibles.',
      }, 409);
    }

    // -------------------------------------------------
    // 8B. CONSUMIR LAS DOS VERIFICACIONES DE EMAIL
    // -------------------------------------------------

    const verificationIds = body.email_verification_ids;

    if (
      !Array.isArray(verificationIds) ||
      verificationIds.length !== 2 ||
      verificationIds.some(
        (id: unknown) => typeof id !== 'string',
      )
    ) {
      return json({
        success: false,
        message:
          'Debes verificar el correo electrónico de ambos jugadores.',
      }, 400);
    }

    const {
      data: emailsVerified,
      error: verificationError,
    } = await db.rpc(
      'consume_registration_email_verifications',
      {
        p_verification_ids: verificationIds,
        p_emails: players.map((player) => player.email),
      },
    );

    if (verificationError || emailsVerified !== true) {
      console.error(
        'Verificación de email rechazada:',
        verificationError,
      );

      return json({
        success: false,
        message:
          'La verificación de uno o ambos correos ha caducado o ya se ha utilizado. Vuelve a verificar ambos correos.',
      }, 403);
    }

    // -------------------------------------------------
    // 9. CREAR INSCRIPCIÓN
    // -------------------------------------------------

    const registrationCode =
      `SPC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    const {
      data: registration,
      error: registrationError,
    } = await db
      .from('registrations')
      .insert({
        registration_code: registrationCode,
        event_id: event.id,
        category: body.category,
        meal_players: mealPlayers,
        meal_guests: mealGuests,
        confirmation_channel: 'email',
      })
      .select()
      .single();

    if (registrationError || !registration) {
      throw registrationError ??
      new Error('No se ha podido crear la inscripción.');
    }

    registrationId = registration.id;

    // -------------------------------------------------
    // 10. GUARDAR JUGADORES Y CONSENTIMIENTOS
    // -------------------------------------------------

    const insertedPlayers: InsertedPlayer[] = [];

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
        })
        .select()
        .single();

      if (playerError || !insertedPlayer) {
        throw playerError ??
        new Error(
          'No se han podido guardar los datos de un jugador.',
        );
      }

      insertedPlayers.push({
        id: insertedPlayer.id,
        email: insertedPlayer.email,
      });

      // -----------------------------------------------
      // 11. GUARDAR AUTORIZACIÓN DE IMAGEN
      // -----------------------------------------------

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

    // -------------------------------------------------
    // 12. GENERAR Y ENVIAR UN EMAIL POR JUGADOR
    // -------------------------------------------------

    for (const player of insertedPlayers) {
      const {
        data: notification,
        error: notificationError,
      } = await db
        .from('notifications')
        .insert({
          registration_id: registration.id,
          player_id: player.id,
          channel: 'email',
          recipient: player.email,
          status: 'pending',
        })
        .select()
        .single();

      if (notificationError || !notification) {
        // La inscripción ya está guardada. Un fallo de notificación
        // no debe borrar ni invalidar la participación.
        console.error(
          'No se ha podido crear la notificación de email:',
          notificationError,
        );

        continue;
      }

      try {
        const response = await fetch(
          `${url}/functions/v1/send-notification`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${key}`,
              'apikey': key,
            },
            body: JSON.stringify({
              notification_id: notification.id,
            }),
          },
        );

        if (!response.ok) {
          const message = await response.text();

          await db
            .from('notifications')
            .update({
              status: 'error',
              error_message: message.slice(0, 500),
            })
            .eq('id', notification.id);
        }
      } catch (error) {
        await db
          .from('notifications')
          .update({
            status: 'error',
            error_message: String(error).slice(0, 500),
          })
          .eq('id', notification.id);
      }
    }

    // -------------------------------------------------
    // 14. RESPUESTA CORRECTA
    // -------------------------------------------------

    return json({
      success: true,
      registration_code: registrationCode,
    });

  } catch (error) {
    console.error(
      'Error en create-registration:',
      error,
    );

    // -------------------------------------------------
    // 15. LIMPIEZA SI FALLA EL PROCESO
    // -------------------------------------------------

    // Si la inscripción se creó pero falló el guardado
    // posterior, intentamos eliminar los datos asociados.
    if (registrationId) {
      try {
        const url = Deno.env.get('SUPABASE_URL');
        const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

        if (url && key) {
          const db = createClient(url, key);

          const {
            data: playersToDelete,
          } = await db
            .from('players')
            .select('id')
            .eq('registration_id', registrationId);

          const playerIds =
            playersToDelete?.map((player) => player.id) ?? [];

          if (playerIds.length > 0) {
            await db
              .from('image_consents')
              .delete()
              .in('player_id', playerIds);

            await db
              .from('notifications')
              .delete()
              .eq('registration_id', registrationId);

            await db
              .from('players')
              .delete()
              .eq('registration_id', registrationId);
          }

          await db
            .from('registrations')
            .delete()
            .eq('id', registrationId);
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
        'No se ha podido guardar la inscripción. Comprueba los datos e inténtalo de nuevo.',
    }, 500);
  }
});