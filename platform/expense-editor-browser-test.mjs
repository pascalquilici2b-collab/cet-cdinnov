import assert from 'node:assert/strict';
import {ui} from './ui-settle.mjs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {extname, join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {jsPDF} from 'jspdf';
import {fixture as marketFixture, testEnvironment, users} from '../marches/test.mjs';
import {migrateBilling} from './billing-schema.mjs';
import {dashboardFixture} from './dashboard-fixture.mjs';

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE || 'C:/Users/quili/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json');
const {chromium} = require('playwright');
const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
process.env.MARCHES_TEST_WORKER = join(root, '.build', 'entry.mjs');
process.env.MARCHES_TEST_COMPATIBILITY_DATE = '2026-06-09';

const test = await testEnvironment();
const accountant = 'boulanger.albert@cdinnov.com';
const fixture = dashboardFixture({...test.accounts, [accountant]: {...test.accounts[users[0]], name: 'Comptabilité test'}}, '2026-10-18');
const portrait = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVwQAAAAASUVORK5CYII=';
for (const [index, person] of fixture.salaries.entries()) {
  person.photo = index < 2 ? portrait : null;
  person.payslip = null;
  if (users[index]) person.email = users[index];
}
Object.assign(fixture, {params: {anneeSuivi: 2026}, types: [], mouvements: [], codesAffaires: []});
fixture.notesFrais[0].signature = null;
delete fixture.notesFrais[0].lignes[0].justificatif;
Object.assign(fixture.notesFrais[0], {projectId: 'retired', projectName: 'Ancien projet'});
fixture.notesFrais[0].lignes.push({
  id: 'old-mileage', date: '2026-10-18', categorie: 'Frais kilométriques', description: 'Ancien trajet',
  depart: 'Bastia', arrivee: 'Corte', allerRetour: true, vehicule: 'voiture', cv: '3', km: 140, montant: 74.06
});
const projects = [
  {id: 'north', name: 'Projet Boréal', startDate: '2025-01-01', endDate: '2028-01-01'},
  {id: 'south', name: 'Projet Austral', startDate: '2025-01-01', endDate: '2028-01-01'},
  {id: 'retired', name: 'Ancien projet', archived: true}
];
const routeCoordinates = {
  Bastia: ['9.45', '42.7'], Furiani: ['9.42', '42.65'], Borgo: ['9.43', '42.55'],
  'Ponte Leccia': ['9.19', '42.45'], Corte: ['9.15', '42.3']
};
const routeRequests = [];
const cors = {'Access-Control-Allow-Origin': '*'};

const html = (await readFile(join(root, 'index.html'), 'utf8')).replace('\nbootAuth();', () => `
budgetsObserveClients=()=>{};
facturxWarmLogin=()=>{};
bootAuth();`);
const mime = {'.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.mjs': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png'};
const apiErrors = [];
const notifications = [];
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/notify') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      notifications.push(JSON.parse(Buffer.concat(chunks).toString()));
      res.writeHead(200, {'Content-Type':'application/json'}).end('{"ok":true}');
      return;
    }
    if (/^\/(api\/v1|budgets|files)\//.test(url.pathname)) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const headers = {Origin: 'https://app.cdinnov.eu'};
      for (const key of ['cookie', 'x-cdinnov-request', 'sec-fetch-site', 'content-type', 'if-match', 'if-none-match']) {
        if (req.headers[key]) headers[key] = req.headers[key];
      }
      const response = await test.worker.dispatchFetch('https://test' + url.pathname + url.search, {
        method: req.method, headers, ...(chunks.length ? {body: Buffer.concat(chunks)} : {})
      });
      if (!response.ok && ['/api/v1/portal', '/api/v1/projects'].includes(url.pathname)) {
        apiErrors.push(`${req.method} ${url.pathname}: ${response.status}`);
      }
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
      return;
    }
    const path = resolve(root, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!path.startsWith(root + sep)) throw Error('Outside the test asset directory');
    const body = path === join(root, 'index.html') ? html : await readFile(path);
    res.writeHead(200, {'Content-Type': mime[extname(path)] || 'application/octet-stream'});
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});

let browser;
try {
  await migrateBilling(test.db);
  await test.setPortal(JSON.stringify(fixture));
  const admin = await test.login(users[0]);
  const seed = await test.call('markets', {
    method: 'POST', headers: {Cookie: admin.cookie},
    body: JSON.stringify({id: 'market-test', market: {...marketFixture(), projects: projects.map(project => ({code: '', archived: false, notes: '', orders: [], ...project}))}})
  });
  assert.equal(seed.status, 201, await seed.text());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({...process.env.CHROMIUM_PATH ? {executablePath: process.env.CHROMIUM_PATH} : {channel: 'msedge'}, headless: true});
  const errors = [];

  async function openSession(email, width) {
    const context = await browser.newContext({viewport: {width, height: 920}, locale: 'fr-FR'});
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === base) return route.continue();
      if (url.hostname === 'nominatim.openstreetmap.org') {
        const coordinates = routeCoordinates[url.searchParams.get('q')];
        const result = coordinates ? [{lon: coordinates[0], lat: coordinates[1]}] : [];
        return route.fulfill({headers: cors, json: result});
      }
      if (url.hostname === 'router.project-osrm.org') {
        const coordinates = decodeURIComponent(url.pathname.split('/').at(-1)).split(';');
        routeRequests.push(coordinates);
        return route.fulfill({headers: cors, json: {code: 'Ok', routes: [{distance: 60000}]}});
      }
      if (url.hostname === 'www.google.com' && url.pathname.startsWith('/maps/dir')) {
        return route.fulfill({contentType: 'text/html', body: '<title>Google Maps fixture</title>'});
      }
      return route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base);
    await page.locator('#authEmail').fill(email);
    await page.locator('#authEmail').press('Enter');
    await page.locator('#authPw').fill(test.password);
    await page.locator('#authPw').press('Enter');
    await page.locator('body.authed').waitFor();
    if (width <= 880) await page.getByRole('button', {name: 'Menu', exact: true}).click();
    await page.locator('.sidebar [data-view="notesfrais"]').click();
    await page.locator('[data-react-finance="notesfrais"]').waitFor();
    return page;
  }

  async function chooseCategory(page,index,label) {
    const trigger = page.locator('#nfl-category-'+index);
    await trigger.click();
    const option = page.getByRole('option', {name: label, exact: true});
    await option.locator('.cdi-icon-wrap svg').waitFor();
    await option.click();
    await trigger.filter({hasText: label}).locator('.cdi-icon-wrap svg').waitFor();
    await ui.equal(()=>page.locator('#nfl-cat-'+index).inputValue(),label);
  }

  async function checkActions(page, number, desktop) {
    const table = page.locator('.expense-table-wrap');
    const row = table.locator('tbody tr').filter({has: page.getByRole('button', {name:'N°'+number, exact:true})});
    const actions = row.locator('.finance-actions button');
    await actions.first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    await ui.until(async () => { const boxes = await actions.evaluateAll(buttons => buttons.map(button => {
      const {top, left, right} = button.getBoundingClientRect();
      return {top, left, right, name:button.getAttribute('aria-label')};
    }));
    assert.deepEqual(boxes.map(box => box.name), ['Exporter PDF', 'Dupliquer', 'Modifier', 'Supprimer']);
    assert.ok(boxes.every(box => Math.abs(box.top - boxes[0].top) < 1)); });
    await ui.ok(()=>table.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (desktop) {
      const heading = table.getByRole('columnheader', {name:'Actions', exact:true});
      await ui.equal(()=>heading.evaluate(el => getComputedStyle(el).textAlign),'center');
      await ui.until(async () => {
        const title = await heading.boundingBox(), first = await actions.first().boundingBox(), last = await actions.nth(3).boundingBox();
        assert.ok(title && first && last && Math.abs((first.x + last.x + last.width) / 2 - (title.x + title.width / 2)) < 1);
      });
    }
  }

  const page = await openSession(users[0], 1440);
  await page.getByRole('button',{name:'Créer une note de frais',exact:true}).click();
  const editor = page.locator('[data-react-editor="expense"]');
  await editor.waitFor();
  const status = editor.getByRole('combobox', {name: 'Statut', exact: true});
  await status.locator('.expense-status.is-draft svg').waitFor();
  await status.click();
  const colors = new Set();
  for (const label of ['Brouillon', 'Envoyé']) {
    const icon = page.getByRole('option', {name: label, exact: true}).locator('.expense-status svg');
    await icon.waitFor();
    colors.add(await icon.evaluate(node => getComputedStyle(node).color));
  }
  assert.equal(colors.size, 2);
  await page.getByRole('option', {name: 'Brouillon', exact: true}).press('ArrowDown');
  await page.waitForFunction(() => document.activeElement?.textContent === 'Envoyé');
  await page.keyboard.press('Enter');
  await status.locator('.expense-status.is-sent').waitFor();
  await ui.equal(()=>editor.locator('#nfStatut').inputValue(),'Envoyé');
  await status.click();
  await page.getByRole('option', {name: 'Brouillon', exact: true}).click();
  await ui.equal(()=>editor.locator('#nfStatut').inputValue(),'Brouillon');
  const subject = 'Mission de vérification fictive';
  const subjectField = editor.locator('#nfObjet');
  await subjectField.fill(subject);

  const employee = editor.getByRole('combobox', {name: 'Salarié', exact: true});
  await employee.click();
  const alex = page.getByRole('option', {name: 'Alex Consultant', exact: true});
  await ui.equal(()=>alex.locator('img').getAttribute('src'),portrait);
  const initials = page.getByRole('option', {name: 'Robin Projet', exact: true}).locator('.finance-person-avatar');
  await initials.filter({hasText: 'RP'}).waitFor();
  await ui.equal(()=>initials.textContent(),'RP');
  await alex.click();
  await ui.match(()=>employee.innerText(),/Alex Consultant/);
  await employee.locator('img').waitFor();
  await ui.until(async () => {
    const photoBox = await employee.locator('img').boundingBox();
    assert.ok(photoBox && photoBox.width <= 40 && Math.abs(photoBox.width - photoBox.height) < 1);
  });
  await ui.doesNotMatch(()=>editor.innerText(),/Matricule/i);

  const picker = editor.getByRole('combobox', {name: 'Ajouter un projet', exact: true});
  const selected = editor.getByRole('list', {name: 'Projets sélectionnés', exact: true});
  const chooseProject = async name => {
    await picker.click();
    await page.getByRole('option', {name}).click();
    // While the list is open, the rest of the page is hidden from role queries.
    await page.getByRole('listbox').waitFor({state: 'hidden'});
  };
  await chooseProject(/Projet Boréal/);
  await picker.click();
  await page.getByRole('listbox').waitFor();
  await ui.equal(()=>page.getByRole('option', {name: /Ancien projet|Projet Boréal/}).count(),0);
  await page.keyboard.press('Escape');
  await page.getByRole('listbox').waitFor({state: 'hidden'});
  await picker.click();
  // The outside-click listener is installed by a zero-delay timer queued while the list is displayed: timers run in order, so ours fires after it.
  await page.getByRole('listbox').waitFor();
  await page.waitForFunction(() => getComputedStyle(document.body).pointerEvents === 'none');
  await page.evaluate(() => new Promise(done => setTimeout(done)));
  await page.mouse.click(5, 5);
  await page.getByRole('listbox').waitFor({state: 'hidden'});
  await chooseProject(/Projet Austral/);
  await ui.deepEqual(()=>selected.locator('li span').allTextContents(),['Projet Boréal', 'Projet Austral']);
  await editor.getByRole('button', {name: 'Retirer Projet Austral', exact: true}).click();
  await ui.deepEqual(()=>selected.locator('li span').allTextContents(),['Projet Boréal']);
  await chooseProject(/Projet Austral/);
  await page.mouse.click(5, 5);
  await page.keyboard.press('Escape');
  await subjectField.press('Enter');
  await ui.painted(page);
  await editor.waitFor();
  await ui.equal(()=>subjectField.inputValue(),subject);
  await ui.equal(()=>page.locator('#financeRoot tbody tr').filter({hasText: subject}).count(),0);

  const dismissClose = page.waitForEvent('dialog').then(async dialog => {
    assert.equal(dialog.type(), 'confirm');
    await dialog.dismiss();
  });
  await editor.getByRole('button', {name: 'Fermer', exact: true}).last().click();
  await dismissClose;
  await ui.equal(()=>subjectField.inputValue(),subject);

  await editor.getByRole('button', {name: 'Ajouter une ligne', exact: true}).click();
  await editor.locator('#nfSign').waitFor();
  await ui.doesNotMatch(()=>editor.innerText(),/Signez à la main/);
  const category = editor.locator('#nfl-category-1');
  await category.click();
  const menu = page.getByRole('listbox');
  await menu.waitFor();
  await ui.equal(()=>menu.getByRole('option').count(),15);
  await ui.equal(()=>menu.locator('[role="option"] .finance-category-icon svg').count(),15);
  await page.getByRole('option', {name: 'Location véhicule', exact: true}).press('Enter');
  await category.filter({hasText: 'Location véhicule'}).waitFor();
  await page.waitForFunction(() => document.activeElement?.id === 'nfl-category-1');
  await chooseCategory(page, 1, 'Repas');
  await editor.locator('#nfl-montant-1').fill('42.50');
  await editor.locator('#nfl-desc-1').fill('Déjeuner de test');
  await editor.locator('#nfLieu').fill('Bastia');
  await ui.equal(()=>editor.locator('#nfSal').inputValue(),'004');
  await ui.deepEqual(()=>selected.locator('li span').allTextContents(),['Projet Boréal', 'Projet Austral']);
  await ui.equal(()=>subjectField.inputValue(),subject);

  await editor.getByRole('button', {name: 'Ajouter une ligne', exact: true}).click();
  await chooseCategory(page, 2, 'Frais kilométriques');
  await editor.locator('#nfl-dep-2').fill('Bastia');
  await editor.locator('#nfl-arr-2').fill('Corte');
  const addStop = editor.getByRole('button', {name: 'Ajouter une étape', exact: true});
  await addStop.click();
  await editor.locator('#nfl-stop-2-0').fill('Borgo');
  await addStop.click();
  await editor.locator('#nfl-stop-2-1').fill('Furiani');
  await editor.getByRole('button', {name: 'Monter l’étape 2', exact: true}).click();
  await ui.equal(()=>editor.locator('#nfl-stop-2-0').inputValue(),'Furiani');
  await addStop.click();
  await editor.locator('#nfl-stop-2-2').fill('Ponte Leccia');
  await editor.getByRole('button', {name: 'Retirer l’étape 3', exact: true}).click();
  await ui.equal(()=>editor.locator('#nfl-stop-2-2').count(),0);
  await editor.locator('#nfl-ar-2').check();
  await editor.getByRole('button', {name: 'Calculer les km', exact: true}).click();
  await page.waitForFunction(() => document.getElementById('nfl-km-2')?.value === '120');
  assert.deepEqual(routeRequests, [['Bastia', 'Furiani', 'Borgo', 'Corte'].map(name => routeCoordinates[name].join(','))]);
  await ui.equal(()=>editor.locator('#nfl-montant-2').inputValue(),'63.48');
  await editor.locator('#nfl-stop-2-0').fill('Ponte Leccia');
  await page.waitForFunction(() => document.getElementById('nfl-km-2')?.value === '0');
  await ui.equal(()=>editor.locator('#nfl-montant-2').inputValue(),'0');
  await editor.locator('#nfl-km-2').fill('122');
  await editor.locator('#nfl-stop-2-0').fill('Furiani');
  await ui.equal(()=>editor.locator('#nfl-km-2').inputValue(),'122');
  await editor.getByRole('button', {name: 'Calculer les km', exact: true}).click();
  await page.waitForFunction(() => document.getElementById('nfl-km-2')?.value === '120');

  const openedMaps = page.context().waitForEvent('page');
  await editor.getByRole('button', {name: 'Google Maps', exact: true}).click();
  const maps = await openedMaps;
  await maps.waitForURL(/google\.com\/maps\/dir/);
  const mapsUrl = new URL(maps.url());
  assert.equal(mapsUrl.searchParams.get('origin'), 'Bastia');
  assert.equal(mapsUrl.searchParams.get('destination'), 'Bastia');
  assert.deepEqual(mapsUrl.searchParams.get('waypoints').split('|'), ['Furiani', 'Borgo', 'Corte', 'Borgo', 'Furiani']);
  await maps.close();
  await ui.equal(()=>subjectField.inputValue(),subject);

  await editor.getByRole('button', {name: 'Aperçu', exact: true}).click();
  await page.locator('#nfPreviewRoot').waitFor();
  await page.mouse.click(5, 5);
  await page.locator('#nfPreviewRoot').waitFor();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Télécharger PDF', exact: true}).click();
  const download = await downloadPromise;
  assert.match(download.suggestedFilename(), /^Note_de_frais_N\d+_Consultant\.pdf$/);
  const pdf = await readFile(await download.path(), 'latin1');
  assert.match(pdf, /^%PDF-/);
  assert.match(pdf, /Projet Boréal/);
  assert.match(pdf, /Projet Austral/);
  assert.doesNotMatch(pdf, /Matricule/i);
  assert.match(pdf, /Furiani[\s\S]*Borgo[\s\S]*Corte/);
  assert.match(pdf, /120 km/);
  await page.getByRole('button', {name: 'Retour', exact: true}).click();
  await ui.equal(()=>subjectField.inputValue(),subject);
  await ui.equal(()=>editor.locator('#nfl-desc-1').inputValue(),'Déjeuner de test');
  await ui.equal(()=>editor.locator('#nfl-stop-2-1').inputValue(),'Borgo');
  await ui.deepEqual(()=>selected.locator('li span').allTextContents(),['Projet Boréal', 'Projet Austral']);

  const receipt = new jsPDF();
  receipt.text('JUSTIFICATIF FICTIF', 15, 20);
  receipt.addPage();
  receipt.text('DEUXIEME PAGE DU JUSTIFICATIF', 15, 20);
  const receiptBytes = Buffer.from(receipt.output('arraybuffer'));
  await editor.locator('.nf-line').nth(1).locator('input[type="file"]').setInputFiles({
    name: 'recu-fictif.pdf', mimeType: 'application/pdf', buffer: receiptBytes
  });
  const receiptButton = editor.locator('#nfl-view-receipt-1');
  await receiptButton.click();
  const receiptPreview = page.locator('#nfReceiptPreview');
  await receiptPreview.getByText('JUSTIFICATIF FICTIF', {exact: true}).waitFor();
  await receiptPreview.getByRole('button', {name: 'Page suivante du PDF'}).click();
  await receiptPreview.getByText('DEUXIEME PAGE DU JUSTIFICATIF', {exact: true}).waitFor();
  const receiptDownload = page.waitForEvent('download');
  await page.getByRole('link', {name: 'Télécharger', exact: true}).click();
  assert.deepEqual(await readFile(await (await receiptDownload).path()), receiptBytes);
  await page.getByRole('button', {name: 'Retour à la note', exact: true}).click();
  await ui.equal(()=>editor.locator('#nfObjet').inputValue(),subject);
  await page.waitForFunction(()=>document.activeElement?.id==='nfl-view-receipt-1');

  const synced = page.waitForResponse(response => response.url().endsWith('/api/v1/portal') && response.request().method() === 'PATCH');
  await editor.getByRole('button', {name: 'Enregistrer', exact: true}).click();
  await ui.equal(async()=>(await synced).status(),200);
  await editor.waitFor({state: 'detached'});
  const response = await test.worker.dispatchFetch('https://test/api/v1/portal', {headers: {Origin: 'https://app.cdinnov.eu', Cookie: admin.cookie}});
  assert.equal(response.status, 200);
  const saved = (await response.json()).workspace.notesFrais.find(note => note.objet === subject);
  assert.deepEqual(saved.projects, [{id: 'north', name: 'Projet Boréal'}, {id: 'south', name: 'Projet Austral'}]);
  assert.equal(saved.matricule, '004');
  assert.equal(saved.statut, 'Brouillon');
  assert.equal(saved.lignes[1].montant, 42.5);
  assert.equal(saved.lignes[1].description, 'Déjeuner de test');
  assert.equal(saved.lignes[2].km, 120);
  assert.equal(saved.lignes[2].montant, 63.48);
  console.log('OK Desktop: portraits, two projects, accidental clicks and keys, preview, PDF, and local server persistence');
  console.log('OK Desktop mileage: ordered intermediate stops, routing distance doubled for a round trip, matching Google Maps loop and PDF');

  await checkActions(page, saved.numero, true);
  // Removing a payslip also removes its file from the server, once confirmed.
  const payslip = await page.evaluate(async () => {
    const url = await uploadFileToR2(new File(['%PDF-fictif'], 'bulletin.pdf', {type: 'application/pdf'}), 'paie-fictive');
    const person = state.salaries[0]; Object.assign(person, {payslip: url, payslipName: 'bulletin.pdf', coutJour: 210});
    save(); if (!await cloudPush()) throw new Error('Enregistrement refusé'); setView('parametres');
    return {url, nom: person.nom, matricule: person.matricule};
  });
  const storedPayslip = () => page.evaluate(async url => (await fetch(url, {headers: {'X-CDInnov-Request': '1'}})).status, payslip.url);
  await ui.equal(storedPayslip, 200);
  await page.getByRole('button', {name: 'Retirer la fiche de paie de ' + payslip.nom, exact: true}).click();
  await page.locator('#overlay').getByRole('button', {name: 'Confirmer', exact: true}).click();
  await ui.equal(storedPayslip, 404);
  await ui.equal(()=>page.evaluate(mat => salByMat(mat).payslip === undefined && salByMat(mat).coutJour === null, payslip.matricule),true);
  console.log('OK Payslip removal deletes the stored file once confirmed');
  const mobile = await openSession(users[1], 390);
  await checkActions(mobile, saved.numero, false);
  const mobileEditor = mobile.locator('[data-react-editor="expense"]');
  await mobile.getByRole('button', {name: 'N°' + saved.numero, exact: true}).click();
  await ui.equal(()=>mobileEditor.locator('#nfObjet').inputValue(),subject);
  await mobileEditor.getByRole('combobox', {name: 'Statut', exact: true}).click();
  await mobile.getByRole('option', {name: 'Envoyé', exact: true}).locator('.expense-status svg').waitFor();
  await ui.equal(()=>mobile.getByRole('option', {name: 'Payée', exact: true}).count(),0);
  await mobile.keyboard.press('Escape');
  await ui.equal(()=>mobileEditor.locator('#nfStatut').inputValue(),'Brouillon');
  await ui.match(()=>mobileEditor.locator('.finance-locked-person').innerText(),/Alex Consultant/);
  await mobileEditor.locator('.finance-locked-person img').waitFor();
  await ui.equal(()=>mobileEditor.getByRole('combobox', {name: 'Salarié', exact: true}).count(),0);
  await ui.doesNotMatch(()=>mobileEditor.innerText(),/Matricule/i);
  const savedProjects = mobileEditor.getByRole('list', {name: 'Projets sélectionnés'}).locator('li span');
  await savedProjects.nth(1).waitFor();
  await ui.deepEqual(()=>savedProjects.allTextContents(),['Projet Boréal', 'Projet Austral']);
  await ui.equal(()=>mobileEditor.locator('#nfl-stop-2-0').inputValue(),'Furiani');
  await ui.equal(()=>mobileEditor.locator('#nfl-stop-2-1').inputValue(),'Borgo');
  await ui.equal(()=>mobileEditor.locator('#nfl-ar-2').isChecked(),true);

  await mobileEditor.locator('#nfl-view-receipt-1').click();
  const mobileReceipt = mobile.locator('#nfReceiptPreview');
  await mobileReceipt.getByText('JUSTIFICATIF FICTIF', {exact: true}).waitFor();
  await mobile.waitForFunction(()=>{
    const viewport=document.querySelector('#nfReceiptPreview .bill-pdf-viewport');
    const canvas=viewport?.querySelector('canvas');
    return canvas&&canvas.getBoundingClientRect().width<=viewport.clientWidth;
  });
  await mobile.getByRole('button', {name: 'Retour à la note', exact: true}).click();
  await ui.equal(()=>mobileEditor.locator('#nfObjet').inputValue(),subject);

  await mobileEditor.getByRole('button', {name: 'Ajouter une ligne', exact: true}).click();
  await chooseCategory(mobile, 3, 'Frais kilométriques');
  const importLine = mobileEditor.locator('.nf-line').nth(3);
  await importLine.locator('#nfl-ar-3').check();
  const importedLink = new URL('https://www.google.com/maps/dir/?api=1');
  importedLink.searchParams.set('origin', 'Bastia');
  importedLink.searchParams.set('destination', 'Corte');
  importedLink.searchParams.set('waypoints', 'Furiani|Ponte Leccia');
  importedLink.searchParams.set('travelmode', 'driving');
  async function enterMapsImport(link, distance) {
    const linkField = importLine.locator('#nfl-maps-link-3');
    await ui.open(importLine.locator('details').filter({hasText: 'Importer depuis Google Maps'}));
    await linkField.fill(link);
    await importLine.locator('#nfl-maps-km-3').fill(distance);
  }
  const applyMaps = importLine.getByRole('button', {name: 'Appliquer à la ligne', exact: true});
  await enterMapsImport(mapsUrl.href, '120');
  await applyMaps.click();
  await ui.equal(()=>importLine.locator('#nfl-km-3').inputValue(),'120');
  await ui.equal(()=>importLine.locator('#nfl-ar-3').isChecked(),false);
  await importLine.locator('#nfl-ar-3').check();
  await ui.equal(()=>importLine.locator('#nfl-km-3').inputValue(),'0');
  await enterMapsImport(importedLink.href, '75,4 km');
  await chooseCategory(mobile, 1, 'Restaurant');
  await ui.equal(()=>importLine.locator('#nfl-maps-link-3').inputValue(),importedLink.href);
  await ui.equal(()=>importLine.locator('#nfl-maps-km-3').inputValue(),'75,4 km');
  await ui.equal(()=>applyMaps.isVisible(),true);
  await applyMaps.click();
  await ui.equal(()=>importLine.locator('#nfl-dep-3').inputValue(),'Bastia');
  await ui.equal(()=>importLine.locator('#nfl-arr-3').inputValue(),'Corte');
  await ui.equal(()=>importLine.locator('#nfl-stop-3-0').inputValue(),'Furiani');
  await ui.equal(()=>importLine.locator('#nfl-stop-3-1').inputValue(),'Ponte Leccia');
  await ui.equal(()=>importLine.locator('#nfl-km-3').inputValue(),'75.4');
  await ui.equal(()=>importLine.locator('#nfl-montant-3').inputValue(),'39.89');
  await ui.equal(()=>importLine.locator('#nfl-ar-3').isChecked(),true);
  await importLine.locator('#nfl-km-3').fill('76.25');
  await ui.ok(()=>mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

  // A failed save must be visible on a phone, and the entry must survive until the next attempt.
  const syncPill = mobile.locator('#syncPill');
  await ui.equal(()=>syncPill.isVisible(),false);
  let refused = 0;
  const refuseSave = route => route.request().method() === 'PATCH' ? (refused++, route.fulfill({status: 503, json: {error: 'Service indisponible'}})) : route.fallback();
  await mobile.route('**/api/v1/portal', refuseSave);
  await mobileEditor.getByRole('button', {name: 'Enregistrer', exact: true}).click();
  await syncPill.filter({hasText: 'Non enregistré'}).waitFor();
  assert.ok(refused > 0);
  await ui.ok(()=>mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await mobile.unroute('**/api/v1/portal', refuseSave);
  const mobileSynced = mobile.waitForResponse(response => response.url().endsWith('/api/v1/portal') && response.request().method() === 'PATCH');
  await mobile.evaluate(() => cloudPush());
  await syncPill.waitFor({state: 'hidden'});
  await ui.equal(async()=>(await mobileSynced).status(),200);
  await mobileEditor.waitFor({state: 'detached'});
  // A session that expires during a save says so, then the same account's edits are sent once it is back.
  const expireSave = route => route.request().method() === 'PATCH' ? route.fulfill({status: 401, json: {error: 'Connexion requise.'}}) : route.fallback();
  await mobile.route('**/api/v1/portal', expireSave);
  await mobile.evaluate(number => {notesFrais().find(n => n.numero === number).frequence = 'Reprise après expiration'; save();}, saved.numero);
  await mobile.locator('#cdi-session-dialog').waitFor();
  await ui.match(()=>syncPill.textContent(),/Non enregistré · reconnectez-vous/);
  await mobile.unroute('**/api/v1/portal', expireSave);
  const resumed = mobile.waitForResponse(response => response.url().endsWith('/api/v1/portal') && response.request().method() === 'PATCH');
  await mobile.getByRole('button', {name: 'Se reconnecter', exact: true}).click();
  await mobile.locator('#cdi-session-password').fill(test.password);
  await mobile.locator('#cdi-session-password').press('Enter');
  assert.equal((await resumed).status(), 200);
  await syncPill.waitFor({state: 'hidden'});
  await ui.equal(()=>mobile.evaluate(() => JSON.stringify(state) === portalClean),true);
  await mobile.reload();
  await mobile.locator('body.authed').waitFor();
  await mobile.getByRole('button', {name: 'Menu', exact: true}).click();
  await mobile.locator('.sidebar [data-view="notesfrais"]').click();
  await mobile.getByRole('button', {name: 'N°' + saved.numero, exact: true}).click();
  await ui.equal(()=>mobileEditor.locator('#nfl-category-1').innerText(),'Restaurant');
  await ui.equal(()=>mobileEditor.locator('#nfl-category-3').innerText(),'Frais kilométriques');
  await ui.equal(()=>mobileEditor.locator('#nfl-km-3').inputValue(),'76.25');
  await ui.equal(()=>mobileEditor.locator('#nfl-stop-3-1').inputValue(),'Ponte Leccia');
  await importLine.getByText('Importer depuis Google Maps', {exact: true}).click();
  await ui.equal(()=>importLine.locator('#nfl-maps-link-3').inputValue(),importedLink.href);
  await ui.equal(()=>importLine.locator('#nfl-maps-km-3').inputValue(),'75,4');
  await ui.equal(()=>importLine.getByRole('link', {name: 'Ouvrir le lien enregistré', exact: true}).getAttribute('href'),importedLink.href);
  await ui.ok(()=>importLine.locator('.finance-maps-fields').evaluate(fields => fields.scrollWidth <= fields.clientWidth + 1));

  await mobileEditor.getByRole('button', {name: 'Aperçu', exact: true}).click();
  await mobile.locator('#nfPreviewRoot').waitFor();
  const importedDownload = mobile.waitForEvent('download');
  await mobile.getByRole('button', {name: 'Télécharger PDF', exact: true}).click();
  const importedPdf = await readFile(await (await importedDownload).path(), 'latin1');
  assert.match(importedPdf, /Ponte Leccia[\s\S]*76,25 km/);
  await mobile.getByRole('button', {name: 'Retour', exact: true}).click();
  await mobileEditor.getByRole('button', {name: 'Fermer', exact: true}).last().click();
  await mobileEditor.waitFor({state: 'detached'});
  await mobile.getByRole('button', {name: 'N°12', exact: true}).click();
  await mobileEditor.getByRole('button', {name: 'Retirer Ancien projet', exact: true}).waitFor();
  await ui.equal(()=>mobileEditor.getByRole('list', {name: 'Projets sélectionnés'}).locator('li span').innerText(),'Ancien projet');
  await ui.equal(()=>mobileEditor.locator('#nfl-dep-2').inputValue(),'Bastia');
  await ui.equal(()=>mobileEditor.locator('#nfl-arr-2').inputValue(),'Corte');
  await ui.equal(()=>mobileEditor.locator('#nfl-ar-2').isChecked(),true);
  await ui.equal(()=>mobileEditor.locator('#nfl-km-2').inputValue(),'140');
  await ui.equal(()=>mobileEditor.locator('#nfl-stop-2-0').count(),0);
  await mobileEditor.getByRole('button', {name: 'Fermer', exact: true}).last().click();
  await mobileEditor.waitFor({state: 'detached'});
  assert.deepEqual(errors, []);
  assert.deepEqual(apiErrors, []);
  console.log('OK Mobile consultant: personal portrait, persisted projects, unchanged edit, archived project from a historical note');
  console.log('OK Failed and expired saves are announced on a phone, then sent');
  console.log('OK Mobile mileage: imported route and entered total after reload and in PDF, with legacy itineraries readable');

  assert.deepEqual(notifications, []);
  const accounting = await openSession(accountant, 1440);
  async function saveExpense(status) {
    await accounting.getByRole('button', {name: 'N°12', exact: true}).click();
    const editor = accounting.locator('[data-react-editor="expense"]');
    if (status) {
      await editor.getByRole('combobox', {name: 'Statut', exact: true}).click();
      const choice = accounting.getByRole('option', {name: status, exact: true});
      if (status === 'Payée') await choice.locator('.expense-status.is-paid svg').waitFor();
      await choice.click();
      if (status === 'Brouillon') await editor.locator('#nfAvance').fill('10');
    }
    await editor.getByRole('button', {name: 'Enregistrer', exact: true}).click();
    await editor.waitFor({state: 'detached'});
    await ui.ok(()=>accounting.evaluate(() => cloudPush()));
  }
  await saveExpense('Brouillon');
  assert.deepEqual(notifications, []);
  const submitted = accounting.waitForResponse(r => r.url().endsWith('/notify'));
  await saveExpense('Envoyé');
  await submitted;
  assert.equal(notifications.length, 1);
  assert.match(notifications[0].subject, /N°12 envoyée/);
  assert.equal(notifications[0].to, undefined);
  await saveExpense();
  const paid = accounting.waitForResponse(r => r.url().endsWith('/notify'));
  await saveExpense('Payée');
  await paid;
  await saveExpense();
  assert.equal(notifications.length, 2);
  assert.equal(notifications[1].to, users[1]);
  assert.match(notifications[1].subject, /N°12 payée — 126,36 €/);
  assert.match(notifications[1].html, /N°12.*126,36 €.*a été <b>payée/);
  assert.match(notifications[1].html, /Net remboursé.*116,36 €/);
  assert.doesNotMatch(notifications[1].html, /déposé|envoyé/);
  assert.deepEqual(apiErrors, []);
  assert.deepEqual(errors, []);
  console.log('OK Expense notifications: one submission, one payment to the employee, no repeats on unchanged saves');
} catch (error) {
  if (apiErrors.length) console.error(apiErrors);
  throw error;
} finally {
  await browser?.close();
  server.closeAllConnections();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await test.worker.dispose();
}
