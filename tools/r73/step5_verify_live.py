import subprocess
import sqlite3
import json
import sys
import os

VPS_HOST = 'root@187.127.191.163'
LIVE_LOCAL = '_dbcopy/r73u_live.db'
WORK_DB = '_dbcopy/r73u_work.db'

print('1. Creating live DB vacuum snapshot on VPS...')
cmd = "python3 -c \"import sqlite3; con=sqlite3.connect('/root/smartqueue-stack/mc-api-v2/data/mc2.db'); con.execute(\\\"VACUUM INTO '/tmp/r73u_live.db'\\\"); con.close()\""
res = subprocess.run(['ssh', '-n', VPS_HOST, cmd], capture_output=True, text=True)
if res.returncode != 0:
    print('Failed VACUUM snapshot on VPS:', res.stderr)
    sys.exit(1)

print('2. Downloading snapshot to local _dbcopy/r73u_live.db...')
res = subprocess.run(['scp', f'{VPS_HOST}:/tmp/r73u_live.db', LIVE_LOCAL], capture_output=True, text=True)
if res.returncode != 0:
    print('Failed SCP download:', res.stderr)
    sys.exit(1)

# Cleanup remote /tmp file
subprocess.run(['ssh', '-n', VPS_HOST, 'rm -f /tmp/r73u_live.db'])

print('Downloaded successfully. Size:', os.path.getsize(LIVE_LOCAL))

print('3. Running claude_audit.py on pulled live DB...')
res = subprocess.run([sys.executable, 'tools/r52/claude_audit.py', LIVE_LOCAL], capture_output=True, text=True)
print(res.stdout)
if res.returncode != 0:
    print('claude_audit FAILED on live DB!')
    print(res.stderr)
    sys.exit(1)

print('4. Verifying changed and new rows against work copy...')
con_live = sqlite3.connect(LIVE_LOCAL)
con_work = sqlite3.connect(WORK_DB)

c_l = con_live.cursor()
c_w = con_work.cursor()

# Check ID uniqueness in library
all_live_ids = [r[0] for r in c_l.execute("select id from rows where sheet='library'").fetchall()]
if len(all_live_ids) != len(set(all_live_ids)):
    print(f'ERROR: Duplicate IDs found in live library! Total: {len(all_live_ids)}, Unique: {len(set(all_live_ids))}')
    sys.exit(1)

with open('tools/r73/out/payload.json', 'r', encoding='utf-8') as f:
    payload = json.load(f)

# Verify changed rows
for rid in payload['changed_rows']:
    r_live = c_l.execute("select data from rows where sheet='library' and id=?", (rid,)).fetchall()
    r_work = c_w.execute("select data from rows where sheet='library' and id=?", (rid,)).fetchall()
    assert len(r_live) == 1, f'Changed row {rid} missing on live'
    assert len(r_work) == 1, f'Changed row {rid} missing on work'
    assert r_live[0][0] == r_work[0][0], f'Changed row {rid} differs from work copy!'

# Verify new rows
for rid in payload['new_rows']:
    r_live = c_l.execute("select data from rows where sheet='library' and id=?", (rid,)).fetchall()
    r_work = c_w.execute("select data from rows where sheet='library' and id=?", (rid,)).fetchall()
    assert len(r_live) == 1, f'New row {rid} missing on live'
    assert len(r_work) == 1, f'New row {rid} missing on work'
    assert r_live[0][0] == r_work[0][0], f'New row {rid} differs from work copy!'

print('All 2 new rows and 17 changed rows match work copy identically!')
print('Live verification successful!')
