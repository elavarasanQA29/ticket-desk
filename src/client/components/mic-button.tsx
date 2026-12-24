import { Mic, MicOff } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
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
};
const FAILED_MESSAGE = "Voice input failed. Try again.";

type Mic = { stop: () => void; dispose: () => void };
// Only one mic listens at a time, or two auto-restarting ones would fight.
let activeMic: Mic | null = null;

/**
 * Mic button that types what you say into a text field (browser speech-to-text).
 * Spoken words are added after the current text. Hidden in browsers without speech support.
 * Keeps listening through pauses until the user stops it, restarting sessions the browser ends.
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
  const micRef = useRef<Mic | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);

  useLayoutEffect(() => {
    valueRef.current = value;
    onChangeRef.current = onChange;
  });

  // Stop the mic if the field goes away mid-dictation.
  useEffect(() => () => micRef.current?.dispose(), []);

  if (!SpeechRecognitionCtor) return null;
  const Ctor = SpeechRecognitionCtor;

  function start() {
    activeMic?.stop();

    let rec: Recognition;
    let restart: number | undefined;
    let stopped = false;
    let quickEnds = 0;

    function off() {
      if (activeMic === mic) activeMic = null;
      micRef.current = null;
      setListening(false);
    }

    const mic: Mic = {
      stop() {
        stopped = true;
        if (restart === undefined) {
          rec.stop(); // final words still arrive, then onend switches off
          return;
        }
        window.clearTimeout(restart);
        off();
      },
      dispose() {
        window.clearTimeout(restart);
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort();
        if (activeMic === mic) activeMic = null;
      },
    };

    function session() {
      restart = undefined;
      const startedAt = Date.now();
      let base = valueRef.current;
      let written = base;
      let skip = 0;
      let consumed = 0;

      rec = new Ctor();
      rec.lang = navigator.language;
      rec.interimResults = true;
      // Android Chrome repeats earlier words in continuous mode, so it relies on restarts alone.
      rec.continuous = !/Android/i.test(navigator.userAgent);
      rec.onresult = (e) => {
        // The text changed under us (typed or cleared): build on it, without the words already used.
        if (valueRef.current !== written) {
          base = valueRef.current;
          skip = consumed;
        }
        consumed = e.results.length;
        const spoken = Array.from(e.results, (r) => r[0]?.transcript ?? "")
          .slice(skip)
          .join("")
          .trim();
        const space = base && spoken && !/\s$/.test(base) ? " " : "";
        const next = base + space + spoken;
        written = maxLength ? next.slice(0, maxLength) : next;
        valueRef.current = written;
        onChangeRef.current(written);
      };
      rec.onerror = (e) => {
        if (e.error === "no-speech") return;
        stopped = true;
        if (e.error !== "aborted")
          toast.error(ERROR_MESSAGES[e.error] ?? FAILED_MESSAGE, { position: "bottom-left" });
      };
      rec.onend = () => {
        if (stopped) {
          off();
          return;
        }
        // Sessions that keep dying at once with nothing heard would restart forever.
        quickEnds = consumed === 0 && Date.now() - startedAt < 1000 ? quickEnds + 1 : 0;
        if (quickEnds >= 3) {
          toast.error(FAILED_MESSAGE, { position: "bottom-left" });
          off();
          return;
        }
        restart = window.setTimeout(session, 250);
      };
      try {
        rec.start();
      } catch {
        toast.error(FAILED_MESSAGE, { position: "bottom-left" });
        off();
      }
    }

    micRef.current = mic;
    activeMic = mic;
    setListening(true);
    session();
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
        if (listening) micRef.current?.stop();
        else start();
      }}
      className={cn(listening && "animate-pulse text-destructive")}
    >
      {listening ? <MicOff aria-hidden /> : <Mic aria-hidden />}
    </Button>
  );
}
