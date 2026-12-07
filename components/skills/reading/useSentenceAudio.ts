
"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  splitReadingSentences,
} from "@/lib/reading/sentences";

import {
  claimAudioSession,
  ownsAudioSession,
  releaseAudioSession,
} from "@/lib/reading/audio-coordinator";

// =============================================================
// 1. AUDIO CLEANUP
// =============================================================

function disposeAudio(
  audio: HTMLAudioElement,
): void {
  audio.onplaying = null;
  audio.onended = null;
  audio.onerror = null;

  audio.pause();
  audio.removeAttribute("src");
  audio.load();
}

// =============================================================
// 2. SENTENCE AUDIO HOOK
// =============================================================

export function useSentenceAudio(
  materialId: string,
  revisionId: string,
  chapterId: string,
  text: string,
) {
  const sentences = useMemo(
    () => splitReadingSentences(text),
    [text],
  );

  const player =
    useRef<HTMLAudioElement | null>(null);

  const sessionRef =
    useRef<symbol | null>(null);

  const [playing, setPlaying] = useState("");

  const [failedScope, setFailedScope] =
    useState("");

  const scope = JSON.stringify([
    materialId,
    revisionId,
    chapterId,
  ]);

  // -----------------------------------------------------------
  // 2.1. CLEANUP WHEN SCOPE CHANGES
  // -----------------------------------------------------------

  useEffect(() => {
    return () => {
      const audio = player.current;
      const session = sessionRef.current;

      player.current = null;
      sessionRef.current = null;

      if (session) {
        releaseAudioSession(session);
      }

      if (audio) {
        disposeAudio(audio);
      }
    };
  }, [scope, text]);

  // -----------------------------------------------------------
  // 2.2. STOP SENTENCE AUDIO
  // -----------------------------------------------------------

  function stop() {
    const audio = player.current;
    const session = sessionRef.current;

    player.current = null;
    sessionRef.current = null;

    if (session) {
      releaseAudioSession(session);
    }

    if (audio) {
      disposeAudio(audio);
    }

    setPlaying("");
  }

  // -----------------------------------------------------------
  // 2.3. PLAY SENTENCE AUDIO
  // -----------------------------------------------------------

  function play(sentenceId: string) {

    // Kiểm tra câu tồn tại trong chương.
    if (
      !sentences.some(
        sentence => sentence.id === sentenceId,
      )
    ) {
      return;
    }

    stop();

    setFailedScope("");

    const query = new URLSearchParams({
      revisionId,
      chapterId,
      sentenceId,
    });

    const url =
      `/api/skills/reading/${encodeURIComponent(materialId)}` +
      `/sentence-audio?${query.toString()}`;

    const audio = new Audio(url);

    audio.preload = "none";

    player.current = audio;

    // Đăng ký quyền sở hữu phiên phát.
    const session = claimAudioSession(
      "sentence",
      () => {
        if (player.current === audio) {
          stop();
        }
      },
    );

    sessionRef.current = session;

    // ---------------------------------------------------------
    // KIỂM TRA PHÁT LẠI ĐANG HOẠT ĐỘNG
    // ---------------------------------------------------------

    function isCurrent(): boolean {
      return (
        player.current === audio &&
        sessionRef.current === session &&
        ownsAudioSession(session)
      );
    }

    // ---------------------------------------------------------
    // XỬ LÝ LỖI PHÁT
    // ---------------------------------------------------------

    function failed() {
      if (!isCurrent()) {
        return;
      }

      stop();

      setFailedScope(scope);
    }

    // ---------------------------------------------------------
    // SỰ KIỆN ÂM THANH
    // ---------------------------------------------------------

    audio.onplaying = () => {
      if (isCurrent()) {
        setPlaying(`${scope}:${sentenceId}`);
      }
    };

    audio.onended = () => {
      if (isCurrent()) {
        stop();
      }
    };

    audio.onerror = failed;

    void audio.play().catch(failed);
  }

  // -----------------------------------------------------------
  // 2.4. PUBLIC HOOK INTERFACE
  // -----------------------------------------------------------

  return {
    sentences,

    play,

    stop,

    isPlaying: (id: string) =>
      playing === `${scope}:${id}`,

    error:
      failedScope === scope
        ? "Chưa phát được câu này. Audio có thể chưa được tạo hoặc bài đã đổi phiên bản."
        : "",
  };
}
