import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { report } from '../scripts/task-wait.mjs';
const cli = fileURLToPath(new URL('../scripts/task-wait.mjs',import.meta.url));
const run = (...args) => spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:6000});
const command = (...args) => run('run','--',process.execPath,...args);
test('encaminha stdout e stderr e preserva sucesso',()=>{
  const r = command('-e','console.log("um");console.error("dois")');
  assert.equal(r.status,0);
  assert.equal(r.stdout.trim(),'um');
  assert.match(r.stderr,/dois/);
});
test('mantém saída 37 sem esperar o próximo intervalo',()=>{
  const t = Date.now();
  const r = command('-e','process.exitCode=37');
  assert.equal(r.status,37);
  assert.ok(Date.now()-t<3900);
});
test('argumentos literais, sem interpretar shell',()=>{
  assert.equal(command('-e','console.log(process.argv[1])','$(echo x) && :').stdout.trim(),'$(echo x) && :');
});
test('executável ausente',()=>assert.equal(run('run','--','task-missing-91ee90').status,127));
test('rejeita PID inválido',()=>assert.equal(run('watch','-1').status,2));
test('PID ausente não significa sucesso',()=>assert.equal(run('watch','99999999').status,3));
test('recusa destino externo',()=>assert.equal(run('ready','http://example.org/api/health').status,2));
test('silêncio gera aviso e não diagnóstico de travamento',()=>{
  assert.match(report(process.pid,120000,120000),/sem nova saída/);
  assert.doesNotMatch(report(process.pid,120000,1000),/sem nova saída/);
});
async function code(...args) {
  const p = spawn(process.execPath,[cli,...args],{stdio:'ignore',timeout:9000});
  return (await once(p,'exit'))[0];
}
test('acompanha processo já iniciado sem alegar conhecer a saída',async()=>{
  const child = spawn(process.execPath,['-e','setTimeout(()=>process.exit(12),700)']);
  const done = once(child,'exit');
  assert.equal(await code('watch',String(child.pid)),3);
  assert.equal((await done)[0],12);
});
test('consulta isolada de PID sem parar o alvo',()=>{
  const r=run('status',String(process.pid),cli);
  assert.equal(r.status,0);
  assert.match(r.stderr,/ativo/);
  assert.match(r.stderr,/Tamanho do log/);
});
test('rejeita porta fora de faixa',()=>assert.equal(run('port','65536').status,2));
test('rejeita URL com credenciais',()=>assert.equal(run('ready','http://guest@localhost:5000').status,2));
test('distingue arquivo, diretório e ausência',()=>{
  assert.equal(run('file',cli).status,0);
  assert.equal(run('file','.','--timeout','1').status,5);
  assert.equal(run('file',cli+'.missing','--timeout','1').status,5);
});
test('executa programas que não usam Node',()=>{
  const r=run('run','--','python3','-c','import sys; sys.exit(13)');
  assert.equal(r.status,13);
});
test('prontidão local HTTP, JSON aninhado, TCP e redirecionamento',async t=>{
  const s = createServer((req,res)=>{
    if (req.url==='/redirect') { res.writeHead(302,{Location:'/ok'});res.end();return; }
    if (req.url==='/pending') {res.writeHead(503);res.end();return;}
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({ready:true,meta:{version:'42'}}));
  });
  s.listen(0,'127.0.0.1');
  await once(s,'listening');
  const port = String(s.address().port);
  const url = 'http://127.0.0.1:'+port;
  try {
    await t.test('TCP aberto',async()=>assert.equal(await code('port',port),0));
    await t.test('caminho HTTP arbitrário',async()=>assert.equal(await code('ready',url+'/status'),0));
    await t.test('múltiplos campos',async()=>assert.equal(await code('ready',url+'/ok','--expect','meta.version=42','--expect','ready=true','--timeout','2'),0));
    await t.test('versão divergente',async()=>assert.equal(await code('ready',url+'/ok','--expect','meta.version=999','--timeout','1'),5));
    await t.test('sem seguir redirects',async()=>assert.equal(await code('ready',url+'/redirect','--timeout','1'),5));
    await t.test('HTTP 503 não comprova prontidão',async()=>assert.equal(await code('ready',url+'/pending','--timeout','1'),5));
  } finally {s.close();}
});
