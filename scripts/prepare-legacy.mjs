import { cp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
  dest = path.join(root, "apps/web/public/legacy");
if (
  process.env.VERCEL === "1" ||
  process.env.NEXT_PUBLIC_READMD_MODE === "reader"
) {
  await rm(dest, { recursive: true, force: true });
  process.exit(0);
}
await mkdir(dest, { recursive: true });
for (const name of [
  "index.html",
  "app.js",
  "style.css",
  "sync.js",
  "config.js",
  "sw.js",
  "manifest.webmanifest",
  "vendor",
  "icons",
]) {
  await cp(path.join(root, name), path.join(dest, name), { recursive: true });
}
const html = await readFile(path.join(dest, "index.html"), "utf8");
const bridge = `<script>
addEventListener('DOMContentLoaded',()=>{
 const library=document.getElementById('library');
 const button=document.createElement('button');button.textContent='Export library for the new reader';button.className='pill';button.style.marginTop='24px';
 const status=document.createElement('p');status.setAttribute('role','status');
 button.onclick=()=>{try{const docs=JSON.parse(localStorage.getItem('readmd:index')||'[]').filter(d=>!d.del).map(d=>({...d,text:JSON.parse(localStorage.getItem('readmd:doc:'+d.id)||'null')})).filter(d=>typeof d.text==='string');const blob=new Blob([JSON.stringify({format:'readmd-legacy-v1',documents:docs})],{type:'application/json'});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download='readmd-library-backup.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);status.textContent=docs.length+' local documents exported. Import this backup in the new reader.';}catch(e){status.textContent='Could not export: '+e.message;}};
 library.append(button,status);
});
</script>`;
await writeFile(
  path.join(dest, "index.html"),
  html.replace("</body>", bridge + "</body>"),
);
