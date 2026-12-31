const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;

// Emojis the room is allowed to react with (must match public/app.js)
// The first six are the buttons in the row; the rest sit behind the "..." picker.
const REACTIONS = ['♥️', '😭', '😂', '🥵', '🥶', '🌚', '😮', '😢', '🔥', '👏', '🎉', '💀', '😍', '🥳', '🤯', '😴', '👍', '💔'];

// Middleware to serve static files from 'public' directory
app.use(express.static(path.join(__dirname, 'public')));
// Middleware to parse JSON
app.use(express.json());

// Ensure uploads directory exists
if (!fs.existsSync('uploads/')){
    fs.mkdirSync('uploads/', { recursive: true });
}

// In-memory store for rooms
// Structure: roomId -> {
//   adminId: string (userId of admin),
//   users: Map<userId, {socketId, nickname}>,
//   videoTime: number,
//   videoStatus: 'playing' | 'paused',
//   hasVideo: boolean,
//   videoPath: string,
//   videoUrl: string | null,
//   subtitles: { vtt: string, name: string } | null,
//   cleanupTimer: NodeJS.Timeout | null
// }
const rooms = {};

// TEMPORARY (asked 2026-01-01): viewers may also bring a video in, by uploading a
// file only, never a link. Flip this to false and the room is admin-only again.
const VIEWERS_CAN_UPLOAD = true;

const MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB, the same cap as before
const QUEUE_LIMIT = 10;                          // videos waiting while one plays

// A new video in the room means the old cues and their delay no longer belong to
// what is playing. Drop them, and restart the room's clock for the new film.
function resetRoomForNewVideo(roomId) {
    const room = rooms[roomId];
    if (!room) return;
    room.subtitles = null;
    room.videoTime = 0;
    room.videoStatus = 'paused';
}

// Every upload gets its own name. A room used to name the file after the room
// alone, so a second upload with the same extension overwrote the file the
// first one was still streaming.
function uniqueUploadPath(roomId, originalName) {
    const safeRoomId = path.basename(roomId);
    let ext = path.extname(originalName || '').toLowerCase();
    if (!/^\.[a-z0-9]{1,10}$/.test(ext)) ext = '.mp4';
    return path.join('uploads/', safeRoomId + '-' + Date.now().toString(36) + '-' +
        Math.random().toString(36).slice(2, 8) + ext);
}

// Set up multer for video uploads
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, 'uploads/');
    },
    filename: function (req, file, cb) {
        // Room id is sanitised inside uniqueUploadPath to stop path traversal
        cb(null, path.basename(uniqueUploadPath(req.params.roomId, file.originalname)));
    }
});
const upload = multer({
    storage: storage,
    limits: { fileSize: MAX_VIDEO_BYTES }
});

// Middleware to check if room exists before processing upload
const checkRoomExists = (req, res, next) => {
    const safeRoomId = path.basename(req.params.roomId);
    if (!rooms[safeRoomId]) {
        return res.status(404).json({ error: 'Room not found' });
    }
    // Update req.params.roomId to strictly be the safe version for multer
    req.params.roomId = safeRoomId;
    next();
};

// Who may put a video in this room. The admin always may (the same adminId
// check the subtitle events use). Anyone else needs the temporary viewer
// permission and must actually be in the room.
function canBringVideo(roomId, userId) {
    const room = rooms[roomId];
    if (!room || !userId) return false;
    if (room.adminId === userId) return true;
    return VIEWERS_CAN_UPLOAD && room.users.has(userId);
}

function nicknameOf(roomId, userId) {
    const room = rooms[roomId];
    const user = room && room.users.get(userId);
    return (user && user.nickname) || '';
}

function queueSummary(room) {
    return (room.queue || []).map((item) => ({
        id: item.id,
        kind: item.kind,
        name: item.name,
        byName: item.byName || ''
    }));
}

function emitQueue(roomId) {
    const room = rooms[roomId];
    if (!room) return;
    io.to(roomId).emit('queueUpdated', { queue: queueSummary(room) });
}

// Switch the whole room to this video. The previous film's file is no longer
// served, so it goes now; queued files are cleaned up when their room dies.
function applyVideo(roomId, entry, by) {
    const room = rooms[roomId];
    if (!room) return;

    if (room.videoPath && room.videoPath !== entry.path) {
        try { fs.unlinkSync(room.videoPath); } catch (err) {}
    }

    room.hasVideo = true;
    room.videoPath = entry.path || null;
    room.videoUrl = entry.url || null;
    room.videoEnded = false;
    room.currentVideo = { id: entry.id, kind: entry.kind, name: entry.name };
    resetRoomForNewVideo(roomId);

    // A file needs a moment to be readable from disk; a link does not.
    // `by` is the person whose own player already switched (they uploaded it).
    // A queued video plays later for everyone, so nobody is skipped there.
    const delay = entry.kind === 'file' ? 500 : 0;
    const skipFor = (by === null) ? null : (by || entry.addedBy);
    setTimeout(() => {
        io.to(roomId).emit('videoReady', {
            url: room.videoUrl,
            by: skipFor,
            name: entry.name,
            kind: entry.kind
        });
    }, delay);
}

// A video brought in while one is playing waits its turn; otherwise it plays now.
function bringInVideo(roomId, entry, by) {
    const room = rooms[roomId];
    if (!room) return { success: false, error: 'Room not found' };

    entry.id = entry.id || ('v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7));

    if (room.hasVideo && !room.videoEnded) {
        if (room.queue.length >= QUEUE_LIMIT) {
            return { success: false, error: 'The queue is full (' + QUEUE_LIMIT + ' waiting)' };
        }
        room.queue.push(entry);
        emitQueue(roomId);
        io.to(roomId).emit('chatMessage', {
            sender: 'System',
            message: (entry.byName || 'Someone') + ' added a video to the queue.'
        });
        return { success: true, queued: true, position: room.queue.length, id: entry.id };
    }

    applyVideo(roomId, entry, by);
    return { success: true, queued: false, id: entry.id };
}

// The next queued video comes up for the whole room at once, exactly like any
// other video change: same room, same chat, nobody rejoins.
function playNextInQueue(roomId) {
    const room = rooms[roomId];
    if (!room || !room.queue.length) return false;
    const next = room.queue.shift();
    emitQueue(roomId);
    // null: the whole room switches, including whoever added it
    applyVideo(roomId, next, null);
    return true;
}

// --- Express Endpoints for Video Upload & Streaming ---

// Keep-alive endpoint to prevent Render from sleeping
app.get('/ping', (req, res) => {
    res.status(200).send('pong');
});

// A whole film in one request had to arrive inside Node's 5-minute request
// timeout and survive the network in one piece, which is why a big local file
// sometimes failed. Files now go up in chunks that are each retried on their
// own, and the server joins them when the last one lands. This single-request
// endpoint stays so a page that is already open keeps working.
app.post('/upload/:roomId', checkRoomExists, upload.single('video'), (req, res) => {
    const roomId = req.params.roomId;

    if (!req.file) {
        return res.status(400).json({ error: 'No video file uploaded' });
    }

    // Who may put a video in the room, enforced here and not just by hiding buttons.
    const userId = req.body && req.body.userId;
    if (!canBringVideo(roomId, userId)) {
        try { fs.unlinkSync(req.file.path); } catch (err) {}
        return res.status(403).json({ error: 'You cannot change the video in this room' });
    }

    const result = bringInVideo(roomId, {
        kind: 'file',
        path: req.file.path,
        url: null,
        name: req.file.originalname,
        addedBy: userId,
        byName: nicknameOf(roomId, userId)
    }, userId);

    if (!result.success) {
        try { fs.unlinkSync(req.file.path); } catch (err) {}
        return res.status(400).json({ error: result.error });
    }

    res.json({ success: true, queued: !!result.queued, position: result.position || 0 });
});

// --- Chunked upload ---
// 8 MB pieces keep every request far inside the server timeout and Cloudflare's
// per-request body limit, and a dropped piece costs one piece, not the whole film.
const CHUNK_BYTES = 8 * 1024 * 1024;
const UPLOAD_SESSION_MS = 30 * 60 * 1000;
const uploadSessions = new Map(); // uploadId -> session

function pruneUploadSessions() {
    const cutoff = Date.now() - UPLOAD_SESSION_MS;
    uploadSessions.forEach((session, id) => {
        if (session.startedAt < cutoff) {
            try { fs.unlinkSync(session.path); } catch (err) {}
            uploadSessions.delete(id);
        }
    });
}

app.post('/upload/:roomId/init', checkRoomExists, (req, res) => {
    pruneUploadSessions();
    const roomId = req.params.roomId;
    const body = req.body || {};

    if (!canBringVideo(roomId, body.userId)) {
        return res.status(403).json({ error: 'You cannot change the video in this room' });
    }

    const size = Number(body.size);
    if (!isFinite(size) || size <= 0) {
        return res.status(400).json({ error: 'No file to upload' });
    }
    if (size > MAX_VIDEO_BYTES) {
        return res.status(413).json({ error: 'That file is larger than 4 GB' });
    }

    const filePath = uniqueUploadPath(roomId, body.name);
    fs.writeFileSync(filePath, '');

    const uploadId = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    uploadSessions.set(uploadId, {
        roomId,
        path: filePath,
        userId: body.userId,
        name: String(body.name || 'video').slice(0, 160),
        size,
        received: 0,
        startedAt: Date.now()
    });

    res.json({ success: true, uploadId, chunkBytes: CHUNK_BYTES });
});

const rawChunk = express.raw({ type: () => true, limit: CHUNK_BYTES + 1024 * 1024 });

app.post('/upload/:roomId/chunk', checkRoomExists, rawChunk, (req, res) => {
    const roomId = req.params.roomId;
    const session = uploadSessions.get(String(req.query.uploadId || ''));

    if (!session || session.roomId !== roomId) {
        return res.status(404).json({ error: 'Upload not found, start it again' });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return res.status(400).json({ error: 'Empty piece' });
    }

    // Pieces arrive in order; anything else would corrupt the file.
    const expected = Number(req.query.index) * CHUNK_BYTES;
    if (session.received !== expected) {
        return res.status(409).json({ error: 'Piece out of order', received: session.received });
    }

    try {
        fs.appendFileSync(session.path, req.body);
    } catch (err) {
        console.error('Chunk write failed:', err);
        return res.status(500).json({ error: 'Could not save the video on the server' });
    }

    session.received += req.body.length;
    res.json({ success: true, received: session.received });
});

app.post('/upload/:roomId/complete', checkRoomExists, (req, res) => {
    const roomId = req.params.roomId;
    const uploadId = String((req.body && req.body.uploadId) || '');
    const session = uploadSessions.get(uploadId);

    if (!session || session.roomId !== roomId) {
        return res.status(404).json({ error: 'Upload not found, start it again' });
    }

    uploadSessions.delete(uploadId);

    let written = 0;
    try { written = fs.statSync(session.path).size; } catch (err) {}
    if (written !== session.size) {
        try { fs.unlinkSync(session.path); } catch (err) {}
        return res.status(400).json({ error: 'The upload did not arrive complete (' + written + ' of ' + session.size + ' bytes)' });
    }

    if (!canBringVideo(roomId, session.userId)) {
        try { fs.unlinkSync(session.path); } catch (err) {}
        return res.status(403).json({ error: 'You cannot change the video in this room' });
    }

    const result = bringInVideo(roomId, {
        kind: 'file',
        path: session.path,
        url: null,
        name: session.name,
        addedBy: session.userId,
        byName: nicknameOf(roomId, session.userId)
    }, session.userId);

    if (!result.success) {
        try { fs.unlinkSync(session.path); } catch (err) {}
        return res.status(400).json({ error: result.error });
    }

    res.json({ success: true, queued: !!result.queued, position: result.position || 0 });
});

app.get('/video/:roomId', (req, res) => {
    const roomId = req.params.roomId;
    const room = rooms[roomId];

    if (!room || !room.hasVideo || !room.videoPath) {
        return res.status(404).send('Video not found');
    }

    const videoPath = room.videoPath;
    const stat = fs.statSync(videoPath);
    const fileSize = stat.size;
    const range = req.headers.range;

    if (range) {
        const parts = range.replace(/bytes=/, "").split("-");
        const start = parseInt(parts[0], 10);
        const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

        if (start >= fileSize) {
            res.status(416).send('Requested range not satisfiable\n' + start + ' >= ' + fileSize);
            return;
        }

        const chunksize = (end - start) + 1;
        const file = fs.createReadStream(videoPath, { start, end });

        const ext = path.extname(videoPath).toLowerCase();
        let mimeType = 'video/mp4';
        if (ext === '.webm') mimeType = 'video/webm';
        else if (ext === '.ogg' || ext === '.ogv') mimeType = 'video/ogg';
        else if (ext === '.mkv') mimeType = 'video/x-matroska';

        const head = {
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': chunksize,
            'Content-Type': mimeType,
        };

        res.writeHead(206, head);
        file.pipe(res);
    } else {
        const ext = path.extname(videoPath).toLowerCase();
        let mimeType = 'video/mp4';
        if (ext === '.webm') mimeType = 'video/webm';
        else if (ext === '.ogg' || ext === '.ogv') mimeType = 'video/ogg';
        else if (ext === '.mkv') mimeType = 'video/x-matroska';

        const head = {
            'Content-Length': fileSize,
            'Content-Type': mimeType,
        };
        res.writeHead(200, head);
        fs.createReadStream(videoPath).pipe(res);
    }
});


io.on('connection', (socket) => {
    console.log(`User connected: ${socket.id}`);

    socket.on('createRoom', ({ roomId, nickname, userId }, callback) => {
        if (rooms[roomId]) {
            return callback({ success: false, message: 'Room already exists.' });
        }

        rooms[roomId] = {
            adminId: userId,
            users: new Map(),
            videoTime: 0,
            videoStatus: 'paused',
            hasVideo: false,
            videoUrl: null,
            videoPath: null,
            videoEnded: false,
            currentVideo: null,
            queue: [],
            subtitles: null,
            cleanupTimer: null
        };

        rooms[roomId].users.set(userId, { socketId: socket.id, nickname });

        socket.join(roomId);
        socket.data.nickname = nickname;
        socket.data.roomId = roomId;
        socket.data.userId = userId;

        console.log(`Room ${roomId} created by ${userId} (${nickname})`);
        callback({ success: true, isAdmin: true });
    });

    socket.on('joinRoom', ({ roomId, nickname, userId }, callback) => {
        const room = rooms[roomId];
        if (!room) {
            return callback({ success: false, message: 'Room does not exist.' });
        }

        // Clear cleanup timer if someone joins
        if (room.cleanupTimer) {
            clearTimeout(room.cleanupTimer);
            room.cleanupTimer = null;
        }

        room.users.set(userId, { socketId: socket.id, nickname });
        socket.join(roomId);
        socket.data.nickname = nickname;
        socket.data.roomId = roomId;
        socket.data.userId = userId;

        const isAdmin = (room.adminId === userId);

        console.log(`User ${userId} (${nickname}) joined room ${roomId}. Is Admin? ${isAdmin}`);

        // Notify others in the room
        socket.to(roomId).emit('chatMessage', { sender: 'System', message: `${nickname} joined the party!` });

        callback({
            success: true,
            isAdmin: isAdmin,
            hasVideo: room.hasVideo,
            videoTime: room.videoTime,
            videoStatus: room.videoStatus,
            videoUrl: room.videoUrl,
            videoEnded: room.videoEnded,
            queue: queueSummary(room),
            subtitles: room.subtitles
        });
    });

    socket.on('chatMessage', (message) => {
        const roomId = socket.data.roomId;
        if (roomId && rooms[roomId]) {
            io.to(roomId).emit('chatMessage', { sender: socket.data.nickname, message });
        }
    });

    // Live reactions: one tap, broadcast to everyone in the room (sender included)
    socket.on('reaction', (emoji) => {
        const roomId = socket.data.roomId;
        if (!roomId || !rooms[roomId]) return;
        if (typeof emoji !== 'string' || !REACTIONS.includes(emoji)) return;

        // Cheap flood guard: ignore taps faster than one per 150ms per socket
        const now = Date.now();
        if (socket.data.lastReactionAt && now - socket.data.lastReactionAt < 150) return;
        socket.data.lastReactionAt = now;

        io.to(roomId).emit('reaction', { emoji, sender: socket.data.nickname });
    });


    // Admin sets an external video URL. A link brought in while a film is
    // playing waits in the queue, the same as a file does.
    socket.on('setVideoUrl', ({ url } = {}, ack) => {
        const roomId = socket.data.roomId;
        const userId = socket.data.userId;
        const room = rooms[roomId];
        const reply = typeof ack === 'function' ? ack : () => {};

        if (!room || room.adminId !== userId) {
            return reply({ success: false, error: 'Only the host can add a link' });
        }
        if (typeof url !== 'string' || !url.trim()) {
            return reply({ success: false, error: 'Please paste a video link' });
        }

        const clean = url.trim();
        const result = bringInVideo(roomId, {
            kind: 'url',
            url: clean,
            path: null,
            name: clean,
            addedBy: userId,
            byName: nicknameOf(roomId, userId)
        }, userId);

        reply(result);
    });

    // The film reached its end on someone's screen. The room moves to the next
    // queued video by itself; with nothing queued it just stays finished.
    socket.on('videoEnded', () => {
        const roomId = socket.data.roomId;
        const room = rooms[roomId];
        if (!room || !room.hasVideo || room.videoEnded) return;

        room.videoEnded = true;
        if (!playNextInQueue(roomId)) {
            io.to(roomId).emit('videoFinished', {});
        }
    });

    // The host can take an item out of the queue, or start it right away.
    socket.on('removeQueueItem', ({ id } = {}) => {
        const roomId = socket.data.roomId;
        const room = rooms[roomId];
        if (!room || room.adminId !== socket.data.userId) return;

        const index = room.queue.findIndex((item) => item.id === id);
        if (index === -1) return;

        const removed = room.queue.splice(index, 1)[0];
        if (removed.kind === 'file' && removed.path) {
            try { fs.unlinkSync(removed.path); } catch (err) {}
        }
        emitQueue(roomId);
    });

    socket.on('playNext', () => {
        const roomId = socket.data.roomId;
        const room = rooms[roomId];
        if (!room || room.adminId !== socket.data.userId) return;
        playNextInQueue(roomId);
    });

    // Admin shares subtitles with the room. Only the admin can import them now,
    // so this is the only path a subtitle file takes into the room. The delay
    // offset lives next to the file so late joiners get the same cue timing.
    socket.on('setSubtitles', ({ vtt, name } = {}) => {
        const roomId = socket.data.roomId;
        const userId = socket.data.userId;

        if (!roomId || !rooms[roomId] || rooms[roomId].adminId !== userId) return;
        if (typeof vtt !== 'string') return;

        // Same 700 KB ceiling the client enforces, comfortably inside Socket.IO's 1 MB message limit
        if (vtt.length > 700000) return;

        rooms[roomId].subtitles = vtt.trim()
            ? {
                vtt: vtt,
                name: (typeof name === 'string' && name.trim()) ? name.trim().slice(0, 120) : 'subtitles.vtt',
                offset: 0
            }
            : null;

        socket.to(roomId).emit('subtitles', rooms[roomId].subtitles);
    });

    // Admin shifts the subtitle timing (positive = cues later). Only the offset
    // travels, not the file: every viewer shifts their own copy of the same cues.
    socket.on('setSubtitleDelay', ({ offset } = {}) => {
        const roomId = socket.data.roomId;
        const userId = socket.data.userId;

        if (!roomId || !rooms[roomId] || rooms[roomId].adminId !== userId) return;
        if (!rooms[roomId].subtitles) return;

        const value = Number(offset);
        if (!isFinite(value)) return;

        const clamped = Math.max(-30, Math.min(30, Math.round(value * 100) / 100));
        rooms[roomId].subtitles.offset = clamped;

        socket.to(roomId).emit('subtitleDelay', { offset: clamped });
    });

    // Admin video controls sync
    socket.on('syncVideo', ({ time, status }) => {
        const roomId = socket.data.roomId;
        const userId = socket.data.userId;

        if (roomId && rooms[roomId] && rooms[roomId].adminId === userId) {
            rooms[roomId].videoTime = time;
            rooms[roomId].videoStatus = status;

            // Broadcast to everyone else in the room
            socket.to(roomId).emit('syncVideo', { time, status });
        }
    });

    socket.on('disconnect', () => {
        console.log(`User disconnected: ${socket.id}`);
        const roomId = socket.data.roomId;
        const userId = socket.data.userId;

        if (roomId && rooms[roomId]) {
            const room = rooms[roomId];

            // Only remove them if the socket matches (in case they reconnected on a new socket before the old one timed out)
            const userData = room.users.get(userId);
            if (userData && userData.socketId === socket.id) {
                room.users.delete(userId);
                socket.to(roomId).emit('chatMessage', { sender: 'System', message: `${socket.data.nickname} disconnected (they might be refreshing).` });

                // If room is empty, start the 2-minute cleanup timer
                if (room.users.size === 0) {
                    console.log(`Room ${roomId} is empty. Starting 2-minute cleanup timer.`);
                    room.cleanupTimer = setTimeout(() => {
                        console.log(`Cleaning up empty room: ${roomId}`);
                        if (rooms[roomId].hasVideo && rooms[roomId].videoPath) {
                            try {
                                fs.unlinkSync(rooms[roomId].videoPath);
                                console.log(`Deleted video file: ${rooms[roomId].videoPath}`);
                            } catch (err) {
                                console.error(`Error deleting video file for room ${roomId}:`, err);
                            }
                        }
                        // Files waiting in the queue go with the room
                        (rooms[roomId].queue || []).forEach((item) => {
                            if (item.kind === 'file' && item.path) {
                                try { fs.unlinkSync(item.path); } catch (err) {}
                            }
                        });
                        delete rooms[roomId];
                    }, 2 * 60 * 1000); // 2 minutes
                }
            }
        }
    });
});

// Ensure we listen on all interfaces for Render or other hostings
server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on port ${PORT}`);
});
console.log("Ready for deployment!");
