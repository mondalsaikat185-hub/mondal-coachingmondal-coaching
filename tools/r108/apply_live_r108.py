import sqlite3
import subprocess
import json
import time
import os

VPS_HOST = 'root@187.127.191.163'
REMOTE_DATA = '/root/smartqueue-stack/mc-api-v2/data'

cb = sqlite3.connect('_dbcopy/r108_before.db')
cw = sqlite3.connect('_dbcopy/r108_work.db')

rows_b = dict(cb.execute("select id, data from rows where sheet='library'").fetchall())
rows_w = dict(cw.execute("select id, data from rows where sheet='library'").fetchall())

CUBE = '96850dc0-3ee4-47cf-9808-06e5ec1b0a1e'
before_cube_data = rows_b[CUBE]
new_cube_data = rows_w[CUBE]

# Find inserted rows
inserted = []
for rid, data in rows_w.items():
    if rid not in rows_b:
        inserted.append((rid, data))

print(f'Payload: 1 update (Cube Cutting), {len(inserted)} inserts.')

payload = {
    'update_id': CUBE,
    'expected_before': before_cube_data,
    'new_data': new_cube_data,
    'inserts': inserted
}

local_payload_file = 'tools/r108/payload.json'
with open(local_payload_file, 'w', encoding='utf-8') as f:
    json.dump(payload, f, ensure_ascii=False)

# Upload payload to VPS
print('Uploading payload to VPS /tmp/r108_payload.json...')
subprocess.run(['scp', local_payload_file, f'{VPS_HOST}:/tmp/r108_payload.json'], check=True)

# Remote transaction script
remote_py = """import sqlite3, json, sys

db_path = sys.argv[1]
with open('/tmp/r108_payload.json', 'r', encoding='utf-8') as f:
    p = json.load(f)

con = sqlite3.connect(db_path)
with con:
    cur = con.cursor()
    # Check current cube cutting row matches expected_before
    cur.execute("select data from rows where sheet='library' and id=?", (p['update_id'],))
    row = cur.fetchone()
    assert row is not None, "Cube cutting row not found!"
    assert row[0] == p['expected_before'], "Live cube cutting row does not match expected before state!"
    
    # Update cube cutting
    cur.execute("update rows set data=? where sheet='library' and id=?", (p['new_data'], p['update_id']))
    
    # Insert new folders
    for rid, data in p['inserts']:
        cur.execute("insert into rows(sheet, id, data) values('library', ?, ?)", (rid, data))

print(f"Applied successfully: 1 update, {len(p['inserts'])} inserts.")
con.close()
"""

remote_script_file = 'tools/r108/remote_tx.py'
with open(remote_script_file, 'w', encoding='utf-8') as f:
    f.write(remote_py)

print('Uploading remote_tx.py to VPS /tmp/remote_tx.py...')
subprocess.run(['scp', remote_script_file, f'{VPS_HOST}:/tmp/remote_tx.py'], check=True)

print('Executing atomic transaction on live DB...')
res = subprocess.run(['ssh', '-n', VPS_HOST, f'python3 /tmp/remote_tx.py {REMOTE_DATA}/mc2.db'], capture_output=True, text=True, check=True)
print(res.stdout.strip())

print('Running WAL checkpoint and restarting container...')
checkpoint_cmd = f"python3 -c \"import sqlite3; con=sqlite3.connect('{REMOTE_DATA}/mc2.db'); con.execute('PRAGMA wal_checkpoint(TRUNCATE);'); con.close()\""
subprocess.run(['ssh', '-n', VPS_HOST, checkpoint_cmd], check=True)
subprocess.run(['ssh', '-n', VPS_HOST, 'docker restart mc-api-v2'], check=True)
time.sleep(5)

print('Verifying /health inside container...')
res_health = subprocess.run(['ssh', '-n', VPS_HOST, 'docker exec mc-api-v2 wget -qO- http://localhost:4100/health'], capture_output=True, text=True, check=True)
print('   /health response:', res_health.stdout.strip())
assert 'mc-api-v2' in res_health.stdout, f"Health check failed: {res_health.stdout}"

# Cleanup tmp files on VPS
subprocess.run(['ssh', '-n', VPS_HOST, 'rm -f /tmp/r108_payload.json /tmp/remote_tx.py'], check=True)
print('Live data applied cleanly and container healthy!')
