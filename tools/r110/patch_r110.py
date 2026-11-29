# R110: "Verified" sets first everywhere (library lists, exam-notification picker) + badge. usage: python patch_r110.py <repo-root>
import sys,os
root=sys.argv[1]
def edit(rel,pairs):
  p=os.path.join(root,rel);raw=open(p,encoding='utf-8',newline='').read();crlf='\r\n' in raw;s=raw.replace('\r\n','\n')
  for old,new,cnt in pairs:
    n=s.count(old);assert n==cnt or (cnt==-1 and n>0),(rel,old[:70],n)
    s=s.replace(old,new)
  if crlf: s=s.replace('\n','\r\n')
  open(p,'w',encoding='utf-8',newline='').write(s);print('patched',rel)
HELP='''
/** R110: a set whose title carries "— Verified (N Qs)" is the teacher's checked test set. */
export function isVerifiedTitle(title?: string | null): boolean {
  return /—\\s*Verified\\s*\\(/i.test(String(title || ''));
}

/** R110: comparator part — Verified sets come first; returns 0 when both or neither are Verified. */
export function verifiedFirst(a: { title?: string | null }, b: { title?: string | null }): number {
  return (isVerifiedTitle(b?.title) ? 1 : 0) - (isVerifiedTitle(a?.title) ? 1 : 0);
}
'''
p=os.path.join(root,'src/lib/library-split.ts');s=open(p,encoding='utf-8',newline='').read()
if 'isVerifiedTitle' not in s:
  nl='\r\n' if '\r\n' in s else '\n';open(p,'w',encoding='utf-8',newline='').write(s.rstrip()+nl+HELP.replace('\n',nl))
  print('patched library-split.ts')
SORT_OLD='''  const sortItems = (a: any, b: any) => {
     const seqA'''
SORT_NEW='''  const sortItems = (a: any, b: any) => {
     const vf = verifiedFirst(a, b); // R110: Verified sets on top
     if (vf) return vf;
     const seqA'''
for f in ['src/pages/AdminExams.tsx','src/pages/AdminLibrary.tsx']:
  s=open(os.path.join(root,f),encoding='utf-8',newline='').read().replace('\r\n','\n')
  imp=[l for l in s.split('\n') if "from '../lib/library-split'" in l][0]
  newimp=imp.replace('}',', verifiedFirst }',1) if 'verifiedFirst' not in imp else imp
  edit(f,[(SORT_OLD,SORT_NEW,1),(imp,newimp,1)])
for f in ['src/pages/StudentExams.tsx','src/pages/StudentLibrary.tsx']:
  s=open(os.path.join(root,f),encoding='utf-8',newline='').read().replace('\r\n','\n')
  imp=[l for l in s.split('\n') if "from '../lib/library-split'" in l][0]
  newimp=imp.replace('}',', verifiedFirst }',1) if 'verifiedFirst' not in imp else imp
  edit(f,[(".sort((a,b) => { const seqA",".sort((a,b) => { const vf = verifiedFirst(a, b); if (vf) return vf; const seqA",-1),(imp,newimp,1)])
f='src/components/ExamNotificationForm.tsx'
s=open(os.path.join(root,f),encoding='utf-8',newline='').read().replace('\r\n','\n')
lines=[l for l in s.split('\n') if l.startswith('import')]
lastimp=lines[-1]
BADGE='{isVerifiedTitle(ex.title) && <span className="ml-1 inline-block align-middle text-[10px] font-black uppercase tracking-wide bg-emerald-100 text-emerald-800 border border-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-400 px-1.5 py-0.5">✓ Verified</span>}'
edit(f,[(lastimp,lastimp+"\nimport { isVerifiedTitle, verifiedFirst } from '../lib/library-split';",1),
 ('''        return true;
      })
      .slice(0, 50);''','''        return true;
      })
      .sort(verifiedFirst) // R110: Verified sets first
      .slice(0, 50);''',1),
 ('<span className="text-sm font-bold">{ex.title}{ex.note','<span className="text-sm font-bold">{ex.title}'+BADGE+'{ex.note',1),
 ('<span className="text-sm font-bold leading-snug">{ex.title}</span>','<span className="text-sm font-bold leading-snug">{ex.title}'+BADGE+'</span>',1)])
edit('vps-api-v2/api.js',[('''    .sort((a, b) => (b.classDate.localeCompare(a.classDate)) || (b.ms - a.ms) || a.title.localeCompare(b.title))''',
'''    // R110: within the same class day the teacher's "— Verified (N Qs)" set comes first
    .sort((a, b) => (b.classDate.localeCompare(a.classDate)) || (isVerifiedTitleSrv(b.title) - isVerifiedTitleSrv(a.title)) || (b.ms - a.ms) || a.title.localeCompare(b.title))''',1),
 ('''function examCandidates(batch, nowMs, libIn, out, opts = {}) {''','''function isVerifiedTitleSrv(t) { return /—\\s*Verified\\s*\\(/i.test(String(t || '')) ? 1 : 0; }
function examCandidates(batch, nowMs, libIn, out, opts = {}) {''',1)])
# R110b: "all exams" picker also lists the GK chapter exams kept under "Only PDF Notes" (subject GK);
# the banking filter now drops only the discontinued Banking CA / IBPS / SLST lines, not GK Economics "Money & Banking".
edit('vps-api-v2/api.js',[
 ('''  const bankRegex = /bank|banking|ibps|sbi|rbi|slst/i;''','''  const bankRegex = /banking ca|ibps|slst/i;''',1),
 ('''    if (!folderPath.startsWith("STUDENT'S EXAM") && !folderPath.startsWith("Math's Sheet")) {''','''    const inNotesGk = folderPath.startsWith("Only PDF Notes");
    if (!folderPath.startsWith("STUDENT'S EXAM") && !folderPath.startsWith("Math's Sheet") && !inNotesGk) {''',1),
 ('''    const subject = folderParts[0] === "Math's Sheet" ? 'Math' : (folderParts[1] || 'Other');''','''    const subject = folderParts[0] === "Math's Sheet" ? 'Math' : (inNotesGk ? 'GK' : (folderParts[1] || 'Other'));''',1)])
edit('vps-api-v2/test/selftest.js',[("    const sunDate71 = '2026-11-15';","    // next Sunday (IST) so this test never falls into the past (was hard-coded 2026-11-15)\n    const sunDate71 = (() => { const d = new Date(Date.now() + 19800000); d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7 || 7)); return d.toISOString().slice(0, 10); })();",1)])
