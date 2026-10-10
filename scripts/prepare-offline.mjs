import {readdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),web=path.join(root,'apps/web');
async function files(dir){const output=[];for(const entry of await readdir(dir,{withFileTypes:true})){const full=path.join(dir,entry.name);if(entry.isDirectory())output.push(...await files(full));else output.push(full);}return output;}
const staticFiles=await files(path.join(web,'.next/static'));
const urls=['/','/reader','/sample.readmd.zip','/manifest.webmanifest',...staticFiles.map(p=>'/_next/static/'+path.relative(path.join(web,'.next/static'),p).split(path.sep).join('/'))];
await writeFile(path.join(web,'public/offline-assets.json'),JSON.stringify(urls));

const buildId=(await readFile(path.join(web,'.next/BUILD_ID'),'utf8')).trim();
const worker=await readFile(path.join(root,'scripts/offline-sw.js'),'utf8');
await writeFile(path.join(web,'public/sw.js'),worker.replace('__CACHE_VERSION__','readmd-next-'+buildId));
