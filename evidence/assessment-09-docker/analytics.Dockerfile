# EduSphere processing service (FastAPI). Build context = repository root.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/srv/analytics:/srv/grading/src
WORKDIR /srv
COPY apps/analytics/requirements.txt analytics/requirements.txt
RUN pip install --no-cache-dir -r analytics/requirements.txt
COPY apps/grading grading
COPY apps/analytics analytics
RUN useradd --system --uid 10001 app
USER app
WORKDIR /srv/analytics
EXPOSE 8010
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8010/health').status==200 else 1)"
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8010"]
