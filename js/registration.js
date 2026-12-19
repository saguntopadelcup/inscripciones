import { supabase } from './supabase.js';
import {
    createIcons,
    ArrowRight,
    CalendarDays,
    Check,
    CheckCircle2,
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
const successMessage = document.querySelector('#success-message');

const iconSet = {
    ArrowRight,
    CalendarDays,
    Check,
    CheckCircle2,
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

// La tarifa mostrada se calcula con la fecha de España peninsular.
// La Edge Function aplica el cierre y el precio definitivo en el servidor.
function getMadridDateKey() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Madrid',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());

    const values = Object.fromEntries(
        parts
            .filter((part) => part.type !== 'literal')
            .map((part) => [part.type, part.value]),
    );

    return `${values.year}-${values.month}-${values.day}`;
}

function updateDisplayedPricing() {
    const lateFeeStartsAt = '2027-01-19';
    const registrationFee = getMadridDateKey() >= lateFeeStartsAt ? 30 : 28;

    const eventPrice = document.querySelector('.event-facts span:last-child strong');
    if (eventPrice) {
        eventPrice.textContent = `${registrationFee} € / jugador`;
    }

    const paymentNote = document.querySelector('.payment-note');
    if (paymentNote) {
        paymentNote.textContent =
            `La inscripción cuesta ${registrationFee} € por jugador` +
            (registrationFee === 28
                ? ' hasta el 18 de enero de 2027. Desde el 19 de enero, la tarifa será de 30 € por jugador.'
                : '.') +
            ' Se paga presencialmente en la mesa de organización. ' +
            'La comida se abona aparte: 5 € por jugador y 8 € por acompañante.';
    }
}

updateDisplayedPricing();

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

function updateGuardianVisibility(number) {
    const birthDate = field(`player${number}_birth_date`).value;
    const guardian = document.querySelector(`#player${number}-guardian`);

    const isMinor =
        Boolean(birthDate) &&
        calculateAge(birthDate, EVENT_DATE) < 18;

    guardian.hidden = !isMinor;

    guardian.querySelectorAll('input').forEach((input) => {
        const conditionalDataConsent = input.name.endsWith(
            '_guardian_data_consent',
        );

        const isUnder14 =
            isMinor && calculateAge(birthDate, EVENT_DATE) < 14;

        input.required =
            isMinor &&
            (!conditionalDataConsent || isUnder14);
    });

    updateRequiredMarkers();
}

function buildPlayer(number) {
    const birthDate = field(`player${number}_birth_date`).value;
    const age = calculateAge(birthDate, EVENT_DATE);

    const guardian = age < 18
        ? {
            name: field(`player${number}_guardian_name`).value.trim(),
            email: field(`player${number}_guardian_email`).value
                .trim()
                .toLowerCase(),
            phone: field(`player${number}_guardian_phone`).value.trim(),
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
        full_name: field(`player${number}_name`).value.trim(),
        email: field(`player${number}_email`).value.trim().toLowerCase(),
        phone: field(`player${number}_phone`).value.trim(),
        birth_date: birthDate,
        privacy_ack: field(`player${number}_privacy_ack`).checked,
        image_consent: field(`player${number}_image_consent`).checked,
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

        if (!/^\S+@\S+\.\S+$/.test(player.email)) {
            throw new Error(
                `El correo electrónico del jugador ${number} no es válido.`,
            );
        }

        if (player.phone.replace(/\D/g, '').length < 9) {
            throw new Error(
                `El teléfono del jugador ${number} no es válido.`,
            );
        }

        if (!player.privacy_ack) {
            throw new Error(
                `El jugador ${number} debe aceptar la información de privacidad.`,
            );
        }

        const parsedDate = new Date(`${player.birth_date}T00:00:00`);

        if (Number.isNaN(parsedDate.getTime())) {
            throw new Error(
                `La fecha de nacimiento del jugador ${number} no es válida.`,
            );
        }

        const age = calculateAge(player.birth_date, EVENT_DATE);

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

            if (!guardian.image_consent) {
                throw new Error(
                    `Falta la autorización de imagen del representante legal del jugador ${number}.`,
                );
            }
        } else if (!player.image_consent) {
            throw new Error(
                `El jugador ${number} debe aceptar el consentimiento de imagen.`,
            );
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

    const mealPlayer1 = field('meal_player_1').checked;
    const mealPlayer2 = field('meal_player_2').checked;
    const mealPlayers = Number(mealPlayer1) + Number(mealPlayer2);
    const mealGuests = Number(field('meal_guests').value);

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
        mealPlayer1,
        mealPlayer2,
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
        setError(
            'La conexión con Supabase no está configurada.',
        );
        return;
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
            mealPlayer1,
            mealPlayer2,
            mealPlayers,
            mealGuests,
        } = validateBeforeSubmit(players);

        // Actualizar el importe visible antes de enviar.
        // El precio definitivo siempre lo determina el servidor.
        updateDisplayedPricing();

        const { data, error } = await supabase.functions.invoke(
            'create-registration',
            {
                body: {
                    event_slug: EVENT_SLUG,
                    category,
                    meal_player_1: mealPlayer1,
                    meal_player_2: mealPlayer2,
                    // Se mantiene el total para compatibilidad con la Edge Function actual.
                    meal_players: mealPlayers,
                    meal_guests: mealGuests,
                    players,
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
            data.registration_code || 'Pendiente';

        if (successMessage) {
            successMessage.textContent = data.message ||
                'Hemos recibido la inscripción. Cada jugador recibirá un enlace individual para verificar su correo electrónico. La inscripción quedará confirmada cuando ambos completen este paso.';
        }

        registrationView.hidden = true;
        successPanel.hidden = false;

        renderIcons(successPanel);

        successPanel.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
        });
    } catch (error) {
        setError(
            await readFunctionError(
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
            ...label.querySelectorAll('input, select, textarea'),
        ].some(
            (control) => control.required && !control.disabled,
        );

        label.classList.toggle('has-required', required);
    });
}

updateRequiredMarkers();
[1, 2].forEach(updateGuardianVisibility);