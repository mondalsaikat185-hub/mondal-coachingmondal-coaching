import puppeteer from 'puppeteer';
import fs from 'fs';
import path from 'path';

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

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.mkdirSync('verify72', { recursive: true });

  console.log('1. Launching Chrome (Pixel 5: 393x851)...');
  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  const page = await browser.newPage();
  await page.setViewport({
    width: 393,
    height: 851,
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2.75
  });

  // Pre-seed auth session
  await page.evaluateOnNewDocument((user, token) => {
    localStorage.setItem('mc_session_user', JSON.stringify(user));
    localStorage.setItem('mc_session_token', token);
  }, STUDENT_USER, SESSION_TOKEN);

  console.log('2. Navigating to', BASE_URL);
  await page.goto(BASE_URL, { waitUntil: 'networkidle2', timeout: 35000 });
  await sleep(2000);

  console.log('3. Opening notifications panel...');
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('button')) {
      if (b.querySelector('svg.lucide-bell')) {
        b.click();
        return;
      }
    }
  });
  await sleep(1500);

  console.log('4. Clicking "Add Notification for Exam"...');
  await page.evaluate(() => {
    for (const b of document.querySelectorAll('button')) {
      if (b.textContent.includes('Add Notification for Exam')) {
        b.click();
        return;
      }
    }
  });
  await sleep(1000);

  console.log('5. Selecting Sunday Morning in batch dropdown...');
  const selects = await page.$$('select');
  await selects[0].select('RK4XX4cswYrHc2WjeSSh');

  console.log('6. Waiting for options to load and time to populate...');
  await page.waitForFunction(() => {
    const timeInp = document.querySelector('input[type="time"]');
    return timeInp && timeInp.value === '08:05';
  }, { timeout: 15000 });

  const timeVal = await page.evaluate(() => {
    const timeInp = document.querySelector('input[type="time"]');
    return timeInp ? timeInp.value : null;
  });
  console.log('Time input value:', timeVal);

  console.log('7. Waiting for "সব পরীক্ষা থেকে বেছে নিন" section...');
  await page.waitForFunction(() => {
    return document.body.innerText.includes('সব পরীক্ষা থেকে বেছে নিন');
  }, { timeout: 15000 });

  // Scroll so that the time input is near top of viewport, framing 08:05 and allExams list
  await page.evaluate(() => {
    const timeLabel = Array.from(document.querySelectorAll('label')).find(l => l.textContent.includes('EXAM শুরুর সময়'));
    if (timeLabel) {
      timeLabel.scrollIntoView({ behavior: 'instant', block: 'start' });
    }
  });

  await sleep(1000);
  const screenshotPath = path.resolve('verify72/form.png');
  await page.screenshot({ path: screenshotPath, fullPage: false });
  console.log('8. Screenshot saved to:', screenshotPath);

  await browser.close();
}

main().catch(err => {
  console.error('Verification failed:', err);
  process.exit(1);
});
