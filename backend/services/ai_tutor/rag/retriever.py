from pathlib import Path

# Important: This assumes config is imported/available, but retriever might be 
# imported from inside app.py which already set up path, or from terminal directly.
# Let's ensure backend_dir is in path.
import sys
backend_dir = Path(__file__).resolve().parents[3]
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

import logging

from config import settings

logger = logging.getLogger("learniverse.rag")

# Connect to ChromaDB
RAG_DIR = Path(__file__).resolve().parent
# The vector index stays at backend/chroma_db (built by services/ai_tutor/scraper).
CHROMA_DIR = backend_dir / "chroma_db"

# [FIX H-6] Lazy load ChromaDB connection and heavy SDKs on demand
_chroma_client = None
_dsa_collection = None

def get_chroma_collection():
    # ponytail: ceiling=local Chroma SQLite vector DB scan, upgrade=Qdrant / Pinecone distributed cluster
    global _chroma_client, _dsa_collection
    if _chroma_client is None:
        chroma_path = CHROMA_DIR
        sqlite_path = chroma_path / "chroma.sqlite3"
        if not sqlite_path.is_file():
            raise FileNotFoundError(f"ChromaDB collection index not found at {chroma_path}")
        import sqlite3
        con = sqlite3.connect(f"file:{sqlite_path}?mode=ro", uri=True)
        try:
            has_collection = con.execute(
                "SELECT 1 FROM collections WHERE name = 'dsa_books' LIMIT 1"
            ).fetchone()
        finally:
            con.close()
        if not has_collection:
            raise LookupError("ChromaDB collection 'dsa_books' has not been indexed yet")
        import chromadb
        client = chromadb.PersistentClient(path=str(chroma_path))
        collection = client.get_collection(name="dsa_books")
        built_with = (collection.metadata or {}).get("embedding_model")
        if built_with != settings.EMBEDDING_MODEL:
            # Vectors from different models cannot be compared: searching would return
            # unrelated passages presented as sources. Refuse until the index is rebuilt.
            raise LookupError(
                f"The textbook index was built with {built_with or 'an unrecorded model'}, "
                f"not {settings.EMBEDDING_MODEL}; rebuild it before enabling retrieval."
            )
        _chroma_client, _dsa_collection = client, collection
    return _chroma_client, _dsa_collection

def get_gemini_embedding(text: str):
    """Fetches embedding via Google Gemini API without using local PyTorch RAM."""
    import google.generativeai as genai
    current_key = settings.GEMINI_API_KEY
    if current_key:
        genai.configure(api_key=current_key)
    
    response = genai.embed_content(
        model=settings.EMBEDDING_MODEL,
        content=text,
        task_type="retrieval_query",
        output_dimensionality=settings.EMBEDDING_DIMENSIONS,
    )
    return response["embedding"]

def retrieve_context(query, category="DSA", top_k=5, num_results=None):
    if num_results is not None:
        top_k = num_results
    try:
        _, current_collection = get_chroma_collection()
    except Exception as e:
        logger.warning("Textbook retrieval is unavailable: %s", e)
        return []
    # STEP 1: Convert query into embedding via Gemini API
    query_embedding = get_gemini_embedding(query)
    # STEP 2: Query ChromaDB
    results = current_collection.query(
        query_embeddings=[query_embedding],
        n_results=top_k
    )

    # STEP 3: Extract results
    documents = results["documents"][0] if results and "documents" in results and results["documents"] else []
    metadatas = results["metadatas"][0] if results and "metadatas" in results and results["metadatas"] else []
    distances = results["distances"][0] if results and "distances" in results and results["distances"] else []

    # Import SIMILARITY_THRESHOLD from centralized settings
    SIMILARITY_THRESHOLD = settings.SIMILARITY_THRESHOLD

    retrieved_chunks = []

    # STEP 4: Combine everything cleanly
    for doc, metadata, distance in zip(
        documents,
        metadatas,
        distances
    ):
        # Ignore chunks that are not similar enough (distance above threshold)
        if distance > SIMILARITY_THRESHOLD:
            continue

        retrieved_chunks.append({
            "text": doc,
            "metadata": metadata,
            "score": round(distance, 4),
            # Flattened keys to support direct dict access doc['book']
            "book": metadata.get("book", "Open Data Structures") if metadata else "Open Data Structures",
            "chapter": metadata.get("chapter", "Unknown") if metadata else "Unknown",
            "topic": metadata.get("topic", "Unknown") if metadata else "Unknown",
            "content_type": metadata.get("content_type", "general") if metadata else "general"
        })

    return retrieved_chunks

if __name__ == "__main__":

    query = "What is an AVL Tree?"

    results = retrieve_context(query)

    for item in results:

        print("=" * 50)

        print("SCORE:", item["score"])

        print("METADATA:")
        print(item["metadata"])

        print("\nTEXT:")
        print(item["text"][:500])