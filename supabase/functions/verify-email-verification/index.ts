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

        const verificationId = String(body.verification_id ?? '')
            .trim();

        const email = String(body.email ?? '')
            .trim()
            .toLowerCase();

        const code = String(body.code ?? '').trim();

        if (
            !/^[0-9a-f-]{36}$/i.test(verificationId) ||
            !/^\S+@\S+\.\S+$/.test(email) ||
            !/^\d{6}$/.test(code)
        ) {
            return reply({
                success: false,
                message:
                    'El código o los datos no tienen un formato válido.',
            }, 400);
        }

        const supabaseUrl = Deno.env.get('SUPABASE_URL');
        const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
        const pepper = Deno.env.get('EMAIL_VERIFICATION_SECRET');

        if (!supabaseUrl || !serviceKey || !pepper) {
            throw new Error(
                'Falta configurar la verificación de correo.',
            );
        }

        const db = createClient(supabaseUrl, serviceKey);

        const {
            data: verification,
            error,
        } = await db
            .from('email_verifications')
            .select(
                'id, email, code_hash, expires_at, verified_at, consumed_at, attempts',
            )
            .eq('id', verificationId)
            .eq('email', email)
            .maybeSingle();

        if (error) {
            throw error;
        }

        if (
            !verification ||
            verification.consumed_at ||
            verification.verified_at ||
            new Date(verification.expires_at).getTime() <= Date.now()
        ) {
            return reply({
                success: false,
                message:
                    'El código ha caducado o ya se ha utilizado. Solicita uno nuevo.',
            }, 400);
        }

        if (Number(verification.attempts) >= 5) {
            return reply({
                success: false,
                message:
                    'Has superado el número de intentos. Solicita un código nuevo.',
            }, 429);
        }

        const {
            error: attemptError,
        } = await db
            .from('email_verifications')
            .update({
                attempts: Number(verification.attempts) + 1,
            })
            .eq('id', verificationId)
            .is('verified_at', null)
            .is('consumed_at', null);

        if (attemptError) {
            throw attemptError;
        }

        const expectedHash = await hashCode(
            email,
            code,
            pepper,
        );

        if (expectedHash !== verification.code_hash) {
            const remaining = Math.max(
                0,
                4 - Number(verification.attempts),
            );

            return reply({
                success: false,
                message:
                    `El código no es correcto. Intentos restantes: ${remaining}.`,
            }, 400);
        }

        const {
            data: updated,
            error: updateError,
        } = await db
            .from('email_verifications')
            .update({
                verified_at: new Date().toISOString(),
            })
            .eq('id', verificationId)
            .eq('email', email)
            .is('verified_at', null)
            .is('consumed_at', null)
            .gt('expires_at', new Date().toISOString())
            .select('id')
            .maybeSingle();

        if (updateError) {
            throw updateError;
        }

        if (!updated) {
            return reply({
                success: false,
                message:
                    'No se ha podido confirmar el código. Solicita uno nuevo.',
            }, 409);
        }

        return reply({
            success: true,
            verified: true,
        });
    } catch (error) {
        console.error('verify-email-verification:', error);

        return reply({
            success: false,
            message:
                'No se ha podido verificar el código. Inténtalo de nuevo.',
        }, 500);
    }
});