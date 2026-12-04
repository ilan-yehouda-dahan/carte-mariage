(function () {
    'use strict';
    var button = document.getElementById('hotel-promo-copy');
    var status = document.getElementById('hotel-copy-status');
    button.addEventListener('click', async function () {
        try {
            await navigator.clipboard.writeText('EDEN&ILAN');
            status.textContent = 'Code copié ! Pensez à le renseigner lors de votre réservation.';
        } catch (_) {
            status.textContent = 'Copiez ce code pour votre réservation : EDEN&ILAN';
        }
    });
})();
