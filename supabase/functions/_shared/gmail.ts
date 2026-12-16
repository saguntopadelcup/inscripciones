
type GmailMessage = {
    to: string;
    subject: string;
    text: string;
    html: string;
};

type GoogleTokenResponse = {
    access_token?: string;
    expires_in?: number;
    token_type?: string;
    error?: string;
    error_description?: string;
};

type GmailSendResponse = {
    id?: string;
    threadId?: string;
    error?: {
        message?: string;
        code?: number;
    };
};

function requiredSecret(name: string): string {
    const value = Deno.env.get(name)?.trim();

    if (!value) {
        throw new Error(`Falta configurar el secreto ${name}.`);
    }

    return value;
}

function encodeBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunkSize = 0x8000;

    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        const chunk = bytes.subarray(
            offset,
            Math.min(offset + chunkSize, bytes.length),
        );

        binary += String.fromCharCode(...chunk);
    }

    return btoa(binary);
}

function encodeBase64Url(bytes: Uint8Array): string {
    return encodeBase64(bytes)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}

function encodeMimeBody(value: string): string {
    const encoded = encodeBase64(
        new TextEncoder().encode(value),
    );

    // RFC 2045: mÃ¡ximo de 76 caracteres por lÃ­nea.
    return encoded.match(/.{1,76}/g)?.join('\r\n') ?? '';
}

function encodeHeader(value: string): string {
    const encoded = encodeBase64(
        new TextEncoder().encode(value),
    );

    return `=?UTF-8?B?${encoded}?=`;
}

function validateEmail(email: string): string {
    const normalized = email.trim().toLowerCase();

    if (
        normalized.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ) {
        throw new Error('La direcciÃ³n de correo no es vÃ¡lida.');
    }

    return normalized;
}

async function getAccessToken(): Promise<string> {
    const clientId = requiredSecret('GMAIL_CLIENT_ID');
    const clientSecret = requiredSecret('GMAIL_CLIENT_SECRET');
    const refreshToken = requiredSecret('GMAIL_REFRESH_TOKEN');

    const response = await fetch(
        'https://oauth2.googleapis.com/token',
        {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                refresh_token: refreshToken,
                grant_type: 'refresh_token',
            }),
        },
    );

    const data = await response.json() as GoogleTokenResponse;

    if (!response.ok || !data.access_token) {
        console.error('Error renovando el token OAuth de Google:', {
            status: response.status,
            error: data.error,
            description: data.error_description,
        });

        throw new Error(
            'No se ha podido autorizar el envÃ­o mediante Gmail. Revisa las credenciales OAuth de Google.',
        );
    }

    return data.access_token;
}

function createRawMessage(
    message: GmailMessage,
    senderEmail: string,
): string {
    const boundary = `spc_${crypto.randomUUID().replace(/-/g, '')}`;

    const encodedText = encodeMimeBody(message.text);
    const encodedHtml = encodeMimeBody(message.html);

    const mimeMessage = [
        `From: Sagunto Padel Cup <${senderEmail}>`,
        `To: ${message.to}`,
        `Subject: ${encodeHeader(message.subject)}`,
        'MIME-Version: 1.0',
        `Content-Type: multipart/alternative; boundary="${boundary}"`,
        '',
        `--${boundary}`,
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        encodedText,
        `--${boundary}`,
        'Content-Type: text/html; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        encodedHtml,
        `--${boundary}--`,
        '',
    ].join('\r\n');

    return encodeBase64Url(
        new TextEncoder().encode(mimeMessage),
    );
}

export async function sendGmailMessage(
    message: GmailMessage,
): Promise<{ id: string; threadId?: string }> {
    const senderEmail = validateEmail(
        requiredSecret('GMAIL_USER_EMAIL'),
    );

    const recipient = validateEmail(message.to);

    if (!message.subject.trim()) {
        throw new Error('El asunto del correo estÃ¡ vacÃ­o.');
    }

    if (!message.text.trim() || !message.html.trim()) {
        throw new Error('El contenido del correo estÃ¡ incompleto.');
    }

    const accessToken = await getAccessToken();

    const raw = createRawMessage(
        {
            ...message,
            to: recipient,
        },
        senderEmail,
    );

    const response = await fetch(
        'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({ raw }),
        },
    );

    const data = await response.json() as GmailSendResponse;

    if (!response.ok || !data.id) {
        console.error('Error de Gmail API:', {
            status: response.status,
            message: data.error?.message,
            code: data.error?.code,
        });

        throw new Error(
            data.error?.message ??
            `Gmail API ha devuelto el estado ${response.status}.`,
        );
    }

    return {
        id: data.id,
        threadId: data.threadId,
    };
}

