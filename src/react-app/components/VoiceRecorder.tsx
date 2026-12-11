import { useEffect, useRef, useState } from "react";
import { Mic, Square, Trash2 } from "lucide-react";
import { encodeWavDataUrl } from "../lib/media";

interface VoiceRecorderProps {
  audioDataUrl: string | null;
  onChange: (dataUrl: string | null) => void;
  label?: string;
}

export function VoiceRecorder({ audioDataUrl, onChange, label = "Record a quick voice note" }: VoiceRecorderProps) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const timerRef = useRef<number | null>(null);

  function stopCleanup() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    processorRef.current?.disconnect();
    processorRef.current = null;
    ctxRef.current?.close().catch(() => undefined);
    ctxRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }

  useEffect(() => {
    return () => {
      stopCleanup();
    };
  }, []);

  async function startRecording() {
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new AudioCtx({ sampleRate: 16000 });
      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);

      chunksRef.current = [];
      processor.onaudioprocess = (e) => {
        const input = e.inputBuffer.getChannelData(0);
        chunksRef.current.push(new Float32Array(input));
      };

      source.connect(processor);
      processor.connect(audioCtx.destination);

      streamRef.current = stream;
      ctxRef.current = audioCtx;
      processorRef.current = processor;
      setSeconds(0);
      setRecording(true);

      timerRef.current = window.setInterval(() => {
        setSeconds((s) => {
          if (s >= 14) {
            finishRecording();
            return 15;
          }
          return s + 1;
        });
      }, 1000);
    } catch {
      setError("Microphone permission denied or unavailable.");
    }
  }

  function finishRecording() {
    const sampleRate = ctxRef.current?.sampleRate ?? 16000;
    const chunks = chunksRef.current;
    stopCleanup();
    setRecording(false);

    if (chunks.length === 0) return;
    const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    const wavUrl = encodeWavDataUrl(merged, sampleRate);
    onChange(wavUrl);
  }

  return (
    <div className="voice-box">
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {recording ? (
          <>
            <div className="waveform" aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>
            <span style={{ fontSize: 13.5, fontWeight: 500, color: "var(--blue)" }}>
              Listening... {seconds}s
            </span>
          </>
        ) : audioDataUrl ? (
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <audio controls src={audioDataUrl} style={{ height: 34, maxWidth: 220 }} />
            <span style={{ fontSize: 12.5, color: "var(--green)", fontWeight: 500 }}>Voice note ready</span>
          </div>
        ) : (
          <span style={{ fontSize: 13.5, color: "var(--text-muted)" }}>{label}</span>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {!recording && !audioDataUrl && (
          <button type="button" className="secondary-btn" onClick={startRecording}>
            <Mic size={15} />
            Hold / Tap to Speak
          </button>
        )}
        {recording && (
          <button
            type="button"
            className="primary-btn"
            style={{ padding: "8px 16px", fontSize: 13, background: "var(--red)" }}
            onClick={finishRecording}
          >
            <Square size={14} />
            Stop
          </button>
        )}
        {audioDataUrl && !recording && (
          <button
            type="button"
            className="secondary-btn"
            style={{ padding: "7px 12px", fontSize: 12.5 }}
            onClick={() => onChange(null)}
          >
            <Trash2 size={14} />
            Clear
          </button>
        )}
      </div>

      {error && (
        <div style={{ width: "100%", fontSize: 12.5, color: "var(--red)" }}>{error}</div>
      )}
    </div>
  );
}
