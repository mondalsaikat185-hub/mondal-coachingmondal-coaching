import sqlite3
import json
import sys

LIVE_DB = '/root/smartqueue-stack/mc-api-v2/data/mc2.db'
PAYLOAD_PATH = '/tmp/r73_payload.json'

with open(PAYLOAD_PATH, 'r', encoding='utf-8') as f:
    payload = json.load(f)

new_rows = payload['new_rows']
changed_rows = payload['changed_rows']

con = sqlite3.connect(LIVE_DB)
c = con.cursor()

try:
    c.execute('BEGIN TRANSACTION')
    
    # 1. Verify and update changed rows
    for rid, item in changed_rows.items():
        r = c.execute("SELECT data FROM rows WHERE sheet='library' AND id=?", (rid,)).fetchall()
        if len(r) != 1:
            raise RuntimeError(f'Changed row {rid} not found on live (count={len(r)})')
        live_data = r[0][0]
        if live_data != item['before']:
            raise RuntimeError(f'Live row {rid} differs from before row! ABORTING.')
        c.execute("UPDATE rows SET data=? WHERE sheet='library' AND id=?", (item['after'], rid))
    
    # 2. Verify and insert new rows
    for rid, data in new_rows.items():
        r = c.execute("SELECT id FROM rows WHERE sheet='library' AND id=?", (rid,)).fetchall()
        if len(r) != 0:
            raise RuntimeError(f'New row {rid} already exists on live! ABORTING.')
        c.execute("INSERT INTO rows (sheet, id, data) VALUES ('library', ?, ?)", (rid, data))
        
    con.commit()
    print(f'LIVE UPDATE COMMITTED: {len(new_rows)} inserted, {len(changed_rows)} updated.')
except Exception as e:
    con.rollback()
    print('ERROR IN TRANSACTION (ROLLED BACK):', e)
    sys.exit(1)
finally:
    con.close()
