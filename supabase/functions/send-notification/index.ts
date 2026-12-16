
import {
    createClient,
    type SupabaseClient,
} from 'https://esm.sh/@supabase/supabase-js@2';

import { sendGmailMessage } from '../_shared/gmail.ts';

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
    let db: SupabaseClient | null = null;
    let gmailAccepted = false;
    let gmailMessageId: string | null = null;

    try {
        const body = await req.json();
        notificationId = String(body.notification_id ?? '').trim();

        if (!/^[0-9a-f-]{36}$/i.test(notificationId)) {
            return reply({
                success: false,
                error: 'El identificador de notificación no es válido.',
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

        // Llamadas internas con service role o reintentos de administradores.
        if (authorization !== `Bearer ${serviceKey}`) {
            const userClient = createClient(url, anonKey, {
                global: {
                    headers: {
                        Authorization: authorization,
                    },
                },
            });

            const { data: userData, error: userError } =
                await userClient.auth.getUser();

            if (userError || !userData.user) {
                return reply({
                    success: false,
                    error: 'No autorizado.',
                }, 401);
            }

            const { data: admin, error: adminError } = await userClient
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

        const { data: notification, error: notificationError } = await db
            .from('notifications')
            .select(
                'id, registration_id, player_id, channel, recipient, status',
            )
            .eq('id', notificationId)
            .single();

        if (notificationError || !notification) {
            return reply({
                success: false,
                error: 'Notificación no encontrada.',
            }, 404);
        }

        if (notification.channel !== 'email') {
            return reply({
                success: false,
                error: 'Esta aplicación solo permite notificaciones por email.',
            }, 400);
        }

        if (notification.status === 'sent') {
            return reply({
                success: true,
                already_sent: true,
                message: 'Esta notificación ya se había enviado.',
            });
        }

        const { data: registration, error: registrationError } = await db
            .from('registrations')
            .select(
                'id, registration_code, category, meal_players, meal_guests, status',
            )
            .eq('id', notification.registration_id)
            .single();

        if (registrationError || !registration) {
            throw new Error('No se ha encontrado la inscripción asociada.');
        }

        if (registration.status !== 'registered') {
            return reply({
                success: false,
                error:
                    'La inscripción todavía no está confirmada por los dos jugadores.',
            }, 409);
        }

        const { data: player, error: playerError } = await db
            .from('players')
            .select(
                'id, full_name, email, player_number, email_verified_at',
            )
            .eq('id', notification.player_id)
            .eq('registration_id', registration.id)
            .single();

        if (playerError || !player) {
            throw new Error(
                'No se ha encontrado el jugador asociado al email.',
            );
        }

        if (!player.email_verified_at) {
            return reply({
                success: false,
                error: 'El correo del jugador todavía no está verificado.',
            }, 409);
        }

        // El destinatario siempre se obtiene de la base de datos.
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
            'Tu inscripción en la 3.ª prueba de Sagunto Padel Cup está confirmada.',
            '',
            `Código de inscripción: ${registrationCode}`,
            `Categoría: ${category}`,
            `Menús reservados para jugadores: ${mealPlayers}`,
            `Acompañantes con comida: ${mealGuests}`,
            '',
            'Fecha: sábado 23 de enero de 2027',
            "Club: El Rincón del Pádel, Canet d'en Berenguer.",
            '',
            'El pago de la inscripción y de la comida reservada se realizará presencialmente en la mesa del juez árbitro.',
            '',
            '¡Nos vemos en las pistas!',
            'Sagunto Padel Cup',
        ].join('\n');

        const html = `
      <!doctype html>
      <html lang="es">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Inscripción confirmada</title>
      </head>
      <body style="margin:0;padding:24px;background:#FAFAF9;font-family:Arial,sans-serif;color:#0D1B2A">
        <main style="max-width:600px;margin:0 auto;background:#FFFFFF;border-radius:16px;overflow:hidden">
          <header style="padding:28px;background:#0D1B2A;color:#FFFFFF">
            <p style="margin:0;color:#F6B5AF;font-size:12px;letter-spacing:2px">SAGUNTO PADEL CUP</p>
            <h1 style="margin:12px 0 0;font-size:25px">Inscripción confirmada</h1>
          </header>

          <section style="padding:28px;line-height:1.6">
            <p>Hola ${escapeHtml(playerName)}:</p>

            <p>
              Tu inscripción en la 3.ª prueba de Sagunto Padel Cup
              está confirmada. Los dos jugadores han verificado
              correctamente sus direcciones de correo.
            </p>

            <div style="background:#FAFAF9;border:1px solid #E6E6E6;border-radius:12px;padding:18px;margin:22px 0">
              <p><strong>Código de inscripción:</strong> ${escapeHtml(registrationCode)}</p>
              <p><strong>Categoría:</strong> ${escapeHtml(category)}</p>
              <p><strong>Menús para jugadores:</strong> ${mealPlayers}</p>
              <p><strong>Acompañantes con comida:</strong> ${mealGuests}</p>
              <p><strong>Fecha:</strong> sábado 23 de enero de 2027</p>
              <p><strong>Club:</strong> El Rincón del Pádel, Canet d'en Berenguer.</p>
            </div>

            <p>
              El pago de la inscripción y de la comida reservada
              se realizará presencialmente en la mesa del juez árbitro.
            </p>

            <p>¡Nos vemos en las pistas!<br><strong>Sagunto Padel Cup</strong></p>
          </section>
        </main>
      </body>
      </html>
    `;

        const sent = await sendGmailMessage({
            to: recipient,
            subject: EMAIL_SUBJECT,
            text,
            html,
        });

        gmailAccepted = true;
        gmailMessageId = sent.id;

        const { error: updateError } = await db
            .from('notifications')
            .update({
                status: 'sent',
                provider_message_id: gmailMessageId,
                error_message: null,
                updated_at: new Date().toISOString(),
            })
            .eq('id', notification.id);

        if (updateError) {
            // Gmail ya ha aceptado el mensaje. No se debe marcar como error
            // ni provocar un reenvío automático que pueda duplicarlo.
            console.error(
                'Gmail aceptó el mensaje, pero no se pudo actualizar la notificación:',
                updateError,
            );

            return reply({
                success: true,
                provider_message_id: gmailMessageId,
                warning:
                    'El correo fue aceptado por Gmail, pero no se pudo actualizar su estado en la base de datos.',
            });
        }

        return reply({
            success: true,
            provider_message_id: gmailMessageId,
        });
    } catch (error) {
        const message = error instanceof Error
            ? error.message
            : String(error);

        console.error('Error en send-notification:', message);

        if (db && notificationId && !gmailAccepted) {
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
                    'No se pudo actualizar el estado de error:',
                    updateError,
                );
            }
        }

        if (gmailAccepted) {
            return reply({
                success: true,
                provider_message_id: gmailMessageId,
                warning:
                    'Gmail aceptó el mensaje, pero se produjo un error posterior al actualizar su estado.',
            });
        }

        return reply({
            success: false,
            error: message,
        }, 500);
    }
});
