import subprocess

VPS_HOST = 'root@187.127.191.163'
cmd = """python3 -c "
import sqlite3, json
con = sqlite3.connect('/root/smartqueue-stack/mc-api-v2/data/mc2.db')
r = con.execute('select data from rows where sheet=\\\"users\\\" and id=\\\"901f0e79-6fb1-4cc1-82d0-abc77e3cad3a\\\"').fetchone()
if r:
    u = json.loads(r[0])
    u['batchId'] = 'ea15ae8c-861c-4b0b-82ad-fe4b69bb53ed, RK4XX4cswYrHc2WjeSSh'
    con.execute('update rows set data=? where sheet=\\\"users\\\" and id=\\\"901f0e79-6fb1-4cc1-82d0-abc77e3cad3a\\\"', (json.dumps(u, ensure_ascii=False),))
    con.commit()
    print('Updated test student batchId successfully:', u['batchId'])
" """

res = subprocess.run(['ssh', '-n', VPS_HOST, cmd], capture_output=True, text=True)
print('STDOUT:', res.stdout)
print('STDERR:', res.stderr)
