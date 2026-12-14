import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const EVENT_SLUG = 'tercera-prueba-2027';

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

function validEmail(value: string) {
    return value.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function escapeHtml(value: string) {
    return value.replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    })[character] ?? character);
}

async function hashCode(
    email: string,
    code: string,
    secret: string,
) {
    const value = new TextEncoder().encode(
        `${secret}:${email}:${code}`,
    );

    const digest = await crypto.subtle.digest('SHA-256', value);

    return Array.from(
        new Uint8Array(digest),
        (byte) => byte.toString(16).padStart(2, '0'),
    ).join('');
}

function createCode() {
    const random = new Uint32Array(1);
    crypto.getRandomValues(random);

    return String(random[0] % 1_000_000).padStart(6, '0');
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
        const body = await req.json();

        const email = String(body.email ?? '')
            .trim()
            .toLowerCase();

        const playerNumber = Number(body.player_number);

        if (
            body.event_slug !== EVENT_SLUG ||
            ![1, 2].includes(playerNumber) ||
            !validEmail(email)
        ) {
            return reply({
                success: false,
                message: 'Introduce un correo electrónico válido.',
            }, 400);
        }

        const supabaseUrl = Deno.env.get('SUPABASE_URL');
        const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
        const resendKey = Deno.env.get('RESEND_API_KEY');
        const from = Deno.env.get('RESEND_FROM_EMAIL');
        const pepper = Deno.env.get('EMAIL_VERIFICATION_SECRET');

        if (
            !supabaseUrl ||
            !serviceKey ||
            !resendKey ||
            !from ||
            !pepper
        ) {
            throw new Error(
                'Falta configurar uno o varios secretos de Supabase o Resend.',
            );
        }

        const db = createClient(supabaseUrl, serviceKey);

        const oneHourAgo = new Date(
            Date.now() - 60 * 60 * 1000,
        ).toISOString();

        const {
            data: recent,
            error: rateError,
        } = await db
            .from('email_verifications')
            .select('id, created_at')
            .eq('email', email)
            .gte('created_at', oneHourAgo)
            .order('created_at', { ascending: false })
            .limit(5);

        if (rateError) {
            throw rateError;
        }

        if ((recent?.length ?? 0) >= 5) {
            return reply({
                success: false,
                message:
                    'Has solicitado demasiados códigos. Inténtalo más tarde.',
            }, 429);
        }

        const newest = recent?.[0];

        if (
            newest &&
            Date.now() - new Date(newest.created_at).getTime() < 60_000
        ) {
            return reply({
                success: false,
                message:
                    'Espera un minuto antes de solicitar otro código.',
            }, 429);
        }

        // Invalidar códigos anteriores todavía no consumidos para esta dirección.
        const {
            error: invalidateError,
        } = await db
            .from('email_verifications')
            .update({
                consumed_at: new Date().toISOString(),
            })
            .eq('email', email)
            .is('consumed_at', null);

        if (invalidateError) {
            throw invalidateError;
        }

        const code = createCode();

        const codeHash = await hashCode(
            email,
            code,
            pepper,
        );

        const expiresAt = new Date(
            Date.now() + 10 * 60 * 1000,
        ).toISOString();

        const {
            data: verification,
            error: insertError,
        } = await db
            .from('email_verifications')
            .insert({
                email,
                code_hash: codeHash,
                expires_at: expiresAt,
                attempts: 0,
            })
            .select('id')
            .single();

        if (insertError || !verification) {
            throw insertError ??
            new Error('No se pudo crear la verificación.');
        }

        const safeEmail = escapeHtml(email);

        const html = `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0D1B2A;line-height:1.6">
        <div style="background:#0D1B2A;padding:24px;border-radius:14px;color:#fff">
          <p style="margin:0;color:#F6B5AF;font-size:12px;letter-spacing:2px">SAGUNTO PADEL CUP</p>
          <h1 style="margin:8px 0 0;font-size:24px">Verifica tu correo</h1>
        </div>
        <p>Has solicitado verificar esta dirección para la inscripción de la tercera prueba.</p>
        <p style="font-size:12px;color:#667085">Correo: ${safeEmail} · Jugador ${playerNumber}</p>
        <div style="margin:24px 0;padding:20px;text-align:center;background:#F4F6F5;border-radius:12px">
          <div style="font-size:12px;color:#667085;letter-spacing:2px">TU CÓDIGO</div>
          <div style="font-size:34px;font-weight:700;letter-spacing:8px;color:#F0443A">${code}</div>
        </div>
        <p>El código caduca en 10 minutos y solo puede utilizarse una vez. Si no has solicitado esta verificación, puedes ignorar este mensaje.</p>
        <p style="color:#667085;font-size:12px">Sagunto Padel Cup</p>
      </div>`;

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
                    subject: 'Verifica tu correo · Sagunto Padel Cup',
                    text:
                        `Tu código de verificación de Sagunto Padel Cup es ${code}. Caduca en 10 minutos.`,
                    html,
                }),
            },
        );

        const sendData = await sendResponse.json().catch(() => ({}));

        if (!sendResponse.ok) {
            await db
                .from('email_verifications')
                .delete()
                .eq('id', verification.id);

            throw new Error(
                sendData.message ??
                `Resend ha devuelto el estado ${sendResponse.status}.`,
            );
        }

        return reply({
            success: true,
            verification_id: verification.id,
            expires_in_seconds: 600,
        });
    } catch (error) {
        const message = error instanceof Error
            ? error.message
            : String(error);

        console.error('send-email-verification:', message);

        return reply({
            success: false,
            message:
                'No se ha podido enviar el código. Comprueba el correo e inténtalo de nuevo.',
        }, 500);
    }
});