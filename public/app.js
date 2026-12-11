const main = document.querySelector('#main');
const nav = document.querySelector('#nav');
const notice = document.querySelector('#notice');
const messageNotice = document.querySelector('#message-notice');
const unreadBadge = document.querySelector('#unread-badge');
const callPanel = document.querySelector('#call');
const remote = document.querySelector('#remote');
let token = localStorage.getItem('gap-token');
let page = new URLSearchParams(location.search).has('inbox') ? 'chat' : 'feed';
let peer = '', cursor = 0, state, call, pending, poll, noticeTimer;
let openPost, markedRead = 0;
let profilePeer = '', latestIncoming, messageNoticeTimer, deliveryRequest;
let soundContext, lastTick = 0, lastTyping = 0;
let nearby, nearbyBusy = false, lastNearby = 0;
let notificationPort, nativeIncoming;
let soundsEnabled = localStorage.getItem('gap-sounds') !== 'off';
const sharedId = new URLSearchParams(location.search).get('post');
const reactions = ['😀','😂','🥰','❤️','👍','🔥','🎉','😭','🙏','👋','😊','✨'];
const receipts = {sent:'Đã gửi',delivered:'Đã nhận',seen:'Đã xem'};
const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
function photoUrl(profile,kind) {
  return '/media/profile/'+encodeURIComponent(profile.id)+'/'+kind+'/'+encodeURIComponent(profile[kind]);
}
function avatar(name,profile) {
  const initial = [...name][0] || '?';
  if (profile?.avatar) return '<span class="avatar" aria-hidden="true"><img alt="" src="'+photoUrl(profile,'avatar')+'"></span>';
  return '<span class="avatar avatar-'+initial.codePointAt(0)%4+'" aria-hidden="true">'+escape(initial.toUpperCase())+'</span>';
}
const person = id => state?.people.find(user => user.id === id);
const time = at => new Date(at).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'});
const visible = () => document.visibilityState === 'visible';
const viewingConversation = id => page === 'chat' && peer === id && visible();
const currentProfile = () => person(profilePeer) || state.me;
function prepareSound() {
  if (!soundsEnabled || !window.AudioContext) return;
  soundContext ||= new AudioContext();
  if (soundContext.state === 'suspended') void soundContext.resume().catch(() => {});
}
function playSound(notes) {
  if (!soundsEnabled || soundContext?.state !== 'running') return;
  const start = soundContext.currentTime;
  for (const [frequency,offset,duration,volume] of notes) {
    const oscillator = soundContext.createOscillator();
    const gain = soundContext.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(volume,start+offset);
    gain.gain.exponentialRampToValueAtTime(0.001,start+offset+duration);
    oscillator.connect(gain).connect(soundContext.destination);
    oscillator.start(start+offset);
    oscillator.stop(start+offset+duration);
  }
}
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
function hideMessageNotice() {
  clearTimeout(messageNoticeTimer);
  messageNotice.hidden = true;
}
function updateMessageNotice(inbox) {
  const newest = inbox.reduce((id,thread) => Math.max(id,thread.latestIncoming),0);
  if (latestIncoming === undefined) latestIncoming = newest;
  if (nativeIncoming === undefined) nativeIncoming = newest;
  if (newest > nativeIncoming && notificationPort && inbox.some(thread => thread.latestIncoming > nativeIncoming && thread.unread)) {
    notificationPort.postMessage('new-message');
  }
  nativeIncoming = newest;
  if (!visible()) return;
  if (newest > latestIncoming) playSound([[660,0,.16,.09],[880,.1,.23,.07]]);
  let incoming;
  for (const thread of inbox) {
    if (thread.latestIncoming > latestIncoming && thread.unread && !viewingConversation(thread.peer) &&
        (!incoming || thread.latestIncoming > incoming.latestIncoming)) incoming = thread;
  }
  latestIncoming = newest;
  if (!incoming) return;
  const button = messageNotice.querySelector('[data-action="open-notice"]');
  button.dataset.id = incoming.peer;
  button.textContent = 'Tin nhắn mới từ '+(person(incoming.peer)?.name || 'một người bạn');
  messageNotice.hidden = false;
  clearTimeout(messageNoticeTimer);
  messageNoticeTimer = setTimeout(hideMessageNotice,6500);
}
window.addEventListener('message',event => {
  if (event.data === 'gap-notification-channel' && event.ports.length === 1) {
    notificationPort?.close();
    notificationPort = event.ports[0];
  }
});
function acknowledgeDelivery(inbox) {
  if (deliveryRequest) return;
  const messages = inbox.filter(thread => thread.latestIncoming > thread.delivered)
    .slice(0,100).map(thread => ({peer:thread.peer,id:thread.latestIncoming}));
  if (!messages.length) return;
  deliveryRequest = api('delivered',{messages}).catch(() => {}).finally(() => { deliveryRequest = null; });
}
function photoEditor(kind,label) {
  return '<label>'+label+'<input type="file" name="'+kind+'" accept="image/jpeg,image/png,image/webp"></label>';
}
function profileSummary(profile) {
  return '<div class="profile-cover">'+(profile.cover?'<img alt="Ảnh bìa" src="'+photoUrl(profile,'cover')+'">':'')+
    '</div><div class="profile-summary">'+avatar(profile.name,profile)+'<h2>'+escape(profile.name)+'</h2>'+
    (profile.bio?'<p>'+escape(profile.bio)+'</p>':'')+'</div>';
}
function postCard(post) {
  return '<article class="card post-card"><div class="row"><button class="profile-link" data-action="view-profile" data-id="'+escape(post.author)+'">'+
    avatar(post.name,person(post.author))+'<strong>'+escape(post.name)+'</strong></button><small>'+time(post.at)+'</small></div>'+
    '<p class="post-copy">'+escape(post.body)+'</p><div class="post-actions"><button class="post-action" data-action="like" data-id="'+post.id+'" data-liked="'+Boolean(post.liked)+'" aria-pressed="'+Boolean(post.liked)+'">'+
    (post.liked?'♥':'♡')+' '+post.likes+' Thích</button><button class="post-action" data-action="comments" data-id="'+post.id+'">'+post.comments+' Bình luận</button>'+
    '<button class="post-action" data-action="share" data-id="'+post.id+'">Chia sẻ</button></div></article>';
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
    main.innerHTML = '<section class="hero welcome"><img src="/welcome.webp" alt="Nhóm bạn đang trò chuyện và cười"><div class="welcome-copy"><h1>Gặp bạn mới</h1><p>Tạo hồ sơ để nhắn tin, gọi thoại và chia sẻ bài viết.</p></div></section><form data-form="join" class="card"><label>Tên hiển thị<input name="name" maxlength="40" required autocomplete="nickname"></label><button class="primary">Tham gia</button></form>';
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
    main.innerHTML = '<section class="feed-banner"><h1>Bảng tin</h1></section><form data-form="post" class="card composer"><div class="row composer-label">'+avatar(state.me.name,state.me)+'<label for="post-body">Chia sẻ với mọi người</label></div><textarea id="post-body" name="body" maxlength="1000" required placeholder="Bạn đang nghĩ gì?"></textarea><div class="composer-actions"><button class="primary">Đăng bài</button></div></form><section id="posts" aria-label="Bài viết"></section><section id="comments" class="card" hidden></section>';
  } else if (page === 'chat') {
    const selected = person(peer);
    main.innerHTML = '<div class="messenger"><section class="inbox-panel"><h1>Tin nhắn</h1><div class="people" aria-label="Chọn người để nhắn"></div></section>'+
      (selected ? '<section class="conversation"><div class="row spread conversation-header"><div class="row"><button class="back-button" data-action="back-inbox" aria-label="Về hộp thư">‹</button><button class="profile-link" id="conversation-profile" data-action="view-profile"></button></div><button class="call-button" data-action="dial">Gọi thoại</button></div><div class="chatlog" role="log" aria-label="Hội thoại"></div><p id="typing-status" class="typing-status" role="status"></p><div id="emoji-panel" class="emoji-panel" hidden>'+reactions.map(emoji => '<button type="button" data-action="emoji" aria-label="Chèn '+emoji+'">'+emoji+'</button>').join('')+'</div><form data-form="message" class="row chat-form"><button type="button" class="emoji-toggle" data-action="toggle-emoji" aria-controls="emoji-panel" aria-expanded="false" aria-label="Biểu tượng cảm xúc">☺</button><input name="body" aria-label="Tin nhắn" placeholder="Viết tin nhắn…" maxlength="2000" required><button class="primary">Gửi</button></form></section>' : '<section class="conversation-placeholder empty-state"><span aria-hidden="true">◌</span><p>Chọn một người để bắt đầu trò chuyện.</p></section>')+'</div>';
  } else if (page === 'nearby') {
    main.innerHTML = '<h1>Quanh đây</h1><section class="card" id="nearby"></section>';
    void loadNearby();
  } else {
    const profile = currentProfile();
    const own = profile.id === state.me.id;
    main.innerHTML = '<h1>'+(own?'Cá nhân':'Hồ sơ')+'</h1><section class="card profile-card"></section>'+
      (own ? '<form class="card" data-form="profile"><h2>Chỉnh sửa hồ sơ</h2><label>Tên hiển thị<input name="name" maxlength="40" required value="'+escape(profile.name)+'"></label><label>Giới thiệu<textarea name="bio" maxlength="240">'+escape(profile.bio)+'</textarea></label><button class="primary">Lưu hồ sơ</button></form><section class="card"><h2>Ảnh hồ sơ</h2>'+photoEditor('avatar','Tải ảnh đại diện')+photoEditor('cover','Tải ảnh bìa')+'</section><section class="card"><label class="sound-control"><input id="sound-enabled" type="checkbox" '+(soundsEnabled?'checked':'')+'> Âm báo tin nhắn và tiếng gõ</label></section>' :
        '<button class="primary" data-action="peer" data-id="'+escape(profile.id)+'">Nhắn tin</button>')+
      '<section class="profile-wall" aria-label="Bài viết đã đăng"><h2>Bài viết đã đăng</h2><div id="wall"></div></section><section id="comments" class="card" hidden></section>';
  }
  update();
}
function update() {
  const identity = document.querySelector('#identity');
  identity.hidden = false;
  const identityContent = avatar(state.me.name,state.me);
  if (identity.dataset.avatar !== identityContent) {
    identity.dataset.avatar = identityContent;
    identity.innerHTML = identityContent;
  }
  const unread = state.inbox.reduce((total,thread) => total+thread.unread,0);
  unreadBadge.hidden = unread === 0;
  unreadBadge.textContent = unread>99 ? '99+' : unread;
  unreadBadge.setAttribute('aria-label',unread+' tin nhắn chưa đọc');
  if (page === 'feed') {
    const posts = state.shared ? [state.shared,...state.posts.filter(post => post.id!==state.shared.id)] : state.posts;
    patch('#posts',posts.map(postCard).join('') || '<div class="empty-state"><span aria-hidden="true">◈</span><h2>Chưa có bài viết</h2><p>Chia sẻ bài đầu tiên để bắt đầu.</p></div>');
  }
  if (page === 'profile') {
    patch('.profile-card',profileSummary(currentProfile()));
    const wall = state.wallProfile === currentProfile().id ? state.wall : [];
    patch('#wall',wall.map(postCard).join('') || '<p class="muted">Chưa có bài viết.</p>');
  }
  if (page === 'nearby') renderNearby();
  if (page === 'chat') {
    const ordered = new Map(state.inbox.map(thread => [thread.peer,thread]));
    for (const user of state.people) {
      if (user.id !== state.me.id && !ordered.has(user.id)) ordered.set(user.id,null);
    }
    patch('.people',[...ordered].map(([id,thread]) => {
      const user = person(id);
      if (!user) return '';
      const count = thread?.unread;
      return '<button data-action="peer" data-id="'+escape(id)+'" aria-pressed="'+(id===peer)+'" class="thread '+(id===peer?'primary':'')+'">'+'<span class="thread-avatar">'+avatar(user.name,user)+(user.active?'<i class="presence-dot" role="img" aria-label="Đang hoạt động"></i>':'')+'</span><span><strong>'+escape(user.name)+'</strong><span class="snippet">'+escape(thread?.body || 'Bắt đầu trò chuyện')+'</span></span>'+(count?'<span class="unread" aria-label="'+count+' tin chưa đọc">'+count+'</span>':'')+'</button>';
    }).join('') || '<div class="empty-state"><span aria-hidden="true">◌</span><p>Chưa có người để trò chuyện.</p></div>');
    const selected = person(peer);
    if (selected) {
      const button = main.querySelector('#conversation-profile');
      if (button) button.dataset.id = selected.id;
      patch('#conversation-profile',avatar(selected.name,selected)+'<span><strong>'+escape(selected.name)+'</strong><small>'+
        (selected.active?'Đang hoạt động':'Ngoại tuyến')+'</small></span>');
    }
    patch('#typing-status',state.typing ? 'Đang soạn tin…' : '');
    patch('.chatlog',state.messages.map(message => {
      const mine = message.sender === state.me.id;
      return '<p class="bubble '+(mine?'mine':'')+'" title="'+time(message.at)+'">'+escape(message.body)+
        (mine?'<small class="receipt">'+(receipts[message.receipt] || receipts.sent)+'</small>':'')+'</p>';
    }).join('') || '<p class="muted">Chưa có tin nhắn.</p>');
  }
}
async function refresh() {
  if (!token) return;
  if (poll) return poll.catch(() => {});
  poll = (async () => {
    const selected = peer;
    const wallProfile = page === 'profile' && state ? currentProfile().id : '';
    const query = new URLSearchParams({peer:selected,after:cursor,active:visible()?'1':'0'});
    if (wallProfile) query.set('profile',wallProfile);
    if (sharedId) query.set('post',sharedId);
    const next = await api('state?'+query);
    next.wallProfile = wallProfile;
    const first = !state;
    if (peer !== selected) {
      next.messages = state?.messages || [];
      next.typing = false;
    }
    state = next;
    if (first) render();
    else update();
    updateMessageNotice(next.inbox);
    acknowledgeDelivery(next.inbox);
    if (page === 'nearby' && !nearbyBusy && Date.now()-lastNearby>15000) void loadNearby();
    if (peer === selected && viewingConversation(peer)) {
      const last = next.messages.findLast(message => message.sender === peer);
      if (last && last.id !== markedRead) {
        markedRead = last.id;
        api('read',{peer,id:last.id}).catch(() => { if (markedRead === last.id) markedRead = 0; });
      }
    }
    if (openPost) await loadComments(openPost).catch(() => {});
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
    if (error.status === 401) {
      localStorage.removeItem('gap-token');
      token = null;
      state = null;
      latestIncoming = undefined;
      nativeIncoming = undefined;
      hideMessageNotice();
      render();
    }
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
  if (notify && (current.offer || current.offerRequest)) {
    await Promise.resolve(current.offerRequest).catch(() => {});
    await signal(current,'end').catch(() => {});
  }
}
async function openMicrophone(target) {
  const devices = navigator.mediaDevices;
  if (!devices?.getUserMedia) throw new Error('Cần mở Gặp qua HTTPS để dùng mic.');
  try {
    return await devices.getUserMedia({audio:true});
  } catch (error) {
    if (!['NotReadableError','AbortError'].includes(error.name) || call !== target) throw error;
    await new Promise(resolve => setTimeout(resolve,350));
    if (call !== target) return null;
    return devices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
  }
}
function callError(error) {
  if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
    return 'Chưa có quyền mic. Trên Android, vào Cài đặt → Ứng dụng → Gặp → Quyền → Micrô.';
  }
  if (error.name === 'NotReadableError' || error.name === 'AbortError') {
    return 'Không mở được mic. Kiểm tra nút truy cập mic, đóng app đang dùng mic hoặc ngắt tai nghe rồi thử lại.';
  }
  if (error.name === 'NotFoundError') return 'Thiết bị chưa tìm thấy mic.';
  return error.message;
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
    const stream = await openMicrophone(target);
    if (!stream) return;
    if (call !== target) { stream.getTracks().forEach(track => track.stop()); return; }
    target.stream = stream;
    const pc = new RTCPeerConnection({iceServers:state.iceServers});
    target.pc = pc;
    for (const track of stream.getTracks()) pc.addTrack(track,stream);
    pc.ontrack = event => {
      if (call !== target) return;
      remote.srcObject = event.streams[0] || new MediaStream([event.track]);
      remote.play().catch(() => {
        if (call !== target) return;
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
    const request = signal(target,answering ? 'answer' : 'offer',pc.localDescription.toJSON());
    if (!answering) target.offerRequest = request;
    await request;
    if (call === target && pc.connectionState !== 'connected') {
      target.status = answering ? 'Đang kết nối…' : 'Đang đổ chuông…';
      showCall();
    }
  } catch (error) {
    if (call === target) { await hangUp(); inform(callError(error)); }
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
  if (openPost !== id || !main.querySelector('#comments')) return;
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
async function sharePost(id) {
  const url = new URL('/',location.origin);
  url.searchParams.set('post',id);
  if (navigator.share) {
    try { await navigator.share({title:'Bài viết trên Gặp',url:url.href}); return; }
    catch (error) { if (error.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(url.href);
    inform('Đã sao chép liên kết bài viết.');
  } catch {
    window.prompt('Sao chép liên kết bài viết',url.href);
  }
}
function renderNearby() {
  const people = nearby?.people || [];
  patch('#nearby',
    '<p>Gặp những người đã bật chia sẻ vị trí trong khoảng 25 km. Chỉ khoảng cách gần đúng được hiển thị. Vị trí tự hết hạn sau 24 giờ.</p>'+
    '<div class="row"><button class="primary" data-action="nearby-on" '+(nearbyBusy?'disabled':'')+'>'+
    (nearbyBusy?'Đang cập nhật…':nearby?.enabled?'Cập nhật vị trí':'Bật tìm quanh đây')+'</button>'+
    (nearby?.enabled?'<button data-action="nearby-off" '+(nearbyBusy?'disabled':'')+'>Tắt chia sẻ</button>':'')+'</div>'+
    (nearby?.enabled?'<div class="people nearby-people">'+people.map(result => {
      const user = person(result.id);
      if (!user) return '';
      return '<button class="profile-link" data-action="view-profile" data-id="'+escape(user.id)+'">'+
        avatar(user.name,user)+'<span><strong>'+escape(user.name)+'</strong><small>'+escape(result.band)+'</small></span></button>';
    }).join('')+(people.length?'':'<p class="muted">Chưa thấy ai quanh đây đang chia sẻ vị trí.</p>')+'</div>':''));
}
async function loadNearby() {
  lastNearby = Date.now();
  try {
    const result = await api('nearby');
    if (nearbyBusy) return;
    nearby = result;
    if (page === 'nearby') renderNearby();
  } catch (error) { if (page === 'nearby') inform(error.message); }
}
async function setNearby(enabled) {
  if (nearbyBusy) return;
  nearbyBusy = true;
  renderNearby();
  try {
    if (enabled) {
      if (!navigator.geolocation) throw new Error('Cần mở Gặp qua HTTPS để dùng vị trí.');
      const coordinates = await new Promise((resolve,reject) =>
        navigator.geolocation.getCurrentPosition(position => resolve(position.coords),error => {
          reject(new Error(error.code === 1?'Hãy bật quyền Vị trí cho Gặp trong cài đặt thiết bị.':'Chưa lấy được vị trí. Hãy thử lại.'));
        },{enableHighAccuracy:false,timeout:12000,maximumAge:300000}));
      await api('nearby',{enabled:true,latitude:Math.round(coordinates.latitude*50)/50,longitude:Math.round(coordinates.longitude*50)/50});
    } else {
      await api('nearby',{enabled:false});
    }
  } finally {
    nearbyBusy = false;
    await loadNearby();
  }
}
async function uploadPhoto(input) {
  const file = input.files[0];
  if (!file) return;
  const kind = input.name;
  if (file.size > 24*1024*1024) throw new Error('Hãy chọn ảnh nhỏ hơn 24 MB.');
  let image;
  try { image = await createImageBitmap(file); }
  catch { throw new Error('Không mở được ảnh. Hãy chọn ảnh JPG, PNG hoặc WebP.'); }
  const canvas = document.createElement('canvas');
  try {
    const edge = kind === 'avatar' ? 512 : 1400;
    const scale = Math.min(1,edge/Math.max(image.width,image.height));
    canvas.width = Math.max(1,Math.round(image.width*scale));
    canvas.height = Math.max(1,Math.round(image.height*scale));
    const drawing = canvas.getContext('2d',{alpha:false});
    drawing.fillStyle = '#fff';
    drawing.fillRect(0,0,canvas.width,canvas.height);
    drawing.drawImage(image,0,0,canvas.width,canvas.height);
  } finally { image.close(); }
  const body = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',0.82));
  if (!body) throw new Error('Không xử lý được ảnh đã chọn.');
  const response = await fetch('/api/profile-photo?kind='+kind,{
    method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'image/jpeg'},body
  });
  if (response.status === 413) throw new Error('Ảnh quá lớn. Hãy chọn ảnh nhỏ hơn.');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  state.me = result.me;
  state.people = state.people.map(user => user.id===result.me.id ? {...user,...result.me} : user);
  update();
  inform(kind === 'avatar' ? 'Đã cập nhật ảnh đại diện.' : 'Đã cập nhật ảnh bìa.');
}
main.addEventListener('change',async event => {
  const input = event.target;
  if (input.id === 'sound-enabled') {
    soundsEnabled = input.checked;
    localStorage.setItem('gap-sounds',soundsEnabled?'on':'off');
    return prepareSound();
  }
  if (!input.matches('input[type=file]')) return;
  input.disabled = true;
  try { await uploadPhoto(input); }
  catch (error) { inform(error.message); }
  finally { input.disabled = false; input.value = ''; }
});
function showProfile(id = '') {
  if (id && !person(id)) return;
  profilePeer = id === state.me.id ? '' : id;
  openPost = null;
  page = 'profile';
  render();
  void refresh();
}
function openConversation(id) {
  if (!person(id) || id === state.me.id) return;
  if (messageNotice.querySelector('[data-action="open-notice"]').dataset.id === id) hideMessageNotice();
  if (page === 'chat' && peer === id) return;
  peer = id;
  lastTyping = 0;
  state.typing = false;
  page = 'chat';
  openPost = null;
  markedRead = 0;
  state.messages = [];
  render();
  void refresh();
}
nav.addEventListener('click',event => {
  const next = event.target.closest('[data-page]')?.dataset.page;
  if (next === 'profile') {
    if (page !== 'profile' || profilePeer) showProfile();
  } else if (next === 'chat' && page === 'chat' && peer) closeConversation();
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
      case 'my-profile': if (page !== 'profile' || profilePeer) showProfile(); break;
      case 'view-profile': showProfile(button.dataset.id); break;
      case 'back-inbox': closeConversation(); break;
      case 'open-notice':
      case 'peer': openConversation(button.dataset.id); break;
      case 'dismiss-notice': hideMessageNotice(); break;
      case 'toggle-emoji': {
        const panel = main.querySelector('#emoji-panel');
        panel.hidden = !panel.hidden;
        button.setAttribute('aria-expanded',String(!panel.hidden));
        break;
      }
      case 'emoji': {
        const input = main.querySelector('.chat-form input');
        const emoji = button.textContent;
        if (input.value.length - (input.selectionEnd-input.selectionStart) + emoji.length <= input.maxLength) {
          input.setRangeText(emoji,input.selectionStart,input.selectionEnd,'end');
        }
        input.focus();
        input.dispatchEvent(new Event('input',{bubbles:true}));
        break;
      }
      case 'share': await sharePost(Number(button.dataset.id)); break;
      case 'nearby-on': await setNearby(true); break;
      case 'nearby-off': await setNearby(false); break;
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
main.addEventListener('input',event => {
  if (!event.target.matches('.chat-form input') || !peer) return;
  prepareSound();
  const now = Date.now();
  if (now-lastTick >= 90) {
    lastTick = now;
    playSound([[480,0,.035,.055]]);
  }
  if (!event.target.value || now-lastTyping >= 1800) {
    lastTyping = now;
    void api('typing',{to:peer,active:Boolean(event.target.value)}).catch(() => {});
  }
});
document.addEventListener('pointerdown',prepareSound);
document.addEventListener('keydown',prepareSound);
if (token) void refresh();
else render();
document.addEventListener('visibilitychange',() => { if (visible()) void refresh(); });
setInterval(refresh,1200);
