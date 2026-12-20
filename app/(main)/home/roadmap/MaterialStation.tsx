import Image from "next/image";
import { labels, type Station } from "./materials";
import s from "./Roadmap.module.css";

interface Props {
    id: string;
    type: Station;
    count?: number;
    failed: boolean;
    moving: boolean;
    expanded: boolean;
    select: (type: Station) => void;
}

export default function MaterialStation({ id, type, count, failed, moving, expanded, select }: Props) {
    return (
        <button type="button" id={id + type} className={`${s.station} ${s[type]}`}
            aria-controls={id} aria-expanded={expanded} aria-busy={moving} onClick={() => select(type)}>
            <Image src={`/images/roadmap/${type}-v2.png`} alt="" width={180} height={180} />
            <span
                className={s.label}
                data-station-label
            >
                <strong>{labels[type]}</strong>
                <small>{moving ? "Đang đến…" : failed ? "Xem thư viện" :
                    count === undefined ? "Đang tải…" : `${count} tài liệu`}</small>
            </span>
        </button>
    );
}
