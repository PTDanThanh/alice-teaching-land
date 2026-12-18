
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
  getPronunciationLocale,
  getPronunciationVoices,
  selectPronunciationVoice,
  isPronunciationSupported,
  playPronunciation,
  stopPronunciation,
  getPronunciationErrorMessage,
} from "../../lib/reading/pronunciation";

import {
  claimAudioSession,
  ownsAudioSession,
  getActiveAudioChannel,
  stopAllReadingAudio,
} from "../../lib/reading/audio-coordinator";

// =============================================================
// 1. MOCK BROWSER TYPES
// =============================================================

type AudioBehavior = "success" | "error" | "pending";

type SpeechBehavior = "success" | "error" | "pending";

class MockAudio {
  static instances: MockAudio[] = [];

  static behavior: AudioBehavior = "success";

  src: string;
  preload = "";

  paused = false;
  sourceRemoved = false;
  loadCalled = false;

  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.src = url;

    MockAudio.instances.push(this);
  }

  async play(): Promise<void> {
    if (MockAudio.behavior === "error") {
      throw new Error("Mock audio failure");
    }

    if (MockAudio.behavior === "success") {
      queueMicrotask(() => {
        this.onended?.();
      });
    }
  }

  pause() {
    this.paused = true;
  }

  removeAttribute(name: string) {
    if (name === "src") {
      this.src = "";
      this.sourceRemoved = true;
    }
  }

  load() {
    this.loadCalled = true;
  }
}

class MockUtterance {
  text: string;

  voice: SpeechSynthesisVoice | null = null;

  lang = "";
  rate = 1;
  pitch = 1;
  volume = 1;

  onend: (() => void) | null = null;

  onerror:
    | ((event: { error: string }) => void)
    | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

// =============================================================
// 2. MOCK VOICES
// =============================================================

function createVoice(
  name: string,
  lang: string,
  localService = true,
  isDefault = false,
): SpeechSynthesisVoice {
  return {
    name,
    lang,
    localService,
    default: isDefault,
    voiceURI: name,
  };
}

const US_VOICE = createVoice(
  "Mock American",
  "en-US",
  true,
  true,
);

const UK_VOICE = createVoice(
  "Mock British",
  "en-GB",
);

const AU_VOICE = createVoice(
  "Mock Australian",
  "en-AU",
);

const FR_VOICE = createVoice(
  "Mock French",
  "fr-FR",
);

const CA_VOICE = createVoice(
  "Mock Canadian French",
  "fr-CA",
);

const REMOTE_VOICE = createVoice(
  "Mock Remote English",
  "en-US",
  false,
);

// =============================================================
// 3. MOCK BROWSER ENVIRONMENT
// =============================================================

const originalGlobals = new Map<
  string,
  PropertyDescriptor | undefined
>();

function setMockGlobal(
  name: string,
  value: unknown,
) {
  if (!originalGlobals.has(name)) {
    originalGlobals.set(
      name,
      Object.getOwnPropertyDescriptor(
        globalThis,
        name,
      ),
    );
  }

  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value,
  });
}

function installBrowser(options: {
  voices?: SpeechSynthesisVoice[];
  audioBehavior?: AudioBehavior;
  speechBehavior?: SpeechBehavior;
  speechSupported?: boolean;
} = {}) {
  MockAudio.instances = [];

  MockAudio.behavior =
    options.audioBehavior ?? "success";

  const utterances: MockUtterance[] = [];

  let cancelCalls = 0;

  const voices = options.voices ?? [
    US_VOICE,
    UK_VOICE,
    AU_VOICE,
    FR_VOICE,
    CA_VOICE,
    REMOTE_VOICE,
  ];

  const synthesis = {
    getVoices: () => voices,

    addEventListener() {},
    removeEventListener() {},

    speak(utterance: MockUtterance) {
      utterances.push(utterance);

      if (options.speechBehavior === "error") {
        queueMicrotask(() => {
          utterance.onerror?.({
            error: "synthesis-failed",
          });
        });

        return;
      }

      if (options.speechBehavior !== "pending") {
        queueMicrotask(() => {
          utterance.onend?.();
        });
      }
    },

    cancel() {
      cancelCalls += 1;
    },
  };

  const browser = {
    setTimeout,
    clearTimeout,

    ...(options.speechSupported !== false
      ? {
          speechSynthesis: synthesis,
          SpeechSynthesisUtterance: MockUtterance,
        }
      : {}),
  };

  setMockGlobal("window", browser);

  setMockGlobal("Audio", MockAudio);

  setMockGlobal(
    "SpeechSynthesisUtterance",
    MockUtterance,
  );

  return {
    utterances,
    getCancelCalls: () => cancelCalls,
  };
}

afterEach(() => {
  stopPronunciation();
  stopAllReadingAudio();

  for (const [name, descriptor] of originalGlobals) {
    if (descriptor) {
      Object.defineProperty(
        globalThis,
        name,
        descriptor,
      );
    } else {
      Reflect.deleteProperty(globalThis, name);
    }
  }

  originalGlobals.clear();

  MockAudio.instances = [];
});

// =============================================================
// 4. LOCALE TESTS
// =============================================================

test("uses en-US as the default English locale", () => {
  assert.equal(
    getPronunciationLocale("en"),
    "en-US",
  );
});

test("recognizes British English accents", () => {
  for (const accent of ["UK", "GB", "British", "RP", "en-GB"]) {
    assert.equal(
      getPronunciationLocale("en", accent),
      "en-GB",
    );
  }
});

test("recognizes Australian English accents", () => {
  for (const accent of ["AU", "Australian", "en-AU"]) {
    assert.equal(
      getPronunciationLocale("en", accent),
      "en-AU",
    );
  }
});

test("uses fr-FR as the default French locale", () => {
  assert.equal(
    getPronunciationLocale("fr"),
    "fr-FR",
  );
});

test("recognizes Canadian French accents", () => {
  for (const accent of ["CA", "Canada", "Canadian", "Québec", "fr-CA"]) {
    assert.equal(
      getPronunciationLocale("fr", accent),
      "fr-CA",
    );
  }
});

test("normalizes accent case and whitespace", () => {
  assert.equal(
    getPronunciationLocale("en", "  BRITISH  "),
    "en-GB",
  );
});

// =============================================================
// 5. BROWSER SUPPORT
// =============================================================

test("detects the absence of a browser environment", () => {
  assert.equal(
    isPronunciationSupported(),
    false,
  );
});

test("detects browser speech synthesis support", () => {
  installBrowser();

  assert.equal(
    isPronunciationSupported(),
    true,
  );
});

test("detects browsers without speech synthesis", () => {
  installBrowser({
    speechSupported: false,
  });

  assert.equal(
    isPronunciationSupported(),
    false,
  );
});

// =============================================================
// 6. LOCAL VOICE SELECTION
// =============================================================

test("excludes remote speech synthesis voices", () => {
  installBrowser();

  const voices = getPronunciationVoices();

  assert.equal(voices.length, 5);

  assert.ok(
    voices.every(voice => voice.localService),
  );
});

test("selects the exact requested locale", () => {
  installBrowser();

  assert.equal(
    selectPronunciationVoice("en", "British")?.name,
    UK_VOICE.name,
  );
});

test("selects the exact French locale", () => {
  installBrowser();

  assert.equal(
    selectPronunciationVoice("fr", "Canada")?.name,
    CA_VOICE.name,
  );
});

test("falls back to the default local voice of the same language", () => {
  installBrowser({
    voices: [FR_VOICE, US_VOICE],
  });

  assert.equal(
    selectPronunciationVoice("en", "British")?.name,
    US_VOICE.name,
  );
});

test("falls back to an available local voice of the same language", () => {
  installBrowser({
    voices: [UK_VOICE, FR_VOICE],
  });

  assert.equal(
    selectPronunciationVoice("en")?.name,
    UK_VOICE.name,
  );
});

test("does not select a voice from another language", () => {
  installBrowser({
    voices: [US_VOICE],
  });

  assert.equal(
    selectPronunciationVoice("fr"),
    undefined,
  );
});

test("does not select a remote voice as fallback", () => {
  installBrowser({
    voices: [REMOTE_VOICE],
  });

  assert.equal(
    selectPronunciationVoice("en"),
    undefined,
  );
});

// =============================================================
// 7. INPUT VALIDATION
// =============================================================

test("rejects pronunciation outside a browser", async () => {
  await assert.rejects(
    playPronunciation({
      word: "apple",
      language: "en",
    }),
    /BROWSER_REQUIRED/,
  );
});

test("rejects empty pronunciation words", async () => {
  installBrowser();

  await assert.rejects(
    playPronunciation({
      word: "   ",
      language: "en",
    }),
    /INVALID_PRONUNCIATION_WORD/,
  );
});

test("rejects excessively long pronunciation words", async () => {
  installBrowser();

  await assert.rejects(
    playPronunciation({
      word: "a".repeat(101),
      language: "en",
    }),
    /INVALID_PRONUNCIATION_WORD/,
  );
});

// =============================================================
// 8. DICTIONARY AUDIO PRIORITY
// =============================================================

test("prioritizes dictionary audio over browser TTS", async () => {
  const browser = installBrowser();

  const result = await playPronunciation({
    word: "apple",
    language: "en",
    audioUrl: "https://example.com/apple.mp3",
    audioProvider: "dictionary",
  });

  assert.equal(result.provider, "dictionary");

  assert.equal(MockAudio.instances.length, 1);
  assert.equal(browser.utterances.length, 0);
});

test("supports Piper audio URLs", async () => {
  installBrowser();

  const result = await playPronunciation({
    word: "bonjour",
    language: "fr",
    audioUrl: "https://example.com/bonjour.wav",
    audioProvider: "piper-tts",
  });

  assert.equal(result.provider, "piper-tts");
});

test("releases audio resources after successful playback", async () => {
  installBrowser();

  await playPronunciation({
    word: "apple",
    language: "en",
    audioUrl: "https://example.com/apple.mp3",
  });

  const audio = MockAudio.instances[0];

  assert.equal(audio.sourceRemoved, true);
  assert.equal(audio.loadCalled, true);
  assert.equal(audio.onended, null);
  assert.equal(audio.onerror, null);
});

test("plays valid dictionary audio without browser TTS support", async () => {
  installBrowser({
    speechSupported: false,
  });

  const result = await playPronunciation({
    word: "apple",
    language: "en",
    audioUrl: "https://example.com/apple.mp3",
  });

  assert.equal(result.provider, "dictionary");
});

// =============================================================
// 9. BROWSER TTS FALLBACK
// =============================================================

test("uses browser TTS when dictionary audio is missing", async () => {
  const browser = installBrowser();

  const result = await playPronunciation({
    word: "apple",
    language: "en",
  });

  assert.equal(result.provider, "browser-tts");
  assert.equal(result.locale, "en-US");
  assert.equal(result.voiceName, US_VOICE.name);

  assert.equal(MockAudio.instances.length, 0);
  assert.equal(browser.utterances.length, 1);
});

test("falls back to browser TTS after dictionary audio fails", async () => {
  const browser = installBrowser({
    audioBehavior: "error",
  });

  const result = await playPronunciation({
    word: "apple",
    language: "en",
    audioUrl: "https://example.com/apple.mp3",
  });

  assert.equal(result.provider, "browser-tts");

  assert.equal(MockAudio.instances.length, 1);
  assert.equal(browser.utterances.length, 1);

  assert.equal(
    MockAudio.instances[0].sourceRemoved,
    true,
  );
});

test("ignores insecure audio URLs and uses browser TTS", async () => {
  installBrowser();

  const result = await playPronunciation({
    word: "apple",
    language: "en",
    audioUrl: "http://example.com/apple.mp3",
  });

  assert.equal(result.provider, "browser-tts");
  assert.equal(MockAudio.instances.length, 0);
});

test("ignores audio URLs containing credentials", async () => {
  installBrowser();

  const result = await playPronunciation({
    word: "apple",
    language: "en",
    audioUrl:
      "https://user:password@example.com/apple.mp3",
  });

  assert.equal(result.provider, "browser-tts");
  assert.equal(MockAudio.instances.length, 0);
});

test("ignores excessively long audio URLs", async () => {
  installBrowser();

  const result = await playPronunciation({
    word: "apple",
    language: "en",
    audioUrl:
      `https://example.com/${"a".repeat(2100)}.mp3`,
  });

  assert.equal(result.provider, "browser-tts");
  assert.equal(MockAudio.instances.length, 0);
});

test("respects an explicit browser TTS provider", async () => {
  installBrowser();

  const result = await playPronunciation({
    word: "apple",
    language: "en",
    audioProvider: "browser-tts",
    audioUrl: "https://example.com/apple.mp3",
  });

  assert.equal(result.provider, "browser-tts");
  assert.equal(MockAudio.instances.length, 0);
});

// =============================================================
// 10. TTS SETTINGS
// =============================================================

test("uses the actual surface word for pronunciation", async () => {
  const browser = installBrowser();

  await playPronunciation({
    word: "  reading  ",
    language: "en",
  });

  assert.equal(
    browser.utterances[0].text,
    "reading",
  );
});

test("uses default pronunciation rate and pitch", async () => {
  const browser = installBrowser();

  await playPronunciation({
    word: "apple",
    language: "en",
  });

  const utterance = browser.utterances[0];

  assert.equal(utterance.rate, 0.85);
  assert.equal(utterance.pitch, 1);
  assert.equal(utterance.volume, 1);
});

test("clamps excessive pronunciation rate and pitch", async () => {
  const browser = installBrowser();

  await playPronunciation({
    word: "apple",
    language: "en",
    rate: 10,
    pitch: 10,
  });

  const utterance = browser.utterances[0];

  assert.equal(utterance.rate, 2);
  assert.equal(utterance.pitch, 2);
});

test("clamps low pronunciation rate and pitch", async () => {
  const browser = installBrowser();

  await playPronunciation({
    word: "apple",
    language: "en",
    rate: -1,
    pitch: -1,
  });

  const utterance = browser.utterances[0];

  assert.equal(utterance.rate, 0.5);
  assert.equal(utterance.pitch, 0);
});

test("uses the correct French pronunciation voice", async () => {
  const browser = installBrowser();

  const result = await playPronunciation({
    word: "bonjour",
    language: "fr",
    accent: "Canada",
  });

  assert.equal(result.locale, "fr-CA");

  assert.equal(
    browser.utterances[0].voice?.name,
    CA_VOICE.name,
  );
});

// =============================================================
// 11. TTS ERROR HANDLING
// =============================================================

test("rejects TTS when the browser does not support it", async () => {
  installBrowser({
    speechSupported: false,
  });

  await assert.rejects(
    playPronunciation({
      word: "apple",
      language: "en",
    }),
    /TTS_NOT_SUPPORTED/,
  );
});

test("rejects TTS when no matching local voice exists", async () => {
  installBrowser({
    voices: [REMOTE_VOICE],
  });

  await assert.rejects(
    playPronunciation({
      word: "apple",
      language: "en",
    }),
    /LOCAL_VOICE_NOT_AVAILABLE/,
  );
});

test("handles speech synthesis playback failures", async () => {
  installBrowser({
    speechBehavior: "error",
  });

  await assert.rejects(
    playPronunciation({
      word: "apple",
      language: "en",
    }),
    /TTS_PLAYBACK_FAILED/,
  );
});

// =============================================================
// 12. PLAYBACK CANCELLATION
// =============================================================

test("cancels active dictionary audio", async () => {
  installBrowser({
    audioBehavior: "pending",
  });

  const pending = playPronunciation({
    word: "apple",
    language: "en",
    audioUrl: "https://example.com/apple.mp3",
  });

  const rejected = assert.rejects(
    pending,
    /PLAYBACK_CANCELLED/,
  );

  stopPronunciation();

  await rejected;

  assert.equal(
    MockAudio.instances[0].paused,
    true,
  );

  assert.equal(
    getActiveAudioChannel(),
    null,
  );
});

test("cancels active browser TTS", async () => {
  const browser = installBrowser({
    speechBehavior: "pending",
  });

  const pending = playPronunciation({
    word: "apple",
    language: "en",
  });

  const rejected = assert.rejects(
    pending,
    /PLAYBACK_CANCELLED/,
  );

  // Cho phép quá trình chọn voice hoàn tất.
  await Promise.resolve();

  stopPronunciation();

  await rejected;

  assert.ok(
    browser.getCancelCalls() > 0,
  );
});

test("does not fall back to TTS after audio cancellation", async () => {
  const browser = installBrowser({
    audioBehavior: "pending",
  });

  const pending = playPronunciation({
    word: "apple",
    language: "en",
    audioUrl: "https://example.com/apple.mp3",
  });

  const rejected = assert.rejects(
    pending,
    /PLAYBACK_CANCELLED/,
  );

  stopPronunciation();

  await rejected;

  assert.equal(browser.utterances.length, 0);
});

// =============================================================
// 13. AUDIO COORDINATOR INTEGRATION
// =============================================================

test("word pronunciation stops active sentence audio", async () => {
  installBrowser();

  let sentenceStopped = false;

  const sentenceSession = claimAudioSession(
    "sentence",
    () => {
      sentenceStopped = true;
    },
  );

  await playPronunciation({
    word: "apple",
    language: "en",
  });

  assert.equal(sentenceStopped, true);

  assert.equal(
    ownsAudioSession(sentenceSession),
    false,
  );
});

test("sentence audio cancels active word pronunciation", async () => {
  installBrowser({
    audioBehavior: "pending",
  });

  const pending = playPronunciation({
    word: "apple",
    language: "en",
    audioUrl: "https://example.com/apple.mp3",
  });

  const rejected = assert.rejects(
    pending,
    /PLAYBACK_CANCELLED/,
  );

  const sentenceSession = claimAudioSession(
    "sentence",
    () => {},
  );

  await rejected;

  assert.equal(
    ownsAudioSession(sentenceSession),
    true,
  );

  assert.equal(
    getActiveAudioChannel(),
    "sentence",
  );
});

test("releases the audio session after successful pronunciation", async () => {
  installBrowser();

  await playPronunciation({
    word: "apple",
    language: "en",
  });

  assert.equal(
    getActiveAudioChannel(),
    null,
  );
});

test("releases the audio session after pronunciation failure", async () => {
  installBrowser({
    speechSupported: false,
  });

  await assert.rejects(
    playPronunciation({
      word: "apple",
      language: "en",
    }),
  );

  assert.equal(
    getActiveAudioChannel(),
    null,
  );
});

// =============================================================
// 14. USER-FRIENDLY ERROR MESSAGES
// =============================================================

test("does not display an error for cancelled playback", () => {
  assert.equal(
    getPronunciationErrorMessage(
      new Error("PLAYBACK_CANCELLED"),
    ),
    "",
  );
});

test("returns a Vietnamese message for missing local voices", () => {
  assert.equal(
    getPronunciationErrorMessage(
      new Error("LOCAL_VOICE_NOT_AVAILABLE"),
    ),
    "Thiết bị chưa có giọng đọc cục bộ phù hợp với ngôn ngữ này.",
  );
});

test("returns a Vietnamese timeout message", () => {
  assert.equal(
    getPronunciationErrorMessage(
      new Error("TTS_TIMEOUT"),
    ),
    "Phát âm quá thời gian chờ. Vui lòng thử lại.",
  );
});

test("returns a generic message for unexpected errors", () => {
  assert.equal(
    getPronunciationErrorMessage(
      new Error("UNKNOWN_ERROR"),
    ),
    "Không thể phát âm từ này. Vui lòng thử lại.",
  );
});
