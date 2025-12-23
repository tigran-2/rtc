
const socket = io();
const localVideo = document.getElementById('localVideo');
const remoteVideos = document.getElementById('remoteVideos'); // Container for remote videos
const joinBtn = document.getElementById('joinBtn');
const roomIdInput = document.getElementById('roomId');
const controls = document.getElementById('controls');
const toggleMicBtn = document.getElementById('toggleMic');
const toggleCamBtn = document.getElementById('toggleCam');
const shareScreenBtn = document.getElementById('shareScreen');

let localStream;
let peers = {}; // sid -> RTCPeerConnection
let roomId;
let isScreenSharing = false;

// STUN servers
const rtcConfig = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ]
};

joinBtn.addEventListener('click', async () => {
    roomId = roomIdInput.value;
    if (!roomId) return alert("Enter a room ID");

    // Initialize local stream (media or dummy)
    try {
        localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        localVideo.srcObject = localStream;
    } catch (e) {
        console.warn("No media devices found or permission denied. Joining without media.", e);
        // Create dummy stream if needed or just handle empty stream
        localStream = new MediaStream();
    }

    document.getElementById('setup').style.display = 'none';
    controls.style.display = 'block';

    socket.emit('join', { room: roomId });
});

// Received list of existing users when joining
socket.on('room_users', (users) => {
    console.log("Existing users:", users);
    users.forEach(userId => {
        initConnection(userId, true); // true = initiator (create offer)
    });
});

// New user joined afterwards
socket.on('user_joined', (userId) => {
    console.log("User joined:", userId);
    initConnection(userId, false); // false = waiter (wait for offer)
});

// Received signaling data
socket.on('signal', async (data) => {
    const userId = data.from;
    const signal = data.signal;
    const peer = peers[userId];

    if (!peer) return;

    if (signal.type === 'offer') {
        await peer.setRemoteDescription(new RTCSessionDescription(signal));
        const answer = await peer.createAnswer();
        await peer.setLocalDescription(answer);
        socket.emit('signal', { to: userId, signal: peer.localDescription });
    } else if (signal.type === 'answer') {
        await peer.setRemoteDescription(new RTCSessionDescription(signal));
    } else if (signal.candidate) {
        try {
            await peer.addIceCandidate(new RTCIceCandidate(signal.candidate));
        } catch (e) {
            console.error("Error adding ice candidate", e);
        }
    }
});

socket.on('user_left', (userId) => {
    console.log("User left:", userId);
    if (peers[userId]) {
        peers[userId].close();
        delete peers[userId];
    }
    const videoParams = document.getElementById(`video-${userId}`);
    if (videoParams) videoParams.remove();
});

function initConnection(userId, initiator) {
    const peer = new RTCPeerConnection(rtcConfig);
    peers[userId] = peer;

    // Add local tracks to peer
    localStream.getTracks().forEach(track => {
        peer.addTrack(track, localStream);
    });

    // Handle ICE candidates
    peer.onicecandidate = (event) => {
        if (event.candidate) {
            socket.emit('signal', {
                to: userId,
                signal: { candidate: event.candidate }
            });
        }
    };

    // Handle remote stream
    peer.ontrack = (event) => {
        let videoContainer = document.getElementById(`video-${userId}`);
        if (!videoContainer) {
            videoContainer = document.createElement('div');
            videoContainer.id = `video-${userId}`;
            videoContainer.className = 'video-wrapper';

            const video = document.createElement('video');
            video.autoplay = true;
            video.playsInline = true;
            video.srcObject = event.streams[0];

            videoContainer.appendChild(video);
            remoteVideos.appendChild(videoContainer);
        }
    };

    if (initiator) {
        createOffer(peer, userId);
    }
}

async function createOffer(peer, userId) {
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    socket.emit('signal', { to: userId, signal: peer.localDescription });
}

// Media Controls
toggleMicBtn.addEventListener('click', () => {
    const audioTrack = localStream.getAudioTracks()[0];
    if (audioTrack) {
        audioTrack.enabled = !audioTrack.enabled;
        toggleMicBtn.textContent = audioTrack.enabled ? "Mute Mic" : "Unmute Mic";
    }
});

toggleCamBtn.addEventListener('click', () => {
    const videoTrack = localStream.getVideoTracks()[0];
    if (videoTrack) {
        videoTrack.enabled = !videoTrack.enabled;
        toggleCamBtn.textContent = videoTrack.enabled ? "Turn Off Cam" : "Turn On Cam";
    }
});

shareScreenBtn.addEventListener('click', async () => {
    if (!isScreenSharing) {
        try {
            const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
            const screenTrack = screenStream.getVideoTracks()[0];

            // Replace video track in all peer connections
            Object.values(peers).forEach(peer => {
                const senders = peer.getSenders();
                const videoSender = senders.find(s => s.track.kind === 'video');
                if (videoSender) {
                    videoSender.replaceTrack(screenTrack);
                } else {
                    // If no video sender (e.g. joined audio only), add the track
                    peer.addTrack(screenTrack, localStream);
                    // Negotiate again (re-offer) - simplification: might need more logic for renegotiation
                    // For now, simple replaceTrack usually works if track exists. 
                    // If we need to add a new transceiver, it's more complex.
                }
            });

            screenTrack.onended = stopScreenSharing;
            isScreenSharing = true;
            shareScreenBtn.textContent = "Stop Sharing";

            // Show local screen share
            localVideo.srcObject = screenStream;
        } catch (e) {
            console.error("Error sharing screen:", e);
        }
    } else {
        stopScreenSharing();
    }
});

function stopScreenSharing() {
    const screenStream = localVideo.srcObject;
    if (screenStream) {
        screenStream.getTracks().forEach(track => track.stop());
    }

    // Switch back to camera
    const videoTrack = localStream.getVideoTracks()[0];
    Object.values(peers).forEach(peer => {
        const senders = peer.getSenders();
        const videoSender = senders.find(s => s.track.kind === 'video');
        if (videoSender && videoTrack) {
            videoSender.replaceTrack(videoTrack);
        }
    });

    localVideo.srcObject = localStream;
    isScreenSharing = false;
    shareScreenBtn.textContent = "Share Screen";
}
