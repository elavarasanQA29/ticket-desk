import type { Page } from "@playwright/test";

type SpeechState = {
  starts: number;
  stops: number;
  aborts: number;
  active: number;
  continuous: boolean;
};

declare global {
  interface Window {
    testSpeech: {
      state: () => SpeechState;
      result: (transcript: string, isFinal: boolean) => void;
      end: (error?: string) => void;
      finalOnStop: string;
      endImmediately: boolean;
    };
  }
}

export async function installFakeSpeech(page: Page) {
  await page.addInitScript(() => {
    type Result = [{ transcript: string }] & { isFinal: boolean };
    const state = { starts: 0, stops: 0, aborts: 0, active: 0, continuous: false };

    class FakeRecognition {
      static latest: FakeRecognition;
      continuous = false;
      onresult: ((event: { results: Result[]; resultIndex: number }) => void) | null = null;
      onerror: ((event: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      private results: Result[] = [];
      private active = false;
      private session = 0;

      start() {
        if (this.active) throw new Error("Speech recognition is already active");
        this.active = true;
        this.results = [];
        FakeRecognition.latest = this;
        state.starts++;
        state.active++;
        state.continuous = this.continuous;
        this.session++;
        if (window.testSpeech.endImmediately) this.finishSoon();
      }

      result(transcript: string, isFinal: boolean) {
        if (!this.active) throw new Error("Speech recognition is inactive");
        const resultIndex = this.results.findIndex((result) => !result.isFinal);
        const index = resultIndex === -1 ? this.results.length : resultIndex;
        const result: Result = Object.assign([{ transcript }] as [{ transcript: string }], {
          isFinal,
        });
        this.results.splice(index, this.results.length - index, result);
        this.onresult?.({ results: [...this.results], resultIndex: index });
      }

      end(error?: string) {
        if (!this.active) return;
        if (error) this.onerror?.({ error });
        this.active = false;
        state.active--;
        this.onend?.();
      }

      private finishSoon(final = "") {
        const session = this.session;
        setTimeout(() => {
          if (!this.active || this.session !== session) return;
          if (final) this.result(final, true);
          this.end();
        }, 0);
      }

      stop() {
        state.stops++;
        const final = window.testSpeech.finalOnStop;
        window.testSpeech.finalOnStop = "";
        this.finishSoon(final);
      }

      abort() {
        state.aborts++;
        this.finishSoon();
      }
    }

    window.testSpeech = {
      state: () => ({ ...state }),
      result: (transcript, isFinal) => {
        FakeRecognition.latest.result(transcript, isFinal);
      },
      end: (error) => {
        FakeRecognition.latest.end(error);
      },
      finalOnStop: "",
      endImmediately: false,
    };
    Object.assign(window, {
      SpeechRecognition: FakeRecognition,
      webkitSpeechRecognition: FakeRecognition,
    });
  });

  return {
    state: () => page.evaluate(() => window.testSpeech.state()),
    result: (transcript: string, isFinal = true) =>
      page.evaluate(
        ([text, final]) => {
          window.testSpeech.result(text, final);
        },
        [transcript, isFinal] as const,
      ),
    end: (error?: string) =>
      page.evaluate((code) => {
        window.testSpeech.end(code);
      }, error),
  };
}
