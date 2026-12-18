
import test, { afterEach } from "node:test";
import assert from "node:assert/strict";

import {
    claimAudioSession,
    ownsAudioSession,
    releaseAudioSession,
    stopAudioSession,
    getActiveAudioChannel,
    stopAllReadingAudio,
} from "../../lib/reading/audio-coordinator";

afterEach(() => {
    stopAllReadingAudio();
});

test("registers a sentence audio session", () => {
    const session = claimAudioSession(
        "sentence",
        () => { },
    );

    assert.equal(
        ownsAudioSession(session),
        true,
    );

    assert.equal(
        getActiveAudioChannel(),
        "sentence",
    );
});

test("registers a word pronunciation session", () => {
    const session = claimAudioSession(
        "word",
        () => { },
    );

    assert.equal(
        ownsAudioSession(session),
        true,
    );

    assert.equal(
        getActiveAudioChannel(),
        "word",
    );
});

test("word pronunciation stops previous sentence audio", () => {
    let sentenceStopped = false;

    const sentenceSession = claimAudioSession(
        "sentence",
        () => {
            sentenceStopped = true;
        },
    );

    const wordSession = claimAudioSession(
        "word",
        () => { },
    );

    assert.equal(sentenceStopped, true);

    assert.equal(
        ownsAudioSession(sentenceSession),
        false,
    );

    assert.equal(
        ownsAudioSession(wordSession),
        true,
    );
});

test("sentence audio stops previous word pronunciation", () => {
    let wordStopped = false;

    const wordSession = claimAudioSession(
        "word",
        () => {
            wordStopped = true;
        },
    );

    const sentenceSession = claimAudioSession(
        "sentence",
        () => { },
    );

    assert.equal(wordStopped, true);

    assert.equal(
        ownsAudioSession(wordSession),
        false,
    );

    assert.equal(
        ownsAudioSession(sentenceSession),
        true,
    );
});

test("an outdated session cannot stop the current session", () => {
    let sentenceStopped = false;

    const oldSession = claimAudioSession(
        "word",
        () => { },
    );

    const currentSession = claimAudioSession(
        "sentence",
        () => {
            sentenceStopped = true;
        },
    );

    stopAudioSession(oldSession);

    assert.equal(sentenceStopped, false);

    assert.equal(
        ownsAudioSession(currentSession),
        true,
    );
});

test("an outdated session cannot release the current session", () => {
    const oldSession = claimAudioSession(
        "word",
        () => { },
    );

    const currentSession = claimAudioSession(
        "sentence",
        () => { },
    );

    releaseAudioSession(oldSession);

    assert.equal(
        ownsAudioSession(currentSession),
        true,
    );

    assert.equal(
        getActiveAudioChannel(),
        "sentence",
    );
});

test("stops audio when requested by the current owner", () => {
    let stopped = false;

    const session = claimAudioSession(
        "word",
        () => {
            stopped = true;
        },
    );

    stopAudioSession(session);

    assert.equal(stopped, true);

    assert.equal(
        getActiveAudioChannel(),
        null,
    );
});

test("releases a completed session without stopping it again", () => {
    let stopped = false;

    const session = claimAudioSession(
        "sentence",
        () => {
            stopped = true;
        },
    );

    releaseAudioSession(session);

    assert.equal(stopped, false);

    assert.equal(
        getActiveAudioChannel(),
        null,
    );
});

test("stops all active reading audio", () => {
    let stopped = false;

    claimAudioSession(
        "sentence",
        () => {
            stopped = true;
        },
    );

    stopAllReadingAudio();

    assert.equal(stopped, true);

    assert.equal(
        getActiveAudioChannel(),
        null,
    );
});

test("previous session cleanup cannot release a new session", () => {
    const previousSession = claimAudioSession(
        "sentence",
        () => {
            releaseAudioSession(previousSession);
        },
    );

    const nextSession = claimAudioSession(
        "word",
        () => { },
    );

    assert.equal(
        ownsAudioSession(nextSession),
        true,
    );

    assert.equal(
        getActiveAudioChannel(),
        "word",
    );
});

