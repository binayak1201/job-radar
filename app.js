// JobRadar: everything runs in the browser. The resume and profile live in localStorage on this device only.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const KEY = "jr:v1";
const DAY = 86400000;
const today = () => new Date().toISOString().slice(0, 10);

const DEFAULTS = { profile: null, tracker: {}, hidden: {}, added: {}, lastVisit: null,
  settings: { theme: "dark", apiKey: "", model: "claude-opus-5-5" },
  filters: { q: "", min: 50, age: 30, offLoc: [], offSrc: [], fitOnly: false, showHidden: false, sort: "score" } };
const S = Object.assign(structuredClone(DEFAULTS), JSON.parse(localStorage.getItem(KEY) || "{}"));
S.filters = { ...DEFAULTS.filters, ...S.filters };
S.settings = { ...DEFAULTS.settings, ...S.settings };
const save = () => localStorage.setItem(KEY, JSON.stringify(S));

let JOBS = [], META = {}, SKILL_RX = [], ALL_SKILLS = [], SCORED = [], VIEW = [], shown = 0, focus = -1, prevVisit = S.lastVisit;
const SOURCES = { greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", smartrecruiters: "SmartRecruiters", workable: "Workable",
  recruitee: "Recruitee", breezy: "Breezy", personio: "Personio", remotive: "Remotive", remoteok: "Remote OK", himalayas: "Himalayas",
  jobicy: "Jobicy", hackernews: "HN Who's hiring", "hn-jobs": "HN job posts", rippling: "Rippling", workingnomads: "Working Nomads",
  weworkremotely: "We Work Remotely", realworkfromanywhere: "Real Work From Anywhere", landingjobs: "Landing.jobs", "4dayweek": "4 Day Week" };
const ABROAD_VISA = "Abroad · visa/relocation", ABROAD = "Abroad · not stated";
const FOREIGN_RX = /\b(us|usa|u\.s\.?|united states|america|americas|north america|canada|mexico|latam|latin america|brazil|argentina|colombia|uk|united kingdom|england|ireland|europe|eu|emea|germany|france|spain|portugal|poland|netherlands|italy|sweden|switzerland|israel|australia|new zealand|japan|philippines|nigeria|kenya|south africa|est|pst|cet|[a-z]{2}-[a-z]{2})\b/i;

// Other job sites people search by hand (their terms don't allow automated collection): links pre-filled with your role and city.
const slug = (s) => s.toLowerCase().replace(/\.js\b/g, "js").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const citySlug = (c) => ({ "delhi ncr": "delhi-ncr", bengaluru: "bangalore" })[c.toLowerCase()] || slug(c);
const PORTALS = [
  ["LinkedIn", (r, c) => `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(r)}&location=${encodeURIComponent(c)}`],
  ["Naukri", (r, c) => `https://www.naukri.com/${slug(r)}-jobs-in-${citySlug(c)}`],
  ["Instahyre", (r, c) => `https://www.instahyre.com/${slug(r)}-jobs-in-${citySlug(c)}/`],
  ["Cutshort", (r, c) => `https://cutshort.io/jobs/${slug(r)}-jobs-in-${citySlug(c)}`],
  ["Wellfound", (r, c) => `https://wellfound.com/role/l/${slug(r)}/${({ "delhi-ncr": "new-delhi" })[citySlug(c)] || citySlug(c)}`],
  ["Foundit", (r, c) => `https://www.foundit.in/srp/results?query=${encodeURIComponent(r)}&locations=${encodeURIComponent(c)}`],
  ["Indeed", (r, c) => `https://in.indeed.com/jobs?q=${encodeURIComponent(r)}&l=${encodeURIComponent(c)}`],
  ["iimjobs", (r) => `https://www.iimjobs.com/search/${slug(r)}-jobs`],
  ["Apna", (r) => `https://apna.co/jobs?search=${encodeURIComponent(r)}`],
  ["TimesJobs", (r, c) => `https://www.timesjobs.com/candidate/job-search.html?txtKeywords=${encodeURIComponent(r)}&txtLocation=${encodeURIComponent(c)}`],
  ["Google Jobs", (r, c) => `https://www.google.com/search?ibp=htl;jobs&q=${encodeURIComponent(`${r} jobs in ${c}`)}`],
];

// ---------------------------------------------------------------- toasts
function toast(msg, ms = 2600) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = msg; $("#toasts").append(t);
  setTimeout(() => t.remove(), ms);
}

// ---------------------------------------------------------------- skills
async function loadSkills() {
  const groups = await (await fetch("skills.json")).json();
  for (const g of Object.values(groups)) for (const [name, aliases] of Object.entries(g)) {
    ALL_SKILLS.push(name);
    for (let a of aliases) {
      const sensitive = a.startsWith("=");
      a = a.replace(/^=/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      SKILL_RX.push([name, new RegExp(`(?<![A-Za-z0-9])${a}(?![A-Za-z0-9])`, sensitive ? "" : "i")]);
    }
  }
  $("#skillList").innerHTML = ALL_SKILLS.map((s) => `<option value="${esc(s)}">`).join("");
}
const findSkills = (text) => [...new Set(SKILL_RX.filter(([, rx]) => rx.test(text)).map(([n]) => n))];

// ---------------------------------------------------------------- resume reading
async function readFile(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "pdf") {
    const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let out = "";
    for (let i = 1; i <= pdf.numPages; i++) {
      const c = await (await pdf.getPage(i)).getTextContent();
      out += c.items.map((it) => it.str + (it.hasEOL ? "\n" : " ")).join("") + "\n";
    }
    return out;
  }
  if (ext === "docx") {
    if (!window.mammoth) await new Promise((ok, bad) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js"; s.onload = ok; s.onerror = bad; document.head.append(s);
    });
    return (await window.mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  }
  return file.text();
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const MON = "(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?,?\\s*";
const NUMM = "(?:0?[1-9]|1[0-2])\\s*[/.-]\\s*";
const RANGE = new RegExp(`(${MON}|${NUMM})?((?:19|20)\\d{2})\\s*(?:–|—|-|to|till|until)\\s*(${MON}|${NUMM})?((?:19|20)\\d{2}|present|current|now|date|ongoing|today)`, "gi");
const EDU = /b\.?tech|b\.?e\b|bachelor|master|m\.?tech|mba|university|college|school|cgpa|cpi|gpa|\bclass\b|degree|diploma|12th|10th/i;

function monthOf(m, y) {
  if (!m) return null;
  const k = m.toLowerCase().replace(/[^a-z0-9]/g, "");
  return /^\d/.test(k) ? parseInt(k, 10) - 1 : MONTHS[k.slice(0, 4) === "sept" ? "sept" : k.slice(0, 3)];
}

function yearsOfExperience(text) {
  const spans = [];
  for (const line of text.split(/\n/)) {
    if (EDU.test(line)) continue;
    for (const m of line.matchAll(RANGE)) {
      const sy = +m[2], sm = monthOf(m[1]) ?? 0;
      const present = /present|current|now|date|ongoing|today/i.test(m[4]);
      const now = new Date();
      const ey = present ? now.getFullYear() : +m[4], em = present ? now.getMonth() : (monthOf(m[3]) ?? 11);
      const a = sy * 12 + sm, b = ey * 12 + em;
      if (b > a && b - a < 50 * 12) spans.push([a, b]);
    }
  }
  spans.sort((x, y) => x[0] - y[0]);
  let months = 0, cur = null;
  for (const s of spans) {
    if (!cur || s[0] > cur[1]) { if (cur) months += cur[1] - cur[0]; cur = [...s]; } else cur[1] = Math.max(cur[1], s[1]);
  }
  if (cur) months += cur[1] - cur[0];
  const stated = [...text.matchAll(/(\d{1,2})\s*\+?\s*years?\s+(?:of\s+)?(?:\w+\s+){0,3}?experience/gi)].map((m) => +m[1]).filter((n) => n < 40);
  return Math.max(Math.round(months / 12), stated.length ? Math.max(...stated) : 0);
}

const ROLE_RX = /\b((?:senior|sr\.?|junior|jr\.?|lead|staff|principal|associate)\s+)?((?:software|backend|back[- ]end|frontend|front[- ]end|full[- ]?stack|data|machine learning|ml|ai|devops|cloud|site reliability|platform|mobile|android|ios|qa|test|automation|product|ui\/ux|ux|ui|business|analytics|security|embedded|game|web|java|python|\.net|react|node(?:\.js)?)\s+)?(engineer|developer|scientist|analyst|manager|designer|architect|consultant|programmer)\b/gi;

function guessRoles(text) {
  const count = {};
  for (const m of text.matchAll(ROLE_RX)) {
    if (!m[2] && !/engineer|developer|scientist|analyst/i.test(m[3])) continue;
    const r = ((m[2] || "") + m[3]).replace(/\s+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase());
    count[r] = (count[r] || 0) + 1;
  }
  let roles = Object.entries(count).sort((a, b) => b[1] - a[1]).map(([r]) => r);
  if (roles.some((r) => r.includes(" "))) roles = roles.filter((r) => r.includes(" ")); // "Developer" alone adds nothing next to "Full Stack Developer"
  roles = roles.slice(0, 4);
  return roles.length ? roles : ["Software Engineer"];
}

const CITY = { "Delhi NCR": ["delhi", "new delhi", "noida", "gurugram", "gurgaon", "ncr", "faridabad", "ghaziabad"], Bengaluru: ["bengaluru", "bangalore"],
  Hyderabad: ["hyderabad", "secunderabad"], Pune: ["pune"], Mumbai: ["mumbai", "bombay", "navi mumbai", "thane"], Chennai: ["chennai"],
  Kolkata: ["kolkata", "calcutta"], Ahmedabad: ["ahmedabad"], Jaipur: ["jaipur"], Kochi: ["kochi", "cochin"], Indore: ["indore"], Chandigarh: ["chandigarh", "mohali"],
  Gurugram: ["gurugram", "gurgaon"], Noida: ["noida", "greater noida"] };
const aliases = (loc) => CITY[loc] || CITY[Object.keys(CITY).find((k) => k.toLowerCase() === loc.toLowerCase())] || [loc.toLowerCase()];

function buildProfile(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const name = lines.find((l) => /^[A-Za-z][A-Za-z .'-]{2,40}$/.test(l) && l.split(/\s+/).length <= 4) || "";
  const years = yearsOfExperience(text);
  const lower = text.toLowerCase();
  const found = Object.keys(CITY).filter((c) => !["Gurugram", "Noida"].includes(c) && CITY[c].some((a) => lower.includes(a)));
  const india = /india|\+91/.test(lower) || found.length;
  const locations = [...new Set([...found, ...(india ? ["Bengaluru", "Delhi NCR", "Hyderabad", "Pune", "Mumbai", "Chennai"] : [])])];
  return { text, name: name.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()), email: (text.match(/[\w.+-]+@[\w-]+\.[\w.]+/) || [""])[0],
    skills: findSkills(text), roles: guessRoles(text), years, locations: locations.length ? locations : ["Remote"],
    remote: "include", abroad: "include", country: india ? "India" : "", exclude: years >= 2 ? ["intern", "trainee"] : [], avoid: [],
    weights: { ...DEFAULT_WEIGHTS } };
}

function ensureProfileDefaults(p) {
  p.fam ??= guessFamilies(p.roles, p.skills);
  p.weights ??= { ...DEFAULT_WEIGHTS };
  p.priority ??= [];
  return p;
}

async function useResume(text) {
  if (text.trim().length < 80) return toast("That resume looks empty. Try another file or paste the text.");
  const keep = S.profile && { remote: S.profile.remote, country: S.profile.country, exclude: S.profile.exclude, avoid: S.profile.avoid };
  S.profile = { ...buildProfile(text), ...(keep || {}) };
  save();
  rescore();
  show("profile");
  toast(`Found ${S.profile.skills.length} skills, ${S.profile.years} years of experience. Check your profile, then see your matches.`, 4200);
}

async function handleFile(file) {
  if (!file) return;
  const prog = $("#parseProg");
  prog.classList.remove("hide"); prog.firstElementChild.style.width = "40%";
  try {
    const text = await readFile(file);
    prog.firstElementChild.style.width = "100%";
    await useResume(text);
  } catch (e) {
    console.error(e);
    toast("Could not read that file. Try PDF, DOCX or paste the text.");
  } finally { setTimeout(() => prog.classList.add("hide"), 400); }
}

// ---------------------------------------------------------------- scoring
const LEVELS = [[5, /principal|director|head of|\bvp\b|vice president|chief|distinguished|fellow/], [4, /staff|lead\b|architect|manager/],
  [3, /senior|\bsr\b|\biii\b|sde-?\s?3|\b3\b|level 3/], [2, /\bii\b|sde-?\s?2|\b2\b|mid/], [1, /junior|\bjr\b|associate|entry|graduate|new grad|\bi\b|sde-?\s?1/],
  [0, /intern|trainee|apprentice/]];
const jobLevel = (t) => (LEVELS.find(([, rx]) => rx.test(t)) || [2])[0];
const userLevel = (y) => (y < 2 ? 1 : y < 4 ? 2 : y < 7 ? 3 : y < 11 ? 4 : 5);
const SYN = [[/\bsde\b|\bswe\b/g, "software engineer"], [/back[- ]end/g, "backend"], [/front[- ]end/g, "frontend"], [/full[- ]?stack/g, "full stack"],
  [/developer|programmer/g, "engineer"], [/\bml\b/g, "machine learning"], [/\bsr\b\.?|\bjr\b\.?/g, ""]];
const STOP = new Set(["senior", "junior", "lead", "staff", "principal", "associate", "i", "ii", "iii", "iv", "1", "2", "3", "4", "the", "of", "and", "for", "in", "a", "an", "with", "remote", "hybrid"]);
const GENERIC = new Set(["engineer", "specialist", "professional"]);
const tokens = (s) => { let t = s.toLowerCase(); for (const [rx, r] of SYN) t = t.replace(rx, r); return t.split(/[^a-z0-9+#.]+/).filter((w) => w && !STOP.has(w)); };

// Role types. A job title gets the first type whose pattern matches, so specific types come before the general one.
const FAMILIES = [
  ["nontech", "Sales, support & other", /\b(sales|account (executive|manager)|business development|marketing|recruit\w*|talent|human resources|customer (success|support|engineer)|support|operations|finance|legal|writer|content|designer|product manager|program manager|project manager|scrum master|consultant|solutions? (engineer|architect|consultant)|pre-?sales|technical account|technical services|implementation|developer (advocate|relations)|evangelist|instructor|teacher|analyst)\b/],
  ["security", "Security", /\b(security|appsec|red team|pentest\w*|penetration|threat|offensive|vulnerability|cyber\w*|devsecops)\b/],
  ["qa", "QA & testing", /\b(qa|quality|tests?|testing|sdet|tester)\b/],
  ["ai", "AI & LLM engineering", /\b(ai engineer|ai developer|llm|genai|generative ai|agentic|agents? engineer|prompt engineer|applied ai)\b/],
  ["ml", "ML & data science", /\b(machine learning|ml engineer|data scien\w*|research (scientist|engineer)|deep learning|computer vision|nlp|applied scientist)\b/],
  ["data", "Data engineering", /\b(data engineer\w*|analytics engineer|etl|big data|data platform|bi engineer|data warehouse|dataops)\b/],
  ["devops", "DevOps, SRE & infra", /\b(devops|sre|site reliability|infrastructure|cloud engineer|systems engineer|network engineer|release engineer|build engineer)\b/],
  ["mobile", "Mobile", /\b(android|ios|mobile|flutter|react native)\b/],
  ["embedded", "Embedded & hardware", /\b(embedded|firmware|hardware|fpga|asic|robotics|electrical)\b/],
  ["frontend", "Frontend", /\b(front ?-?end|ui engineer|ui developer|web developer|react (developer|engineer)|angular)\b/],
  ["fullstack", "Full stack", /\bfull ?-?stack\b/],
  ["backend", "Backend", /\b(back ?-?end|server|apis?|platform engineer|distributed systems|\.net|c#|java|golang|python (developer|engineer)|node(\.js)? (developer|engineer)|ruby|php|scala|rust)\b/],
  ["swe", "Software engineering", /\b(software|sde|swe|developer|programmer|engineer|member of technical staff|mts)\b/],
];
const FAMILY_LABEL = Object.fromEntries(FAMILIES.map(([k, l]) => [k, l]));
const familyOf = (title) => (FAMILIES.find(([, , rx]) => rx.test(title.toLowerCase())) || ["other"])[0];

// Which role types you want: 1 = your main kind of work, 0.7 = related and fine, missing = hidden.
function guessFamilies(roles, skills) {
  const fam = { swe: 1 };
  for (const r of roles) { const f = familyOf(r); if (f !== "other" && f !== "nontech") fam[f] = 1; }
  // [type, weight]: a full-stack developer is a backend developer too, and frontend is fine.
  const near = { fullstack: [["backend", 1], ["frontend", 0.7]], backend: [["fullstack", 1], ["data", 0.7]], frontend: [["fullstack", 1], ["mobile", 0.7]],
    data: [["backend", 0.7], ["ml", 0.7]], ml: [["ai", 1], ["data", 0.7]], devops: [["backend", 0.7]] };
  for (const f of Object.keys(fam)) for (const [n, w] of near[f] || []) fam[n] = Math.max(fam[n] || 0, w);
  if (skills.some((s) => ["LLMs", "RAG", "AI Agents"].includes(s))) fam.ai ??= 0.7;
  return fam;
}

// Your core skills are the ones your resume mentions most; they count double when a job asks for them.
function coreSkills(text) {
  const count = {};
  for (const [name, rx] of SKILL_RX) count[name] = (count[name] || 0) + (text.match(new RegExp(rx.source, rx.flags + "g")) || []).length;
  return new Set(Object.entries(count).filter(([, n]) => n).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k]) => k));
}

const DEFAULT_WEIGHTS = { skills: 35, role: 35, location: 12, seniority: 12, freshness: 6 };
const TIERS = [[85, "Top match", "tier-top"], [70, "Strong", "tier-strong"], [55, "Good", "tier-good"], [0, "Stretch", "tier-stretch"]];
const tierOf = (score) => TIERS.find(([min]) => score >= min);

function remoteOk(loc, country) {
  const l = loc.toLowerCase();
  if (/worldwide|anywhere|global/.test(l)) return true;
  if (country && l.includes(country.toLowerCase())) return true;
  if (/apac|asia/.test(l) && /india|singapore|indonesia|philippines|vietnam|malaysia|thailand|japan|korea|pakistan|bangladesh|sri lanka/i.test(country || "")) return true;
  return l.replace(/remote|work from home|wfh|home based|\(|\)|[^a-z]/g, "") === "";
}

function locMatch(job, p) {
  const l = job.l.toLowerCase();
  const i = p.locations.findIndex((loc) => loc !== "Remote" && aliases(loc).some((a) => l.includes(a)));
  if (p.remote === "only") return job.r && remoteOk(job.l, p.country) ? { rank: 0, name: "Remote" } : null;
  if (i >= 0) return { rank: i, name: p.locations[i] };
  if (job.r && p.remote !== "exclude" && remoteOk(job.l, p.country)) return { rank: p.locations.length, name: "Remote" };
  if (p.country && l.includes(p.country.toLowerCase()) && !job.r) return { rank: p.locations.length + 1, name: p.country };
  // Abroad: kept unless the posting says it needs local candidates (v = -1), or it is a remote job limited to other
  // countries ("Remote, US only", "Remote (Americas or Europe)"), which can't hire someone who lives elsewhere.
  const abroad = p.abroad || "include";
  if (abroad === "exclude" || job.v === -1 || (abroad === "visa" && job.v !== 1)) return null;
  if (/\bonly\b/i.test(job.l) || (job.r && FOREIGN_RX.test(job.l) && job.v !== 1)) return null;
  return { rank: p.locations.length + (job.v === 1 ? 2 : 3), name: job.v === 1 ? ABROAD_VISA : ABROAD };
}

function scoreJob(job, p, roleToks, mySkills, ulevel, core) {
  const tl = job.t.toLowerCase();
  if (p.exclude.some((w) => tl.includes(w.toLowerCase())) || p.avoid.some((c) => job.c.toLowerCase() === c.toLowerCase())) return null;
  // Relevance gate: a role type you didn't pick (security, QA, sales engineering...) is not shown at all.
  const fam = job.f ??= familyOf(job.t);
  const famW = fam === "other" ? 0.5 : p.fam[fam] || 0;
  if (!famW) return { job, off: true };
  const loc = locMatch(job, p);
  if (!loc) return null;
  const matched = job.k.filter((k) => mySkills.has(k));
  const missing = job.k.filter((k) => !mySkills.has(k));
  // Skills: core skills (your most-used) count double. Half "enough of what it asks", half "share of what it asks".
  const w = (k) => (core.has(k) ? 2 : 1);
  const have = matched.reduce((a, k) => a + w(k), 0), asked = job.k.reduce((a, k) => a + w(k), 0);
  const raw = asked ? 0.5 * Math.min(1, have / Math.min(asked, 10)) + 0.5 * (have / asked) : 0;
  const conf = Math.min(1, job.k.length / 4); // a job that names one or two skills tells us little: lean toward neutral
  const skill = conf * raw + (1 - conf) * 0.4;
  // Role: mostly the role type, plus how closely the title's words match the roles you named.
  const tt = new Set(tokens(job.t));
  const words = Math.max(0, ...roleToks.map((rt) => (rt.length ? rt.filter((x) => tt.has(x)).length / rt.length : 0)));
  const title = 0.6 * famW + 0.4 * Math.max(words, matched.some((m) => core.has(m) && tl.includes(m.toLowerCase())) ? 0.8 : 0);
  const jl = jobLevel(tl);
  let level = jl > ulevel + 1 ? (jl === ulevel + 2 ? 0.4 : 0.05) : jl < ulevel - 1 ? 0.6 : 1;
  if (job.y != null) level *= job.y > p.years + 2 ? 0.3 : job.y > p.years ? 0.75 : 1;
  const age = job.d ? (Date.now() - Date.parse(job.d)) / DAY : null;
  const fresh = age == null ? 0.6 : age <= 3 ? 1 : age <= 7 ? 0.9 : age <= 14 ? 0.75 : age <= 30 ? 0.55 : 0.4;
  const locS = Math.max(0.4, 1 - loc.rank * 0.09);
  // Jobs abroad stay in the list but rank below similar jobs at home: -10, or -5 when the posting offers visa/relocation.
  const away = loc.name === ABROAD ? 10 : loc.name === ABROAD_VISA ? 5 : 0;
  const W = p.weights, sum = W.skills + W.role + W.location + W.seniority + W.freshness || 1;
  const boost = p.priority.some((c) => job.c.toLowerCase().includes(c.toLowerCase())) ? 5 : 0; // companies you starred
  const total = Math.max(0, Math.min(100, Math.round((100 / sum) * (W.skills * skill + W.role * title + W.location * locS + W.seniority * level + W.freshness * fresh)) - away + boost));
  return { job, total, fam, parts: { Skills: skill, Role: title, Location: locS, Seniority: level, Freshness: fresh }, matched, missing, loc,
    above: jl > ulevel + 1 || (job.y != null && job.y > p.years + 1), age };
}

let OFF_TARGET = 0;
function rescore() {
  const p = S.profile;
  if (!p || !JOBS.length) return;
  ensureProfileDefaults(p);
  const roleToks = p.roles.map(tokens).filter((t) => t.some((w) => !GENERIC.has(w))); // "Developer" alone would match every engineer title
  const mine = new Set(p.skills);
  const ul = userLevel(p.years);
  const core = coreSkills(p.text);
  const all = JOBS.map((j) => scoreJob(j, p, roleToks, mine, ul, core)).filter(Boolean);
  OFF_TARGET = all.filter((s) => s.off).length;
  SCORED = all.filter((s) => !s.off);
  if (!$("#profile").classList.contains("hide")) renderFamilies(p); // counts per role type need the jobs, which load after the page
  else $("#offNote").textContent = OFF_TARGET ? `${OFF_TARGET.toLocaleString()} jobs are hidden because their role type is off.` : "";
  renderFilters();
  renderPortals();
  applyFilters();
}

// ---------------------------------------------------------------- filters + list
function applyFilters(keepShown = false) {
  const f = S.filters;
  const q = f.q.trim().toLowerCase();
  VIEW = SCORED.filter((s) => s.total >= f.min
    && (!f.age || s.age == null || s.age <= f.age)
    && !f.offLoc.includes(s.loc.name) && !f.offSrc.includes(s.job.s)
    && (!f.fitOnly || !s.above)
    && (f.showHidden || !S.hidden[s.job.i])
    && (!q || `${s.job.t} ${s.job.c} ${s.job.l} ${s.job.k.join(" ")}`.toLowerCase().includes(q)));
  const by = { score: (a, b) => b.total - a.total || (a.age ?? 99) - (b.age ?? 99), date: (a, b) => (a.age ?? 999) - (b.age ?? 999),
    company: (a, b) => a.job.c.localeCompare(b.job.c) };
  VIEW.sort(by[f.sort]);
  if (!keepShown) { shown = 0; focus = -1; $("#list").innerHTML = ""; }
  $("#count").innerHTML = `${VIEW.length.toLocaleString()} <span>matches of ${JOBS.length.toLocaleString()} jobs</span>`;
  renderActiveChips();
  renderMore();
  if (!$("#insights").classList.contains("hide")) renderInsights();
}

function ring(score) {
  const c = 2 * Math.PI * 23;
  const color = score >= 75 ? "var(--good)" : score >= 55 ? "var(--acc)" : "var(--warn)";
  return `<div class="ring"><svg width="54" height="54"><circle class="bg" cx="27" cy="27" r="23"/><circle class="fg" cx="27" cy="27" r="23"
    stroke="${color}" stroke-dasharray="${c}" stroke-dashoffset="${c}" data-off="${c * (1 - score / 100)}"/></svg><b>${score}</b></div>`;
}

function ago(age) {
  if (age == null) return "";
  return age < 1 ? "today" : age < 2 ? "yesterday" : `${Math.floor(age)}d ago`;
}

function cardHTML(s, idx) {
  const j = s.job, tr = S.tracker[j.i];
  const isNew = prevVisit && j.d && j.d > prevVisit.slice(0, 10);
  const [, tier, tcls] = tierOf(s.total);
  const rank = S.filters.sort === "score" ? `<span class="rank">#${idx + 1}</span>` : "";
  return `<article class="card" data-idx="${idx}" style="animation-delay:${(idx % 25) * 18}ms">
    <div class="rankcol">${rank}${ring(s.total)}</div>
    <div><div class="title">${esc(j.t)} <span class="tier ${tcls}">${tier}</span></div>
      <div class="sub">${esc(j.c)} · ${esc(j.l || "—")} · ${ago(s.age)}${isNew ? '<span class="new">NEW</span>' : ""}</div>
      <div class="chips">${s.matched.slice(0, 6).map((k) => `<span class="chip ok">✓ ${esc(k)}</span>`).join("")}
        ${s.missing.slice(0, 3).map((k) => `<span class="chip miss">${esc(k)}</span>`).join("")}
        ${s.loc.name === ABROAD_VISA ? '<span class="chip visa">✈ visa/relocation</span>' : s.loc.name === ABROAD ? '<span class="chip">✈ abroad</span>' : ""}
        <span class="chip">${esc(FAMILY_LABEL[s.fam] || "Other")}</span>
        <span class="chip src">${esc(SOURCES[j.s] || j.s)}</span>${tr ? `<span class="chip ok">${esc(tr.status)}</span>` : ""}</div></div>
    <div class="acts">
      <button data-act="save" class="${tr ? "on" : ""}" title="Save to tracker (s)">★</button>
      <button data-act="hide" title="${S.hidden[j.i] ? "Unhide" : "Hide"} (x)">${S.hidden[j.i] ? "↺" : "✕"}</button>
      <button data-act="open" title="Open the posting (o)">↗</button>
    </div></article>`;
}

function renderMore() {
  const list = $("#list");
  if (!JOBS.length) { list.innerHTML = '<div class="skeleton"></div>'.repeat(6); $("#more").textContent = ""; return; }
  if (!VIEW.length) {
    list.innerHTML = `<div class="empty"><b>No matches with these filters</b>Lower the minimum match, widen “Posted”, or add locations and roles in your profile.</div>`;
    $("#more").textContent = ""; return;
  }
  const next = VIEW.slice(shown, shown + 40);
  list.insertAdjacentHTML("beforeend", next.map((s, i) => cardHTML(s, shown + i)).join(""));
  shown += next.length;
  requestAnimationFrame(() => $$(".ring .fg[data-off]", list).forEach((c) => { c.style.strokeDashoffset = c.dataset.off; c.removeAttribute("data-off"); }));
  $("#more").textContent = shown < VIEW.length ? "Loading more…" : `That's all ${VIEW.length.toLocaleString()} matches.`;
}

function counted(key) {
  const c = {};
  for (const s of SCORED) if (s.total >= S.filters.min) c[key(s)] = (c[key(s)] || 0) + 1;
  return c;
}

function renderFilters() {
  const f = S.filters;
  $("#q").value = f.q; $("#min").value = f.min; $("#minVal").textContent = `${f.min}+`;
  $$("#age button").forEach((b) => b.classList.toggle("on", +b.dataset.v === f.age));
  $("#fitOnly").checked = f.fitOnly; $("#showHidden").checked = f.showHidden; $("#sort").value = f.sort;
  const lc = counted((s) => s.loc.name), sc = counted((s) => s.job.s);
  const locNames = [...(S.profile?.locations || []), "Remote", S.profile?.country, ABROAD_VISA, ABROAD].filter((x, i, a) => x && a.indexOf(x) === i && lc[x] !== undefined);
  $("#fLoc").innerHTML = locNames.map((n) => `<label class="check"><input type="checkbox" data-loc="${esc(n)}" ${f.offLoc.includes(n) ? "" : "checked"}> ${esc(n)}<span class="n">${lc[n] || 0}</span></label>`).join("") || '<small style="color:var(--dim)">None yet</small>';
  $("#fSrc").innerHTML = Object.entries(sc).sort((a, b) => b[1] - a[1]).map(([s, n]) =>
    `<label class="check"><input type="checkbox" data-src="${esc(s)}" ${f.offSrc.includes(s) ? "" : "checked"}> ${esc(SOURCES[s] || s)}<span class="n">${n}</span></label>`).join("");
}

function renderPortals() {
  const p = S.profile;
  if (!p) return;
  const roles = p.roles.length ? p.roles : ["Software Engineer"];
  const cities = [...p.locations.filter((c) => c !== "Remote"), "Remote"];
  const rSel = $("#pRole"), cSel = $("#pCity");
  const keepR = rSel.value, keepC = cSel.value;
  rSel.innerHTML = roles.map((r) => `<option>${esc(r)}</option>`).join("");
  cSel.innerHTML = cities.map((c) => `<option>${esc(c)}</option>`).join("");
  if (roles.includes(keepR)) rSel.value = keepR;
  if (cities.includes(keepC)) cSel.value = keepC;
  const draw = () => ($("#pLinks").innerHTML = PORTALS.map(([n, f]) =>
    `<a class="chip" target="_blank" rel="noopener" href="${esc(f(rSel.value, cSel.value))}">${esc(n)} ↗</a>`).join(""));
  rSel.onchange = cSel.onchange = draw;
  draw();
}

function renderActiveChips() {
  const f = S.filters, chips = [];
  if (f.q) chips.push([`“${f.q}”`, () => (f.q = "")]);
  f.offLoc.forEach((l) => chips.push([`no ${l}`, () => (f.offLoc = f.offLoc.filter((x) => x !== l))]));
  f.offSrc.forEach((s) => chips.push([`no ${SOURCES[s] || s}`, () => (f.offSrc = f.offSrc.filter((x) => x !== s))]));
  if (f.fitOnly) chips.push(["at my level", () => (f.fitOnly = false)]);
  const box = $("#activeChips");
  box.innerHTML = chips.map(([t], i) => `<span class="chip x" data-i="${i}">${esc(t)} ✕</span>`).join("");
  $$(".chip", box).forEach((el) => el.onclick = () => { chips[+el.dataset.i][1](); save(); renderFilters(); applyFilters(); });
}

// ---------------------------------------------------------------- tracker actions
const STATUSES = [["saved", "Saved"], ["applied", "Applied"], ["interview", "Interview"], ["offer", "Offer"], ["rejected", "Rejected"]];

function track(job, status) {
  const prev = S.tracker[job.i];
  if (prev && status === "saved" && prev.status === "saved") { delete S.tracker[job.i]; save(); toast("Removed from tracker"); return refreshAfterTrack(); }
  S.tracker[job.i] = { ...(prev || { id: job.i, t: job.t, c: job.c, l: job.l, u: job.u, s: job.s, added: today(), notes: "" }), status, updated: today() };
  if (status === "applied" && !S.tracker[job.i].follow) S.tracker[job.i].follow = new Date(Date.now() + 7 * DAY).toISOString().slice(0, 10);
  save();
  toast(status === "applied" ? "Marked applied · follow-up reminder in 7 days" : `Saved · ${job.c}`);
  refreshAfterTrack();
}

function refreshAfterTrack() {
  const due = Object.values(S.tracker).filter((t) => t.follow && t.follow <= today() && ["applied", "interview"].includes(t.status)).length;
  const b = $("#trackBadge");
  b.textContent = due; b.classList.toggle("hide", !due);
  $$("#list .card").forEach((el) => { const s = VIEW[+el.dataset.idx]; if (s) el.outerHTML = cardHTML(s, +el.dataset.idx); });
  $(`#list .card[data-idx="${focus}"]`)?.classList.add("focus");
  requestAnimationFrame(() => $$(".ring .fg[data-off]").forEach((c) => { c.style.transition = "none"; c.style.strokeDashoffset = c.dataset.off; c.removeAttribute("data-off"); }));
  if (!$("#tracker").classList.contains("hide")) renderBoard();
}

function hideJob(job) {
  if (S.hidden[job.i]) delete S.hidden[job.i]; else S.hidden[job.i] = 1;
  save();
  toast(S.hidden[job.i] ? "Hidden. Turn on “Show hidden jobs” to see it again." : "Unhidden");
  applyFilters(true);
  const el = $(`#list .card[data-idx="${VIEW.findIndex((s) => s.job.i === job.i)}"]`);
  $$("#list .card").forEach((c) => { const s = VIEW[+c.dataset.idx]; if (!s || (S.hidden[s.job.i] && !S.filters.showHidden)) c.remove(); });
  void el;
}

// ---------------------------------------------------------------- drawer
function openDrawer(html) { $("#drawer").innerHTML = html; $("#drawer").classList.add("open"); $("#scrim").classList.add("open"); $("#drawer").scrollTop = 0; }
function closeDrawer() { $("#drawer").classList.remove("open"); $("#scrim").classList.remove("open"); }

function coverNote(s) {
  const p = S.profile, j = s.job;
  const skills = s.matched.slice(0, 5).join(", ");
  return `Hi,\n\nI'm interested in the ${j.t} role at ${j.c}. I have ${p.years}+ years of experience${skills ? ` working with ${skills}` : ""}, and the role looks like a strong match for what I do.\n\nI've attached my resume. I'd be glad to talk about how I can help the team.\n\nThanks,\n${p.name || ""}${p.email ? `\n${p.email}` : ""}`;
}

function showJob(s) {
  const j = s.job, tr = S.tracker[j.i];
  const bars = Object.entries(s.parts).map(([k, v]) => `<div class="bar"><span>${k}</span><div class="t"><i data-w="${Math.round(v * 100)}"></i></div><span>${Math.round(v * 100)}%</span></div>`).join("");
  openDrawer(`<div class="dhead"><div class="row" style="justify-content:space-between"><span class="chip src">${esc(SOURCES[j.s] || j.s)}</span><button class="icon-btn" data-close>✕</button></div>
      <h2>${esc(j.t)}</h2><div class="sub">${esc(j.c)} · ${esc(j.l || "—")} · ${ago(s.age)}${j.y != null ? ` · asks ${j.y}+ yrs` : ""}</div>
      ${s.loc.name === ABROAD_VISA ? '<div class="sub" style="color:var(--good)">✈ The posting mentions visa sponsorship, relocation support or hiring from anywhere.</div>'
        : s.loc.name === ABROAD ? '<div class="sub" style="color:var(--warn)">✈ Outside your locations, and the posting doesn\'t say whether it sponsors visas or hires from abroad. Worth asking the recruiter.</div>' : ""}
      <div class="row" style="margin-top:12px"><a class="btn pri" href="${esc(j.u)}" target="_blank" rel="noopener">Open posting ↗</a>
        <button class="btn" data-st="saved">${tr ? "★ " + esc(tr.status) : "☆ Save"}</button><button class="btn" data-st="applied">✓ Applied</button></div></div>
    <div class="dbody">
      <div class="row" style="gap:14px;align-items:center">${ring(s.total)}<div style="flex:1"><div class="bars">${bars}</div></div></div>
      <h4>Your skills it asks for (${s.matched.length})</h4><div class="chips">${s.matched.map((k) => `<span class="chip ok">✓ ${esc(k)}</span>`).join("") || '<span class="chip">None detected</span>'}</div>
      <h4>Skills it asks for that your resume doesn't show (${s.missing.length})</h4><div class="chips">${s.missing.map((k) => `<span class="chip miss">${esc(k)}</span>`).join("") || '<span class="chip">None</span>'}</div>
      ${j.x ? `<h4>From the posting</h4><div class="summary">${esc(j.x)}</div>` : ""}
      <h4>Reach out</h4>
      <textarea class="box" id="note">${esc(coverNote(s))}</textarea>
      <div class="row" style="margin-top:8px"><button class="btn sm" id="copyNote">Copy note</button>
        <a class="btn sm" id="mailNote" href="#">Open in email</a>
        <a class="btn sm" target="_blank" rel="noopener" href="https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(j.c + " recruiter")}">Find recruiters on LinkedIn ↗</a></div>
      <h4>AI fit analysis</h4>
      <div class="ai" id="aiBox">${S.settings.apiKey
        ? `<p style="margin-top:0;color:var(--soft);font-size:13px">Claude reads your resume and this job, then gives a fit verdict, resume tips and a cover note. For a sharper answer, paste the full job description.</p>
           <textarea class="box" id="jdText" placeholder="Optional: paste the full job description"></textarea><button class="btn pri sm" id="aiGo" style="margin-top:8px">Analyse with Claude</button>`
        : `<p style="margin:0;color:var(--soft);font-size:13px">Add your own Claude API key in <a href="#" data-settings>Settings</a> to get a fit verdict, resume tips and a cover note for this job.</p>`}</div>
    </div>`);
  requestAnimationFrame(() => {
    $$("#drawer .bar i").forEach((i) => (i.style.width = i.dataset.w + "%"));
    $$("#drawer .ring .fg[data-off]").forEach((c) => (c.style.strokeDashoffset = c.dataset.off));
  });
  $("#drawer [data-close]").onclick = closeDrawer;
  if (j.added) {
    $("#drawer .dhead .row:last-child").insertAdjacentHTML("beforeend", '<button class="btn" id="unadd">Remove</button>');
    $("#unadd").onclick = () => {
      delete S.added[j.i]; delete S.tracker[j.i]; save();
      JOBS = JOBS.filter((x) => x.i !== j.i);
      closeDrawer(); rescore(); refreshAfterTrack(); toast("Removed");
    };
  }
  $$("#drawer [data-st]").forEach((b) => b.onclick = () => { track(j, b.dataset.st); showJob(s); });
  $("#copyNote").onclick = () => navigator.clipboard.writeText($("#note").value).then(() => toast("Copied"));
  $("#mailNote").onclick = (e) => { e.preventDefault(); location.href = `mailto:?subject=${encodeURIComponent(`Application: ${j.t}`)}&body=${encodeURIComponent($("#note").value)}`; };
  const st = $("#drawer [data-settings]"); if (st) st.onclick = (e) => { e.preventDefault(); showSettings(); };
  const go = $("#aiGo"); if (go) go.onclick = () => analyse(s);
}

// ---------------------------------------------------------------- AI (optional, the user's own key)
const AI_SCHEMA = { type: "object", additionalProperties: false, required: ["fit_score", "verdict", "strengths", "gaps", "resume_tips", "cover_note"],
  properties: { fit_score: { type: "integer" }, verdict: { type: "string" }, strengths: { type: "array", items: { type: "string" } },
    gaps: { type: "array", items: { type: "string" } }, resume_tips: { type: "array", items: { type: "string" } }, cover_note: { type: "string" } } };

async function analyse(s) {
  const box = $("#aiBox"), j = s.job;
  const jd = $("#jdText")?.value.trim() || j.x;
  box.innerHTML = `<div class="progress"><i style="width:60%;animation:sh 1.2s infinite"></i></div><small style="color:var(--dim)">Asking ${esc(S.settings.model)}…</small>`;
  let Anthropic;
  try {
    ({ default: Anthropic } = await import("https://esm.sh/@anthropic-ai/sdk"));
    const client = new Anthropic({ apiKey: S.settings.apiKey, dangerouslyAllowBrowser: true });
    const prompt = `You help a job seeker decide whether to apply and how. Use only facts from the resume; never invent experience.
Return: fit_score 0-100 (chance of an interview), a one-paragraph verdict, 3-5 strengths for this job, 2-4 gaps or risks,
3-5 concrete resume tips for this application (which existing experience to move up or reword), and a short cover note (under 150 words) in the candidate's voice.

RESUME:
${S.profile.text}

JOB: ${j.t} at ${j.c} (${j.l})
${jd}`;
    const params = { model: S.settings.model, max_tokens: 16000, messages: [{ role: "user", content: prompt }],
      output_config: { effort: "medium", format: { type: "json_schema", schema: AI_SCHEMA } } };
    const withFallback = S.settings.model !== "claude-haiku-5-5"; // Haiku has no server-side fallback
    const res = withFallback
      ? await client.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" })
      : await client.messages.create(params);
    if (res.stop_reason === "refusal") throw new Error("Claude declined this request.");
    const r = JSON.parse(res.content.find((b) => b.type === "text")?.text || "{}");
    const li = (a) => `<ul>${(a || []).map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
    box.innerHTML = `<div class="row" style="gap:12px">${ring(Math.max(0, Math.min(100, r.fit_score | 0)))}<p style="flex:1;margin:0">${esc(r.verdict)}</p></div>
      <h4>Strengths</h4>${li(r.strengths)}<h4>Gaps</h4>${li(r.gaps)}<h4>Resume tips</h4>${li(r.resume_tips)}
      <h4>Cover note</h4><pre>${esc(r.cover_note)}</pre><button class="btn sm" id="useAiNote">Use this note</button>`;
    requestAnimationFrame(() => $$("#aiBox .ring .fg[data-off]").forEach((c) => (c.style.strokeDashoffset = c.dataset.off)));
    $("#useAiNote").onclick = () => { $("#note").value = r.cover_note; toast("Cover note updated"); };
  } catch (e) {
    console.error(e);
    const msg = Anthropic && e instanceof Anthropic.AuthenticationError ? "Your API key was rejected. Check it in Settings."
      : Anthropic && e instanceof Anthropic.RateLimitError ? "Rate limited by the API. Try again in a minute."
      : Anthropic && e instanceof Anthropic.APIConnectionError ? "Could not reach the Claude API. Check your connection."
      : Anthropic && e instanceof Anthropic.APIError ? `Claude API error: ${e.message}` : e.message;
    box.innerHTML = `<p style="color:var(--bad);margin:0">${esc(msg)}</p>`;
  }
}

function showSettings() {
  const st = S.settings;
  openDrawer(`<div class="dhead"><div class="row" style="justify-content:space-between"><h2>Settings</h2><button class="icon-btn" data-close>✕</button></div></div>
    <div class="dbody">
      <h4>AI analysis (optional)</h4>
      <p style="color:var(--soft);font-size:13px">Paste your own Claude API key from <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">platform.claude.com</a>. It is stored only in this browser and sent only to Anthropic, together with your resume and the job you analyse. Usage is billed to your Anthropic account.</p>
      <label class="f">API key</label><input class="txt" type="password" id="apiKey" value="${esc(st.apiKey)}" placeholder="sk-ant-…" autocomplete="off">
      <label class="f">Model</label><select id="model" style="width:100%">
        <option value="claude-opus-5-5">Claude Opus 5.5 (best)</option><option value="claude-sonnet-5-5">Claude Sonnet 5.5 (cheaper)</option>
        <option value="claude-haiku-5-5">Claude Haiku 5.5 (cheapest, fastest)</option></select>
      <div class="row" style="margin-top:12px"><button class="btn pri sm" id="saveKey">Save</button><button class="btn sm" id="dropKey">Remove key</button></div>
      <h4>Your data</h4>
      <p style="color:var(--soft);font-size:13px">Your profile, tracker and hidden jobs are saved in this browser only. Export them to move to another device.</p>
      <div class="row"><button class="btn sm" id="exp2">Export data</button><button class="btn sm" id="wipe" style="border-color:var(--bad)">Delete everything</button></div>
    </div>`);
  $("#model").value = st.model;
  $("#drawer [data-close]").onclick = closeDrawer;
  $("#saveKey").onclick = () => { st.apiKey = $("#apiKey").value.trim(); st.model = $("#model").value; save(); toast("Saved"); closeDrawer(); };
  $("#dropKey").onclick = () => { st.apiKey = ""; save(); toast("Key removed"); showSettings(); };
  $("#exp2").onclick = exportData;
  $("#wipe").onclick = () => { if (confirm("Delete your profile, tracker and settings from this browser?")) { localStorage.removeItem(KEY); location.reload(); } };
}

// ---------------------------------------------------------------- insights
function hbars(el, rows, cls, onClick) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  el.innerHTML = rows.map(([k, n]) => `<div class="hbar ${cls}" data-k="${esc(k)}"><span>${esc(k)}</span><div class="t"><i data-w="${(100 * n) / max}"></i></div><span>${n}</span></div>`).join("")
    || '<small style="color:var(--dim)">Nothing yet</small>';
  requestAnimationFrame(() => $$("i[data-w]", el).forEach((i) => (i.style.width = i.dataset.w + "%")));
  $$(".hbar", el).forEach((b) => b.onclick = () => onClick(b.dataset.k));
}

function countUp(el, to, suffix = "") {
  const t0 = performance.now();
  const step = (t) => { const k = Math.min(1, (t - t0) / 700); el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3))).toLocaleString() + suffix; if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

function renderInsights() {
  const good = VIEW; // the same jobs the Matches tab shows, with every filter applied
  const fresh = good.filter((s) => s.age != null && s.age <= 7).length;
  const top = [...good].sort((a, b) => b.total - a.total).slice(0, 50);
  const avg = top.length ? Math.round(top.reduce((a, s) => a + s.total, 0) / top.length) : 0;
  $("#kpis").innerHTML = [["Good matches", good.length, ""], ["New this week", fresh, ""], ["Avg score, top 50", avg, ""], ["Companies", new Set(good.map((s) => s.job.c)).size, ""]]
    .map(([l], i) => `<div class="kpi"><b id="kpi${i}">0</b><span>${l}</span></div>`).join("");
  [good.length, fresh, avg, new Set(good.map((s) => s.job.c)).size].forEach((v, i) => countUp($(`#kpi${i}`), v));
  const tally = (f) => { const c = {}; for (const s of good) for (const k of f(s)) c[k] = (c[k] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]); };
  const filterTo = (q) => { S.filters.q = q; save(); renderFilters(); applyFilters(); show("matches"); };
  hbars($("#gaps"), tally((s) => s.missing).slice(0, 10), "gap", filterTo);
  hbars($("#strengths"), tally((s) => s.matched).slice(0, 10), "", filterTo);
  hbars($("#places"), tally((s) => [s.loc.name]).slice(0, 8), "", (k) => {
    S.filters.offLoc = [...new Set([...(S.profile.locations), "Remote", S.profile.country, ABROAD_VISA, ABROAD])].filter((x) => x && x !== k); save(); renderFilters(); applyFilters(); show("matches"); });
  hbars($("#companies"), tally((s) => [s.job.c]).slice(0, 12), "", filterTo);
  const buckets = Array(10).fill(0);
  for (const s of SCORED) buckets[Math.min(9, Math.floor(s.total / 10))]++;
  const mx = Math.max(1, ...buckets);
  $("#hist").innerHTML = buckets.map((n, i) => `<div data-h="${(100 * n) / mx}"><em>${n}</em><span>${i * 10}</span></div>`).join("");
  requestAnimationFrame(() => $$("#hist div").forEach((d) => (d.style.height = d.dataset.h + "%")));
}

// ---------------------------------------------------------------- tracker board
function renderBoard() {
  const items = Object.values(S.tracker);
  $("#tCount").innerHTML = `${items.length} <span>tracked</span>`;
  $("#board").innerHTML = STATUSES.map(([k, label]) => {
    const col = items.filter((t) => t.status === k).sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
    return `<div class="col" data-st="${k}"><h4>${label}<span>${col.length}</span></h4>${col.map((t) => {
      const due = t.follow && ["applied", "interview"].includes(k);
      return `<div class="tcard" draggable="true" data-id="${esc(t.id)}"><b>${esc(t.t)}</b><div style="color:var(--soft)">${esc(t.c)}</div>
        ${due ? `<div class="due ${t.follow <= today() ? "late" : ""}">Follow up ${t.follow <= today() ? "now" : "on " + t.follow}</div>` : ""}
        <div class="row" style="margin-top:6px;gap:6px"><a class="chip" href="${esc(t.u)}" target="_blank" rel="noopener">posting ↗</a>
          <span class="chip x" data-notes>notes</span><span class="chip x" data-del>remove</span></div>
        <textarea placeholder="Notes: contacts, interview dates…">${esc(t.notes)}</textarea>
        ${due ? `<input type="date" value="${esc(t.follow)}" class="txt" style="margin-top:6px;font-size:12px;padding:4px 6px">` : ""}</div>`;
    }).join("")}</div>`;
  }).join("");
  $$("#board .tcard").forEach((el) => {
    const t = S.tracker[el.dataset.id];
    el.ondragstart = (e) => { e.dataTransfer.setData("text/plain", t.id); el.classList.add("drag"); };
    el.ondragend = () => el.classList.remove("drag");
    $("[data-notes]", el).onclick = () => el.classList.toggle("edit");
    $("[data-del]", el).onclick = () => { delete S.tracker[t.id]; save(); renderBoard(); refreshAfterTrack(); };
    $("textarea", el).onchange = (e) => { t.notes = e.target.value; save(); };
    const d = $("input[type=date]", el); if (d) d.onchange = () => { t.follow = d.value; save(); refreshAfterTrack(); };
  });
  $$("#board .col").forEach((col) => {
    col.ondragover = (e) => { e.preventDefault(); col.classList.add("over"); };
    col.ondragleave = () => col.classList.remove("over");
    col.ondrop = (e) => {
      e.preventDefault(); col.classList.remove("over");
      const t = S.tracker[e.dataTransfer.getData("text/plain")];
      if (!t || t.status === col.dataset.st) return;
      t.status = col.dataset.st; t.updated = today();
      if (t.status === "applied" && !t.follow) t.follow = new Date(Date.now() + 7 * DAY).toISOString().slice(0, 10);
      save(); renderBoard(); refreshAfterTrack();
      toast(`Moved to ${STATUSES.find(([k]) => k === t.status)[1]}${t.status === "offer" ? " 🎉" : ""}`);
    };
  });
}

function exportData() {
  const data = { ...S, settings: { ...S.settings, apiKey: "" } };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
  a.download = `jobradar-${today()}.json`; a.click();
}

// ---------------------------------------------------------------- profile editor
function chipEditor(box, input, list, onChange) {
  const draw = () => {
    $$(".chip", box).forEach((c) => c.remove());
    input.insertAdjacentHTML("beforebegin", list.map((v, i) => `<span class="chip x" data-i="${i}">${esc(v)} ✕</span>`).join(""));
    $$(".chip", box).forEach((c) => c.onclick = () => { list.splice(+c.dataset.i, 1); draw(); onChange(); });
  };
  input.onkeydown = (e) => {
    if ((e.key === "Enter" || e.key === ",") && input.value.trim()) {
      e.preventDefault();
      const v = input.value.trim().replace(/,$/, "");
      if (!list.some((x) => x.toLowerCase() === v.toLowerCase())) list.push(ALL_SKILLS.find((s) => s.toLowerCase() === v.toLowerCase()) || v);
      input.value = ""; draw(); onChange();
    } else if (e.key === "Backspace" && !input.value && list.length) { list.pop(); draw(); onChange(); }
  };
  input.onchange = () => { if (ALL_SKILLS.includes(input.value)) input.onkeydown({ key: "Enter", preventDefault() {} }); };
  draw();
}

function renderFamilies(p) {
  const box = $("#famIn");
  const counts = {};
  for (const j of JOBS) { const f = (j.f ??= familyOf(j.t)); counts[f] = (counts[f] || 0) + 1; }
  box.innerHTML = FAMILIES.map(([k, label]) => {
    const w = p.fam[k], cls = w === 1 ? "main" : w ? "ok" : "off";
    return `<span class="fam ${cls}" data-k="${k}" title="${counts[k] || 0} jobs">${w === 1 ? "★" : w ? "✓" : "✕"} ${esc(label)} <span style="color:var(--dim)">${counts[k] || 0}</span></span>`;
  }).join("");
  $$(".fam", box).forEach((el) => el.onclick = () => {
    const k = el.dataset.k, w = p.fam[k];
    if (w === 1) p.fam[k] = 0.7; else if (w) delete p.fam[k]; else p.fam[k] = 1;
    renderFamilies(p); profileChanged();
  });
  $("#offNote").textContent = OFF_TARGET ? `${OFF_TARGET.toLocaleString()} jobs are hidden because their role type is off.` : "";
}

function renderWeights(p) {
  const labels = { skills: "Skills", role: "Role fit", location: "Location", seniority: "Seniority", freshness: "Freshness" };
  $("#weightsIn").innerHTML = Object.keys(DEFAULT_WEIGHTS).map((k) =>
    `<div class="wrow"><span>${labels[k]}</span><input type="range" min="0" max="60" step="1" data-w="${k}" value="${p.weights[k]}"><b>${p.weights[k]}</b></div>`).join("");
  $$("#weightsIn input").forEach((r) => r.oninput = () => { p.weights[r.dataset.w] = +r.value; r.nextElementSibling.textContent = r.value; profileChanged(); });
  $("#resetWeights").onclick = () => { p.weights = { ...DEFAULT_WEIGHTS }; renderWeights(p); profileChanged(); };
}

let rescoreTimer;
const profileChanged = () => { save(); clearTimeout(rescoreTimer); rescoreTimer = setTimeout(rescore, 250); };

function renderProfile() {
  const p = S.profile;
  $("#pName").innerHTML = `${esc(p.name || "Your profile")} <span>${p.skills.length} skills · ${p.years} yrs</span>`;
  chipEditor($("#skillsIn"), $("#skillAdd"), p.skills, () => { profileChanged(); $("#pName span").textContent = `${p.skills.length} skills · ${p.years} yrs`; });
  chipEditor($("#rolesIn"), $("#roleAdd"), p.roles, profileChanged);
  chipEditor($("#exIn"), $("#exAdd"), p.exclude, profileChanged);
  chipEditor($("#avoidIn"), $("#avoidAdd"), p.avoid, profileChanged);
  ensureProfileDefaults(p);
  chipEditor($("#prioIn"), $("#prioAdd"), p.priority, profileChanged);
  renderFamilies(p);
  renderWeights(p);
  $("#yrs").value = p.years; $("#yrsVal").textContent = p.years;
  $("#yrs").oninput = () => { p.years = +$("#yrs").value; $("#yrsVal").textContent = p.years; profileChanged(); };
  $$("#remoteMode button").forEach((b) => { b.classList.toggle("on", b.dataset.v === p.remote); b.onclick = () => { p.remote = b.dataset.v; renderProfile(); profileChanged(); }; });
  $$("#abroadMode button").forEach((b) => { b.classList.toggle("on", b.dataset.v === (p.abroad || "include")); b.onclick = () => { p.abroad = b.dataset.v; renderProfile(); profileChanged(); }; });
  $("#country").value = p.country || ""; $("#country").onchange = () => { p.country = $("#country").value.trim(); profileChanged(); };
  $("#resumeText").value = p.text; $("#resumeText").onchange = () => { p.text = $("#resumeText").value; save(); };
  const locs = $("#locs");
  locs.innerHTML = p.locations.map((l, i) => `<div class="loc" draggable="true" data-i="${i}"><span class="rank">${i + 1}</span>${esc(l)}<button title="Remove">✕</button></div>`).join("");
  let from = null;
  $$(".loc", locs).forEach((el) => {
    el.ondragstart = () => (from = +el.dataset.i);
    el.ondragover = (e) => e.preventDefault();
    el.ondrop = () => { const [m] = p.locations.splice(from, 1); p.locations.splice(+el.dataset.i, 0, m); renderProfile(); profileChanged(); };
    $("button", el).onclick = () => { p.locations.splice(+el.dataset.i, 1); renderProfile(); profileChanged(); };
  });
  $("#locAddBtn").onclick = () => { const v = $("#locAdd").value.trim(); if (v && !p.locations.includes(v)) { p.locations.push(v); $("#locAdd").value = ""; renderProfile(); profileChanged(); } };
}

// ---------------------------------------------------------------- navigation, keys, boot
function show(tab) {
  if (!S.profile && tab !== "onboard") tab = "onboard";
  for (const id of ["onboard", "matches", "insights", "tracker", "profile"]) $("#" + id).classList.toggle("hide", id !== tab);
  $$("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  $("#tabs").classList.toggle("hide", tab === "onboard");
  if (tab === "insights") renderInsights();
  if (tab === "tracker") renderBoard();
  if (tab === "profile") renderProfile();
  if (tab !== "onboard") history.replaceState(null, "", "#" + tab);
  window.scrollTo({ top: 0 });
}

function setFocus(i) {
  const cards = $$("#list .card");
  if (!cards.length) return;
  focus = Math.max(0, Math.min(cards.length - 1, i));
  cards.forEach((c) => c.classList.remove("focus"));
  cards[focus].classList.add("focus");
  cards[focus].scrollIntoView({ block: "nearest", behavior: "smooth" });
  if (focus >= cards.length - 3 && shown < VIEW.length) renderMore();
}

function keys() {
  document.addEventListener("keydown", (e) => {
    if (e.target.matches("input,textarea,select")) { if (e.key === "Escape") e.target.blur(); return; }
    const s = VIEW[focus];
    const k = e.key;
    if (k === "Escape") { closeDrawer(); $(".keys")?.remove(); }
    else if (k === "/") { e.preventDefault(); show("matches"); $("#q").focus(); }
    else if (k === "j") setFocus(focus + 1);
    else if (k === "k") setFocus(focus - 1);
    else if ((k === "Enter") && s) showJob(s);
    else if (k === "o" && s) window.open(s.job.u, "_blank", "noopener");
    else if (k === "s" && s) track(s.job, "saved");
    else if (k === "a" && s) track(s.job, "applied");
    else if (k === "x" && s) hideJob(s.job);
    else if (["1", "2", "3", "4"].includes(k) && S.profile) show(["matches", "insights", "tracker", "profile"][+k - 1]);
    else if (k === "?") showKeys();
  });
}

function showKeys() {
  if ($(".keys")) return $(".keys").remove();
  const d = document.createElement("div");
  d.className = "keys";
  d.innerHTML = `<div><h3 style="margin-top:0">Keyboard shortcuts</h3>${[["/", "Search"], ["j / k", "Next / previous job"], ["Enter", "Open details"], ["o", "Open the posting"],
    ["s", "Save to tracker"], ["a", "Mark applied"], ["x", "Hide job"], ["1–4", "Switch tab"], ["Esc", "Close"]].map(([a, b]) => `<div class="row" style="justify-content:space-between;margin:6px 0"><kbd>${a}</kbd><span>${b}</span></div>`).join("")}</div>`;
  d.onclick = () => d.remove();
  document.body.append(d);
}

async function loadJobs() {
  const res = await fetch("data/jobs.json");
  const total = +res.headers.get("content-length") || 0;
  const reader = res.body.getReader();
  const chunks = []; let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    $("#freshness").textContent = `Loading jobs… ${total ? Math.round((100 * got) / total) + "%" : (got / 1e6).toFixed(1) + " MB"}`;
  }
  META = JSON.parse(new TextDecoder().decode(await new Blob(chunks).arrayBuffer()));
  JOBS = META.jobs.concat(Object.values(S.added)); // plus jobs you saved from Naukri, Instahyre, LinkedIn...
  const hours = Math.max(0, Math.round((Date.now() - Date.parse(META.generated)) / 3600000));
  $("#freshness").textContent = `${JOBS.length.toLocaleString()} jobs · ${META.companies} companies + job boards · updated ${hours < 1 ? "just now" : hours + "h ago"}`;
}

// ---------------------------------------------------------------- jobs you add yourself (Naukri, Instahyre, LinkedIn, any site)
const PORTAL_OF = [[/naukri\.com/, "naukri", "Naukri"], [/instahyre\.com/, "instahyre", "Instahyre"], [/linkedin\.com/, "linkedin", "LinkedIn"],
  [/indeed\./, "indeed", "Indeed"], [/foundit\.in|monsterindia/, "foundit", "Foundit"], [/cutshort\.io/, "cutshort", "Cutshort"],
  [/wellfound\.com|angel\.co/, "wellfound", "Wellfound"], [/iimjobs\.com/, "iimjobs", "iimjobs"], [/hirist\./, "hirist", "Hirist"],
  [/glassdoor\./, "glassdoor", "Glassdoor"], [/apna\.co/, "apna", "Apna"], [/timesjobs\.com/, "timesjobs", "TimesJobs"]];
for (const [, k, n] of PORTAL_OF) SOURCES[k] = n;
SOURCES.saved = "Saved by you";
const portalOf = (u) => (PORTAL_OF.find(([rx]) => rx.test(u)) || [null, "saved"])[1];
const JOB_LINK = /linkedin\.com\/(?:comm\/)?jobs\/view\/\d+|naukri\.com\/job-listings-|instahyre\.com\/(?:job-\d+|jobs?\/)|indeed\.[a-z.]+\/(?:viewjob|rc\/clk|pagead)|foundit\.in\/(?:job|srp)\/|cutshort\.io\/job\/|wellfound\.com\/(?:company\/[^/]+\/)?jobs\/\d+|iimjobs\.com\/j\/|hirist\.[a-z]+\/j\/|glassdoor\.[a-z.]+\/job-listing\//;
const VISA_YES = /visa sponsorship (?:is )?(?:available|provided|offered|possible)|(?:we|will|can|able to) (?:also )?sponsor (?:work )?(?:visas?|work permits?)|relocation (?:assistance|support|package|bonus|allowance|is provided|provided|offered|available)|relocate you|open to (?:candidates|applicants|people) (?:from )?(?:anywhere|worldwide)|hire (?:from )?anywhere|work from anywhere|anywhere in the world/i;
const VISA_NO = /(?:no|not|unable to|cannot|can't|do not|don't|won't|will not) (?:currently )?(?:able to )?(?:provide |offer |support )?(?:visa |immigration )?sponsor|without (?:the need for )?(?:current or future )?(?:visa |employer )?sponsorship|must (?:be|have) (?:legally )?(?:authori[sz]ed|eligible|permitted) to work in|must (?:currently )?(?:reside|live|be based|be located) in|(?:us|u\.s\.|united states) citizens?(?:hip)? (?:only|required)|security clearance/i;
const visaOf = (t) => (VISA_NO.test(t) ? -1 : VISA_YES.test(t) ? 1 : 0);
function yearsAsked(text) {
  for (const m of (text || "").matchAll(/(\d{1,2})\s*\+?\s*(?:-|–|to)?\s*(?:\d{1,2})?\s*\+?\s*(?:years?|yrs?)/gi))
    if (/experience|exp\b|industry|professional/i.test(text.slice(m.index + m[0].length, m.index + m[0].length + 60)) && +m[1] <= 20) return +m[1];
  return null;
}
const hashId = (s) => { let h = 0; for (const ch of s) h = (Math.imul(h, 31) + ch.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };

function unwrap(href) {
  // Alert emails wrap job links in tracking redirects: find the real job URL inside.
  for (const cand of [href, decodeURIComponent(href), decodeURIComponent(decodeURIComponent(href))]) {
    // split before every "http(s)://" so a job URL nested inside a tracking URL comes out on its own
    const m = cand.split(/(?=https?:\/\/)/).map((u) => u.match(/^https?:\/\/[^\s"'<>]+/)?.[0]).find((u) => u && JOB_LINK.test(u));
    if (m) return m.split(/[?#&]/)[0].replace(/\/comm\/jobs\//, "/jobs/");
  }
  return null;
}

function addJob(raw) {
  const u = (raw.u || "").split("#")[0];
  if (!/^https?:\/\//.test(u) || !raw.t) return null;
  const desc = raw.x || "";
  const j = { i: "saved:" + hashId(u), t: raw.t.trim().slice(0, 140), c: (raw.c || "").trim().slice(0, 80), l: (raw.l || "").trim().slice(0, 120), u,
    s: portalOf(u), d: (raw.d || today()).slice(0, 10), r: /remote|work from home|wfh/i.test(`${raw.l} ${desc.slice(0, 500)}`) ? 1 : 0,
    k: findSkills(`${raw.t}\n${desc}`), y: yearsAsked(desc), v: visaOf(desc), x: desc.replace(/\s+/g, " ").slice(0, 320), added: 1 };
  const isNew = !S.added[j.i];
  S.added[j.i] = j;
  save();
  const at = JOBS.findIndex((x) => x.i === j.i);
  if (at >= 0) JOBS[at] = j; else JOBS.push(j);
  return { j, isNew };
}

function jobsFromAlert(html, text) {
  const found = new Map();
  if (html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    for (const a of doc.querySelectorAll("a[href]")) {
      const u = unwrap(a.getAttribute("href"));
      if (!u) continue;
      const label = a.textContent.replace(/\s+/g, " ").trim();
      const block = (a.closest("tr,li,td,div")?.textContent || "").replace(/[ \t]+/g, " ");
      const rest = block.replace(label, "").split(/\n|·|\||•/).map((s) => s.trim()).filter((s) => s.length > 1 && s.length < 80 && !/apply|view|see all|unsubscribe/i.test(s));
      const prev = found.get(u) || {};
      const good = label.length > 4 && label.length < 120 && !/^(view|apply|see|check|more)/i.test(label);
      found.set(u, { u, t: prev.t || (good ? label : ""), c: prev.c || rest[0] || "", l: prev.l || rest.find((s) => /,|remote|india|bangalore|bengaluru|noida|gurgaon|gurugram|delhi|pune|hyderabad|mumbai|chennai|hybrid/i.test(s)) || "" });
    }
  }
  for (const u of (text || "").match(/https?:\/\/[^\s"'<>]+/g) || []) { const v = unwrap(u); if (v && !found.has(v)) found.set(v, { u: v, t: "", c: "", l: "" }); }
  return [...found.values()].map((j) => ({ ...j, t: j.t || `${SOURCES[portalOf(j.u)] || "Saved"} job` }));
}

function bookmarklet() {
  const site = location.origin + location.pathname;
  const code = `(()=>{const g=[...document.querySelectorAll('script[type="application/ld+json"]')].flatMap(s=>{try{const d=JSON.parse(s.textContent);return[].concat(d['@graph']||d)}catch(e){return[]}}).find(d=>/JobPosting/.test(d&&d['@type']))||{};`
    + `const o=g.hiringOrganization,a=[].concat(g.jobLocation||[]).map(x=>x&&x.address?[x.address.addressLocality,x.address.addressRegion,x.address.addressCountry&&(x.address.addressCountry.name||x.address.addressCountry)].filter(Boolean).join(', '):'').filter(Boolean).join('; ');`
    + `const h=document.querySelector('h1');const j={t:g.title||(h&&h.innerText)||document.title,c:(o&&(o.name||o))||'',l:a+(g.jobLocationType==='TELECOMMUTE'?' (Remote)':''),u:location.href,d:(g.datePosted||'').slice(0,10),`
    + `x:String(g.description||document.body.innerText).replace(/<[^>]+>/g,' ').replace(/\\s+/g,' ').slice(0,2500)};`
    + `const b=btoa(unescape(encodeURIComponent(JSON.stringify(j)))).replace(/\\+/g,'-').replace(/\\//g,'_');window.open('${site}#add='+b,'_blank')})()`;
  return "javascript:" + encodeURIComponent(code);
}

function showAddJobs() {
  const bm = bookmarklet();
  openDrawer(`<div class="dhead"><div class="row" style="justify-content:space-between"><h2>Add jobs from any job site</h2><button class="icon-btn" data-close>✕</button></div>
      <div class="sub">For Naukri, Instahyre, LinkedIn and others. They don't allow automatic collection, so you bring the jobs you see, and JobRadar scores and tracks them.</div></div>
    <div class="dbody">
      <h4>1 · Save-this-job button</h4>
      <p style="color:var(--soft);font-size:13px;margin-top:0"><b>On a computer:</b> drag this button to your bookmarks bar. On any job page, click it: the job opens here, scored and saved to your tracker.</p>
      <a class="btn pri" id="bmBtn" href="${esc(bm)}" onclick="return false" title="Drag me to your bookmarks bar">⭐ Save to JobRadar</a>
      <p style="color:var(--soft);font-size:13px"><b>On a phone:</b> bookmark any page, then edit the bookmark and replace its address with this code. <button class="btn sm" id="copyBm">Copy the code</button></p>
      <h4>2 · Paste a job-alert email</h4>
      <p style="color:var(--soft);font-size:13px;margin-top:0">Open a job-alert email from Naukri, LinkedIn, Instahyre or Indeed, select everything (Ctrl+A), copy, and paste below. JobRadar finds every job link in it.</p>
      <div class="paste-box" id="alertBox" contenteditable="true" data-ph="Paste the email here"></div>
      <div id="alertFound" style="margin-top:8px"></div>
      <h4>3 · Add one job by hand</h4>
      <input class="txt" id="mU" placeholder="Job link (https://…)" style="margin-bottom:6px"><input class="txt" id="mT" placeholder="Job title" style="margin-bottom:6px">
      <div class="row"><input class="txt" id="mC" placeholder="Company" style="flex:1"><input class="txt" id="mL" placeholder="Location" style="flex:1"></div>
      <textarea class="box" id="mX" placeholder="Job description (paste it for a better score)" style="margin-top:6px"></textarea>
      <button class="btn pri sm" id="mGo" style="margin-top:8px">Add this job</button>
    </div>`);
  $("#drawer [data-close]").onclick = closeDrawer;
  $("#copyBm").onclick = () => navigator.clipboard.writeText(decodeURIComponent(bm)).then(() => toast("Code copied"));
  const box = $("#alertBox");
  box.addEventListener("paste", (e) => {
    e.preventDefault();
    const jobs = jobsFromAlert(e.clipboardData.getData("text/html"), e.clipboardData.getData("text/plain"));
    box.textContent = `Pasted · ${jobs.length} job link${jobs.length === 1 ? "" : "s"} found`;
    $("#alertFound").innerHTML = jobs.length
      ? `${jobs.map((j, i) => `<label class="check"><input type="checkbox" data-i="${i}" checked> <span><b>${esc(j.t)}</b> <span style="color:var(--dim)">${esc([j.c, j.l].filter(Boolean).join(" · "))} · ${esc(SOURCES[portalOf(j.u)])}</span></span></label>`).join("")}
         <button class="btn pri sm" id="alertAdd" style="margin-top:8px">Add selected jobs</button>`
      : `<p style="color:var(--warn);font-size:13px">No job links found. Copy from the email itself (not a screenshot), including its links.</p>`;
    const add = $("#alertAdd");
    if (add) add.onclick = () => {
      let n = 0;
      $$("#alertFound input:checked").forEach((c) => { const r = addJob(jobs[+c.dataset.i]); if (r) { n++; track(r.j, "saved"); } });
      rescore(); closeDrawer(); toast(`Added ${n} job${n === 1 ? "" : "s"} to your matches and tracker`);
    };
  });
  $("#mGo").onclick = () => {
    const r = addJob({ u: $("#mU").value, t: $("#mT").value, c: $("#mC").value, l: $("#mL").value, x: $("#mX").value });
    if (!r) return toast("Add at least a link (https://…) and a title");
    track(r.j, "saved"); rescore(); openAdded(r.j);
  };
}

function openAdded(j) {
  const s = SCORED.find((x) => x.job.i === j.i);
  if (s) { show("matches"); showJob(s); }
  else { show("matches"); toast(`Saved “${j.t}” to your tracker. It doesn't show in matches because of your role-type or location settings.`, 5000); }
}

let addAtStart = location.hash; // read before show() rewrites the address
function addFromHash() {
  const m = (location.hash.startsWith("#add=") ? location.hash : addAtStart).match(/^#add=([\w-]+)/);
  addAtStart = "";
  if (!m) return;
  history.replaceState(null, "", location.pathname + location.search + "#matches");
  try {
    const raw = JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g, "+").replace(/_/g, "/")))));
    const r = addJob(raw);
    if (!r) return toast("That page didn't look like a job posting");
    track(r.j, "saved");
    if (!S.profile) return toast("Job saved. Add your resume to see how well it matches.", 5000);
    rescore(); openAdded(r.j);
  } catch (e) { console.error(e); toast("Couldn't read that job. Try the button again on the job page."); }
}

function wire() {
  $$("#tabs button").forEach((b) => b.onclick = () => show(b.dataset.tab));
  $("#addJobsBtn").onclick = showAddJobs;
  $("#themeBtn").onclick = () => { S.settings.theme = S.settings.theme === "light" ? "dark" : "light"; document.documentElement.classList.toggle("light", S.settings.theme === "light"); save(); };
  $("#settingsBtn").onclick = showSettings;
  $("#keysBtn").onclick = showKeys;
  $("#scrim").onclick = closeDrawer;
  const drop = $("#drop");
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => handleFile(e.dataTransfer.files[0]));
  $("#pickFile").onclick = (e) => { e.preventDefault(); $("#file").click(); };
  $("#file").onchange = (e) => handleFile(e.target.files[0]);
  $("#file2").onchange = (e) => handleFile(e.target.files[0]);
  $("#toMatches").onclick = () => show("matches");
  $("#moreFilters").onclick = () => { const open = $("#filters").classList.toggle("open"); $("#moreFilters").textContent = open ? "Fewer filters ▴" : "More filters ▾"; };
  $("#pasteGo").onclick = () => useResume($("#pasteText").value);
  $("#resetBtn").onclick = () => { if (confirm("Remove your resume and profile from this browser? Your tracker stays.")) { S.profile = null; save(); show("onboard"); } };
  const f = S.filters;
  let qt; $("#q").oninput = (e) => { clearTimeout(qt); qt = setTimeout(() => { f.q = e.target.value; save(); applyFilters(); }, 150); };
  $("#min").oninput = (e) => { f.min = +e.target.value; $("#minVal").textContent = `${f.min}+`; save(); applyFilters(); };
  $("#min").onchange = () => renderFilters();
  $$("#age button").forEach((b) => b.onclick = () => { f.age = +b.dataset.v; save(); renderFilters(); applyFilters(); });
  $("#fitOnly").onchange = (e) => { f.fitOnly = e.target.checked; save(); applyFilters(); };
  $("#showHidden").onchange = (e) => { f.showHidden = e.target.checked; save(); applyFilters(); };
  $("#sort").onchange = (e) => { f.sort = e.target.value; save(); applyFilters(); };
  $("#filters").addEventListener("change", (e) => {
    const t = e.target, toggle = (arr, v) => (t.checked ? arr.filter((x) => x !== v) : [...arr, v]);
    if (t.dataset.loc) { f.offLoc = toggle(f.offLoc, t.dataset.loc); save(); applyFilters(); }
    if (t.dataset.src) { f.offSrc = toggle(f.offSrc, t.dataset.src); save(); applyFilters(); }
  });
  $("#list").addEventListener("click", (e) => {
    const card = e.target.closest(".card"); if (!card) return;
    const s = VIEW[+card.dataset.idx]; focus = +card.dataset.idx;
    const act = e.target.closest("button")?.dataset.act;
    if (act === "save") track(s.job, "saved");
    else if (act === "hide") hideJob(s.job);
    else if (act === "open") window.open(s.job.u, "_blank", "noopener");
    else showJob(s);
  });
  new IntersectionObserver((es) => es[0].isIntersecting && shown && shown < VIEW.length && renderMore(), { rootMargin: "600px" }).observe($("#more"));
  $("#exportBtn").onclick = exportData;
  $("#importFile").onchange = async (e) => {
    try {
      const d = JSON.parse(await e.target.files[0].text());
      Object.assign(S.tracker, d.tracker || {}); Object.assign(S.hidden, d.hidden || {}); if (d.profile && !S.profile) S.profile = d.profile;
      save(); toast("Imported"); rescore(); renderBoard();
    } catch { toast("That file is not a JobRadar export"); }
  };
  window.addEventListener("beforeunload", () => { S.lastVisit = new Date().toISOString(); save(); });
}

async function boot() {
  wire(); keys();
  await loadSkills();
  const want = location.hash.slice(1);
  show(S.profile ? (["matches", "insights", "tracker", "profile"].includes(want) ? want : "matches") : "onboard");
  renderMore();
  try { await loadJobs(); } catch (e) { console.error(e); $("#freshness").textContent = "Could not load jobs"; toast("Could not load the jobs list. Refresh to try again."); return; }
  refreshAfterTrack();
  rescore();
  if (!S.profile) renderMore();
  addFromHash();
  window.addEventListener("hashchange", addFromHash); // the button can reuse an open JobRadar tab
}
boot();
