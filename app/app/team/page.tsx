import type { Metadata } from "next";
import { BrandLogo } from "@/components/Brand";
import { BackLink } from "./BackLink";
import styles from "./team.module.css";

export const metadata: Metadata = {
  title: "فريق العمل | ونيس",
  description: "الفريق الذي بنى ونيس، المرشد الذكي لزوار الفعاليات.",
};

// The team as its members describe themselves; each card opens that member's own LinkedIn page.
const TEAM = [
  { name: "منصور الضبيان", role: "Project Lead & AI Solutions Architect", linkedin: "https://www.linkedin.com/in/mansour-al-dhabyan-1b567b351" },
  { name: "صالح الدايود", role: "Product Management | Design & Technology", linkedin: "https://www.linkedin.com/in/saleh-al-dayoud" },
  { name: "عبدالرحمن الصقري", role: "Cyber Security | AI Engineer", linkedin: "https://www.linkedin.com/in/abdulrahman-alanazi-4ab2b035b" },
  { name: "رياض الهايل", role: "Researcher | Quality Engineer", linkedin: "https://www.linkedin.com/in/riyadh-al-hail-72715b381" },
];

function LinkedInMark() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9.75h4v11.5H3V9.75Zm6.5 0h3.8v1.6h.06c.53-1 1.83-1.9 3.76-1.9 4.02 0 4.88 2.5 4.88 5.9v5.9h-4v-5.2c0-1.3-.03-2.9-1.82-2.9-1.82 0-2.1 1.36-2.1 2.8v5.3h-4V9.75Z" />
    </svg>
  );
}

export default function TeamPage() {
  return (
    <main className={styles.page} dir="rtl" lang="ar">
      <header className={styles.top}>
        <BackLink className={styles.back} />
        <BrandLogo />
      </header>
      <section className={styles.intro}>
        <h1>فريق العمل</h1>
        <p>الفريق اللي بنى ونيس، مرشدك الذكي داخل الفعالية.</p>
      </section>
      <ul className={styles.list}>
        {TEAM.map((member) => (
          <li key={member.linkedin}>
            <a className={styles.card} href={member.linkedin} target="_blank" rel="noopener noreferrer" aria-label={`${member.name} على لينكدإن (يفتح في نافذة جديدة)`}>
              <span className={styles.avatar} aria-hidden="true">{member.name.trim()[0]}</span>
              <span className={styles.text}>
                <b>{member.name}</b>
                <span className={styles.role} dir="ltr" lang="en">{member.role}</span>
              </span>
              <span className={styles.linkedin}><LinkedInMark /><span>LinkedIn</span></span>
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}
