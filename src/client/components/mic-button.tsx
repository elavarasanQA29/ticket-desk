import { Mic, MicOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// TypeScript's DOM lib ships the speech event types but not the SpeechRecognition class itself.
type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
  stop: () => void;
};
type RecognitionCtor = new () => Recognition;

const SpeechRecognitionCtor: RecognitionCtor | undefined = (() => {
  if (typeof window === "undefined") return undefined;
  const w = window as Window & {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
})();

const ERROR_MESSAGES: Partial<Record<SpeechRecognitionErrorCode, string>> = {
  "not-allowed": "Microphone is blocked. Allow it in your browser's site settings.",
  "service-not-allowed": "Microphone is blocked. Allow it in your browser's site settings.",
  "audio-capture": "No microphone found.",
  network: "Voice input needs an internet connection.",
  "no-speech": "Didn't hear anything. Try again.",
};

/**
 * Mic button that types what you say into a text field (browser speech-to-text).
 * Spoken words are added after the current text. Hidden in browsers without speech support.
 * `onChange` must be stable (e.g. a useState setter).
 */
export function MicButton({
  value,
  onChange,
  maxLength,
  label = "Dictate title",
  size = "icon",
  variant = "outline",
}: {
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  label?: string;
  size?: "icon" | "icon-sm" | "icon-xs";
  variant?: "outline" | "ghost";
}) {
  const [listening, setListening] = useState(false);
  const recRef = useRef<Recognition | null>(null);

  // Stop the mic if the field goes away mid-dictation.
  useEffect(() => {
    return () => {
      const rec = recRef.current;
      if (!rec) return;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      rec.abort();
    };
  }, []);

  if (!SpeechRecognitionCtor) return null;
  const Ctor = SpeechRecognitionCtor;

  function start() {
    const base = value.trimEnd();
    const rec = new Ctor();
    rec.lang = navigator.language;
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e) => {
      const spoken = Array.from(e.results, (r) => r[0]?.transcript ?? "")
        .join("")
        .trim();
      const next = base && spoken ? `${base} ${spoken}` : base || spoken;
      onChange(maxLength ? next.slice(0, maxLength) : next);
    };
    rec.onerror = (e) => {
      if (e.error === "aborted") return;
      toast.error(ERROR_MESSAGES[e.error] ?? "Voice input failed. Try again.");
    };
    rec.onend = () => {
      recRef.current = null;
      setListening(false);
    };
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      aria-label={listening ? "Stop voice input" : label}
      aria-pressed={listening}
      title={listening ? "Listening… click to stop" : label}
      // Keep focus in the text field, so Enter and click-away still work while dictating.
      onMouseDown={(e) => {
        e.preventDefault();
      }}
      onClick={() => {
        if (listening) recRef.current?.stop();
        else start();
      }}
      className={cn(listening && "animate-pulse text-destructive")}
    >
      {listening ? <MicOff aria-hidden /> : <Mic aria-hidden />}
    </Button>
  );
}
