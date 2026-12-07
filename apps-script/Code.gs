// Copier ce fichier dans le projet Apps Script lié au Google Sheets.
var SPREADSHEET_ID = '1rpb6pRC_cQ3_3dYrnFl5WKfFRMgX2KYeFcqdhgQYJxE';
var EVENTS = ['mairie', 'houppa', 'shabbat', 'soiree'];
var RESPONSE_HEADERS = ['Date', 'Nom', 'Mairie', 'Houppa', 'Shabbat', 'Message', 'ID invité', 'ID envoi', 'Soirée'];

function spreadsheet_() {
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function normalize_(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

function guest_(id, sourceRows) {
  if (!id || id.length > 200) throw new Error('invalid_id');
  var sheet = spreadsheet_().getSheetByName('Invités');
  if (!sheet) throw new Error('missing_guests_sheet');
  var rows = sourceRows || sheet.getDataRange().getValues();
  var headers = rows[0].map(normalize_);
  var columns = ['id', 'nom', 'mairie', 'houppa', 'shabbat'].map(function (name) {
    var index = headers.indexOf(name);
    if (index < 0) throw new Error('invalid_guests_headers');
    return index;
  });
  var matches = rows.slice(1).filter(function (row) { return normalize_(row[columns[0]]) === id; });
  if (!matches.length) throw new Error('not_found');
  if (matches.length > 1) throw new Error('duplicate_guest_id');
  var row = matches[0];
  if (normalize_(row[headers.indexOf('supprimée')]) === 'oui') throw new Error('not_found');
  var guest = { id: id, nom: String(row[columns[1]] || '').trim() };
  if (!guest.nom) throw new Error('missing_guest_name');
  EVENTS.forEach(function (name, index) {
    var col = headers.indexOf(name === 'soiree' ? 'soirée' : name);
    var raw = col < 0 ? '' : row[col];
    // Ancienne invitation groupée : conserver ses deux accès.
    if (name === 'soiree' && (raw === '' || raw == null)) { guest.soiree = guest.houppa; return; }
    var value = normalize_(raw);
    if (['oui', 'non', 'true', 'false', ''].indexOf(value) < 0) throw new Error('invalid_guest_permission');
    guest[name] = value === 'oui' || value === 'true';
  });
  var capacityColumn = headers.indexOf('max personnes');
  var capacity = capacityColumn < 0 ? '' : row[capacityColumn];
  if (capacity !== '' && capacity != null) {
    guest.maxPersonnes = Number(capacity);
    if (!Number.isInteger(guest.maxPersonnes) || guest.maxPersonnes < 1 || guest.maxPersonnes > 100) throw new Error('invalid_guest_limits');
  } else {
    var limits = ['max adultes', 'max enfants'].map(function (name, index) {
      var col = headers.indexOf(name); var raw = col < 0 ? '' : row[col]; var value = Number(raw);
      if (raw === '' || raw == null || !Number.isInteger(value) || value < (index === 0 ? 1 : 0) || value > 50) throw new Error('invalid_guest_limits');
      return value;
    });
    guest.maxPersonnes = limits[0] + limits[1];
  }
  // Compatibilité avec les anciennes cartes pendant la mise à jour du site.
  guest.maxAdultes = guest.maxPersonnes;
  guest.maxEnfants = 0;
  return guest;
}

function output_(data, callback) {
  var json = JSON.stringify(data).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  if (callback && /^wedding_[a-zA-Z0-9_]+$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json).setMimeType(ContentService.MimeType.JSON);
}

function validRequest_(value) {
  return typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value);
}

function receipt_(sheet, id, requestId) {
  if (!sheet || sheet.getLastRow() < 2 || sheet.getLastColumn() < 8) return false;
  var headers = sheet.getRange(1, 7, 1, 2).getValues()[0];
  if (headers[0] !== RESPONSE_HEADERS[6] || headers[1] !== RESPONSE_HEADERS[7]) return false;
  return sheet.getRange(2, 7, sheet.getLastRow() - 1, 2).getValues().some(function (row) {
    return String(row[0]) === id && String(row[1]) === requestId;
  });
}

// Lecture seulement : ne modifier ni les réponses existantes ni leur historique.
function hasAnswered_(sheet, id, name) {
  if (!sheet || sheet.getLastRow() < 2) return false;
  var rows = sheet.getDataRange().getValues(), headers = rows[0];
  var idCol = headers.indexOf('ID invité'), nameCol = headers.indexOf('Nom');
  if (nameCol < 0) throw new Error('invalid_response_headers');
  function canonical(value) { return normalize_(value).replace(/^'/, ''); }
  return rows.slice(1).some(function(row) {
    var responseId = idCol < 0 ? '' : normalize_(row[idCol]);
    return responseId ? responseId === id : canonical(row[nameCol]) === canonical(name);
  });
}

function savedResponse_(sheet, guest) {
  if (!sheet || sheet.getLastRow() < 2) return null;
  var rows = sheet.getDataRange().getValues(), headers = rows[0];
  var idCol = headers.indexOf('ID invité'), nameCol = headers.indexOf('Nom');
  if (nameCol < 0) throw new Error('invalid_response_headers');
  var matches = rows.slice(1).filter(function(row) {
    var responseId = idCol < 0 ? '' : normalize_(row[idCol]);
    return responseId ? responseId === guest.id : normalize_(row[nameCol]).replace(/^'/,'') === normalize_(guest.nom).replace(/^'/,'');
  });
  if (!matches.length) return null;
  var latest = matches[0];
  matches.slice(1).forEach(function(row) {
    var a = new Date(latest[0]).getTime(), b = new Date(row[0]).getTime();
    if (!isFinite(a) || (isFinite(b) && b >= a)) latest = row;
  });
  var events = {};
  EVENTS.forEach(function(name,index) {
    if (!guest[name]) return;
    var col = name === 'soiree' ? headers.indexOf('Soirée') : index + 2;
    var raw = col < 0 ? '' : latest[col];
    if (name === 'soiree' && !raw) raw = latest[3];
    events[name] = parseAnswer_(raw);
  });
  return {events:events};
}

// Lecture uniquement : aucun enregistrement n'est déclenché par un lien GET/JSONP.
function doGet(e) {
  var params = (e && e.parameter) || {};
  try {
    var id = normalize_(params.id);
    var guest = guest_(id);
    var responseSheet = spreadsheet_().getSheetByName('Réponses');
    guest.response = savedResponse_(responseSheet, guest);
    guest.responded = guest.response !== null;
    if (params.action === 'status') {
      if (!validRequest_(params.requestId)) throw new Error('invalid_request_id');
      return output_({ ok: true, saved: receipt_(spreadsheet_().getSheetByName('Réponses'), id, params.requestId), requestId: params.requestId, answered: guest.responded }, params.callback);
    }
    if (params.action && params.action !== 'guest') throw new Error('invalid_action');
    return output_(guest, params.callback);
  } catch (error) {
    return output_({ ok: false, error: error.message || 'server_error' }, params.callback);
  }
}

function textCell_(value) {
  // Éviter qu'un nom ou message commençant par '=' soit interprété comme formule.
  return /^\s*[=+@-]/.test(value) ? "'" + value : value;
}

function eventLine_(guest, payload, name, label) {
  if (!guest[name]) return 'Masqué';
  var answer = payload.events && payload.events[name];
  if (name === 'soiree' && !answer) answer = payload.events && payload.events.houppa;
  if (!answer || ['oui', 'non'].indexOf(answer.presence) < 0) throw new Error('invalid_answer');
  if (answer.presence === 'non') return label + ' : Non';
  var people = answer.personnes;
  if (people === undefined && Number.isInteger(answer.adultes) && Number.isInteger(answer.enfants) && answer.adultes >= 0 && answer.enfants >= 0) people = answer.adultes + answer.enfants;
  if (!Number.isInteger(people) || people < 1 || people > guest.maxPersonnes) throw new Error('invalid_counts');
  return label + ' : Oui (' + people + ' personne(s))';
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    var body = e && e.parameter && e.parameter.payload || e && e.postData && e.postData.contents;
    if (!body || body.length > 12000) throw new Error('invalid_payload');
    var payload = JSON.parse(body);
    if (!payload || typeof payload !== 'object') throw new Error('invalid_payload');
    if (payload.action === 'create' || payload.action === 'dashboard' || payload.action === 'delete') {
      var result = payload.action === 'create' ? createGuest_(payload) : payload.action === 'delete' ? deleteGuest_(payload) : dashboard_(payload);
      return adminOutput_(result, payload);
    }
    if (!validRequest_(payload.requestId)) throw new Error('invalid_request_id');
    var id = normalize_(payload.invite);
    var guest = guest_(id);
    if (!EVENTS.some(function (name) { return guest[name]; })) throw new Error('no_events');
    var message = payload.message == null ? '' : payload.message;
    if (typeof message !== 'string' || message.length > 2000) throw new Error('invalid_message');
    var answers = EVENTS.map(function (name, index) {
      return eventLine_(guest, payload, name, ['Mairie', 'Houppa', 'Chabbat', 'Soirée'][index]);
    });
    lock.waitLock(10000);
    locked = true;
    guest_(id); // Revérifier sous verrou : l’invitation peut avoir été supprimée pendant l’envoi.
    var book = spreadsheet_();
    var sheet = book.getSheetByName('Réponses');
    // Même requête réessayée : confirmer son reçu, sans ajouter une ligne.
    if (receipt_(sheet,id,payload.requestId)) return output_({ok:true,saved:true,requestId:payload.requestId});
    // Sous le même verrou que l’écriture : deux appareils ne peuvent pas répondre deux fois.
    if (hasAnswered_(sheet,id,guest.nom)) throw new Error('already_answered');
    sheet = sheet || book.insertSheet('Réponses');
    if (!sheet.getLastRow()) sheet.appendRow(RESPONSE_HEADERS);
    else {
      var headers = sheet.getRange(1, 1, 1, 8).getValues()[0];
      if (!RESPONSE_HEADERS.slice(0, 6).every(function (name, index) { return headers[index] === name; })) throw new Error('invalid_response_headers');
      if ((headers[6] && headers[6] !== RESPONSE_HEADERS[6]) || (headers[7] && headers[7] !== RESPONSE_HEADERS[7])) throw new Error('occupied_tracking_columns');
      sheet.getRange(1, 7, 1, 2).setValues([RESPONSE_HEADERS.slice(6, 8)]);
    }
    var responseColumns = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    var soireeColumn = responseColumns.indexOf('Soirée');
    if (soireeColumn < 0) {
      soireeColumn = responseColumns.length;
      sheet.getRange(1, soireeColumn + 1, 1, 1).setValues([['Soirée']]);
    }
    if (!receipt_(sheet, id, payload.requestId)) {
      var responseRow = [new Date(), textCell_(guest.nom), answers[0], answers[1], answers[2], textCell_(message.trim()), textCell_(id), payload.requestId];
      while (responseRow.length <= soireeColumn) responseRow.push('');
      responseRow[soireeColumn] = answers[3];
      sheet.appendRow(responseRow);
      SpreadsheetApp.flush();
    }
    return output_({ ok: true, saved: true, requestId: payload.requestId });
  } catch (error) {
    return adminOutput_({ ok: false, error: error.message || 'server_error' }, typeof payload === 'object' && payload || {});
  } finally {
    if (locked) lock.releaseLock();
  }
}

// Deux clés distinctes : ADMIN_KEY_DAHAN et ADMIN_KEY_CHICHE, propriétés privées du script.
// Elle n'est jamais stockée dans le dépôt ni transmise dans une URL.
function createGuest_(payload) {
  var family = authorize_(payload);
  if (!validRequest_(payload.id)) throw new Error('invalid_id');
  if (typeof payload.nom !== 'string' || !payload.nom.trim() || payload.nom.length > 120) throw new Error('invalid_name');
  var capacity = payload.maxPersonnes;
  if (capacity === undefined && Number.isInteger(payload.maxAdultes) && Number.isInteger(payload.maxEnfants) && payload.maxAdultes >= 1 && payload.maxEnfants >= 0) capacity = payload.maxAdultes + payload.maxEnfants;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100) throw new Error('invalid_guest_limits');
  if (payload.soiree === undefined) payload.soiree = payload.houppa;
  if (!EVENTS.every(function (name) { return typeof payload[name] === 'boolean'; }) ||
      !EVENTS.some(function (name) { return payload[name]; })) throw new Error('invalid_events');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var book = spreadsheet_();
    var sheet = book.getSheetByName('Invités') || book.insertSheet('Invités');
    var required = ['ID', 'Nom', 'Mairie', 'Houppa', 'Shabbat', 'Max personnes', 'Famille', 'Soirée'];
    if (!sheet.getLastRow()) sheet.appendRow(required);
    var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    required.forEach(function (name) {
      if (headers.map(normalize_).indexOf(normalize_(name)) < 0) {
        headers.push(name);
        sheet.getRange(1, headers.length, 1, 1).setValues([[name]]);
      }
    });
    var idColumn = headers.map(normalize_).indexOf('id');
    var familyColumn = headers.map(normalize_).indexOf('famille');
    var existing = sheet.getDataRange().getValues().slice(1).filter(function (row) { return normalize_(row[idColumn]) === payload.id; });
    if (existing.length) {
      if (existing.length !== 1 || normalize_(existing[0][familyColumn]) !== family) throw new Error('forbidden');
      return { ok: true, guest: guest_(payload.id) };
    }
    var record = { id: payload.id, nom: textCell_(payload.nom.trim()), mairie: payload.mairie ? 'oui' : 'non',
      houppa: payload.houppa ? 'oui' : 'non', 'soirée': payload.soiree ? 'oui' : 'non', shabbat: payload.shabbat ? 'oui' : 'non',
      'max personnes': capacity, famille: family };
    sheet.appendRow(headers.map(function (header) {
      return Object.prototype.hasOwnProperty.call(record, normalize_(header)) ? record[normalize_(header)] : '';
    }));
    SpreadsheetApp.flush();
    return { ok: true, guest: guest_(payload.id) };
  } finally {
    lock.releaseLock();
  }
}

function authorize_(payload) {
  var family = normalize_(payload.family);
  if (['dahan', 'chiche'].indexOf(family) < 0) throw new Error('unauthorized');
  var properties = PropertiesService.getScriptProperties();
  var expected = properties.getProperty('ADMIN_KEY_' + family.toUpperCase());
  var other = properties.getProperty('ADMIN_KEY_' + (family === 'dahan' ? 'CHICHE' : 'DAHAN'));
  if (!expected || expected.length < 32 || expected === other || typeof payload.adminKey !== 'string' || payload.adminKey !== expected) throw new Error('unauthorized');
  return family;
}

// Les réponses privées ne passent jamais par JSONP ou par des paramètres d'URL.
// Le formulaire POST embarqué renvoie sa réponse au seul domaine autorisé.
function adminOutput_(data, payload) {
  if (!payload.replyOrigin) return output_(data); // Appels serveur / tests.
  var origin = payload.replyOrigin;
  var allowed = origin === 'https://mariage-eden-ilan.com' || /^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin);
  if (!allowed || !validRequest_(payload.rpcId)) return output_({ ok: false, error: 'invalid_origin' });
  var envelope = JSON.stringify({ source: 'wedding-admin', rpcId: payload.rpcId, data: data })
    .replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return HtmlService.createHtmlOutput('<!doctype html><html><body><script>window.top.postMessage(' + envelope + ',' + JSON.stringify(origin) + ');</script></body></html>')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function parseAnswer_(value) {
  var text = String(value || '');
  if (/ : Non$/.test(text)) return { presence: 'non', personnes: 0 };
  var people = text.match(/ : Oui \((\d+) personne\(s\)\)$/);
  if (people) return { presence: 'oui', personnes: Number(people[1]) };
  var legacy = text.match(/ : Oui \((\d+) adulte\(s\), (\d+) enfant\(s\)\)$/);
  return legacy ? { presence: 'oui', personnes: Number(legacy[1]) + Number(legacy[2]) } : null;
}

function dashboard_(payload) {
  var family = authorize_(payload);
  var book = spreadsheet_();
  var sheet = book.getSheetByName('Invités');
  var totals = {};
  EVENTS.forEach(function (name) { totals[name] = { invited: 0, people: 0, pending: 0, declined: 0 }; });
  if (!sheet || sheet.getLastRow() < 2) return { ok: true, family: family, guests: [], totals: totals, legacyResponses: false };
  var rows = sheet.getDataRange().getValues();
  var headers = rows[0].map(normalize_);
  var familyColumn = headers.indexOf('famille');
  var idColumn = headers.indexOf('id');
  if (familyColumn < 0 || idColumn < 0) throw new Error('missing_family_column');
  var guests = rows.slice(1).filter(function (row) { return normalize_(row[familyColumn]) === family && normalize_(row[headers.indexOf('supprimée')]) !== 'oui'; }).map(function (row) {
    var guest = guest_(normalize_(row[idColumn]), rows);
    guest.answers = {}; guest.hasResponse = false;
    return guest;
  });
  var byId = Object.create(null);
  guests.forEach(function (guest) { byId[guest.id] = guest; });
  var responseSheet = book.getSheetByName('Réponses');
  var legacy = false;
  if (responseSheet && responseSheet.getLastRow() > 1) {
    var responses = responseSheet.getDataRange().getValues();
    var responseHeaders = responses[0];
    if (!RESPONSE_HEADERS.slice(0, 6).every(function (name, index) { return responseHeaders[index] === name; })) throw new Error('invalid_response_headers');
    var tracked = responseHeaders[6] === RESPONSE_HEADERS[6] && responseHeaders[7] === RESPONSE_HEADERS[7];
    var latest = Object.create(null);
    responses.slice(1).forEach(function (row) {
      guests.forEach(function (guest) {
        if ((tracked && normalize_(row[6]) === guest.id) || ((!tracked || !row[6]) && normalize_(row[1]) === normalize_(guest.nom))) guest.hasResponse = true;
      });
      if (!tracked || !row[6]) { legacy = true; return; }
      var guest = byId[normalize_(row[6])];
      if (!guest) return;
      var timestamp = new Date(row[0]).getTime();
      if (!isFinite(timestamp)) throw new Error('invalid_response_date');
      if (latest[guest.id] !== undefined && timestamp < latest[guest.id]) return;
      latest[guest.id] = timestamp;
      // La réponse la plus récente compte, même si les lignes ont été triées.
      EVENTS.forEach(function (name, index) {
        if (name === 'soiree') {
          var col = responseHeaders.indexOf('Soirée');
          // Les anciennes réponses concernaient une présence groupée.
          guest.answers.soiree = parseAnswer_(col >= 0 && row[col] ? row[col] : row[3]);
        } else guest.answers[name] = parseAnswer_(row[index + 2]);
      });
    });
  }
  guests.forEach(function (guest) {
    EVENTS.forEach(function (name) {
      if (!guest[name]) { delete guest.answers[name]; return; }
      var total = totals[name];
      total.invited += guest.maxPersonnes;
      var answer = guest.answers[name];
      if (!answer) { total.pending++; return; }
      if (answer.personnes > guest.maxPersonnes) throw new Error('response_exceeds_capacity');
      if (answer.presence === 'non') total.declined++;
      total.people += answer.personnes;
    });
  });
  return { ok: true, family: family, guests: guests, totals: totals, legacyResponses: legacy };
}

// À lancer une fois depuis le menu du Google Sheets : les liens sont créés pour
// le propriétaire, jamais publiés par doGet/doPost et jamais inscrits dans les cellules.
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Invitations').addItem('Afficher mes liens privés', 'afficherLiensPrives').addToUi();
}

function afficherLiensPrives() {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  var links = {};
  try {
    var properties = PropertiesService.getScriptProperties();
    ['dahan', 'chiche'].forEach(function (family) {
      var name = 'ADMIN_KEY_' + family.toUpperCase();
      var token = properties.getProperty(name);
      if (!token || token.length < 32 || token.length > 512 || (family === 'chiche' && token === properties.getProperty('ADMIN_KEY_DAHAN'))) {
        token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
        properties.setProperty(name, token);
      }
      links[family] = 'https://mariage-eden-ilan.com/admin' + family + '/#acces=' + encodeURIComponent(token);
    });
    // Ajouter seulement les en-têtes manquants, sans affecter ni supprimer les anciens invités.
    var book = spreadsheet_();
    var sheet = book.getSheetByName('Invités') || book.insertSheet('Invités');
    var required = ['ID', 'Nom', 'Mairie', 'Houppa', 'Shabbat', 'Max personnes', 'Famille', 'Soirée'];
    if (!sheet.getLastRow()) sheet.appendRow(required);
    else {
      var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
      required.forEach(function (name) {
        if (headers.map(normalize_).indexOf(normalize_(name)) < 0) {
          headers.push(name);
          sheet.getRange(1, headers.length, 1, 1).setValues([[name]]);
        }
      });
    }
  } finally { lock.releaseLock(); }
  var html = '<!doctype html><html lang="fr"><body style="font:15px/1.6 system-ui;padding:15px;color:#343029">' +
    '<p>Un seul Google Sheets pour les deux familles. Conservez ces liens privés et donnez à chaque famille uniquement le sien.</p>' +
    '<label for="dahan"><strong>Famille Dahan</strong></label><textarea id="dahan" readonly style="width:100%;height:70px;margin:8px 0 18px">' + links.dahan + '</textarea>' +
    '<label for="chiche"><strong>Famille Chiche</strong></label><textarea id="chiche" readonly style="width:100%;height:70px;margin:8px 0">' + links.chiche + '</textarea>' +
    '<p>Copiez chaque lien en entier. Les invités reçoivent uniquement leur lien d’invitation, jamais ces accès de gestion.</p></body></html>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(html).setWidth(650).setHeight(440), 'Vos deux liens privés');
}


// Désactivation récupérable : conserver la ligne pour éviter toute perte de données.
function deleteGuest_(payload) {
  var family = authorize_(payload);
  var id = normalize_(payload.id);
  if (!id || id.length > 200) throw new Error('invalid_id');
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var book = spreadsheet_(), sheet = book.getSheetByName('Invités');
    if (!sheet) throw new Error('not_found');
    var rows = sheet.getDataRange().getValues(), headers = rows[0].map(normalize_);
    var idCol = headers.indexOf('id'), familyCol = headers.indexOf('famille');
    if (idCol < 0 || familyCol < 0) throw new Error('missing_family_column');
    var matches = [];
    rows.slice(1).forEach(function(row,i) { if (normalize_(row[idCol]) === id) matches.push(i+1); });
    if (matches.length !== 1) throw new Error(matches.length ? 'duplicate_guest_id' : 'not_found');
    var index = matches[0], row = rows[index];
    if (normalize_(row[familyCol]) !== family) throw new Error('forbidden');
    var responses = book.getSheetByName('Réponses');
    if (responses && responses.getLastRow() > 1) {
      var data = responses.getDataRange().getValues();
      var responseIdCol = data[0].indexOf('ID invité'), nameCol = data[0].indexOf('Nom');
      if (data.slice(1).some(function(response) {
        var responseId = responseIdCol < 0 ? '' : normalize_(response[responseIdCol]);
        return responseId === id || (!responseId && nameCol >= 0 && normalize_(response[nameCol]) === normalize_(row[headers.indexOf('nom')]));
      })) throw new Error('already_answered');
    }
    var deletedCol = headers.indexOf('supprimée');
    if (deletedCol < 0) { deletedCol = headers.length; sheet.getRange(1,deletedCol+1,1,1).setValues([['Supprimée']]); }
    sheet.getRange(index+1,deletedCol+1,1,1).setValues([['oui']]);
    SpreadsheetApp.flush();
    return {ok:true};
  } finally { lock.releaseLock(); }
}
