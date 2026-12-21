// Task Wait • Node 20+ • Sem dependências, sem shell intermediário.
import { spawn } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { constants } from 'node:os';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import { createConnection } from 'node:net';

const help = `task-wait run -- programa [argumentos...]
task-wait status PID [log]
task-wait watch PID [log]
task-wait ready URL_LOCAL [--expect chave=valor]... [--timeout segundos]
task-wait port PORTA [--timeout segundos]
task-wait file CAMINHO [--timeout segundos]
O prazo de prontidão é de 30 s por padrão. Só consulte serviços locais conhecidos.`;
const tell = message => console.error('[task-wait] ' + message);
const now = () => performance.now();
const seconds = ms => Math.floor(ms / 1000) + 's';

function read(path) {
  try { return readFileSync(path, 'utf8'); } catch { return ''; }
}

function info(pid) {
  // No Linux, o campo 22 identifica o início do processo mesmo se o PID for reciclado.
  const raw = read('/proc/' + pid + '/stat');
  const fields = raw ? raw.slice(raw.lastIndexOf(')') + 2).trim().split(/\s+/) : [];
  const rss = read('/proc/' + pid + '/status').match(/^VmRSS:\s*(.+)$/m)?.[1];
  return {start: fields[19], state: fields[0], rss, ticks: fields.length >= 20 ? +fields[11] + +fields[12] : null};
}

function alive(pid, start) {
  try { process.kill(pid, 0); } catch (e) {
    if (e.code === 'ESRCH') return false;
    throw e;
  }
  const p = info(pid);
  return p.state !== 'Z' && p.state !== 'X' && (!start || !p.start || start === p.start);
}

export function report(pid, elapsed, silent) {
  const p = info(pid);
  const note = silent === null ? 'sem arquivo de progresso' :
    silent >= 120000 ? 'sem nova saída há ' + seconds(silent) + '. Verifique a etapa e os logs. Isso pode ser normal.' :
    'última atividade há ' + seconds(silent);
  const metrics = p.state ? ' | estado ' + p.state + ' | CPU acumulada ' + p.ticks + ' ticks | RSS ' + (p.rss ?? '?') : '';
  return 'PID ' + pid + ' | ' + seconds(elapsed) + ' | ' + note + metrics;
}

async function run(args) {
  if (args.shift() !== '--' || !args.length) throw Error(help);
  const begin = now();
  let activity = begin;
  const child = spawn(args[0], args.slice(1), {shell:false, stdio:['ignore','pipe','pipe']});
  const outcome = new Promise(resolve => {
    child.once('error', error => {
      tell('Não foi possível iniciar o comando. ' + error.message);
      resolve(error.code === 'ENOENT' ? 127 : 126);
    });
    child.once('close', (code, sig) => {
      if (sig) tell('O comando terminou por ' + sig);
      resolve(code ?? (128 + (constants.signals[sig] ?? 0)));
    });
  });
  if (child.pid) tell('Iniciado PID ' + child.pid);
  for (const [src, dest] of [[child.stdout,process.stdout],[child.stderr,process.stderr]]) {
    src.on('data', () => { activity = now(); });
    src.pipe(dest, {end:false});
  }
  // Não há sondagem de conclusão. O evento close encerra a espera assim que os fluxos fecham.
  let warned = false;
  let previous = begin;
  const timer = setInterval(() => {
    const t = now(), silent = t - activity;
    if (silent < 120000) warned = false;
    if (t - previous >= 120000 || (!warned && silent >= 120000)) {
      tell(report(child.pid, t - begin, silent));
      previous = t;
      warned = silent >= 120000;
    }
  }, 4000);
  const forward = signal => {
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill(signal);
  };
  const interrupt = () => forward('SIGINT'), terminate = () => forward('SIGTERM');
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', terminate);
  try {
    const code = await outcome;
    tell('Fim em ' + seconds(now() - begin) + ' | saída ' + code);
    return code;
  } finally {
    clearInterval(timer);
    process.off('SIGINT',interrupt);
    process.off('SIGTERM',terminate);
  }
}

function stamp(path) {
  if (!path) return '';
  try { const s = statSync(path); return [s.ino, s.size, s.mtimeMs].join('/'); }
  catch (e) { if (e.code === 'ENOENT') return ''; throw e; }
}

async function watch(args, once = false) {
  const [raw, log] = args, pid = Number(raw);
  if (args.length > 2 || !/^[1-9][0-9]*$/.test(raw ?? '') || pid > 2147483647 || pid === process.pid) throw Error(help);
  const begin = now(), start = info(pid).start;
  if (!alive(pid, start)) { tell('PID ausente. Consulte o resultado original.'); return 3; }
  if (once) {
    const p = info(pid);
    tell('PID ' + pid + ' ativo' + (p.state ? ' | estado ' + p.state + ' | CPU acumulada ' + p.ticks + ' ticks | RSS ' + (p.rss ?? '?') : ''));
    if (log) {
      const current = stamp(log);
      tell(current ? 'Tamanho do log em bytes — ' + current.split('/')[1] : 'Log ainda ausente.');
    }
    return 0;
  }
  tell('Observando PID ' + pid + '. O código real deve ser consultado na tarefa original.');
  let tag = stamp(log), activity = begin, previous = begin, warned = false;
  while (alive(pid, start)) {
    await delay(4000);
    if (!alive(pid, start)) break;
    const next = stamp(log), t = now();
    if (next !== tag) { tag = next; activity = t; warned = false; }
    const silent = log ? t - activity : null;
    if (t - previous >= 120000 || (!warned && silent !== null && silent >= 120000)) {
      tell(report(pid, t - begin, silent));
      previous = t;
      warned = silent !== null && silent >= 120000;
    }
  }
  tell('PID encerrado ou substituído. Resultado desconhecido. Consulte a tarefa ou o resumo.');
  return 3; // Não é possível recuperar o status de um processo alheio.
}

function options(mode, args) {
  let seconds = 30;
  const checks = [];
  if (args.length % 2 !== 0) throw Error(help);
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i], value = args[i+1];
    if (key === '--timeout' && /^\d+$/.test(value) && +value >= 1 && +value <= 3600) {
      seconds = +value;
    } else if (key === '--expect' && mode === 'ready' && /^[\w-]+(?:\.[\w-]+)*=/.test(value)) {
      const pos = value.indexOf('=');
      checks.push([value.slice(0,pos),value.slice(pos+1)]);
    } else throw Error(help);
  }
  return {seconds, checks};
}

function portCheck(port, limit) {
  return new Promise(resolve => {
    const socket = createConnection({host:'127.0.0.1',port});
    const done = ok => { socket.destroy(); resolve(ok); };
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
    socket.setTimeout(limit, () => done(false));
  });
}

async function limitedJson(res) {
  const chunks = [];
  let total = 0;
  if (!res.body) return null;
  for await (const chunk of res.body) {
    total += chunk.length;
    if (total > 1024 * 1024) throw Error('Resposta JSON acima de 1 MiB.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function httpCheck(url, checks, limit) {
  const res = await fetch(url, {redirect:'manual',signal:AbortSignal.timeout(limit)});
  if (!res.ok || checks.length === 0) {
    await res.body?.cancel();
    return res.ok ? null : 'HTTP ' + res.status;
  }
  let data;
  try { data = await limitedJson(res); }
  catch { return 'JSON inválido, incompleto ou acima de 1 MiB'; }
  for (const [path,expected] of checks) {
    let value = data;
    for (const key of path.split('.')) {
      if (!value || typeof value !== 'object' || !Object.hasOwn(value,key)) return 'campo ausente — ' + path;
      value = value[key];
    }
    if (value === null || typeof value === 'object' || String(value) !== expected) return 'campo divergente — ' + path;
  }
  return null;
}

function fileCheck(path) {
  try { return statSync(path).isFile() ? null : 'o caminho não é um arquivo regular'; }
  catch (e) { if (e.code === 'ENOENT') return 'arquivo ausente'; throw e; }
}

async function ready(mode, [target, ...args]) {
  if (!target) throw Error(help);
  const {seconds,checks} = options(mode,args);
  let probe, label;
  if (mode === 'ready') {
    const url = new URL(target);
    if (!['http:','https:'].includes(url.protocol) || !['127.0.0.1','[::1]','localhost'].includes(url.hostname)
        || url.username || url.password || url.hash) throw Error('Indique um serviço HTTP(S) local sem credenciais nem fragmento.');
    probe = limit => httpCheck(url,checks,limit);
    label = url.origin + ' respondeu com HTTP 2xx' + (checks.length ? ' e os campos esperados' : '');
  } else if (mode === 'port') {
    if (!/^[0-9]+$/.test(target) || Number(target) < 1 || Number(target) > 65535) throw Error('Porta inválida.');
    probe = async limit => (await portCheck(Number(target),limit)) ? null : 'conexão indisponível';
    label = '127.0.0.1:' + target + ' aceita conexão TCP';
  } else {
    probe = () => fileCheck(target);
    label = 'Arquivo encontrado';
  }
  const begin = now(), end = begin + seconds*1000;
  let reason = 'sem resposta', previous = begin;
  while (now() < end) {
    try { reason = await probe(Math.max(1,Math.min(2500,Math.ceil(end - now())))); }
    catch (e) {
      if (mode !== 'ready') throw e;
      reason = e.name === 'TimeoutError' ? 'servidor sem resposta' : 'erro de conexão HTTP(S)';
    }
    if (!reason) {
      tell(label + ' (' + Math.round(now()-begin) + ' ms).');
      return 0;
    }
    if (now() - previous >= 120000) { previous = now(); tell('Ainda aguardando — ' + reason); }
    const left = end - now();
    if (left <= 0) break;
    // Primeira tentativa imediata. Reserve uma última verificação perto do limite.
    if (left < 90) break;
    await delay(Math.min(3000,Math.max(1,left-60)));
  }
  tell('Condição não atendida no prazo — ' + reason);
  return 5;
}

export async function main([mode,...args]) {
  if (mode === 'run') return run(args);
  if (mode === 'watch' || mode === 'status') return watch(args,mode === 'status');
  if (['ready','port','file'].includes(mode)) return ready(mode,args);
  if (mode === '--help') { console.log(help); return 0; }
  throw Error(help);
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { process.exitCode = await main(process.argv.slice(2)); }
  catch (e) { tell(e.message); process.exitCode = 2; }
}
