// Self-test: starts nothing; uses modules directly against a temp DB.
const os = require('os'), fs = require('fs'), path = require('path'), assert = require('assert');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mc2-'));
process.env.DATA_DIR = dir; process.env.MC_SESSION_SECRET = 'testsecret';
const S = require('../store');
const { handleRpc, _internal } = require('../api');
const PUB = 'MondalCoachingSecureToken2026!';
(async () => {
  const salt = 'abcd1234abcd1234';
  S.replaceSheets({
    users: [
      { id: 'admin1', name: 'Admin', phone: '9000000001', role: 'admin', status: 'active', salt, passcode: _internal.hashPasscode('adminpass', salt), batchId: '', tokenVersion: 1 },
      { id: 'stu1', name: 'Stu', phone: '9999999901', role: 'student', status: 'active', salt, passcode: _internal.hashPasscode('9999999901', salt), batchId: 'b1', monthlyFee: 500 },
    ],
    batches: [{ id: 'b1', name: 'TEST', assignedItemsMap: '{"lib1":"2026-01-01"}', scheduledStartTimeMap: '{}' }],
    library: [{ id: 'lib1', title: 'Exam 1', type: 'exam', isFolder: 'false', quizData: '{"q":[1,2]}' }],
    payments: [], notifications: [{ id: 'n1', title: 'hi', batchId: 'all' }], examSessions: [], examResults: [], attendance: [], sessions: [],
  }, { users: ['id','name','phone','email','role','status','batchId','passcode'] }, { announcement: 'hello', appSettings: '{"adminUpiId":"x@y","adminPayeeName":"M","enablePaymentSystem":true}' });

  const call = (action, args, token) => handleRpc({ action, args, token: token || PUB });
  let r = await call('apiLoginUser', ['9000000001', 'wrong']);
  assert.equal(r.success, false); assert.ok(r.remainingAttempts === 9);
  r = await call('apiLoginUser', ['9000000001', 'adminpass']);
  const adminTok = r.data.data.sessionToken; assert.ok(adminTok && !r.data.data.passcode);
  r = await call('apiLoginUser', ['9999999901', '9999999901']);
  const stuTok = r.data.data.sessionToken;

  r = await call('apiGetUsers', [], stuTok); assert.equal(r.code, 403);
  r = await call('apiGetUsers', [], adminTok); assert.equal(r.data.data.length, 2); assert.ok(!r.data.data[0].passcode);
  r = await call('apiGetUsers', [], 'garbage'); assert.equal(r.code, 401); assert.equal(r.forceLogout, true);

  r = await call('apiGetLibrary', [], stuTok); assert.equal(r.data.data[0].isFolder, false);
  r = await call('apiGetLibraryItemDetails', ['lib1'], stuTok); assert.equal(r.data.data.quizData, '{"q":[1,2]}');
  r = await call('apiGetBatches', [], stuTok); assert.equal(typeof r.data.data[0].assignedItemsMap, 'object');
  r = await call('apiGetAnnouncement', [], stuTok); assert.equal(r.data.data, 'hello');

  // payments
  r = await call('apiSubmitPaymentRequest', [{ month: 'September 2026', amount: 500, paymentMode: 'upi', transactionId: '123' }], stuTok); assert.equal(r.success, false);
  r = await call('apiSubmitPaymentRequest', [{ month: 'September 2026', amount: 500, paymentMode: 'upi', transactionId: '123456789012', proofImage: 'data:x' }], stuTok);
  assert.equal(r.success, true); const payId = r.data.data.id;
  r = await call('apiSubmitPaymentRequest', [{ month: 'October 2026', amount: 500, paymentMode: 'upi', transactionId: '123456789012' }], stuTok); assert.ok(/Duplicate/.test(r.error));
  r = await call('apiSubmitPaymentRequest', [{ month: 'December 2026', amount: 500, paymentMode: 'cash' }], stuTok); assert.ok(/October 2026/.test(r.error), r.error);
  r = await call('apiSubmitPaymentRequest', [{ month: 'October 2026, November 2026', amount: 1000, paymentMode: 'cash' }], stuTok); assert.equal(r.success, true);
  r = await call('apiGetPayments', [], stuTok); assert.equal(r.data.data.length, 2); assert.equal(r.data.data[0].proofImage, ''); assert.equal(r.data.data[0].hasProof, true);
  r = await call('apiGetPaymentProof', [payId], stuTok); assert.equal(r.data.data.proofImage, 'data:x');
  r = await call('apiUpdatePaymentStatus', [payId, 'rejected', ''], adminTok); assert.ok(/mandatory/.test(r.error));
  r = await call('apiUpdatePaymentStatus', [payId, 'approved', ''], adminTok); assert.equal(r.data.data.status, 'approved');
  r = await call('apiGetMyProfile', [], stuTok); assert.equal(r.data.data.paymentStatus, 'paid');

  // notifications
  r = await call('apiCreateNotification', [{ title: 'from stu', message: 'x', batchId: 'admin' }], stuTok); const nid = r.data.data.id;
  r = await call('apiGetNotifications', [], adminTok); assert.equal(r.data.data.length, 2);
  r = await call('apiDeleteNotification', ['n1'], stuTok); assert.equal(r.code, 403);
  r = await call('apiDeleteNotification', [nid], stuTok); assert.equal(r.code, 403); assert.equal(r.error, 'শুধু Admin notification মুছতে পারেন');
  r = await call('apiDeleteNotification', [nid], adminTok); assert.equal(r.success, true);

  // exams
  r = await call('apiSubmitExamResult', [{ id: 'res1', examId: 'lib1', score: 5, studentId: 'hacker' }], stuTok); assert.equal(r.data.data.studentId, 'stu1');
  r = await call('apiSubmitExamResult', [{ id: 'res1', examId: 'lib1', score: 5 }], stuTok); assert.equal(r.data.duplicate, true);
  r = await call('apiHasSubmitted', ['lib1', 'x'], stuTok); assert.equal(r.data.submitted, true);
  r = await call('apiDeleteMultipleExamResults', [['res1']], adminTok); assert.equal(r.data.count, 1);

  // library delete cleans batches
  r = await call('apiDeleteMultipleLibraryItems', [['lib1']], adminTok); assert.equal(r.data.count, 1);
  r = await call('apiGetBatches', [], adminTok); assert.deepEqual(r.data.data[0].assignedItemsMap, {});

  // passcode change revokes sessions
  r = await call('apiChangePasscode', ['stu1', '9999999901', 'newpass1'], stuTok); assert.equal(r.success, true);
  r = await call('apiGetMyProfile', [], stuTok); assert.equal(r.code, 401);
  r = await call('apiLoginUser', ['9999999901', 'newpass1']); assert.equal(r.data.success, true);

  // ---------- exam notifications (Add Notification for Exam) ----------
  {
    const I = _internal;
    assert.deepEqual(I.resolveBatchSlot({ name: 'Shonibar Sakal' }), { classDay: '6', examStartTime: '09:05' });
    assert.deepEqual(I.resolveBatchSlot({ name: 'Shonibar Bikal' }), { classDay: '6', examStartTime: '14:05' });
    assert.deepEqual(I.resolveBatchSlot({ name: 'Sunday Morning' }), { classDay: '0', examStartTime: '08:05' });
    assert.deepEqual(I.resolveBatchSlot({ name: 'Sunday Bikal' }), { classDay: '0', examStartTime: '14:05' });
    assert.deepEqual(I.resolveBatchSlot({ name: 'Shonibar Sakal', classDay: '0', examStartTime: '10:30' }), { classDay: '0', examStartTime: '10:30' });
    assert.deepEqual(I.resolveBatchSlot({ name: 'Test Batch' }), { classDay: '', examStartTime: '' });
    assert.equal(I.nextClassDate('6', Date.parse('2026-09-25T06:00:00Z')), '2026-09-26'); // Friday -> tomorrow
    assert.equal(I.nextClassDate('6', Date.parse('2026-09-25T19:00:00Z')), '2026-10-03'); // Sat 00:30 IST -> next week
    assert.equal(I.nextClassDate('0', Date.parse('2026-09-26T04:30:00Z')), '2026-09-27');
    assert.equal(I.examStartIso('2026-10-03', '09:05'), '2026-10-03T03:35:00.000Z');

    const day1 = new Date(Date.now() - 86400000).toISOString();
    S.saveRow('library', { id: 'f1', title: 'Bio', type: 'folder', isFolder: 'true' });
    S.saveRow('library', { id: 'note1', title: 'জীববিদ্যা: হরমোন (Hormones)', type: 'note', parentId: 'f1' });
    S.saveRow('library', { id: 'ex1', title: 'জীববিদ্যা: হরমোন  (Hormones) - Mock', type: 'exam', parentId: 'gk-bio' });
    S.saveRow('library', { id: 'exOther', title: 'Unrelated exam', type: 'exam', parentId: 'f1' });
    S.saveRow('library', { id: 'fIdioms', title: 'Idioms 600', type: 'folder', isFolder: 'true' });
    S.saveRow('library', { id: 'noteIdm', title: '151-175', type: 'note', parentId: 'fIdioms' });
    S.saveRow('library', { id: 'exSyn', title: 'Syno 400 from 151-175', type: 'exam' });
    S.saveRow('library', { id: 'exIdm', title: 'Idioms 600 from 151-175', type: 'exam', parentId: 'fIdiomsExam' });
    S.saveRow('library', { id: 'p1', title: 'Passage 1', type: 'exam' }); S.saveRow('library', { id: 'p2', title: 'Passage 2', type: 'exam' });
    S.saveRow('library', { id: 'c1', title: 'Cloze Test 1', type: 'exam' }); S.saveRow('library', { id: 'c2', title: 'Cloze Test 2', type: 'exam' });
    S.saveRow('library', { id: 'j1', title: 'Para Jumbles 1', type: 'exam' });
    S.saveRow('library', { id: 'ex2', title: 'Direct exam', type: 'exam', parentId: 'f9' });
    S.saveRow('library', { id: 'ex3', title: 'Old scheduled', type: 'exam', parentId: 'f1' });
    S.saveRow('batches', { id: 'B2x', name: 'Shonibar Sakal', assignedItemsMap: { note1: day1, ex2: day1, ex3: day1, p1: day1, noteIdm: day1 }, scheduledStartTimeMap: { ex3: '2026-01-01T00:00:00.000Z' } });
    S.saveRow('batches', { id: 'b3', name: 'Sunday Morning', assignedItemsMap: {}, scheduledStartTimeMap: {} });
    S.updateRow('users', 'stu1', { batchId: 'b1, B2x' });
    r = await call('apiLoginUser', ['9999999901', 'newpass1']); const st2 = r.data.data.sessionToken;
    r = await call('apiLoginUser', ['9000000001', 'adminpass']); const ad2 = r.data.data.sessionToken;

    r = await call('apiGetExamRequestOptions', ['B2x', ''], st2);
    assert.equal(r.success, true, r.error);
    assert.deepEqual(r.data.data.exams.map(x => x.id).sort(), ['ex1', 'ex2', 'exIdm']);
    assert.deepEqual(r.data.data.series.map(x => x.id), ['p2', 'c1', 'j1']);
    const D = r.data.data.defaultDate; assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(D)); assert.equal(new Date(D + 'T00:00:00Z').getUTCDay(), 6);
    assert.equal(r.data.data.examStartTime, '09:05'); assert.equal(r.data.data.existing, null);
    r = await call('apiGetExamRequestOptions', ['b3', ''], st2); assert.equal(r.code, 403);
    r = await call('apiCreateExamNotification', [{ batchId: 'b3', examDate: D, examIds: ['ex1'] }], st2); assert.equal(r.code, 403);
    r = await call('apiCreateExamNotification', [{ batchId: 'B2x', examDate: D, examIds: ['ex3'] }], st2); assert.equal(r.success, false);
    r = await call('apiCreateExamNotification', [{ batchId: 'B2x', examDate: '2020-01-01', examIds: ['ex1'] }], st2); assert.equal(r.success, false);
    r = await call('apiCreateExamNotification', [{ batchId: 'B2x', examDate: '2026-02-31', examIds: ['ex1'] }], st2); assert.equal(r.success, false);
    r = await call('apiCreateExamNotification', [{ batchId: 'B2x', examDate: D, examIds: ['exOther'] }], st2); assert.equal(r.success, false);
    r = await call('apiCreateExamNotification', [{ batchId: 'B2x', examDate: D, examIds: ['ex1', 'ex2', 'exIdm'] }], st2);
    assert.equal(r.success, true, r.error); assert.equal(r.data.duplicate, false);
    const reqId = r.data.data.id; assert.equal(r.data.data.status, 'scheduled');
    assert.deepEqual(JSON.parse(r.data.data.examIds), ['p2', 'c1', 'j1', 'ex1', 'ex2', 'exIdm']);
    const start = I.examStartIso(D, '09:05');
    r = await call('apiGetBatches', [], ad2);
    let bb = r.data.data.find(b => b.id === 'B2x');
    assert.equal(bb.scheduledStartTimeMap.ex1, start); assert.equal(bb.scheduledStartTimeMap.ex2, start);
    assert.ok(bb.assignedItemsMap.ex1); assert.equal(bb.scheduledStartTimeMap.ex3, '2026-01-01T00:00:00.000Z');
    assert.deepEqual(bb.examSlot, { classDay: '6', examStartTime: '09:05' });
    r = await call('apiGetExamRequestOptions', ['B2x', D], st2); assert.equal(r.data.data.exams.length, 0); assert.equal(r.data.data.existing.id, reqId);
    assert.deepEqual(r.data.data.series.map(x => x.id), ['c2']); // Passage 3 / Para Jumbles 2 not in library yet
    r = await call('apiCreateExamNotification', [{ batchId: 'B2x', examDate: D, examIds: ['ex1'] }], ad2);
    assert.equal(r.data.duplicate, true); assert.equal(r.data.data.status, 'duplicate'); const dupId = r.data.data.id;

    // student sees batch notification (mixed-case batch id), mark-as-read does not duplicate rows
    r = await call('apiGetNotifications', [], st2); assert.ok(r.data.data.some(n => n.id === reqId));
    const nBefore = S.counts().notifications;
    r = await call('apiCreateNotification', [{ id: reqId, readers: ['stu1'] }], st2); assert.equal(r.success, true);
    assert.equal(S.counts().notifications, nBefore);
    assert.ok(JSON.parse(S.findRowById('notifications', reqId).obj.readers).includes('stu1'));
    assert.equal(S.findRowById('notifications', reqId).obj.type, 'exam_request');
    r = await call('apiDeleteNotification', [reqId], st2); assert.equal(r.code, 403);
    r = await call('apiCreateNotification', [{ id: reqId, title: 'Edited', type: 'admin_to_batch' }], ad2);
    assert.equal(S.counts().notifications, nBefore);
    assert.equal(S.findRowById('notifications', reqId).obj.type, 'exam_request'); assert.equal(S.findRowById('notifications', reqId).obj.title, 'Edited');

    // admin delete before exam opens -> schedule undone, added share removed, old share kept
    r = await call('apiDeleteNotification', [reqId], ad2); assert.equal(r.success, true);
    r = await call('apiDeleteNotification', [dupId], ad2); assert.equal(r.success, true);
    r = await call('apiGetBatches', [], ad2); bb = r.data.data.find(b => b.id === 'B2x');
    assert.equal(bb.scheduledStartTimeMap.ex1, undefined); assert.equal(bb.assignedItemsMap.ex1, undefined);
    assert.equal(bb.scheduledStartTimeMap.ex2, undefined); assert.ok(bb.assignedItemsMap.ex2);

    // background scheduler picks up pending rows; bad batch -> error, not crash
    S.saveRow('notifications', { type: 'exam_request', batchId: 'B2x', examDate: D, examIds: '["ex2"]', status: 'pending' });
    S.saveRow('notifications', { type: 'exam_request', batchId: 'nope', examDate: D, examIds: '["ex2"]', status: 'pending' });
    const res = S.tx(() => I.runExamScheduler(Date.now())); assert.deepEqual(res, { done: 1, failed: 1, late: 0 });
    assert.equal(JSON.parse(S.findRowById('batches', 'B2x').obj.scheduledStartTimeMap).ex2, start);
    // note shared but its exam not uploaded yet -> reported, then picked up automatically once uploaded
    S.saveRow('library', { id: 'noteMus', title: 'স্ট্যাটিক জিকে: বাদ্যযন্ত্র (Musical Instruments)', type: 'note', parentId: 'fStatic' });
    S.saveRow('batches', { id: 'bMus', name: 'Shonibar Bikal', assignedItemsMap: { noteMus: new Date().toISOString() }, scheduledStartTimeMap: {} });
    S.updateRow('users', 'stu1', { batchId: 'b1, B2x, bMus' });
    r = await call('apiLoginUser', ['9999999901', 'newpass1']); const st9 = r.data.data.sessionToken;
    r = await call('apiGetExamRequestOptions', ['bMus', ''], st9);
    assert.deepEqual(r.data.data.missingExams.map(m => m.id), ['noteMus']);
    const DM = r.data.data.defaultDate;
    r = await call('apiCreateExamNotification', [{ batchId: 'bMus', examDate: DM, examIds: [] }], st9);
    assert.equal(r.success, true, r.error);
    const musReq = r.data.data.id;
    assert.deepEqual(JSON.parse(S.findRowById('notifications', musReq).obj.missingExams), ['স্ট্যাটিক জিকে: বাদ্যযন্ত্র (Musical Instruments)']);
    assert.ok(/Exam এখনো তৈরি হয়নি/.test(S.findRowById('notifications', musReq).obj.message));
    r = await call('apiSaveLibraryItem', [{ title: 'স্ট্যাটিক জিকে: বাদ্যযন্ত্র (Musical Instruments) - Mock', type: 'exam' }], ad2);
    assert.equal(r.success, true, r.error); const exMusId = r.data.data.id;
    const musB = S.findRowById('batches', 'bMus').obj;
    assert.equal(JSON.parse(musB.scheduledStartTimeMap)[exMusId], I.examStartIso(DM, '14:05'));
    const musN = S.findRowById('notifications', musReq).obj;
    assert.ok(JSON.parse(musN.examIds).includes(exMusId)); assert.deepEqual(JSON.parse(musN.missingExams), []);
    console.log('exam notification tests OK');
  }

  // ---------- R24 TESTS: Series, Scheduled Lock, Custom Time, CA matching, Admin Alerts ----------
  {
    const I = _internal;
    const day1 = new Date(Date.now() - 86400000).toISOString();
    r = await call('apiLoginUser', ['9000000001', 'adminpass']); const ad2 = r.data.data.sessionToken;

    // 1. Series progression: Comprehension / Passage regex support
    S.saveRow('library', { id: 'comp3', title: 'Comprehension 3', type: 'exam' });
    S.saveRow('library', { id: 'comp4', title: 'Comprehension Test 4', type: 'exam' });
    S.saveRow('batches', { id: 'bSeries', name: 'Sunday Morning', assignedItemsMap: { comp3: day1 }, scheduledStartTimeMap: { comp3: '2026-01-01T00:00:00.000Z' } });
    S.updateRow('users', 'stu1', { batchId: 'b1, B2x, bMus, bSeries' });
    r = await call('apiLoginUser', ['9999999901', 'newpass1']); const stR24 = r.data.data.sessionToken;
    r = await call('apiGetExamRequestOptions', ['bSeries', ''], stR24);
    assert.equal(r.success, true);
    const nextSeries = r.data.data.series.find(s => s.kind === 'passage');
    assert.ok(nextSeries, 'Should find next series for passage/comprehension');
    assert.equal(nextSeries.id, 'comp4', 'Comprehension 3 -> Comprehension Test 4');

    // 2. Scheduled Time Lock (Server-side check in apiGetLibraryItemDetails)
    const futureIso = new Date(Date.now() + 86400000).toISOString();
    const pastIso = new Date(Date.now() - 86400000).toISOString();
    S.saveRow('library', { id: 'exLockFuture', title: 'Future Locked Exam', type: 'exam', quizData: '{"q":["secret"]}' });
    S.saveRow('library', { id: 'exLockPast', title: 'Past Unlocked Exam', type: 'exam', quizData: '{"q":["open"]}' });
    S.saveRow('batches', { id: 'bLock', name: 'Lock Test Batch', assignedItemsMap: { exLockFuture: day1, exLockPast: day1 }, scheduledStartTimeMap: { exLockFuture: futureIso, exLockPast: pastIso } });
    S.updateRow('users', 'stu1', { batchId: 'b1, B2x, bMus, bSeries, bLock' });
    r = await call('apiLoginUser', ['9999999901', 'newpass1']); const stLock = r.data.data.sessionToken;

    // Student tries to access future locked exam -> 403 locked
    r = await call('apiGetLibraryItemDetails', ['exLockFuture'], stLock);
    assert.equal(r.success, false);
    assert.equal(r.locked, true);
    assert.equal(r.code, 403);
    assert.ok(!r.data, 'No exam data exposed when locked');

    // Admin accesses future locked exam -> allowed
    r = await call('apiGetLibraryItemDetails', ['exLockFuture'], ad2);
    assert.equal(r.success, true);
    assert.ok(r.data.data.quizData);

    // Student accesses past unlocked exam -> allowed
    r = await call('apiGetLibraryItemDetails', ['exLockPast'], stLock);
    assert.equal(r.success, true);
    assert.ok(r.data.data.quizData);

    // 3. Custom examStartTime in exam notification
    const futureClassDate = I.nextClassDate('0', Date.now());
    r = await call('apiCreateExamNotification', [{
      batchId: 'bSeries',
      examDate: futureClassDate,
      examStartTime: '11:45',
      examIds: []
    }], stLock);
    assert.equal(r.success, true);
    assert.equal(r.data.data.examStartTime, '11:45');
    const bSeriesRow = S.findRowById('batches', 'bSeries').obj;
    const bSeriesScheduled = JSON.parse(bSeriesRow.scheduledStartTimeMap);
    assert.equal(bSeriesScheduled.comp4, I.examStartIso(futureClassDate, '11:45'));

    // 4. Current Affairs matching
    S.saveRow('library', { id: 'fCaNotes', title: 'Current Affairs', type: 'folder', isFolder: 'true' });
    S.saveRow('library', { id: 'fCa2026', title: '2026', type: 'folder', parentId: 'fCaNotes', isFolder: 'true' });
    S.saveRow('library', { id: 'noteJan26', title: 'January, 2026', type: 'note', parentId: 'fCa2026' });
    S.saveRow('library', { id: 'noteFeb26', title: 'February, 2026', type: 'note', parentId: 'fCa2026' });
    S.saveRow('library', { id: 'fGkCa', title: 'Current Affairs', type: 'folder', isFolder: 'true' });
    S.saveRow('library', { id: 'fSscCa', title: 'SSC CA', type: 'folder', parentId: 'fGkCa', isFolder: 'true' });
    S.saveRow('library', { id: 'fCaJanFolder', title: 'CA Jan, 26', type: 'folder', parentId: 'fSscCa', isFolder: 'true' });
    S.saveRow('library', { id: 'exJanPart1', title: 'Jan, 2026 Part - 1', type: 'exam', parentId: 'fCaJanFolder' });
    S.saveRow('library', { id: 'exJanPart2', title: 'Jan, 2026 Part - 2', type: 'exam', parentId: 'fCaJanFolder' });
    // Feb exam in CA Feb, 26 has no 2026 year -> should NOT match
    S.saveRow('library', { id: 'fCaFebFolder', title: 'CA Feb, 26', type: 'folder', parentId: 'fSscCa', isFolder: 'true' });
    S.saveRow('library', { id: 'exFebPt1', title: 'Feb, 26 Pt1', type: 'exam', parentId: 'fCaFebFolder' });

    S.saveRow('batches', {
      id: 'bCA',
      name: 'CA Batch',
      assignedItemsMap: { noteJan26: day1, noteFeb26: day1 },
      scheduledStartTimeMap: {}
    });
    S.updateRow('users', 'stu1', { batchId: 'b1, B2x, bMus, bSeries, bLock, bCA' });
    r = await call('apiLoginUser', ['9999999901', 'newpass1']); const stCA = r.data.data.sessionToken;
    r = await call('apiGetExamRequestOptions', ['bCA', ''], stCA);
    assert.equal(r.success, true);
    const caMatchedIds = r.data.data.exams.map(x => x.id);
    assert.ok(caMatchedIds.includes('exJanPart1'), 'Jan Part 1 should be matched candidate');
    assert.ok(caMatchedIds.includes('exJanPart2'), 'Jan Part 2 should be matched candidate');
    assert.ok(!caMatchedIds.includes('exFebPt1'), 'Feb without 2026 should not match');
    const missingTitles = r.data.data.missingExams.map(m => m.title);
    assert.ok(missingTitles.includes('February, 2026'), 'February, 2026 should be in missing exams');

    // 5. Admin Alerts & Daily Dedup
    const alerts = S.tx(() => I.checkAndCreateAdminAlerts(Date.now()));
    assert.ok(alerts.length > 0, 'Admin alerts should be generated');
    const febAlert = alerts.find(a => a.message.includes('February, 2026'));
    assert.ok(febAlert, 'Alert for note without exam February, 2026 should exist');
    assert.equal(febAlert.type, 'admin_alert');
    assert.equal(febAlert.target, 'admin');
    assert.ok(febAlert.message.includes('CA Batch — February, 2026 — নোটের কোনো exam নেই'));

    // Student cannot see admin alerts
    r = await call('apiGetNotifications', [], stCA);
    assert.ok(r.data.data.every(n => n.type !== 'admin_alert' && n.target !== 'admin'), 'Student must NOT see admin alerts');

    // Admin sees admin alerts
    r = await call('apiGetNotifications', [], ad2);
    assert.ok(r.data.data.some(n => n.type === 'admin_alert'), 'Admin must see admin alerts');

    // Daily deduplication: running check again returns 0 new alerts
    const alertsAgain = S.tx(() => I.checkAndCreateAdminAlerts(Date.now()));
    assert.equal(alertsAgain.length, 0, 'No duplicate alerts on same day');

    console.log('R24 tests (series, lock, custom time, CA match, admin alerts) OK');
  }

  // ---------- profile photo, register whitelist, last-exam summary, delete cleanup ----------
  {
    const small = 'data:image/webp;base64,' + 'A'.repeat(2000);
    r = await call('apiLoginUser', ['9999999901', 'newpass1']); const st3 = r.data.data.sessionToken;
    r = await call('apiSaveUser', [{ id: 'stu1', profilePhotoUrl: small, phone: '1111111111', role: 'admin', monthlyFee: 1 }], st3);
    assert.equal(r.success, true, r.error);
    let u = S.findRowById('users', 'stu1').obj;
    assert.equal(u.profilePhotoUrl, small); assert.equal(u.role, 'student'); assert.equal(u.phone, '9999999901');
    r = await call('apiSaveUser', [{ id: 'stu1', profilePhotoUrl: 'data:image/webp;base64,' + 'A'.repeat(250000) }], st3); assert.equal(r.success, false);
    r = await call('apiSaveUser', [{ id: 'stu1', profilePhotoUrl: 'javascript:alert(1)' }], st3); assert.equal(r.success, false);
    assert.equal(S.findRowById('users', 'stu1').obj.profilePhotoUrl, small);
    r = await call('apiRegisterUser', [{ name: 'New', phone: '9876500001', batchId: 'b1', role: 'admin', status: 'active', monthlyFee: 0, profilePhotoUrl: small }]);
    assert.equal(r.success, true, r.error);
    const nu = S.readSheet('users').find(x => x.phone === '9876500001');
    assert.equal(nu.role, 'student'); assert.equal(nu.status, 'pending'); assert.equal(Number(nu.monthlyFee), 500); assert.equal(nu.profilePhotoUrl, small);
    S.saveRow('library', { id: 'exL', title: 'Last exam title', type: 'exam' });
    r = await call('apiSubmitExamResult', [{ id: 'resL', examId: 'exL', score: 7, totalQuestions: 10, correctAnswers: 8, wrongAnswers: 2, skippedAnswers: 0, submittedAt: '2026-09-26T04:00:00.000Z' }], st3);
    assert.equal(r.success, true);
    const le = JSON.parse(S.findRowById('users', 'stu1').obj.lastExam);
    assert.equal(le.title, 'Last exam title'); assert.equal(le.correct, 8);
    r = await call('apiGetMyProfile', [], st3); assert.ok(r.data.data.lastExam);
    S.saveRow('notifications', { id: 'msgNew', senderId: nu.id, type: 'student_to_admin', title: 'hi' });
    r = await call('apiLoginUser', ['9000000001', 'adminpass']); const ad3 = r.data.data.sessionToken;
    r = await call('apiDeleteUser', [nu.id], ad3); assert.equal(r.success, true);
    assert.equal(S.findRowById('users', nu.id), null); assert.equal(S.findRowById('notifications', 'msgNew'), null);
    r = await call('apiGetPublicBatches', []);
    assert.equal(r.success, true); assert.ok(r.data.data.length >= 1); assert.equal(r.data.data[0].assignedItemsMap, undefined);
    assert.ok(r.data.data.every(b => !/test/i.test(b.name)));
    r = await call('apiRegisterUser', [{ name: 'Bad', phone: '9876500002', batchId: 'nope' }]); assert.equal(r.success, false);
    r = await call('apiRegisterUser', [{ name: 'Two', phone: '9876500003', batchId: 'b3, B2x' }]); assert.equal(r.success, true, r.error);
    // batch delete removes its only-batch students (with photos) and the batch's notifications
    S.saveRow('batches', { id: 'bDel', name: 'Delete Me', assignedItemsMap: {}, scheduledStartTimeMap: {} });
    S.saveRow('users', { id: 'uDel', name: 'Gone', phone: '9876500009', role: 'student', status: 'active', batchId: 'bDel', profilePhotoUrl: small });
    S.saveRow('notifications', { id: 'nDel', batchId: 'bDel', type: 'exam_request' });
    r = await call('apiDeleteBatch', ['bDel'], ad3); assert.equal(r.success, true);
    assert.equal(S.findRowById('users', 'uDel'), null); assert.equal(S.findRowById('notifications', 'nDel'), null);
    console.log('profile photo / register / last exam tests OK');
  }

  // ---------- full new-student journey: join -> pending -> admin approves -> login works ----------
  {
    r = await call('apiLoginUser', ['9000000001', 'adminpass']); const adm = r.data.data.sessionToken;
    r = await call('apiGetPublicBatches', []); const bId = r.data.data[0].id;
    r = await call('apiRegisterUser', [{ name: 'Journey Kid', phone: '9876512345', batchId: bId }]); assert.equal(r.success, true, r.error);
    r = await call('apiRegisterUser', [{ name: 'Journey Kid', phone: '+91 98765 12345', batchId: bId }]); assert.equal(r.data.status, 'pending'); // same phone again -> tells status, no duplicate
    assert.equal(S.readSheet('users').filter(u => u.phone === '9876512345').length, 1);
    r = await call('apiCheckApplicationStatus', ['98765-12345']); assert.equal(r.data.status || r.status, 'pending');
    r = await call('apiLoginUser', ['9876512345', 'wrong']); assert.equal(r.success, false);
    r = await call('apiLoginUser', ['+91 98765 12345', '9876512345']); assert.equal(r.success, true, r.error);
    let kid = r.data.data.sessionToken; const kidId = r.data.data.id;
    assert.equal(r.data.data.status, 'pending'); assert.ok(!r.data.data.passcode && !r.data.data.salt);
    r = await call('apiGetLibrary', [], kid); assert.equal(r.code, 403); assert.equal(r.notApproved, true);
    r = await call('apiGetMyProfile', [], kid); assert.equal(r.success, true);
    r = await call('apiCreateNotification', [{ title: 'Please approve', message: 'hi', batchId: 'all' }], kid);
    assert.equal(S.findRowById('notifications', r.data.data.id).obj.batchId, 'admin');
    r = await call('apiUpdateUserStatus', [kidId, 'active', ''], adm); assert.equal(r.success, true);
    r = await call('apiLoginUser', ['9876512345', '9876512345']); kid = r.data.data.sessionToken; assert.equal(r.data.data.status, 'active');
    r = await call('apiGetLibrary', [], kid); assert.equal(r.success, true);
    // rejected student can re-apply (status back to pending) but cannot touch fees/role
    r = await call('apiUpdateUserStatus', [kidId, 'rejected', 'wrong batch'], adm);
    r = await call('apiGetLibrary', [], kid); assert.equal(r.code, 401); // status change logs the old session out
    r = await call('apiLoginUser', ['9876512345', '9876512345']); kid = r.data.data.sessionToken; assert.equal(r.data.data.status, 'rejected');
    r = await call('apiGetLibrary', [], kid); assert.equal(r.code, 403);
    r = await call('apiSaveUser', [{ id: kidId, name: 'Journey Kid', status: 'pending', batchId: bId, monthlyFee: 0, role: 'admin' }], kid); assert.equal(r.success, true, r.error);
    let row = S.findRowById('users', kidId).obj; assert.equal(row.status, 'pending'); assert.equal(row.role, 'student'); assert.equal(Number(row.monthlyFee), 500);
    r = await call('apiSaveUser', [{ id: kidId, status: 'active' }], kid); assert.equal(S.findRowById('users', kidId).obj.status, 'pending'); // cannot self-approve
    console.log('new student journey tests OK');
  }

  // ---------- R26 tests: linkedExamIds, notto-shotto, Feb 26, range, multiple sibling, noExamNeeded, alerts ----------
  {
    r = await call('apiLoginUser', ['9000000001', 'adminpass']); const adm = r.data.data.sessionToken;

    // 1. notto-shotto test: note "02-notto-shotto-bidhan" with linkedExamIds
    S.saveRow('library', { id: 'fBengali', title: 'Bengali Grammar', type: 'folder', isFolder: 'true' });
    S.saveRow('library', { id: 'exNotto', title: 'বাংলা ব্যাকরণ: ণত্ব ও ষত্ব বিধান (Notto o Shotto Bidhan)', type: 'exam', parentId: 'fBengali' });
    S.saveRow('library', { id: 'noteNotto', title: '02-notto-shotto-bidhan', type: 'note', parentId: 'fBengali', linkedExamIds: ['exNotto'] });

    // 2. Feb, 26 test: Current Affairs note linked to multiple exams (Pt1, Pt2, Pt3)
    S.saveRow('library', { id: 'fCa', title: 'Current Affairs', type: 'folder', isFolder: 'true' });
    S.saveRow('library', { id: 'exFeb1', title: 'Feb, 26 Pt1', type: 'exam', parentId: 'fCa' });
    S.saveRow('library', { id: 'exFeb2', title: 'Feb, 26 Pt2', type: 'exam', parentId: 'fCa' });
    S.saveRow('library', { id: 'exFeb3', title: 'Feb, 26 Pt3', type: 'exam', parentId: 'fCa' });
    S.saveRow('library', { id: 'noteFeb', title: 'February, 2026', type: 'note', parentId: 'fCa', linkedExamIds: ['exFeb1', 'exFeb2', 'exFeb3'] });

    // 3. noExamNeeded test: Formula note
    S.saveRow('library', { id: 'noteFormula', title: 'Percentage Table Formula', type: 'note', noExamNeeded: true });

    // 4. Unmatched note with no link and no exam
    S.saveRow('library', { id: 'noteUnlinked', title: 'Idioms 601-625', type: 'note' });

    // Assign to a new test batch
    const nowIso = new Date().toISOString();
    S.saveRow('batches', {
      id: 'bR26',
      name: 'R26 Test Batch',
      classDay: '6',
      examStartTime: '10:00',
      assignedItemsMap: {
        noteNotto: nowIso,
        noteFeb: nowIso,
        noteFormula: nowIso,
        noteUnlinked: nowIso,
      },
      scheduledStartTimeMap: {}
    });

    const bR26 = S.findRowById('batches', 'bR26').obj;
    const outM = { missing: [] };
    const candidates = _internal.examCandidates ? _internal.examCandidates(bR26, Date.now(), S.readSheet('library'), outM) : [];
    const candIds = candidates.map(c => c.id);

    // Verify notto-shotto exam is returned
    assert.ok(candIds.includes('exNotto'), 'exNotto should be a candidate via linkedExamIds');
    // Verify Feb 26 exams are returned
    assert.ok(candIds.includes('exFeb1') && candIds.includes('exFeb2') && candIds.includes('exFeb3'), 'Feb 26 exams should be candidates via linkedExamIds');
    // Verify formula note is NOT in missing
    assert.ok(!outM.missing.some(m => m.id === 'noteFormula'), 'Formula note should not be in missing');
    // Verify unlinked note IS in missing
    assert.ok(outM.missing.some(m => m.id === 'noteUnlinked'), 'Unlinked note should be in missing');

    // Test Admin Alerts deduplication & noExamNeeded
    const alerts = _internal.checkAndCreateAdminAlerts(Date.now());
    // Formula note should never generate alert
    assert.ok(!alerts.some(a => String(a.message).includes('Percentage Table Formula')), 'Formula note should not generate alert');
    // notto-shotto has exam, so should not generate missing alert
    assert.ok(!alerts.some(a => String(a.message).includes('02-notto-shotto-bidhan')), 'notto-shotto should not generate alert');
    // noteUnlinked should generate at most 1 alert for bR26
    const unlinkedAlerts = alerts.filter(a => a.sourceBatchId === 'bR26' && String(a.message).includes('Idioms 601-625'));
    assert.equal(unlinkedAlerts.length, 1, 'Should have exactly 1 alert for unlinked note');

    // Test apiSetNoteExamLink RPC
    r = await call('apiSetNoteExamLink', ['noteUnlinked', ['exFeb1'], false], adm);
    assert.equal(r.success, true);
    const unlinkedRow = S.findRowById('library', 'noteUnlinked').obj;
    const unlinkedParsed = typeof unlinkedRow.linkedExamIds === 'string' ? JSON.parse(unlinkedRow.linkedExamIds) : unlinkedRow.linkedExamIds;
    assert.deepEqual(unlinkedParsed, ['exFeb1']);

    // Test autoLinkNewExam on exam save:
    S.saveRow('library', { id: 'fSingle', title: 'Single Topic Folder', type: 'folder', isFolder: 'true' });
    S.saveRow('library', { id: 'noteSingle', title: 'Single Note', type: 'note', parentId: 'fSingle' });
    r = await call('apiSaveLibraryItem', [{ title: 'Single Note Exam', type: 'exam', parentId: 'fSingle' }], adm);
    assert.equal(r.success, true);
    const newExId = r.data.data.id;
    const singleRow = S.findRowById('library', 'noteSingle').obj;
    const singleParsed = typeof singleRow.linkedExamIds === 'string' ? JSON.parse(singleRow.linkedExamIds) : singleRow.linkedExamIds;
    assert.ok(singleParsed.includes(newExId), 'autoLinkNewExam should link exam in same single-note folder');

    console.log('R26 tests (linkedExamIds, notto-shotto, Feb 26, noExamNeeded, deduplication, autoLink) OK');
  }

  // ---------- R29 tests: alert auto-resolve, upcoming exam audit, server lock ----------
  {
    r = await call('apiLoginUser', ['9000000001', 'adminpass']); const adm = r.data.data.sessionToken;
    r = await call('apiLoginUser', ['9999999901', 'newpass1']); const stu = r.data.data.sessionToken;

    // 1. Alert auto-resolve test
    S.saveRow('library', { id: 'noteR29', title: 'R29 Missing Note', type: 'note' });
    const nowIso = new Date().toISOString();
    S.saveRow('batches', {
      id: 'bR29',
      name: 'R29 Alert Batch',
      classDay: '6',
      examStartTime: '10:00',
      assignedItemsMap: { noteR29: nowIso },
      scheduledStartTimeMap: {}
    });

    // Run alerts: should create 1 alert
    let alerts = _internal.checkAndCreateAdminAlerts(Date.now());
    let r29Alerts = S.readSheet('notifications').filter(n => n.type === 'admin_alert' && n.sourceBatchId === 'bR29');
    assert.equal(r29Alerts.length, 1, 'Should create 1 alert for missing note');

    // Auto-resolve via linkedExamIds: link noteR29 to an exam directly in DB
    S.saveRow('library', { id: 'exR29', title: 'R29 Linked Exam', type: 'exam' });
    S.updateRow('library', 'noteR29', { linkedExamIds: JSON.stringify(['exR29']) });

    // Run alerts again: checkAndCreateAdminAlerts should auto-delete the alert
    alerts = _internal.checkAndCreateAdminAlerts(Date.now());
    assert.ok(alerts.deleted && alerts.deleted.some(d => d.id === r29Alerts[0].id), 'Alert should be in alerts.deleted');
    r29Alerts = S.readSheet('notifications').filter(n => n.type === 'admin_alert' && n.sourceBatchId === 'bR29');
    assert.equal(r29Alerts.length, 0, 'Alert should be auto-deleted from sheet notifications');

    // 2. Upcoming exam audit and server lock test
    const futureDate = '2026-12-31';
    const futureTime = '10:00';
    const futureStartIso = _internal.examStartIso(futureDate, futureTime);

    // Schedule exam for student batch b1
    S.updateRow('batches', 'b1', {
      assignedItemsMap: JSON.stringify({ exR29: nowIso }),
      scheduledStartTimeMap: JSON.stringify({ exR29: futureStartIso })
    });
    S.saveRow('notifications', {
      type: 'exam_request',
      status: 'scheduled',
      batchId: 'b1',
      batchName: 'TEST',
      examDate: futureDate,
      examStartTime: futureTime,
      startIso: futureStartIso,
      examIds: JSON.stringify(['exR29'])
    });

    // Run audit
    const auditRes = await call('apiAuditUpcomingExams', [], adm);
    assert.equal(auditRes.success, true);
    const audited = auditRes.data.data.find(a => a.examId === 'exR29');
    assert.ok(audited, 'exR29 should be audited');
    assert.equal(audited.inMap, true);
    assert.equal(audited.timeOk, true);
    assert.equal(audited.visible, true);
    assert.equal(audited.status, '✓');

    // Server lock test: student requesting locked exam
    const lockRes = await call('apiGetLibraryItemDetails', ['exR29'], stu);
    assert.equal(lockRes.success, false);
    assert.equal(lockRes.locked, true);
    assert.equal(lockRes.code, 403);
    assert.ok(/এই পরীক্ষা খুলবে/.test(lockRes.error));

    // Admin requesting locked exam: lock bypassed
    const adminExamRes = await call('apiGetLibraryItemDetails', ['exR29'], adm);
    assert.equal(adminExamRes.success, true);
    assert.equal(adminExamRes.data.data.id, 'exR29');

    // Clean up test batch b1 schedule
    S.updateRow('batches', 'b1', { assignedItemsMap: '{}', scheduledStartTimeMap: '{}' });

    console.log('R29 tests (alert auto-resolve, upcoming exam audit, server lock) OK');
  }

  // =========================================================================
  // R31 tests: Auto-cleanup of notifications + Weekly Exam Results Reset
  // =========================================================================
  {
    S.deleteWhere('notifications', () => true);
    // (a), (b), (c): Notification cleanup tests
    const dateStr = '2026-10-10'; // Saturday
    const bMorningId = 'bSlotMorning';
    const bAfternoonId = 'bSlotAfternoon';

    S.saveRow('batches', { id: bMorningId, name: 'Morning Batch', assignedItemsMap: '{}', scheduledStartTimeMap: '{}', examStartTime: '09:05' });
    S.saveRow('batches', { id: bAfternoonId, name: 'Afternoon Batch', assignedItemsMap: '{}', scheduledStartTimeMap: '{}', examStartTime: '14:05' });

    // 09:05 IST start time
    const startIsoMorning = _internal.examStartIso(dateStr, '09:05');
    // 14:05 IST start time
    const startIsoAfternoon = _internal.examStartIso(dateStr, '14:05');

    S.saveRow('notifications', {
      id: 'notif_morn',
      type: 'exam_request',
      batchId: bMorningId,
      examDate: dateStr,
      examStartTime: '09:05',
      startIso: startIsoMorning,
      status: 'scheduled'
    });

    S.saveRow('notifications', {
      id: 'notif_aft',
      type: 'exam_request',
      batchId: bAfternoonId,
      examDate: dateStr,
      examStartTime: '14:05',
      startIso: startIsoAfternoon,
      status: 'scheduled'
    });

    S.saveRow('notifications', {
      id: 'notif_admin_alert',
      type: 'admin_alert',
      batchId: 'admin',
      message: 'Some alert'
    });

    // Test at start + 59 min: 10:04:00 IST (< 60 mins)
    const time1004Ms = new Date(dateStr + 'T10:04:00+05:30').getTime();
    const clean1004 = _internal.cleanupExpiredExamNotifications(time1004Ms);
    assert.equal(clean1004.deleted, 0, 'No notification should be deleted at start + 59 min');
    assert.ok(S.findRowById('notifications', 'notif_morn'), '(a) 9:05 notification must still exist at 10:04');
    assert.ok(S.findRowById('notifications', 'notif_aft'), '(b) Afternoon notification must still exist');
    assert.ok(S.findRowById('notifications', 'notif_admin_alert'), '(c) admin_alert must not be deleted');

    // Test at start + 61 min: 10:06:00 IST (> 60 mins)
    const time1006Ms = new Date(dateStr + 'T10:06:00+05:30').getTime();
    const clean1006 = _internal.cleanupExpiredExamNotifications(time1006Ms);
    assert.equal(clean1006.deleted, 1, 'Exactly 1 notification should be deleted at 10:06');
    assert.equal(S.findRowById('notifications', 'notif_morn'), null, '(a) 9:05 notification must be deleted at 10:06');
    assert.ok(S.findRowById('notifications', 'notif_aft'), '(b) Other batch notification must NOT be deleted');
    assert.ok(S.findRowById('notifications', 'notif_admin_alert'), '(c) admin_alert must NOT be deleted');

    // Clean up remaining test notifications
    S.deleteRow('notifications', 'notif_aft');
    S.deleteRow('notifications', 'notif_admin_alert');

    // (d): Saturday weekly reset timing: 6:59 AM vs 7:00 AM vs 7:15 AM
    S.delProp('lastWeeklyResetDate');
    S.deleteWhere('examResults', () => true);
    S.deleteWhere('examSessions', () => true);
    S.saveRow('examResults', { id: 'rReset1', examId: 'lib1', studentId: 'stu1', score: 10 });
    S.saveRow('examResults', { id: 'rReset2', examId: 'lib1', studentId: 'stu2', score: 20 });
    S.saveRow('examSessions', { id: 'sessActive', isActive: true, createdAt: new Date(dateStr + 'T06:00:00+05:30').toISOString() });
    S.saveRow('examSessions', { id: 'sessOld', isActive: false, createdAt: new Date('2026-10-01T00:00:00Z').toISOString() });

    // Saturday 06:59:59 IST
    const sat659Ms = new Date(dateStr + 'T06:59:59+05:30').getTime();
    const reset659 = _internal.checkAndRunWeeklyReset(sat659Ms);
    assert.equal(reset659, null, '(d) Saturday 6:59 must NOT reset');
    assert.equal(S.readSheet('examResults').length, 2, 'Results must still exist at 6:59');

    // Saturday 07:00:00 IST
    const sat700Ms = new Date(dateStr + 'T07:00:00+05:30').getTime();
    const reset700 = _internal.checkAndRunWeeklyReset(sat700Ms);
    assert.ok(reset700 && reset700.success, '(d) Saturday 7:00 MUST reset');
    assert.equal(S.readSheet('examResults').length, 0, 'All examResults must be wiped after reset');
    assert.equal(S.findRowById('examSessions', 'sessOld'), null, 'Old exam session must be deleted');
    assert.ok(S.findRowById('examSessions', 'sessActive'), 'Active recent exam session must be kept');
    assert.equal(S.getProp('lastWeeklyResetDate'), dateStr, 'lastWeeklyResetDate prop must be set');

    // Saturday 07:15:00 IST (second attempt on the same day)
    const sat715Ms = new Date(dateStr + 'T07:15:00+05:30').getTime();
    const reset715 = _internal.checkAndRunWeeklyReset(sat715Ms);
    assert.equal(reset715, null, '(d) Saturday 7:15 must NOT run second time on same day');

    // (e): Reset does NOT affect series next-set auto-scheduling
    const bSeriesBatch = {
      id: 'bSeriesTest',
      name: 'Sunday Morning',
      assignedItemsMap: JSON.stringify({ p1: '2026-10-01T00:00:00.000Z', c1: '2026-10-01T00:00:00.000Z' }),
      scheduledStartTimeMap: JSON.stringify({ p1: '2026-10-01T00:00:00.000Z', c1: '2026-10-01T00:00:00.000Z' }),
    };
    S.saveRow('batches', bSeriesBatch);
    const libSeries = [
      { id: 'p1', title: 'Passage 1', type: 'exam', isActive: true },
      { id: 'p2', title: 'Passage 2', type: 'exam', isActive: true },
      { id: 'c1', title: 'Cloze Test 1', type: 'exam', isActive: true },
      { id: 'c2', title: 'Cloze Test 2', type: 'exam', isActive: true },
    ];
    const seriesBefore = _internal.seriesNext(bSeriesBatch, libSeries);
    assert.deepEqual(seriesBefore.map(x => x.id), ['p2', 'c2']);

    // Perform manual reset
    _internal.runWeeklyReset(sat700Ms, true);

    // Series next check after reset
    const seriesAfter = _internal.seriesNext(bSeriesBatch, libSeries);
    assert.deepEqual(seriesAfter.map(x => x.id), ['p2', 'c2'], '(e) Next series set must remain identical before and after reset');

    // Admin RPC apiResetAllExamResults
    S.saveRow('examResults', { id: 'rAdminTest', examId: 'lib1', studentId: 'stu1', score: 50 });
    const stuSession = (await call('apiLoginUser', ['9999999901', 'newpass1'])).data.data.sessionToken;
    const admSession = (await call('apiLoginUser', ['9000000001', 'adminpass'])).data.data.sessionToken;
    const stuResetRes = await call('apiResetAllExamResults', [], stuSession);
    assert.equal(stuResetRes.code, 403, 'Student cannot reset all exam results');
    const admResetRes = await call('apiResetAllExamResults', [], admSession);
    assert.equal(admResetRes.success, true, 'Admin can reset all exam results');
    assert.equal(S.readSheet('examResults').length, 0, 'Results must be wiped by admin call');

    console.log('R31 tests (notification cleanup, weekly reset timing, series preservation, admin reset) OK');
  }

  // ---------- R55: content hash in library updatedAt ----------
  {
    const stuTokFresh = (await call('apiLoginUser', ['9999999901', 'newpass1'])).data.data.sessionToken;

    // (a) library summary updatedAt contains "|" and differs when quizData changes
    S.saveRow('library', {
      id: 'r55_test_exam',
      title: 'R55 Test Exam',
      type: 'exam',
      isFolder: 'false',
      quizData: '{"q":[1,2,3]}',
      createdAt: '2026-10-24T10:00:00.000Z',
      updatedAt: '2026-10-24T10:00:00.000Z'
    });
    _internal.invalidateLibraryCache();

    let libRes = await call('apiGetLibrary', [], stuTokFresh);
    const item1 = libRes.data.data.find(x => x.id === 'r55_test_exam');
    assert.ok(item1, 'r55_test_exam must be present in library summary');
    assert.ok(item1.updatedAt && item1.updatedAt.includes('|'), '(a) library summary updatedAt must contain "|"');
    const ver1 = item1.updatedAt;

    // (b) apiGetLibraryItemDetails returns the same version string as the summary for that id
    const detRes1 = await call('apiGetLibraryItemDetails', ['r55_test_exam'], stuTokFresh);
    assert.equal(detRes1.success, true);
    assert.equal(detRes1.data.data.updatedAt, ver1, '(b) apiGetLibraryItemDetails returns the exact same version string as the summary');

    // (a continued) differs when quizData changes
    const baseUpdatedAt = item1.updatedAt.split('|')[0];
    S.updateRow('library', 'r55_test_exam', { quizData: '{"q":[4,5,6]}', updatedAt: baseUpdatedAt });
    _internal.invalidateLibraryCache();

    libRes = await call('apiGetLibrary', [], stuTokFresh);
    const item2 = libRes.data.data.find(x => x.id === 'r55_test_exam');
    assert.ok(item2.updatedAt && item2.updatedAt.includes('|'), 'updatedAt must contain "|" after quizData change');
    assert.notEqual(item2.updatedAt, ver1, '(a) library summary updatedAt must differ when quizData changes');

    // (b continued) details matches updated summary
    const detRes2 = await call('apiGetLibraryItemDetails', ['r55_test_exam'], stuTokFresh);
    assert.equal(detRes2.data.data.updatedAt, item2.updatedAt, '(b) details matches updated summary version string');

    // (c) saving an item does not store "|" in updatedAt
    const rSavePiped = await call('apiSaveLibraryItem', [{
      id: 'r55_test_exam',
      title: 'R55 Renamed Exam',
      updatedAt: '2026-10-24T12:00:00.000Z|deadbeef12'
    }], adminTok);
    assert.equal(rSavePiped.success, true);
    const rowInStore = S.findRowById('library', 'r55_test_exam');
    assert.ok(rowInStore && rowInStore.obj && rowInStore.obj.updatedAt, 'item must have updatedAt in store');
    assert.ok(!rowInStore.obj.updatedAt.includes('|'), '(c) saving an item must not store "|" in updatedAt in the database');

    // Clean up
    S.deleteRow('library', 'r55_test_exam');
    _internal.invalidateLibraryCache();
    console.log('R55 tests (contentVer hash in summary, details match, save strips pipe) OK');
  }

  // =========================================================================
  // R71 tests: allExams, picking, edit, sender restriction, admin delete, batch auto-cleanup
  // =========================================================================
  {
    const { DatabaseSync } = require('node:sqlite');

    // 1. allExams has >600 entries on a copy of _dbcopy/r70u_live.db, includes Math, English, GK, Reasoning, no bank/slst
    const liveDbPath = path.resolve(__dirname, '../../_dbcopy/r70u_live.db');
    if (fs.existsSync(liveDbPath)) {
      const liveDb = new DatabaseSync(liveDbPath, { readOnly: true });
      const libRows = liveDb.prepare("SELECT data FROM rows WHERE sheet = 'library'").all().map(r => JSON.parse(r.data));
      liveDb.close();

      const allEx = _internal.getAllExamsList(libRows);
      assert.ok(allEx.length > 600, 'allExams must have > 600 entries on live copy (found ' + allEx.length + ')');
      const subs = new Set(allEx.map(x => x.subject));
      assert.ok(subs.has('Math'), 'allExams includes Math');
      assert.ok(subs.has('English'), 'allExams includes English');
      assert.ok(subs.has('GK'), 'allExams includes GK');
      assert.ok(subs.has('Reasoning'), 'allExams includes Reasoning');

      const bankRegex = /bank|banking|ibps|sbi|rbi|slst/i;
      for (const x of allEx) {
        assert.ok(!bankRegex.test(x.title), 'no bank title: ' + x.title);
        assert.ok(!bankRegex.test(x.folderPath), 'no bank path: ' + x.folderPath);
      }

      // R72 check on live copy: Cloze Test 2 before Cloze Test 10
      const liveIdx2 = allEx.findIndex(x => x.title === 'Cloze Test 2');
      const liveIdx10 = allEx.findIndex(x => x.title === 'Cloze Test 10');
      if (liveIdx2 !== -1 && liveIdx10 !== -1) {
        assert.ok(liveIdx2 < liveIdx10, 'allExams has "Cloze Test 2" before "Cloze Test 10" on live copy');
      }
    }

    // R72 test: allExams natural sort has "Cloze Test 2" before "Cloze Test 10"
    {
      const dummyLibR72 = [
        { id: 'fRootR72', title: "STUDENT'S EXAM", isFolder: true, isActive: true },
        { id: 'fEnR72', title: 'English', parentId: 'fRootR72', isFolder: true, isActive: true },
        { id: 'fCtR72', title: 'Cloze Test', parentId: 'fEnR72', isFolder: true, isActive: true },
        { id: 'exCt10', title: 'Cloze Test 10', parentId: 'fCtR72', quizData: '[]', isActive: true },
        { id: 'exCt2', title: 'Cloze Test 2', parentId: 'fCtR72', quizData: '[]', isActive: true },
        { id: 'exCt1', title: 'Cloze Test 1', parentId: 'fCtR72', quizData: '[]', isActive: true },
        { id: 'exCt100', title: 'Cloze Test 100', parentId: 'fCtR72', quizData: '[]', isActive: true },
      ];
      _internal.invalidateLibraryCache();
      const sortedDummy = _internal.getAllExamsList(dummyLibR72);
      const pos2 = sortedDummy.findIndex(x => x.title === 'Cloze Test 2');
      const pos10 = sortedDummy.findIndex(x => x.title === 'Cloze Test 10');
      assert.ok(pos2 !== -1 && pos10 !== -1 && pos2 < pos10, 'allExams has "Cloze Test 2" before "Cloze Test 10"');
      _internal.invalidateLibraryCache();
    }

    // Set up test batch, student and exams for tests 2-6
    S.saveRow('batches', { id: 'bR71', name: 'Sunday Morning', classDay: '0', examStartTime: '08:05', assignedItemsMap: {}, scheduledStartTimeMap: {} });
    S.saveRow('users', { id: 'stuR71', phone: '9999999971', role: 'student', status: 'active', batchId: 'bR71', passcode: _internal.hashPasscode('pass71', 'salt71'), salt: 'salt71', tokenVersion: 1 });
    r = await call('apiLoginUser', ['9999999971', 'pass71']);
    const stu71Tok = r.data.data.sessionToken;

    // Library items
    S.saveRow('library', { id: 'fR71Root', title: "STUDENT'S EXAM", type: 'folder', isFolder: 'true', isActive: 'true' });
    S.saveRow('library', { id: 'fR71Math', title: 'Math', type: 'folder', parentId: 'fR71Root', isFolder: 'true', isActive: 'true' });
    S.saveRow('library', { id: 'fR71Note', title: 'Chapter R71', type: 'folder', isFolder: 'true', isActive: 'true' });
    S.saveRow('library', { id: 'noteR71', title: 'Note R71', type: 'note', parentId: 'fR71Note', isActive: 'true', linkedExamIds: JSON.stringify(['exR71Hw']) });
    S.saveRow('library', { id: 'exR71Hw', title: 'Exam R71 HW', type: 'exam', parentId: 'fR71Note', isActive: 'true', quizData: '[{"q":1}]' });
    S.saveRow('library', { id: 'exR71NonHw', title: 'Exam R71 NonHW', type: 'exam', parentId: 'fR71Math', isActive: 'true', quizData: '[{"q":1}]' });
    S.saveRow('library', { id: 'exR71New', title: 'Exam R71 New', type: 'exam', parentId: 'fR71Math', isActive: 'true', quizData: '[{"q":1}]' });

    const nowIso71 = new Date().toISOString();
    S.updateRow('batches', 'bR71', { assignedItemsMap: { noteR71: nowIso71 } });
    _internal.invalidateLibraryCache();

    // 2. Student creates request with 1 hw exam and 1 non-hw exam -> both scheduled
    // next Sunday (IST) so this test never falls into the past (was hard-coded 2026-11-15)
    const sunDate71 = (() => { const d = new Date(Date.now() + 19800000); d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7 || 7)); return d.toISOString().slice(0, 10); })();
    r = await call('apiCreateExamNotification', [{
      batchId: 'bR71',
      examDate: sunDate71,
      examStartTime: '08:05',
      examIds: ['exR71Hw', 'exR71NonHw']
    }], stu71Tok);
    assert.equal(r.success, true, r.error);
    const req71Id = r.data.data.id;
    assert.equal(r.data.data.status, 'scheduled');

    r = await call('apiGetBatches', [], adminTok);
    let bRow = r.data.data.find(b => b.id === 'bR71');
    const expStart71 = _internal.examStartIso(sunDate71, '08:05');
    assert.ok(bRow.assignedItemsMap.exR71Hw, 'hw exam assigned');
    assert.ok(bRow.assignedItemsMap.exR71NonHw, 'non-hw exam assigned');
    assert.equal(bRow.scheduledStartTimeMap.exR71Hw, expStart71, 'hw exam scheduled');
    assert.equal(bRow.scheduledStartTimeMap.exR71NonHw, expStart71, 'non-hw exam scheduled');

    // 3. Student edits before start: removed exam's access removed; new exam scheduled
    r = await call('apiUpdateExamNotification', [{
      id: req71Id,
      examDate: sunDate71,
      examStartTime: '08:05',
      examIds: ['exR71Hw', 'exR71New']
    }], stu71Tok);
    assert.equal(r.success, true, r.error);

    r = await call('apiGetBatches', [], adminTok);
    bRow = r.data.data.find(b => b.id === 'bR71');
    assert.equal(bRow.assignedItemsMap.exR71NonHw, undefined, 'removed exam access gone');
    assert.equal(bRow.scheduledStartTimeMap.exR71NonHw, undefined, 'removed exam schedule gone');
    assert.ok(bRow.assignedItemsMap.exR71New, 'new exam assigned');
    assert.equal(bRow.scheduledStartTimeMap.exR71New, expStart71, 'new exam scheduled');
    assert.ok(bRow.assignedItemsMap.exR71Hw, 'hw exam still assigned');

    // 4. Student edits after start: 403
    S.updateRow('notifications', req71Id, { startIso: '2026-01-01T02:35:00.000Z' });
    r = await call('apiUpdateExamNotification', [{
      id: req71Id,
      examDate: sunDate71,
      examStartTime: '08:05',
      examIds: ['exR71Hw']
    }], stu71Tok);
    assert.equal(r.success, false);
    assert.equal(r.code, 403);
    assert.equal(r.error, 'পরীক্ষা শুরু হয়ে গেছে — আর বদলানো যাবে না');

    // 4b. Student edits setting a past time -> "এই সময় পেরিয়ে গেছে — ভবিষ্যতের সময় দিন", Admin not limited
    S.updateRow('notifications', req71Id, { startIso: '2099-01-01T02:35:00.000Z', examDate: '2099-01-01', examStartTime: '08:05' });
    const todayDateOnly = new Date().toISOString().slice(0, 10);
    r = await call('apiUpdateExamNotification', [{
      id: req71Id,
      examDate: todayDateOnly,
      examStartTime: '00:01',
      examIds: ['exR71Hw']
    }], stu71Tok);
    assert.equal(r.success, false);
    assert.equal(r.error, 'এই সময় পেরিয়ে গেছে — ভবিষ্যতের সময় দিন');

    r = await call('apiUpdateExamNotification', [{
      id: req71Id,
      examDate: todayDateOnly,
      examStartTime: '00:01',
      examIds: ['exR71Hw']
    }], adminTok);
    assert.equal(r.success, true);

    // 5. Student deletes plain message -> 403. Admin deletes -> OK
    r = await call('apiCreateNotification', [{ title: 'Student Doubt', message: 'Question about syllabus' }], stu71Tok);
    assert.equal(r.success, true);
    const plainId = r.data.data.id;
    assert.equal(r.data.data.ownerBatchId, 'bR71', 'ownerBatchId stored on student message');

    r = await call('apiDeleteNotification', [plainId], stu71Tok);
    assert.equal(r.success, false);
    assert.equal(r.code, 403);
    assert.equal(r.error, 'শুধু Admin notification মুছতে পারেন');

    r = await call('apiDeleteNotification', [plainId], adminTok);
    assert.equal(r.success, true);

    // 6. cleanupBatchNotifications
    S.deleteRow('notifications', req71Id);
    S.saveRow('batches', { id: 'bR71Other', name: 'Shonibar Sakal', classDay: '6', examStartTime: '09:05', assignedItemsMap: {}, scheduledStartTimeMap: {} });

    const startIsoBatch = _internal.examStartIso(sunDate71, '08:05');
    S.saveRow('notifications', {
      id: 'nR71Exam',
      type: 'exam_request',
      batchId: 'bR71',
      examDate: sunDate71,
      examStartTime: '08:05',
      startIso: startIsoBatch,
      status: 'scheduled'
    });
    S.saveRow('notifications', {
      id: 'nR71Plain',
      type: 'student_to_admin',
      batchId: 'admin',
      ownerBatchId: 'bR71',
      message: 'student plain msg'
    });
    S.saveRow('notifications', {
      id: 'nR71AdminToBatch',
      type: 'admin_to_batch',
      batchId: 'bR71',
      message: 'batch notice'
    });
    S.saveRow('notifications', {
      id: 'nR71OtherBatch',
      type: 'admin_to_batch',
      batchId: 'bR71Other',
      message: 'other batch notice'
    });
    S.saveRow('notifications', {
      id: 'nR71All',
      type: 'broadcast',
      batchId: 'all',
      message: 'broadcast to all'
    });

    S.updateRow('batches', 'bR71', {
      assignedItemsMap: { exKeepR71: nowIso71 },
      scheduledStartTimeMap: { exKeepR71: startIsoBatch }
    });
    S.saveRow('examResults', { id: 'resR71', examId: 'exKeepR71', studentId: 'stuR71', score: 95 });
    const resultsCountBefore = S.readSheet('examResults').length;

    // 6a: start + 59 min (09:04 IST): nothing deleted
    const t59 = new Date(sunDate71 + 'T09:04:00+05:30').getTime();
    const c59 = _internal.cleanupBatchNotifications(t59);
    assert.equal(c59.deleted, 0, 'at start + 59 min: 0 deleted');
    assert.ok(S.findRowById('notifications', 'nR71Exam'), 'exam request exists at +59m');
    assert.ok(S.findRowById('notifications', 'nR71Plain'), 'plain msg exists at +59m');

    // 6b: start + 61 min (09:06 IST): all of that batch deleted
    const t61 = new Date(sunDate71 + 'T09:06:00+05:30').getTime();
    const c61 = _internal.cleanupBatchNotifications(t61);
    assert.equal(c61.deleted, 3, 'at start + 61 min: 3 deleted');
    assert.equal(S.findRowById('notifications', 'nR71Exam'), null, 'exam request deleted');
    assert.equal(S.findRowById('notifications', 'nR71Plain'), null, 'plain msg deleted');
    assert.equal(S.findRowById('notifications', 'nR71AdminToBatch'), null, 'admin to batch deleted');

    // 6c: another batch's and batchId 'all' stay
    assert.ok(S.findRowById('notifications', 'nR71OtherBatch'), 'other batch notification stays');
    assert.ok(S.findRowById('notifications', 'nR71All'), 'batchId all stays');

    // 6d: exam stays in assignedItemsMap and scheduledStartTimeMap
    const bFinal = S.findRowById('batches', 'bR71').obj;
    const finalAssigned = typeof bFinal.assignedItemsMap === 'string' ? JSON.parse(bFinal.assignedItemsMap || '{}') : (bFinal.assignedItemsMap || {});
    const finalSched = typeof bFinal.scheduledStartTimeMap === 'string' ? JSON.parse(bFinal.scheduledStartTimeMap || '{}') : (bFinal.scheduledStartTimeMap || {});
    assert.ok(finalAssigned.exKeepR71, 'exam stays in assignedItemsMap');
    assert.equal(finalSched.exKeepR71, startIsoBatch, 'exam stays in scheduledStartTimeMap');

    // 6e: examResults row count unchanged
    assert.equal(S.readSheet('examResults').length, resultsCountBefore, 'examResults count unchanged');

    // Cleanup R71 test rows
    S.deleteRow('batches', 'bR71');
    S.deleteRow('batches', 'bR71Other');
    S.deleteRow('users', 'stuR71');
    S.deleteRow('notifications', 'nR71OtherBatch');
    S.deleteRow('notifications', 'nR71All');
    S.deleteRow('examResults', 'resR71');
    S.deleteRow('library', 'fR71Root');
    S.deleteRow('library', 'fR71Math');
    S.deleteRow('library', 'fR71Note');
    S.deleteRow('library', 'noteR71');
    S.deleteRow('library', 'exR71Hw');
    S.deleteRow('library', 'exR71NonHw');
    S.deleteRow('library', 'exR71New');
    _internal.invalidateLibraryCache();
    console.log('R71 tests (allExams, picking, edit, sender restriction, admin delete, batch auto-cleanup) OK');
  }

  // transaction rollback: failing write leaves no partial data
  const before = S.counts();
  try { S.tx(() => { S.saveRow('payments', { x: 1 }); throw new Error('boom'); }); } catch (e) {}
  assert.deepEqual(S.counts(), before);

  // speed
  for (let i = 0; i < 2000; i++) S.saveRow('examResults', { examId: 'e' + (i % 50), studentId: 's' + (i % 90), answersJSON: 'x'.repeat(2000) });
  let t = Date.now(); for (let i = 0; i < 20; i++) await call('apiGetExamResults', [], adminTok);
  console.log('apiGetExamResults avg ms (2000 rows):', (Date.now() - t) / 20);
  t = Date.now(); for (let i = 0; i < 50; i++) await call('apiLoginUser', ['9000000001', 'adminpass']);
  console.log('apiLoginUser avg ms:', (Date.now() - t) / 50);
  console.log('ALL TESTS PASSED');
})().catch(e => { console.error('TEST FAILED', e); process.exit(1); });
