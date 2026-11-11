# R73 (Claude). (1) 2 harder Counting-of-Figures sets, (2) top up 2 short old picture sets to 30,
# (3) fix Bengali option ORDER that differs from English (correctIndex follows English) in all active exams.
# Every count is computed twice: r73_count (maximal-line graph) and r67 count_fig. Usage: python -X utf8 tools/r73/r73_build.py <db> verify73/r73_sets.json [--check]
import json, sys, os, uuid, base64, datetime, sqlite3
H = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, H); sys.path.insert(0, os.path.join(H, '..', 'r67'))
from r73_count import count, _norm
from r67_figcheck import count_fig
db, src = sys.argv[1], sys.argv[2]; check = '--check' in sys.argv
Q = json.load(open(src, encoding='utf-8'))
def svg(sg):
    mx = max(max(t[0], t[2]) for t in sg); my = max(max(t[1], t[3]) for t in sg); sc = 260 / max(mx, my, 1)
    s = [f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {mx*sc+40:.0f} {my*sc+40:.0f}" width="{mx*sc+40:.0f}" height="{my*sc+40:.0f}"><rect width="100%" height="100%" fill="white"/><g stroke="#111" stroke-width="2.5" stroke-linecap="round">']
    s += [f'<line x1="{20+x1*sc:.1f}" y1="{20+(my-y1)*sc:.1f}" x2="{20+x2*sc:.1f}" y2="{20+(my-y2)*sc:.1f}"/>' for x1, y1, x2, y2 in sg]
    return 'data:image/svg+xml;base64,' + base64.b64encode((''.join(s) + '</g></svg>').encode()).decode()
errs = []
for q in Q:
    f = q['figure']; key = q['options_en']['ABCD'.index(q['answer'])]
    a = count(f['segments'])[f['count']]
    merged = [[float(p[0][0]), float(p[0][1]), float(p[1][0]), float(p[1][1])] for p in _norm(f['segments'])]
    b = count_fig(merged, f['count']) if f['count'] != 'rectangles' else a
    if f['count'] == 'rectangles':
        r = count_fig(merged, 'rect'); b = r
    if not (str(a) == str(b) == key): errs.append(f"{q['set']} Q{q['q']}: key {key}, r73 {a}, r67 {b}")
    if len(set(q['options_en'])) != 4: errs.append(f"{q['set']} Q{q['q']}: options")
con = sqlite3.connect(db); c = con.cursor()
R = {i: json.loads(d) for i, d in c.execute("select id,data from rows where sheet='library'")}
def path(i):
    p = []
    while i in R: p.append(str(R[i].get('title', ''))); i = R[i].get('parentId')
    return ' / '.join(reversed(p))
cf = [i for i, o in R.items() if o.get('isFolder') in (True, 'True', 'true') and path(i) == "STUDENT'S EXAM / Reasoning / Counting of Figures"]
OLD_CF, OLD_NV = 'f939e25d-9444-4750-b397-2b67e42872d7', '067d4c72-32bd-489e-88e9-7e36fd476ce7'
mir = [o for o in R.values() if o.get('title') == 'Mirror & Water Image — Part 2: Mirror & Water Image Mixed (20 Qs)']
if len(cf) != 1: errs.append(f'Counting folder {len(cf)}')
if len(mir) != 1: errs.append('Mirror Part 2 not found')
if OLD_CF not in R or len(R[OLD_CF]['quizData']) != 19: errs.append('old Counting Set 2 is not 19 Qs')
if OLD_NV not in R or len(R[OLD_NV]['quizData']) != 28: errs.append('old Non-Verbal Set 1 is not 28 Qs')
TITLE = {'CH20-3': 'Counting of Figures — Part 3: Complex Triangles (20 Qs)', 'CH20-4': 'Counting of Figures — Part 4: Squares, Rectangles & Mixed (20 Qs)'}
if any(o.get('title') in TITLE.values() for o in R.values()): errs.append('Part 3/4 already exist')
if errs: print('R73 INVALID:', len(errs)); [print('  ' + e) for e in errs]; sys.exit(1)
# option-order fix
D = str.maketrans('০১২৩৪৫৬৭৮৯', '0123456789'); reorder = {}
for i, o in R.items():
    qd = o.get('quizData')
    if not qd or o.get('isActive') in (False, 'false'): continue
    qs = qd['questions'] if isinstance(qd, dict) else qd
    if not isinstance(qs, list): continue
    for x in qs:
        if not isinstance(x, dict): continue
        e, b = x.get('options_en'), x.get('options_bn')
        if not (isinstance(e, list) and isinstance(b, list) and len(e) == len(b) == 4): continue
        en = [str(s).strip() for s in e]; bn = [str(s).translate(D).strip() for s in b]
        if sorted(en) != sorted(bn) or en == bn or len(set(en)) != 4: continue
        x['options_bn'] = [b[bn.index(t)] for t in en]; reorder[i] = reorder.get(i, 0) + 1
print(f"R73 valid: 2 new sets, {len(Q)} figure questions counted twice, 11+2 top-up questions, {sum(reorder.values())} Bengali option lists to re-order in {len(reorder)} exams")
if check: sys.exit(0)
now = datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z')
def mk(q, n):
    return {"id": n, "question_en": q['question_en'], "question_bn": q['question_bn'], "options_en": q['options_en'], "options_bn": q['options_bn'],
            "explanation_bn": q['explanation_bn'], "explanation_en": "", "correctIndex": 'ABCD'.index(q['answer']), "len_type": "short",
            "image": svg(q['figure']['segments'])}
c.execute('BEGIN')
tpl = next(o for o in R.values() if o.get('quizData') and o.get('parentId') == cf[0])
for sid, t in TITLE.items():
    qs = [mk(q, n) for n, q in enumerate(sorted([q for q in Q if q['set'] == sid], key=lambda z: z['q']), 1)]
    o = dict(tpl); o.update(id=str(uuid.uuid4()), title=t, parentId=cf[0], quizData=qs, createdAt=now, updatedAt=now, trackingId='', isActive='',
                            timeLimit=20, marksCorrect=2, marksWrong=-0.5)
    c.execute("insert into rows(sheet,id,data) values('library',?,?)", (o['id'], json.dumps(o, ensure_ascii=False)))
R[OLD_CF]['quizData'] += [mk(q, 19 + n) for n, q in enumerate(sorted([q for q in Q if q['set'] == 'TOPUP'], key=lambda z: z['q']), 1)]
R[OLD_NV]['quizData'] += [dict(x, id=28 + n) for n, x in enumerate(mir[0]['quizData'][18:20], 1)]
for i in set(reorder) | {OLD_CF, OLD_NV}:
    R[i]['updatedAt'] = now
    c.execute("update rows set data=? where sheet='library' and id=?", (json.dumps(R[i], ensure_ascii=False), i))
con.commit()
print(f"R73 applied OK: 2 new sets, old sets now {len(R[OLD_CF]['quizData'])} and {len(R[OLD_NV]['quizData'])} Qs, {len(set(reorder) | {OLD_CF, OLD_NV})} exams updated")
