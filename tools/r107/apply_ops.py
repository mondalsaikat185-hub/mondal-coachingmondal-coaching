# R107: apply verified-set ops (edit / cloze_reorder / rename). usage: python apply_ops.py <db> <ops.json>
import sqlite3,json,sys,datetime,re
c=sqlite3.connect(sys.argv[1]);ops=json.load(open(sys.argv[2],encoding='utf-8'))
now=datetime.datetime.utcnow().strftime('%Y-%m-%dT%H:%M:%S.000000Z');cache={};cnt={}
def load(i):
  if i not in cache:
    d=json.loads(c.execute("select data from rows where sheet='library' and id=?",(i,)).fetchone()[0])
    s=isinstance(d['quizData'],str);qd=json.loads(d['quizData']) if s else d['quizData'];cache[i]=(d,s,qd)
  return cache[i]
def lst(qd): return qd['questions'] if isinstance(qd,dict) else qd
for o in ops:
  d,s,qd=load(o.get('set_id') or o.get('id'))
  if o['op']=='edit':
    q=lst(qd)[o['pos']]
    for k,v in o['fields'].items():
      if v is None: q.pop(k,None)
      else: q[k]=v
  elif o['op']=='cloze_reorder':
    for q,t in zip(lst(qd),o['targets']):
      ci=q['correctIndex']
      for f in ('options_en','options_bn'):
        if isinstance(q.get(f),list): q[f][ci],q[f][t]=q[f][t],q[f][ci]
      assert not re.search(r'\([A-D]\)',str(q.get('explanation_en',''))+str(q.get('explanation_bn','')))
      q['correctIndex']=t
  elif o['op']=='rename': d['title']=o['title']
  cnt[o['op']]=cnt.get(o['op'],0)+1
with c:
  for i,(d,s,qd) in cache.items():
    d['quizData']=json.dumps(qd,ensure_ascii=False) if s else qd;d['updatedAt']=now
    c.execute("update rows set data=? where sheet='library' and id=?",(json.dumps(d,ensure_ascii=False),i))
print('ops',cnt,'rows',len(cache))
