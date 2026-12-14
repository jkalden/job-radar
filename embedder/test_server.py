"""Self-check for the HTTP layer, with a stub model (no model files needed).

Run inside the embedder image:
  docker compose exec -T embedder python - < embedder/test_server.py
"""

import http.client
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import server


class StubEmbedder:
    def embed(self, kind, texts):
        time.sleep(0.05)  # like the real model: requests queue up behind each other
        return [[0.0] * server.DIM for _ in texts]


PORT = 8765
threading.Thread(target=server.serve, args=(StubEmbedder(), PORT), daemon=True).start()
time.sleep(0.5)


def post(_):
    connection = http.client.HTTPConnection("127.0.0.1", PORT, timeout=30)
    connection.request("POST", "/embed", json.dumps({"kind": "passage", "texts": ["a", "b"]}))
    response = connection.getresponse()
    return response.status, len(json.loads(response.read())["vectors"])


# n8n sends every batch of a run at the same moment; none may be reset.
with ThreadPoolExecutor(max_workers=60) as pool:
    results = list(pool.map(post, range(60)))
assert results == [(200, 2)] * 60, results
print("embedder http: ok")
