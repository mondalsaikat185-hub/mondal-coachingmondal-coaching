import subprocess
import sqlite3
import json
import sys
import os

VPS_HOST = 'root@187.127.191.163'
LOCAL_COPY = '_dbcopy/r71d_live.db'

os.makedirs('_dbcopy', exist_ok=True)

print('1. Creating live DB vacuum snapshot on VPS...')
cmd = "python3 -c \"import sqlite3; con=sqlite3.connect('/root/smartqueue-stack/mc-api-v2/data/mc2.db'); con.execute(\\\"VACUUM INTO '/tmp/r71d_live.db'\\\"); con.close()\""
res = subprocess.run(['ssh', '-n', VPS_HOST, cmd], capture_output=True, text=True)
if res.returncode != 0:
    print('Failed to vacuum snapshot on VPS:', res.stderr)
    sys.exit(1)

print('2. Downloading snapshot to local _dbcopy/r71d_live.db...')
res = subprocess.run(['scp', f'{VPS_HOST}:/tmp/r71d_live.db', LOCAL_COPY], capture_output=True, text=True)
if res.returncode != 0:
    print('SCP download failed:', res.stderr)
    sys.exit(1)

# Cleanup remote /tmp file
subprocess.run(['ssh', '-n', VPS_HOST, 'rm -f /tmp/r71d_live.db'])

print('Downloaded successfully. Size:', os.path.getsize(LOCAL_COPY))

print('3. Running claude_audit.py...')
res = subprocess.run([sys.executable, 'tools/r52/claude_audit.py', LOCAL_COPY], capture_output=True, text=True)
print(res.stdout)
if res.returncode != 0:
    print('claude_audit FAILED!')
    print(res.stderr)
    sys.exit(1)

print('4. Verifying Sunday Morning test time in batch row...')
con = sqlite3.connect(LOCAL_COPY)
c = con.cursor()
BATCH = 'RK4XX4cswYrHc2WjeSSh'
EXAM = 'd6134b42-dc5e-41a1-8019-ef3325aaf9ad'
WANT = '2026-11-15T02:35:00.000Z'

r = c.execute("select data from rows where sheet='batches' and id=?", (BATCH,)).fetchall()
if len(r) != 1:
    print(f'Batch row not found or multiple: {len(r)}')
    sys.exit(1)

b = json.loads(r[0][0])
m = b.get('scheduledStartTimeMap')
if isinstance(m, str):
    m = json.loads(m)
val = (m or {}).get(EXAM)
print(f'Batch: {b.get("name")}')
print(f'Exam {EXAM} scheduled time: {val}')

if val != WANT:
    print(f'ERROR: Expected {WANT}, got {val}')
    sys.exit(1)

print('Time fix verified on live DB: MATCH!')
