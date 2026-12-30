from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app import config
from app.services.market import market

router = APIRouter(prefix="/api/v1/market")
NO_STORE = {"Cache-Control": "no-store"}


@router.get("/book")
async def get_book():
    return JSONResponse(market.feed.snapshot(), headers=NO_STORE)


@router.get("/candles")
async def get_candles(interval: str = ""):
    if interval not in config.INTERVALS:
        allowed = ", ".join(config.INTERVALS)
        return JSONResponse({"error": f"interval must be one of: {allowed}"}, status_code=400)
    body = {"symbol": config.SYMBOL, "interval": interval, "candles": market.candles.lists[interval]}
    return JSONResponse(body, headers=NO_STORE)
