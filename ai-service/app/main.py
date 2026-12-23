import logging
from uuid import uuid4

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.api.v1.health import router as health_router
from app.core.config import get_settings

logger = logging.getLogger(__name__)


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title="NexaCRM AI Service",
        version="0.1.0",
        description="Stateless AI orchestration service skeleton for NexaCRM.",
        docs_url="/docs" if settings.app_env != "production" else None,
        redoc_url=None,
    )

    @app.middleware("http")
    async def attach_request_id(request: Request, call_next):  # type: ignore[no-untyped-def]
        incoming_id = request.headers.get("x-request-id", "").strip()
        request_id = incoming_id if 0 < len(incoming_id) <= 128 else str(uuid4())
        request.state.request_id = request_id
        response = await call_next(request)
        response.headers["x-request-id"] = request_id
        return response

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        request_id = getattr(request.state, "request_id", None)
        logger.exception("Unhandled exception (request_id=%s)", request_id, exc_info=exc)
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": "INTERNAL_SERVER_ERROR",
                    "message": "An unexpected error occurred.",
                    "requestId": request_id,
                }
            },
        )

    app.include_router(health_router)

    return app


app = create_app()
