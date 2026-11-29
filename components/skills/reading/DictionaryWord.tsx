"use client";

import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type ReactNode,
} from "react";

import {
    playPronunciation,
    stopPronunciation,
    getPronunciationErrorMessage,
    type PronunciationOptions,
} from "@/lib/reading/pronunciation";

import type {
    ReadingLanguage,
    VocabularyDefinition,
} from "@/lib/reading/vocabulary-types";
import {
    autoUpdate,
    flip,
    FloatingFocusManager,
    FloatingPortal,
    offset,
    safePolygon,
    shift,
    useClick,
    useDismiss,
    useFloating,
    useFocus,
    useHover,
    useInteractions,
    useRole,
} from "@floating-ui/react";

type Language = ReadingLanguage;

export type ReadingDefinition = VocabularyDefinition;

type Props = { children: ReactNode } & (
    | {
        entry: ReadingDefinition;
        word?: string;
        language?: never;
    }
    | {
        entry?: never;
        word: string;
        language: Language;
    }
);

type Pronunciation = {
    ipa?: string;
    audioUrl?: string;
    label?: string;
    audioSourceUrl?: string;
};

type DictionaryEntry = {
    partOfSpeech: string;
    senses: Array<{
        meaningVi: string;
        example?: string;
    }>;
    pronunciations: Pronunciation[];
};

type LookupResult = {
    entries: DictionaryEntry[];
    sourceUrl: string;
};

type LookupState =
    | { status: "loading" }
    | { status: "error" }
    | { status: "ready"; result: LookupResult };

const partOfSpeechLabels: Record<string, string> = {
    noun: "Danh từ",
    name: "Tên riêng",
    verb: "Động từ",
    adj: "Tính từ",
    adv: "Trạng từ",
    pron: "Đại từ",
    det: "Từ hạn định",
    prep: "Giới từ",
    conj: "Liên từ",
    intj: "Thán từ",
    num: "Số từ",
    article: "Mạo từ",
    phrase: "Cụm từ",
    particle: "Tiểu từ",
    prefix: "Tiền tố",
    suffix: "Hậu tố",
};


// =============================================================
// PRONUNCIATION BUTTON
// =============================================================

// Theo dõi nút phát âm đang sở hữu phiên phát hiện tại.
let activePronunciationOwner: symbol | null = null;

function PronunciationButton(
    options: PronunciationOptions,
) {
    const [playing, setPlaying] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");

    const requestRef = useRef(0);
    const ownerRef = useRef(Symbol("pronunciation"));

    useEffect(() => {
        const owner = ownerRef.current;

        return () => {
            requestRef.current += 1;

            if (activePronunciationOwner === owner) {
                activePronunciationOwner = null;
                stopPronunciation();
            }
        };
    }, []);

    async function handlePlay() {
        if (playing || !options.word.trim()) {
            return;
        }

        const requestId = ++requestRef.current;
        const owner = ownerRef.current;

        activePronunciationOwner = owner;

        setPlaying(true);
        setError("");
        setMessage("");

        try {
            const result = await playPronunciation(options);

            if (requestId !== requestRef.current) {
                return;
            }

            if (result.provider === "browser-tts") {
                setMessage(
                    `Giọng đọc thiết bị${result.locale ? ` · ${result.locale}` : ""
                    }`,
                );
            } else if (result.provider === "piper-tts") {
                setMessage("Audio Piper TTS");
            } else {
                setMessage("Audio từ điển");
            }
        } catch (err) {
            if (requestId !== requestRef.current) {
                return;
            }

            setError(getPronunciationErrorMessage(err));
        } finally {
            if (activePronunciationOwner === owner) {
                activePronunciationOwner = null;
            }

            if (requestId === requestRef.current) {
                setPlaying(false);
            }
        }
    }

    function handleStop() {
        requestRef.current += 1;

        if (
            activePronunciationOwner === ownerRef.current
        ) {
            activePronunciationOwner = null;
            stopPronunciation();
        }

        setPlaying(false);
        setError("");
        setMessage("");
    }

    return (
        <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
                <button
                    type="button"
                    disabled={playing || !options.word.trim()}
                    onClick={() => void handlePlay()}
                    aria-label={`Nghe phát âm ${options.word}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-medium text-violet-700 transition-colors hover:bg-violet-100 disabled:opacity-50"
                >
                    <svg
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={1.8}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="h-4 w-4"
                        aria-hidden="true"
                    >
                        <path d="M11 5 6 9H3v6h3l5 4V5Z" />
                        <path d="M15.5 8.5a5 5 0 0 1 0 7" />
                        <path d="M19 5a10 10 0 0 1 0 14" />
                    </svg>

                    {playing
                        ? "Đang phát…"
                        : "Nghe phát âm"}
                </button>

            </div>

            {message && (
                <p
                    role="status"
                    className="text-xs text-slate-500"
                >
                    {message}
                </p>
            )}

            {error && (
                <p
                    role="alert"
                    className="text-xs text-red-600"
                >
                    {error}
                </p>
            )}
        </div>
    );
}


function SourceLink({
    href,
    children,
}: {
    href: string;
    children: ReactNode;
}) {
    try {
        const url = new URL(href);

        if (
            url.protocol !== "https:" ||
            url.username ||
            url.password
        ) {
            return null;
        }
    } catch {
        return null;
    }

    return (
        <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-violet-700 underline underline-offset-2"
        >
            {children}
        </a>
    );
}

function LiveLookup({
    word,
    language,
}: {
    word: string;
    language: Language;
}) {
    const [state, setState] = useState<LookupState>({ status: "loading" });
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        const controller = new AbortController();

        async function load() {
            try {
                const query = new URLSearchParams({ word, lang: language });
                const response = await fetch(
                    `/api/skills/reading/dictionary?${query.toString()}`,
                    { signal: controller.signal },
                );

                if (!response.ok) throw new Error("Không tra được từ.");

                const result: LookupResult = await response.json();

                if (!controller.signal.aborted) {
                    setState({ status: "ready", result });
                }
            } catch {
                if (!controller.signal.aborted) {
                    setState({ status: "error" });
                }
            }
        }

        void load();

        // Học viên đóng thẻ hoặc chuyển từ khi request vẫn đang chạy.
        return () => controller.abort();
    }, [word, language, attempt]);

    if (state.status === "loading") {
        return <p role="status" className="text-slate-500">Đang tra từ…</p>;
    }

    if (state.status === "error") {
        return (
            <div className="space-y-2">
                <p role="alert">Tạm thời chưa tra được từ này.</p>
                <button
                    type="button"
                    className="font-semibold text-violet-700"
                    onClick={() => {
                        setState({ status: "loading" });
                        setAttempt((previous) => previous + 1);
                    }}
                >
                    Thử lại
                </button>
            </div>
        );
    }

    const { entries, sourceUrl } = state.result;

    return (
        <>
            {!entries.length && (
                <p className="text-slate-600">
                    Chưa có mục từ đủ nghĩa tiếng Việt và từ loại.
                </p>
            )}

            {entries.map((entry, entryIndex) => (
                <section
                    key={entryIndex}
                    className="space-y-2 border-t border-slate-200 pt-3"
                >
                    <p className="font-semibold text-violet-800">
                        {partOfSpeechLabels[entry.partOfSpeech] ?? entry.partOfSpeech}
                    </p>

                    <ol className="list-decimal space-y-2 pl-5">
                        {entry.senses.map((sense, senseIndex) => (
                            <li key={senseIndex}>
                                <span>{sense.meaningVi}</span>
                                {sense.example && (
                                    <p lang={language} className="mt-1 italic text-slate-600">
                                        {sense.example}
                                    </p>
                                )}
                            </li>
                        ))}
                    </ol>

                    <div className="space-y-2">
                        {entry.pronunciations.map((sound, soundIndex) => (
                            <div key={soundIndex} className="space-y-1">
                                {(sound.ipa || sound.label) && (
                                    <p>
                                        {sound.ipa && <span className="font-medium">{sound.ipa}</span>}
                                        {sound.label && (
                                            <span className="ml-1 text-xs text-slate-500">
                                                {sound.label}
                                            </span>
                                        )}
                                    </p>
                                )}

                                <PronunciationButton
                                    word={word}
                                    language={language}
                                    accent={sound.label}
                                    audioUrl={sound.audioUrl}
                                    audioProvider={
                                        sound.audioUrl
                                            ? "dictionary"
                                            : "browser-tts"
                                    }
                                />
                                {sound.audioSourceUrl && (
                                    <SourceLink href={sound.audioSourceUrl}>Nguồn bản thu</SourceLink>
                                )}
                            </div>
                        ))}

                        {entry.pronunciations.length === 0 && (
                            <PronunciationButton
                                word={word}
                                language={language}
                                audioProvider="browser-tts"
                            />
                        )}

                        {!entry.pronunciations.some((sound) => sound.ipa) && (
                            <p className="text-xs text-slate-500">
                                Chưa có IPA xác minh cho mục này.
                            </p>
                        )}

                        {!entry.pronunciations.some((sound) => sound.audioUrl) && (
                            <p className="text-xs text-slate-500">
                                Chưa có bản thu từ điển cho mục này.
                            </p>
                        )}
                    </div>
                </section>
            ))}

            <SourceLink href={sourceUrl}>Wiktionary qua WiktApi</SourceLink>
        </>
    );
}

export function DictionaryWord(props: Props) {
    const [open, setOpen] = useState(false);

    const language: ReadingLanguage = props.entry
        ? props.entry.language
        : props.language;

    const pronunciationWord =
        props.word ??
        (
            typeof props.children === "string"
                ? props.children
                : ""
        );

    const { refs, floatingStyles, context } = useFloating({
        open,
        onOpenChange: setOpen,
        placement: "bottom-start",
        whileElementsMounted: autoUpdate,
        middleware: [offset(8), flip(), shift({ padding: 12 })],
    });
    const setReferenceRef = useCallback(
        (node: HTMLElement | null) => refs.setReference(node),
        [refs],
    );
    const setFloatingRef = useCallback(
        (node: HTMLElement | null) => refs.setFloating(node),
        [refs],
    );

    const hover = useHover(context, {
        mouseOnly: true,
        delay: { open: 200, close: 120 },
        // Giữ thẻ mở khi người dùng di chuột sang nút nghe.
        handleClose: safePolygon(),
    });

    const focus = useFocus(context);
    const click = useClick(context);
    const dismiss = useDismiss(context);
    const role = useRole(context, { role: "dialog" });

    const { getReferenceProps, getFloatingProps } = useInteractions([
        hover, focus, click, dismiss, role,
    ]);

    return (
        <>
            <button
                ref={setReferenceRef}
                type="button"
                lang={language}
                className="inline rounded-sm text-inherit hover:bg-violet-100 focus-visible:outline-violet-600"
                {...getReferenceProps()}
            >
                {props.children}
            </button>

            {open && (
                <FloatingPortal>
                    <FloatingFocusManager context={context} modal={false} initialFocus={-1}>
                        <div
                            ref={setFloatingRef}
                            style={floatingStyles}
                            className="z-50 max-h-[65vh] w-80 max-w-[calc(100vw-24px)] space-y-3 overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 text-left text-sm leading-6 text-slate-900 shadow-lg"
                            {...getFloatingProps({ "aria-label": "Nghĩa và phát âm" })}
                        >
                            <div className="flex items-start justify-between gap-3">
                                <strong lang={language} className="break-words text-lg">
                                    {props.children}
                                </strong>

                            </div>


                            {props.entry ? (
                                <div className="space-y-3">

                                    {/* 1. Từ loại */}

                                    <p className="font-semibold text-violet-800">
                                        {props.entry.partOfSpeechVi}
                                    </p>

                                    {/* 2. Nghĩa tiếng Việt */}

                                    <p className="text-slate-800">
                                        {props.entry.meaningVi}
                                    </p>

                                    {/* 3. Phiên âm IPA */}

                                    {(props.entry.ipa || props.entry.accent) && (
                                        <div className="flex flex-wrap items-center gap-2">

                                            {props.entry.ipa && (
                                                <span className="font-medium">
                                                    {props.entry.ipa}
                                                </span>
                                            )}

                                            {props.entry.accent && (
                                                <span className="text-xs text-slate-500">
                                                    {props.entry.accent}
                                                </span>
                                            )}

                                        </div>
                                    )}

                                    {/* 4. Phát âm — V5.2 */}

                                    {pronunciationWord.trim() && (
                                        <PronunciationButton
                                            key={JSON.stringify([
                                                pronunciationWord,
                                                language,
                                                props.entry.audioUrl,
                                                props.entry.audioProvider,
                                                props.entry.accent,
                                            ])}
                                            word={pronunciationWord}
                                            language={language}
                                            accent={props.entry.accent}
                                            audioUrl={props.entry.audioUrl}
                                            audioProvider={props.entry.audioProvider}
                                        />
                                    )}

                                    {/* 5. Câu ví dụ */}

                                    {props.entry.example && (
                                        <div className="space-y-1 rounded-lg bg-slate-50 p-2.5">

                                            <p className="text-xs font-medium text-slate-500">
                                                Ví dụ
                                            </p>

                                            <p
                                                lang={language}
                                                className="italic text-slate-600"
                                            >
                                                {props.entry.example}
                                            </p>

                                        </div>
                                    )}

                                    {/* 6. Nguồn tri thức */}

                                    <div className="border-t border-slate-200 pt-2">
                                        <p className="text-xs font-medium text-violet-700">
                                            Kho tri thức Alice
                                        </p>
                                    </div>

                                </div>
                            ) : (
                                <LiveLookup
                                    key={`${props.language}:${props.word}`}
                                    word={props.word}
                                    language={props.language}
                                />
                            )}

                        </div>
                    </FloatingFocusManager>
                </FloatingPortal>
            )}
        </>
    );
}