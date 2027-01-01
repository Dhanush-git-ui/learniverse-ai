"""The settings a new install starts with: version 1 of pri_settings_versions.

The benchmark numbers are Learniverse's own starting estimates, NOT official company cutoffs. How each company
hires and who may apply come from the public pages in `links`. Placement staff are expected to replace both with
what they learn from real drives (Admin > Readiness > Companies).
"""
ESTIMATE_NOTE = "Learniverse estimate based on how the company hires. Not an official cutoff."

WEIGHTS = {"dsa": 20, "technical": 15, "aptitude": 10, "projects": 10, "ai": 5, "communication": 10,
           "interview": 10, "experience": 10, "consistency": 5, "profile": 5}

_ORDER = ("aptitude", "reasoning", "verbal", "dsa", "programming", "technical", "communication", "interview", "projects")
# slug, name, type, then (required, weight) in _ORDER, None where the company does not test the skill.
# Weights of a company add up to 100.
_COMPANIES = [
    ("tcs", "TCS", "service", (75, 15), (70, 12), (65, 10), (55, 12), (60, 13), (65, 13), (70, 10), (60, 10), (50, 5)),
    ("infosys", "Infosys", "service", (70, 14), (75, 16), (70, 13), (50, 10), (65, 14), (65, 11), (65, 9), (60, 9), (45, 4)),
    ("wipro", "Wipro", "service", (70, 14), (65, 12), (65, 12), (50, 11), (60, 14), (60, 12), (65, 11), (60, 9), (45, 5)),
    ("accenture", "Accenture", "service", (65, 12), (70, 13), (65, 10), (50, 10), (60, 13), (65, 13), (75, 15), (65, 10), (45, 4)),
    ("cognizant", "Cognizant", "service", (70, 13), (65, 12), (60, 8), (55, 12), (65, 15), (65, 13), (70, 13), (60, 9), (50, 5)),
    ("capgemini", "Capgemini", "service", (55, 5), (70, 13), (70, 13), (50, 11), (65, 17), (70, 17), (65, 10), (60, 9), (50, 5)),
    ("deloitte", "Deloitte", "service", (70, 13), (70, 13), (70, 12), (50, 9), (60, 12), (65, 13), (70, 11), (70, 12), (50, 5)),
    ("amazon", "Amazon", "product", None, (65, 6), None, (85, 32), (85, 22), (75, 12), (70, 8), (75, 14), (60, 6)),
    ("microsoft", "Microsoft", "product", None, (65, 5), None, (85, 32), (85, 22), (80, 14), (70, 7), (75, 13), (65, 7)),
    ("google", "Google", "product", None, (70, 6), None, (90, 37), (90, 24), (75, 10), (70, 6), (80, 13), (60, 4)),
    ("oracle", "Oracle", "product", (65, 7), (70, 8), (60, 5), (70, 18), (75, 17), (80, 18), (65, 6), (70, 11), (65, 10)),
    ("salesforce", "Salesforce", "product", None, (65, 6), None, (80, 28), (80, 20), (80, 18), (70, 7), (75, 11), (70, 10)),
]

# What public pages said when they were read on 2027-01-01: how the company hires, who may apply, the pages.
# None of these pages publishes a pass mark, so the benchmarks above stay estimates.
_RESEARCH: dict[str, dict] = {
    "tcs": {
        "process": "One NQT of 190 minutes. Foundation part: numerical, verbal and reasoning ability, 25 minutes each. Advanced part: "
                   "advanced quantitative and reasoning (25 minutes) and coding (90 minutes), needed for Digital and Prime. "
                   "The test result decides a Ninja, Digital or Prime interview.",
        "min_cgpa": 6.0, "max_backlogs": 0,
        "notes": "60% or 6 CGPA throughout academics. Gaps in education of 24 months at most.",
        "links": ["https://www.tcs.com/careers/india/tcs-fresher-hiring-nqt-2025"]},
    "infosys": {
        "process": "Online test: mathematical ability (10 questions), analytical reasoning (15), verbal ability (20), pseudo code (5), "
                   "puzzles (4), English grammar and writing. Then a technical interview and an HR interview.",
        "min_cgpa": 6.5, "max_backlogs": 0, "notes": "65% or 6.5 CGPA in Class 10, Class 12 and graduation.",
        "links": ["https://prepinsta.com/infosys/recruitment-process/"]},
    "wipro": {
        "process": "An online assessment with aptitude and coding, then interviews.",
        "min_cgpa": 6.0, "max_backlogs": None,
        "notes": "60% or 6.0 CGPA is commonly reported. Sources disagree on whether one backlog is allowed, so check the drive notice.",
        "links": ["https://www.guvi.in/blog/wipro-elite-nth-eligibility/"]},
    "accenture": {
        "process": "Cognitive ability and technical questions (90 questions in 90 minutes), 2 coding questions in 45 minutes, a spoken "
                   "English communication test of about 20 minutes, then the interview.",
        "min_cgpa": 6.5, "max_backlogs": 0, "notes": "Most drives ask for 65% or 6.5 CGPA, and some accept 60%.",
        "links": ["https://unstop.com/blog/eligibility-criteria-for-accenture/amp",
                  "https://faceprep.in/article/accenture-recruitment-2026-eligibility-and-exam-pattern/"]},
    "cognizant": {
        "process": "A 2.5 hour assessment of quantitative and logical ability and coding, a spoken communication test, a technical "
                   "interview on projects with AI and cloud basics, then an HR interview.",
        "min_cgpa": None, "max_backlogs": 0, "notes": "60% in Class 10, Class 12 and graduation.",
        "links": ["https://unstop.com/blog/cognizant-campus-hiring-2026-freshers-guide/amp"]},
    "capgemini": {
        "process": "Technical and pseudo code questions (40), English (30), 4 game-based cognitive tasks and a behavioural section, then "
                   "2 coding questions in 45 minutes, a technical interview with project discussion and an HR interview.",
        "min_cgpa": None, "max_backlogs": 0,
        "notes": "60% throughout academics. No Capgemini interview in the last 6 months.",
        "links": ["https://prepinsta.com/capgemini/eligibility-criteria/"]},
    "deloitte": {
        "process": "Shortlisting on skills and academics, an online assessment (aptitude, verbal, technical and coding), then an interview "
                   "covering technical, project and behavioural questions.",
        "min_cgpa": 6.5, "max_backlogs": 0,
        "notes": "60% or 6.5 CGPA in the current degree. CS, IT, AI and DS, and circuit branches.",
        "links": ["https://mitujjain.ac.in/uploads/placementnotice/69aa703e70a2f.pdf",
                  "https://www.guvi.in/blog/deloitte-nla-recruitment-process/"]},
    "amazon": {
        "process": "Online assessment: coding (about 70 minutes), workstyles (about 15 minutes) and, for full-time roles in some countries, "
                   "a work simulation (about 60 minutes). It looks at coding, problem solving and the Leadership Principles.",
        "min_cgpa": None, "max_backlogs": None, "notes": "No minimum marks were found on the company's page.",
        "links": ["https://www.amazon.jobs/content/en/how-we-hire/university/sde-oa"]},
    "microsoft": {
        "process": "Resume screening, an online coding test (arrays, strings, trees, graphs, dynamic programming), two technical rounds on "
                   "DSA with some system design, a behavioural coding round, then HR.",
        "min_cgpa": None, "max_backlogs": 0,
        "notes": "Microsoft publishes no CGPA cutoff. Colleges often shortlist at 7.5. CS and IT branches, usually ECE.",
        "links": ["https://faceprep.in/article/microsoft-eligibility-criteria-for-freshers-2026/"]},
    "google": {
        "process": "Application, an online coding test or recruiter call, a technical screen, then about 3 to 4 interviews on coding and "
                   "on teamwork and handling ambiguity, and a hiring committee.",
        "min_cgpa": None, "max_backlogs": None,
        "notes": "No fixed cutoff is published. A degree in computer science or a related field, or equal practical experience.",
        "links": ["https://unstop.com/blog/google-recruitment-process/amp"]},
    "oracle": {
        "process": "One campus report: 20 multiple-choice questions (with aptitude and English) and 2 coding questions in 120 minutes, then "
                   "three interviews on projects, OOP, system design and networking.",
        "min_cgpa": None, "max_backlogs": None, "notes": "That campus drive asked for 7 CGPA. Other drives may differ.",
        "links": ["https://www.geeksforgeeks.org/?p=1060496"]},
    "salesforce": {
        "process": "An online test of 3 coding questions in about 90 minutes, technical interviews on coding, computer fundamentals (OOP, "
                   "OS, DBMS, networks) and projects, and a final technical and behavioural round.",
        "min_cgpa": None, "max_backlogs": None, "notes": "No minimum marks were found on the company's page.",
        "links": ["https://www.salesforce.com/blog/futureforce-india-software-engineer/"]},
}


def default_settings() -> dict:
    companies = []
    for slug, name, kind, *rules in _COMPANIES:
        found = _RESEARCH[slug]
        companies.append({
            "slug": slug, "name": name, "type": kind, "active": True, "verified": False, "source": ESTIMATE_NOTE,
            "benchmarks": {skill: {"required": rule[0], "weight": rule[1]} for skill, rule in zip(_ORDER, rules) if rule},
            "process": found["process"], "links": found["links"],
            "eligibility": {"min_cgpa": found["min_cgpa"], "max_backlogs": found["max_backlogs"], "branches": [],
                            "notes": found["notes"]}})
    return {"weights": dict(WEIGHTS), "companies": companies}
