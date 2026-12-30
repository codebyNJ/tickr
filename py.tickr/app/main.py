import asyncio
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import config, socket
from app.routes.market import router as market_router
from app.services.market import market


@asynccontextmanager
async def lifespan(app: FastAPI):
    market.build_history()
    task = asyncio.create_task(market.run(socket.on_market_step))
    yield
    task.cancel()


app = FastAPI(title="Tickr", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=[config.CORS_ORIGIN])
app.include_router(market_router)
app.include_router(socket.router)


@app.get("/health")
async def health():
    return {"ok": True}


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=config.PORT, ws_max_size=4096, ws_ping_interval=30, access_log=False)
