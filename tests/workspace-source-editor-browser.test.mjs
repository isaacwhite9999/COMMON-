import assert from 'node:assert/strict';
import {launchBrowser} from './browser.mjs';

const browser=await launchBrowser();
try {
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const problems=[];
  page.on('pageerror',error=>problems.push(error.message));
  await page.goto(new URL('workspace/#research',process.env.COMMON_SITE_URL||'http://127.0.0.1:8765/').href);
  await page.getByLabel('Project name').fill('Editor fixture');
  await page.getByRole('button',{name:'Create project'}).click();
  await page.getByRole('link',{name:'Project files'}).click();
  const dialog=page.getByRole('dialog');
  async function create(path,code){
    await page.getByRole('button',{name:'New file',exact:true}).click();
    await dialog.getByLabel('Relative path').fill(path);
    await dialog.getByLabel('Source editor').fill(code);
    await dialog.getByRole('button',{name:'Create file'}).click();
    await page.getByRole('link',{name:'Switch to '+path}).waitFor();
  }
  await create('src/return.py','def mean():\n    return 1');
  assert.deepEqual(await page.locator('.editor-highlight .token-keyword').allTextContents(),['def','return']);
  await create('queries/research.sql',"select 'fixture' -- remark");
  assert.deepEqual(await page.locator('.editor-highlight .token-keyword').allTextContents(),['select']);
  const editor=page.locator('main').getByLabel('Source editor');
  await editor.fill('sel');
  await page.getByRole('button',{name:'Suggest keyword'}).click();
  await page.getByRole('button',{name:'SELECT',exact:true}).click();
  assert.equal(await editor.inputValue(),'SELECT');
  await page.getByRole('link',{name:'Switch to src/return.py'}).click();
  await page.getByRole('link',{name:'Switch to queries/research.sql'}).click();
  await page.getByRole('link',{name:'Switch to queries/research.sql'}).and(page.locator('[aria-current=page]')).waitFor();
  assert.equal(await editor.inputValue(),'SELECT');
  await editor.press('Control+s');
  await page.getByRole('button',{name:'Compare with saved source'}).click();
  assert.deepEqual(await dialog.locator('mark').allTextContents(),["select 'fixture' -- remark",'SELECT']);
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await page.reload();
  await page.getByRole('link',{name:'Switch to src/return.py'}).waitFor();
  assert.equal(await editor.inputValue(),'SELECT');
  await page.getByRole('button',{name:'Close tab src/return.py'}).click();
  assert.equal(await page.getByRole('link',{name:'Switch to src/return.py'}).count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(problems,[]);
  console.log('Python/SQL highlighting, keyboard suggestions and save, draft recovery, file tabs and revision comparison passed.');
} finally {await browser.close();}
