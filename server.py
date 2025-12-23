import aiohttp
from aiohttp import web
import socketio
import uuid
import os

# Create a Socket.IO server
sio = socketio.AsyncServer(async_mode='aiohttp', cors_allowed_origins='*')
app = web.Application()
sio.attach(app)

# Store room state: {room_id: {sid: {metadata}}}
rooms = {}

async def index(request):
    return web.FileResponse('./index.html')

async def client_js(request):
    return web.FileResponse('./client.js')

app.router.add_get('/', index)
app.router.add_get('/client.js', client_js)

@sio.event
async def connect(sid, environ):
    print(f"Client connected: {sid}")

@sio.event
async def join(sid, data):
    room_id = data.get('room')
    if not room_id:
        return
    
    sio.enter_room(sid, room_id)
    
    if room_id not in rooms:
        rooms[room_id] = {}
    
    # Notify others in the room about the new peer
    # We send the list of existing peers to the new joiner
    peers_in_room = list(rooms[room_id].keys())
    
    # Add new peer to room tracking
    rooms[room_id][sid] = {}

    # Send existing peers to new client so it can initiate connections
    await sio.emit('room_users', peers_in_room, to=sid)
    
    # Broadcast to others that a new user joined
    await sio.emit('user_joined', sid, room=room_id, skip_sid=sid)
    
    print(f"User {sid} joined room {room_id}")

@sio.event
async def signal(sid, data):
    # Data should contain: 'to', 'signal' (SDP/Candidate)
    target_sid = data.get('to')
    payload = data.get('signal')
    
    if target_sid:
        await sio.emit('signal', {'from': sid, 'signal': payload}, to=target_sid)

@sio.event
async def disconnect(sid):
    print(f"Client disconnected: {sid}")
    # Remove from all rooms
    for room_id, peers in list(rooms.items()):
        if sid in peers:
            del peers[sid]
            await sio.emit('user_left', sid, room=room_id)
            if not peers:
                del rooms[room_id]
            break

if __name__ == '__main__':
    web.run_app(app, port=8080)
