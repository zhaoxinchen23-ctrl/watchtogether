import{mkdirSync,readFileSync,writeFileSync,cpSync,renameSync,existsSync}from'node:fs';
mkdirSync('dist/server',{recursive:true});
const html=readFileSync('index.html','utf8').replace('<script type="module">','<script>'+readFileSync('playback-sync.js','utf8')+'</script><script type="module">').replace('</html>','<script type="module">'+readFileSync('source-enhancements.mjs','utf8')+'</script></html>');
writeFileSync('dist/client.html.tmp',html);renameSync('dist/client.html.tmp','dist/client.html');
const worker=readFileSync('server.mjs','utf8').replace('"__HTML__"',JSON.stringify(html));
writeFileSync('dist/server/index.js',worker);
cpSync('drizzle','dist/drizzle',{recursive:true});
if(existsSync('.openai'))cpSync('.openai','dist/.openai',{recursive:true});
console.log('Worker and D1 migrations built.');
