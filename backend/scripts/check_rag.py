import sys
from pathlib import Path
import chromadb

CHROMA_DIR = Path(__file__).resolve().parents[1] / "chroma_db"
COLLECTION_NAME = "dsa_books"


def inspect_chroma() -> int:
    client = chromadb.PersistentClient(path=str(CHROMA_DIR))
    collections = client.list_collections()
    names = [col.name for col in collections]
    print("Collections present:", names)
    if COLLECTION_NAME not in names:
        print(f"Missing collection '{COLLECTION_NAME}' in {CHROMA_DIR}. Run backend/services/ai_tutor/scraper/store_embeddings.py after indexing.")
        return 1

    collection = client.get_collection(COLLECTION_NAME)
    count = collection.count()
    print(f"Collection '{COLLECTION_NAME}' count: {count}")
    results = collection.get(limit=min(count, 500), include=["metadatas"])
    topics = {
        meta["chapter"]
        for meta in (results.get("metadatas") or [])
        if isinstance(meta, dict) and meta.get("chapter")
    }
    print("Chapters:", sorted(topics))
    return 0 if count > 0 else 1


if __name__ == "__main__":
    raise SystemExit(inspect_chroma())