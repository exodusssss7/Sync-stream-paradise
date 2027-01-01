const socket = io();

// DOM Elements - Landing
const landingDiv = document.getElementById('landing');
const partyDiv = document.getElementById('party');
const nicknameInput = document.getElementById('nickname');
const createBtn = document.getElementById('createBtn');
const joinRoomIdInput = document.getElementById('joinRoomId');
const joinBtn = document.getElementById('joinBtn');
const errorMsg = document.getElementById('errorMsg');

// DOM Elements - Party
const displayRoomId = document.getElementById('displayRoomId');
const leaveBtn = document.getElementById('leaveBtn');
const chatBox = document.getElementById('chatBox');
const chatInput = document.getElementById('chatInput');
const sendBtn = document.getElementById('sendBtn');

// DOM Elements - Video
const adminControls = document.getElementById('adminControls');
const playerContainer = document.getElementById('playerContainer');
const videoWrapper = document.getElementById('videoWrapper');
const waitingMessage = document.getElementById('waitingMessage');
const videoUpload = document.getElementById('videoUpload');
const uploadBtn = document.getElementById('uploadBtn');
const uploadStatus = document.getElementById('uploadStatus');
const videoUrlInput = document.getElementById('videoUrlInput');
const loadUrlBtn = document.getElementById('loadUrlBtn');
const progressContainer = document.getElementById('progressContainer');
const uploadProgress = document.getElementById('uploadProgress');
const uploadPercent = document.getElementById('uploadPercent');
const syncPlayer = document.getElementById('syncPlayer');
const chatOverlay = document.getElementById('chatOverlay');
const fullscreenBtn = document.getElementById('fullscreenBtn');
const themeToggle = document.getElementById('themeToggle');
const exitFsBtn = document.getElementById('exitFsBtn');
const fsChatInput = document.getElementById('fsChatInput');
const fsSendBtn = document.getElementById('fsSendBtn');
const reactionBar = document.getElementById('reactionBar');
const fsReactionBar = document.getElementById('fsReactionBar');
const reactionLayer = document.getElementById('reactionLayer');
const ccImportBtn = document.getElementById('ccImportBtn');
const ccToggleBtn = document.getElementById('ccToggleBtn');
const ccClearBtn = document.getElementById('ccClearBtn');
const subtitleUpload = document.getElementById('subtitleUpload');
const fsCcBtn = document.getElementById('fsCcBtn');
const subtitleDelay = document.getElementById('subtitleDelay');
const ccDelayDown = document.getElementById('ccDelayDown');
const ccDelayUp = document.getElementById('ccDelayUp');
const ccDelayReset = document.getElementById('ccDelayReset');
const ccDelayValue = document.getElementById('ccDelayValue');
const nextVideoDock = document.getElementById('nextVideoDock');
const nextVideoToggle = document.getElementById('nextVideoToggle');
const nextVideoToggleLabel = document.getElementById('nextVideoToggleLabel');
const nextVideoPanel = document.getElementById('nextVideoPanel');
const nextVideoUrlRow = document.getElementById('nextVideoUrlRow');
const nextVideoUrlInput = document.getElementById('nextVideoUrlInput');
const nextVideoLoadBtn = document.getElementById('nextVideoLoadBtn');
const nextVideoUpload = document.getElementById('nextVideoUpload');
const nextVideoUploadBtn = document.getElementById('nextVideoUploadBtn');
const nextVideoProgressRow = document.getElementById('nextVideoProgressRow');
const nextVideoProgress = document.getElementById('nextVideoProgress');
const nextVideoPercent = document.getElementById('nextVideoPercent');
const nextVideoStatus = document.getElementById('nextVideoStatus');
const nextVideoQueueWrap = document.getElementById('nextVideoQueueWrap');
const nextVideoQueue = document.getElementById('nextVideoQueue');

// State
let currentRoomId = null;
let isUserAdmin = false;
let myNickname = '';
let myUserId = null;

// --- Session Logic ---
function getOrCreateUserId() {
    let id = localStorage.getItem('syncstream_userId');
    if (!id) {
        id = 'user_' + Math.random().toString(36).substring(2, 10);
        localStorage.setItem('syncstream_userId', id);
    }
    return id;
}

myUserId = getOrCreateUserId();

// --- Theme Toggle ---
themeToggle.addEventListener('click', () => {
    document.body.classList.toggle('dark-mode');
    if (document.body.classList.contains('dark-mode')) {
        themeToggle.textContent = '☀️ Light Mode';
    } else {
        themeToggle.textContent = '🌙 Dark Mode';
    }
});

// --- Navigation & Setup ---

function generateRoomId() {
    return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function showPartyUI(roomId, isAdmin, roomData = {}) {
    localStorage.setItem('syncstream_lastRoomId', roomId);
    localStorage.setItem('syncstream_nickname', myNickname);
    currentRoomId = roomId;
    isUserAdmin = isAdmin;

    landingDiv.classList.add('hidden');
    partyDiv.classList.remove('hidden');

    displayRoomId.textContent = roomId;

    setupVideoUI(roomData);
    renderSubtitleControls();
}

// --- Video & Sync Logic ---

let ignoreSyncEvent = false;
let syncInterval = null;
let isVideoUIInitialized = false;

function setupVideoUI(roomData) {
    if (!isVideoUIInitialized) {
        if (isUserAdmin) {
            // Admin controls events
            syncPlayer.addEventListener('play', () => {
                hideNextVideoPanel(); // they are watching something again
                if(!ignoreSyncEvent) emitSync('playing');
            });

            syncPlayer.addEventListener('pause', () => {
                if(!ignoreSyncEvent) emitSync('paused');
            });
            syncPlayer.addEventListener('seeked', () => {
                if(!ignoreSyncEvent) emitSync(syncPlayer.paused ? 'paused' : 'playing');
            });

            // Periodic sync to keep everyone perfectly aligned and help late-joiners
            syncInterval = setInterval(() => {
                if (!syncPlayer.paused && !ignoreSyncEvent) {
                    emitSync('playing');
                }
            }, 3000); // Send sync every 3 seconds

        } else {
            // Normal user
            syncPlayer.controls = false; // Disable default controls
            syncPlayer.style.pointerEvents = 'none'; // Prevent clicking to pause
        }
        // The film is over: the next one comes in from here, in this room.
        // A viewer's copy can stop a fraction before the true end, because the
        // room sync pauses it there, so "paused at the end" counts as finished too.
        syncPlayer.addEventListener('ended', () => {
            if (currentRoomId) socket.emit('videoEnded');
        });
        syncPlayer.addEventListener('ended', maybeShowNextVideoPanelAtEnd);
        syncPlayer.addEventListener('pause', maybeShowNextVideoPanelAtEnd);

        // Everyone in the room gets the next-video button once there is a video
        // to follow up (temporary: see VIEWERS_CAN_UPLOAD)
        if (roomData && roomData.queue) setRoomQueue(roomData.queue);

        isVideoUIInitialized = true;
    }

    // Always check for existing video state when setting up (e.g., reconnecting)
    if (isUserAdmin) {
        // If the admin is returning and a video was already uploaded, load it immediately
        if (roomData.hasVideo) {
            loadVideo(roomData.videoTime, roomData.videoStatus, roomData.videoUrl);
        } else {
            adminControls.classList.remove('hidden');
            waitingMessage.classList.add('hidden');
        }
    } else {
        if (roomData.hasVideo) {
            loadVideo(roomData.videoTime, roomData.videoStatus, roomData.videoUrl);
        }
    }

    // Subtitles the host already shared with the room
    if (roomData && roomData.subtitles && roomData.subtitles.vtt) {
        applySubtitles(roomData.subtitles.vtt, roomData.subtitles.name, roomData.subtitles.offset);
    }
}

function emitSync(status) {
    socket.emit('syncVideo', {
        time: syncPlayer.currentTime,
        status: status
    });
}

function loadVideo(startTime = 0, initialStatus = 'paused', externalUrl = null) {
    adminControls.classList.add('hidden');
    waitingMessage.classList.add('hidden');
    playerContainer.classList.remove('hidden');

    // The video changed: the previous film's cues and their delay never carry over,
    // and the end-of-video panel has done its job.
    clearSubtitles();
    hideNextVideoPanel();
    showNextVideoDock();
    if (nextVideoStatus) nextVideoStatus.textContent = '';

    if (externalUrl) {
        syncPlayer.src = externalUrl;
    } else {
        // Local upload fallback via server
        syncPlayer.src = `/video/${currentRoomId}?t=${Date.now()}`;
    }
    syncPlayer.load(); // explicitly tell it to load the new source

    syncPlayer.onloadedmetadata = () => {
        syncPlayer.currentTime = startTime;
        if (initialStatus === 'playing') {
            syncPlayer.play().catch(e => console.log("Autoplay prevented:", e));
        }
    };

    syncPlayer.onerror = (e) => {
        console.error("Video error:", syncPlayer.error);
        appendMessage('System', 'Failed to load video. It might be processing or unsupported.');
    };
}


// Helper function to convert cloud drive share links to direct raw streaming URLs
function convertToDirectStreamUrl(url) {
    try {
        const parsedUrl = new URL(url);

        // Handle Google Drive
        // Expected format: https://drive.google.com/file/d/FILE_ID/view?usp=sharing
        if (parsedUrl.hostname.includes('drive.google.com')) {
            const match = url.match(/\/d\/([a-zA-Z0-9_-]+)/);
            if (match && match[1]) {
                // Return the direct download/stream link format for Google Drive
                return `https://drive.google.com/uc?export=download&id=${match[1]}`;
            }
        }

        // Handle Dropbox
        // Expected format: https://www.dropbox.com/s/xyz123/video.mp4?dl=0
        if (parsedUrl.hostname.includes('dropbox.com')) {
            // Replace ?dl=0 with ?raw=1 to force direct streaming instead of the web UI
            const newUrl = new URL(url);
            newUrl.searchParams.delete('dl');
            newUrl.searchParams.set('raw', '1');
            return newUrl.toString();
        }

        // Return original URL if it doesn't match known patterns
        return url;
    } catch (e) {
        console.error("URL parsing error:", e);
        return url;
    }
}

// Put a pasted URL in the room and on the admin's own player. Shared by the
// first-video controls and the end-of-video panel, so both do exactly the same.
function loadVideoFromUrl(rawUrl) {
    let url = (rawUrl || '').trim();
    if (!url) {
        alert("Please enter a valid video URL");
        return;
    }

    // Convert the URL to a direct streaming link if it's from GDrive or Dropbox
    url = convertToDirectStreamUrl(url);

    // The server decides whether this plays now or waits its turn in the queue
    socket.emit('setVideoUrl', { url: url }, (res) => {
        if (!res || !res.success) {
            appendMessage('System', (res && res.error) || 'That link could not be added.');
            return;
        }
        if (res.queued) {
            appendMessage('System', 'Link added to the queue (position ' + res.position + ').');
            return;
        }
        loadVideo(0, 'paused', url);
        appendMessage('System', 'External video loaded successfully!');
    });
}

loadUrlBtn.addEventListener('click', () => {
    loadVideoFromUrl(videoUrlInput.value);
});

// Send a video file to the room. The file goes up in pieces, each retried on
// its own, so one dropped connection no longer loses a whole film and no single
// request has to outlive the server's 5-minute limit.
// ui: { button, progressWrap, bar, percent, status }
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const UPLOAD_CHUNK_TRIES = 4;

function postJson(url, body) {
    return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    }).then(async (res) => {
        let data = null;
        try { data = await res.json(); } catch (e) {}
        return { status: res.status, ok: res.ok, data: data || {} };
    });
}

// One piece, with its own upload progress so the bar moves smoothly.
function putChunk(url, blob, onProgress) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', url, true);
        xhr.setRequestHeader('Content-Type', 'application/octet-stream');
        xhr.upload.addEventListener('progress', (e) => {
            if (e.lengthComputable && onProgress) onProgress(e.loaded, e.total);
        });
        xhr.addEventListener('load', () => {
            let data = null;
            try { data = JSON.parse(xhr.responseText); } catch (e) {}
            resolve({ status: xhr.status, ok: xhr.status >= 200 && xhr.status < 300, data: data || {} });
        });
        xhr.addEventListener('error', () => reject(new Error('network lost')));
        xhr.addEventListener('timeout', () => reject(new Error('timed out')));
        xhr.send(blob);
    });
}

async function uploadVideoFile(file, ui) {
    ui.button.disabled = true;
    ui.progressWrap.classList.remove('hidden');
    ui.bar.value = 0;
    ui.percent.textContent = '0%';
    ui.status.textContent = 'Preparing upload...';

    const fail = (message) => {
        ui.status.textContent = message;
        ui.button.disabled = false;
    };

    try {
        const init = await postJson(`/upload/${currentRoomId}/init`, {
            userId: myUserId,
            name: file.name,
            size: file.size
        });
        if (!init.ok || !init.data.uploadId) {
            return fail('Upload failed: ' + (init.data.error || ('server returned ' + init.status)));
        }

        const uploadId = init.data.uploadId;
        const total = Math.max(1, Math.ceil(file.size / UPLOAD_CHUNK_BYTES));

        for (let index = 0; index < total; index++) {
            const start = index * UPLOAD_CHUNK_BYTES;
            const end = Math.min(start + UPLOAD_CHUNK_BYTES, file.size);
            const blob = file.slice(start, end);
            const before = start;

            let sent = false;
            let lastError = '';

            for (let attempt = 1; attempt <= UPLOAD_CHUNK_TRIES && !sent; attempt++) {
                ui.status.textContent = total > 1
                    ? `Uploading... piece ${index + 1} of ${total}`
                    : 'Uploading...';

                try {
                    const res = await putChunk(
                        `/upload/${currentRoomId}/chunk?uploadId=${encodeURIComponent(uploadId)}&index=${index}`,
                        blob,
                        (loaded) => {
                            const percent = Math.round(((before + Math.min(loaded, blob.size)) / file.size) * 100);
                            ui.bar.value = percent;
                            ui.percent.textContent = percent + '%';
                        }
                    );
                    if (res.ok) { sent = true; break; }
                    lastError = res.data.error || ('server returned ' + res.status);
                    // A refusal will not change on a retry
                    if (res.status === 403 || res.status === 404 || res.status === 413) break;
                } catch (err) {
                    lastError = err && err.message ? err.message : 'network lost';
                }

                if (attempt < UPLOAD_CHUNK_TRIES) {
                    await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
                }
            }

            if (!sent) {
                return fail(`Upload failed at piece ${index + 1} of ${total}: ${lastError}`);
            }

            const percent = Math.round((end / file.size) * 100);
            ui.bar.value = percent;
            ui.percent.textContent = percent + '%';
        }

        ui.status.textContent = 'Finishing...';
        const done = await postJson(`/upload/${currentRoomId}/complete`, { uploadId: uploadId, userId: myUserId });
        if (!done.ok || !done.data.success) {
            return fail('Upload failed: ' + (done.data.error || ('server returned ' + done.status)));
        }

        ui.progressWrap.classList.add('hidden');
        ui.button.disabled = false;

        if (done.data.queued) {
            ui.status.textContent = 'Added to the queue. It plays when this video ends.';
        } else {
            ui.status.textContent = 'Upload complete.';
            loadVideo();
        }
    } catch (err) {
        console.error('Upload failed:', err);
        fail('Upload failed: ' + (err && err.message ? err.message : 'unexpected error'));
    }
}

// Handle video upload (Admin only)
uploadBtn.addEventListener('click', async () => {
    const file = videoUpload.files[0];
    if (!file) {
        uploadStatus.textContent = 'Please select a file first.';
        return;
    }

    uploadVideoFile(file, {
        button: uploadBtn,
        progressWrap: progressContainer,
        bar: uploadProgress,
        percent: uploadPercent,
        status: uploadStatus
    });
});

// --- Next video ---
// Lives under the player, never on it. A small button while you watch, and it
// opens into the panel. Everyone in the room gets it; the link row is the
// host's alone. A video added while one is playing waits in the queue.
// TEMPORARY (asked 2026-01-01): viewers may bring a video in too, by file upload
// only. Set this to false and only the admin ever gets the panel.
const VIEWERS_CAN_UPLOAD = true;

let roomQueue = [];
let nextVideoOpen = false;

function canUseNextVideo() {
    return isUserAdmin || VIEWERS_CAN_UPLOAD;
}

function showNextVideoDock() {
    if (!nextVideoDock) return;
    nextVideoDock.classList.toggle('hidden', !canUseNextVideo());
    // The host keeps both ways in; a viewer only ever gets the file picker
    if (nextVideoUrlRow) nextVideoUrlRow.classList.toggle('hidden', !isUserAdmin);
}

function setNextVideoOpen(open) {
    if (!nextVideoPanel || !nextVideoToggle) return;
    nextVideoOpen = !!open;
    nextVideoPanel.classList.toggle('collapsed', !nextVideoOpen);
    nextVideoToggle.setAttribute('aria-expanded', String(nextVideoOpen));
    nextVideoToggle.classList.toggle('active', nextVideoOpen);
}

function showNextVideoPanel() {
    if (!canUseNextVideo()) return;
    showNextVideoDock();
    if (nextVideoUrlRow) nextVideoUrlRow.classList.toggle('hidden', !isUserAdmin);
    setNextVideoOpen(true);
}

function hideNextVideoPanel() {
    setNextVideoOpen(false);
}

function shortLabel(text) {
    const clean = String(text || '').replace(/^https?:\/\//, '');
    return clean.length > 42 ? clean.slice(0, 39) + '...' : clean;
}

function renderQueue() {
    if (!nextVideoQueue || !nextVideoQueueWrap) return;

    nextVideoQueueWrap.classList.toggle('hidden', roomQueue.length === 0);
    nextVideoQueue.innerHTML = '';

    roomQueue.forEach((item, index) => {
        const row = document.createElement('li');
        row.className = 'next-video-queue-item';

        const label = document.createElement('span');
        label.className = 'next-video-queue-name';
        label.textContent = item.kind === 'url' ? 'Link: ' + shortLabel(item.name) : shortLabel(item.name);
        label.title = item.name || '';
        row.appendChild(label);

        if (item.byName) {
            const who = document.createElement('span');
            who.className = 'next-video-queue-by';
            who.textContent = item.byName;
            row.appendChild(who);
        }

        if (isUserAdmin) {
            // Only the item at the front is the one that would play next
            if (index === 0) {
                const play = document.createElement('button');
                play.type = 'button';
                play.className = 'btn secondary small next-video-queue-btn';
                play.textContent = 'Play now';
                play.addEventListener('click', () => socket.emit('playNext'));
                row.appendChild(play);
            }

            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'btn secondary small next-video-queue-btn';
            remove.textContent = '✕';
            remove.title = 'Remove from the queue';
            remove.setAttribute('aria-label', 'Remove ' + shortLabel(item.name) + ' from the queue');
            remove.addEventListener('click', () => socket.emit('removeQueueItem', { id: item.id }));
            row.appendChild(remove);
        }

        nextVideoQueue.appendChild(row);
    });
}

function setRoomQueue(queue) {
    roomQueue = Array.isArray(queue) ? queue : [];
    renderQueue();

    if (nextVideoToggleLabel) {
        nextVideoToggleLabel.textContent = roomQueue.length
            ? '+ Next video (' + roomQueue.length + ' waiting)'
            : '+ Next video';
    }
}

function maybeShowNextVideoPanelAtEnd() {
    const duration = syncPlayer.duration;
    if (!isFinite(duration) || duration <= 0) return;
    if (syncPlayer.paused && syncPlayer.currentTime >= duration - 0.5) {
        if (roomQueue.length) return; // the next one is already waiting
        showNextVideoPanel();
        if (nextVideoStatus) nextVideoStatus.textContent = 'That was the last one. Add the next video here.';
    }
}

if (nextVideoToggle) {
    nextVideoToggle.addEventListener('click', () => setNextVideoOpen(!nextVideoOpen));
}

if (nextVideoLoadBtn) {
    nextVideoLoadBtn.addEventListener('click', () => {
        const url = (nextVideoUrlInput.value || '').trim();
        if (!url) {
            nextVideoStatus.textContent = 'Please paste a video link first.';
            return;
        }

        nextVideoLoadBtn.disabled = true;
        socket.emit('setVideoUrl', { url: convertToDirectStreamUrl(url) }, (res) => {
            nextVideoLoadBtn.disabled = false;
            if (!res || !res.success) {
                nextVideoStatus.textContent = res && res.error ? res.error : 'That link could not be added.';
                return;
            }
            nextVideoUrlInput.value = '';
            nextVideoStatus.textContent = res.queued
                ? 'Added to the queue at position ' + res.position + '.'
                : 'Playing now.';
            if (!res.queued) loadVideo(0, 'paused', convertToDirectStreamUrl(url));
        });
    });
}

if (nextVideoUploadBtn) {
    nextVideoUploadBtn.addEventListener('click', () => {
        const file = nextVideoUpload && nextVideoUpload.files && nextVideoUpload.files[0];
        if (!file) {
            nextVideoStatus.textContent = 'Please choose a file first.';
            return;
        }
        nextVideoUpload.value = '';

        uploadVideoFile(file, {
            button: nextVideoUploadBtn,
            progressWrap: nextVideoProgressRow,
            bar: nextVideoProgress,
            percent: nextVideoPercent,
            status: nextVideoStatus
        });
    });
}

// Socket Events for Video Sync
socket.on('videoReady', (data) => {
    // The one who brought the video in already loaded it on their own player
    if (data && data.by && data.by === myUserId) return;

    appendMessage('System', 'A new video is ready!');
    loadVideo(0, 'paused', data ? data.url : null);
});

socket.on('queueUpdated', (data) => {
    setRoomQueue(data && data.queue);
});

socket.on('videoFinished', () => {
    maybeShowNextVideoPanelAtEnd();
});

socket.on('syncVideo', ({ time, status }) => {
    if (isUserAdmin) return; // Admin is the source of truth

    ignoreSyncEvent = true;

    // Force sync if we are too far off (e.g. > 1 second difference due to buffering)
    const timeDiff = Math.abs(syncPlayer.currentTime - time);
    if (timeDiff > 1.0) {
        syncPlayer.currentTime = time;
    }

    if (status === 'playing' && syncPlayer.paused) {
        syncPlayer.play().catch(e => console.log("Play prevented:", e));
    } else if (status === 'paused' && !syncPlayer.paused) {
        syncPlayer.pause();
    }

    setTimeout(() => { ignoreSyncEvent = false; }, 100);
});

// --- Event Listeners: Fullscreen ---
fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) {
        if (videoWrapper.requestFullscreen) {
            videoWrapper.requestFullscreen();
        } else if (videoWrapper.webkitRequestFullscreen) { /* Safari */
            videoWrapper.webkitRequestFullscreen();
        } else if (videoWrapper.msRequestFullscreen) { /* IE11 */
            videoWrapper.msRequestFullscreen();
        }
    } else {
        if (document.exitFullscreen) {
            document.exitFullscreen();
        } else if (document.webkitExitFullscreen) { /* Safari */
            document.webkitExitFullscreen();
        } else if (document.msExitFullscreen) { /* IE11 */
            document.msExitFullscreen();
        }
    }
});

// Update button text depending on fullscreen state
document.addEventListener('fullscreenchange', () => {
    if (document.fullscreenElement) {
        fullscreenBtn.textContent = 'Exit Fullscreen';
    } else {
        fullscreenBtn.textContent = 'Toggle Fullscreen';
    }
});

exitFsBtn.addEventListener('click', () => {
    if (document.exitFullscreen) {
        document.exitFullscreen();
    } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
    } else if (document.msExitFullscreen) {
        document.msExitFullscreen();
    }
});


// --- Live Reactions ---
// The row shows these six; the "..." button opens the rest of the list.
// Must match REACTIONS in server.js
const REACTIONS_MAIN = ['♥️', '😭', '😂', '🥵', '🥶', '🌚'];
const REACTIONS_ALL = REACTIONS_MAIN.concat(['😮', '😢', '🔥', '👏', '🎉', '💀', '😍', '🥳', '🤯', '😴', '👍', '💔']);

function makeReactionButton(emoji, extraClass) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'reaction-btn' + (extraClass ? ' ' + extraClass : '');
    btn.textContent = emoji;
    btn.title = 'React ' + emoji;
    btn.setAttribute('aria-label', 'React with ' + emoji);
    return btn;
}

function buildReactionBar(container) {
    if (!container) return;

    REACTIONS_MAIN.forEach((emoji) => {
        const btn = makeReactionButton(emoji);
        btn.addEventListener('click', () => sendReaction(emoji));
        container.appendChild(btn);
    });

    // The wider picker, opened by the "..." button
    const picker = document.createElement('div');
    picker.className = 'reaction-picker hidden';
    picker.setAttribute('role', 'group');
    picker.setAttribute('aria-label', 'All reactions');
    REACTIONS_ALL.forEach((emoji) => {
        const btn = makeReactionButton(emoji);
        btn.addEventListener('click', () => {
            closeAllPickers();
            sendReaction(emoji);
        });
        picker.appendChild(btn);
    });

    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'reaction-btn reaction-more';
    moreBtn.textContent = '⋯';
    moreBtn.title = 'More reactions';
    moreBtn.setAttribute('aria-label', 'More reactions');
    moreBtn.setAttribute('aria-expanded', 'false');
    moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = picker.classList.contains('hidden');
        closeAllPickers();
        if (willOpen) {
            picker.classList.remove('hidden');
            moreBtn.classList.add('active');
            moreBtn.setAttribute('aria-expanded', 'true');
        }
    });

    container.appendChild(moreBtn);
    container.appendChild(picker);
}

function closeAllPickers() {
    document.querySelectorAll('.reaction-picker').forEach((p) => p.classList.add('hidden'));
    document.querySelectorAll('.reaction-more').forEach((b) => {
        b.classList.remove('active');
        b.setAttribute('aria-expanded', 'false');
    });
}

document.addEventListener('click', (e) => {
    if (!e.target.closest('.reaction-bar')) closeAllPickers();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllPickers();
});

function sendReaction(emoji) {
    if (!currentRoomId) return;
    socket.emit('reaction', emoji);
}

function spawnReaction(emoji, sender) {
    if (!reactionLayer) return;

    const float = document.createElement('div');
    float.className = 'reaction-float';

    const emojiEl = document.createElement('span');
    emojiEl.className = 'reaction-float-emoji';
    emojiEl.textContent = emoji;
    float.appendChild(emojiEl);

    if (sender) {
        const nameEl = document.createElement('span');
        nameEl.className = 'reaction-float-name';
        nameEl.textContent = sender;
        float.appendChild(nameEl);
    }

    // Spread them across the video so a burst doesn't stack in one column
    float.style.left = (8 + Math.random() * 68) + '%';

    const layerHeight = reactionLayer.clientHeight || 260;
    float.style.setProperty('--rise', Math.round(layerHeight * 0.62) + 'px');
    float.style.setProperty('--drift', Math.round((Math.random() * 2 - 1) * 40) + 'px');

    reactionLayer.appendChild(float);
    setTimeout(() => float.remove(), 2500);
}

buildReactionBar(reactionBar);
buildReactionBar(fsReactionBar);

socket.on('reaction', ({ emoji, sender } = {}) => {
    if (typeof emoji !== 'string') return;
    spawnReaction(emoji, sender);
});


// --- Subtitles (added feature) ---
// The admin imports an .srt or .vtt file and it plays over the video for the
// whole room. Cues are native text tracks, so they follow play, pause and
// seeking on their own. Only the admin gets the import and delay controls.
const MAX_SUBTITLE_BYTES = 700000;
const SUBTITLE_DELAY_STEP = 0.5; // seconds per press of the delay buttons
const SUBTITLE_DELAY_MAX = 30;   // how far the admin can shift the cues

let subtitleTrack = null;
let subtitleUrl = null;
let subtitlesShown = false;
let subtitleBaseVtt = null; // the imported file, unshifted
let subtitleName = '';
let subtitleOffset = 0;     // seconds; set by the admin, same for the whole room

// Subtitle files arrive as UTF-8, UTF-16 with a BOM, or older Windows-1252.
function decodeSubtitles(buffer) {
    const bytes = new Uint8Array(buffer);
    try {
        if (bytes.length > 1 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
            return new TextDecoder('utf-16le').decode(buffer);
        }
        if (bytes.length > 1 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
            return new TextDecoder('utf-16be').decode(buffer);
        }
    } catch (e) {
        console.log('UTF-16 subtitle decode failed:', e);
    }

    const utf8 = new TextDecoder('utf-8').decode(buffer);
    const broken = (utf8.match(/\uFFFD/g) || []).length;
    if (broken > 0) {
        try {
            const legacy = new TextDecoder('windows-1252').decode(buffer);
            if ((legacy.match(/\uFFFD/g) || []).length < broken) return legacy;
        } catch (e) {
            // keep the UTF-8 read
        }
    }
    return utf8;
}

// Browsers only play WebVTT, so .srt files are converted here in the page.
function toWebVtt(raw) {
    const text = raw.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (/^\s*WEBVTT/.test(text)) return text;

    const lines = text.split('\n');
    const out = ['WEBVTT', ''];

    for (let i = 0; i < lines.length; i++) {
        let line = lines[i];

        // A bare number just before a timing line is an SRT cue counter; VTT doesn't need it
        if (/^\s*\d+\s*$/.test(line)) {
            let j = i + 1;
            while (j < lines.length && lines[j].trim() === '') j++;
            if (j < lines.length && lines[j].indexOf('-->') !== -1) continue;
        }

        // SRT writes a comma before the milliseconds, WebVTT a dot
        if (line.indexOf('-->') !== -1) {
            line = line
                .replace(/(\d{1,3}:\d{2}:\d{2}),(\d{1,3})/g, '$1.$2')
                .replace(/(\d{1,3}:\d{2}),(\d{1,3})/g, '$1.$2');
        }

        out.push(line);
    }

    return out.join('\n');
}

function formatSubtitleDelay(seconds) {
    const value = Math.round(seconds * 10) / 10;
    return (value > 0 ? '+' : '') + value.toFixed(1) + 's';
}

function renderSubtitleControls() {
    const loaded = !!subtitleTrack;

    // Importing is the admin's job: their file is the one the room watches
    if (ccImportBtn) ccImportBtn.classList.toggle('hidden', !isUserAdmin);
    if (ccToggleBtn) {
        ccToggleBtn.classList.toggle('hidden', !loaded);
        ccToggleBtn.textContent = subtitlesShown ? 'CC On' : 'CC Off';
        ccToggleBtn.setAttribute('aria-pressed', String(loaded && subtitlesShown));
    }
    if (ccClearBtn) ccClearBtn.classList.toggle('hidden', !loaded);
    if (fsCcBtn) {
        // A viewer only ever has the host's file, so their fullscreen CC button
        // shows up with it. The admin can open a file from there as well.
        fsCcBtn.classList.toggle('hidden', !loaded && !isUserAdmin);
        fsCcBtn.textContent = (loaded && !subtitlesShown) ? 'CC off' : 'CC';
        fsCcBtn.setAttribute('aria-pressed', String(loaded && subtitlesShown));
    }
    if (subtitleDelay) {
        subtitleDelay.classList.toggle('hidden', !(isUserAdmin && loaded));
        if (ccDelayValue) ccDelayValue.textContent = formatSubtitleDelay(subtitleOffset);
    }
}

function setSubtitlesShown(show) {
    subtitlesShown = !!show;

    const tracks = syncPlayer.textTracks;
    for (let i = 0; i < tracks.length; i++) {
        if (tracks[i].kind === 'subtitles' || tracks[i].kind === 'captions') {
            tracks[i].mode = subtitlesShown ? 'showing' : 'hidden';
        }
    }

    renderSubtitleControls();
}

// Move every cue in a WebVTT file by `offset` seconds (positive = later).
// The imported file is kept as it came and shifted on the fly, so a nudge in
// timing costs nothing and the original is still there to shift back.
function shiftVtt(vtt, offset) {
    if (!offset) return vtt;

    const delta = Math.round(offset * 1000);

    const parse = (stamp) => {
        const m = /^(\d{1,3}):(\d{2}):(\d{2})\.(\d{3})$/.exec(stamp.trim());
        if (!m) return null;
        return ((+m[1]) * 3600 + (+m[2]) * 60 + (+m[3])) * 1000 + (+m[4]);
    };
    const format = (ms) => {
        const t = Math.max(0, ms);
        const h = Math.floor(t / 3600000);
        const m = Math.floor((t % 3600000) / 60000);
        const s = Math.floor((t % 60000) / 1000);
        const rest = t % 1000;
        return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' +
            String(s).padStart(2, '0') + '.' + String(rest).padStart(3, '0');
    };

    const lines = vtt.split('\n');
    for (let i = 0; i < lines.length; i++) {
        const arrow = lines[i].indexOf('-->');
        if (arrow === -1) continue;

        const start = parse(lines[i].slice(0, arrow));
        const right = lines[i].slice(arrow + 3).trim();
        const endToken = right.split(/\s+/)[0] || '';
        const end = parse(endToken);
        if (start === null || end === null) continue; // cue text that happens to contain an arrow

        const settings = right.slice(endToken.length).trim();
        lines[i] = format(start + delta) + ' --> ' + format(end + delta) + (settings ? ' ' + settings : '');
    }

    return lines.join('\n');
}

function applySubtitles(vtt, name, offset) {
    if (typeof vtt !== 'string' || !vtt.trim()) {
        clearSubtitles();
        return;
    }

    subtitleBaseVtt = vtt;
    subtitleName = (typeof name === 'string' && name) ? name : 'subtitles.vtt';
    subtitleOffset = (typeof offset === 'number' && isFinite(offset)) ? offset : 0;
    subtitlesShown = true;
    buildSubtitleTrack();
}

// Rebuild the video's text track from the imported file at the current delay.
// Runs on load and on every delay change, keeping captions on or off as they were.
function buildSubtitleTrack() {
    const old = syncPlayer.querySelectorAll('track');
    for (let i = 0; i < old.length; i++) old[i].remove();

    if (subtitleUrl) {
        URL.revokeObjectURL(subtitleUrl);
        subtitleUrl = null;
    }
    subtitleTrack = null;

    if (!subtitleBaseVtt) {
        subtitlesShown = false;
        renderSubtitleControls();
        return;
    }

    const blob = new Blob([shiftVtt(subtitleBaseVtt, subtitleOffset)], { type: 'text/vtt' });
    subtitleUrl = URL.createObjectURL(blob);

    const track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = subtitleName;
    track.srclang = 'en';
    track.default = true;
    track.src = subtitleUrl;
    subtitleTrack = track;

    syncPlayer.appendChild(track);

    // The track has to be in the video element before its mode can be set
    track.addEventListener('load', () => setSubtitlesShown(subtitlesShown));
    setSubtitlesShown(subtitlesShown);
}

function clearSubtitles() {
    const tracks = syncPlayer.querySelectorAll('track');
    for (let i = 0; i < tracks.length; i++) tracks[i].remove();

    if (subtitleUrl) {
        URL.revokeObjectURL(subtitleUrl);
        subtitleUrl = null;
    }

    subtitleTrack = null;
    subtitleBaseVtt = null;
    subtitleName = '';
    subtitleOffset = 0;
    subtitlesShown = false;
    renderSubtitleControls();
}

function pickSubtitleFile() {
    if (!isUserAdmin) return; // only the admin imports subtitles
    if (subtitleUpload) subtitleUpload.click();
}

if (ccImportBtn) ccImportBtn.addEventListener('click', pickSubtitleFile);
if (ccToggleBtn) ccToggleBtn.addEventListener('click', () => setSubtitlesShown(!subtitlesShown));
if (ccClearBtn) {
    ccClearBtn.addEventListener('click', () => {
        clearSubtitles();
        if (isUserAdmin && currentRoomId) socket.emit('setSubtitles', { vtt: '' });
    });
}
if (fsCcBtn) {
    fsCcBtn.addEventListener('click', () => {
        if (!subtitleTrack) {
            pickSubtitleFile();
            return;
        }
        setSubtitlesShown(!subtitlesShown);
    });
}

// --- Subtitle delay (admin only) ---
// The admin's shift applies to the whole room: the admin's page moves its own
// cues and sends the offset, which the server keeps with the file for late joiners.
function nudgeSubtitleDelay(seconds) {
    if (!isUserAdmin || !subtitleBaseVtt) return;

    const next = Math.max(-SUBTITLE_DELAY_MAX, Math.min(SUBTITLE_DELAY_MAX,
        Math.round((subtitleOffset + seconds) * 100) / 100));
    if (next === subtitleOffset) return;

    subtitleOffset = next;
    buildSubtitleTrack();

    if (currentRoomId) socket.emit('setSubtitleDelay', { offset: subtitleOffset });
}

if (ccDelayDown) ccDelayDown.addEventListener('click', () => nudgeSubtitleDelay(-SUBTITLE_DELAY_STEP));
if (ccDelayUp) ccDelayUp.addEventListener('click', () => nudgeSubtitleDelay(SUBTITLE_DELAY_STEP));
if (ccDelayReset) ccDelayReset.addEventListener('click', () => nudgeSubtitleDelay(-subtitleOffset));

if (subtitleUpload) {
    subtitleUpload.addEventListener('change', async () => {
        const file = subtitleUpload.files && subtitleUpload.files[0];
        subtitleUpload.value = '';
        if (!file) return;

        try {
            const buffer = await file.arrayBuffer();
            const vtt = toWebVtt(decodeSubtitles(buffer));
            const label = file.name.replace(/\.[^.]+$/, '');

            if (vtt.length > MAX_SUBTITLE_BYTES) {
                appendMessage('System', 'That subtitle file is too big to load (about 700 KB is the limit).');
                return;
            }

            applySubtitles(vtt, label);
            appendMessage('System', 'Subtitles loaded: ' + file.name);

            // Only the host's file goes to the rest of the room
            if (isUserAdmin && currentRoomId) {
                socket.emit('setSubtitles', { vtt: vtt, name: label });
            }
        } catch (e) {
            console.error('Subtitle read failed:', e);
            appendMessage('System', 'Could not read that subtitle file.');
        }
    });
}

// The host's subtitles arrive here, and so does every delay change
socket.on('subtitles', (data) => {
    if (data && typeof data.vtt === 'string' && data.vtt.trim()) {
        applySubtitles(data.vtt, data.name, data.offset);
        appendMessage('System', 'The host loaded subtitles.');
    } else {
        clearSubtitles();
        appendMessage('System', 'The host turned subtitles off.');
    }
});

socket.on('subtitleDelay', (data) => {
    if (!subtitleBaseVtt) return;
    const offset = (data && typeof data.offset === 'number' && isFinite(data.offset)) ? data.offset : 0;
    if (offset === subtitleOffset) return;
    subtitleOffset = offset;
    buildSubtitleTrack();
});

renderSubtitleControls();


// --- Chat to Speech ---
// Every chat message is read out loud on every client in the room, using the
// browser's own speech synthesis. No key, no service, no cost.
const speechQueue = [];
let speechBusy = false;
let chosenVoice = null;

function supportsSpeech() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
}

// Indian English reads Hinglish most naturally: the English words keep their
// English pronunciation, which a Hindi voice would mangle on a Latin-script
// Hinglish message. Hindi is the second choice, then any English voice, then
// whatever the device offers.
function pickVoice() {
    if (!supportsSpeech()) return null;
    const voices = window.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    const find = (re) => voices.find((v) => re.test(v.lang || ''));
    return find(/^en[-_]IN\b/i)
        || find(/^hi[-_]IN\b/i)
        || find(/^hi\b/i)
        || find(/^en[-_]GB\b/i)
        || find(/^en\b/i)
        || voices.find((v) => v.default)
        || voices[0];
}

function refreshVoice() {
    const picked = pickVoice();
    if (picked) chosenVoice = picked;
    return chosenVoice;
}

if (supportsSpeech()) {
    refreshVoice();
    // Voice lists usually arrive after the page has loaded
    window.speechSynthesis.addEventListener('voiceschanged', refreshVoice);
}

function enqueueSpeech(sender, text) {
    if (speechMuted) return;
    if (!supportsSpeech() || !text) return;
    speechQueue.push({ sender, text });
    if (!speechBusy) speakNext();
}

function speakNext() {
    if (!speechQueue.length) {
        speechBusy = false;
        return;
    }
    speechBusy = true;

    const { sender, text } = speechQueue.shift();
    const spoken = sender ? sender + ' says ' + text : text;
    const utterance = new SpeechSynthesisUtterance(spoken);

    const voice = refreshVoice();
    if (voice) {
        // A device can hand back a voice object it then refuses to accept;
        // fall back to its default rather than wedging the queue.
        try {
            utterance.voice = voice;
            utterance.lang = voice.lang;
        } catch (e) {
            console.log('Voice rejected, using the device default:', e);
        }
    }
    utterance.rate = 1;
    utterance.pitch = 1;

    let finished = false;
    // Safety net: some browsers never fire onend if synthesis stalls or the
    // tab gets backgrounded. Free the queue instead of letting it wedge.
    const watchdog = setTimeout(() => {
        try { window.speechSynthesis.cancel(); } catch (e) {}
        done();
    }, Math.max(8000, spoken.length * 220));

    function done() {
        if (finished) return;
        finished = true;
        clearTimeout(watchdog);
        setTimeout(speakNext, 120);
    }

    utterance.onend = done;
    utterance.onerror = done;

    try {
        window.speechSynthesis.resume(); // Chrome sometimes starts paused
        window.speechSynthesis.speak(utterance);
    } catch (e) {
        console.log('Speech failed:', e);
        done();
    }
}


// --- Chat speech mute ---
// Per viewer: muting only silences this browser, and the choice survives a reload.
const SPEECH_MUTED_KEY = 'syncstream_speechMuted';
const muteBtn = document.getElementById('muteBtn');
const fsMuteBtn = document.getElementById('fsMuteBtn');
// A fresh browser starts muted. Preserve an explicitly saved choice either way.
let speechMuted = localStorage.getItem(SPEECH_MUTED_KEY) !== '0';

function renderMuteButtons() {
    if (muteBtn) {
        muteBtn.textContent = speechMuted ? '🔇 Chat Voice Off' : '🔊 Chat Voice';
        muteBtn.setAttribute('aria-pressed', String(speechMuted));
        muteBtn.classList.toggle('muted', speechMuted);
    }
    if (fsMuteBtn) {
        fsMuteBtn.textContent = speechMuted ? '🔇' : '🔊';
        fsMuteBtn.setAttribute('aria-pressed', String(speechMuted));
        const label = speechMuted ? 'Unmute chat voice' : 'Mute chat voice';
        fsMuteBtn.setAttribute('aria-label', label);
        fsMuteBtn.title = label;
    }
}

function silenceSpeech() {
    speechQueue.length = 0;
    speechBusy = false;
    if (!supportsSpeech()) return;
    try { window.speechSynthesis.cancel(); } catch (e) {}
}

function setSpeechMuted(muted) {
    speechMuted = muted;
    localStorage.setItem(SPEECH_MUTED_KEY, muted ? '1' : '0');
    renderMuteButtons();
    if (muted) silenceSpeech();
}

function toggleSpeechMuted() {
    setSpeechMuted(!speechMuted);
}

if (muteBtn) muteBtn.addEventListener('click', toggleSpeechMuted);
if (fsMuteBtn) fsMuteBtn.addEventListener('click', toggleSpeechMuted);
renderMuteButtons();


// --- Event Listeners: Landing ---

createBtn.addEventListener('click', () => {
    myNickname = nicknameInput.value.trim();
    if (!myNickname) {
        errorMsg.textContent = 'Please enter a nickname first.';
        return;
    }

    const newRoomId = generateRoomId();
    socket.emit('createRoom', { roomId: newRoomId, nickname: myNickname, userId: myUserId }, (response) => {
        if (response.success) {
            showPartyUI(newRoomId, response.isAdmin);
        } else {
            errorMsg.textContent = response.message || 'Failed to create room.';
        }
    });
});

joinBtn.addEventListener('click', () => {
    myNickname = nicknameInput.value.trim();
    const roomId = joinRoomIdInput.value.trim().toUpperCase();

    if (!myNickname) {
        errorMsg.textContent = 'Please enter a nickname first.';
        return;
    }
    if (!roomId) {
        errorMsg.textContent = 'Please enter a room ID.';
        return;
    }

    socket.emit('joinRoom', { roomId, nickname: myNickname, userId: myUserId }, (response) => {
        if (response.success) {
            showPartyUI(roomId, response.isAdmin, response);
        } else {
            errorMsg.textContent = response.message || 'Failed to join room.';
            // If the room doesn't exist anymore, clear auto-join info
            localStorage.removeItem('syncstream_lastRoomId');
        }
    });
});

// --- Anti-Sleep Heartbeat ---
// Render free tier sleeps after 15 minutes of HTTP inactivity.
// Pinging via standard fetch keeps the server awake while watching a long movie.
setInterval(() => {
    fetch('/ping').catch(err => console.log('Ping failed:', err));
}, 5 * 60 * 1000); // 5 minutes

// Auto-rejoin logic on socket connect/reconnect
// This handles both the initial page load AND background reconnects when wifi drops
socket.on('connect', () => {
    console.log('Socket connected/reconnected with ID:', socket.id);

    const lastRoomId = localStorage.getItem('syncstream_lastRoomId');
    const lastNickname = localStorage.getItem('syncstream_nickname');

    // Only auto-join if we have the credentials AND we aren't currently explicitly sitting on the landing page
    if (lastRoomId && lastNickname) {
        nicknameInput.value = lastNickname;
        joinRoomIdInput.value = lastRoomId;

        // Attempt to auto join
        socket.emit('joinRoom', { roomId: lastRoomId, nickname: lastNickname, userId: myUserId }, (response) => {
            if (response.success) {
                myNickname = lastNickname;
                showPartyUI(lastRoomId, response.isAdmin, response);
                appendMessage('System', 'You were automatically reconnected to the room.');
            } else {
                // If it fails (e.g., room was deleted because server slept), clear storage and show error
                localStorage.removeItem('syncstream_lastRoomId');
                errorMsg.textContent = "The room no longer exists (the server might have restarted). Please create a new one.";
                landingDiv.classList.remove('hidden');
                partyDiv.classList.add('hidden');
            }
        });
    }
});

// --- Event Listeners: Chat ---

function sendChatMessage(text) {
    if (text) {
        socket.emit('chatMessage', text);
    }
}

let overlayIdleTimer = null;

function showOverlayMessage(sender, text) {
    chatOverlay.classList.remove('hidden');
    chatOverlay.classList.remove('idle');

    const overlayMsg = document.createElement('div');
    overlayMsg.classList.add('overlay-msg');

    if (sender === 'System') {
        overlayMsg.style.fontStyle = 'italic';
        overlayMsg.textContent = text;
    } else {
        const strong = document.createElement('strong');
        strong.textContent = `${sender}: `;
        overlayMsg.appendChild(strong);
        overlayMsg.appendChild(document.createTextNode(text));
    }

    chatOverlay.appendChild(overlayMsg);

    // Cap at exactly 4 messages max
    while (chatOverlay.childElementCount > 4) {
        chatOverlay.removeChild(chatOverlay.firstElementChild);
    }

    // Reset global idle timer
    clearTimeout(overlayIdleTimer);
    overlayIdleTimer = setTimeout(() => {
        chatOverlay.classList.add('idle');
    }, 6000); // Wait 6 seconds before fading out the whole stack
}

function appendMessage(sender, text) {
    // Add to standard chat box
    const msgDiv = document.createElement('div');
    msgDiv.classList.add('message');
    if (sender === 'System') {
        msgDiv.classList.add('system');
        msgDiv.textContent = text;
    } else {
        const strong = document.createElement('strong');
        strong.textContent = `${sender}:`;
        msgDiv.appendChild(strong);
        msgDiv.appendChild(document.createTextNode(` ${text}`));
    }
    chatBox.appendChild(msgDiv);
    chatBox.scrollTop = chatBox.scrollHeight;

    // Also show it on the video overlay
    showOverlayMessage(sender, text);
}

sendBtn.addEventListener('click', () => {
    const text = chatInput.value.trim();
    if (text) {
        sendChatMessage(text);
        chatInput.value = '';
    }
});

chatInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
        sendBtn.click();
    }
});

// Fast Reply in Fullscreen
fsSendBtn.addEventListener('click', () => {
    const text = fsChatInput.value.trim();
    if (text) {
        sendChatMessage(text);
        fsChatInput.value = '';
    }
});

fsChatInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
        fsSendBtn.click();
    }
});

socket.on('chatMessage', ({ sender, message }) => {
    appendMessage(sender, message);
    // System lines (joins, leaves, errors) stay visual; user chat is spoken
    if (sender !== 'System') {
        enqueueSpeech(sender, message);
    }
});

leaveBtn.addEventListener('click', () => {
    // Clear session so we don't auto-rejoin
    localStorage.removeItem('syncstream_lastRoomId');
    // Refresh the page to reset state completely
    window.location.reload();
});
