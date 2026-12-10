# Core API: every module, the only part that talks to PostgreSQL.
# Build from the backend folder:  docker build -t learniverse-core backend
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
RUN useradd --create-home --uid 10001 app && chown -R app /app
USER app
EXPOSE 8000
CMD ["sh", "-c", "python migrations/run_migration.py && exec uvicorn app:app --host 0.0.0.0 --port ${PORT:-8000}"]
