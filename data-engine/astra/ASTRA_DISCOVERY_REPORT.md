# Astra Platform Discovery Report (Phase 1)

**Target Platform:** `https://useastra.in/` (Commercial Portal: `https://datasets.useastra.in/`)  
**Project Workspace:** `data-engine/astra/`  
**Authenticated Account Plan Verified:** Pro plan (`useastra.in`)  
**Discovery Completion Date:** November 29, 2026  

---

## 1. Executive Summary

Phase 1 website discovery was successfully executed in an isolated environment (`data-engine/astra/`) against **Astra** (`https://useastra.in/`) following manual authentication with an active Astra Pro subscription. Zero bulk data extraction was performed, zero credentials or session tokens were saved to source control, and zero modifications were made to Learniverse AI's application code or production databases.

### Key Findings:
1. **Official Commercial Data API Discovered (`https://datasets.useastra.in/`):** Astra provides an official B2B commercial REST API (`POST /api/commercial/v1/{jobs,hiring,study}`) explicitly built for colleges, placement cells, and training teams—meaning Learniverse AI does **not** need fragile HTML scraping to ingest authorized datasets.
2. **Strict Consumer vs. Commercial Boundary:** Astra's consumer Terms of Service (`useastra.in/terms`) strictly prohibit automated scraping, copying, or redistributing content obtained through a consumer Pro login. All Phase 2 automated ingestion must route through the authorized **Astra Commercial API** (following formal workspace onboarding and license verification).
3. **Complete Platform Taxonomy Mapped:** Mapped **17 distinct sections**, **11 dedicated Question Banks (~1,733+ distinct items plus 701 DSA + 873 Role Interview items)**, **28 Campus Placement Guides**, **8 Tech Career Tracks + 8 Non-Tech Domains (30 specialized roles)**, **4,033 live jobs**, and **820 live internships**.

---

## 2. Environment Setup & Isolation Verification

- **Isolated Directory:** `data-engine/astra/`
- **Virtual Environment:** `data-engine/astra/.venv` (Python 3.13.13)
- **Installed Libraries:** `playwright` (1.65.2 + Chromium 159), `beautifulsoup4` (4.15.0), `httpx` (0.29.0), `pydantic` (2.14.4), `pandas` (3.1.1)
- **Git Security Exclusions:** `.gitignore` rules verified for `.venv/`, `session/`, `chrome_profile/`, `auth_state.json`, cookies, and tokens.

---

## 3. Authenticated Platform Architecture Overview

Astra operates on a Next.js (Turbopack) web stack divided cleanly into two primary top-level workspaces:

1. **Prep Workspace (`/prep`):** Personalized career readiness engine with sidebar sections:
   - **DASHBOARD:** `Home` (`/prep`), `Planner` (`/prep/planner`), `Review` (`/prep/review`), `Analytics` (`/prep/analytics`)
   - **PRACTICE:** `Tech Prep` (`/tech-prep`), `Non-tech Prep` (`/non-tech-prep`), `Flashcards` (`/tech-prep/practice`), `Mock Tests` (`/prep/mock`), `HR Notes` (`/non-tech-prep/notes`), `Campus` (`/campus/app`)
   - **QUESTION BANKS (11 Dedicated Banks):** `DSA` (`/dsa`), `Interview Questions` (`/interview-questions`), `Aptitude Questions` (`/aptitude-questions`), `Core CS Subjects` (`/core-subjects`), `OOPs Concepts` (`/oops-concepts`), `SQL Questions` (`/sql-questions`), `High Level Design` (`/hld-questions`), `Low Level Design` (`/lld-questions`), `Data Engineering` (`/data-engineering`), `UI/UX Questions` (`/ui-ux-questions`), `Scenario-Based Questions` (`/scenario-based-questions`)
   - **MORE:** `Progress`, `Analytics`, `Projects`, `Handwritten Notes` (`/notes`), `Career Blogs` (`/career-blogs`), `Knowledge Base` (`/knowledge-base`), `Free Resources` (`/free-resources`)

2. **Hiring & Jobs Workspace (`/hiring`):** Live role aggregator with top-level filters:
   - **FIND WORK:** `Jobs` (`/hiring`), `Internships` (`/internships`), `Remote Jobs` (`/remote-jobs`), `Mass Hiring` (`/mass-hiring`), `Quick Apply` (`/quick-apply`), `LinkedIn to Jobs` (`/linkedin-to-jobs`)
   - **APPLY:** `Resume Builder`, `AI Agents`, `Recruiter Contacts` (`/hr-list`), `Founder Outreach`
   - **TRACK:** `Tracker` (`/hiring-tracker`), `Job Sprint`
   - **MORE:** `Resume to Jobs`, `Companies` (`/hiring-companies`), `Off-campus Calendar` (`/off-campus-calendar`), `Salaries` (`/salaries`), `Free Job Sheets` (`/sheets/*`)

---

## 4. Complete Content Inventory & Record Counts

*(Observed live on November 29, 2026 via authenticated session & official API specs; detailed per-category metadata recorded in `astra_categories.json`)*

### 4.1 Educational Question Banks
| Bank Name | Authenticated URL | Observed Count | Breakdown / Subcategories | Pagination |
| :--- | :--- | :---: | :--- | :--- |
| **DSA Problems** | `/dsa` | **701** | 14 Patterns (`Arrays`, `DP`, `Trees`, `Graphs`, etc.); `Top 75 Blind` & `50 Essentials` | `Showing 1–20 of 701` (36 pages) |
| **Company DSA Sheets** | `/dsa/companies` | **149 companies** | `Swiggy (74)`, `Amazon (67)`, `Adobe (66)`, `Cisco (66)`, `Oracle (64)`, etc. | Single-page searchable grid |
| **Interview Questions** | `/interview-questions` | **873** | 18 role banks (`AI/ML 131`, `Backend 93`, `Data Analyst 74`, `Frontend 60`, etc.) | Role cards $\rightarrow$ Prev/Next item |
| **Aptitude Questions** | `/aptitude-questions` | **170** | `Quantitative (40)`, `Logical (47)`, `Verbal (43)`, `Situational (40)` (`E:61 / M:61 / H:48`) | Numbered pages (1..11) |
| **SQL Questions** | `/sql-questions` | **160** | `Basics`, `Aggregation`, `CASE`, `Constraints`, `Joins`, `Views` (`E:39 / M:74 / H:47`) | Numbered pages (1..16) |
| **Scenario-Based** | `/scenario-based-questions` | **135** | Technical & real-world role scenarios (`E:47 / M:60 / H:28`) | Numbered pages (1..9) |
| **Data Engineering** | `/data-engineering` | **130** | `ETL`, `Data Warehousing`, `Pipelines`, `Streaming`, `Big Data` (`E:34 / M:61 / H:35`) | Numbered pages (1..9, 16/page) |
| **Core CS Subjects** | `/core-subjects` | **113** | `DBMS`, `OS`, `Networks`, `Protocols`, `Threads`, `OOP` (`E:14 / M:71 / H:28`) | Numbered pages (1..8) |
| **UI/UX Questions** | `/ui-ux-questions` | **100** | `Accessibility`, `Design Systems`, `Information Architecture`, etc. | `Showing 1–16 of 100` (7 pages) |
| **High Level Design** | `/hld-questions` | **58** | 7 themes (`E:9 / M:22 / H:27`); 5-stage interactive round walkthrough | Theme tabs + 5-step modal |
| **Low Level Design** | `/lld-questions` | **49** | `Object-Oriented Design`, `System Design`, `Game Design` (`E:6 / M:25 / H:18`) | Numbered pages (1..4) |
| **OOPs Concepts** | `/oops-concepts` | **17 cards** | 10 concept groups (`Inheritance`, `SOLID`, `Polymorphism`, `Memory Mgmt`, etc.) | Single-page grid |

### 4.2 Career Roles & Preparation Tracks
Detailed breakdown stored in `astra_career_roles.json`:
- **8 Tech Career Tracks (`/tech-prep/<slug>`):** Software Engineer Backend (`547`), AI/ML Engineer (`368`), Data Engineer (`352`), Data Analyst (`321`), Campus & Service Companies (`290`), QA/SDET (`237`), Frontend Engineer (`193`), DevOps/Cloud (`121`).
- **8 Non-Tech Career Domains + 30 Sub-Roles (`/non-tech-prep/<slug>`):** Human Resources (`40 core + 6 sub-roles`), Business & Data Analyst (`40 + 3`), Product (`40 + 4`), Sales (`40 + 3`), Marketing (`40 + 3`), Finance (`40 + 5`), Consulting (`40 + 3`), Customer Success (`40 + 3`).
- **Supplemental Prep Assets:** Timed Aptitude Mock Tests (`/prep/mock`: `10 Q / 13 min` & `20 Q / 25 min`), HR Interview Notes (`/non-tech-prep/notes`: `12 chapters`), Behavioural Story Bank (`/non-tech-prep/stories`: `12 stories`), Handwritten Notes (`/notes`: `5 packs`), Knowledge Base (`/knowledge-base`: `10+ quizzes`).

### 4.3 Company Placement Guides (`/campus/app`)
- **Total Companies:** **28** (`18` Mass Recruiters including Infosys, TCS, Wipro, Accenture, Cognizant, Capgemini, HCLTech, Tech Mahindra, LTIMindtree; `10` Selective including Zoho, Intuit).
- **Content Structure:** Test platform (`TCS NQT`, `InfyTQ`, etc.), difficulty, batch/CGPA/backlog/gap-year eligibility rules, hiring rounds, and **40+ curated past questions per company** (`1,180` total cited on `/pricing`).

### 4.4 Jobs & Internships Boards
- **Live Jobs (`GET /api/board/hiring-chunk`):** **`4,033`** open jobs (`1,620` fresher-friendly, `831` top paying, `273` work from home, `218` fresh today; **`197`** mass-hiring fresher roles across `10` recruiters).
- **Live Internships (`GET /api/board/internships`):** **`820`** records returned by API (`686` displayed active in India `566` + International `120`; `43` fresh today; `29` stipend stated; `29` Summer 2027).
- **Companies Directory (`GET /api/board/companies`):** **`1,384`** hiring companies (`1,430` observed on initial board load).
- **Off-Campus Calendar (`/off-campus-calendar`):** `460` roles across `310` companies.
- **Public Sitemap (`/sitemap.xml`):** `8,300` total indexed URLs (`7,001` under `/jobs/*`, `729` under `/internships/*`).

### 4.5 Excluded PII & Editorial Assets
- **Recruiter Contacts (`/hr-list`, `/recruiters`):** `324` individual recruiter emails across `139–140` companies (`EXPLICITLY EXCLUDED` from Commercial APIs & strictly prohibited from extraction/redistribution).

---

## 5. Deliverable Index (`data-engine/astra/`)

1. **`ASTRA_DISCOVERY_REPORT.md`** — Executive Phase 1 overview and verified structural inventory.
2. **`astra_categories.json`** — Complete category specification with URLs, subcategories, counts, fields, pagination, permissions, and update cadence.
3. **`astra_career_roles.json`** — Structured taxonomy of all 8 tech tracks, 8 non-tech tracks (30 sub-roles), 18 interview banks, and hiring categories.
4. **`astra_data_schema.json`** — Exact schemas from Astra Commercial API (`/api/commercial/v1/*`), web board JSON endpoints (`/api/board/*`), and UI detail views.
5. **`astra_permissions_report.md`** — Legal/TOS/robots.txt audit differentiating consumer Pro restrictions from Commercial API rights.
6. **`astra_extraction_plan.md`** — Authorized ingestion architecture, idempotency ledger design, cost projections, and mapping to Learniverse AI schemas.

---

## 6. Recommended Next Steps (Pre-Phase 2 Gate)

1. Review `astra_permissions_report.md` and `astra_extraction_plan.md` to approve institutional onboarding at **`https://datasets.useastra.in/`**.
2. Schedule the Astra Commercial licensing call to confirm institutional student-portal usage terms (`Private use, no resale`) and negotiate pricing for bulk study question packs.
3. Obtain an **Astra Commercial Development API Key** to implement and test Phase 2 ingestion against synthetic test payloads before provisioning production credits.
