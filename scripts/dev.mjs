import {spawn,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import fs from 'node:fs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const python=path.join(root,'services/converter/.venv/bin/python');
if(!fs.existsSync(python)){console.error('Set up the converter first. See docs/reflow-reader-usage.md.');process.exit(1);}
for(const script of ['prepare-legacy.mjs','prepare-sample.mjs']){const r=spawnSync(process.execPath,[path.join(root,'scripts',script)],{cwd:root,stdio:'inherit'});if(r.status!==0)process.exit(r.status||1);}
const production=process.argv.includes('--production');
const port=process.env.PORT||'3000',converterPort=process.env.CONVERTER_PORT||'8000';
const env={...process.env,READMD_DATA_DIR:process.env.READMD_DATA_DIR||path.join(root,'.readmd-data'),CONVERTER_URL:`http://127.0.0.1:${converterPort}`};
const processes=[spawn(python,['-m','uvicorn','readmd_converter.api:app','--host','127.0.0.1','--port',converterPort],{cwd:root,env,stdio:'inherit'}),spawn(process.execPath,['node_modules/next/dist/bin/next',production?'start':'dev','--hostname','0.0.0.0','--port',port],{cwd:path.join(root,'apps/web'),env,stdio:'inherit'})];
console.log(`\nReader: http://localhost:${port}\nPhone: open this computer's Wi-Fi address on port ${port}.\n`);
let stopping=false;
function stop(){if(stopping)return;stopping=true;for(const child of processes)child.kill('SIGTERM');setTimeout(()=>{for(const child of processes)child.kill('SIGKILL');},3000).unref();}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
for(const child of processes){child.on('error',e=>{console.error(e.message);stop();process.exitCode=1;});child.on('exit',code=>{if(!stopping){stop();process.exitCode=code||1;}});}
