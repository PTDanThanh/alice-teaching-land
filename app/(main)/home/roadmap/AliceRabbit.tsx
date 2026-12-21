import { Alice } from "next/font/google";
import styles from "./AliceRabbit.module.css";

interface AliceRabbitProps {
    // Điều khiển chuyển động chân và tay
    running: boolean;

    // side: tư thế nhìn ngang dành cho desktop
    // front: tư thế nhìn chếch phía trước dành cho mobile
    pose?: "side" | "front" | "back";
}

export default function AliceRabbit({
    running,
    pose = "side"
}: AliceRabbitProps) {

    //Mobile sử dụng tư thế quay người vê phía trước
    if (pose === "front") {
        return <AliceRabbitFront running={running} />;
    }
    if (pose === "back") {
        return <AliceRabbitBack running={running} />;
    }
    return (
        <g
            className={`
                ${styles.rabbit}
                ${running ? styles.running : ""}
            `}
            stroke="#10163F"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            {/* =====================================
                1. CHÂN PHÍA SAU
                Vẽ trước để nằm phía sau cơ thể.
            ===================================== */}

            <g className={styles.backLeg}>
                <path
                    d="
                        M 67 127
                        Q 61 140 63 151
                        Q 64 157 74 157
                        L 85 157
                        Q 94 157 94 151
                        Q 94 145 84 144
                        L 84 129
                        Z
                    "
                    fill="#E9EDFA"
                />
            </g>

            {/* =====================================
                2. TAY PHÍA SAU
            ===================================== */}

            <g className={styles.backArm}>
                <path
                    d="
                        M 91 101
                        Q 104 110 115 102
                        Q 123 97 127 104
                        Q 131 111 121 117
                        Q 105 128 89 117
                        Z
                    "
                    fill="#EEF2FF"
                />
            </g>

            {/* =====================================
                3. ĐUÔI THỎ
            ===================================== */}

            <circle
                cx="48"
                cy="130"
                r="11"
                fill="white"
                className={styles.tail}
            />

            {/* =====================================
                4. THÂN THỎ
            ===================================== */}

            <g className={styles.body}>
                <path
                    d="
                        M 66 91
                        Q 48 102 51 124
                        Q 53 143 77 145
                        Q 102 146 108 128
                        Q 116 109 96 94
                        Z
                    "
                    fill="#FFFFFF"
                />

                {/* Phần bụng tạo chiều sâu nhẹ */}
                <ellipse
                    cx="89"
                    cy="125"
                    rx="13"
                    ry="12"
                    fill="#F1F5FF"
                    stroke="none"
                />

                {/* =================================
                    5. BA LÔ MÀU TÍM
                ================================= */}

                <g className={styles.backpack}>
                    {/* Quai đeo ba lô */}

                    <path
                        d="
                            M 62 97
                            Q 92 81 96 108
                            Q 100 128 78 131
                        "
                        fill="none"
                        stroke="#15163F"
                        strokeWidth="10"
                    />

                    <path
                        d="
                            M 62 97
                            Q 92 81 96 108
                            Q 100 128 78 131
                        "
                        fill="none"
                        stroke="#9333EA"
                        strokeWidth="5"
                    />

                    {/* Túi ba lô */}

                    <rect
                        x="35"
                        y="94"
                        width="39"
                        height="43"
                        rx="12"
                        fill="#7C3AED"
                        transform="rotate(12 55 115)"
                    />

                    {/* Nắp ba lô */}

                    <rect
                        x="37"
                        y="94"
                        width="37"
                        height="22"
                        rx="9"
                        fill="#A855F7"
                        transform="rotate(12 55 115)"
                    />

                    {/* Khóa ba lô */}

                    <rect
                        x="48"
                        y="110"
                        width="10"
                        height="10"
                        rx="2"
                        fill="#FACC15"
                        strokeWidth="2.5"
                        transform="rotate(12 53 115)"
                    />
                </g>

                {/* =================================
                    6. ĐẦU THỎ
                ================================= */}

                <g className={styles.head}>

                    {/* ---------------------------
                        Hai tai thỏ
                    --------------------------- */}

                    <g className={styles.ears}>

                        {/* Tai phía sau */}

                        <path
                            d="
                                M 79 55
                                C 43 35 32 3 52 4
                                C 71 3 89 29 94 51
                                Z
                            "
                            fill="#FFFFFF"
                        />

                        {/* Lòng tai phía sau */}

                        <path
                            d="
                                M 79 45
                                Q 45 18 54 14
                                Q 65 10 85 45
                                Z
                            "
                            fill="#FDA4AF"
                            stroke="none"
                        />

                        {/* Tai phía trước */}

                        <path
                            d="
                                M 77 60
                                C 41 61 10 46 16 29
                                C 23 11 63 30 82 48
                                Z
                            "
                            fill="#FFFFFF"
                        />

                        {/* Lòng tai phía trước */}

                        <path
                            d="
                                M 68 51
                                Q 25 48 26 34
                                Q 33 23 68 47
                                Z
                            "
                            fill="#FDA4AF"
                            stroke="none"
                        />
                    </g>

                    {/* ---------------------------
                        Khuôn mặt
                    --------------------------- */}

                    <path
                        d="
                            M 65 48
                            C 84 33 111 38 126 56
                            C 143 77 132 101 108 106
                            C 83 112 56 104 53 82
                            Q 48 62 65 48
                            Z
                        "
                        fill="#FFFFFF"
                    />

                    {/* Má hồng bên trái */}

                    <ellipse
                        cx="80"
                        cy="84"
                        rx="8"
                        ry="6"
                        fill="#FDA4AF"
                        stroke="none"
                    />

                    {/* Má hồng bên phải */}

                    <ellipse
                        cx="126"
                        cy="76"
                        rx="5"
                        ry="6"
                        fill="#FDA4AF"
                        stroke="none"
                    />

                    {/* ---------------------------
                        Hai mắt
                    --------------------------- */}

                    <g className={styles.eyes}>

                        {/* Mắt trái */}

                        <ellipse
                            cx="88"
                            cy="72"
                            rx="4.5"
                            ry="5.5"
                            fill="#10163F"
                            stroke="none"
                        />

                        <circle
                            cx="89"
                            cy="70"
                            r="1.5"
                            fill="#FFFFFF"
                            stroke="none"
                        />

                        {/* Mắt phải */}

                        <ellipse
                            cx="117"
                            cy="64"
                            rx="4"
                            ry="5"
                            fill="#10163F"
                            stroke="none"
                        />

                        <circle
                            cx="118"
                            cy="62"
                            r="1.4"
                            fill="#FFFFFF"
                            stroke="none"
                        />
                    </g>

                    {/* Mũi */}

                    <ellipse
                        cx="106"
                        cy="73"
                        rx="3"
                        ry="2"
                        fill="#10163F"
                        stroke="none"
                    />

                    {/* Miệng cười */}

                    <path
                        d="
                            M 98 80
                            Q 107 85 115 77
                            Q 115 94 106 93
                            Q 100 91 98 80
                            Z
                        "
                        fill="#881337"
                        strokeWidth="2.5"
                    />

                    {/* Lưỡi */}

                    <path
                        d="
                            M 103 88
                            Q 107 84 112 87
                            Q 108 95 103 88
                        "
                        fill="#FB7185"
                        stroke="none"
                    />

                    {/* ---------------------------
                        Nơ dâu tây nhỏ
                    --------------------------- */}

                    <g strokeWidth="2">

                        <path
                            d="
                                M 66 49
                                Q 49 42 53 56
                                Q 56 62 66 52
                                Z
                            "
                            fill="#BE455B"
                        />

                        <path
                            d="
                                M 68 48
                                Q 79 33 83 46
                                Q 84 54 68 52
                                Z
                            "
                            fill="#BE455B"
                        />

                        <path
                            d="
                                M 66 47
                                Q 57 36 67 40
                                Q 74 33 73 42
                                Z
                            "
                            fill="#86A873"
                        />

                        <path
                            d="
                                M 62 48
                                Q 64 43 68 46
                                Q 76 42 73 51
                                L 68 56
                                Q 62 54 62 48
                                Z
                            "
                            fill="#B83B51"
                        />
                    </g>
                </g>

                {/* =================================
                    7. TAY PHÍA TRƯỚC
                ================================= */}

                <g className={styles.frontArm}>
                    <path
                        d="
                            M 84 105
                            Q 89 118 101 117
                            Q 112 112 116 119
                            Q 119 126 108 130
                            Q 88 136 77 116
                        "
                        fill="#FFFFFF"
                    />
                </g>
            </g>

            {/* =====================================
                8. CHÂN PHÍA TRƯỚC
                Vẽ sau cùng để nằm phía trước thân.
            ===================================== */}

            <g className={styles.frontLeg}>
                <path
                    d="
                        M 76 133
                        Q 73 145 76 153
                        Q 78 159 89 159
                        L 101 159
                        Q 110 158 109 152
                        Q 109 146 98 145
                        L 96 132
                    "
                    fill="#FFFFFF"
                />

                {/* Chi tiết bàn chân */}

                <path
                    d="
                        M 100 151
                        Q 103 153 102 158
                    "
                    fill="none"
                    strokeWidth="2"
                />
            </g>
        </g>
    );
}
// ======================================================
// ALICE RABBIT MOBILE
// Tư thế nhìn chếch về phía trước
// ======================================================

function AliceRabbitFront({
    running,
}: {
    running: boolean;
}) {
    return (
        <g
            className={`
        ${styles.rabbit}
        ${running ? styles.running : ""}
      `}
            stroke="#10163F"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
        >

            {/* ==========================================
          1. ĐUÔI THỎ
          Nằm khuất một phần phía sau cơ thể
      ========================================== */}

            <circle
                cx="43"
                cy="127"
                r="10"
                fill="#FFFFFF"
                className={styles.tail}
            />

            {/* ==========================================
          2. CHÂN PHÍA SAU
          Hai chân tách nhau để tạo góc nhìn trước
      ========================================== */}

            <g className={styles.backLeg}>
                <path
                    d="
            M 57 128
            Q 49 139 50 150
            Q 50 157 60 157
            L 72 157
            Q 81 156 80 149
            Q 79 144 71 143
            L 73 130
            Z
          "
                    fill="#E9EDFA"
                />

                {/* Chi tiết bàn chân */}

                <path
                    d="
            M 68 150
            Q 71 153 70 157
          "
                    fill="none"
                    strokeWidth="2"
                />
            </g>

            {/* ==========================================
          3. TAY PHÍA SAU
      ========================================== */}

            <g className={styles.backArm}>
                <path
                    d="
            M 97 100
            Q 110 102 115 114
            Q 121 125 112 129
            Q 103 132 98 122
            L 90 110
            Z
          "
                    fill="#EEF2FF"
                />
            </g>

            {/* ==========================================
          4. THÂN VÀ BALO
      ========================================== */}

            <g className={styles.body}>

                {/* Balo nằm phía sau lưng */}

                <g className={styles.backpack}>

                    {/* Túi balo */}

                    <rect
                        x="32"
                        y="95"
                        width="39"
                        height="42"
                        rx="12"
                        fill="#7C3AED"
                    />

                    {/* Nắp balo */}

                    <rect
                        x="32"
                        y="95"
                        width="38"
                        height="21"
                        rx="9"
                        fill="#A855F7"
                    />

                    {/* Khóa balo */}

                    <rect
                        x="43"
                        y="110"
                        width="10"
                        height="10"
                        rx="2"
                        fill="#FACC15"
                        strokeWidth="2.5"
                    />

                </g>

                {/* ======================================
            5. THÂN THỎ
            Thân hướng về phía trước nhiều hơn
        ====================================== */}

                <path
                    d="
            M 61 91
            Q 45 102 48 125
            Q 50 143 76 145
            Q 103 146 108 126
            Q 113 103 95 92
            Z
          "
                    fill="#FFFFFF"
                />

                {/* Bụng thỏ nằm gần giữa cơ thể */}

                <ellipse
                    cx="82"
                    cy="124"
                    rx="18"
                    ry="15"
                    fill="#F1F5FF"
                    stroke="none"
                />

                {/* ======================================
            6. QUAI ĐEO BALO
        ====================================== */}

                {/* Quai bên trái */}

                <path
                    d="
            M 57 97
            Q 68 108 64 127
          "
                    fill="none"
                    stroke="#10163F"
                    strokeWidth="10"
                />

                <path
                    d="
            M 57 97
            Q 68 108 64 127
          "
                    fill="none"
                    stroke="#9333EA"
                    strokeWidth="5"
                />

                {/* Quai bên phải */}

                <path
                    d="
            M 96 99
            Q 102 110 98 122
          "
                    fill="none"
                    stroke="#10163F"
                    strokeWidth="8"
                />

                <path
                    d="
            M 96 99
            Q 102 110 98 122
          "
                    fill="none"
                    stroke="#9333EA"
                    strokeWidth="4"
                />

                {/* ======================================
            7. ĐẦU THỎ
        ====================================== */}

                <g className={styles.head}>

                    {/* ==================================
              8. HAI TAI THỎ
          ================================== */}

                    <g className={styles.ears}>

                        {/* Tai phía sau */}

                        <path
                            d="
                M 81 51
                C 70 28 75 3 89 4
                C 106 5 104 29 95 52
                Z
              "
                            fill="#FFFFFF"
                        />

                        {/* Lòng tai phía sau */}

                        <path
                            d="
                M 86 43
                Q 79 12 89 13
                Q 98 16 91 43
                Z
              "
                            fill="#FDA4AF"
                            stroke="none"
                        />

                        {/* Tai phía trước */}

                        <path
                            d="
                M 64 56
                C 40 48 21 20 34 10
                C 47 1 68 25 78 48
                Z
              "
                            fill="#FFFFFF"
                        />

                        {/* Lòng tai phía trước */}

                        <path
                            d="
                M 63 46
                Q 32 21 40 18
                Q 51 13 70 43
                Z
              "
                            fill="#FDA4AF"
                            stroke="none"
                        />

                    </g>

                    {/* ==================================
              9. KHUÔN MẶT GÓC NHÌN 3/4
          ================================== */}

                    <path
                        d="
              M 54 48
              C 73 34 103 36 119 52
              C 139 74 126 100 103 106
              C 76 113 47 104 42 83
              Q 37 61 54 48
              Z
            "
                        fill="#FFFFFF"
                    />

                    {/* Má hồng bên trái */}

                    <ellipse
                        cx="63"
                        cy="84"
                        rx="8"
                        ry="6"
                        fill="#FDA4AF"
                        stroke="none"
                    />

                    {/* Má hồng bên phải */}

                    <ellipse
                        cx="116"
                        cy="81"
                        rx="6"
                        ry="5"
                        fill="#FDA4AF"
                        stroke="none"
                    />

                    {/* ==================================
              10. HAI MẮT
          ================================== */}

                    <g className={styles.eyes}>

                        {/* Mắt trái */}

                        <ellipse
                            cx="72"
                            cy="71"
                            rx="4.5"
                            ry="5.5"
                            fill="#10163F"
                            stroke="none"
                        />

                        {/* Ánh sáng mắt trái */}

                        <circle
                            cx="73"
                            cy="69"
                            r="1.7"
                            fill="#FFFFFF"
                            stroke="none"
                        />

                        {/* Mắt phải */}

                        <ellipse
                            cx="108"
                            cy="69"
                            rx="4"
                            ry="5"
                            fill="#10163F"
                            stroke="none"
                        />

                        {/* Ánh sáng mắt phải */}

                        <circle
                            cx="109"
                            cy="67"
                            r="1.5"
                            fill="#FFFFFF"
                            stroke="none"
                        />

                    </g>

                    {/* ==================================
              11. MŨI VÀ MIỆNG
          ================================== */}

                    {/* Mũi nhỏ */}

                    <ellipse
                        cx="92"
                        cy="77"
                        rx="2.5"
                        ry="1.8"
                        fill="#10163F"
                        stroke="none"
                    />

                    {/* Miệng cười */}

                    <path
                        d="
              M 83 82
              Q 92 87 101 80
              Q 101 95 92 95
              Q 85 94 83 82
              Z
            "
                        fill="#881337"
                        strokeWidth="2.5"
                    />

                    {/* Lưỡi */}

                    <path
                        d="
              M 88 90
              Q 93 86 98 89
              Q 93 96 88 90
            "
                        fill="#FB7185"
                        stroke="none"
                    />

                    {/* ==================================
              12. NƠ DÂU TÂY
              Giữ thiết kế nơ ban đầu
          ================================== */}

                    <g
                        strokeWidth="2"
                        transform="translate(-9 -2)"
                    >

                        <path
                            d="
                M 66 49
                Q 49 42 53 56
                Q 56 62 66 52
                Z
              "
                            fill="#BE455B"
                        />

                        <path
                            d="
                M 68 48
                Q 79 33 83 46
                Q 84 54 68 52
                Z
              "
                            fill="#BE455B"
                        />

                        <path
                            d="
                M 66 47
                Q 57 36 67 40
                Q 74 33 73 42
                Z
              "
                            fill="#86A873"
                        />

                        <path
                            d="
                M 62 48
                Q 64 43 68 46
                Q 76 42 73 51
                L 68 56
                Q 62 54 62 48
                Z
              "
                            fill="#B83B51"
                        />

                    </g>
                </g>

                {/* ======================================
            13. TAY PHÍA TRƯỚC
        ====================================== */}

                <g className={styles.frontArm}>
                    <path
                        d="
              M 57 108
              Q 49 118 56 128
              Q 63 137 74 130
              Q 81 125 77 119
              Q 73 114 66 119
              L 66 111
            "
                        fill="#FFFFFF"
                    />
                </g>

            </g>

            {/* ==========================================
          14. CHÂN PHÍA TRƯỚC
      ========================================== */}

            <g className={styles.frontLeg}>

                <path
                    d="
            M 82 134
            Q 79 146 82 153
            Q 84 159 95 159
            L 106 159
            Q 115 157 111 150
            Q 108 144 100 145
            L 99 132
          "
                    fill="#FFFFFF"
                />

                {/* Chi tiết bàn chân */}

                <path
                    d="
            M 101 151
            Q 104 154 103 158
          "
                    fill="none"
                    strokeWidth="2"
                />

            </g>

        </g>
    );
}
// ======================================================
// ALICE RABBIT BACK
// Nhân vật thỏ Alice nhìn từ phía sau
// ======================================================

function AliceRabbitBack({
    running,
}: {
    running: boolean;
}) {
    return (
        <g
            className={`
        ${styles.rabbit}
        ${running ? styles.running : ""}
      `}
            stroke="#10163F"
            strokeWidth="3.5"
            strokeLinecap="round"
            strokeLinejoin="round"
        >

            {/* ==================================================
          1. CHÂN PHÍA SAU
          Vẽ trước để nằm phía sau cơ thể
      ================================================== */}

            <g className={styles.backLeg}>

                {/* Chân trái */}

                <path
                    d="
            M 56 128
            Q 51 139 52 149
            Q 51 157 61 158
            L 69 158
            Q 77 157 75 149
            L 73 132
            Z
          "
                    fill="#E9EDFA"
                />

                {/* Phần đệm chân */}

                <ellipse
                    cx="63"
                    cy="152"
                    rx="6"
                    ry="3"
                    fill="#FDA4AF"
                    stroke="none"
                />

            </g>

            {/* ==================================================
          2. TAY PHÍA SAU
      ================================================== */}

            <g className={styles.backArm}>

                <path
                    d="
            M 96 101
            Q 111 104 117 114
            Q 123 124 116 130
            Q 108 135 102 126
            L 92 112
            Z
          "
                    fill="#EEF2FF"
                />

            </g>

            {/* ==================================================
          3. THÂN THỎ NHÌN TỪ PHÍA SAU
      ================================================== */}

            <g className={styles.body}>

                <path
                    d="
            M 59 91
            Q 43 102 46 124
            Q 48 143 75 146
            Q 103 146 109 126
            Q 114 105 96 92
            Z
          "
                    fill="#FFFFFF"
                />

                {/* Bóng nhẹ phía dưới thân */}

                <path
                    d="
            M 50 128
            Q 70 142 103 128
            Q 96 145 75 143
            Q 56 142 50 128
          "
                    fill="#EEF2FF"
                    stroke="none"
                />

                {/* ==============================================
            4. PHẦN ĐẦU THỎ NHÌN TỪ PHÍA SAU
        ============================================== */}

                <g className={styles.head}>

                    {/* ==========================================
              5. HAI TAI THỎ
          ========================================== */}

                    <g className={styles.ears}>

                        {/* Tai bên phải */}

                        <path
                            d="
                M 80 51
                C 73 27 78 3 92 4
                C 109 6 105 30 94 53
                Z
              "
                            fill="#FFFFFF"
                        />

                        {/* Bóng nhẹ trên tai */}

                        <path
                            d="
                M 86 43
                Q 81 19 91 12
                Q 86 28 94 43
                Z
              "
                            fill="#E9EDFA"
                            stroke="none"
                        />

                        {/* Tai bên trái */}

                        <path
                            d="
                M 63 55
                C 40 47 20 20 34 10
                C 48 1 69 24 78 48
                Z
              "
                            fill="#FFFFFF"
                        />

                        {/* Bóng nhẹ phía sau tai */}

                        <path
                            d="
                M 62 45
                Q 36 25 40 17
                Q 46 33 69 44
                Z
              "
                            fill="#E9EDFA"
                            stroke="none"
                        />

                    </g>

                    {/* ==========================================
              6. PHÍA SAU ĐẦU THỎ

              Không vẽ mắt, mũi và miệng
              vì nhân vật đang quay lưng.
          ========================================== */}

                    <path
                        d="
              M 54 48
              C 72 34 102 36 118 52
              C 137 73 125 99 102 106
              C 75 113 46 104 41 83
              Q 36 61 54 48
              Z
            "
                        fill="#FFFFFF"
                    />

                    {/* Bóng phía dưới đầu */}

                    <path
                        d="
              M 45 82
              Q 62 105 98 99
              Q 114 97 124 84
              Q 117 105 91 107
              Q 57 110 45 82
            "
                        fill="#EEF2FF"
                        stroke="none"
                    />

                    {/* ==========================================
              7. NƠ DÂU TÂY NHÌN TỪ PHÍA SAU

              Giữ đặc điểm nhận diện của Alice.
          ========================================== */}

                    <g
                        strokeWidth="2"
                        transform="translate(-10 -3)"
                    >

                        {/* Cánh nơ bên trái */}

                        <path
                            d="
                M 66 49
                Q 49 42 53 56
                Q 56 62 66 52
                Z
              "
                            fill="#BE455B"
                        />

                        {/* Cánh nơ bên phải */}

                        <path
                            d="
                M 68 48
                Q 79 33 83 46
                Q 84 54 68 52
                Z
              "
                            fill="#BE455B"
                        />

                        {/* Lá dâu */}

                        <path
                            d="
                M 66 47
                Q 57 36 67 40
                Q 74 33 73 42
                Z
              "
                            fill="#86A873"
                        />

                        {/* Quả dâu */}

                        <path
                            d="
                M 62 48
                Q 64 43 68 46
                Q 76 42 73 51
                L 68 56
                Q 62 54 62 48
                Z
              "
                            fill="#B83B51"
                        />

                    </g>

                </g>

                {/* ==============================================
            8. TAY PHÍA TRƯỚC
        ============================================== */}

                <g className={styles.frontArm}>

                    <path
                        d="
              M 52 104
              Q 39 107 35 118
              Q 31 129 40 133
              Q 49 135 54 124
              L 60 111
              Z
            "
                        fill="#FFFFFF"
                    />

                </g>

                {/* ==============================================
            9. BALO TÍM NHÌN TỪ PHÍA SAU

            Khi quay lưng, balo trở thành
            chi tiết chính giữa cơ thể.
        ============================================== */}

                <g className={styles.backpack}>

                    {/* Quai xách phía trên balo */}

                    <path
                        d="
              M 63 101
              Q 63 89 75 89
              Q 87 89 87 101
            "
                        fill="none"
                        stroke="#10163F"
                        strokeWidth="8"
                    />

                    <path
                        d="
              M 63 101
              Q 63 89 75 89
              Q 87 89 87 101
            "
                        fill="none"
                        stroke="#A855F7"
                        strokeWidth="4"
                    />

                    {/* Thân balo */}

                    <rect
                        x="49"
                        y="96"
                        width="53"
                        height="43"
                        rx="13"
                        fill="#7C3AED"
                    />

                    {/* Bóng bên dưới balo */}

                    <path
                        d="
              M 53 123
              Q 76 135 98 123
              L 98 128
              Q 96 136 86 136
              L 64 136
              Q 54 136 53 128
              Z
            "
                        fill="#6D28D9"
                        stroke="none"
                    />

                    {/* Nắp balo */}

                    <path
                        d="
              M 50 107
              Q 50 96 63 96
              L 89 96
              Q 101 96 101 107
              L 100 112
              Q 77 124 51 112
              Z
            "
                        fill="#A855F7"
                    />

                    {/* Khóa balo màu vàng */}

                    <rect
                        x="70"
                        y="111"
                        width="11"
                        height="12"
                        rx="2"
                        fill="#FACC15"
                        strokeWidth="2.5"
                    />

                    {/* Ánh sáng trên khóa */}

                    <path
                        d="
              M 73 114
              L 78 114
            "
                        stroke="#FEF3C7"
                        strokeWidth="2"
                        fill="none"
                    />

                    {/* Đường chỉ trang trí balo */}

                    <path
                        d="
              M 59 129
              Q 76 133 92 129
            "
                        fill="none"
                        stroke="#C4B5FD"
                        strokeWidth="2"
                    />

                </g>

            </g>

            {/* ==================================================
          10. CHÂN PHÍA TRƯỚC
      ================================================== */}

            <g className={styles.frontLeg}>

                <path
                    d="
            M 84 135
            Q 82 145 83 152
            Q 85 159 94 159
            L 102 159
            Q 111 158 109 150
            Q 106 141 102 134
            Z
          "
                    fill="#FFFFFF"
                />

                {/* Đệm chân màu hồng */}

                <ellipse
                    cx="96"
                    cy="153"
                    rx="6"
                    ry="3"
                    fill="#FDA4AF"
                    stroke="none"
                />

            </g>

            {/* ==================================================
          11. ĐUÔI THỎ

          Khi nhìn từ phía sau,
          đuôi nằm dưới balo và giữa hai chân.
      ================================================== */}

            <g className={styles.tail}>

                <circle
                    cx="76"
                    cy="140"
                    r="10"
                    fill="#FFFFFF"
                />

                {/* Bóng nhẹ dưới đuôi */}

                <path
                    d="
            M 69 141
            Q 76 147 83 141
            Q 77 153 69 141
          "
                    fill="#E9EDFA"
                    stroke="none"
                />

            </g>

        </g>
    );
}

