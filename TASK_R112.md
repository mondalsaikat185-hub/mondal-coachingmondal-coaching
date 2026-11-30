# TASK R112 — last 18 GK chapter sets Verified + 72 question fixes. DATA ONLY. PRE-APPROVED LIVE DATA UPLOAD. Do it now, do not stop to ask.
Follow AGENTS.md. Use `ssh -n`. Use THIS file only. No code change, no backend rebuild, no Vercel deploy.

## What Claude did
- Claude un-shuffled the B27–B29 answers and compared them with the keys. There were 27 disagreements.
  - Many came from YOUR solve being shifted by one question: in B3693–B3695, B3773–B3775 and B3807–B3824 the `work` text belongs to the neighbouring question.
  - Next time, keep each answer next to its own question text. Never type answers into a separate list.
- Claude judged every disagreement and also checked by hand the questions where the shift made the check meaningless.
- Fixes in `tools/r112/r112_ops.json` (90 ops: 72 edits + 18 renames):
  - 3 Bengali grammar sets (Karok, Somas, Bachyo): 29 questions fixed (wrong keys, ambiguous statements, two-correct-option questions).
  - Bagdhara and Shabdovandar: 7 questions fixed or replaced.
  - ICDS: 6 key or question fixes, plus 2 Bengali option labels.
  - Eye Care: 1 off-topic question replaced.
  - "Central & WB Welfare Schemes": all 20 questions were West Bengal geography. They are replaced with 20 new questions on the schemes.
  - "Political Participation & Reservation": all 16 were off-topic. They are replaced with 16 new questions on the topic.
  - 18 sets renamed "— Verified (N Qs)".
- On a copy of `r111_live.db`, `tools/r107/apply_ops.py` prints `ops {'edit': 72, 'rename': 18} rows 18`. The audit is CLEAN (18022), and the Verified count becomes 237.
- md5 of `tools/r112/r112_ops.json`: `481312030c950a5a9840e1de522eacaf`.

## Steps
1. **Check the file.** `md5sum tools/r112/r112_ops.json` must equal the value above.
2. **Back up.** Take `VACUUM INTO backups/mc2_pre_r112_<ts>.db` and copy it to `/data/backup/` and local `_dbcopy/`.
3. **Data.**
   - Pull the live DB as `_dbcopy/r112_before.db` and make a work copy.
   - Run `python -X utf8 tools/r107/apply_ops.py <work copy> tools/r112/r112_ops.json`. It must print exactly `ops {'edit': 72, 'rename': 18} rows 18`.
   - The audit on the work copy must be CLEAN (18022). The count of titles containing "— Verified (" must be 237.
   - Apply the 18 changed rows on live in ONE transaction, checking each row equals `before` (same method as R111).
   - Run a WAL checkpoint and `docker restart mc-api-v2`.
   - `/health` must be 200 with library=1415.
4. **Verify live.**
   - Pull `_dbcopy/r112_live.db` AFTER the restart.
   - The audit must be CLEAN (18022).
   - The Verified count must be 237.
5. **Commit and push.**
   - Commit only `tools/r112/*` and `TASK_R112.md`.
   - Message: `data(r112): last 18 GK chapter sets verified; 72 question fixes`.
6. **Report.** Write `R112_REPORT.md` (at most 5 lines): the md5 check, the apply output, the audit, the Verified count, and `/health`.
