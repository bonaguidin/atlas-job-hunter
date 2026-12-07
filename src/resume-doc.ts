import { frame as defaultFrame, type Frame, type Tailored } from "./tailor";

/** A styled run of text. */
export interface Run {
  text: string;
  bold?: boolean;
  italic?: boolean;
}

/** Layout blocks shared by the PDF and Word renderers. */
export type Block =
  | { kind: "name"; text: string }
  | { kind: "contact"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "role"; left: string; right: string; sub: string }
  | { kind: "bullet"; runs: Run[] }
  | { kind: "para"; runs: Run[] };

/** Turns the tailored content plus the fixed frame into an ordered list of blocks. */
export function buildBlocks(t: Tailored, fr: Frame = defaultFrame): Block[] {
  const out: Block[] = [
    { kind: "name", text: fr.name },
    { kind: "contact", text: fr.contact.join(" | ") },
  ];
  if (t.summary.trim()) {
    out.push({ kind: "heading", text: "Summary" }, { kind: "para", runs: [{ text: t.summary.trim() }] });
  }

  // Roles print in frame order, so dates stay chronological whatever the model returns.
  const roles = fr.roles
    .map((r) => ({ r, e: t.experience.find((e) => e.role_id === r.id) }))
    .filter((x) => x.e && x.e.bullets.length);
  if (roles.length) {
    out.push({ kind: "heading", text: "Experience" });
    for (const { r, e } of roles) {
      out.push({ kind: "role", left: r.org, right: r.dates, sub: r.title });
      for (const b of e!.bullets) out.push({ kind: "bullet", runs: [{ text: b.text }] });
    }
  }

  if (t.projects.length) {
    out.push({ kind: "heading", text: "Projects" });
    for (const p of t.projects) {
      const proj = fr.projects.find((x) => x.id === p.project_id);
      if (!proj) continue;
      out.push({
        kind: "bullet",
        runs: [{ text: proj.name, bold: true }, { text: ` (${proj.detail}): `, italic: false }, { text: p.text }],
      });
    }
  }

  if (t.recognition.length) {
    out.push({ kind: "heading", text: "Recognition" });
    for (const r of t.recognition) out.push({ kind: "bullet", runs: [{ text: r.text }] });
  }

  const education = fr.education ?? [];
  if (education.length) {
    out.push({ kind: "heading", text: "Education" });
    for (const e of education) out.push({ kind: "para", runs: [{ text: e }] });
  }

  const skills = t.skills.filter((s) => s.items.length);
  if (skills.length || t.certifications.length) {
    out.push({ kind: "heading", text: "Skills and certifications" });
    for (const s of skills) out.push({ kind: "bullet", runs: [{ text: `${s.category}: `, bold: true }, { text: s.items.join(", ") }] });
    if (t.certifications.length) {
      out.push({ kind: "bullet", runs: [{ text: "Certifications: ", bold: true }, { text: t.certifications.join("; ") }] });
    }
  }
  return out;
}

/** "Casey_Lin_Resume_Acme_Product_Ops" style file stem. */
export function fileStem(name: string, company: string, title: string): string {
  const clean = (s: string) =>
    s
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .split(/\s+/)
      .slice(0, 4)
      .join("_");
  return [clean(name), "Resume", clean(company), clean(title)].filter(Boolean).join("_").slice(0, 90);
}
