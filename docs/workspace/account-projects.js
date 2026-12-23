(() => {
  'use strict';

  const codec = window.CommonWorkspaceDocument;
  const element = (tag, content) => {
    const node = document.createElement(tag);
    if (content) node.textContent = content;
    return node;
  };
  function button(label, click, disabled) {
    const node = element('button', label);
    node.type = 'button';
    node.disabled = disabled;
    node.onclick = click;
    return node;
  }
  function link(label, href) {
    const node = element('a', label);
    node.href = href;
    return node;
  }
  function check(label, name) {
    const node = element('label');
    const input = element('input');
    input.type = 'checkbox';
    input.name = name;
    node.append(input, ' '+label);
    return node;
  }

  function mount({ replaceProject, getProject, isDirty, hasDraft, editVersion, navigate, notice }) {
    let client, known, connecting = false, owner, epoch = 0, busy = false;
    let opened, list, history, panel, localId, review, linkedId;
    let message = '';

    function show(text) { message = text; if (!panel?.isConnected && text) notice(text); draw(); }
    function session(value) {
      const id = value?.user?.id || null;
      if (known && owner === id) return;
      known = true;
      const previous = opened?.id;
      owner = id;
      epoch++;
      busy = false;
      opened = list = history = review = null;
      if (previous) replaceProject(null, previous);
      show(id ? '' : 'Sign in to access private account projects.');
    }
    async function connect() {
      if (known || connecting) return;
      connecting = true;
      show('Checking account availability…');
      try {
        client = await window.CommonSession.loadMemberClient();
        if (!client) {
          show('Account storage is unavailable in this preview. Device projects remain available.');
          return;
        }
        client.auth.onAuthStateChange((_event, value) => session(value));
        const startingEpoch = epoch;
        const {data,error} = await client.auth.getSession();
        if (error) throw error;
        if (startingEpoch === epoch) session(data.session);
      } catch {
        client = null;
        show('Account connection failed. Try again.');
      } finally {
        connecting = false;
        draw();
      }
    }
    const value = async request => {
      const {data,error} = await request;
      if (error) throw error;
      return data;
    };
    function run(callback) {
      if (!owner || busy) return;
      const startingEpoch = epoch;
      const current = () => startingEpoch === epoch;
      busy = true;
      draw();
      void (async () => {
        try { await callback(current); }
        catch (error) {
          if (current()) show(error.code==='40001'?
            'The account revision changed or is unavailable. Refresh in Account projects. Your current edits are still open.' :
            error.code==='54000'?'Your account has reached its 12-project IDE storage limit.':
            error.local?error.message:'The account request failed. Your current edits are still open. Try again.');
        } finally {
          if (current()) { busy = false; draw(); }
        }
      })();
    }
    function local(callback) {
      try { return callback(); } catch(error) { error.local = true; throw error; }
    }
    function refresh() {
      run(async current => {
        const data = await value(client.from('research_workspaces')
          .select('id,title,updated_at,research_workspace_documents(title,revision)')
          .eq('owner_id',owner).order('updated_at',{ascending:false}).order('id',{ascending:false}).limit(100));
        if (!current()) return;
        list = data;
        history = null;
        show('Showing up to 100 private Research Studio and Workspace projects.');
      });
    }
    function canReplace() {
      return !opened || !isDirty(opened.id) ||
        confirm('Discard unsaved edits in the currently opened account project?');
    }
    const openingState = () => ({project:getProject(opened?.id),edit:editVersion()});
    async function openRevision(entry, revision, expected, current, before) {
      const payload = revision===0 ? {version:1,name:entry.title,notes:'',files:[],notebook:[],relationshipRuns:[]} :
        (await value(client.from('research_workspace_revisions').select('payload').eq('workspace_id',entry.id)
          .eq('revision',revision).single())).payload;
      if (!current() || ((getProject(opened?.id)!==before.project || editVersion()!==before.edit) && !canReplace())) return;
      const project = local(()=>codec.project(entry.id,payload));
      const previous = opened?.id;
      opened = {id:entry.id,revision,expected,results:project.relationshipRuns.map(run=>run.id)};
      replaceProject(project,previous);
      navigate(entry.id);
      show(revision===0?'Opened the Studio project. Save an IDE revision to keep source and notebook changes.':
        'Opened account revision '+revision+'.');
    }
    function open(entry, revision, expected) {
      if (!canReplace()) return;
      const before = openingState();
      run(current=>openRevision(entry,revision,expected,current,before));
    }
    function viewHistory(entry) {
      run(async current => {
        const rows = await value(client.from('research_workspace_revisions').select('revision,created_at')
          .eq('workspace_id',entry.id).order('revision',{ascending:false}).limit(8));
        if (!current()) return;
        history = {entry,rows};
        show('Choose an account revision to open in Workspace.');
      });
    }
    function save(form, selection) {
      if (!form.reportValidity()) return;
      const original = getProject(selection.id);
      if (!original) { show('The project is no longer open.'); return; }
      if (hasDraft(selection.id)) { show('Save your editor draft as a file revision before saving the project to your account.'); return; }
      const before = openingState();
      const include = form.elements.results?.checked===true, executions = form.elements.executions?.checked===true;
      run(async current => {
        const payload = local(()=>codec.snapshot(original,include,executions));
        const revision = await value(client.rpc('save_research_workspace_revision_v1',{
          target:selection.target, expected:selection.expected, create_workspace:selection.create, document:payload
        }));
        if (!current()) return;
        const results = payload.relationshipRuns.map(run=>run.id);
        review = list = history = null;
        if (selection.create) {
          if ((getProject(opened?.id)!==before.project || editVersion()!==before.edit) && !canReplace()) {
            show('Account revision saved. Reopen the account project from the private library.');
            return;
          }
          // A new account project gets the Studio identity; the originating device project stays intact.
          const previous = opened?.id;
          const project = local(()=>codec.project(selection.target,payload));
          opened = {id:selection.target,revision,expected:revision,results};
          replaceProject(project,previous);
        } else {
          opened = {id:selection.target,revision,expected:revision,results};
          // The live editor may have changed during the request. Preserve newer local edits.
          replaceProject(null,null,original);
        }
        navigate(selection.target);
        show('Saved account revision '+revision+'.');
      });
    }

    function draw() {
      if (!panel?.isConnected) return;
      panel.replaceChildren();
      const status = element('p',message);
      status.setAttribute('role','status');
      panel.append(status);
      if (!client || !owner) {
        if (!known && !connecting) panel.append(button('Connect account',connect,false));
        if (known) panel.append(link('Sign in through Community','../live/'));
        return;
      }
      if (localId) {
        const project = getProject(localId);
        if (!project) return;
        const existing = opened?.id===localId;
        const label = existing?'Review account save':'Review upload to account';
        panel.append(button(label,()=>{
          if (!existing && !canReplace()) return;
          review = {id:localId,target:existing?opened.id:crypto.randomUUID(),expected:existing?opened.expected:0,create:!existing};
          draw();
        },busy));
        if (existing) panel.append(link('Open this project in Research Studio','../lab/?project='+encodeURIComponent(opened.id)));
        if (review?.id!==localId) return;
        const selection = review;
        const form = element('form');
        form.append(element('p','This revision sends the project title, notes, source files and their revisions, notebook cell text, and saved dataset fingerprints to your private account.'));
        form.append(element('p','CSV datasets from the dataset library, notebook output and other simulation records stay on this device. CSV files in the project source tree are included as source text.'));
        for(const [available,name,label] of [
          [project.relationshipRuns?.length,'results','Include relationship experiments and held-out observations'],
          [project.pythonRuns?.length,'executions','Include Python execution history, executed code and printed output']
        ]){
          if(!available)continue;
          const option=check(label,name);
          option.querySelector('input').checked=existing;
          form.append(option);
        }
        const consent = check('I authorize sending the selected project contents to my account','consent');
        consent.querySelector('input').required = true;
        const submit = element('button',selection.create?'Create private account project':'Save account revision');
        submit.type = 'submit';
        submit.disabled = busy;
        form.append(consent,submit);
        form.onsubmit = event => { event.preventDefault(); save(form,selection); };
        panel.append(form);
        return;
      }
      if(linkedId) panel.append(button('Open linked account project',()=>{
        if(!canReplace())return;
        const before = openingState();
        run(async current=>{
          const row=await value(client.from('research_workspaces')
            .select('id,title,research_workspace_documents(revision)').eq('owner_id',owner).eq('id',linkedId).single());
          if(!current())return;
          const revision=row.research_workspace_documents?.revision||0;
          await openRevision(row,revision,revision,current,before);
        });
      },busy));
      panel.append(button('Refresh account projects',refresh,busy));
      if (history) {
        const {entry,rows} = history;
        panel.append(element('h3',entry.title+' revisions'),button('Back to account projects',()=>{
          history = null;
          draw();
        },busy));
        for (const row of rows) panel.append(button('Open account revision '+row.revision,
          () => open(entry,row.revision,rows[0].revision),busy));
      } else if (list) {
        if (!list.length) panel.append(element('p','No account projects found.'));
        for (const entry of list) {
          const doc = entry.research_workspace_documents;
          const row = element('div');
          row.className = 'row';
          row.append(element('strong',doc?.title||entry.title),
            button('Open '+(doc?.title||entry.title),()=>open(entry,doc?.revision||0,doc?.revision||0),busy));
          if (doc) row.append(button('View revisions',()=>viewHistory(entry),busy));
          panel.append(row);
        }
      }
    }

    return {
      attach(container,id,linked) { panel = container; localId = id; linkedId = linked; draw(); },
      listCodeDrafts(project,callback) {
        if(opened?.id!==project)return;
        run(async current=>{
          const drafts=await value(client.from('research_assistant_drafts').select('id,goal,created_at')
            .eq('workspace_id',project).eq('owner_id',owner).order('created_at',{ascending:false}).limit(10));
          if(current()&&opened?.id===project)callback(drafts);
        });
      },
      readCodeDraft(project,id,callback) {
        if(opened?.id!==project||!codec.UUID.test(id))return;
        run(async current=>{
          const row=await value(client.from('research_assistant_drafts').select('id,draft').eq('id',id)
            .eq('workspace_id',project).eq('owner_id',owner).single());
          if(!current()||opened?.id!==project)return;
          callback(codec.pythonFromDraft(row.draft,row.id));
        });
      },
      owner: () => owner,
      opened: id => Boolean(id && opened?.id===id),
      canvasPath(projectId,experimentId) {
        if (opened?.id!==projectId) return 'canvas/?experiment='+encodeURIComponent(experimentId);
        if (!opened.results.includes(experimentId)) return null;
        return 'canvas/?'+new URLSearchParams({experiment:experimentId,workspace:projectId,revision:opened.revision});
      },
    };
  }

  window.CommonWorkspaceAccount = Object.freeze({ mount });
})();
