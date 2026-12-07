const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

const { backend } = require('./support/apps-script.cjs');
const requestId = '00000000-0000-4000-8000-000000000001';
const answer = () => ({ invite: 'elie-chicha', requestId, nom: 'Faux nom', events: { houppa: { presence: 'oui', adultes: 2, enfants: 1 }, mairie: { presence: 'oui', adultes: 6, enfants: 5 } }, message: '=FORMULE()' });

test('lookup reads sheet flags, accepts case and refuses unknown IDs', () => {
    const api = backend();
    assert.equal(api.get({ id: ' ELIE-CHICHA ' }).houppa, true);
    assert.equal(api.get({ id: 'elie-chicha' }).shabbat, false);
    assert.equal(api.get({ id: 'inconnu' }).error, 'not_found');
});
test('canonical name, permissions, literal text and receipt, without duplicate writes', () => {
    const api = backend();
    assert.equal(api.get({ action: 'status', id: 'elie-chicha', requestId }).saved, false);
    assert.equal(api.post(answer()).saved, true);
    assert.equal(api.post(answer()).saved, true);
    const rows = api.tables['Réponses'];
    assert.equal(rows.length, 2);
    assert.equal(rows[1][1], "'=Nom");
    assert.equal(rows[1][2], 'Masqué');
    assert.equal(rows[1][3], 'Houppa : Oui (3 personne(s))');
    assert.equal(rows[1][4], 'Masqué');
    assert.equal(rows[1][5], "'=FORMULE()");
    assert.equal(api.get({ action: 'status', id: 'elie-chicha', requestId }).saved, true);
    assert.equal(api.get({ action: 'status', id: 'sans-evenement', requestId }).saved, false);
    assert.equal(api.locks(), 0);
});
test('existing responses preserved and tracking columns added', () => {
    const api = backend({ existing: true });
    const original = [...api.tables['Réponses'][1]];
    assert.equal(api.post(answer()).ok, true);
    assert.deepEqual(api.tables['Réponses'][1], original);
    assert.equal(api.tables['Réponses'][0][6], 'ID invité');
    assert.equal(api.tables['Réponses'].length, 3);
});
test('invalid counts, absent invites, malformed payload and missing answers cannot write', () => {
    for (const payload of [null, {}, { ...answer(), invite: 'inconnu' }, { ...answer(), invite: 'sans-evenement' }, { ...answer(), events: {} }, { ...answer(), events: { houppa: { presence: 'oui', adultes: 0, enfants: 0 } } }, { ...answer(), message: 'x'.repeat(2001) }]) {
        const api = backend();
        assert.equal(api.post(payload).ok, false);
        assert.equal(api.tables['Réponses'], undefined);
        assert.equal(api.locks(), 0);
    }
});
test('safe callbacks only; GET never writes', () => {
    const api = backend();
    assert.match(api.rawGet({ id: 'elie-chicha', callback: 'wedding_123' }), /^wedding_123\(/);
    assert.doesNotMatch(api.rawGet({ id: 'elie-chicha', callback: 'alert(1)//' }), /alert/);
    assert.equal(api.tables['Réponses'], undefined);
});
test('header errors do not overwrite existing columns; locks released on failure', () => {
    const api = backend({ existing: true });
    api.tables['Réponses'][0][6] = 'Autre donnée';
    assert.equal(api.post(answer()).error, 'occupied_tracking_columns');
    assert.equal(api.tables['Réponses'].length, 2);
    assert.equal(api.locks(), 0);
});
test('absent answer records zero attendance without requiring counts', () => {
    const api = backend();
    const payload = answer();
    payload.events.houppa = { presence: 'non' };
    assert.equal(api.post(payload).ok, true);
    assert.equal(api.tables['Réponses'][1][3], 'Houppa : Non');
});

test('family capacity is enforced by server for adults and children', () => {
    for (const [adults, children] of [[4,0],[2,2],[1,-1],[1.5,0]]) {
        const api = backend();
        const payload = answer();
        payload.events.houppa = { presence:'oui', adultes:adults, enfants:children };
        assert.equal(api.post(payload).error, 'invalid_counts');
        assert.equal(api.tables['Réponses'], undefined);
    }
    const api = backend();
    api.tables['Invités'][1][6] = 0;
    assert.equal(api.post(answer()).error, 'invalid_counts');
});
test('missing or invalid capacities fail closed', () => {
    const api = backend();
    api.tables['Invités'][1][5] = '';
    assert.equal(api.get({id:'elie-chicha'}).error, 'invalid_guest_limits');
    assert.equal(api.post(answer()).ok, false);
});
const create = () => ({ action:'create', family:'dahan', id:requestId, adminKey:'a'.repeat(40), nom:'Famille Cohen', mairie:false, houppa:true, shabbat:false, maxAdultes:2, maxEnfants:0 });
test('admin creation requires the secret and returns a reusable guest with limits', () => {
    const api = backend();
    assert.equal(api.post({...create(),adminKey:'wrong'}).error, 'unauthorized');
    assert.equal(api.tables['Invités'].length,3);
    assert.equal(api.post(create()).ok,true);
    assert.equal(api.post(create()).ok,true);
    assert.equal(api.tables['Invités'].length,4);
    const guest = api.get({id:requestId});
    assert.equal(guest.nom,'Famille Cohen');
    assert.equal(guest.maxAdultes,2);
    assert.equal(guest.maxEnfants,0);
    assert.equal(guest.houppa,true);
    assert.equal(guest.mairie,false);
    assert.equal(api.locks(),0);
});
test('admin adds capacity headers without overwriting existing columns', () => {
    const api = backend();
    api.tables['Invités'].forEach(row=>row.splice(5));
    assert.equal(api.post(create()).ok,true);
    assert.equal(api.get({id:requestId}).maxAdultes,2);
    assert.equal(api.tables['Invités'][0][5],'Max personnes');
});
test('invalid admin event selection and limits do not create a guest', () => {
    for (const patch of [{maxAdultes:0},{maxEnfants:-1},{houppa:false},{nom:''}]) {
        const api = backend();
        assert.equal(api.post({...create(),...patch}).ok,false);
        assert.equal(api.tables['Invités'].length,3);
    }
});

const auth = family => ({action:'dashboard', family, adminKey:(family==='dahan'?'a':'b').repeat(40)});
test('different keys cannot read or create on the other family side', () => {
    const api=backend();
    assert.equal(api.post({...auth('chiche'),adminKey:'a'.repeat(40)}).error,'unauthorized');
    assert.equal(api.post({...create(),family:'chiche'}).error,'unauthorized');
    assert.equal(api.post(auth('dahan')).guests.length,1);
    assert.equal(api.post(auth('chiche')).guests.length,1);
    assert.equal(api.get({id:'elie-chicha'}).family,undefined);
    assert.equal(api.get({action:'dashboard',family:'dahan',adminKey:'a'.repeat(40)}).ok,false);
});
test('latest reply only counts, absences and pending separated per family and event', () => {
    const api=backend();
    assert.equal(api.post(answer()).ok,true);
    const newer=answer();newer.requestId='00000000-0000-4000-8000-000000000002';
    newer.events.houppa={presence:'oui',adultes:1,enfants:0};
    // Historique déjà présent avant le verrouillage : il reste intact et comptabilisé.
    const historic=api.tables['Réponses'][1].slice();historic[0]=new Date(Date.now()+1000);historic[3]='Houppa : Oui (1 personne(s))';historic[7]=newer.requestId;api.tables['Réponses'].push(historic);
    let report=api.post(auth('dahan'));
    assert.equal(report.totals.houppa.people,1);
    assert.equal(report.totals.houppa.invited,3);
    assert.equal(report.totals.houppa.pending,0);
    assert.equal(api.post(auth('chiche')).totals.houppa.people,0);
    const absent=answer();absent.requestId='00000000-0000-4000-8000-000000000003';absent.events.houppa={presence:'non'};
    const declined=api.tables['Réponses'][2].slice();declined[0]=new Date(Date.now()+2000);declined[3]='Houppa : Non';declined[7]=absent.requestId;api.tables['Réponses'].push(declined);
    report=api.post(auth('dahan'));
    assert.equal(report.totals.houppa.people,0);
    assert.equal(report.totals.houppa.declined,1);
});
test('new invitation belongs only to authorized family and guest lookup omits accounting', () => {
    const api=backend();api.post(create());
    assert.equal(api.post(auth('dahan')).guests.length,2);
    assert.equal(api.post(auth('chiche')).guests.length,1);
    assert.equal(api.get({id:requestId}).family,undefined);
    assert.equal(api.get({id:requestId}).famille,undefined);
    assert.equal(api.post({...create(),family:'chiche',adminKey:'b'.repeat(40)}).error,'forbidden');
});
test('missing family column cannot silently produce a partial report', () => {
    const api=backend();api.tables['Invités'][0].pop();
    assert.equal(api.post(auth('dahan')).error,'missing_family_column');
});
test('legacy responses warned about rather than guessed from names', () => {
    const api=backend({existing:true});const report=api.post(auth('dahan'));
    assert.equal(report.legacyResponses,true);
    assert.equal(report.totals.houppa.pending,1);
    assert.equal(report.totals.houppa.people,0);
});
test('private POST reply targets approved origin, escapes script markup and includes no key', () => {
    const api=backend();
    api.tables['Invités'][1][1]='</script><script>alert(1)</script>';
    const response=api.rawPostForm({...auth('dahan'),rpcId:requestId,replyOrigin:'http://127.0.0.1:8765'});
    assert.match(response,/window.top.postMessage/);
    assert.ok(response.includes('http://127.0.0.1:8765'));
    assert.equal(response.includes('</script><script>alert'),false);
    assert.equal(response.includes('a'.repeat(40)),false);
    const refused=JSON.parse(api.rawPostForm({...auth('dahan'),rpcId:requestId,replyOrigin:'https://evil.example'}));
    assert.equal(refused.error,'invalid_origin');
});

test('sorted response rows still use the latest timestamp', () => {
    const api=backend();api.post(answer());
    const historic=api.tables['Réponses'][1].slice();historic[3]='Houppa : Non';historic[7]='00000000-0000-4000-8000-000000000004';api.tables['Réponses'].push(historic);
    api.tables['Réponses'][1][0]=new Date('2026-10-14T10:00:00Z');
    api.tables['Réponses'][2][0]=new Date('2026-10-15T10:00:00Z');
    const rows=api.tables['Réponses'];[rows[1],rows[2]]=[rows[2],rows[1]];
    assert.equal(api.post(auth('dahan')).totals.houppa.people,0);
    assert.equal(api.post(auth('dahan')).totals.houppa.declined,1);
});

test('setup creates two long private links automatically and preserves them on rerun', () => {
    const api=backend({properties:{}});
    const html=api.showLinks();
    const dahan=api.properties.ADMIN_KEY_DAHAN,chiche=api.properties.ADMIN_KEY_CHICHE;
    assert.match(dahan,/^[a-f0-9]{64}$/);assert.match(chiche,/^[a-f0-9]{64}$/);assert.notEqual(dahan,chiche);
    assert.ok(html.includes('/admindahan/#acces='+dahan));assert.ok(html.includes('/adminchiche/#acces='+chiche));
    assert.equal(JSON.stringify(api.tables).includes(dahan),false);assert.equal(JSON.stringify(api.tables).includes(chiche),false);
    assert.equal(api.showLinks(),html);assert.equal(api.locks(),0);
    assert.equal(api.post({action:'dashboard',family:'dahan',adminKey:dahan}).ok,true);
    assert.equal(api.post({action:'dashboard',family:'chiche',adminKey:dahan}).error,'unauthorized');
});
test('setup adds missing columns without replacing existing guests or guessing their side', () => {
    const api=backend({properties:{}});
    api.tables['Invités'].forEach(row=>row.splice(5));
    const before=api.tables['Invités'][1].slice();api.showLinks();
    assert.deepEqual(api.tables['Invités'][1],before);
    assert.equal(api.tables['Invités'][0][6],'Famille');
    assert.equal(api.post({action:'dashboard',family:'dahan',adminKey:api.properties.ADMIN_KEY_DAHAN}).guests.length,0);
});

test('single number of people is stored and enforced without categories', () => {
    const api=backend();
    const payload={...create(),maxPersonnes:2};delete payload.maxAdultes;delete payload.maxEnfants;
    assert.equal(api.post(payload).ok,true);
    assert.equal(api.get({id:requestId}).maxPersonnes,2);
    const reply={invite:requestId,requestId:'00000000-0000-4000-8000-000000000099',events:{houppa:{presence:'oui',personnes:2}},message:''};
    assert.equal(api.post({...reply,events:{houppa:{presence:'oui',personnes:3}}}).error,'invalid_counts');
    assert.equal(api.post({...reply,events:{houppa:{presence:'oui',personnes:0}}}).error,'invalid_counts');
    assert.equal(api.post(reply).ok,true);
    assert.equal(api.tables['Réponses'][1][3],'Houppa : Oui (2 personne(s))');
    assert.equal(api.post(auth('dahan')).totals.houppa.people,2);
});
test('historical adults and children are summed for both invitations and replies', () => {
    const api=backend();
    assert.equal(api.get({id:'elie-chicha'}).maxPersonnes,3);
    api.tables['Réponses']=[['Date','Nom','Mairie','Houppa','Shabbat','Message','ID invité','ID envoi'],
       [new Date(),'Nom','Masqué','Houppa & Soirée : Oui (2 adulte(s), 1 enfant(s))','Masqué','','elie-chicha',requestId]];
    assert.equal(api.post(auth('dahan')).totals.houppa.invited,3);
    assert.equal(api.post(auth('dahan')).totals.houppa.people,3);
});

test('houppa and soiree keep independent permissions, replies and totals without shifting historical columns', () => {
    const api=backend({existing:true});
    const create={action:'create',family:'dahan',adminKey:'a'.repeat(40),id:requestId,nom:'Famille Test',mairie:false,houppa:true,soiree:true,shabbat:false,maxPersonnes:3};
    assert.equal(api.post(create).ok,true);
    const payload={invite:requestId,requestId:'00000000-0000-4000-8000-000000000081',events:{houppa:{presence:'oui',personnes:1},soiree:{presence:'oui',personnes:3}},message:'Message conservé'};
    assert.equal(api.post(payload).ok,true);
    const row=api.tables['Réponses'].at(-1), headers=api.tables['Réponses'][0];
    assert.equal(row[3],'Houppa : Oui (1 personne(s))');
    assert.equal(row[5],'Message conservé');assert.equal(row[6],requestId);
    assert.equal(row[headers.indexOf('Soirée')],'Soirée : Oui (3 personne(s))');
    const dashboard=api.post({action:'dashboard',family:'dahan',adminKey:'a'.repeat(40)});
    assert.equal(dashboard.totals.houppa.people,1);assert.equal(dashboard.totals.soiree.people,3);
    assert.equal(api.post({...payload,requestId:'00000000-0000-4000-8000-000000000082',events:{...payload.events,soiree:{presence:'oui',personnes:4}}}).error,'invalid_counts');
});
test('soiree-only invitation hides houppa and ignores forged houppa attendance',()=>{
    const api=backend();
    const create={action:'create',family:'chiche',adminKey:'b'.repeat(40),id:requestId,nom:'Soirée uniquement',mairie:false,houppa:false,soiree:true,shabbat:false,maxPersonnes:2};
    assert.equal(api.post(create).ok,true);
    const guest=api.get({id:requestId});assert.equal(guest.houppa,false);assert.equal(guest.soiree,true);
    assert.equal(api.post({invite:requestId,requestId:'00000000-0000-4000-8000-000000000083',events:{houppa:{presence:'oui',personnes:99},soiree:{presence:'non'}},message:''}).ok,true);
    assert.equal(api.tables['Réponses'].at(-1)[3],'Masqué');
});

test('deletion is family-scoped, recoverable, idempotent and invalidates links and RSVP',()=>{
 const api=backend(),p={action:'delete',family:'dahan',adminKey:'a'.repeat(40),id:'elie-chicha'};
 assert.equal(api.post({...p,family:'chiche',adminKey:'b'.repeat(40)}).error,'forbidden');
 assert.equal(api.post(p).ok,true);assert.equal(api.post(p).ok,true);
 assert.equal(api.tables['Invités'].length,3);
 assert.equal(api.get({id:p.id}).error,'not_found');assert.equal(api.post(answer()).error,'not_found');
 const dashboard=api.post({action:'dashboard',family:'dahan',adminKey:p.adminKey});
 assert.equal(dashboard.guests.length,0);assert.equal(dashboard.totals.houppa.invited,0);
});
test('deletion refuses any answer including decline, partial and legacy names',()=>{
 for(const variant of ['decline','partial','legacy']){
  const api=backend();
  if(variant==='decline') assert.equal(api.post({...answer(),events:{houppa:{presence:'non'},soiree:{presence:'non'}}}).ok,true);
  else api.tables['Réponses']=[['Date','Nom','Mairie','Houppa','Shabbat','Message','ID invité','ID envoi'],[new Date(),'=Nom','','','','',variant==='legacy'?'':'elie-chicha','']];
  assert.equal(api.post({action:'delete',family:'dahan',adminKey:'a'.repeat(40),id:'elie-chicha'}).error,'already_answered');
  assert.equal(api.get({id:'elie-chicha'}).houppa,true);
 }
});


test('one response per invitation: repeat receipt succeeds but a different request cannot change any data',()=>{
 const api=backend();assert.equal(api.post(answer()).ok,true);
 const before=JSON.stringify(api.tables);
 const another={...answer(),requestId:'00000000-0000-4000-8000-000000000098',events:{houppa:{presence:'non'},soiree:{presence:'non'}}};
 assert.equal(api.post(another).error,'already_answered');assert.equal(JSON.stringify(api.tables),before);
 assert.equal(api.post(answer()).saved,true);assert.equal(JSON.stringify(api.tables),before);
 const guest=api.get({id:'elie-chicha'});assert.equal(guest.responded,true);assert.equal(guest.response.events.houppa.personnes,3);
 const status=api.get({action:'status',id:'elie-chicha',requestId:another.requestId});assert.equal(status.saved,false);assert.equal(status.answered,true);
});
test('existing tracked and legacy responses lock the invitation without changing history',()=>{
 for(const legacy of [false,true]){
  const api=backend();api.tables['Réponses']=[['Date','Nom','Mairie','Houppa','Shabbat','Message','ID invité','ID envoi'],[new Date('2026-10-01'),'=Nom','Masqué','Houppa : Oui (2 personne(s))','Masqué','ancien message',legacy?'':'elie-chicha','old-request']];
  const before=JSON.stringify(api.tables);
  assert.equal(api.get({id:'elie-chicha'}).response.events.houppa.personnes,2);
  assert.equal(api.post(answer()).error,'already_answered');assert.equal(JSON.stringify(api.tables),before);
 }
});
