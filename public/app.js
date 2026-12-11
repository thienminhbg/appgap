const main = document.querySelector('#main');
const nav = document.querySelector('#nav');
const notice = document.querySelector('#notice');
const messageNotice = document.querySelector('#message-notice');
const unreadBadge = document.querySelector('#unread-badge');
const callPanel = document.querySelector('#call');
const remote = document.querySelector('#remote');
const reactorsDialog = document.querySelector('#reactors-dialog');
const followersDialog = document.querySelector('#followers-dialog');
const profileEditorDialog = document.querySelector('#profile-editor-dialog');
const profileEditorForm = document.querySelector('#profile-editor-form');
const profilePhotoDialog = document.querySelector('#profile-photo-dialog');
const profilePhotoLarge = document.querySelector('#profile-photo-large');
const photoEditorDialog = document.querySelector('#photo-editor-dialog');
const photoEditorForm = document.querySelector('#photo-editor-form');
const photoEditorTitle = document.querySelector('#photo-editor-title');
const photoEditorUpload = document.querySelector('#photo-editor-upload');
const photoCropImage = document.querySelector('#photo-crop-image');
const photoCropViewport = document.querySelector('#photo-crop-viewport');
const photoCropEmpty = document.querySelector('#photo-crop-empty');
const reactorFilter = document.querySelector('#reaction-filter');
const settingsDialog = document.querySelector('#settings-dialog');
const relationshipDialog = document.querySelector('#relationship-dialog');
const relationshipActions = document.querySelector('#relationship-actions');
const settingsTrigger = document.querySelector('#settings-trigger');
const audioRecordLimit = 20*1024*1024;
const incomingCallAudio = new Audio('/call-ringtone.mp3?v=2');
const newMessageAudio = new Audio('/new-message.mp3?v=2');
incomingCallAudio.loop = true;
incomingCallAudio.preload = 'auto';
newMessageAudio.preload = 'auto';
let token = localStorage.getItem('gap-token');
function postFromUrl() {
  const id = Number(new URLSearchParams(location.search).get('post'));
  return Number.isSafeInteger(id) && id>0 ? id : null;
}
let openPost = postFromUrl();
let page = openPost ? 'post' : new URLSearchParams(location.search).has('inbox') ? 'chat' : 'feed';
let peer = '', cursor = Number(window.GapCallAudio?.getSignalCursor?.() || 0), state, call, pending, poll, noticeTimer;
let chatStickToBottom = true;
let markedRead = 0, replyTo, postReturn, attachmentUrl;
let profilePeer = '', latestIncoming, messageNoticeTimer, deliveryRequest;
let photoKind = '', photoSource, photoPreviewUrl = '', photoLoad = 0;
let photoAlignment = {x:.5,y:.5,zoom:1};
const photoPointers = new Map();
let photoGestureMoved = false, photoGestureMulti = false, photoLastTap = null, photoPinchStart = null;
let callClock;
let chatAttachment = null, chatAttachmentUrl = '', voiceRecorder = null, voicePointerId = null, voiceReleaseRequested = false;
const chatMediaUrls = new Map(), chatMediaPending = new Map();
let chatMediaObserver = null, chatMediaEpoch = 0;
let soundContext, callToneTimer, callToneMode = '', callToneNodes = [], lastTick = 0, lastTyping = 0;
let nearby, nearbyBusy = false, lastNearby = 0;
let notificationPort, nativeIncoming;
const callIntentParams = new URLSearchParams(location.search);
let callIntentAction = callIntentParams.get('callAction') || '';
const callIntentId = callIntentParams.get('callId') || '';
const callIntentPeer = callIntentParams.get('callPeer') || '';
let soundsEnabled = localStorage.getItem('gap-sounds') !== 'off';
let preferences = {messageSound:soundsEnabled,callSound:true,messageNotifications:true,messagePreview:true};
const reactions = ['😀','😂','🥰','❤️','👍','🔥','🎉','😭','🙏','👋','😊','✨'];
const postReactions = {
  like:['👍','Thích'],love:['❤️','Yêu thích'],laugh:['😂','Haha'],
  wow:['😮','Bất ngờ'],sad:['😢','Buồn'],angry:['😠','Phẫn nộ']
};
let reactionPicker, reactorsPage;
let followersPage;
const formatCount = new Intl.NumberFormat('vi-VN').format;
const receipts = {sent:'Đã gửi',delivered:'Đã nhận',seen:'Đã xem'};
const escape = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
function photoUrl(profile,kind) {
  return '/media/profile/'+encodeURIComponent(profile.id)+'/'+kind+'/'+encodeURIComponent(profile[kind]);
}
function birthDateLabel(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  return match ? match[3]+'/'+match[2]+'/'+match[1] : '';
}
function avatar(name,profile) {
  const initial = [...name][0] || '?';
  if (profile?.avatar) return '<span class="avatar" aria-hidden="true"><img alt="" src="'+photoUrl(profile,'avatar')+'"></span>';
  return '<span class="avatar avatar-'+initial.codePointAt(0)%4+'" aria-hidden="true">'+escape(initial.toUpperCase())+'</span>';
}
const person = id => state?.people.find(user => user.id === id);
const time = at => new Date(at).toLocaleString('vi-VN',{dateStyle:'short',timeStyle:'short'});
function callLogMarkup(entry) {
  const outgoing = entry.caller === state.me.id;
  const missed = entry.status === 'missed' || (entry.status === 'cancelled' && !outgoing);
  let label = missed ? 'Cuộc gọi nhỡ' : outgoing ? 'Cuộc gọi đi' : 'Cuộc gọi đến';
  if (entry.status === 'cancelled' && outgoing) label += ' · Đã huỷ';
  if (entry.answeredAt) {
    const seconds = Math.max(0,Math.floor(((entry.endedAt || Date.now())-entry.answeredAt)/1000));
    const minutes = Math.floor(seconds/60);
    const hours = Math.floor(minutes/60);
    label += ' · '+(seconds < 60 ? seconds+' giây' : minutes < 60 ? minutes+' phút' : hours+' giờ'+(minutes%60?' '+(minutes%60)+' phút':''));
  } else if (!missed && entry.status === 'ringing') label += ' · Không trả lời';
  return '<div class="call-event '+(outgoing?'mine':'')+'" title="'+time(entry.startedAt)+'"><span aria-hidden="true">'+(missed?'☎':'↗')+'</span><span>'+label+'</span><small>'+new Date(entry.startedAt).toLocaleTimeString('vi-VN',{hour:'2-digit',minute:'2-digit'})+'</small></div>';
}
const relativeTime = at => {
  const minutes = Math.max(1,Math.floor((Date.now()-at)/60000));
  if (minutes < 60) return minutes+' phút trước';
  const hours = Math.floor(minutes/60);
  return hours+' giờ'+(minutes%60?' '+(minutes%60)+' phút':'')+' trước';
};
function activityText(profile) {
  if (profile.active) return '<small class="activity-status is-online">Đang hoạt động</small>';
  if (!profile.lastActive) return '<small class="activity-status is-offline">Chưa hoạt động</small>';
  const minutes = Math.max(1,Math.floor((Date.now()-profile.lastActive)/60000));
  const elapsed = minutes < 60 ? minutes+' phút' : minutes < 1440 ? Math.floor(minutes/60)+' giờ' : Math.floor(minutes/1440)+' ngày';
  return '<small class="activity-status is-offline">Truy cập '+elapsed+' trước</small>';
}
const visible = () => document.visibilityState === 'visible';
const viewingConversation = id => page === 'chat' && peer === id && visible();
const currentProfile = () => person(profilePeer) || state.me;
function genderIcon(gender) {
  const mark = gender==='female'?'♀':gender==='male'?'♂':gender==='other'?'⚧':'?';
  const label = gender==='female'?'Nữ':gender==='male'?'Nam':gender==='other'?'Khác':'Chưa chọn giới tính';
  return '<span class="gender-mark" title="'+label+'" aria-label="'+label+'">'+mark+'</span>';
}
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
function playIncomingCallSound() {
  if (!preferences.callSound || !visible()) return;
  incomingCallAudio.currentTime = 0;
  incomingCallAudio.play().catch(() => {});
}
function stopIncomingCallSound() {
  incomingCallAudio.pause();
  incomingCallAudio.currentTime = 0;
}
function stopCallTone() {
  clearTimeout(callToneTimer);
  callToneTimer = null;
  callToneMode = '';
  for (const node of callToneNodes) { try { node.stop(); } catch {} }
  callToneNodes = [];
}
function playCallTone(mode) {
  stopCallTone();
  if (!preferences.callSound) return;
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!soundContext && AudioContext) soundContext = new AudioContext();
  if (!soundContext) return;
  callToneMode = mode;
  const patterns = {
    ringback:{period:5000,notes:[[440,0,1,.045],[480,0,1,.045]]},
    offline:{period:4200,notes:[[659,0,.3,.035],[784,.38,.3,.035],[880,.78,.48,.035],[784,1.48,.42,.035],[659,2.15,.55,.035]]},
    ended:{period:850,notes:[[620,0,.13,.05],[490,.18,.16,.05],[360,.4,.25,.05]]}
  };
  const pattern = patterns[mode];
  if (!pattern) return;
  const schedule = () => {
    if (callToneMode !== mode || !preferences.callSound) return;
    const start = soundContext.currentTime;
    for (const [frequency,offset,duration,volume] of pattern.notes) {
      const oscillator = soundContext.createOscillator();
      const gain = soundContext.createGain();
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(volume,start+offset);
      gain.gain.exponentialRampToValueAtTime(.001,start+offset+duration);
      oscillator.connect(gain).connect(soundContext.destination);
      callToneNodes.push(oscillator);
      oscillator.onended = () => { callToneNodes = callToneNodes.filter(node => node !== oscillator); };
      oscillator.start(start+offset);
      oscillator.stop(start+offset+duration);
    }
    if (mode !== 'ended') callToneTimer = setTimeout(schedule,pattern.period);
    else callToneTimer = setTimeout(() => { if (callToneMode === mode) stopCallTone(); },pattern.period);
  };
  void soundContext.resume().then(schedule).catch(() => {});
}
function updateCallWaitTone() {
  if (!call?.outgoing || !call.offerSent || call.connectedAt) return;
  const mode = person(call.peer)?.active ? 'ringback' : 'offline';
  if (call.waitToneMode === mode) return;
  call.waitToneMode = mode;
  call.status = mode === 'ringback' ? 'Đang đổ chuông…' : 'Người nhận ngoại tuyến · đang chờ';
  playCallTone(mode);
  showCall();
}
function playNewMessageSound() {
  if (!preferences.messageSound) return;
  newMessageAudio.currentTime = 0;
  newMessageAudio.play().catch(() => {});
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
  return readApiResponse(response);
}
async function readApiResponse(response) {
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('json')) {
    const status = response.status;
    const message = status===413
      ? 'Máy chủ hoặc proxy từ chối tệp tải lên. Hãy đặt giới hạn nhận tệp ít nhất 21 MB để hỗ trợ tệp 20 MB.'
      : status>=500
        ? 'Máy chủ đang lỗi khi xử lý yêu cầu (HTTP '+status+').'
        : 'Máy chủ trả phản hồi không hợp lệ (HTTP '+status+').';
    throw Object.assign(new Error(message),{status});
  }
  let result;
  try { result = await response.json(); }
  catch { throw Object.assign(new Error('Phản hồi máy chủ bị lỗi, hãy thử lại.'),{status:response.status}); }
  if (!response.ok) throw Object.assign(new Error(result.error || 'Yêu cầu thất bại (HTTP '+response.status+').'),{status:response.status});
  return result;
}
function clearChatAttachment() {
  if (chatAttachmentUrl) URL.revokeObjectURL(chatAttachmentUrl);
  chatAttachmentUrl = '';
  chatAttachment = null;
  const input = document.querySelector('#chat-media-input');
  if (input) input.value = '';
  const preview = document.querySelector('#chat-attachment-preview');
  if (preview) { preview.hidden = true; preview.innerHTML = ''; }
}
function formatAudioDuration(seconds) {
  const total = Math.max(0,Math.floor(Number(seconds) || 0));
  return Math.floor(total/60)+':'+String(total%60).padStart(2,'0');
}
function setChatAttachment(attachment) {
  clearChatAttachment();
  chatAttachment = attachment;
  chatAttachmentUrl = URL.createObjectURL(attachment.blob);
  const preview = document.querySelector('#chat-attachment-preview');
  if (!preview) return;
  const content = attachment.kind === 'image'
    ? '<img src="'+chatAttachmentUrl+'" alt="Ảnh sắp gửi">'
    : '<audio controls src="'+chatAttachmentUrl+'"></audio><span>Tin nhắn thoại · '+formatAudioDuration(attachment.duration)+'</span>';
  preview.innerHTML = content+'<button type="button" data-action="clear-chat-attachment" aria-label="Bỏ tệp đính kèm">×</button>';
  preview.hidden = false;
}
function discardChatDraft() {
  if (voiceRecorder) {
    stopVoiceRecording(true);
  }
  clearChatAttachment();
}
function clearChatMediaCache() {
  chatMediaEpoch++;
  chatMediaObserver?.disconnect();
  chatMediaObserver = null;
  for (const url of chatMediaUrls.values()) URL.revokeObjectURL(url);
  chatMediaUrls.clear();
  chatMediaPending.clear();
}
function setChatMediaSource(element,url) {
  if (element.dataset.objectUrl===url) return;
  element.dataset.objectUrl = url;
  element.src = url;
  if (element instanceof HTMLAudioElement) element.load();
}
async function hydrateChatMedia(element) {
  if (element.dataset.loadingMedia==='true' && !chatMediaPending.has(element.dataset.mediaVersion)) return null;
  const version = element.dataset.mediaVersion;
  if (!version) return null;
  const cached = chatMediaUrls.get(version);
  if (cached) { setChatMediaSource(element,cached); return cached; }
  element.dataset.loadingMedia = 'true';
  let request = chatMediaPending.get(version);
  if (!request) {
    const epoch = chatMediaEpoch;
    request = fetch('/api/message-media/'+encodeURIComponent(version),{headers:{Authorization:'Bearer '+(token || '')}})
      .then(response => response.ok ? response.blob() : null)
      .then(blob => {
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        if (epoch !== chatMediaEpoch) { URL.revokeObjectURL(url); return null; }
        chatMediaUrls.set(version,url);
        while (chatMediaUrls.size>8) {
          const [oldVersion,oldUrl] = chatMediaUrls.entries().next().value;
          chatMediaUrls.delete(oldVersion);
          for (const media of main.querySelectorAll('[data-object-url]')) {
            if (media.dataset.objectUrl===oldUrl) { media.removeAttribute('src'); delete media.dataset.objectUrl; if (media instanceof HTMLAudioElement) media.load(); }
          }
          URL.revokeObjectURL(oldUrl);
        }
        return url;
      }).catch(() => null);
    chatMediaPending.set(version,request);
    void request.finally(() => { if (chatMediaPending.get(version)===request) chatMediaPending.delete(version); });
  }
  try {
    const url = await request;
    if (url && element.isConnected) setChatMediaSource(element,url);
    if (!url && element instanceof HTMLAudioElement) {
      const button = element.closest('.chat-audio-player')?.querySelector('.chat-audio-play');
      if (button) { button.disabled = false; button.textContent = '↻'; button.setAttribute('aria-label','Thử tải lại tin nhắn thoại'); }
    }
    return url;
  } finally { delete element.dataset.loadingMedia; }
}
function observeChatMedia() {
  const log = main.querySelector('.chatlog');
  if (!log) return;
  chatMediaObserver?.disconnect();
  const media = [...log.querySelectorAll('.chat-image[data-media-version], .chat-audio-player')];
  for (const image of log.querySelectorAll('.chat-image')) {
    if (image.dataset.scrollBound) continue;
    image.dataset.scrollBound = 'true';
    image.addEventListener('load',() => {
      if (chatStickToBottom && image.isConnected) log.scrollTop = log.scrollHeight;
    });
  }
  for (const audio of log.querySelectorAll('.chat-audio-source')) {
    if (audio.dataset.playerBound) continue;
    audio.dataset.playerBound = 'true';
    const player = audio.closest('.chat-audio-player');
    const button = player.querySelector('.chat-audio-play');
    const current = player.querySelector('.chat-audio-time');
    const total = player.querySelector('.chat-audio-length');
    audio.addEventListener('loadedmetadata',() => {
      button.disabled = false;
      button.setAttribute('aria-label','Phát tin nhắn thoại');
      if (Number.isFinite(audio.duration)) total.textContent = '/ '+formatAudioDuration(audio.duration);
    });
    audio.addEventListener('timeupdate',() => { current.textContent = formatAudioDuration(audio.currentTime); });
    audio.addEventListener('play',() => { delete audio.dataset.userPlayPending; button.disabled = false; button.textContent = 'Ⅱ'; button.setAttribute('aria-label','Tạm dừng tin nhắn thoại'); });
    audio.addEventListener('pause',() => { button.disabled = false; button.textContent = '▶'; button.setAttribute('aria-label','Phát tin nhắn thoại'); });
    audio.addEventListener('ended',() => { current.textContent = '0:00'; });
    audio.addEventListener('error',() => {
      delete audio.dataset.userPlayPending;
      button.disabled = false;
      button.textContent = '↻';
      button.setAttribute('aria-label','Không phát được. Thử tải lại tin nhắn thoại.');
    });
  }
  if ('IntersectionObserver' in window) {
    chatMediaObserver = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) {
        chatMediaObserver.unobserve(entry.target);
        hydrateChatMedia(entry.target.matches('.chat-audio-player') ? entry.target.querySelector('audio') : entry.target);
      }
    },{root:log,rootMargin:'120px'});
    media.forEach(element => chatMediaObserver.observe(element));
  } else media.slice(-5).forEach(hydrateChatMedia);
}
function toggleChatAudio(button) {
  const player = button.closest('.chat-audio-player');
  const audio = player?.querySelector('audio');
  if (!audio) return;
  if (!audio.paused) { audio.pause(); return; }
  for (const other of main.querySelectorAll('.chat-audio-source')) if (other!==audio) other.pause();
  audio.dataset.userPlayPending = 'true';
  button.disabled = true;
  button.textContent = '…';
  const play = async () => {
    try {
      if (!audio.src && !await hydrateChatMedia(audio)) throw new Error('Không tải được tệp âm thanh.');
      await audio.play();
    } catch (error) {
      delete audio.dataset.userPlayPending;
      button.disabled = false;
      button.textContent = '↻';
      inform(error.message || 'Không phát được tin nhắn thoại trên thiết bị này.');
    }
  };
  void play();
}
async function startVoiceRecording(button) {
  if (voiceRecorder) return;
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Thiết bị này chưa hỗ trợ ghi âm.');
  const recording = {state:'starting',button,chunks:[],bytes:0,startedAt:0,stream:null,media:null,context:null,source:null,analyser:null,mute:null,timer:null,frame:0,cancelled:false,tooLarge:false,finished:false};
  voiceRecorder = recording;
  try {
    recording.stream = await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
    if (voiceRecorder !== recording) { recording.stream.getTracks().forEach(track => track.stop()); return; }
    const types = ['audio/webm;codecs=opus','audio/webm','audio/mp4','audio/ogg;codecs=opus'];
    const mimeType = types.find(type => MediaRecorder.isTypeSupported?.(type));
    recording.media = mimeType ? new MediaRecorder(recording.stream,{mimeType}) : new MediaRecorder(recording.stream);
    recording.media.ondataavailable = event => {
      if (!event.data?.size || recording.finished) return;
      recording.chunks.push(event.data);
      recording.bytes += event.data.size;
      if (recording.bytes>audioRecordLimit && !recording.tooLarge) {
        recording.tooLarge = true;
        stopVoiceRecording(false);
      }
    };
    recording.media.onstop = () => finishVoiceRecording(recording);
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) {
      recording.context = new AudioContext();
      if (recording.context.state === 'suspended') await recording.context.resume();
      recording.source = recording.context.createMediaStreamSource(recording.stream);
      recording.analyser = recording.context.createAnalyser();
      recording.analyser.fftSize = 128;
      recording.mute = recording.context.createGain();
      recording.mute.gain.value = 0;
      recording.source.connect(recording.analyser);
      recording.analyser.connect(recording.mute);
      recording.mute.connect(recording.context.destination);
    }
    recording.startedAt = Date.now();
    recording.state = 'recording';
    button.classList.add('is-recording');
    button.innerHTML = '<span class="recording-time">● 0:00</span><span class="record-wave" aria-hidden="true">'+Array.from({length:14},()=>'<i></i>').join('')+'</span>';
    button.setAttribute('aria-label','Đang ghi âm. Thả để gửi.');
    recording.media.start(200);
    recording.timer = setInterval(() => {
      if (voiceRecorder !== recording || recording.state !== 'recording') return;
      const elapsed = formatAudioDuration((Date.now()-recording.startedAt)/1000);
      const time = button.querySelector('.recording-time');
      if (time) time.textContent = '● '+elapsed;
      button.setAttribute('aria-label','Đang ghi âm '+elapsed+'. Thả để gửi.');
    },100);
    if (recording.analyser) drawVoiceWave(recording);
    if (voiceReleaseRequested) stopVoiceRecording(false);
  } catch (error) {
    recording.stream?.getTracks().forEach(track => track.stop());
    if (recording.context && recording.context.state!=='closed') void recording.context.close().catch(()=>{});
    if (voiceRecorder === recording) voiceRecorder = null;
    resetVoiceButton(button);
    throw error;
  }
}
function drawVoiceWave(recording) {
  if (voiceRecorder !== recording || recording.state !== 'recording' || !recording.analyser) return;
  const values = new Uint8Array(recording.analyser.fftSize);
  recording.analyser.getByteTimeDomainData(values);
  const bars = recording.button.querySelectorAll('.record-wave i');
  const step = Math.max(1,Math.floor(values.length/bars.length));
  bars.forEach((bar,index) => {
    let energy = 0;
    for (let i=index*step;i<Math.min(values.length,(index+1)*step);i++) energy += Math.abs(values[i]-128);
    const height = Math.max(3,Math.min(22,3+Math.round(energy/step*.65)));
    bar.style.height = height+'px';
  });
  recording.frame = requestAnimationFrame(() => drawVoiceWave(recording));
}
function resetVoiceButton(button) {
  if (!button?.isConnected) return;
  button.classList.remove('is-recording','is-uploading');
  button.textContent = '🎙';
  button.setAttribute('aria-label','Nhấn giữ để ghi âm và thả để gửi');
  button.disabled = false;
}
function stopVoiceRecording(discard) {
  const recording = voiceRecorder;
  if (!recording) return;
  if (discard) recording.cancelled = true;
  if (recording.state === 'starting') { voiceReleaseRequested = true; return; }
  if (recording.state !== 'recording') return;
  recording.state = 'stopping';
  clearInterval(recording.timer);
  cancelAnimationFrame(recording.frame);
  try { recording.media.stop(); } catch { finishVoiceRecording(recording); }
}
function finishVoiceRecording(recording) {
  if (recording.finished) return;
  recording.finished = true;
  clearInterval(recording.timer);
  cancelAnimationFrame(recording.frame);
  recording.source?.disconnect();
  recording.analyser?.disconnect();
  recording.mute?.disconnect();
  recording.stream?.getTracks().forEach(track => track.stop());
  if (recording.context && recording.context.state!=='closed') void recording.context.close().catch(()=>{});
  if (voiceRecorder === recording) voiceRecorder = null;
  const duration = Math.max(1,Math.round((Date.now()-recording.startedAt)/1000));
  const button = recording.button;
  resetVoiceButton(button);
  if (recording.cancelled) return;
  if (recording.tooLarge || recording.bytes>audioRecordLimit) { inform('Tin nhắn ghi âm tối đa 20 MB.'); return; }
  const type = recording.media.mimeType || recording.chunks.find(chunk => chunk.type)?.type || 'audio/webm';
  const blob = new Blob(recording.chunks,{type});
  if (!blob.size) { inform('Không thu được âm thanh. Hãy kiểm tra quyền mic rồi thử lại.'); return; }
  void sendVoiceMessage(blob,duration,button,type.includes('mp4')?'tin-nhan-thoai.m4a':'tin-nhan-thoai.webm');
}
async function sendVoiceMessage(blob,duration,button,filename) {
  const recipient = peer;
  if (!recipient || !token) return;
  if (button?.isConnected) { button.disabled = true; button.classList.add('is-uploading'); button.textContent = '…'; }
  const payload = new FormData();
  payload.set('to',recipient);
  payload.set('body','');
  payload.set('duration',String(duration));
  payload.append('media',blob,filename);
  try {
    const response = await fetch('/api/message',{method:'POST',headers:{Authorization:'Bearer '+token},body:payload});
    await readApiResponse(response);
    void refresh();
  } catch (error) {
    if (peer===recipient) setChatAttachment({kind:'audio',blob,name:filename,duration});
    inform('Chưa gửi được tin nhắn thoại: '+error.message);
  } finally { resetVoiceButton(button); }
}
async function sendChatMessage(form) {
  const text = form.elements.namedItem('body').value.trim();
  if (!text && !chatAttachment) throw new Error('Nhập tin nhắn, chọn ảnh hoặc ghi âm.');
  const payload = new FormData();
  payload.set('to',peer);
  payload.set('body',text);
  if (chatAttachment?.kind === 'audio') payload.set('duration',String(chatAttachment.duration || 0));
  if (chatAttachment && chatAttachment.blob.size>20*1024*1024) throw new Error('Tệp gửi tin nhắn tối đa 20 MB.');
  if (chatAttachment) payload.append('media',chatAttachment.blob,chatAttachment.name || 'tin-nhan-thoai');
  const response = await fetch('/api/message',{method:'POST',headers:{Authorization:'Bearer '+(token || '')},body:payload});
  await readApiResponse(response);
  form.reset();
  clearChatAttachment();
}
async function actOnMessage(button,action) {
  const id = Number(button.dataset.id);
  if (!Number.isSafeInteger(id) || id<1) return;
  button.closest('.message-actions')?.removeAttribute('open');
  try {
    await api('message-action',{id,action});
    if (action==='recall' && state) {
      state.messages = state.messages.map(message => message.id===id
        ? {...message,body:'Tin nhắn đã thu hồi',recalledAt:Date.now(),media:null,mediaKind:null,mediaDuration:0}
        : message);
      update();
    }
    await refresh();
    await refresh();
    inform(action==='delete'?'Đã xóa tin nhắn ở phía bạn.':'Đã thu hồi tin nhắn.');
  } catch (error) { inform(error.message); }
}
function hideMessageNotice() {
  clearTimeout(messageNoticeTimer);
  messageNotice.hidden = true;
}
function updateMessageNotice(inbox) {
  const newest = inbox.reduce((id,thread) => Math.max(id,thread.latestIncoming),0);
  if (latestIncoming === undefined) latestIncoming = newest;
  if (nativeIncoming === undefined) nativeIncoming = newest;
  if (preferences.messageNotifications && newest > nativeIncoming && notificationPort && inbox.some(thread => thread.latestIncoming > nativeIncoming && thread.unread)) {
    const newestMessage = inbox.find(thread => thread.latestIncoming > nativeIncoming && thread.unread);
    notificationPort.postMessage(JSON.stringify({type:'new-message',id:newestMessage?.latestIncoming || newest,sound:preferences.messageSound,preview:preferences.messagePreview,senderName:person(newestMessage?.peer)?.name || 'Gặp',text:newestMessage?.body || 'Bạn có tin nhắn mới'}));
  }
  nativeIncoming = newest;
  if (!preferences.messageNotifications) { latestIncoming = newest; return; }
  if (!visible()) return;
  if (newest > latestIncoming) playNewMessageSound();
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
function profileSummary(profile,stats) {
  const count = key => stats ? formatCount(stats[key]) : '—';
  const metrics = '<div class="profile-stats">'+
    '<button data-action="followers" data-id="'+escape(profile.id)+'"><strong>'+count('followers')+'</strong><span>Người theo dõi</span></button>'+
    '<div title="Tổng lượt bày tỏ cảm xúc trên các bài đã đăng"><strong>'+count('likes')+'</strong><span>Lượt thích</span></div>'+
    '<button data-action="profile-posts"><strong>'+count('posts')+'</strong><span>Bài đăng</span></button></div>';
  const own = profile.id === state.me.id;
  const actions = own ? '' : '<div class="profile-actions"><button data-action="peer" data-id="'+escape(profile.id)+'">Nhắn tin</button></div>';
  const info = [profile.gender==='female'?'Nữ':profile.gender==='male'?'Nam':profile.gender==='other'?'Khác':'',birthDateLabel(profile.birthDate),profile.region || ''].filter(Boolean).join(' · ');
  const menu = own ? '' : '<button class="profile-menu-trigger" data-action="profile-menu" aria-label="Tùy chọn hồ sơ" title="Tùy chọn hồ sơ">•••</button>';
  const edit = own ? '<button class="profile-edit-trigger" data-action="edit-profile" aria-label="Chỉnh sửa hồ sơ" title="Chỉnh sửa hồ sơ">'+
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16.5V20h3.5L19 8.5 15.5 5 4 16.5z"></path><path d="m13.5 7 3.5 3.5"></path><path d="m17.5 6 1-1a1.4 1.4 0 0 1 2 0l.5.5a1.4 1.4 0 0 1 0 2l-1 1"></path></svg></button>' : '';
  return '<div class="profile-cover">'+(profile.cover?'<button type="button" class="profile-photo-cover" data-action="view-profile-photo" data-id="'+escape(profile.id)+'" data-kind="cover" aria-label="Xem ảnh bìa"><img alt="Ảnh bìa" src="'+photoUrl(profile,'cover')+'"></button>':'')+
    edit+menu+'</div><div class="profile-summary">'+(profile.avatar?'<button type="button" class="profile-photo-avatar" data-action="view-profile-photo" data-id="'+escape(profile.id)+'" data-kind="avatar" aria-label="Xem ảnh đại diện">'+avatar(profile.name,profile)+'</button>':avatar(profile.name,profile))+'<h2>'+escape(profile.name)+'</h2>'+
    (info?'<p class="profile-info">'+escape(info)+'</p>':'')+(profile.bio?'<p>'+escape(profile.bio)+'</p>':'')+metrics+actions+'</div>';
}
function updateProfilePhotoChoices() {
  const avatarThumb = document.querySelector('#profile-avatar-thumb');
  const coverThumb = document.querySelector('#profile-cover-thumb');
  if (!avatarThumb || !coverThumb) return;
  avatarThumb.innerHTML = avatar(state.me.name,state.me);
  coverThumb.innerHTML = state.me.cover ? '<img alt="" src="'+photoUrl(state.me,'cover')+'">' : '<span>Ảnh bìa mặc định</span>';
}
function emojiButtons() {
  return reactions.map(emoji => '<button type="button" data-action="emoji" aria-label="Chèn '+emoji+'">'+emoji+'</button>').join('');
}
function reactionSummary(post) {
  if (!post.likes && !post.comments) return '';
  const summary = post.likes ? '<div class="reaction-summary">'+
    '<button class="reaction-count" data-action="reactors" data-id="'+post.id+'" aria-label="Xem '+post.likes+' người bày tỏ cảm xúc">'+
    Object.keys(post.reactionCounts).sort((a,b) => post.reactionCounts[b]-post.reactionCounts[a]).slice(0,3)
      .map(kind => '<span aria-hidden="true">'+postReactions[kind][0]+'</span>').join('')+'</button>'+
    '<span class="reaction-names">'+post.reactorsPreview.map(user => '<button data-action="view-profile" data-id="'+escape(user.id)+'">'+escape(user.name)+'</button>').join(', ')+
    (post.likes>post.reactorsPreview.length?' <button data-action="reactors" data-id="'+post.id+'">và '+(post.likes-post.reactorsPreview.length)+' người khác</button>':'')+'</span></div>' : '<span></span>';
  return '<div class="row spread engagement">'+summary+
    (post.comments?'<button data-action="comments" data-id="'+post.id+'">'+post.comments+' bình luận</button>':'')+'</div>';
}
function postCard(post,detail = false) {
  const content = (post.body?'<p class="post-copy">'+escape(post.body)+'</p>':'')+
    (post.media?'<img class="post-media" src="/media/post/'+encodeURIComponent(post.media)+'" alt="Ảnh hoặc GIF của bài viết"'+(detail?'':' loading="lazy"')+'>':'');
  const preview = detail ? content : '<a class="post-open" data-action="open-post" data-id="'+post.id+'" href="/?post='+post.id+'">'+content+'</a>';
  const selected = postReactions[post.reaction];
  const picker = reactionPicker === post.id ? '<div class="reaction-picker" aria-label="Chọn cảm xúc">'+
    Object.entries(postReactions).map(([kind,[emoji,label]]) => '<button data-action="react" data-id="'+post.id+
      '" data-kind="'+kind+'" aria-label="'+label+'" title="'+label+'">'+emoji+'</button>').join('')+'</div>' : '';
  return '<article class="card post-card"><div class="row"><button class="profile-link" data-action="view-profile" data-id="'+escape(post.author)+'">'+
    avatar(post.name,person(post.author))+'<strong>'+escape(post.name)+'</strong>'+genderIcon(post.gender)+'</button><small class="post-meta" title="'+time(post.at)+'"><span>'+relativeTime(post.at)+'</span>'+
    (post.location?'<span class="post-location" title="Vị trí ước tính theo địa chỉ IP">· '+escape(post.location)+'</span>':'')+'</small></div>'+
    preview+reactionSummary(post)+'<div class="post-actions"><div class="reaction-action">'+picker+
    '<button class="post-action" data-action="like" data-id="'+post.id+'" data-liked="'+Boolean(selected)+'" aria-pressed="'+Boolean(selected)+'">'+
    '<span aria-hidden="true">'+(selected?selected[0]:'♡')+'</span> '+(selected?selected[1]:'Thích')+'</button>'+
    '<button class="reaction-toggle" data-action="reaction-picker" data-id="'+post.id+'" aria-label="Chọn cảm xúc" aria-expanded="'+(reactionPicker===post.id)+'">⌄</button></div>'+
    '<button class="post-action" data-action="comments" data-id="'+post.id+'"><i class="nav-icon icon-chat" aria-hidden="true"></i> Bình luận</button>'+
    '<button class="post-action" data-action="share" data-id="'+post.id+'"><span aria-hidden="true">↗</span> Chia sẻ</button></div></article>';
}
function patch(selector,html) {
  const node = main.querySelector(selector);
  if (!node || node.dataset.previous === html) return;
  const nearBottom = selector==='.chatlog' ? chatStickToBottom || node.scrollHeight-node.scrollTop-node.clientHeight < 50 : node.scrollHeight-node.scrollTop-node.clientHeight < 50;
  node.innerHTML = html;
  node.dataset.previous = html;
  if (nearBottom) {
    if (selector==='.chatlog') chatStickToBottom = true;
    node.scrollTop = node.scrollHeight;
    requestAnimationFrame(() => { if (node.isConnected && (selector!=='.chatlog' || chatStickToBottom)) node.scrollTop = node.scrollHeight; });
  }
}
function render() {
  reactionPicker = null;
  if (attachmentUrl) {
    URL.revokeObjectURL(attachmentUrl);
    attachmentUrl = null;
  }
  if (!state) {
    document.querySelector('#identity').hidden = true;
    settingsTrigger.hidden = true;
    nav.hidden = true;
    main.dataset.screen = 'join';
    main.innerHTML = '<section class="hero welcome"><img src="/welcome.webp" alt="Nhóm bạn đang trò chuyện và cười"><div class="welcome-copy"><h1>Gặp bạn mới</h1><p>Tạo hồ sơ để nhắn tin, gọi thoại và chia sẻ bài viết.</p></div></section><form data-form="join" class="card"><label>Tên hiển thị<input name="name" maxlength="40" required autocomplete="nickname"></label><button class="primary">Tham gia</button></form>';
    return;
  }
  settingsTrigger.hidden = false;
  preferences = {...preferences,...state.settings};
  soundsEnabled = preferences.messageSound;
  nav.hidden = false;
  main.dataset.screen = page;
  const inConversation = page === 'chat' && Boolean(person(peer));
  main.classList.toggle('in-conversation',inConversation);
  document.body.classList.toggle('conversation-open',inConversation);
  document.querySelector('.shell').classList.toggle('conversation-open',inConversation);
  for (const button of nav.querySelectorAll('button')) {
    if (button.dataset.page === (page === 'post' ? postReturn?.page || 'feed' : page)) button.setAttribute('aria-current','page');
    else button.removeAttribute('aria-current');
  }
  if (page === 'feed') {
    main.innerHTML = '<form data-form="post" class="card composer"><div class="row composer-label">'+avatar(state.me.name,state.me)+'<label for="post-body">Chia sẻ với mọi người</label></div>'+
      '<textarea id="post-body" name="body" maxlength="1000" placeholder="Bạn đang nghĩ gì?"></textarea><div id="attachment-preview" hidden><img alt="Ảnh hoặc GIF đã chọn"><button type="button" data-action="remove-attachment" aria-label="Bỏ ảnh">×</button></div>'+
      '<div id="emoji-panel" class="emoji-panel" hidden>'+emojiButtons()+'</div><div class="row spread composer-actions"><div class="row"><label class="attachment-control">Ảnh / GIF<input name="media" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/vnd.microsoft.icon,image/x-icon,.ico"></label>'+
      '<button type="button" class="emoji-toggle" data-action="toggle-emoji" aria-controls="emoji-panel" aria-expanded="false" aria-label="Biểu tượng cảm xúc">☺</button></div><button class="primary" type="submit">Đăng bài</button></div></form><section id="posts" aria-label="Bài viết"></section>';
  } else if (page === 'post') {
    main.innerHTML = '<div class="row post-header"><button data-action="back-post" aria-label="Quay lại">‹</button><h1>Bài đăng</h1></div>'+
      '<section id="post-detail" aria-label="Bài viết"></section><section id="comments" class="card" hidden><h2>Bình luận</h2><div id="comment-list"></div>'+
      '<form data-form="comment"><div id="reply-context"></div><label>Viết bình luận<input name="body" maxlength="500" required></label><button type="submit" class="primary">Gửi bình luận</button></form></section>';
  } else if (page === 'chat') {
    const selected = person(peer);
    main.innerHTML = '<div class="messenger"><section class="inbox-panel"><h1>Tin nhắn</h1><div class="people" aria-label="Chọn người để nhắn"></div></section>'+
      (selected ? '<section class="conversation"><div class="row spread conversation-header"><div class="row"><button class="back-button" data-action="back-inbox" aria-label="Về hộp thư">‹</button><button class="profile-link" id="conversation-profile" data-action="view-profile"></button></div><div class="conversation-actions"><button class="call-button" data-action="dial" aria-label="Gọi thoại" title="Gọi thoại"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 11.2 19a19.4 19.4 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .7 2.9a2 2 0 0 1-.5 2.1L8 8.9a16 16 0 0 0 6 6l1.2-1.3a2 2 0 0 1 2.1-.5c.9.3 1.9.6 2.9.7a2 2 0 0 1 1.8 2.1z"/></svg></button><button class="conversation-menu-trigger" data-action="conversation-menu" aria-label="Tùy chọn hội thoại">•••</button></div></div><div class="chatlog" role="log" aria-label="Hội thoại"></div><p id="typing-status" class="typing-status" role="status"></p><div id="emoji-panel" class="emoji-panel" hidden>'+emojiButtons()+'</div><div class="chat-composer-dock"><div id="chat-attachment-preview" class="chat-attachment-preview" hidden></div><form data-form="message" class="row chat-form"><button type="button" class="emoji-toggle" data-action="toggle-emoji" aria-controls="emoji-panel" aria-expanded="false" aria-label="Biểu tượng cảm xúc">☺</button><button type="button" class="chat-tool" data-action="choose-chat-image" aria-label="Gửi ảnh" title="Gửi ảnh">▧</button><input id="chat-media-input" type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden><button type="button" class="chat-tool record-button" data-action="record-audio" aria-label="Nhấn giữ để ghi âm và thả để gửi" title="Nhấn giữ để ghi âm, thả để gửi">🎙</button><input name="body" aria-label="Tin nhắn" placeholder="Viết tin nhắn…" maxlength="2000"><button class="primary">Gửi</button></form></div></section>' : '<section class="conversation-placeholder empty-state"><span aria-hidden="true">◌</span><p>Chọn một người để bắt đầu trò chuyện.</p></section>')+'</div>';
  } else if (page === 'nearby') {
    main.innerHTML = '<h1>Quanh đây</h1><section class="card" id="nearby"></section>';
    void loadNearby();
  } else {
    const profile = currentProfile();
    const own = profile.id === state.me.id;
    main.innerHTML = '<h1>'+(own?'Cá nhân':'Hồ sơ')+'</h1><section class="card profile-card"></section>'+
      '<section class="profile-wall" aria-label="Bài viết đã đăng"><h2>Bài viết đã đăng</h2><div id="wall"></div></section>';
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
    patch('#posts',state.posts.map(post => postCard(post)).join('') || '<div class="empty-state"><span aria-hidden="true">◈</span><h2>Chưa có bài viết</h2><p>Chia sẻ bài đầu tiên để bắt đầu.</p></div>');
  }
  if (page === 'post') {
    const detail = state.detailId === openPost ? state.shared :
      [...state.posts,...state.wall].find(post => post.id === openPost);
    patch('#post-detail',detail ? postCard(detail,true) :
      '<p class="muted">'+(state.detailId === openPost?'Không tìm thấy bài viết.':'Đang tải bài viết…')+'</p>');
    main.querySelector('#comments').hidden = !detail;
  }
  if (page === 'profile') {
    const profile = currentProfile();
    const current = state.wallProfile === profile.id;
    patch('.profile-card',profileSummary(profile,current ? state.profileStats : null));
    const wall = current ? state.wall : [];
    patch('#wall',wall.map(post => postCard(post)).join('') || '<p class="muted">Chưa có bài viết.</p>');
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
      patch('#conversation-profile',avatar(selected.name,selected)+'<span><strong>'+escape(selected.name)+'</strong>'+activityText(selected)+'</span>');
    }
    patch('#typing-status',state.typing ? 'Đang soạn tin…' : '');
    const timeline = [
      ...state.messages.map(message => ({type:'message',at:message.at,value:message})),
      ...(state.calls || []).map(entry => ({type:'call',at:entry.startedAt,value:entry}))
    ].sort((a,b)=>a.at-b.at);
    const chatLogHtml = timeline.map(item => {
      if (item.type === 'call') return callLogMarkup(item.value);
      const message = item.value;
      const mine = message.sender === state.me.id;
      const recalled = Boolean(message.recalledAt);
      const attachment = recalled ? '' : message.mediaKind === 'image' ? '<img class="chat-image" data-media-version="'+escape(message.media)+'" alt="Ảnh trong tin nhắn" loading="lazy">' :
        message.mediaKind === 'audio' ? '<div class="chat-audio-player"><button type="button" class="chat-audio-play" data-action="play-audio" aria-label="Phát tin nhắn thoại">▶</button><span class="chat-audio-label">Tin nhắn thoại</span><span class="chat-audio-time">0:00</span><span class="chat-audio-length">/ '+formatAudioDuration(message.mediaDuration)+'</span><audio class="chat-audio-source" preload="metadata" data-media-version="'+escape(message.media)+'"></audio></div>' : '';
      const messageText = recalled ? 'Tin nhắn đã thu hồi' : message.media ? (message.body==='Đã gửi ảnh' || message.body==='Tin nhắn thoại' ? '' : escape(message.body)) : escape(message.body);
      const recallAction = mine && !recalled && message.receipt!=='seen' ? '<button type="button" data-action="recall-message" data-id="'+message.id+'">Thu hồi</button>' : '';
      const actions = recalled ? '' : '<details class="message-actions"><summary aria-label="Tùy chọn tin nhắn">⋮</summary><div class="message-action-menu"><button type="button" data-action="delete-message" data-id="'+message.id+'">Xóa bên tôi</button>'+recallAction+'</div></details>';
      return '<div class="bubble '+(mine?'mine ':'')+(recalled?'recalled':'')+'" title="'+time(message.at)+'">'+messageText+attachment+actions+
        (mine && !recalled?'<small class="receipt">'+(receipts[message.receipt] || receipts.sent)+'</small>':'')+'</div>';
    }).join('') || '<p class="muted">Chưa có tin nhắn hoặc cuộc gọi.</p>';
    const chatLog = main.querySelector('.chatlog');
    const menuIsOpen = Boolean(chatLog?.querySelector('.message-actions[open]'));
    if (!menuIsOpen && (!chatLog || ![...chatLog.querySelectorAll('.chat-audio-source')].some(audio => !audio.paused || audio.dataset.userPlayPending==='true'))) patch('.chatlog',chatLogHtml);
    observeChatMedia();
  }
}
async function refresh() {
  if (!token) return;
  if (!visible() && !call && window.GapCallAudio?.hasNotificationSession?.()) return;
  if (poll) return poll.catch(() => {});
  poll = (async () => {
    cursor = Math.max(cursor,Number(window.GapCallAudio?.getSignalCursor?.() || 0));
    const selected = peer;
    const wallProfile = page === 'profile' && state ? currentProfile().id : '';
    const detailId = page === 'post' ? openPost : null;
    const query = new URLSearchParams({peer:selected,after:cursor,active:visible()?'1':'0'});
    if (wallProfile) query.set('profile',wallProfile);
    if (detailId) query.set('post',detailId);
    const next = await api('state?'+query);
    next.wallProfile = wallProfile;
    next.detailId = detailId;
    const first = !state;
    if (peer !== selected) {
      next.messages = state?.messages || [];
      next.typing = false;
    }
    state = next;
    preferences = {...preferences,...next.settings};
    soundsEnabled = preferences.messageSound;
    if (!preferences.callSound) { stopIncomingCallSound(); stopCallTone(); }
    for (const input of settingsDialog.querySelectorAll('[data-setting]')) input.checked = Boolean(preferences[input.dataset.setting]);
    if (first) render();
    else update();
    updateCallWaitTone();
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
    if (openPost && page === 'post') await loadComments(openPost).catch(() => {});
    for (const signal of next.signals) {
      cursor = signal.id;
      try { await receive(signal); }
      catch (error) {
        if (call) await hangUp();
        inform(error.message);
      }
    }
    const queuedCall = window.GapCallAudio?.consumePendingCall?.();
    if (queuedCall) {
      try { await receive(JSON.parse(queuedCall)); }
      catch (error) { inform(error.message); }
    }
    window.GapCallAudio?.setNotificationSession?.(token,cursor,nativeIncoming || 0,visible(),preferences.callSound,preferences.messageSound,preferences.messageNotifications,preferences.messagePreview);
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
  callPanel.classList.toggle('call-screen',Boolean(call));
  if (!active) return;
  const name = escape(person(active.peer)?.name || 'Bạn mới');
  if (call) {
    const muted = call.stream?.getAudioTracks()[0]?.enabled === false;
    const speaker = Boolean(call.speakerOn);
    const elapsed = call.connectedAt ? Math.floor((Date.now()-call.connectedAt)/1000) : 0;
    const duration = String(Math.floor(elapsed/60)).padStart(2,'0')+':'+String(elapsed%60).padStart(2,'0');
    callPanel.innerHTML = '<div class="call-screen-content">'+avatar(person(call.peer)?.name || 'Bạn mới')+
      '<h1>'+name+'</h1><p class="call-status">'+escape(call.status || 'Đang kết nối…')+'</p>'+
      '<p class="call-duration">'+(call.connectedAt?duration:'')+'</p><div class="call-screen-actions">'+
      '<button class="call-control '+(muted?'is-muted':'')+'" data-action="mute" aria-label="'+(muted?'Bật mic':'Tắt mic')+'" title="'+(muted?'Bật mic':'Tắt mic')+'">'+
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Z"/><path d="M19 11a7 7 0 0 1-14 0M12 18v4m-4 0h8"/>'+
      (muted?'<path d="m4 4 16 16"/>':'')+'</svg><span>'+(muted?'Mic tắt':'Mic bật')+'</span></button>'+
      '<button class="call-control '+(speaker?'':'is-muted')+'" data-action="speaker" aria-label="'+(speaker?'Tắt loa ngoài':'Bật loa ngoài')+'" title="'+(speaker?'Tắt loa ngoài':'Bật loa ngoài')+'">'+
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4Z"/><path d="M17 9a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12"/></svg><span>'+(speaker?'Loa ngoài':'Loa thoại')+'</span></button>'+
      '<button class="call-control hang-control" data-action="hang" aria-label="Kết thúc cuộc gọi" title="Kết thúc cuộc gọi">'+
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 15.5c5.5-4.5 12.5-4.5 18 0l-2.3 4a1.5 1.5 0 0 1-2 .6l-2.2-1.2a1.5 1.5 0 0 1-.8-1.3v-1.1a14 14 0 0 0-3.4 0v1.1a1.5 1.5 0 0 1-.8 1.3l-2.2 1.2a1.5 1.5 0 0 1-2-.6z"/></svg><span>Kết thúc</span></button></div></div>';
    return;
  }
  callPanel.innerHTML = avatar(person(active.peer)?.name || 'Bạn mới')+'<h2>'+name+'</h2><p>'+escape(active.status || 'Cuộc gọi đến')+'</p><div class="call-actions"><button class="primary" data-action="answer">Nghe máy</button><button data-action="hang">Từ chối</button></div>';
}
async function hangUp(notify = true) {
  const current = call || pending;
  if (!current) return;
  const rejecting = Boolean(pending && current === pending);
  window.GapCallAudio?.setCallAudio(false,false,false);
  notificationPort?.postMessage('call-ended');
  stopIncomingCallSound();
  playCallTone('ended');
  call = pending = null;
  clearInterval(callClock);
  callClock = null;
  clearTimeout(current.timer);
  current.pc?.close();
  current.stream?.getTracks().forEach(track => track.stop());
  remote.srcObject = null;
  remote.controls = false;
  showCall();
  if (notify && (current.offer || current.offerRequest)) {
    await Promise.resolve(current.offerRequest).catch(() => {});
    await signal(current,rejecting?'reject':'end').catch(() => {});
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
  stopIncomingCallSound();
  stopCallTone();
  pending = null;
  clearTimeout(target.timer);
  call = target;
  target.outgoing = !answering;
  target.speakerOn = false;
  window.GapCallAudio?.setCallAudio(true,false,false);
  target.status = 'Đang mở mic…';
  target.timer = setTimeout(() => { if (call === target) { void hangUp(); inform('Không thiết lập được cuộc gọi trong thời gian chờ.'); } },45000);
  showCall();
  try {
    const stream = await openMicrophone(target);
    if (!stream) return;
    if (call !== target) { stream.getTracks().forEach(track => track.stop()); return; }
    target.stream = stream;
    window.GapCallAudio?.setCallAudio(true,target.speakerOn,false);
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
        target.connectedAt = Date.now();
        window.GapCallAudio?.setCallAudio(true,target.speakerOn,true);
        stopCallTone();
        clearTimeout(target.timer);
        target.status = 'Đang gọi';
        showCall();
        clearInterval(callClock);
        callClock = setInterval(() => { if (call === target) showCall(); },1000);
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
    if (!answering) target.offerSent = true;
    if (call === target && pc.connectionState !== 'connected') {
      if (answering) { target.status = 'Đang kết nối…'; showCall(); }
      else updateCallWaitTone();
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
    if (active) {
      if (active.id===callId && active.peer===row.sender) return;
      return signal({peer:row.sender,id:callId},'end');
    }
    if (notificationPort && !visible()) {
      notificationPort.postMessage(JSON.stringify({type:'incoming-call',sound:preferences.callSound,caller:person(row.sender)?.name || 'Người dùng Gặp',peer:row.sender,callId,row}));
    } else playIncomingCallSound();
    const target = {id:callId,peer:row.sender,offer:data,candidates:earlyCandidates.get(key) || []};
    earlyCandidates.delete(key);
    pending = target;
    target.timer = setTimeout(() => { if (pending === target) void hangUp(); },45000);
    if (callIntentId === callId && (!callIntentPeer || callIntentPeer===row.sender) && callIntentAction === 'answer') {
      callIntentAction = '';
      return begin(target,true);
    }
    if (callIntentId === callId && (!callIntentPeer || callIntentPeer===row.sender) && callIntentAction === 'decline') {
      callIntentAction = '';
      return hangUp();
    }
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
  if (kind === 'reject') { notificationPort?.postMessage('call-ended'); await hangUp(false); return inform('Người nhận đã từ chối cuộc gọi.'); }
  if (kind === 'end') { notificationPort?.postMessage('call-ended'); await hangUp(false); return inform('Đầu bên kia đã kết thúc cuộc gọi.'); }
  if (kind === 'answer' && active.pc) return applyDescription(active,data);
  if (kind === 'candidate') {
    if (active.pc?.remoteDescription) await active.pc.addIceCandidate(data);
    else active.candidates.push(data);
  }
}
async function loadComments(id) {
  const result = await api('comments?id='+id);
  if (openPost !== id || page !== 'post') return;
  const replies = new Map();
  for (const comment of result.comments) {
    if (comment.thread !== null) {
      if (!replies.has(comment.thread)) replies.set(comment.thread,[]);
      replies.get(comment.thread).push(comment);
    }
  }
  const threads = result.comments.filter(comment => !comment.thread).map(comment =>
    '<div class="comment-thread">'+commentCard(comment)+
    (replies.has(comment.id)?'<div class="comment-replies">'+replies.get(comment.id).map(commentCard).join('')+'</div>':'')+'</div>');
  patch('#comment-list',threads.join('') || '<p class="muted">Chưa có bình luận.</p>');
}
function commentCard(comment) {
  return '<article class="comment"><button class="comment-author" data-action="view-profile" data-id="'+escape(comment.author)+'">'+escape(comment.name)+'</button> <small>'+time(comment.at)+'</small><p>'+
    (comment.replyName?'<span class="reply-name">@'+escape(comment.replyName)+'</span> ':'')+escape(comment.body)+'</p>'+
    '<button data-action="reply" data-id="'+comment.id+'" data-name="'+escape(comment.name)+'">Trả lời</button></article>';
}
async function fetchReactors(list) {
  const params = new URLSearchParams({id:list.id,kind:list.kind,after:list.next || ''});
  const more = reactorsDialog.querySelector('[data-action="more-reactors"]');
  more.disabled = true;
  try {
    const result = await api('reactions?'+params);
    if (reactorsPage !== list) return;
    list.people.push(...result.people);
    list.next = result.next;
    reactorsDialog.querySelector('#reaction-people').innerHTML = list.people.map(user => {
      const [icon,label] = postReactions[user.kind];
      return '<li><button class="profile-link" data-action="view-profile" data-id="'+escape(user.id)+'">'+
        avatar(user.name,user)+'<strong>'+escape(user.name)+'</strong></button><span title="'+label+'">'+icon+' <small>'+label+'</small></span></li>';
    }).join('') || '<li>Chưa có lượt bày tỏ cảm xúc.</li>';
    more.hidden = !result.next;
  } finally {
    if (reactorsPage === list) more.disabled = false;
  }
}
async function openReactors(id,kind = '') {
  const list = {id,kind,people:[],next:null};
  reactorsPage = list;
  if (!reactorsDialog.open) reactorsDialog.showModal();
  reactorsDialog.querySelector('#reaction-people').innerHTML = '<li>Đang tải…</li>';
  reactorsDialog.querySelector('[data-action="more-reactors"]').hidden = true;
  reactorFilter.innerHTML = '<option value="">Tất cả</option>'+Object.entries(postReactions)
    .map(([key,[icon,label]]) => '<option value="'+key+'">'+icon+' '+label+'</option>').join('');
  reactorFilter.value = kind;
  await fetchReactors(list);
}
reactorFilter.addEventListener('change',async () => {
  if (!reactorsPage) return;
  try { await openReactors(reactorsPage.id,reactorFilter.value); }
  catch (error) { inform(error.message); }
});
function setReply(id,name) {
  replyTo = id || null;
  patch('#reply-context',replyTo ?
    '<div class="row spread reply-context"><span>Trả lời <strong>'+escape(name)+'</strong></span><button type="button" data-action="cancel-reply" aria-label="Hủy trả lời">×</button></div>' : '');
  if (replyTo) main.querySelector('[data-form="comment"] input').focus();
}
function openPostPage(id) {
  if (!Number.isSafeInteger(id) || id<1) return;
  if (page === 'post' && openPost === id) {
    main.querySelector('[data-form="comment"] input').focus();
    return;
  }
  postReturn = {page,profilePeer};
  history.pushState({gapPost:true},'','/?post='+id);
  enterPost(id);
}
function enterPost(id) {
  openPost = id;
  replyTo = null;
  page = 'post';
  if (state) render();
  window.scrollTo(0,0);
  void refresh();
}
function clearPostRoute() {
  if (page === 'post') history.replaceState(null,'','/');
  openPost = null;
  replyTo = null;
  postReturn = null;
}
function returnFromPost() {
  page = postReturn?.page || 'feed';
  profilePeer = postReturn?.profilePeer || '';
  openPost = null;
  replyTo = null;
  postReturn = null;
  render();
  void refresh();
}
window.addEventListener('popstate',() => {
  const id = postFromUrl();
  if (id && (page !== 'post' || id !== openPost)) enterPost(id);
  else if (!id && page === 'post') returnFromPost();
});
function updateAttachment(file) {
  if (attachmentUrl) URL.revokeObjectURL(attachmentUrl);
  attachmentUrl = file ? URL.createObjectURL(file) : null;
  const preview = main.querySelector('#attachment-preview');
  if (!preview) return;
  const image = preview.querySelector('img');
  preview.hidden = !file;
  if (attachmentUrl) image.src = attachmentUrl;
  else image.removeAttribute('src');
}
async function publishPost(form) {
  const data = new FormData(form);
  const file = data.get('media');
  if (!file?.size) data.delete('media');
  const response = await fetch('/api/post',{method:'POST',headers:{Authorization:'Bearer '+token},body:data});
  if (response.status === 413) throw new Error('Tệp quá lớn đối với máy chủ. Hãy thử một ảnh hoặc GIF nhỏ hơn.');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
}
async function sharePost(id) {
  const url = new URL('/',location.origin);
  url.searchParams.set('post',id);
  if (navigator.share) {
    try { await navigator.share({title:'Gặp — Giao lưu và kết bạn',url:url.href}); return; }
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
function releasePhotoSource() {
  if (photoSource?.close) photoSource.close();
  photoSource = null;
  if (photoPreviewUrl) URL.revokeObjectURL(photoPreviewUrl);
  photoPreviewUrl = '';
  photoCropImage.removeAttribute('src');
  photoCropImage.hidden = true;
  photoCropEmpty.hidden = false;
}
function photoCropGeometry() {
  if (!photoSource || !photoKind) return null;
  const ratio = photoKind === 'avatar' ? 1 : 3;
  const width = Math.min(photoSource.width,photoSource.height*ratio);
  const height = width/ratio;
  const zoom = Math.max(1,Math.min(3,photoAlignment.zoom));
  const cropWidth = width/zoom, cropHeight = height/zoom;
  return {
    cropWidth,cropHeight,
    x:(photoSource.width-cropWidth)*photoAlignment.x,
    y:(photoSource.height-cropHeight)*photoAlignment.y
  };
}
function renderPhotoCropPreview() {
  if (!photoSource || !photoCropImage.naturalWidth) return;
  const geometry = photoCropGeometry();
  const width = photoCropViewport.getBoundingClientRect().width;
  if (!geometry || !width) return;
  const scale = width/geometry.cropWidth;
  photoCropImage.style.width = (photoSource.width*scale)+'px';
  photoCropImage.style.height = (photoSource.height*scale)+'px';
  photoCropImage.style.left = (-geometry.x*scale)+'px';
  photoCropImage.style.top = (-geometry.y*scale)+'px';
}
const clamp01 = value => Math.max(0,Math.min(1,value));
function startPhotoPinch() {
  const points = [...photoPointers.values()];
  if (points.length < 2 || !photoSource) return;
  const [a,b] = points;
  const rect = photoCropViewport.getBoundingClientRect();
  const centerX = (a.x+b.x)/2, centerY = (a.y+b.y)/2;
  const geometry = photoCropGeometry();
  photoPinchStart = {
    distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)), zoom:photoAlignment.zoom, rect,
    centerX,centerY,
    focalX:geometry.x+(centerX-rect.left)*geometry.cropWidth/rect.width,
    focalY:geometry.y+(centerY-rect.top)*geometry.cropHeight/rect.height
  };
}
function movePhotoPinch() {
  if (!photoPinchStart || photoPointers.size < 2 || !photoSource) return;
  const [a,b] = [...photoPointers.values()];
  const centerX = (a.x+b.x)/2, centerY = (a.y+b.y)/2;
  const ratio = Math.hypot(a.x-b.x,a.y-b.y)/photoPinchStart.distance;
  photoAlignment.zoom = Math.max(1,Math.min(3,photoPinchStart.zoom*ratio));
  const geometry = photoCropGeometry();
  const {rect,focalX,focalY} = photoPinchStart;
  const originX = focalX-(centerX-rect.left)*geometry.cropWidth/rect.width;
  const originY = focalY-(centerY-rect.top)*geometry.cropHeight/rect.height;
  photoAlignment.x = geometry.cropWidth >= photoSource.width ? .5 : clamp01(originX/(photoSource.width-geometry.cropWidth));
  photoAlignment.y = geometry.cropHeight >= photoSource.height ? .5 : clamp01(originY/(photoSource.height-geometry.cropHeight));
  renderPhotoCropPreview();
}
photoCropViewport.addEventListener('pointerdown',event => {
  event.preventDefault();
  photoCropViewport.setPointerCapture(event.pointerId);
  photoPointers.set(event.pointerId,{x:event.clientX,y:event.clientY,lastX:event.clientX,lastY:event.clientY,startX:event.clientX,startY:event.clientY});
  if (photoPointers.size === 1) {
    photoGestureMoved = false;
    photoGestureMulti = false;
    photoPinchStart = null;
  } else {
    photoGestureMoved = true;
    photoGestureMulti = true;
    startPhotoPinch();
  }
});
photoCropViewport.addEventListener('pointermove',event => {
  const point = photoPointers.get(event.pointerId);
  if (!point) return;
  event.preventDefault();
  point.x = event.clientX;
  point.y = event.clientY;
  if (Math.hypot(point.x-point.startX,point.y-point.startY)>5) photoGestureMoved = true;
  if (photoPointers.size >= 2) {
    movePhotoPinch();
  } else if (photoSource) {
    const geometry = photoCropGeometry();
    const rect = photoCropViewport.getBoundingClientRect();
    const scale = rect.width/geometry.cropWidth;
    const deltaX = point.x-point.lastX, deltaY = point.y-point.lastY;
    const availableX = photoSource.width-geometry.cropWidth;
    const availableY = photoSource.height-geometry.cropHeight;
    if (availableX>0) photoAlignment.x = clamp01(photoAlignment.x-deltaX/(scale*availableX));
    if (availableY>0) photoAlignment.y = clamp01(photoAlignment.y-deltaY/(scale*availableY));
    renderPhotoCropPreview();
  }
  point.lastX = point.x;
  point.lastY = point.y;
});
function finishPhotoPointer(event,cancelled=false) {
  const point = photoPointers.get(event.pointerId);
  if (!point) return;
  photoPointers.delete(event.pointerId);
  if (photoPointers.size === 1) {
    const remaining = photoPointers.values().next().value;
    remaining.lastX = remaining.x;
    remaining.lastY = remaining.y;
    photoPinchStart = null;
  }
  if (photoPointers.size) return;
  if (!cancelled && !photoGestureMoved && !photoGestureMulti) {
    const now = Date.now();
    if (photoLastTap && now-photoLastTap.time<450 && Math.hypot(event.clientX-photoLastTap.x,event.clientY-photoLastTap.y)<42) {
      photoLastTap = null;
      photoEditorUpload.click();
    } else photoLastTap = {time:now,x:event.clientX,y:event.clientY};
  } else photoLastTap = null;
  photoPinchStart = null;
}
photoCropViewport.addEventListener('pointerup',event => finishPhotoPointer(event));
photoCropViewport.addEventListener('pointercancel',event => finishPhotoPointer(event,true));
photoCropViewport.addEventListener('keydown',event => {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    photoEditorUpload.click();
  }
});
function setPhotoSource(bitmap,blob) {
  releasePhotoSource();
  photoSource = bitmap;
  photoPreviewUrl = URL.createObjectURL(blob);
  photoCropImage.alt = photoKind === 'avatar' ? 'Xem trước ảnh đại diện đã cắt' : 'Xem trước ảnh bìa đã cắt';
  photoCropImage.src = photoPreviewUrl;
  photoCropImage.hidden = false;
  photoCropEmpty.hidden = true;
  photoEditorForm.querySelector('button.primary').disabled = false;
  photoCropViewport.setAttribute('aria-label','Chạm đúp để tải ảnh lên, kéo để căn vị trí, vuốt hai ngón để thu phóng');
  requestAnimationFrame(renderPhotoCropPreview);
}
async function openPhotoEditor(kind) {
  if (kind !== 'avatar' && kind !== 'cover') return;
  photoKind = kind;
  photoEditorTitle.textContent = kind === 'avatar' ? 'Chỉnh ảnh đại diện' : 'Chỉnh ảnh bìa';
  photoAlignment = {x:.5,y:.5,zoom:1};
  photoCropViewport.dataset.kind = kind;
  photoLastTap = null;
  photoEditorUpload.value = '';
  photoEditorForm.querySelector('button.primary').disabled = true;
  photoCropEmpty.textContent = 'Chọn ảnh để bắt đầu chỉnh.';
  releasePhotoSource();
  const request = ++photoLoad;
  photoEditorDialog.showModal();
  const profile = state.me;
  if (!profile[kind]) return;
  photoCropEmpty.textContent = 'Đang tải ảnh…';
  try {
    const response = await fetch(photoUrl(profile,kind));
    if (!response.ok) throw new Error('Không tải được ảnh hiện tại.');
    const blob = await response.blob();
    const bitmap = await createImageBitmap(blob);
    if (request !== photoLoad || !photoEditorDialog.open) {
      bitmap.close();
      return;
    }
    setPhotoSource(bitmap,blob);
  } catch (error) {
    if (request === photoLoad) {
      photoCropEmpty.textContent = 'Không tải được ảnh hiện tại. Bạn có thể chọn ảnh khác.';
      inform(error.message);
    }
  }
}
async function loadPhotoFile(input) {
  const file = input.files[0];
  if (!file) return;
  if (file.size > 20*1024*1024) throw new Error('Ảnh tải lên được tối đa 20 MB.');
  const request = ++photoLoad;
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('Không mở được ảnh. Hãy chọn ảnh JPG, PNG hoặc WebP.'); }
  if (request !== photoLoad || !photoEditorDialog.open) {
    bitmap.close();
    return;
  }
  photoAlignment = {x:.5,y:.5,zoom:1};
  setPhotoSource(bitmap,file);
}
photoCropImage.addEventListener('load',renderPhotoCropPreview);
photoEditorDialog.addEventListener('close',() => {
  photoLoad++;
  releasePhotoSource();
  photoKind = '';
});
window.addEventListener('resize',renderPhotoCropPreview);
document.addEventListener('change',async event => {
  const input = event.target;
  if (input.id === 'sound-enabled') {
    soundsEnabled = input.checked;
    localStorage.setItem('gap-sounds',soundsEnabled?'on':'off');
    return prepareSound();
  }
  if (input.matches('[data-setting]')) {
    const field = input.dataset.setting;
    const previous = preferences[field];
    preferences[field] = input.checked;
    soundsEnabled = preferences.messageSound;
    if (field === 'messageSound') localStorage.setItem('gap-sounds',soundsEnabled?'on':'off');
    try {
      const result = await api('settings',preferences);
      preferences = {...preferences,...result.settings};
      state.settings = {...preferences};
      prepareSound();
    } catch (error) {
      preferences[field] = previous;
      input.checked = previous;
      soundsEnabled = preferences.messageSound;
      if (field === 'messageSound') localStorage.setItem('gap-sounds',soundsEnabled?'on':'off');
      inform(error.message);
    }
    return;
  }
  if (!input.matches('input[type=file]')) return;
  if (input.id === 'photo-editor-upload') {
    input.disabled = true;
    try { await loadPhotoFile(input); }
    catch (error) { inform(error.message); }
    finally { input.disabled = false; input.value = ''; }
    return;
  }
  if (input.id === 'chat-media-input') {
    const file = input.files[0];
    if (!file) return;
    if (file.size>audioRecordLimit) { input.value = ''; inform('Ảnh gửi trong tin nhắn tối đa 20 MB.'); return; }
    if (!new Set(['image/jpeg','image/png','image/webp','image/gif']).has(file.type)) { input.value = ''; inform('Chọn ảnh JPG, PNG, WebP hoặc GIF.'); return; }
    setChatAttachment({kind:'image',blob:file,name:file.name});
    return;
  }
  if (input.name === 'media') {
    if (input.files[0]?.size > 20*1024*1024) {
      input.value = '';
      inform('Ảnh, icon hoặc GIF được tối đa 20 MB.');
    }
    updateAttachment(input.files[0]);
    return;
  }
});
function showProfile(id = '') {
  if (id && !person(id)) return;
  if (page==='chat') { clearChatMediaCache(); discardChatDraft(); }
  if (reactorsDialog.open) reactorsDialog.close();
  if (followersDialog.open) followersDialog.close();
  profilePeer = id === state.me.id ? '' : id;
  clearPostRoute();
  page = 'profile';
  render();
  void refresh();
}
async function fetchFollowers(list) {
  const params = new URLSearchParams({profile:list.profile,after:list.next || ''});
  const more = followersDialog.querySelector('[data-action="more-followers"]');
  more.disabled = true;
  try {
    const result = await api('followers?'+params);
    if (followersPage !== list) return;
    list.people.push(...result.people);
    list.next = result.next;
    followersDialog.querySelector('#follower-people').innerHTML = list.people.map(user =>
      '<li><button class="profile-link" data-action="view-profile" data-id="'+escape(user.id)+'">'+
      avatar(user.name,user)+'<strong>'+escape(user.name)+'</strong></button></li>'
    ).join('') || '<li>Chưa có người theo dõi.</li>';
    more.hidden = !result.next;
  } finally {
    if (followersPage === list) more.disabled = false;
  }
}
async function openFollowers(profile) {
  const list = {profile,people:[],next:null};
  followersPage = list;
  if (!followersDialog.open) followersDialog.showModal();
  followersDialog.querySelector('#follower-people').innerHTML = '<li>Đang tải…</li>';
  followersDialog.querySelector('[data-action="more-followers"]').hidden = true;
  await fetchFollowers(list);
}
function showRelationshipMenu(target,source) {
  if (!target || target===state.me.id) return;
  relationshipDialog.dataset.profile = target;
  relationshipDialog.dataset.source = source;
  const relation = source==='chat' ? state.peerBlocks : state.relationship;
  const options = source==='chat' ? [
    ['blockMessages','Chặn tin nhắn'],['blockCalls','Chặn cuộc gọi']
  ] : [
    ['friend','Kết bạn'],['follow','Theo dõi'],['blockAccount','Chặn tài khoản']
  ];
  relationshipActions.innerHTML = options.map(([key,label]) => {
    const active = key==='blockAccount' ? Boolean(relation?.blockMessages && relation?.blockCalls) : Boolean(relation?.[key]);
    const activeText = key==='friend'?'Đã kết bạn':key==='follow'?'Đang theo dõi':'Đang chặn';
    return '<button class="relationship-option" data-action="relationship-toggle" data-kind="'+key+'">'+
      '<span>'+label+'</span><strong>'+(active?activeText:(key.startsWith('block')?'Đang tắt':'Thêm'))+'</strong></button>';
  }).join('');
  if (!relationshipDialog.open) relationshipDialog.showModal();
}
async function changeRelationship(button) {
  const target = relationshipDialog.dataset.profile;
  const kind = button.dataset.kind;
  const source = relationshipDialog.dataset.source;
  const relation = source==='chat' ? state.peerBlocks : state.relationship;
  button.disabled = true;
  if (kind==='friend') await api('relationship',{profile:target,action:'friend',enabled:!relation?.friend});
  else if (kind==='follow') await api('follow',{profile:target,following:!relation?.following});
  else if (kind==='blockAccount') {
    const enable = !(relation?.blockMessages || relation?.blockCalls);
    await api('relationship',{profile:target,action:'blockMessages',enabled:enable});
    await api('relationship',{profile:target,action:'blockCalls',enabled:enable});
  } else await api('relationship',{profile:target,action:kind,enabled:!relation?.[kind]});
  await refresh();
  showRelationshipMenu(target,source);
}
async function changeFollow(button) {
  button.disabled = true;
  const profile = button.dataset.id;
  const result = await api('follow',{profile,following:button.dataset.following === 'false'});
  if (poll) await poll.catch(() => {});
  if (page === 'profile' && currentProfile().id === profile && state.wallProfile === profile) {
    state.profileStats = result.stats;
    update();
  }
  await refresh();
}
function openConversation(id) {
  if (!person(id) || id === state.me.id) return;
  if (messageNotice.querySelector('[data-action="open-notice"]').dataset.id === id) hideMessageNotice();
  if (page === 'chat' && peer === id) return;
  clearChatMediaCache();
  discardChatDraft();
  peer = id;
  chatStickToBottom = true;
  lastTyping = 0;
  state.typing = false;
  clearPostRoute();
  page = 'chat';
  markedRead = 0;
  state.messages = [];
  render();
  void refresh();
}
main.addEventListener('scroll',event => {
  if (event.target.matches?.('.chatlog')) {
    const log = event.target;
    chatStickToBottom = log.scrollHeight-log.scrollTop-log.clientHeight < 60;
  }
},true);
main.addEventListener('toggle',event => {
  const details = event.target.closest?.('.message-actions');
  if (!details || !details.open) return;
  const log = details.closest('.chatlog');
  const menu = details.querySelector('.message-action-menu');
  if (!log || !menu) return;
  const room = log.getBoundingClientRect();
  const anchor = details.getBoundingClientRect();
  details.classList.toggle('open-up',anchor.bottom+menu.scrollHeight>room.bottom-8);
},true);
main.addEventListener('toggle',event => {
  const details = event.target.closest?.('.message-actions');
  if (details && !details.open) void refresh();
},true);
nav.addEventListener('click',event => {
  const next = event.target.closest('[data-page]')?.dataset.page;
  if (next === 'profile') {
    if (page !== 'profile' || profilePeer) showProfile();
  } else if (next === 'chat' && page === 'chat' && peer) closeConversation();
  else if (next && next !== page) { clearChatMediaCache(); discardChatDraft(); clearPostRoute(); page = next; render(); void refresh(); }
});
function closeConversation() {
  clearChatMediaCache();
  discardChatDraft();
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
      case 'open-settings':
        if (state && !settingsDialog.open) {
          for (const input of settingsDialog.querySelectorAll('[data-setting]')) input.checked = Boolean(preferences[input.dataset.setting]);
          settingsDialog.showModal();
        }
        break;
      case 'choose-chat-image': main.querySelector('#chat-media-input')?.click(); break;
      case 'play-audio': toggleChatAudio(button); break;
      case 'delete-message': await actOnMessage(button,'delete'); break;
      case 'recall-message': await actOnMessage(button,'recall'); break;
      case 'clear-chat-attachment': clearChatAttachment(); break;
      case 'my-profile': if (page !== 'profile' || profilePeer) showProfile(); break;
      case 'view-profile': showProfile(button.dataset.id); break;
      case 'view-profile-photo': {
        const profile = person(button.dataset.id);
        if (!profile?.[button.dataset.kind]) break;
        profilePhotoLarge.src = photoUrl(profile,button.dataset.kind);
        profilePhotoDialog.showModal();
        break;
      }
      case 'close-profile-photo': profilePhotoDialog.close(); break;
      case 'follow': await changeFollow(button); break;
      case 'profile-menu': showRelationshipMenu(currentProfile().id,'profile'); break;
      case 'conversation-menu': showRelationshipMenu(peer,'chat'); break;
      case 'relationship-toggle': await changeRelationship(button); break;
      case 'followers': await openFollowers(button.dataset.id); break;
      case 'more-followers': if (followersPage?.next) await fetchFollowers(followersPage); break;
      case 'edit-profile':
        if (page === 'profile' && currentProfile().id === state.me.id && !profileEditorDialog.open) {
          profileEditorForm.elements.namedItem('name').value = state.me.name;
          profileEditorForm.elements.namedItem('bio').value = state.me.bio;
          profileEditorForm.elements.namedItem('gender').value = state.me.gender || '';
          profileEditorForm.elements.namedItem('birthDate').value = state.me.birthDate || '';
          updateProfilePhotoChoices();
          profileEditorDialog.showModal();
        }
        break;
      case 'edit-profile-photo': await openPhotoEditor(button.dataset.kind); break;
      case 'profile-posts': main.querySelector('.profile-wall')?.scrollIntoView({block:'start'}); break;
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
        const input = main.querySelector('.chat-form input[name="body"], #post-body');
        const emoji = button.textContent;
        if (input.value.length - (input.selectionEnd-input.selectionStart) + emoji.length <= input.maxLength) {
          input.setRangeText(emoji,input.selectionStart,input.selectionEnd,'end');
        }
        input.focus();
        input.dispatchEvent(new Event('input',{bubbles:true}));
        break;
      }
      case 'remove-attachment':
        main.querySelector('input[name="media"]').value = '';
        updateAttachment();
        break;
      case 'open-post':
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openPostPage(Number(button.dataset.id));
        break;
      case 'share': await sharePost(Number(button.dataset.id)); break;
      case 'reactors': await openReactors(Number(button.dataset.id)); break;
      case 'more-reactors': if (reactorsPage?.next) await fetchReactors(reactorsPage); break;
      case 'reaction-picker': {
        const id = Number(button.dataset.id);
        reactionPicker = reactionPicker === id ? null : id;
        update();
        break;
      }
      case 'nearby-on': await setNearby(true); break;
      case 'nearby-off': await setNearby(false); break;
      case 'comments': openPostPage(Number(button.dataset.id)); break;
      case 'back-post':
        if (history.state?.gapPost) history.back();
        else { history.replaceState(null,'','/'); returnFromPost(); }
        break;
      case 'reply': setReply(Number(button.dataset.id),button.dataset.name); break;
      case 'cancel-reply': setReply(); break;
      case 'like':
      case 'react':
        button.disabled = true;
        reactionPicker = null;
        await api('like',{id:Number(button.dataset.id),reaction:button.dataset.kind || (button.dataset.liked === 'false'?'like':null)});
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
      case 'speaker': {
        if (!call) break;
        call.speakerOn = !call.speakerOn;
        window.GapCallAudio?.setCallAudio(true,call.speakerOn,Boolean(call.connectedAt));
        showCall();
        break;
      }
    }
  } catch (error) { inform(error.message); }
  finally { if (button instanceof HTMLButtonElement) button.disabled = false; }
});
main.addEventListener('submit',async event => {
  event.preventDefault();
  const form = event.target;
  const action = form.dataset.form;
  const input = Object.fromEntries(new FormData(form));
  const button = form.querySelector('button.primary');
  if (button.disabled) return;
  button.disabled = true;
  try {
    if (action === 'join') {
      ({token} = await api('join',input));
      localStorage.setItem('gap-token',token);
    } else if (action === 'post') {
      await publishPost(form);
      form.reset();
      if (form.isConnected) updateAttachment();
    } else {
      if (action === 'comment') {
        input.id = openPost;
        if (replyTo) input.replyTo = replyTo;
      }
      if (action === 'message') await sendChatMessage(form);
      else await api(action,input);
      if (action !== 'profile' && action !== 'message') form.reset();
      if (action === 'comment' && form.isConnected) setReply();
    }
    await refresh();
    if (action === 'profile' && page === 'profile') { render(); inform('Đã lưu hồ sơ.'); }
  } catch (error) { inform(error.message); }
  finally { button.disabled = false; }
});
profileEditorForm.addEventListener('submit',async event => {
  event.preventDefault();
  const button = profileEditorForm.querySelector('button.primary');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await api('profile',Object.fromEntries(new FormData(profileEditorForm)));
    profileEditorDialog.close();
    await refresh();
    inform('Đã lưu hồ sơ.');
  } catch (error) { inform(error.message); }
  finally { button.disabled = false; }
});
photoEditorForm.addEventListener('submit',async event => {
  event.preventDefault();
  const button = photoEditorForm.querySelector('button.primary');
  const geometry = photoCropGeometry();
  if (!geometry || button.disabled) return;
  button.disabled = true;
  const edge = photoKind === 'avatar' ? 512 : 1400;
  const width = edge;
  const height = photoKind === 'avatar' ? edge : Math.round(edge/3);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const drawing = canvas.getContext('2d',{alpha:false});
    drawing.fillStyle = '#fff';
    drawing.fillRect(0,0,width,height);
    drawing.drawImage(photoSource,geometry.x,geometry.y,geometry.cropWidth,geometry.cropHeight,0,0,width,height);
    const kind = photoKind;
    const maxBytes = kind === 'avatar' ? 512*1024 : 1024*1024;
    let body;
    for (const quality of [.82,.74,.66,.58]) {
      body = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',quality));
      if (body && body.size <= maxBytes) break;
    }
    if (!body || body.size > maxBytes) throw new Error('Ảnh vẫn quá lớn sau khi cắt. Hãy giảm thu phóng hoặc chọn ảnh khác.');
    const response = await fetch('/api/profile-photo?kind='+kind,{
      method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'image/jpeg'},body
    });
    if (response.status === 413) throw new Error('Ảnh quá lớn. Hãy chọn ảnh nhỏ hơn.');
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    state.me = result.me;
    state.people = state.people.map(user => user.id===result.me.id ? {...user,...result.me} : user);
    updateProfilePhotoChoices();
    update();
    photoEditorDialog.close();
    inform(kind === 'avatar' ? 'Đã cập nhật ảnh đại diện.' : 'Đã cập nhật ảnh bìa.');
  } catch (error) {
    inform(error.message);
  } finally { button.disabled = !photoSource; }
});
main.addEventListener('input',event => {
  if (!event.target.matches('.chat-form input[name="body"]') || !peer) return;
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
main.addEventListener('pointerdown',event => {
  const button = event.target.closest('[data-action="record-audio"]');
  if (!button || button.disabled || voicePointerId !== null) return;
  event.preventDefault();
  voicePointerId = event.pointerId;
  voiceReleaseRequested = false;
  try { button.setPointerCapture(event.pointerId); } catch { }
  void startVoiceRecording(button).catch(error => inform(error.message));
});
main.addEventListener('pointerup',event => {
  if (voicePointerId !== event.pointerId) return;
  event.preventDefault();
  voicePointerId = null;
  if (voiceRecorder?.state === 'starting') voiceReleaseRequested = true;
  else stopVoiceRecording(false);
});
main.addEventListener('pointercancel',event => {
  if (voicePointerId !== event.pointerId) return;
  voicePointerId = null;
  stopVoiceRecording(true);
});
main.addEventListener('contextmenu',event => {
  if (event.target.closest('[data-action="record-audio"]')) event.preventDefault();
});
if (token) void refresh();
else render();
document.addEventListener('visibilitychange',() => { if (visible()) void refresh(); });
setInterval(refresh,1200);
