import asyncio
from contextlib import asynccontextmanager

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import config, socket
from app.routes.market import router as market_router
from app.services.engine import follow_engine, run_engine
from app.services.market import market


@asynccontextmanager
async def lifespan(app: FastAPI):
    if config.ROLE == "server":
        task = await follow_engine(market, socket.on_market_step)
    else:
        market.build_history()
        task = asyncio.create_task(market.run(socket.on_market_step))
    print(f"REST       http://localhost:{config.PORT}/api/v1/market", flush=True)
    print(f"WebSocket  ws://localhost:{config.PORT}/ws", flush=True)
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
    if config.ROLE == "engine":
        asyncio.run(run_engine(market))
    else:
        # "warning" leaves out Uvicorn's log lines for every single connection.
        uvicorn.run(
            app, host="0.0.0.0", port=config.PORT, ws_max_size=4096, ws_ping_interval=30, log_level="warning"
        )
