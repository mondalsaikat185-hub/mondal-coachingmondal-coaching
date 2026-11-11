import subprocess
VPS_HOST = 'root@187.127.191.163'
cmd = 'docker exec mc-api-v2 grep -n "allExams" /app/api.js'
res = subprocess.run(['ssh', '-n', VPS_HOST, cmd], capture_output=True, text=True)
print('STDOUT:', res.stdout)
print('STDERR:', res.stderr)
