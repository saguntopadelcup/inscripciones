
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers':
        'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            ...cors,
            'Content-Type': 'application/json; charset=utf-8',
        },
    });
}

function escapeHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    })[character] ?? character);
}

function createToken(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(32));

    return Array.from(
        bytes,
        (byte) => byte.toString(16).padStart(2, '0'),
    ).join('');
}

async function hashToken(token: string): Promise<string> {
    const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(token),
    );

    return Array.from(
        new Uint8Array(digest),
        (byte) => byte.toString(16).padStart(2, '0'),
    ).join('');
}

Deno.serve(async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: cors });
    }

    if (req.method !== 'POST') {
        return reply({
            success: false,
            message: 'Método no permitido.',
        }, 405);
    }

    try {
        const url = Deno.env.get('SUPABASE_URL');
        const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
        const resendKey = Deno.env.get('RESEND_API_KEY');
        const from = Deno.env.get('RESEND_FROM_EMAIL');

        if (!url || !serviceKey || !resendKey || !from) {
            throw new Error('Falta configurar Supabase o Resend.');
        }

        // Solo permite llamadas internas desde otras funciones Edge.
        const authorization = req.headers.get('Authorization') ?? '';

        if (authorization !== `Bearer ${serviceKey}`) {
            return reply({
                success: false,
                message: 'No autorizado.',
            }, 401);
        }

        const body = await req.json();
        const playerId = String(body.player_id ?? '').trim();

        if (!/^[0-9a-f-]{36}$/i.test(playerId)) {
            return reply({
                success: false,
                message: 'El identificador del jugador no es válido.',
            }, 400);
        }

        const db = createClient(url, serviceKey);

        const { data: player, error: playerError } = await db
            .from('players')
            .select(
                'id, registration_id, player_number, full_name, email, email_verified_at',
            )
            .eq('id', playerId)
            .single();

        if (playerError || !player) {
            return reply({
                success: false,
                message: 'No se ha encontrado el jugador.',
            }, 404);
        }

        if (player.email_verified_at) {
            return reply({
                success: true,
                already_verified: true,
                message: 'Este correo ya está verificado.',
            });
        }

        const { data: registration, error: registrationError } = await db
            .from('registrations')
            .select('id, status, registration_code')
            .eq('id', player.registration_id)
            .single();

        if (
            registrationError ||
            !registration ||
            registration.status !== 'pending_verification'
        ) {
            return reply({
                success: false,
                message: 'La inscripción no está pendiente de verificación.',
            }, 409);
        }

        const email = String(player.email ?? '').trim().toLowerCase();

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return reply({
                success: false,
                message: 'La dirección de correo no es válida.',
            }, 400);
        }

        // Límite básico: máximo 5 enlaces por jugador y hora,
        // con al menos 60 segundos entre envíos.
        const oneHourAgo = new Date(
            Date.now() - 60 * 60 * 1000,
        ).toISOString();

        const { data: recent, error: recentError } = await db
            .from('email_link_verifications')
            .select('id, created_at')
            .eq('player_id', player.id)
            .gte('created_at', oneHourAgo)
            .order('created_at', { ascending: false })
            .limit(5);

        if (recentError) throw recentError;

        if ((recent?.length ?? 0) >= 5) {
            return reply({
                success: false,
                message:
                    'Se han solicitado demasiados enlaces. Inténtalo más tarde.',
            }, 429);
        }

        const newest = recent?.[0];

        if (
            newest &&
            Date.now() - new Date(newest.created_at).getTime() < 60_000
        ) {
            return reply({
                success: false,
                message: 'Espera un minuto antes de solicitar otro enlace.',
            }, 429);
        }

        // Invalidar enlaces anteriores no utilizados del mismo jugador.
        const { error: invalidateError } = await db
            .from('email_link_verifications')
            .update({
                consumed_at: new Date().toISOString(),
            })
            .eq('player_id', player.id)
            .is('consumed_at', null);

        if (invalidateError) throw invalidateError;

        const token = createToken();
        const tokenHash = await hashToken(token);

        const expiresAt = new Date(
            Date.now() + 24 * 60 * 60 * 1000,
        ).toISOString();

        const { data: verification, error: insertError } = await db
            .from('email_link_verifications')
            .insert({
                player_id: player.id,
                token_hash: tokenHash,
                expires_at: expiresAt,
            })
            .select('id')
            .single();

        if (insertError || !verification) {
            throw insertError ??
            new Error('No se ha podido crear el enlace de verificación.');
        }

        const verificationUrl =
            `${url}/functions/v1/verify-email-verification?token=${token}`;

        const safeName = escapeHtml(player.full_name);
        const safeEmail = escapeHtml(email);

        const html = `
      <!doctype html>
      <html lang="es">
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <title>Verifica tu correo</title>
      </head>
      <body style="margin:0;padding:24px;background:#FAFAF9;font-family:Arial,sans-serif;color:#0D1B2A">
        <main style="max-width:560px;margin:0 auto;background:#FFFFFF;border-radius:16px;overflow:hidden">
          <header style="padding:28px;background:#0D1B2A;color:#FFFFFF">
            <p style="margin:0;color:#F6B5AF;font-size:12px;letter-spacing:2px">SAGUNTO PADEL CUP</p>
            <h1 style="margin:12px 0 0;font-size:25px">Confirma tu correo electrónico</h1>
          </header>

          <section style="padding:28px;line-height:1.6">
            <p>Hola, ${safeName}.</p>

            <p>
              Hemos recibido tus datos para la inscripción en la
              tercera prueba de Sagunto Padel Cup.
            </p>

            <p>
              Para comprobar que tienes acceso a esta dirección,
              confirma tu correo pulsando el botón:
            </p>

            <p style="text-align:center;margin:30px 0">
              <a
                href="${verificationUrl}"
                style="display:inline-block;background:#F0443A;color:#FFFFFF;text-decoration:none;padding:15px 24px;border-radius:9px;font-weight:bold"
              >
                Confirmar mi correo electrónico
              </a>
            </p>

            <p style="font-size:13px;color:#667085">
              Dirección: ${safeEmail}<br>
              Jugador ${player.player_number}<br>
              El enlace caduca en 24 horas y solo puede utilizarse una vez.
            </p>

            <p style="font-size:13px;color:#667085">
              Si no has solicitado esta inscripción, puedes ignorar este mensaje.
            </p>
          </section>
        </main>
      </body>
      </html>
    `;

        const text = [
            `Hola, ${player.full_name}.`,
            '',
            'Hemos recibido tus datos para la inscripción en la tercera prueba de Sagunto Padel Cup.',
            '',
            'Confirma tu dirección de correo electrónico abriendo este enlace:',
            verificationUrl,
            '',
            'El enlace caduca en 24 horas y solo puede utilizarse una vez.',
            '',
            'Si no has solicitado esta inscripción, puedes ignorar este mensaje.',
        ].join('\n');

        const sendResponse = await fetch(
            'https://api.resend.com/emails',
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${resendKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    from,
                    to: [email],
                    subject: 'Confirma tu correo · Sagunto Padel Cup',
                    text,
                    html,
                }),
            },
        );

        const sendData = await sendResponse.json().catch(() => ({}));

        if (!sendResponse.ok) {
            await db
                .from('email_link_verifications')
                .update({
                    consumed_at: new Date().toISOString(),
                })
                .eq('id', verification.id);

            throw new Error(
                sendData.message ??
                `Resend ha devuelto el estado ${sendResponse.status}.`,
            );
        }

        return reply({
            success: true,
            message: 'Enlace de verificación enviado.',
            expires_in_seconds: 86400,
        });
    } catch (error) {
        console.error('send-email-verification:', error);

        return reply({
            success: false,
            message:
                error instanceof Error
                    ? error.message
                    : 'No se ha podido enviar el enlace de verificación.',
        }, 500);
    }
});
