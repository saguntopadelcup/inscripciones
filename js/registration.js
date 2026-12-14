
const EVENT_DATE = '2027-01-23';

function calculateAge(birthDate, referenceDate) {
    const birth = new Date(`${birthDate}T00:00:00`);
    const reference = new Date(`${referenceDate}T00:00:00`);

    let age = reference.getFullYear() - birth.getFullYear();

    const birthdayHasPassed =
        reference.getMonth() > birth.getMonth() ||
        (
            reference.getMonth() === birth.getMonth() &&
            reference.getDate() >= birth.getDate()
        );

    if (!birthdayHasPassed) age--;

    return age;
}

function updateGuardianVisibility(playerNumber) {
    const form = document.querySelector('#registration-form');
    const birthDate = form.elements[
        `player${playerNumber}_birth_date`
    ].value;

    const guardian = document.querySelector(
        `#player${playerNumber}-guardian`
    );

    const isMinor = birthDate &&
        calculateAge(birthDate, EVENT_DATE) < 18;

    guardian.hidden = !isMinor;

    guardian.querySelectorAll('input').forEach(input => {
        input.required = isMinor &&
            input.name !== `player${playerNumber}_guardian_image_consent`;
    });
}

document.addEventListener('DOMContentLoaded', () => {
    [1, 2].forEach(number => {
        const input = document.querySelector(
            `[name="player${number}_birth_date"]`
        );

        input.addEventListener('change', () => {
            updateGuardianVisibility(number);
        });
    });
});
