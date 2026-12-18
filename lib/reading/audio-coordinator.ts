
export type ReadingAudioChannel =
  | "sentence"
  | "word";

type AudioSession = {
  id: symbol;
  channel: ReadingAudioChannel;
  stop: () => void;
};

let activeSession: AudioSession | null = null;

// =============================================================
// 1. REGISTER AUDIO SESSION
// =============================================================

export function claimAudioSession(
  channel: ReadingAudioChannel,
  stop: () => void,
): symbol {
  const previous = activeSession;

  const id = Symbol(channel);

  activeSession = {
    id,
    channel,
    stop,
  };

  // Dừng phiên phát trước đó.
  previous?.stop();

  return id;
}

// =============================================================
// 2. CHECK SESSION OWNERSHIP
// =============================================================

export function ownsAudioSession(
  id: symbol,
): boolean {
  return activeSession?.id === id;
}

// =============================================================
// 3. RELEASE SESSION
// =============================================================

export function releaseAudioSession(
  id: symbol,
): void {
  if (activeSession?.id === id) {
    activeSession = null;
  }
}

// =============================================================
// 4. STOP SESSION BY OWNER
// =============================================================

export function stopAudioSession(
  id: symbol,
): void {
  if (activeSession?.id !== id) {
    return;
  }

  const session = activeSession;

  activeSession = null;

  session.stop();
}

// =============================================================
// 5. GET ACTIVE CHANNEL
// =============================================================

export function getActiveAudioChannel():
  ReadingAudioChannel | null {
  return activeSession?.channel ?? null;
}

// =============================================================
// 6. STOP ALL COORDINATED AUDIO
// =============================================================

export function stopAllReadingAudio(): void {
  const session = activeSession;

  activeSession = null;

  session?.stop();
}
