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
  const GEO='qj9ci0sUWdEholRqty00';
  const view=async(side)=>{const lib=(await call('apiGetLibrary',[],tok)).data.data;const v=visibleIds(lib,[],null);return buildSide(lib,v,side);};
  const has=(res,id)=>res.folders.some(f=>f.id===id);
  const fN=(await call('apiSaveLibraryItem',[{title:'West Bengal Geography',isFolder:true,type:'folder',folderMode:'NOTE',parentId:GEO,isActive:true}],tok)).data.data;
  const fE=(await call('apiSaveLibraryItem',[{title:'West Bengal Geography',isFolder:true,type:'folder',folderMode:'EXAM',parentId:GEO,isActive:true}],tok)).data.data;
  let n=await view('note'),e=await view('exam');
  console.log('empty NOTE folder: notes view',has(n,fN.id),'| exams view',has(e,fN.id));
  console.log('empty EXAM folder: exams view',has(e,fE.id),'| notes view',has(n,fE.id));
  // a nested empty folder and items inside
  const sub=(await call('apiSaveLibraryItem',[{title:'Sub test',isFolder:true,type:'folder',folderMode:'NOTE',parentId:fN.id,isActive:true}],tok)).data.data;
  n=await view('note');console.log('nested empty NOTE folder visible',has(n,sub.id));
  const note=(await call('apiSaveLibraryItem',[{title:'WB note 1',type:'note',parentId:fN.id,contentUrl:'https://drive.google.com/x'}],tok)).data.data;
  const ex=(await call('apiSaveLibraryItem',[{title:'WB exam 1',type:'exam',parentId:fE.id,examType:'Bilingual MCQ',quizData:'[]'}],tok)).data.data;
  n=await view('note');e=await view('exam');
  console.log('note inside NOTE folder visible',n.files.some(f=>f.id===note.id),'| exam inside EXAM folder visible',e.files.some(f=>f.id===ex.id),'| EXAM folder still visible',has(e,fE.id));
  // a folder created at the root of each side
  const rN=(await call('apiSaveLibraryItem',[{title:'Root test N',isFolder:true,type:'folder',folderMode:'NOTE',parentId:null}],tok)).data.data;
  const rE=(await call('apiSaveLibraryItem',[{title:'Root test E',isFolder:true,type:'folder',folderMode:'EXAM',parentId:null}],tok)).data.data;
  n=await view('note');e=await view('exam');console.log('root NOTE folder',has(n,rN.id),'| root EXAM folder',has(e,rE.id));
  // rename keeps folderMode
  await call('apiSaveLibraryItem',[{id:fN.id,title:'West Bengal Geography (renamed)'}],tok);
  n=await view('note');console.log('renamed NOTE folder still visible',has(n,fN.id));
  // toggling multiple attempts on an exam (partial update) must keep it an exam
  await call('apiSaveLibraryItem',[{id:ex.id,allowMultipleAttempts:true}],tok);
  e=await view('exam');console.log('exam after partial update still an exam',e.files.some(f=>f.id===ex.id));
  const rn=(await call('apiGetLibrary',[],tok)).data.data.find(x=>x.id===fN.id);console.log('renamed folder title/mode',rn.title,rn.type,rn.folderMode);
})().catch(e=>{console.error('ERR',e);process.exit(1)});
