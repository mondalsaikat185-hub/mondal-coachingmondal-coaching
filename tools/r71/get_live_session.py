import subprocess
import json

VPS_HOST = 'root@187.127.191.163'
cmd = """docker exec mc-api-v2 node -e "
const api = require('./api.js');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('/data/mc2.db');
const row = db.prepare(\\"SELECT data FROM rows WHERE sheet = 'users' AND json_extract(data, '$.phone') = '9999999901'\\").get();
const u = JSON.parse(row.data);
const session = api._internal.createSession(u);
console.log(JSON.stringify({ user: u, session }));
" """

res = subprocess.run(['ssh', '-n', VPS_HOST, cmd], capture_output=True, text=True)
if res.returncode != 0:
    print('Failed:', res.stderr)
else:
    print(res.stdout)
