const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = path => fs.readFileSync(path,'utf8');
const site = 'https://shoshinpdfeditor.vercel.app';
const app = read('app.js');
const links = vm.runInNewContext('(' + app.match(/const deepLinks=(\{[^;]+\});/)[1] + ')');
const shell = vm.runInNewContext(read('sw.js').match(/const SHELL = (\[[^;]+\]);/)[1]);
for(const url of shell) assert(fs.existsSync('.'+url),url);
for(const [,src] of read('index.html').matchAll(/(?:src|href)="([^"?]+)(?:\?[^"]*)?"/g)) {
  if (/\.(js|css|webp|svg)$/.test(src)) assert(shell.includes('/'+src.replace(/^\//,'')),src);
}
for(const [,url] of read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)) {
  assert.equal(new URL(url).origin,site);
  const file = '.' + new URL(url).pathname + 'index.html';
  const html = read(file);
  assert(html.includes('rel="canonical" href="'+url+'"'),url);
  if(file!=='./index.html') {
    const key = html.match(/href="\/\?tool=([\w-]+)"/)?.[1];
    assert(links[key],url);
  }
}
const {forms,range} = vm.runInNewContext('var window={};'+read('forms.js')+
  '\n({forms:window.SHOSHIN_FORMS,range:'+app.match(/const kbRange=(.*);/)[1]+'})');
assert.deepEqual(Array.from(forms, f=>f.id),['upsc','jee','pan','passport']);
for(const f of forms) {
  assert(f.owner && f.source.startsWith('https://') && f.manual.length);
  assert(Date.parse(f.checked)<Date.parse(f.reviewBy) && Date.now()<Date.parse(f.reviewBy),f.id+' needs a notice review');
  for(const spec of f.files) {
    const [max,min] = range(spec.min,spec.max);
    assert.equal(max,spec.max*1000);
    assert.equal(min,spec.min*1024);
    assert(min>=0 && min<max && spec.basis);
    if(spec.kind!=='pdf') assert(spec.px.every(v=>Number.isInteger(v)&&v>0));
    assert.throws(()=>range(spec.max+1,spec.max));
  }
}
console.log('Canonical links, offline assets and active form limits passed.');
