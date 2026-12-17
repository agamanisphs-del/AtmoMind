import os
import time
from contextlib import asynccontextmanager
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import httpx

load_dotenv()

OPENWEATHER_API_KEY = os.getenv("OPENWEATHER_API_KEY")
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")

CACHE_TTL_SECONDS = 300  # 5 minutes
_cache: dict[str, tuple[float, object]] = {}


def get_cached(key: str):
    item = _cache.get(key)
    if not item:
        return None
    expires_at, value = item
    if time.monotonic() > expires_at:
        _cache.pop(key, None)
        return None
    return value


def set_cached(key: str, value: object, ttl: int = CACHE_TTL_SECONDS):
    _cache[key] = (time.monotonic() + ttl, value)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.http_client = httpx.AsyncClient(
        timeout=httpx.Timeout(15.0, connect=5.0),
        limits=httpx.Limits(max_connections=50, max_keepalive_connections=20),
    )
    try:
        yield
    finally:
        await app.state.http_client.aclose()


app = FastAPI(title="Weather AI Backend Proxy", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatRequest(BaseModel):
    prompt: str


def _weather_params(q: str | None, lat: float | None, lon: float | None, units: str) -> dict:
    if not OPENWEATHER_API_KEY:
        raise HTTPException(status_code=500, detail="Missing OPENWEATHER_API_KEY")
    if q:
        return {"q": q.strip(), "appid": OPENWEATHER_API_KEY, "units": units}
    if lat is not None and lon is not None:
        return {"lat": lat, "lon": lon, "appid": OPENWEATHER_API_KEY, "units": units}
    raise HTTPException(status_code=400, detail="Provide city (q) or coordinates (lat and lon)")


@app.get("/api/weather")
async def get_weather(
    q: str | None = None,
    lat: float | None = None,
    lon: float | None = None,
    units: str = Query(default="metric"),
):
    cache_key = f"weather:{(q or '').lower().strip()}:{lat}:{lon}:{units}"
    cached = get_cached(cache_key)
    if cached is not None:
        return cached

    params = _weather_params(q, lat, lon, units)
    client: httpx.AsyncClient = app.state.http_client
    resp = await client.get("https://api.openweathermap.org/data/2.5/weather", params=params)
    data = resp.json()
    if resp.status_code == 200 and isinstance(data, dict) and data.get("main"):
        set_cached(cache_key, data)
    return data


@app.get("/api/forecast")
async def get_forecast(
    q: str | None = None,
    lat: float | None = None,
    lon: float | None = None,
    units: str = Query(default="metric"),
):
    cache_key = f"forecast:{(q or '').lower().strip()}:{lat}:{lon}:{units}"
    cached = get_cached(cache_key)
    if cached is not None:
        return cached

    params = _weather_params(q, lat, lon, units)
    client: httpx.AsyncClient = app.state.http_client
    resp = await client.get("https://api.openweathermap.org/data/2.5/forecast", params=params)
    data = resp.json()
    if resp.status_code == 200 and isinstance(data, dict) and data.get("list"):
        set_cached(cache_key, data)
    return data


@app.get("/api/geo")
async def get_geo(q: str, limit: int = 1):
    if not OPENWEATHER_API_KEY:
        raise HTTPException(status_code=500, detail="Missing OPENWEATHER_API_KEY")

    cache_key = f"geo:{q.lower().strip()}:{limit}"
    cached = get_cached(cache_key)
    if cached is not None:
        return cached

    client: httpx.AsyncClient = app.state.http_client
    resp = await client.get(
        "https://api.openweathermap.org/geo/1.0/direct",
        params={"q": q.strip(), "limit": limit, "appid": OPENWEATHER_API_KEY},
    )
    data = resp.json()
    if resp.status_code == 200 and isinstance(data, list) and len(data) > 0:
        set_cached(cache_key, data, ttl=3600)
    return data


@app.post("/api/chat")
async def chat_with_gemini(payload: ChatRequest):
    if not GEMINI_API_KEY:
        raise HTTPException(status_code=500, detail="Missing GEMINI_API_KEY")
    if not payload.prompt.strip():
        raise HTTPException(status_code=400, detail="Prompt cannot be empty")

    url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent"
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": GEMINI_API_KEY,
    }
    body = {"contents": [{"parts": [{"text": payload.prompt}]}]}

    client: httpx.AsyncClient = app.state.http_client
    resp = await client.post(url, headers=headers, json=body)
    return resp.json()
