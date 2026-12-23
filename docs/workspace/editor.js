(function (root,factory) {
  const api=factory();
  if (typeof module==='object') module.exports=api;
  root.CommonEditor=api;
})(globalThis,function () {
  'use strict';
  const words = {
    python:'and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return True try while with yield',
    sql:'SELECT FROM WHERE JOIN LEFT RIGHT INNER OUTER FULL CROSS ON GROUP BY HAVING ORDER ASC DESC DISTINCT LIMIT OFFSET INSERT INTO VALUES UPDATE SET DELETE CREATE TABLE ALTER DROP AS WITH UNION ALL AND OR NOT NULL IS IN EXISTS COUNT SUM AVG MIN MAX CASE WHEN THEN ELSE END OVER PARTITION ROWS BETWEEN'
  };
  const keywords = Object.fromEntries(Object.entries(words).map(([name, list]) => [name,new Set(list.split(' '))]));
  const PYTHON = /#[^\n]*|"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|\b[A-Za-z_]\w*\b|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/gi;
  const SQL = /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:''|[^'])*'?|"(?:""|[^"])*"?|\b[A-Za-z_]\w*\b|\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/gi;
  const language = path => /\.py$/i.test(path) ? 'python' : /\.sql$/i.test(path) ? 'sql' : '';
  function tokens(source, name) {
    if (!keywords[name]) return [{text:source}];
    const chunks=[];
    let end=0;
    for (const match of source.matchAll(name==='python'?PYTHON:SQL)) {
      if (match.index>end) chunks.push({text:source.slice(end,match.index)});
      const text=match[0];
      const kind=/^(?:#|--|\/\*)/.test(text)?'comment':/^['"]/.test(text)?'string':/^\d/.test(text)?'number':
        keywords[name].has(name==='sql'?text.toUpperCase():text)?'keyword':null;
      chunks.push({text,kind});
      end=match.index+text.length;
    }
    chunks.push({text:source.slice(end)});
    return chunks;
  }
  function completions(name, prefix) {
    if (!prefix || !keywords[name]) return [];
    return [...keywords[name]].filter(term=>term.toLowerCase().startsWith(prefix.toLowerCase())&&term!==prefix).slice(0,8);
  }
  function lineInfo(text,offset) {
    const p=Math.max(0,Math.min(offset,text.length)), before=text.slice(0,p);
    return {line:before.split('\n').length,column:p-before.lastIndexOf('\n'),count:text.split('\n').length};
  }
  function lineOffset(text,line) {
    const lines=text.split('\n');
    if(!Number.isInteger(line)||line<1||line>lines.length)throw Error('Line must be between 1 and '+lines.length+'.');
    let offset=0;
    for(let i=0;i<line-1;i++)offset+=lines[i].length+1;
    return offset;
  }
  function find(text,query,from=0) {
    if(!query)return -1;
    const index=text.toLowerCase().indexOf(query.toLowerCase(),from);
    return index<0&&from>0?text.toLowerCase().indexOf(query.toLowerCase()):index;
  }
  function indent(text,start,end,remove=false) {
    if(start===end&&!remove)return {text:text.slice(0,start)+'    '+text.slice(end),start:start+4,end:start+4};
    const from=text.lastIndexOf('\n',Math.max(-1,start-1))+1,last=end>start&&text[end-1]==='\n'?end-1:end;
    const to=text.indexOf('\n',last),until=to<0?text.length:to;
    const next=text.slice(from,until).split('\n').map(s=>remove?s.replace(/^(?: {1,4}|\t)/,''):'    '+s).join('\n');
    return {text:text.slice(0,from)+next+text.slice(until),start:from,end:from+next.length};
  }

  function compare(before, after) {
    const left=before.split('\n'),right=after.split('\n');
    let prefix=0,suffix=0;
    const shortest=Math.min(left.length,right.length);
    while(prefix<shortest&&left[prefix]===right[prefix])prefix++;
    while(suffix<shortest-prefix&&left[left.length-1-suffix]===right[right.length-1-suffix])suffix++;
    const lines=items=>items.map((text,index)=>({text,changed:index>=prefix&&index<items.length-suffix}));
    return {before:lines(left),after:lines(right)};
  }

  function enhance(root) {
    for(const textarea of root.querySelectorAll('textarea.source-editor')) {
      if(textarea.dataset.enhanced==='1')continue;
      textarea.dataset.enhanced='1';
      textarea.wrap='off';
      const shell=document.createElement('div');
      shell.className='editor-chrome';
      textarea.before(shell);
      const toolbar=document.createElement('div');
      toolbar.className='editor-toolbar';
      toolbar.innerHTML='<button type="button" data-editor-find>Find</button><button type="button" data-editor-line>Go to line</button><button type="button" data-editor-indent>Indent selection</button><button type="button" data-editor-outdent>Outdent</button><button type="button" data-editor-complete>Suggest keyword</button><span class="editor-status"></span>';
      const surface=document.createElement('div');
      surface.className='editor-surface';
      const gutter=document.createElement('pre');
      gutter.className='editor-gutter';
      gutter.setAttribute('aria-hidden','true');
      const code=document.createElement('div');
      code.className='editor-code';
      const highlight=document.createElement('pre');
      highlight.className='editor-highlight';
      highlight.setAttribute('aria-hidden','true');
      const suggestion=document.createElement('div');
      suggestion.className='editor-suggestions';
      suggestion.hidden=true;
      suggestion.setAttribute('aria-label','Keyword suggestions');
      const status=toolbar.querySelector('.editor-status');
      const complete=toolbar.querySelector('[data-editor-complete]');
      const pathInput=textarea.form?.elements.namedItem('path');
      const mode=()=>language(pathInput?.value||'')||textarea.dataset.language||'';
      shell.append(toolbar,surface,suggestion);
      surface.append(gutter,code);
      code.append(highlight,textarea);
      let rendered, renderedMode, lines;
      function update() {
        const info=lineInfo(textarea.value,textarea.selectionStart), activeLanguage=mode();
        if (lines!==info.count) {
          lines=info.count;
          gutter.textContent=Array.from({length:Math.min(lines,40001)},(_,i)=>i+1).join('\n');
        }
        if (rendered!==textarea.value || renderedMode!==activeLanguage) {
          rendered=textarea.value;
          renderedMode=activeLanguage;
          highlight.replaceChildren();
          if (activeLanguage) {
            const fragment=document.createDocumentFragment();
            let plain='';
            for (const token of tokens(rendered,activeLanguage)) {
              if (!token.kind) { plain+=token.text; continue; }
              if (plain) { fragment.append(plain); plain=''; }
              const span=document.createElement('span');
              span.className='token-'+token.kind;
              span.textContent=token.text;
              fragment.append(span);
            }
            fragment.append(plain+'\n');
            highlight.append(fragment);
          }
          code.classList.toggle('editor-colored',Boolean(activeLanguage));
          complete.hidden=!activeLanguage;
        }
        gutter.scrollTop=highlight.scrollTop=textarea.scrollTop;
        highlight.scrollLeft=textarea.scrollLeft;
        status.textContent='Ln '+info.line+', Col '+info.column+' · '+info.count+' lines';
      }
      function change(start,end,text,selectionStart,selectionEnd=selectionStart) {
        textarea.focus();
        textarea.setRangeText(text,start,end,'end');
        textarea.setSelectionRange(selectionStart,selectionEnd);
        textarea.dispatchEvent(new Event('input',{bubbles:true}));
      }
      function shift(remove) {
        const result=indent(textarea.value,textarea.selectionStart,textarea.selectionEnd,remove);
        change(0,textarea.value.length,result.text,result.start,result.end);
      }
      function moveTo(start,end,line) {
        textarea.focus();
        textarea.setSelectionRange(start,end);
        textarea.scrollTop=Math.max(0,(line-3)*parseFloat(getComputedStyle(textarea).lineHeight));
        update();
      }
      function search() {
        const query=prompt('Find text',textarea.value.slice(textarea.selectionStart,textarea.selectionEnd));
        if(!query)return;
        const index=find(textarea.value,query,textarea.selectionEnd);
        if(index<0){status.textContent='No matches';return;}
        moveTo(index,index+query.length,lineInfo(textarea.value,index).line);
      }
      function go() {
        const input=prompt('Go to line',String(lineInfo(textarea.value,textarea.selectionStart).line));
        if(input===null)return;
        try {
          const line=Number(input),offset=lineOffset(textarea.value,line);
          moveTo(offset,offset,line);
        } catch(error){status.textContent=error.message;}
      }
      function suggest() {
        const end=textarea.selectionStart, prefix=textarea.value.slice(0,end).match(/[a-z_]+$/i)?.[0]||'';
        const values=completions(mode(),prefix);
        suggestion.replaceChildren();
        suggestion.hidden=!values.length;
        if (!values.length) {status.textContent='Type the start of a keyword to see suggestions.';return;}
        for(const value of values) {
          const item=document.createElement('button');
          item.type='button';
          item.textContent=value;
          item.onclick=()=>change(end-prefix.length,end,value,end-prefix.length+value.length);
          suggestion.append(item);
        }
        suggestion.firstElementChild.focus();
      }
      toolbar.querySelector('[data-editor-find]').onclick=search;
      toolbar.querySelector('[data-editor-line]').onclick=go;
      toolbar.querySelector('[data-editor-indent]').onclick=()=>shift(false);
      toolbar.querySelector('[data-editor-outdent]').onclick=()=>shift(true);
      complete.onclick=suggest;
      textarea.addEventListener('keydown',event=>{
        if(event.code==='Space'&&event.ctrlKey&&!event.shiftKey&&!event.altKey&&mode()) {
          event.preventDefault();
          suggest();
        } else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='s'&&
             textarea.form?.dataset.form?.startsWith('edit-file:')) {
          event.preventDefault();
          textarea.form.requestSubmit();
        } else if(event.key==='Tab'&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&
             (event.shiftKey||textarea.selectionStart!==textarea.selectionEnd)) {
          event.preventDefault();
          shift(event.shiftKey);
        } else if(event.key==='Enter'&&!event.ctrlKey&&!event.metaKey) {
          const cursor=textarea.selectionStart,start=textarea.value.lastIndexOf('\n',cursor-1)+1;
          const leading=textarea.value.slice(start,cursor).match(/^[ \t]*/)[0];
          if(leading) {
            event.preventDefault();
            change(cursor,textarea.selectionEnd,'\n'+leading,cursor+leading.length+1);
          }
        }
      });
      suggestion.addEventListener('keydown',event=>{
        if(event.key==='Escape'){event.preventDefault();suggestion.hidden=true;textarea.focus();}
      });
      textarea.addEventListener('input',()=>{suggestion.hidden=true;});
      pathInput?.addEventListener('input',update);
      for(const event of ['input','click','keyup','select','scroll'])textarea.addEventListener(event,update);
      update();
    }
  }
  return {lineInfo,lineOffset,find,indent,language,tokens,completions,compare,enhance};
});
