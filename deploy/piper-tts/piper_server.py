"""Piper text-to-speech behind an OpenAI-style /v1/audio/speech endpoint.

Serves ChatGrain's voice calls (TTS_PROVIDER=openai, TTS_BASE_URL pointing
here). Runs on 127.0.0.1 only, as the app-tts user, under systemd
(piper-tts.service). Each request streams raw 16-bit mono PCM, labelled
"audio/pcm;rate=<n>", sentence by sentence as Piper produces it, so playback
starts before the whole reply is synthesized.

Voices are .onnx files in VOICE_DIR; the request's "voice" picks one by name
(e.g. "en_US-lessac-medium"), falling back to DEFAULT_VOICE. Requests are
handled on threads; ONNX inference releases the GIL, so several calls
synthesize in parallel across the CPU cores.
"""
import json
import logging
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:
    from piper_tts import PiperVoice, SynthesisConfig
except ImportError:  # older package name
    from piper import PiperVoice, SynthesisConfig

VOICE_DIR = Path(os.environ.get("VOICE_DIR", "/opt/piper-tts/voices"))
DEFAULT_VOICE = os.environ.get("DEFAULT_VOICE", "en_US-lessac-medium")
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "5010"))
MAX_CHARS = 2000

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
_voices: dict[str, PiperVoice] = {}
_lock = threading.Lock()


def voice_for(name: str | None) -> PiperVoice:
    wanted = (name or "").strip()
    if not wanted or not (VOICE_DIR / f"{wanted}.onnx").exists():
        wanted = DEFAULT_VOICE
    with _lock:
        if wanted not in _voices:
            _voices[wanted] = PiperVoice.load(str(VOICE_DIR / f"{wanted}.onnx"))
            logging.info("loaded voice %s", wanted)
        return _voices[wanted]


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # quiet access log
        pass

    def _json(self, status: int, payload: dict):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.rstrip("/") in ("/health", "/v1/health"):
            self._json(200, {"status": "ok", "default_voice": DEFAULT_VOICE,
                             "voices": sorted(p.stem for p in VOICE_DIR.glob("*.onnx"))})
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        if self.path.rstrip("/") not in ("/v1/audio/speech", "/audio/speech"):
            self._json(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("content-length") or 0)
            request = json.loads(self.rfile.read(min(length, 64_000)) or b"{}")
            text = str(request.get("input") or "").strip()[:MAX_CHARS]
            speed = float(request.get("speed") or 1) or 1
            voice = voice_for(request.get("voice"))
        except Exception as error:  # noqa: BLE001
            self._json(400, {"error": f"bad request: {error}"})
            return
        if not text:
            self._json(400, {"error": "input is empty"})
            return

        rate = voice.config.sample_rate
        self.send_response(200)
        self.send_header("content-type", f"audio/pcm;rate={rate}")
        self.send_header("transfer-encoding", "chunked")
        self.end_headers()
        config = SynthesisConfig(length_scale=1 / max(0.5, min(speed, 2.0)))
        try:
            for chunk in voice.synthesize(text, syn_config=config):
                data = chunk.audio_int16_bytes
                if data:
                    self.wfile.write(f"{len(data):X}\r\n".encode() + data + b"\r\n")
                    self.wfile.flush()
            self.wfile.write(b"0\r\n\r\n")
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass  # the caller hung up or barged in


if __name__ == "__main__":
    voice_for(DEFAULT_VOICE)  # load before accepting calls
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    logging.info("piper-tts listening on %s:%s", HOST, PORT)
    server.serve_forever()
