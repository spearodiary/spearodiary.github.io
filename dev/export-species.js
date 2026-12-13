// Writes data/species.json from the built site (index.html), so the iPhone app and the watch
// read the same species, sizes, closed seasons and bans as the website. Run after dev/build.py.
const {chromium}=require('playwright');const fs=require('fs'),path=require('path');
const ROOT=path.join(__dirname,'..');
(async()=>{const b=await chromium.launch();const p=await (await b.newContext({locale:'pt-PT'})).newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.route(/^https?:/,r=>r.abort());await p.goto('file://'+path.join(ROOT,'index.html'));await p.waitForTimeout(1500);
const out=await p.evaluate(()=>window.__spExport());
await b.close();
if(errs.length){console.error('page errors',errs);process.exit(1)}
const n=Object.keys(out.species).length;if(n<150){console.error('too few species',n);process.exit(1)}
fs.writeFileSync(path.join(ROOT,'data','species.json'),JSON.stringify(out));
console.log('species.json',n,'species',Object.keys(out.law).length,'regions',(fs.statSync(path.join(ROOT,'data','species.json')).size/1024|0)+' KB')})();
