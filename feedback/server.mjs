import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {makeFeedback} from '../js/feedback-data.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const owners = ['Unassigned', 'Dot', 'Claude'];
const states = ['New', 'Open', 'In progress', 'Resolved'];

function matches(header, token) {
  const actual = Buffer.from(header ?? '');
  const expected = Buffer.from('Bearer ' + token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
async function body(req) {
  let n = 0;
  const parts = [];
  for await (const chunk of req) {
    n += chunk.length;
    if (n > 10000) throw new Error('oversize');
    parts.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid');
  return value;
}
export function createFeedbackServer({origin, intakeToken, reviewToken, dbPath}) {
  if (!/^https:\/\/[^/]+$/.test(origin ?? '') || !dbPath || [intakeToken, reviewToken].some(x => typeof x !== 'string' || x.length < 32) || intakeToken === reviewToken) {
    throw new Error('Set HTTPS origin, database file, and two different 32+ character tokens.');
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE IF NOT EXISTS feedback (
    id TEXT PRIMARY KEY, text TEXT NOT NULL, build TEXT NOT NULL, mode TEXT NOT NULL,
    received TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, priority INTEGER, reason TEXT,
    owner TEXT NOT NULL DEFAULT 'Unassigned', status TEXT NOT NULL DEFAULT 'New'
  )`);
  const insert = db.prepare('INSERT OR IGNORE INTO feedback (id,text,build,mode) VALUES (?,?,?,?)');
  const item = db.prepare('SELECT * FROM feedback WHERE id=?');
  const list = db.prepare('SELECT * FROM feedback ORDER BY CASE WHEN status=\'Resolved\' THEN 1 ELSE 0 END, COALESCE(priority,3), received, id');
  const review = db.prepare('UPDATE feedback SET priority=?, reason=?, owner=?, status=? WHERE id=?');
  const server = createServer({requestTimeout: 15000, maxHeaderSize: 8192}, async (req,res) => {
    const originOk = req.headers.origin === origin;
    const headers = {'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Vary':'Origin'};
    if (originOk) Object.assign(headers, {'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Authorization, Content-Type'});
    const send = (status, data) => { res.writeHead(status, headers); res.end(data === undefined ? undefined : JSON.stringify(data)); };
    try {
      if (req.url === '/feedback' && req.method === 'OPTIONS') return send(originOk ? 204 : 403);
      if (req.url === '/feedback' && req.method === 'POST') {
        if (req.headers.origin && !originOk) return send(403);
        if (!matches(req.headers.authorization, intakeToken)) return send(401);
        const raw = await body(req);
        if (typeof raw.text !== 'string' || typeof raw.build !== 'string' || typeof raw.id !== 'string' || !uuid.test(raw.id) || !['demo','real'].includes(raw.mode)) return send(400);
        const n = makeFeedback(raw.text, raw.build, raw.mode, raw.id);
        insert.run(n.id,n.text,n.build,n.mode);
        const old = item.get(n.id);
        if (old.text !== n.text || old.mode !== n.mode || old.build !== n.build) return send(409);
        return send(201,{id:n.id});
      }
      if (req.url === '/feedback' && req.method === 'GET') {
        if (!matches(req.headers.authorization, reviewToken)) return send(401);
        return send(200,list.all());
      }
      const id = req.url?.match(/^\/feedback\/([^/?]+)$/)?.[1];
      if (id && uuid.test(id) && req.method === 'PATCH') {
        if (!matches(req.headers.authorization, reviewToken)) return send(401);
        const v = await body(req);
        if (![0,1,2].includes(v.priority) || !owners.includes(v.owner) || !states.includes(v.status) || typeof v.reason !== 'string' || !v.reason.trim() || v.reason.length > 300) return send(400);
        if (!review.run(v.priority,v.reason.trim(),v.owner,v.status,id).changes) return send(404);
        return send(200,{id});
      }
      return send(404);
    } catch { if (!res.headersSent) send(400); }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {ROADLOG_ORIGIN:origin, ROADLOG_INTAKE_TOKEN:intakeToken, ROADLOG_REVIEW_TOKEN:reviewToken, ROADLOG_FEEDBACK_DB:dbPath, PORT='8787'} = process.env;
  createFeedbackServer({origin,intakeToken,reviewToken,dbPath}).listen(Number(PORT), '127.0.0.1');
}
