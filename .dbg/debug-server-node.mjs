import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const argv = process.argv.slice(2);
const getArg = (name, fallback = null) => {
  const idx = argv.indexOf(name);
  if (idx === -1) return fallback;
  return argv[idx + 1] ?? fallback;
};

const sessionId = getArg('--session');
if (!sessionId) {
  process.stderr.write('Missing --session <id>\n');
  process.exit(1);
}

const outdir = getArg('--outdir', '.dbg');
const port = Number(getArg('--port', '7777'));
const idleSeconds = Number(getArg('--idle', '0'));
const clean = argv.includes('--clean');

const outDirAbs = path.resolve(process.cwd(), outdir);
fs.mkdirSync(outDirAbs, { recursive: true });

const logPath = path.join(outDirAbs, `trae-debug-log-${sessionId}.ndjson`);
const envPath = path.join(outDirAbs, `${sessionId}.env`);

if (clean && fs.existsSync(logPath)) fs.unlinkSync(logPath);

const serverUrl = `http://127.0.0.1:${port}/event`;
fs.writeFileSync(envPath, `DEBUG_SERVER_URL=${serverUrl}\nDEBUG_SESSION_ID=${sessionId}\n`, 'utf8');

let lastEventAt = Date.now();
const touch = () => { lastEventAt = Date.now(); };

const writeLog = (obj) => {
  fs.appendFileSync(logPath, `${JSON.stringify(obj)}\n`, 'utf8');
};

const withCors = (res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
};

const readBody = (req) => new Promise((resolve) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
});

const server = http.createServer(async (req, res) => {
  withCors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; res.end(); return; }

  const parsed = url.parse(req.url ?? '', true);

  if (req.method === 'GET' && parsed.pathname === '/health') {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true, sessionId, logPath, envPath }));
    return;
  }

  if (req.method === 'DELETE' && parsed.pathname === '/logs') {
    if (fs.existsSync(logPath)) fs.unlinkSync(logPath);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method === 'GET' && parsed.pathname === '/logs') {
    const last = parsed.query.last ? Number(parsed.query.last) : null;
    const lines = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8').trim().split('\n').filter(Boolean) : [];
    const sliced = typeof last === 'number' && last > 0 ? lines.slice(-last) : lines;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(sliced.map((l) => {
      try { return JSON.parse(l); } catch { return { raw: l }; }
    })));
    return;
  }

  if (req.method === 'POST' && parsed.pathname === '/event') {
    touch();
    const raw = await readBody(req);
    let obj = null;
    try { obj = JSON.parse(raw); } catch {}
    if (!obj || typeof obj !== 'object') {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: false }));
      return;
    }
    writeLog(obj);
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.statusCode = 404;
  res.end('not found');
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`Debug server running\nsession=${sessionId}\nurl=${serverUrl}\nlog=${logPath}\n`);
});

if (idleSeconds > 0) {
  setInterval(() => {
    if (Date.now() - lastEventAt > idleSeconds * 1000) process.exit(0);
  }, 1000).unref();
}
