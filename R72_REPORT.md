# TASK R72 REPORT
- Form auto-prefills batch examStartTime (Sunday Morning = 08:05) for new requests while preserving edit times.
- allExams sorted with natural numeric order (Cloze Test 1, 2, 3... 10); verified by selftest.js.
- Backend deployed to VPS container mc-api-v2 (/health 200 OK); backup saved as api.js.pre_r72.
- Frontend deployed to Vercel Ready; Pixel 5 emulation verified 08:05 time and natural sort order.
- Read-only screenshot saved to verify72/form.png; nothing was posted to live DB.
