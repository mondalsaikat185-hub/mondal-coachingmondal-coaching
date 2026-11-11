import subprocess
import sys
import time

VPS_HOST = 'root@187.127.191.163'
REMOTE_DIR = '/root/smartqueue-stack/mc-api-v2'

print('--- Step 4: Back up live api.js as api.js.pre_r72 ---')
cmd_backup = f'cp {REMOTE_DIR}/api.js {REMOTE_DIR}/api.js.pre_r72'
res = subprocess.run(['ssh', '-n', VPS_HOST, cmd_backup], capture_output=True, text=True)
if res.returncode != 0:
    print('Failed to backup api.js on VPS:', res.stderr)
    sys.exit(1)
print('Backup created: api.js.pre_r72')

print('--- Step 5: Deploy backend ---')
print('Copying vps-api-v2/api.js to VPS...')
res = subprocess.run(['scp', 'vps-api-v2/api.js', f'{VPS_HOST}:{REMOTE_DIR}/api.js'], capture_output=True, text=True)
if res.returncode != 0:
    print('SCP failed:', res.stderr)
    sys.exit(1)

print('Copying into mc-api-v2 container...')
cmd_cp = f'docker cp {REMOTE_DIR}/api.js mc-api-v2:/app/api.js'
res = subprocess.run(['ssh', '-n', VPS_HOST, cmd_cp], capture_output=True, text=True)
if res.returncode != 0:
    print('Docker cp failed:', res.stderr)
    sys.exit(1)

print('Restarting mc-api-v2 container...')
cmd_restart = 'docker restart mc-api-v2 && sleep 3 && docker exec mc-api-v2 wget -qO- -S http://127.0.0.1:4100/health'
res = subprocess.run(['ssh', '-n', VPS_HOST, cmd_restart], capture_output=True, text=True)
print('Health output:', res.stdout)
print('Health stderr:', res.stderr)
if res.returncode != 0 or '200 OK' not in res.stderr and '"success":true' not in res.stdout:
    print('Backend health check failed!')
    sys.exit(1)

print('Backend deployed and verified healthy!')
