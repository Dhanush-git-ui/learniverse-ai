# Astra Data Extraction & Redistribution Permissions Report

**Target Domain:** `https://useastra.in/`  
**Commercial API Portal:** `https://datasets.useastra.in/`  
**Operator:** 33labs  
**Inspection Date:** November 29, 2026  

---

## 1. Executive Legal & Compliance Verdict

**CRITICAL FINDING:** Using a consumer **Astra Pro / Premium** account (`https://useastra.in/pricing`) to automatically scrape, extract, copy, or redistribute Astra's question banks, company guides, job feeds, or recruiter contacts into Learniverse AI is **explicitly prohibited** under Astra's Terms of Service and `robots.txt`.

However, Astra operates an **official B2B Commercial Data API** at **`https://datasets.useastra.in/`** (*Astra Commercial*) explicitly designed for **"colleges and training teams"** that provides authorized, structured API access to:
1. Live Jobs & Internships (`POST /api/commercial/v1/jobs`)
2. Company Recruitment Processes (`POST /api/commercial/v1/hiring`)
3. Study Question Packs (`POST /api/commercial/v1/study`)

Even under Astra Commercial, licensing is strictly **"Private use, no resale"** — meaning content may be used inside private campus placement sessions, training cohorts, and internal workshops, **not** resold or republished as an open external commercial feed.

---

## 2. Evidence Observed from Primary Sources

### 2.1 Consumer Terms of Service (`https://useastra.in/terms`)
*(Last updated: 1 October 2026)*

| Clause | Exact Policy Substance Observed | Impact on Consumer Account Extraction |
| :--- | :--- | :--- |
| **User Accounts** | Account access is strictly personal; sharing account access or credentials is forbidden. | **No multi-user extraction or credential sharing.** |
| **Intellectual Property** | *"All content, features, branding, resources, templates, software, graphics, text, and functionality available on Astra are owned by the Company and protected by copyright, trademark, and intellectual property laws. Users may not copy, resell, redistribute, reproduce, leak, or share Astra's content or resources without written permission."* | **Blocks copying/redistributing consumer UI content into Learniverse DB without written permission or commercial license.** |
| **Acceptable Use** | Explicitly prohibits:<br>• *"Share paid content publicly or privately"*<br>• *"Resell Astra resources or content"*<br>• *"Attempt to exploit, reverse engineer, or damage the platform"* | **Blocks automated Playwright scraping of consumer Pro dashboards for platform redistribution.** |
| **Termination** | Accounts violating terms may be suspended or permanently terminated without notice. | High account risk if consumer scraping is run. |

---

### 2.2 Crawler Policy (`https://useastra.in/robots.txt`)

- Search engines and AI bots are allowed on public SEO pages (`/`), **EXCEPT** the following paths are explicitly disallowed for all bots (`User-agent: *`):
  ```
  Disallow: /api/
  Disallow: /admin-panel/
  Disallow: /settings/
  Disallow: /onboarding/
  ```
- **Engineering Implication:** Unsanctioned automated polling of internal web endpoints such as `GET /api/board/hiring-chunk`, `GET /api/board/internships`, or `GET /api/board/companies` violates `robots.txt`.

---

### 2.3 Privacy Policy (`https://useastra.in/privacy`)
*(Last updated: 27/10/26)*

- Covers user account PII (name, email, Google OAuth profile photo) and explicitly limits third-party sharing.
- Recruiter contact emails (`/hr-list`, `324 recruiters at 140 companies`) contain individual hiring staff email addresses and roles.

---

### 2.4 Official Commercial Data Licensing (`https://datasets.useastra.in/`)

Astra explicitly separates consumer accounts from institutional API ingestion:

| Attribute | Commercial Policy Observed |
| :--- | :--- |
| **Target Buyers** | Colleges and placement cells, training companies, event & workshop teams. |
| **Permitted Scope** | *"Use full jobs, researched recruitment processes and teaching packs privately in campus placement sessions, events and workshops."* |
| **Redistribution Rule** | **"Private use, no resale"** — *"Reselling or redistributing the data as a commercial feed is not allowed."* |
| **Authentication** | Company Workspace (`datasets.useastra.in/commercial/workspace`) + Project-scoped API Keys (`Authorization: Bearer $ASTRA_API_KEY`, separate Development vs. Production keys) + `Idempotency-Key` UUID replay protection. |
| **Pricing Structure** | • **Monthly:** ₹5,000 + 18% GST (₹5,900 total; includes ₹2,500 shared usage)<br>• **Quarterly:** ₹13,500 + 18% GST (₹15,930 total; 10% off base fee)<br>• **Per-Record Rates (+ 18% GST):**<br>  - Jobs / Internships: **₹1 / record**<br>  - Study Question Packs: **₹15 / record**<br>  - Company Recruitment Guides: **₹25 / record**<br>• *Note on availability:* *"Development provides synthetic integration content. Production requires a configured price version and an active term. Purchases and recharges remain disabled while a payment provider and launch acceptance are pending."* Onboarding currently flows via `"Book a call"` (`https://cal.com/abhishvek/astra-commercial-licensing`). |
| **Strict Field Exclusions** | **"Never returned":** *"Candidate and recruiter contact details, our ingestion metadata and unpublished content. Each dataset is a fixed allowlist of public fields."* |

---

## 3. Dataset-by-Dataset Permission Matrix

| Dataset / Section | Consumer Pro Account (Web) | Commercial API (`datasets.useastra.in`) | Redistribution to Learniverse Students | Final Status |
| :--- | :--- | :--- | :--- | :--- |
| **Jobs & Internships** | View/save/apply in browser; Free Sheets (`/sheets/*`) downloadable | `POST /api/commercial/v1/jobs` (₹1/record) | Private campus placement portal for enrolled students *(verify term with Astra)*; **no public feed resale** | **Authorized via Commercial API only** |
| **Company Recruitment Guides** (`/campus`) | Personal study only | `POST /api/commercial/v1/hiring` (₹25/guide) | Private institutional training workshops *(verify term with Astra)* | **Authorized via Commercial API only** |
| **Question Banks (DSA, Aptitude, SQL, Core CS, HLD, LLD, Interview)** | Personal study only | `POST /api/commercial/v1/study` (₹15/pack) | Private institutional teaching sessions; **no resale or public leaking** | **Authorized via Commercial API only** |
| **Recruiter / HR Emails** (`/hr-list`) | Personal Gmail/Outlook outreach only | **Explicitly Never Returned** | **Strictly Prohibited** (PII / personal contact data) | **PERMANENTLY EXCLUDED** |
| **Handwritten Notes, AI Credits, Resume/ATS Tools, Story Bank** | Personal SaaS use only | Not exposed in Commercial API | **Strictly Prohibited** | **EXCLUDED** |

---

## 4. Compliance Guardrails Required Before Phase 2

1. **Zero Consumer Credential Scraping:** Do NOT use the consumer Pro browser session (`auth_state.json`) to perform bulk scraping of questions, notes, or `/api/board/*` endpoints.
2. **Commercial Workspace Provisioning:** Register a Learniverse / HITAM CDC institutional workspace at `https://datasets.useastra.in/auth/login?return_to=%2Fcommercial%2Fworkspace` and schedule the licensing onboarding call (`Book a call`) to execute an active Commercial Production agreement confirming whether HITAM CDC student portal access falls within **"private use in campus placement sessions and training cohorts."**
3. **Development Mode First:** Build and test the entire Phase 2 ingestion pipeline exclusively against Astra's free `Development` API key, which returns synthetic test records (`"synthetic": true`, `billedThisAttemptPaise: 0`).
4. **Hard Block on PII:** Implement an explicit deny-list ensuring recruiter contacts (`/hr-list`, `/recruiters`), candidate data, and handwritten editorial notes are never ingested or stored.
