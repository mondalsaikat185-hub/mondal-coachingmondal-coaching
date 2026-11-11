import sqlite3, json

con = sqlite3.connect('_dbcopy/r71d_live.db')
c = con.cursor()
rows = c.execute("select id, data from rows where sheet='batches'").fetchall()
for r in rows:
    b = json.loads(r[1])
    print(r[0], '-->', b.get('name'))
