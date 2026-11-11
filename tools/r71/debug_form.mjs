import puppeteer from 'puppeteer';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    headless: true
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 393, height: 851, isMobile: true, hasTouch: true });

  await page.evaluateOnNewDocument(() => {
    localStorage.setItem('mc_session_user', JSON.stringify({
      id: '901f0e79-6fb1-4cc1-82d0-abc77e3cad3a',
      name: 'TEST STUDENT',
      phone: '9999999901',
      role: 'student',
      status: 'active',
      batchId: 'ea15ae8c-861c-4b0b-82ad-fe4b69bb53ed'
    }));
    localStorage.setItem('mc_session_token', 'eyJ1c2VySWQiOiI5MDFmMGU3OS02ZmIxLTRjYzEtODJkMC1hYmM3N2UzY2FkM2EiLCJyb2xlIjoic3R1ZGVudCIsImJhdGNoSWQiOiJlYTE1YWU4Yy04NjFjLTRiMGItODJhZC1mZTRiNjliYjUzZWQiLCJ0diI6MSwiaWF0IjoxNzk0MzEzMTc4OTA4LCJleHAiOjE3OTY5MDUxNzg5MDgsImp0aSI6ImQ4NGMzMzAzMjg5MzQwYTQifQ.4996b6357b39b5d98d8820cdb97dbd9c8eb4452abeca0e434aaed73d7afff43a');
  });

  await page.goto('https://mondal-coachingmondal-coaching.vercel.app', { waitUntil: 'networkidle2' });

  // Click bell
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('button')) {
      if (b.querySelector('svg.lucide-bell')) b.click();
    }
  });
  await new Promise(r => setTimeout(r, 1000));

  // Click Add Notification
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('button')) {
      if (b.textContent.includes('Add Notification for Exam')) b.click();
    }
  });
  await new Promise(r => setTimeout(r, 1000));

  console.log('Selecting batch option...');
  const selects = await page.$$('select');
  await selects[0].select('ea15ae8c-861c-4b0b-82ad-fe4b69bb53ed');
  await new Promise(r => setTimeout(r, 500));

  console.log('Selecting DD, MM, YYYY...');
  await selects[1].select('15');
  await selects[2].select('11');
  await selects[3].select('2026');

  console.log('Waiting 3s for options and render...');
  await new Promise(r => setTimeout(r, 3000));

  const text = await page.evaluate(() => document.body.innerText);
  console.log('Includes সব পরীক্ষা থেকে বেছে নিন?', text.includes('সব পরীক্ষা থেকে বেছে নিন'));
  const headerEl = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('label, h3, div')).find(e => e.textContent.includes('সব পরীক্ষা থেকে বেছে নিন'));
    return el ? el.innerText : null;
  });
  console.log('Found element text:', headerEl);

  const searchBox = await page.evaluate(() => {
    const inp = document.querySelector('input[placeholder*="নাম দিয়ে পরীক্ষা খুঁজুন"]');
    return inp ? { placeholder: inp.getAttribute('placeholder') } : null;
  });
  console.log('Search box:', searchBox);

  await browser.close();
})();
