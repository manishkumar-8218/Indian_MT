"""Clean Windows-safe launcher for the local OpenAlgo Flask + SocketIO + WebSocket runtime."""

import os
from app import app
from extensions import socketio
from utils.shutdown import install_signal_handlers

if __name__ == "__main__":
    host_ip = os.getenv("FLASK_HOST_IP", "127.0.0.1")
    port = int(os.getenv("FLASK_PORT", 5000))
    install_signal_handlers()
    print(f"[OpenAlgo Runner] Listening on http://{host_ip}:{port} (WS ws://{host_ip}:{os.getenv('WEBSOCKET_PORT', 8765)})", flush=True)
    socketio.run(app, host=host_ip, port=port, debug=False, allow_unsafe_werkzeug=True)
