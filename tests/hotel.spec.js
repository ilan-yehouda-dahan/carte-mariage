const {test,expect}=require('@playwright/test');
for(const width of [320,390,1280]){
 test(`hotel offer only for Chabbat guests at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  await page.addInitScript(()=>{navigator.clipboard.writeText=async text=>{window.copiedHotelCode=text;};});
  await page.goto('/?preview=1&invite=gabriel-arzoin');
  await expect(page.locator('body')).toHaveClass(/invitation-ready/);await page.locator('#btn_skip').click();
  const hotel=page.locator('#chabbat-hotel');await expect(hotel).toBeVisible();
  await expect(hotel).toContainText('15 % de réduction');await expect(hotel).not.toContainText('10 minutes à pied');await expect(hotel).toContainText('tarif préférentiel');
  await expect(hotel).toContainText('réserver rapidement');
  await expect(hotel.locator('a').filter({hasText:'Réserver'})).toHaveAttribute('href','https://www.hotel-paris-neuilly.com/');
  await expect(hotel.locator('a').filter({hasText:'Itinéraire'})).toHaveAttribute('href',/travelmode=walking/);
  await page.locator('#hotel-promo-copy').click();expect(await page.evaluate(()=>window.copiedHotelCode)).toBe('EDEN&ILAN');
  await expect(page.locator('#hotel-copy-status')).toContainText('Code copié');
  for(const selector of ['#chabbat-hotel','#hotel-promo-copy','.hotel-actions']){
   const b=await page.locator(selector).boundingBox();expect(b.x).toBeGreaterThanOrEqual(0);expect(b.x+b.width).toBeLessThanOrEqual(width);
  }
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.goto('/?preview=1&invite=ilan-dahan');await expect(page.locator('body')).toHaveClass(/invitation-ready/);
  await expect(hotel).toBeHidden();await expect(page.locator('#shabbat')).toBeHidden();
 });
}
test('offer stays hidden on unknown invitations and copying has a readable fallback',async({page})=>{
 await page.goto('/?preview=1&invite=unknown');await expect(page.locator('#chabbat-hotel')).toBeHidden();
 await page.addInitScript(()=>{navigator.clipboard.writeText=async()=>{throw new Error('denied');};});
 await page.goto('/?preview=1&invite=gabriel-arzoin');await expect(page.locator('body')).toHaveClass(/invitation-ready/);await page.locator('#btn_skip').click();
 await page.locator('#hotel-promo-copy').click();await expect(page.locator('#hotel-copy-status')).toContainText('EDEN&ILAN');
});
