import sqlite3
import subprocess
import json

VPS_HOST = 'root@187.127.191.163'
REMOTE_DATA = '/root/smartqueue-stack/mc-api-v2/data'
local_live = '_dbcopy/r111_live.db'

print("1. Verifying /health on live server...")
health_cmd = "docker exec mc-api-v2 wget -qO- http://localhost:4100/health"
res_health = subprocess.run(['ssh', '-n', VPS_HOST, health_cmd], capture_output=True, text=True, check=True)
print("   Health response:", res_health.stdout.strip())
health_json = json.loads(res_health.stdout)
assert health_json.get('service') == 'mc-api-v2', f"Unexpected service: {health_json}"
assert health_json.get('counts', {}).get('library') == 1415, f"Unexpected library count: {health_json}"

print("2. Pulling live snapshot to _dbcopy/r111_live.db...")
pull_cmd = f"python3 -c \"import sqlite3; con=sqlite3.connect('{REMOTE_DATA}/mc2.db'); con.execute(\\\"VACUUM INTO '/tmp/r111_live_snap.db'\\\"); con.close()\""
subprocess.run(['ssh', '-n', VPS_HOST, pull_cmd], check=True)
subprocess.run(['scp', f'{VPS_HOST}:/tmp/r111_live_snap.db', local_live], check=True)
subprocess.run(['ssh', '-n', VPS_HOST, 'rm -f /tmp/r111_live_snap.db /tmp/r111_payload.json /tmp/apply_live.py'], check=True)

print("3. Running local audit on live database copy...")
res_audit = subprocess.run(['python', '-X', 'utf8', 'tools/r52/claude_audit.py', local_live], capture_output=True, text=True, check=True)
print("   Audit:", res_audit.stdout.strip())
assert 'TOTAL_ACTIVE_QS=18022 DEFECTS=0 VERDICT=CLEAN' in res_audit.stdout, f"Audit failed: {res_audit.stdout}"

print("4. Checking Verified sets count in live DB...")
con_live = sqlite3.connect(local_live)
verified_count = con_live.execute("SELECT count(*) FROM rows WHERE sheet = 'library' AND json_extract(data, '$.title') LIKE '%— Verified (%'").fetchone()[0]
con_live.close()
print(f"   Verified sets count in live DB: {verified_count}")
assert verified_count == 219, f"Expected 219 verified sets, got {verified_count}"

print("\n>>> LIVE DATABASE VERIFIED: 219 VERIFIED SETS, 18022 QUESTIONS, AUDIT CLEAN! <<<")
