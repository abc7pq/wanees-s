import type { Metadata } from "next";
import { BrandLogo } from "@/components/Brand";
import { BackLink } from "./BackLink";
import styles from "./team.module.css";

export const metadata: Metadata = {
  title: "فريق العمل | ونيس",
  description: "الفريق الذي بنى ونيس، المرشد الذكي لزوار الفعاليات.",
};

// The team as its members describe themselves. Each member's own LinkedIn page and WhatsApp number.
const TEAM = [
  { photo: "mansour", name: "منصور الضبيان", roles: ["Project Lead", "AI Solutions Architect"], linkedin: "https://www.linkedin.com/in/mansour-al-dhabyan-1b567b351", whatsapp: "966594005298" },
  { photo: "saleh", name: "صالح الدايود", roles: ["Product Management", "Design & Technology"], linkedin: "https://www.linkedin.com/in/saleh-al-dayoud", whatsapp: "966590300812" },
  { photo: "abdulrahman", name: "عبدالرحمن الصقري", roles: ["Cyber Security", "AI Engineer"], linkedin: "https://www.linkedin.com/in/abdulrahman-alanazi-4ab2b035b", whatsapp: "966531594547" },
  { photo: "riyadh", name: "رياض الهايل", roles: ["Researcher", "Quality Engineer"], linkedin: "https://www.linkedin.com/in/riyadh-al-hail-72715b381", whatsapp: "966545541870" },
];

function LinkedInMark() {
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path fill="currentColor" d="M4.98 3.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM3 9.75h4v11.5H3V9.75Zm6.5 0h3.8v1.6h.06c.53-1 1.83-1.9 3.76-1.9 4.02 0 4.88 2.5 4.88 5.9v5.9h-4v-5.2c0-1.3-.03-2.9-1.82-2.9-1.82 0-2.1 1.36-2.1 2.8v5.3h-4V9.75Z" /></svg>;
}
function WhatsAppMark() {
  return <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12.04 2a9.9 9.9 0 0 0-8.5 15l-1.4 5 5.2-1.36A9.93 9.93 0 1 0 12.04 2Zm0 1.8a8.12 8.12 0 0 1 6.9 12.4 8.13 8.13 0 0 1-10.9 2.9l-.37-.2-3.08.8.83-3-.24-.4A8.12 8.12 0 0 1 12.04 3.8Zm-3.5 4.3c-.2 0-.5.07-.75.35-.26.28-.98.96-.98 2.34s1 2.71 1.14 2.9c.14.19 1.95 3.1 4.8 4.22 2.37.93 2.85.75 3.37.7.51-.05 1.66-.68 1.9-1.33.23-.66.23-1.22.16-1.34-.07-.12-.26-.19-.54-.33-.28-.14-1.66-.82-1.92-.91-.26-.1-.44-.14-.63.14-.19.28-.72.9-.89 1.1-.16.18-.33.2-.6.07-.29-.14-1.2-.44-2.27-1.4a8.5 8.5 0 0 1-1.57-1.96c-.17-.28-.02-.43.12-.57.13-.13.28-.33.42-.5.14-.16.19-.28.28-.47.1-.18.05-.35-.02-.49-.07-.14-.62-1.53-.87-2.1-.22-.5-.45-.5-.63-.51l-.55-.01Z" /></svg>;
}

export default function TeamPage() {
  return (
    <main className={styles.page} dir="rtl" lang="ar">
      <div className={styles.sky} aria-hidden="true"><i /><i /><i /></div>
      <header className={styles.top}>
        <BackLink className={styles.back} />
        <BrandLogo variant="white" />
      </header>
      <section className={styles.intro}>
        <p className={styles.kicker}>فريق العمل</p>
        <h1>العقول اللي <span>ورا ونيس</span></h1>
        <p>أربعة جمعتهم فكرة وحدة: زيارتك للفعالية تكون أسهل وأمتع.</p>
      </section>
      <ol className={styles.grid}>
        {TEAM.map((member, index) => (
          <li key={member.photo} className={styles.card} style={{ ["--i" as string]: index }}>
            <div className={styles.photo}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/team/${member.photo}.webp`} alt={member.name} width={640} height={800} loading={index < 2 ? "eager" : "lazy"} />
              <span className={styles.number} aria-hidden="true">{String(index + 1).padStart(2, "0")}</span>
            </div>
            <div className={styles.body}>
              <h2>{member.name}</h2>
              <ul className={styles.roles} dir="ltr" lang="en" aria-label="التخصص">
                {member.roles.map((role) => <li key={role}>{role}</li>)}
              </ul>
              <div className={styles.actions}>
                <a className={styles.whatsapp} href={`https://wa.me/${member.whatsapp}`} target="_blank" rel="noopener noreferrer" aria-label={`واتساب ${member.name} (يفتح في نافذة جديدة)`}><WhatsAppMark /><span>واتساب</span></a>
                <a className={styles.linkedin} href={member.linkedin} target="_blank" rel="noopener noreferrer" aria-label={`${member.name} على لينكدإن (يفتح في نافذة جديدة)`}><LinkedInMark /><span>LinkedIn</span></a>
              </div>
            </div>
          </li>
        ))}
      </ol>
    </main>
  );
}
