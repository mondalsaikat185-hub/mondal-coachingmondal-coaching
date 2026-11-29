import subprocess
import time
import os

VPS_HOST = 'root@187.127.191.163'
TS = int(time.time())
backup_name = f'mc2_pre_r110_{TS}.db'
remote_backup = f'/root/smartqueue-stack/mc-api-v2/data/backups/{backup_name}'

print(f'1. Creating VACUUM backup on VPS: {remote_backup}...')
v_cmd = f"python3 -c \"import sqlite3; con=sqlite3.connect('/root/smartqueue-stack/mc-api-v2/data/mc2.db'); con.execute(\\\"VACUUM INTO '{remote_backup}'\\\"); con.close()\""
subprocess.run(['ssh', '-n', VPS_HOST, v_cmd], check=True)

print('2. Copying to /data/backup/...')
subprocess.run(['ssh', '-n', VPS_HOST, f'mkdir -p /data/backup && cp {remote_backup} /data/backup/{backup_name}'], check=True)

print('3. Tagging current docker image on VPS...')
tag_cmd = "docker tag $(docker inspect mc-api-v2 --format '{{.Image}}') mc-api-v2:pre_r110"
subprocess.run(['ssh', '-n', VPS_HOST, tag_cmd], check=True)

print('4. Pulling backup locally to _dbcopy/r110_before.db...')
os.makedirs('_dbcopy', exist_ok=True)
subprocess.run(['scp', f'{VPS_HOST}:{remote_backup}', '_dbcopy/r110_before.db'], check=True)
print('Backup step completed successfully!')
