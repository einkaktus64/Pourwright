import { chromium } from 'playwright';
(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto('http://localhost:4173/pourwright/', { waitUntil: 'load' });
  await page.waitForTimeout(1000);
  
  // Upload broken cube
  const fileInput = await page.$('#stl-file');
  if (fileInput) {
    await fileInput.setInputFiles('/tmp/opencode/broken-cube.stl');
    await page.waitForTimeout(1500);
  }
  
  // Check download buttons
  const downloadBtns = await page.$$('.export-buttons .button--primary');
  console.log('Download buttons count:', downloadBtns.length);
  downloadBtns.forEach((btn, i) => {
    const tagName = btn.tagName;
    const id = btn.id;
    const className = btn.className;
    const disabled = btn.getAttribute('disabled');
    const innerText = btn.innerText;
    const textContent = btn.textContent;
    console.log(`Button ${i}: tag=${tagName}, id=${id}, class=${className}, disabled=${disabled}`);
    console.log(`  innerText=${innerText}, textContent=${textContent}`);
  });
  
  await browser.close();
})();
