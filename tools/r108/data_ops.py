# R108 data: (1) restore exam that a partial update had turned into a note, (2) create the
# "West Bengal Geography" folders (Notes side + Exams side) inside GK Geography. usage: python data_ops.py <db>
import sqlite3,json,sys,uuid,datetime
c=sqlite3.connect(sys.argv[1]);now=datetime.datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%S.')+'%03dZ'%(datetime.datetime.utcnow().microsecond//1000)
GEO='qj9ci0sUWdEholRqty00';CUBE='96850dc0-3ee4-47cf-9808-06e5ec1b0a1e'
with c:
  d=json.loads(c.execute("select data from rows where sheet='library' and id=?",(CUBE,)).fetchone()[0])
  assert d['type'] in ('note','exam') and d.get('examType'),d['type']
  d['type']='exam';d['isFolder']=False;d['updatedAt']=now
  c.execute("update rows set data=? where sheet='library' and id=?",(json.dumps(d,ensure_ascii=False),CUBE))
  have={(json.loads(x)['title'],json.loads(x).get('folderMode')) for (x,) in c.execute("select data from rows where sheet='library'") if json.loads(x).get('parentId')==GEO}
  made=0
  for mode in ('NOTE','EXAM'):
    if ('West Bengal Geography',mode) in have: continue
    i=str(uuid.uuid4())
    row=dict(id=i,title='West Bengal Geography',type='folder',isFolder=True,folderMode=mode,parentId=GEO,isActive=True,createdAt=now,updatedAt=now,createdBy='')
    c.execute("insert into rows(sheet,id,data) values('library',?,?)",(i,json.dumps(row,ensure_ascii=False)));made+=1
print('R108 data: exam restored 1, folders created',made)
