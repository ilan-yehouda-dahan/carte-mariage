const {test,expect}=require('@playwright/test');
for(const width of [320,390,430]) {
 test(`family text and requested line breaks at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.goto('/?preview=1&invite=gabriel-arzoin');
  await expect(page.locator('body')).toHaveClass(/invitation-ready/);
  await page.locator('#btn_skip').click();
  await expect(page.locator('#invitation-greeting')).toHaveCount(0);
  await expect(page.locator('.cover-invite br')).toHaveCount(2);
  expect(await page.locator('.cover-invite').evaluate(el=>getComputedStyle(el).fontFamily)).toContain('Cormorant Garamond');
  await expect(page.locator('.footer-quote')).toHaveAttribute('dir','rtl');
  await expect(page.locator('.footer-quote')).toContainText('קוֹל');
  const fonts=await page.evaluate(()=>['.fp-parents','.fp-announcement','#houppa .when'].map(s=>getComputedStyle(document.querySelector(s)).fontSize));
  expect(new Set(fonts).size).toBe(1);
  const chiche=await page.locator('.fp-chiche').boundingBox(),dahan=await page.locator('.fp-dahan').boundingBox();
  expect(chiche.y).toBe(dahan.y);
  const city=await page.locator('.postal-city').boundingBox();expect(city.x).toBeGreaterThanOrEqual(0);expect(city.x+city.width).toBeLessThanOrEqual(width);
  await expect(page.locator('#shabbat .note br')).toHaveCount(2);
  await expect(page.locator('#rsvp-mairie .rsvp-event-title br')).toHaveCount(1);
  await expect(page.locator('#rsvp-mairie .rsvp-event-date')).toHaveText('11 février à 13 h 30');
  const memory=await page.locator('.fp-memory').innerText();expect(memory.indexOf('CHICHA')).toBeLessThan(memory.indexOf('CHICHE'));expect(memory.indexOf('CHICHE')).toBeLessThan(memory.indexOf('SITBON'));
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 });
}
