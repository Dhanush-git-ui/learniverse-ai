# Code runner service. No database access; accepts calls only with CODE_RUNNER_SERVICE_TOKEN.
# Build from the backend folder:  docker build -f services/code_runner/Dockerfile -t learniverse-code-runner backend
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY services/code_runner/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY config.py ./
COPY services/__init__.py services/service_auth.py services/
COPY services/code_runner services/code_runner
RUN useradd --create-home --uid 10001 app
USER app
EXPOSE 8100
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request,os; urllib.request.urlopen('http://127.0.0.1:%s/health' % os.environ.get('PORT', '8100'))"
CMD ["sh", "-c", "exec uvicorn services.code_runner.app:app --host 0.0.0.0 --port ${PORT:-8100}"]
