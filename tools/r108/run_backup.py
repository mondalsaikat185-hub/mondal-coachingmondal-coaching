import subprocess
import time
import os

VPS_HOST = 'root@187.127.191.163'
REMOTE_DATA = '/root/smartqueue-stack/mc-api-v2/data'
TS = int(time.time())
backup_filename = f'mc2_pre_r108_{TS}.db'
remote_backup_path = f'{REMOTE_DATA}/backups/{backup_filename}'
local_backup_path = f'_dbcopy/{backup_filename}'

os.makedirs('_dbcopy', exist_ok=True)

print(f'1. Creating backup on VPS: {remote_backup_path}...')
vacuum_cmd = f"python3 -c \"import sqlite3; con=sqlite3.connect('{REMOTE_DATA}/mc2.db'); con.execute(\\\"VACUUM INTO '{remote_backup_path}'\\\"); con.close()\""
subprocess.run(['ssh', '-n', VPS_HOST, vacuum_cmd], check=True)

print(f'2. Copying to /data/backup/ on VPS...')
subprocess.run(['ssh', '-n', VPS_HOST, f'cp -p {remote_backup_path} /data/backup/{backup_filename}'], check=True)

print(f'3. Copying to local _dbcopy/...')
subprocess.run(['scp', f'{VPS_HOST}:{remote_backup_path}', local_backup_path], check=True)
subprocess.run(['scp', f'{VPS_HOST}:{remote_backup_path}', '_dbcopy/r108_before.db'], check=True)

print(f'4. Backing up api.js on VPS as api.js.pre_r108...')
subprocess.run(['ssh', '-n', VPS_HOST, 'cp -p /root/smartqueue-stack/mc-api-v2/api.js /root/smartqueue-stack/mc-api-v2/api.js.pre_r108'], check=True)

print(f'BACKUP COMPLETED SUCCESSFULLY! {backup_filename}')
