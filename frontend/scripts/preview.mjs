// Single-file, offline preview. Do not import any local Firebase config.
import { readFileSync, writeFileSync } from 'node:fs';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
const result = await build({
  configFile:false, envFile:false, plugins:[react()],
  define: {'import.meta.env': JSON.stringify({ VITE_PREVIEW:'true', MODE:'preview' }),
    'import.meta.env.VITE_PREVIEW':'"true"'},
  build:{write:false,cssCodeSplit:false,modulePreload:false,rollupOptions:{
    input:'src/main.tsx',output:{format:'iife',inlineDynamicImports:true},
  }},
});
const resources = new Map();
for (const name of ['thread.svg','assets/images/thread.webp','assets/images/goals.webp']) {
  resources.set('/'+name, 'data:image/'+(name.endsWith('.svg')?'svg+xml':'webp')+';base64,'+
    readFileSync('public/'+name).toString('base64'));
}
const inline = s => s.replace(/\/thread\.svg|\/assets\/images\/(thread|goals)\.webp/g, m => resources.get(m));
const js=result.output.find(r=>r.type==='chunk').code;
const css=result.output.find(r=>r.fileName.endsWith('.css')).source;
const html = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FindOne · Preview</title><style>'+inline(css)+'</style><body><div id="root"></div><script>'+inline(js).replace(/<\/script/gi,'<\\/script')+'</script></body></html>';
writeFileSync('../FindOne-Preview.html',html);
