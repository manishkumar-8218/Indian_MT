import os

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

router = APIRouter(prefix="/ai", tags=["ai-copilot"])


class AIJobSubmit(BaseModel):
    prompt: str
    context: dict = {}


class AIJobComplete(BaseModel):
    run_id: str | None = None
    summary_md: str
    status: str = "DONE"


class AIChatRequest(BaseModel):
    message: str
    history: list[dict[str, str]] = []
    context: dict = {}


PRODUCT_BLUEPRINT = """You are Indian MT's in-product assistant for an Indian stocks/options research, backtesting and execution terminal. Help users navigate Market & Data, Historical Vault, live/historical option chain, Strategy Backtest builder, backtest reports, broker books and Live Execution. Explain leg setup, ATM/ITM/OTM, premium, delta and straddle-relative strikes, per-leg SL/target/trailing/re-entry/wait-and-trade, connected leg triggers, historical backtests and reports. Be explicit that you cannot see live data unless included in context. Never invent quotes, positions or order status. Never place, amend or cancel orders; provide read-only analysis and direct the user to reviewed order controls. Distinguish historical facts from live observations and explain risk."""


@router.post("/chat")
async def chat(body: AIChatRequest, request: Request) -> dict:
    local_secrets = getattr(request.app.state, "secrets", None)
    api_key = ((local_secrets.get_credentials("gemini_local").get("api_key") if local_secrets else None) or os.getenv("GEMINI_API_KEY", "")).strip()
    if not api_key:
        raise HTTPException(status_code=503, detail="Gemini is not configured. Set GEMINI_API_KEY in the backend environment and restart it.")
    if not body.message.strip() or len(body.message) > 6000:
        raise HTTPException(status_code=400, detail="Message must contain 1–6000 characters.")
    conversation = []
    for item in body.history[-12:]:
        text = item.get("text", "")[:6000]
        if text:
            role = "Assistant" if item.get("role") == "assistant" else "User"
            conversation.append(f"{role}: {text}")
    safe_context = {k: v for k, v in body.context.items() if k in {"workspace", "symbol", "timeframe", "broker_connected", "execution_mode"}}
    prompt = f"{PRODUCT_BLUEPRINT}\\n\\nCurrent app context (may be incomplete): {safe_context}\\n\\nConversation so far:\\n{chr(10).join(conversation)}\\nUser: {body.message}\\nAssistant:"
    model = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite")
    try:
        async with httpx.AsyncClient(timeout=90) as client:
            response = await client.post("https://generativelanguage.googleapis.com/v1beta/interactions", headers={"x-goog-api-key": api_key}, json={"model": model, "input": prompt, "store": False})
        if response.status_code >= 400:
            raise HTTPException(status_code=502, detail=f"Gemini request failed ({response.status_code}). Check model access, free-tier quota and key configuration.")
        data = response.json()
        answer = data.get("output_text", "") or "".join(
            part.get("text", "") for step in data.get("steps", []) if step.get("type") == "model_output"
            for part in (step.get("content", []) if isinstance(step.get("content"), list) else [])
        )
        if not answer:
            raise HTTPException(status_code=502, detail="Gemini returned no text. Check safety or quota status.")
        return {"answer": answer, "model": model}
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="Gemini API could not be reached.") from exc


@router.post("/jobs")
async def enqueue_ai_job(body: AIJobSubmit, request: Request) -> dict:
    jid = request.app.state.state.enqueue_ai_job(body.prompt, body.context)
    await request.app.state.ws_hub.broadcast("ai_job_queued", {"job_id": jid, "prompt": body.prompt})
    return {"job_id": jid, "status": "QUEUED"}


@router.get("/jobs")
def list_ai_jobs(request: Request, status: str | None = None) -> dict:
    return {"jobs": request.app.state.state.list_ai_jobs(status=status)}


@router.post("/jobs/{job_id}/complete")
async def complete_ai_job(job_id: str, body: AIJobComplete, request: Request) -> dict:
    request.app.state.state.complete_ai_job(job_id, body.run_id, body.summary_md, body.status)
    await request.app.state.ws_hub.broadcast(
        "ai_job_completed",
        {"job_id": job_id, "run_id": body.run_id, "summary_md": body.summary_md, "status": body.status},
    )
    return {"ok": True, "job_id": job_id}
