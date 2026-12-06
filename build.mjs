import{mkdirSync,readFileSync,writeFileSync,cpSync,existsSync}from'node:fs';
mkdirSync('dist/server',{recursive:true});
const html=readFileSync('index.html','utf8').replace('</html>','<script type="module">'+readFileSync('source-enhancements.mjs','utf8')+'</script></html>');
const worker=readFileSync('server.mjs','utf8').replace('"__HTML__"',JSON.stringify(html));
writeFileSync('dist/server/index.js',worker);
cpSync('drizzle','dist/drizzle',{recursive:true});
if(existsSync('.openai'))cpSync('.openai','dist/.openai',{recursive:true});
console.log('Worker and D1 migrations built.');
