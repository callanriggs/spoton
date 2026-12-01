"""Local FastAPI backend for SpotOn.

Run with: python -m uvicorn server.main:app --host 0.0.0.0 --port 8001
(from the project root, with the venv active)

Endpoints:
  GET /health    - liveness check
  GET /sweeping   - every street sweeping schedule row, keyed by CNN segment
"""
import json
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

app = FastAPI(title="SpotOn API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

with open(DATA_DIR / "street_sweeping.json", encoding="utf-8") as f:
    sweeping_rows = json.load(f)


@app.get("/health")
def health():
    return {"status": "ok", "sweeping_rows": len(sweeping_rows)}


@app.get("/sweeping")
def sweeping():
    return sweeping_rows
