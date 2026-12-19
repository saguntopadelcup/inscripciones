import { supabase } from '../supabase.js';

const $ = selector => document.querySelector(selector);

let registrations = [];
let players = [];
let consents = [];
let notifications = [];
let events = [];
let charges = [];
let payments = [];
let allocations = [];

let activeEconomicRegistrationId = null;

const esc = value =>
    String(value ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    }[c]));

const money = value =>
    new Intl.NumberFormat('es-ES', {
        style: 'currency',
        currency: 'EUR'
    }).format(Number(value || 0));

const dateTime = value =>
    value
        ? new Date(value).toLocaleString('es-ES', {
            dateStyle: 'short',
            timeStyle: 'short'
        })
        : '—';

const fail = message => {
    if ($('#admin-error')) {
        $('#admin-error').textContent = message || '';
    }
};

const methodLabels = {
    cash: 'Efectivo',
    bank_transfer: 'Transferencia',
    card_present: 'Tarjeta presencial',
    other: 'Otro'
};

const payerLabels = {
    player_1: 'Jugador 1',
    player_2: 'Jugador 2',
    pair: 'Pareja / conjunto',
    other: 'Otro pagador'
};

function pairPlayers(registrationId) {
    return players
        .filter(player => player.registration_id === registrationId)
        .sort((a, b) => Number(a.player_number) - Number(b.player_number));
}

function eventName(registration) {
    return events.find(event => event.id === registration.event_id)?.name
        || 'Evento sin nombre';
}

function ownCharges(registrationId) {
    return charges.filter(charge => charge.registration_id === registrationId);
}

function paidPaymentIds() {
    return new Set(
        payments
            .filter(payment => payment.status === 'received')
            .map(payment => payment.id)
    );
}

function chargePaidAmount(chargeId) {
    const received = paidPaymentIds();

    return allocations
        .filter(allocation =>
            allocation.charge_id === chargeId
            && received.has(allocation.payment_id)
        )
        .reduce((sum, allocation) =>
            sum + Number(allocation.amount || 0), 0);
}

function chargePaidQuantity(chargeId) {
    const received = paidPaymentIds();

    return allocations
        .filter(allocation =>
            allocation.charge_id === chargeId
            && received.has(allocation.payment_id)
        )
        .reduce((sum, allocation) =>
            sum + Number(allocation.quantity || 0), 0);
}

function financeFor(registrationId) {
    const list = ownCharges(registrationId);

    const expected = list.reduce(
        (sum, charge) => sum + Number(charge.total_amount || 0),
        0
    );

    const collected = list.reduce(
        (sum, charge) => sum + chargePaidAmount(charge.id),
        0
    );

    const sport = list
        .filter(charge => charge.charge_type.startsWith('registration_'))
        .reduce((sum, charge) =>
            sum + Number(charge.total_amount || 0), 0);

    const sportPaid = list
        .filter(charge => charge.charge_type.startsWith('registration_'))
        .reduce((sum, charge) =>
            sum + chargePaidAmount(charge.id), 0);

    return {
        expected,
        collected,
        pending: Math.max(0, expected - collected),
        sport,
        meals: expected - sport,
        sportPending: Math.max(0, sport - sportPaid),
        mealsPending: Math.max(
            0,
            (expected - sport) - (collected - sportPaid)
        )
    };
}

function paymentStatus(registrationId) {
    const finance = financeFor(registrationId);
    if (finance.expected > 0 && finance.pending <= 0.009) return 'paid';
    if (finance.collected > 0) return 'partial';
    return 'pending';
}

function statusPill(status) {
    const labels = { paid: 'Todo pagado', partial: 'Pago parcial', pending: 'Pendiente' };
    return `<span class="payment-status ${status}">${labels[status]}</span>`;
}

function playerChargeStatus(registrationId, type) {
    const charge = ownCharges(registrationId).find(item => item.charge_type === type);
    if (!charge) return { exists: false, paid: false, pending: 0 };
    const pending = Math.max(0, Number(charge.total_amount || 0) - chargePaidAmount(charge.id));
    return {
        exists: true,
        quantity: Number(charge.quantity || 0),
        paid: pending <= 0.009,
        pending
    };
}

function selectedEvent() {
    return $('#event-filter')?.value || '';
}

function eventRegs() {
    return registrations.filter(registration =>
        !selectedEvent() || registration.event_id === selectedEvent()
    );
}

// Inscripciones activas para estadísticas, comidas, consentimientos y cobros.
function visibleRegs() {
    return eventRegs().filter(registration => registration.status !== 'cancelled');
}

// El listado permite consultar anuladas sin mezclarlas con la operativa habitual.
function registrationListRegs() {
    const filter = $('#registration-status-filter')?.value || 'active';
    const rows = eventRegs();

    if (filter === 'cancelled') {
        return rows.filter(registration => registration.status === 'cancelled');
    }

    if (filter === 'all') return rows;

    return rows.filter(registration => registration.status !== 'cancelled');
}

function registrationStatusLabel(status) {
    const labels = {
        registered: 'Confirmada',
        pending_verification: 'Pendiente de verificación',
        cancelled: 'Anulada'
    };

    return labels[status] || status || '—';
}

async function cancelRegistration(id, button) {
    const registration = registrations.find(item => item.id === id);

    if (!registration || registration.status === 'cancelled') return;

    const pair = pairPlayers(id).map(player => player.full_name).join(' / ')
        || 'Pareja sin datos';
    const confirmed = window.confirm(
        `Vas a anular la inscripción ${registration.registration_code} (${pair}).\n\n`
        + 'La inscripción dejará de contar en la operativa y no admitirá nuevos cobros. '
        + 'Se conservarán los jugadores, consentimientos y todo el historial económico.\n\n'
        + '¿Quieres continuar?'
    );

    if (!confirmed) return;

    const originalText = button?.textContent || 'Anular';
    if (button) {
        button.disabled = true;
        button.textContent = 'Anulando…';
    }

    try {
        const { error } = await supabase.rpc('cancel_registration', {
            p_registration_id: id
        });

        if (error) throw error;

        await load();

        if ($('#admin-notice')) {
            $('#admin-notice').textContent =
                `La inscripción ${registration.registration_code} se ha anulado correctamente.`;
        }
    } catch (error) {
        fail('No se pudo anular la inscripción: ' + (error?.message || 'Error desconocido.'));
        if (button?.isConnected) {
            button.disabled = false;
            button.textContent = originalText;
        }
    }
}

async function init() {
    if (!supabase) {
        fail('Supabase no está configurado.');
        return;
    }

    const {
        data: { session },
        error: sessionError
    } = await supabase.auth.getSession();

    if (sessionError || !session) {
        location.href = 'login.html';
        return;
    }

    const {
        data: admin,
        error: adminError
    } = await supabase
        .from('admin_users')
        .select('user_id')
        .eq('user_id', session.user.id)
        .maybeSingle();

    if (adminError || !admin) {
        await supabase.auth.signOut();
        location.href = 'login.html';
        return;
    }

    await load();
}

async function load() {
    fail('Cargando datos del CRM…');

    const results = await Promise.all([
        supabase
            .from('registrations')
            .select('*')
            .order('created_at', { ascending: false }),

        supabase
            .from('players')
            .select('*'),

        supabase
            .from('image_consents')
            .select('*')
            .order('created_at', { ascending: false }),

        supabase
            .from('notifications')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(50),

        supabase
            .from('events')
            .select('id,name,event_date,status')
            .order('event_date', { ascending: false }),

        supabase
            .from('registration_charges')
            .select('*'),

        supabase
            .from('payments')
            .select('*')
            .order('received_at', { ascending: false }),

        supabase
            .from('payment_allocations')
            .select('*')
    ]);

    const labels = [
        'inscripciones',
        'jugadores',
        'consentimientos',
        'notificaciones',
        'eventos',
        'conceptos económicos',
        'cobros',
        'asignaciones de cobros'
    ];

    const failed = results.findIndex(result => result.error);

    if (failed >= 0) {
        fail(`Error cargando ${labels[failed]}: ${results[failed].error.message}`);
        return;
    }

    [
        registrations,
        players,
        consents,
        notifications,
        events,
        charges,
        payments,
        allocations
    ] = results.map(result => result.data || []);

    populateEvents();
    render();
    fail('');
}

function populateEvents() {
    const select = $('#event-filter');

    if (!select) return;

    const previous = select.value;

    select.innerHTML =
        '<option value="">Todos los eventos</option>'
        + events.map(event => `
            <option value="${esc(event.id)}">
                ${esc(event.name)} · ${esc(event.event_date || '')}
            </option>
        `).join('');

    if (events.some(event => event.id === previous)) {
        select.value = previous;
    }
}

function render() {
    renderStats();
    renderRegistrations();
    renderMeals();
    renderConsents();
    renderNotifications();
    renderFinance();
}

function renderStats() {
    const rows = visibleRegs();
    const ids = new Set(rows.map(registration => registration.id));

    const visiblePlayers = players.filter(player =>
        ids.has(player.registration_id)
    );

    const diners = rows.reduce(
        (sum, registration) =>
            sum
            + Number(registration.meal_players || 0)
            + Number(registration.meal_guests || 0),
        0
    );

    $('#stat-pairs').textContent = rows.length;
    $('#stat-players').textContent = visiblePlayers.length;
    $('#stat-diners').textContent = diners;

    $('#stat-guests').textContent = rows.reduce(
        (sum, registration) =>
            sum + Number(registration.meal_guests || 0),
        0
    );

    $('#meal-player-total').textContent = rows.reduce(
        (sum, registration) =>
            sum + Number(registration.meal_players || 0),
        0
    );

    $('#meal-guest-total').textContent = rows.reduce(
        (sum, registration) =>
            sum + Number(registration.meal_guests || 0),
        0
    );

    $('#meal-total').textContent = diners;
}

function renderRegistrations() {
    const query = ($('#search-input')?.value || '').trim().toLowerCase();
    const category = $('#category-filter')?.value || '';

    const filtered = registrationListRegs().filter(registration => {
        const pair = pairPlayers(registration.id);

        const haystack = [
            registration.registration_code,
            registration.category,
            ...pair.flatMap(player => [
                player.full_name,
                player.email,
                player.phone
            ])
        ].join(' ').toLowerCase();

        return (!query || haystack.includes(query))
            && (!category || registration.category === category);
    });

    $('#registration-rows').innerHTML = filtered.length
        ? filtered.map(registration => {
            const names = pairPlayers(registration.id)
                .map(player => player.full_name)
                .join(' / ');

            return `
                <tr>
                    <td>
                        <strong>${esc(registration.registration_code)}</strong>
                        <small>${esc(names)}</small>
                    </td>
                    <td>${esc(registration.category)}</td>
                    <td>${esc(registration.meal_players ?? '—')}</td>
                    <td>${Number(registration.meal_guests || 0)}</td>
                    <td>
                        <span class="status-pill">
                            ${esc(registrationStatusLabel(registration.status || registration.confirmation_channel))}
                        </span>
                    </td>
                    <td>
                        ${registration.status === 'cancelled'
                    ? '<span class="empty-cell">—</span>'
                    : `<button class="table-action" data-edit="${esc(registration.id)}" type="button">Editar</button>
                               <button class="table-action" data-cancel="${esc(registration.id)}" type="button">Anular</button>`}
                    </td>
                </tr>
            `;
        }).join('')
        : `
            <tr>
                <td colspan="6" class="empty-cell">
                    No hay inscripciones que coincidan.
                </td>
            </tr>
        `;

    document.querySelectorAll('[data-edit]').forEach(button => {
        button.addEventListener('click', () =>
            openEdit(button.dataset.edit)
        );
    });

    document.querySelectorAll('[data-cancel]').forEach(button => {
        button.addEventListener('click', () =>
            cancelRegistration(button.dataset.cancel, button)
        );
    });
}

function renderMeals() {
    const rows = visibleRegs().filter(registration =>
        Number(registration.meal_players || 0)
        + Number(registration.meal_guests || 0) > 0
    );

    $('#meal-rows').innerHTML = rows.length
        ? rows.map(registration => `
            <tr>
                <td>
                    ${esc(pairPlayers(registration.id)
            .map(player => player.full_name)
            .join(' / '))}
                </td>
                <td>${Number(registration.meal_players || 0)}</td>
                <td>${Number(registration.meal_guests || 0)}</td>
                <td>
                    ${Number(registration.meal_players || 0)
            + Number(registration.meal_guests || 0)}
                </td>
            </tr>
        `).join('')
        : `
            <tr>
                <td colspan="4" class="empty-cell">
                    Todavía no hay reservas de comida.
                </td>
            </tr>
        `;
}

function renderConsents() {
    const visibleIds = new Set(
        players
            .filter(player =>
                visibleRegs().some(registration =>
                    registration.id === player.registration_id
                )
            )
            .map(player => player.id)
    );

    const rows = consents.filter(consent =>
        visibleIds.has(consent.player_id)
    );

    $('#consent-rows').innerHTML = rows.length
        ? rows.map(consent => {
            const player = players.find(item =>
                item.id === consent.player_id
            );

            return `
                <tr>
                    <td>${esc(player?.full_name || 'Jugador')}</td>
                    <td>${player?.privacy_ack ? 'Sí' : 'No'}</td>
                    <td>${consent.granted ? 'Autorizado' : 'No autorizado'}</td>
                    <td>${dateTime(consent.created_at)}</td>
                </tr>
            `;
        }).join('')
        : `
            <tr>
                <td colspan="4" class="empty-cell">
                    No hay consentimientos registrados.
                </td>
            </tr>
        `;
}

function renderNotifications() {
    const ids = new Set(visibleRegs().map(registration => registration.id));

    const rows = notifications.filter(notification =>
        !notification.registration_id
        || ids.has(notification.registration_id)
    );

    $('#notification-rows').innerHTML = rows.length
        ? rows.map(notification => `
            <tr>
                <td>${esc(notification.channel)}</td>
                <td>${esc(notification.recipient)}</td>
                <td>
                    <span class="status-pill ${notification.status === 'error' ? 'pending' : ''}">
                        ${esc(notification.status)}
                    </span>
                </td>
                <td>${dateTime(notification.created_at)}</td>
                <td>
                    <button class="table-action"
                        data-retry="${esc(notification.id)}"
                        type="button">
                        Reintentar
                    </button>
                </td>
            </tr>
        `).join('')
        : `
            <tr>
                <td colspan="5" class="empty-cell">
                    No hay notificaciones registradas.
                </td>
            </tr>
        `;

    document.querySelectorAll('[data-retry]').forEach(button => {
        button.addEventListener('click', async () => {
            button.disabled = true;
            button.textContent = 'Enviando…';

            const { data, error } = await supabase.functions.invoke(
                'send-notification',
                {
                    body: {
                        notification_id: button.dataset.retry
                    }
                }
            );

            if (error || !data?.success) {
                fail(
                    'No se pudo reenviar: '
                    + (data?.error || error?.message || 'error desconocido')
                );
            }

            await load();
        });
    });
}

function renderFinance() {
    const rows = visibleRegs();
    const ids = new Set(rows.map(registration => registration.id));
    const allEventIds = new Set(eventRegs().map(registration => registration.id));
    const cancelledIds = new Set(
        eventRegs()
            .filter(registration => registration.status === 'cancelled')
            .map(registration => registration.id)
    );
    const list = charges.filter(charge => ids.has(charge.registration_id));
    const expected = list.reduce((sum, charge) => sum + Number(charge.total_amount || 0), 0);
    const collected = list.reduce((sum, charge) => sum + chargePaidAmount(charge.id), 0);
    const sportCharges = list.filter(charge => charge.charge_type.startsWith('registration_'));
    const sport = sportCharges.reduce((sum, charge) => sum + Number(charge.total_amount || 0), 0);
    const sportPaid = sportCharges.reduce((sum, charge) => sum + chargePaidAmount(charge.id), 0);
    const meals = expected - sport;

    $('#finance-expected').textContent = money(expected);
    $('#finance-collected').textContent = money(collected);
    $('#finance-pending').textContent = money(Math.max(0, expected - collected));
    $('#finance-coverage').textContent = expected ? `${Math.round(collected / expected * 100)} %` : '0 %';
    $('#finance-sport').textContent = money(sport);
    $('#finance-meals').textContent = money(meals);
    $('#finance-sport-pending').textContent = money(Math.max(0, sport - sportPaid));
    $('#finance-meals-pending').textContent = money(Math.max(0, meals - (collected - sportPaid)));

    const cancelledCollected = payments
        .filter(payment =>
            cancelledIds.has(payment.registration_id)
            && payment.status === 'received'
        )
        .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);

    if ($('#finance-cancelled-collected')) {
        $('#finance-cancelled-collected').textContent = money(cancelledCollected);
    }

    const query = ($('#payment-search')?.value || '').trim().toLowerCase();
    const stateFilter = $('#payment-status-filter')?.value || '';
    const filtered = rows.filter(registration => {
        const pair = pairPlayers(registration.id);
        const haystack = [registration.registration_code, ...pair.map(player => player.full_name)].join(' ').toLowerCase();
        const state = paymentStatus(registration.id);
        return (!query || haystack.includes(query)) && (!stateFilter || state === stateFilter);
    });

    $('#payment-registration-list').innerHTML = filtered.length ? filtered.map(registration => {
        const pair = pairPlayers(registration.id);
        const finance = financeFor(registration.id);
        const p1 = pair.find(player => Number(player.player_number) === 1);
        const p2 = pair.find(player => Number(player.player_number) === 2);
        const sport1 = playerChargeStatus(registration.id, 'registration_player_1');
        const sport2 = playerChargeStatus(registration.id, 'registration_player_2');
        const meal1 = playerChargeStatus(registration.id, 'meal_player_1');
        const meal2 = playerChargeStatus(registration.id, 'meal_player_2');
        const guestCharge = ownCharges(registration.id).find(item => item.charge_type === 'meal_guests');
        const guestPaidQty = guestCharge ? chargePaidQuantity(guestCharge.id) : 0;
        const guestQty = Number(guestCharge?.quantity || 0);
        const guestPending = Math.max(0, guestQty - guestPaidQty);
        const personMarkup = (player, sportState, mealState) => {
            if (!player) return '';
            const sportLabel = sportState.exists
                ? (sportState.paid ? '<b class="mini-paid">Pagada</b>' : '<b class="mini-pending">Pendiente</b>')
                : '<b class="mini-unknown">Sin desglose</b>';
            const mealLabel = mealState.exists && mealState.quantity > 0
                ? `<span>Comida ${mealState.paid ? '<b class="mini-paid">Pagada</b>' : '<b class="mini-pending">Pendiente</b>'}</span>`
                : (mealState.exists ? '<span><b class="mini-unknown">Sin comida</b></span>' : '');
            return `<div class="person-payment"><strong>${esc(player.full_name)}</strong><span>Inscripción ${sportLabel}</span>${mealLabel}</div>`;
        };
        const people = personMarkup(p1, sport1, meal1) + personMarkup(p2, sport2, meal2);
        const mealSummary = guestQty
            ? `<span class="guest-payment">${guestPaidQty}/${guestQty} acompañantes pagados${guestPending ? ` · ${guestPending} pendientes` : ''}</span>`
            : '';
        return `<article class="payment-registration-card">
            <div class="payment-card-top">
                <div><span class="registration-code">${esc(registration.registration_code)}</span><h3>${esc(pair.map(player => player.full_name).join(' / ') || 'Pareja sin datos')}</h3><small>${esc(eventName(registration))} · ${esc(registration.category || 'Sin categoría')}</small></div>
                ${statusPill(paymentStatus(registration.id))}
            </div>
            <div class="payment-people">${people || '<span class="mini-unknown">Jugadores no disponibles</span>'}</div>
            ${mealSummary ? `<div class="guest-payment-row">${mealSummary}</div>` : ''}
            <div class="payment-card-bottom">
                <div class="payment-amounts"><span>Pagado <strong>${money(finance.collected)}</strong></span><span>Pendiente <strong class="${finance.pending > 0 ? 'amount-pending' : 'amount-paid'}">${money(finance.pending)}</strong></span></div>
                <button class="primary-button payment-manage-button" data-economic="${esc(registration.id)}" type="button">${finance.pending > 0 ? 'Gestionar pagos' : 'Ver detalle'}</button>
            </div>
        </article>`;
    }).join('') : '<div class="empty-cell">No hay inscripciones para estos filtros.</div>';

    document.querySelectorAll('[data-economic]').forEach(button => {
        button.addEventListener('click', () => openEconomic(button.dataset.economic));
    });

    const recent = payments.filter(payment => allEventIds.has(payment.registration_id)).slice(0, 20);
    $('#payment-history-rows').innerHTML = recent.length ? recent.map(payment => {
        const registration = registrations.find(item => item.id === payment.registration_id);
        const cancelledLabel = registration?.status === 'cancelled'
            ? '<small>Inscripción anulada</small>'
            : '';
        return `<tr>
            <td>${dateTime(payment.received_at)}</td>
            <td><strong>${esc(registration?.registration_code || '—')}</strong><small>${esc(pairPlayers(payment.registration_id).map(player => player.full_name).join(' / '))}</small>${cancelledLabel}</td>
            <td>${esc(methodLabels[payment.payment_method] || payment.payment_method)}</td>
            <td><strong>${money(payment.amount)}</strong></td>
            <td><span class="status-pill ${payment.status === 'voided' ? 'pending' : ''}">${payment.status === 'voided' ? 'Anulado' : 'Recibido'}</span></td>
        </tr>`;
    }).join('') : '<tr><td colspan="5" class="empty-cell">Todavía no hay cobros registrados.</td></tr>';
}

function openEdit(id) {
    const registration = registrations.find(item => item.id === id);

    if (!registration) return;

    $('#edit-form').elements.id.value = id;
    $('#edit-form').elements.category.value = registration.category;
    $('#edit-error').textContent = '';

    $('#edit-dialog').showModal();
}

$('#edit-form')?.addEventListener('submit', async event => {
    event.preventDefault();

    const form = event.currentTarget;
    const registration = registrations.find(item =>
        item.id === form.elements.id.value
    );

    if (!registration) return;

    const updates = {
        category: form.elements.category.value
    };

    const { error } = await supabase
        .from('registrations')
        .update(updates)
        .eq('id', registration.id);

    if (error) {
        $('#edit-error').textContent = error.message;
        return;
    }

    const {
        data: { user }
    } = await supabase.auth.getUser();

    const { error: auditError } = await supabase
        .from('audit_logs')
        .insert({
            actor_user_id: user.id,
            action: 'registration_category_updated',
            entity_type: 'registration',
            entity_id: registration.id,
            details: updates
        });

    if (auditError) {
        $('#edit-error').textContent =
            'La categoría se guardó, pero falló la auditoría: '
            + auditError.message;

        await load();
        return;
    }

    $('#edit-dialog').close();
    await load();
});

$('#close-dialog')?.addEventListener('click', () =>
    $('#edit-dialog').close()
);

function renderChargeDetail(registrationId) {
    const list = ownCharges(registrationId);
    const names = {
        registration_player_1: 'Inscripción deportiva · Jugador 1',
        registration_player_2: 'Inscripción deportiva · Jugador 2',
        meal_player_1: 'Comida · Jugador 1',
        meal_player_2: 'Comida · Jugador 2',
        meal_guests: 'Comida · Acompañantes'
    };

    $('#economic-charge-list').innerHTML = list.length ? list.map(charge => {
        const paid = chargePaidAmount(charge.id);
        const paidQty = chargePaidQuantity(charge.id);
        const remain = Math.max(0, Number(charge.total_amount) - paid);
        const state = Number(charge.quantity) === 0
            ? '<span class="payment-status paid">No solicitado</span>'
            : remain <= 0.009
                ? '<span class="payment-status paid">Pagado</span>'
                : paid > 0
                    ? '<span class="payment-status partial">Parcial</span>'
                    : '<span class="payment-status pending">Pendiente</span>';
        return `<div class="charge-row">
            <div class="charge-main"><strong>${esc(names[charge.charge_type] || charge.description)}</strong>
            <small>${Number(charge.quantity)} × ${money(charge.unit_price)} · ${paidQty}/${Number(charge.quantity)} unidades pagadas</small></div>
            <div class="charge-amounts"><strong>${money(charge.total_amount)}</strong><small>Falta ${money(remain)}</small>${state}</div>
        </div>`;
    }).join('') : '<p class="empty-cell">No hay conceptos económicos generados para esta inscripción.</p>';

    $('#payment-allocation-fields').innerHTML = list.map(charge => {
        const paidQty = chargePaidQuantity(charge.id);
        const remaining = Math.max(0, Number(charge.quantity) - paidQty);
        if (Number(charge.quantity) === 0) {
            return `<div class="allocation-row allocation-complete"><span><strong>${esc(names[charge.charge_type] || charge.description)}</strong></span><strong>No solicitado</strong></div>`;
        }
        if (!remaining) {
            return `<div class="allocation-row allocation-complete"><span><strong>${esc(names[charge.charge_type] || charge.description)}</strong></span><strong>Ya pagado</strong></div>`;
        }
        const isGuests = charge.charge_type === 'meal_guests';
        return `<label class="allocation-row allocation-select-row">
            <span><strong>${esc(names[charge.charge_type] || charge.description)}</strong>
            <small>${isGuests ? `${remaining} acompañante(s) pendientes · ${money(charge.unit_price)} cada uno` : `${money(charge.unit_price)} · marca cuando esté pagado`}</small></span>
            <span class="allocation-control">${isGuests
                ? `<input type="number" min="0" max="${remaining}" step="1" value="0" data-charge-id="${esc(charge.id)}" data-unit-price="${Number(charge.unit_price)}">`
                : `<input type="checkbox" value="0" data-charge-id="${esc(charge.id)}" data-unit-price="${Number(charge.unit_price)}" data-single="true">`}
            </span>
        </label>`;
    }).join('');

    document.querySelectorAll('[data-charge-id]').forEach(input => {
        input.addEventListener('change', () => {
            if (input.dataset.single === 'true') input.value = input.checked ? '1' : '0';
            updatePaymentTotal();
        });
        input.addEventListener('input', () => {
            if (input.dataset.single === 'true') return;
            const max = Number(input.max);
            if (input.value === '') input.value = '0';
            if (Number(input.value) < 0) input.value = '0';
            if (Number(input.value) > max) input.value = String(max);
            updatePaymentTotal();
        });
    });

    renderDetailHistory(registrationId);
    updatePaymentTotal();
}

function renderDetailHistory(registrationId) {
    const list = payments.filter(payment => payment.registration_id === registrationId);
    $('#economic-payment-history').innerHTML = list.length ? list.map(payment => {
        const assigned = allocations.filter(allocation => allocation.payment_id === payment.id).map(allocation => {
            const charge = charges.find(item => item.id === allocation.charge_id);
            return `${charge?.description || 'Concepto'} (${allocation.quantity})`;
        }).join(' · ');
        return `<div class="history-row"><div>
            <strong>${money(payment.amount)}</strong>
            <small>${dateTime(payment.received_at)} · ${esc(methodLabels[payment.payment_method] || payment.payment_method)}</small>
            <small>${esc(assigned || 'Sin desglose')}</small>
            ${payment.notes ? `<small>Nota: ${esc(payment.notes)}</small>` : ''}
        </div><span class="status-pill ${payment.status === 'voided' ? 'pending' : ''}">${payment.status === 'voided' ? 'Anulado' : 'Recibido'}</span></div>`;
    }).join('') : '<p class="empty-cell">No hay cobros registrados.</p>';
}

function updatePaymentTotal() {
    const total = [...document.querySelectorAll('[data-charge-id]')]
        .reduce((sum, input) =>
            sum
            + Number(input.value || 0)
            * Number(input.dataset.unitPrice || 0),
            0
        );

    $('#payment-calculated-total').textContent = money(total);
    $('#submit-payment').disabled = total <= 0;
}

function openEconomic(id) {
    const registration = registrations.find(item => item.id === id);
    if (!registration) return;
    activeEconomicRegistrationId = id;
    const finance = financeFor(id);
    const pair = pairPlayers(id);
    $('#economic-title').textContent = registration.registration_code;
    $('#economic-subtitle').textContent = `${pair.map(player => player.full_name).join(' / ')} · ${eventName(registration)}`;
    $('#detail-expected').textContent = money(finance.expected);
    $('#detail-collected').textContent = money(finance.collected);
    $('#detail-pending').textContent = money(finance.pending);
    $('#payment-form-error').textContent = '';
    $('#payment-form-success').textContent = '';
    $('#payment-method').value = 'cash';
    $('#payment-notes').value = '';
    renderChargeDetail(id);
    $('#economic-dialog').showModal();
}

$('#select-all-pending')?.addEventListener('click', () => {
    document.querySelectorAll('[data-charge-id]').forEach(input => {
        if (input.dataset.single === 'true') {
            input.checked = true;
            input.value = '1';
        } else {
            input.value = input.max;
        }
    });
    updatePaymentTotal();
});

$('#economic-form')?.addEventListener('submit', async event => {
    event.preventDefault();

    const id = activeEconomicRegistrationId;

    if (!id) return;

    const errorNode = $('#payment-form-error');
    const successNode = $('#payment-form-success');
    const button = $('#submit-payment');

    errorNode.textContent = '';
    successNode.textContent = '';

    const selected = [...document.querySelectorAll('[data-charge-id]')]
        .map(input => ({
            charge_id: input.dataset.chargeId,
            quantity: Number(input.value || 0)
        }))
        .filter(item => item.quantity > 0);

    if (!selected.length) {
        errorNode.textContent =
            'Selecciona al menos una unidad pendiente.';
        return;
    }

    button.disabled = true;
    button.textContent = 'REGISTRANDO…';

    try {
        const { error } = await supabase.rpc('record_payment', {
            p_registration_id: id,
            p_payment_method: $('#payment-method').value,
            p_payer_type: 'pair',
            p_allocations: selected,
            p_payer_player_id: null,
            p_payer_label: null,
            p_notes: $('#payment-notes').value.trim() || null
        });

        if (error) throw error;

        successNode.textContent = 'Cobro registrado correctamente.';

        await load();

        const current = registrations.find(registration =>
            registration.id === id
        );

        if (current) {
            const finance = financeFor(id);

            $('#detail-expected').textContent = money(finance.expected);
            $('#detail-collected').textContent = money(finance.collected);
            $('#detail-pending').textContent = money(finance.pending);

            renderChargeDetail(id);
        } else {
            $('#economic-dialog').close();
            activeEconomicRegistrationId = null;
        }
    } catch (error) {
        errorNode.textContent =
            error?.message || 'No se pudo registrar el cobro.';
    } finally {
        button.textContent = 'REGISTRAR COBRO';
        updatePaymentTotal();
    }
});

$('#close-economic-dialog')?.addEventListener('click', () => {
    activeEconomicRegistrationId = null;
    $('#economic-dialog').close();
});

$('#event-filter')?.addEventListener('change', render);
$('#search-input')?.addEventListener('input', renderRegistrations);
$('#category-filter')?.addEventListener('change', renderRegistrations);
$('#registration-status-filter')?.addEventListener('change', renderRegistrations);
$('#payment-search')?.addEventListener('input', renderFinance);
$('#payment-status-filter')?.addEventListener('change', renderFinance);
$('#refresh-admin')?.addEventListener('click', load);

$('#logout-button')?.addEventListener('click', async () => {
    await supabase?.auth.signOut();
    location.href = 'login.html';
});

function csvSafe(value) {
    const text = String(value ?? '');

    return /^[\s]*[=+\-@]/.test(text)
        ? `'${text}`
        : text;
}

function downloadCsv(filename, rows) {
    const csv = '\ufeff' + rows
        .map(row =>
            row.map(value =>
                `"${csvSafe(value).replace(/"/g, '""')}"`
            ).join(';')
        )
        .join('\r\n');

    const url = URL.createObjectURL(
        new Blob([csv], { type: 'text/csv;charset=utf-8' })
    );

    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();

    URL.revokeObjectURL(url);
}

$('#export-csv')?.addEventListener('click', () =>
    downloadCsv('inscripciones-spc.csv', [
        [
            'ID',
            'Evento',
            'Pareja',
            'Categoría',
            'Jugadores comida',
            'Acompañantes',
            'Estado'
        ],
        ...visibleRegs().map(registration => [
            registration.registration_code,
            eventName(registration),
            pairPlayers(registration.id)
                .map(player => player.full_name)
                .join(' / '),
            registration.category,
            registration.meal_players,
            registration.meal_guests,
            registration.status
        ])
    ])
);

$('#export-meals')?.addEventListener('click', () =>
    downloadCsv('comidas-spc.csv', [
        [
            'ID',
            'Pareja',
            'Jugadores',
            'Acompañantes',
            'Total comensales'
        ],
        ...visibleRegs()
            .filter(registration =>
                Number(registration.meal_players || 0)
                + Number(registration.meal_guests || 0) > 0
            )
            .map(registration => [
                registration.registration_code,
                pairPlayers(registration.id)
                    .map(player => player.full_name)
                    .join(' / '),
                registration.meal_players,
                registration.meal_guests,
                Number(registration.meal_players || 0)
                + Number(registration.meal_guests || 0)
            ])
    ])
);

init();