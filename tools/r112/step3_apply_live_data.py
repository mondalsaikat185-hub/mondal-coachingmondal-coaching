import sqlite3
import subprocess
import json
import time
import os

VPS_HOST = 'root@187.127.191.163'
REMOTE_DATA = '/root/smartqueue-stack/mc-api-v2/data'

local_before = '_dbcopy/r112_before.db'
local_work = '_dbcopy/r112_work.db'
local_live = '_dbcopy/r112_live.db'

print("1. Checking work copy verified count...")
cw_test = sqlite3.connect(local_work)
verified_work = cw_test.execute("SELECT count(*) FROM rows WHERE sheet = 'library' AND json_extract(data, '$.title') LIKE '%— Verified (%'").fetchone()[0]
cw_test.close()
print(f"   Verified sets in work copy: {verified_work}")
assert verified_work == 237, f"Expected 237 verified sets in work copy, got {verified_work}"

print("2. Extracting diff of 18 changed rows...")
cb = sqlite3.connect(local_before)
cw = sqlite3.connect(local_work)
rows_b = dict(cb.execute("SELECT id, data FROM rows WHERE sheet = 'library'").fetchall())
rows_w = dict(cw.execute("SELECT id, data FROM rows WHERE sheet = 'library'").fetchall())

diff_payload = {}
for eid, data_w in rows_w.items():
    if data_w != rows_b.get(eid):
        diff_payload[eid] = {
            'before': rows_b[eid],
            'data': data_w
        }

cb.close()
cw.close()

print(f"   Changed rows count: {len(diff_payload)}")
assert len(diff_payload) == 18, f"Expected 18 changed rows, got {len(diff_payload)}"

payload_path = 'tools/r112/r112_payload.json'
with open(payload_path, 'w', encoding='utf-8') as f:
    json.dump(diff_payload, f, ensure_ascii=False)

print("3. Uploading payload and apply script to VPS...")
subprocess.run(['scp', payload_path, f'{VPS_HOST}:/tmp/r112_payload.json'], check=True)
subprocess.run(['scp', 'tools/r107/apply_live.py', f'{VPS_HOST}:/tmp/apply_live.py'], check=True)

print("4. Committing transaction on VPS...")
remote_cmd = f"python3 /tmp/apply_live.py /tmp/r112_payload.json {REMOTE_DATA}/mc2.db"
res_apply = subprocess.run(['ssh', '-n', VPS_HOST, remote_cmd], capture_output=True, text=True, check=True)
print(res_apply.stdout.strip())

print("5. Checkpointing WAL and restarting mc-api-v2...")
chk_cmd = f"python3 -c \"import sqlite3; con=sqlite3.connect('{REMOTE_DATA}/mc2.db'); con.execute('PRAGMA wal_checkpoint(TRUNCATE);'); con.close()\""
subprocess.run(['ssh', '-n', VPS_HOST, chk_cmd], check=True)
subprocess.run(['ssh', '-n', VPS_HOST, 'docker restart mc-api-v2'], check=True)
time.sleep(5)

print("6. Verifying /health on live server...")
health_cmd = "docker exec mc-api-v2 wget -qO- http://localhost:4100/health"
res_health = subprocess.run(['ssh', '-n', VPS_HOST, health_cmd], capture_output=True, text=True, check=True)
print("   Health response:", res_health.stdout.strip())
health_json = json.loads(res_health.stdout)
assert health_json.get('service') == 'mc-api-v2', f"Unexpected service: {health_json}"
assert health_json.get('counts', {}).get('library') == 1415, f"Unexpected library count: {health_json}"

print("7. Pulling live snapshot to _dbcopy/r112_live.db...")
pull_cmd = f"python3 -c \"import sqlite3; con=sqlite3.connect('{REMOTE_DATA}/mc2.db'); con.execute(\\\"VACUUM INTO '/tmp/r112_live_snap.db'\\\"); con.close()\""
subprocess.run(['ssh', '-n', VPS_HOST, pull_cmd], check=True)
subprocess.run(['scp', f'{VPS_HOST}:/tmp/r112_live_snap.db', local_live], check=True)
subprocess.run(['ssh', '-n', VPS_HOST, 'rm -f /tmp/r112_live_snap.db /tmp/r112_payload.json /tmp/apply_live.py'], check=True)

print("8. Running local audit on live database copy...")
res_audit = subprocess.run(['python', '-X', 'utf8', 'tools/r52/claude_audit.py', local_live], capture_output=True, text=True, check=True)
print("   Audit:", res_audit.stdout.strip())
assert 'TOTAL_ACTIVE_QS=18022 DEFECTS=0 VERDICT=CLEAN' in res_audit.stdout, f"Audit failed: {res_audit.stdout}"

con_live = sqlite3.connect(local_live)
verified_count = con_live.execute("SELECT count(*) FROM rows WHERE sheet = 'library' AND json_extract(data, '$.title') LIKE '%— Verified (%'").fetchone()[0]
con_live.close()
print(f"   Verified sets count in live DB: {verified_count}")
assert verified_count == 237, f"Expected 237 verified sets, got {verified_count}"

print("\n>>> LIVE DATA UPDATE COMMITTED AND VERIFIED CLEAN! 237 VERIFIED SETS! <<<")
