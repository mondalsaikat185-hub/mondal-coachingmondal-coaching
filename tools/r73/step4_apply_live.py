import sqlite3
import subprocess
import json
import sys
import os

BEFORE_DB = '_dbcopy/r73u_before.db'
WORK_DB = '_dbcopy/r73u_work.db'
VPS_HOST = 'root@187.127.191.163'
LIVE_DB = '/root/smartqueue-stack/mc-api-v2/data/mc2.db'

con_b = sqlite3.connect(BEFORE_DB)
con_w = sqlite3.connect(WORK_DB)

c_b = con_b.cursor()
c_w = con_w.cursor()

b_lib = {r[0]: r[1] for r in c_b.execute("select id, data from rows where sheet='library'").fetchall()}
w_lib = {r[0]: r[1] for r in c_w.execute("select id, data from rows where sheet='library'").fetchall()}

new_rows = {}
changed_rows = {}

for rid, data in w_lib.items():
    if rid not in b_lib:
        new_rows[rid] = data
    elif data != b_lib[rid]:
        changed_rows[rid] = {'before': b_lib[rid], 'after': data}

print(f'Prepared payload: {len(new_rows)} new rows, {len(changed_rows)} changed rows.')
assert len(new_rows) == 2, f'Expected 2 new rows, got {len(new_rows)}'
assert len(changed_rows) == 17, f'Expected 17 changed rows, got {len(changed_rows)}'

payload = {
    'new_rows': new_rows,
    'changed_rows': changed_rows
}

os.makedirs('tools/r73/out', exist_ok=True)
with open('tools/r73/out/payload.json', 'w', encoding='utf-8') as f:
    json.dump(payload, f, ensure_ascii=False)

remote_script_content = """import sqlite3
import json
import sys

LIVE_DB = '/root/smartqueue-stack/mc-api-v2/data/mc2.db'
PAYLOAD_PATH = '/tmp/r73_payload.json'

with open(PAYLOAD_PATH, 'r', encoding='utf-8') as f:
    payload = json.load(f)

new_rows = payload['new_rows']
changed_rows = payload['changed_rows']

con = sqlite3.connect(LIVE_DB)
c = con.cursor()

try:
    c.execute('BEGIN TRANSACTION')
    
    # 1. Verify and update changed rows
    for rid, item in changed_rows.items():
        r = c.execute("SELECT data FROM rows WHERE sheet='library' AND id=?", (rid,)).fetchall()
        if len(r) != 1:
            raise RuntimeError(f'Changed row {rid} not found on live (count={len(r)})')
        live_data = r[0][0]
        if live_data != item['before']:
            raise RuntimeError(f'Live row {rid} differs from before row! ABORTING.')
        c.execute("UPDATE rows SET data=? WHERE sheet='library' AND id=?", (item['after'], rid))
    
    # 2. Verify and insert new rows
    for rid, data in new_rows.items():
        r = c.execute("SELECT id FROM rows WHERE sheet='library' AND id=?", (rid,)).fetchall()
        if len(r) != 0:
            raise RuntimeError(f'New row {rid} already exists on live! ABORTING.')
        c.execute("INSERT INTO rows (sheet, id, data) VALUES ('library', ?, ?)", (rid, data))
        
    con.commit()
    print(f'LIVE UPDATE COMMITTED: {len(new_rows)} inserted, {len(changed_rows)} updated.')
except Exception as e:
    con.rollback()
    print('ERROR IN TRANSACTION (ROLLED BACK):', e)
    sys.exit(1)
finally:
    con.close()
"""

with open('tools/r73/out/apply_remote.py', 'w', encoding='utf-8') as f:
    f.write(remote_script_content)

print('1. Copying payload and script to VPS...')
res = subprocess.run(['scp', 'tools/r73/out/payload.json', f'{VPS_HOST}:/tmp/r73_payload.json'], capture_output=True, text=True)
if res.returncode != 0:
    print('SCP payload failed:', res.stderr)
    sys.exit(1)

res = subprocess.run(['scp', 'tools/r73/out/apply_remote.py', f'{VPS_HOST}:/tmp/r73_apply.py'], capture_output=True, text=True)
if res.returncode != 0:
    print('SCP script failed:', res.stderr)
    sys.exit(1)

print('2. Executing transactional update on live VPS...')
cmd = "python3 /tmp/r73_apply.py && rm -f /tmp/r73_payload.json /tmp/r73_apply.py"
res = subprocess.run(['ssh', '-n', VPS_HOST, cmd], capture_output=True, text=True)
print('STDOUT:', res.stdout)
print('STDERR:', res.stderr)
if res.returncode != 0 or 'LIVE UPDATE COMMITTED' not in res.stdout:
    print('Live transaction failed!')
    sys.exit(1)

print('3. Restarting mc-api-v2 container...')
res = subprocess.run(['ssh', '-n', VPS_HOST, 'docker restart mc-api-v2 && sleep 3 && docker exec mc-api-v2 wget -qO- -S http://127.0.0.1:4100/health'], capture_output=True, text=True)
print('STDOUT:', res.stdout)
print('STDERR:', res.stderr)
if res.returncode != 0:
    print('Docker restart / health check failed!')
    sys.exit(1)

print('Step 4 successfully finished!')
