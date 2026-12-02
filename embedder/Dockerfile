# Local embedding service (multilingual-e5-small, ONNX). The model files are
# mounted read-only from ./models, they are not part of the image.
FROM python:3.12-slim-trixie

RUN useradd --create-home --uid 10001 embedder
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY server.py .

USER embedder
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4)"
CMD ["python", "server.py"]
