import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { isIP } from 'node:net';

const db = new DatabaseSync(process.env.DATABASE_PATH || 'social.sqlite');
db.exec(`
  CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY, token TEXT UNIQUE, name TEXT NOT NULL, bio TEXT NOT NULL DEFAULT '',
    gender TEXT NOT NULL DEFAULT '', birth_date TEXT NOT NULL DEFAULT '', region TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS profile_settings (
    profile TEXT PRIMARY KEY, message_sound INTEGER NOT NULL DEFAULT 1, call_sound INTEGER NOT NULL DEFAULT 1,
    message_notifications INTEGER NOT NULL DEFAULT 1, message_preview INTEGER NOT NULL DEFAULT 1,
    block_messages INTEGER NOT NULL DEFAULT 0,
    block_calls INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY, sender TEXT, recipient TEXT, body TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS message_hidden (message_id INTEGER NOT NULL, profile TEXT NOT NULL, PRIMARY KEY (message_id,profile));
  CREATE TABLE IF NOT EXISTS message_media (
    message_id INTEGER PRIMARY KEY, version TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL,
    duration_seconds INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY, author TEXT, body TEXT, at INTEGER, location TEXT);
  CREATE TABLE IF NOT EXISTS likes (post INTEGER, author TEXT, kind TEXT NOT NULL DEFAULT 'like', PRIMARY KEY (post,author));
  CREATE TABLE IF NOT EXISTS follows (
    profile TEXT NOT NULL, follower TEXT NOT NULL,
    PRIMARY KEY (profile,follower), CHECK (profile<>follower)
  );
  CREATE TABLE IF NOT EXISTS friends (
    profile TEXT NOT NULL, friend TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY (profile,friend), CHECK (profile<>friend)
  );
  CREATE TABLE IF NOT EXISTS account_blocks (
    blocker TEXT NOT NULL, blocked TEXT NOT NULL, block_messages INTEGER NOT NULL DEFAULT 0,
    block_calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (blocker,blocked), CHECK (blocker<>blocked)
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY, post INTEGER, author TEXT, body TEXT, at INTEGER, parent INTEGER, thread INTEGER
  );
  CREATE TABLE IF NOT EXISTS post_media (
    post INTEGER PRIMARY KEY, version TEXT UNIQUE NOT NULL, mime TEXT NOT NULL, data BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS read_positions (reader TEXT, peer TEXT, message INTEGER, PRIMARY KEY (reader,peer));
  CREATE TABLE IF NOT EXISTS delivery_positions (recipient TEXT, peer TEXT, message INTEGER, PRIMARY KEY (recipient,peer));
  CREATE TABLE IF NOT EXISTS profile_activity (profile TEXT PRIMARY KEY, at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS typing_status (sender TEXT PRIMARY KEY, recipient TEXT, until INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS nearby_locations (
    profile TEXT PRIMARY KEY, latitude REAL NOT NULL, longitude REAL NOT NULL, expires INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS profile_photos (
    profile TEXT, kind TEXT, version TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (profile,kind)
  );
  CREATE INDEX IF NOT EXISTS messages_pair ON messages(sender,recipient,id);
  CREATE INDEX IF NOT EXISTS messages_recipient ON messages(recipient,id);
  CREATE INDEX IF NOT EXISTS comments_post ON comments(post,id);
  CREATE INDEX IF NOT EXISTS posts_author ON posts(author,id);
  CREATE TABLE IF NOT EXISTS signals (id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT, recipient TEXT, body TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS call_logs (
    call_id TEXT PRIMARY KEY, caller TEXT NOT NULL, recipient TEXT NOT NULL,
    started_at INTEGER NOT NULL, answered_at INTEGER, ended_at INTEGER, status TEXT NOT NULL DEFAULT 'ringing'
  );
  CREATE INDEX IF NOT EXISTS call_logs_pair ON call_logs(caller,recipient,started_at);
`);
if (!db.prepare('PRAGMA table_info(profile_settings)').all().some(column => column.name==='message_preview')) {
  db.exec('ALTER TABLE profile_settings ADD COLUMN message_preview INTEGER NOT NULL DEFAULT 1');
}
if (!db.prepare('PRAGMA table_info(message_media)').all().some(column => column.name==='duration_seconds')) {
  db.exec('ALTER TABLE message_media ADD COLUMN duration_seconds INTEGER NOT NULL DEFAULT 0');
}
if (!db.prepare('PRAGMA table_info(messages)').all().some(column => column.name==='recalled_at')) {
  db.exec('ALTER TABLE messages ADD COLUMN recalled_at INTEGER');
}
for (const [column,definition] of [['gender',"TEXT NOT NULL DEFAULT ''"],['birth_date',"TEXT NOT NULL DEFAULT ''"],['region',"TEXT NOT NULL DEFAULT ''"]]) {
  if (!db.prepare('PRAGMA table_info(profiles)').all().some(item => item.name===column)) {
    db.exec(`ALTER TABLE profiles ADD COLUMN ${column} ${definition}`);
  }
}
const commentColumns = new Set(db.prepare('PRAGMA table_info(comments)').all().map(column => column.name));
if (!db.prepare('PRAGMA table_info(posts)').all().some(column => column.name==='location')) {
  db.exec('ALTER TABLE posts ADD COLUMN location TEXT');
}
if (!commentColumns.has('parent')) db.exec('ALTER TABLE comments ADD COLUMN parent INTEGER');
if (!commentColumns.has('thread')) db.exec('ALTER TABLE comments ADD COLUMN thread INTEGER');
if (!db.prepare('PRAGMA table_info(likes)').all().some(column => column.name==='kind')) {
  db.exec("ALTER TABLE likes ADD COLUMN kind TEXT NOT NULL DEFAULT 'like'");
}
const reactionKinds = new Set(['like','love','laugh','wow','sad','angry']);
const assets = new Map([['/', ['index.html', 'text/html']], ['/style.css', ['style.css', 'text/css']], ['/app.js', ['app.js', 'text/javascript']], ['/welcome.webp', ['welcome.webp', 'image/webp']], ['/call-ringtone.mp3', ['call-ringtone.mp3', 'audio/mpeg']], ['/new-message.mp3', ['new-message.mp3', 'audio/mpeg']]]);
const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
if (process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
  iceServers.push({
    urls: process.env.TURN_URL,
    username: process.env.TURN_USERNAME,
    credential: process.env.TURN_CREDENTIAL
  });
}
const profileFields = `profiles.id,name,bio,gender,birth_date AS birthDate,region,
  (SELECT at FROM profile_activity WHERE profile=profiles.id) AS lastActive,
  (SELECT version FROM profile_photos WHERE profile=profiles.id AND kind='avatar') AS avatar,
  (SELECT version FROM profile_photos WHERE profile=profiles.id AND kind='cover') AS cover`;
const profiles = db.prepare(`SELECT ${profileFields},COALESCE(profile_activity.at>=?,0) AS active
  FROM profiles LEFT JOIN profile_activity ON profile_activity.profile=profiles.id ORDER BY name`);
const userForToken = db.prepare(`SELECT ${profileFields} FROM profiles WHERE token=?`);
const publicProfile = db.prepare(`SELECT ${profileFields} FROM profiles WHERE id=?`);
const getSettings = db.prepare('SELECT message_sound AS messageSound,call_sound AS callSound,message_notifications AS messageNotifications,message_preview AS messagePreview FROM profile_settings WHERE profile=?');
const ensureSettings = db.prepare('INSERT OR IGNORE INTO profile_settings (profile) VALUES (?)');
const photoByVersion = db.prepare('SELECT data FROM profile_photos WHERE profile=? AND kind=? AND version=?');
const savePhoto = db.prepare(`INSERT INTO profile_photos VALUES (?,?,?,?)
  ON CONFLICT (profile,kind) DO UPDATE SET version=excluded.version,data=excluded.data`);
const touchActivity = db.prepare(`INSERT INTO profile_activity VALUES (?,?)
  ON CONFLICT (profile) DO UPDATE SET at=excluded.at WHERE profile_activity.at<excluded.at-15000`);
const isIncoming = db.prepare('SELECT 1 FROM messages WHERE id=? AND sender=? AND recipient=?');
const markDelivered = db.prepare(`INSERT INTO delivery_positions VALUES (?,?,?)
  ON CONFLICT (recipient,peer) DO UPDATE SET message=MAX(message,excluded.message)`);
const postFields = `posts.*,profiles.name,profiles.gender,
  (SELECT version FROM post_media WHERE post=posts.id) AS media,
  (SELECT COUNT(*) FROM likes WHERE post=posts.id) AS likes,
  (SELECT COUNT(*) FROM comments WHERE post=posts.id) AS comments,
  (SELECT kind FROM likes WHERE post=posts.id AND author=?) AS reaction,
  (SELECT json_group_object(kind,total) FROM (
    SELECT kind,COUNT(*) AS total FROM likes WHERE post=posts.id GROUP BY kind
  )) AS reactionCounts,
  (SELECT json_group_array(json_object('id',id,'name',name)) FROM (
    SELECT profiles.id,profiles.name FROM likes JOIN profiles ON profiles.id=likes.author
    WHERE likes.post=posts.id ORDER BY likes.author LIMIT 2
  )) AS reactorsPreview`;
const postSource = 'FROM posts JOIN profiles ON author=profiles.id';
const feedPosts = db.prepare(`SELECT ${postFields} ${postSource} ORDER BY posts.id DESC LIMIT 100`);
const profilePosts = db.prepare(`SELECT ${postFields} ${postSource}
  WHERE posts.author=? ORDER BY posts.id DESC LIMIT 100`);
const sharedPost = db.prepare(`SELECT ${postFields} ${postSource} WHERE posts.id=?`);
const listReactors = db.prepare(`SELECT profiles.id,profiles.name,likes.kind,
  (SELECT version FROM profile_photos WHERE profile=profiles.id AND kind='avatar') AS avatar
  FROM likes JOIN profiles ON profiles.id=likes.author
  WHERE post=? AND likes.author>? AND (?='' OR likes.kind=?)
  ORDER BY likes.author LIMIT 51`);
const listFollowers = db.prepare(`SELECT ${profileFields} FROM follows
  JOIN profiles ON profiles.id=follows.follower WHERE follows.profile=? AND follows.follower>?
  ORDER BY follows.follower LIMIT 51`);
const profileStats = db.prepare(`SELECT
  (SELECT COUNT(*) FROM follows WHERE profile=?) AS followers,
  (SELECT COUNT(*) FROM posts WHERE author=?) AS posts,
  (SELECT COUNT(*) FROM posts JOIN likes ON likes.post=posts.id WHERE posts.author=?) AS likes,
  EXISTS(SELECT 1 FROM follows WHERE profile=? AND follower=?) AS following`);
function getProfileStats(profile,viewer) {
  return profileStats.get(profile,profile,profile,profile,viewer);
}
function getRelationship(viewer,target) {
  if (!target || target===viewer) return null;
  const row = db.prepare('SELECT block_messages AS blockMessages,block_calls AS blockCalls FROM account_blocks WHERE blocker=? AND blocked=?').get(viewer,target);
  return {
    following:Boolean(db.prepare('SELECT 1 FROM follows WHERE profile=? AND follower=?').get(target,viewer)),
    friend:Boolean(db.prepare('SELECT 1 FROM friends WHERE profile=? AND friend=?').get(viewer,target)),
    blockMessages:Boolean(row?.blockMessages),blockCalls:Boolean(row?.blockCalls)
  };
}
function accountBlocksEitherWay(first,second,kind) {
  const column = kind==='messages' ? 'block_messages' : 'block_calls';
  return Boolean(db.prepare(`SELECT 1 FROM account_blocks WHERE ${column}=1 AND ((blocker=? AND blocked=?) OR (blocker=? AND blocked=?)) LIMIT 1`)
    .get(first,second,second,first));
}
function formatPost(post) {
  if (!post) return null;
  return {...post,liked:Number(Boolean(post.reaction)),
    reactionCounts:JSON.parse(post.reactionCounts),reactorsPreview:JSON.parse(post.reactorsPreview)};
}
const postImage = db.prepare('SELECT mime,data FROM post_media WHERE version=?');
const messageMedia = db.prepare(`SELECT mm.mime,mm.data FROM message_media mm JOIN messages m ON m.id=mm.message_id
  WHERE mm.version=? AND m.recalled_at IS NULL AND (m.sender=? OR m.recipient=?)`);
const ipRegionCache = new Map();
async function regionFromIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = (typeof forwarded === 'string' ? forwarded.split(',')[0] : '').trim() || req.socket.remoteAddress || '';
  const ip = raw.replace(/^::ffff:/,'');
  if (!isIP(ip) || ip==='127.0.0.1' || ip==='::1' || /^(fc|fd|fe80)/i.test(ip) || ip.startsWith('10.') ||
      ip.startsWith('192.168.') || ip.startsWith('169.254.') || /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return null;
  const cached = ipRegionCache.get(ip);
  if (cached && cached.until>Date.now()) return cached.region;
  try {
    const response = await fetch('https://ipwho.is/'+encodeURIComponent(ip),{signal:AbortSignal.timeout(2500)});
    if (!response.ok) return null;
    const result = await response.json();
    const region = result.success ? (result.country_code==='VN' ? result.region : result.country) : null;
    if (region) {
      if (ipRegionCache.size>1000) ipRegionCache.clear();
      ipRegionCache.set(ip,{region,until:Date.now()+6*60*60*1000});
    }
    return region || null;
  } catch { return null; }
}
const postComments = db.prepare(`WITH recent AS (
    SELECT id,thread FROM comments WHERE post=? ORDER BY id DESC LIMIT 100
  ), display AS (
    SELECT id FROM recent UNION SELECT thread FROM recent WHERE thread IS NOT NULL
  )
  SELECT comments.*,profiles.name,reply_author.name AS replyName
  FROM display JOIN comments ON comments.id=display.id
  JOIN profiles ON comments.author=profiles.id
  LEFT JOIN comments AS parent_comment ON parent_comment.id=comments.parent
  LEFT JOIN profiles AS reply_author ON reply_author.id=parent_comment.author
  ORDER BY comments.id`);
const typingTo = db.prepare('SELECT 1 FROM typing_status WHERE sender=? AND recipient=? AND until>?');
const setTyping = db.prepare(`INSERT INTO typing_status VALUES (?,?,?)
  ON CONFLICT (sender) DO UPDATE SET recipient=excluded.recipient,until=excluded.until`);
const clearTyping = db.prepare('DELETE FROM typing_status WHERE sender=? AND recipient=?');
const nearbyLocation = db.prepare('SELECT latitude,longitude FROM nearby_locations WHERE profile=? AND expires>?');
const nearbyPeople = db.prepare('SELECT * FROM nearby_locations WHERE profile<>? AND expires>?');
const deleteExpiredLocations = db.prepare('DELETE FROM nearby_locations WHERE expires<=?');
deleteExpiredLocations.run(Date.now());
setInterval(() => deleteExpiredLocations.run(Date.now()),60000).unref();
function approximateDistance(a,b) {
  const radians = Math.PI/180;
  const latitude = (b.latitude-a.latitude)*radians;
  const longitude = (b.longitude-a.longitude)*radians;
  const chord = Math.sin(latitude/2)**2 + Math.cos(a.latitude*radians)*Math.cos(b.latitude*radians)*Math.sin(longitude/2)**2;
  return 12742*Math.asin(Math.min(1,Math.sqrt(chord)));
}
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

async function readBytes(req, limit) {
  if (Number(req.headers['content-length']) > limit) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,size);
}

function imageMime(data) {
  if (data.length < 6) return null;
  if (data.subarray(0,3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  if (data.subarray(0,8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (['GIF87a','GIF89a'].includes(data.toString('ascii',0,6))) return 'image/gif';
  if (data.length >= 12 && data.toString('ascii',0,4) === 'RIFF' && data.toString('ascii',8,12) === 'WEBP') return 'image/webp';
  if (data.readUInt16LE(0) === 0 &&
      data.readUInt16LE(2) === 1 && data.readUInt16LE(4) > 0) return 'image/vnd.microsoft.icon';
  return null;
}

function sendImage(res,mime,data) {
  res.writeHead(200,{
    'Content-Type':mime,'X-Content-Type-Options':'nosniff',
    'Cache-Control':'private, max-age=3600','Content-Length':data.length
  });
  return res.end(data);
}
function sendMessageMedia(res,mime,data,range) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range || '');
  if (!match || !data.length) return sendImage(res,mime,data);
  let start = match[1] ? Number(match[1]) : Math.max(0,data.length-Number(match[2] || 0));
  let end = match[2] && match[1] ? Math.min(Number(match[2]),data.length-1) : data.length-1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start>end || start>=data.length) {
    res.writeHead(416,{'Content-Range':'bytes */'+data.length});
    return res.end();
  }
  const chunk = data.subarray(start,end+1);
  res.writeHead(206,{'Content-Type':mime,'X-Content-Type-Options':'nosniff','Cache-Control':'private, max-age=3600',
    'Accept-Ranges':'bytes','Content-Range':'bytes '+start+'-'+end+'/'+data.length,'Content-Length':chunk.length});
  return res.end(chunk);
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  try {
    if (req.method === 'GET' && assets.has(path)) {
      const [file, type] = assets.get(path);
      res.writeHead(200, {'Content-Type':type.startsWith('text/') ? type+'; charset=utf-8' : type});
      return res.end(await readFile(new URL('./public/'+file, import.meta.url)));
    }
    const post = req.method === 'POST';
    const get = req.method === 'GET';
    const photo = get && /^\/media\/profile\/([a-f0-9-]{36})\/(avatar|cover)\/([a-f0-9-]{36})$/.exec(path);
    if (photo) {
      const image = photoByVersion.get(photo[1],photo[2],photo[3]);
      if (!image) return json(res,404,{error:'Không tìm thấy ảnh.'});
      return sendImage(res,'image/jpeg',image.data);
    }
    const media = get && /^\/media\/post\/([a-f0-9-]{36})$/.exec(path);
    if (media) {
      const image = postImage.get(media[1]);
      if (!image) return json(res,404,{error:'Không tìm thấy ảnh.'});
      return sendImage(res,image.mime,image.data);
    }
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
    const now = Date.now();
    const messageFile = get && /^\/api\/message-media\/([a-f0-9-]{36})$/.exec(path);
    if (messageFile) {
      const file = messageMedia.get(messageFile[1],me.id,me.id);
      if (!file) return json(res,404,{error:'Không tìm thấy tệp.'});
      return sendMessageMedia(res,file.mime,file.data,req.headers.range);
    }
    if (get && path === '/api/nearby') {
      const location = nearbyLocation.get(me.id,now);
      if (!location) return json(res,200,{enabled:false,people:[]});
      const people = nearbyPeople.all(me.id,now)
        .map(other => ({id:other.profile,distance:approximateDistance(location,other)}))
        .filter(other => other.distance<=25)
        .sort((a,b) => a.distance-b.distance)
        .slice(0,50)
        .map(other => ({id:other.id,band:other.distance<5?'Dưới 5 km':other.distance<10?'Khoảng 5–10 km':'Khoảng 10–25 km'}));
      return json(res,200,{enabled:true,people});
    }
    if (req.method === 'PUT' && path === '/api/profile-photo') {
      const kind = url.searchParams.get('kind');
      if ((kind !== 'avatar' && kind !== 'cover') || req.headers['content-type'] !== 'image/jpeg') {
        return json(res,400,{error:'Định dạng ảnh không hợp lệ.'});
      }
      const data = await readBytes(req,kind === 'avatar' ? 512*1024 : 1024*1024);
      if (!data) {
        req.resume();
        return json(res,413,{error:'Ảnh quá lớn. Hãy chọn ảnh nhỏ hơn.'});
      }
      if (imageMime(data) !== 'image/jpeg') {
        return json(res,400,{error:'Không đọc được ảnh JPEG.'});
      }
      savePhoto.run(me.id,kind,randomUUID(),data);
      return json(res,200,{me:publicProfile.get(me.id)});
    }
    if (get && path === '/api/comments') {
      const id = Number(url.searchParams.get('id'));
      return json(res,200,{comments:postComments.all(id)});
    }
    if (get && path === '/api/reactions') {
      const id = Number(url.searchParams.get('id'));
      const after = url.searchParams.get('after') || '';
      const kind = url.searchParams.get('kind') || '';
      if (!Number.isSafeInteger(id) || (kind && !reactionKinds.has(kind))) {
        return json(res,400,{error:'Bài viết hoặc cảm xúc không hợp lệ.'});
      }
      const people = listReactors.all(id,after,kind,kind);
      const more = people.length>50;
      if (more) people.pop();
      return json(res,200,{people,next:more?people.at(-1).id:null});
    }
    if (get && path === '/api/followers') {
      const profile = url.searchParams.get('profile');
      if (!profile || !publicProfile.get(profile)) return json(res,404,{error:'Không tìm thấy hồ sơ.'});
      const people = listFollowers.all(profile,url.searchParams.get('after') || '');
      const more = people.length>50;
      if (more) people.pop();
      return json(res,200,{people,next:more?people.at(-1).id:null});
    }
    if (get && path === '/api/notifications') {
      touchActivity.run(me.id,now);
      ensureSettings.run(me.id);
      const settings = getSettings.get(me.id);
      const after = Math.max(0,Number(url.searchParams.get('after')) || 0);
      const messagesAfter = Math.max(0,Number(url.searchParams.get('messagesAfter')) || 0);
      const recallsAfterAt = Math.max(0,Number(url.searchParams.get('recallsAfterAt')) || 0);
      const recallsAfterId = Math.max(0,Number(url.searchParams.get('recallsAfterId')) || 0);
      return json(res,200,{
        settings:Object.fromEntries(Object.entries(settings).map(([key,value]) => [key,Boolean(value)])),
        people:db.prepare('SELECT id,name FROM profiles ORDER BY name').all(),
        signals:db.prepare('SELECT * FROM signals WHERE recipient=? AND id>? AND at>? ORDER BY id LIMIT 100').all(me.id,after,now-90000),
        messages:db.prepare(`SELECT id,sender,body,at,recalled_at AS recalledAt FROM messages WHERE recipient=? AND id>?
          AND NOT EXISTS (SELECT 1 FROM message_hidden WHERE message_id=messages.id AND profile=?) ORDER BY id LIMIT 100`).all(me.id,messagesAfter,me.id),
        recalls:db.prepare(`SELECT id,recalled_at AS recalledAt FROM messages WHERE recipient=? AND recalled_at IS NOT NULL
          AND (recalled_at>? OR (recalled_at=? AND id>?)) ORDER BY recalled_at,id LIMIT 100`)
          .all(me.id,recallsAfterAt,recallsAfterAt,recallsAfterId)
      });
    }
    if (get && path === '/api/state') {
      ensureSettings.run(me.id);
      const savedSettings = getSettings.get(me.id);
      const peer = url.searchParams.get('peer') || '';
      const after = Number(url.searchParams.get('after')) || 0;
      const profile = url.searchParams.get('profile');
      const postId = Number(url.searchParams.get('post'));
      if (url.searchParams.get('active') === '1') touchActivity.run(me.id,now);
      return json(res,200,{
        me, iceServers, people:profiles.all(now-45000),
        settings:Object.fromEntries(Object.entries(savedSettings).map(([key,value]) => [key,Boolean(value)])),
        relationship:getRelationship(me.id,profile || ''),
        peerBlocks:getRelationship(me.id,peer),
        typing:Boolean(typingTo.get(peer,me.id,now)),
        inbox:db.prepare(`WITH activity AS (
          SELECT id, recipient AS peer, body, recalled_at, 0 AS incoming FROM messages WHERE sender=?
            AND NOT EXISTS (SELECT 1 FROM message_hidden WHERE message_id=messages.id AND profile=?)
          UNION ALL
          SELECT id, sender AS peer, body, recalled_at, 1 AS incoming FROM messages WHERE recipient=?
            AND NOT EXISTS (SELECT 1 FROM message_hidden WHERE message_id=messages.id AND profile=?)
        ), ranked AS (
          SELECT activity.*, ROW_NUMBER() OVER (PARTITION BY activity.peer ORDER BY id DESC) AS position,
            SUM(CASE WHEN incoming=1 AND recalled_at IS NULL AND id>COALESCE(read_positions.message,0) THEN 1 ELSE 0 END)
              OVER (PARTITION BY activity.peer) AS unread,
            MAX(CASE WHEN incoming=1 THEN id ELSE 0 END) OVER (PARTITION BY activity.peer) AS latestIncoming,
            MAX(COALESCE(read_positions.message,0),COALESCE(delivery_positions.message,0)) AS delivered
          FROM activity LEFT JOIN read_positions ON read_positions.reader=? AND read_positions.peer=activity.peer
          LEFT JOIN delivery_positions ON delivery_positions.recipient=? AND delivery_positions.peer=activity.peer
        )
        SELECT peer,body,unread,latestIncoming,delivered FROM ranked WHERE position=1 ORDER BY id DESC`).all(me.id,me.id,me.id,me.id,me.id,me.id),
        messages:db.prepare(`SELECT recent.*,recent.recalled_at AS recalledAt,
          (SELECT version FROM message_media WHERE message_id=recent.id AND recent.recalled_at IS NULL) AS media,
          (SELECT kind FROM message_media WHERE message_id=recent.id AND recent.recalled_at IS NULL) AS mediaKind,
          (SELECT duration_seconds FROM message_media WHERE message_id=recent.id AND recent.recalled_at IS NULL) AS mediaDuration,
          CASE
          WHEN recent.id<=read_positions.message THEN 'seen'
          WHEN recent.id<=delivery_positions.message THEN 'delivered'
          ELSE 'sent'
          END AS receipt
          FROM (SELECT * FROM messages WHERE ((sender=? AND recipient=?) OR (sender=? AND recipient=?))
            AND NOT EXISTS (SELECT 1 FROM message_hidden WHERE message_id=messages.id AND profile=?)
            ORDER BY id DESC LIMIT 100) AS recent
          LEFT JOIN read_positions ON read_positions.reader=recent.recipient AND read_positions.peer=recent.sender
          LEFT JOIN delivery_positions ON delivery_positions.recipient=recent.recipient AND delivery_positions.peer=recent.sender
          ORDER BY recent.id`).all(me.id,peer,peer,me.id,me.id),
        calls:peer ? db.prepare(`SELECT call_id AS callId,caller,recipient,started_at AS startedAt,
          answered_at AS answeredAt,ended_at AS endedAt,status FROM call_logs
          WHERE (caller=? AND recipient=?) OR (caller=? AND recipient=?)
          ORDER BY started_at DESC LIMIT 100`).all(me.id,peer,peer,me.id).reverse() : [],
        posts:feedPosts.all(me.id).map(formatPost),
        wall:profile ? profilePosts.all(me.id,profile).map(formatPost) : [],
        profileStats:profile ? getProfileStats(profile,me.id) : null,
        shared:postId>0 && Number.isSafeInteger(postId) ? formatPost(sharedPost.get(me.id,postId)) : null,
        signals:db.prepare('SELECT * FROM signals WHERE recipient=? AND id>? AND at>? ORDER BY id LIMIT 100').all(me.id,after,now-90000)
      });
    }
    if (!post) return json(res,404,{error:'Không tìm thấy.'});
    if (path === '/api/post') {
      let content;
      let attachment;
      const contentType = req.headers['content-type'] || '';
      if (contentType.startsWith('multipart/form-data;')) {
        const limit = 20*1024*1024;
        const bytes = await readBytes(req,limit+16*1024);
        if (!bytes) {
          req.resume();
          return json(res,413,{error:'Ảnh hoặc GIF được tối đa 20 MB.'});
        }
        let fields;
        try { fields = await new Response(bytes,{headers:{'Content-Type':contentType}}).formData(); }
        catch { return json(res,400,{error:'Không đọc được phần đính kèm.'}); }
        content = clean(fields.get('body'),1000);
        const file = fields.get('media');
        if (file instanceof File && file.size > 0) {
          if (file.size > limit) return json(res,413,{error:'Ảnh hoặc GIF được tối đa 20 MB.'});
          const data = Buffer.from(await file.arrayBuffer());
          const mime = imageMime(data);
          if (!mime) return json(res,400,{error:'Chọn ảnh JPG, PNG, WebP, GIF hoặc icon ICO.'});
          attachment = {mime,data};
        }
      } else {
        content = clean((await readBody(req)).body,1000);
      }
      if (!content && !attachment) return json(res,400,{error:'Thêm nội dung, ảnh hoặc GIF để đăng.'});
      const location = await regionFromIp(req);
      db.exec('BEGIN');
      try {
        const {lastInsertRowid} = db.prepare('INSERT INTO posts (author,body,at,location) VALUES (?,?,?,?)')
          .run(me.id,content,now,location);
        if (attachment) db.prepare('INSERT INTO post_media VALUES (?,?,?,?)')
          .run(lastInsertRowid,randomUUID(),attachment.mime,attachment.data);
        db.exec('COMMIT');
        return json(res,201,{id:lastInsertRowid});
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    let messageAttachment = null;
    let body;
    if (path === '/api/message' && (req.headers['content-type'] || '').startsWith('multipart/form-data;')) {
      const limit = 20*1024*1024;
      const contentType = req.headers['content-type'];
      const bytes = await readBytes(req,limit+64*1024);
      if (!bytes) {
        req.resume();
        return json(res,413,{error:'Tệp đính kèm tối đa 20 MB.'});
      }
      let fields;
      try { fields = await new Response(bytes,{headers:{'Content-Type':contentType}}).formData(); }
      catch { return json(res,400,{error:'Không đọc được tệp đính kèm.'}); }
      body = {to:fields.get('to'),body:fields.get('body')};
      const file = fields.get('media');
      if (file instanceof File && file.size>0) {
        if (file.size>limit) return json(res,413,{error:'Tệp đính kèm tối đa 20 MB.'});
        const data = Buffer.from(await file.arrayBuffer());
        const imageType = imageMime(data);
        const declaredType = String(file.type || '').split(';')[0].toLowerCase();
        const declaredImageTypes = new Set(['image/jpeg','image/png','image/webp','image/gif']);
        const audioTypes = new Set(['audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/wav','audio/x-wav','audio/3gpp','audio/3gpp2','audio/aac','audio/x-m4a']);
        const durationSeconds = Math.max(0,Math.min(3600,Math.round(Number(fields.get('duration')) || 0)));
        if (imageType || declaredImageTypes.has(declaredType)) messageAttachment = {kind:'image',mime:imageType || declaredType,data,duration:0};
        else if (audioTypes.has(declaredType)) messageAttachment = {kind:'audio',mime:declaredType,data,duration:durationSeconds};
        else return json(res,400,{error:'Chỉ hỗ trợ ảnh hoặc tin nhắn thoại.'});
      }
    } else body = await readBody(req);
    if (path === '/api/settings') {
      const fields = ['messageSound','callSound','messageNotifications','messagePreview'];
      if (fields.some(field => typeof body[field] !== 'boolean')) return json(res,400,{error:'Cài đặt không hợp lệ.'});
      ensureSettings.run(me.id);
      db.prepare(`UPDATE profile_settings SET message_sound=?,call_sound=?,message_notifications=?,message_preview=? WHERE profile=?`)
        .run(...fields.map(field => Number(body[field])),me.id);
      return json(res,200,{settings:body});
    } else if (path === '/api/profile') {
      const name = clean(body.name,40);
      if (!name) return json(res,400,{error:'Nhập tên hiển thị.'});
      const gender = typeof body.gender==='string' && ['male','female','other',''].includes(body.gender) ? body.gender : '';
      const birthDate = typeof body.birthDate==='string' && /^\d{4}-\d{2}-\d{2}$/.test(body.birthDate) && body.birthDate<=new Date().toISOString().slice(0,10) ? body.birthDate : '';
      const region = await regionFromIp(req);
      db.prepare(`UPDATE profiles SET name=?,bio=?,gender=?,birth_date=?,region=COALESCE(?,region) WHERE id=?`)
        .run(name,clean(body.bio,240),gender,birthDate,region,me.id);
    } else if (path === '/api/relationship') {
      const target = body.profile;
      if (typeof target!=='string' || target===me.id || !publicProfile.get(target)) return json(res,404,{error:'Không tìm thấy hồ sơ.'});
      if (body.action==='friend' && typeof body.enabled==='boolean') {
        if (body.enabled) {
          db.prepare('INSERT OR IGNORE INTO friends VALUES (?,?,?)').run(me.id,target,now);
          db.prepare('INSERT OR IGNORE INTO friends VALUES (?,?,?)').run(target,me.id,now);
        } else db.prepare('DELETE FROM friends WHERE (profile=? AND friend=?) OR (profile=? AND friend=?)').run(me.id,target,target,me.id);
      } else if (['blockMessages','blockCalls'].includes(body.action) && typeof body.enabled==='boolean') {
        const col = body.action==='blockMessages' ? 'block_messages' : 'block_calls';
        db.prepare(`INSERT INTO account_blocks (blocker,blocked,${col}) VALUES (?,?,?)
          ON CONFLICT (blocker,blocked) DO UPDATE SET ${col}=excluded.${col}`).run(me.id,target,Number(body.enabled));
        db.prepare('DELETE FROM account_blocks WHERE blocker=? AND blocked=? AND block_messages=0 AND block_calls=0').run(me.id,target);
      } else return json(res,400,{error:'Thao tác quan hệ không hợp lệ.'});
      return json(res,200,{relationship:getRelationship(me.id,target)});
    } else if (path === '/api/follow') {
      if (typeof body.profile !== 'string' || body.profile === me.id || typeof body.following !== 'boolean') {
        return json(res,400,{error:'Không thể theo dõi hồ sơ này.'});
      }
      if (!publicProfile.get(body.profile)) return json(res,404,{error:'Không tìm thấy hồ sơ.'});
      if (body.following) db.prepare('INSERT OR IGNORE INTO follows (profile,follower) VALUES (?,?)').run(body.profile,me.id);
      else db.prepare('DELETE FROM follows WHERE profile=? AND follower=?').run(body.profile,me.id);
      return json(res,200,{stats:getProfileStats(body.profile,me.id)});
    } else if (path === '/api/message') {
      const content = clean(body.body,2000);
      if (!content && !messageAttachment) return json(res,400,{error:'Nhập tin nhắn hoặc chọn ảnh, ghi âm.'});
      if (typeof body.to !== 'string' || body.to === me.id || !publicProfile.get(body.to)) return json(res,400,{error:'Người nhận không hợp lệ.'});
      ensureSettings.run(body.to);
      if (accountBlocksEitherWay(me.id,body.to,'messages')) return json(res,403,{error:'Một trong hai tài khoản đã chặn tin nhắn với tài khoản kia.'});
      db.exec('BEGIN');
      try {
        const fallback = messageAttachment?.kind === 'image' ? 'Đã gửi ảnh' : messageAttachment ? 'Tin nhắn thoại' : '';
        const {lastInsertRowid} = db.prepare('INSERT INTO messages (sender,recipient,body,at) VALUES (?,?,?,?)')
          .run(me.id,body.to,content || fallback,now);
        if (messageAttachment) db.prepare(`INSERT INTO message_media
          (message_id,version,kind,mime,data,duration_seconds) VALUES (?,?,?,?,?,?)`)
          .run(lastInsertRowid,randomUUID(),messageAttachment.kind,messageAttachment.mime,messageAttachment.data,messageAttachment.duration || 0);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      clearTyping.run(me.id,body.to);
    } else if (path === '/api/message-action') {
      if (!Number.isSafeInteger(body.id) || !['delete','recall'].includes(body.action)) {
        return json(res,400,{error:'Thao tác tin nhắn không hợp lệ.'});
      }
      const message = db.prepare('SELECT id,sender,recipient,recalled_at AS recalledAt FROM messages WHERE id=?').get(body.id);
      if (!message || (message.sender!==me.id && message.recipient!==me.id)) return json(res,404,{error:'Không tìm thấy tin nhắn.'});
      if (body.action==='delete') {
        db.prepare('INSERT OR IGNORE INTO message_hidden (message_id,profile) VALUES (?,?)').run(message.id,me.id);
        return json(res,200,{ok:true,action:'delete'});
      }
      if (message.sender!==me.id) return json(res,403,{error:'Chỉ người gửi mới có thể thu hồi tin nhắn.'});
      if (message.recalledAt) return json(res,409,{error:'Tin nhắn đã được thu hồi.'});
      const readPosition = db.prepare('SELECT message FROM read_positions WHERE reader=? AND peer=?').get(message.recipient,message.sender);
      if ((readPosition?.message || 0)>=message.id) return json(res,409,{error:'Bên nhận đã xem nên không thể thu hồi tin nhắn.'});
      db.exec('BEGIN');
      try {
        const current = db.prepare('SELECT recalled_at FROM messages WHERE id=? AND sender=?').get(message.id,me.id);
        const latestRead = db.prepare('SELECT message FROM read_positions WHERE reader=? AND peer=?').get(message.recipient,message.sender);
        if (current?.recalled_at || (latestRead?.message || 0)>=message.id) {
          db.exec('ROLLBACK');
          return json(res,409,{error:'Bên nhận đã xem nên không thể thu hồi tin nhắn.'});
        }
        db.prepare("UPDATE messages SET body='Tin nhắn đã thu hồi',recalled_at=? WHERE id=? AND sender=?").run(now,message.id,me.id);
        db.prepare('DELETE FROM message_media WHERE message_id=?').run(message.id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      return json(res,200,{ok:true,action:'recall'});
    } else if (path === '/api/nearby') {
      if (body.enabled === false) {
        db.prepare('DELETE FROM nearby_locations WHERE profile=?').run(me.id);
      } else {
        if (body.enabled !== true || !Number.isFinite(body.latitude) || !Number.isFinite(body.longitude) ||
            Math.abs(body.latitude)>90 || Math.abs(body.longitude)>180) {
          return json(res,400,{error:'Vị trí không hợp lệ.'});
        }
        db.prepare(`INSERT INTO nearby_locations VALUES (?,?,?,?)
          ON CONFLICT (profile) DO UPDATE SET latitude=excluded.latitude,longitude=excluded.longitude,expires=excluded.expires`)
          .run(me.id,Math.round(body.latitude*50)/50,Math.round(body.longitude*50)/50,now+86400000);
      }
    } else if (path === '/api/typing') {
      if (typeof body.to !== 'string' || body.to === me.id || !publicProfile.get(body.to)) {
        return json(res,400,{error:'Người nhận không hợp lệ.'});
      }
      if (body.active === true) setTyping.run(me.id,body.to,now+4500);
      else clearTyping.run(me.id,body.to);
    } else if (path === '/api/delivered') {
      const receipts = body.messages;
      if (!Array.isArray(receipts) || receipts.length > 100 || receipts.some(receipt =>
        typeof receipt?.peer !== 'string' || !Number.isSafeInteger(receipt.id) ||
        !isIncoming.get(receipt.id,receipt.peer,me.id))) {
        return json(res,400,{error:'Tin nhắn không hợp lệ.'});
      }
      db.exec('BEGIN');
      try {
        for (const receipt of receipts) markDelivered.run(me.id,receipt.peer,receipt.id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    } else if (path === '/api/read') {
      if (typeof body.peer !== 'string' || !Number.isSafeInteger(body.id) ||
          !isIncoming.get(body.id,body.peer,me.id)) {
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
      let parent = null;
      if (body.replyTo != null) {
        if (!Number.isSafeInteger(body.replyTo)) return json(res,400,{error:'Bình luận vắng mặt.'});
        parent = db.prepare('SELECT id,thread FROM comments WHERE id=? AND post=?').get(body.replyTo,body.id);
        if (!parent) return json(res,404,{error:'Bình luận vắng mặt.'});
      }
      db.prepare('INSERT INTO comments (post,author,body,at,parent,thread) VALUES (?,?,?,?,?,?)')
        .run(body.id,me.id,content,now,parent?.id ?? null,parent?.thread ?? parent?.id ?? null);
    } else if (path === '/api/like') {
      if (!Number.isSafeInteger(body.id) || !db.prepare('SELECT 1 FROM posts WHERE id=?').get(body.id)) return json(res,404,{error:'Bài viết không còn.'});
      const kind = 'reaction' in body ? body.reaction : body.liked === true ? 'like' : null;
      if (kind !== null && !reactionKinds.has(kind)) return json(res,400,{error:'Cảm xúc không hợp lệ.'});
      if (kind === null) db.prepare('DELETE FROM likes WHERE post=? AND author=?').run(body.id,me.id);
      else db.prepare(`INSERT INTO likes VALUES (?,?,?)
        ON CONFLICT (post,author) DO UPDATE SET kind=excluded.kind`).run(body.id,me.id,kind);
    } else if (path === '/api/signal') {
      if (typeof body.to !== 'string' || body.to === me.id || !publicProfile.get(body.to) ||
          typeof body.callId !== 'string' || !['offer','answer','candidate','end','reject'].includes(body.kind)) {
        return json(res,400,{error:'Cuộc gọi không hợp lệ.'});
      }
      if (body.kind === 'offer') {
        ensureSettings.run(body.to);
        if (accountBlocksEitherWay(me.id,body.to,'calls')) return json(res,403,{error:'Một trong hai tài khoản đã chặn cuộc gọi với tài khoản kia.'});
        db.prepare(`INSERT OR IGNORE INTO call_logs (call_id,caller,recipient,started_at,status)
          VALUES (?,?,?,?, 'ringing')`).run(body.callId,me.id,body.to,now);
      } else if (body.kind === 'answer') {
        db.prepare(`UPDATE call_logs SET answered_at=COALESCE(answered_at,?),status='answered'
          WHERE call_id=? AND recipient=?`).run(now,body.callId,me.id);
      } else if (body.kind === 'reject') {
        db.prepare(`UPDATE call_logs SET ended_at=?,status='missed'
          WHERE call_id=? AND recipient=? AND answered_at IS NULL`).run(now,body.callId,me.id);
      } else if (body.kind === 'end') {
        db.prepare(`UPDATE call_logs SET ended_at=?,status=CASE
          WHEN answered_at IS NOT NULL THEN 'completed'
          WHEN caller=? THEN 'cancelled'
          ELSE 'missed' END WHERE call_id=? AND (caller=? OR recipient=?)`).run(now,me.id,body.callId,me.id,me.id);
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
