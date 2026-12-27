/**
 * The roles a person can choose from. A fixed list, so "SDE", "Backend Developer" and "Software Engineer,
 * Backend" all mean one thing to the code, and research can match a posting by meaning rather than by title.
 */
export interface Role {
  id: string;
  label: string;
  group: string;
  /** Other names companies use for the same job. */
  titles: string[];
  /** Skills that point to this role when they appear in a resume. */
  signals: string[];
}

const SOFTWARE = "Software";
const DATA = "Data and AI";
const PLATFORM = "Platform and security";
const OTHER = "Product and design";

export const roles = [
  {
    id: "software",
    label: "Software engineer (SDE)",
    group: SOFTWARE,
    titles: ["Software Development Engineer", "SDE", "SWE", "Software Developer", "Member of Technical Staff"],
    signals: [],
  },
  {
    id: "backend",
    label: "Backend",
    group: SOFTWARE,
    titles: ["Backend Engineer", "Backend Developer", "Server-side Engineer", "Java Developer", "API Engineer", "Software Engineer, Backend"],
    signals: [
      "java", "spring", "spring boot", "kafka", "rabbitmq", "microservices", "hibernate", "grpc", "redis", "postgresql", "postgres",
      "mysql", "golang", "go", "django", "fastapi", "flask", "node.js", "nodejs", "express", "express.js", "nestjs", "rest api",
      "rest apis", "distributed systems", ".net", "ruby on rails", "rust", "cassandra", "elasticsearch",
    ],
  },
  {
    id: "frontend",
    label: "Frontend",
    group: SOFTWARE,
    titles: ["Frontend Engineer", "Frontend Developer", "UI Engineer", "Web Developer", "React Developer"],
    signals: [
      "react", "react.js", "reactjs", "next.js", "nextjs", "redux", "angular", "vue", "vue.js", "svelte", "html", "css",
      "tailwind", "tailwind css", "typescript", "javascript", "bootstrap", "sass", "vite", "webpack",
    ],
  },
  {
    id: "fullstack",
    label: "Full-stack (MERN and similar)",
    group: SOFTWARE,
    titles: ["Full-stack Engineer", "Full-stack Developer", "MERN Developer", "MEAN Developer", "Web Developer", "Product Engineer"],
    signals: ["mern", "mern stack", "mean", "mean stack", "full stack", "full-stack", "fullstack", "mongodb", "mongoose", "prisma", "graphql", "supabase", "firebase"],
  },
  {
    id: "android",
    label: "Android",
    group: SOFTWARE,
    titles: ["Android Engineer", "Android Developer", "Mobile Engineer"],
    signals: ["android", "kotlin", "jetpack compose", "android studio", "room"],
  },
  {
    id: "ios",
    label: "iOS",
    group: SOFTWARE,
    titles: ["iOS Engineer", "iOS Developer", "Mobile Engineer"],
    signals: ["ios", "swift", "swiftui", "objective-c", "xcode"],
  },
  {
    id: "cross-platform",
    label: "Cross-platform mobile",
    group: SOFTWARE,
    titles: ["React Native Developer", "Flutter Developer", "Mobile App Developer"],
    signals: ["react native", "flutter", "dart", "expo"],
  },
  {
    id: "embedded",
    label: "Embedded and firmware",
    group: SOFTWARE,
    titles: ["Embedded Software Engineer", "Firmware Engineer", "IoT Engineer"],
    signals: ["embedded", "embedded c", "firmware", "rtos", "arduino", "stm32", "microcontrollers", "verilog"],
  },
  {
    id: "game",
    label: "Game development",
    group: SOFTWARE,
    titles: ["Game Developer", "Gameplay Engineer", "Unity Developer"],
    signals: ["unity", "unreal", "unreal engine", "godot", "opengl"],
  },
  {
    id: "blockchain",
    label: "Blockchain",
    group: SOFTWARE,
    titles: ["Blockchain Engineer", "Smart Contract Engineer", "Web3 Developer"],
    signals: ["solidity", "ethereum", "web3", "smart contracts", "hardhat"],
  },
  {
    id: "test",
    label: "Testing (SDET, QA)",
    group: SOFTWARE,
    titles: ["SDET", "QA Engineer", "Test Engineer", "Software Test Intern", "Automation Engineer", "Quality Engineer"],
    signals: ["selenium", "cypress", "playwright", "testng", "manual testing", "test automation", "appium"],
  },
  {
    id: "data-engineer",
    label: "Data engineer",
    group: DATA,
    titles: ["Data Engineer", "Analytics Engineer", "Big Data Engineer", "ETL Developer"],
    signals: ["spark", "apache spark", "pyspark", "airflow", "hadoop", "dbt", "snowflake", "bigquery", "etl", "databricks", "flink", "hive"],
  },
  {
    id: "data-analyst",
    label: "Data analyst",
    group: DATA,
    titles: ["Data Analyst", "Business Analyst", "BI Analyst", "Product Analyst"],
    signals: ["power bi", "tableau", "excel", "looker", "google analytics"],
  },
  {
    id: "data-scientist",
    label: "Data scientist",
    group: DATA,
    titles: ["Data Scientist", "Applied Scientist", "Decision Scientist"],
    signals: ["pandas", "numpy", "scikit-learn", "statistics", "matplotlib", "r", "hypothesis testing"],
  },
  {
    id: "ml",
    label: "Machine learning",
    group: DATA,
    titles: ["Machine Learning Engineer", "MLE", "Deep Learning Engineer", "Computer Vision Engineer", "NLP Engineer", "MLOps Engineer"],
    signals: ["pytorch", "tensorflow", "keras", "deep learning", "machine learning", "computer vision", "nlp", "opencv", "mlops", "xgboost", "hugging face"],
  },
  {
    id: "ai",
    label: "AI and LLM applications",
    group: DATA,
    titles: ["AI Engineer", "Generative AI Engineer", "LLM Engineer", "Applied AI Engineer", "Agent Engineer"],
    signals: ["llm", "llms", "langchain", "langgraph", "rag", "generative ai", "genai", "prompt engineering", "vector database", "openai", "claude", "ai agents"],
  },
  {
    id: "devops",
    label: "DevOps, platform and SRE",
    group: PLATFORM,
    titles: ["DevOps Engineer", "Platform Engineer", "Site Reliability Engineer", "SRE", "Infrastructure Engineer"],
    signals: ["kubernetes", "terraform", "ansible", "jenkins", "helm", "prometheus", "grafana", "argocd", "ci/cd"],
  },
  {
    id: "cloud",
    label: "Cloud engineer",
    group: PLATFORM,
    titles: ["Cloud Engineer", "Cloud Developer", "AWS Engineer", "Solutions Architect"],
    signals: ["aws lambda", "ec2", "cloudformation", "azure devops", "google cloud", "serverless"],
  },
  {
    id: "security",
    label: "Security",
    group: PLATFORM,
    titles: ["Security Engineer", "Application Security Engineer", "SOC Analyst", "Penetration Tester"],
    signals: ["penetration testing", "burp suite", "owasp", "siem", "nmap", "metasploit", "cryptography", "wireshark"],
  },
  {
    id: "product",
    label: "Product manager",
    group: OTHER,
    titles: ["Associate Product Manager", "APM", "Product Manager", "Product Intern"],
    signals: ["product management", "product strategy", "user research", "roadmapping", "jira"],
  },
  {
    id: "design",
    label: "UI/UX design",
    group: OTHER,
    titles: ["Product Designer", "UX Designer", "UI Designer", "Interaction Designer"],
    signals: ["figma", "wireframing", "prototyping", "adobe xd", "ux design", "ui design"],
  },
] as const satisfies readonly Role[];

/** Beyond this a list of preferences stops saying anything. */
export const MAX_ROLES = 6;

export type RoleId = (typeof roles)[number]["id"];
export const roleIds = roles.map((role) => role.id) as [RoleId, ...RoleId[]];

export const levels = [
  { id: "internship", label: "Internship" },
  { id: "new-grad", label: "New graduate" },
  { id: "junior", label: "Full-time, up to 2 years' experience" },
  { id: "mid", label: "Full-time, 2 to 5 years" },
  { id: "senior", label: "Full-time, 5 years or more" },
] as const;
export type LevelId = (typeof levels)[number]["id"];
export const levelIds = levels.map((level) => level.id) as [LevelId, ...LevelId[]];

export const roleById = (id: RoleId): Role => roles.find((role) => role.id === id)!;
export const levelLabel = (id: LevelId) => levels.find((level) => level.id === id)!.label;

/** True when the term stands on its own: "java" is not in "javascript", and "go" is not in "google". */
export function mentions(text: string, term: string) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9+#.])${escaped}(?![a-z0-9+#]|\\.[a-z])`, "i").test(text);
}

const MIN_SIGNALS = 2;
const MAX_SUGGESTIONS = 3;

/** Best guesses from a list of skills, strongest first. Meant to be shown for the person to correct. */
export function suggestRoles(skills: string): RoleId[] {
  const count = (role: Role) => role.signals.filter((signal) => mentions(skills, signal)).length;
  const scores = new Map<RoleId, number>(roles.map((role) => [role.id, count(role)]));
  const [front, back, full] = [scores.get("frontend")!, scores.get("backend")!, scores.get("fullstack")!];

  // Full-stack is the overlap of the other two, so it is judged by balance rather than by its own few signals.
  const smaller = Math.min(front, back);
  const isBalanced = smaller >= 2 && smaller * 2 >= Math.max(front, back);
  const namesIt = ["mern", "mean", "full stack", "full-stack", "fullstack"].some((term) => mentions(skills, term));
  if (namesIt || (isBalanced && full > 0)) scores.set("fullstack", front + back + full);
  else scores.set("fullstack", 0);

  // Measured against the strongest single area, since the full-stack score is a sum.
  const strongest = Math.max(...[...scores].filter(([id]) => id !== "fullstack").map(([, score]) => score));
  return [...scores]
    .filter(([, score]) => score >= MIN_SIGNALS && score * 2 >= strongest)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_SUGGESTIONS)
    .map(([id]) => id);
}
