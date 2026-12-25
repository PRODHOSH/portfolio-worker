/** The one page of this API: where the owner reads new notes and lets them through. It holds no data itself. */
export const adminPage = (nonce: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Notes waiting</title>
<style nonce="${nonce}">
body{margin:0;background:#f8eed6;color:#1b2145;font:500 16px/1.5 system-ui,sans-serif}main{max-width:640px;margin:0 auto;padding:32px 20px 64px}h1{font-size:28px;margin:0 0 20px}
button,input{font:700 16px/1 system-ui,sans-serif;min-height:44px;border-radius:10px;padding:0 16px}input{box-sizing:border-box;width:100%;border:2px solid #1b2145;background:#fffaf0;margin:6px 0 12px}
button{border:0;background:#1b2145;color:#fff;cursor:pointer}button.no{background:none;color:#9e2f13;text-decoration:underline}button[aria-pressed=false]{background:none;color:#1b2145;box-shadow:inset 0 0 0 2px}
nav{display:flex;gap:8px;margin-bottom:20px}ul{list-style:none;margin:0;padding:0;display:grid;gap:12px}li{background:#fffaf0;border-radius:8px;box-shadow:0 0 0 2px #1b2145;padding:16px}li p{margin:0 0 4px;font-weight:700;overflow-wrap:anywhere}li small{display:block;margin-bottom:12px;color:#4d5170}li div{display:flex;gap:8px}:focus-visible{outline:3px solid #c43d1c;outline-offset:2px}[hidden]{display:none!important}
</style></head><body><main><h1>Notes waiting</h1>
<form id="in"><label for="k">Password</label><input id="k" type="password" autocomplete="current-password" required><button>Log in</button></form>
<nav hidden><button data-v="waiting" aria-pressed="true">Waiting</button><button data-v="shown" aria-pressed="false">Shown</button><button data-v="scores" aria-pressed="false">Scores</button></nav><p id="s" role="status"></p><ul id="l"></ul></main>
<script nonce="${nonce}">
const $=s=>document.querySelector(s);let key=sessionStorage.getItem('k')||'',view='waiting';
const call=async(path,body)=>{const r=await fetch('/v1/admin/'+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+key,...(body?{'content-type':'application/json'}:{})},body:body&&JSON.stringify(body)});const j=await r.json().catch(()=>({}));if(!r.ok)throw Error(j.error||'That did not work');return j};
const el=(t,x)=>{const e=document.createElement(t);if(x!==undefined)e.textContent=x;return e};
async function show(){$('#s').textContent='Loading';$('#l').replaceChildren();try{const d=await call(view==='scores'?'scores':'notes?show='+view);sessionStorage.setItem('k',key);$('#in').hidden=true;$('nav').hidden=false;$('#s').textContent=d.list.length?'':'Nothing here';
for(const n of d.list){const li=el('li'),b=el('div');li.append(el('p',view==='scores'?n.race+': '+n.score:n.text),el('small',(n.name||'No name')+(n.place?', '+n.place:'')+', '+new Date(n.at).toLocaleString()),b);
const act=(label,cls,send)=>{const q=el('button',label);if(cls)q.className=cls;q.onclick=async()=>{b.querySelectorAll('button').forEach(x=>x.disabled=true);try{await send();li.remove();if(!$('#l').children.length)$('#s').textContent='Nothing here'}catch(e){$('#s').textContent=e.message;b.querySelectorAll('button').forEach(x=>x.disabled=false)}};b.append(q)};
if(view==='waiting')act('Show it','',()=>call('notes',{id:n.id,act:'show'}));if(view==='shown')act('Hide it','',()=>call('notes',{id:n.id,act:'hide'}));
act('Delete','no',()=>view==='scores'?call('scores',{race:n.race,who:n.who}):call('notes',{id:n.id,act:'delete'}));$('#l').append(li)}
}catch(e){sessionStorage.removeItem('k');$('#s').textContent=e.message;$('#in').hidden=false;$('nav').hidden=true}}
$('#in').onsubmit=e=>{e.preventDefault();key=$('#k').value.trim();show()};document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{view=b.dataset.v;document.querySelectorAll('nav button').forEach(x=>x.setAttribute('aria-pressed',x===b));show()});if(key)show();
</script></body></html>`;
