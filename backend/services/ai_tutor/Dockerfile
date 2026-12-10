# AI tutor service. No database access; accepts calls only with AI_TUTOR_SERVICE_TOKEN.
# The vector index is not in the image: mount it at /app/chroma_db
# (build it with services/ai_tutor/scraper/create_embeddings.py and store_embeddings.py).
# Build from the backend folder:  docker build -f services/ai_tutor/Dockerfile -t learniverse-ai-tutor backend
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY services/ai_tutor/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY config.py ./
COPY utils/cache_manager.py utils/
COPY data/topics data/topics
COPY services/__init__.py services/service_auth.py services/
COPY services/ai_tutor services/ai_tutor
RUN useradd --create-home --uid 10001 app
USER app
EXPOSE 8200
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request,os; urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT', '8200'))"
CMD ["sh", "-c", "exec uvicorn services.ai_tutor.app:app --host 0.0.0.0 --port ${PORT:-8200}"]
