
import { supabase } from './supabase.js';
import {
    createIcons,
    ArrowRight,
    CalendarDays,
    Check,
    CheckCircle2,
    Mail,
    MapPin,
    ShieldCheck,
    Trophy,
    Utensils,
    Wallet,
    Users,
} from 'lucide';

const EVENT_SLUG = 'tercera-prueba-2027';
const EVENT_DATE = '2027-01-23';

const form = document.querySelector('#registration-form');
const submitButton = document.querySelector('#submit-button');
const errorBox = document.querySelector('#form-error');
const registrationView = document.querySelector('#registration-view');
const successPanel = document.querySelector('#success-panel');
const registrationCode = document.querySelector('#registration-code');

const iconSet = {
    ArrowRight,
    CalendarDays,
    Check,
    CheckCircle2,
    Mail,
    MapPin,
    ShieldCheck,
    Trophy,
    Utensils,
    Wallet,
    Users,
};

function renderIcons(root = document) {
    createIcons({
        icons: iconSet,
        attrs: { 'stroke-width': 1.8 },
        root,
    });
}

renderIcons();

const emailVerification = {
    1: { id: null, email: null, verified: false },
    2: { id: null, email: null, verified: false },
};

function field(name) {
    return form.elements.namedItem(name);
}

function calculateAge(birthDate, referenceDate) {
    const birth = new Date(`${birthDate}T00:00:00`);
    const reference = new Date(`${referenceDate}T00:00:00`);

    let age = reference.getFullYear() - birth.getFullYear();

    const birthdayPassed =
        reference.getMonth() > birth.getMonth() ||
        (
            reference.getMonth() === birth.getMonth() &&
            reference.getDate() >= birth.getDate()
        );

    if (!birthdayPassed) age--;

    return age;
}

function setError(message) {
    errorBox.textContent = message;
    errorBox.hidden = false;

    errorBox.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
    });
}

function clearError() {
    errorBox.textContent = '';
    errorBox.hidden = true;
}

function setVerificationStatus(number, message, state = '') {
    const status = document.querySelector(
        `#player${number}-email-status`,
    );

    status.textContent = message;
    status.classList.remove('is-verified', 'is-error');

    if (state) {
        status.classList.add(state);
    }
}

function resetEmailVerification(
    number,
    message = 'Correo sin verificar',
) {
    emailVerification[number] = {
        id: null,
        email: null,
        verified: false,
    };

    const row = document.querySelector(
        `#player${number}-code-row`,
    );

    const code = field(`player${number}_email_code`);

    const help = document.querySelector(
        `#player${number}-email-help`,
    );

    row.hidden = true;
    code.value = '';
    code.required = false;
    code.disabled = false;

    setVerificationStatus(number, message);

    help.textContent =
        'Te enviaremos un código para comprobar que puedes recibir mensajes en esta dirección.';
}

function getFunctionError(error, fallback) {
    return error instanceof Error && error.message
        ? error.message
        : fallback;
}

async function readFunctionError(error, fallback) {
    try {
        const response = error?.context;

        if (response && typeof response.json === 'function') {
            const body = await response.json();

            return body?.message || body?.error || fallback;
        }
    } catch {
        // Se utiliza el mensaje genérico si el cuerpo no es JSON.
    }

    return error?.message || fallback;
}

async function sendVerificationCode(number) {
    clearError();

    const emailInput = field(`player${number}_email`);
    const email = emailInput.value.trim().toLowerCase();

    const button = document.querySelector(
        `.send-code-button[data-player="${number}"]`,
    );

    const buttonText = button.querySelector('span');

    if (!emailInput.checkValidity() || !email) {
        emailInput.reportValidity();
        return;
    }

    if (!supabase) {
        setError(
            'No se ha podido conectar con el servicio de inscripción.',
        );
        return;
    }

    const original = buttonText.textContent;

    button.disabled = true;
    buttonText.textContent = 'ENVIANDO…';

    setVerificationStatus(number, 'Enviando código…');

    try {
        const { data, error } =
            await supabase.functions.invoke(
                'send-email-verification',
                {
                    body: {
                        event_slug: EVENT_SLUG,
                        email,
                        player_number: number,
                    },
                },
            );

        if (error) {
            throw new Error(
                await readFunctionError(
                    error,
                    'No se ha podido enviar el código.',
                ),
            );
        }

        if (!data?.success || !data?.verification_id) {
            throw new Error(
                data?.message || 'No se ha podido enviar el código.',
            );
        }

        emailVerification[number] = {
            id: data.verification_id,
            email,
            verified: false,
        };

        const row = document.querySelector(
            `#player${number}-code-row`,
        );

        const code = field(`player${number}_email_code`);

        const help = document.querySelector(
            `#player${number}-email-help`,
        );

        row.hidden = false;
        code.required = true;
        code.value = '';

        help.textContent =
            'Código enviado. Comprueba también la carpeta de spam. Caduca en 10 minutos.';

        setVerificationStatus(
            number,
            'Código enviado. Falta verificar.',
        );

        code.focus();
    } catch (error) {
        resetEmailVerification(number, 'No se ha podido enviar');

        setVerificationStatus(
            number,
            getFunctionError(
                error,
                'Error al enviar el código.',
            ),
            'is-error',
        );
    } finally {
        button.disabled = false;
        buttonText.textContent = original;
    }
}

async function verifyEmailCode(number) {
    clearError();

    const verification = emailVerification[number];

    const email = field(`player${number}_email`)
        .value.trim().toLowerCase();

    const codeInput = field(`player${number}_email_code`);
    const code = codeInput.value.trim();

    const button = document.querySelector(
        `.verify-code-button[data-player="${number}"]`,
    );

    if (!verification.id || verification.email !== email) {
        resetEmailVerification(
            number,
            'Solicita un código nuevo para este correo.',
        );

        return;
    }

    if (!/^\d{6}$/.test(code)) {
        codeInput.setCustomValidity(
            'Introduce el código de 6 dígitos.',
        );

        codeInput.reportValidity();
        codeInput.setCustomValidity('');

        return;
    }

    button.disabled = true;
    button.textContent = 'COMPROBANDO…';

    try {
        const { data, error } =
            await supabase.functions.invoke(
                'verify-email-verification',
                {
                    body: {
                        verification_id: verification.id,
                        email,
                        code,
                    },
                },
            );

        if (error) {
            throw new Error(
                await readFunctionError(
                    error,
                    'No se ha podido verificar el código.',
                ),
            );
        }

        if (!data?.success || data?.verified !== true) {
            throw new Error(
                data?.message || 'El código no es válido.',
            );
        }

        emailVerification[number].verified = true;

        codeInput.required = false;
        codeInput.disabled = true;

        button.hidden = true;

        document.querySelector(
            `.send-code-button[data-player="${number}"]`,
        ).hidden = true;

        document.querySelector(
            `#player${number}-email-help`,
        ).textContent = 'Dirección verificada correctamente.';

        setVerificationStatus(
            number,
            'Correo verificado',
            'is-verified',
        );

        emailInputLock(number, true);
    } catch (error) {
        setVerificationStatus(
            number,
            getFunctionError(
                error,
                'Código incorrecto o caducado.',
            ),
            'is-error',
        );
    } finally {
        if (!emailVerification[number].verified) {
            button.disabled = false;
            button.textContent = 'Verificar';
        }
    }
}

function emailInputLock(number, locked) {
    field(`player${number}_email`).readOnly = locked;
}

[1, 2].forEach((number) => {
    field(`player${number}_email`).addEventListener(
        'input',
        () => {
            if (
                emailVerification[number].verified ||
                emailVerification[number].id
            ) {
                resetEmailVerification(
                    number,
                    'El correo ha cambiado. Debes verificarlo de nuevo.',
                );

                emailInputLock(number, false);

                const sendButton = document.querySelector(
                    `.send-code-button[data-player="${number}"]`,
                );

                const verifyButton = document.querySelector(
                    `.verify-code-button[data-player="${number}"]`,
                );

                sendButton.hidden = false;
                verifyButton.hidden = false;
            }
        },
    );

    document.querySelector(
        `.send-code-button[data-player="${number}"]`,
    ).addEventListener(
        'click',
        () => sendVerificationCode(number),
    );

    document.querySelector(
        `.verify-code-button[data-player="${number}"]`,
    ).addEventListener(
        'click',
        () => verifyEmailCode(number),
    );
});

function updateGuardianVisibility(number) {
    const birthDate = field(
        `player${number}_birth_date`,
    ).value;

    const guardian = document.querySelector(
        `#player${number}-guardian`,
    );

    const isMinor =
        Boolean(birthDate) &&
        calculateAge(birthDate, EVENT_DATE) < 18;

    guardian.hidden = !isMinor;

    guardian.querySelectorAll('input').forEach((input) => {
        const optionalImage = input.name.endsWith(
            '_guardian_image_consent',
        );

        const conditionalDataConsent = input.name.endsWith(
            '_guardian_data_consent',
        );

        const isUnder14 =
            isMinor &&
            calculateAge(birthDate, EVENT_DATE) < 14;

        input.required =
            isMinor &&
            !optionalImage &&
            (!conditionalDataConsent || isUnder14);
    });

    updateRequiredMarkers();
}

function buildPlayer(number) {
    const birthDate = field(
        `player${number}_birth_date`,
    ).value;

    const age = calculateAge(birthDate, EVENT_DATE);

    const guardian = age < 18
        ? {
            name: field(
                `player${number}_guardian_name`,
            ).value.trim(),

            email: field(
                `player${number}_guardian_email`,
            ).value.trim().toLowerCase(),

            phone: field(
                `player${number}_guardian_phone`,
            ).value.trim(),

            participation_authorized: field(
                `player${number}_guardian_authorization`,
            ).checked,

            data_consent: field(
                `player${number}_guardian_data_consent`,
            ).checked,

            image_consent: field(
                `player${number}_guardian_image_consent`,
            ).checked,
        }
        : undefined;

    return {
        full_name: field(
            `player${number}_name`,
        ).value.trim(),

        email: field(
            `player${number}_email`,
        ).value.trim().toLowerCase(),

        phone: field(
            `player${number}_phone`,
        ).value.trim(),

        birth_date: birthDate,

        privacy_ack: field(
            `player${number}_privacy_ack`,
        ).checked,

        image_consent: field(
            `player${number}_image_consent`,
        ).checked,

        ...(guardian ? { guardian } : {}),
    };
}

function validateBeforeSubmit(players) {
    for (let index = 0; index < players.length; index++) {
        const player = players[index];
        const number = index + 1;

        if (
            !player.full_name ||
            !player.email ||
            !player.phone ||
            !player.birth_date
        ) {
            throw new Error(
                `Completa todos los datos obligatorios del jugador ${number}.`,
            );
        }

        if (
            !emailVerification[number].verified ||
            emailVerification[number].email !== player.email
        ) {
            throw new Error(
                `El jugador ${number} debe verificar su correo electrónico antes de continuar.`,
            );
        }

        if (!player.privacy_ack) {
            throw new Error(
                `El jugador ${number} debe aceptar la información de privacidad.`,
            );
        }

        const parsedDate = new Date(
            `${player.birth_date}T00:00:00`,
        );

        if (Number.isNaN(parsedDate.getTime())) {
            throw new Error(
                `La fecha de nacimiento del jugador ${number} no es válida.`,
            );
        }

        const age = calculateAge(
            player.birth_date,
            EVENT_DATE,
        );

        if (age < 0 || age > 120) {
            throw new Error(
                `La fecha de nacimiento del jugador ${number} no es válida.`,
            );
        }

        if (age < 18) {
            const guardian = player.guardian;

            if (
                !guardian ||
                guardian.name.length < 3 ||
                !/^\S+@\S+\.\S+$/.test(guardian.email) ||
                guardian.phone.replace(/\D/g, '').length < 9
            ) {
                throw new Error(
                    `Completa los datos obligatorios del representante legal del jugador ${number}.`,
                );
            }

            if (!guardian.participation_authorized) {
                throw new Error(
                    `Falta la autorización de participación del jugador ${number}.`,
                );
            }

            if (age < 14 && !guardian.data_consent) {
                throw new Error(
                    `Falta el consentimiento de datos del representante del jugador ${number}.`,
                );
            }

            if (
                player.image_consent &&
                !guardian.image_consent
            ) {
                throw new Error(
                    `La autorización de imagen del menor ${number} debe realizarla su representante legal.`,
                );
            }
        }
    }

    if (players[0].email === players[1].email) {
        throw new Error(
            'Cada jugador debe indicar su propio correo electrónico.',
        );
    }

    const category = field('category').value;

    if (!['1ª', '2ª', '3ª', '4ª'].includes(category)) {
        throw new Error('Selecciona una categoría válida.');
    }

    const mealPlayers = Number(
        field('meal_players').value,
    );

    const mealGuests = Number(
        field('meal_guests').value,
    );

    if (![0, 1, 2].includes(mealPlayers)) {
        throw new Error(
            'Selecciona una cantidad válida de menús para jugadores.',
        );
    }

    if (
        !Number.isInteger(mealGuests) ||
        mealGuests < 0 ||
        mealGuests > 999
    ) {
        throw new Error(
            'Introduce un número válido de acompañantes.',
        );
    }

    return {
        category,
        mealPlayers,
        mealGuests,
    };
}

form.addEventListener('change', (event) => {
    const match = event.target.name?.match(
        /^player([12])_birth_date$/,
    );

    if (match) {
        updateGuardianVisibility(Number(match[1]));
    }
});

form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearError();

    if (!form.reportValidity()) return;

    if (!supabase) {
        return setError(
            'La conexión con Supabase no está configurada.',
        );
    }

    const originalButton = submitButton.innerHTML;

    submitButton.disabled = true;
    submitButton.querySelector('span').textContent = 'ENVIANDO…';

    try {
        const players = [
            buildPlayer(1),
            buildPlayer(2),
        ];

        const {
            category,
            mealPlayers,
            mealGuests,
        } = validateBeforeSubmit(players);

        const { data, error } =
            await supabase.functions.invoke(
                'create-registration',
                {
                    body: {
                        event_slug: EVENT_SLUG,
                        category,
                        meal_players: mealPlayers,
                        meal_guests: mealGuests,
                        players,
                        email_verification_ids: [
                            emailVerification[1].id,
                            emailVerification[2].id,
                        ],
                    },
                },
            );

        if (error) {
            throw new Error(
                await readFunctionError(
                    error,
                    'No se ha podido completar la inscripción.',
                ),
            );
        }

        if (!data?.success) {
            throw new Error(
                data?.message ||
                'No se ha podido completar la inscripción.',
            );
        }

        registrationCode.textContent =
            data.registration_code || 'Registrada';

        registrationView.hidden = true;
        successPanel.hidden = false;

        renderIcons(successPanel);

        successPanel.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
        });
    } catch (error) {
        setError(
            getFunctionError(
                error,
                'Ha ocurrido un error inesperado. Inténtalo de nuevo.',
            ),
        );
    } finally {
        submitButton.disabled = false;
        submitButton.innerHTML = originalButton;

        renderIcons(submitButton);
    }
});

function updateRequiredMarkers() {
    form.querySelectorAll('label').forEach((label) => {
        const required = [
            ...label.querySelectorAll(
                'input, select, textarea',
            ),
        ].some(
            (control) => control.required && !control.disabled,
        );

        label.classList.toggle(
            'has-required',
            required,
        );
    });
}

updateRequiredMarkers();

[1, 2].forEach(updateGuardianVisibility);
