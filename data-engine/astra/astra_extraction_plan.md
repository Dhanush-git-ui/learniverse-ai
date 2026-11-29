# Astra Data Ingestion & Synchronization Plan

**Target Architecture:** Isolated `data-engine/astra/` Pipeline  
**Authorized Channel:** Astra Commercial API (`https://datasets.useastra.in/`)  
**Target Destination:** Learniverse AI Staging Store (Admin Review Gate before Production Neon DB promotion)  

---

## 1. Guiding Architecture & Compliance Principles

1. **API-First, Zero Consumer Scraping:** All automated data acquisition uses the official **Astra Commercial API** (`POST /api/commercial/v1/{jobs,hiring,study}`), never consumer Playwright scraping (`useastra.in/terms` compliance).
2. **Two-Phase Environment Isolation:**
   - **Stage 1 (Sandbox / Free):** Develop and verify parsers, Pydantic models, and deduplication against Astra Commercial's `Development` API key (`synthetic: true`, ₹0 billing).
   - **Stage 2 (Authorized Production):** Run only after Learniverse / HITAM CDC executes a Commercial workspace agreement and configures budget caps (`Monthly Usage Allowance + Prepaid Wallet`).
3. **Strict Idempotency Ledger:** Every `POST /api/commercial/v1/*` request supplies a deterministic `Idempotency-Key` UUID persisted in local staging state *before* transmission. Failed network requests replay with the same UUID + payload to recover results without duplicate billing (`replayed: true`, `billedThisAttemptPaise: 0`).
4. **Staging Quarantine Gate:** Extracted questions land in Learniverse's staging queue with `review_status = "Pending Review"` and explicit provenance (`source = "astra_commercial:<recordId>"`), preserving human/admin sign-off workflows in `question_bank_admin.py`.
5. **Strict PII Exclusion:** Recruiter/HR email lists (`/hr-list`, `/recruiters`), candidate profiles, and consumer-only editorial notes are permanently excluded.

---

## 2. Ingestion Streams & Schedules

### Stream A: One-Time Collection of Educational Questions & Career Tracks
* **Endpoint:** `POST https://useastra.in/api/commercial/v1/study`
* **Pagination:** Cursor-based (`meta.nextCursor`), delivering **1 question teaching pack per request** sorted by question identity.
* **Cost Consideration:** Commercial API public rate is **₹15 + 18% GST per study question pack**.
  - *Full-catalog projection (observed ~2,389 distinct question bank items across DSA [701], Aptitude [170], Core CS [113], SQL [160], Data Eng [130], Scenario [135], UI/UX [100], HLD [58], LLD [49], Interview [873]):* Full unselective pull equals ~₹35,835 base (+ GST).
  - *Cost-Optimization Strategy:* Negotiate an institutional flat/academic campus bundle during Astra Commercial onboarding (`cal.com/abhishvek/astra-commercial-licensing`) OR filter strictly via discovery to high-priority HITAM placement modules first (Aptitude `170` + Core CS `113` + Campus/Service Essentials).
* **Update Cadence:** **One-time initial ingestion** + optional quarterly delta sync.

---

### Stream B: Company Recruitment Processes & Career Guides
* **Endpoint:** `POST https://useastra.in/api/commercial/v1/hiring`
* **Pagination:** Cursor-based (`meta.nextCursor`), **1 company guide per request**.
* **Inventory Size:** **28 campus hiring companies** (18 mass recruiters + 10 selective).
* **Estimated Cost:** $28 \times \text{₹}25 = \text{₹}700$ (+ 18% GST = ₹826 total).
* **Update Cadence:** **Quarterly** / pre-placement season refresh.

---

### Stream C: 72-Hour Automated Job & Internship Synchronization
* **Endpoint:** `POST https://useastra.in/api/commercial/v1/jobs`
* **Pagination:** Cursor-based (`meta.nextCursor`) over frozen matching inventory, **1 record per request**.
* **Observed Live Volume:** ~4,033 active jobs (`1,620` fresher-friendly, `218` posted in last 24h) + ~820 internships (`566` in India, `43` posted in last 24h).
* **72-Hour Sync Strategy (Cost & Bandwidth Bounded):**
  1. **Filter Before Delivery:** Use Commercial free discovery filters (`location = India`, `level = Entry / Fresher`, `category = Engineering / Data / AI / Product / QA`) rather than pulling international/non-relevant executive listings.
  2. **Incremental Windowing:** Filter sync runs to newly seen/updated roles (`firstSeenAt` / `lastSeenAt` within last 72h + grace buffer) rather than re-downloading unchanged records (`₹1` per new delivery). Re-downloading an existing record incurs a fresh ₹1 charge per Astra Commercial billing rules.
  3. **Expiration Pruning:** Mark jobs missing or older than retention TTL without active refresh as expired in Learniverse staging.
* **Schedule:** Automated cron/scheduler every **72 hours** (`0 */72 * * *` / APScheduler / GitHub Actions workflow).

---

## 3. Target Data Mapping to Learniverse AI

*(Phase 1 inspection only — zero modifications performed on Learniverse databases)*

### 3.1 Study Question Packs $\rightarrow$ Learniverse `questions` + `question_company_roles`
| Astra Commercial Field (`/v1/study`) | Learniverse Target Column (`db_setup.sql` / `question_bank_admin.py`) | Transformation Rule |
| :--- | :--- | :--- |
| `recordId` | `questions.id` (`"astra_" + recordId`) & `questions.source` | Prefix namespace to guarantee zero ID collisions |
| `category` | `questions.category` | Normalize to `'DSA'`, `'Aptitude'`, `'Logical'`, `'Verbal'`, `'Computer_Fundamentals'`, `'SQL'`, `'Coding'` |
| `topics` | `questions.topic`, `questions.subtopic`, `questions.tags` (JSONB) | Primary topic -> `topic`; full array -> `tags` |
| `difficulty` | `questions.difficulty` | Capitalize (`Easy`, `Medium`, `Hard`) |
| `type` | `questions.question_type` | Map to `'mcq'`, `'coding'`, `'scenario'` |
| `question` | `questions.question`, `options`, `correct_option` | Split prompt/options where structured MCQ |
| `teaching` | `questions.explanation`, `key_points`, `examples` | Serialize structured teaching pack notes cleanly |
| `company` | `question_companies` + `question_company_roles` | Link company slug & role metadata |
| *(System metadata)* | `questions.provenance` | `"Astra Commercial Licensed Pack"` |
| *(System metadata)* | `questions.review_status` | `"Pending Review"` (requires admin approval to surface in exams) |

### 3.2 Jobs, Internships & Company Hiring Guides $\rightarrow$ New Learniverse Tables *(Proposed for Phase 2 Migration)*
Learniverse currently stores assessments/questions (`db_setup.sql`) and does not yet have `jobs`, `internships`, or `company_hiring_guides` SQL tables. Phase 2 should introduce additive migration tables:
- `astra_jobs_board` (`record_id` PK, `type`, `title`, `company_name`, `location`, `work_mode`, `category`, `level`, `experience`, `skills_json`, `salary_display`, `stipend_display`, `duration_months`, `has_ppo`, `apply_url`, `first_seen_at`, `last_seen_at`, `synced_at`, `is_active`)
- `astra_company_guides` (`record_id` PK, `company_slug`, `company_name`, `hiring_type`, `difficulty`, `test_platform`, `overview`, `eligibility_json`, `recruitment_rounds_json`, `test_sections_json`, `interview_rounds_json`, `key_topics_json`, `preparation_tips`, `careers_url`, `last_verified_at`)
- `astra_ingestion_ledger` (`run_id`, `idempotency_key` PK, `endpoint`, `cursor`, `environment`, `billed_paise`, `status`, `created_at`)

---

## 4. Pipeline Implementation Roadmap (Post-Phase 1)

1. **Commercial Onboarding (Prerequisite):**
   - Set up Astra Commercial workspace at `https://datasets.useastra.in/` and confirm institutional licensing terms for Learniverse AI / HITAM CDC student cohorts.
   - Store `ASTRA_COMMERCIAL_API_KEY` and `ASTRA_COMMERCIAL_ENV=development` strictly in backend environment variables (`.env` git-ignored).
2. **Phase 2A — Client & Pydantic Validation (`data-engine/astra/`):**
   - Implement async `httpx` client with retry backoff (`429` / `5xx`), persistent `Idempotency-Key` SQLite ledger, and `Pydantic v2` models matching `astra_data_schema.json`.
   - Validate 100% end-to-end ingestion using free synthetic `Development` environment responses.
3. **Phase 2B — Normalized SQLite Staging & Admin Sync Bridge:**
   - Transform validated records into Learniverse's staging store and verify with unit tests before any Staging/Production Neon migration.
4. **Phase 3 — 72-Hour Job & Internship Scheduler:**
   - Deploy isolated background cron job fetching incremental fresher/campus jobs & internships every 72 hours with expiration cleanup and observability logging.
