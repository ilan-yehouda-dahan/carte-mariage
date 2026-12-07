/* Les autorisations proviennent de l’onglet Invités et sont revérifiées au POST. */
(function () {
    'use strict';
    var eventNames = ['mairie', 'houppa', 'shabbat', 'soiree'];
    var status = document.getElementById('invitation-status');
    window.lockInvitationResponse = function (message) {
        if (window.currentInvitation) window.currentInvitation.responded = true;
        var form = document.getElementById('rsvp-form');
        form.hidden = true;
        form.querySelectorAll('input,select,textarea,button').forEach(function(input) { input.disabled = true; });
        var feedback = document.getElementById('confirm-msg');
        feedback.textContent = message || 'Votre réponse est déjà enregistrée. Pour toute modification, contactez Eden et Ilan.';
        feedback.classList.add('show');
        var labels = {mairie:'Mairie & after-mairie',houppa:'Houppa',soiree:'Soirée',shabbat:'Chabbat'};
        var recap = document.getElementById('recap-events'); recap.replaceChildren();
        var invitation = window.currentInvitation;
        if (invitation) Object.keys(labels).forEach(function(name) {
            if (!invitation.events[name]) return;
            var answer = invitation.response && invitation.response.events && invitation.response.events[name];
            var row = document.createElement('div'); row.className = 'recap-event';
            var title = document.createElement('dt'); title.textContent = labels[name];
            var value = document.createElement('dd');
            value.textContent = !answer ? 'Réponse enregistrée' : answer.presence === 'non' ? 'Absent(e)' : answer.personnes + (answer.personnes === 1 ? ' personne' : ' personnes');
            row.append(title,value); recap.appendChild(row);
        });
        document.getElementById('response-recap').hidden = false;
    };
    var params = new URLSearchParams(window.location.search);
    var inviteId = (params.get('invite') || params.get('id') || '').trim().toLowerCase();

    function presentationName(value) {
        return value.trim().replace(/(^|[\s’'\-])(\p{L})/gu, function (_, separator, letter) {
            return separator + letter.toLocaleUpperCase('fr');
        });
    }

    // Le nom dans le lien sert uniquement à l’affichage, jamais aux autorisations.
    var displayName = (params.get('nom') || '').trim().slice(0, 200);
    if (inviteId && displayName) {
        document.getElementById('envelope-recipient').textContent = presentationName(displayName);
        document.getElementById('envelope-addressee').hidden = false;
    }

    function unavailable(message) {
        document.getElementById('envelope-addressee').hidden = true;
        window.currentInvitation = null;
        document.body.classList.remove('invitation-ready');
        status.hidden = false;
        status.textContent = message;
    }

    if (!inviteId) {
        unavailable('Pour découvrir votre programme et répondre, ouvrez le lien personnel envoyé par Eden et Ilan.');
        return;
    }

    window.sheetApi.guest(inviteId)
        .then(function (guest) {
            if (guest && guest.soiree === undefined) guest.soiree = guest.houppa;
            var capacity = guest && (guest.maxPersonnes === undefined ? guest.maxAdultes + guest.maxEnfants : guest.maxPersonnes);
            if (!guest || typeof guest.nom !== 'string' || !guest.nom.trim() ||
                !eventNames.every(function (name) { return typeof guest[name] === 'boolean'; }) ||
                !Number.isInteger(capacity) || capacity < 1 || capacity > 100) {
                throw new Error('Invitation mal configurée');
            }
            if (window.localPreview) {
                document.getElementById('local-preview-notice').hidden = false;
                var submit = document.querySelector('.submit-btn');
                submit.disabled = true;
                submit.textContent = 'Aperçu — aucun envoi';
            }
            var events = {};
            eventNames.forEach(function (name) {
                var allowed = guest[name] === true;
                events[name] = allowed;
                var select = document.getElementById(name + '-personnes');
                select.replaceChildren();
                for (var count = 1; count <= capacity; count++) select.add(new Option(String(count), String(count)));
                if (name !== 'soiree') document.getElementById(name).hidden = !allowed;
                var responseSection = document.getElementById('rsvp-' + name);
                responseSection.hidden = !allowed;
                responseSection.querySelectorAll('input, select').forEach(function (input) {
                    input.disabled = !allowed;
                });
                var nav = document.querySelector('.nav-item[data-target="' + name + '"]');
                if (nav) nav.hidden = !allowed;
            });
            document.getElementById('houppa').hidden = !(events.houppa || events.soiree);
            document.querySelector('.nav-item[data-target="houppa"]').hidden = !(events.houppa || events.soiree);
            document.querySelector('.nav-item[data-target="houppa"] span').textContent = events.houppa ? 'Houppa' : 'Soirée';
            document.getElementById('houppa-details').hidden = !events.houppa;
            document.querySelector('.fp-tsniout').hidden = !events.houppa;
            document.getElementById('soiree-details').hidden = !events.soiree;
            document.getElementById('houppa-calendar').hidden = !events.houppa;
            document.getElementById('soiree-calendar-wrap').hidden = !events.soiree;
            document.getElementById('wedding-title').textContent = events.houppa && events.soiree ? 'Houppa & soirée' : events.houppa ? 'Houppa' : 'Soirée';
            document.getElementById('chabbat-hotel').hidden = !events.shabbat;
            var hasEvents = eventNames.some(function (name) { return events[name]; });
            document.getElementById('programme').hidden = !hasEvents;
            document.getElementById('reponse').hidden = !hasEvents;
            document.querySelector('.cover-enter').hidden = !hasEvents;
            document.getElementById('nom').value = guest.nom;
            document.getElementById('nom').readOnly = true;
            [
                ['envelope-recipient', presentationName(guest.nom)],
                ['card-recipient', 'Pour ' + presentationName(guest.nom)],
                ['cover-recipient', presentationName(guest.nom) + ',']
            ].forEach(function (entry) {
                var recipient = document.getElementById(entry[0]);
                recipient.textContent = entry[1];
                recipient.hidden = false;
            });
            document.getElementById('envelope-addressee').hidden = false;
            window.currentInvitation = { id: inviteId, events: events, responded: guest.responded === true, response: guest.response || null };
            if (guest.responded === true) window.lockInvitationResponse();
            status.hidden = hasEvents;
            if (!hasEvents) status.textContent = 'Bonjour ' + guest.nom + '. Aucun événement n’est associé à votre invitation pour le moment. Contactez Eden ou Ilan.';
            document.body.classList.add('invitation-ready');
            if (typeof window.initDockPosition === 'function') window.initDockPosition();
        })
        .catch(function (error) {
            if (error.message === 'not_found') {
                unavailable('Ce lien d’invitation est inconnu. Contactez Eden ou Ilan pour recevoir votre lien personnel.');
                return;
            }
            unavailable('Votre invitation ne peut pas être chargée. Actualisez la page ou contactez Eden ou Ilan si le problème persiste.');
        });
})();
