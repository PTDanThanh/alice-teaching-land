"use client";

import { useCallback, useEffect, useId, useMemo, useState } from "react";
import RoadPath from "./roadmap/RoadPath";
import RoadmapDecoration from "./roadmap/RoadmapDecoration";
import AliceRunner from "./roadmap/AliceRunner";
import MaterialStation from "./roadmap/MaterialStation";
import MaterialPanel from "./roadmap/MaterialPanel";
import { labels, readMaterials, type Language, type Station, type Material } from "./roadmap/materials";
import s from "./roadmap/Roadmap.module.css";

const languages = { en: "Tiếng Anh", fr: "Tiếng Pháp" };

export default function DocumentSection() {
    const [language, setLanguage] = useState<Language>("en");
    const [data, setData] = useState<Material[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            try {
                const response = await
                    fetch("/api/materials?home=1", {
                        signal,
                        cache: "no-store",
                    });
                if (!response.ok) throw new Error(String(response.status));
                const rows = readMaterials(await response.json());
                if (!signal.aborted) setData(rows);
            } catch {
                if (!signal.aborted) setFailed(true);
            }
        }
        void load();
        return () => controller.abort();
    }, [attempt]);

    return (
        <section className={s.section} style={{ "--scene": `url("/images/roadmap/background-${language}.png")` } as React.CSSProperties} aria-label="Tài liệu học ngoại ngữ">
            <div className={s.banner}>
                <div className={s.toggle} role="group" aria-label="Ngôn ngữ tài liệu">
                    {(["en", "fr"] as const).map(id => (
                        <button key={id} type="button" aria-pressed={id === language}
                            onClick={() => setLanguage(id)}>{languages[id]}</button>
                    ))}
                </div>
                <h2>Tài liệu học <span>{language === "en" ? "tiếng Anh" : "tiếng Pháp"}</span></h2>
                <p>Chọn Word hoặc PDF để Alice dẫn bạn đến danh sách tài liệu.</p>
            </div>
            <Journey key={language} language={language} data={data} failed={failed}
                retry={() => { setFailed(false); setAttempt(n => n + 1); }} />
        </section>
    );
}

function Journey({ language, data, failed, retry }: {
    language: Language; data: Material[] | null; failed: boolean; retry: () => void;
}) {
    const id = useId();
    const [target, setTarget] = useState<Station | null>(null);
    const [arrived, setArrived] = useState<Station | null>(null);
    const [open, setOpen] = useState(false);
    const groups = useMemo(() => {
        const result: Record<Station, Material[]> = { word: [], pdf: [] };
        for (const row of data ?? []) if (row.language === language) result[row.type].push(row);
        return result;
    }, [data, language]);
    const arrive = useCallback((station: Station) => {
        setArrived(station);
        setOpen(true);
    }, []);
    function select(station: Station) {
        if (target === station) {
            if (arrived === station) setOpen(!open);
            return;
        }
        setOpen(false);
        setArrived(null);
        setTarget(station);
    }
    const active = open && target === arrived ? arrived : null;
    return (
        <>
            {/* =====================================
            VÙNG CHỨA ROADMAP
            position relative để làm mốc định vị
        ===================================== */}

            <div className={s.map}>

                {/* Đường SVG */}
                <RoadPath />

                {/* Máy bay, biển Start và cờ */}
                <RoadmapDecoration />

                {/* Thỏ Alice */}
                <AliceRunner
                    target={target}
                    arrive={arrive}
                />

                {/* Hai trạm tài liệu */}
                {(["word", "pdf"] as const).map((type) => (
                    <MaterialStation
                        key={type}
                        id={id}
                        type={type}
                        count={
                            data
                                ? groups[type].length
                                : undefined
                        }
                        failed={failed}
                        expanded={active === type}
                        moving={
                            target === type && !arrived
                        }
                        select={select}
                    />
                ))}

                {/* =====================================
                FLOATING POPOVER

                Chỉ render sau khi thỏ đã đến trạm.
                type xác định Word hoặc PDF.
            ===================================== */}

                {active && (
                    <MaterialPanel
                        key={active}
                        id={id}
                        type={active}
                        language={language}
                        rows={groups[active]}
                        loading={!data && !failed}
                        failed={failed}
                        close={() => {
                            setOpen(false);
                        }}
                    />
                )}

            </div>

            {/* Thông báo cho trình đọc màn hình */}
            <div
                className={s.sr}
                role="status"
            >
                {target && !arrived
                    ? "Alice đang tới " + labels[target]
                    : active
                        ? "Đã mở danh sách " + labels[active]
                        : ""}
            </div>

            {/* Xử lý lỗi API */}
            {failed && (
                <div
                    className={s.error}
                    role="alert"
                >
                    Chưa tải được tài liệu.

                    <button
                        type="button"
                        onClick={retry}
                    >
                        Thử lại
                    </button>
                </div>
            )}
        </>
    );
}
