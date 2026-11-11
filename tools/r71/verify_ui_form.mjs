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

  console.log('Launching browser (Pixel 5 emulation)...');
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

  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', err => console.log('PAGE ERROR:', err.message));
  page.on('requestfailed', req => console.log('REQ FAILED:', req.url(), req.failure()?.errorText));

  // Pre-seed localStorage
  await page.evaluateOnNewDocument((user, token) => {
    localStorage.setItem('mc_session_user', JSON.stringify(user));
    localStorage.setItem('mc_session_token', token);
  }, STUDENT_USER, SESSION_TOKEN);

  console.log('Navigating to', BASE_URL);
  await page.goto(BASE_URL, { waitUntil: 'networkidle2', timeout: 30000 });
  await sleep(2000);

  // Click bell icon
  console.log('Clicking notifications bell button...');
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    for (const b of btns) {
      if (b.querySelector('svg.lucide-bell') || b.querySelector('svg[class*="lucide-bell"]')) {
        b.click();
        return;
      }
    }
  });

  await sleep(1500);

  // Click "Add Notification for Exam" button
  console.log('Clicking "Add Notification for Exam" button...');
  await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    for (const b of btns) {
      if (b.textContent.includes('Add Notification for Exam') || b.textContent.includes('পরীক্ষার নোটিফিকেশন')) {
        b.click();
        return;
      }
    }
  });

  await sleep(1000);

  // Use puppeteer page.select to select batch
  console.log('Using page.select on batch dropdown...');
  const selects = await page.$$('select');
  console.log('Found selects count:', selects.length);
  if (selects.length > 0) {
    await selects[0].select(STUDENT_USER.batchId);
  }

  // Wait up to 10 seconds and log body text
  for (let i = 0; i < 10; i++) {
    await sleep(1000);
    const state = await page.evaluate(() => {
      const text = document.body.innerText;
      return {
        hasHeader: text.includes('সব পরীক্ষা থেকে বেছে নিন'),
        hasLoading: text.includes('লোড হচ্ছে'),
        hasError: text.includes('Error') || text.includes('ভুল') || text.includes('ব্যর্থ')
      };
    });
    console.log(`Sec ${i+1}:`, state);
    if (state.hasHeader) break;
  }

  // Check form text
  const result = await page.evaluate(() => {
    const text = document.body.innerText;
    const headerEl = Array.from(document.querySelectorAll('h3')).find(h => h.textContent.includes('সব পরীক্ষা থেকে বেছে নিন'));
    const searchInput = document.querySelector('input[placeholder*="নাম দিয়ে পরীক্ষা খুঁজুন"]');
    return {
      hasHeader: Boolean(headerEl),
      hasSearchInput: Boolean(searchInput),
      headerText: headerEl ? headerEl.textContent : null,
      searchInputPlaceholder: searchInput ? searchInput.getAttribute('placeholder') : null
    };
  });
  console.log('Result:', result);

  // Scroll to header
  await page.evaluate(() => {
    const el = Array.from(document.querySelectorAll('h3')).find(h => h.textContent.includes('সব পরীক্ষা থেকে বেছে নিন'));
    if (el) {
      el.scrollIntoView({ behavior: 'instant', block: 'center' });
    }
  });

  await sleep(1000);

  const screenshotPath = path.resolve('verify71/form.png');
  await page.screenshot({ path: screenshotPath });
  console.log('Saved screenshot to:', screenshotPath);

  await browser.close();
}

main().catch(err => {
  console.error('Error in script:', err);
  process.exit(1);
});
