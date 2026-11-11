import subprocess
import time
import shutil
import os
import sys

VPS_HOST = 'root@187.127.191.163'
REMOTE_DATA = '/root/smartqueue-stack/mc-api-v2/data'
TS = int(time.time())

backup_filename = f'mc2_pre_r73u_{TS}.db'
remote_backup_path = f'{REMOTE_DATA}/backups/{backup_filename}'
remote_backup_copy = f'{REMOTE_DATA}/backup/{backup_filename}'

os.makedirs('_dbcopy', exist_ok=True)
local_backup_path = f'_dbcopy/{backup_filename}'
local_before_path = '_dbcopy/r73u_before.db'
local_work_path = '_dbcopy/r73u_work.db'

print(f'1. Taking fresh live VACUUM INTO {remote_backup_path}...')
vacuum_cmd = f"python3 -c \"import sqlite3; con=sqlite3.connect('{REMOTE_DATA}/mc2.db'); con.execute(\\\"VACUUM INTO '{remote_backup_path}'\\\"); con.close()\""
res = subprocess.run(['ssh', '-n', VPS_HOST, vacuum_cmd], capture_output=True, text=True)
if res.returncode != 0:
    print('Failed VACUUM on VPS:', res.stderr)
    sys.exit(1)

print(f'2. Copying to {remote_backup_copy} on VPS...')
cp_cmd = f"cp {remote_backup_path} {remote_backup_copy}"
res = subprocess.run(['ssh', '-n', VPS_HOST, cp_cmd], capture_output=True, text=True)
if res.returncode != 0:
    print('Failed copy on VPS:', res.stderr)
    sys.exit(1)

print(f'3. Downloading to local {local_backup_path}...')
res = subprocess.run(['scp', f'{VPS_HOST}:{remote_backup_path}', local_backup_path], capture_output=True, text=True)
if res.returncode != 0:
    print('Failed SCP download:', res.stderr)
    sys.exit(1)

print('4. Copying to r73u_before.db and r73u_work.db...')
shutil.copy2(local_backup_path, local_before_path)
shutil.copy2(local_backup_path, local_work_path)

print('Backup complete! Files:')
print(' ', local_backup_path, f'({os.path.getsize(local_backup_path)} bytes)')
print(' ', local_before_path, f'({os.path.getsize(local_before_path)} bytes)')
print(' ', local_work_path, f'({os.path.getsize(local_work_path)} bytes)')
