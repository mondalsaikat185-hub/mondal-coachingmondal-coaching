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
  batchId: "ea15ae8c-861c-4b0b-82ad-fe4b69bb53ed"
};

const SESSION_TOKEN = "eyJ1c2VySWQiOiI5MDFmMGU3OS02ZmIxLTRjYzEtODJkMC1hYmM3N2UzY2FkM2EiLCJyb2xlIjoic3R1ZGVudCIsImJhdGNoSWQiOiJlYTE1YWU4Yy04NjFjLTRiMGItODJhZC1mZTRiNjliYjUzZWQiLCJ0diI6MSwiaWF0IjoxNzk0MzEzMTc4OTA4LCJleHAiOjE3OTY5MDUxNzg5MDgsImp0aSI6ImQ4NGMzMzAzMjg5MzQwYTQifQ.4996b6357b39b5d98d8820cdb97dbd9c8eb4452abeca0e434aaed73d7afff43a";

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.mkdirSync('verify71', { recursive: true });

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

  console.log('5. Selecting batch and date...');
  const selects = await page.$$('select');
  if (selects.length >= 4) {
    await selects[0].select(STUDENT_USER.batchId);
    await sleep(300);
    await selects[1].select('15');
    await selects[2].select('11');
    await selects[3].select('2026');
  }

  console.log('6. Waiting for "সব পরীক্ষা থেকে বেছে নিন" section...');
  await page.waitForFunction(() => {
    return document.body.innerText.includes('সব পরীক্ষা থেকে বেছে নিন');
  }, { timeout: 15000 });

  // Verify search box and filters
  const verifyData = await page.evaluate(() => {
    const text = document.body.innerText;
    const searchInput = document.querySelector('input[placeholder*="পরীক্ষার নাম বা ফোল্ডার দিয়ে খুঁজুন"]');
    return {
      hasHeader: text.includes('সব পরীক্ষা থেকে বেছে নিন'),
      hasSearchInput: Boolean(searchInput),
      searchPlaceholder: searchInput ? searchInput.getAttribute('placeholder') : null,
      hasSubjectFilters: text.includes('সব বিষয়') && text.includes('GK') && text.includes('Math') && text.includes('English') && text.includes('Reasoning')
    };
  });
  console.log('Form verification:', verifyData);

  console.log('7. Scrolling "সব পরীক্ষা থেকে বেছে নিন" section into view...');
  await page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('label'));
    const targetLabel = labels.find(l => l.textContent.includes('সব পরীক্ষা থেকে বেছে নিন'));
    if (targetLabel) {
      targetLabel.scrollIntoView({ behavior: 'instant', block: 'start' });
    }
  });
  await sleep(1000);

  const screenshotPath = path.resolve('verify71/form.png');
  await page.screenshot({ path: screenshotPath });
  console.log('8. Screenshot saved to:', screenshotPath);

  await browser.close();
}

main().catch(err => {
  console.error('Screenshot task failed:', err);
  process.exit(1);
});
