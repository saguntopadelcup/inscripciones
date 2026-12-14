
import {
    createClient,
    type SupabaseClient,
} from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
        'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: {
            ...cors,
            'Content-Type': 'application/json; charset=utf-8',
        },
    });

const EMAIL_SUBJECT = 'Confirmación de inscripción · Sagunto Padel Cup';

function escapeHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    })[character] ?? character);
}

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: cors });
    }

    if (req.method !== 'POST') {
        return reply({
            success: false,
            error: 'Método no permitido.',
        }, 405);
    }

    let notificationId: string | null = null;

    // Se declara el tipo explícitamente para evitar que TypeScript
    // infiera los resultados de Supabase como never.
    let db: SupabaseClient | null = null;

    try {
        const body = await req.json();
        notificationId = String(body.notification_id ?? '').trim();

        if (!notificationId) {
            return reply({
                success: false,
                error: 'Falta notification_id.',
            }, 400);
        }

        const url = Deno.env.get('SUPABASE_URL');
        const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
        const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
        const authorization = req.headers.get('Authorization') ?? '';

        if (!url || !serviceKey || !anonKey) {
            throw new Error(
                'Falta la configuración de Supabase en los secretos.',
            );
        }

        if (!authorization.startsWith('Bearer ')) {
            return reply({
                success: false,
                error: 'No autorizado.',
            }, 401);
        }

        // Las llamadas internas utilizan service_role.
        // Los reintentos desde el panel requieren un administrador autenticado.
        if (authorization !== `Bearer ${serviceKey}`) {
            const userClient = createClient(url, anonKey, {
                global: {
                    headers: {
                        Authorization: authorization,
                    },
                },
            });

            const {
                data: userData,
                error: userError,
            } = await userClient.auth.getUser();

            if (userError || !userData.user) {
                return reply({
                    success: false,
                    error: 'No autorizado.',
                }, 401);
            }

            const {
                data: admin,
                error: adminError,
            } = await userClient
                .from('admin_users')
                .select('user_id')
                .eq('user_id', userData.user.id)
                .maybeSingle();

            if (adminError || !admin) {
                return reply({
                    success: false,
                    error: 'Acceso restringido.',
                }, 403);
            }
        }

        db = createClient(url, serviceKey);

        // -------------------------------------------------
        // 1. RECUPERAR NOTIFICACIÓN
        // -------------------------------------------------

        const {
            data: notification,
            error: notificationError,
        } = await db
            .from('notifications')
            .select('id, registration_id, player_id, channel, recipient')
            .eq('id', notificationId)
            .single();

        if (notificationError || !notification) {
            return reply({
                success: false,
                error: 'Notificación no encontrada.',
            }, 404);
        }

        // Solo se permite el canal email.
        if (notification.channel !== 'email') {
            return reply({
                success: false,
                error: 'Esta aplicación solo permite notificaciones por email.',
            }, 400);
        }

        // -------------------------------------------------
        // 2. RECUPERAR INSCRIPCIÓN
        // -------------------------------------------------

        const {
            data: registration,
            error: registrationError,
        } = await db
            .from('registrations')
            .select(
                'id, registration_code, category, meal_players, meal_guests',
            )
            .eq('id', notification.registration_id)
            .single();

        if (registrationError || !registration) {
            throw new Error(
                'No se ha encontrado la inscripción asociada.',
            );
        }

        // -------------------------------------------------
        // 3. RECUPERAR JUGADOR
        // -------------------------------------------------

        const {
            data: player,
            error: playerError,
        } = await db
            .from('players')
            .select('id, full_name, email, player_number')
            .eq('id', notification.player_id)
            .eq('registration_id', registration.id)
            .single();

        if (playerError || !player) {
            throw new Error(
                'No se ha encontrado el jugador asociado al email.',
            );
        }

        // -------------------------------------------------
        // 4. VALIDAR DESTINATARIO
        // -------------------------------------------------

        // Cada jugador recibe el correo en su propia dirección.
        const recipient = String(player.email ?? '')
            .trim()
            .toLowerCase();

        const recordedRecipient = String(notification.recipient ?? '')
            .trim()
            .toLowerCase();

        if (!recipient || recipient !== recordedRecipient) {
            throw new Error(
                'El destinatario de la notificación no coincide con el email del jugador.',
            );
        }

        // -------------------------------------------------
        // 5. CONFIGURACIÓN RESEND
        // -------------------------------------------------

        const apiKey = Deno.env.get('RESEND_API_KEY');
        const from = Deno.env.get('RESEND_FROM_EMAIL');

        if (!apiKey || !from) {
            throw new Error(
                'Falta configurar RESEND_API_KEY o RESEND_FROM_EMAIL.',
            );
        }

        // -------------------------------------------------
        // 6. PREPARAR CONTENIDO
        // -------------------------------------------------

        const playerName = String(player.full_name ?? '').trim();
        const registrationCode = String(
            registration.registration_code ?? '',
        );
        const category = String(registration.category ?? '');
        const mealPlayers = Number(registration.meal_players ?? 0);
        const mealGuests = Number(registration.meal_guests ?? 0);

        const text = [
            `Hola ${playerName}:`,
            '',
            'Hemos recibido correctamente tus datos para la 3.ª prueba de Sagunto Padel Cup.',
            '',
            `Código de inscripción: ${registrationCode}`,
            `Categoría: ${category}`,
            `Comida reservada para la pareja: ${mealPlayers} jugador(es)`,
            `Acompañantes con comida: ${mealGuests}`,
            'Fecha: sábado 23 de enero de 2027',
            "Club: El Rincón del Pádel, Canet d'en Berenguer.",
            '',
            'El pago de la inscripción y de la comida reservada se realizará presencialmente en la mesa del juez árbitro.',
            '',
            '¡Nos vemos en las pistas!',
            'Sagunto Padel Cup',
        ].join('\n');

        const html = `
            <div style="
                font-family:Arial,sans-serif;
                line-height:1.6;
                color:#0D1B2A;
                max-width:600px;
                margin:0 auto;
            ">
                <h1 style="font-size:22px">
                    Inscripción recibida
                </h1>

                <p>Hola ${escapeHtml(playerName)}:</p>

                <p>
                    Hemos recibido correctamente tus datos para la
                    3.ª prueba de Sagunto Padel Cup.
                </p>

                <p>
                    <strong>Código de inscripción:</strong>
                    ${escapeHtml(registrationCode)}
                    <br>

                    <strong>Categoría:</strong>
                    ${escapeHtml(category)}
                    <br>

                    <strong>Comida reservada para la pareja:</strong>
                    ${mealPlayers} jugador(es)
                    <br>

                    <strong>Acompañantes con comida:</strong>
                    ${mealGuests}
                    <br>

                    <strong>Fecha:</strong>
                    sábado 23 de enero de 2027
                    <br>

                    <strong>Club:</strong>
                    El Rincón del Pádel, Canet d'en Berenguer.
                </p>

                <p>
                    El pago de la inscripción y de la comida reservada
                    se realizará presencialmente en la mesa del juez árbitro.
                </p>

                <p>
                    ¡Nos vemos en las pistas!
                    <br>
                    <strong>Sagunto Padel Cup</strong>
                </p>
            </div>
        `;

        // -------------------------------------------------
        // 7. ENVIAR EMAIL CON RESEND
        // -------------------------------------------------

        const resendResponse = await fetch(
            'https://api.resend.com/emails',
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${apiKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    from,
                    to: [recipient],
                    subject: EMAIL_SUBJECT,
                    text,
                    html,
                }),
            },
        );

        const resendData = await resendResponse
            .json()
            .catch(() => ({}));

        if (!resendResponse.ok) {
            throw new Error(
                resendData.message ??
                resendData.error ??
                `Resend ha devuelto el estado ${resendResponse.status}.`,
            );
        }

        // -------------------------------------------------
        // 8. ACTUALIZAR ESTADO
        // -------------------------------------------------

        const { error: updateError } = await db
            .from('notifications')
            .update({
                status: 'sent',
                provider_message_id: resendData.id ?? null,
                error_message: null,
                updated_at: new Date().toISOString(),
            })
            .eq('id', notification.id);

        if (updateError) {
            throw new Error(
                `El email se ha enviado, pero no se pudo actualizar su estado: ${updateError.message}`,
            );
        }

        return reply({
            success: true,
            provider_message_id: resendData.id ?? null,
        });

    } catch (error) {
        const message = error instanceof Error
            ? error.message
            : String(error);

        console.error(
            'Error en send-notification:',
            message,
        );

        // Si falla el envío, dejamos constancia para poder reintentar.
        if (db && notificationId) {
            const { error: updateError } = await db
                .from('notifications')
                .update({
                    status: 'error',
                    error_message: message.slice(0, 500),
                    updated_at: new Date().toISOString(),
                })
                .eq('id', notificationId);

            if (updateError) {
                console.error(
                    'No se pudo actualizar el estado de la notificación:',
                    updateError.message,
                );
            }
        }

        return reply({
            success: false,
            error: message,
        }, 500);
    }
});
