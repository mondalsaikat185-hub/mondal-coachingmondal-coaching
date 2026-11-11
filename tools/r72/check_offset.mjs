import puppeteer from 'puppeteer';

const BASE_URL = 'https://mondal-coachingmondal-coaching.vercel.app';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

const STUDENT_USER = {
  id: "901f0e79-6fb1-4cc1-82d0-abc77e3cad3a",
  name: "TEST STUDENT - DO NOT DELETE",
  phone: "9999999901",
  email: "",
  role: "student",
  status: "active",
  batchId: "ea15ae8c-861c-4b0b-82ad-fe4b69bb53ed, RK4XX4cswYrHc2WjeSSh"
};

const SESSION_TOKEN = "eyJ1c2VySWQiOiI5MDFmMGU3OS02ZmIxLTRjYzEtODJkMC1hYmM3N2UzY2FkM2EiLCJyb2xlIjoic3R1ZGVudCIsImJhdGNoSWQiOiJlYTE1YWU4Yy04NjFjLTRiMGItODJhZC1mZTRiNjliYjUzZWQsIFJLNFhYNGNzd1lySGMyV2plU1NoIiwidHYiOjEsImlhdCI6MTc5NDM1OTIxMjc3MSwiZXhwIjoxNzk2OTUxMjEyNzcxLCJqdGkiOiI0N2ViMzU5MzY4MmU0NjJlIn0.50202dd87bbba161a9dd7f57002a518752395c7e10049ecd3b5a9f80c708dca2";

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME_PATH, headless: true });
  const page = await browser.newPage();
  await page.setViewport({ width: 393, height: 851, isMobile: true, hasTouch: true, deviceScaleFactor: 2.75 });
  await page.evaluateOnNewDocument((user, token) => {
    localStorage.setItem('mc_session_user', JSON.stringify(user));
    localStorage.setItem('mc_session_token', token);
  }, STUDENT_USER, SESSION_TOKEN);

  await page.goto(BASE_URL, { waitUntil: 'networkidle2' });
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('button')) if (b.querySelector('svg.lucide-bell')) b.click();
  });
  await new Promise(r => setTimeout(r, 1000));
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('button')) if (b.textContent.includes('Add Notification for Exam')) b.click();
  });
  await new Promise(r => setTimeout(r, 1000));
  const selects = await page.$$('select');
  await selects[0].select('RK4XX4cswYrHc2WjeSSh');
  await page.waitForFunction(() => document.body.innerText.includes('সব পরীক্ষা থেকে বেছে নিন'));

  const pos = await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('label')).find(l => l.textContent.includes('সব পরীক্ষা থেকে বেছে নিন'));
    const container = document.querySelector('.overflow-y-auto');
    if (!el || !container) return null;
    return {
      elOffsetTop: el.offsetTop,
      containerScrollTop: container.scrollTop,
      containerHeight: container.clientHeight,
      containerScrollHeight: container.scrollHeight
    };
  });
  console.log('Pos:', pos);

  // Scroll directly to elOffsetTop
  await page.evaluate((top) => {
    document.querySelector('.overflow-y-auto').scrollTop = top - 10;
  }, pos.elOffsetTop);
  await new Promise(r => setTimeout(r, 1000));
  await page.screenshot({ path: 'verify72/all_exams_scroll.png' });
  console.log('Saved verify72/all_exams_scroll.png');

  await browser.close();
})();
