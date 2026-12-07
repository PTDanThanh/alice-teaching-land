
import type {
    ReadingLanguage,
    PronunciationProvider,
} from "./vocabulary-types";
import {
    claimAudioSession,
    ownsAudioSession,
    releaseAudioSession,
} from "./audio-coordinator";
// =============================================================
// 1. TYPES
// =============================================================

export type PronunciationOptions = {
    word: string;
    language: ReadingLanguage;
    audioUrl?: string;
    audioProvider?: PronunciationProvider;
    accent?: string;
    rate?: number;
    pitch?: number;
};

export type PronunciationResult = {
    provider: PronunciationProvider;
    voiceName?: string;
    locale?: string;
};

// =============================================================
// 2. PLAYBACK STATE
// =============================================================

let currentAudio: HTMLAudioElement | null = null;

let currentUtterance: SpeechSynthesisUtterance | null = null;

let playbackId = 0;

let cancelPlayback: (() => void) | null = null;

let pronunciationSession: symbol | null = null;

// =============================================================
// 3. BROWSER SUPPORT
// =============================================================

export function isPronunciationSupported(): boolean {
    return (
        typeof window !== "undefined" &&
        "speechSynthesis" in window &&
        "SpeechSynthesisUtterance" in window
    );
}

// =============================================================
// 4. URL VALIDATION
// =============================================================

function isValidAudioUrl(value?: string): boolean {
    if (!value?.trim() || value.length > 2000) {
        return false;
    }

    try {
        const url = new URL(value);

        return (
            url.protocol === "https:" &&
            !!url.hostname &&
            !url.username &&
            !url.password
        );
    } catch {
        return false;
    }
}

// =============================================================
// 5. LANGUAGE & ACCENT
// =============================================================

export function getPronunciationLocale(
    language: ReadingLanguage,
    accent?: string,
): string {

    const normalized = accent
        ?.trim()
        .toLowerCase() ?? "";

    if (language === "fr") {

        if (
            ["ca", "fr-ca", "canada", "canadian", "québec"]
                .includes(normalized)
        ) {
            return "fr-CA";
        }

        return "fr-FR";
    }

    if (
        ["uk", "gb", "en-gb", "british", "rp"]
            .includes(normalized)
    ) {
        return "en-GB";
    }

    if (
        ["au", "en-au", "australian"]
            .includes(normalized)
    ) {
        return "en-AU";
    }

    return "en-US";
}

// =============================================================
// 6. AVAILABLE BROWSER VOICES
// =============================================================

export function getPronunciationVoices():
    SpeechSynthesisVoice[] {

    if (!isPronunciationSupported()) {
        return [];
    }

    return window.speechSynthesis
        .getVoices()
        .filter(voice => voice.localService);
}

// =============================================================
// 7. SELECT LOCAL VOICE
// =============================================================

export function selectPronunciationVoice(
    language: ReadingLanguage,
    accent?: string,
): SpeechSynthesisVoice | undefined {

    const voices = getPronunciationVoices();

    const locale = getPronunciationLocale(
        language,
        accent,
    ).toLowerCase();

    const languageVoices = voices.filter(voice => {
        const voiceLanguage = voice.lang
            .replace(/_/g, "-")
            .toLowerCase();

        return (
            voiceLanguage === language ||
            voiceLanguage.startsWith(`${language}-`)
        );
    });

    // Priority 1:
    // Giọng đọc cục bộ có locale được yêu cầu.
    const exactVoice = languageVoices.find(
        voice =>
            voice.lang
                .replace(/_/g, "-")
                .toLowerCase() === locale,
    );

    if (exactVoice) {
        return exactVoice;
    }

    // Priority 2:
    // Giọng đọc cục bộ mặc định cho cùng ngôn ngữ.
    const defaultVoice = languageVoices.find(
        voice => voice.default,
    );

    if (defaultVoice) {
        return defaultVoice;
    }

    // Priority 3:
    // Bất kỳ giọng đọc cục bộ nào hiện có cho ngôn ngữ đó.
    return languageVoices[0];
}

// =============================================================
// 8. WAIT FOR BROWSER VOICES
// =============================================================

function waitForPronunciationVoices(): Promise<void> {
    if (!isPronunciationSupported()) {
        return Promise.resolve();
    }

    const synthesis = window.speechSynthesis;

    if (synthesis.getVoices().length > 0) {
        return Promise.resolve();
    }

    return new Promise(resolve => {

        function finish() {
            window.clearTimeout(timeout);

            synthesis.removeEventListener(
                "voiceschanged",
                finish,
            );

            resolve();
        }

        const timeout = window.setTimeout(
            finish,
            1000,
        );

        synthesis.addEventListener(
            "voiceschanged",
            finish,
            { once: true },
        );
    });
}


// =============================================================
// 9. STOP CURRENT PRONUNCIATION
// =============================================================


export function stopPronunciation(): void {
    playbackId += 1;

    const session = pronunciationSession;

    pronunciationSession = null;

    if (session) {
        releaseAudioSession(session);
    }

    const cancel = cancelPlayback;

    cancelPlayback = null;

    cancel?.();

    if (currentAudio) {
        currentAudio.pause();

        currentAudio.removeAttribute("src");
        currentAudio.load();

        currentAudio = null;
    }

    if (
        currentUtterance &&
        isPronunciationSupported()
    ) {
        window.speechSynthesis.cancel();
    }

    currentUtterance = null;
}


// =============================================================
// 10. PLAY AUDIO FILE
// =============================================================

function playAudioFile(
    audioUrl: string,
    provider: PronunciationProvider,
    requestId: number,
): Promise<PronunciationResult> {

    return new Promise((resolve, reject) => {

        if (
            typeof window === "undefined" ||
            requestId !== playbackId
        ) {
            reject(new Error("PLAYBACK_CANCELLED"));
            return;
        }

        const audio = new Audio(audioUrl);

        currentAudio = audio;

        audio.preload = "none";

        let settled = false;

        const timeout = window.setTimeout(() => {
            fail("AUDIO_TIMEOUT");
        }, 15000);

        function cleanup() {

            window.clearTimeout(timeout);

            audio.onended = null;
            audio.onerror = null;

            if (currentAudio === audio) {
                currentAudio = null;
            }

            if (cancelPlayback === cancel) {
                cancelPlayback = null;
            }
        }

        function fail(code: string) {

            if (settled) return;

            settled = true;

            cleanup();

            audio.pause();
            audio.removeAttribute("src");
            audio.load();

            reject(new Error(code));
        }

        function cancel() {
            fail("PLAYBACK_CANCELLED");
        }

        cancelPlayback = cancel;

        audio.onended = () => {

            if (settled) return;

            settled = true;

            cleanup();
            audio.removeAttribute("src");
            audio.load();

            resolve({ provider });
        };

        audio.onerror = () => {
            fail("AUDIO_PLAYBACK_FAILED");
        };

        void audio.play().catch(() => {
            fail("AUDIO_PLAYBACK_FAILED");
        });
    });
}

// =============================================================
// 11. PLAY BROWSER TEXT-TO-SPEECH
// =============================================================

async function playBrowserTTS(
    options: PronunciationOptions,
    requestId: number,
): Promise<PronunciationResult> {

    if (!isPronunciationSupported()) {
        throw new Error("TTS_NOT_SUPPORTED");
    }

    await waitForPronunciationVoices();

    if (requestId !== playbackId) {
        throw new Error("PLAYBACK_CANCELLED");
    }

    const voice = selectPronunciationVoice(
        options.language,
        options.accent,
    );

    // Chỉ sử dụng giọng đọc cục bộ.
    // Không tự động sử dụng giọng đọc từ xa.
    if (!voice) {
        throw new Error("LOCAL_VOICE_NOT_AVAILABLE");
    }

    return new Promise((resolve, reject) => {

        const synthesis = window.speechSynthesis;

        const utterance =
            new SpeechSynthesisUtterance(
                options.word.trim(),
            );

        currentUtterance = utterance;

        utterance.voice = voice;
        utterance.lang = voice.lang;

        utterance.rate =
            typeof options.rate === "number" &&
                Number.isFinite(options.rate)
                ? Math.min(2, Math.max(0.5, options.rate))
                : 0.85;

        utterance.pitch =
            typeof options.pitch === "number" &&
                Number.isFinite(options.pitch)
                ? Math.min(2, Math.max(0, options.pitch))
                : 1;

        utterance.volume = 1;

        let settled = false;

        const timeout = window.setTimeout(() => {
            fail("TTS_TIMEOUT");
        }, 15000);

        function cleanup() {

            window.clearTimeout(timeout);

            utterance.onend = null;
            utterance.onerror = null;

            if (currentUtterance === utterance) {
                currentUtterance = null;
            }

            if (cancelPlayback === cancel) {
                cancelPlayback = null;
            }
        }

        function fail(code: string) {

            if (settled) return;

            settled = true;

            cleanup();

            synthesis.cancel();

            reject(new Error(code));
        }

        function cancel() {
            fail("PLAYBACK_CANCELLED");
        }

        cancelPlayback = cancel;

        utterance.onend = () => {

            if (settled) return;

            settled = true;

            cleanup();

            resolve({
                provider: "browser-tts",
                voiceName: voice.name,
                locale: voice.lang,
            });
        };

        utterance.onerror = event => {

            fail(
                `TTS_PLAYBACK_FAILED:${event.error}`,
            );
        };

        try {

            synthesis.speak(utterance);

        } catch {

            fail("TTS_PLAYBACK_FAILED");
        }
    });
}

// =============================================================
// 12. MAIN PRONUNCIATION ENGINE
// =============================================================


export async function playPronunciation(
    options: PronunciationOptions,
): Promise<PronunciationResult> {

    if (typeof window === "undefined") {
        throw new Error("BROWSER_REQUIRED");
    }

    const word = options.word.trim();

    if (!word || word.length > 100) {
        throw new Error("INVALID_PRONUNCIATION_WORD");
    }

    // Dừng phiên phát âm từ trước đó.
    stopPronunciation();

    const requestId = playbackId;

    // Đăng ký Word Pronunciation với Coordinator.
    // Nếu Sentence Audio đang phát, nó sẽ bị dừng.
    const session = claimAudioSession(
        "word",
        () => {
            if (pronunciationSession === session) {
                stopPronunciation();
            }
        },
    );

    pronunciationSession = session;

    function isCurrent(): boolean {
        return (
            requestId === playbackId &&
            pronunciationSession === session &&
            ownsAudioSession(session)
        );
    }

    try {

        const audioUrl = options.audioUrl;

        // ---------------------------------------------------------
        // PRIORITY 1 — AUDIO FILE
        // ---------------------------------------------------------

        if (
            options.audioProvider !== "browser-tts" &&
            audioUrl &&
            isValidAudioUrl(audioUrl)
        ) {
            try {
                return await playAudioFile(
                    audioUrl,

                    options.audioProvider === "piper-tts"
                        ? "piper-tts"
                        : "dictionary",

                    requestId,
                );

            } catch (error) {

                if (
                    !isCurrent() ||
                    (
                        error instanceof Error &&
                        error.message === "PLAYBACK_CANCELLED"
                    )
                ) {
                    throw new Error("PLAYBACK_CANCELLED");
                }

                // Audio file bị lỗi.
                // Tiếp tục thử Browser TTS.
            }
        }

        // ---------------------------------------------------------
        // PRIORITY 2 — BROWSER TTS
        // ---------------------------------------------------------

        if (!isCurrent()) {
            throw new Error("PLAYBACK_CANCELLED");
        }

        return await playBrowserTTS(
            {
                ...options,
                word,
            },
            requestId,
        );

    } finally {

        // Chỉ giải phóng phiên phát thuộc request này.
        releaseAudioSession(session);

        if (pronunciationSession === session) {
            pronunciationSession = null;
        }
    }
}


// =============================================================
// 13. USER-FRIENDLY ERROR MESSAGES
// =============================================================

export function getPronunciationErrorMessage(
    error: unknown,
): string {

    const code =
        error instanceof Error
            ? error.message
            : "";

    switch (code) {

        case "PLAYBACK_CANCELLED":
            return "";

        case "INVALID_PRONUNCIATION_WORD":
            return "Từ cần phát âm không hợp lệ.";

        case "BROWSER_REQUIRED":
            return "Tính năng phát âm chỉ hoạt động trên trình duyệt.";

        case "TTS_NOT_SUPPORTED":
            return "Trình duyệt không hỗ trợ phát âm tự động.";

        case "LOCAL_VOICE_NOT_AVAILABLE":
            return "Thiết bị chưa có giọng đọc cục bộ phù hợp với ngôn ngữ này.";

        case "TTS_TIMEOUT":
        case "AUDIO_TIMEOUT":
            return "Phát âm quá thời gian chờ. Vui lòng thử lại.";

        default:
            return "Không thể phát âm từ này. Vui lòng thử lại.";
    }
}
