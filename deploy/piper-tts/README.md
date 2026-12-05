# Piper speech server for voice calls

ChatGrain speaks call answers through this small server instead of the
in-process Kokoro model. Kokoro made about 2 seconds of speech per second on
the 4-core VPS, so only about two callers could be spoken to at once; Piper
makes the same speech about 50 times faster (6 simultaneous callers finished
in 0.75 s), with a clear but slightly less natural voice.

## On the VPS

- User `app-tts`, code `/opt/piper-tts/piper_server.py` (this file), Python venv
  `/opt/piper-tts/venv` (`pip install piper-tts`), voices in
  `/opt/piper-tts/voices` (`en_US-lessac-medium`, `en_US-amy-medium` from
  https://huggingface.co/rhasspy/piper-voices).
- systemd unit `piper-tts.service`, listening on `127.0.0.1:5010` only.
- Health: `curl http://127.0.0.1:5010/health`

## ChatGrain settings (apps/web/.env)

```
TTS_PROVIDER=openai
TTS_BASE_URL=http://127.0.0.1:5010/v1
TTS_MODEL=piper
TTS_VOICE=en_US-lessac-medium   # or en_US-amy-medium
TTS_CONCURRENCY=6
```

If the server is unreachable, ChatGrain falls back to Kokoro in-process
(slower) rather than going silent; `TTS_FALLBACK_LOCAL=off` disables that.
To go back to Kokoro entirely, set `TTS_PROVIDER=local`.
