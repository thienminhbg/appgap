import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const db = new DatabaseSync(process.env.DATABASE_PATH || 'social.sqlite');
db.exec(`
  CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY, token TEXT UNIQUE, name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '');
  CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, sender TEXT, recipient TEXT, body TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY, author TEXT, body TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS likes (post INTEGER, author TEXT, PRIMARY KEY (post,author));
  CREATE TABLE IF NOT EXISTS comments (id INTEGER PRIMARY KEY, post INTEGER, author TEXT, body TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS read_positions (reader TEXT, peer TEXT, message INTEGER, PRIMARY KEY (reader,peer));
  CREATE INDEX IF NOT EXISTS messages_pair ON messages(sender,recipient,id);
  CREATE INDEX IF NOT EXISTS comments_post ON comments(post,id);
  CREATE TABLE IF NOT EXISTS signals (id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT, recipient TEXT, body TEXT, at INTEGER);
`);
const assets = new Map([['/', ['index.html', 'text/html']], ['/style.css', ['style.css', 'text/css']], ['/app.js', ['app.js', 'text/javascript']]]);
const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
if (process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
  iceServers.push({
    urls: process.env.TURN_URL,
    username: process.env.TURN_USERNAME,
    credential: process.env.TURN_CREDENTIAL
  });
}
const profiles = db.prepare('SELECT id,name,bio FROM profiles ORDER BY name');
const userForToken = db.prepare('SELECT id,name,bio FROM profiles WHERE token=?');
const publicProfile = db.prepare('SELECT id,name,bio FROM profiles WHERE id=?');
const json = (res, status, value) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
};
const clean = (value, max) => typeof value === 'string' ? value.trim().slice(0,max) : '';
async function readBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 32000) throw new Error('Payload too large');
  }
  return JSON.parse(body);
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  try {
    if (req.method === 'GET' && assets.has(path)) {
      const [file, type] = assets.get(path);
      res.writeHead(200, {'Content-Type':type+'; charset=utf-8'});
      return res.end(await readFile(new URL('./public/'+file, import.meta.url)));
    }
    const post = req.method === 'POST';
    const get = req.method === 'GET';
    if (post && path === '/api/join') {
      const name = clean((await readBody(req)).name,40);
      if (!name) return json(res,400,{error:'Nhập tên hiển thị.'});
      const id = randomUUID(), token = randomUUID();
      db.prepare('INSERT INTO profiles (id,token,name) VALUES (?,?,?)').run(id,token,name);
      return json(res,201,{token,me:publicProfile.get(id)});
    }
    if (!path.startsWith('/api/')) return json(res,404,{error:'Không tìm thấy.'});
    const me = userForToken.get(req.headers.authorization?.replace(/^Bearer /,'') || '');
    if (!me) return json(res,401,{error:'Phiên đăng nhập đã hết.'});
    if (get && path === '/api/comments') {
      const id = Number(url.searchParams.get('id'));
      const comments = db.prepare(`SELECT * FROM (
        SELECT comments.*, profiles.name FROM comments JOIN profiles ON comments.author=profiles.id
        WHERE post=? ORDER BY comments.id DESC LIMIT 100
      ) ORDER BY id`).all(id);
      return json(res,200,{comments});
    }
    if (get && path === '/api/state') {
      const peer = url.searchParams.get('peer') || '';
      const after = Number(url.searchParams.get('after')) || 0;
      return json(res,200,{
        me, iceServers, people:profiles.all(),
        inbox:db.prepare(`WITH activity AS (
          SELECT id, recipient AS peer, body, 0 AS incoming FROM messages WHERE sender=?
          UNION ALL
          SELECT id, sender AS peer, body, 1 AS incoming FROM messages WHERE recipient=?
        ), ranked AS (
          SELECT activity.*, ROW_NUMBER() OVER (PARTITION BY activity.peer ORDER BY id DESC) AS position,
            SUM(CASE WHEN incoming=1 AND id>COALESCE(read_positions.message,0) THEN 1 ELSE 0 END)
              OVER (PARTITION BY activity.peer) AS unread
          FROM activity LEFT JOIN read_positions ON read_positions.reader=? AND read_positions.peer=activity.peer
        )
        SELECT peer,body,unread FROM ranked WHERE position=1 ORDER BY id DESC`).all(me.id,me.id,me.id),
        messages:db.prepare(`SELECT * FROM (SELECT * FROM messages WHERE
          (sender=? AND recipient=?) OR (sender=? AND recipient=?) ORDER BY id DESC LIMIT 100) ORDER BY id`).all(me.id,peer,peer,me.id),
        posts:db.prepare(`SELECT posts.*,profiles.name,
          (SELECT COUNT(*) FROM likes WHERE post=posts.id) AS likes,
          (SELECT COUNT(*) FROM comments WHERE post=posts.id) AS comments,
          EXISTS(SELECT 1 FROM likes WHERE post=posts.id AND author=?) AS liked
          FROM posts JOIN profiles ON author=profiles.id ORDER BY posts.id DESC LIMIT 100`).all(me.id),
        signals:db.prepare('SELECT * FROM signals WHERE recipient=? AND id>? AND at>? ORDER BY id LIMIT 100').all(me.id,after,Date.now()-90000)
      });
    }
    if (!post) return json(res,404,{error:'Không tìm thấy.'});
    const body = await readBody(req);
    const now = Date.now();
    if (path === '/api/profile') {
      const name = clean(body.name,40);
      if (!name) return json(res,400,{error:'Nhập tên hiển thị.'});
      db.prepare('UPDATE profiles SET name=?, bio=? WHERE id=?').run(name,clean(body.bio,240),me.id);
    } else if (path === '/api/post' || path === '/api/message') {
      const content = clean(body.body,path === '/api/post' ? 1000 : 2000);
      if (!content) return json(res,400,{error:'Nhập nội dung.'});
      if (path === '/api/post') db.prepare('INSERT INTO posts (author,body,at) VALUES (?,?,?)').run(me.id,content,now);
      else {
        if (typeof body.to !== 'string' || body.to === me.id || !publicProfile.get(body.to)) return json(res,400,{error:'Người nhận không hợp lệ.'});
        db.prepare('INSERT INTO messages (sender,recipient,body,at) VALUES (?,?,?,?)').run(me.id,body.to,content,now);
      }
    } else if (path === '/api/read') {
      if (typeof body.peer !== 'string' || !Number.isSafeInteger(body.id) ||
          !db.prepare('SELECT 1 FROM messages WHERE id=? AND sender=? AND recipient=?').get(body.id,body.peer,me.id)) {
        return json(res,400,{error:'Tin nhắn không hợp lệ.'});
      }
      db.prepare(`INSERT INTO read_positions VALUES (?,?,?)
        ON CONFLICT (reader,peer) DO UPDATE SET message=MAX(message,excluded.message)`).run(me.id,body.peer,body.id);
    } else if (path === '/api/comment') {
      if (!Number.isSafeInteger(body.id) || !db.prepare('SELECT 1 FROM posts WHERE id=?').get(body.id)) {
        return json(res,404,{error:'Bài viết không còn.'});
      }
      const content = clean(body.body,500);
      if (!content) return json(res,400,{error:'Nhập bình luận.'});
      db.prepare('INSERT INTO comments (post,author,body,at) VALUES (?,?,?,?)').run(body.id,me.id,content,now);
    } else if (path === '/api/like') {
      if (!Number.isSafeInteger(body.id) || !db.prepare('SELECT 1 FROM posts WHERE id=?').get(body.id)) return json(res,404,{error:'Bài viết không còn.'});
      if (body.liked === true) db.prepare('INSERT OR IGNORE INTO likes VALUES (?,?)').run(body.id,me.id);
      else db.prepare('DELETE FROM likes WHERE post=? AND author=?').run(body.id,me.id);
    } else if (path === '/api/signal') {
      if (typeof body.to !== 'string' || body.to === me.id || !publicProfile.get(body.to) ||
          typeof body.callId !== 'string' || !['offer','answer','candidate','end'].includes(body.kind)) {
        return json(res,400,{error:'Cuộc gọi không hợp lệ.'});
      }
      db.prepare('DELETE FROM signals WHERE at<?').run(now-90000);
      db.prepare('INSERT INTO signals (sender,recipient,body,at) VALUES (?,?,?,?)').run(me.id,body.to,
        JSON.stringify({callId:body.callId,kind:body.kind,data:body.data}),now);
    } else return json(res,404,{error:'Không tìm thấy.'});
    json(res,200,{ok:true});
  } catch (error) {
    if (!(error instanceof SyntaxError)) console.error(error.message);
    if (!res.headersSent) json(res,error instanceof SyntaxError ? 400 : 500,{error:'Không xử lý được yêu cầu.'});
    else res.end();
  }
}).listen(Number(process.env.PORT || 3000),'0.0.0.0');
