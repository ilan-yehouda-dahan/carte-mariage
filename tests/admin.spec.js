const { test, expect } = require('@playwright/test');
const { backend } = require('./support/apps-script.cjs');
const fs = require('node:fs/promises');
async function wire(context, api) {
    await context.route('https://script.google.com/**', async route => {
        const request = route.request();
        expect(request.url()).not.toContain('adminKey');
        if (request.method() === 'POST') {
            const body = request.postData();
            const form = new URLSearchParams(body);
            if (form.has('payload')) return route.fulfill({ contentType: 'text/html; charset=utf-8', body: api.rawPostForm(JSON.parse(form.get('payload'))) });
            return route.fulfill({ contentType: 'application/json', body: JSON.stringify(api.post(JSON.parse(body))) });
        }
        return route.fulfill({ contentType: 'application/javascript', body: api.rawGet(Object.fromEntries(new URL(request.url()).searchParams)) });
    });
}
async function login(page, family) {
    await page.goto('/admin' + family + '/#acces=' + (family === 'dahan' ? 'a' : 'b').repeat(40));
    await expect(page.locator('#private-space')).toBeVisible();
}
for (const width of [360, 1280]) {
    test(`create parents-only invitation at ${width}px`, async ({page}) => {
        await page.setViewportSize({width, height:844});
        await page.route('https://script.google.com/**', () => { throw new Error('Preview must never contact Google'); });
        await page.goto('/admindahan/?preview=1');
        await page.getByLabel('Nom de la famille ou des invités').fill('Sarah et David Cohen');
        await page.locator('#create-button').click();
        await expect(page.locator('#result')).toBeVisible();
        const link = await page.locator('#invite-url').inputValue();
        expect(link).toContain('preview=1');
        expect(new URL(link).pathname).toBe('/');
        const whatsapp = new URL(await page.locator('#whatsapp-link').getAttribute('href'));
        expect(whatsapp.hostname).toBe('wa.me');
        const message = whatsapp.searchParams.get('text');
        expect(message).toContain('Hachem'); expect(message).toContain('בע״ה'); expect(message).toContain(link);
        expect(message).not.toMatch(/clé|adminKey|Famille Dahan|Famille Chiche/);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await page.goto(link);
        await expect(page.locator('body')).toHaveClass(/invitation-ready/);
        await page.locator('#btn_skip').click();
        await expect(page.locator('#nom')).toHaveValue('Sarah et David Cohen');
        await expect(page.locator('#houppa-personnes option')).toHaveText(['1','2']);
        await expect(page.locator('#houppa-enfants')).toHaveCount(0);
        await expect(page.locator('#mairie')).toBeHidden();
        await expect(page.locator('#shabbat')).toBeHidden();
        await expect(page.locator('.submit-btn')).toBeDisabled();
    });
}
test('preview pages show only their own households', async ({page}) => {
    await page.goto('/admindahan/?preview=1');
    await page.locator('#guest-name').fill('Foyer Dahan test'); await page.locator('#create-button').click();
    await expect(page.locator('#guest-list')).toContainText('Foyer Dahan test');
    await page.goto('/adminchiche/?preview=1');
    await expect(page.locator('#guest-list')).not.toContainText('Foyer Dahan test');
    await page.locator('#guest-name').fill('Foyer Chiche test'); await page.locator('#create-button').click();
    await expect(page.locator('#guest-list')).toContainText('Foyer Chiche test');
    await page.goto('/admindahan/?preview=1');
    await expect(page.locator('#guest-list')).toContainText('Foyer Dahan test');
    await expect(page.locator('#guest-list')).not.toContainText('Foyer Chiche test');
});
test('admin without events cannot generate a link', async ({page}) => {
    await page.goto('/adminchiche/?preview=1');
    await page.locator('#guest-name').fill('Famille test'); await page.locator('#houppa').uncheck(); await page.locator('#soiree').uncheck();
    await page.locator('#create-button').click();
    await expect(page.locator('#form-feedback')).toContainText('au moins un événement');
    await expect(page.locator('#result')).toBeHidden();
});
test('live separation, creation, WhatsApp, RSVP, latest counts and CSV end to end', async ({page,context}) => {
    const api = backend(); api.tables['Invités'] = [api.tables['Invités'][0]];
    await wire(context, api);
    await page.goto('/adminchiche/');
    await expect(page.locator('#private-space')).toBeHidden();
    await expect(page.locator('input[type=password]')).toHaveCount(0);
    await page.goto('/adminchiche/#acces=' + 'a'.repeat(40));
    await expect(page.locator('#login-feedback')).toContainText('Ce lien ne permet pas');
    await expect(page.locator('#private-space')).toBeHidden();
    await login(page, 'dahan');
    await page.locator('#guest-name').fill('Sarah et David Cohen');
    await page.locator('#mairie').check(); await page.locator('#create-button').click();
    await expect(page.locator('#form-feedback')).toContainText('Invitation enregistrée');
    await expect(page.locator('#guest-list')).toContainText('Sarah et David Cohen');
    const link = await page.locator('#invite-url').inputValue();
    const id = new URL(link).searchParams.get('invite');
    expect(new URL(link).searchParams.get('nom')).toBe('Sarah et David Cohen');
    expect(link).not.toContain('dahan');
    expect(link).not.toContain('acces');
    expect(link).not.toContain('a'.repeat(40));
    await context.route('https://wa.me/**', route => route.fulfill({contentType:'text/html',body:'<h1>Préparation WhatsApp simulée</h1>'}));
    const popupPromise = page.waitForEvent('popup');
    await page.locator('#whatsapp-link').click(); const popup = await popupPromise; await popup.waitForLoadState();
    const text = new URL(popup.url()).searchParams.get('text');
    expect(text).toContain('joie et de gratitude envers Hachem'); expect(text).toContain('בע״ה'); expect(text).toContain(link);
    expect(text).not.toContain('a'.repeat(40));
    await popup.close();
    // Tester le même lien sur l'origine locale avec le vrai code Apps Script et un Sheets simulé.
    await page.goto('/?invite=' + id);
    await expect(page.locator('body')).toHaveClass(/invitation-ready/); await page.locator('#btn_skip').click();
    await page.locator('#houppa-personnes').selectOption('2'); await page.locator('.submit-btn').click();
    await expect(page.locator('#confirm-msg')).toContainText('bien été enregistrée');
    await login(page,'dahan');
    const houppa = page.locator('#totals tr').filter({hasText:'Houppa'});
    await expect(houppa.locator('td')).toHaveText(['Houppa','2','2','0','0']);
    // Un nouvel envoi est refusé et ne change pas les effectifs.
    expect(api.post({invite:id,requestId:'00000000-0000-4000-8000-000000000001',events:{mairie:{presence:'non'},houppa:{presence:'oui',personnes:1}},message:''}).error).toBe('already_answered');
    await page.locator('#refresh').click();
    await expect(houppa.locator('td')).toHaveText(['Houppa','2','2','0','0']);
    const downloadPromise = page.waitForEvent('download'); await page.locator('#export').click();
    const download = await downloadPromise; expect(download.suggestedFilename()).toBe('effectifs-dahan.csv');
    expect(await fs.readFile(await download.path(),'utf8')).toContain('"Houppa";"2";"2";"0";"0"');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('a'.repeat(40));
    await page.locator('#logout').click(); await expect(page.locator('#private-space')).toBeHidden(); await expect(page.locator('#guest-list')).toBeEmpty(); expect(new URL(page.url()).hash).toBe('');
    await login(page,'chiche');
    await expect(page.locator('#guest-list')).not.toContainText('Sarah et David Cohen');
    await expect(page.locator('#totals tr').filter({hasText:'Houppa'}).locator('td')).toHaveText(['Houppa','0','0','0','0']);
});

test('a bare family address does not request or display private data', async ({page}) => {
    let calls=0;
    await page.route('https://script.google.com/**',route=>{calls++;return route.abort();});
    await page.goto('/admindahan/');
    await expect(page.locator('#private-space')).toBeHidden();
    await expect(page.locator('#login-feedback')).toContainText('lien privé');
    await expect(page.locator('input[type=password]')).toHaveCount(0);
    expect(calls).toBe(0);
});


test('search and reminders respect pending replies, family boundaries and full totals', async ({ page, context }) => {
    const api = backend();
    api.tables['Invités'] = [api.tables['Invités'][0],
        ['pending', 'Élodie Cohen', 'oui', 'oui', 'non', 2, 0, 'dahan'],
        ['absent', 'David Cohen', 'non', 'oui', 'non', 2, 0, 'dahan'],
        ['private', 'Élodie Chiche', 'oui', 'oui', 'non', 2, 0, 'chiche']];
    expect(api.post({invite:'absent',requestId:'00000000-0000-4000-8000-000000000010',events:{houppa:{presence:'non'}},message:''}).ok).toBe(true);
    await wire(context, api);
    await page.setViewportSize({width:360,height:844});
    await login(page, 'dahan');
    await expect(page.locator('#guest-list tr')).toHaveCount(2);
    const totals = await page.locator('#totals').innerText();
    await page.locator('#guest-search').fill('elodie');
    await expect(page.locator('#guest-list tr')).toHaveCount(1);
    await expect(page.locator('#guest-list')).toContainText('Élodie Cohen');
    await expect(page.locator('#guest-list')).not.toContainText('Chiche');
    await page.locator('#guest-filter').selectOption('pending');
    await page.getByRole('button', {name:'Préparer une relance'}).click();
    const message = await page.locator('#whatsapp-message').inputValue();
    expect(message).toContain('Élodie Cohen'); expect(message).toContain('Bé’ezrat Hachem');
    expect(message).toContain('Mairie'); expect(message).toContain('Houppa'); expect(message).not.toContain('Chabbat');
    expect(message).not.toContain('a'.repeat(40));
    const whatsapp = new URL(await page.locator('#whatsapp-link').getAttribute('href'));
    expect(whatsapp.searchParams.get('text')).toBe(message);
    expect(new URL(await page.locator('#invite-url').inputValue()).searchParams.get('nom')).toBe('Élodie Cohen');
    expect(await page.locator('#totals').innerText()).toBe(totals);
    await page.locator('#guest-search').fill('David');
    await expect(page.locator('#guest-list tr')).toHaveCount(0);
    await expect(page.locator('#empty-list')).toContainText('Aucun invité');
    await page.locator('#guest-filter').selectOption('all');
    await expect(page.locator('#guest-list tr')).toHaveCount(1);
    await expect(page.getByRole('button', {name:'Préparer une relance'})).toHaveCount(0);
    await page.locator('#guest-search').fill('');
    await page.locator('#guest-filter').selectOption('pending');
    await page.locator('#refresh').click();
    await expect(page.locator('#guest-list tr')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

for (const width of [390, 1280]) {
    test(`separate houppa and soiree attendance, family layout and calendars at ${width}px`, async ({page,context}) => {
        const api=backend(); api.tables['Invités']=[api.tables['Invités'][0]];
        await wire(context,api); await page.setViewportSize({width,height:844});
        await login(page,'dahan');
        await page.locator('#guest-name').fill('Famille Soirée');await page.locator('#houppa').uncheck();
        await page.locator('#create-button').click();await expect(page.locator('#form-feedback')).toContainText('enregistrée');
        let url=new URL(await page.locator('#invite-url').inputValue());
        await page.goto('/?'+url.searchParams.toString());await expect(page.locator('body')).toHaveClass(/invitation-ready/);
        await page.locator('#btn_skip').click();
        await expect(page.locator('#rsvp-houppa')).toBeHidden();await expect(page.locator('#houppa-details')).toBeHidden();
        await expect(page.locator('#rsvp-soiree')).toBeVisible();await expect(page.locator('#soiree-details')).toContainText('19h00');
        await page.locator('#soiree-personnes').selectOption('2');await page.locator('.submit-btn').click();
        await expect(page.locator('#confirm-msg')).toContainText('bien été enregistrée');
        await login(page,'dahan');
        await expect(page.locator('#totals tr').filter({hasText:'Soirée'}).locator('td')).toHaveText(['Soirée','2','2','0','0']);
        await expect(page.locator('#totals tr').filter({hasText:'Houppa'}).locator('td')).toHaveText(['Houppa','0','0','0','0']);
        await page.locator('#guest-name').fill('Famille Cérémonie');await page.locator('#max-people').fill('3');
        await page.locator('#create-button').click();await expect(page.locator('#form-feedback')).toContainText('enregistrée');
        url=new URL(await page.locator('#invite-url').inputValue());
        await page.goto('/?'+url.searchParams.toString());await expect(page.locator('body')).toHaveClass(/invitation-ready/);
        await page.locator('#btn_skip').click();
        await expect(page.locator('#houppa .fp-hebrew-date')).toHaveText('י״א באדר א׳ תשפ״ז');
        await expect(page.locator('#houppa .fp-names small')).toHaveText(['עדן','אילן']);
        const parent=await page.locator('.fp-chiche').boundingBox(), dahan=await page.locator('.fp-dahan').boundingBox(), grand=await page.locator('.fp-grandparents').boundingBox();
        expect(Math.abs(parent.y-dahan.y)).toBeLessThan(1);expect(parent.x).toBeLessThan(dahan.x);expect(grand.y).toBeLessThan(dahan.y);expect(grand.x).toBe(dahan.x);
        await expect(page.locator('#houppa-calendar')).toHaveAttribute('onclick',/16:00/);
        await expect(page.locator('#soiree-calendar-wrap button')).toHaveAttribute('onclick',/19:00/);
        if (width === 390) {
            await page.locator('#houppa').scrollIntoViewIfNeeded();
            await expect(page.locator('#houppa')).toHaveClass(/in-view/);
            await page.locator('#houppa').screenshot({path:require('node:path').join(test.info().outputDir,'nouvelle-carte-mobile.png'),style:'.music-control,.bottom-nav-dock{visibility:hidden!important}'});
        }
        await page.locator('#houppa-personnes').selectOption('1');await page.locator('#soiree-personnes').selectOption('3');
        await page.locator('.submit-btn').click();await expect(page.locator('#confirm-msg')).toContainText('bien été enregistrée');
        await login(page,'dahan');
        await expect(page.locator('#totals tr').filter({hasText:'Houppa'}).locator('td')).toHaveText(['Houppa','1','1','0','0']);
        await expect(page.locator('#totals tr').filter({hasText:'Soirée'}).locator('td')).toHaveText(['Soirée','5','5','0','0']);
    });
}

for (const family of ['dahan','chiche']) {
    test(`full Sheets and family workflow for ${family}: four events, revisions, CSV and isolation`, async ({page,context})=>{
        const api=backend();api.tables['Invités']=[api.tables['Invités'][0]];
        await wire(context,api);
        await page.setViewportSize({width:390,height:844});
        await login(page,family);
        const guestName='Test complet '+family;
        await page.locator('#guest-name').fill(guestName);
        await page.locator('#max-people').fill('4');
        await page.locator('#mairie').check();await page.locator('#shabbat').check();
        await page.locator('#create-button').click();await expect(page.locator('#form-feedback')).toContainText('enregistrée');
        const url=new URL(await page.locator('#invite-url').inputValue()),id=url.searchParams.get('invite');
        const headers=api.tables['Invités'][0],row=api.tables['Invités'][1];
        expect(row[headers.indexOf('Famille')]).toBe(family);
        expect(row[headers.indexOf('Nom')]).toBe(guestName);
        expect(row[headers.indexOf('Max personnes')]).toBe(4);
        for(const col of ['Mairie','Houppa','Shabbat','Soirée']) expect(row[headers.indexOf(col)]).toBe('oui');
        const whatsapp=new URL(await page.locator('#whatsapp-link').getAttribute('href')).searchParams.get('text');
        expect(whatsapp).toContain('le jeudi 18 février 2027 à Paris');expect(whatsapp).toContain('Cher Test Complet '+family[0].toUpperCase()+family.slice(1)+',');
        await page.goto('/?'+url.searchParams.toString());await expect(page.locator('body')).toHaveClass(/invitation-ready/);
        await page.locator('#btn_skip').click();
        for(const event of ['mairie','houppa','soiree','shabbat']) await expect(page.locator('#'+event+'-personnes option')).toHaveCount(4);
        await page.locator('#mairie-personnes').selectOption('2');
        await page.locator('#houppa-personnes').selectOption('1');
        await page.locator('#soiree-personnes').selectOption('4');
        await page.locator('label[for="shabbat-non"]').click();
        await expect(page.locator('#shabbat-counts-wrap')).toBeHidden();
        await page.locator('#message').fill('Mazal tov — '+family);
        await page.locator('.submit-btn').click();await expect(page.locator('#confirm-msg')).toContainText('bien été enregistrée');
        const responses=api.tables['Réponses'];expect(responses).toHaveLength(2);
        const r=responses[1],rh=responses[0];
        expect(r[1]).toBe(guestName);expect(r[2]).toBe('Mairie : Oui (2 personne(s))');
        expect(r[3]).toBe('Houppa : Oui (1 personne(s))');expect(r[4]).toBe('Chabbat : Non');
        expect(r[5]).toBe('Mazal tov — '+family);expect(r[6]).toBe(id);
        expect(r[rh.indexOf('Soirée')]).toBe('Soirée : Oui (4 personne(s))');
        const requestCount=responses.length;
        expect(api.post({invite:id,requestId:r[7],events:{mairie:{presence:'oui',personnes:2},houppa:{presence:'oui',personnes:1},soiree:{presence:'oui',personnes:4},shabbat:{presence:'non'}},message:'Mazal tov — '+family}).ok).toBe(true);
        expect(responses).toHaveLength(requestCount);
        await expect(page.locator('#rsvp-form')).toBeHidden();
        await expect(page.locator('#response-recap')).toContainText('4 personnes');
        await page.reload();await expect(page.locator('body')).toHaveClass(/invitation-ready/);await page.locator('#btn_skip').click();
        await expect(page.locator('#rsvp-form')).toBeHidden();await expect(page.locator('#response-recap')).toContainText('4 personnes');
        expect(api.post({invite:id,requestId:'00000000-0000-4000-8000-000000000096',events:{mairie:{presence:'non'},houppa:{presence:'non'},soiree:{presence:'non'},shabbat:{presence:'non'}},message:''}).error).toBe('already_answered');
        expect(responses).toHaveLength(2);
        const forged={invite:id,requestId:'00000000-0000-4000-8000-000000000091',events:{mairie:{presence:'non'},houppa:{presence:'non'},shabbat:{presence:'non'},soiree:{presence:'oui',personnes:99}},message:''};
        expect(api.post(forged).error).toBe('invalid_counts');expect(responses).toHaveLength(2);
        await login(page,family);
        for(const [event,count,absent] of [['Mairie','2','0'],['Houppa','1','0'],['Soirée','4','0'],['Chabbat','0','1']]) {
            await expect(page.locator('#totals tr').filter({hasText:event}).locator('td')).toHaveText([event,count,count,'0',absent]);
        }
        await expect(page.locator('#guest-list')).toContainText(guestName);
        await expect(page.getByRole('button',{name:'Préparer une relance'})).toHaveCount(0);
        const downloadPromise=page.waitForEvent('download');await page.locator('#export').click();
        const download=await downloadPromise;
        expect(download.suggestedFilename()).toBe('effectifs-'+family+'.csv');
        const csv=await fs.readFile(await download.path(),'utf8');
        expect(csv).toContain('"Soirée";"4";"4";"0";"0"');expect(csv).toContain('"Houppa";"1";"1";"0";"0"');
        const other=family==='dahan'?'chiche':'dahan';await login(page,other);
        await expect(page.locator('#guest-list')).not.toContainText(guestName);
        for(const cells of await page.locator('#totals tr').all()) expect(await cells.locator('td').allTextContents()).toEqual([expect.any(String),'0','0','0','0']);
    });
}

for (const family of ['dahan','chiche']) {
    test(`personal WhatsApp message uses mairie date only for mairie-only invitations in ${family}`, async ({page})=>{
        await page.goto('/admin'+family+'/?preview=1');
        await page.locator('#guest-name').fill('Nom qui ne doit pas apparaître');
        await page.locator('#mairie').check();await page.locator('#houppa').uncheck();await page.locator('#soiree').uncheck();
        await page.locator('#create-button').click();await expect(page.locator('#result')).toBeVisible();
        const url=await page.locator('#invite-url').inputValue();
        const expected='Cher Nom Qui Ne Doit Pas Apparaître,\n\nC’est le cœur rempli de joie et de gratitude envers Hachem que nous vous annonçons notre mariage, qui aura lieu בע״ה le jeudi 11 février 2027 à Paris\n\nVous trouverez le programme des festivités dans notre faire-part. Merci de nous confirmer votre présence dès que possible via le lien ci-dessous\n\n'+url+'\n\nEden & Ilan';
        expect(await page.locator('#whatsapp-message').inputValue()).toBe(expected+'\n\n[Aperçu local : ce lien fonctionne uniquement dans ce navigateur sur cet ordinateur.]');
        expect(new URL(await page.locator('#whatsapp-link').getAttribute('href')).searchParams.get('text')).toContain(expected);
        await page.locator('#houppa').check();await page.locator('#create-button').click();await expect(page.locator('#result')).toBeVisible();
        await expect(page.locator('#whatsapp-message')).toHaveValue(/le jeudi 18 février 2027 à Paris/);
    });
}

test('delete requires confirmation and is refused when a reply arrives after loading',async({page,context})=>{
 const api=backend();await wire(context,api);await login(page,'dahan');
 const remove=page.getByRole('button',{name:'Supprimer',exact:true});await expect(remove).toHaveCount(1);
 page.once('dialog',d=>d.dismiss());await remove.click();await expect(remove).toHaveCount(1);
 expect(api.post({invite:'elie-chicha',requestId:'00000000-0000-4000-8000-000000000097',events:{houppa:{presence:'non'},soiree:{presence:'non'}},message:''}).ok).toBe(true);
 page.once('dialog',d=>d.accept());await remove.click();await expect(page.locator('#dashboard-status')).toContainText('déjà répondu');
 await page.locator('#refresh').click();await expect(remove).toHaveCount(0);
});
test('delete removes only an unanswered invitation from Sheets-backed management and totals',async({page,context})=>{
 const api=backend();await wire(context,api);await login(page,'dahan');
 page.once('dialog',d=>d.accept());await page.getByRole('button',{name:'Supprimer',exact:true}).click();
 await expect(page.locator('#guest-list tr')).toHaveCount(0);
 await expect(page.locator('#totals tr').filter({hasText:'Houppa'}).locator('td')).toHaveText(['Houppa','0','0','0','0']);
 expect(api.get({id:'elie-chicha'}).error).toBe('not_found');
 await login(page,'chiche');await expect(page.locator('#guest-list tr')).toHaveCount(1);
});

test('response recap persists across devices and a second already-open tab cannot resubmit',async({page,context,browser})=>{
 const api=backend();await wire(context,api);
 const stale=await context.newPage();
 for(const tab of [page,stale]){await tab.goto('/?invite=elie-chicha');await expect(tab.locator('body')).toHaveClass(/invitation-ready/);await tab.locator('#btn_skip').click();}
 await page.locator('#houppa-personnes').selectOption('2');await page.locator('#soiree-personnes').selectOption('1');
 await page.locator('.submit-btn').click();await expect(page.locator('#confirm-msg')).toContainText('bien été enregistrée');
 await expect(page.locator('#rsvp-form')).toBeHidden();
 await expect(page.locator('.recap-event').filter({hasText:'Houppa'})).toContainText('2 personnes');
 await expect(page.locator('.recap-event').filter({hasText:'Soirée'})).toContainText('1 personne');
 const before=JSON.stringify(api.tables);
 await stale.locator('#houppa-personnes').selectOption('3');await stale.locator('.submit-btn').click();
 await expect(stale.locator('#confirm-msg')).toContainText('déjà enregistrée');await expect(stale.locator('#rsvp-form')).toBeHidden();
 await expect(stale.locator('.recap-event').filter({hasText:'Houppa'})).toContainText('2 personnes');
 expect(JSON.stringify(api.tables)).toBe(before);
 const otherDevice=await browser.newContext();
 try{
  await wire(otherDevice,api);const tab=await otherDevice.newPage();await tab.goto(new URL('/?invite=elie-chicha',page.url()).href);
  await expect(tab.locator('body')).toHaveClass(/invitation-ready/);await tab.locator('#btn_skip').click();
  await expect(tab.locator('#rsvp-form')).toBeHidden();await expect(tab.locator('#response-recap')).toBeVisible();
  await expect(tab.locator('.recap-event').filter({hasText:'Houppa'})).toContainText('2 personnes');
  expect(JSON.stringify(api.tables)).toBe(before);
 }finally{await otherDevice.close();}
});

for (const family of ['dahan','chiche']) test(`forecast replaces capacity with actual replies for ${family} without changing Sheets`, async ({page,context}) => {
    const api=backend();
    api.tables['Invités']=[['ID','Nom','Mairie','Houppa','Shabbat','Max adultes','Max enfants','Famille','Soirée'],
        ['pending','En attente','oui','oui','oui',5,0,family,'oui'],
        ['partial','Famille de cinq','oui','oui','oui',5,0,family,'oui'],
        ['absent','Absents','oui','oui','oui',5,0,family,'oui'],
        ['other','Autre famille','oui','oui','oui',50,0,family==='dahan'?'chiche':'dahan','oui']];
    expect(api.post({invite:'partial',requestId:'00000000-0000-4000-8000-000000000071',events:{mairie:{presence:'non'},houppa:{presence:'oui',personnes:1},soiree:{presence:'oui',personnes:2},shabbat:{presence:'oui',personnes:5}},message:''}).ok).toBe(true);
    expect(api.post({invite:'absent',requestId:'00000000-0000-4000-8000-000000000072',events:{mairie:{presence:'non'},houppa:{presence:'non'},soiree:{presence:'non'},shabbat:{presence:'non'}},message:''}).ok).toBe(true);
    const before=JSON.stringify(api.tables);
    await wire(context,api);await login(page,family);
    for (const [event,expected,confirmed,declined] of [['Mairie','5','0','2'],['Houppa','6','1','1'],['Soirée','7','2','1'],['Chabbat','10','5','1']]) {
        await expect(page.locator('#totals tr').filter({hasText:event}).locator('td')).toHaveText([event,expected,confirmed,'1',declined]);
    }
    await page.locator('#guest-search').fill('Famille de cinq');
    await expect(page.locator('#totals tr').filter({hasText:'Houppa'}).locator('td')).toHaveText(['Houppa','6','1','1','1']);
    const downloading=page.waitForEvent('download');await page.locator('#export').click();
    const csv=await fs.readFile(await (await downloading).path(),'utf8');
    expect(csv).toContain('"Personnes prévues"');expect(csv).toContain('"Houppa";"6";"1";"1";"1"');
    await page.locator('#refresh').click();
    await expect(page.locator('#totals tr').filter({hasText:'Houppa'}).locator('td')).toHaveText(['Houppa','6','1','1','1']);
    expect(JSON.stringify(api.tables)).toBe(before);
});
