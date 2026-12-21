import assert from 'node:assert/strict';
import {join} from 'node:path';
import {launchBrowser} from './browser.mjs';

const browser = await launchBrowser();
const base = process.env.COMMON_SITE_URL || 'http://127.0.0.1:8765/';
const owner = '88800000-0000-4000-8000-000000000001';
const other = '88800000-0000-4000-8000-000000000002';
const projects = new Map();
const writes = [];
const browserErrors = [];
try {
  async function fixture(viewer, viewport) {
    const page = await browser.newPage({viewport});
    page.setDefaultTimeout(12_000);
    page.on('pageerror',error=>browserErrors.push(error.message));
    if (process.env.COMMON_PLOTLY_FILE) await page.route('https://cdn.plot.ly/plotly-3.3.1.min.js',route=>route.fulfill({
      path:process.env.COMMON_PLOTLY_FILE,contentType:'application/javascript',headers:{'Access-Control-Allow-Origin':'*'}
    }));
    if(process.env.COMMON_PYODIDE_FIXTURES) {
      const mime={'pyodide.js':'text/javascript','pyodide.asm.js':'text/javascript','pyodide.asm.wasm':'application/wasm',
        'pyodide-lock.json':'application/json','python_stdlib.zip':'application/zip'};
      await page.route('https://cdn.jsdelivr.net/pyodide/v0.27.7/full/*',route=>{
        const file=new URL(route.request().url()).pathname.split('/').at(-1);
        if(!Object.hasOwn(mime,file))return route.continue();
        return route.fulfill({path:join(process.env.COMMON_PYODIDE_FIXTURES,file),contentType:mime[file],
          headers:{'Access-Control-Allow-Origin':'*'}});
      });
    }
    await page.route('**/config.js', route=>route.fulfill({
      contentType:'application/javascript',
      body:'window.COMMON_CONFIG={communityBackendReady:true,supabaseUrl:"https://fixture.invalid",supabaseAnonKey:"fixture"};'
    }));
    await page.route('**/supabase.min.js', route=>route.fulfill({
      contentType:'application/javascript',
      body:`(() => {
        let viewer=${JSON.stringify(viewer)};
        const listeners=[];
        const session=()=>viewer?{user:{id:viewer}}:null;
        window.fixtureSession={change(user){viewer=user;for(const cb of listeners)cb('SIGNED_IN',session());}};
        const request=(method,details)=>fetch('/__workspace-test',{method:'POST',
          headers:{'content-type':'application/json'},body:JSON.stringify({viewer,method,...details})}).then(result=>result.json());
        window.supabase={createClient:()=>({
          auth:{getSession:async()=>({data:{session:session()}}),onAuthStateChange:fn=>{listeners.push(fn);}},
          rpc:(name,args)=>request(name,{args}),
          from(table){
            const matches={};
            const chain={select(columns){matches.columns=columns;return chain;},
              eq(key,value){matches[key]=value;return chain;},order(){return chain;},limit(){return chain;},
              single(){matches.single=true;return chain;},then(resolve,reject){return request(table,{matches}).then(resolve,reject);}};
            return chain;
          }
        })};
      })();`
    }));
    await page.route('**/__workspace-test', route=>{
      const {viewer,method,args,matches}=route.request().postDataJSON();
      const admit=record=>record?.owner===viewer;
      const reply=(data,error)=>route.fulfill({json:{data,error}});
      if (method==='research_workspaces') {
        const records=[...projects].filter(([id,record])=>admit(record)&&(!matches.id||matches.id===id)).map(([id,record])=>({
          id,title:record.revisions[0].name,research_workspace_documents:{title:record.revisions.at(-1).name,revision:record.revisions.length}
        }));
        return reply(matches.single?records[0]:records);
      }
      if (method==='research_assistant_drafts') {
        const record=projects.get(matches.workspace_id);
        const draft={id:'88800000-0000-4000-8000-000000000099',goal:'Prepare a Python report',created_at:'2025-01-01T00:00:00Z',
          draft:'Suggested code\n```python\nprint(17)\n```'};
        return reply(admit(record)?matches.single?draft:[draft]:[]);
      }
      if (method==='research_workspace_revisions') {
        const record=projects.get(matches.workspace_id);
        if (matches.single) return admit(record)&&record.revisions[matches.revision-1]?
          reply({payload:record.revisions[matches.revision-1]}):reply(null,{code:'PGRST116'});
        return reply(admit(record)?record.revisions.map((_,i)=>({revision:i+1})).reverse():[]);
      }
      if (method==='canvas_documents') return reply([]);
      assert.ok(args,'Unexpected query: '+method);
      const record=projects.get(args.target);
      if (method==='research_workspace_relationship_v1') return reply(admit(record)?
        record.revisions[args.revision_number-1]?.relationshipRuns.find(run=>run.id===args.experiment)||null:null);
      if (method==='save_research_workspace_revision_v1') {
        if (args.create_workspace && !record) projects.set(args.target,{owner:viewer,revisions:[]});
        const saved=projects.get(args.target);
        if (!admit(saved)||saved.revisions.length!==args.expected) return reply(null,{code:'40001'});
        writes.push(args.document);
        return reply(saved.revisions.push(args.document));
      }
      throw Error('Unexpected account fixture request: '+method);
    });
    return page;
  }
  const mobile=await fixture(owner,{width:390,height:844});
  await mobile.goto(new URL('workspace/#research',base).href);
  await mobile.getByLabel('Project name').fill('Private paired research');
  await mobile.getByRole('button',{name:'Create project'}).click();
  const notes=mobile.getByLabel('Hypothesis, sources, risk and falsification criteria');
  await notes.fill('Original private thesis');
  await mobile.getByRole('button',{name:'Save',exact:true}).click();
  await mobile.getByRole('link',{name:'Project files'}).click();
  await mobile.getByRole('button',{name:'Create source file'}).click();
  await mobile.getByLabel('Relative path').fill('models/signal.py');
  await mobile.getByLabel('Source editor').fill('print(42)');
  await mobile.getByRole('button',{name:'Create file',exact:true}).click();
  await mobile.getByRole('link',{name:'Relationship tests'}).click();
  const relationship=mobile.locator('form[data-form^=relationship-run]');
  for (const [side,scale] of [['predictor',1],['outcome',2]]) {
    const rows=Array.from({length:30},(_,i)=>[new Date(Date.UTC(2024,0,i+1)).toISOString().slice(0,10),i*scale].join(','));
    await relationship.locator('[name='+side+'Csv]').setInputFiles({name:'private-'+side+'.csv',
      mimeType:'text/csv',buffer:Buffer.from('Date,Value\n'+rows.join('\n'))});
  }
  await mobile.getByRole('button',{name:'Run relationship test'}).click();
  await mobile.getByRole('heading',{name:'Relationship evidence'}).waitFor();
  const localProject=await mobile.evaluate(()=>JSON.parse(localStorage.getItem('common-workspace-v1')).projects[0].id);
  assert.equal(writes.length,0);
  await mobile.getByRole('link',{name:'Account storage'}).click();
  await mobile.getByRole('button',{name:'Connect account'}).click();
  await mobile.getByRole('button',{name:'Review upload to account'}).click();
  await mobile.getByRole('button',{name:'Create private account project'}).click();
  assert.equal(writes.length,0);
  await mobile.getByLabel('Include relationship experiments and held-out observations').check();
  await mobile.getByLabel('I authorize sending the selected project contents to my account').check();
  await mobile.getByRole('button',{name:'Create private account project'}).click();
  await mobile.getByText('Saved account revision 1.').waitFor();
  const [accountId]=projects.keys();
  assert.notEqual(accountId,localProject);
  assert.equal(writes[0].files[0].content,'print(42)');
  assert.equal(writes[0].relationshipRuns[0].rmse,0);
  assert.doesNotMatch(JSON.stringify(writes[0]),/Date,Value/);
  assert.match(await mobile.getByRole('link',{name:'Open this project in Research Studio'}).getAttribute('href'),new RegExp(accountId));
  assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);

  const desktop=await fixture(owner,{width:1440,height:900});
  const library=new URL('workspace/#research/account',base).href;
  await desktop.goto(library+'/'+accountId);
  await desktop.getByRole('button',{name:'Connect account'}).click();
  await desktop.getByRole('button',{name:'Open linked account project'}).click();
  await desktop.getByRole('link',{name:'Project files'}).click();
  await desktop.getByRole('link',{name:'models/signal.py',exact:true}).click();
  assert.equal(await desktop.getByLabel('Source editor').inputValue(),'print(42)');
  await desktop.getByRole('link',{name:'Research notes'}).click();
  const original=desktop.getByLabel('Hypothesis, sources, risk and falsification criteria');
  assert.equal(await original.inputValue(),'Original private thesis');

  await mobile.getByRole('link',{name:'Research notes'}).click();
  await notes.fill('New account thesis');
  await mobile.getByRole('button',{name:'Save',exact:true}).click();
  await mobile.getByRole('link',{name:'Account storage'}).click();
  await mobile.getByRole('button',{name:'Review account save'}).click();
  await mobile.getByLabel('I authorize sending the selected project contents to my account').check();
  await mobile.getByRole('button',{name:'Save account revision'}).click();
  await mobile.getByText('Saved account revision 2.').waitFor();

  await original.fill('Conflicting device edits');
  await desktop.getByRole('button',{name:'Save',exact:true}).click();
  await desktop.getByRole('link',{name:'Account storage'}).click();
  await desktop.getByRole('button',{name:'Review account save'}).click();
  await desktop.getByLabel('I authorize sending the selected project contents to my account').check();
  await desktop.getByRole('button',{name:'Save account revision'}).click();
  await desktop.getByText(/The account revision changed/).waitFor();
  await desktop.getByRole('link',{name:'Research notes'}).click();
  assert.equal(await original.inputValue(),'Conflicting device edits');
  await desktop.getByRole('link',{name:'Account storage'}).click();
  await desktop.getByRole('link',{name:'View account projects and revisions'}).click();
  await desktop.getByRole('button',{name:'Refresh account projects'}).click();
  await desktop.getByRole('button',{name:'View revisions'}).click();
  desktop.once('dialog',dialog=>dialog.accept());
  await desktop.getByRole('button',{name:'Open account revision 1'}).click();
  await desktop.getByText('Opened account revision 1.').waitFor();
  await desktop.getByRole('link',{name:'Research notes'}).click();
  assert.equal(await original.inputValue(),'Original private thesis');
  await desktop.getByRole('link',{name:'Project files'}).click();
  await desktop.getByRole('button',{name:'Review saved assistant code'}).click();
  await desktop.getByRole('button',{name:'Inspect proposed code'}).click();
  assert.match(await desktop.getByLabel('Proposed code').inputValue(),/COMMON Research Studio assistant draft.*\nprint\(17\)/);
  await desktop.getByRole('button',{name:'Create reviewed Python file'}).click();
  await desktop.getByRole('button',{name:'Add Python notebook cell'}).click();
  await desktop.getByRole('button',{name:'Run Python cell'}).waitFor();
  await desktop.getByRole('link',{name:'Project files'}).click();
  await desktop.getByRole('link',{name:'research/assistant-88800000.py',exact:true}).click();
  await desktop.getByRole('link',{name:'Open in Python lab'}).click();
  await desktop.getByLabel('Python source',{exact:true}).waitFor();
  await desktop.getByRole('button',{name:'Run Python',exact:true}).click();
  assert.equal(await desktop.locator('iframe[title="Isolated local Python execution"]').count(),0);
  await desktop.getByLabel(/Run my own reviewed code locally/).check();
  await desktop.getByRole('button',{name:'Run Python',exact:true}).click();
  const output=desktop.locator('.python-result > pre').first();
  await output.waitFor({timeout:95_000});
  assert.equal((await output.textContent()).trim(),'17');
  await desktop.getByRole('link',{name:'Account storage'}).click();
  await desktop.getByRole('button',{name:'Review account save'}).click();
  await desktop.getByLabel('I authorize sending the selected project contents to my account').check();
  await desktop.getByLabel('Include Python execution history, executed code and printed output').check();
  await desktop.getByRole('button',{name:'Save account revision'}).click();
  await desktop.getByText('Saved account revision 3.').waitFor();
  assert.match(writes.at(-1).files.at(-1).content,/print\(17\)/);
  assert.equal(writes.at(-1).pythonRuns[0].output.trim(),'17');
  assert.match(writes.at(-1).notebook[0].text,/print\(17\)/);
  assert.equal(writes.at(-1).pythonRuns[0].environment.prepared,true);
  const reopened=await fixture(owner,{width:390,height:844});
  await reopened.goto(library+'/'+accountId);
  await reopened.getByRole('button',{name:'Connect account'}).click();
  await reopened.getByRole('button',{name:'Open linked account project'}).click();
  await reopened.getByRole('link',{name:'Python lab'}).click();
  await reopened.locator('.python-result > pre').filter({hasText:'17'}).waitFor();
  await reopened.getByRole('link',{name:'Research notebook'}).click();
  await reopened.getByRole('button',{name:'Run Python cell'}).waitFor();
  await reopened.close();
  await desktop.getByRole('link',{name:'Relationship tests'}).click();
  await desktop.getByRole('link',{name:'Open experiment'}).click();
  await desktop.getByRole('button',{name:'Verify held-out evidence'}).click();
  const check=desktop.getByRole('dialog');
  await check.getByRole('heading',{name:'Independent holdout check'}).waitFor();
  assert.equal(await check.getByRole('cell',{name:'Passed',exact:true}).count(),3);
  await check.getByRole('button',{name:'Close',exact:true}).click();
  await desktop.getByRole('link',{name:/Open experiment in Canvas/}).click();
  const canvas=desktop.url();
  await desktop.getByRole('button',{name:'Load experiment application'}).click();
  await desktop.locator('#application-status').filter({hasText:'9 of 9 source rows'}).waitFor();
  assert.equal(await desktop.locator('#application-panels [data-chart-panel]').count(),3);
  await desktop.evaluate(id=>fixtureSession.change(id),other);
  await desktop.getByText('Account changed. The research source was cleared.').waitFor();
  assert.equal(await desktop.locator('#application-panels [data-chart-panel]').count(),0);

  await mobile.evaluate(id=>fixtureSession.change(id),other);
  await mobile.getByRole('heading',{name:'Account projects',exact:true}).waitFor();
  await mobile.getByRole('button',{name:'Refresh account projects'}).click();
  await mobile.getByText('No account projects found.').waitFor();
  const local=await mobile.evaluate(()=>JSON.parse(localStorage.getItem('common-workspace-v1')).projects);
  assert.deepEqual(local.map(project=>[project.id,project.notes]),[[localProject,'Original private thesis']]);
  const unauthorized=await fixture(other,{width:390,height:844});
  await unauthorized.goto(canvas);
  await unauthorized.getByRole('button',{name:'Load experiment application'}).click();
  await unauthorized.getByText('This experiment is unavailable to the current account.').waitFor();
  assert.deepEqual(browserErrors,[]);
  console.log('Consent, stable identity, cross-device revisions, conflict recovery, Canvas rendering and member isolation passed.');
} finally { await browser.close(); }
