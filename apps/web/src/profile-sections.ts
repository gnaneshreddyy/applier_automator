import { levels, MAX_ROLES, roles } from "@applier/shared/roles";
import type { ProfileField } from "./server/services/profile.ts";

export interface Choice {
  id: string;
  label: string;
  group?: string;
}

interface BaseField {
  name: ProfileField;
  label: string;
  hint?: string;
  placeholder?: string;
}
interface TextField extends BaseField {
  type?: "text" | "email" | "tel" | "url" | "long";
  rows?: number;
  autoComplete?: string;
}
interface ChoiceSpec extends BaseField {
  type: "choice";
  options: readonly Choice[];
  max: number;
  ranked?: boolean;
}
export type FieldSpec = TextField | ChoiceSpec;

export interface ProfileSection {
  id: string;
  title: string;
  intro: string;
  fields: FieldSpec[];
}

/** One list drives both the first-run setup and the profile page, so they cannot drift apart. */
export const profileSections: ProfileSection[] = [
  {
    id: "contact",
    title: "How companies reach you",
    intro: "These go on your resume and application forms.",
    fields: [
      { name: "fullName", label: "Full name", autoComplete: "name" },
      {
        name: "contactEmail",
        label: "Your Gmail address",
        hint: "Goes on your applications. Emails to people at companies open in this account.",
        type: "email",
        autoComplete: "email",
      },
      { name: "phone", label: "Phone", hint: "With country code.", type: "tel", autoComplete: "tel", placeholder: "+91 98765 43210" },
      { name: "location", label: "Where you live", autoComplete: "address-level2", placeholder: "Hyderabad, India" },
    ],
  },
  {
    id: "links",
    title: "Your profiles",
    intro: "Paste the link to each one you have. Leave the rest empty.",
    fields: [
      { name: "linkedinUrl", label: "LinkedIn", type: "url", placeholder: "linkedin.com/in/you" },
      { name: "xUrl", label: "X", type: "url", placeholder: "x.com/you" },
      { name: "githubUrl", label: "GitHub", type: "url", placeholder: "github.com/you" },
      { name: "websiteUrl", label: "Portfolio or website", type: "url", placeholder: "you.dev" },
    ],
  },
  {
    id: "background",
    title: "What you've done",
    intro: "Be specific. Everything written for you is built from this, and nothing gets made up to fill gaps.",
    fields: [
      {
        name: "about",
        label: "About you",
        hint: "Projects, internships, what you built, what changed because of it, numbers if you have them.",
        type: "long",
        rows: 9,
      },
      { name: "education", label: "Education", hint: "College, degree, graduation month and year, CGPA if you share it.", type: "long", rows: 3 },
      { name: "skills", label: "Skills", hint: "Languages, frameworks and tools you could talk about in an interview.", type: "long", rows: 3 },
    ],
  },
  {
    id: "goals",
    title: "What you're looking for",
    intro: "Used to pick the right role when you send only a company name.",
    fields: [
      {
        name: "roles",
        label: "Roles",
        hint: "Most wanted first. Each one also covers the other titles companies use for it.",
        type: "choice",
        options: roles,
        max: MAX_ROLES,
        ranked: true,
        placeholder: "Choose roles",
      },
      { name: "levels", label: "Level", type: "choice", options: levels, max: levels.length, placeholder: "Choose one or more" },
      { name: "targetLocations", label: "Places", placeholder: "Bengaluru, Hyderabad, remote" },
      { name: "availability", label: "When you can start, and for how long", placeholder: "From May 2027, 6 months" },
      { name: "compensation", label: "Expected pay", hint: "What to put when a form asks." },
      {
        name: "workAuthorization",
        label: "Where you can work without a visa",
        hint: "Forms ask this often, and it has to be right.",
        placeholder: "India. Would need sponsorship elsewhere",
      },
    ],
  },
  {
    id: "voice",
    title: "How you write",
    intro: "Paste two or three messages or emails you wrote yourself. Drafts will follow the way you sound.",
    fields: [{ name: "writingSamples", label: "Samples", type: "long", rows: 10 }],
  },
];

export const fieldLabel = (name: ProfileField) => profileSections.flatMap((s) => s.fields).find((f) => f.name === name)?.label ?? name;
