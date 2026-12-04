/** Thin browser wrappers around speech recognition and synthesis, so they can be faked in tests. */
type RecognitionCtor = new () => {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void;
};

const ctor = (): RecognitionCtor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

export const voiceSupported = () => ctor() !== null;

/** Start listening; returns a stop function. `onError` gets the browser's reason (for example "not-allowed"). */
export function listen(onPhrase: (text: string) => void, onError: (reason: string) => void): () => void {
  const R = ctor();
  if (!R) { onError("unsupported"); return () => undefined; }
  const rec = new R();
  let stopped = false;
  rec.continuous = true;
  rec.interimResults = false;
  rec.lang = "en-US";
  rec.onresult = (e) => {
    for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) onPhrase(e.results[i][0].transcript);
  };
  rec.onerror = (e) => { stopped = true; onError(e.error); };
  rec.onend = () => { if (!stopped) { try { rec.start(); } catch { /* already started */ } } };
  try { rec.start(); } catch { onError("start-failed"); }
  return () => { stopped = true; try { rec.stop(); } catch { /* ignore */ } };
}

export function speak(text: string) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}
