import json
import sys
from pathlib import Path
import google.generativeai as genai

BACKEND_ROOT = Path(__file__).resolve().parent.parent
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from config import settings

EMBEDDING_MODEL = settings.EMBEDDING_MODEL
if settings.GEMINI_API_KEY:
    genai.configure(api_key=settings.GEMINI_API_KEY)
else:
    raise RuntimeError("GEMINI_API_KEY must be set to build compatible RAG embeddings.")

# Load parsed JSON
with open(BACKEND_ROOT / "data" / "chunks" / "dsa_chunks.json", "r", encoding="utf-8") as f:
    data = json.load(f)

embedded_data = []

# Create embeddings matching runtime rag/retriever.py
for item in data:
    content = item["content"]
    embedding = genai.embed_content(
        model=EMBEDDING_MODEL,
        content=content,
        task_type="retrieval_document",
        output_dimensionality=settings.EMBEDDING_DIMENSIONS,
    )["embedding"]

    embedded_item = {
        "title": item["title"],
        "chapter": item["chapter"],
        "topic": item["topic"],
        "source": item["source"],
        "content": content,
        "keywords": item["keywords"],
        "embedding": embedding,
        "embedding_model": EMBEDDING_MODEL,
    }

    embedded_data.append(embedded_item)
    print(f"Embedded: {item['title']} ({item['chapter']})")

# Create output folder
(BACKEND_ROOT / "data" / "embeddings").mkdir(parents=True, exist_ok=True)

# Save embeddings
with open(BACKEND_ROOT / "data" / "embeddings" / "ods_embeddings.json", "w", encoding="utf-8") as f:
    json.dump(embedded_data, f)

print("Embedding complete")
