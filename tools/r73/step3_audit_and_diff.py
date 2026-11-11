import sqlite3
import subprocess
import json
import sys

WORK_DB = '_dbcopy/r73u_work.db'
BEFORE_DB = '_dbcopy/r73u_before.db'

print('1. Running claude_audit on work copy...')
res = subprocess.run([sys.executable, 'tools/r52/claude_audit.py', WORK_DB], capture_output=True, text=True)
print(res.stdout)
if res.returncode != 0:
    print('claude_audit FAILED on work copy!')
    print(res.stderr)
    sys.exit(1)

print('2. Computing exact diff between before and work db...')
con_before = sqlite3.connect(BEFORE_DB)
con_work = sqlite3.connect(WORK_DB)

c_b = con_before.cursor()
c_w = con_work.cursor()

sheets = [r[0] for r in c_w.execute("select distinct sheet from rows").fetchall()]
print('Found sheets:', sheets)

new_rows = {}
changed_rows = {}
deleted_rows = {}
other_sheet_changes = []

for sheet in sheets:
    b_rows = {r[0]: r[1] for r in c_b.execute("select id, data from rows where sheet=?", (sheet,)).fetchall()}
    w_rows = {r[0]: r[1] for r in c_w.execute("select id, data from rows where sheet=?", (sheet,)).fetchall()}
    
    for rid in w_rows:
        if rid not in b_rows:
            if sheet == 'library':
                new_rows[rid] = w_rows[rid]
            else:
                other_sheet_changes.append((sheet, rid, 'NEW'))
        elif w_rows[rid] != b_rows[rid]:
            if sheet == 'library':
                changed_rows[rid] = (b_rows[rid], w_rows[rid])
            else:
                other_sheet_changes.append((sheet, rid, 'CHANGED'))
                
    for rid in b_rows:
        if rid not in w_rows:
            if sheet == 'library':
                deleted_rows[rid] = b_rows[rid]
            else:
                other_sheet_changes.append((sheet, rid, 'DELETED'))

print(f'Library changes: {len(new_rows)} NEW, {len(changed_rows)} CHANGED, {len(deleted_rows)} DELETED')
if other_sheet_changes:
    print('ERROR: Unexpected changes in other sheets:', other_sheet_changes)
    sys.exit(1)

if len(new_rows) != 2:
    print(f'ERROR: Expected 2 new library rows, got {len(new_rows)}')
    sys.exit(1)

if len(changed_rows) != 17:
    print(f'ERROR: Expected 17 changed library rows, got {len(changed_rows)}')
    sys.exit(1)

if len(deleted_rows) != 0:
    print(f'ERROR: Expected 0 deleted library rows, got {len(deleted_rows)}')
    sys.exit(1)

print('New rows:')
for rid, data in new_rows.items():
    o = json.loads(data)
    print(f'  + {rid}: {o.get("title")} ({len(o.get("quizData", []))} Qs)')

print('Changed rows:')
for rid, (b_data, w_data) in changed_rows.items():
    ob = json.loads(b_data)
    ow = json.loads(w_data)
    print(f'  * {rid}: {ob.get("title")} (Qs: {len(ob.get("quizData", []))} -> {len(ow.get("quizData", []))})')

print('\nAUDIT & DIFF PASSED!')
