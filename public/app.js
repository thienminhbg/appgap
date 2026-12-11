const main = document.querySelector('#main');
const nav = document.querySelector('#nav');
const notice = document.querySelector('#notice');
const callPanel = document.querySelector('#call');
const remote = document.querySelector('#remote');
let token = localStorage.getItem('gap-token');
let page = 'feed', peer = '', cursor = 0, state, call, pending, poll, noticeTimer;
let openPost, markedRead = 0;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
function avatar(name) {
  const initial = [...name][0] || '?';
  return '<span class="avatar avatar-'+initial.codePointAt(0)%4+'" aria-hidden="true">'+escape(initial.toUpperCase())+'</span>';
}
const person = id => state?.people.find(user => user.id === id);
const time = at => new Date(at).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'});
function inform(message) {
  notice.textContent = message;
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { notice.hidden = true; },4500);
}
async function api(path,body) {
  const response = await fetch('/api/'+path,{
    method:body ? 'POST' : 'GET',
    headers:{Authorization:'Bearer '+(token || ''),'Content-Type':'application/json'},
    body:body ? JSON.stringify(body) : undefined
  });
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result.error),{status:response.status});
  return result;
}
function patch(selector,html) {
  const node = main.querySelector(selector);
  if (!node || node.dataset.previous === html) return;
  const nearBottom = node.scrollHeight-node.scrollTop-node.clientHeight < 50;
  node.innerHTML = html;
  node.dataset.previous = html;
  if (nearBottom) node.scrollTop = node.scrollHeight;
}
function render() {
  if (!state) {
    document.querySelector('#identity').hidden = true;
    nav.hidden = true;
    main.dataset.screen = 'join';
    main.innerHTML = '<section class="hero welcome"><h1>Gặp bạn mới</h1><p>Tạo hồ sơ để nhắn tin, gọi thoại và chia sẻ bài viết.</p></section><form data-form="join" class="card"><label>Tên hiển thị<input name="name" maxlength="40" required autocomplete="nickname"></label><button class="primary">Tham gia</button></form>';
    return;
  }
  nav.hidden = false;
  main.dataset.screen = page;
  main.classList.toggle('in-conversation',page === 'chat' && Boolean(person(peer)));
  for (const button of nav.querySelectorAll('button')) {
    if (button.dataset.page === page) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  if (page === 'feed') {
    main.innerHTML = '<section class="feed-banner"><h1>Bảng tin</h1><span aria-hidden="true">✦</span></section><form data-form="post" class="card composer"><div class="row composer-label">'+avatar(state.me.name)+'<label for="post-body">Chia sẻ với mọi người</label></div><textarea id="post-body" name="body" maxlength="1000" required placeholder="Bạn đang nghĩ gì?"></textarea><div class="composer-actions"><button class="primary">Đăng bài</button></div></form><section id="posts" aria-label="Bài viết"></section><section id="comments" class="card" hidden></section>';
  } else if (page === 'chat') {
    const selected = person(peer);
    main.innerHTML = '<div class="messenger"><section class="inbox-panel"><h1>Tin nhắn</h1><div class="people" aria-label="Chọn người để nhắn"></div></section>'+
      (selected ? '<section class="conversation"><div class="row spread conversation-header"><div class="row"><button class="back-button" data-action="back-inbox" aria-label="Về hộp thư">‹</button>'+avatar(selected.name)+'<h2 id="peer-name"></h2></div><button class="call-button" data-action="dial">Gọi thoại</button></div><div class="chatlog" role="log" aria-label="Hội thoại"></div><form data-form="message" class="row chat-form"><input name="body" aria-label="Tin nhắn" placeholder="Viết tin nhắn…" maxlength="2000" required><button class="primary">Gửi</button></form></section>' : '<section class="conversation-placeholder empty-state"><span aria-hidden="true">◌</span><p>Chọn một người để bắt đầu trò chuyện.</p></section>')+'</div>';
  } else {
    main.innerHTML = '<h1>Cá nhân</h1><section class="card profile-card"><div class="profile-cover"></div><div class="profile-summary">'+avatar(state.me.name)+'<h2>'+escape(state.me.name)+'</h2>'+(state.me.bio ? '<p>'+escape(state.me.bio)+'</p>' : '')+'</div></section><form class="card" data-form="profile"><h2>Chỉnh sửa hồ sơ</h2><label>Tên hiển thị<input name="name" maxlength="40" required value="'+escape(state.me.name)+'"></label><label>Giới thiệu<textarea name="bio" maxlength="240">'+escape(state.me.bio)+'</textarea></label><button class="primary">Lưu hồ sơ</button></form>';
  }
  update();
}
function update() {
  const identity = document.querySelector('#identity');
  identity.hidden = false;
  if (identity.dataset.name !== state.me.name) {
    identity.dataset.name = state.me.name;
    identity.innerHTML = avatar(state.me.name);
  }
  if (page === 'feed') patch('#posts',state.posts.map(post =>
    '<article class="card post-card"><div class="row">'+avatar(post.name)+'<div><strong>'+escape(post.name)+'</strong><br><small>'+time(post.at)+'</small></div></div><p class="post-copy">'+escape(post.body)+'</p><button class="post-action" data-action="like" data-id="'+post.id+'" data-liked="'+Boolean(post.liked)+'" aria-pressed="'+Boolean(post.liked)+'">'+(post.liked?'♥':'♡')+' '+post.likes+' Thích</button> <button class="post-action" data-action="comments" data-id="'+post.id+'">'+post.comments+' Bình luận</button></article>'
  ).join('') || '<div class="empty-state"><span aria-hidden="true">◈</span><h2>Chưa có bài viết</h2><p>Chia sẻ bài đầu tiên để bắt đầu.</p></div>');
  if (page === 'chat') {
    const ordered = new Map(state.inbox.map(thread => [thread.peer,thread]));
    for (const user of state.people) {
      if (user.id !== state.me.id && !ordered.has(user.id)) ordered.set(user.id,null);
    }
    patch('.people',[...ordered].map(([id,thread]) => {
      const user = person(id);
      if (!user) return '';
      const count = thread?.unread;
      return '<button data-action="peer" data-id="'+escape(id)+'" aria-pressed="'+(id===peer)+'" class="thread '+(id===peer?'primary':'')+'">'+avatar(user.name)+'<span><strong>'+escape(user.name)+'</strong><span class="snippet">'+escape(thread?.body || 'Bắt đầu trò chuyện')+'</span></span>'+(count?'<span class="unread" aria-label="'+count+' tin chưa đọc">'+count+'</span>':'')+'</button>';
    }).join('') || '<div class="empty-state"><span aria-hidden="true">◌</span><p>Chưa có người để trò chuyện.</p></div>');
    patch('#peer-name',escape(person(peer)?.name));
    patch('.chatlog',state.messages.map(message => '<p class="bubble '+(message.sender===state.me.id?'mine':'')+'" title="'+time(message.at)+'">'+escape(message.body)+'</p>').join('') || '<p class="muted">Chưa có tin nhắn.</p>');
  }
}
async function refresh() {
  if (!token) return;
  if (poll) return poll.catch(() => {});
  poll = (async () => {
    const selected = peer;
    const next = await api('state?peer='+encodeURIComponent(selected)+'&after='+cursor);
    const first = !state;
    if (peer !== selected) next.messages = state?.messages || [];
    state = next;
    if (first) render();
    else update();
    if (page === 'chat' && peer === selected && document.visibilityState === 'visible') {
      const last = next.messages.findLast(message => message.sender === peer);
      if (last && last.id !== markedRead) {
        markedRead = last.id;
        api('read',{peer,id:last.id}).catch(() => { if (markedRead === last.id) markedRead = 0; });
      }
    }
    if (page === 'feed' && openPost) await loadComments(openPost).catch(() => {});
    for (const signal of next.signals) {
      cursor = signal.id;
      try { await receive(signal); }
      catch (error) {
        if (call) await hangUp();
        inform(error.message);
      }
    }
  })();
  try { await poll; }
  catch (error) {
    if (error.status === 401) { localStorage.removeItem('gap-token'); token = null; state = null; render(); }
    else inform('Mất kết nối. Đang thử lại…');
  } finally { poll = null; }
}
function signal(target,kind,data) {
  return api('signal',{to:target.peer,callId:target.id,kind,data});
}
function showCall() {
  const active = call || pending;
  callPanel.hidden = !active;
  if (!active) return;
  const name = escape(person(active.peer)?.name || 'Bạn mới');
  const buttons = call
    ? '<button data-action="mute">'+(call.stream?.getAudioTracks()[0]?.enabled === false ? 'Bật mic' : 'Tắt mic')+'</button> <button class="danger" data-action="hang">Kết thúc</button>'
    : '<button class="primary" data-action="answer">Nghe máy</button> <button data-action="hang">Từ chối</button>';
  callPanel.innerHTML = avatar(person(active.peer)?.name || 'Bạn mới')+'<h2>'+name+'</h2><p>'+escape(call?.status || 'Cuộc gọi đến')+'</p><div class="call-actions">'+buttons+'</div>';
}
async function hangUp(notify = true) {
  const current = call || pending;
  if (!current) return;
  call = pending = null;
  clearTimeout(current.timer);
  current.pc?.close();
  current.stream?.getTracks().forEach(track => track.stop());
  remote.srcObject = null;
  remote.controls = false;
  showCall();
  if (notify) await signal(current,'end').catch(() => {});
}
async function begin(target,answering) {
  if (call) return;
  pending = null;
  clearTimeout(target.timer);
  call = target;
  target.status = 'Đang mở mic…';
  target.timer = setTimeout(() => { if (call === target) { void hangUp(); inform('Không thiết lập được cuộc gọi trong thời gian chờ.'); } },45000);
  showCall();
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Cần mở app qua HTTPS hoặc localhost để cấp quyền mic.');
    const stream = await navigator.mediaDevices.getUserMedia({audio:true});
    if (call !== target) { stream.getTracks().forEach(track => track.stop()); return; }
    target.stream = stream;
    const pc = new RTCPeerConnection({iceServers:state.iceServers});
    target.pc = pc;
    for (const track of stream.getTracks()) pc.addTrack(track,stream);
    pc.ontrack = event => {
      if (call !== target) return;
      remote.srcObject = event.streams[0] || new MediaStream([event.track]);
      remote.play().catch(() => {
        remote.controls = true;
        inform('Chạm phát trên trình phát để nghe âm thanh.');
      });
    };
    pc.onconnectionstatechange = () => {
      if (call !== target) return;
      if (pc.connectionState === 'connected') {
        clearTimeout(target.timer);
        target.status = 'Đang gọi';
        showCall();
      }
      if (pc.connectionState === 'failed') { void hangUp(); inform('Không kết nối được âm thanh.'); }
    };
    pc.onicecandidate = event => {
      if (event.candidate && call === target) signal(target,'candidate',event.candidate.toJSON()).catch(() => {});
    };
    if (answering) await applyDescription(target,target.offer);
    const description = answering ? await pc.createAnswer() : await pc.createOffer();
    await pc.setLocalDescription(description);
    if (call !== target) return;
    await signal(target,answering ? 'answer' : 'offer',pc.localDescription.toJSON());
    if (call === target && pc.connectionState !== 'connected') {
      target.status = answering ? 'Đang kết nối…' : 'Đang đổ chuông…';
      showCall();
    }
  } catch (error) {
    if (call === target) { await hangUp(); inform(error.message); }
  }
}
async function applyDescription(target,description) {
  await target.pc.setRemoteDescription(description);
  for (const candidate of target.candidates.splice(0)) await target.pc.addIceCandidate(candidate);
}
const earlyCandidates = new Map();
async function receive(row) {
  const {callId,kind,data} = JSON.parse(row.body);
  const key = row.sender+':'+callId;
  const active = call || pending;
  if (kind === 'offer') {
    if (active) return signal({peer:row.sender,id:callId},'end');
    const target = {id:callId,peer:row.sender,offer:data,candidates:earlyCandidates.get(key) || []};
    earlyCandidates.delete(key);
    pending = target;
    target.timer = setTimeout(() => { if (pending === target) void hangUp(); },45000);
    return showCall();
  }
  if (kind === 'candidate' && (!active || active.id !== callId || active.peer !== row.sender)) {
    if (!earlyCandidates.has(key)) {
      earlyCandidates.set(key,[]);
      setTimeout(() => earlyCandidates.delete(key),45000);
    }
    return earlyCandidates.get(key).push(data);
  }
  if (!active || active.id !== callId || active.peer !== row.sender) return;
  if (kind === 'end') { await hangUp(false); return inform('Cuộc gọi đã kết thúc.'); }
  if (kind === 'answer' && active.pc) return applyDescription(active,data);
  if (kind === 'candidate') {
    if (active.pc?.remoteDescription) await active.pc.addIceCandidate(data);
    else active.candidates.push(data);
  }
}
async function loadComments(id) {
  const result = await api('comments?id='+id);
  if (openPost !== id || page !== 'feed') return;
  patch('#comment-list',result.comments.map(comment =>
    '<article class="comment"><strong>'+escape(comment.name)+'</strong> <small>'+time(comment.at)+'</small><p>'+escape(comment.body)+'</p></article>'
  ).join('') || '<p class="muted">Chưa có bình luận.</p>');
}
function openComments(id) {
  openPost = id;
  const panel = main.querySelector('#comments');
  panel.hidden = false;
  panel.innerHTML = '<div class="row spread"><h2>Bình luận</h2><button data-action="close-comments">Đóng</button></div><div id="comment-list" aria-live="polite"></div><form data-form="comment"><label>Viết bình luận<input name="body" maxlength="500" required></label><button class="primary">Gửi bình luận</button></form>';
  panel.scrollIntoView({block:'nearest'});
  return loadComments(id);
}
nav.addEventListener('click',event => {
  const next = event.target.closest('[data-page]')?.dataset.page;
  if (next === 'chat' && page === 'chat' && peer) closeConversation();
  else if (next && next !== page) { page = next; openPost = null; render(); void refresh(); }
});
function closeConversation() {
  peer = '';
  markedRead = 0;
  state.messages = [];
  render();
}
document.addEventListener('click',async event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  try {
    switch (button.dataset.action) {
      case 'my-profile':
        if (page !== 'profile') { page = 'profile'; openPost = null; render(); }
        break;
      case 'back-inbox': closeConversation(); break;
      case 'peer':
        if (peer !== button.dataset.id) {
          peer = button.dataset.id;
          markedRead = 0;
          state.messages = [];
          render();
          await refresh();
        }
        break;
      case 'comments': await openComments(Number(button.dataset.id)); break;
      case 'close-comments':
        openPost = null;
        main.querySelector('#comments').hidden = true;
        break;
      case 'like':
        button.disabled = true;
        await api('like',{id:Number(button.dataset.id),liked:button.dataset.liked === 'false'});
        await refresh();
        break;
      case 'dial':
        if (call || pending) return inform('Bạn đang có một cuộc gọi.');
        void begin({id:crypto.randomUUID(),peer,candidates:[]},false);
        break;
      case 'answer': if (pending) void begin(pending,true); break;
      case 'hang': await hangUp(); break;
      case 'mute': {
        const track = call?.stream?.getAudioTracks()[0];
        if (track) track.enabled = !track.enabled;
        showCall();
        break;
      }
    }
  } catch (error) { inform(error.message); }
  finally { button.disabled = false; }
});
main.addEventListener('submit',async event => {
  event.preventDefault();
  const form = event.target;
  const action = form.dataset.form;
  const input = Object.fromEntries(new FormData(form));
  const button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (action === 'join') {
      ({token} = await api('join',input));
      localStorage.setItem('gap-token',token);
    } else {
      if (action === 'message') input.to = peer;
      if (action === 'comment') input.id = openPost;
      await api(action,input);
      if (action !== 'profile') form.reset();
    }
    await refresh();
    if (action === 'profile' && page === 'profile') { render(); inform('Đã lưu hồ sơ.'); }
  } catch (error) { inform(error.message); }
  finally { button.disabled = false; }
});
if (token) void refresh();
else render();
setInterval(refresh,1200);
