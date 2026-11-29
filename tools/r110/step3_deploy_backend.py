import subprocess
import time
import json

VPS_HOST = 'root@187.127.191.163'

print("1. Uploading vps-api-v2/api.js to VPS...")
subprocess.run(['scp', 'vps-api-v2/api.js', f'{VPS_HOST}:/root/smartqueue-stack/mc-api-v2/api.js'], check=True)

print("2. Rebuilding and starting container with docker compose...")
build_cmd = "cd /root/smartqueue-stack && docker compose up -d --build mc-api-v2"
res_build = subprocess.run(['ssh', '-n', VPS_HOST, build_cmd], capture_output=True, text=True, check=True)
print("   Build output:", res_build.stdout.strip())
if res_build.stderr:
    print("   Build stderr:", res_build.stderr.strip())

print("3. Waiting 5s for container to stabilize...")
time.sleep(5)

print("4. Verifying R110 inside container...")
grep_cmd = "docker exec mc-api-v2 grep -c 'R110' /app/api.js"
res_grep = subprocess.run(['ssh', '-n', VPS_HOST, grep_cmd], capture_output=True, text=True, check=True)
grep_count = int(res_grep.stdout.strip())
print(f"   grep count inside container: {grep_count}")
assert grep_count >= 1, f"Expected grep count >= 1, got {grep_count}"

print("5. Verifying /health on live server...")
health_cmd = "docker exec mc-api-v2 wget -qO- http://localhost:4100/health"
res_health = subprocess.run(['ssh', '-n', VPS_HOST, health_cmd], capture_output=True, text=True, check=True)
print("   Health response:", res_health.stdout.strip())
health = json.loads(res_health.stdout.strip())
assert health.get("success") is True, "Health check failed!"
print(f"Backend deploy verified: R110 grep={grep_count}, health={health.get('service')}, library={health.get('counts', {}).get('library')}")
