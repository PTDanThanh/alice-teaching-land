import Image from "next/image";
import styles from "./Decoration.module.css";

export default function RoadmapDecoration() {
  return (
    <div className={styles.layer} aria-hidden="true">
      <Image src="/images/roadmap/start-sign.png" alt="" width={160} height={160} className={styles.start} />
      <Image src="/images/roadmap/finish-flag.png" alt="" width={160} height={160} className={styles.flag} />
      <Image src="/images/roadmap/airplane.png" alt="" width={100} height={100} className={styles.plane} />
    </div>
  );
}
