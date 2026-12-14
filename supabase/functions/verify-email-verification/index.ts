
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

function escapeHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    })[character] ?? character);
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

function htmlPage(
    title: string,
    message: string,
    success: boolean,
): Response {
    const color = success ? '#A7C4A0' : '#F0443A';
    const safeTitle = escapeHtml(title);
    const safeMessage = escapeHtml(message);

    return new Response(
        `<!doctype html>
    <html lang="es">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <meta name="robots" content="noindex,nofollow">
      <title>${safeTitle} · Sagunto Padel Cup</title>
    </head>
    <body style="margin:0;padding:24px;background:#FAFAF9;font-family:Arial,sans-serif;color:#0D1B2A">
      <main style="max-width:560px;margin:60px auto;background:#FFFFFF;border-radius:16px;overflow:hidden;box-shadow:0 8px 30px rgba(13,27,42,.08)">
        <header style="padding:26px;background:#0D1B2A;color:#FFFFFF">
          <p style="margin:0;color:#F6B5AF;font-size:12px;letter-spacing:2px">SAGUNTO PADEL CUP</p>
          <h1 style="margin:12px 0 0;font-size:25px">${safeTitle}</h1>
        </header>
        <section style="padding:28px;line-height:1.7">
          <div style="width:12px;height:12px;border-radius:50%;background:${color}"></div>
          <p>${safeMessage}</p>
          <p style="color:#667085;font-size:13px">
            Ya puedes cerrar esta página.
          </p>
        </section>
      </main>
    </body>
    </html>`,
        {
            status: success ? 200 : 400,
            headers: {
                'Content-Type': 'text/html; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
                'Referrer-Policy': 'no-referrer',
            },
        },
    );
}

Deno.serve(async (req) => {
    if (req.method !== 'GET') {
        return htmlPage(
            'Método no permitido',
            'Abre el enlace desde el correo electrónico que has recibido.',
            false,
        );
    }

    try {
        const url = Deno.env.get('SUPABASE_URL');
        const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

        if (!url || !serviceKey) {
            throw new Error('Falta la configuración de Supabase.');
        }

        const requestUrl = new URL(req.url);
        const token = requestUrl.searchParams.get('token') ?? '';

        if (!/^[a-f0-9]{64}$/i.test(token)) {
            return htmlPage(
                'Enlace no válido',
                'El enlace de verificación no es válido. Solicita uno nuevo a la organización.',
                false,
            );
        }

        const db = createClient(url, serviceKey);
        const tokenHash = await hashToken(token);

        const { data, error } = await db.rpc(
            'verify_registration_email_link',
            {
                p_token_hash: tokenHash,
            },
        );

        if (error) {
            console.error('RPC verify_registration_email_link:', error);
            throw new Error('No se ha podido completar la verificación.');
        }

        const result = Array.isArray(data) ? data[0] : data;

        if (!result?.success) {
            return htmlPage(
                'No se ha podido verificar el correo',
                result?.message ??
                'El enlace ha caducado o ya se ha utilizado. Solicita uno nuevo.',
                false,
            );
        }

        if (!result.both_verified) {
            return htmlPage(
                'Correo verificado',
                'Tu dirección de correo se ha verificado correctamente. La inscripción quedará confirmada cuando el otro jugador complete también este paso.',
                true,
            );
        }

        // Los dos correos ya están verificados.
        // La RPC ha cambiado el estado de la inscripción a registered.
        const { data: notifications, error: notificationError } = await db
            .from('notifications')
            .select('id')
            .eq('registration_id', result.registration_id)
            .eq('channel', 'email')
            .eq('status', 'pending');

        if (notificationError) {
            console.error(
                'No se han podido consultar las notificaciones:',
                notificationError,
            );

            return htmlPage(
                'Correo verificado',
                'Los dos correos están verificados y la inscripción está confirmada. La organización terminará de procesar los correos de confirmación.',
                true,
            );
        }

        // Enviar cada confirmación por separado.
        for (const notification of notifications ?? []) {
            try {
                const response = await fetch(
                    `${url}/functions/v1/send-notification`,
                    {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${serviceKey}`,
                            apikey: serviceKey,
                        },
                        body: JSON.stringify({
                            notification_id: notification.id,
                        }),
                    },
                );

                if (!response.ok) {
                    console.error(
                        'Error enviando confirmación:',
                        notification.id,
                        await response.text(),
                    );
                }
            } catch (sendError) {
                console.error(
                    'Error invocando send-notification:',
                    notification.id,
                    sendError,
                );
            }
        }

        return htmlPage(
            'Inscripción confirmada',
            `Los dos correos electrónicos están verificados. La inscripción ${result.registration_code ?? ''} ha quedado confirmada. Cada jugador recibirá su propio correo de confirmación.`,
            true,
        );
    } catch (error) {
        console.error('verify-email-verification:', error);

        return htmlPage(
            'Error de verificación',
            'No se ha podido completar el proceso. Inténtalo de nuevo o contacta con la organización.',
            false,
        );
    }
});
