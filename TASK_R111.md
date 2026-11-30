# TASK R111 — 78 more Verified GK sets + 19 question fixes. DATA ONLY. PRE-APPROVED LIVE DATA UPLOAD. Do it now, do not stop to ask.
Follow AGENTS.md. Use `ssh -n`. Use THIS file only. No code change, no backend rebuild, no Vercel deploy.

## What Claude did
- Claude checked live after R110 himself:
  - `r110_live.db` matches his tested result row for row (only `updatedAt` differs);
  - the audit is CLEAN (18022 questions);
  - 141 Verified sets;
  - `/health` is 200;
  - the live Vercel chunk names match the local R110 build.
- Claude un-shuffled the B11–B26 answers. Gemini disagreed with the key on 58 questions (not 3). Claude judged each one:
  - **Key was wrong, now fixed (12):** B2412, B2414, B2522, B2533, B2746, B2749, B2830, B3445, B3564 (Bengali answer letter did not match the Bengali option order).
  - **Ambiguous or broken question, rewritten or replaced (10):** B2244, B2250, B2260 (missing list / changing data), B2434, B2624, B2628, B3385, B3400, B3433, B3567.
  - **Key was right, Gemini wrong:** the rest; no change.
- 3 Bengali grammar sets have too many wrong keys (Karok 14/20, Somas 8/20, Bachyo 7/20). They are NOT renamed and will be rewritten in R112.
- `tools/r111/r111_ops.json` has 97 ops (19 edits, 78 renames). On a copy of `r110_live.db`, `tools/r107/apply_ops.py` prints `ops {'edit': 19, 'rename': 78} rows 78`. The audit is CLEAN (18022), and the Verified count becomes 219.
- md5 of `tools/r111/r111_ops.json`: `4efda0f55ddcbba4a8fdb4fb8ed408d7`.

## Steps
1. **Check the file.** `md5sum tools/r111/r111_ops.json` must equal the value above.
2. **Back up.** Take `VACUUM INTO backups/mc2_pre_r111_<ts>.db` and copy it to `/data/backup/` and local `_dbcopy/`.
3. **Data.**
   - Pull the live DB as `_dbcopy/r111_before.db` and make a work copy.
   - Run `python -X utf8 tools/r107/apply_ops.py <work copy> tools/r111/r111_ops.json`. It must print exactly `ops {'edit': 19, 'rename': 78} rows 78`.
   - The audit on the work copy must be CLEAN (18022). The count of titles containing "— Verified (" must be 219.
   - Apply the 78 changed rows on live in ONE transaction, checking each row equals `before` (same method as R110 `apply_live.py`).
   - Run a WAL checkpoint and `docker restart mc-api-v2`. Here a restart is correct, because only data changed.
   - `/health` must be 200 with library=1415.
4. **Verify live.**
   - Pull `_dbcopy/r111_live.db` AFTER the restart.
   - `claude_audit` must be CLEAN with 18022 questions.
   - The Verified count must be 219.
5. **Commit and push.**
   - Commit only `tools/r111/*` and `TASK_R111.md`.
   - Message: `data(r111): 78 GK chapter sets verified; 19 question fixes`.
6. **Continue solving.**
   - Solve `R107_CHECK/in/B27.json`, `B28.json` and `B29.json` (same rules as before, full question text, no keyword rules).
   - Stop after a COMPLETE file if the quota ends.
7. **Report.** Write `R111_REPORT.md` (at most 6 lines): the md5 check, the apply output, the audit, the Verified count, `/health`, and the B files done.
