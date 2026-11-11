import subprocess
import sys

VPS_HOST = 'root@187.127.191.163'
LIVE_DB = '/root/smartqueue-stack/mc-api-v2/data/mc2.db'

print('1. Copying tools/r71/r71_fix_time.py to VPS...')
res = subprocess.run(['scp', 'tools/r71/r71_fix_time.py', f'{VPS_HOST}:/tmp/r71_fix_time.py'], capture_output=True, text=True)
if res.returncode != 0:
    print('SCP failed:', res.stderr)
    sys.exit(1)

print('2. Running r71_fix_time.py on live db...')
cmd = f'python3 /tmp/r71_fix_time.py {LIVE_DB} && rm -f /tmp/r71_fix_time.py'
res = subprocess.run(['ssh', '-n', VPS_HOST, cmd], capture_output=True, text=True)
print('STDOUT:', res.stdout)
print('STDERR:', res.stderr)
if res.returncode != 0 or 'R71 fix applied' not in res.stdout:
    print('Failed to apply fix on live DB!')
    sys.exit(1)

print('3. Restarting container mc-api-v2...')
res = subprocess.run(['ssh', '-n', VPS_HOST, 'docker restart mc-api-v2 && sleep 3 && docker exec mc-api-v2 wget -qO- -S http://127.0.0.1:4100/health'], capture_output=True, text=True)
print('STDOUT:', res.stdout)
print('STDERR:', res.stderr)
if res.returncode != 0:
    print('Docker restart/health check failed!')
    sys.exit(1)

print('Step 5 completed successfully!')
