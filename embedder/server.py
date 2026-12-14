"""Local text embeddings for the job radar: multilingual-e5-small via onnxruntime.

Runs inside Docker Compose, reachable only on the internal network:

    POST /embed   {"kind": "passage" | "query", "texts": ["...", ...]}
               -> {"model": "...", "dim": 384, "vectors": [[...], ...]}
    GET  /health  -> {"ok": true, "model": "..."}

Also usable from the command line (same JSON on stdin and stdout):

    docker compose exec -T embedder python server.py --stdin < request.json

E5 models expect a prefix: "query: " for what is searched for (the profile),
"passage: " for what is searched (the jobs). Vectors are mean-pooled over the
non-padding tokens and scaled to unit length, so cosine similarity is a dot
product. Nothing leaves the machine; the model files are checked by SHA-256
before the first request.
"""

from __future__ import annotations

import hashlib
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock

import numpy as np
import onnxruntime
from tokenizers import Tokenizer

MODEL_ID = "intfloat/multilingual-e5-small"
REVISION = "614241f622f53c4eeff9890bdc4f31cfecc418b3"
# SHA-256 of the public model files (not secrets).
FILES = {
    "onnx/model.onnx": "ca456c06b3a9505ddfd9131408916dd79290368331e7d76bb621f1cba6bc8665",  # gitleaks:allow
    "onnx/tokenizer.json": "0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39",  # gitleaks:allow
}
MODEL_DIR = Path("/models/multilingual-e5-small")
MODEL_NAME = f"{MODEL_ID}@{REVISION[:8]}"
DIM = 384
MAX_TOKENS = 512
BATCH = 16
MAX_TEXTS = 256
MAX_BODY_BYTES = 8 * 1024 * 1024
PREFIX = {"passage": "passage: ", "query": "query: "}


def verify_files() -> None:
    for name, expected in FILES.items():
        path = MODEL_DIR / name
        if not path.exists():
            sys.exit(f"{path} is missing; see README (embedding model)")
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != expected:
            sys.exit(f"{path} has SHA-256 {digest}, expected {expected}")


class Embedder:
    def __init__(self) -> None:
        verify_files()
        options = onnxruntime.SessionOptions()
        options.intra_op_num_threads = 2
        self.session = onnxruntime.InferenceSession(
            str(MODEL_DIR / "onnx" / "model.onnx"), options, providers=["CPUExecutionProvider"]
        )
        self.tokenizer = Tokenizer.from_file(str(MODEL_DIR / "onnx" / "tokenizer.json"))
        self.tokenizer.enable_truncation(max_length=MAX_TOKENS)
        self.tokenizer.enable_padding()
        self.lock = Lock()

    def embed(self, kind: str, texts: list[str]) -> list[list[float]]:
        prefixed = [PREFIX[kind] + text for text in texts]
        out = []
        with self.lock:
            for start in range(0, len(prefixed), BATCH):
                batch = self.tokenizer.encode_batch(prefixed[start : start + BATCH])
                ids = np.array([e.ids for e in batch], dtype=np.int64)
                mask = np.array([e.attention_mask for e in batch], dtype=np.int64)
                feeds = {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)}
                hidden = self.session.run(["last_hidden_state"], feeds)[0]
                weights = mask[..., None].astype(np.float32)
                pooled = (hidden * weights).sum(axis=1) / np.maximum(weights.sum(axis=1), 1e-9)
                out.append(pooled)
        if not out:
            return []
        matrix = np.vstack(out)
        matrix = matrix / np.maximum(np.linalg.norm(matrix, axis=1, keepdims=True), 1e-12)
        return [[round(float(x), 6) for x in row] for row in matrix]


def handle(embedder: Embedder, request: object) -> dict:
    if not isinstance(request, dict):
        raise ValueError("body must be a JSON object")
    kind = request.get("kind")
    texts = request.get("texts")
    if kind not in PREFIX:
        raise ValueError('"kind" must be "passage" or "query"')
    if not isinstance(texts, list) or not all(isinstance(t, str) for t in texts):
        raise ValueError('"texts" must be a list of strings')
    if len(texts) > MAX_TEXTS:
        raise ValueError(f"at most {MAX_TEXTS} texts per request")
    return {"model": MODEL_NAME, "dim": DIM, "vectors": embedder.embed(kind, texts)}


def serve(embedder: Embedder, port: int = 8000) -> None:
    class Handler(BaseHTTPRequestHandler):
        def _send(self, status: int, payload: dict) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self) -> None:  # noqa: N802
            if self.path == "/health":
                self._send(200, {"ok": True, "model": MODEL_NAME})
            else:
                self._send(404, {"error": "not found"})

        def do_POST(self) -> None:  # noqa: N802
            if self.path != "/embed":
                self._send(404, {"error": "not found"})
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > MAX_BODY_BYTES:
                self._send(413 if length else 400, {"error": "missing or too large body"})
                return
            try:
                request = json.loads(self.rfile.read(length))
                self._send(200, handle(embedder, request))
            except (ValueError, json.JSONDecodeError) as error:
                self._send(400, {"error": str(error)})

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            # Log the request line only; texts are job data and stay out of logs.
            sys.stderr.write(f"{self.address_string()} {args[0] if args else ''}\n")

    class Server(ThreadingHTTPServer):
        # n8n sends all batches at once; the default backlog of 5 reset the rest (read ECONNRESET).
        request_queue_size = 128

    print(f"embedder ready: {MODEL_NAME} on port {port}", flush=True)
    Server(("0.0.0.0", port), Handler).serve_forever()


if __name__ == "__main__":
    model = Embedder()
    if "--stdin" in sys.argv:
        json.dump(handle(model, json.load(sys.stdin)), sys.stdout)
    else:
        serve(model)
