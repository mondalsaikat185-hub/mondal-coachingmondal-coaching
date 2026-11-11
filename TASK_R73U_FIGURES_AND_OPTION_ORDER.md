# TASK R73U — Upload harder Counting-of-Figures sets, top up 2 short old sets, fix Bengali option order. PRE-APPROVED LIVE UPLOAD. Do it now.
Follow AGENTS.md and the house rules. Use `ssh -n`.

## What Claude checked
- **2 new sets** go in "Counting of Figures":
  - Part 3: Complex Triangles;
  - Part 4: Squares, Rectangles & Mixed.

  They are harder and varied (12–13 hard per set).
- **11 extra hard figure questions** fill the old "Counting of Figures: Set 2" (19 → 30).
- **2 mirror questions** fill the old "Non-Verbal Reasoning: Set 1" (28 → 30).
- **Every figure count was computed twice**, by two different counting programs (`tools/r73/r73_count.py` and `tools/r67/r67_figcheck.py`), and both agree on all 51.
- **Bug fix: Bengali option order.** In 195 questions in 17 old exams, the Bengali options are the same as the English ones but in a different ORDER. `correctIndex` follows English, so in Bengali mode the wrong option was marked correct. The script re-orders `options_bn` to match English and keeps the Bengali text.
- **Tested** on `_dbcopy/r71d_live.db`. It prints `R73 valid: … 195 Bengali option lists to re-order in 17 exams`, then `R73 applied OK: 2 new sets, old sets now 30 and 30 Qs, 17 exams updated`. The audit is CLEAN (14,958).

Do NOT edit the files. If anything fails, STOP and report the exact message.

## Steps
1. **Back up.**
   - Take a fresh live `VACUUM INTO backups/mc2_pre_r73u_<ts>.db`.
   - Copy it to `/data/backup/` and to local `_dbcopy/`.
   - Pull it as `_dbcopy/r73u_before.db`, then copy that file to `_dbcopy/r73u_work.db`.
2. **Apply on the work copy.**
   - Run `python -X utf8 tools/r73/r73_build.py _dbcopy/r73u_work.db verify73/r73_sets.json`. It takes about 1–2 minutes.
   - It must print the two lines above.
3. **Audit and diff.**
   - `claude_audit` on the work copy must be CLEAN.
   - Exactly 2 NEW library rows and 17 CHANGED library rows; nothing else changed.
4. **Write to live, in ONE transaction.**
   - For each changed id: check that the live row equals the `before` row, then update it.
   - For each new id: check that it is absent on live, then insert it.
   - If any check fails, STOP without writing.
   - Restart mc-api-v2 and check `/health` returns 200.
5. **Verify live.**
   - Pull `_dbcopy/r73u_live.db`. The audit must be CLEAN.
   - Every changed or new row must equal the work copy, and each id must appear once.
   - On any failure, restore from the backup.
6. **Report.** Write `R73U_REPORT.md`, at most 8 lines.
