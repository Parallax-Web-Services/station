import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';

const root = fileURLToPath(new URL('..',import.meta.url));
const out = resolve(root, 'artifacts/local-agent');
await mkdir(out, { recursive: true });
const result = await build({
  absWorkingDir:root, entryPoints:['gateway/local/main.mjs'], outfile:resolve(out,'station.cjs'),
  target:'node22', platform:'node', format:'cjs', bundle:true, minify:true, metafile:true,
  external:['bufferutil','utf-8-validate'],
});
await copyFile(resolve(root,'gateway/local/station.sh'),resolve(out,'station.sh'));
const packages = new Set();
for(const name of Object.keys(result.metafile.inputs)){
  const match=name.match(/^(.+?node_modules\/|node_modules\/)((?:@[^/]+\/)?[^/]+)\//);
  if (match) packages.add(match[1]+match[2]);
}
const notices = [];
for(const path of [...packages].sort()) {
  const pkg = JSON.parse(await readFile(resolve(root,path,'package.json'),'utf8'));
  let license;
  for(const file of ['LICENSE','LICENSE.txt','LICENSE.md','LICENSE-MIT','License','license','license.md','LICENSE-MIT.txt','LICENSE.apache2']) {
    try { license=await readFile(resolve(root,path,file),'utf8'); break; }
    catch (error) { if (error.code!=='ENOENT') throw error; }
  }
  if (!license) throw Error('Missing bundled notice for ' + path);
  notices.push([pkg.name+' '+pkg.version,license.trim()].join('\n'));
}
await writeFile(resolve(out,'THIRD-PARTY-NOTICES.txt'),notices.join('\n\n')+'\n');
console.log('Packaged Station local adapters and '+notices.length+' license notices.');
