"""Topic list, preloaded topic content and AI-generated topic material."""
import json
import logging
import os

from fastapi import APIRouter, Depends, HTTPException, Query
from starlette.requests import Request

from modules.identity.auth import verify_api_key
from rate_limiter import limiter

logger = logging.getLogger("learniverse.backend")
router = APIRouter()
BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

@router.get("/api/topics")
def get_topics():
    return {
        "categories": ["DSA"],
        "topics": {
            "DSA": ["Array", "Linked List", "Stack", "Queue", "Tree", "BST", "AVL Tree", "Sorting", "Searching", "Graph"]
        }
    }

VALID_TOPICS = {
    "Array", "Linked List", "Stack", "Queue", "Tree", "BST", "AVL Tree", "Sorting", "Searching", "Graph",
    "Sorting Algorithms", "Searching Algorithms", "Binary Trees", "Graph Algorithms", "Hash Tables", "Stack & Queue", "Linked Lists", "Dynamic Programming", "Greedy Algorithms", "Complexity Analysis"
}

from utils.cache_manager import topic_cache

@router.get("/api/topic/overview", dependencies=[Depends(verify_api_key)])
@limiter.limit("6/minute")
async def get_topic_overview(request: Request, topic: str = Query(...)):
    if topic not in VALID_TOPICS:
        raise HTTPException(status_code=400, detail="Invalid topic name.")
    
    cache_key = f"overview_{topic}"
    cached = topic_cache.get(cache_key)
    if cached:
        return cached
    try:
        from rag.generator import get_model
        from rag.dsa_prompts import OVERVIEW_PROMPT
        model = get_model()
        prompt = OVERVIEW_PROMPT.format(topic=topic)
        response = await model.generate_content(prompt)
        # model.generate_content returns a sanitized string
        result = {"markdown": response if isinstance(response, str) else str(response)}
        
        # Cache for 1 hour (3600 seconds)
        topic_cache.set(cache_key, result, 3600)
        return result
    except Exception as e:
        logger.error("[get_topic_overview]: %s", e)
        raise HTTPException(status_code=500, detail="Failed to generate topic overview.")


@router.get("/api/topic/mcqs", dependencies=[Depends(verify_api_key)])
@limiter.limit("20/minute")
async def get_topic_mcqs(request: Request, topic: str = Query(...)):
    if topic not in VALID_TOPICS:
        raise HTTPException(status_code=400, detail="Invalid topic name.")
    
    cache_key = f"mcqs_{topic}"
    cached = topic_cache.get(cache_key)
    if cached:
        return cached
    try:
        from rag.generator import get_model
        from rag.dsa_prompts import MCQ_PROMPT
        model = get_model()
        prompt = MCQ_PROMPT.format(topic=topic)
        response = await model.generate_content(prompt)
        raw_text = (response if isinstance(response, str) else getattr(response, "text", str(response))).strip()
        if raw_text.startswith("```"):
            raw_text = raw_text.split("```")[1]
            if raw_text.startswith("json"):
                raw_text = raw_text[4:]
        mcqs = json.loads(raw_text.strip())
        result = {"mcqs": mcqs}
        
        topic_cache.set(cache_key, result, 3600)
        return result
    except Exception as e:
        logger.error("[get_topic_mcqs]: %s", e)
        raise HTTPException(status_code=500, detail="Failed to generate MCQs.")

@router.get("/api/topic/coding", dependencies=[Depends(verify_api_key)])
@limiter.limit("20/minute")
async def get_topic_coding(request: Request, topic: str = Query(...)):
    if topic not in VALID_TOPICS:
        raise HTTPException(status_code=400, detail="Invalid topic name.")
    try:
        from rag.generator import get_model
        from rag.dsa_prompts import CODING_PROMPT

        model = get_model()
        prompt = CODING_PROMPT.format(topic=topic)
        response = await model.generate_content(prompt)
        
        # Clean up code blocks
        raw_text = (response if isinstance(response, str) else getattr(response, "text", str(response))).strip()
        if raw_text.startswith("```"):
            raw_text = raw_text.split("```")[1]
            if raw_text.startswith("json"):
                raw_text = raw_text[4:]
                
        coding_challenges = json.loads(raw_text.strip())
        return {"challenges": coding_challenges}
    except Exception as e:
        logger.error("[get_topic_coding]: %s", e)
        raise HTTPException(status_code=500, detail="Failed to generate coding challenges. Please try again.")


DATA_DIR = os.path.join(BACKEND_DIR, "data", "topics")

def load_preloaded_topic(topic_name: str) -> dict:
    from utils.cache_manager import topic_cache
    cache_key = f"preloaded_topic_{topic_name}"
    cached = topic_cache.get(cache_key)
    if cached:
        return cached
    if topic_name == "Stack & Queue":
        # Load stack.json and queue.json and merge them!
        stack_data = {}
        queue_data = {}
        stack_path = os.path.join(DATA_DIR, "stack.json")
        queue_path = os.path.join(DATA_DIR, "queue.json")
        
        if os.path.exists(stack_path):
            try:
                with open(stack_path, "r", encoding="utf-8") as f:
                    stack_data = json.load(f)
            except Exception as e:
                print(f"Error loading stack.json: {e}")
        if os.path.exists(queue_path):
            try:
                with open(queue_path, "r", encoding="utf-8") as f:
                    queue_data = json.load(f)
            except Exception as e:
                print(f"Error loading queue.json: {e}")
                
        # Merge them
        merged = {
            "topic": "Stack & Queue",
            "overview": stack_data.get("overview", queue_data.get("overview", {
                "what_is_it": "Stacks and Queues are basic linear data structures.",
                "why_it_matters": "They manage data in LIFO and FIFO orders respectively.",
                "core_idea": "LIFO vs FIFO storage.",
                "time_complexity": "O(1) average for push/pop/enqueue/dequeue",
                "space_complexity": "O(N) total",
                "when_to_use": ["LIFO order operations", "FIFO order operations"],
                "common_mistakes": ["Stack overflow", "Queue underflow"]
            })),
            "pseudocode": stack_data.get("pseudocode", "") + "\n\n" + queue_data.get("pseudocode", ""),
            "real_world_usage": stack_data.get("real_world_usage", []) + queue_data.get("real_world_usage", []),
            "recognition_guide": {
                "keywords": list(set(stack_data.get("recognition_guide", {}).get("keywords", []) + queue_data.get("recognition_guide", {}).get("keywords", []))),
                "patterns": list(set(stack_data.get("recognition_guide", {}).get("patterns", []) + queue_data.get("recognition_guide", {}).get("patterns", []))),
                "constraints": list(set(stack_data.get("recognition_guide", {}).get("constraints", []) + queue_data.get("recognition_guide", {}).get("constraints", [])))
            },
            "mcqs": stack_data.get("mcqs", []) + queue_data.get("mcqs", []),
            "coding_problems": stack_data.get("coding_problems", []) + queue_data.get("coding_problems", [])
        }
        topic_cache.set(cache_key, merged, 3600*24)
        return merged

    # Map other topic names if they differ from filenames
    topic_file_map = {
        "Arrays": "array.json",
        "Linked Lists": "linked_lists.json",
        "Trees": "tree.json",
        "Sorting": "sorting_algorithms.json",
        "Sorting Algorithms": "sorting_algorithms.json",
        "Searching": "searching_algorithms.json",
        "Searching Algorithms": "searching_algorithms.json",
        "Binary Trees": "binary_trees.json",
        "Graph": "graph_algorithms.json",
        "Graph Algorithms": "graph_algorithms.json",
    }
    
    file_name = topic_file_map.get(topic_name, f"{topic_name.lower().replace(' ', '_')}.json")
    file_path = os.path.join(DATA_DIR, file_name)
    
    if os.path.exists(file_path):
        with open(file_path, "r", encoding="utf-8") as f:
            data = json.load(f)
            topic_cache.set(cache_key, data, 3600*24)
            return data
    else:
        return {
            "topic": topic_name,
            "overview": {
                "what_is_it": "Topic data is currently being preloaded.",
                "why_it_matters": "Check back soon.",
                "core_idea": "No description available.",
                "time_complexity": "N/A",
                "space_complexity": "N/A",
                "when_to_use": [],
                "common_mistakes": []
            },
            "pseudocode": "// Code coming soon",
            "real_world_usage": [],
            "recognition_guide": {"keywords": [], "patterns": [], "constraints": []},
            "mcqs": [],
            "coding_problems": []
        }

@router.get("/api/topic/all-content")
@limiter.limit("20/minute")
def get_topic_all_content(request: Request, topic: str = Query(...)):
    if topic not in VALID_TOPICS:
        raise HTTPException(status_code=400, detail="Invalid topic name.")
    return load_preloaded_topic(topic)
