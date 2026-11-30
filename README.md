# Learniverse AI

Learniverse AI is an interactive, state-of-the-art educational platform designed to help students master **Data Structures and Algorithms (DSA)**. 

Powered by a **Dual-Persona Retrieval-Augmented Generation (RAG)** pipeline, Learniverse AI pairs you with two distinct virtual mentors who ground their answers in academic textbooks to guide you through coding challenges and computer science concepts.

---

## Key Features

* **Dual-Persona Mentoring:**
  * **Teacher AI:** Provides structured, precise, step-by-step textbook explanations utilizing correct computer science terminology.
  * **Peer AI:** Explains complex concepts in simple, intuitive, and relatable ways using friendly analogies, acting like your smart study partner.
* **Grounded Textbook Reference (RAG):** Answers are strictly grounded in university-level reference material (such as *Open Data Structures*), preventing hallucinations.
* **Citations & Sources:** Every response lists the specific textbook chapters and sections referenced during generation.
* **Interactive Question Cards:** Solve topic-specific coding problems, get hints, and submit your answers for evaluation.
* **Sleek, Modern UI:** A fully responsive glassmorphism dashboard built with React, TailwindCSS, and dark mode aesthetics.

---

## Technology Stack

| Layer | Technology |
|---|---|
| **Frontend** | React (TypeScript), Vite, TailwindCSS, Shadcn/UI, Lucide Icons |
| **Backend** | FastAPI, Python, Uvicorn |
| **Vector Search** | ChromaDB (Persistent Vector DB) |
| **Embeddings** | Google Gemini Embeddings API (`text-embedding-004`) |
| **Generative LLM** | Google Gemini API (`gemini-3.5-flash`) |

---

## Project Architecture

```
learniverse-ai/
├── src/                    # Main React/Vite application
│   ├── components/         # Shared UI, layout, and assessment components
│   ├── pages/              # Route-level views
│   ├── services/           # API clients and browser-side services
│   ├── data/               # Static learning and assessment content
│   └── test/               # Frontend unit tests and setup
├── backend/                # FastAPI application and Python services
│   ├── app.py               # Application composition and shared middleware
│   ├── auth*.py             # Identity verification and authentication routes
│   ├── placement_assessment_system/ # Assessment API, persistence, and scoring
│   ├── rag/                 # Retrieval-augmented generation pipeline
│   ├── scraper/             # Source ingestion utilities
│   ├── tests/               # Backend regression and security tests
│   ├── migrations/          # Database migration notes and scripts
│   └── requirements.txt     # Backend dependencies
├── data-engine/astra/       # Astra data integration and synthetic tests
├── docs/                    # Architecture, audits, deployment, guides, and testing
├── public/                  # Static assets served by Vite
├── scripts/                 # Project tooling and verification scripts
├── .github/workflows/       # CI workflows
├── package.json              # Frontend scripts and dependencies
└── vite.config.ts            # Vite development/build configuration
```

### Documentation

Start at [`docs/README.md`](docs/README.md) for the documentation index. Audit records, deployment runbooks, and feature guides live in separate folders under `docs/`.

---

## Installation & Setup

### Prerequisites
* **Node.js** (v18+)
* **Python** (v3.10+)
* **Gemini API Key** (Get one from [Google AI Studio](https://aistudio.google.com/))

### 1. Backend Setup

1. Navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Create and activate a virtual environment:
   ```bash
   python -m venv venv
   # On Windows:
   .\venv\Scripts\activate
   # On macOS/Linux:
   source venv/bin/activate
   ```
3. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```
4. Create a `.env` file inside the `backend` folder and add your Gemini API Key:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   ```
5. Start the FastAPI server on port 8000:
   ```bash
   python -m uvicorn app:app --reload --port 8000
   ```

### 2. Frontend Setup

1. Open a new terminal in the project root directory (`learniverse-ai-main`) and install npm dependencies:
   ```bash
   npm install
   ```
2. Start the Vite development server:
   ```bash
   npm run dev
   ```
3. Open `http://localhost:8080` in your web browser.

---

## How the RAG Pipeline Works

```mermaid
graph TD
    User([User Query]) --> Frontend[React UI]
    Frontend -->|POST /api/chat| Proxy[Vite Proxy]
    Proxy -->|Forward| API[FastAPI app.py]
    API -->|Query, Topic, Category| RAG[RAG Orchestrator]
    RAG -->|Vector Search| Chroma[(ChromaDB)]
    Chroma -->|Relevant context chunks| RAG
    RAG -->|Context + Query + History| Gen[LLM Generator]
    Gen -->|Gemini API| Teacher[Teacher AI Persona]
    Gen -->|Gemini API| Peer[Peer AI Persona]
    Teacher -->|Format JSON| API
    Peer -->|Format JSON| API
    API -->|teacher_answer, peer_answer, sources| User
```

1. **Query & Category:** The React UI triggers `/api/chat`, passing the query, topic, and category.
2. **Context Retrieval:** `retriever.py` encodes the query using Google Gemini Embeddings API and queries the ChromaDB collection (`dsa_books`).
3. **Dual Prompting:** `generator.py` injects the retrieved context and history into structured instructions for the **Teacher** and **Peer** personas.
4. **Answer Generation:** The Gemini model (`gemini-2.5-flash`) generates the customized responses, which are packaged along with source details and returned to the frontend.

---

## License
This project is open-source and available for educational purposes.
