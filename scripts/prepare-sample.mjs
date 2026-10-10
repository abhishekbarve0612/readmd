import {spawnSync} from 'node:child_process';
import {readdir,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),out=path.join(root,'apps/web/public/samples');
const r=spawnSync(path.join(root,'services/converter/.venv/bin/python'),['-m','readmd_converter','convert',path.join(root,'docs/sample-book.md'),'--output',out],{cwd:root,stdio:'inherit'});
if(r.status!==0)process.exit(r.status||1);
const name=(await readdir(out)).find(n=>n.endsWith('.readmd.zip'));
await copyFile(path.join(out,name),path.join(root,'apps/web/public/sample.readmd.zip'));
