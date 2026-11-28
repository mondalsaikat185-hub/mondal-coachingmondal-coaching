// R108 test: create Notes/Exams folders through the real server code, then run the real client
// visibility code (src/lib/library-split.ts) on what apiGetLibrary returns.
// usage: node folder_test.js <live-db-copy> <path-to-api-dir>
const os=require('os'),fs=require('fs'),path=require('path'),assert=require('assert');
const [dbPath,apiDir]=[process.argv[2],process.argv[3]];
const {DatabaseSync}=require('node:sqlite');
const rows=new DatabaseSync(dbPath).prepare("select data from rows where sheet='library'").all().map(r=>JSON.parse(r.data));
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'r108-'));process.env.MC_SESSION_SECRET='testsecret';
const S=require(path.join(apiDir,'store'));const {handleRpc,_internal}=require(path.join(apiDir,'api'));
const ts=require(path.join(__dirname,'../../node_modules/typescript'));
const src=fs.readFileSync(path.join(__dirname,'../../src/lib/library-split.ts'),'utf8');
const m={exports:{}};new Function('module','exports',ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText)(m,m.exports);
const {visibleIds,buildSide}=m.exports;
const salt='abcd1234abcd1234';
S.replaceSheets({users:[{id:'admin1',name:'Admin',phone:'9000000001',role:'admin',status:'active',salt,passcode:_internal.hashPasscode('testpass',salt),batchId:'',tokenVersion:1}],
  batches:[],library:rows,payments:[],notifications:[],examSessions:[],examResults:[],attendance:[],sessions:[]},{},{});
const PUB='MondalCoachingSecureToken2026!';
(async()=>{
  const call=(a,args,t)=>handleRpc({action:a,args,token:t||PUB});
  const tok=(await call('apiLoginUser',['9000000001','testpass'])).data.data.sessionToken;
  const lib=(await call('apiGetLibrary',[],tok)).data.data;const v=visibleIds(lib,[],null);
  const n=buildSide(lib,v,'note'),e=buildSide(lib,v,'exam');
  const wb=lib.filter(x=>x.title==='West Bengal Geography'&&x.parentId==='qj9ci0sUWdEholRqty00');
  const fN=wb.find(x=>x.folderMode==='NOTE'),fE=wb.find(x=>x.folderMode==='EXAM');
  const ok=[!!fN&&n.folders.some(f=>f.id===fN.id),!!fE&&e.folders.some(f=>f.id===fE.id),!!fN&&!e.folders.some(f=>f.id===fN.id),
    e.files.some(f=>f.id==='96850dc0-3ee4-47cf-9808-06e5ec1b0a1e'),lib.filter(x=>x.type==='folder').every(x=>'folderMode' in x)];
  console.log('WB Notes folder in Notes view',ok[0],'| WB Exams folder in Exams view',ok[1],'| Notes folder not in Exams view',ok[2],'| Cube Cutting exam back in Exams',ok[3],'| summary has folderMode',ok[4]);
  console.log(ok.every(Boolean)?'R108 LIVE CHECK PASS':'R108 LIVE CHECK FAIL');
})().catch(e=>{console.error('ERR',e);process.exit(1)});
