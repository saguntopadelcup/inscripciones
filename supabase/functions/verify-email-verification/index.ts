
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.120.0';

const corsHeaders = {
    'Access-Control-Allow-Origin': 'https://inscripciones-tau.vercel.app',
    'Access-Control-Allow-Headers':
        'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Vary': 'Origin',
};

function jsonResponse(
    body: Record<string, unknown>,
    status = 200,
): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            ...corsHeaders,
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        },
    });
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
        return new Response(null, {
            status: 204,
            headers: corsHeaders,
        });
    }

    if (req.method !== 'GET') {
        return jsonResponse({
            success: false,
            code: 'METHOD_NOT_ALLOWED',
            message: 'Método no permitido.',
        }, 405);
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
            return jsonResponse({
                success: false,
                code: 'INVALID_TOKEN',
                message: 'El enlace de verificación no es válido.',
            }, 400);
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
            console.error('Error en verify_registration_email_link:', error);
            throw new Error('No se ha podido verificar el enlace.');
        }

        const result = Array.isArray(data) ? data[0] : data;

        if (!result?.success) {
            return jsonResponse({
                success: false,
                code: 'VERIFICATION_FAILED',
                message:
                    result?.message ??
                    'El enlace ha caducado o ya se ha utilizado. Solicita uno nuevo.',
            }, 400);
        }

        if (!result.both_verified) {
            return jsonResponse({
                success: true,
                code: 'PLAYER_VERIFIED',
                both_verified: false,
                message:
                    'Tu dirección de correo se ha verificado correctamente. La inscripción quedará confirmada cuando el otro jugador complete también este paso.',
            });
        }

        const {
            data: notifications,
            error: notificationError,
        } = await db
            .from('notifications')
            .select('id')
            .eq('registration_id', result.registration_id)
            .eq('channel', 'email')
            .eq('status', 'pending');

        if (notificationError) {
            console.error(
                'Error consultando las notificaciones pendientes:',
                notificationError,
            );

            return jsonResponse({
                success: true,
                code: 'REGISTRATION_CONFIRMED',
                both_verified: true,
                registration_code: result.registration_code ?? null,
                message:
                    'Los dos correos están verificados y la inscripción está confirmada. La organización terminará de procesar los correos de confirmación.',
            });
        }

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
                        'Error enviando notificación:',
                        notification.id,
                        await response.text(),
                    );
                }
            } catch (sendError) {
                console.error(
                    'Error procesando notificación:',
                    notification.id,
                    sendError,
                );
            }
        }

        return jsonResponse({
            success: true,
            code: 'REGISTRATION_CONFIRMED',
            both_verified: true,
            registration_code: result.registration_code ?? null,
            message:
                `Los dos correos electrónicos están verificados. La inscripción ${result.registration_code ?? ''} ha quedado confirmada. Cada jugador recibirá su propio correo de confirmación.`,
        });
    } catch (error) {
        console.error('verify-email-verification:', error);

        return jsonResponse({
            success: false,
            code: 'INTERNAL_ERROR',
            message:
                'No se ha podido completar el proceso. Inténtalo de nuevo o contacta con la organización.',
        }, 500);
    }
});
