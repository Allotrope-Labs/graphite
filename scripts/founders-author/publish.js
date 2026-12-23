const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const {join}=require('node:path');
const fs=require('node:fs');
const {readFounders,founderStrokes,LIMIT}=require('../../src/content/founders');
const {origin}=require('../../resources/cdn.json');
const run=promisify(execFile);
const repository='https://github.com/DM-13-Prod/Graphite-Resources.git';
const file='data/founders.json';
// First release only: only the reviewed Pages build, verification and trigger
// may accompany the initial feed. Never stage arbitrary workflow edits.
const setup={
  'generator/build-pages.mjs':'8b579644b9be0c4ec35f6e48027ca435384c96f2',
  'generator/verify-pages.mjs':'a55935e6bda707352efd73bacf3e0796bd20bbba',
  '.github/workflows/update-banner.yml':'67070dca62f96eea080889dd05835ea645b5e300'
};
const same=(a,b)=>a?.revision===b?.revision&&a?.grph===b?.grph;
const requireState=(ok,msg)=>{if(!ok)throw Error(msg);};
const stale='Состояние репозитория изменилось. Повтори проверку.';
const subject=n=>`Publish Graphite founders revision ${n}`;

function gitClient(dir){
  const windowsGit='C:\\Program Files\\Git\\cmd\\git.exe';
  const git=process.platform==='win32'&&fs.existsSync(windowsGit)?windowsGit:'git';
  return async(...args)=>{
    try{
      const {stdout}=await run(git,args,{cwd:dir,windowsHide:true,timeout:90000,maxBuffer:4*1024*1024,
        env:{...process.env,GIT_TERMINAL_PROMPT:'0'}});
      return stdout.trimEnd();
    }catch(error){
      if(error.code==='ENOENT')throw Error('Проверь установку Git и папку Graphite-Resources.');
      if(args[0]==='push')throw Error('Отправка не подтверждена. Проверь доступ к GitHub и повтори публикацию этой же ревизии.');
      if(args[0]==='fetch')throw Error('Не удалось получить main. Проверь подключение и вход в GitHub через Git.');
      throw Error(`Не удалось выполнить git ${args[0]}. Проверь Graphite-Resources в Git.`);
    }
  };
}

async function checkRepo(dir,git){
  requireState(fs.realpathSync.native(await git('rev-parse','--show-toplevel'))===fs.realpathSync.native(dir)&&
    await git('symbolic-ref','--short','HEAD')==='main','Открой ветку main в Graphite-Resources.');
  requireState(await git('remote','get-url','--all','origin')===repository&&
    await git('remote','get-url','--push','--all','origin')===repository,'Проверь адрес origin в Graphite-Resources.');
  const meta=await git('rev-parse','--absolute-git-dir');
  requireState(!['MERGE_HEAD','CHERRY_PICK_HEAD','REVERT_HEAD','rebase-apply','rebase-merge','sequencer'].some(n=>fs.existsSync(join(meta,n))),
    'Заверши текущую операцию Git в Graphite-Resources.');
}

async function checkFiles(dir,git,files){
  const status=await git('status','--porcelain=v1','--untracked-files=all','--no-renames');
  requireState(!status||status.split('\n').every(line=>files.includes(line.slice(3))&&['??',' M','M ','A '].includes(line.slice(0,2))),
    'В Graphite-Resources есть другие правки. Сохрани их отдельно и повтори публикацию.');
  for(const name of files){
    const path=join(fs.realpathSync.native(dir),name);
    requireState(fs.realpathSync.native(path)===path&&fs.statSync(path).isFile(),`Проверь файл ${name}.`);
    if(name!==file)requireState(await git('hash-object','--',name)===setup[name],`Изменён ${name}. Для первой публикации нужна проверенная версия.`);
  }
}

async function checkCommit(git,base,head,files,feed){
  const paths=(await git('diff','--no-renames','--name-only',base,head)).split('\n');
  requireState(await git('show','-s','--format=%P',head)===base&&await git('show','-s','--format=%s',head)===subject(feed.revision)&&
    paths.includes(file)&&paths.every(p=>files.includes(p)),'В main есть посторонние неопубликованные коммиты. Проверь их вручную.');
  for(const name of files){
    const entry=await git('ls-tree',head,'--',name);
    requireState(entry.startsWith('100644 blob ')&&(name===file||entry.split(/\s/)[2]===setup[name]),stale);
  }
  // Compare the entire JSON, not only its revision. No extra fields or files.
  requireState((await git('show',`${head}:${file}`)).replace(/\r\n/g,'\n')===JSON.stringify(feed,null,2),stale);
}

async function planPublication(dir,review,git=gitClient(dir)){
  await checkRepo(dir,git);
  await git('fetch','--no-tags','origin','refs/heads/main:refs/remotes/origin/main');
  const base=await git('rev-parse','refs/remotes/origin/main');
  const first=!(await git('ls-tree',base,'--',file));
  const files=first?[file,...Object.keys(setup)]:[file];
  const feed=review.expected;
  if(!first){
    const remote=readFounders(JSON.parse(await git('show',`${base}:${file}`)));
    requireState(remote,'В main некорректный founders.json.');
    if(same(remote,feed))return {published:true,head:base,feed};
    await founderStrokes(remote);
    requireState(remote.revision<feed.revision&&
      (remote.revision!==review.previous.revision||same(remote,review.previous)),
      'В GitHub уже есть более новая или конфликтующая ревизия. Сверь список с main перед экспортом.');
  }
  await checkFiles(dir,git,files);
  const head=await git('rev-parse','HEAD');
  const common=await git('merge-base',base,head);
  const retry=head!==base&&common===base;
  if(retry)await checkCommit(git,base,head,files,feed);
  else if(head!==base){
    requireState(common===head&&!(await git('diff','--name-only',head,base,'--',...files)),
      'Ветка main или исходный список изменились. Сначала сверь локальные изменения с GitHub.');
  }
  review.verify();
  async function send(verify,progress){
    await checkRepo(dir,git);await checkFiles(dir,git,files);
    requireState(await git('rev-parse','HEAD')===head&&await git('rev-parse','refs/remotes/origin/main')===base,stale);
    verify();review.verify();
    let commit=head;
    if(!retry){
      if(head!==base)await git('merge','--ff-only',base);
      progress('Сохраняю проверенную ревизию…');
      verify();review.write();
      await git('add','--',...files);
      await checkFiles(dir,git,files);
      requireState(await git('rev-parse','HEAD')===base,stale);
      verify();review.verify();
      await git('commit','--only','-m',subject(feed.revision),'--',...files);
      commit=await git('rev-parse','HEAD');
    }
    await checkCommit(git,base,commit,files,feed);
    await checkRepo(dir,git);verify();review.verify();
    progress('Отправляю в GitHub…');
    // Push only the inspected commit; a concurrent update is rejected by Git.
    await git('push','--no-follow-tags','origin',`${commit}:refs/heads/main`);
    return commit;
  }
  return {first,retry,files,feed,send};
}

async function checkPages(feed,signal,request=fetch){
  const response=await request(`${origin}/${file}`,{signal,cache:'no-cache',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
  if(response.status!==200||!response.body)return false;
  const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let bytes=0,text='';
  for(;;){
    const {value,done}=await reader.read();if(done)break;
    bytes+=value.byteLength;
    if(bytes>LIMIT){await reader.cancel();return false;}
    text+=decoder.decode(value,{stream:true});
  }
  const current=readFounders(JSON.parse(text+decoder.decode()));
  return same(current,feed);
}
module.exports={planPublication,checkPages,gitClient};
