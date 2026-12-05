const {test,expect}=require('@playwright/test');
for(const width of [320,390,1280]){
 test(`optimized event photos and new typography at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height:844});
  const failed=[];page.on('response',r=>{if(r.url().includes('/assets/') && r.status()>=400)failed.push(r.url());});
  await page.goto('/?preview=1&invite=gabriel-arzoin');await expect(page.locator('body')).toHaveClass(/invitation-ready/);
  await page.locator('#btn_skip').click();
  await expect(page.locator('#wedding-title')).toHaveText('Houppa & soirée');
  const box=await page.locator('#wedding-title').boundingBox();expect(box.x).toBeGreaterThanOrEqual(0);expect(box.x+box.width).toBeLessThanOrEqual(width);
  for(const id of ['mairie','houppa','shabbat']){
   const photo=page.locator('#'+id+' .event-photo-wrap img');
   await photo.scrollIntoViewIfNeeded();await photo.evaluate(img=>img.decode());
   expect(await photo.evaluate(img=>img.currentSrc)).toMatch(/assets\/photos\/.*\.webp$/);
   expect(await photo.evaluate(img=>img.naturalWidth)).toBeGreaterThan(0);
  }
  await expect(page.locator('.fp-announcement br')).toHaveCount(2);
  await expect(page.locator('.fp-tsniout br')).toHaveCount(2);
  await expect(page.locator('.hotel-intro br')).toHaveCount(2);
  await expect(page.locator('.hotel-distance br')).toHaveCount(1);
  await expect(page.locator('.hotel-book-early br')).toHaveCount(2);
  await expect(page.locator('#reponse .section-head p br')).toHaveCount(1);
  expect(failed).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  if(width===390){
   await page.locator('#houppa').scrollIntoViewIfNeeded();
   await page.locator('#houppa').screenshot({path:require('node:path').join(test.info().outputDir,'carte-optimisee.png'),style:'.music-control,.bottom-nav-dock{visibility:hidden!important}'});
  }
 });
}
